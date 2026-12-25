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

/**
 * ★ msg-20261225-017 (AC4): 生成样例图用的【主体场景】—— 与生产里现有那 22 张样例图同一条
 *   （同主体 ⇒ 新样例图与旧样例图风格一致, 差别只在画风 token）。
 */
const STYLE_THUMB_SUBJECT = '黄昏的江南水乡小镇河畔，一位少女撑着油纸伞走过石拱桥，岸边酒旗随风轻摆，远处薄雾中亮起第一盏灯'

export function useStyleThumbs() {
  const styleThumbs = ref<Record<string, string>>({})
  const thumbFailed = ref<Record<string, boolean>>({})
  const thumbsLoaded = ref(false)
  // ★ 该 slug 是否有在跑的样例图任务（processing）⇒ 生成前先看这个, 避免重复扣费
  const styleThumbsProcessing = ref<Record<string, boolean>>({})
  const generatingStyleThumb = ref(false)
  const styleThumbError = ref('')

  async function loadStyleThumbs() {
    try {
      const res: any = await $fetch('/api/v1/images', { query: { image_type: 'style_thumbnail' } })
      const list: any[] = Array.isArray(res)
        ? res
        : (res?.data?.items ?? res?.data ?? res?.items ?? [])
      const map: Record<string, string> = {}
      const processing: Record<string, boolean> = {}
      for (const r of list || []) {
        const slug = r?.style || r?.styleSlug
        // ★ qa-20261207-003: 本地副本优先 (localPath 永不过期); imageUrl 是 provider 外链 (2 小时就 404)
        const url = styleThumbUrl(r)
        if (slug && url && !map[slug]) map[slug] = url
        // ★ 20261225-017 (AC4): 在跑的任务记下来（生成前先看它 ⇒ 同 slug 不重复扣费）
        if (slug && r?.status === 'processing') processing[slug] = true
      }
      styleThumbs.value = map
      styleThumbsProcessing.value = processing
    } catch {
      /* 样例图可有可无 —— 拿不到就不显示, 不影响选画风 */
    } finally {
      thumbsLoaded.value = true
    }
  }

  /** 该画风的样例图 URL (没有 / 已失效 ⇒ 空串 ⇒ 调用方渲染占位) */
  function thumbFor(slug?: string | null): string {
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
    if (styleThumbsProcessing.value[slug]) {
      // 已经在跑了 ⇒ 只等它, 不再发一次（不重复扣费）
      await waitStyleThumb(slug)
      return null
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
    styleThumbs, thumbFailed, thumbsLoaded, loadStyleThumbs, thumbFor, markThumbFailed,
    // ★ 20261225-017 (AC4)
    styleThumbsProcessing, generatingStyleThumb, styleThumbError, generateStyleThumb,
  }
}
