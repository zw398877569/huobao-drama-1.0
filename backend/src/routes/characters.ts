import { Hono } from 'hono'
import { eq, inArray, and } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { episodeCharacterVisibility } from '../services/episode-character-visibility.js'
import { success, created, badRequest, notFound, conflict, now } from '../utils/response.js'
// ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数 (音量/音高/语速/声音修饰)
import {
  parseVoiceParams, clampVoiceParams, serializeVoiceParams,
  deriveCharacterVoiceParams, isVoiceParamsEmpty,
} from '../services/character-voice-params.js'
import { generateVoiceSample } from '../services/tts-generation.js'
// ★ msg-20260729-026: 音色语种推断（试听样本按音色语种出；查不到库里的 language 时走前缀规则）
import { resolveVoiceLanguage } from '../services/tts-catalog.js'
import { generateImage } from '../services/image-generation.js'
import { parseConfigIdWithModel } from '../services/ai.js'
import { sanitizeImagePrompt } from '../utils/prompt-sanitizer.js'
// Sprint 12 Task B (PM msg-20261017-072): 立绘 prompt 后置保险 — gender 被 LLM 改写丢失时 append 英文兜底词
import { extractGenderTrait, ensureGenderInPrompt } from '../utils/gender-guard.js'
// Sprint 36 (PM msg-20261106-155): 角色档案里的【剧情道具】剥离 (保温箱混进 permanent_outfit → 角色图画出箱子 → 每镜多一个道具)
import { stripPropsFromAppearance } from '../utils/prop-guard.js'
import { logTaskError, logTaskStart, logTaskSuccess, logTaskWarn, logTaskProgress } from '../utils/task-logger.js'
import { getStylePreset } from '../services/negative-prompt-presets.js'
// ★ msg-20261208-038: prompt 覆盖层 (用户改过的【主体描述段】) —— 覆盖层为空 ⇒ 逐字不变。
import { applyPromptOverride } from '../services/prompt-override-service.js'
import { getCharacterAestheticTokens } from '../constants/character-aesthetics.js'
// ★ msg-20261208-029: 非人角色豁免 —— 标记后立绘不注入角色美学正向 token (纯函数闸门)
import { decidePortraitAesthetic, ensurePortraitAestheticTokens } from '../utils/character-aesthetic-gate.js'
// ★ msg-20261225-019 (AC3): 角色级【异化观感】override (走角色 traits 通道; 不进剧集级族/修饰)
import { getCharacterAestheticOverrideOption, getCharacterAestheticOverrideTokens } from '../constants/character-aesthetic-overrides.js'
import { ensureOverrideInPrompt } from '../utils/character-aesthetic-override.js'
// ★ msg-20261224-007: 生效档位 (v2 → 旧列 → neutral) + 降权后的 token + 生效的 note
import { resolveDramaAestheticBundle } from '../utils/shot-aesthetic-characters.js'
import { getAgeAnchorTokens } from '../constants/age-anchor.js'
import { selectForCodeSide, logFewshotSelection } from '../services/face-archive-service.js'
// ★ msg-20261208-031: 角色别名 (说话人 → 角色 匹配用; 纯函数 ⇒ 可离线断言)
import { parseAliases, serializeAliases } from '../utils/character-alias.js'
// ★ msg-20261214-011: 人工创建角色条目的判定（纯函数: 同名冲突 + 字段归一）
import { decideCharacterCreate } from '../utils/character-create-policy.js'
// ★ msg-20261214-011: 人工新建条目的标记（sort_order = -1; 不改 DB schema）
import { MANUAL_CHARACTER_SORT_ORDER, isManuallyCreatedCharacter } from '../utils/manual-character-flag.js'

const app = new Hono()

/**
 * ★ Sprint 36 (PM msg-20261106-155): 角色形象图 prompt 里的角色档案文本 —— 先剥掉【剧情道具】。
 *   LLM 抽角色时把剧情道具 (drama 19 案例: 保温箱) 写进了 permanent_outfit →
 *   角色形象图 (三视图, 含背面) 照着画出来 → 这张图进了【每一镜】的参考图 → 画面凭空多一个道具。
 *   只在这一层过滤: 角色档案原文 / 逐镜 prompt / props 表 一律不动 (角色档案本身仍保留用户可编辑的原文)。
 */
function buildCharacterDetail(char: any): string {
  const raw = char.appearancePermanent || char.description || ''
  const propRows = db.select({ name: schema.props.name, deletedAt: schema.props.deletedAt })
    .from(schema.props).where(eq(schema.props.dramaId, char.dramaId)).all()
  const props = propRows.filter((p: any) => !p.deletedAt)
  const { text, removed } = stripPropsFromAppearance(raw, props)
  if (removed.length) {
    logTaskWarn('CharacterImage', 'prop-stripped-from-appearance', {
      characterId: char.id, dramaId: char.dramaId, removed,
    })
  }
  return text
}

// ★ msg-20261214-011 (AC1/AC4): POST /characters —— 人工创建角色条目（形态条目）+ 绑本集
//   ★ 为什么: 角色原来【只能由拆解的提取规则产生】⇒ 用户想手工补一条形态条目（如"画皮女·人形态"并给它出图）
//     只能改剧本 + 等整集重拆（ep42 实测重拆会连带改写全部镜: 32→30 镜、id 全换）。
//   ★ 零扣费: 本端点【只落库】, 不触发生图 —— 出图由用户点『重新生成』/『重新生成面部三视图』主动触发。
//   ★ AC4: 同名冲突 ⇒ 409 明确提示, 不静默覆盖/合并（判定在 character-create-policy 的纯函数里, 可离线断言）。
//   ★ 不动提取规则(006/008) / 绑定闸门(007) / video_prompt(009) / image_prompt 组装(010) / 生图模型参数 / schema / 扣费入口。
app.post('/', async (c) => {
  const body = await c.req.json().catch(() => ({} as any))
  const episodeId = Number(body.episode_id ?? body.episodeId ?? 0)
  if (!episodeId) return badRequest(c, '缺少 episode_id')
  const ep = db.select({ id: schema.episodes.id, dramaId: schema.episodes.dramaId })
    .from(schema.episodes).where(eq(schema.episodes.id, episodeId)).get()
  if (!ep) return notFound(c, '集不存在')
  const dramaId = Number(ep.dramaId)
  // ★ AC4: 同名判定 = 同一剧集内已有的（软删除的不算）
  const existing = db.select({ id: schema.characters.id, name: schema.characters.name, deletedAt: schema.characters.deletedAt })
    .from(schema.characters).where(eq(schema.characters.dramaId, dramaId)).all()
    .filter(x => !x.deletedAt)
  const decision = decideCharacterCreate({
    dramaId,
    existing: existing.map(x => ({ id: x.id, name: x.name })),
    input: {
      name: body.name,
      role: body.role,
      description: body.description,
      personality: body.personality,
      voiceStyle: body.voice_style ?? body.voiceStyle,
      isNonHuman: body.is_non_human ?? body.isNonHuman,
      traits: body.permanent_traits ?? body.permanentTraits,
      outfit: body.permanent_outfit ?? body.permanentOutfit,
    },
  })
  if (!decision.ok) {
    if (decision.code === 'name_conflict') return conflict(c, decision.message)
    return badRequest(c, decision.message)
  }
  const f = decision.fields
  const ts = now()
  const res = db.insert(schema.characters).values({
    name: f.name,
    role: f.role,
    description: f.description,
    permanentTraits: f.traits.length ? JSON.stringify(f.traits) : null,
    permanentOutfit: f.outfit.length ? JSON.stringify(f.outfit) : null,
    appearancePermanent: f.appearancePermanent,
    personality: f.personality,
    voiceStyle: f.voiceStyle || null,
    isNonHuman: f.isNonHuman === 1,   // ★ 该列是 drizzle boolean mode ⇒ 落库用布尔（SQLite 存 0/1）
    // ★ msg-20261214-011: 标记这条是【人工新建】的条目（sort_order = -1; 该列原本没人用, 前后端也不靠它排序）
    //   ⇒ 之后它就能出图（AC2）且计入【需生成形象角色】与批量清单（AC3）; 提取产出的条目该列仍是 NULL。
    sortOrder: MANUAL_CHARACTER_SORT_ORDER,
    dramaId,
    createdAt: ts,
    updatedAt: ts,
  }).run()
  const characterId = Number(res.lastInsertRowid)
  // ★ 绑本集（episode_characters; 幂等 —— 已绑过就不重复插）
  const linked = db.select().from(schema.episodeCharacters)
    .where(and(eq(schema.episodeCharacters.episodeId, episodeId), eq(schema.episodeCharacters.characterId, characterId))).get()
  if (!linked) {
    db.insert(schema.episodeCharacters).values({ episodeId, characterId, createdAt: ts }).run()
  }
  logTaskSuccess('CharacterCreate', 'character-created', {
    episodeId, dramaId, characterId, name: f.name, traits: f.traits.length, outfit: f.outfit.length,
  })
  return created(c, { id: characterId, name: f.name, drama_id: dramaId, episode_id: episodeId })
})

// GET /characters/:id — fetch single character (2026-09-24 PM msg-20260924-002 task_D)
app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [char] = db.select().from(schema.characters)
    .where(eq(schema.characters.id, id)).all()
  if (!char) return badRequest(c, 'Character not found')
  return success(c, {
    id: char.id,
    drama_id: char.dramaId,
    name: char.name,
    role: char.role,
    description: char.description,
    appearance_permanent: char.appearancePermanent,
    // ★ msg-20261208-029: 非人角色标记 (用户手动勾选; 默认 false = 按现状注入)
    is_non_human: !!char.isNonHuman,
    // ★ msg-20261208-031: 角色别名 (说话人 → 角色 匹配用; 默认 [] = 未填)
    aliases: parseAliases(char.aliases),
    // ★ msg-20261225-019 (AC3): 角色级异化观感 override (slug; null = 无)
    aesthetic_override: char.aestheticOverride ?? null,
    personality: char.personality,
    voice_style: char.voiceStyle,
    voice_provider: char.voiceProvider,
    voice_sample_url: char.voiceSampleUrl,
    image_url: char.imageUrl,
    local_path: char.localPath,
    reference_images: char.referenceImages,
    seed_value: char.seedValue,
    sort_order: char.sortOrder,
    created_at: char.createdAt,
    updated_at: char.updatedAt,
  })
})

// PUT /characters/:id
app.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const updates: Record<string, any> = { updatedAt: now() }
  // V2 治本 (msg-20261010-001): characters 表 plot_state 列被 DROP, 'appearance' 字段也已被 RENAME → 仅允许 appearancePermanent
  // ★ msg-20261210-042: faceImageUrl (面部三视图地址) 加入可写白名单 ——
  //   生成完成后由前端回写; 存量行不动 (不传就不改)。
  for (const key of ['name', 'role', 'description', 'appearancePermanent', 'personality', 'voiceStyle', 'voiceProvider', 'imageUrl', 'faceImageUrl', 'localPath']) {
    const snakeKey = key.replace(/[A-Z]/g, m => '_' + m.toLowerCase())
    if (snakeKey in body) updates[key] = body[snakeKey]
    else if (key in body) updates[key] = body[key]
  }
  // ★ msg-20261208-031: 别名 (说话人 → 角色 匹配用) —— 归一成 JSON 数组字符串;
  //   传空数组/空串 = 清空 (列置 NULL ⇒ 回到『未填别名』的现状)。
  //   ★ 这一段放在顶层 (不挂在 voice_style 分支里) —— 只改别名时不必带音色一起提交。
  if ('aliases' in body || 'alias' in body) {
    const aliasRaw = 'aliases' in body ? body.aliases : body.alias
    updates.aliases = serializeAliases(aliasRaw)
  }
  // ★ qa-20261208-001: 非人角色标记的写库必须在【顶层】——
  //   之前它被误【嵌套】在下面的 if ('voice_style' in body) 分支里 ⇒ 前端两处勾选框只提交
  //   { is_non_human } 时这段根本不执行, 接口照样返 200 ⇒ 用户以为存上了, 刷新后勾选消失
  //   (实测生产库 characters.is_non_human 全表 0/88, 没有一行被标记成功过)。
  //   ★ 只认用户手动勾选 (不做关键词猜测 / 不做 LLM 推断); 显式归一成 0/1 写库 (drizzle boolean mode);
  //   ★ 不传该字段时存量行保持原值 (不误清); 也不碰 voice_sample_url 等既有字段的既有行为。
  // ★ msg-20261225-019 (AC3): 角色级【异化观感】override —— 只认档位表里的 slug;
  //   传空串/null ⇒ 清空 (列置 NULL); 不认得的 slug ⇒ 当成清空 (绝不把乱值写进库)。
  if ('aesthetic_override' in body || 'aestheticOverride' in body) {
    const raw = 'aesthetic_override' in body ? body.aesthetic_override : body.aestheticOverride
    const slug = String(raw ?? '').trim()
    updates.aestheticOverride = slug && getCharacterAestheticOverrideOption(slug) ? slug : null
  }
  if ('is_non_human' in body || 'isNonHuman' in body) {
    const raw = 'is_non_human' in body ? body.is_non_human : body.isNonHuman
    updates.isNonHuman = (raw === true || raw === 1 || raw === '1' || raw === 'true') ? 1 : 0
  }
  if ('voice_style' in body || 'voiceStyle' in body) {
    updates.voiceSampleUrl = null
  }
  db.update(schema.characters).set(updates).where(eq(schema.characters.id, id)).run()
  return success(c)
})

// ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数
//   GET /characters/:id/voice-params → { params (已存), derived (按角色特征自动推导的建议值) }
//   PUT /characters/:id/voice-params → 存 (params 传空对象 = 清空 = 回到"不配置", 请求体逐字保持现状)
app.get('/:id/voice-params', async (c) => {
  const id = Number(c.req.param('id'))
  const [ch] = db.select().from(schema.characters).where(eq(schema.characters.id, id)).all()
  if (!ch) return notFound(c, 'Character not found')
  const params = parseVoiceParams(ch.voiceParams ?? null)
  const derived = deriveCharacterVoiceParams({
    name: ch.name,
    role: ch.role,
    description: ch.description,
    personality: ch.personality,
    appearancePermanent: ch.appearancePermanent,
    permanentTraits: ch.permanentTraits,
  })
  return success(c, { id, params, derived, empty: isVoiceParamsEmpty(params) })
})

app.put('/:id/voice-params', async (c) => {
  const id = Number(c.req.param('id'))
  let body: any = {}
  try { body = await c.req.json() } catch { body = {} }
  const [ch] = db.select().from(schema.characters).where(eq(schema.characters.id, id)).all()
  if (!ch) return notFound(c, 'Character not found')
  const raw = body?.params ?? body?.voice_params ?? body ?? {}
  const params = clampVoiceParams(raw)
  const serialized = serializeVoiceParams(params)
  db.update(schema.characters)
    .set({ voiceParams: serialized, updatedAt: now() })
    .where(eq(schema.characters.id, id))
    .run()
  return success(c, { id, params, saved: !!serialized })
})

// DELETE /characters/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  db.update(schema.characters).set({ deletedAt: now() }).where(eq(schema.characters.id, id)).run()
  return success(c)
})

// POST /characters/:id/generate-voice-sample
app.post('/:id/generate-voice-sample', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => ({}))
  const [char] = db.select().from(schema.characters).where(eq(schema.characters.id, id)).all()
  if (!char) return badRequest(c, 'Character not found')
  if (!char.voiceStyle) return badRequest(c, '请先分配音色')
  if (!body.episode_id) return badRequest(c, 'episode_id is required')

  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, Number(body.episode_id))).all()
  if (!ep) return badRequest(c, 'Episode not found')

  try {
    logTaskStart('VoiceSample', 'generate', { characterId: id, characterName: char.name, episodeId: ep.id, voice: char.voiceStyle })
    // ★ Sprint 47 T1 (PM msg-20261115-188): 试听用该角色的语音参数 (跟成片同一套表现)
    const charVoiceParams = parseVoiceParams(char.voiceParams ?? null)
    // ★ msg-20260729-026: 试听样本文本按【音色】语种出（不是按角色语种）
    //   音色语种取 ai_voices.language（库里的权威标签）⇒ 查不到再走前缀规则推断
    const [voiceRow] = db.select().from(schema.aiVoices)
      .where(eq(schema.aiVoices.voiceId, char.voiceStyle)).all()
    const voiceLanguage = String(voiceRow?.language || '').trim()
      || resolveVoiceLanguage(char.voiceStyle, '').language
    // ★ msg-20260729-026: 模型取用 = 页面显式（body.model）> 本集锁定（episodes.audio_model）
    //   > 全局默认 > 本集音频配置清单第一个 > 回落（后两档由 tts-model-policy 决定）
    const requestedModel = String(body?.model || '').trim()
      || String(ep.audioModel || '').trim()
      || undefined
    const audioPath = await generateVoiceSample(
      char.name,
      char.voiceStyle,
      ep.audioConfigId ?? undefined,
      charVoiceParams,
      requestedModel,
      voiceLanguage,
    )
    db.update(schema.characters)
      .set({ voiceSampleUrl: audioPath, updatedAt: now() })
      .where(eq(schema.characters.id, id)).run()
    logTaskSuccess('VoiceSample', 'generate', { characterId: id, path: audioPath })
    return success(c, { voice_sample_url: audioPath })
  } catch (err: any) {
    logTaskError('VoiceSample', 'generate', { characterId: id, error: err.message })
    return badRequest(c, 'TTS 生成失败: ' + err.message)
  }
})

// POST /characters/:id/generate-image
app.post('/:id/generate-image', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const [char] = db.select().from(schema.characters).where(eq(schema.characters.id, id)).all()
  if (!char) return badRequest(c, 'Character not found')
  if (!body.episode_id) return badRequest(c, 'episode_id is required')

  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, Number(body.episode_id))).all()
  if (!ep) return badRequest(c, 'Episode not found')
  // ★ msg-20261210-043: 本集不出镜 (关联数 = 0) 或档案明写脸不可见 ⇒ 不提供生图入口
  //   (已生成的图不删 —— 用户已付费的产物, 删了不可恢复; 只在界面标注)。
  const linked = episodeLinkedCount(id, ep.id)
  // ★ msg-20261213-006: 本集【所有镜里都只有声音形态/未入画】⇒ 本集不出镜 ⇒ 同样不提供生图入口
  const visibleInAnyShot = episodeCharacterVisibility(ep.id).get(id) ?? true
  // ★ msg-20261214-011 (AC2/AC3): 人工新建的角色条目（sort_order = -1 标记）⇒ 允许出图
  //   （它在本集还没绑到任何一镜 ⇒ 关联数 = 0 ⇒ 003/043 的『本集不出镜』保护会把它挡掉 ⇒ 用户建的条目永远出不了图）
  if (!isManuallyCreatedCharacter(char) && !characterCanGenerateImages({ linkedStoryboardCount: linked, archiveText: characterArchiveText(char), visibleInAnyShot })) {
    return badRequest(c, linked <= 0
      ? '该角色本集不出镜（storyboard 关联数 = 0）⇒ 不提供生成角色图 / 面部三视图入口'
      : (visibleInAnyShot === false
        ? '该角色本集所有镜里都只有声音形态/未入画 ⇒ 不提供生成角色图 / 面部三视图入口'
        : '该角色档案明写脸不可见 ⇒ 不提供生成角色图 / 面部三视图入口'))
  }

  // V2 治本 (msg-20261010-001): 只读 appearancePermanent (PERMANENT 列), 不再 fallback deprecated appearance 列 (已被 RENAME)
  const charDetail = buildCharacterDetail(char)   // Sprint 36: 剥掉混进档案的剧情道具
  const personality = char.personality || ''
  const [drama] = db.select({ style: schema.dramas.style, characterAesthetic: schema.dramas.characterAesthetic })
    .from(schema.dramas).where(eq(schema.dramas.id, char.dramaId)).all()
  const stylePreset = getStylePreset(drama?.style || undefined)
  // 2026-09-23 PM msg-20260923-002 fix #2: 注入角色美学 token (独立维度, 与 stylePreset 解耦)
  // ★ msg-20261224-007 (AC5): 生效档位 = v2 → 旧列 → neutral (存量剧集走旧列 ⇒ 零回归);
  //   降权后的 token (note 命中某维 ⇒ 删掉那一维那一句) + 生效的 note (译文)。
  const aestheticBundle = resolveDramaAestheticBundle(char.dramaId)
  const aestheticTokensRaw = aestheticBundle.tokens
  // ★ msg-20261208-029: 非人角色豁免 —— 标记为非人 ⇒ 立绘不注入角色美学正向 token。
  //   ★ 默认关 (未标记 = 老口径, 老数据零变化); 角色原文 / 画风 / 年龄锚点 一律不碰。
  const aestheticTokens = decidePortraitAesthetic(aestheticTokensRaw, char.isNonHuman, char.name).tokens
  // ★ msg-20261225-019 (AC3): 角色级【异化观感】override —— 走【角色 traits】通道 (角色自己的外貌描述),
  //   不进剧集级族/修饰, 也不受 029 非人豁免约束 (非人角色正是它的目标用户)。
  const overrideTokens = getCharacterAestheticOverrideTokens(char.aestheticOverride)
  // ★ 非人角色 ⇒ note 也不拼 (029 豁免一字不动)
  const aestheticNote = char.isNonHuman ? null : aestheticBundle.note
  // Sprint 5 Task D: face-archive code-side 1-2 条精选 (latest archivedAt DESC)
  // V2 治本 (msg-20261010-001): appearance 列已被 RENAME → DROP, 不再传给 CharacterContext
  // ★ Sprint 24 fix_1 (PM msg-20261026-101): face-archive 档案块【不再拼进生图 prompt】。
  //   实测 (drama 16 ep16): 选到的档案条目全是古风 (danfeng phoenix eyes / bean-paste lips /
  //   silver hairpin / classical chinese beauty / low chignon) → rule F 要求
  //   "Keep every concrete detail of the original description" → LLM 忠实照抄进英文 prompt
  //   → 角色图长出剧本里没有的【银色发簪】+【盘发】, 还多出围裙和手表。
  //   根因: selectForCodeSide 的 _drama 参数根本没被使用 (只按 factor='Face' + gender 过滤),
  //   face_type_entries 表也没有【风格/题材】维度 → 做不出安全的风格门控,
  //   对现代题材项目参考价值 ≈ 0 (库里最近归档的条目全是古风)。
  //   082/083 的剥除逻辑只写在 fallback 分支 —— 之前 240 字符上限意外充当了过滤器,
  //   rule F 放宽上限 (0060bc0) 后档案块就原样回来了。
  //   ⚠️ 选档 + 留痕保留 (还能在 flow log 里看到候选条目), 只是不再喂给 LLM。
  //   要恢复这个功能, 前置条件是 face_type_entries 能按 drama 风格/题材过滤。
  const faceArchiveEntries = selectForCodeSide({ id: char.dramaId, style: drama?.style, characterAesthetic: drama?.characterAesthetic }, { id: char.id, name: char.name, personality: char.personality, dramaId: char.dramaId, appearancePermanent: char.appearancePermanent, permanentTraits: char.permanentTraits }, 2)
  if (faceArchiveEntries.length) logFewshotSelection({ scope: 'code-side', dramaId: char.dramaId, characterId: char.id, entries: faceArchiveEntries })
  // Sprint 5 Task G: AGE ANCHOR 独立模块 (跟 face-archive 解耦, 三段并列硬拼)
  // V2 治本 (msg-20261010-001): 只读 appearancePermanent (PERMANENT 列)
  const ageAnchorTokens = getAgeAnchorTokens(char.appearancePermanent || char.description)
  // ★ msg-20261225-019 (AC3): 异化 token 拼在【角色自己的描述】后面 (traits 通道)
  const charTraits = overrideTokens ? [charDetail, overrideTokens].filter(Boolean).join(', ') : charDetail
  const rawPrompt = [
    char.name,
    charTraits,
    // Sprint 21 fix_2: 背景约束提前 + 写得更硬。
    //   LLM 改写被规则 F 卡在 240 字符 (inLen 2236 → outLen 240, 模板被压缩 89%),
    //   原来的 'clean light gradient background' 排在最后 → 被挤掉 → 背景语义丢失 →
    //   生图模型自由发挥成户外院子。放前面 + 写死"中性影棚背景 + 不得出现环境元素"。
    'neutral plain seamless studio backdrop, even soft lighting, no environment, no room, no street, no outdoor scenery',
    personality ? 'personality: ' + personality : '',
    // ★ msg-20261210-044: 画风 token 段 + 身份一致性段 A 改用【共用函数】——
    //   与面部三视图共用 ⇒ AC2『画风 token 段逐字相同』由结构保证。
    //   ★ 逐字等价: 顺序与文案与改动前一致 (styleTokens → aesthetic → ageAnchor → A 段)。
    ...buildPortraitSharedSegments({ styleTokens: stylePreset.positiveCharacterTokens, aestheticTokens, ageAnchorTokens }),
    // ★ 唯一允许不同的一句: 三视图布局
    PORTRAIT_LAYOUT_FULL_BODY,
    // ★ msg-20261210-045: 一致性句移到这里 (与改动前逐字相同 ⇒ 立绘 prompt 不变)
    PORTRAIT_FULL_BODY_CONSISTENCY,
    // ★ Sprint 24 fix_2 (PM msg-20261026-101): 原来这行是 'includes: face closeup, eye detail,
    //   hair detail, outfit detail, accessory detail' —— 清单式措辞 + 'accessory detail'
    //   会让模型 (a) 把这些当成"要标注在图上的条目" → 图上出现文字标签;
    //   (b) 凭空造饰品 (drama 15 的银发簪 / drama 16 的手表和围裙都是这么来的)。
    //   改成描述画面本身, 不列条目, 也不指向具体物件类别。
    // ★ msg-20261210-044: B 段也共用 (逐字相同)
    ...buildPortraitTrailingSegments(),
  ].filter(Boolean).join(', ')
  // Sprint 21 (QA msg-20261025-085) fix_2: 角色形象图的背景必须中性, 不能由模型自由发挥
  //   (实测王秀兰 82104a51 被放到户外院子+灯笼+盆栽, 剧本写的是'约20平米一室一厅室内')。
  //   kind='character' → LLM 分支规则 + LLM 之后追加中性影棚背景硬约束。
  // ★ msg-20261207-023: 角色图的【画风 token 不动】(positiveCharacterTokens 仍由上面那段模板内嵌),
  //   只把"固定尾巴"改成按剧集画风走 —— 角色图不再带非写实画风的"cinematic still..."尾巴。
  const sanitizedPrompt = await sanitizeImagePrompt(rawPrompt, { kind: 'character', style: drama?.style ?? null })
  // Sprint 12 Task B: 后置保险 — sanitizeImagePrompt 是 LLM 改写环节, 可能把 gender 丢掉
  //   (实际事故: drama 14 林达剧本明确"男" 被改写成 'Linda East Asian woman')。
  //   纯正则校验, 不调 LLM 不增加耗时; 老数据无 gender trait (PM D2 锁定不回填) → 自动跳过。
  const prompt = ensureGenderInPrompt(sanitizedPrompt, extractGenderTrait(char.permanentTraits), {
    characterId: id,
    dramaId: char.dramaId,
  })
  // ★ msg-20261224-007 (AC11): 立绘的【尾部兜底注入】——
  //   两道 LLM 工序 (改写 + 翻译) 可能把模板拼进去的档位 token 洗掉 ⇒ 补一句保证查得到。
  //   ★ 非人角色不注入 (029 豁免); ★ 立绘其余逻辑一个字不动。
  const portraitEnsured = ensurePortraitAestheticTokens(prompt, aestheticTokensRaw, char.isNonHuman, char.name, aestheticNote)
  if (portraitEnsured.injected) {
    logTaskProgress('CharacterImage', 'character-aesthetic-token-appended', {
      characterId: id,
      dramaId: char.dramaId,
      reason: portraitEnsured.reason,
      hint: '角色立绘的尾部兜底注入 (档位 token / 剧级 note)',
    })
  }
  // ★ msg-20261208-038: 套用 prompt 覆盖层 (覆盖层为空 ⇒ 原样返回, 与改动前逐字一致 · AC2)
  // ★ msg-20261225-019 (AC3): 立绘的【尾部兜底】—— LLM 改写可能把异化 token 洗掉 ⇒ 补一句保证查得到
  const overrideEnsured = ensureOverrideInPrompt(portraitEnsured.injected ? portraitEnsured.text : prompt, overrideTokens, char.name)
  if (overrideEnsured.injected) {
    logTaskProgress('CharacterImage', 'character-aesthetic-override-appended', {
      characterId: id,
      dramaId: char.dramaId,
      reason: overrideEnsured.reason,
      hint: '角色级异化观感 override 已补进立绘 prompt (走角色 traits 通道, 不进剧集级族/修饰)',
    })
  }
  const effectivePrompt = applyPromptOverride('character', id, drama?.style ?? null, overrideEnsured.injected ? overrideEnsured.text : (portraitEnsured.injected ? portraitEnsured.text : prompt))
  try {
    logTaskStart('CharacterImage', 'generate', { characterId: id, episodeId: ep.id, dramaId: char.dramaId })
    // config_id 兼容 "<configId>:<modelName>" 复合格式（多模型选择器）与纯数字 ID；model 用于覆盖 config.model
    const { configId: explicitConfigId, model: explicitModel } = parseConfigIdWithModel(body?.config_id)
    const effectiveConfigId = explicitConfigId ?? ep.imageConfigId
    const genId = await generateImage({ characterId: id, dramaId: char.dramaId, prompt: effectivePrompt, configId: effectiveConfigId ?? undefined, model: explicitModel })
    logTaskSuccess('CharacterImage', 'generate', { characterId: id, generationId: genId })
    return success(c, { image_generation_id: genId })
  } catch (err: any) {
    logTaskError('CharacterImage', 'generate', { characterId: id, error: err.message })
    return badRequest(c, err.message)
  }
})

// ★ msg-20261210-042: 面部三视图的 prompt 与禁词表 (后端常量 · 纯函数)
import { FACE_SHEET_PROMPT } from '../constants/character-face-sheet.js'
// ★ msg-20261210-043: 本集出镜 / 脸可见判定 (与前端同语义)
import { characterCanGenerateImages, isFaceNeverVisible } from '../utils/character-episode-appearance.js'
// ★ msg-20261210-044: 角色立绘 与 面部三视图 的【共用 prompt 段】(画风 token 段 / 背景硬约束 / 身份一致性段逐字相同)
import {
  buildPortraitSharedSegments,
  buildPortraitTrailingSegments,
  buildFaceSheetPrompt,
  PORTRAIT_BACKGROUND_CONSTRAINT,
  PORTRAIT_LAYOUT_FULL_BODY,
  PORTRAIT_LAYOUT_FACE_SHEET,
  PORTRAIT_FULL_BODY_CONSISTENCY,
} from '../constants/character-portrait-prompt.js'
// ★ msg-20261210-044: 角色档案的 face/hair/body 三段抽取 (脸图 prompt 必带档案)
import { archiveIdentitySegments } from '../utils/character-archive-traits.js'

/**
 * ★ msg-20261210-043: 该角色在本集（episode）的出镜判定。
 *   本集关联数 = storyboard_characters 里 storyboard 属于该 episode 且 character_id = 该角色的行数。
 *   ★ 不在本集出镜 (关联数 = 0) ⇒ 不提供生图入口 (角色图 / 面部三视图 / 批量都跳过)。
 */
function episodeLinkedCount(characterId: number, episodeId: number): number {
  const sbRows = db.select({ id: schema.storyboards.id })
    .from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .all()
  const sbIds = sbRows.map(r => r.id)
  if (!sbIds.length) return 0
  const rows = db.select({ storyboardId: schema.storyboardCharacters.storyboardId })
    .from(schema.storyboardCharacters)
    .where(inArray(schema.storyboardCharacters.characterId, [characterId]))
    .all()
  return rows.filter(r => sbIds.includes(r.storyboardId)).length
}

/** 该角色的档案文本 (判『脸不可见』用) */
function characterArchiveText(char: any): string {
  return [char?.appearancePermanent, char?.description].map(v => String(v || '')).join(' ')
}

// ★ msg-20261210-042: POST /characters/:id/generate-face-sheet —— 生成【面部三视图】
//   ★ 手动触发、一次只处理该角色 (用户 2026-12-10 拍板: 不做自动触发 / 不做批量按钮)。
//   ★ 一致性: 必须把该角色的【全身三视图】(image_url) 作为参考图一起送进去 (Image 1 = 全身立绘)
//     ⇒ 两张图保证是同一个人; 不参考就生成会漂。
//   ★ prompt 写法: 描述【画面本身】, 不许清单式条目措辞 (2026-10-26 栽过一次:
//     模型把清单当成『要标注在图上的条目』⇒ 图上出现文字标签 + 凭空造饰品)。
//   ★ 面部三视图只解决【脸】; 发型/体型/服装仍由全身立绘承担。
app.post('/:id/generate-face-sheet', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => ({}))
  const [char] = db.select().from(schema.characters).where(eq(schema.characters.id, id)).all()
  if (!char) return badRequest(c, 'Character not found')
  if (!body.episode_id) return badRequest(c, 'episode_id is required')
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, Number(body.episode_id))).all()
  if (!ep) return badRequest(c, 'Episode not found')
  // ★ msg-20261210-043: 本集不出镜 / 脸不可见 ⇒ 不提供面部三视图入口
  const linked = episodeLinkedCount(id, ep.id)
  const visibleInAnyShot = episodeCharacterVisibility(ep.id).get(id) ?? true
  // ★ msg-20261214-011 (AC2/AC3): 人工新建的角色条目（sort_order = -1 标记）⇒ 允许出图
  //   （它在本集还没绑到任何一镜 ⇒ 关联数 = 0 ⇒ 003/043 的『本集不出镜』保护会把它挡掉 ⇒ 用户建的条目永远出不了图）
  if (!isManuallyCreatedCharacter(char) && !characterCanGenerateImages({ linkedStoryboardCount: linked, archiveText: characterArchiveText(char), visibleInAnyShot })) {
    return badRequest(c, linked <= 0
      ? '该角色本集不出镜（storyboard 关联数 = 0）⇒ 不提供生成角色图 / 面部三视图入口'
      : '该角色档案明写脸不可见 ⇒ 不提供生成角色图 / 面部三视图入口')
  }

  // ★ 一致性前提: 必须已有全身立绘 —— 没有它就没法保证『同一个人』
  const fullSheet = String(char.imageUrl || '').trim()
  if (!fullSheet) return badRequest(c, '该角色还没有全身三视图（image_url）⇒ 无法保证面部三视图是同一个人，请先生成全身三视图')

  const [drama] = db.select({ style: schema.dramas.style })
    .from(schema.dramas).where(eq(schema.dramas.id, char.dramaId)).all()
  const stylePreset = getStylePreset(drama?.style || undefined)

  // ★ msg-20261210-044: 脸图 prompt 必须带【角色档案 face/hair/body 三段】——
  //   改前完全没有档案 ⇒ 模型只能靠【脸仅约 100px】的全身立绘认人 ⇒ 认不准 ⇒ 自由发挥
  //   (用户 2026-12-10 实机: 画皮女的脸图变成白皮红唇的普通古装美人、还多一支档案里没有的玉簪)。
  //   ★ 不带 outfit、不带性格 (PM 2026-12-10 拍板)。
  const identitySegments = archiveIdentitySegments(char.appearancePermanent)
  // ★ msg-20261210-044: 画风 token 段 + 身份一致性段 A 与角色立绘【共用同一函数】⇒ AC2 逐字相同;
  //   唯一允许不同的一句 = 三视图布局 (下面 PORTRAIT_LAYOUT_FACE_SHEET)。
  //   ★ kind 硬约束段 = applyKindConstraint('character') —— 两端 kind 相同 ⇒ 天然一致。
  // ★ msg-20261210-045: 面部三视图 = 【颈部以上头肩构图 + 恰好三角度(正面/四分之三/侧面) + 禁背面视图】。
  //   ★ 组装抽成纯函数 buildFaceSheetPrompt ⇒ 端点与断言共用同一串 (断言判定的就是真正送模型的那一串)。
  const rawPrompt = buildFaceSheetPrompt({
    name: char.name,
    identitySegments,
    styleTokens: stylePreset.positiveCharacterTokens,
    aestheticTokens: '',
    ageAnchorTokens: '',
    referenceNote: 'the reference image is the full body character sheet of the same character, the face in this sheet must be the very same face',
  })

  try {
    logTaskStart('CharacterFaceSheet', 'generate', { characterId: id, episodeId: ep.id, dramaId: char.dramaId })
    const { configId: explicitConfigId, model: explicitModel } = parseConfigIdWithModel(body?.config_id)
    const effectiveConfigId = explicitConfigId ?? ep.imageConfigId
    const genId = await generateImage({
      characterId: id,
      dramaId: char.dramaId,
      prompt: rawPrompt,
      // ★ Image 1 = 该角色的全身立绘 ⇒ 保证是同一个人
      referenceImages: [fullSheet],
      // ★ msg-20261210-043: 用既有列 image_type 标记这是【面部三视图】⇒
      //   生成完成后写 characters.face_image_url, ★ 绝不覆盖 characters.image_url (全身三视图)。
      imageType: 'face_sheet',
      configId: effectiveConfigId ?? undefined,
      model: explicitModel,
    })
    logTaskSuccess('CharacterFaceSheet', 'generate', { characterId: id, generationId: genId })
    return success(c, { image_generation_id: genId, source_reference: fullSheet })
  } catch (err: any) {
    logTaskError('CharacterFaceSheet', 'generate', { characterId: id, error: err.message })
    return badRequest(c, err.message)
  }
})

// POST /characters/batch-generate-images
app.post('/batch-generate-images', async (c) => {
  const body = await c.req.json()
  const ids: number[] = body.character_ids || []
  if (!body.episode_id) return badRequest(c, 'episode_id is required')
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, Number(body.episode_id))).all()
  if (!ep) return badRequest(c, 'Episode not found')
  // 预查询所有相关 drama 的 style — 避免 N+1 查询(批量生图时多角色通常同属一个 drama)
  const matchedChars = db.select({ id: schema.characters.id, dramaId: schema.characters.dramaId })
    .from(schema.characters)
    .where(inArray(schema.characters.id, ids.length ? ids : [0])).all()
  const uniqueDramaIds = Array.from(new Set(matchedChars.map(c => c.dramaId)))
  // 2026-09-23 PM msg-20260923-002 fix #2: 预查询 drama.style + characterAesthetic (避免 N+1)
  const dramaStyleMap = new Map<number, ReturnType<typeof getStylePreset>>()
  const dramaAestheticMap = new Map<number, string>()
  // ★ msg-20261224-007: 批量路径同样用【生效档位】(v2 → 旧列 → neutral) + 生效的 note
  const dramaAestheticNoteMap = new Map<number, string | null>()
  for (const did of uniqueDramaIds) {
    const [drama] = db.select({ style: schema.dramas.style, characterAesthetic: schema.dramas.characterAesthetic })
      .from(schema.dramas).where(eq(schema.dramas.id, did)).all()
    dramaStyleMap.set(did, getStylePreset(drama?.style || undefined))
    const bundle = resolveDramaAestheticBundle(did)
    dramaAestheticMap.set(did, bundle.tokens)
    dramaAestheticNoteMap.set(did, bundle.note)
  }
  const results: number[] = []
  for (const cid of ids) {
    const [char] = db.select().from(schema.characters).where(eq(schema.characters.id, cid)).all()
    if (!char) continue
    // ★ msg-20261210-043: 批量入口同样要过滤【本集不出镜 / 档案明写脸不可见】的角色
    //   (前端也过滤, 但不能只做前端 —— 接口必须自己挡一道)。
    const batchLinked = episodeLinkedCount(cid, ep.id)
    // ★ msg-20261213-006: 批量入口同样跳过【本集所有镜都只有声音形态/未入画】的角色
    const batchVisible = episodeCharacterVisibility(ep.id).get(cid) ?? true
    if (!characterCanGenerateImages({ linkedStoryboardCount: batchLinked, archiveText: characterArchiveText(char), visibleInAnyShot: batchVisible })) {
      if (!isManuallyCreatedCharacter(char)) continue
      // ★ msg-20261214-011 (AC3): 人工新建的角色条目（sort_order = -1 标记）不算『本集不出镜』⇒ 批量清单里也要带上它
    }
    // V2 治本 (msg-20261010-001): 只读 appearancePermanent (PERMANENT 列), 不再 fallback deprecated appearance 列 (已被 RENAME)
  const charDetail = buildCharacterDetail(char)   // Sprint 36: 剥掉混进档案的剧情道具
    const personality = char.personality || ''
    const stylePreset = dramaStyleMap.get(char.dramaId) || getStylePreset(undefined)
    // ★ msg-20261208-029: 批量路径同样走非人豁免闸门 (逐角色粒度)
    const aestheticTokens = decidePortraitAesthetic(dramaAestheticMap.get(char.dramaId) || '', char.isNonHuman, char.name).tokens
    // ★ msg-20261225-019 (AC3): 批量/三视图路径同样带角色级异化 override (traits 通道)
    const overrideTokens = getCharacterAestheticOverrideTokens(char.aestheticOverride)
    const aestheticNote = char.isNonHuman ? null : (dramaAestheticNoteMap.get(char.dramaId) ?? null)
    // Sprint 5 Task D: face-archive code-side 1-2 条精选 (batch 路径)
    // ★ Sprint 24 fix_1: 同单个路径 —— 档案块只留痕, 不进 prompt (古风污染源)
    const faceArchiveEntries = selectForCodeSide({ id: char.dramaId, style: dramaStyleMap.get(char.dramaId)?.slug, characterAesthetic: dramaAestheticMap.get(char.dramaId) || undefined }, { id: char.id, name: char.name, personality: char.personality, dramaId: char.dramaId, appearancePermanent: char.appearancePermanent, permanentTraits: char.permanentTraits }, 2)
    if (faceArchiveEntries.length) logFewshotSelection({ scope: 'code-side', dramaId: char.dramaId, characterId: char.id, entries: faceArchiveEntries })
    // Sprint 5 Task G: AGE ANCHOR 独立模块 (batch 路径)
    // V2 治本 (msg-20261010-001): 只读 appearancePermanent (PERMANENT 列)
    const ageAnchorTokens = getAgeAnchorTokens(char.appearancePermanent || char.description)
    const charTraits = overrideTokens ? [charDetail, overrideTokens].filter(Boolean).join(', ') : charDetail
    const rawPrompt = [
      char.name,
      charTraits,
      // Sprint 21 fix_2: 同单个路径 (背景约束提前)
      'neutral plain seamless studio backdrop, even soft lighting, no environment, no room, no street, no outdoor scenery',
      personality ? 'personality: ' + personality : '',
      stylePreset.positiveCharacterTokens,
      aestheticTokens,
      ageAnchorTokens,
      'character reference sheet, official character design, focusing on the character\'s permanent visual identity (appearance, look, expression, posture, outfit)',
    'do NOT include story-specific props, actions, or objects that only appear in particular scenes (e.g. "front paw rests on a red button" is a plot moment, not a permanent feature),',
      'layout: large full-body portrait on left, three-view figures (front/side/back) on right',
      // ★ Sprint 24 fix_2: 同单个路径 (清单式措辞 → 描述式)
      'showing the same facial features, hairstyle and outfit in every view',
      'consistent character design across all views',
      'high quality, detailed illustration, professional character art',
    ].filter(Boolean).join(', ')
    // Sprint 21 fix_2: 同单个路径 (kind='character')
    // ★ msg-20261207-023: 固定尾巴按剧集画风走 (画风 token 不动 —— 角色图本单不改 token)
    const sanitizedPrompt = await sanitizeImagePrompt(rawPrompt, {
      kind: 'character',
      style: dramaStyleMap.get(char.dramaId)?.slug || null,
    })
    // Sprint 12 Task B: 同 B1, 每个角色独立校验各自的 gender (批量不能共用一个判断)
    const prompt = ensureGenderInPrompt(sanitizedPrompt, extractGenderTrait(char.permanentTraits), {
      characterId: cid,
      dramaId: char.dramaId,
    })
    // ★ msg-20261224-007 (AC11): 批量路径同样有【尾部兜底注入】
    const portraitEnsured = ensurePortraitAestheticTokens(prompt, dramaAestheticMap.get(char.dramaId) || '', char.isNonHuman, char.name, aestheticNote)
    // ★ msg-20261208-038: 批量路径同样套用覆盖层 (每个角色各用自己的那条)
    const effectivePrompt = applyPromptOverride('character', cid, dramaStyleMap.get(char.dramaId)?.slug || null, portraitEnsured.injected ? portraitEnsured.text : prompt)
    try {
      // config_id 兼容 "<configId>:<modelName>" 复合格式（多模型选择器）与纯数字 ID；model 用于覆盖 config.model
      const { configId: explicitConfigId, model: explicitModel } = parseConfigIdWithModel(body?.config_id)
      const effectiveConfigId = explicitConfigId ?? ep.imageConfigId
      const genId = await generateImage({ characterId: cid, dramaId: char.dramaId, prompt: effectivePrompt, configId: effectiveConfigId ?? undefined, model: explicitModel })
      results.push(genId)
    } catch {}
  }
  logTaskSuccess('CharacterImage', 'batch-generate', { episodeId: ep.id, requested: ids.length, started: results.length })
  return success(c, { count: results.length, ids: results })
})

export default app
