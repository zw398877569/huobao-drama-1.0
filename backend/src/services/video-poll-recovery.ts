/**
 * ★ msg-20261211-001 —— 视频任务轮询的【重启接管 / 兜底对账】判定 (纯函数 · 零 import)
 *
 * 【为什么需要】(用户 2026-12-11 实机:『三方平台已成功生成，项目里还是 processing，刷新也没用』)
 *   视频轮询是【进程内 in-process 循环】(services/video-generation.ts 的 pollVideoTask, 由 generateVideo 拉起)
 *   ⇒ 容器被 CI 重建(部署)时, 正在跑的轮询进程被杀 ⇒ provider 侧照常完成, 但项目这边再没人去查状态
 *   ⇒ 库里永远停在 processing; GET /videos/:id 只读本地库 ⇒ 前端刷新无用。
 *
 * 【本模块的语义】(AC1: 判定可离线判)
 *   · status=processing 且有 task_id ⇒ 【在飞】⇒ 需要被接管 / 对账
 *   · completed / failed ⇒ 不入集合
 *   · ★ 同一 task_id 只能出现在一个轮询者手里 (幂等, 不许重复轮询同一任务)
 *
 * 【三条时间口径】
 *   · staleMs (默认 3 分钟): 多久没更新就认为『原来的轮询者已经不在了』⇒ 该被接管
 *   · budgetMs (默认 120 分钟): 任务在 provider 侧的总预算 ⇒ 超过它就不在本单【自动】处理范围内
 *     (库里的历史僵尸行 —— 最老的到 2026-07-11 —— 必须等用户点头才能批量写, 见 AC6)
 *   · 认领 (claim): 同一 task_id 同时只允许一个轮询者, 进程内轮询者与兜底对账互斥
 *
 * ★ 纯函数 ⇒ scripts/assert/assert-video-poll-survive-restart-20261211-001.ts 可直接离线断言。
 */

/** 在飞视频行（只需这些字段） */
export interface RecoverableVideoRow {
  id: number
  status?: string | null
  taskId?: string | null
  updatedAt?: string | number | null
  createdAt?: string | number | null
  provider?: string | null
}

/** 默认的『多久没更新算陈旧』: 3 分钟 (PM 单建议值) */
export const DEFAULT_STALE_VIDEO_MS = 3 * 60 * 1000

/** 默认的【任务总预算】: 120 分钟（实测 provider 排队 8m26s + 推理 4m ⇒ 30 分钟太紧） */
export const DEFAULT_VIDEO_BUDGET_MS = 120 * 60 * 1000

/** 把 updatedAt / createdAt (ISO 字符串 / 毫秒) 解析成毫秒; 解析不出 ⇒ null */
export function videoRowTimestampMs(row: { updatedAt?: string | number | null; createdAt?: string | number | null }): number | null {
  const raw = row?.updatedAt ?? row?.createdAt
  if (raw == null || raw === '') return null
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null
  const t = Date.parse(String(raw))
  return Number.isFinite(t) ? t : null
}

/** 是否【在飞】: status=processing 且有 task_id（completed / failed 是终态 ⇒ 不算） */
export function isVideoRowInFlight(row: RecoverableVideoRow): boolean {
  if (!row) return false
  if (String(row.status || '').toLowerCase() !== 'processing') return false
  return !!String(row.taskId || '').trim()
}

/** 这一行有多久没更新了 (毫秒); 解析不出时间戳 ⇒ null */
export function videoRowAgeMs(row: RecoverableVideoRow, now: number): number | null {
  const ts = videoRowTimestampMs(row)
  if (ts == null) return null
  return now - ts
}

/**
 * 选出【需要被接管 / 对账】的在飞视频行。
 *
 * 条件（三条都要满足）:
 *   ① status=processing 且有 task_id          ⇒ 还在飞
 *   ② age >= staleMs                          ⇒ 原来的轮询者已经不在了（陈旧）
 *   ③ age <= budgetMs                         ⇒ 还在本单【自动】处理范围内
 *      （超过预算 = 历史僵尸行 ⇒ 等用户点头才能批量写, 见 AC6 ⇒ 这里【不】自动碰）
 */
export function selectRecoverableVideoRows<T extends RecoverableVideoRow>(
  rows: T[],
  opts: { now: number; staleMs?: number; budgetMs?: number },
): T[] {
  const staleMs = opts?.staleMs ?? DEFAULT_STALE_VIDEO_MS
  const budgetMs = opts?.budgetMs ?? DEFAULT_VIDEO_BUDGET_MS
  const now = Number(opts?.now || Date.now())
  return (rows || []).filter((r) => {
    if (!isVideoRowInFlight(r)) return false
    const age = videoRowAgeMs(r, now)
    // 时间戳都读不出来 ⇒ 判不出年龄 ⇒ 不自动碰（宁可漏判, 也不在老行上乱写）
    if (age == null) return false
    return age >= staleMs && age <= budgetMs
  })
}

/**
 * 选出【历史僵尸行】: 还在 processing, 但已经超过任务总预算 ⇒
 *   ★ 本单【不】自动写它们（批量写生产库要用户点头, AC6）; 只报数, 让 PM 决定。
 */
export function selectHistoricalZombieRows<T extends RecoverableVideoRow>(
  rows: T[],
  opts: { now: number; budgetMs?: number },
): T[] {
  const budgetMs = opts?.budgetMs ?? DEFAULT_VIDEO_BUDGET_MS
  const now = Number(opts?.now || Date.now())
  return (rows || []).filter((r) => {
    if (!isVideoRowInFlight(r)) return false
    const age = videoRowAgeMs(r, now)
    if (age == null) return false
    return age > budgetMs
  })
}

/** ★ 幂等: 同一 task_id 只能被一个轮询者持有 */
const claimedTaskIds = new Set<string>()

/**
 * 认领一个 task_id。
 * @returns true = 认领成功(归你轮询); false = 已被别人认领(不要重复轮询同一任务)
 */
export function claimVideoTask(taskId: string | null | undefined): boolean {
  const t = String(taskId || '').trim()
  if (!t) return false
  if (claimedTaskIds.has(t)) return false
  claimedTaskIds.add(t)
  return true
}

/** 释放认领（轮询结束/失败时调用, 便于下一轮对账重新接管） */
export function releaseVideoTask(taskId: string | null | undefined): void {
  const t = String(taskId || '').trim()
  if (t) claimedTaskIds.delete(t)
}

/** 该 task_id 是否已被认领 (断言用) */
export function isVideoTaskClaimed(taskId: string | null | undefined): boolean {
  return claimedTaskIds.has(String(taskId || '').trim())
}
