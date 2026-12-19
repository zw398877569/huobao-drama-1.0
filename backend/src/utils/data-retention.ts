/**
 * ★ msg-20261219-001 —— 数据目录的保留期口径 (纯函数层 · 零 import 副作用)
 *
 * 【为什么需要 (生产实测 2026-12-19)】
 *   Intel 的 ~/aicg1.0/data 已 3.5G, 其中日志类完全没有机制:
 *   · flow-logs/ = 116M / 91 个日期目录 (2026-09-29 起 82 天一份没清)
 *   · llm-debug-body.log 63.1MB + llm-debug-resp.log 23.4MB 单文件无限追加 (born 11-17)
 *   · static 素材 3.2G, 删剧集只打 deleted_at 不删文件 ⇒ 永久堆积
 *
 * 【口径 (用户 2026-12-19 拍板)】
 *   ① flow-logs 保留 15 天 (更早的整目录删掉)
 *   ② llm-debug-* 按天切, 只留 7 天
 *   ③ 静态素材: 删剧集/删集时连带清 (不做按时间清)
 *
 * ★ 本模块只管【判定】(哪些过期 / 哪些路径合法) —— 真正的删除动作:
 *   · 日志保留期 ⇒ 由用户在 Intel 上手动跑 scripts/maintenance/cleanup-data-dir.sh (dry-run 默认)
 *   · 素材连带清 ⇒ 由删除端点自动触发 (routes/dramas.ts + routes/episodes.ts)
 */
import path from 'path'

/** flow-logs 日期目录保留天数 (含今天) */
export const FLOW_LOG_KEEP_DAYS = 15
/** llm-debug-* dated 文件保留天数 (含今天) */
export const LLM_DEBUG_KEEP_DAYS = 7

/** 本地日期字符串 YYYY-MM-DD —— 与 flow-logs 的目录名同一口径 (本地时间, 跟 file-log.ts 一致) */
export function localDateStr(d: Date = new Date()): string {
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

/** 两个 YYYY-MM-DD 相差的天数 (a - b; a 更晚 ⇒ 正数) */
export function daysBetween(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00`)
  const tb = Date.parse(`${b}T00:00:00`)
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return NaN
  return Math.round((ta - tb) / 86400000)
}

/**
 * ★ 过期判定: 保留 N 天(含今天) ⇒ age >= N 的过期。
 *   age = today - 文件日期 (今天 = 0) ⇒ keepDays=15 ⇒ 保留 today..today-14 (15 天)
 */
export function isExpiredByAge(dateStr: string, today: string, keepDays: number): boolean {
  const age = daysBetween(today, dateStr)
  return Number.isFinite(age) && age >= keepDays
}

/** flow-logs 的日期目录名是否过期 (只认 YYYY-MM-DD 形态的目录名) */
export function isExpiredFlowLogDirName(name: string, today: string, keepDays: number = FLOW_LOG_KEEP_DAYS): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(name)) return false
  return isExpiredByAge(name, today, keepDays)
}

/** llm-debug 的 dated 文件名是否过期 (llm-debug-<kind>.YYYY-MM-DD.log) */
export function isExpiredLlmDebugFileName(name: string, today: string, keepDays: number = LLM_DEBUG_KEEP_DAYS): boolean {
  const m = name.match(/^llm-debug-.*\.(\d{4}-\d{2}-\d{2})\.log$/)
  if (!m) return false
  return isExpiredByAge(m[1], today, keepDays)
}

/** 按天切之后的文件名: llm-debug-body.log ⇒ llm-debug-body.2026-12-19.log */
export function datedLogPath(basePath: string, dateStr: string): string {
  const ext = path.extname(basePath)
  const stem = ext ? basePath.slice(0, -ext.length) : basePath
  return `${stem}.${dateStr}${ext || '.log'}`
}

/**
 * ★ 路径白名单: candidate 必须在 root 之内 (不许越界 / 不许 .. 逃逸)。
 *   root 本身算在里面 (返回 true) —— 调用方只该传文件路径。
 */
export function isPathInsideRoot(candidate: string, root: string): boolean {
  const c = path.resolve(String(candidate || ''))
  const r = path.resolve(String(root || ''))
  if (c === r) return true
  return c.startsWith(r.endsWith(path.sep) ? r : r + path.sep)
}
