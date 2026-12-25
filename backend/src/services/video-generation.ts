import { db, schema } from '../db/index.js'
// ★ 单 002: 剧集级画幅 (dramas.metadata)
import { getDramaAspectRatio, lookupDramaIdByStoryboardId } from '../utils/drama-aspect.js'
// ★ msg-20261208-033: 本镜画外音角色解析 (与生图侧同一口径)
import { parseOffScreenSpeakers } from '../utils/shot-visibility.js'
// ★ Sprint 48 T6 (PM msg-20261116-194): 视频链路接【生图链路同一份】错误分类器
import { classifyProviderError, markRetryable } from './provider-error-classify.js'
import { eq, and, asc, inArray } from 'drizzle-orm'
import { getActiveConfig, getConfigById, getConfigModelList, getGlobalDefaultModel, translateVideoPromptToEnglish, hasNonEnglishChars } from './ai.js'
import { decideVideoModel, VideoModelRequiredError } from './video-model-policy.js'
// ★ Sprint 52 (PM msg-20261117-207): 803 专属 —— 本镜出场角色的形象图 (用 adapter 的常量, 不写死字面量)
import { AutoDLComfyUIWorkflowAdapter } from './adapters/autodl-comfyui-workflow.js'
// ★ msg-20261204-002: 分角色参考音频 (一个镜头里多个角色各走一路 ref_audio, 最多 3 路)
import {
  planRefAudioSlots,
  readSentRefAudioSlots,
  decideRefAudioDegrade,
  applyRefAudioDeclarations,
  REF_AUDIO_MAX_SLOTS,
  type RefAudioIntent,
  type RefAudioSlot,
  type RefAudioSegmentInput,
} from './ref-audio-speaker-plan.js'
import { buildSpeakerTracks, resolveStaticAudioAbsPath } from './ref-audio-speaker-tracks.js'
// ★ msg-20261211-003: 视频 prompt 的【主体声明段】按本镜实际出镜生成 (空镜不注人物 + 补道具定义)
import { rewriteSubjectDefinitions, type ShotSubjectFacts } from '../utils/video-subject-definitions.js'
// ★ msg-20261218-020: 生视频请求前置剧集画风 token —— 与出图侧【同一串 / 同一源 / 同一位置=最前面】
//   · 取值口径 = 出图侧那一套 (resolveVisualStyle(drama.style).shotTokens 拆逗号) ⇒ 同源同值, 不另起画风词表
//   · 前置动作本身放在零 import 的纯函数模块里 (断言台可离线断言 AC1~AC3)
import { resolveVisualStyle, splitStyleTokens } from '../utils/visual-style-prompt.js'
import { prependVideoStyleTokens } from '../utils/video-style-token.js'
// ★ msg-20261224-006: 角色美学 (剧集级档位) 的【生成期注入】—— 视频侧此前完全没有注入点
import { injectAestheticIntoVideoPrompt, ensureAestheticNoteInPrompt } from '../utils/character-aesthetic-prompt-injection.js'
import { resolveDramaAestheticBundle, resolveShotAestheticCharacters } from '../utils/shot-aesthetic-characters.js'
// ★ msg-20261225-019 (AC3): 角色级【异化观感】override (走角色 traits 通道; 不进剧集级族/修饰)
import { injectOverrideIntoAppearanceBlocks, ensureOverrideInPrompt, resolveShotAestheticOverrides } from '../utils/character-aesthetic-override.js'
// ★ msg-20261211-006: 文本口径钉死（地名 token / 青色译法 / 连续性单一事实源 / 长度上限）
import {
  normalizePlaceTokens,
  normalizeJadeColorToken,
  applyContinuitySingleSource,
  dedupeFramingPhrases,
  enforcePromptLength,
} from '../utils/text-token-consistency.js'
// ★ msg-20261211-003: 出镜/画外音/可见度判定【复用既有事实源】, 不另写一套
import { resolveShotVisibility, resolveCharacterVisibilityTier } from '../utils/shot-visibility.js'
// ★ msg-20261204-002: 拼「某角色在本镜的全部台词音频段」复用 TTS 侧同一套 ffmpeg 拼接 + 兜底 (只 import, 不改它)
import { ffmpegConcat } from './tts-concat.js'
// ★ msg-20261204-002: <Audio k> 声明里的 <Subject N> / (S{N}) 编号必须跟对白块用同一套匹配 → 复用模板层纯函数
import { normalizeH3SpeakerName, resolveH3SubjectIndex } from '../prompt-templates/minimax-h3.js'
// Sprint 15 (PM msg-20261020-075): 台词时间轴 —— 拼进 video_prompt 的描述段, 让 H3 知道谁在什么时候说什么
import { buildDialogueTimeline, formatDialogueTimeline, injectDialogueTimeline, countDialogueMarkers, stripLegacyUntimedDialogueBlock, H3_PROMPT_MAX_CHARS } from '../utils/dialogue-timeline.js'
// Sprint 17 (PM msg-20261021-076) Task B/E: 首帧锚点 (英文固定句, 翻译后注入) + 代码层清洗

import { checkSceneOpensWithWideShot } from '../utils/prompt-cleanup.js'
// Sprint 19 (PM msg-20261025-082): 生成期的注入/清洗走模板 —— Sprint 20 的 H3 模板要在这里
//   关掉 general 的注入 (台词时间轴 + 首帧锚点 + 清洗), 通用逻辑不用动
import { getEpisodeTemplate } from '../prompt-templates/index.js'
// Sprint 23 Task C: 翻译前把 <d>...</d> 对白块脱敏 (保险: 正常路径上对白是翻译后注入的, 这里只防 LLM 自己乱加)
import { maskDialogueBlocks } from '../utils/dialogue-mask.js'
// ★ Sprint 29 Task B (PM msg-20261028-129): 保护用户手写中文版里的裸台词
import { wrapBareDialogue, getStoryboardSpeakerNames } from '../utils/zh-video-prompt.js'
import { now } from '../utils/response.js'
import { downloadFile } from '../utils/storage.js'
import { getVideoAdapter } from './adapters/registry'
// ★ msg-20261211-001: 视频轮询的【重启接管 / 兜底对账】判定 (纯函数, 零 import ⇒ 可离线断言)
import {
  selectRecoverableVideoRows,
  selectHistoricalZombieRows,
  claimVideoTask,
  releaseVideoTask,
  DEFAULT_STALE_VIDEO_MS,
  DEFAULT_VIDEO_BUDGET_MS,
} from './video-poll-recovery.js'

import type { AIConfig } from './adapters/types'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn, redactUrl, truncateForLog } from '../utils/task-logger.js'
import { sanitizeImagePromptAggressive } from '../utils/prompt-sanitizer.js'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

/**
 * ★ msg-20261211-001: 视频轮询的三个时间口径 (导出来给断言脚本核对)
 *   · VIDEO_POLL_MAX_DURATION_MS —— 轮询硬上限。★ 原值 30 分钟太紧:
 *     provider 侧实测 created_at→started_at 排队 8m26s、推理约 4m, 单任务总耗时 12m31s
 *     ⇒ 队列再长一点, 还在正常排队的任务会被本地判成 failed。放宽到 2 小时。
 *   · VIDEO_POLL_MAX_ATTEMPTS —— 轮询次数上限 (2 小时 / 最多 30s 间隔 ⇒ 720 次够覆盖)
 *   · VIDEO_POLL_RECOVER_* —— 兜底对账: 多久没更新算『原来的轮询者已经不在了』+ 多久扫一次
 */
export const VIDEO_POLL_MAX_DURATION_MS = 120 * 60 * 1000
export const VIDEO_POLL_MAX_ATTEMPTS = 720
export const VIDEO_POLL_RECOVER_STALE_MS = DEFAULT_STALE_VIDEO_MS
export const VIDEO_POLL_RECOVER_INTERVAL_MS = 2 * 60 * 1000
export const VIDEO_POLL_RECOVER_BUDGET_MS = DEFAULT_VIDEO_BUDGET_MS

/**
 * ★ msg-20261211-001: 这些 provider 的【兜底对账】要跳过
 *   · vidu   —— 走 webhook 回调, 本来就不轮询 (generateVideo 里直接 return)
 *   · agnes  —— 轮询 URL 要 provider 侧的 video_id, 而 video_generations 表没存这一列
 *               (do_not_touch: 不新增列) ⇒ 用 task_id 拼出来的 URL 会查错 ⇒ 跳过, 只记日志
 */
const VIDEO_RECONCILE_SKIP_PROVIDERS = new Set(['vidu', 'agnes'])

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STORAGE_ROOT = process.env.STORAGE_PATH || path.resolve(__dirname, '../../../data/static')

/**
 * 2026-10-12 sprint 43 FIX-8-AUTOLOAD (QA msg-20261012-047):
 *   自动从 image_generations 表读 sb 的最新 first_frame 记录 (status=completed, frame_type=first_frame),
 *   写回 params.firstFrameUrl. 跳过条件: 用户已经传了 firstFrameUrl/imageUrl/referenceImageUrls 任一.
 *   跟 sprint 43 FIX-8 改的 autodl-comfyui-workflow.ts:235 路由判断兼容 (有 firstFrameUrl → 自动走 FL2V, 非 no_pic).
 *   source of truth 是 image_generations (disk 上有图就有记录), 不依赖 storyboards.first_frame_image 字段 update.
 */
function autoLoadFirstFrame(params: GenerateVideoParams): void {
  if (params.firstFrameUrl || params.imageUrl || (params.referenceImageUrls && params.referenceImageUrls.length)) {
    return  // 用户已传, 不覆盖
  }
  if (!params.storyboardId) return  // 自由创作模式没 storyboardId, 跳过
  const rows = db.select({
    id: schema.imageGenerations.id,
    localPath: schema.imageGenerations.localPath,
  }).from(schema.imageGenerations)
    .where(eq(schema.imageGenerations.storyboardId, params.storyboardId))
    .all()
    .filter((r: any) => r.localPath && r.frameType === 'first_frame' && r.status === 'completed')
  if (rows.length === 0) {
    logTaskProgress('VideoAPI', 'no-first-frame-using-text-only', { storyboardId: params.storyboardId })
    return
  }
  const best = rows.sort((a, b) => b.id - a.id)[0]
  params.firstFrameUrl = best.localPath ?? undefined
  logTaskProgress('VideoAPI', 'auto-loaded-first-frame', {
    storyboardId: params.storyboardId,
    imageGenId: best.id,
    localPath: best.localPath,
    source: 'image_generations (sprint 43 FIX-8-AUTOLOAD)',
  })
}

interface GenerateVideoParams {
  storyboardId?: number
  dramaId?: number
  /** 'storyboard' (默认) = 正式分镜流, 'free' = 自由创作 tab 生成 */
  source?: 'storyboard' | 'free'
  prompt: string
  model?: string
  referenceMode?: string
  imageUrl?: string
  firstFrameUrl?: string
  lastFrameUrl?: string
  referenceImageUrls?: string[]
  duration?: number
  aspectRatio?: string
  /** ★ Sprint 43: 用户指定的【分辨率档位】(如 '960p'; 竖/横由 aspectRatio 决定) */
  resolution?: string
  /** ★ Sprint 52 (PM msg-20261117-207): 是否注入【角色形象图】(只对 minimax_h3_803 生效; 缺省 = 开) */
  includeCharacterRefs?: boolean
  configId?: number
  negativePrompt?: string
  seed?: number
  /** traceId 从 middleware 透传到此处, 用于 file-log 写入 logs/flow-${traceId}.jsonl; 不入 DB */
  traceId?: string
}

/** ★ Sprint 57 T1: 解析出【必须显式指定】的视频工作流; 拿不到就抛 VideoModelRequiredError */
export function resolveExplicitVideoModel(configId: number | null | undefined, explicitModel?: string | null): string {
  const models = configId ? getConfigModelList(configId) : []
  const r = decideVideoModel(explicitModel, models)
  if (!r.ok) throw new VideoModelRequiredError(configId ?? null, models, r.error)
  return r.model
}

export async function generateVideo(params: GenerateVideoParams): Promise<number> {
  const ts = now()
  // ★ Sprint 58 (PM msg-20261124-226): 生效顺序 (Q1=A 拍板) —— 只在 Sprint 57 的 4xx 保护【前面】加一层
  //   ① 页面显式选的 (params.model 存在) → 用它
  //   ② 【全局视频默认】("configId:modelName" 复合值: configId 决定 provider/端点/密钥, modelName 是工作流 id)
  //   ③ 没有全局默认 → 交给 resolveExplicitVideoModel: 清单唯一才用, 否则【仍然 4xx】(Sprint 57 保护一个字没改)
  //   ★ 全局默认没配 → 行为与 Sprint 57 逐字一致。
  const explicitModel = (params.model || '').trim()
  const globalDefault = explicitModel ? null : getGlobalDefaultModel('video')
  const effectiveConfigId = globalDefault ? globalDefault.configId : (params.configId ?? undefined)
  const config = effectiveConfigId
    ? getConfigById(effectiveConfigId)
    : getActiveConfig('video')
  if (!config) {
    throw new Error(globalDefault
      ? `全局视频默认指向的配置 (id=${globalDefault.configId}) 不可用 (可能已停用) —— 请到设置页改默认模型配置`
      : 'No active video AI config')
  }

  // ★ Sprint 57 T1: 【在落库 / 调平台之前】把工作流定死 —— 缺工作流直接抛错, 不静默回落
  const effectiveModel = resolveExplicitVideoModel(effectiveConfigId, explicitModel || globalDefault?.model)

  // 2026-10-12 sprint 43 FIX-8-AUTOLOAD (QA msg-20261012-047): 后端防御性从 image_generations 表读首帧图
  //   解决 storyboards.first_frame_image 字段不可靠 (image-generation.ts:471 sync update 有时没生效) 的问题
  //   即使前端没传 first_frame_url / image_url / referenceImageUrls, 也能从 image_generations (disk source of truth) 自动填
  autoLoadFirstFrame(params)

  // traceId 全链路日志入口 — 串通前端 x-trace-id header 到 logs/flow-{traceId}.jsonl
  // pollVideoTask / webhook 链不动 (PM 拍板), 只打这一行作为这次 generate 调用的入口标记
  logTaskStart('VideoAPI', 'generate-request', {
    storyboardId: params.storyboardId,
    dramaId: params.dramaId,
    provider: config.provider,
    model: effectiveModel,
    duration: params.duration,
    referenceMode: params.referenceMode || 'none',
    refImageCount: params.referenceImageUrls?.length ?? 0,
  }, {
    traceId: params.traceId,
    dramaId: params.dramaId,
    storyboardId: params.storyboardId,
  })

  const isFree = (params.source || 'storyboard') === 'free'

  // Sprint 045 QA msg-20261016-068 Bug-C: 应用层 dramaId 缺失告警
  //   修前: db/schema.ts:312 dramaId: integer('drama_id') 无 notNull 约束, 写 null 完全静默,
  //         158 条历史里 80 条 (50.6%) null 长期没人发现 (drama 归属追溯不到)。
  //   修后: 【不加 notNull 约束】—— 自由创作 (source='free') 天然没有 dramaId
  //         (FreeCreationPanel.vue 不传 storyboard_id / drama_id, 脱离剧集独立创作),
  //         加约束会让每次自由创作 INSERT 失败, 整个 tab 报错。
  //         改在应用层: 正式分镜流缺 dramaId 时记 warn (flow-log 可查), 不 throw 打断生成。
  //   未来若 free creation 也纳入剧集体系, 再考虑加约束 (届时 free 需补 drama 归属)。
  if (!isFree && params.dramaId == null) {
    logTaskWarn('VideoAPI', 'drama-id-missing', {
      storyboardId: params.storyboardId,
      source: params.source || 'storyboard',
      hint: '正式分镜流缺 dramaId, video_generations.drama_id 将写 null 影响剧集追溯; ' +
            '调用方应传 drama_id 或确保 storyboard 链路可反查到 episode',
    })
  }

  const res = db.insert(schema.videoGenerations).values({
    storyboardId: params.storyboardId,
    dramaId: params.dramaId,
    source: params.source || 'storyboard',
    prompt: params.prompt,
    model: effectiveModel,
    provider: config.provider,
    referenceMode: params.referenceMode || 'none',
    imageUrl: params.imageUrl,
    firstFrameUrl: params.firstFrameUrl,
    lastFrameUrl: params.lastFrameUrl,
    referenceImageUrls: params.referenceImageUrls ? JSON.stringify(params.referenceImageUrls) : null,
    duration: params.duration || 5,
    // ★ 单 msg-20261127-002 T2: 没传 aspect_ratio → 自动用【该镜头所属剧集】的 metadata.aspect_ratio
    //   (剧集没设置 → getDramaAspectRatio 返回默认 16:9, 与改动前逐字一致)
    aspectRatio: params.aspectRatio || getDramaAspectRatio(params.dramaId),
    // ★ Sprint 43: 分辨率档位 (前端下拉选的; 空 = 用该工作流的默认档)
    resolution: params.resolution || undefined,
    // ★ Sprint 52 (PM msg-20261117-207): 角色形象图开关【落库】——
    //   视频生成是异步的 (前端提交 → 建 record → 排队 → adapter 执行) → 开关必须跟着 record 走, 否则排队期间就丢了。
    includeCharacterRefs: params.includeCharacterRefs === false ? 0 : 1,
    negativePrompt: params.negativePrompt || null,
    seed: params.seed || null,
    status: 'processing',
    createdAt: ts,
    updatedAt: ts,
  }).run()

  const lastId = Number(res.lastInsertRowid)
  logTaskStart('VideoTask', 'enqueue', {
    id: lastId,
    provider: config.provider,
    storyboardId: params.storyboardId,
    dramaId: params.dramaId,
    source: params.source || 'storyboard',
    referenceMode: params.referenceMode || 'none',
    duration: params.duration || 5,
  })
  logTaskPayload('VideoTask', 'enqueue params', {
    id: lastId,
    config: {
      provider: config.provider,
      model: config.model,
      baseUrl: config.baseUrl,
    },
    params,
  })
  processVideoGeneration(lastId, config, params.source || 'storyboard').catch(err => {
    logTaskError('VideoTask', 'process', { id: lastId, error: err.message })
    console.error(`Video generation ${lastId} failed:`, err)
  })
  return lastId
}

/**
 * ★ msg-20261218-020: 该剧集的画风 token (与出图侧同一串)。
 *
 * 【口径】画风唯一事实源 = 剧集画风设置 (dramas.style)。
 * 【取值】与出图侧 composeFinalImagePrompt 完全同一套:
 *   resolveVisualStyle(style).shotTokens → splitStyleTokens → 由调用方用 composeStyleTokenString 拼回。
 * 【不误伤】剧集没设画风 / 查不到剧集 (自由创作) ⇒ 返回空 token 列表 ⇒ 请求层不注入, 输出与改动前逐字一致。
 */
function resolveDramaShotStyleTokens(dramaId?: number | null): { slug: string; label: string; tokens: string[] } {
  if (!dramaId) return { slug: '', label: '', tokens: [] }
  try {
    const [drama] = db.select({ style: schema.dramas.style })
      .from(schema.dramas).where(eq(schema.dramas.id, dramaId)).all()
    const style = drama?.style ?? null
    if (!style) return { slug: '', label: '', tokens: [] }
    const def = resolveVisualStyle(style)
    return { slug: def.slug, label: def.label, tokens: splitStyleTokens(def.shotTokens) }
  } catch {
    return { slug: '', label: '', tokens: [] }
  }
}

async function processVideoGeneration(id: number, config: AIConfig, source: 'storyboard' | 'free' = 'storyboard') {
  const isFree = source === 'free'
  const adapter = getVideoAdapter(config.provider)

  try {
    let retryCount = 0
    const MAX_RETRIES = 3

    for (let attempt = 0; attempt < MAX_RETRIES || (attempt === MAX_RETRIES && retryCount === 0); attempt++) {
      const isAggressiveRetry = attempt === MAX_RETRIES && retryCount === 0
      if (isAggressiveRetry) {
        logTaskWarn('VideoTask', 'policy-violation-retry', { id, attempt: 1 })
      }

      try {
        const vRows = db.select().from(schema.videoGenerations).where(eq(schema.videoGenerations.id, id)).all()
        const vRecord = vRows[0]
        if (!vRecord) return
        logTaskProgress('VideoTask', 'build-request', {
          id,
          provider: config.provider,
          storyboardId: vRecord.storyboardId,
          referenceMode: vRecord.referenceMode,
        })

        const resolvedImageUrl = await normalizeVideoReferenceUrl(vRecord.id, vRecord.imageUrl)
        const resolvedFirstFrameUrl = await normalizeVideoReferenceUrl(vRecord.id, vRecord.firstFrameUrl)
        const resolvedLastFrameUrl = await normalizeVideoReferenceUrl(vRecord.id, vRecord.lastFrameUrl)
        const resolvedReferenceImageUrls = await normalizeVideoReferenceUrls(vRecord.referenceImageUrls)
        // Sprint 19: 本镜用哪个 prompt 模板 (按 episodes.prompt_template) —— ★ msg-20261204-002 把它提到
        //   音频解析【之前】: 分角色 ref_audio 只对 H3 官方格式有意义 (靠 <Audio k> ↔ <Subject N> (S{N}) 绑定),
        //   其它模板没有这套编号体系 → 拆了平台也绑不上 → 仍走今天的单路整镜混音。
        const storyboardEpisodeId = vRecord.storyboardId
          ? (db.select({ episodeId: schema.storyboards.episodeId })
            .from(schema.storyboards).where(eq(schema.storyboards.id, vRecord.storyboardId)).all()[0]?.episodeId ?? null)
          : null
        const tpl = getEpisodeTemplate(storyboardEpisodeId)
        // Sprint 14: 配音音频 (口型同步)。自由创作 (source='free') 没 storyboard, 天然拿不到。
        // ★ msg-20261204-002: 本镜 ≥2 个说话角色 → 每个角色一路 ref_audio (最多 3 路);
        //   单角色 / 没台词 / 拼轨失败 / 非 H3 模板 → 仍是今天的单路整镜混音 (零回归)。
        const refAudio = await resolveStoryboardRefAudio(vRecord.id, vRecord.storyboardId, {
          allowPerSpeaker: tpl.id === 'minimax-h3',
        })
        let resolvedAudioUrls = refAudio.urls
        // ★ Sprint 31 (PM msg-20261102-136): 本镜显式关联的道具图 → 并进 Ref2V 的 ref_image_N
        const resolvedPropReferenceImages = await resolveStoryboardPropReferenceImages(vRecord.id, vRecord.storyboardId)
        // ★ Sprint 52 (PM msg-20261117-207) + 单 208 B1/B2:
        //   这里【不】用 record.model === 803 预判 —— 工作流是 adapter 按实际路由定的 (可能与提交的 model 不同)
        //   → 只按【开关】+【参考模式】决定要不要查, 最终要不要注入由 adapter 按它最终用的工作流判断 (B2)。
        const resolvedCharacterReferenceImages = await resolveStoryboardCharacterReferenceImages(
          vRecord.id, vRecord.storyboardId, storyboardEpisodeId,
          { switchOn: vRecord.includeCharacterRefs !== 0, referenceMode: vRecord.referenceMode },
        )


        // 翻译决策仍然只看【原始】prompt —— 台词时间轴是中文的, 如果拿注入后的文本去判断,
        // 会把「本来是纯英文的 prompt」也拖进翻译, 属于本单不该引入的行为变化。
        const shouldTranslate = !isFree && hasNonEnglishChars(vRecord.prompt || '')
        // 翻译前先记一下原文的中文字数, 翻译后用来判断「到底翻没翻」
        const chineseBefore = countChineseChars(vRecord.prompt || '')

        // Sprint 16 (PM msg-20261020-072) A2 合并版: 台词时间轴挪到【翻译之前】注入。
        //   为什么挪: 这一步之后本来就有一次 LLM 调用 (提示词翻译, 实测 13s), 而「翻译」本质就是
        //   改写 prompt —— 让同一次调用顺手把「描述里的角色动作」跟「说话时间轴」对齐,
        //   等于白捡一次对齐, 不额外花 LLM 调用 (独立做要再 +13s/镜)。
        //   Sprint 15 选「翻译后注入」是为了保护时间码不被翻译器改, 现在改用:
        //     翻译 system prompt 里显式要求保留时间码 + 做对齐
        //     + 翻译后校验 开口: 数量, 对不上就 warn 并降级补注 (见下面)
        let promptWithTimeline = vRecord.prompt || ''
        let timelineText = ''
        let dialogueMarkersBefore = 0
        // Sprint 19: 台词时间轴由模板控制 (general = 开, 行为不变)。
        //   Sprint 20 的 H3 模板必须关掉 —— 官方用 <d>[Chinese]…</d>, 两套对白标记同时给 H3 会冲突。
        const useDialogueTimeline = tpl.generation.useDialogueTimeline
        try {
          if (!useDialogueTimeline) {
            logTaskProgress('VideoTask', 'dialogue-timeline-skipped-by-template', {
              id,
              storyboardId: vRecord.storyboardId,
              templateId: tpl.id,
              hint: '该模板不使用台词时间轴 (generation.useDialogueTimeline=false)',
            })
          }
          const timeline = useDialogueTimeline
            ? await buildStoryboardDialogueTimeline(vRecord.id, vRecord.storyboardId, vRecord.duration)
            : { text: '', count: 0, totalSec: 0, skippedCount: 0, filteredCount: 0, truncatedCount: 0 }
          logTaskProgress('VideoTask', 'dialogue-timeline', {
            id,
            storyboardId: vRecord.storyboardId,
            segments: timeline.count,
            totalSec: timeline.totalSec,
            skipped: timeline.skippedCount,
            filtered: timeline.filteredCount,
            truncated: timeline.truncatedCount,
            injected: !!timeline.text,
          })

          if (timeline.text) {
            // Sprint 15 Task D (PM 拍板只报告不自动改 duration):
            //   台词比视频长时 H3 只能截断, 后半句说不完。让用户知道哪些镜头有这个问题。
            const videoSec = Number(vRecord.duration || 0)
            if (videoSec > 0 && timeline.totalSec > videoSec) {
              logTaskWarn('VideoTask', 'dialogue-exceeds-duration', {
                id,
                storyboardId: vRecord.storyboardId,
                audioSec: timeline.totalSec,
                videoSec,
                overflowSec: Math.round((timeline.totalSec - videoSec) * 10) / 10,
                hint: '台词比视频长, 后半句可能说不完或被截断 (PM 拍板不自动改 duration, 需人工调该镜时长; 时间轴已按 duration 截断)',
              })
            }
            timelineText = timeline.text
            promptWithTimeline = injectDialogueTimeline(promptWithTimeline, timelineText)

            // Sprint 16 QA msg-20261021-074: prompt 里可能已经有【未分时间】的旧台词块
            //   (sprint-16-b 的 embedDialogueInline 写进 storyboards.video_prompt 的,
            //    形如 开口:'王秀兰：“吃点吧，趁热。” 林达：“不用了，我不饿。”')。
            //   现在又注入了带时间轴的台词段 → 两套台词并存, 带 ref_audio_0 时 H3 会把
            //   未分时间那套也当台词念出来, 结果把角色名前缀「林达：」直接念出去 (实测 id=182)。
            //   这里把旧的未分时间块删掉, 只留带时间轴的 (它是唯一带真实时序的)。
            //   ⚠️ 只在【刚注入了时间轴】时才删 —— 没有 TTS 的镜头只有那一块台词来源,
            //      删了就等于台词全没了, H3 更不知道该说什么。
            const stripped = stripLegacyUntimedDialogueBlock(promptWithTimeline)
            if (stripped.removed > 0) {
              logTaskWarn('VideoTask', 'legacy-untimed-dialogue-stripped', {
                id,
                storyboardId: vRecord.storyboardId,
                removed: stripped.removed,
                kept: stripped.kept,
                hint: 'prompt 里有未分时间的旧台词块, 已删 (只保留带时间轴的), 否则 H3 会把角色名前缀当台词念出来',
              })
              promptWithTimeline = stripped.text
            }

            dialogueMarkersBefore = countDialogueMarkers(promptWithTimeline)
          }
        } catch (err: any) {
          logTaskWarn('VideoTask', 'dialogue-timeline-failed', {
            id,
            storyboardId: vRecord.storyboardId,
            error: err.message,
            hint: '台词时间轴拼装失败, 本次不带台词生成 (视频照常出, 只是口型可能对不上)',
          })
        }

        // 提示词翻译 + (Sprint 16) 描述/时间轴对齐, 一次 LLM 调用完成
        // 自由创作模式跳过翻译 — 用户自己控制中英文, 不要静默改写原文
        let finalPrompt: string = promptWithTimeline
        if (shouldTranslate) {
          try {
            logTaskProgress('VideoTask', 'translating-prompt', { id, original: truncateForLog(promptWithTimeline) })
            // Sprint 23 Task C: <d> 对白块脱敏-还原 (PM 决策 1)。
            //   H3 模板的对白是【翻译之后】由代码层注入的, 正常路径这里没有 <d> 块;
            //   这层是保险 —— 防 LLM 自己在 detailed_description 里乱加 <d>[Chinese]…</d> 被翻掉。
            // ★ Sprint 29 Task B (PM msg-20261028-129): 用户手写的中文版视频提示词里,
            //   台词是【裸的】『林达：送单的。』→ 不在翻译器的保护范围 (它只保护 开口:'…' /
            //   <d>…</d> 形式) → 会被翻成英文 → 成片里角色说英文而配音是中文 → 口型对不上。
            //   先把台词行包成 <d>[Chinese]…</d> 再走原有的脱敏-还原。
            //   ★ 自由创作 (isFree) 本来就不翻译, 走不到这里 (用户自己控中英文)。
            const speakerNames = vRecord.storyboardId ? getStoryboardSpeakerNames(vRecord.storyboardId) : []
            const wrappedPrompt = wrapBareDialogue(promptWithTimeline, speakerNames)
            const dMask = maskDialogueBlocks(wrappedPrompt)
            // ★ Sprint 24 fix_1: 按模板的翻译契约走 —— H3 保留官方四段, general 走原三段式 (逐字不变)
            finalPrompt = await translateVideoPromptToEnglish(dMask.text, {
              contract: tpl.generation.videoTranslate,
            })
            finalPrompt = dMask.restore(finalPrompt)
            // Sprint 16: 校验翻译器有没有把台词整段吃掉。吃掉了 prompt 会静默变回「没有台词」,
            //   口型又对不上且零报错 —— 所以必须数一遍, 对不上就 warn 并把中文时间轴补回去。
            if (dialogueMarkersBefore > 0 && countDialogueMarkers(finalPrompt) < dialogueMarkersBefore) {
              logTaskWarn('VideoTask', 'dialogue-timeline-lost-in-translation', {
                id,
                storyboardId: vRecord.storyboardId,
                before: dialogueMarkersBefore,
                after: countDialogueMarkers(finalPrompt),
                hint: '翻译后台词标记变少, 已把中文时间轴补回; 本镜描述未跟时间轴对齐 (对齐要靠翻译器, 这次没成功)',
              })
              finalPrompt = injectDialogueTimeline(finalPrompt, timelineText)
            }
            // Sprint 16 QA msg-20261021-073: 翻译/对齐失败时, 之前只有 PromptTranslation scope 的
            //   WARN 能看出来, video 自己的日志里完全看不出「这次没翻译」→ 对齐没跑 → 错角色说台词。
            //   这里补一条 VideoTask 层的信号: 原文的中文基本还在 (只扣掉时间轴贡献的中文),
            //   就说明翻译没成功。跟 dialogue-timeline-lost-in-translation 一起 grep 就能定位。
            const chineseLeft = countChineseChars(finalPrompt) - countChineseChars(timelineText)
            if (chineseBefore > 0 && chineseLeft > chineseBefore * 0.3) {
              logTaskWarn('VideoTask', 'translation-fallback-untranslated', {
                id,
                storyboardId: vRecord.storyboardId,
                chineseBefore,
                chineseLeft,
                hint: '翻译/对齐没跑成 (超时或失败), prompt 仍是中文 —— integrated 描述跟时间轴的冲突没被修正, 本镜可能还是错角色说台词',
              })
            }
            logTaskProgress('VideoTask', 'translated-prompt', { id, translated: truncateForLog(finalPrompt) })
          } catch (err: any) {
            logTaskWarn('VideoTask', 'translation-failed', { id, error: err.message })
            // translation failure is non-fatal, use original prompt (此时 promptWithTimeline 已含中文时间轴)
          }
        }

        // ── Sprint 17 Task E④: 场景第一镜必须交代地点 (老路径 二 镜头顺序铁律) ──
        //   只 warn 不强制改 —— 强制改会跟 LLM 的整体设计冲突 (PM Task E 明确要求)。
        checkSceneOpeningWideShot(vRecord.storyboardId)

        // ── Sprint 17 Task E①②③: 代码层清洗 (抽象形容词 / 后期拼接指令 / IP 品牌) ──
        //   老路径 agents/index.ts:646-649 的三条硬性约束, V4 重构后没有任何代码兜底。
        //   必须跑在【所有注入之后】(注入的内容也是 prompt 的一部分);
        //   台词区 (开口:'...') 内部受保护 —— 台词里出现"切黑"是台词内容, 不是拼接指令。
        const cleanup = tpl.generation.cleanup({ prompt: finalPrompt })
        if (cleanup.removedAbstract.length > 0 || cleanup.removedTransition.length > 0) {
          logTaskWarn('VideoTask', 'prompt-cleanup', {
            id,
            storyboardId: vRecord.storyboardId,
            removedAbstract: cleanup.removedAbstract,
            removedTransition: cleanup.removedTransition,
            hint: '老路径硬性约束: 抽象形容词 + 后期拼接指令已从最终 prompt 清掉 (对 H3 没有信息量 / 转场归拼接阶段)',
          })
        }
        if (cleanup.ipHits.length > 0) {
          logTaskWarn('VideoTask', 'ip-brand-detected', {
            id,
            storyboardId: vRecord.storyboardId,
            ipHits: cleanup.ipHits,
            hint: 'prompt 里出现 IP/品牌词 —— 只告警不自动改写 (词表永远不全, 乱改会误伤正常内容), 需人工确认',
          })
        }
        finalPrompt = cleanup.prompt

        // ★ msg-20261204-002: 改成 let —— 平台吃不下分角色多路时要降级回单路 (要换 audioUrls 重建)
        let buildArgs = {
          id: vRecord.id,
          // ★ Sprint 31: 传给 adapter → flow-log 的参考图清单能定位到是哪个镜头
          storyboardId: vRecord.storyboardId,
          model: vRecord.model,
          prompt: finalPrompt,
          negativePrompt: vRecord.negativePrompt || null,
          seed: vRecord.seed || null,
          referenceMode: vRecord.referenceMode,
          imageUrl: resolvedImageUrl,
          firstFrameUrl: resolvedFirstFrameUrl,
          lastFrameUrl: resolvedLastFrameUrl,
          referenceImageUrls: resolvedReferenceImageUrls ? JSON.stringify(resolvedReferenceImageUrls) : null,
          // ★ Sprint 31: 本镜显式关联的道具图 (后端从 storyboard_props 查, 前端不传参)
          propReferenceImages: resolvedPropReferenceImages,
          // ★ Sprint 52: 本镜出场角色的形象图 (后端从 storyboard_characters + characters.image_url 查)
          characterReferenceImages: resolvedCharacterReferenceImages,
          includeCharacterRefs: vRecord.includeCharacterRefs !== 0,
          audioUrls: resolvedAudioUrls,
          duration: vRecord.duration,
          aspectRatio: vRecord.aspectRatio,
          // ★ Sprint 43: 把【分辨率档位】带给 adapter (漏了它 → 用户选的 960p 会被静默换成默认档;
          //   实机才发现: 前端传了 '960p', 但请求体里发出去的还是 '768p横')
          resolution: vRecord.resolution,
        }
        let built = adapter.buildGenerateRequest(config, buildArgs)
        // ★ msg-20261204-002 (T1.3 / AC4): 平台实际收下几路 ref_audio? 收不下就降级回今天的单路。
        //   判定看【请求体】(不看计划) —— 工作流不收音频 / 槽位不够 / flac 被过滤 都落在这里。
        //   降级 = 换回整镜混音重建一次 + 记一条 warn; 不报错、不静默发错。
        if (refAudio.intent === 'per-speaker') {
          const sentProbe = readSentRefAudioSlots(built.body)
          const degradeDecision = decideRefAudioDegrade({
            intent: refAudio.intent,
            plannedSlotCount: refAudio.slots.length,
            sentSlotIndexes: sentProbe,
          })
          if (degradeDecision.degrade) {
            resolvedAudioUrls = refAudio.mixUrl ? [refAudio.mixUrl] : []
            buildArgs = { ...buildArgs, audioUrls: resolvedAudioUrls }
            built = adapter.buildGenerateRequest(config, buildArgs)
            logTaskWarn('VideoTask', 'ref-audio-degraded', {
              id,
              storyboardId: vRecord.storyboardId,
              reason: degradeDecision.reason,
              plannedSlots: refAudio.slots.length,
              sentBeforeDegrade: sentProbe,
              sentAfterDegrade: readSentRefAudioSlots(built.body),
              speakers: refAudio.speakers,
              hint: '平台吃不下分角色多路 ref_audio → 已降级回单路整镜混音 (行为与改动前逐字一致)',
            })
          }
        }
        // ── Sprint 17 Task B: 首帧延续锚点 (老路径 四.2) ──
        //   "opening frame matches [Picture 1]; continues from previous shot's tail composition"
        //   ⚠️ 必须在【翻译之后】注入 —— 这句是英文固定句, 翻译器会把它改写掉 (Sprint 15 同类坑)。
        //   ⚠️ [Picture 1] 只在 Ref2V 模式成立 (平台收 ref_image_0); FL2V 走 first_frame 字段,
        //      没有 Picture 编号 —— 所以必须等 buildGenerateRequest 出来才知道平台实际收的是哪种图。
        //
        // ★ Sprint 23 追加 P0 (PM msg-20261026-099): 注入必须落在【真正发出去的那一份】里。
        //   minimax-official / minimax-video / volcengine-video 三个 adapter 的 body 里【没有 prompt 字段】
        //   (它们用 content[0].text) → 之前"build 之后改 body.prompt"对它们等于改了个没人读的字段,
        //   H3 模板的对白块/<Subject N>/(Sx)/限制项 全丢, 官方格式等于空壳。
        //   修法: 先 build 一次 (探测平台实际收的是哪种参考图 → 锚点措辞), 注入后【再 build 一次】,
        //   让每个 adapter 自己把注入后的 prompt 放进它该放的位置 (body.prompt / content[0].text)。
        //   ⚠️ 代价: adapter 的 buildGenerateRequest 会跑两次 (纯构造, 不发网络请求);
        //      它内部可能记一条 model-fallback warn (有 fallback 时会记两次, 内容相同)。
        {
          const probeBody: any = built.body
          const hasRefImage0 = typeof probeBody?.ref_image_0 === 'string' && !!probeBody.ref_image_0
          const hasFirstFrameField = typeof probeBody?.first_frame === 'string' && !!probeBody.first_frame
          const referenceImageMode = hasRefImage0
            ? 'ref2v-picture-1'
            : (hasFirstFrameField ? 'fl2v-first-frame' : 'none')
          const injectCtx = await resolveGenerationInjectContext(vRecord.storyboardId, storyboardEpisodeId)
          // ★ Sprint 23 Task B: inject 的契约 = 【返回完整 prompt】(不是"要插入的片段")。
          //   general 注入首帧锚点; H3 注入 首帧锚点 + 对白块 + 承接上一镜 + 限制项 —— 片段契约表达不了。
          //   ⚠️ 注入作用在【翻译后的】finalPrompt 上 (H3 的中文台词绝不能被翻)。
          const injected = tpl.generation.inject({
            prompt: finalPrompt,
            referenceImageMode,
            storyboardId: vRecord.storyboardId,
            episodeId: storyboardEpisodeId,
            ttsSegments: injectCtx.ttsSegments,
            characters: injectCtx.characters,
            previousResult: injectCtx.previousResult,
          })
          if (injected && injected !== finalPrompt) {
            finalPrompt = injected
            // ★ 重建 request —— 让 adapter 把注入后的 prompt 放进它自己的字段 (body.prompt / content[0].text)
            built = adapter.buildGenerateRequest(config, { ...buildArgs, prompt: injected })
            logTaskProgress('VideoTask', 'prompt-injected', {
              id,
              storyboardId: vRecord.storyboardId,
              templateId: tpl.id,
              mode: referenceImageMode,
              hint: '模板生成期注入 (general=首帧锚点; H3=首帧锚点+对白块+承接上一镜+限制项); 已重建 request, 注入内容进了实际请求',
            })
          }

          // ★ msg-20261211-006: 文本口径钉死 —— ① 地名 token ② 青色译 emerald
          //   ③ 连续性指令按 transition_kind 二选一 ④ 重复景别只留一处 + 长度上限
          //   （超限先删【角色全要素复述】, 绝不截断画风/硬约束段）。
          try {
            if (finalPrompt) {
              const shotFacts = resolveShotTextFacts(vRecord.storyboardId)
              const chineseSource = [shotFacts.description, shotFacts.action].filter(Boolean).join(' ')
              const place = normalizePlaceTokens(finalPrompt)
              const jade = normalizeJadeColorToken(place.text, { chineseSource })
              const continuity = applyContinuitySingleSource(jade.text, {
                transitionKind: shotFacts.transitionKind,
              })
              const framing = dedupeFramingPhrases(continuity.text)
              const capped = enforcePromptLength(framing.text, { limit: 2200 })
              if (place.applied.length || jade.applied.length || continuity.removed.length
                || framing.removed.length || capped.removed.length) {
                finalPrompt = capped.text
                logTaskWarn('VideoTask', 'text-tokens-normalized', {
                  id,
                  storyboardId: vRecord.storyboardId,
                  transitionKind: resolveShotTransitionKind(vRecord.storyboardId),
                  place: place.applied,
                  jade: jade.applied,
                  continuityRemoved: continuity.removed.length,
                  framingRemoved: framing.removed.length,
                  lengthRemoved: capped.removed.length,
                  stillOverLimit: capped.overLimit,
                  length: capped.text.length,
                })
                // ★ 重建 request —— 让 adapter 把改过的 prompt 放进它该放的字段
                built = adapter.buildGenerateRequest(config, { ...buildArgs, prompt: finalPrompt })
              }
            }
          } catch (err: any) {
            logTaskWarn('VideoTask', 'text-tokens-normalize-fail', {
              id, storyboardId: vRecord.storyboardId, error: err?.message || String(err),
            })
          }

          // ★ msg-20261211-003: 【主体声明段】按本镜实际出镜生成 ——
          //   画面无人（空镜/纯道具镜）⇒ 不声明任何人物, 改声明本镜真实道具; 画外音 ⇒ 标 voice-only。
          //   ★ 放在 inject 之后 ⇒ 连注入补的 <Subject N> 定义行也一起换掉（否则画外音角色会被补上外观）。
          //   ★ 有人物出镜 ⇒ 主体声明逐字不动（AC4）。
          try {
            const subjectFacts = await collectShotSubjectFacts(
              vRecord.storyboardId,
              (injectCtx.characters || []).map(c => ({ id: Number(c.id), name: String(c.name || '') })),
            )
            if (subjectFacts) {
              const rewritten = rewriteSubjectDefinitions(finalPrompt, subjectFacts)
              if (rewritten.changed) {
                finalPrompt = rewritten.prompt
                // ★ 重建 request —— 让 adapter 把改过的 prompt 放进它该放的字段
                built = adapter.buildGenerateRequest(config, { ...buildArgs, prompt: finalPrompt })
                logTaskWarn('VideoTask', 'subject-definitions-rewritten', {
                  id,
                  storyboardId: vRecord.storyboardId,
                  reason: rewritten.reason,
                  props: subjectFacts.props.map(p => p.name),
                  voiceOnly: subjectFacts.voiceOnlyCharacters.map(v => v.name),
                  hint: '本镜画面无人 ⇒ 主体声明段不再声明人物, 改声明本镜真实道具（画外音标 voice-only）',
                })
              }
            }
          } catch (err: any) {
            logTaskWarn('VideoTask', 'subject-definitions-rewrite-fail', {
              id, storyboardId: vRecord.storyboardId, error: err?.message || String(err),
            })
          }

          // ★ msg-20261204-002: 分角色路径 → prompt 里的 <Audio k> 声明必须跟【实际发出去的槽位】对齐。
          //   官方格式: <Audio 1> is the voice-timbre reference for <Subject 1> (S1).
          //   ★ LLM 自己写的 <Audio …> 行一律摘掉 (编号/内容都不可信; 且平台对「prompt 引用了 <Audio k>
          //     但没发 ref_audio_{k-1}」会直接报参数错)。一个槽位都没发出去 → 只摘不加。
          //   ★ 只在分角色路径动 prompt —— 单角色镜 / 没台词的镜一个字节都不改 (AC2 零回归)。
          if (refAudio.intent === 'per-speaker') {
            const sentSlots = readSentRefAudioSlots(built.body)
            const applied = applyRefAudioDeclarations({
              prompt: finalPrompt,
              slots: refAudio.slots,
              sentSlotIndexes: sentSlots,
              subjectIndexOf: (name: string) => resolveH3SubjectIndex(injectCtx.characters, name),
            })
            if (applied.changed) {
              finalPrompt = applied.prompt
              built = adapter.buildGenerateRequest(config, { ...buildArgs, prompt: finalPrompt })
            }
            logTaskProgress('VideoTask', 'ref-audio-declarations', {
              id,
              storyboardId: vRecord.storyboardId,
              sentSlots,
              declarations: applied.declarations,
              removedAudioLines: applied.removedAudioLines,
              strippedInlineTokens: applied.strippedInlineTokens,
              unmappedSpeakers: applied.unmappedSpeakers,
              unknownSlots: applied.unknownSlots,
              insertedInto: applied.insertedInto,
              hint: 'prompt 的 <Audio k> 声明已与实际发出的 ref_audio 槽位逐一对齐 (官方: <Audio k> is the voice-timbre reference for <Subject N> (S{N}))',
            })
          }
        }
        // ★ msg-20261224-006 (AC3): 视频请求发出前的【角色美学 token 兜底注入】——
        //   角色美学 token 之前只在【拆解期老格式】里进过 prompt (agents/tools/storyboard-tools.ts 的
        //   charRoles 段) ⇒ H3 新格式 (subject_definitions 一类) 的视频提示词里根本没有这组 token
        //   ⇒ 用户设了档位却看不到效果, 也无从判断是没生效还是效果不明显。
        //   ★ 落在【所有 prompt 改写之后】(翻译 / 清洗 / 注入 / 长度 / 主体段 / 音频声明都改过)
        //     ⇒ 这一份就是真正发给 provider 的那一份 ⇒ 查 video_generations.prompt 就能验。
        //   ★ 排在【画风 token 前置】之前: 画风 token 要待在整个提示词最前面 ⇒ 注入排它后面;
        //     (同时不落进 020 单那段代码的断言区间 —— 那一段只管画风, 不该混进角色美学)
        //   ★ 只改【请求层】: 落库 storyboards.video_prompt 一字不动 ⇒ 换档位后不用重拆。
        {
          const aestheticDramaId = vRecord.dramaId ?? lookupDramaIdByStoryboardId(vRecord.storyboardId)
          // ★ msg-20261224-007 (AC5/AC7/AC8): 生效档位 (v2 → 旧列 → neutral) + 【降权后】的档位 token + 生效的 note
          const aestheticBundle = resolveDramaAestheticBundle(aestheticDramaId)
          const aestheticSlug = aestheticBundle.slug
          const aestheticTokens = aestheticBundle.tokens
          const aestheticNote = aestheticBundle.note
          if (aestheticTokens || aestheticNote) {
            const shotAestheticCharacters = vRecord.storyboardId
              ? resolveShotAestheticCharacters(vRecord.storyboardId)
              : []
            // ★ 中性档 (无档位 token) + 只有 note ⇒ note 单独补 (不补 ⇒ 微调被静默丢掉)
            const injected = aestheticTokens
              ? injectAestheticIntoVideoPrompt(finalPrompt, aestheticTokens, shotAestheticCharacters, aestheticNote)
              : ensureAestheticNoteInPrompt(finalPrompt, shotAestheticCharacters, aestheticNote)
            if (injected.injected) {
              finalPrompt = injected.text
              // ★ 重建 request —— 让 adapter 把注入后的 prompt 放进它该放的位置 (body.prompt / content[0].text)
              built = adapter.buildGenerateRequest(config, { ...buildArgs, prompt: finalPrompt })
              logTaskProgress('VideoTask', 'character-aesthetic-injected', {
                id,
                storyboardId: vRecord.storyboardId,
                dramaId: aestheticDramaId,
                aesthetic: aestheticSlug,
                reason: injected.reason,
                injectedCharacters: injected.injectedCharacters,
                skippedNonHuman: injected.skippedNonHuman,
                noteApplied: !!aestheticNote,
                hint: '角色美学 token / 剧级 note 已注进最终视频提示词 (生成期注入; 落库 video_prompt 未改 ⇒ 换档位不用重拆)',
              })
            } else if (injected.reason === 'no-characters-in-shot' || injected.reason === 'all-characters-non-human') {
              // ★ 029 的口径: 无人镜 / 全非人角色 ⇒ 本来就不该注 ⇒ 记 INFO 不记告警 (空镜很常见, 别刷屏)
              logTaskProgress('VideoTask', 'character-aesthetic-skipped', {
                id,
                storyboardId: vRecord.storyboardId,
                dramaId: aestheticDramaId,
                aesthetic: aestheticSlug,
                reason: injected.reason,
                characters: shotAestheticCharacters.map(c => c.name),
                skippedNonHuman: injected.skippedNonHuman,
                hint: '本镜没有可注入的角色 (无人镜 / 全非人角色) ⇒ 按 029 口径不注入角色美学正向 token',
              })
            } else {
              logTaskWarn('VideoTask', 'character-aesthetic-not-injected', {
                id,
                storyboardId: vRecord.storyboardId,
                dramaId: aestheticDramaId,
                aesthetic: aestheticSlug,
                reason: injected.reason,
                characters: shotAestheticCharacters.map(c => c.name),
                skippedNonHuman: injected.skippedNonHuman,
                hint: '这条视频提示词里查不到角色美学 token ⇒ 查注入链路',
              })
            }
          }
        }

        // ★ msg-20261225-019 (AC3): 角色级【异化观感】override —— 与生图侧【同一套口径】(对称):
        //   逐角色定位到该角色自己的外貌块; ★ 不受 029 非人豁免约束; ★ 不进剧集级族/修饰。
        {
          const overrideDramaId = vRecord.dramaId ?? lookupDramaIdByStoryboardId(vRecord.storyboardId)
          const shotOverrides = vRecord.storyboardId
            ? resolveShotAestheticOverrides(vRecord.storyboardId)
            : []
          if (shotOverrides.length) {
            const injectedOverride = injectOverrideIntoAppearanceBlocks(finalPrompt, shotOverrides)
            if (injectedOverride.injected) {
              finalPrompt = injectedOverride.text
              built = adapter.buildGenerateRequest(config, { ...buildArgs, prompt: finalPrompt })
              logTaskProgress('VideoTask', 'character-aesthetic-override-injected', {
                id,
                storyboardId: vRecord.storyboardId,
                dramaId: overrideDramaId,
                reason: injectedOverride.reason,
                injectedCharacters: injectedOverride.injectedCharacters,
                hint: '角色级异化观感 override 已注进该角色自己的外貌块 (traits 通道; 与生图侧同一口径)',
              })
            } else {
              let text = finalPrompt
              const injectedNames: string[] = []
              for (const ov of shotOverrides) {
                const ens = ensureOverrideInPrompt(text, ov.token, ov.name)
                if (ens.injected) { text = ens.text; injectedNames.push(ov.name) }
              }
              if (injectedNames.length) {
                finalPrompt = text
                built = adapter.buildGenerateRequest(config, { ...buildArgs, prompt: finalPrompt })
                logTaskProgress('VideoTask', 'character-aesthetic-override-appended', {
                  id,
                  storyboardId: vRecord.storyboardId,
                  dramaId: overrideDramaId,
                  injectedCharacters: injectedNames,
                  hint: '视频提示词里定位不到该角色的外貌块 ⇒ 尾部补一句带角色名的异化描述',
                })
              }
            }
          }
        }

        // ★ msg-20261218-020: 生视频请求前置剧集画风 token (让成片画风与出图对齐)
        //   · 口径 (PM 2026-12-18 拍板): 画风唯一源 = 剧集画风设置; 与出图侧【同一串 token、同一位置=提示词最前面】。
        //   · 放在【所有 prompt 改写之后】(翻译 / 清洗 / 注入 / 长度 / 主体段 / 音频声明都改过)
        //     ⇒ 画风 token 必在最前面, 且不会把任何既有段挤掉或重排 (H3 官方结构完整)。
        //   · 只改【请求层】: 存库 storyboards.video_prompt 一字不动 ⇒ 不需要重拆、不需要重出图。
        //   · 没设画风 / 自由创作 / 查不到剧集 ⇒ 不注入 (请求体与改动前逐字一致)。
        {
          const styleDramaId = vRecord.dramaId ?? lookupDramaIdByStoryboardId(vRecord.storyboardId)
          const styleInfo = resolveDramaShotStyleTokens(styleDramaId)
          const styled = prependVideoStyleTokens({ prompt: finalPrompt, styleTokens: styleInfo.tokens })
          if (styled.applied) {
            finalPrompt = styled.prompt
            // ★ 重建 request —— 让 adapter 把前置后的 prompt 放进它该放的字段 (body.prompt / content[0].text)
            built = adapter.buildGenerateRequest(config, { ...buildArgs, prompt: finalPrompt })
            logTaskProgress('VideoTask', 'visual-style-prepended', {
              id,
              storyboardId: vRecord.storyboardId,
              dramaId: styleDramaId,
              styleSlug: styleInfo.slug,
              styleLabel: styleInfo.label,
              tokenChars: styled.tokenString.length,
              promptChars: finalPrompt.length,
              hint: '剧集画风 token 已前置到提示词最前面 (与出图侧同一串/同一源); 存库 video_prompt 未改',
            })
          }
        }

        const { url, method, headers, body, fallbackReason } = built

        if (finalPrompt.length > H3_PROMPT_MAX_CHARS) {
          logTaskWarn('VideoTask', 'prompt-exceeds-h3-limit', {
            id,
            storyboardId: vRecord.storyboardId,
            chars: finalPrompt.length,
            limit: H3_PROMPT_MAX_CHARS,
            hint: '加了台词后超过 H3 prompt 上限, 平台可能截断; 考虑拆短该镜台词',
          })
        }

        // Sprint 14: adapter 换过 workflow 时把原因码落库。
        //   必须落库的原因: video_generations.model 存的是「用户选的」model, 实际跑的 workflowId 只在
        //   adapter 的 url 里, 不记这一笔的话前端/DB 都看不出「我选了 zm_u08 却没做口型同步」。
        if (fallbackReason) {
          db.update(schema.videoGenerations)
            .set({ fallbackReason, updatedAt: now() })
            .where(eq(schema.videoGenerations.id, id))
            .run()
          logTaskWarn('VideoTask', 'fallback-recorded', {
            id,
            storyboardId: vRecord.storyboardId,
            requestedModel: vRecord.model,
            reason: fallbackReason,
          })
        }

        logTaskProgress('VideoTask', 'request', {
          id,
          provider: config.provider,
          method,
          url: redactUrl(url),
          model: vRecord.model,
          referenceMode: vRecord.referenceMode,
          // Sprint 14: 实际发出的 ref_image / ref_audio 数量, 排查「音频没生效」时第一眼看这里
          refImageCount: resolvedReferenceImageUrls.length,
          audioCount: resolvedAudioUrls.length,
          fallbackReason: fallbackReason || null,
          // Sprint 15: 最终 prompt 原样落 flow-log。
          //   translated-prompt 那条日志打在【注入台词之前】, 光看它看不到台词时间轴,
          //   而「prompt 里到底有没有台词+时间轴」正好是本单的验收点 —— 没有这条没法验。
          //   truncateForLog 上限 200KB, prompt 上限 10000 字符, 不会被截。
          prompt: truncateForLog(finalPrompt),
        })
        logTaskPayload('VideoTask', 'request payload', {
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
          const result = await resp.json() as any
          logTaskPayload('VideoTask', 'response payload', result)
          const { isAsync, taskId, videoId: videoIdFromAdapter, videoUrl } = adapter.parseGenerateResponse(result)

          if (!isAsync && videoUrl) {
            logTaskProgress('VideoTask', 'sync-complete', { id, videoUrl })
            await handleVideoComplete(id, videoUrl, vRecord.duration)
            return
          }

          db.update(schema.videoGenerations)
            .set({ taskId, status: 'processing', updatedAt: now() })
            .where(eq(schema.videoGenerations.id, id))
            .run()
          logTaskProgress('VideoTask', 'poll-start', { id, taskId, videoId: videoIdFromAdapter, provider: config.provider })

          if (adapter.provider === 'vidu') {
            logTaskProgress('VideoTask', 'webhook-wait', { id, taskId, provider: adapter.provider })
            return
          }

          pollVideoTask(id, config, videoIdFromAdapter || taskId!, taskId!, vRecord.storyboardId)
          return
        }

        // 非 2xx 响应
        const errText = await resp.text().catch(() => '')
        const isPolicyViolation = resp.status === 400 && errText.includes('content_policy_violation')

        if (isPolicyViolation) {
          if (retryCount === 0 && !isFree) {
            retryCount++
            const originalPrompt: string = vRecord.prompt || ''
            const aggressivePrompt = sanitizeImagePromptAggressive(originalPrompt)
            logTaskWarn('VideoTask', 'policy-violation-retrying-with-aggressive', {
              id,
              originalPreview: originalPrompt.slice(0, 80),
              aggressivePreview: aggressivePrompt.slice(0, 80),
            })
            db.update(schema.videoGenerations)
              .set({ prompt: aggressivePrompt, updatedAt: now() })
              .where(eq(schema.videoGenerations.id, id))
              .run()
            continue
          }
          // 自由创作模式不重写, 直接失败让用户看到原始错误
          if (isFree) {
            logTaskWarn('VideoTask', 'policy-violation-no-rewrite-in-free-mode', { id, status: resp.status })
          }
          throw new Error(`API error ${resp.status}: ${errText}`)
        }

        // ★ Sprint 48 T6: 用同一份分类器 (原来这里自己写了一份 TRANSIENT_STATUS)
        const cls = classifyProviderError(errText, resp.status)
        if (!cls.retryable) {
          logTaskWarn('VideoTask', 'video-api-error-not-retryable', {
            id,
            attempt: attempt + 1,
            status: resp.status,
            body: errText.slice(0, 240),
            classifyReason: cls.reason,
            matched: cls.matched,
            matchedPermanent: cls.matchedPermanent,
          })
          throw new Error(`API error ${resp.status}: ${errText}`)
        }

        logTaskWarn('VideoTask', 'transient-error-retry', {
          id,
          attempt: attempt + 1,
          status: resp.status,
          body: errText.slice(0, 240),
          classifyReason: cls.reason,
        })
        if (attempt < MAX_RETRIES - 1) {
          await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt)))
        }
      } catch (err: any) {
        const lastErrText = err?.message || String(err)
        // ★ Sprint 48 T6: 分类后再决定要不要重试
        //   我们自己的【前置校验】错 (例: 这一镜 11 秒但工作流最多 10 秒) 之前被当"网络错误"重试 3 次,
        //   日志还记成 fetch-network-retry → 排查时误判成平台/网络问题。现在: 参数错一次失败, 不重试。
        const cls = classifyProviderError(lastErrText)
        if (!cls.retryable) {
          logTaskWarn('VideoTask', 'video-error-not-retryable', {
            id,
            attempt: attempt + 1,
            error: lastErrText,
            classifyReason: cls.reason,
            matched: cls.matched,
            matchedPermanent: cls.matchedPermanent,
          })
          throw err
        }
        logTaskWarn('VideoTask', 'fetch-network-retry', {
          id,
          attempt: attempt + 1,
          error: lastErrText,
          classifyReason: cls.reason,
          matched: cls.matched,
        })
        if (attempt < MAX_RETRIES - 1) {
          await new Promise(r => setTimeout(r, 1000 * Math.pow(2, attempt)))
          continue
        }
        throw err
      }
    }
  } catch (err: any) {
    const rawErr = err?.message || String(err)
    // ★ Sprint 48 T6 收尾 (194 单验收第 5 条): 可重试的临时错误打上【[可重试]】标记 ——
    //   跟生图/配音同一份协议 (provider-error-classify.ts) → 前端能区分
    //   『临时错误(可以再试)』与『参数错(改了再试也没用)』, 提示语对应上。
    //   不可重试的 (例: [参数校验] 那一镜 12 秒但工作流最多 10 秒) 不打标记。
    const errCls = classifyProviderError(rawErr)
    const errorMsg = errCls.retryable ? markRetryable(rawErr) : rawErr
    logTaskError('VideoTask', 'process', {
      id, provider: config.provider, error: errorMsg,
      retryable: errCls.retryable, classifyReason: errCls.reason,
    })
    // processVideoGeneration 没有 storyboardId 入参，从 DB 查一次
    const [vRecord] = db.select().from(schema.videoGenerations).where(eq(schema.videoGenerations.id, id)).all()
    db.update(schema.videoGenerations)
      .set({ status: 'failed', errorMsg, updatedAt: now() })
      .where(eq(schema.videoGenerations.id, id))
      .run()
    markStoryboardFailed(vRecord?.storyboardId, errorMsg)
  }
}

// 统一失败回写：当 video_generation 标记 failed 时，同步回写关联 storyboard 表，
// 让前端 watchAsyncResult 能正确识别终态并停止轮询。
// video_generations 只关联 storyboard（无 scene/character 关联），所以直接传 storyboardId。
function markStoryboardFailed(storyboardId: number | null | undefined, errorMsg: string) {
  if (!storyboardId) return
  const ts = now()
  db.update(schema.storyboards)
    .set({ status: 'failed', updatedAt: ts })
    .where(eq(schema.storyboards.id, storyboardId))
    .run()
  logTaskProgress('VideoTask', 'failed-backfill-storyboard', { storyboardId })
}

/**
 * 归一化视频生成用到的参考素材 URL (参考图 / 配音音频)。
 *
 * kind 只影响两件事: 读本地文件时的 mime 兜底 + 失败日志的事件名 ——
 * 业务上音频走 ref_audio_* 而不是 ref_image_*，但 URL 归一化逻辑完全一样。
 */
async function normalizeVideoReferenceUrl(
  vRecordId: number,
  value: string | null | undefined,
  kind: 'image' | 'audio' = 'image',
): Promise<string | null> {
  const raw = String(value || '').trim()
  if (!raw) return null
  if (raw.startsWith('data:')) {
    // 已经是 base64，直接返回（适配器需要处理是否接受）
    return raw
  }
  if (raw.startsWith('static/') || raw.startsWith('/static/')) {
    // 本地静态文件 → 转为公网 URL 或 base64
    // STORAGE_ROOT 已包含 "static"，需要去掉路径中的 "static/" 前缀
    const localPath = raw.startsWith('/static/') ? raw.slice(1) : raw
    const relativePath = localPath.startsWith('static/') ? localPath.slice(7) : localPath
    const cleanPath = relativePath.startsWith('/') ? relativePath : `/${relativePath}`
    const filePath = path.join(STORAGE_ROOT, cleanPath)

    // 有公网存储地址 → 用公网 URL
    const storageBaseUrl = process.env.STORAGE_BASE_URL
    if (storageBaseUrl && fs.existsSync(filePath)) {
      return `${storageBaseUrl}${cleanPath}`
    }

    // 没有公网地址 → 读本地文件为 base64 传给 Agnes
    try {
      const buffer = fs.readFileSync(filePath)
      const ext = path.extname(filePath).toLowerCase()
      // Sprint 14: 音频扩展名映射 (ref_audio_* 支持 MP3/WAV/MP4/FLAC)。
      //   改前只有图片 mime, 音频会被兜底标成 image/png → 平台按图片解音频直接失败。
      const mimeType = AUDIO_MIME_BY_EXT[ext] ?? IMAGE_MIME_BY_EXT[ext] ?? (kind === 'audio' ? 'audio/mpeg' : 'image/png')
      return `data:${mimeType};base64,${buffer.toString('base64')}`
    } catch (err: any) {
      logTaskWarn('VideoTask', kind === 'audio' ? 'read-local-audio-failed' : 'read-local-image-failed', {
        videoGenId: vRecordId,
        filePath,
        error: err.message,
      })
    }
    return null
  }
  return raw
}

/** 图片扩展名 → mime (原有逻辑抽成常量, Sprint 14 只是加了 AUDIO_MIME_BY_EXT) */
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

/**
 * Sprint 14 (PM msg-20261019-074): 音频扩展名 → mime。
 * 平台 ref_audio_* 文档写明支持 MP3/WAV/MP4/FLAC; .m4a 也按 audio/mp4 处理。
 */
const AUDIO_MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
}

/**
 * Sprint 14 + ★ msg-20261204-002: 取本镜的参考音频 (ref_audio_0~2), 归一化成 adapter 能直接用的 URL。
 *
 * 真源: storyboards.tts_audio_url (整镜混音) + storyboards.tts_segments (分角色的音频段),
 * 不接受前端传参 —— 前端说什么不算数, 避免刷脏数据。
 *
 * ★ msg-20261204-002 改了什么 (之前一律只发整镜混音一条):
 *   · 本镜有【≥2 个说话角色】(按 tts_segments.speaker 分组, 不靠出现顺序猜)
 *     → 每个角色一路: 该角色在本镜的全部台词音频段拼成一条 (见 ref-audio-speaker-tracks.ts)
 *   · 单角色 / 没台词 / 音频段缺文件 / 超过平台 3 路 / 拼轨失败
 *     → 仍是今天的单路整镜混音 (逐字零回归)
 *   · prompt 里对应的 <Audio k> 声明【不在这里写】—— 要等平台实际收下哪几路确认之后,
 *     由调用方用 applyRefAudioDeclarations 对齐 (见 processVideoGeneration)
 * 配套注意: zm_u08/u24 生成的视频可能自带口型音轨, 合成阶段要防重复混音 (见 handoff)。
 */
async function resolveStoryboardRefAudio(
  vRecordId: number,
  storyboardId: number | null | undefined,
  opts: { allowPerSpeaker?: boolean } = {},
): Promise<{
  urls: string[]
  mixUrl: string | null
  intent: RefAudioIntent
  slots: RefAudioSlot[]
  speakers: string[]
  droppedSpeakers: string[]
  reason: string
  trackFailures: Array<{ slot: number; speaker: string; error: string }>
}> {
  const singleMix = (
    mixUrl: string | null,
    intent: RefAudioIntent,
    reason: string,
    speakers: string[] = [],
    droppedSpeakers: string[] = [],
    trackFailures: Array<{ slot: number; speaker: string; error: string }> = [],
  ) => ({
    urls: mixUrl ? [mixUrl] : [],
    mixUrl,
    intent,
    slots: [] as RefAudioSlot[],
    speakers,
    droppedSpeakers,
    reason,
    trackFailures,
  })

  if (!storyboardId) return singleMix(null, 'none', 'no-storyboard')

  const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).all()
  const rawMix = sb?.ttsAudioUrl
  const mixUrl = rawMix ? await normalizeVideoReferenceUrl(vRecordId, rawMix, 'audio') : null

  let segments: RefAudioSegmentInput[] = []
  if (sb?.ttsSegments) {
    try {
      const arr = typeof sb.ttsSegments === 'string' ? JSON.parse(sb.ttsSegments) : sb.ttsSegments
      if (Array.isArray(arr)) segments = arr
    } catch { /* 坏 JSON → 当没有分段, 走单路 (不阻断生成) */ }
  }

  const plan = planRefAudioSlots({
    segments,
    maxSlots: REF_AUDIO_MAX_SLOTS,
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: (rel) => {
      const abs = resolveStaticAudioAbsPath(STORAGE_ROOT, rel)
      return !!abs && fs.existsSync(abs)
    },
  })

  // ★ 非 H3 模板 (general 等) 没有 <Subject N> / (Sx) 编号体系 → 拆了平台也绑不上 → 不拆
  const templateBlocks = plan.intent === 'per-speaker' && opts.allowPerSpeaker === false
  if (plan.intent !== 'per-speaker' || templateBlocks) {
    logTaskProgress('VideoTask', 'ref-audio-plan', {
      videoGenId: vRecordId,
      storyboardId,
      intent: templateBlocks ? 'single-mix' : plan.intent,
      reason: templateBlocks ? 'template-not-h3' : plan.reason,
      speakers: plan.speakers,
      droppedSpeakers: plan.droppedSpeakers,
      diagnostics: plan.diagnostics,
      hint: '不拆: 仍走今天的单路整镜混音 (单角色 / 没台词 / 超过 3 路 / 有分段没 speaker / 非 H3 模板)',
    })
    return singleMix(
      mixUrl,
      templateBlocks ? 'single-mix' : plan.intent,
      templateBlocks ? 'template-not-h3' : plan.reason,
      plan.speakers,
      plan.droppedSpeakers,
    )
  }

  const built = buildSpeakerTracks({
    storyboardId,
    slots: plan.slots,
    storageRoot: STORAGE_ROOT,
    concat: ffmpegConcat,
  })

  // 有槽位没拼出来 → 整镜降级回单路 (不发一半, 免得某个角色整个没声音)
  if (built.failed.length > 0 || built.tracks.length !== plan.slots.length) {
    logTaskWarn('VideoTask', 'ref-audio-track-build-failed', {
      videoGenId: vRecordId,
      storyboardId,
      failed: built.failed,
      hint: '某个角色的参考音频没拼出来 → 整镜降级回单路整镜混音 (不发一半, 免得某个角色没声音)',
    })
    return singleMix(mixUrl, 'single-mix', 'speaker-track-build-failed', plan.speakers, plan.speakers, built.failed)
  }

  const urls: string[] = []
  for (const t of built.tracks) {
    const u = await normalizeVideoReferenceUrl(vRecordId, t.relPath, 'audio')
    if (!u) {
      logTaskWarn('VideoTask', 'ref-audio-track-normalize-failed', {
        videoGenId: vRecordId,
        storyboardId,
        slot: t.slot,
        speaker: t.speaker,
        relPath: t.relPath,
        hint: '分角色音频归一化失败 → 整镜降级回单路整镜混音',
      })
      return singleMix(mixUrl, 'single-mix', 'speaker-track-normalize-failed', plan.speakers, plan.speakers)
    }
    urls.push(u)
  }

  logTaskProgress('VideoTask', 'ref-audio-plan', {
    videoGenId: vRecordId,
    storyboardId,
    intent: plan.intent,
    reason: plan.reason,
    speakers: plan.speakers,
    slots: built.tracks.map((t) => ({
      slot: t.slot,
      speaker: t.speaker,
      segmentCount: t.segmentCount,
      relPath: t.relPath,
      reused: t.reused,
    })),
    diagnostics: plan.diagnostics,
    hint: '分角色参考音频: ref_audio_{slot} = 该角色在本镜的全部台词音频段 (按 speaker 分组, 不靠出现顺序)',
  })

  return {
    urls,
    mixUrl,
    intent: 'per-speaker',
    slots: plan.slots,
    speakers: plan.speakers,
    droppedSpeakers: [],
    reason: plan.reason,
    trackFailures: [],
  }
}

/**
 * ★ Sprint 31 (PM msg-20261102-136): 本镜【显式关联的道具图】(storyboard_props → props.image_url)。
 *
 * 数据来源只认 storyboard_props (用户在【镜头图片】页手工关联的), 不走 3-gram 兜底
 *   —— 兜底那是生图链路的策略 (collectShotPropAssets), 视频侧只认用户显式勾的。
 * 没关联 / 道具图还没生成 / 查表失败 → 返回空数组 → 调用方一个字节都不加,
 *   行为跟改动前逐字一致 (老剧集零回归)。
 *
 * 顺序: 按 props.id 升序 (关联表 storyboard_props 只有 (storyboard_id, prop_id) 联合主键,
 *   没有顺序列, 还原不了用户勾选的先后 —— 与生图侧 (ctx.keyProps 顺序) 保持一致)。
 */
async function resolveStoryboardPropReferenceImages(
  vRecordId: number,
  storyboardId: number | null | undefined,
): Promise<{ url: string; name: string }[]> {
  if (!storyboardId) return []
  try {
    const links = db.select({ propId: schema.storyboardProps.propId })
      .from(schema.storyboardProps)
      .where(eq(schema.storyboardProps.storyboardId, storyboardId)).all()
    const ids = links.map(l => l.propId).filter(Boolean)
    if (!ids.length) return []
    const rows = db.select({
      id: schema.props.id,
      name: schema.props.name,
      imageUrl: schema.props.imageUrl,
      localPath: schema.props.localPath,
    }).from(schema.props).where(inArray(schema.props.id, ids)).all()
    const out: { url: string; name: string }[] = []
    for (const r of rows.sort((a, b) => a.id - b.id)) {
      const name = String(r.name || '').trim()
      const raw = String(r.imageUrl || r.localPath || '').trim()
      if (!name || !raw) continue
      const url = await normalizeVideoReferenceUrl(vRecordId, raw)
      if (!url) continue
      out.push({ url, name })
    }
    if (out.length) {
      logTaskProgress('VideoTask', 'prop-refs-resolved', {
        videoGenId: vRecordId,
        storyboardId,
        propCount: out.length,
        props: out.map(p => p.name),
        hint: '本镜显式关联的道具图, 会并进 Ref2V 的 ref_image_N (末尾追加)',
      })
    }
    return out
  } catch (e: any) {
    // ★ 查表失败【绝不能】连带视频生成失败 → 返回空, 行为跟改动前一致
    logTaskWarn('VideoTask', 'prop-refs-lookup-failed', {
      videoGenId: vRecordId,
      storyboardId,
      error: e?.message || String(e),
      hint: '道具关联查询失败, 道具图未进参考图 (不影响本次视频生成)',
    })
    return []
  }
}

/**
 * ★ Sprint 52 (PM msg-20261117-207): 本镜【出场角色的形象图】(只对 minimax_h3_803 生效)
 *
 * 数据来源:
 *   · 关联: storyboard_characters (用户在分镜页手工勾选的出场角色)
 *   · 图片: characters.image_url (角色形象图)
 *   · 顺序: 本 episode 的角色序列按 characters.id 升序 —— ★ 这个顺序就是 prompt 里 <Subject N> 的编号顺序
 *     (与 resolveGenerationInjectContext 取角色表的顺序完全一致 → 编号对得上)
 *
 * ★ fail-safe: 查表失败 / 角色没图 → 返回空数组, 绝不连带视频生成失败 (与道具参考图同一套行为)。
 */

/**
 * ★ msg-20261211-006: 本镜的过渡类型（连续性指令的单一事实源）。
 *   space ⇒ 只写 B 类（不继承背景与光线）; 连续镜(空) ⇒ 只写 A 类; character_entry ⇒ 不写跨镜指令。
 */
function resolveShotTransitionKind(storyboardId: number | null | undefined): string {
  return resolveShotTextFacts(storyboardId).transitionKind
}

/**
 * ★ msg-20261211-006 (QA 追加项 ①/④): 本镜的【文字事实】——
 *   transitionKind（连续性 A/B 类的唯一依据）+ 原始中文描述/动作（青色判定的依据）。
 *   ★ 青色判定不能用 vRecord.prompt（那是翻译/改写后的英文, 不含汉字青/翠 ⇒ 永远不触发）。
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

/**
 * ★ msg-20261211-003: 收集【本镜主体事实】(出镜角色 / 画外音角色 / 本镜道具)。
 *
 * ★ 出镜判定的三个事实源（AC5: 复用, 不另写一套）:
 *   ① 出镜角色 = storyboard_characters 关联表（033/035 的唯一事实源）
 *   ② 画外音   = resolveShotVisibility（msg-20261208-035: 描述里可见 ⇒ 以画面为准）
 *   ③ 可见度   = resolveCharacterVisibilityTier（msg-20261211-002: 判不出 ⇒ 不判）
 */
async function collectShotSubjectFacts(
  storyboardId: number | null | undefined,
  episodeCharacters: Array<{ id: number; name: string }>,
): Promise<ShotSubjectFacts | null> {
  if (!storyboardId) return null
  try {
    const sbRows = db.select().from(schema.storyboards)
      .where(eq(schema.storyboards.id, storyboardId)).all()
    const sb: any = sbRows[0]
    if (!sb) return null

    // ① 出镜角色 = 关联表
    const links = db.select({ characterId: schema.storyboardCharacters.characterId })
      .from(schema.storyboardCharacters)
      .where(eq(schema.storyboardCharacters.storyboardId, storyboardId)).all() as any[]
    const linkIds = new Set<number>(links.map(l => Number(l.characterId)).filter(Boolean))
    const onscreen = episodeCharacters.filter(c => linkIds.has(Number(c.id)))

    // ② 画外音 = 035 口径（描述里可见 ⇒ 以画面为准 ⇒ 不算 voice-only）
    const offScreenNames = parseOffScreenSpeakers(sb.offScreenSpeakers)
    const visibility = resolveShotVisibility({
      description: sb.description,
      action: sb.action,
      characters: episodeCharacters,
      offScreenNames,
    })
    const onscreenNames = new Set(onscreen.map(c => c.name))
    const voiceOnlyNames = [...visibility.voiceOnlyNames, ...visibility.markerOnlyNames]
      .filter(n => !onscreenNames.has(n))

    // ③ 可见度 = 002 的四档（判不出 ⇒ 不判 ⇒ 保守不写 voice-only）
    const voiceOnlyCharacters = voiceOnlyNames
      .map(name => {
        const ch = episodeCharacters.find(c => c.name === name)
        const tier = ch ? resolveCharacterVisibilityTier({
          shotType: sb.shotType,
          description: sb.description,
          action: sb.action,
          characterName: name,
          characterNames: episodeCharacters.map(c => c.name),
        }) : null
        // ★ 描述里明显拍得到他 ⇒ 他不是 voice-only（035 口径 + 002 的可见度交叉验证）
        if (tier && tier.tier === 'face_visible') return null
        const idx = episodeCharacters.findIndex(c => c.name === name)
        return { name, subjectIndex: idx >= 0 ? idx + 1 : null }
      })
      .filter(Boolean) as Array<{ name: string; subjectIndex: number | null }>

    // ④ 本镜道具 = storyboard_props 关联 + props 行（取英文描述; 中文描述不塞进英文 prompt）
    const propLinks = db.select({ propId: schema.storyboardProps.propId })
      .from(schema.storyboardProps)
      .where(eq(schema.storyboardProps.storyboardId, storyboardId)).all() as any[]
    const propIds = propLinks.map(l => Number(l.propId)).filter(Boolean)
    let props: Array<{ name: string; text: string | null }> = []
    if (propIds.length) {
      const propRows = db.select({
        id: schema.props.id,
        name: schema.props.name,
        prompt: schema.props.prompt,
        description: schema.props.description,
      }).from(schema.props).where(inArray(schema.props.id, propIds)).all() as any[]
      props = propRows.map(p => ({
        name: String(p.name || ''),
        // ★ 道具的英文描述（props.prompt 优先, 与道具图入口同一口径）
        text: String(p.prompt || p.description || ''),
      }))
    }

    return {
      onscreenCharacters: onscreen.map(c => ({ id: c.id, name: c.name })),
      voiceOnlyCharacters,
      props,
    }
  } catch (err: any) {
    logTaskWarn('VideoTask', 'subject-facts-collect-fail', {
      storyboardId,
      error: err?.message || String(err),
    })
    return null
  }
}

async function resolveStoryboardCharacterReferenceImages(
  vRecordId: number,
  storyboardId: number | null | undefined,
  episodeId: number | null | undefined,
  opts: { switchOn: boolean; referenceMode: string | null | undefined },
): Promise<{ url: string; name: string; subjectIndex: number }[]> {
  if (!storyboardId || !episodeId) return []
  try {
    // ★ 单 208 B1: 五种跳过原因各自可区分 (开关关 / 模式不是 first_last / 没有关联角色 / 角色没图 / 最终工作流不是 803)
    if (!opts.switchOn) {
      logTaskProgress('VideoTask', 'char-refs-skipped', {
        videoGenId: vRecordId, storyboardId,
        reason: 'switch-off',
        hint: '用户关掉了「角色参考图」开关 → 不注入 (请求体与改动前一致)',
      })
      return []
    }
    // ★ 单 208 B1: 非 first_last 模式【不做角色图查询】(省一次 DB 往返 + 避免日志噪音)
    if (opts.referenceMode !== 'first_last') {
      logTaskProgress('VideoTask', 'char-refs-skipped', {
        videoGenId: vRecordId, storyboardId,
        reason: 'mode-not-first-last',
        referenceMode: opts.referenceMode || '(none)',
        hint: '只有 first_last 路线才有「首帧 slot0 / 尾帧 slot1 + 角色图 slot2 起」的槽位语义',
      })
      return []
    }
    // ★ character_entry 类过渡镜: 人物尚未入画 → 带角色图等于人提前入画 (与生图侧既有规则一致)
    const [sb] = db.select({
      isTransition: schema.storyboards.isTransition,
      transitionKind: schema.storyboards.transitionKind,
      // ★ msg-20261208-033 (AC12): 本镜画外音角色 —— 视频侧与生图侧同一张关联表、同一套口径。
      offScreenSpeakers: schema.storyboards.offScreenSpeakers,
    }).from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).all()
    if (sb?.isTransition && sb?.transitionKind === 'character_entry') {
      logTaskProgress('VideoTask', 'char-refs-skipped', {
        videoGenId: vRecordId, storyboardId,
        reason: 'character-entry-transition',
        hint: 'character_entry 类过渡镜 (人物尚未入画) → 不带角色图',
      })
      return []
    }
    const links = db.select({ characterId: schema.storyboardCharacters.characterId })
      .from(schema.storyboardCharacters)
      .where(eq(schema.storyboardCharacters.storyboardId, storyboardId)).all()
    const ids = [...new Set(links.map(l => l.characterId).filter(Boolean))]
    if (!ids.length) {
      logTaskProgress('VideoTask', 'char-refs-skipped', {
        videoGenId: vRecordId, storyboardId,
        reason: 'no-linked-characters',
        hint: '本镜没有关联任何角色 → 没有角色形象图可喂',
      })
      return []
    }
    // 本 episode 的角色序列 (characters.id 升序) = <Subject N> 编号顺序
    const epLinks = db.select({ characterId: schema.episodeCharacters.characterId })
      .from(schema.episodeCharacters)
      .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
    const epIds = [...new Set(epLinks.map(l => l.characterId).filter(Boolean))].sort((a, b) => a - b)
    const subjectIndexOf = new Map<number, number>(epIds.map((id, i) => [id, i + 1]))
    const rows = db.select({
      id: schema.characters.id,
      name: schema.characters.name,
      imageUrl: schema.characters.imageUrl,
    }).from(schema.characters).where(inArray(schema.characters.id, ids)).all()
    const out: { url: string; name: string; subjectIndex: number }[] = []
    const skipped: Array<{ name: string; reason: string }> = []
    // ★ msg-20261208-035: 本镜【出镜】角色 = storyboard_characters 关联表 (唯一事实源)。
    //   ★ 不再按 off_screen_speakers 剔除角色形象图 —— 「（画外）」只修饰【声音来源】,
    //     拆解层已按【本镜画面描述】判出镜 (人可以在画面里、声音从画外来 ⇒ 他的形象图要喂)。
    for (const r of rows.sort((a, b) => a.id - b.id)) {
      const name = String(r.name || '').trim()
      const subjectIndex = subjectIndexOf.get(r.id)
      if (!subjectIndex) { skipped.push({ name, reason: 'not-in-episode-characters' }); continue }
      const raw = String(r.imageUrl || '').trim()
      if (!raw) { skipped.push({ name, reason: 'no-image' }); continue }
      const url = await normalizeVideoReferenceUrl(vRecordId, raw)
      if (!url) { skipped.push({ name, reason: 'url-normalize-failed' }); continue }
      out.push({ url, name, subjectIndex })
    }
    logTaskProgress('VideoTask', 'char-refs-resolved', {
      videoGenId: vRecordId, storyboardId,
      count: out.length,
      // ★ msg-20261208-035: 本镜画外音名单只留痕 (【声音来源】), 不再据此剔除角色形象图
      offScreenSpeakers: parseOffScreenSpeakers(sb?.offScreenSpeakers ?? null),
      characters: out.map(c => ({ name: c.name, subjectIndex: c.subjectIndex })),
      skipped,
      hint: '本镜出场角色的形象图 (按 <Subject N> 升序) → 是否注入由 adapter 按它最终用的工作流判断 (单 208 B2)',
    })
    return out
  } catch (e: any) {
    // ★ 查表失败【绝不能】连带视频生成失败 → 返回空, 行为跟改动前一致
    logTaskWarn('VideoTask', 'char-refs-lookup-failed', {
      videoGenId: vRecordId, storyboardId,
      error: e?.message || String(e),
      hint: '角色关联查询失败 → 不注入角色图 (不影响本次视频生成)',
    })
    return []
  }
}

/** 数中文字符个数 —— 用来判断 prompt 到底翻没翻 (翻译 fallback 时 prompt 还是中文) */
function countChineseChars(text: string): number {
  const m = String(text || '').match(/[\u4e00-\u9fff]/g)
  return m ? m.length : 0
}

/**
 * Sprint 15: 取本镜台词时间轴, 并格式化成能直接注入 prompt 的字符串。
 *
 * 跟 resolveStoryboardRefAudio 分开而不是合并 —— 两者读的是同一行 storyboards,
 * 但一个产出 URL (Sprint 14 给 ref_audio_0) 一个产出文本 (Sprint 15 拼 prompt),
 * 拆开各自好测也好改。视频生成本身要跑几分钟, 多一次主键查询无所谓。
 *
 * 没配音 / 没拆段 / 解析失败 → 全部返回空, 调用方一个字都不加, 行为跟 Sprint 14 之前完全一致。
 */
async function buildStoryboardDialogueTimeline(
  vRecordId: number,
  storyboardId: number | null | undefined,
  videoDuration?: number | null,
): Promise<{ text: string; count: number; totalSec: number; skippedCount: number; filteredCount: number; truncatedCount: number }> {
  const empty = { text: '', count: 0, totalSec: 0, skippedCount: 0, filteredCount: 0, truncatedCount: 0 }
  if (!storyboardId) return empty
  const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).all()
  if (!sb?.ttsSegments) return empty
  // videoDuration 传进去是为了让时间码不超出画面时长 (Sprint 16) —— prompt 写到 9.7s 而
  // H3 只生成 9s 画面, 多出来的时间码没有意义。totalSec 仍报真实音频总时长, overflow 告警靠它。
  const result = await buildDialogueTimeline(sb.ttsSegments, storyboardId, videoDuration)
  return {
    text: formatDialogueTimeline(result.items),
    count: result.items.length,
    totalSec: result.totalSec,
    skippedCount: result.skippedCount,
    filteredCount: result.filteredCount,
    truncatedCount: result.truncatedCount,
  }
}

/**
 * Sprint 23 Task C: 取生成期注入需要的上下文 —— 本镜的配音分段 + 本 episode 的角色表。
 *
 * 角色表按 characters.id 升序 —— 这个顺序就是 <Subject N> / (Sx) 的编号顺序
 * (PM 决策: episode 内角色的固定序号, 跨镜跨集都不换)。
 */
async function resolveGenerationInjectContext(
  storyboardId: number | null | undefined,
  episodeId: number | null | undefined,
): Promise<{
  ttsSegments: Array<{ speaker?: string; text?: string; isNarrator?: boolean; voice?: string }> | null
  characters: Array<{ id: number; name: string; appearancePermanent?: string; personality?: string; role?: string }> | null
  previousResult: string | null
}> {
  const empty = { ttsSegments: null, characters: null, previousResult: null }
  if (!storyboardId || !episodeId) return empty
  try {
    const [sb] = db.select({ ttsSegments: schema.storyboards.ttsSegments })
      .from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).all()
    let ttsSegments: Array<{ speaker?: string; text?: string; isNarrator?: boolean; voice?: string }> | null = null
    if (sb?.ttsSegments) {
      try {
        const arr = typeof sb.ttsSegments === 'string' ? JSON.parse(sb.ttsSegments) : sb.ttsSegments
        if (Array.isArray(arr) && arr.length) ttsSegments = arr
      } catch { /* 坏 JSON → 当没有台词, 不阻断生成 */ }
    }
    // 上一镜的收尾状态 (同 episode, storyboard_number = 当前 - 1) —— H3 模板的"承接上一镜"注入用
    let previousResult: string | null = null
    try {
      const [cur] = db.select({
        storyboardNumber: schema.storyboards.storyboardNumber,
        sceneId: schema.storyboards.sceneId,
      }).from(schema.storyboards).where(eq(schema.storyboards.id, storyboardId)).all()
      if (cur) {
        const [prev] = db.select({ result: schema.storyboards.result, sceneId: schema.storyboards.sceneId })
          .from(schema.storyboards)
          .where(and(
            eq(schema.storyboards.episodeId, episodeId),
            eq(schema.storyboards.storyboardNumber, (cur.storyboardNumber || 1) - 1),
          ))
          .all()
        // 只有同场景的上一镜才承接 (跨场景不承接)
        if (prev && prev.sceneId === cur.sceneId) previousResult = prev.result || null
      }
    } catch { /* 取不到就跳过承接, 不阻断生成 */ }

    const charLinks = db.select({ characterId: schema.episodeCharacters.characterId })
      .from(schema.episodeCharacters).where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
    const ids = [...new Set(charLinks.map((l) => l.characterId))].sort((a, b) => a - b)
    const characters = ids.length
      ? db.select({
        id: schema.characters.id,
        name: schema.characters.name,
        appearancePermanent: schema.characters.appearancePermanent,
        personality: schema.characters.personality,
        role: schema.characters.role,
      }).from(schema.characters).where(inArray(schema.characters.id, ids)).all()
        .sort((a, b) => a.id - b.id)
        // DB 的可空列 → 接口里的可选字段 (null 统一成 undefined)
        .map((c) => ({
          id: c.id,
          name: c.name,
          appearancePermanent: c.appearancePermanent ?? undefined,
          personality: c.personality ?? undefined,
          role: c.role ?? undefined,
        }))
      : []
    return { ttsSegments, characters, previousResult }
  } catch (err: any) {
    logTaskWarn('VideoTask', 'inject-context-failed', {
      storyboardId, episodeId, error: err?.message || String(err),
      hint: '取生成期注入上下文失败, 本次不注入对白/主体绑定 (不阻断视频生成)',
    })
    return empty
  }
}

/**
 * Sprint 17 Task E④: 场景第一镜必须交代地点 (老路径 二 镜头顺序铁律)。
 *
 * ⚠️ 先只 warn 不强制改 (PM Task E 明确要求) —— 强制改会跟 LLM 的整体设计冲突, 得不偿失。
 *   查 2 次 DB (本镜 + 同场景第一镜), 视频生成本来就要跑几分钟, 多一次主键查询无所谓。
 */
function checkSceneOpeningWideShot(storyboardId: number | null | undefined): void {
  if (!storyboardId) return
  const [sb] = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, storyboardId)).all()
  if (!sb?.sceneId) return
  // ⚠️ 必须按 episodeId 隔离 (QA msg-20261021-077 Bug-2):
  //   scene 是 drama 级资源, 同一个 scene 可以被多个 episode 复用 (episode_scenes 关联表),
  //   不加 episode 过滤的话, 上一集用过的 scene 会把"本集场景第一镜"判定吃掉 → 告警永远不触发。
  const firstInScene = db.select({
    id: schema.storyboards.id,
    shotType: schema.storyboards.shotType,
  })
    .from(schema.storyboards)
    .where(and(
      eq(schema.storyboards.sceneId, sb.sceneId),
      eq(schema.storyboards.episodeId, sb.episodeId),
    ))
    .orderBy(asc(schema.storyboards.storyboardNumber))
    .all()[0]
  if (!firstInScene || firstInScene.id !== sb.id) return
  const check = checkSceneOpensWithWideShot(true, firstInScene.shotType)
  if (!check.shouldWarn) return
  logTaskWarn('VideoTask', 'scene-opens-not-wide-shot', {
    storyboardId,
    sceneId: sb.sceneId,
    shotType: check.shotType,
    hint: '所属场景的第一镜不是全景 —— 老路径铁律要求场景开头第一镜交代地点, 建议重拆这一镜',
  })
}

async function normalizeVideoReferenceUrls(raw: string | null | undefined): Promise<string[]> {
  if (!raw) return []
  let refs: string[] = []
  try {
    refs = JSON.parse(raw)
  } catch {
    refs = []
  }
  const normalized = await Promise.all(
    Array.from(new Set(refs.map((item) => String(item || '').trim()).filter(Boolean))).map((item) => normalizeVideoReferenceUrl(0, item)),
  )
  return normalized.filter((item): item is string => !!item)
}

/**
 * ★ msg-20261211-001: 轮询【认领】包装 —— 同一个 task_id 同时只允许一个轮询者。
 *   进程内轮询 (generateVideo 拉起的这条) 与【兜底对账 / 重启接管】互斥 ⇒ 不重复轮询同一任务 (AC1 幂等)。
 *   ★ 进程重启后进程内认领表清空 ⇒ 兜底对账可以重新接管被 CI 杀掉的那批任务。
 */
async function pollVideoTask(id: number, config: AIConfig, videoId: string, taskId: string, storyboardId?: number | null) {
  if (!claimVideoTask(taskId)) {
    // 已经有别的轮询者在处理这条 (通常是兜底对账) ⇒ 不重复轮询
    logTaskWarn('VideoTask', 'poll-claim-conflict', { id, taskId })
    return
  }
  try {
    await pollVideoTaskInner(id, config, videoId, taskId, storyboardId)
  } finally {
    releaseVideoTask(taskId)
  }
}

async function pollVideoTaskInner(id: number, config: AIConfig, videoId: string, taskId: string, storyboardId?: number | null) {
  const adapter = getVideoAdapter(config.provider)
  // ★ msg-20261211-001: 轮询上限 30 分钟 → 2 小时 / 720 次 (见文件头 VIDEO_POLL_MAX_* 常量);连续 5 次失败就放弃
  const MAX_POLLS = VIDEO_POLL_MAX_ATTEMPTS
  const MAX_CONSECUTIVE_FAILS = 5
  // 指数退避轮询: 5s → 10s → 15s → 30s(封顶)
  // 视频生成通常 1-3 分钟,起步快一点确认开始,后段慢一点减轻 agnes 压力
  const POLL_INTERVALS_MS = [5_000, 10_000, 15_000, 30_000]
  function getPollIntervalMs(attempt: number): number {
    const idx = Math.min(attempt - 1, POLL_INTERVALS_MS.length - 1)
    return POLL_INTERVALS_MS[idx]
  }
  // ★ msg-20261211-001: 硬上限 30 分钟 → 2 小时 (provider 侧排队+推理实测 12m31s, 30 分钟会把还在正常排队的任务判成 failed)
  const MAX_POLL_DURATION_MS = VIDEO_POLL_MAX_DURATION_MS
  // 4xx / JSON 解析错误视为"端点或响应格式不对",再重试无意义,直接放弃
  const PERMANENT_STATUS = new Set([400, 401, 403, 404, 410, 422])

  let consecutiveFails = 0
  const startedAt = Date.now()

  for (let i = 0; i < MAX_POLLS; i++) {
    // 总时长硬上限
    if (Date.now() - startedAt >= MAX_POLL_DURATION_MS) {
      logTaskError('VideoTask', 'poll-duration-timeout', { id, taskId, maxDurationSec: MAX_POLL_DURATION_MS / 1000 })
      db.update(schema.videoGenerations)
        .set({
          status: 'failed',
          // ★ msg-20261211-001: 超时必须是终态 (failed) + 写明超时时长 (AC4)
          errorMsg: `轮询超时: 超过 ${Math.round(MAX_POLL_DURATION_MS / 60000)} 分钟仍未拿到结果 (provider 侧可能还在排队或推理)`,
          updatedAt: now(),
        })
        .where(eq(schema.videoGenerations.id, id)).run()
      return
    }
    await new Promise(r => setTimeout(r, getPollIntervalMs(i + 1)))
    try {
      const { url, method, headers } = adapter.buildPollRequest(config, videoId, taskId)
      logTaskProgress('VideoTask', 'poll-request', {
        id,
        taskId,
        provider: config.provider,
        method,
        url: redactUrl(url),
        attempt: i + 1,
      })
      const resp = await fetch(url, { method, headers })

      if (!resp.ok) {
        consecutiveFails++
        const body = await resp.text().catch(() => '')
        logTaskWarn('VideoTask', 'poll-http-error', {
          id,
          taskId,
          attempt: i + 1,
          status: resp.status,
          bodyPreview: body.slice(0, 200),
        })
        if (PERMANENT_STATUS.has(resp.status)) {
          // 端点不对/鉴权错,直接放弃
          logTaskError('VideoTask', 'poll-permanent-fail', {
            id, taskId, status: resp.status, error: body.slice(0, 240),
          })
          db.update(schema.videoGenerations)
            .set({ status: 'failed', errorMsg: `Poll permanent error ${resp.status}: ${body.slice(0, 200)}`, updatedAt: now() })
            .where(eq(schema.videoGenerations.id, id)).run()
          return
        }
        if (consecutiveFails >= MAX_CONSECUTIVE_FAILS) {
          logTaskError('VideoTask', 'poll-giveup', {
            id, taskId, consecutiveFails, lastStatus: resp.status,
          })
          db.update(schema.videoGenerations)
            .set({ status: 'failed', errorMsg: `Poll gave up after ${consecutiveFails} consecutive failures (last status ${resp.status})`, updatedAt: now() })
            .where(eq(schema.videoGenerations.id, id)).run()
          return
        }
        continue
      }

      // 状态 200 但响应不是 JSON(比如 agnes 返回 HTML 404 页面),JSON.parse 抛 SyntaxError
      const contentType = resp.headers.get('content-type') || ''
      const rawText = await resp.text()
      if (!contentType.includes('application/json') && !rawText.trim().startsWith('{') && !rawText.trim().startsWith('[')) {
        consecutiveFails++
        logTaskWarn('VideoTask', 'poll-non-json-response', {
          id, taskId, attempt: i + 1, contentType,
          bodyPreview: rawText.slice(0, 200),
        })
        if (consecutiveFails >= MAX_CONSECUTIVE_FAILS) {
          logTaskError('VideoTask', 'poll-giveup-non-json', {
            id, taskId, consecutiveFails,
            lastBody: rawText.slice(0, 240),
          })
          db.update(schema.videoGenerations)
            .set({ status: 'failed', errorMsg: `Poll gave up: ${consecutiveFails} consecutive non-JSON responses. Last: ${rawText.slice(0, 200)}`, updatedAt: now() })
            .where(eq(schema.videoGenerations.id, id)).run()
          return
        }
        continue
      }

      const result = JSON.parse(rawText) as any
      consecutiveFails = 0  // 成功解析,清零
      const hasAnyUrl = !!(result.url || result.video_url || result.data?.url
        || result.data?.video_url || result.output?.url || result.result?.url)
      // 记录 poll 响应用于诊断(每个轮询都打印精简版)
      logTaskProgress('VideoTask', 'poll-response', {
        id, taskId, attempt: i + 1,
        status: result.status, progress: result.progress,
        hasUrl: hasAnyUrl,
        fields: Object.keys(result).join(','),
      })
      // 完整 body 在第 1 / 5 / 10 / status 变化时打印(帮助诊断 url 字段在哪)
      const lastStatus = (globalThis as any).__lastPollStatus
      if (i < 3 || (i + 1) % 5 === 0 || (lastStatus !== undefined && lastStatus !== result.status)) {
        // 关键: 把 result 完整序列化(如果 size 太大截断)
        // 之前 result_keys 只列字段名,不知道具体值
        const resultString = JSON.stringify(result)
        const resultPreview = resultString.length > 800
          ? resultString.slice(0, 800) + '...<truncated ' + (resultString.length - 800) + ' chars>'
          : resultString
        logTaskPayload('VideoTask', 'poll-response-body', {
          id, taskId, attempt: i + 1,
          status: result.status, progress: result.progress,
          seconds: result.seconds, size: result.size,
          metadata: result.metadata,
          result_keys: Object.keys(result),
          result_preview: resultPreview,
        })
        ;(globalThis as any).__lastPollStatus = result.status
      }
      const pollResp = await adapter.parsePollResponse(result)

      if (pollResp.status === 'completed' && pollResp.videoUrl) {
        logTaskSuccess('VideoTask', 'poll-complete', { id, taskId, videoUrl: pollResp.videoUrl })
        await handleVideoComplete(id, pollResp.videoUrl, null, storyboardId)
        return
      }
      if (pollResp.status === 'failed') {
        const errorMsg = pollResp.error || 'Video generation failed'
        logTaskError('VideoTask', 'poll-failed', { id, taskId, error: errorMsg })
        db.update(schema.videoGenerations)
          .set({ status: 'failed', errorMsg, updatedAt: now() })
          .where(eq(schema.videoGenerations.id, id)).run()
        markStoryboardFailed(storyboardId, errorMsg)
        return
      }
      // 仍 processing,继续下一轮
    } catch (err: any) {
      consecutiveFails++
      logTaskWarn('VideoTask', 'poll-retry', { id, taskId, attempt: i + 1, error: err.message })
      if (consecutiveFails >= MAX_CONSECUTIVE_FAILS) {
        logTaskError('VideoTask', 'poll-giveup-exception', { id, taskId, consecutiveFails, error: err.message })
        const failMsg = `Poll gave up after ${consecutiveFails} consecutive exceptions: ${err.message}`
        db.update(schema.videoGenerations)
          .set({ status: 'failed', errorMsg: failMsg, updatedAt: now() })
          .where(eq(schema.videoGenerations.id, id)).run()
        markStoryboardFailed(storyboardId, failMsg)
        return
      }
    }
  }
  // 用尽 MAX_POLLS
  logTaskError('VideoTask', 'poll-timeout', { id, taskId, maxPolls: MAX_POLLS })
  // ★ msg-20261211-001: 次数用尽也是超时 ⇒ 终态 + 写明超时时长 (AC4)
  const failMsg = `轮询超时: 超过 ${Math.round(MAX_POLL_DURATION_MS / 60000)} 分钟仍未拿到结果 (provider 侧可能还在排队或推理)`
  db.update(schema.videoGenerations)
    .set({ status: 'failed', errorMsg: failMsg, updatedAt: now() })
    .where(eq(schema.videoGenerations.id, id)).run()
  markStoryboardFailed(storyboardId, failMsg)
}

async function handleVideoComplete(id: number, videoUrl: string, duration: number | null | undefined, storyboardId?: number | null) {
  const localPath = await downloadFile(videoUrl, 'videos')
  db.update(schema.videoGenerations)
    .set({ videoUrl, localPath, status: 'completed', completedAt: now(), updatedAt: now() })
    .where(eq(schema.videoGenerations.id, id))
    .run()
  logTaskSuccess('VideoTask', 'downloaded', { id, localPath, storyboardId, duration })

  if (storyboardId) {
    db.update(schema.storyboards)
      .set({ videoUrl: localPath, duration: duration || undefined, updatedAt: now() })
      .where(eq(schema.storyboards.id, storyboardId))
      .run()
  }
}


/* ══════════════════════════════════════════════════════════════════════════
 * ★ msg-20261211-001: 视频轮询的三层自愈
 *   ① 重启接管 —— 服务启动即接管库中还在飞 (status=processing + task_id) 的任务
 *   ② 兜底对账 —— 周期性 (≤2 分钟) 扫一次陈旧行, 查 provider 状态并落库
 *   ③ 手动重查 —— 用户点一下就能查一次 (只查状态, 不生成、不扣费)
 * ★ 根因: 轮询原本是【进程内 in-process 循环】(generateVideo 拉起的 pollVideoTask)
 *   ⇒ CI 重建容器把轮询杀掉 ⇒ provider 侧成功、项目永远 processing ⇒ 刷新无用。
 * ★ 全部只【查状态】, 绝不重新生成 ⇒ 零扣费。
 * ══════════════════════════════════════════════════════════════════════════ */

export interface VideoReconcileSummary {
  scanned: number
  candidates: number
  completed: number
  failed: number
  stillProcessing: number
  skipped: number
  skippedNoConfig: number
  skippedProviderMismatch: number
  errors: number
  historicalZombies: number
}

type VideoStatusProbe =
  | { outcome: 'completed'; videoUrl: string }
  | { outcome: 'failed'; errorMsg: string }
  | { outcome: 'processing' }
  | { outcome: 'skip'; reason: string }

/**
 * ★ msg-20261211-001: 查一次 provider 侧的任务状态。
 * ★ 只查状态 —— 绝不重新生成、绝不扣费。
 */
async function probeProviderVideoStatus(
  row: { id: number; taskId: string; provider?: string | null },
  config: AIConfig,
): Promise<VideoStatusProbe> {
  const adapter = getVideoAdapter(config.provider)
  const providerKey = String(row.provider || config.provider || '').toLowerCase()
  if (VIDEO_RECONCILE_SKIP_PROVIDERS.has(providerKey)) {
    return { outcome: 'skip', reason: `provider=${providerKey} 不支持按 task_id 轮询` }
  }

  let url = ''
  let method = 'GET'
  let headers: Record<string, string> = {}
  try {
    const req: any = adapter.buildPollRequest(config, row.taskId, row.taskId)
    url = req.url
    method = req.method || 'GET'
    headers = (req.headers || {}) as Record<string, string>
  } catch (err: any) {
    return { outcome: 'skip', reason: `拼轮询请求失败: ${err?.message || String(err)}` }
  }

  let resp: Response
  try {
    resp = await fetch(url, { method, headers, signal: AbortSignal.timeout(30_000) })
  } catch (err: any) {
    return { outcome: 'skip', reason: `查询 provider 失败: ${err?.message || String(err)}` }
  }
  if (!resp.ok) {
    // ★ 不写终态: 可能是【配置/端点不对】(active config 换了 / baseUrl 变了) ⇒ 写 failed 会误伤用户数据
    return { outcome: 'skip', reason: `provider 返回 HTTP ${resp.status}` }
  }

  const rawText = await resp.text().catch(() => '')
  let result: any
  try {
    result = JSON.parse(rawText)
  } catch {
    return { outcome: 'skip', reason: 'provider 返回的不是 JSON' }
  }

  const pollResp: any = await adapter.parsePollResponse(result)
  if (pollResp?.status === 'completed' && pollResp.videoUrl) {
    return { outcome: 'completed', videoUrl: pollResp.videoUrl }
  }
  if (pollResp?.status === 'failed') {
    return { outcome: 'failed', errorMsg: pollResp.error || 'Video generation failed' }
  }
  return { outcome: 'processing' }
}

/**
 * ★ msg-20261211-001: 兜底对账 —— 扫出【长时间没更新】的 processing 行, 查一次 provider 状态并落库。
 *
 * · completed ⇒ 落 video_url + completed_at + local_path, 并把视频地址写回 storyboard (与既有成功路径同一套字段)
 * · failed    ⇒ 落 failed + error_msg
 * · processing⇒ 什么都不写 (下一轮再查)
 * ★ 只查状态, 绝不重新生成 ⇒ 零扣费。
 * ★ 超过任务总预算的老行 (历史僵尸行) 【不】自动碰 —— 批量写生产库要用户点头 (AC6), 这里只报数。
 */
export async function reconcileStaleVideoTasks(opts?: {
  staleMs?: number
  budgetMs?: number
}): Promise<VideoReconcileSummary> {
  const nowMs = Date.now()
  const staleMs = opts?.staleMs ?? VIDEO_POLL_RECOVER_STALE_MS
  const budgetMs = opts?.budgetMs ?? VIDEO_POLL_RECOVER_BUDGET_MS
  const summary: VideoReconcileSummary = {
    scanned: 0, candidates: 0, completed: 0, failed: 0, stillProcessing: 0,
    skipped: 0, skippedNoConfig: 0, skippedProviderMismatch: 0, errors: 0, historicalZombies: 0,
  }

  const rows: any[] = db.select().from(schema.videoGenerations)
    .where(eq(schema.videoGenerations.status, 'processing'))
    .all() as any[]
  summary.scanned = rows.length
  summary.historicalZombies = selectHistoricalZombieRows(rows, { now: nowMs, budgetMs }).length

  const candidates: any[] = selectRecoverableVideoRows(rows, { now: nowMs, staleMs, budgetMs })
  summary.candidates = candidates.length
  if (candidates.length === 0) return summary

  const config = getActiveConfig('video', { silent: true })
  if (!config) {
    summary.skippedNoConfig = candidates.length
    logTaskWarn('VideoTask', 'reconcile-no-config', { candidates: candidates.length })
    return summary
  }

  for (const row of candidates) {
    const taskId = String(row.taskId || '')
    if (!claimVideoTask(taskId)) {
      // 已被进程内轮询者持有 ⇒ 不重复轮询同一任务 (AC1 幂等)
      summary.skipped++
      continue
    }
    try {
      // ★ video_generations 表没存 configId (do_not_touch: 不新增列) ⇒ 只能按 provider 对齐
      if (String(row.provider || '').toLowerCase() !== String(config.provider || '').toLowerCase()) {
        summary.skippedProviderMismatch++
        logTaskWarn('VideoTask', 'reconcile-provider-mismatch', {
          id: row.id, taskId, rowProvider: row.provider, activeProvider: config.provider,
        })
        continue
      }
      const probe = await probeProviderVideoStatus(row, config)
      if (probe.outcome === 'completed') {
        logTaskSuccess('VideoTask', 'reconcile-complete', { id: row.id, taskId })
        await handleVideoComplete(row.id, probe.videoUrl, null, row.storyboardId)
        summary.completed++
      } else if (probe.outcome === 'failed') {
        logTaskError('VideoTask', 'reconcile-failed', { id: row.id, taskId, error: probe.errorMsg })
        db.update(schema.videoGenerations)
          .set({ status: 'failed', errorMsg: probe.errorMsg, updatedAt: now() })
          .where(eq(schema.videoGenerations.id, row.id)).run()
        markStoryboardFailed(row.storyboardId, probe.errorMsg)
        summary.failed++
      } else if (probe.outcome === 'processing') {
        summary.stillProcessing++
      } else {
        summary.skipped++
        logTaskWarn('VideoTask', 'reconcile-skip', { id: row.id, taskId, reason: probe.reason })
      }
    } catch (err: any) {
      summary.errors++
      logTaskError('VideoTask', 'reconcile-error', { id: row.id, taskId, error: err?.message || String(err) })
    } finally {
      releaseVideoTask(taskId)
    }
  }
  return summary
}

export interface VideoRecheckResult {
  ok: boolean
  status?: string | null
  updated: boolean
  message: string
}

/**
 * ★ msg-20261211-001: 手动『重新查状态』——
 *   查一次 provider 侧的任务状态并落库 (completed ⇒ 落 video_url + completed_at + 写回 storyboard)。
 * ★ 只查状态, 绝不重新生成、绝不扣费 (AC5)。
 */
export async function recheckVideoTaskById(id: number): Promise<VideoRecheckResult> {
  const row: any = db.select().from(schema.videoGenerations)
    .where(eq(schema.videoGenerations.id, id)).all()[0] as any
  if (!row) return { ok: false, updated: false, message: '视频任务不存在' }

  const prevStatus = String(row.status || '')
  if (prevStatus === 'completed') {
    return { ok: true, status: prevStatus, updated: false, message: '该任务已经完成, 无需重查' }
  }
  const taskId = String(row.taskId || '').trim()
  if (!taskId) {
    return { ok: false, status: prevStatus, updated: false, message: '该任务没有 provider 任务号, 无法重查' }
  }
  const config = getActiveConfig('video', { silent: true })
  if (!config) {
    return { ok: false, status: prevStatus, updated: false, message: '没有可用的视频配置, 无法重查' }
  }
  if (String(row.provider || '').toLowerCase() !== String(config.provider || '').toLowerCase()) {
    return {
      ok: false, status: prevStatus, updated: false,
      message: `当前激活的视频配置 (${config.provider}) 与该任务的 provider (${row.provider}) 不一致, 无法重查`,
    }
  }

  const probe = await probeProviderVideoStatus(row, config)
  if (probe.outcome === 'completed') {
    logTaskSuccess('VideoTask', 'recheck-complete', { id, taskId })
    await handleVideoComplete(row.id, probe.videoUrl, null, row.storyboardId)
    return { ok: true, status: 'completed', updated: true, message: '已重新查询: 结果已更新' }
  }
  if (probe.outcome === 'failed') {
    logTaskError('VideoTask', 'recheck-failed', { id, taskId, error: probe.errorMsg })
    db.update(schema.videoGenerations)
      .set({ status: 'failed', errorMsg: probe.errorMsg, updatedAt: now() })
      .where(eq(schema.videoGenerations.id, id)).run()
    markStoryboardFailed(row.storyboardId, probe.errorMsg)
    return { ok: true, status: 'failed', updated: true, message: '已重新查询: 对方平台返回失败' }
  }
  if (probe.outcome === 'processing') {
    return { ok: true, status: 'processing', updated: false, message: '已重新查询: 对方平台还没有结果' }
  }
  return { ok: false, status: prevStatus, updated: false, message: `已重新查询: ${probe.reason}` }
}

/**
 * ★ msg-20261211-001: 启动即接管 + 周期性兜底对账。
 *   · 启动时先扫一次 ⇒ 被 CI 重启杀掉的那批在飞任务, 立刻有人接管
 *   · 之后每 2 分钟扫一次 ⇒ provider 侧完成了, 项目这边最多 2 分钟内跟上
 * ★ fire-and-forget, 不阻塞 serve(); 失败只记日志, 不影响服务启动。
 */
export function startVideoPollRecovery(): void {
  const runOnce = (trigger: string) => {
    reconcileStaleVideoTasks()
      .then((sum) => {
        if (sum.candidates > 0 || sum.completed > 0 || sum.failed > 0 || sum.historicalZombies > 0) {
          logTaskProgress('VideoTask', 'reconcile-done', { trigger, ...sum })
        }
      })
      .catch((err: any) => {
        logTaskError('VideoTask', 'reconcile-fail', { trigger, error: err?.message || String(err) })
      })
  }
  runOnce('startup')
  const timer: any = setInterval(() => runOnce('interval'), VIDEO_POLL_RECOVER_INTERVAL_MS)
  if (timer && typeof timer.unref === 'function') timer.unref()
}
