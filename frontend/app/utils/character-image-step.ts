/**
 * ★ msg-20261224-004 —— 『角色形象』这一步的【应有形象图的角色数】与完成判定 (纯函数 · 零 import)
 *
 * 【为什么】制作台这一格的分母原来 = 视觉角色总数 (只排除了旁白类角色) ⇒
 *   画外声 / 本集不出镜的角色 (例: 『画皮』第1集的更夫 —— 只闻其声不露脸, 全片不出镜, 从未生成过形象图)
 *   本来就没有形象图 (不是生成失败) ⇒ 分母永远比分子大 ⇒ 这一步永远打不了勾, 计数显示 3/4 ⇒
 *   用户看着像没做完。
 *
 * 【口径】『应有形象图的角色』= 需要生成形象的 (与制作台『N 个需生成形象角色』同一把尺子:
 *   utils/character-episode-appearance.characterCanGenerateImages) ∪ 已经有形象图的
 *   (画外声角色若已有一张图, 也要计入, 不反向漏计) ⇒ 分子分母同源, 比例恒 ≤ 1。
 *
 * ★ 本文件【独立于】character-episode-appearance.ts —— 后者与后端同名文件要求逐字同步 (043 断言钉着),
 *   这里的口径只在前端用 ⇒ 不混进那个文件。
 */

export interface CharacterImageStepInput {
  /** 本集能不能提供生图入口 (与制作台 canGenCharImages 同口径) */
  needsImage: boolean
  /** 是否已经有形象图 */
  hasImage: boolean
}

export interface CharacterImageStepResult {
  /** 已有形象图的角色数 (分子) */
  withImage: number
  /** 应有形象图的角色数 (分母) */
  expected: number
  /** 这一步是否算完成 */
  done: boolean
}

export function countCharacterImageStep(chars: CharacterImageStepInput[]): CharacterImageStepResult {
  const list = chars || []
  const withImage = list.filter((c) => c.hasImage).length
  const expected = list.filter((c) => c.needsImage || c.hasImage).length
  return { withImage, expected, done: expected === 0 || withImage === expected }
}
