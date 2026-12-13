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
  /**
   * ★ msg-20261213-005: 【受保护名额】——
   *   面部三视图(本镜拍得到脸时) 与 本镜道具图(画面内会出现的) 标 required:true
   *   ⇒ 不因 6 张上限被【任何】其它候选挤掉 (AC2/AC3/AC4)。
   */
  required?: boolean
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
  /**
   * ★ msg-20261213-005: 已废置 —— 2026-12-10 的规则B『挂脸图 ⇒ 道具图只留 1 张』。
   *   它正是 005 症状②的成因（画面主体道具被面部三视图挤掉）⇒ 改为【受保护名额】机制。
   *   参数保留只为不打断旧调用方，逻辑不再使用。
   */
  hasFaceSheet?: boolean
}): ShotRefSelection<T> {
  const limit = Number(input?.limit || 6)
  const sessionPaths = input?.sessionGeneratedPaths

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

  // ② ★ msg-20261213-005 (AC2/AC3/AC4): 【受保护名额】先占位，其余按优先级填
  //   受保护 = 面部三视图(本镜拍得到脸时) + 本镜道具图(画面内会出现的)
  //   ⇒ 『面部可见却丢三视图』与『画面主体道具被三视图挤掉』两种组合都不再出现。
  const byPriority = (a: T, b: T) => a.priority - b.priority
  const required = afterOldFrameDrop.filter(c => c.required === true).sort(byPriority)
  const optional = afterOldFrameDrop.filter(c => c.required !== true).sort(byPriority)
  const keptRequired = required.slice(0, limit)
  const roomForOptional = Math.max(0, limit - keptRequired.length)
  const keptOptional = optional.slice(0, roomForOptional)
  // 最终顺序仍按优先级（图片N 的语义不变）
  const kept = [...keptRequired, ...keptOptional].sort(byPriority)
  const overflow = [...required.slice(keptRequired.length), ...optional.slice(roomForOptional)]
  return { kept, dropped: [...dropped, ...overflow] }
}

/**
 * ★ msg-20261213-005 (AC1): 本镜文本里【明写某角色不入画】⇒ 该角色不在画面内
 *   ⇒ 它的【全身图 + 面部三视图】一律不许进参考图。
 *
 * ★ 为什么要单独一条（四档判档器不认识这种写法）：
 *   ep41 镜21 的描述写的是『…画皮女没有入画』，而可见度四档判档器（msg-20261211-002）
 *   对这句话判成 back_side_partial（它只认剪影/背影/无人等模式）⇒ 角色图照挂。
 *   ★ 本函数只做【参考图取舍】判定，不碰可见度四档裁剪逻辑（AC7）。
 */
export function detectExplicitlyOffFrameCharacters(
  text: string | null | undefined,
  characterNames: string[] | null | undefined,
): string[] {
  const t = String(text || '')
  if (!t.trim()) return []
  const names = (characterNames || []).map(n => String(n || '').trim()).filter(Boolean)
  const out: string[] = []
  for (const name of names) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // 『X没有入画 / X并未入画 / X未出镜 / X没有出现 / X不在画面内』等明确否定表述
    const re = new RegExp(`${escaped}[^。！？；\n]{0,6}?(?:已经|已)?\s*(?:并未|没有|未|不)(?:入画|入镜|出镜|出现|露面|在场|在画面)`)
    if (re.test(t)) out.push(name)
  }
  return out
}

/** ★ msg-20261213-005 (AC1/AC2): 单个角色的参考图取舍计划 */
export interface CharacterRefPlanInput {
  /** 该角色在本镜的可见度档（face_visible/back_side_partial/silhouette/prop_only/unknown） */
  tier?: string | null | undefined
  /** 镜级可见维度里含 face（既有口径 resolveVisibleCategories） */
  shotFaceVisible?: boolean
  hasFullBodyUrl?: boolean
  hasFaceSheetUrl?: boolean
  /** 本镜文本明写该角色不入画 */
  explicitlyOffFrame?: boolean
  /** character_entry 过渡镜 / 呈现方式镜 ⇒ 一律不挂角色图 */
  skipCharacterRefs?: boolean
}

export interface CharacterRefPlan {
  includeFullBody: boolean
  includeFaceSheet: boolean
  /** ★ 面部可见 ⇒ 面部三视图【必须】留在最终参考图里（不受名额挤掉） */
  faceSheetRequired: boolean
}

export function planCharacterReferences(input: CharacterRefPlanInput): CharacterRefPlan {
  const tier = String(input?.tier || '')
  const none = { includeFullBody: false, includeFaceSheet: false, faceSheetRequired: false }
  if (input?.skipCharacterRefs === true) return none
  // ★ AC1: 明写不入画 ⇒ 全身图与三视图都不许挂
  if (input?.explicitlyOffFrame === true) return none
  // ★ AC1: 纯道具档（本镜画面里【没有人】）⇒ 角色任何参考图都不许挂
  if (tier === 'prop_only') return none
  const includeFullBody = input?.hasFullBodyUrl === true
  const faceVisibleByTier = tier === 'face_visible'
  // ★ AC2: 镜级看见脸【或】本角色这一档看见脸 ⇒ 挂三视图
  //   （005 症状①: ep41 镜18 镜级 visibleCategories=null ⇒ 老口径脸图漏挂，而本角色档=face_visible）
  const includeFaceSheet = input?.hasFaceSheetUrl === true && (input?.shotFaceVisible === true || faceVisibleByTier)
  // ★ 只有【本角色面部可见】时三视图才是受保护名额；镜级说可见但本角色是背影/剪影 ⇒ 让位给道具图 (AC3/AC4)
  const faceSheetRequired = includeFaceSheet && (faceVisibleByTier || tier === '' || tier === 'unknown')
  return { includeFullBody, includeFaceSheet, faceSheetRequired }
}

/**
 * ★ msg-20261213-005: 【已废止】—— 规则B『挂脸图 ⇒ 道具图最多留 1 张』。
 *   它正是 005 症状②的成因（画面主体道具被面部三视图挤掉）⇒ 改用【受保护名额】机制。
 *   函数保留仅为不打断旧调用方；新代码不要再用它。
 */
export function applyFaceSheetPropCap<T extends { priority: number }>(
  propAssets: T[],
  hasFaceSheet: boolean,
): T[] {
  const list = [...(propAssets || [])].sort((a, b) => a.priority - b.priority)
  if (!hasFaceSheet) return list
  return list.map((a, i) => (i === 0 ? a : { ...a, priority: SHOT_REF_LOWEST_PRIORITY }))
}
