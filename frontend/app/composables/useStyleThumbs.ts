/**
 * ★ msg-20261207-026: 画风样例图 (image_type='style_thumbnail' + style=<slug>)
 *
 * - 数据来源: 复用现有 GET /api/v1/images?image_type=style_thumbnail (★ 零新增端点)
 * - ★ 剥壳: 该端点返回 { code, data: [...] } —— 直接遍历响应对象是拿不到任何图的,
 *   所以这里显式取 data (顺手兼容裸数组 / items 两种形状)
 * - 外链可能失效 → 失效只降级成占位 (thumbFor 返回空串), 不抛异常、不整页报错
 * - ★ qa-20261207-003: 取值优先级 localPath(本地副本, 永不过期) → minioUrl → imageUrl(provider 外链, 2 小时就 404)
 *   纯函数见 utils/style-thumb-url.ts (可离线断言)
 */
import { styleThumbUrl } from '~/utils/style-thumb-url'
// ★ msg-20260726-001: 展示用缩略图（?w=360）—— 原图 ~2.5MB ⇒ 缩略 ~30KB
import { thumbUrl } from '~/utils/style-thumb-url'

/**
 * ★ msg-20261225-017 (AC4): 生成样例图用的【主体场景】—— 与生产里现有那 22 张样例图同一条
 *   （同主体 ⇒ 新样例图与旧样例图风格一致, 差别只在画风 token）。
 */
const STYLE_THUMB_SUBJECT = '黄昏的江南水乡小镇河畔，一位少女撑着油纸伞走过石拱桥，岸边酒旗随风轻摆，远处薄雾中亮起第一盏灯'

/**
 * ★ msg-20261225-017 (AC4): 同一样例图任务【15 分钟内复用】的窗口。
 *   · 后端那个 15 分钟幂等兜底只覆盖镜头帧（storyboard_id + frame_type），
 *     样例图（style_thumbnail）没有 storyboard_id ⇒ 这里在前端自己做同 slug 的复用窗口。
 *   · 用途: 同 slug 在跑（processing）或 15 分钟内刚出过一张 ⇒ 不再 POST ⇒ 不重复扣费。
 */
const STYLE_THUMB_REUSE_WINDOW = 15 * 60 * 1000

export function useStyleThumbs() {
  const styleThumbs = ref<Record<string, string>>({})
  const thumbFailed = ref<Record<string, boolean>>({})
  const thumbsLoaded = ref(false)
  // ★ 该 slug 是否有在跑的样例图任务（processing）⇒ 生成前先看这个, 避免重复扣费
  const styleThumbsProcessing = ref<Record<string, boolean>>({})
  // ★ 该 slug 最近一次样例图任务的更新时间（ms）⇒ 15 分钟内复用窗口用
  const styleThumbUpdatedAt = ref<Record<string, number>>({})
  const generatingStyleThumb = ref(false)
  const styleThumbError = ref('')
  const styleThumbNotice = ref('')

  async function loadStyleThumbs() {
    try {
      const res: any = await $fetch('/api/v1/images', { query: { image_type: 'style_thumbnail' } })
      const list: any[] = Array.isArray(res)
        ? res
        : (res?.data?.items ?? res?.data ?? res?.items ?? [])
      const map: Record<string, string> = {}
      const processing: Record<string, boolean> = {}
      const updatedAt: Record<string, number> = {}
      for (const r of list || []) {
        const slug = r?.style || r?.styleSlug
        // ★ qa-20261207-003: 本地副本优先 (localPath 永不过期); imageUrl 是 provider 外链 (2 小时就 404)
        const url = styleThumbUrl(r)
        if (slug && url && !map[slug]) map[slug] = url
        // ★ 20261225-017 (AC4): 在跑的任务记下来（生成前先看它 ⇒ 同 slug 不重复扣费）
        if (slug && r?.status === 'processing') processing[slug] = true
        // ★ 20261225-017 (AC4): 最近一次任务的时间戳（15 分钟内复用窗口用）
        if (slug) {
          const ts = Date.parse(String(r?.updatedAt || r?.createdAt || ''))
          if (!Number.isNaN(ts) && (!updatedAt[slug] || ts > updatedAt[slug])) updatedAt[slug] = ts
        }
      }
      styleThumbs.value = map
      styleThumbsProcessing.value = processing
      styleThumbUpdatedAt.value = updatedAt
    } catch {
      /* 样例图可有可无 —— 拿不到就不显示, 不影响选画风 */
    } finally {
      thumbsLoaded.value = true
    }
  }

  /** 该画风的样例图 URL (没有 / 已失效 ⇒ 空串 ⇒ 调用方渲染占位) */
  /** 展示用缩略图 URL（★ msg-20260726-001: 原图 ~2.5MB ⇒ 缩略 ~30KB） */
  function thumbFor(slug?: string | null): string {
    if (!slug) return ''
    if (thumbFailed.value[slug]) return ''
    return thumbUrl(styleThumbs.value[slug] || '')
  }

  /**
   * ★ msg-20260726-001: 原图 URL —— 点开放大用（放大的是【原图 URL】, 不额外请求）
   *   ★ thumbFor 给缩略图（?w=360）; 这里给原图 ⇒ 两边不冲突。
   */
  function thumbFullFor(slug?: string | null): string {
    if (!slug) return ''
    if (thumbFailed.value[slug]) return ''
    return styleThumbs.value[slug] || ''
  }

  /** 图片 onerror ⇒ 标记这张失效, 之后一律走占位 */
  function markThumbFailed(slug: string) {
    if (!slug || thumbFailed.value[slug]) return
    thumbFailed.value = { ...thumbFailed.value, [slug]: true }
  }

  /**
   * ★ msg-20261225-017 (AC4): 给【当前选中的缺样例图预设】一键生成一张样例图。
   *   · 沿用既有生图通道: POST /images (image_type='style_thumbnail' + style=<slug>)
   *   · ★ 同 slug 在跑任务 ⇒ 不再 POST（复用那条, 不重复扣费）; ★ 本函数只有用户点按钮才被调用。
   *   · 生成完轮询列表（3s 一次, 最多 3 分钟）⇒ 出了就刷新显示。
   */
  async function generateStyleThumb(slug: string) {
    if (!slug || generatingStyleThumb.value) return null
    styleThumbError.value = ''
    styleThumbNotice.value = ''
    if (styleThumbsProcessing.value[slug]) {
      // 已经在跑了 ⇒ 只等它, 不再发一次（不重复扣费）
      styleThumbNotice.value = '这个风格已有一张在生成 ⇒ 等它出图（没有重复扣费）'
      await waitStyleThumb(slug)
      return null
    }
    // ★ 15 分钟内同 slug 已经出过一张 ⇒ 复用它, 不再提交（不重复扣费）
    const last = styleThumbUpdatedAt.value[slug] || 0
    if (last && (Date.now() - last) < STYLE_THUMB_REUSE_WINDOW) {
      styleThumbNotice.value = '这个风格 15 分钟内刚生成过 ⇒ 复用它（没有重复扣费）'
      return true
    }
    generatingStyleThumb.value = true
    try {
      await $fetch('/api/v1/images', {
        method: 'POST',
        body: { image_type: 'style_thumbnail', style: slug, prompt: STYLE_THUMB_SUBJECT },
      })
      await waitStyleThumb(slug)
      return true
    } catch (e: any) {
      styleThumbError.value = e?.message || '生成失败'
      return false
    } finally {
      generatingStyleThumb.value = false
    }
  }

  /** 等这张样例图出来（3s 一次, 最多 3 分钟）*/
  async function waitStyleThumb(slug: string) {
    for (let i = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 3000))
      await loadStyleThumbs()
      if (thumbFor(slug)) return true
    }
    styleThumbError.value = '样例图生成较慢, 稍后回来看看'
    return false
  }

  return {
    styleThumbs,
    styleThumbNotice, thumbFailed, thumbsLoaded, loadStyleThumbs, thumbFor, markThumbFailed,
    // ★ msg-20260726-001: 原图 URL (点开放大用)
    thumbFullFor,
    // ★ 20261225-017 (AC4)
    styleThumbsProcessing, generatingStyleThumb, styleThumbError, generateStyleThumb,
  }
}
