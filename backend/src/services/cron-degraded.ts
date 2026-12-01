/**
 * ★ 单 msg-20261201-007 T2: cron_runs 的【本次跑是否残缺】标记
 *
 * 【为什么要有】
 *   采集侧在跑批【结束时】才知道这次是不是残缺 (某个源取数为 0 / 抓取失败) →
 *   所以这个值只能由【跑批结束时的那次更新请求】带上来 (PATCH /cron/runs/:runId)。
 *   ★ POST (创建 run) 那一刻根本拿不到这个值 —— 但接口两处都要认这个字段:
 *     不解构它 → 被静默忽略 → 不报 400 也不入库 → "字段发了但永远存不进去"。
 *
 * 【取值】
 *   布尔 true/false → 存 1/0; 缺省不传 → 存 NULL (★ 绝不当成 false)
 *   ★ 存量行这一列保持 NULL (加列走 ensureColumn, 不回填、不改任何存量数据)
 */

export type DegradedValue = number | null

/**
 * 上报值 → 库里存的值
 *   true → 1 / false → 0 / 1 → 1 / 0 → 0
 *   ★ 缺省 (undefined / null / 其它) → null (不当 false!)
 */
export function normalizeDegradedFlag(value: unknown): DegradedValue {
  if (value === true || value === 1) return 1
  if (value === false || value === 0) return 0
  return null
}

/**
 * 库里存的值 → 接口返回 / 前端用的值
 *   1 → true / 0 → false / NULL → null (存量行 = "没标记过", 不等于"正常")
 */
export function degradedForRead(value: unknown): boolean | null {
  if (value === 1 || value === true) return true
  if (value === 0 || value === false) return false
  return null
}

/**
 * 请求体里【有没有这个字段】(区分"没传"与"传了 null")
 *   ★ PATCH 时: 没传 → 不动这一列; 传了 (含 null) → 照写
 */
export function hasDegradedField(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false
  return Object.prototype.hasOwnProperty.call(body, 'degraded')
}
