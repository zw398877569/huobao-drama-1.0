/**
 * ★ msg-20261213-006 —— 本集角色的【画面可见性】（单一事实源 = 既有 shot-visibility 口径）
 *
 * 【为什么需要】
 *   『更夫』这类角色在本集【有 storyboard 关联】但只以【画外声】出现（镜4 描述:
 *   『更夫只以远处画外声出现，巷中除画皮女外没有可见人物』）⇒ 关联数 = 1 ⇒ 老判定
 *   characterCanGenerateImages() 判成『可生成』⇒ 工作台仍显示『待生成』并被算进
 *   『需生成形象角色』⇒ 用户为永不入镜的角色白扣费。
 *
 * 【口径】(★ 不另起一套)
 *   复用 backend/src/utils/shot-visibility.ts 的 resolveShotVisibility()：
 *   某角色在某镜里【只有声音形态】(voiceOnly) 或【只被台词的画外标记点到】(markerOnly) ⇒ 该镜里他不在画面。
 *   角色只要在【本集任一镜】里可见 ⇒ visibleInAnyShot = true（保守：描述没提到他 ⇒ 仍算可能可见）。
 */
import { db, schema } from '../db/index.js'
import { eq, inArray } from 'drizzle-orm'
import { buildEpisodeOnScreenMap } from '../utils/episode-character-onscreen.js'

/**
 * @returns Map<characterId, visibleInAnyShot>（本集关联的角色；true = 本集任一镜画面里看得到）
 */
export function episodeCharacterVisibility(episodeId: number): Map<number, boolean> {
  const out = new Map<number, boolean>()
  try {
    const links = db.select().from(schema.episodeCharacters)
      .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
    const charIds = Array.from(new Set(links.map((l: any) => Number(l.characterId)).filter(Boolean)))
    if (!charIds.length) return out
    const chars = db.select().from(schema.characters).all()
      .filter((c: any) => charIds.includes(Number(c.id)) && !c.deletedAt)
      .map((c: any) => ({ id: Number(c.id), name: String(c.name || '') }))
    if (!chars.length) return out

    const sbs = db.select().from(schema.storyboards)
      .where(eq(schema.storyboards.episodeId, episodeId)).all()
    // ★ msg-20261214-003: 角色在【storyboard_characters 关联表】里 —— storyboards 行上没有 characterIds 列
    //   (旧代码读 sb.characterIds ⇒ 恒为 undefined ⇒ 每镜角色列表恒空 ⇒ 聚合恒『都不出镜』)。
    const sbIds = (sbs as any[]).map(sb => Number(sb.id)).filter(n => Number.isFinite(n))
    const linkRows = sbIds.length
      ? db.select({
          storyboardId: schema.storyboardCharacters.storyboardId,
          characterId: schema.storyboardCharacters.characterId,
        }).from(schema.storyboardCharacters)
        .where(inArray(schema.storyboardCharacters.storyboardId, sbIds)).all()
      : []
    const idsByShot = new Map<number, number[]>()
    for (const row of linkRows as any[]) {
      const sid = Number(row.storyboardId)
      const cid = Number(row.characterId)
      if (!Number.isFinite(sid) || !Number.isFinite(cid)) continue
      const arr = idsByShot.get(sid) || []
      arr.push(cid)
      idsByShot.set(sid, arr)
    }
    const shots = (sbs as any[]).map(sb => ({
      characterIds: Array.from(new Set(idsByShot.get(Number(sb.id)) || [])),
      description: sb.description ?? '',
      action: sb.action ?? '',
    }))
    // 判定（纯函数 ⇒ 可离线断言；口径同 006）
    for (const [id, visible] of buildEpisodeOnScreenMap({ shots, characters: chars })) out.set(id, visible)
    return out
  } catch (err) {
    // ★ 算不出来 ⇒ 不改变既有行为（当作可见）
    for (const c of chars0(episodeId)) out.set(c.id, true)
    return out
  }
}

function chars0(episodeId: number): Array<{ id: number }> {
  try {
    const links = db.select().from(schema.episodeCharacters)
      .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
    return links.map((l: any) => ({ id: Number(l.characterId) }))
  } catch { return [] }
}
