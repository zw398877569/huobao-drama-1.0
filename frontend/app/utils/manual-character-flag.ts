/**
 * ★ msg-20261214-011 —— 【人工新建的角色条目】标记（前端同语义副本 · 纯函数 · 零 import）
 *
 * ★ 与后端 backend/src/utils/manual-character-flag.ts 必须保持一致
 *   （断言脚本 assert-character-create-entry-20261214-011.ts 会比对两边的常量与结果, 防漂移）。
 *
 * 【口径】characters.sort_order = -1 ⇒ 人工新建的角色条目（提取产出的条目该列为 NULL）。
 *   ★ 不改 DB schema（AC5）⇒ 用这列当标记; 该列前后端都没拿它排序 ⇒ 不影响任何展示/顺序。
 *   用途: 人工建的条目要能出图（AC2）且计入【需生成形象角色】与批量清单（AC3）,
 *   而"更夫"这类本集不出镜的角色仍被 003/043 的既有保护挡在外面。
 */
export const MANUAL_CHARACTER_SORT_ORDER = -1

export function isManuallyCreatedCharacter(char: unknown): boolean {
  const c = char as { sort_order?: unknown; sortOrder?: unknown } | null | undefined
  if (!c) return false
  const raw = c.sort_order ?? c.sortOrder
  const n = Number(raw)
  return Number.isFinite(n) && n === MANUAL_CHARACTER_SORT_ORDER
}
