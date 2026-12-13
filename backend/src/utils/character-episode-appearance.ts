/**
 * ★ msg-20261210-043 —— 角色【本集出镜 / 脸可见】判定 (后端纯模块 · 零 import)
 *
 * ⚠️ 与 frontend/app/utils/character-episode-appearance.ts 必须保持一致 (两边改动要同步;
 *    断言脚本 assert-character-face-sheet-no-overwrite-20261210-043.ts 会比对两边的常量与结果, 防漂移)。
 *
 * 【为什么需要】
 *   用户实机发现: 『更夫』(characters id=93, role=配角) —— 本集 storyboard_characters 关联数 = 0
 *   (完全不出镜), 且档案里明写『全片只闻其声不露脸, 无面部信息』⇒ 不该给他生成角色图 / 面部三视图。
 *   ★ 已存在的图【不删】(用户已付费的产物, 删了不可恢复), 只在界面标注『本集不出镜』。
 */

/**
 * 档案里【明写脸不可见】的说法 —— 命中即视为『脸不可见』。
 * ★ 只认档案原文里明确写『不露脸 / 无面部信息』这类说法, 不做关键词猜测。
 */
export const FACE_NEVER_VISIBLE_PATTERNS: RegExp[] = [
  /不露脸/,
  /无面部信息/,
  /未露脸/,
  /只闻其声/,
  /无脸/,
  /不见脸/,
  /never visible/,
]

/** 档案文本里是否明写『脸不可见』 */
export function isFaceNeverVisible(text: string | null | undefined): boolean {
  const s = String(text || '')
  if (!s.trim()) return false
  return FACE_NEVER_VISIBLE_PATTERNS.some(re => re.test(s))
}

/**
 * 这个角色在本集能不能提供生图入口（角色图 / 面部三视图）。
 * @param linkedStoryboardCount 本集 storyboard_characters 关联数 (= 0 ⇒ 本集完全不出镜)
 * @param archiveText 角色档案文本 (appearance_permanent / description), 用来判『脸不可见』
 */
export function characterCanGenerateImages(opts: {
  linkedStoryboardCount: number
  archiveText?: string | null | undefined
  /**
   * ★ msg-20261213-006: 本集【是否有任何一镜画面里看得到他】——
   *   由既有 shot-visibility 口径（voiceOnly / markerOnly ⇒ 不算可见）在后端算好后传进来。
   *   false ⇒ 本集每一镜里他都只以声音形态 / 未入画 ⇒ 本集不出镜 ⇒ 不提供生图入口。
   *   undefined ⇒ 调用方没算（未知）⇒ 不改变既有行为。
   */
  visibleInAnyShot?: boolean | null | undefined
}): boolean {
  const n = Number(opts?.linkedStoryboardCount || 0)
  if (!(n > 0)) return false
  if (isFaceNeverVisible(opts?.archiveText)) return false
  // ★ msg-20261213-006: 本集所有镜都只有声音形态/未入画 ⇒ 本集不出镜
  if (opts?.visibleInAnyShot === false) return false
  return true
}
