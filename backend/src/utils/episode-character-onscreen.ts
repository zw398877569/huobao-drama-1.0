/**
 * ★ msg-20261214-003 —— 本集角色【是否出镜】的判定（纯函数 · 零 I/O · 零 DB · 零网络）
 *
 * 【为什么需要它】(PM 单 msg-20261214-003; 现象: ep42 三张角色卡全标『本集不出镜』)
 *   msg-20261213-006 引入的『本集是否出镜』判定，装配层从 storyboards 行上读 `sb.characterIds` ——
 *   ★ 但 storyboards 表【没有这一列】(角色在 storyboard_characters 关联表里) ⇒ 每镜的角色列表恒为空
 *   ⇒ 聚合恒为『本集都不出镜』⇒ 出镜角色被误标、页头『0 个需生成形象角色』、后端生图入口也被一并误封。
 *
 * 【本模块的口径】= 006 的同一套（不另起一套）
 *   ① 每镜的出镜角色 = storyboard_characters 关联表里该镜的角色 id（唯一事实源）
 *   ② 该角色在这一镜里【只有声音形态 / 只被画外标记点到】⇒ 该镜他不在画面（resolveShotVisibility + characterVoiceOnlyInShot）
 *   ③ 角色只要在【本集任一镜】里在画面 ⇒ 本集出镜（保守：描述没提到他 ⇒ 仍算可能可见）
 *   ④ 本集一镜都没绑定他 ⇒ 本集不出镜（关联数 = 0，判定层与界面层都会拦）
 *
 * ★ 纯函数 ⇒ 断言脚本可直接 import 离线跑（不连生产库、不烧 token）：以 ep41 / ep42 两集的真实数据做断言。
 */

import { resolveShotVisibility } from './shot-visibility.js'
import { characterVoiceOnlyInShot } from './shot-voice-only.js'
import { characterVisibleInAnyShot } from './character-episode-visibility.js'

/** 本集的一镜（只需这几项：绑定角色 id + 文本） */
export interface EpisodeOnScreenShot {
  /** 该镜绑定的角色 id（storyboard_characters 关联表） */
  characterIds: number[]
  description?: string | null
  action?: string | null
}

/** 本集的一个角色 */
export interface EpisodeOnScreenCharacter {
  id: number
  name: string
}

/**
 * ★ 判定：本集每个角色【是否出镜】（本集任一镜在画面里 ⇒ true）。
 * @returns Map<characterId, 是否出镜>（入参里的每个角色都会给出结论）
 */
export function buildEpisodeOnScreenMap(input: {
  shots: EpisodeOnScreenShot[]
  characters: EpisodeOnScreenCharacter[]
}): Map<number, boolean> {
  const characters = (input.characters || []).filter(c => c && Number.isFinite(Number(c.id)))
  const perShot: Array<{ characterIds: number[]; notVisibleNames: string[] }> = []
  for (const shot of input.shots || []) {
    const ids = Array.from(new Set((shot?.characterIds || []).map(Number).filter(n => Number.isFinite(n))))
    if (!ids.length) continue
    const shotChars = characters.filter(c => ids.includes(Number(c.id)))
    if (!shotChars.length) continue
    const visibility = resolveShotVisibility({
      description: shot.description ?? '',
      action: shot.action ?? '',
      characters: shotChars,
      offScreenNames: [],
    })
    // ★ 更夫这类『只以远处画外声出现』的角色: 宽口径按整句判会漏 ⇒ 再按【他自己的分句】判一次
    const narrowVoiceOnly = shotChars
      .filter(c => characterVoiceOnlyInShot({
        description: shot.description ?? '',
        action: shot.action ?? '',
        characterName: c.name,
      }))
      .map(c => c.name)
    perShot.push({
      characterIds: shotChars.map(c => Number(c.id)),
      notVisibleNames: [...visibility.voiceOnlyNames, ...visibility.markerOnlyNames, ...narrowVoiceOnly],
    })
  }
  const out = characterVisibleInAnyShot(perShot, characters)
  // ★ 本集一镜都没绑定他的角色 ⇒ 本集不出镜（关联数 = 0）
  for (const c of characters) if (!out.has(Number(c.id))) out.set(Number(c.id), false)
  return out
}
