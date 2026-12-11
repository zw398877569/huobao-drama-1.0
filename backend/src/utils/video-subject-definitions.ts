/**
 * ★ msg-20261211-003 —— 视频 prompt 的【主体声明段 (subject_definitions)】按本镜实际出镜生成
 *
 * 【现象】(PM 单 msg-20261211-003; 证据 handoff/提示词拆解优化清单-20261211.md §②-1 / §③-3)
 *   ep40 有 9 镜【画面无人】却声明了人物主体（含绿脸女鬼）：
 *   镜1、2、15、18、19、20、21、24、25。
 *   实测镜1 的视频 prompt 开头:
 *     subject_definitions: <Subject 1> is the young female figure whose true appearance is a
 *     green ghostlike face with water-soaked clothlike skin, sharp teeth, and long loose black hair…
 *   而同一镜的 detailed_description 写的是:
 *     "The shot opens in an extreme close-up of a sheep-hair coloring brush touching a pale hide-like sheet."
 *   ⇒ 主体声明把【画面里根本没有的人】声明成了视频模型要画的【主体】⇒ 模型被 seed 成"有鬼"。
 *
 * 【口径】(用户 2026-12-11 拍板 D2: 删人物 + 补道具定义)
 *   ① 纯道具 / 空镜 ⇒ 主体声明里【不出现任何人物外观词】;
 *   ② 同时补上【本镜真实存在的道具主体】定义（笔 / 皮 / 灯 / 窗）—— 只删人物会让模型不知道该画什么;
 *   ③ 画外音角色 ⇒ 标 voice-only（无实体、无外观）;
 *   ④ 有人物镜 ⇒ 主体声明【逐字不动】（本模块只在【画面无人】时动手）。
 *
 * ★ 出镜判定【复用既有事实源】（AC5, 不另写一套）:
 *   · 出镜角色 = storyboard_characters 关联表（033/035 的唯一事实源）;
 *   · 画外音   = msg-20261208-035 的 resolveShotVisibility（描述里可见 ⇒ 以画面为准）;
 *   · 可见度   = msg-20261211-002 的 resolveCharacterVisibilityTier（判不出 ⇒ 不判）。
 *
 * ★ 本模块零 import（纯函数）⇒ 可离线断言; 不连库、不发请求、不扣费。
 */

/** H3 官方四段的段标题（视频 prompt 的段结构本身不动, 只改 subject_definitions 段的内容） */
export const VIDEO_SECTION_HEADERS = [
  'subject_definitions:',
  'detailed_description:',
  'overall_soundscape:',
  'non_diegetic_music:',
]

/** 本镜的主体事实（由 service 层查库后传进来） */
export interface ShotSubjectFacts {
  /** 本镜【出镜】角色（storyboard_characters 关联表 = 单一事实源） */
  onscreenCharacters: Array<{ id?: number | null; name: string }>
  /** 本镜【只有声音】的角色（画外音; 035 口径: 描述里可见 ⇒ 以画面为准 ⇒ 不算 voice-only） */
  voiceOnlyCharacters: Array<{ name: string; subjectIndex?: number | null }>
  /** 本镜道具（storyboard_props 关联 + props 行; text = 该道具的英文描述） */
  props: Array<{ name: string; text?: string | null }>
}

export interface SubjectDefinitionsRewrite {
  prompt: string
  changed: boolean
  reason: string
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 取出一段（段标题行之后、下一个段标题之前的全部内容）。
 * ★ 兼容两种形态: 段标题独占一行（生产实际形态）/ 段标题后面直接跟内容（导出形态）。
 */
export function getVideoSection(text: string, header: string): string | null {
  const src = String(text || '')
  if (!src) return null
  const re = new RegExp(`(?:^|\\n)\\s*${escapeRe(header)}`, 'i')
  const m = re.exec(src)
  if (!m) return null
  const bodyStart = m.index + m[0].length
  const rest = src.slice(bodyStart)
  const others = VIDEO_SECTION_HEADERS.filter(h => h.toLowerCase() !== header.toLowerCase())
  const nextRe = new RegExp(`(?:\\n|\\s{2,})\\s*(?:${others.map(escapeRe).join('|')})`, 'i')
  const nm = nextRe.exec(rest)
  const body = nm ? rest.slice(0, nm.index) : rest
  return body.trim()
}

/** 把某一段的内容换掉（段标题与其它段逐字不动） */
export function replaceVideoSection(text: string, header: string, body: string): string {
  const src = String(text || '')
  const re = new RegExp(`(?:^|\\n)(\\s*)${escapeRe(header)}`, 'i')
  const m = re.exec(src)
  if (!m) return src
  const contentStart = m.index + m[0].length
  const rest = src.slice(contentStart)
  const others = VIDEO_SECTION_HEADERS.filter(h => h.toLowerCase() !== header.toLowerCase())
  const nextRe = new RegExp(`(?:\\n|\\s{2,})\\s*(?:${others.map(escapeRe).join('|')})`, 'i')
  const nm = nextRe.exec(rest)
  const bodyEnd = nm ? contentStart + nm.index : src.length
  return src.slice(0, contentStart) + `\n${String(body || '').trim()}\n` + src.slice(bodyEnd)
}

/**
 * 道具的英文描述 → 【主体声明】里的一句。
 * ★ 只取第一小句（逗号前）—— props.prompt 的后半段是【用途/剧情描述】与镜头语言,
 *   那是给【道具图】用的, 不是主体声明要的东西（036 / qa-20261209-003 的同一口径）。
 */
export function propSubjectPhrase(text: string | null | undefined): string {
  const raw = String(text || '').trim()
  if (!raw) return ''
  const firstClause = raw.split(/[,，]/)[0].trim()
  const cleaned = firstClause.replace(/[.;。]+$/, '').trim()
  // ★ 句子中间 ⇒ 首字母小写（"only objects are present: a slender Chinese calligraphy brush…"）
  return cleaned ? cleaned[0].toLowerCase() + cleaned.slice(1) : cleaned
}

/**
 * 生成【画面无人】镜的主体声明段。
 * ★ 不含任何人物外观词; 道具按本镜真实道具逐个列出; 画外音角色标 voice-only。
 */
export function buildEmptyShotSubjectDefinitions(facts: ShotSubjectFacts): string {
  const lines: string[] = []

  // ① 画外音角色 = 只有声音, 没有实体, 没有外观
  for (const vc of facts.voiceOnlyCharacters || []) {
    const name = String(vc?.name || '').trim()
    if (!name) continue
    const tag = vc?.subjectIndex && vc.subjectIndex > 0 ? `<Subject ${vc.subjectIndex}>` : ''
    lines.push(tag
      ? `${tag} is audible only in this shot, with no physical presence in the frame and no visible appearance.`
      : `The ${name} is audible only in this shot, with no physical presence in the frame and no visible appearance.`)
  }

  // ② 道具主体 = 本镜真实存在的道具
  const props: string[] = []
  for (const p of facts.props || []) {
    const phrase = propSubjectPhrase(p?.text)
    if (!phrase) continue
    props.push(phrase)
  }
  if (props.length) {
    lines.push(
      (lines.length ? 'No other character is visible in this shot; ' : 'No human subject appears in this shot; ')
      + `only objects are present: ${props.join('; ')}.`,
    )
  } else {
    lines.push(lines.length
      ? 'No other character is visible in this shot; the frame shows only the setting described below.'
      : 'No human subject appears in this shot; the frame shows only the setting described below.')
  }

  // ③ 物体一致性（对齐 H3 官方"derived from the opening frame"的措辞习惯）
  lines.push('Each object keeps the same shape, colour and material as in the opening frame.')
  return lines.join(' ')
}

/**
 * ★ 主入口: 把【画面无人】镜的 subject_definitions 段换掉; 其余情况逐字不动。
 *
 * @returns changed=false ⇒ 一律不改（有人物镜 / 没有该段 / 画面有人但事实源判不出）
 */
export function rewriteSubjectDefinitions(
  prompt: string,
  facts: ShotSubjectFacts,
): SubjectDefinitionsRewrite {
  const src = String(prompt || '')
  if (!src.trim()) return { prompt: src, changed: false, reason: 'empty-prompt' }
  const header = VIDEO_SECTION_HEADERS.find(h => /subject_definitions/i.test(h))!
  const current = getVideoSection(src, header)
  if (current == null) return { prompt: src, changed: false, reason: 'no-subject-definitions-section' }
  // ★ 有人物出镜 ⇒ 主体声明逐字不动（AC4）
  if ((facts.onscreenCharacters || []).length > 0) {
    return { prompt: src, changed: false, reason: 'has-onscreen-character' }
  }
  const body = buildEmptyShotSubjectDefinitions(facts)
  if (!body.trim()) return { prompt: src, changed: false, reason: 'nothing-to-say' }
  const next = replaceVideoSection(src, header, body)
  if (next === src) return { prompt: src, changed: false, reason: 'unchanged' }
  return { prompt: next, changed: true, reason: 'empty-shot-subject-definitions-rewritten' }
}
