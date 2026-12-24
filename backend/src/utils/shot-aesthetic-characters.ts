/**
 * ★ msg-20261224-006 —— 角色美学注入的【事实源查询】(生图侧 / 生视频侧共用一处)
 *
 * 【为什么抽出来】
 *   角色美学 token 要注进 prompt, 必须先知道两件事:
 *     ① 这个剧集选了哪个档位 (dramas.character_aesthetic);
 *     ② 这一镜【确实出现】哪些角色 + 哪些被用户标记为非人 (storyboard_characters 关联表
 *        + characters.is_non_human —— msg-20261208-029 的单一事实源)。
 *   原来这两条查询只写在 routes/images.ts 里; msg-20261224-006 要给【视频侧】补上等价注入
 *   ⇒ 两边共用同一个模块, 免得同一套口径写两份、日后走偏。
 *
 * ★ 只读 (纯查询), 不写库; 查不到一律返回空/null ⇒ 调用方按"没有角色 / 没设档位"处理。
 */
import { and, eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import type { AestheticGateCharacter } from './character-aesthetic-gate.js'

/**
 * 本镜【确实出现】的角色 + 各自的非人标记。
 *   来源 = storyboard_characters 关联表 (拆解期写入) ⇒ 无人镜 ⇒ 空数组 ⇒ 一律不注入。
 */
export function resolveShotAestheticCharacters(storyboardId: number | null | undefined): AestheticGateCharacter[] {
  if (!storyboardId || Number.isNaN(Number(storyboardId))) return []
  const links = db.select({ characterId: schema.storyboardCharacters.characterId })
    .from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, Number(storyboardId)))
    .all()
  const ids = links.map(l => l.characterId).filter(Boolean)
  if (!ids.length) return []
  const rows = db.select({ name: schema.characters.name, isNonHuman: schema.characters.isNonHuman })
    .from(schema.characters).where(inArray(schema.characters.id, ids)).all()
  return rows.map(r => ({ name: r.name, isNonHuman: !!r.isNonHuman }))
}

/** 剧集的角色美学档位 slug (来源: dramas.character_aesthetic); 查不到 ⇒ null */
export function resolveDramaCharacterAestheticSlug(dramaId: number | null | undefined): string | null {
  if (!dramaId || Number.isNaN(Number(dramaId))) return null
  const [drama] = db.select({ aesthetic: schema.dramas.characterAesthetic })
    .from(schema.dramas).where(eq(schema.dramas.id, Number(dramaId))).all()
  return drama?.aesthetic ?? null
}

/**
 * 按角色名反查该剧的角色 (含非人标记)。
 *   ★ 用途: storyboard_characters 关联表缺行时的兜底 —— 提示词里写了『王生外貌:…』
 *     ⇒ 这个角色就在画面里 (prompt 自己说的) ⇒ 不该因为关联表缺行就整镜不注入。
 *   ★ 只认本剧的角色 (dramaId 限定) ⇒ 不会把别的剧的同名角色拉进来。
 */
export function resolveCharactersByName(
  dramaId: number | null | undefined,
  names: string[],
): AestheticGateCharacter[] {
  const wanted = (Array.isArray(names) ? names : [])
    .map(n => String(n || '').trim())
    .filter(Boolean)
  if (!dramaId || !wanted.length) return []
  const rows = db.select({
    name: schema.characters.name,
    isNonHuman: schema.characters.isNonHuman,
  })
    .from(schema.characters)
    .where(and(
      eq(schema.characters.dramaId, Number(dramaId)),
      inArray(schema.characters.name, wanted),
    ))
    .all()
  const byName = new Map(rows.map(r => [String(r.name || '').trim(), { name: r.name, isNonHuman: !!r.isNonHuman }]))
  const out: AestheticGateCharacter[] = []
  for (const n of wanted) {
    const hit = byName.get(n)
    if (hit && !out.some(o => o.name === hit.name)) out.push(hit)
  }
  return out
}
