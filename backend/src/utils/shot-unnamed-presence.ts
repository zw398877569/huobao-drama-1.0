/**
 * ★ msg-20261213-006/007 —— 分镜里【不写角色名的可见身影指代】的机械判定 (纯函数 · 零 import)
 *
 * 【为什么需要】(PM 单 msg-20261213-007; 生产库只读证据)
 *   ep41 镜5: description『王生从灰砖墙根探出半个身子…盯住【前方背影】…』,
 *            image_prompt『王生握着折扇离开墙根，压低脚步跟在【女子】身后』
 *            ⇒ 全篇没有『画皮女』三个字 ⇒ storyboard_characters 只有 {95 王生}
 *            ⇒ 她的形象图没挂（首帧 refs 里没有她）、视频 subject_definitions 里也没有她。
 *   镜14 同类（窗上『女子剪影』）⇒ 同一集至少 2 镜漏绑。
 *   ★ 现行 step2 的 link plan（msg-20261208-035）只在【模型声明过 id】或【permanent 外貌项能归属到他】时自动补
 *     ⇒ 指代类描述两边都不占 ⇒ 漏绑 ⇒ 这里补上【第三类证据】: 画面里的可见身影指代。
 *
 * 【口径】
 *   · 只有声音形态的角色（画外音/旁白/只有声音）仍然【不算可见】（msg-20261208-033 AC4 不变）
 *     ⇒ 本模块只判【可见身影指代】, 不把画外音角色拉回表里。
 *   · 弱证据（代词他/她）只报告、不自动绑定（可能指已绑定角色）；强证据（背影/剪影/轮廓/人影/女子/男子…）
 *     在【候选唯一】时自动绑定, 否则只报告（交人工确认, 与 035 的 needReview 同口径）。
 *   · 否定语境（不/没/无/未 + …）不判 ⇒ 宁可漏报也不误报。
 */
export type PresenceGender = 'female' | 'male'

/** 可见身影指代 → 强/弱 + 性别提示 */
export const UNNAMED_VISIBLE_PRESENCE_PATTERNS: Array<{ kind: string; re: RegExp; strong: boolean; gender?: PresenceGender }> = [
  { kind: '背影', re: /背影/, strong: true },
  { kind: '剪影', re: /剪影/, strong: true },
  { kind: '轮廓', re: /轮廓/, strong: true },
  { kind: '人影', re: /(?:人影|身影)/, strong: true },
  { kind: '女子', re: /(?:女子|女人)/, strong: true, gender: 'female' },
  { kind: '男子', re: /(?:男子|男人)/, strong: true, gender: 'male' },
  { kind: '代词他', re: /(?<![其])(他)(?![们])/, strong: false, gender: 'male' },
  { kind: '代词她', re: /(?<![其])(她)(?![们])/, strong: false, gender: 'female' },
]

/** 否定前缀（命中则不算可见身影） */
const NEGATION_BEFORE = /(?:不|没|无|未|勿|别)(?:存在|出现|看见|见)?[^。；;]{0,4}$/

/** 从角色档案文本里取性别（档案形如 `gender: 女 | age: …`） */
export function extractCharacterGender(archiveText: string | null | undefined): PresenceGender | null {
  const s = String(archiveText || '')
  const m = s.match(/gender\s*[:：]\s*([^|｜,，;；\n]+)/i)
  if (!m) return null
  const v = m[1]
  if (/女|female/i.test(v)) return 'female'
  if (/男|male/i.test(v)) return 'male'
  return null
}

export interface UnnamedPresenceHit {
  kind: string
  phrase: string
  strong: boolean
  gender?: PresenceGender
}

export interface UnnamedPresenceResult {
  /** 命中的可见身影指代 */
  presence: UnnamedPresenceHit[]
  /** 强证据 + 候选唯一 ⇒ 可自动绑定的角色 id */
  bindableId: number | null
  /** 强证据但候选不唯一/缺失 ⇒ 需人工确认 */
  needReview: UnnamedPresenceHit[]
  /** 弱证据（代词）只报告 */
  weakOnly: UnnamedPresenceHit[]
}

/**
 * 判定本镜里【有可见身影指代、但该角色没被绑定】。
 * @param boundCharacters 本镜已绑定的角色（用于排除已绑角色的指代）
 * @param candidates      本集候选角色 [{ id, name, gender? }]（gender 缺省时用档案文本解析）
 */
export function detectUnnamedVisiblePresence(opts: {
  description?: string | null | undefined
  action?: string | null | undefined
  imagePrompt?: string | null | undefined
  boundCharacters?: Array<{ id: number; name?: string | null; gender?: PresenceGender | null ; archiveText?: string | null }>
  candidates?: Array<{ id: number; name?: string | null; gender?: PresenceGender | null; archiveText?: string | null }>
}): UnnamedPresenceResult {
  const text = `${opts?.description || ''} ${opts?.action || ''} ${opts?.imagePrompt || ''}`
  const boundIds = new Set((opts?.boundCharacters || []).map((c) => Number(c.id)))
  const boundNames = (opts?.boundCharacters || []).map((c) => String(c?.name || '').trim()).filter(Boolean)
  const presence: UnnamedPresenceHit[] = []
  for (const p of UNNAMED_VISIBLE_PRESENCE_PATTERNS) {
    const re = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : `${p.re.flags}g`)
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const phrase = m[0]
      const before = text.slice(Math.max(0, m.index - 8), m.index)
      if (NEGATION_BEFORE.test(before)) continue
      // 已绑定角色的名字出现在同一处 ⇒ 那是他在说话/被提及, 不是无名身影
      if (boundNames.some((n) => before.includes(n))) continue
      presence.push({ kind: p.kind, phrase, strong: p.strong, gender: p.gender })
      if (m.index === re.lastIndex) re.lastIndex++
    }
  }
  const strong = presence.filter((p) => p.strong)
  const weakOnly = presence.filter((p) => !p.strong)
  const candidates = (opts?.candidates || []).filter((c) => !boundIds.has(Number(c.id)))
  // 候选唯一判定：强证据带性别提示 ⇒ 该性别里未被绑定的候选必须唯一
  let bindableId: number | null = null
  const needReview: UnnamedPresenceHit[] = []
  const boundGenderPool = (g: PresenceGender) => (opts?.boundCharacters || [])
    .filter((c) => (c.gender || extractCharacterGender(c.archiveText)) === g)
  for (const hit of strong) {
    // ★ 该性别的角色【已经绑在本镜】⇒ 这个指代已解释（是他）⇒ 不报、不绑
    if (hit.gender && boundGenderPool(hit.gender).length > 0) continue
    const pool = hit.gender
      ? candidates.filter((c) => (c.gender || extractCharacterGender(c.archiveText)) === hit.gender)
      : candidates
    if (pool.length === 1) {
      if (bindableId === null) bindableId = Number(pool[0].id)
      else if (bindableId !== Number(pool[0].id)) bindableId = null
    } else {
      needReview.push(hit)
    }
  }
  // 强证据里被『已绑角色解释掉』的，不再进 needReview
  const explained = strong.filter((h) => h.gender && boundGenderPool(h.gender).length > 0)
  return { presence, bindableId, needReview: needReview.filter((h) => !explained.includes(h)), weakOnly }
}
