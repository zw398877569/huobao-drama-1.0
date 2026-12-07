/**
 * ★ msg-20261207-026: 拆解前置门 —— 【纯判定部分】(零 import, 可离线断言)
 *
 * 画风 = 剧集级字段 dramas.style。
 * ★ 判定口径: null / 空串 / 纯空白串 / 空数组 (含只含空白的数组) 都算「未选画风」。
 *
 * 配套:
 *   - backend/src/services/style-gate.ts  查库 + 路由侧调用 (本文件不引 db, 断言脚本可直接 import)
 *   - frontend/app/utils/style-gate.ts   前端同口径判定
 */

/** 机器可读的拒绝码 (调用方/前端能据此判断是「没选画风」而不是别的错) */
export const STYLE_GATE_CODE = 'STYLE_NOT_SELECTED'
/** 409 Conflict: 请求本身没问题, 但当前状态 (没选画风) 不允许启动拆解 */
export const STYLE_GATE_STATUS = 409
export const STYLE_GATE_MESSAGE =
  '未选画风: 拆解前必须先给剧集选一个画风 (dramas.style 为空)。请到剧集页选画风, 或用「按剧本推荐画风」拿候选再选。'

/** 画风是否「未选」—— 纯判定 (零 IO) */
export function isStyleUnselected(style: unknown): boolean {
  if (style === null || style === undefined) return true
  if (typeof style === 'string') return style.trim() === ''
  if (Array.isArray(style)) {
    return style.length === 0 || style.every((s) => typeof s !== 'string' || s.trim() === '')
  }
  return false
}

export type StyleGateDecision =
  | { blocked: false; reason: 'style-selected' | 'already-split' }
  | { blocked: true; status: typeof STYLE_GATE_STATUS; code: string; message: string }

/**
 * 纯判定: 给定剧集画风 + 该集是否已拆解 → 这次「启动拆解」要不要拦。
 * ★ alreadySplit=true 时一律不拦 (PM msg-20261207-026 B4: 已拆解集只提示「建议重新拆解」)。
 */
export function decideStyleGate(style: unknown, alreadySplit = false): StyleGateDecision {
  if (!isStyleUnselected(style)) return { blocked: false, reason: 'style-selected' }
  if (alreadySplit) return { blocked: false, reason: 'already-split' }
  return { blocked: true, status: STYLE_GATE_STATUS, code: STYLE_GATE_CODE, message: STYLE_GATE_MESSAGE }
}
