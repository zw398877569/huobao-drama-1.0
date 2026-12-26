import { characterAestheticsAPI, imageAPI } from '~/composables/useApi'
import { styleThumbUrl } from '~/utils/style-thumb-url'
// ★ msg-20260726-001: 展示用缩略图（?w=360）—— 原图 1.65MB ⇒ 缩略 ~30KB
import { thumbUrl } from '~/utils/style-thumb-url'

/**
 * 角色美学选项 —— ★ 单一事实源 = 后端 `GET /api/v1/character-aesthetics` (msg-20261224-007 AC3)
 *
 * 【为什么不再硬编码】
 *   之前这个文件把 3 档写死在前端 ⇒ 后端加一档 (v2 的「棱角硬朗」) 前端根本不知道 ⇒ 两边走偏。
 *   ⇒ 现在档位表 / 维度映射 / 冲突词 / 最终拼接预览 全部从后端接口取, 前端只负责渲染。
 *
 * 【怎么用】
 *   const { load, options, labelOf, preview, conflictHits, hitDimensionLabels } = useCharacterAesthetics()
 *   await load({ dramaId })              // 打开弹窗时取一次
 *   await load({ tier, note })            // 用户改输入时 (防抖) 取预览
 *
 * ★ 模块级共享状态 —— 任何页面都能用同一个 composable 拿到同一份数据。
 */

/** 后端档位定义 (字段与 backend/src/constants/character-aesthetics.ts 一致) */
export interface CharacterAestheticDimension {
  dim: string
  sentence: string
}

export interface CharacterAestheticOption {
  slug: string
  label: string
  hint?: string | null
  tokens: string
  keywords: string[]
  conflictWords: string[]
  dimensions: CharacterAestheticDimension[]
}

/** 全局维度词表 (≤6 维) */
export interface AestheticDimensionDef {
  dim: string
  label: string
  keywords: string[]
}

/** 最终拼接预览 (后端算好 ⇒ 前端不重算一遍, 免得两边规则漂移) */
export interface AestheticPreview {
  tierSlug: string
  tierLabel: string
  fullTokens: string
  tierTokens: string
  hitDimensions: string[]
  droppedDimensions: string[]
  droppedSentences?: string[]
  noteEnglish: string | null
  noteStatus: 'none' | 'ok' | 'pending' | 'stale'
  finalComposition: string
  conflictHits: string[]
  tierConflictHits: string[]
}

export interface AestheticDramaState {
  slug: string
  noteRaw: string | null
  noteEnglish: string | null
  noteStatus: string
  replacedDims: string[]
}

// —— 模块级共享状态 (跨页面共用一份) ——
const tiers = ref<CharacterAestheticOption[]>([])
const dimensions = ref<AestheticDimensionDef[]>([])
const conflictWords = ref<string[]>([])
const preview = ref<AestheticPreview | null>(null)
const dramaState = ref<AestheticDramaState | null>(null)
const loaded = ref(false)

// ── ★ msg-20261224-009: 角色美学【实例图】(★ 019: 6 档 × 男女 = 12 张) ─────────────────
//   数据来源: GET /api/v1/images?image_type=aesthetic_thumbnail (★ 零新增端点; 显式带类型才取得到)
//   URL 取值优先级复用画风样例图那套 (localPath → minioUrl → imageUrl) ⇒ 本地副本永不过期。
const thumbnailSubjects = ref<Array<{ key: string; label: string }>>([])
// ★ msg-20261225-015 (B1): 脸型族（3 个）+ 修饰（可选）两段
const families = ref<Array<{ slug: string; label: string; hint?: string | null; tokens: string }>>([])
const modifiers = ref<Array<{ slug: string; label: string; hint?: string | null; tokens: string }>>([])
// ★ msg-20261225-019 (AC3): 角色级【异化观感】候选（角色卡下拉用; 后端给, 前端不硬编码）
const overrides = ref<Array<{ slug: string; label: string; hint?: string | null; tokens: string }>>([])
const aestheticThumbs = ref<Record<string, string>>({})
const aestheticThumbFailed = ref<Record<string, boolean>>({})
const generatingAestheticThumbs = ref(false)

function aestheticThumbKey(tier?: string | null, subject?: string | null): string {
  return tier && subject ? `${tier}:${subject}` : ''
}

/** 取实例图 URL (没有 / 已失效 ⇒ 空串 ⇒ 调用方渲染占位) —— ★ msg-20260726-001: 缩略图 */
function aestheticThumbUrl(tier?: string | null, subject?: string | null): string {
  const key = aestheticThumbKey(tier, subject)
  if (!key || aestheticThumbFailed.value[key]) return ''
  return thumbUrl(aestheticThumbs.value[key] || '')
}

/**
 * ★ msg-20260726-001: 原图 URL —— 点开放大用（放大的是【原图 URL】, 不额外请求）
 *   ★ 网格里的 <img> 用缩略图 (thumbUrl), 这里给原图 ⇒ 两边不冲突。
 */
function aestheticThumbFullUrl(tier?: string | null, subject?: string | null): string {
  const key = aestheticThumbKey(tier, subject)
  if (!key || aestheticThumbFailed.value[key]) return ''
  return aestheticThumbs.value[key] || ''
}

/** 图片 onerror ⇒ 标记这张失效, 之后一律走占位 */
function markAestheticThumbFailed(tier?: string | null, subject?: string | null) {
  const key = aestheticThumbKey(tier, subject)
  if (key) aestheticThumbFailed.value = { ...aestheticThumbFailed.value, [key]: true }
}

async function loadAestheticThumbs() {
  try {
    const res: any = await imageAPI.list({ image_type: 'aesthetic_thumbnail' })
    const list: any[] = Array.isArray(res) ? res : (res?.data?.items ?? res?.data ?? res?.items ?? [])
    const map: Record<string, string> = {}
    for (const r of list || []) {
      const key = aestheticThumbKey(r?.style, r?.frame_type ?? r?.frameType)
      const url = styleThumbUrl(r)
      if (key && url && !map[key]) map[key] = url
    }
    aestheticThumbs.value = map
    // ★ msg-20261224-012: 就绪张数 (轮询据此判断是否齐了)
    aestheticThumbsReady.value = Object.keys(map).length
  } catch {
    /* 实例图可有可无 —— 拿不到就显示占位, 不影响选档 */
  }
}

/**
 * ★ msg-20261224-009 (AC6): 用户点一次 ⇒ 产出 8 张实例图 (4 档 × 男女)。
 *   ★ 扣费动作归用户 —— 本函数只在用户点按钮时被调用。
 */
async function generateAestheticThumbnails() {
  if (generatingAestheticThumbs.value) return null
  generatingAestheticThumbs.value = true
  try {
    const res: any = await characterAestheticsAPI.generateThumbnails()
    const data = res?.data ?? res
    await loadAestheticThumbs()
    return data
  } finally {
    generatingAestheticThumbs.value = false
  }
}

// ── ★ msg-20261224-012: 生成后自动轮询出图（防止用户重复点击 ⇒ 重复扣费）────────────
//   ★ 背景: 生成接口只负责排队, 页面若不重拉就一直显示『待生成』⇒ 用户以为没生成 ⇒ 又点一次 ⇒ 又扣 8 张。
//   ★ 轮询【只做 GET】(loadAestheticThumbs) ⇒ 轮询路径里没有第二次调生成接口 ⇒ 轮询本身不会重复扣费。
//   ★ 轮询有间隔与上限: 3s 一次、最多 5 分钟; 到点仍未齐 ⇒ 停 ⇒ 状态 timeout（页面显示未完成 + 给重试入口）。
export const AESTHETIC_POLL_INTERVAL_MS = 3000
export const AESTHETIC_POLL_MAX_MS = 5 * 60 * 1000

/** idle | generating | polling | ready | timeout | failed */
const aestheticThumbsPhase = ref('idle')
/** 已就绪（拉到 URL）的张数 */
const aestheticThumbsReady = ref(0)
let aestheticPollTimer: any = null
let aestheticPollStartedAt = 0

/** 生成中 / 轮询中 ⇒ 按钮禁用（★ 防重复扣费） */
const aestheticThumbsBusy = computed(
  () => aestheticThumbsPhase.value === 'generating' || aestheticThumbsPhase.value === 'polling',
)

function setAestheticThumbsPhase(phase: string) {
  aestheticThumbsPhase.value = phase
}

function stopAestheticThumbPolling() {
  if (aestheticPollTimer) {
    clearTimeout(aestheticPollTimer)
    aestheticPollTimer = null
  }
}

function countReadyAestheticThumbs(): number {
  return Object.keys(aestheticThumbs.value || {}).length
}

/** 期望张数 = 档位数 × 主体数 (拿不到就按 4×2 = 8 算) */
function expectedAestheticThumbCount(): number {
  const tierCount = tiers.value.length || 4
  const subjectCount = thumbnailSubjects.value.length || 2
  return tierCount * subjectCount
}

/**
 * ★ 生成排队成功后启动轮询: 每 3s 拉一次列表, 最多 5 分钟。
 *   ★ 齐了就停（ready）; 到点没齐也停（timeout）—— 绝不无限轮询。
 *   ★ 轮询只调 loadAestheticThumbs()（GET /images?image_type=aesthetic_thumbnail）—— 不碰生成接口。
 */
function startAestheticThumbPolling() {
  stopAestheticThumbPolling()
  aestheticThumbsPhase.value = 'polling'
  aestheticPollStartedAt = Date.now()
  const tick = async () => {
    await loadAestheticThumbs()
    const ready = countReadyAestheticThumbs()
    aestheticThumbsReady.value = ready
    if (ready >= expectedAestheticThumbCount()) {
      aestheticThumbsPhase.value = 'ready'
      stopAestheticThumbPolling()
      return
    }
    if (Date.now() - aestheticPollStartedAt >= AESTHETIC_POLL_MAX_MS) {
      aestheticThumbsPhase.value = 'timeout'
      stopAestheticThumbPolling()
      return
    }
    aestheticPollTimer = setTimeout(tick, AESTHETIC_POLL_INTERVAL_MS)
  }
  aestheticPollTimer = setTimeout(tick, AESTHETIC_POLL_INTERVAL_MS)
}

/** 下拉选项 (label 带 hint) —— ★ B1: 脸型族下拉只列【族】（3 个）*/
const aestheticOptions = computed(() => families.value.map(t => ({
  label: t.hint ? `${t.label} — ${t.hint}` : t.label,
  value: t.slug,
})))

/** ★ B1: 修饰下拉（可选, 与族独立; 不做级联 / 不做 optgroup）*/
const modifierOptions = computed(() => [
  { label: '无修饰', value: '' },
  ...modifiers.value.map(m => ({
    label: m.hint ? `${m.label} — ${m.hint}` : m.label,
    value: m.slug,
  })),
])

/** slug → label (不识别 slug 返 raw 值) */
function characterAestheticLabel(slug?: string | null): string {
  if (!slug) return ''
  return tiers.value.find(t => t.slug === slug)?.label || slug
}

/** 维度 slug → 中文标签 */
function aestheticDimensionLabel(dim?: string | null): string {
  if (!dim) return ''
  return dimensions.value.find(d => d.dim === dim)?.label || dim
}

export function useCharacterAesthetics() {
  /**
   * 取选项 + (可选) 预览。
   * @param params.dramaId 取该剧的当前状态 (档位 / note / 已生效的译文 / 用户显式替代的维度)
   * @param params.tier    要预览的档位 (默认 = 该剧生效档位)
   * @param params.note    要预览的自由文本 (中文原文)
   */
  async function load(params?: {
    dramaId?: number | null
    tier?: string | null
    note?: string | null
    /** 用户显式替代了哪几个维度 (AC9 的按钮) —— 逗号分隔 */
    replaced?: string | null
  }) {
    const query: Record<string, string> = {}
    if (params?.dramaId) query.drama_id = String(params.dramaId)
    if (params?.tier) query.tier = params.tier
    if (params?.note !== undefined && params?.note !== null) query.note = params.note
    if (params?.replaced) query.replaced = params.replaced
    const res: any = await characterAestheticsAPI.get(query)
    const data = res?.data ?? res
    tiers.value = data?.tiers ?? []
    dimensions.value = data?.dimensions ?? []
    conflictWords.value = data?.conflictWords ?? []
    preview.value = data?.preview ?? null
    dramaState.value = data?.drama ?? null
    if (Array.isArray(data?.thumbnailSubjects) && data.thumbnailSubjects.length) {
      thumbnailSubjects.value = data.thumbnailSubjects
    }
    // ★ B1: 族 / 修饰 两个集合（接口给; 前端不硬编码）
    if (Array.isArray(data?.families)) families.value = data.families
    if (Array.isArray(data?.modifiers)) modifiers.value = data.modifiers
    // ★ msg-20261225-019 (AC3): 角色级【异化观感】候选（角色卡下拉用; 前端不硬编码）
    if (Array.isArray(data?.overrides)) overrides.value = data.overrides
    loaded.value = true
    return data
  }

  /** 预览里的冲突词命中 (只警告, 不自动剥词) */
  const conflictHits = computed(() => preview.value?.conflictHits ?? [])
  /** 预览里命中的维度 (⇒ 档位 token 里对应的那一句会被降权) */
  const hitDimensionLabels = computed(() => (preview.value?.hitDimensions ?? []).map(aestheticDimensionLabel))
  /** note 状态文案 (V4: 翻译失败 ⇒ 整条不生效 + 明示可重试) */
  const noteStatusText = computed(() => {
    const st = preview.value?.noteStatus
    if (!st || st === 'none') return ''
    if (st === 'ok') return '微调已生效 (译文已就绪)'
    if (st === 'pending') return '微调暂未生效 (译文还没翻好 / 翻译失败) —— 档位 token 不受影响, 可点「重新翻译」'
    return '微调暂未生效 (原文改过, 旧译文已失效) —— 可点「重新翻译」'
  })

  return {
    tiers, dimensions, conflictWords, preview, dramaState, loaded,
    aestheticOptions, modifierOptions, families, modifiers, overrides,
    characterAestheticLabel, aestheticDimensionLabel,
    conflictHits, hitDimensionLabels, noteStatusText,
    // ★ msg-20261224-009: 实例图
    thumbnailSubjects, aestheticThumbs, aestheticThumbFailed, generatingAestheticThumbs,
    aestheticThumbUrl, markAestheticThumbFailed, loadAestheticThumbs, generateAestheticThumbnails,
    // ★ msg-20260726-001: 原图 URL (点开放大用)
    aestheticThumbFullUrl,
    // ★ msg-20261224-012: 生成后轮询
    aestheticThumbsPhase, aestheticThumbsBusy, aestheticThumbsReady,
    setAestheticThumbsPhase, startAestheticThumbPolling, stopAestheticThumbPolling,
    countReadyAestheticThumbs, expectedAestheticThumbCount,
    AESTHETIC_POLL_INTERVAL_MS, AESTHETIC_POLL_MAX_MS,
    load,
  }
}

/** ★ 兼容旧引用 (frontend/app/pages/index.vue 等) —— 现在是 computed, 需在模板里用 .value 展开 */
export { aestheticOptions }
export function characterAestheticOptions(): Array<{ label: string; value: string }> {
  return aestheticOptions.value
}
