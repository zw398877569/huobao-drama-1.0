/**
 * ★ msg-20261213-007 —— 分镜里【不写角色名的可见身影指代】的机械判定 (纯函数 · 零 import · 零 DB · 零网络 · 零 LLM)
 *
 * 【为什么需要】(PM 单 msg-20261213-007; 生产库只读证据)
 *   ep41 镜5: description『王生从灰砖墙根探出半个身子…盯住【前方背影】…』,
 *            image_prompt_plot_state『王生握着折扇离开墙根，压低脚步跟在【女子】身后』
 *            ⇒ 全篇没有『画皮女』三个字 ⇒ storyboard_characters 只有 {95 王生}
 *            ⇒ 她的形象图没挂 (首帧 refs 里没有她)、视频 subject_definitions 里也没有她。
 *   镜14 同类 (『窗上不自然的女子剪影』) ⇒ 同一集至少 2 镜漏绑。
 *   ★ 现行 step2 的 link plan (msg-20261208-035) 只在【模型声明过 id】或【permanent 外貌项能归属到他】时自动补
 *     ⇒ 指代类描述两边都不占 ⇒ 漏绑 ⇒ 这里补上【第三类证据】: 画面里的可见身影指代。
 *
 * 【口径】(口径与实现由 DEV 复核后定 —— PM 单未写根因与修法)
 *   ① 只有声音形态的角色 (画外音/旁白/只有声音) 仍然【不算可见】(msg-20261208-033 AC4 不变)
 *      ⇒ 本模块只判【可见身影指代】, 不把画外音角色拉回表里。
 *   ② 只有【性别化】强证据 (女子/女人/男子/男人) 且【候选唯一】时才自动补绑;
 *      无性别强证据 (背影/剪影/轮廓/身影/人影) 一律【只报不绑】——
 *      因为它们指不出是哪个角色, 猜错就是凭空多一个人 (035 的教训: 宁可不补, 不可凭空加人)。
 *   ③ 代词 (他/她) 是弱证据 ⇒ 只报不绑 (可能指已绑定的角色)。
 *   ④ 两类【假身影】必须排除, 否则会凭空加人:
 *      · 载体投影 (剪影/轮廓【映在/贴在】纸|窗|幕|…) ⇒ 是投影/剪纸, 不是实体人物;
 *      · 空镜标记 (本镜无人物 / 过渡空景 / …) ⇒ 画面里本来就没有人。
 *   ⑤ 否定语境 (没有出现女子 / 看不见人影 / 不存在身影) ⇒ 不判 ⇒ 宁可漏报也不误报。
 *   ⑥ AC4 零回归: 既有【正确】的绑定一个都不许变 ⇒ 自动补绑必须是"证据充分 + 候选唯一"。
 */
export type PresenceGender = 'female' | 'male'

export interface PresencePattern {
  kind: string
  re: RegExp
  gender?: PresenceGender
}

/** 性别化强证据 —— 能指认"是男的还是女的" ⇒ 候选唯一时可自动补绑 */
export const GENDERED_PRESENCE_PATTERNS: PresencePattern[] = [
  { kind: '女子', re: /(?:女子|女人)/g, gender: 'female' },
  { kind: '男子', re: /(?:男子|男人)/g, gender: 'male' },
]

/** 无性别强证据 —— 只能证明"画面里有个身影", 指不出是谁 ⇒ 只报不绑 */
export const UNGENDERED_PRESENCE_PATTERNS: PresencePattern[] = [
  { kind: '背影', re: /背影/g },
  { kind: '剪影', re: /剪影/g },
  { kind: '轮廓', re: /轮廓/g },
  { kind: '身影', re: /(?:身影|人影)/g },
]

/** 弱证据 (代词) —— 可能指已绑定的角色 ⇒ 只报不绑 */
export const PRONOUN_PRESENCE_PATTERNS: PresencePattern[] = [
  { kind: '代词他', re: /(?<![其])(他)(?![们])/g, gender: 'male' },
  { kind: '代词她', re: /(?<![其])(她)(?![们])/g, gender: 'female' },
]

/** 载体投影动词 —— 剪影/轮廓【映在/贴在】某载体上 ⇒ 是投影, 不是画面里的人 */
const PROJECTION_VERB = /(?:映|投|贴|描|印|勾|刻|反射|照)/
/** 载体名词 —— 纸/窗/幕/布/屏/玻璃/墙/地/帘… */
const CARRIER_NOUN = /(?:纸|窗|幕|布|屏|玻璃|墙|地|水面|帘|纱|柱|壁)/
/** 排除式表述: 『除X外没有可见人物』⇒ 画面里【有】人 (只是点名了谁), 不是空镜 */
const EXCLUSION_FORM = /除[^。；;、]{0,12}外[^。；;、]{0,6}没有[^。；;、]{0,4}人物/
/** 空镜标记 —— 画面里本来就没有人 */
const EMPTY_SHOT_MARKERS = [
  /本镜[^。；;、]{0,4}无人物/,
  /本镜[^。；;、]{0,4}无人/,
  /该镜[^。；;、]{0,4}无人物/,
  /画面[^。；;、]{0,6}没有[^。；;、]{0,4}(?:人物|人影|身影|角色)/,
  /全画幅无人/,
  /过渡空景/,
  /空镜/,
  /没有(?:任何)?(?:人物|人影|身影)/,
]
/**
 * 否定语境 —— 否定词后紧跟指代短语 ⇒ 该指代不算"画面里有可见身影"。
 * ★ 长度门槛: 否定词与指代之间最多隔 2 个字 ⇒「不自然的女子」不算否定 (3 个字)。
 */
const NEGATION_BEFORE = /[不没无未勿别](?:没有|任何|看见|看到|见到|出现|存在|露出|现身|入画|是|会|得|有)?[^。；;、]{0,2}$/

/** 从角色档案文本里取性别 (档案形如 `gender: 女 | age: …`) */
export function extractCharacterGender(archiveText: string | null | undefined): PresenceGender | null {
  const s = String(archiveText || '')
  const m = s.match(/gender\s*[:：]\s*([^|｜,，;；\n]+)/i)
  if (!m) return null
  const v = m[1]
  if (/女|female/i.test(v)) return 'female'
  if (/男|male/i.test(v)) return 'male'
  return null
}

export interface PresenceHit {
  kind: string
  phrase: string
  strong: boolean
  gender?: PresenceGender
  /** 该命中所在的【小句】文本 (载体投影判定用) */
  clause: string
}

export interface UnnamedPresenceResult {
  /** 命中的全部可见身影指代 (含弱证据) */
  hits: PresenceHit[]
  /** 强证据 + 候选唯一 ⇒ 可自动补绑的角色 id */
  bindableId: number | null
  /** 证据够但候选不唯一 ⇒ 需人工确认 (交人工, 与 035 的 needReview 同口径) */
  needReview: PresenceHit[]
  /** 弱证据 (代词) —— 只报告, 不建议任何绑定 */
  weakOnly: PresenceHit[]
  /** 被载体投影判据排除的命中 (报告用, 不进 needReview) */
  projected: PresenceHit[]
  /** 本镜是否命中空镜标记 */
  emptyShot: boolean
}

/** 按句读切句 (载体投影判定必须在同一小句内) */
function splitClauses(text: string): string[] {
  return String(text || '').split(/[。；;、\n！？!？]+/).map((s) => s.trim()).filter(Boolean)
}

/** 该小句是否是【载体投影】(剪影/轮廓 映在/贴在 纸|窗…上) */
function isCarrierProjection(clause: string): boolean {
  if (!clause) return false
  return PROJECTION_VERB.test(clause) && CARRIER_NOUN.test(clause)
}

/** 该小句是否是【空镜】(本镜无人物 / 过渡空景 / …) */
function isEmptyShotClause(clause: string): boolean {
  if (!clause) return false
  if (EXCLUSION_FORM.test(clause)) return false
  return EMPTY_SHOT_MARKERS.some((re) => re.test(clause))
}

/** 命中位置前面的文字 (同小句内) 是否构成否定语境 */
function isNegated(clause: string, index: number): boolean {
  const before = clause.slice(Math.max(0, index - 10), index)
  return NEGATION_BEFORE.test(before)
}

/**
 * 判定本镜里【有可见身影指代、但该角色没被绑定】。
 * @param boundCharacters 本镜已绑定的角色 (用于排除已绑角色的指代)
 * @param candidates      本集候选角色 [{ id, name, gender?, archiveText? }] (gender 缺省时用档案文本解析)
 */
export function detectUnnamedVisiblePresence(opts: {
  description?: string | null | undefined
  action?: string | null | undefined
  imagePrompt?: string | null | undefined
  boundCharacters?: Array<{ id: number; name?: string | null; gender?: PresenceGender | null; archiveText?: string | null }>
  candidates?: Array<{ id: number; name?: string | null; gender?: PresenceGender | null; archiveText?: string | null }>
}): UnnamedPresenceResult {
  const text = `${opts?.description || ''}\n${opts?.action || ''}\n${opts?.imagePrompt || ''}`
  const clauses = splitClauses(text)
  const boundIds = new Set((opts?.boundCharacters || []).map((c) => Number(c.id)))
  const boundNames = (opts?.boundCharacters || []).map((c) => String(c?.name || '').trim()).filter(Boolean)
  const emptyShot = clauses.some((c) => isEmptyShotClause(c))
  const hits: PresenceHit[] = []

  const collect = (patterns: PresencePattern[], strong: boolean) => {
    for (const p of patterns) {
      const re = new RegExp(p.re.source, p.re.flags.includes('g') ? p.re.flags : `${p.re.flags}g`)
      let m: RegExpExecArray | null
      while ((m = re.exec(text)) !== null) {
        const phrase = m[0]
        const clause = clauses.find((c) => c.includes(phrase)) || ''
        const localIdx = clause.indexOf(phrase)
        if (isNegated(clause, localIdx)) {
          if (m.index === re.lastIndex) re.lastIndex++
          continue
        }
        // 已绑定角色的名字出现在同一处 ⇒ 那是他在说话/被提及, 不是无名身影
        const ctxAround = text.slice(Math.max(0, m.index - 12), m.index)
        if (boundNames.some((n) => ctxAround.includes(n))) {
          if (m.index === re.lastIndex) re.lastIndex++
          continue
        }
        hits.push({ kind: p.kind, phrase, strong, gender: p.gender, clause })
        if (m.index === re.lastIndex) re.lastIndex++
      }
    }
  }
  collect(GENDERED_PRESENCE_PATTERNS, true)
  collect(UNGENDERED_PRESENCE_PATTERNS, true)
  collect(PRONOUN_PRESENCE_PATTERNS, false)

  const strong = hits.filter((h) => h.strong)
  const weakOnly = hits.filter((h) => !h.strong)
  const projected = strong.filter((h) => isCarrierProjection(h.clause))
  const projectedKeys = new Set(projected.map((h) => `${h.kind}|${h.clause}|${h.phrase}`))

  const genderOf = (c: { gender?: PresenceGender | null; archiveText?: string | null }) =>
    c.gender || extractCharacterGender(c.archiveText)
  const boundGenderPool = (g: PresenceGender) => (opts?.boundCharacters || [])
    .filter((c) => genderOf(c) === g)
  const candidates = (opts?.candidates || []).filter((c) => !boundIds.has(Number(c.id)))

  let bindableId: number | null = null
  const needReview: PresenceHit[] = []
  for (const hit of strong) {
    // 该性别的角色【已经绑在本镜】⇒ 这个指代已解释 (是他/她) ⇒ 不报、不绑
    if (hit.gender && boundGenderPool(hit.gender).length > 0) continue
    // 载体投影 ⇒ 是投影不是人 ⇒ 不报
    if (projectedKeys.has(`${hit.kind}|${hit.clause}|${hit.phrase}`)) continue
    // 空镜标记 ⇒ 画面里本来就没有人 ⇒ 不报
    if (emptyShot) continue
    // 无性别强证据 ⇒ 指不出是谁 ⇒ 只报不绑
    if (!hit.gender) { needReview.push(hit); continue }
    const pool = candidates.filter((c) => genderOf(c) === hit.gender)
    if (pool.length === 1) {
      if (bindableId === null) bindableId = Number(pool[0].id)
      else if (bindableId !== Number(pool[0].id)) bindableId = null
    } else {
      needReview.push(hit)
    }
  }
  return { hits, bindableId, needReview, weakOnly, projected, emptyShot }
}

export interface UnboundPresenceReport {
  /** 镜号 */
  shotNumber: number
  /** ★ 这一镜是否【需要处理】: 可自动补绑 (bindableId) 或需人工确认 (needReview 非空) */
  /**   false = 指代已被『已绑定角色解释 / 载体投影 / 空镜标记』消化 ⇒ 不用管 */
  pending: boolean
  /** 建议补绑的角色 id (候选唯一时) */
  bindableId: number | null
  /** 命中镜已绑的角色 id 列表 */
  boundIds: number[]
  /** 建议补绑的角色名 */
  bindableName?: string | null
  /** 证据不足、需人工确认的指代 */
  needReview: PresenceHit[]
  /** 弱证据 (代词) */
  weakOnly: PresenceHit[]
  /** 全部强证据命中 */
  strongHits: PresenceHit[]
}

/**
 * 批量扫描: 对整集/存量剧集判定『描述里有可见身影指代但该角色未绑定』, 并列出命中镜号。
 * ★ AC5: 离线断言 / CI 用 (纯函数 · 零 token · 零网络)。
 */
export function scanShotsForUnboundPresence(
  shots: Array<{
    shotNumber: number
    description?: string | null | undefined
    action?: string | null | undefined
    imagePrompt?: string | null | undefined
    boundIds?: number[] | null | undefined
  }>,
  characters: Array<{
    id: number
    name?: string | null | undefined
    gender?: PresenceGender | null | undefined
    archiveText?: string | null | undefined
  }>,
): UnboundPresenceReport[] {
  const reports: UnboundPresenceReport[] = []
  for (const s of shots || []) {
    const boundIds = (s.boundIds || []).map(Number).filter(Boolean)
    const boundCharacters = characters
      .filter((c) => boundIds.includes(Number(c.id)))
      .map((c) => ({ id: c.id, name: c.name, gender: c.gender, archiveText: c.archiveText }))
    const r = detectUnnamedVisiblePresence({
      description: s.description,
      action: s.action,
      imagePrompt: s.imagePrompt,
      boundCharacters,
      candidates: characters.map((c) => ({ id: c.id, name: c.name, gender: c.gender, archiveText: c.archiveText })),
    })
    const strongHits = r.hits.filter((h) => h.strong)
    if (!strongHits.length && !r.weakOnly.length) continue
    reports.push({
      shotNumber: Number(s.shotNumber),
      pending: r.bindableId !== null || r.needReview.length > 0,
      bindableId: r.bindableId,
      boundIds,
      bindableName: r.bindableId ? characters.find((c) => Number(c.id) === r.bindableId)?.name ?? null : null,
      needReview: r.needReview,
      weakOnly: r.weakOnly,
      strongHits,
    })
  }
  return reports
}
