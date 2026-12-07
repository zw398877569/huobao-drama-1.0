/**
 * ★ qa-20261207-001: 「按集 id 拼 API URL」的纯函数 + 错误文案清洗
 *
 * 【为什么要有这个】
 *   剧集制作页里 epId 是 computed (useEpisodeContext: `computed(() => episode.value?.id || 0)`),
 *   在 <script setup> 里写 `${epId}` 插值出来的是【ComputedRef 对象】⇒ 拼进 URL 变成
 *   `/api/v1/episodes/[object Object]/recommend-style` ⇒ 后端 404, 用户永远拿不到候选。
 *   （模板里 ref 会自动解包, 所以模板中的写法是对的 —— 错的是 script 区的裸插值。）
 *
 * 【口径】
 *   - 拼 URL 一律走 episodeApiUrl(数字 id, action): id 不是正整数直接抛错, 不让坏 URL 发出去
 *   - 错误提示一律走 readableErrorMessage(): 不把 '[object Object]' 这种原始串透给用户
 */

/**
 * 拼「按集 id」的 API URL。id 必须是正整数。
 * 非法 id 直接抛错（而不是拼出一个必然 404 的坏 URL）。
 */
export function episodeApiUrl(episodeId: number, action: string): string {
  const id = Number(episodeId)
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error(`集 id 不是有效数字: ${String(episodeId)}`)
  }
  return `/api/v1/episodes/${id}/${action}`
}

/**
 * 把任何异常变成用户看得懂的一句话:
 *   - 优先取后端返回体里的 message (如「这一集还没有剧本, 先把剧本写好再推荐画风」)
 *   - 剥掉 ofetch 那种 "[POST] http://host/xxx: 404" 的冗长前缀
 *   - ★ 任何 '[object Object]' 一律换成「未知 id」—— 页面提示里不该出现这种原始串
 */
export function readableErrorMessage(err: any, fallback = '操作失败'): string {
  const fromBody = String(err?.data?.message || '').trim()
  const raw = String(err?.message || '').trim()
  let msg = fromBody || raw
  if (!fromBody) {
    const m = raw.match(/^\[[A-Z]+\]\s+\S+\s*(?::\s*(.*))?$/)
    if (m) msg = (m[1] || '').trim() || raw
  }
  msg = msg.replace(/\[object Object\]/g, '未知 id').replace(/\s+/g, ' ').trim()
  if (!msg || /^(failed to fetch|undefined|null)$/i.test(msg)) return fallback
  if (/^\d{3}$/.test(msg)) return `${fallback} (HTTP ${msg})`
  return msg
}
