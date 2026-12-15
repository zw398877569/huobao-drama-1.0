/**
 * ★ msg-20261214-011 —— 【人工新建的角色条目】标记（纯函数 · 零 I/O）
 *
 * 【为什么需要标记】(PM 单 msg-20261214-011 的 AC2/AC3)
 *   角色本来只能由拆解的提取规则产生 ⇒ 用户想手工补一条形态条目（如"画皮女·人形态"并给它出图），
 *   只能改剧本 + 等整集重拆（ep42 实测重拆会连带改写全部镜: 32→30 镜、id 全换）。
 *   ⇒ 本单给"人工侧的可控入口"补一条路: 新建的条目要能出图（AC2）, 也要计入【需生成形象角色】与批量清单（AC3）。
 *
 * 【怎么标记】★ 不改 DB schema（AC5 的硬要求）⇒ 用【已存在但没人用】的 characters.sort_order 列:
 *   · sort_order = -1  ⇒ 人工新建的角色条目;
 *   · 提取产出的条目 ⇒ sort_order 保持 NULL（提取链路根本没写这一列）。
 *   ★ 该列前后端都没拿它排序（grep: 只有 characters.ts 的详情接口 select 出来）⇒ 当标记用不影响任何展示/顺序。
 *
 * 【为什么要标记】★ 不标记就没法既【让新建条目出图】又【保住更夫这类"本集不出镜"角色的保护】:
 *   两者在"本集关联数 = 0"这一点上完全一样 ⇒ 只能靠"用户明确建了这条"这个意图来区分。
 */
export const MANUAL_CHARACTER_SORT_ORDER = -1

/** ★ 该角色是不是【人工新建】的条目（011 的新增通道建的） */
export function isManuallyCreatedCharacter(char: unknown): boolean {
  const c = char as { sort_order?: unknown; sortOrder?: unknown } | null | undefined
  if (!c) return false
  const raw = c.sort_order ?? c.sortOrder
  const n = Number(raw)
  return Number.isFinite(n) && n === MANUAL_CHARACTER_SORT_ORDER
}
