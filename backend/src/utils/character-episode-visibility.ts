/**
 * ★ msg-20261213-006 —— 本集角色【画面可见性】聚合（纯函数 · 零 import）
 *
 * 【口径】(单一事实源 = 既有 shot-visibility 的『只有声音形态 / 只被画外标记点到』)
 *   角色只要在【本集任一镜】里可见 ⇒ visibleInAnyShot = true
 *   （保守：描述没提到他 ⇒ 仍算可能可见 ⇒ 不会误伤正常角色）
 */
/**
 * ★ msg-20261213-006 —— 本集角色【画面可见性】聚合（纯函数 · 零 import）
 *
 * @param shots 本集每一镜的判定结果：
 *   characterIds   本镜关联的角色 id
 *   notVisibleNames 本镜里【只有声音形态 / 只被画外标记点到】的角色名（由 shot-visibility 口径给出）
 * @param characters 本集关联的角色 [{ id, name }]
 * @returns Map<characterId, visibleInAnyShot>
 *   true = 本集【任一镜】里画面里看得到他（保守：描述没提到他 ⇒ 仍算可能可见）
 *   false = 本集【每一镜】里都只有声音形态 / 未入画 ⇒ 本集不出镜
 */
export function characterVisibleInAnyShot(
  shots: Array<{ characterIds: number[]; notVisibleNames: string[] }>,
  characters: Array<{ id: number; name: string }>,
): Map<number, boolean> {
  const out = new Map<number, boolean>()
  const byName = new Map<string, number>()
  for (const c of characters || []) byName.set(String(c.name || '').trim(), Number(c.id))
  for (const c of characters || []) out.set(Number(c.id), false)
  for (const shot of shots || []) {
    const notVisible = new Set((shot.notVisibleNames || []).map((n) => String(n || '').trim()))
    for (const cid of shot.characterIds || []) {
      const id = Number(cid)
      if (!Number.isFinite(id)) continue
      const name = (characters || []).find((c) => Number(c.id) === id)?.name || ''
      const visible = !notVisible.has(String(name || '').trim())
      if (visible) out.set(id, true)
    }
  }
  return out
}
