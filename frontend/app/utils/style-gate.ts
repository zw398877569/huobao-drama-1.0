/**
 * ★ msg-20261207-026: 前端侧「未选画风」判定 (零 import, 可离线断言)
 *
 * 与后端 backend/src/services/style-gate.ts 的 isStyleUnselected 同口径。
 * 画风 = 剧集级字段 dramas.style; null / 空串 / 纯空白串 / 空数组 都算「未选」。
 */
export function isStyleUnselected(style: unknown): boolean {
  if (style === null || style === undefined) return true
  if (typeof style === 'string') return style.trim() === ''
  if (Array.isArray(style)) {
    return style.length === 0 || style.every((s) => typeof s !== 'string' || s.trim() === '')
  }
  return false
}

/** 被拦时的提示文案 (说明原因 + 说明下一步) */
export const STYLE_GATE_HINT =
  '未选画风: 拆解前必须先给剧集选一个画风 —— 已帮你打开「按剧本推荐画风」, 点一个候选就能继续。'

/** 已拆解完成的集, 画风事后被清空 → 只提示, 不拦 (PM msg-20261207-026 B4) */
export const STYLE_CLEARED_HINT = '画风已清空, 建议重新拆解 (拆解产物会带写实兜底画风 token)'
