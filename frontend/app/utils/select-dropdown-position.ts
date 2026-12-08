/**
 * ★ msg-20261208-032: BaseSelect 下拉框定位 (纯函数 ⇒ 可离线断言)。
 *
 * 【为什么有这货】BaseSelect 以前【永远向下展开】:
 *     top      = trigger.bottom + 4
 *     maxHeight = window.innerHeight - top - 16
 *   ⇒ 触发器靠近视口底部时, 下拉框被压成一条几十像素的缝 —— 用户只看得见第一条选项,
 *     后面的选项要么得在看不见滚动条的窄缝里滚, 要么根本点不到。
 *   ★ 实机症状 (2026-12-08 用户报): 剧集页『编辑剧集风格』弹窗里『角色美学』选不了『中性』——
 *     那个弹窗被 19 张画风样例图撑得很高 (max-height 860px), 『角色美学』是最后一个字段,
 *     触发器离视口底只剩几十像素 ⇒ 下拉框被裁成一条 ⇒ 用户只看到『东亚脸』。
 *   ⇒ 本函数: 下面不够就【向上展开】; 两边都不够也至少留出【能看见好几条选项】的高度。
 *
 * 【口径】这是纯计算, 不碰 DOM —— 断言脚本能直接跑 (零 HTTP / 零 DB)。
 */

export interface DropdownAnchor {
  /** 触发器上边缘 (视口坐标) */
  top: number
  /** 触发器下边缘 (视口坐标) */
  bottom: number
  /** 触发器左边缘 (视口坐标) */
  left: number
  /** 触发器宽度 */
  width: number
}

export interface DropdownViewport {
  width: number
  height: number
}

export interface DropdownPositionInput {
  anchor: DropdownAnchor
  viewport: DropdownViewport
  /** 下拉内容期望高度 (选项总高 + 搜索框); 不知道就按上限算 */
  contentHeight?: number
  /** 触发器与下拉之间的间距 (px) */
  gap?: number
  /** 视口边缘留白 (px) */
  padding?: number
  /** 下拉最大高度上限 (px) */
  maxHeight?: number
  /** 至少要留这么高 (px) —— 低于这个值用户会以为『下拉里就这几条』 */
  minHeight?: number
}

export interface DropdownPosition {
  /** 下拉框上边缘 (视口坐标) */
  top: number
  left: number
  width: number
  /** 下拉框最大高度 (px) */
  maxHeight: number
  /** 展开方向: 向下 / 向上 */
  placement: 'down' | 'up'
}

const DEFAULT_GAP = 4
const DEFAULT_PADDING = 16
const DEFAULT_MAX_HEIGHT = 400
/** ★ 至少 4 行选项的高度 (一行 ~29px + 内边距) —— 再窄用户就以为『没有别的选项』了 */
const DEFAULT_MIN_HEIGHT = 132

export function computeDropdownPosition(input: DropdownPositionInput): DropdownPosition {
  const gap = input.gap ?? DEFAULT_GAP
  const padding = input.padding ?? DEFAULT_PADDING
  const maxHeight = input.maxHeight ?? DEFAULT_MAX_HEIGHT
  const minHeight = input.minHeight ?? DEFAULT_MIN_HEIGHT
  const { anchor, viewport } = input

  const spaceBelow = Math.max(0, viewport.height - anchor.bottom - gap - padding)
  const spaceAbove = Math.max(0, anchor.top - gap - padding)
  const desired = Math.max(0, Math.min(input.contentHeight ?? maxHeight, maxHeight))

  const place = (placement: 'down' | 'up', height: number): DropdownPosition => ({
    top: placement === 'down'
      ? anchor.bottom + gap
      : Math.max(padding, anchor.top - gap - height),
    left: anchor.left,
    width: anchor.width,
    maxHeight: height,
    placement,
  })

  // ① 下面放得下 ⇒ 向下展开 (老行为)
  if (spaceBelow >= Math.min(desired, minHeight)) {
    return place('down', Math.min(desired, spaceBelow))
  }
  // ② 下面不够、上面够 ⇒ 向上展开 ★ (本单修的就是这一条)
  if (spaceAbove > spaceBelow) {
    return place('up', Math.min(desired, spaceAbove))
  }
  // ③ 两边都不够 ⇒ 取空间大的一边, 且至少给 minHeight (宁可压住别的也要让选项看得见)
  const h = Math.max(minHeight, Math.max(spaceBelow, spaceAbove))
  return spaceAbove >= spaceBelow ? place('up', h) : place('down', h)
}

/** 搜索框占的高度 (BaseSelect 的搜索条 + 分隔线) */
export const DROPDOWN_SEARCH_HEIGHT = 46

/**
 * 下拉里【选项区】能给多高 (下拉总高 - 搜索框 - 内边距)。
 * ★ 必须一起算: 选项区自己带 overflow-y:auto, 父级不裁的话会出现【看不见的滚动条】——
 *   用户明明能滚, 却以为没有别的选项 (这正是本单症状的一种形态)。
 */
export function computeOptionsMaxHeight(
  dropdownMaxHeight: number,
  searchable: boolean,
  optionAreaCap = 260,
): number {
  const chrome = searchable ? DROPDOWN_SEARCH_HEIGHT : 0
  return Math.max(60, Math.min(optionAreaCap, dropdownMaxHeight - chrome))
}
