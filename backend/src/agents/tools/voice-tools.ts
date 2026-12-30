/**
 * 角色音色分配 Agent 工具
 */
import { createTool } from '@mastra/core/tools'
import { z } from 'zod'
import { db, schema } from '../../db/index'
import { eq } from 'drizzle-orm'
import { now } from '../../utils/response'
import { logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn } from '../../utils/task-logger'
import { generateTTSPreview } from '../../services/tts-preview.js'
// Sprint 11 QA msg-20261016-067 Bug-A: assignVoice 时把试听样本落到 static/audio/ 并写 characters.voice_sample_url
import { generateTTS } from '../../services/tts-generation.js'
// ★ qa-20260730-002: 界面【语种】/【方言】筛选 ⇒ 自动分配的候选音色只留筛选结果集合内
import { matchesVoiceFilter, normalizeVoiceFilter, type VoiceFilter } from '../../services/voice-filter.js'
// ★ qa-20261230-001: 试听样本按【音色】语种出（agent 分配音色这条路要跟 REST 路由走同一纯函数）
import { voiceSampleText } from '../../services/tts-sample-text.js'
// ★ qa-20261230-003: agent 自带 sample_text 只在【语种 == 音色语种】时采用（韩语音色别再念 agent 的中文台词）
import { decideVoiceSampleText } from '../../services/tts-sample-language-policy.js'
import { resolveVoiceLanguage } from '../../services/tts-catalog.js'
// ★ Sprint 47 T4 (PM msg-20261115-188): 音色清单 (list_voices + assign_voice 的白名单校验)
import { assertVoiceInLibrary } from '../../services/voice-library.js'
import { loadVoiceLibrary } from '../../services/voice-library-db.js'
// ★ [piweb] msg-20261221-001: 音色性别硬闸门（老陈=男性 却被配了女声 事故的治本修复）
import { decideVoiceGenderGuard } from '../../utils/voice-gender-guard.js'
// ★ msg-20260729-021: 音色语种硬闸门（agent 自动分配不许跨语种；用户手动挑选不受此限）
import {
  decideVoiceLanguageGuard, detectTextLanguage, extractLanguageTrait,
} from '../../utils/voice-language-guard.js'
// ★ [piweb] msg-20261221-004: agent 提示词只给精选音色（库里可以更多，供前端手工挑）
import { filterCuratedVoices } from '../../services/voice-catalog-curated.js'
import { extractGenderTrait } from '../../utils/gender-guard.js'
// ★ Sprint 47 T10 (PM msg-20261115-188): 试听样本的实测特征 (语速/音高/停顿)
import {
  analyzeAudioFeatures, formatAudioFeatures, cacheAudioFeatures, getCachedAudioFeatures,
} from '../../services/audio-features.js'

export function createVoiceTools(episodeId: number, dramaId: number, characterIds?: number[], voiceFilter?: VoiceFilter | null) {
  // ★ qa-20260730-002: 筛选后的候选库（★ 不筛选 ⇒ 全量 ⇒ 行为与改动前完全一致）
  const filter = normalizeVoiceFilter(voiceFilter)
  const filterVoiceLibrary = (provider: string) =>
    loadVoiceLibrary(provider).filter(v => matchesVoiceFilter(v, voiceFilter))
  // ★ 单 qa-20261127-003 B: 按批次限定角色 —— 每批只读/只写本批角色, 批次之间不重复不覆盖
  const batchIds = Array.isArray(characterIds) && characterIds.length ? new Set(characterIds.map(Number)) : null
  // ★ 单 qa-20261127-003: 每个角色最多试听 3 个候选 (内存计数, 单次任务内有效)
  const previewCountByCharacter = new Map<number, number>()
  function getEpisodeAudioProvider() {
    const [episode] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
    if (!episode?.audioConfigId) return null
    const [config] = db.select().from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, episode.audioConfigId)).all()
    return config?.provider || null
  }
  /** ★ msg-20260729-021: 本集剧本原文（角色档案没 language 维度时，用它粗判本集语种） */
  function getEpisodeScriptText(): string {
    try {
      const [episode] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
      return episode?.scriptContent || ''
    } catch {
      return ''
    }
  }

  const getCharacters = createTool({
    id: 'get_characters',
    description: 'Get all characters for the current drama with their current voice assignments.',
    inputSchema: z.object({}),
    execute: async () => {
      const allChars = db.select().from(schema.characters)
        .where(eq(schema.characters.dramaId, dramaId)).all()
      const chars = batchIds ? allChars.filter(c => batchIds.has(Number(c.id))) : allChars
      const payload = {
        characters: chars.map(c => ({
          id: c.id,
          name: c.name,
          role: c.role,
          personality: c.personality,
          description: c.description,
          current_voice: c.voiceStyle || '未分配',
        })),
      }
      logTaskSuccess('VoiceTool', 'get-characters', { episodeId, dramaId, count: payload.characters.length })
      return payload
    },
  })

  const listVoices = createTool({
    id: 'list_voices',
    description: 'List all available voice options for TTS.',
    inputSchema: z.object({}),
    execute: async () => {
      const provider = getEpisodeAudioProvider() || 'minimax'
      // ★ Sprint 47 T4: 原来这里在库里没行的时候, 会返回一份【别平台音色】的硬编码兜底
      //   (alloy/echo/fable/onyx/nova/shimmer) → agent 照着这些名字挑, 最后把库里根本不存在的
      //   voice_id 写进 characters.voice_style (后面配音时才炸)。
      //   → 现在统一走 loadVoiceLibrary: 库里没有就是没有, 不编造; 上面 assign_voice 还有白名单校验兜底
      // ★ qa-20260730-002: 只把【筛选结果集合内】的音色给 agent
      const library = filterVoiceLibrary(provider)
      // ★ [piweb] msg-20261221-004: 只把精选音色给 agent（全量 597 会让提示词涨到 ~40KB）
      const voices = filterCuratedVoices(library).map((v) => ({
        id: v.id,
        name: v.name,
        gender: v.gender,
        traits: v.traits,
        suitable_for: v.description || `${v.language || '通用'}角色`,
        language: v.language,
        // ★ msg-20260729-021: 方言（目前只有粤语非空）+ 音色类别（标准音色/角色音/彩蛋/发音人）
        dialect: v.dialect,
        voice_kind: v.voiceKind,
        provider,
        // ★ T10: 已经试听过的音色 → 带上实测特征 (没试听过就没有, 不编造)
        measured_features: getCachedAudioFeatures(v.id),
      }))

      const payload = {
        provider,
        voices,
        instruction: voices.length
          ? '根据角色的性别、性格、年龄来匹配最合适的音色，并且只能从当前集音频配置可用的音色列表中选择 (voice_id 要逐字照抄清单里的)。'
            + '★ 音色语种必须与角色/本集语言一致（跨语种会被闸门拒绝）；dialect 标着粤语的音色只适合粤语场景，voice_kind 是角色音/彩蛋/发音人的条目按语气需要挑。'
          : '当前 provider 的音色库是空的 → 不要挑任何音色 (尤其不要凭记忆写 echo/onyx/fable 这类名字), 请提示用户去设置里同步音色库后重试。',
      }
      logTaskSuccess('VoiceTool', 'list-voices', { episodeId, provider, count: payload.voices.length })
      return payload
    },
  })

  const assignVoice = createTool({
    id: 'assign_voice',
    description: 'Assign a voice to a character. Also persists a playable voice sample (voice_sample_url) so the user can preview the voice in the UI.',
    inputSchema: z.object({
      character_id: z.number().describe('Character ID'),
      voice_id: z.string().describe('Voice ID from list_voices'),
      reason: z.string().optional().describe('Why this voice fits'),
      sample_text: z.string().optional().describe(
        '台词片段 (建议 5-15 字, 用该角色第 1-2 句真实台词)。★ 只有当它的语种与【音色语种】一致时才会被采用; 语种不符会被丢弃并改用音色语种模板（试听语种必须跟音色走）。会生成一条永久试听样本存到 static/audio/ 供前端播放。省略则用默认问候语。',
      ),
    }),
    execute: async ({ character_id, voice_id, reason, sample_text }) => {
      const provider = getEpisodeAudioProvider() || 'minimax'
      logTaskProgress('VoiceTool', 'assign-begin', { episodeId, dramaId, characterId: character_id, voiceId: voice_id, provider, reason })

      // Sprint 11 QA msg-20261016-067 Bug-A: 生成并持久化试听样本
      //   修前: .set({ voiceSampleUrl: null }) → 3 角色 voice_sample_url 全 null,
      //         前端 '生成试听' 按钮无可播放 sample (voiceSampleCount=0)。
      //   修后: 用 agent 指定的台词 (或默认问候语) 生成一条 3-5s 样本写到 static/audio/<uuid>.mp3,
      //         写入 characters.voice_sample_url。
      //   为什么不用 tts-preview/: preview 样本在 data/tts-preview/ 且 24h lazy cleanup
      //         会删掉 (services/tts-preview.ts PREVIEW_MAX_AGE_MS), 正式样本不能放那。
      // ★ Sprint 47 T4: 白名单校验 —— 不在当前 provider 音色库里的 voice_id 一律拒绝
      //   (反向验证: 故意塞一个不存在的音色名 → 这里直接报错, 不会写进 characters.voice_style)
      // ★ qa-20260730-002: 白名单校验作用在【筛选后的库】上 ⇒ agent 也assign 不了筛选集合外的音色
      const library = filterVoiceLibrary(provider)
      if (!library.some((v) => v.id === voice_id)) {
        logTaskWarn('VoiceTool', 'assign-voice-not-in-library', {
          episodeId, dramaId, characterId: character_id, voiceId: voice_id, provider,
          librarySize: library.length,
        })
      }
      assertVoiceInLibrary(voice_id, library)
      // ★ 单 003 B: 批次限定 —— 只能给本批角色分配 (防跨批覆盖)
      if (batchIds && !batchIds.has(Number(character_id))) {
        logTaskWarn('VoiceTool', 'assign-outside-batch', { episodeId, characterId: character_id })
        return { ok: false, error: `角色 ${character_id} 不在本批范围, 不能分配 (其它批次会处理)` }
      }
      const [charRow] = db.select().from(schema.characters)
        .where(eq(schema.characters.id, character_id)).all()
      const charName = charRow?.name || `角色${character_id}`

      // ★ [piweb] msg-20261221-001: 【性别硬闸门】—— 2026-12-21 实测「老陈（男性）被配龙安灵心（女声）」
      //   原来这里只校验白名单，性别完全没人管；现在男↔女不匹配直接拒绝，把原因交回 agent 让它重选。
      //   ① 角色性别：permanent_traits 的 gender 维度（档案里有「男性/女性/中性」）
      //   ② 音色性别：音色库 entry 的 gender（'男声'|'女声'|'中性'，由 inferVoiceGender 推断）
      //   中性 / 非人 / 判不出 ⇒ 放行（判不出时留 WARN，不阻断整批分配）
      const voiceEntry = library.find((v) => v.id === voice_id)
      const genderGuard = decideVoiceGenderGuard({
        characterGender: extractGenderTrait(charRow?.permanentTraits),
        voiceGender: voiceEntry?.gender,
        characterName: charName,
        voiceName: voiceEntry?.name || voice_id,
      })
      if (genderGuard.warn) {
        logTaskWarn('VoiceTool', 'assign-gender-guard-warn', {
          episodeId, dramaId, characterId: character_id, charName,
          voiceId: voice_id, reason: genderGuard.reason,
          hint: '性别判不出 ⇒ 放行；补全角色 permanent_traits.gender 可让闸门生效',
        })
      }
      if (!genderGuard.ok) {
        logTaskWarn('VoiceTool', 'assign-gender-mismatch-rejected', {
          episodeId, dramaId, characterId: character_id, charName,
          voiceId: voice_id, voiceName: voiceEntry?.name,
          characterGender: extractGenderTrait(charRow?.permanentTraits),
          voiceGender: voiceEntry?.gender,
          reason: genderGuard.reason,
          hint: '男角色配女声/女角色配男声 ⇒ 拒绝并交回 agent 重选（不落库、不生成试听样本）',
        })
        return { ok: false, error: genderGuard.reason }
      }
      // ★ msg-20260729-021: 【语种硬闸门】—— agent 自动分配不许跨语种（用户手动挑选不受此限 ⇒ 前端单做软提示）
      //   ① 角色语言：permanent_traits 的 language 维度（今天的档案还没这维度 ⇒ 回落本集剧本语种粗判）
      //   ② 音色语种：音色库 entry 的 language（与 GET /ai-voices 同一套派生口径，不分叉）
      //   ③ 粤语 ↔ 普通话 互认（只留痕不拦）；判不出语种 ⇒ 放行但留痕（不卡住整批分配）
      const traitLanguage = extractLanguageTrait(charRow?.permanentTraits)
      const characterLanguage = traitLanguage || detectTextLanguage(getEpisodeScriptText())
      const languageGuard = decideVoiceLanguageGuard({
        characterLanguage,
        voiceLanguage: voiceEntry?.language,
        characterName: charName,
        voiceName: voiceEntry?.name || voice_id,
        source: traitLanguage ? '角色档案' : '本集剧本',
        // ★ qa-20260730-002: 用户显式筛选了语种 ⇒ 该语种音色放行（★ 不筛选时为空 ⇒ 021 默认硬拦不变）
        explicitFilterLanguages: filter.languages,
      })
      if (languageGuard.warn) {
        logTaskWarn('VoiceTool', 'assign-language-guard-warn', {
          episodeId, dramaId, characterId: character_id, charName,
          voiceId: voice_id, characterLanguage, voiceLanguage: voiceEntry?.language,
          reason: languageGuard.reason,
          hint: '语种判不出 / 中文↔粤语互认 ⇒ 放行但留痕；补全角色 permanent_traits.language 可让闸门生效',
        })
      }
      if (!languageGuard.ok) {
        logTaskWarn('VoiceTool', 'assign-language-mismatch-rejected', {
          episodeId, dramaId, characterId: character_id, charName,
          voiceId: voice_id, voiceName: voiceEntry?.name,
          characterLanguage, voiceLanguage: voiceEntry?.language,
          reason: languageGuard.reason,
          hint: '跨语种配音色 ⇒ 拒绝并交回 agent 重选（不落库、不生成试听样本）',
        })
        return { ok: false, error: languageGuard.reason }
      }
      // ★ qa-20261230-001: 原来这里硬编码中文样本 ⇒ 韩语音色也出中文（026 只修了 REST 路由那条链路）
      //   语种来源 = 音色库 entry.language → 兜底按 voice_id 前缀规则推断 → 都判不出 ⇒ 回落中文样本（不报错）
      const voiceSampleLanguage = String(voiceEntry?.language || '').trim()
        || resolveVoiceLanguage(voice_id, '').language
      // ★ qa-20261230-003: 改前是 (sample_text||'').trim() || voiceSampleText(...) ⇒ agent 自带的中文台词
      //   【优先】覆盖了 026/001 的「按音色语种派生」⇒ 韩语音色拿中文台词念（试听与【重新试听】不一致）。
      //   现在: agent 自带文本只在【它的语种 == 音色语种】时采用；语种不符（含判不出）⇒ 丢弃它，
      //   改用音色语种模板派生（中文/粤语互认 ⇒ 中文/粤语音色的老行为一字不变）。
      const sampleDecision = decideVoiceSampleText({
        agentSampleText: sample_text,
        voiceLanguage: voiceSampleLanguage,
        templateText: voiceSampleText(charName, voiceSampleLanguage),
      })
      const sampleText = sampleDecision.text
      if (sampleDecision.source === 'template' && sampleDecision.reason !== 'agent-sample-empty') {
        logTaskProgress('VoiceTool', 'assign-sample-language-guard', {
          episodeId, characterId: character_id, voiceId: voice_id,
          voiceLanguage: voiceSampleLanguage, sampleLanguage: sampleDecision.sampleLanguage,
          reason: sampleDecision.reason,
          hint: 'agent 自带 sample_text 语种与音色语种不符 ⇒ 丢弃它，改用音色语种模板（试听语种跟音色走）',
        })
      }

      let voiceSampleUrl: string | null = null
      let sampleError: string | null = null
      try {
        const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
        voiceSampleUrl = await generateTTS({
          text: sampleText,
          voice: voice_id,
          configId: ep?.audioConfigId ?? undefined,
          // ★ qa-20261230-001 AC2: 试听样本也按本集锁定的音频模型走（null ⇒ 走全局默认/配置回落）
          model: String(ep?.audioModel || '').trim() || undefined,
        })
      } catch (err: any) {
        // 样本生成失败不阻断音色分配 (音色已定, 只是前端试听不了)
        sampleError = err?.message || String(err)
        logTaskWarn('VoiceTool', 'assign-sample-failed', {
          episodeId, characterId: character_id, voiceId: voice_id, error: sampleError,
        })
      }

      db.update(schema.characters)
        .set({ voiceStyle: voice_id, voiceProvider: provider, voiceSampleUrl, updatedAt: now() })
        .where(eq(schema.characters.id, character_id))
        .run()
      logTaskSuccess('VoiceTool', 'assign-complete', {
        episodeId, characterId: character_id, voiceId: voice_id, provider,
        voiceSampleUrl, sampleError,
      })
      return {
        message: `Assigned voice "${voice_id}" to character ${character_id}`,
        reason,
        voice_sample_url: voiceSampleUrl,
        sample_error: sampleError,
        instruction: voiceSampleUrl
          ? '样本已持久化, 用户可在音色页试听该角色的声音。'
          : '样本生成失败, 用户暂时无法试听 (音色已分配, 不影响后续配音生成)。',
      }
    },
  })

  // 2026-09-25 PM msg-20260924-005 (Q4 voice_assigner preview TTS):
  // 让 agent 真听 base64 评估音色, 而非凭直觉决策
  // 每次 preview 自动 lazy cleanup 24h+ 旧样本
  const previewVoiceTts = createTool({
    id: 'preview_voice_tts',
    // ★ 单 qa-20261127-003 A: 不再返回 audio_base64 (文本模型听不到, 只会把上下文撑爆)
    //   → 只返回音频路径/时长/实测 features; 音频文件照常生成, 用户可在音色页试听
    description: 'Generate a short TTS preview (3-5s) for a candidate voice. Returns the audio PATH + duration + measured features (语速/音高/停顿) — ★ 你无法播放音频, 只能靠这些实测数值判断音色. Always preview 2-3 candidates (★ 每个角色最多 3 个) before assign_voice, and use the SAME text for every candidate so the numbers are comparable.',
    inputSchema: z.object({
      character_id: z.number().optional().describe('该角色 id (用于每角色最多试听 3 个候选的计数)'),
      text: z.string().describe('台词片段, 建议 5-15 字, 反映角色说话风格'),
      voice_id: z.string().describe('候选 voice id (from list_voices)'),
      speed: z.number().optional().describe('语速 (默认 1.0)'),
      emotion: z.string().optional().describe('情绪 (默认 neutral)'),
    }),
    execute: async ({ character_id, text, voice_id, speed, emotion }) => {
      // ★ B: 每个角色最多 3 次候选试听 (超过直接拒绝, 提示 agent 去决策)
      if (character_id != null) {
        const cid = Number(character_id)
        const used = previewCountByCharacter.get(cid) || 0
        if (used >= 3) {
          logTaskWarn('VoiceTool', 'preview-cap-reached', { episodeId, characterId: cid, voiceId: voice_id, used })
          return { ok: false, error: `角色 ${cid} 已试听 ${used} 个候选 (每角色最多 3 个) → 请直接 assign_voice 或换角色`, voice_id }
        }
        previewCountByCharacter.set(cid, used + 1)
      }
      logTaskStart('VoiceTool', 'preview-tts', { voiceId: voice_id, characterId: character_id, textLen: text.length, emotion, speed })
      let result: any
      try {
        result = await generateTTSPreview(
          text,
          voice_id,
          speed ?? 1.0,
          emotion ?? 'neutral',
        )
      } catch (err: any) {
        // ★ 单 003: 单个候选试听失败 → 记录原因并返回 ok:false (不抛, 不整批回滚)
        logTaskWarn('VoiceTool', 'preview-tts-failed', { episodeId, characterId: character_id, voiceId: voice_id, error: err?.message || String(err) })
        return { ok: false, voice_id, error: `试听失败: ${err?.message || String(err)}`, instruction: '换下一个候选继续; 不要因为这一条失败放弃整批角色.' }
      }
      // ★ Sprint 47 T10 (PM msg-20261115-188): 实测特征 (语速 / 音高 / 停顿)
      //   ★ 从生成的样本音频里【实测】(不是估算): ffmpeg 解码 → RMS 分帧 → 自相关算基频
      //   ★ 数值随音频一起返回 → agent 能"看数值 + 听音色"双重判断 (它自己听不出音高语速)
      let features: any = null
      try {
        features = await analyzeAudioFeatures(result.audioPath, text)
        cacheAudioFeatures(voice_id, features)
      } catch (err: any) {
        logTaskWarn('VoiceTool', 'preview-features-failed', { voiceId: voice_id, error: err?.message })
      }
      return {
        ok: true,
        voice_id,
        // ★ A: 只给路径 (不给 base64/data URI)
        audio_path: result.relativePath,
        audio_url: '/' + String(result.relativePath || '').replace(/^\/+/, ''),
        file_size: result.fileSize,
        duration_ms: result.durationMs,
        features,
        feature_summary: features ? formatAudioFeatures(features) : '特征不可用 (音频没解出来)',
        instruction: [
          '评估音色是否匹配: (1) 性别 (2) 年龄段 (3) 情绪 (4) 整体气质.',
          '★ 你【感知不到音高/语速/停顿】→ 这三个只能看 features 里的【实测数值】.',
          '★ 对比多个候选音色时用【同一条文本 + 同样语速设置】→ 数值才严格可比.',
          '满意再调 assign_voice.',
        ].join(' '),
      }
    },
  })

  return { getCharacters, listVoices, previewVoiceTts, assignVoice }
}

// ★ Sprint 47 T4: 性别推断统一走 services/voice-library.ts 的 inferVoiceGender
//   (老实现写成了字符类 /[男|青年|大爷|...]/ → "青年女性"命中"青" → 女声全被判成男声, 已删)
