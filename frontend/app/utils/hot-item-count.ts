/**
 * ★ 单 msg-20261201-007 T3: 看板显示【去重后的真实条目数】
 *
 * 【背景】
 *   看板现在的条目数是【分区累加】口径: 同一条内容会被重复计入
 *   (bili 的三个 rid 子榜是同一批内容的聚合视图 / xhs_content_signal 是 xhs_hot 的子集 /
 *    hot_aigc_words 是热搜榜派生) → 实测正常日 407 (累加) 对 381 (去重), 虚高 6~8 个百分点。
 *
 * 【口径】
 *   ★ 去重在【采集侧】算 (M3 脚本写进 raw 顶层 unique_item_count) —— 前端只透传与展示,
 *     自己再实现一遍两处口径必然漂。
 *   ★ raw 里没有这个字段 (历史数据) → 退回【分区累加】口径, 不报错、不显示成 0。
 */

export interface ItemCountInput {
  /** raw 顶层的去重条目数 (采集侧算好的整数); 没有 / 不合法 → null */
  uniqueItemCount?: number | null
  /** 分区累加口径的条目数 (前端按各分区条目数加起来) */
  summedCount: number
}

export interface ItemCountView {
  /** 显示的条目数 */
  count: number
  /** 口径: unique = 跨源去重 / summed = 分区累加 */
  basis: 'unique' | 'summed'
  /** 口径标签 (直接显示给用户看) */
  label: string
}

export const UNIQUE_BASIS_LABEL = '跨源去重'
export const SUMMED_BASIS_LABEL = '分区累加'

/**
 * 该显示哪个数 + 标注什么口径
 *   有合法的 unique_item_count → 用它, 标「跨源去重」
 *   没有 / 不是数字 / 负数 → 退回累加口径, 标「分区累加」(历史数据兼容)
 */
export function resolveItemCount(input: ItemCountInput): ItemCountView {
  const raw = input?.uniqueItemCount
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return { count: Math.round(raw), basis: 'unique', label: UNIQUE_BASIS_LABEL }
  }
  const summed = Number(input?.summedCount)
  return {
    count: Number.isFinite(summed) && summed > 0 ? Math.round(summed) : 0,
    basis: 'summed',
    label: SUMMED_BASIS_LABEL,
  }
}
