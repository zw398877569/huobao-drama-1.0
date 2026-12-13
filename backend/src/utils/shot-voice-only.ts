/**
 * ★ msg-20261213-006 —— 按【该角色自己的分句】判『本镜里他只以声音形态出现』
 *
 * 【为什么需要】
 *   ep41 镜4 的描述是一句话里混了两个角色:
 *   『更夫只以远处画外声出现，巷中除画皮女外没有可见人物。』
 *   既有 classifyNameMentions 按整句看 ⇒『画外声』与『可见人物』同句 ⇒ 更夫被判成 onScreen
 *   ⇒ 只按【他自己那半句】看, 他就只以声音形态出现 ⇒ 本镜不在画面里。
 *
 * 【口径】(★ 复用既有词表, 不另起一套)
 *   直接用 shot-visibility.ts 的 VOICE_ONLY_ROLE_PATTERN / VOICE_ONLY_APPEARANCE_PATTERN
 *   （旁白/画外/只有…声音/无实体…），只是把判定范围收窄到【该角色名字所在的那些分句】。
 */
import { VOICE_ONLY_ROLE_PATTERN, VOICE_ONLY_APPEARANCE_PATTERN } from './shot-visibility.js'

/** 按中文/英文标点切句 */
function splitSegments(text: string): string[] {
  return String(text || '')
    .split(/[，,。；;！!？?\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

/**
 * 该角色在本镜里是否【只以声音形态出现】。
 * @returns true = 他的分句里只有声音形态（⇒ 本镜他不在画面里）
 *   false = 没提到他 / 有可见形态的提法 / 没有任何分句提到他
 */
export function characterVoiceOnlyInShot(opts: {
  description?: string | null | undefined
  action?: string | null | undefined
  characterName?: string | null | undefined
}): boolean {
  const name = String(opts?.characterName || '').trim()
  if (!name || name.length < 2) return false
  const segments = splitSegments(`${opts?.description || ''} ${opts?.action || ''}`)
  const mine = segments.filter((s) => s.includes(name))
  if (!mine.length) return false
  return mine.every((s) => VOICE_ONLY_ROLE_PATTERN.test(s) || VOICE_ONLY_APPEARANCE_PATTERN.test(s))
}
