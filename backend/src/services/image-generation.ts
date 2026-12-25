import { db, schema } from '../db/index.js'
// ★ msg-20261211-006: 文本口径钉死（地名 token / 青色译法 / 连续性单一事实源 / 长度上限）
// ★ msg-20261211-007 (AC4): provider 没有负词通道时, 把负词显式写进正向排除句（约束不许丢）
import { injectNegativeAsPositive } from '../utils/negative-as-positive.js'
import {
  normalizePlaceTokens,
  normalizeJadeColorToken,
  applyContinuitySingleSource,
  dedupeFramingPhrases,
  enforcePromptLength,
} from '../utils/text-token-consistency.js'
// ★ msg-20261211-005: 参考图【canonical 化】(同一场景/道具全片只引用一张) + 语义标签
import {
  canonicalizeReferencePaths,
  canonicalLabel,
  buildCanonicalReferenceCatalogFromRows,
  type CanonicalCatalogEntry,
} from './canonical-references.js'
// ★ 单 msg-20261127-002 T3: 图片尺寸跟随剧集画幅 (9:16 → 竖屏尺寸)
import { getDramaAspectRatio, imageSizeForAspect, lookupDramaIdByStoryboardId } from '../utils/drama-aspect.js'
import { and, desc, eq } from 'drizzle-orm'
import { getActiveConfig, getConfigById, getGlobalDefaultModel, hasNonEnglishChars, translateImagePromptToEnglish } from './ai.js'
import { now } from '../utils/response.js'
import { downloadFile, readImageAsCompressedDataUrl, saveBase64Image } from '../utils/storage.js'
import { getImageAdapter } from './adapters/registry'
import type { AIConfig, ImageProviderAdapter } from './adapters/types'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn, redactUrl, truncateForLog } from '../utils/task-logger.js'
// ★ Sprint 41 T1: provider 错误的可重试分类 (生图/配音共用这一份关键词表)
import { classifyProviderError, markRetryable } from './provider-error-classify.js'
// ★ msg-20261207-027: 内容审核 —— 软化替换表 + 审核拒绝判定 + 软化重试状态机 (纯函数层, 离线可断言)
// ★ msg-20261211-004: 惊吓词 → 美术词（事前改写, 在进模型之前）
import {
  replaceScareWords,
  describeScareWordHits,
  SCARE_WORD_HIT_SECTION_HEADER,
  type ScareWordApplied,
} from '../utils/image-scare-words.js'
import {
  softenImagePrompt,
  softenNudityPrompt,
  isModerationRejection,
  runImageGenerationAttempts,
  MODERATION_BLOCKED_STATUS,
  MODERATION_BLOCKED_MESSAGE,
  MODERATION_SOFTEN_NOOP_MESSAGE,
  MODERATION_PROMPT_SECTION_HEADER,
  // ★ msg-20261209-039: 命中片段段落 —— 错误信息里要能指到【哪一类 / 原文哪一段】(AC5)
  MODERATION_HIT_SECTION_HEADER,
  describeSoftenHits,
  type ImageAttemptOutcome,
  type SoftenAppliedEntry,
} from '../utils/image-moderation-soften.js'
// ★ msg-20261209-040: 正向 prompt 里的【反向清单型措辞】剥离 (纯函数)
import { stripNegativeListPhrases, mergeNegativePrompts } from '../utils/image-negative-phrases.js'
// ★ msg-20261210-044: 角色档案 face/hair/body 分段 (脸图被拒时告诉用户是档案哪一段)
import { archiveIdentitySegmentList } from '../utils/character-archive-traits.js'

/** ★ msg-20261210-044: 错误信息里【本次使用的角色档案片段】的小标题 */
export const MODERATION_ARCHIVE_SECTION_HEADER = '【本次使用的角色档案片段】'
// ★ msg-20261207-027: 负面词组装 (按画风 preset + 灵异/猎奇追加拦截词)
import { buildNegativePrompt } from './negative-prompt-presets.js'
import { providerSupportsNegativePrompt } from './adapters/negative-prompt-support.js'
// ★ Sprint 31 追加 (PM msg-20261102-137): 画面内文字保护 (mask / restore / 去标签)
import { hasChineseOutsideScreenText, hasNonEnglishOutsideScreenText, maskScreenText, restoreScreenText, stripScreenTextTags } from '../utils/screen-text.js'
// ★ msg-20261211-008: 生图模型解析的【单一事实源】(纯函数, 可离线断言)
import { resolveImageModel, type ImageModelFacts } from '../utils/image-model-policy.js'
// ★ msg-20261207-023: 画风层 —— 固定尾巴按剧集画风走 (单一事实源在 utils/visual-style-prompt.ts)
import { LEGACY_CINEMATIC_TAIL } from '../utils/visual-style-prompt.js'

// 默认图片生成安全后缀：把"角色/场景"提示词从"剧情重现"重新框架为"电影概念艺术"，
// 以降低 Agnes 等内容审核服务的命中率。后缀里的关键词都是正向艺术语言，
// 避免直接说"no weapons / no blood"（这种否定式有时候反而会强化主题词）。
// 真正的根治仍需要 LLM 改写器（按敏感词动态重写 prompt），
// 那是后话 — 至少这个 suffix 把"血腥/医疗/武打"类 false positive 概率压下来。
export const DEFAULT_IMAGE_SAFETY_SUFFIX = `, ${LEGACY_CINEMATIC_TAIL}`

interface GenerateImageParams {
  storyboardId?: number
  dramaId?: number
  sceneId?: number
  characterId?: number
  propId?: number
  prompt: string
  negativePrompt?: string
  model?: string
  size?: string
  referenceImages?: string[]
  frameType?: string
  /** ★ msg-20261207-024 组 E: 生图记录的业务类型 (例: 'style_thumbnail' 画风样例图) —— 现有列, 全库原本为空 */
  imageType?: string | null
  /** ★ msg-20261207-024 组 E: 画风 slug (组 E 用来按风格查样例图) —— 现有列, 全库原本为空 */
  style?: string | null
  /**
   * ★ msg-20261224-009 (AC1/AC5): 固定 seed —— 落进 image_generations.seed (既有列, 之前没人写)。
   *   ★ 用途: 事后核对当时用的是哪组参数 (同参数可重跑一组对照)。
   *   ★ provider 无确定性承诺 (ali-image 自掷随机 seed / ComfyUI huno 一律不传 seed /
   *     只有 agnes / grsai 尊重 record.seed) ⇒ 本单只负责【落库可查】, 不承诺结果逐字一致。
   */
  seed?: number | null
  configId?: number
}

/**
 * ★ msg-20261211-008: 本集锁定的生图配置 —— 按 storyboard 反查 episode.image_config_id。
 * 改前只有 route 层会回落（镜头图/角色/道具/场景 route 都传了），任何一个入口漏传
 *   就直接落到 getActiveConfig ⇒ 同一集里出现两套模型代次。
 */
function resolveEpisodeLockedImageConfigId(storyboardId?: number): number | null {
  if (!storyboardId) return null
  const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).all()
  if (!sb) return null
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, sb.episodeId)).all()
  if (ep?.imageConfigId == null) return null
  return ep.imageConfigId
}

/**
 * ★ msg-20261211-008: prompt 语言出口统一英文 —— 【落库前】翻译。
 *
 * 【为什么】改前库里存的是【中文 rewrite 原文】（英文只活在 worker 的内存里）：
 *   生产 ep40 实测 75 条生图记录里有 5 条落库 prompt 正文是中文
 *   （image_generations 912/914/921/964/970）⇒ 同一集里有的帧正文是中文、有的帧是英文，
 *   038 的 prompt 查看/编辑框显示的就是落库这一份。
 * ★ 口径: 中文只在【内部/诊断】用途（flow-log 里留原文），落库的与送模型的都必须是英文。
 * ★ 翻译不成 ⇒ 抛错中止（绝不把中文 prompt 落库或送给模型）。
 */
/**
 * ★ msg-20261218-005 (piweb 修改): 软化时要保护的【名字】—— 角色名 + 形态标签。
 *
 * 事故: 角色 103（画皮女·鬼形态）的形态名被翻成 "Ghost Form",
 *   软化把 Ghost 换成 "a lone translucent figure…" ⇒ 角色身份被洗淡（知识库明确写过别把画皮女洗成普通人）。
 * 做法: 从 image_generations → characters 取名字, "画皮女·鬼形态" 拆成两段都保护; 引擎把它们当【硬保护词】。
 */
function loadProtectedNamePhrases(generationId: number): string[] {
  try {
const [gen] = db.select().from(schema.imageGenerations)
  .where(eq(schema.imageGenerations.id, generationId)).all()
const characterId = (gen as any)?.characterId
if (!characterId) return []
const [ch] = db.select().from(schema.characters)
  .where(eq(schema.characters.id, Number(characterId))).all()
const name = String((ch as any)?.name || '').trim()
if (!name) return []
const phrases = [name]
for (const part of name.split(/[·・]/).map(x => x.trim()).filter(Boolean)) {
  if (part.length >= 2 && !phrases.includes(part)) phrases.push(part)
}
return phrases
  } catch {
return []
  }
}


async function ensureEnglishPrompt(prompt: string): Promise<string> {
  const text = String(prompt || '')
  if (!text || !hasNonEnglishOutsideScreenText(text)) return text
  // ★ 画面内文字 (<screen_text>…</screen_text>) 是画面里要显示的中文 ⇒ 翻译时挖掉, 译完还原
  const masked = maskScreenText(text)
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const out = restoreScreenText(await translateImagePromptToEnglish(masked.text), masked.items)
      if (!hasChineseOutsideScreenText(out)) {
        // ★ 诊断留痕: 原文(中文)只进 flow-log, 不进库（库里存的是英文那一份）
        logTaskProgress('ImageTask', 'prompt-translated', {
          attempt,
          original: truncateForLog(text),
          translated: truncateForLog(out),
        })
        return out
      }
      logTaskWarn('ImageTask', 'translation-not-english', { attempt })
    } catch (err: any) {
      logTaskWarn('ImageTask', 'translation-failed', { attempt, error: err.message })
    }
  }
  throw new Error('提示词翻译成英文失败（已重试 1 次）—— 本次生图已中止（不把中文 prompt 落库或送给模型）')
}

export async function generateImage(params: GenerateImageParams): Promise<number> {
  const ts = now()
  // ★ Sprint 58 (PM msg-20261124-226): 生效顺序 (Q1=A 拍板)
  //   ① 页面显式选的 (params.model 存在 = 前端传的复合值 "configId:model") → 用它
  //   ② 【全局图片默认】→ 连配置一起换 (nano-banana → grsai 就属于这种: 换模型必须换 provider)
  //   ③ 本集锁定的配置 (params.configId, 由 route 层从 episode.image_config_id 回落而来)
  //   ④ 激活配置的清单第一个 (现状)
  //   ★ 全局默认没配 → ③④ 与改动前【逐字一致】。
  //   ★ 放 service 层 → 角色/场景/道具/镜头/宫格/批量 七个入口一次覆盖。
  const explicitModel = (params.model || '').trim()
  const globalDefault = explicitModel ? null : getGlobalDefaultModel('image')
  // ★ msg-20261211-008: 【本集锁定的配置】—— route 层没传时, service 层自己按 storyboard 反查
  //   (改前: 没传就直接落到 getActiveConfig ⇒ 同一集里传了/没传 configId 的入口落到两套配置 = 两代模型混排)
  const episodeLockedConfigId = params.configId ?? resolveEpisodeLockedImageConfigId(params.storyboardId)
  const episodeLockedCfg = episodeLockedConfigId != null ? getConfigById(episodeLockedConfigId) : null
  // 现有回落: 只有真的要用它时才去查（getActiveConfig 会写 flow-log）
  const activeCfg = (episodeLockedConfigId == null || params.configId == null) ? getActiveConfig('image') : null
  // ★ msg-20261211-008: 模型/配置解析收敛到【单一事实源】(utils/image-model-policy.ts)
  //   生效顺序 = 页面显式选择 > 全局默认 > 本集锁定 > 现有回落 (PM 2026-12-12 拍板)
  const modelFacts: ImageModelFacts = {
    explicitModel: explicitModel || null,
    explicitConfigId: params.configId ?? null,
    globalDefault: globalDefault ? { configId: globalDefault.configId, model: globalDefault.model } : null,
    episodeLockedConfigId: episodeLockedCfg?.configId ?? null,
    activeConfigId: activeCfg?.configId ?? null,
    configModels: {
      ...(episodeLockedCfg ? { [episodeLockedCfg.configId as number]: episodeLockedCfg.model } : {}),
      ...(activeCfg ? { [activeCfg.configId as number]: activeCfg.model } : {}),
    },
  }
  const resolution = resolveImageModel(modelFacts)
  const config = resolution.configId != null ? getConfigById(resolution.configId) : activeCfg
  if (!config) {
    throw new Error(globalDefault
      ? `全局图片默认指向的配置 (id=${globalDefault.configId}) 不可用 (可能已停用) —— 请到设置页改默认模型配置`
      : 'No active image AI config')
  }
  // ★ 落库的 model 必须反映【实际生效】的那一套 (不是清单第一个)
  const effectiveModel = resolution.model
  logTaskProgress('ImageTask', 'model-resolved', {
    source: resolution.source,
    configId: resolution.configId,
    model: effectiveModel,
    provider: config.provider,
  })

  // ★ 单 002 T3: 没传 size → 按【剧集画幅】映射尺寸 (9:16 → 1080x1920; 16:9 → 1920x1080 = 改动前默认)
  //   dramaId 缺失时按 storyboardId 反查 (各入口本来就传了 dramaId, 这里只兜底)
  const resolvedDramaId = params.dramaId ?? lookupDramaIdByStoryboardId(params.storyboardId) ?? undefined
  const effectiveSize = params.size || imageSizeForAspect(getDramaAspectRatio(resolvedDramaId))

  // ★ msg-20261207-027: 负面词通道 —— 按剧集画风取 negative preset + 灵异/猎奇追加拦截词。
  //   路由侧可以显式传 (routes/images.ts); 没传就在这里按 drama.style 兜底算一份 ⇒
  //   所有图片入口 (角色/场景/道具/镜头/宫格) 的 image_generations.negative_prompt 都非空。
  const negativeBase = (params.negativePrompt || '').trim() || buildNegativePrompt(getDramaStyle(resolvedDramaId))
  // ★ msg-20261209-040: 把【正向 prompt 里的反向清单型措辞】也并进 negative_prompt ——
  //   这些否定项统一由负词通道承担 (正向通道里反复提『被排除的对象』= 反向诱导模型)。
  //   ★ 落库这列照旧写 (QA 只读查 image_generations.negative_prompt) ⇒ 这些措辞可查。
  const negativeListProbe = stripNegativeListPhrases(params.prompt)
  const effectiveNegativePrompt = mergeNegativePrompts(negativeBase, negativeListProbe.stripped)

  // ★ msg-20261211-008: 【落库前】把 prompt 翻成英文 —— 落库的那份与送模型的那份都是英文
  const promptForDb = await ensureEnglishPrompt(params.prompt)

  const res = db.insert(schema.imageGenerations).values({
    storyboardId: params.storyboardId,
    dramaId: params.dramaId,
    sceneId: params.sceneId,
    characterId: params.characterId,
    propId: params.propId,
    prompt: promptForDb,
    negativePrompt: effectiveNegativePrompt,
    model: effectiveModel,
    provider: config.provider,
    size: effectiveSize,
    frameType: params.frameType,
    imageType: params.imageType ?? null,
    style: params.style ?? null,
    // ★ msg-20261224-009 (AC5): seed 落库 (既有列) ⇒ 事后可查这组参数
    seed: params.seed != null && Number.isFinite(Number(params.seed)) ? Number(params.seed) : null,
    referenceImages: params.referenceImages ? JSON.stringify(params.referenceImages) : null,
    status: 'processing',
    createdAt: ts,
    updatedAt: ts,
  }).run()

  const lastId = Number(res.lastInsertRowid)
  logTaskStart('ImageTask', 'enqueue', {
    id: lastId,
    provider: config.provider,
    storyboardId: params.storyboardId,
    sceneId: params.sceneId,
    characterId: params.characterId,
    propId: params.propId,
    frameType: params.frameType,
    model: effectiveModel,
  })
  logTaskPayload('ImageTask', 'enqueue params', {
    id: lastId,
    config: {
      provider: config.provider,
      model: effectiveModel,
      baseUrl: config.baseUrl,
    },
    params,
  })
  processImageGeneration(lastId, config).catch(err => {
    logTaskError('ImageTask', 'process', { id: lastId, error: err.message })
    console.error(`Image generation ${lastId} failed:`, err)
  })
  return lastId
}

async function processImageGeneration(id: number, config: AIConfig) {
  const adapter = getImageAdapter(config.provider)

  try {
    const rows = db.select().from(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).all()
    const record = rows[0]
    if (!record) return

    // ★ msg-20261207-027: 内容审核拒绝 → 【软化后重试 1 次】(上限写死, 防扣费放大)。
    //   状态机是纯函数 runImageGenerationAttempts —— 服务端与离线断言共用同一个实现 (AC7 / AC8 / AC13)。
    //   ★ 现状 (id=847 → id=850): 被拒后重试用的是【没变过的 prompt】⇒ 白跑一次 92 秒 + 扣了又退。
    // ★ 翻译结果缓存 —— 软化重试复用同一份英文提示词 ⇒ 重试【不会多调一次文本模型】
    const promptCache: { english: string | null } = { english: null }
    // ★ msg-20261208-037: 软化前原文的缓存 —— 第二次请求要送的那份 prompt 与上一次逐字可比 (AC3)。
    const baseCache: { text: string | null } = { text: null }
    // ★ msg-20261209-039: 软化命中明细缓存 —— 落库错误信息要能指到【哪一类 / 原文哪一段】(AC5)。
    const softenCache: { applied: SoftenAppliedEntry[] | null } = { applied: null }
    // ★ msg-20261211-004: 事前改写的命中明细（落库错误信息要指到【哪一段/哪个词】, AC3）
    const scareCache: { applied: ScareWordApplied[] | null } = { applied: null }
    const attemptResult = await runImageGenerationAttempts(
      (ctx) => runSingleImageAttempt(id, config, adapter, ctx, promptCache, baseCache, softenCache, scareCache),
      {
        // ★ msg-20261208-037 AC3: 软化后【一个字符都没变】⇒ 状态机跳过第二次请求 (不白跑)。
        //   实测 (2026-12-08 id=882): attemptIndex 0/1 的 prompt 逐字相同 ⇒ 白跑一次请求。
        resolveRetryPrompt: async () => {
          const base = await resolveBasePrompt(id, promptCache, baseCache)
          if (!base) return null
          // ★ msg-20261218-005: 带上角色名/形态名保护（避免像 "Ghost Form" 那样被洗掉身份）
          return softenImagePrompt(base, { protectedPhrases: loadProtectedNamePhrases(id) }).text
        },
      },
    )

    const outcome = attemptResult.outcome
    if (outcome.ok) return // 成功路径自己已经把状态写成 completed 了

    // 失败落库: 内容审核 ⇒ moderation_blocked (前端给明确提示, 不是一句『生成失败』); 其它 ⇒ failed
    const isModeration = outcome.moderationRejected === true
    // ★ msg-20261208-037 AC3: 软化没命中 (逐字没变) ⇒ 第二次请求被跳过 ⇒ 文案说清『没软化成功』。
    const errorHead = isModeration
      ? (attemptResult.softenNoop ? MODERATION_SOFTEN_NOOP_MESSAGE : MODERATION_BLOCKED_MESSAGE)
      : (outcome.error || 'Generation failed')
    // ★ msg-20261208-037 AC4: 被拒时把【本次实际送模型的完整 prompt】带进错误信息 ——
    //   用户不用再人肉翻 flow-log 就能看到是哪一句踩了雷。
    const sentPrompt = String(outcome.sentPrompt || '')
    // ★ msg-20261209-039 AC5: 错误信息里追加【本次软化命中的措辞】——
    //   指到【哪一类 / 原文哪一段】; 没命中时明确说『未命中任何已声明的软化类别』。
    const hitSection = isModeration
      ? `\n\n${MODERATION_HIT_SECTION_HEADER}\n${describeSoftenHits(softenCache.applied || [])}`
      : ''
    // ★ msg-20261211-004 (AC3): 事前改写命中也要可查 —— 指到【哪一段/哪个词】被换成了什么。
    const scareHitSection = isModeration && scareCache.applied?.length
      ? `\n\n${SCARE_WORD_HIT_SECTION_HEADER}\n${describeScareWordHits(scareCache.applied || [])}`
      : ''
    // ★ msg-20261210-044: 面部三视图被内容审核拒绝时, 错误信息要【指出是角色档案的哪一段】触发的
    //   (泛泛一句『请手动调整』用户不知道该改档案哪里)。
    //   ★ 只列出本次实际送进 prompt 的档案 face/hair/body 三段原文 + 逐段标注 ⇒ 用户自己判断哪段有词。
    //   ★ 不建『恐怖词表』、不做任何替换 (PM do_not_touch: 把档案里的恐怖词硬加进软化替换表
    //     会把『画皮女』洗成普通人, 语义就错了)。
    let archiveSection = ''
    // ★ msg-20261210-047 (AC5): 扩展到【任何带 characterId 的生图】——
    //   镜头图也会复述角色档案的措辞 (实测 ep40 镜27 尾帧 id=969 moderation_blocked),
    //   被拒时同样要告诉用户【是档案的哪一段】。
    if (isModeration && record?.characterId) {
      try {
        const [charRow] = db.select({ appearancePermanent: schema.characters.appearancePermanent, name: schema.characters.name })
          .from(schema.characters)
          .where(eq(schema.characters.id, record.characterId))
          .all()
        const segs = archiveIdentitySegmentList(charRow?.appearancePermanent)
        if (segs.length) {
          archiveSection = `\n\n${MODERATION_ARCHIVE_SECTION_HEADER}\n`
            + `本次送进模型的角色档案片段 (${charRow?.name || ''}) —— 若被内容审核拒绝, 请逐段检查下面哪一段需要改:\n`
            + segs.map(s2 => `- ${s2}`).join('\n')
            // ★ msg-20261210-047: 镜头图只注入档案的一部分维度 (拍不到脸 ⇒ 不注入 face 段),
            //   这里列的是角色档案的相关段落, 用于定位要改哪一处。
            + `\n- (该镜只注入了其中一部分维度; 拍不到脸的镜头不会注入 face 段)`
        }
      } catch (err) {
        logTaskWarn('ImageTask', 'archive-segment-read-failed', { error: (err as Error).message })
      }
    }
    const errorMsg = (isModeration && sentPrompt)
      ? `${errorHead}${hitSection}${scareHitSection}${archiveSection}\n\n${MODERATION_PROMPT_SECTION_HEADER}\n${sentPrompt}`
      : (isModeration ? `${errorHead}${hitSection}${scareHitSection}${archiveSection}` : errorHead)
    const failureStatus = isModeration ? MODERATION_BLOCKED_STATUS : 'failed'
    logTaskError('ImageTask', 'process', {
      id,
      provider: config.provider,
      error: errorMsg,
      moderationBlocked: isModeration,
      requestCount: attemptResult.requestCount,
      moderationRetries: attemptResult.moderationRetries,
      softenNoop: attemptResult.softenNoop === true,
      sentPrompt,
    })
    db.update(schema.imageGenerations)
      .set({ status: failureStatus, errorMsg, updatedAt: now() })
      .where(eq(schema.imageGenerations.id, id))
      .run()
    markRelatedTablesFailed(record, errorMsg, failureStatus)
  } catch (err: any) {
    logTaskError('ImageTask', 'process', { id, provider: config.provider, error: err.message })
    const rows = db.select().from(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).all()
    const record = rows[0]
    db.update(schema.imageGenerations)
      .set({ status: 'failed', errorMsg: err.message, updatedAt: now() })
      .where(eq(schema.imageGenerations.id, id))
      .run()
    markRelatedTablesFailed(record, err.message)
  }
}

/**
 * ★ msg-20261208-037: 构造【本次实际送模型的 prompt】(翻译 + 剥 <screen_text> 标签)。
 *
 * 为什么要抽出来:
 *   软化重试的白跑防护 (AC3) 要求【第二次要送的那份 prompt】与【上一次实际送出的那份】
 *   逐字可比 ⇒ 两者必须出自同一个函数、同一份缓存 (纯函数 + 确定性 ⇒ 比出来的结果可信)。
 *   翻译结果仍复用 promptCache.english ⇒ 重试【不会多调一次文本模型】(027 的既有口径不变)。
 */
async function resolveBasePrompt(
  id: number,
  promptCache: { english: string | null },
  baseCache: { text: string | null },
): Promise<string> {
  if (baseCache.text !== null) return baseCache.text
  const genRows = db.select().from(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).all()
  const genRecord = genRows[0]
  // 提示词翻译兜底: 非英文 prompt 先翻译成英文再发给上游(nano-banana/Agnes 等)。
  // 中文/日文等非英文 prompt 在大多数 diffusion 模型上效果差,翻译成英文提升出图质量。
  // 跟 video-generation.ts:113 同模式;失败 non-fatal,fallback 到原文。
  let finalPrompt = genRecord?.prompt || ''
  // ★ msg-20261211-008: 翻译闸门只看【画面内文字之外】的非英文（<screen_text> 里的中文是允许的, 不重复翻译）
  if (finalPrompt && hasNonEnglishOutsideScreenText(finalPrompt)) {
    if (promptCache.english) {
      // ★ msg-20261207-027: 软化重试复用第一次的翻译结果 ⇒ 不重复调文本模型 (不多烧一次额度)
      finalPrompt = promptCache.english
    } else {
      // ★ Sprint 31 追加 (PM msg-20261102-137): 画面内文字 (<screen_text> 块) 先换成 ASCII 占位符,
      //   翻译完再还原 —— 否则手机屏上的「501，王阿姨…」会被翻成英文, 剧情线索读不出来。
      const maskedScreen = maskScreenText(finalPrompt)
      let translated = ''
      // ★ msg-20261211-008: 翻译最多试 2 次（1 次重试）—— 翻译不成就不算成功
      for (let attempt = 1; attempt <= 2; attempt++) {
        try {
          logTaskProgress('ImageTask', 'translating-prompt', { id, attempt, original: truncateForLog(finalPrompt) })
          const out = restoreScreenText(await translateImagePromptToEnglish(maskedScreen.text), maskedScreen.items)
          if (hasChineseOutsideScreenText(out)) {
            // ★ 翻译结果里画面内文字之外还有中文 ⇒ 不算翻译成功（重试一次）
            logTaskWarn('ImageTask', 'translation-not-english', { id, attempt })
            continue
          }
          translated = out
          break
        } catch (err: any) {
          logTaskWarn('ImageTask', 'translation-failed', { id, attempt, error: err.message })
        }
      }
      if (!translated) {
        // ★ msg-20261211-008: 翻译不成 ⇒ 绝不把中文 prompt 送给模型（改前是 non-fatal, 直接送中文原文）
        throw new Error('提示词翻译成英文失败（已重试 1 次）—— 本次生图已中止（不把中文 prompt 送给模型）')
      }
      finalPrompt = translated
      promptCache.english = finalPrompt
      logTaskProgress('ImageTask', 'translated-prompt', { id, translated: truncateForLog(finalPrompt) })
      // ★ msg-20261211-008: 这里【不写回库里】—— 027/004 的守护: 库里的原文不许被改写。
      //   落库那一份在【insert 之前】就已经翻成英文了（见 ensureEnglishPrompt）；这一段只是老数据/其它入口的安全网。
    }
  }
  // ★ Sprint 31: 去掉 <screen_text> 标签, 只留中文原文发给图片模型 (模型看到的是干净的文字, 不是标签)
  if (finalPrompt) finalPrompt = stripScreenTextTags(finalPrompt)
  baseCache.text = finalPrompt
  return finalPrompt
}

/**
 * ★ msg-20261207-027: 一次【完整的生图尝试】(提交 + 轮询)。
 *
 * ctx.moderationRetry = true ⇒ 这次是【内容审核软化重试】, 出参提示词走替换表软化 (只改送给模型的这份, 不写回库里的原文)。
 * 返回的 outcome 只描述【这一次的结局】, 要不要再试由外层 runImageGenerationAttempts 决定。
 */
/**
 * ★ msg-20261211-006 (QA 追加项 ①/④): 本镜的【文字事实】——
 *   transitionKind（连续性 A/B 类的唯一依据）+ 原始中文描述/动作（青色判定的依据）。
 */
function resolveShotTextFacts(storyboardId: number | null | undefined): {
  transitionKind: string
  description: string
  action: string
} {
  const empty = { transitionKind: '', description: '', action: '' }
  if (!storyboardId) return empty
  try {
    const rows = db.select({
      transitionKind: schema.storyboards.transitionKind,
      description: schema.storyboards.description,
      action: schema.storyboards.action,
    }).from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).all()
    const sb: any = rows[0]
    if (!sb) return empty
    return {
      transitionKind: String(sb.transitionKind || ''),
      description: String(sb.description || ''),
      action: String(sb.action || ''),
    }
  } catch {
    return empty
  }
}

async function runSingleImageAttempt(
  id: number,
  config: AIConfig,
  adapter: ImageProviderAdapter,
  ctx: { attemptIndex: number; moderationRetry: boolean },
  promptCache: { english: string | null },
  baseCache: { text: string | null },
  // ★ msg-20261209-039: 软化命中明细的落点 —— 软化重试真正发生的那一次才写进去
  softenCache: { applied: SoftenAppliedEntry[] | null },
  scareCache?: { applied: ScareWordApplied[] | null },
): Promise<ImageAttemptOutcome> {
  // ★ 上游临时错误 (网络抖动 / 模型维护中) 的重试次数 —— 与内容审核软化重试是两套机制, 别混
  const MAX_TRANSIENT_RETRIES = 3

  for (let attempt = 0; attempt < MAX_TRANSIENT_RETRIES; attempt++) {
    const genRows = db.select().from(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).all()
    const genRecord = genRows[0]
    if (!genRecord) return { moderationRejected: false, ok: true }
    logTaskProgress('ImageTask', 'build-request', {
      id,
      provider: config.provider,
      storyboardId: genRecord.storyboardId,
      sceneId: genRecord.sceneId,
      characterId: genRecord.characterId,
      propId: genRecord.propId,
      frameType: genRecord.frameType,
      attemptIndex: ctx.attemptIndex,
    })

    try {
      // ★ msg-20261208-037: prompt 的构造抽到 resolveBasePrompt —— 软化重试【要送的那份】与
      //   【上一次实际送出的那份】出自同一个函数 ⇒ 逐字可比 (AC3 白跑防护的前提)。
      let finalPrompt = await resolveBasePrompt(id, promptCache, baseCache)

      // ★ msg-20261211-006: 文本口径钉死 —— ① 地名 token ② 青色译 emerald ③ 连续性单一事实源
      //   ④ 正文重复的景别措辞只留一处 + 长度上限（超限先删【角色全要素复述】, 绝不截断画风/硬约束段）。
      if (finalPrompt) {
        // ★ msg-20261211-006 (QA 追加项 ①/④): 判定源必须是【该镜的事实】——
        //   · transition_kind（连续性 A/B 类的唯一依据）
        //   · 原始中文源（storyboard.description/action + 翻译前的中文 prompt）
        //     ★ 不能用 genRecord.prompt（那是翻译后的英文, 不含汉字青/翠 ⇒ 青色判定永远不触发）
        const shotFacts = resolveShotTextFacts(genRecord.storyboardId)
        const chineseSource = [shotFacts.description, shotFacts.action, baseCache.text].filter(Boolean).join(' ')
        const place = normalizePlaceTokens(finalPrompt)
        const jade = normalizeJadeColorToken(place.text, { chineseSource })
        // ★ 连续性单一事实源: 按本镜 transition_kind 二选一（space⇒只留B类 / 连续镜⇒只留A类 / character_entry⇒两类都删）
        const continuity = applyContinuitySingleSource(jade.text, { transitionKind: shotFacts.transitionKind })
        const framing = dedupeFramingPhrases(continuity.text)
        const capped = enforcePromptLength(framing.text, { limit: 2200 })
        if (place.applied.length || jade.applied.length || continuity.removed.length
          || framing.removed.length || capped.removed.length) {
          finalPrompt = capped.text
          logTaskWarn('ImageTask', 'text-tokens-normalized', {
            id,
            attemptIndex: ctx.attemptIndex,
            transitionKind: shotFacts.transitionKind,
            place: place.applied,
            jade: jade.applied,
            continuityRemoved: continuity.removed.length,
            framingRemoved: framing.removed.length,
            lengthRemoved: capped.removed.length,
            stillOverLimit: capped.overLimit,
            length: capped.text.length,
          })
        }
      }

      // ★ msg-20261211-004: 【事前改写】惊吓词 → 美术词 —— 在【送模型之前】就把会触发内容策略的措辞换掉。
      //   ★ 只作用【镜头图】链路 (storyboardId 非空 = 镜头首尾帧): 面部三视图/角色立绘/场景图/道具图不碰
      //     (AC5: 脸图要的就是脸, 改它会把角色画成另一个人)。
      //   ★ 只改【这一次送给模型的提示词】, 库里的原文一个字不动。
      //   ★ 与 msg-20261210-047 的【软化兜底】是两层: 本层是第一层(每个请求都做), 软化是第二层(被拒后最多 1 次)。
      if (finalPrompt && genRecord.storyboardId) {
        const scared = replaceScareWords(finalPrompt)
        if (scared.applied.length) {
          finalPrompt = scared.text
          if (scareCache) scareCache.applied = scared.applied
          logTaskWarn('ImageTask', 'scare-words-replaced', {
            id,
            attemptIndex: ctx.attemptIndex,
            applied: scared.applied.map(a => ({ ruleId: a.ruleId, term: a.term, replacement: a.replacement, count: a.count })),
            replacedPreview: truncateForLog(scared.text),
            hint: '惊吓词已在送模型前换成等价美术词（治本层; 被拒后的软化重试仍保留 1 次）',
          })
        }
      }

      // ★ msg-20261218-005 (piweb 修改): 【预防性】裸露类软化 —— 组装完 prompt、送模型之前先治一遍。
      //   为什么: 裸露/无衣物是【确定性违规】(不是审核随机波动), 被拒后才软化 = 每次白跑一次请求。
      //   只治 nudity 类; 恐怖/血腥类仍保留"被拒后软化 1 次"的既有策略(那些过度软化会伤画面语义)。
      if (finalPrompt) {
        const pre = softenNudityPrompt(finalPrompt, { protectedPhrases: loadProtectedNamePhrases(id) })
        if (pre.changed) {
          finalPrompt = pre.text
          logTaskWarn('ImageTask', 'nudity-preemptive-soften', {
            id,
            attemptIndex: ctx.attemptIndex,
            applied: pre.applied.map(a => ({ ruleId: a.ruleId, term: a.term, category: a.category })),
            preview: truncateForLog(pre.text),
            hint: '裸露/无衣物类措辞在【送审前】已改写（不靠被拒后的重试），省一次白跑请求',
          })
        }
      }

      // ★ msg-20261207-027: 软化替换 —— 只作用【这一次送给模型的提示词】, 不改写库里的任何原文字段。
      //   第 1 次请求用原始 prompt; 第 2 次 (软化重试) 才用替换表处理过的 prompt。
      if (ctx.moderationRetry && finalPrompt) {
        const softened = softenImagePrompt(finalPrompt, { protectedPhrases: loadProtectedNamePhrases(id) })
        finalPrompt = softened.text
        // ★ msg-20261209-039: 命中明细留下来 —— 落库错误信息要指到【哪一类 / 原文哪一段】(AC5)。
        //   这里才是【真正送出去的那一次】软化 ⇒ 记的是实际送模型的版本。
        softenCache.applied = softened.applied
        logTaskWarn('ImageTask', 'moderation-soften-applied', {
          id,
          attemptIndex: ctx.attemptIndex,
          applied: softened.applied.map(a => ({ ruleId: a.ruleId, term: a.term, category: a.category })),
          softenedPreview: truncateForLog(softened.text),
        })
      }

      let resolvedReferenceImages = await normalizeReferenceImages(genRecord.referenceImages)
      // ★ msg-20261211-005: 参考图 canonical 化 —— 同一场景/道具的历史版本一律换成【当前那张】。
      //   ★ 只换路径, 顺序与数量都不动 ⇒ 参考图优先级 / 6 张上限 / 各类挂载口径零回归 (AC4)。
      //   ★ 不改库里的 reference_images ⇒ 存量镜【重新生成】时自动走上 canonical, 库里原文保留 (AC2)。
      if (resolvedReferenceImages.length && genRecord.dramaId) {
        const catalog = await buildCanonicalReferenceCatalog(genRecord.dramaId)
        if (catalog.length) {
          const canonicalized = canonicalizeReferencePaths(resolvedReferenceImages, catalog)
          if (canonicalized.replaced.length) {
            logTaskWarn('ImageTask', 'reference-canonicalized', {
              id,
              attemptIndex: ctx.attemptIndex,
              replaced: canonicalized.replaced.map(r => ({ from: r.from, to: r.to, kind: r.kind, label: r.label })),
              external: canonicalized.external.length,
              hint: '历史版本的场景/道具参考图已换成【当前那张 canonical】(全片统一引用一张; 库里 reference_images 原文未动)',
            })
            resolvedReferenceImages = canonicalized.paths
          }
        }
      }
      // ★ msg-20261207-027: 负面词 —— provider 不接受这个字段时【静默忽略】(不塞进请求体), 照常出图。
      //   落库那列照旧写 (QA 只读查 image_generations.negative_prompt)。
      // ★ msg-20261209-040: provider 支持 negative 通道 ⇒ 正向 prompt 里的【反向清单型措辞】剥掉
      //   (它们已并进 negative_prompt); provider 不支持 ⇒ 正向【原样保留】——
      //   负词通道对它无效 (grsai 走 OpenAI 兼容接口, 请求体没有 negative 字段),
      //   硬剥就等于把这些约束彻底删掉 ⇒ 角色图会重新带文字 / 场景图会带人 (Sprint 24 fix_2 的 P0 回归)。
      //   ⇒ 零回归优先: 只在负词通道真的能生效时才剥。
      const supportsNegative = providerSupportsNegativePrompt(config.provider)
      const negativeListStrip = supportsNegative ? stripNegativeListPhrases(finalPrompt) : null
      const promptForProvider = negativeListStrip ? negativeListStrip.text : finalPrompt
      const negativeForProvider = supportsNegative
        ? (genRecord.negativePrompt || null)
        : null
      // ★ msg-20261209-040: 被剥掉的反向清单措辞并进送给 provider 的负词
      //   (正向通道不再提被排除的对象 ⇒ 负词通道统一承担)
      const negativeWithStripped = negativeForProvider
        ? mergeNegativePrompts(negativeForProvider, negativeListStrip?.stripped || [])
        : negativeForProvider
      // ★ msg-20261211-007 (AC4): provider 没有负词通道（生产用的 grsai 就是）⇒ 负词列写了也没人收
      //   ⇒ 把负词条目【显式写成正向排除】再送出去（约束不丢, 且不依赖 provider 支不支持负词）。
      const positiveWithNegative = negativeForProvider
        ? { prompt: promptForProvider, injected: '' }
        : injectNegativeAsPositive(promptForProvider, genRecord.negativePrompt)
      if (positiveWithNegative.injected) {
        logTaskWarn('ImageTask', 'negative-as-positive', {
          id,
          provider: config.provider,
          injected: positiveWithNegative.injected,
          hint: 'provider 不支持负词通道 ⇒ 负词已显式写成正向排除句（拆解侧存的 negative_prompt 不再被丢弃）',
        })
      }
      const { url, method, headers, body } = adapter.buildGenerateRequest(config, {
        id: genRecord.id,
        model: genRecord.model,
        prompt: positiveWithNegative.prompt,
        negativePrompt: negativeWithStripped,
        size: genRecord.size,
        frameType: genRecord.frameType,
        referenceImages: resolvedReferenceImages ? JSON.stringify(resolvedReferenceImages) : null,
      })
      logTaskProgress('ImageTask', 'request', {
        id,
        provider: config.provider,
        method,
        url: redactUrl(url),
        model: genRecord.model,
      })
      // ★ Sprint 28 Task A (PM msg-20261028-128): 参考图清单单独记一条 —— 接力参考是
      //   『上一镜的末帧』, QA 要能从 flow-log 看出本次用了哪几张图 (拿 URL 对 storyboards 的
      //   last_frame_image 就能认出是接力图)。原来只有 request payload 里的一大坨 body。
      logTaskProgress('ImageTask', 'reference-images', {
        id,
        count: resolvedReferenceImages?.length ?? 0,
        images: resolvedReferenceImages || [],
      })
      logTaskPayload('ImageTask', 'request payload', {
        id,
        method,
        url,
        headers,
        body,
      })

      const resp = await fetch(url, {
        method,
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(600_000),
      })

      if (resp.ok) {
        const respText = await resp.text()
        let result: any = null
        try {
          result = JSON.parse(respText)
        } catch (parseErr: any) {
          // JSON 解析失败(空 body / 非 JSON / 截断)— 记 body 帮后续诊断
          logTaskPayload('ImageTask', 'non-json-response', {
            id,
            status: resp.status,
            contentType: resp.headers.get('content-type'),
            body: respText.slice(0, 800),
            error: parseErr.message,
          })
          throw new Error(`Provider returned non-JSON (status ${resp.status}, content-type=${resp.headers.get('content-type')}): ${respText.slice(0, 200)}`)
        }
        logTaskPayload('ImageTask', 'response payload', { id, provider: config.provider, result })
        const { isAsync, taskId, imageUrl } = adapter.parseGenerateResponse(result)

        if (!isAsync && imageUrl) {
          db.update(schema.imageGenerations)
            .set({ imageUrl, status: 'processing', updatedAt: now() })
            .where(eq(schema.imageGenerations.id, id))
            .run()
          logTaskProgress('ImageTask', 'sync-complete', { id, imageUrl })
          await handleImageComplete(id, config.provider, imageUrl)
          return { moderationRejected: false, ok: true, sentPrompt: finalPrompt }
        }

        if (!isAsync && !imageUrl) {
          const b64 = adapter.extractImageBase64(result)
          if (b64) {
            logTaskProgress('ImageTask', 'sync-base64-complete', { id, mimeType: b64.mimeType })
            await handleImageCompleteBase64(id, config.provider, b64.data, b64.mimeType)
            return { moderationRejected: false, ok: true, sentPrompt: finalPrompt }
          }
          throw new Error('No image URL or base64 data in response')
        }

        // 异步模式
        db.update(schema.imageGenerations)
          .set({ taskId, status: 'processing', updatedAt: now() })
          .where(eq(schema.imageGenerations.id, id))
          .run()
        logTaskProgress('ImageTask', 'poll-start', { id, taskId, provider: config.provider })
        if (adapter.provider === 'vidu') {
          logTaskProgress('ImageTask', 'webhook-wait', { id, taskId, provider: adapter.provider })
          return { moderationRejected: false, ok: true, sentPrompt: finalPrompt }
        }
        const pollOutcome = await pollImageTask(id, config, taskId!)
        if (pollOutcome?.moderationRejected) {
          // ★ 内容审核拒绝 (grsai 之类是『提交成功、轮询时判 violation』) —— 交外层决定要不要软化重试
          return { moderationRejected: true, error: pollOutcome.error, sentPrompt: finalPrompt }
        }
        if (pollOutcome?.failed) {
          return { moderationRejected: false, error: pollOutcome.error, sentPrompt: finalPrompt }
        }
        return { moderationRejected: false, ok: true, sentPrompt: finalPrompt }
      }

      // 非 2xx 响应
      const errText = await resp.text().catch(() => '')

      // ★ msg-20261207-027: 内容审核拒绝 —— 交外层状态机 (用软化后的 prompt 再试 1 次)。
      //   与网络/扣费/参数错误分开: 只有这一类才走软化重试 (AC10)。
      if (isModerationRejection({ status: resp.status, text: errText })) {
        logTaskWarn('ImageTask', 'moderation-rejected', {
          id,
          attemptIndex: ctx.attemptIndex,
          status: resp.status,
          error: errText.slice(0, 240),
          dramaId: genRecord.dramaId,
          storyboardId: genRecord.storyboardId,
          sceneId: genRecord.sceneId,
          propId: genRecord.propId,
          characterId: genRecord.characterId,
        })
        return { moderationRejected: true, error: errText, sentPrompt: finalPrompt }
      }

      // ★ Sprint 41 T1 (PM msg-20261113-175): 临时性判定 = 状态码 OR 文本形式
      //   (『模型维护中』这类 provider 业务错误不在状态码表里 → 以前直接判死)
      const cls = classifyProviderError(errText, resp.status)
      if (!cls.retryable) {
        return { moderationRejected: false, error: `API error ${resp.status}: ${errText}`, sentPrompt: finalPrompt }
      }

      logTaskWarn('ImageTask', 'transient-error-retry', {
        id,
        attempt: attempt + 1,
        status: resp.status,
        body: errText.slice(0, 240),
        reason: cls.reason,
        matched: cls.matched,
      })
      if (attempt < MAX_TRANSIENT_RETRIES - 1) {
        await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt)))
      }
    } catch (err: any) {
      // 网络层异常也重试
      const lastErrText = err?.message || String(err)
      logTaskWarn('ImageTask', 'fetch-network-retry', { id, attempt: attempt + 1, error: lastErrText })
      if (attempt < MAX_TRANSIENT_RETRIES - 1) {
        await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt)))
        continue
      }
      return { moderationRejected: false, error: lastErrText }
    }
  }
  // 临时错误重试用尽 —— 旧行为会卡在 processing (前端一直转圈, 直到自己的超时); 现在明确落终态
  return {
    moderationRejected: false,
    error: `Provider kept returning temporary errors after ${MAX_TRANSIENT_RETRIES} attempts`,
  }
}

// 统一失败回写：当 image_generation 标记 failed 时，同步回写关联主表(status=failed)，
// 让前端 watchAsyncResult 能正确识别终态并停止轮询。
// 注意：scenes 有 status 但无 errorMsg，characters 两列都没有，storyboards 有 status 无 errorMsg。
function markRelatedTablesFailed(record: any, errorMsg: string, failureStatus: 'failed' | 'moderation_blocked' = 'failed') {
  const ts = now()
  if (record?.sceneId) {
    // ★ msg-20261207-027: 内容审核拦下时写 moderation_blocked —— 前端据此给明确提示 (不是泛泛的『生成失败』)
    db.update(schema.scenes).set({ status: failureStatus, updatedAt: ts })
      .where(eq(schema.scenes.id, record.sceneId)).run()
    logTaskProgress('ImageTask', 'failed-backfill-scene', { sceneId: record.sceneId })
  }
  if (record?.propId) {
    db.update(schema.props).set({ updatedAt: ts })
      .where(eq(schema.props.id, record.propId)).run()
    logTaskProgress('ImageTask', 'failed-backfill-prop', { propId: record.propId })
  }
  if (record?.storyboardId) {
    // storyboards 有 status，无 errorMsg
    const sbUpdate: Record<string, any> = { status: failureStatus, updatedAt: ts }
    if (record.frameType === 'first_frame') sbUpdate.firstFrameImage = null
    else if (record.frameType === 'last_frame') sbUpdate.lastFrameImage = null
    else sbUpdate.composedImage = null
    db.update(schema.storyboards).set(sbUpdate).where(eq(schema.storyboards.id, record.storyboardId)).run()
    logTaskProgress('ImageTask', 'failed-backfill-storyboard', { storyboardId: record.storyboardId })
  }
  // characters 表没有 status / errorMsg 列，跳过。
  // 角色图片失败时前端靠 imageAPI.get(genId) 的 pollImageGeneration 检测，不走 watchAsyncResult。
  if (record?.characterId) {
    logTaskProgress('ImageTask', 'skip-backfill-character', { characterId: record.characterId, reason: 'characters table has no status/errorMsg columns' })
  }
}

/**
 * ★ msg-20261207-023: 读该剧集的画风 (只读, 查不到就当没有 → 旧行为)。
 *   只在 content_policy_violation 的激进重试路径上用一次。
 */
function getDramaStyle(dramaId?: number | null): string | null {
  if (!dramaId) return null
  try {
    const [drama] = db.select({ style: schema.dramas.style })
      .from(schema.dramas).where(eq(schema.dramas.id, dramaId)).all()
    return drama?.style ?? null
  } catch {
    return null
  }
}


/**
 * ★ msg-20261211-005: 本集素材的 canonical 目录。
 *   · canonical = 该素材【当前那张】(scenes.image_url / props.image_url / characters.image_url)
 *   · paths      = 该素材的所有已知图片（当前 + 历史版本, 来自 image_generations 的产出记录）
 * ⇒ 组装参考图时, 历史版本一律换成 canonical ⇒ 全片统一引用一张。
 */
async function buildCanonicalReferenceCatalog(dramaId: number | null | undefined): Promise<CanonicalCatalogEntry[]> {
  if (!dramaId) return []
  try {
    const scenes = db.select({
      id: schema.scenes.id,
      location: schema.scenes.location,
      imageUrl: schema.scenes.imageUrl,
    }).from(schema.scenes).where(eq(schema.scenes.dramaId, dramaId)).all() as any[]
    const props = db.select({
      id: schema.props.id,
      name: schema.props.name,
      imageUrl: schema.props.imageUrl,
    }).from(schema.props).where(eq(schema.props.dramaId, dramaId)).all() as any[]
    const chars = db.select({
      id: schema.characters.id,
      name: schema.characters.name,
      imageUrl: schema.characters.imageUrl,
      faceImageUrl: schema.characters.faceImageUrl,
    }).from(schema.characters).where(eq(schema.characters.dramaId, dramaId)).all() as any[]
    // ★ 历史产出记录（同一素材更早的图）
    const history = db.select({
      sceneId: schema.imageGenerations.sceneId,
      propId: schema.imageGenerations.propId,
      characterId: schema.imageGenerations.characterId,
      imageType: schema.imageGenerations.imageType,
      localPath: schema.imageGenerations.localPath,
      imageUrl: schema.imageGenerations.imageUrl,
    }).from(schema.imageGenerations).all() as any[]
    // ★ 组装逻辑在纯函数里（可离线断言; ★ 脸图产出行不许被角色立绘条目认领）
    return buildCanonicalReferenceCatalogFromRows({ scenes, props, characters: chars, history })
  } catch (err: any) {
    logTaskWarn('ImageTask', 'canonical-catalog-fail', { dramaId, error: err?.message || String(err) })
    return []
  }
}

async function normalizeReferenceImages(raw: string | null | undefined): Promise<string[]> {
  if (!raw) return []
  let refs: string[] = []
  try {
    refs = JSON.parse(raw)
  } catch {
    refs = []
  }

  const deduped = Array.from(
    new Set(
      refs
        .map((item) => String(item || '').trim())
        .filter(Boolean),
    ),
  )

  // ★ msg-20261210-044: 角色类参考图集合 (角色立绘 / 面部三视图)
  const characterRefPaths = new Set<string>()
  try {
    const charRows = db.select({ imageUrl: schema.characters.imageUrl, faceImageUrl: schema.characters.faceImageUrl })
      .from(schema.characters)
      .all()
    for (const row of charRows) {
      for (const v of [row.imageUrl, row.faceImageUrl]) {
        const p = String(v || '').trim()
        if (!p) continue
        characterRefPaths.add(p.replace(/^\//, ''))
      }
    }
  } catch (err) {
    logTaskWarn('ImageTask', 'character-ref-scan-failed', { error: (err as Error).message })
  }

  const normalized = await Promise.all(deduped.map(async (value) => {
    if (value.startsWith('data:image/')) return value
    if (value.startsWith('static/') || value.startsWith('/static/')) {
      const localPath = value.startsWith('/static/') ? value.slice(1) : value
      const isCharacterRef = characterRefPaths.has(localPath)
      try {
        return await readImageAsCompressedDataUrl(localPath, {
          // ★ msg-20261210-044: 角色类参考图 (角色立绘 / 面部三视图) ⇒ 长边 ≥1536;
          //   其它参考图 (场景/道具/接力/本镜首尾帧) 仍 ≤768 (既有口径不变)。
          //   768px 下全身图里脸只占约 100px ⇒ 模型认不准脸 ⇒ 跨镜脸漂 + 脸图生成时也认不准。
          //   ★ 识别方式: 反查 characters 表的 image_url / face_image_url ⇒ 不改前端传参、不加 DB 列。
          maxWidth: isCharacterRef ? 1536 : 768,
          maxHeight: isCharacterRef ? 1536 : 768,
        })
      } catch (err) {
        logTaskWarn('ImageTask', 'reference-read-failed', { path: localPath, error: (err as Error).message })
        return null
      }
    }
    return value
  }))

  return normalized.filter((item): item is string => !!item).slice(0, 6)
}

async function pollImageTask(
  id: number,
  config: AIConfig,
  taskId: string,
): Promise<{ moderationRejected?: boolean; failed?: boolean; error?: string } | void> {
  const adapter = getImageAdapter(config.provider)
  const startedAt = Date.now()
  const maxDurationMs = 600_000
  // ★ [piweb] msg-20261221-010: 把【下载图片】耗掉的时长从轮询预算里扣掉。
  //   实测 (『综合测试』第 1 镜, 2026-12-21): 容器出网下载 2MB 要 118s (宿主机只要 1.8s) →
  //   上游早就出图了 (poll-complete 已打出 imageUrl), 却被 60s×3 的下载超时拖过 10 分钟轮询上限
  //   → 整轮判 poll-timeout → 图白生成 (钱白花)。生成和下载是两件事, 预算必须分开算。
  let downloadPausedMs = 0
  // 预查询记录一次,3 处失败分支共用。markRelatedTablesFailed 只需 sceneId/storyboardId/characterId/frameType
  // (这些字段 update 前后不变),所以查一次够了
  const [imageRecord] = db.select().from(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).all()
  // 指数退避轮询: 3s → 6s → 10s → 20s(封顶)。图片生成通常 5-30s 出图,
  // 起步快一点确认任务已被上游接受,后段拉长减轻 grsai/nano-banana 压力。
  const POLL_INTERVALS_MS = [3_000, 6_000, 10_000, 20_000]
  function getPollIntervalMs(attempt: number): number {
    const idx = Math.min(attempt - 1, POLL_INTERVALS_MS.length - 1)
    return POLL_INTERVALS_MS[idx]
  }

  for (let i = 0; i < 80; i++) {
    await new Promise(r => setTimeout(r, getPollIntervalMs(i + 1)))
    if (Date.now() - startedAt - downloadPausedMs >= maxDurationMs) {
      logTaskError('ImageTask', 'poll-timeout', { id, taskId, error: 'Polling exceeded 10 minutes' })
      const failMsg = 'Timeout: Polling exceeded 10 minutes'
      // ★ msg-20261207-027: 终态统一由上层落库 (内容审核那类还要先决定要不要软化重试)
      return { failed: true, error: failMsg }
    }
    try {
      const { url, method, headers } = adapter.buildPollRequest(config, taskId)
      logTaskProgress('ImageTask', 'poll-request', {
        id,
        taskId,
        provider: config.provider,
        method,
        url: redactUrl(url),
        attempt: i + 1,
      })
      const remainingMs = Math.max(1_000, maxDurationMs - (Date.now() - startedAt - downloadPausedMs))
      const resp = await fetch(url, {
        method,
        headers,
        signal: AbortSignal.timeout(remainingMs),
      })
      if (!resp.ok) continue
      const respText = await resp.text()
      let result: any = null
      try {
        result = JSON.parse(respText)
      } catch (parseErr: any) {
        // 轮询响应非 JSON — 记 body 等下次重试
        logTaskPayload('ImageTask', 'non-json-poll-response', {
          id,
          taskId,
          status: resp.status,
          contentType: resp.headers.get('content-type'),
          body: respText.slice(0, 500),
        })
        continue
      }

      const pollResp = adapter.parsePollResponse(result)

      if (pollResp.status === 'completed' && pollResp.imageUrl) {
        // 同样先落上游 URL 再下载
        db.update(schema.imageGenerations)
          .set({ imageUrl: pollResp.imageUrl, status: 'processing', updatedAt: now() })
          .where(eq(schema.imageGenerations.id, id))
          .run()
        logTaskSuccess('ImageTask', 'poll-complete', { id, taskId, imageUrl: pollResp.imageUrl })
        const downloadStartedAt = Date.now()
        let downloadOut: { downloadFailed?: boolean; error?: string } | void
        try {
          downloadOut = await handleImageComplete(id, config.provider, pollResp.imageUrl)
        } finally {
          downloadPausedMs += Date.now() - downloadStartedAt
        }
        if (downloadOut && downloadOut.downloadFailed) {
          // ★ [piweb] msg-20261221-010: 图【已经生成了】, 只是没下回本地 —— 不能说"生成失败"(会诱导用户重新扣费)
          logTaskError('ImageTask', 'download-failed-kept-remote', {
            id, taskId, imageUrl: pollResp.imageUrl, error: downloadOut.error,
            hint: '上游已出图并已落 image_url；重试生成会【直接复用这张图】只补下载, 不重复扣费',
          })
          return {
            failed: true,
            error: `图已生成，但本地下载失败（${downloadOut.error || 'timeout'}）。已保留上游图片地址，重试会直接复用这张图下载，不会重新生成、不重复扣费`,
          }
        }
        return
      }
      if (pollResp.status === 'completed' && adapter.provider === 'gemini') {
        // Gemini 可能返回 base64
        const b64 = adapter.extractImageBase64(result)
        if (b64) {
          logTaskSuccess('ImageTask', 'poll-base64-complete', { id, taskId, mimeType: b64.mimeType })
          await handleImageCompleteBase64(id, config.provider, b64.data, b64.mimeType)
          return
        }
      }
      if (pollResp.status === 'failed') {
        const rawErr = pollResp.error || 'Generation failed'
        // ★ msg-20261207-027: 内容审核拒绝 (grsai 之类是【提交成功、轮询时判 violation】, 拿不到 4xx) ——
        //   这里【不落终态】, 交上层用【软化后的 prompt】再试 1 次; 仍被拒才落 moderation_blocked。
        if (isModerationRejection({ text: rawErr })) {
          logTaskWarn('ImageTask', 'poll-moderation-rejected', {
            id, taskId, error: rawErr.slice(0, 240),
          })
          return { moderationRejected: true, error: rawErr }
        }
        // ★ Sprint 41 T1: 文本形式的临时错误 (『模型维护中』/『The model load is too high』)
        //   → 判成【可重试】并打标记 → 前端批量层会退避重试这一张 (而不是连锁缺帧)
        const cls = classifyProviderError(rawErr)
        const errorMsg = cls.retryable ? markRetryable(rawErr) : rawErr
        logTaskError('ImageTask', 'poll-failed', {
          id, taskId, error: errorMsg,
          retryable: cls.retryable, reason: cls.reason, matched: cls.matched,
        })
        // 上游明确失败:终态由上层统一落库 (避免被 catch 块当网络错误重试)
        return { failed: true, error: errorMsg }
      }
    } catch (err: any) {
      if (Date.now() - startedAt - downloadPausedMs >= maxDurationMs) {
        logTaskError('ImageTask', 'poll-timeout', { id, taskId, error: err.message })
        const failMsg = `Timeout: ${err.message}`
        // ★ msg-20261207-027: 终态统一由上层落库
        return { failed: true, error: failMsg }
      }
      logTaskWarn('ImageTask', 'poll-retry', { id, taskId, attempt: i + 1, error: err.message })
    }
  }
}

/**
 * ★ [piweb] msg-20261221-015: 生图成功后必须把 storyboard.status 里【上一次失败】的残留清掉。
 *
 * 【事故】(2026-12-22『打斗』同款镜)
 *   昨天首帧下载失败 → 后端把 storyboards.status 写成 'failed'（failed-backfill-storyboard）。
 *   今天重生成: 图【生成成功、帧字段也回填了】，但 status 还是 'failed' →
 *   前端轮询条件 `isImageGenerationFailedStatus(target.status)` 一上来就是 true
 *   ⇒ 立刻判「首尾帧生成失败」并退出轮询 ⇒ 用户看到"失败了"，而库里图是好的。
 * ★ 只清【失败/审核拦截】两种状态，其它状态一律不动（不干扰合成/视频链路）。
 */
const STALE_FAILURE_STATUSES = new Set(['failed', 'moderation_blocked', 'moderation-blocked'])
function clearStaleStoryboardFailure(storyboardId: number) {
  // ★ 必须读【storyboard 自己】的 status —— 传进来的 record 是 image_generations 行, 状态口径不同
  const [sbRow] = db.select({ id: schema.storyboards.id, status: schema.storyboards.status })
    .from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).all()
  const cur = String(sbRow?.status || '')
  if (!STALE_FAILURE_STATUSES.has(cur)) return false
  db.update(schema.storyboards)
    .set({ status: 'pending', updatedAt: now() })
    .where(eq(schema.storyboards.id, storyboardId))
    .run()
  logTaskProgress('ImageTask', 'storyboard-failure-status-cleared', {
    storyboardId, previousStatus: cur, nextStatus: 'pending',
    hint: '上一次的失败残留已清掉 —— 否则前端一上来就判失败 (msg-20261221-015)',
  })
  return true
}

async function handleImageComplete(
  id: number, provider: string, imageUrl: string,
): Promise<{ downloadFailed?: boolean; error?: string } | void> {
  // ★ [piweb] msg-20261221-010: 图片下载单独给预算 (默认 150s × 4 次) —— 容器出网到 CDN 可能慢到 100s+/张,
  //   旧的 60s × 3 会稳定失败; 且下载失败【绝不丢图】: 保留 image_url, 上层文案与重试路径都据此复用。
  const downloadTimeoutMs = Number(process.env.HUOBAO_IMAGE_DOWNLOAD_TIMEOUT_MS || 150_000)
  let localPath: string
  try {
    localPath = await downloadFile(imageUrl, 'images', { timeoutMs: downloadTimeoutMs, retries: 4 })
  } catch (err: any) {
    db.update(schema.imageGenerations)
      .set({
        imageUrl,
        status: 'completed',
        errorMsg: `图已生成，本地下载失败: ${err?.message || err}`,
        updatedAt: now(),
      })
      .where(eq(schema.imageGenerations.id, id))
      .run()
    return { downloadFailed: true, error: String(err?.message || err) }
  }
  const rows = db.select().from(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).all()
  const record = rows[0]

  db.update(schema.imageGenerations)
    .set({ imageUrl, localPath, status: 'completed', updatedAt: now() })
    .where(eq(schema.imageGenerations.id, id))
    .run()
  logTaskSuccess('ImageTask', 'downloaded', { id, provider, localPath })

  // 更新关联表
  if (record?.storyboardId) {
    const sbUpdate: Record<string, any> = { updatedAt: now() }
    if (record.frameType === 'first_frame') sbUpdate.firstFrameImage = localPath
    else if (record.frameType === 'last_frame') sbUpdate.lastFrameImage = localPath
    else sbUpdate.composedImage = localPath
    db.update(schema.storyboards).set(sbUpdate).where(eq(schema.storyboards.id, record.storyboardId)).run()
    // ★ [piweb] msg-20261221-015: 清掉上一次失败的状态残留（否则前端立刻判失败）
    clearStaleStoryboardFailure(record.storyboardId)
  }
  if (record?.characterId) {
    // ★ msg-20261210-043: 写回哪一列由【image_type】决定 —— 生成【面部三视图】(image_type='face_sheet')
    //   必须写 face_image_url, ★ 绝不覆盖 characters.image_url (全身三视图)。
    //   改前这里无条件写 imageUrl ⇒ 脸图把全身立绘覆盖了 (2026-12-10 实机: face_image_url 全空、image_url 全是脸图)。
    //   ★ 用既有列 image_type 标记 ⇒ 不新增 DB 列。
    const charCol = record.imageType === 'face_sheet' ? 'faceImageUrl' : 'imageUrl'
    db.update(schema.characters).set({ [charCol]: localPath, updatedAt: now() }).where(eq(schema.characters.id, record.characterId)).run()
    logTaskSuccess('ImageTask', 'character-image-synced', { id, characterId: record.characterId, localPath, column: charCol })
  }
  if (record?.sceneId) {
    db.update(schema.scenes).set({ imageUrl: localPath, status: 'completed', updatedAt: now() }).where(eq(schema.scenes.id, record.sceneId)).run()
    logTaskSuccess('ImageTask', 'scene-image-synced', { id, sceneId: record.sceneId, localPath })
  }
  if (record?.propId) {
    db.update(schema.props).set({ imageUrl: localPath, updatedAt: now() }).where(eq(schema.props.id, record.propId)).run()
    logTaskSuccess('ImageTask', 'prop-image-synced', { id, propId: record.propId, localPath })
  }
}

/**
 * ★ [piweb] msg-20261221-010: 找一条【上游已出图、但本地还没下下来】的生成记录。
 *
 * 用途: 用户在页面上点"重试"时, 如果上一次其实是【生成成功、下载失败】,
 *   就直接复用上游那张图补下载 —— 不重新提交 provider, 不重复扣费。
 */
export function findReusableRemoteImage(storyboardId: number, frameType: string) {
  const rows = db.select().from(schema.imageGenerations)
    .where(and(
      eq(schema.imageGenerations.storyboardId, storyboardId),
      eq(schema.imageGenerations.frameType, frameType),
    ))
    .orderBy(desc(schema.imageGenerations.id))
    .limit(5)
    .all()
  return rows.find(r => !!r.imageUrl && !r.localPath && (r.status === 'failed' || r.status === 'completed')) || null
}

/**
 * ★ [piweb] msg-20261221-010: 把某个生成记录的上游图片补下载到本地并回填关联表
 *   (幂等: 复用 handleImageComplete 的全套回填逻辑, 含 storyboard/character/scene/prop)
 */
export async function materializeRemoteImage(id: number) {
  const [row] = db.select().from(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).all()
  if (!row?.imageUrl) throw new Error('这条生成记录没有上游图片地址, 无法补下载')
  const out = await handleImageComplete(id, row.provider || 'unknown', row.imageUrl)
  if (out && (out as any).downloadFailed) throw new Error(`下载仍然失败: ${(out as any).error}`)
  const [after] = db.select().from(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).all()
  logTaskSuccess('ImageTask', 'materialized-remote', { id, localPath: after?.localPath })
  return after
}

async function handleImageCompleteBase64(id: number, provider: string, base64Data: string, mimeType: string) {
  const localPath = await saveBase64Image(base64Data, mimeType, 'images')
  const rows = db.select().from(schema.imageGenerations).where(eq(schema.imageGenerations.id, id)).all()
  const record = rows[0]

  db.update(schema.imageGenerations)
    .set({ localPath, status: 'completed', updatedAt: now() })
    .where(eq(schema.imageGenerations.id, id))
    .run()
  logTaskSuccess('ImageTask', 'saved-base64', { id, provider, mimeType, localPath })

  // 更新关联表
  if (record?.storyboardId) {
    const sbUpdate: Record<string, any> = { updatedAt: now() }
    if (record.frameType === 'first_frame') sbUpdate.firstFrameImage = localPath
    else if (record.frameType === 'last_frame') sbUpdate.lastFrameImage = localPath
    else sbUpdate.composedImage = localPath
    db.update(schema.storyboards).set(sbUpdate).where(eq(schema.storyboards.id, record.storyboardId)).run()
    // ★ [piweb] msg-20261221-015: 清掉上一次失败的状态残留（否则前端立刻判失败）
    clearStaleStoryboardFailure(record.storyboardId)
  }
  if (record?.characterId) {
    // ★ msg-20261210-043: 同上 —— 面部三视图 (image_type='face_sheet') 写 face_image_url, 不覆盖 image_url
    const charCol = record.imageType === 'face_sheet' ? 'faceImageUrl' : 'imageUrl'
    db.update(schema.characters).set({ [charCol]: localPath, updatedAt: now() }).where(eq(schema.characters.id, record.characterId)).run()
  }
  if (record?.sceneId) {
    db.update(schema.scenes).set({ imageUrl: localPath, status: 'completed', updatedAt: now() }).where(eq(schema.scenes.id, record.sceneId)).run()
  }
  if (record?.propId) {
    db.update(schema.props).set({ imageUrl: localPath, updatedAt: now() }).where(eq(schema.props.id, record.propId)).run()
  }
}
