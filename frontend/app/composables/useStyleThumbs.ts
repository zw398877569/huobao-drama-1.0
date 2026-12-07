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

export function useStyleThumbs() {
  const styleThumbs = ref<Record<string, string>>({})
  const thumbFailed = ref<Record<string, boolean>>({})
  const thumbsLoaded = ref(false)

  async function loadStyleThumbs() {
    try {
      const res: any = await $fetch('/api/v1/images', { query: { image_type: 'style_thumbnail' } })
      const list: any[] = Array.isArray(res)
        ? res
        : (res?.data?.items ?? res?.data ?? res?.items ?? [])
      const map: Record<string, string> = {}
      for (const r of list || []) {
        const slug = r?.style || r?.styleSlug
        // ★ qa-20261207-003: 本地副本优先 (localPath 永不过期); imageUrl 是 provider 外链 (2 小时就 404)
        const url = styleThumbUrl(r)
        if (slug && url && !map[slug]) map[slug] = url
      }
      styleThumbs.value = map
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

  return { styleThumbs, thumbFailed, thumbsLoaded, loadStyleThumbs, thumbFor, markThumbFailed }
}
