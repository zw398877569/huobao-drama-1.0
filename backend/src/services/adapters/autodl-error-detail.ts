/**
 * ★ qa-20261130-001: AutoDL ComfyUI 提交失败时, 把平台返回的原文压进错误信息
 *
 * 【背景】AutoDL 平台在【参数校验失败】这类场景下用 HTTP 200 返回一段结构化错误:
 *   { code: 'RequestParameterIsWrong', data: null, msg: '参数 prompt 中引用了 <Audio 1>…', request_id: '5cd60…' }
 * 而提交路径只抛 'AutoDL ComfyUI: no task_id in response' → 平台原文全丢,
 * 落库 (video_generations.error_msg) / flow-log 的 error 事件 / 前端提示三处
 * 都只剩这一句, 运维与用户都读不到失败原因。
 *
 * 【口径】跟同项目其它 adapter 保持一致 (autodl-tts-async / minimax-tts-async / minimax-hailuo-video
 * 都在 'no task_id in response' 后面接平台原文) —— 这里补齐同一约定, 不是新约定。
 *
 * 【为什么单独一个纯函数】零 import, 可离线断言 (不花钱不调平台就能验 msg/request_id 有没有带上)。
 */

/** 平台结构化错误里我们关心的字段 (按优先级找) */
const CODE_KEYS = ['code', 'err_code', 'errorCode']
const MSG_KEYS = ['msg', 'message', 'error_msg', 'errorMessage']
const REQUEST_ID_KEYS = ['request_id', 'requestId', 'req_id']

/** 已被单独取走的字段 → 不再重复塞进 raw 尾巴 */
const PICKED_KEYS = new Set([
  'code', 'err_code', 'errorCode',
  'msg', 'message', 'error_msg', 'errorMessage',
  'request_id', 'requestId', 'req_id',
  'data',
])

/**
 * 把平台返回体压成一段单行可读明细 (给错误信息用)。
 * ★ 平台返回 200 + 错误体时, 明细里必须能读到 code 与 msg —— 这两个是运维定位问题的第一手依据。
 * ★ 永远返回字符串 (最差情况返回 '' ), 调用方直接拼进 Error message 即可。
 */
export function formatAutoDLComfyUIErrorDetail(result: unknown, maxLen = 500): string {
  const limit = Math.max(40, Math.floor(maxLen) || 500)
  const detail = buildDetail(result)
  if (detail.length <= limit) return detail
  return `${detail.slice(0, limit - 1)}…`
}

function buildDetail(result: unknown): string {
  if (result === null || result === undefined) return ''
  if (typeof result === 'string') return collapse(result)
  if (typeof result !== 'object') return collapse(String(result))

  const obj = result as Record<string, any>
  const data = (obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data))
    ? (obj.data as Record<string, any>)
    : undefined

  const code = pickString(obj, data, CODE_KEYS)
  const msg = pickString(obj, data, MSG_KEYS)
  const requestId = pickString(obj, data, REQUEST_ID_KEYS)

  const parts: string[] = []
  if (code) parts.push(`code=${code}`)
  if (msg) parts.push(`msg=${msg}`)
  if (requestId) parts.push(`request_id=${requestId}`)

  if (parts.length === 0) {
    // 平台给的不是我们认识的结构 → 退回整段原文 (截断由外层负责)
    return collapse(safeStringify(obj))
  }

  // 平台还附带了别的字段 (例: data 里除 msg 外还有 details) → 补在尾巴上, 免得丢信息
  const extra = collectExtra(obj, data)
  if (extra) parts.push(`raw=${extra}`)

  return parts.join(' ')
}

/** 从顶层 / data 里按 key 列表找第一个非空字符串 */
function pickString(
  obj: Record<string, any>,
  data: Record<string, any> | undefined,
  keys: string[],
): string {
  for (const key of keys) {
    const v = obj?.[key]
    if (typeof v === 'string' && v.trim()) return collapse(v)
    if (typeof v === 'number' && String(v).trim()) return String(v)
  }
  if (data) {
    for (const key of keys) {
      const v = data?.[key]
      if (typeof v === 'string' && v.trim()) return collapse(v)
      if (typeof v === 'number' && String(v).trim()) return String(v)
    }
  }
  return ''
}

/** 收集【没被单独取走】的字段 (顶层 + data 里剩下的), 压成一小段 JSON */
function collectExtra(obj: Record<string, any>, data: Record<string, any> | undefined): string {
  const rest: Record<string, any> = {}
  for (const [k, v] of Object.entries(obj || {})) {
    if (PICKED_KEYS.has(k)) continue
    if (v === null || v === undefined) continue
    rest[k] = v
  }
  if (data) {
    const dataRest: Record<string, any> = {}
    for (const [k, v] of Object.entries(data)) {
      if (PICKED_KEYS.has(k)) continue
      if (v === null || v === undefined) continue
      dataRest[k] = v
    }
    if (Object.keys(dataRest).length > 0) rest.data = dataRest
  }
  if (Object.keys(rest).length === 0) return ''
  return collapse(safeStringify(rest)).slice(0, 300)
}

/** 压成单行 (错误信息写进日志/DB 是一行, 换行会截断后面的内容) */
function collapse(s: string): string {
  return String(s ?? '').replace(/\s+/g, ' ').trim()
}

/** JSON.stringify 的安全版 (平台返回体理论上不会循环引用, 但别让日志路径炸掉) */
function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value) ?? ''
  } catch {
    try {
      return String(value) ?? ''
    } catch {
      return '[unserializable]'
    }
  }
}
