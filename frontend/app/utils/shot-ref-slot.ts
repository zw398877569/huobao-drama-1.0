/**
 * ★ msg-20261210-046 —— 镜头参考图的【名额分配】两条规则 (纯函数 · 零 import)
 *
 * 【现象】(用户 2026-12-10 实机: 重生成 ep40 镜16/17/23)
 *   面部三视图被 6 张参考图上限丢弃 ⇒ ★ 同一镜【首帧挂上了新脸图、尾帧没挂上】⇒ 首尾脸不一致。
 *   尾帧那轮的 6 张全是优先级 ≤4 的: 接力图(p0) / 角色立绘(p1) / 场景图(p2) / 道具×2(p3) /
 *   本镜旧首帧(p4) ⇒ 脸图(p5) 排到第 7 位被上限砍掉。
 *   首帧那轮因为『正在重生成的本镜首帧』不参与, p≤4 只占 5 个 ⇒ 脸图进得去。
 *
 * 【A】同镜重生成时【本镜的旧帧】不进参考 —— 只有【本轮已生成且未被替换】的帧才作参考。
 * 【B】本镜挂了脸图时, 道具图最多保留 1 张（其余降到最低优先级）。
 */

/** 低于所有既有优先级的值（手工参考图是 6）⇒ 这些图在 6 张名额里基本轮不到 */
export const SHOT_REF_LOWEST_PRIORITY = 7

/**
 * ★ A: 本镜的某一帧能不能作参考图。
 *   只有【本轮（本次会话）刚生成、且未被替换】的帧才允许 —— 旧帧不进参考
 *   (旧帧既占掉名额, 又是与最终画面错配的旧版)。
 *
 * @param framePath 该帧的图片路径 (getFirstFrame/getLastFrame 的返回值)
 * @param sessionGeneratedPaths 本次会话里刚生成的帧路径集合
 */
export function shouldUseSameShotFrame(
  framePath: string | null | undefined,
  sessionGeneratedPaths: Set<string> | string[],
): boolean {
  const p = String(framePath || '').trim()
  if (!p) return false
  return sessionGeneratedPaths instanceof Set
    ? sessionGeneratedPaths.has(p)
    : (sessionGeneratedPaths || []).includes(p)
}

/**
 * ★ B: 挂脸图时, 道具图最多保留 1 张 —— 其余降到最低优先级。
 *
 * @param propAssets 道具图资产 [{ path, priority }]
 * @param hasFaceSheet 本镜是否挂了面部三视图
 * @returns 新的 priority 映射 (不改动入参)
 */
export interface ShotRefCandidate {
  path: string
  priority: number
  kind?: string
  label?: string
  characterName?: string | null
  [k: string]: any
}

export interface ShotRefSelection<T extends ShotRefCandidate> {
  /** 最终送模型的参考图（已排序） */
  kept: T[]
  /** 被剔除 / 被上限砍掉的 */
  dropped: T[]
}

/**
 * ★ msg-20261210-046 (AC1): 【候选参考图 → 最终送模型的参考图】的完整纯函数。
 *
 *   ① A: 同镜重生成时【本镜的旧帧】不进参考 —— 只有【本轮已生成且未被替换】的帧才作参考。
 *      (旧帧既占掉 6 张名额把脸图挤到第 7 位被砍, 又是与最终画面错配的旧版。)
 *   ② B: 本镜挂了【面部三视图】时, 道具图最多保留 1 张（其余降到最低优先级）。
 *   ③ 按优先级排序, 取前 limit 张（★ 上限仍是 6, 不改成 7）。
 *
 * ★ 本单所有断言都针对这个函数 —— 不依赖 Vue / 浏览器 / 后端。
 */
export function selectShotReferenceAssets<T extends ShotRefCandidate>(input: {
  candidates: T[]
  limit: number
  /** 本次会话里刚生成的帧路径（旧帧不在其中 ⇒ 剔除） */
  sessionGeneratedPaths?: Set<string> | string[]
  /** 本镜是否挂了面部三视图（挂了 ⇒ 道具图只留 1 张） */
  hasFaceSheet?: boolean
}): ShotRefSelection<T> {
  const limit = Number(input?.limit || 6)
  const sessionPaths = input?.sessionGeneratedPaths
  const hasFaceSheet = input?.hasFaceSheet === true

  // ① A: 同镜旧帧不进参考
  const afterOldFrameDrop: T[] = []
  const dropped: T[] = []
  for (const c of input?.candidates || []) {
    const isSameShotFrame = c.kind === 'first_frame' || c.kind === 'last_frame'
    if (isSameShotFrame && !shouldUseSameShotFrame(c.path, sessionPaths || [])) {
      dropped.push(c)
      continue
    }
    afterOldFrameDrop.push(c)
  }

  // ② B: 挂脸图 ⇒ 道具图最多保留 1 张
  const propCap = applyFaceSheetPropCap(
    afterOldFrameDrop.filter(c => c.kind === 'prop') as any,
    hasFaceSheet,
  ) as any
  const propByPath = new Map(propCap.map((c: any) => [c.path, c]))
  const finalCandidates = afterOldFrameDrop.map(c => (c.kind === 'prop' ? (propByPath.get(c.path) as T) : c))

  // ②-2: ★ B 规则的最终形态 —— 挂脸图时, 多余的道具图【不占前 N】(它们已在 dropped 里)。
  //   单靠『降到最低优先级』不够: 候选总数不足 6 时它们仍会挤进前 N ⇒ 输出里还是 2 张道具图。
  const propOverflow = hasFaceSheet
    ? finalCandidates.filter(c => c.kind === 'prop' && c.priority === SHOT_REF_LOWEST_PRIORITY)
    : []
  const remaining = finalCandidates.filter(c => !propOverflow.includes(c))

  // ③ 排序取前 N
  const sorted = [...remaining].sort((a, b) => a.priority - b.priority)
  const kept = sorted.slice(0, limit)
  const overflow = sorted.slice(limit)
  return { kept, dropped: [...dropped, ...propOverflow, ...overflow] }
}

export function applyFaceSheetPropCap<T extends { priority: number }>(
  propAssets: T[],
  hasFaceSheet: boolean,
): T[] {
  const list = [...(propAssets || [])].sort((a, b) => a.priority - b.priority)
  if (!hasFaceSheet) return list
  return list.map((a, i) => (i === 0 ? a : { ...a, priority: SHOT_REF_LOWEST_PRIORITY }))
}
