/**
 * ★ msg-20261211-006 —— 文本口径钉死（单一事实源）
 *
 * 【为什么】(PM 单 msg-20261211-006; 证据 handoff/提示词拆解优化清单-20261211.md §②-7/§②-9/§②-10/§②-11)
 *   ① 同一地点 5 种英文写法并存（south city 23 次 / city south 3 / Chengdu south 2 / Chengnan lane 2 / southern town 1）
 *      ⇒ 模型每次自己脑补空间, 跨镜穿帮。
 *   ② 青色译法不统一（镜28 同时出现 cyan 与 jade/emerald/teal）⇒ 角色的标志色在镜间漂。
 *   ③ ★ 连续性指令【分类与措辞不匹配】: 标了 space 的镜3/7/14 根本没写 B 类,
 *      没标过渡的镜11/17 却写了 B 类 ⇒ 同类镜的措辞互相打架（DeepSeek 说的『A/B 混写』实测 0 镜, 真问题是这个）。
 *   ④ 最长 prompt 2514 字符（镜30 尾帧）; 镜1 的 close-up/eye-level/slow push-in 出现 10 处（正文与末尾重复）。
 *
 * 【用户 2026-12-11 拍板 D6+D7+P2】
 *   ① 地名只有一种写法: 城南巷子 = `Chengnan lane`, 旧屋 = `old house`;
 *   ② 中文『青/翠』一律译 `emerald`, 不产生 `cyan`;
 *   ③ 连续性指令按 transition_kind 二选一: space 镜只写 B 类（不继承背景与光线）;
 *      连续镜只写 A 类（承接空间/机位/光线/人物位置）; 独立镜不写跨镜指令;
 *   ④ 单镜 prompt 不重复角色全要素与景别描述, 且有长度上限（超限先删【角色全要素复述】, 不截断硬约束）。
 *
 * ★ 零 import 纯函数 ⇒ 可离线断言; 不连库、不发请求、不扣费。
 */

/** ① 地名 token（城南巷子 / 旧屋） */
export const PLACE_TOKEN_ALLEY = 'Chengnan lane'
export const PLACE_TOKEN_OLD_HOUSE = 'old house'

export interface PlaceTokenRule {
  term: string
  replacement: string
  note?: string
}

/** 同一地点的多种写法 ⇒ 钉死成一个 token */
export const PLACE_TOKEN_RULES: PlaceTokenRule[] = [
  { term: 'south city', replacement: PLACE_TOKEN_ALLEY, note: '城南 → Chengnan lane' },
  { term: 'city south', replacement: PLACE_TOKEN_ALLEY, note: '城南 → Chengnan lane' },
  { term: 'Chengdu south', replacement: PLACE_TOKEN_ALLEY, note: '城南 → Chengnan lane' },
  { term: 'southern town', replacement: PLACE_TOKEN_ALLEY, note: '南城 → Chengnan lane' },
  { term: 'south of the city', replacement: PLACE_TOKEN_ALLEY, note: '城南 → Chengnan lane' },
]

/* ★ msg-20261211-006 (QA 追加项⑥): 城南/南城 的【语义级】判定 ——
   词表只覆盖了 5 种写法, 生产里还有 'southern city' 等同义写法 ⇒ 同一集里
   'Chengnan lane' 与 'southern city' 并存 ⇒ 同一地点出现第 6 种 token。 */
export interface PlaceTokenSemanticRule {
  id: string
  pattern: RegExp
  replacement: string
  note?: string
}

export const PLACE_SEMANTIC_RULES: PlaceTokenSemanticRule[] = [
  {
    id: 'south-of-city-phrase',
    pattern: /\b(?:southern|south)\s+(?:of|side\s+of|part\s+of|quarter\s+of|district\s+of|section\s+of)\s+(?:the\s+)?(?:city|town)\b/gi,
    replacement: PLACE_TOKEN_ALLEY,
    note: '城南（southern part of the city / south side of the city）→ Chengnan lane',
  },
  {
    id: 'city-with-south',
    pattern: /\b(?:city|town)(?:'s|s')?\s+southern?\b/gi,
    replacement: PLACE_TOKEN_ALLEY,
    note: "城南（city south / city's south）→ Chengnan lane",
  },
  {
    id: 'proper-noun-south',
    pattern: /\b(?:Chengdu|Chengdong|Cheng'n?an)\s+southern?\b/gi,
    replacement: PLACE_TOKEN_ALLEY,
    note: '城南（Chengdu south）→ Chengnan lane',
  },
  {
    id: 'southern-city-noun',
    pattern: /\b(?:southern|south)\s+(?:city|town|district|quarter|section|area|zone|outskirts|side|part)\b/gi,
    replacement: PLACE_TOKEN_ALLEY,
    note: '城南（southern city / southern town / south district …）→ Chengnan lane',
  },
]

/** 按正则替换（保留首字母大写习惯 + 命中计数） */
function replaceByPatternCI(
  text: string,
  pattern: RegExp,
  replacement: string,
): { text: string; count: number } {
  const flags = pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g'
  const re = new RegExp(pattern.source, flags)
  let count = 0
  const out = text.replace(re, (m) => {
    count++
    return /^[A-Z]/.test(m) ? replacement.charAt(0).toUpperCase() + replacement.slice(1) : replacement
  })
  return { text: out, count }
}

/** ② 青色：中文『青/翠』对应的英文必须只有一个 */
export const JADE_COLOR_TOKEN = 'emerald'
export const JADE_COLOR_SOURCE_PATTERN = /[青翠]/
/** 会被误译成 cyan 的英文写法（只在中文源确实有『青/翠』时才替换 ⇒ 与青无关的英文语境不受影响） */
export const CYAN_MISTRANSCRIPTIONS = ['cyan', 'cyan-blue', 'bluish-green', 'jade-blue']

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function replaceAllCI(text: string, term: string, replacement: string): { text: string; count: number } {
  const re = new RegExp(`\\b${escapeRe(term)}\\b`, 'gi')
  let count = 0
  const out = text.replace(re, (m) => {
    count++
    return /^[A-Z]/.test(m) ? replacement.charAt(0).toUpperCase() + replacement.slice(1) : replacement
  })
  return { text: out, count }
}

/**
 * ① 地名 token 归一。
 * @returns text + 命中明细（可查）
 */
export function normalizePlaceTokens(text: string): { text: string; applied: Array<{ term: string; replacement: string; count: number }> } {
  let out = String(text || '')
  const applied: Array<{ term: string; replacement: string; count: number }> = []
  for (const rule of PLACE_TOKEN_RULES) {
    const r = replaceAllCI(out, rule.term, rule.replacement)
    if (r.count) {
      applied.push({ term: rule.term, replacement: rule.replacement, count: r.count })
      out = r.text
    }
  }
  // ★ msg-20261211-006 (QA 追加项⑥): 词表之外的同义写法按【语义】命中
  //   （'southern city' 这类写法不补词表也能归一 ⇒ 同一地点只留一个 token）
  for (const rule of PLACE_SEMANTIC_RULES) {
    const r = replaceByPatternCI(out, rule.pattern, rule.replacement)
    if (r.count) {
      applied.push({ term: rule.id, replacement: rule.replacement, count: r.count })
      out = r.text
    }
  }
  return { text: out, applied }
}

/**
 * ② 青色译法归一：中文源里有『青/翠』时, 英文里的 cyan 系写法一律换成 emerald。
 * ★ 中文源没有『青/翠』⇒ 一个字都不改（与青无关的英文语境不受影响）。
 */
export function normalizeJadeColorToken(
  text: string,
  opts: { chineseSource?: string | null } = {},
): { text: string; applied: Array<{ term: string; replacement: string; count: number }> } {
  const src = String(opts.chineseSource || '')
  let out = String(text || '')
  const applied: Array<{ term: string; replacement: string; count: number }> = []
  if (!JADE_COLOR_SOURCE_PATTERN.test(src)) return { text: out, applied }
  for (const term of CYAN_MISTRANSCRIPTIONS) {
    const r = replaceAllCI(out, term, JADE_COLOR_TOKEN)
    if (r.count) {
      applied.push({ term, replacement: JADE_COLOR_TOKEN, count: r.count })
      out = r.text
    }
  }
  return { text: out, applied }
}

/* ③ 连续性指令的两类措辞（单一事实源） */
export const CONTINUITY_CLASS_A_MARKERS = [
  'same space',
  'same camera height',
  'same light direction',
  'maintain the same space',
  'keep the same space',
  'same framing and lighting',
]
export const CONTINUITY_CLASS_B_MARKERS = [
  'do not carry over',
  'do not inherit',
  'do not copy',
  'without carrying over',
  'without inheriting',
  // ★ msg-20261211-006 (QA 追加项 ②): 生产真实写法（ep40 实测 9 条命中真实措辞, 但只有 1 条命中旧标记）
  'without copying',
  'without repeating',
  'without duplicating',
  'do not repeat',
  'do not duplicate',
]

/* ★ msg-20261211-006 (QA 追加项⑤): B 类【语义命中】——
   登记词表只认了 11 种写法, 生产真实 prompt 里还有 'avoiding a repeat' / 'not repeated' /
   'not copied directly' / 'no inherited' 这类同义写法 ⇒ 连续镜里 A 类(承接上一镜) 与
   B 类(不承接上一镜) 同句并存、自相矛盾 ⇒ 判定从『词表命中』扩到【语义命中】。 */
export const CONTINUITY_B_STRONG_ANCHORS = [
  'carry over', 'carried over', 'carryover',
  'inherit', 'inherited', 'inheriting',
]
export const CONTINUITY_B_WEAK_ANCHORS = [
  'copy', 'copied', 'copies', 'copying',
  'repeat', 'repeated', 'repeats', 'repeating', 'repetition',
  'duplicate', 'duplicated', 'duplicates', 'duplicating',
]
/** 否定线索: 锚点带上它才是【不承接上一镜】的语义（只认锚点会把 'no duplicate characters' 误删） */
const B_NEGATION_CUE_RE = /(?:do not|does not|did not|don't|doesn't|cannot|can't|not|never|without|avoid|avoiding|omit|omitting|drop|dropping|exclude|excluding|free of|free from|rather than|instead of|no longer|no)(?![a-z])/gi
/** 跨镜指代: 证明这段话讲的是【上一镜】而不是本镜内容 */
const CONTINUITY_REFERENT_RE = /(?:previous|preceding|last|prior|earlier|former)\s+(?:shot|frame|scene|image|take|setup)|image\s*1\b|shot\s*1\b|continuity|continues\s+from|previous skipped/i
/** 宾语是内容对象(角色/道具/图案…)时属【内容约束】(如 no duplicate characters) ⇒ 不是跨镜指令, 不删 */
const B_CONTENT_SCOPE_RE = /\b(?:dupe|dupes|duped|duplicat(?:e|es|ed|ing)|repe(?:at|ats|ated|ating|ition)|cop(?:y|ies|ied|ying))\s+(?:\w+\s+){0,3}(?:character|characters|person|persons|people|prop|props|object|objects|element|elements|pattern|patterns|logo|logos|watermark|text|caption|label|item|items|figure|figures|face|faces)\b/i
/** 跨镜指代的邻域窗口(子句数)——B 类弱锚点必须落在【讲上一镜】的上下文里 */
const CONTINUITY_REFERENT_WINDOW = 5

export type ContinuityKind = 'space' | 'character_entry' | 'continuous' | 'standalone'

/**
 * ③ 连续性指令按 transition_kind 二选一。
 *   space          ⇒ 只留 B 类（不继承背景与光线）⇒ 删掉 A 类措辞
 *   continuous     ⇒ 只留 A 类（承接空间/机位/光线/人物位置）⇒ 删掉 B 类措辞
 *   character_entry / standalone ⇒ 不写跨镜指令 ⇒ 两类都删
 */
export function applyContinuitySingleSource(
  text: string,
  opts: { transitionKind?: string | null } = {},
): { text: string; removed: string[] } {
  let out = String(text || '')
  const removed: string[] = []
  const kind = String(opts?.transitionKind || '').trim()
  const drop = (markers: string[]) => {
    for (const marker of markers) {
      // ★ msg-20261211-006 (QA 追加项 ③): 【只删含该标记的子句】, 不删整句 ——
      //   同一句里 A/B 两类措辞并存时, 删一类不许连带删另一类。
      const re = new RegExp(`[^,.;]*\\b${escapeRe(marker)}\\b[^,.;]*`, 'gi')
      out = out.replace(re, (m) => {
        removed.push(m.trim())
        return ''
      })
    }
  }
  if (kind === 'space') {
    drop(CONTINUITY_CLASS_A_MARKERS)
  } else if (kind === 'character_entry' || kind === 'standalone') {
    drop(CONTINUITY_CLASS_A_MARKERS)
    drop(CONTINUITY_CLASS_B_MARKERS)
    // ★ msg-20261211-006 (QA 追加项⑤): 语义命中的 B 类也要删（登记词表没覆盖的同义写法）
    out = dropSemanticContinuityB(out, removed)
  } else {
    // 连续镜（transition_kind 为空）⇒ 只留 A 类
    drop(CONTINUITY_CLASS_B_MARKERS)
    // ★ msg-20261211-006 (QA 追加项⑤): B 类判定扩到【语义命中】——
    //   'avoiding a repeat' / 'not repeated' / 'not copied directly' / 'no inherited' 这类同义写法
    //   也表示【不承接上一镜】, 连续镜里必须零残留（否则 A/B 两类指令并存、自相矛盾）。
    out = dropSemanticContinuityB(out, removed)
  }
  // ★ 子句删除后可能留下连续逗号（', ,'）⇒ 收拢成单个逗号, 不动其它字符
  out = out.replace(/,\s*,+/g, ',')
  return { text: out, removed }
}

/* ★ msg-20261211-006 (QA 追加项⑤): B 类语义删除 —— 判定 = 否定线索 + 跨镜动作锚点 */
type ContinuityClause = { content: string; delim: string }

function splitContinuityClauses(text: string): ContinuityClause[] {
  const out: ContinuityClause[] = []
  let cur = ''
  for (const ch of text) {
    cur += ch
    if (ch === ',' || ch === ';' || ch === '.') {
      out.push({ content: cur.slice(0, -1), delim: ch })
      cur = ''
    }
  }
  if (cur) out.push({ content: cur, delim: '' })
  return out
}

/** 锚点之前最近的否定线索（没有 ⇒ 不是 B 类语义） */
function findNegationCue(clause: string, beforeIndex: number): number {
  B_NEGATION_CUE_RE.lastIndex = 0
  let best = -1
  let m: RegExpExecArray | null
  while ((m = B_NEGATION_CUE_RE.exec(clause))) {
    if (m.index > beforeIndex) break
    best = m.index
  }
  return best
}

/** 锚点命中（整词边界） */
function findContinuityAnchors(clause: string): Array<{ index: number; len: number; strong: boolean }> {
  const lower = clause.toLowerCase()
  const hits: Array<{ index: number; len: number; strong: boolean }> = []
  const collect = (anchors: string[], strong: boolean) => {
    for (const a of anchors) {
      let idx = lower.indexOf(a)
      while (idx >= 0) {
        const prev = idx > 0 ? lower[idx - 1] : ' '
        const next = lower[idx + a.length] ?? ' '
        if (!/[\w]/.test(prev) && !/[\w]/.test(next)) {
          hits.push({ index: idx, len: a.length, strong })
        }
        idx = lower.indexOf(a, idx + 1)
      }
    }
  }
  collect(CONTINUITY_B_STRONG_ANCHORS, true)
  collect(CONTINUITY_B_WEAK_ANCHORS, false)
  hits.sort((x, y) => x.index - y.index || y.len - x.len)
  return hits
}

/** 紧邻否定线索的连接词（while / with / and …）—— 从它开始删, 保留前半句的信息 */
function findBindingConnective(before: string): number {
  const re = /\b(?:with|without|while|and|or|plus|nor|but|rather than|instead of|to)\b/gi
  let best = -1
  let m: RegExpExecArray | null
  while ((m = re.exec(before))) {
    if (/^\s*$/.test(before.slice(m.index + m[0].length))) best = m.index
  }
  return best
}

/**
 * 删掉【不承接上一镜】的语义（B 类）。
 *   · 强锚点（carry over / inherit）: 否定线索 + 锚点 ⇒ 直接删
 *   · 弱锚点（copy / repeat / duplicate）: 还要有【跨镜指代】在邻域里, 且宾语不是内容对象
 *   · 删除粒度 = 子句: 前半句有信息（'different spatial setting from the previous shot'）就只删后半句
 */
function dropSemanticContinuityB(text: string, removed: string[]): string {
  const clauses = splitContinuityClauses(text)
  if (!clauses.length) return text
  const referent = clauses.map(c => CONTINUITY_REFERENT_RE.test(c.content))
  for (let i = 0; i < clauses.length; i++) {
    const content = clauses[i].content
    if (!content.trim()) continue
    const hits = findContinuityAnchors(content)
    if (!hits.length) continue
    const contentScoped = B_CONTENT_SCOPE_RE.test(content)
    const nearReferent = referent
      .slice(Math.max(0, i - CONTINUITY_REFERENT_WINDOW), i + CONTINUITY_REFERENT_WINDOW + 1)
      .some(Boolean)
    let removalStart = -1
    for (const h of hits) {
      const cue = findNegationCue(content, h.index)
      if (cue < 0) continue
      if (!h.strong) {
        if (contentScoped) continue
        if (!nearReferent) continue
      }
      const connective = findBindingConnective(content.slice(0, cue))
      removalStart = connective >= 0 ? connective : 0
      break
    }
    if (removalStart < 0) continue
    const cut = content.slice(removalStart).trim()
    if (cut) removed.push(cut)
    let keep = content.slice(0, removalStart).replace(/\s*\b(?:and|with|while|or|plus|nor|but|to)\s*$/i, '')
    clauses[i] = { content: keep, delim: clauses[i].delim }
  }
  return clauses.map(c => c.content + c.delim).join('')
}
/* ④ 长度上限 */
export const DEFAULT_PROMPT_LENGTH_LIMIT = 2200

/** 正文中【重复的景别措辞】—— 同一句只保留一处 */
export const FRAMING_PHRASES = ['close-up', 'close up', 'eye-level', 'eye level', 'slow push-in', 'slow push in', 'medium shot', 'wide shot', 'extreme close-up']

/**
 * ④ 正文里重复的景别措辞只保留一处（第一处保留）。
 */
export function dedupeFramingPhrases(text: string): { text: string; removed: string[] } {
  let out = String(text || '')
  const removed: string[] = []
  const seen = new Set<string>()
  for (const phrase of FRAMING_PHRASES) {
    const re = new RegExp(`\\b${escapeRe(phrase)}\\b`, 'gi')
    out = out.replace(re, (m) => {
      // ★ key 归一: 'eye level' 与 'eye-level' 是同一处措辞 ⇒ 只留一处
      const key = m.toLowerCase().replace(/[-_ ]/g, '')
      if (!seen.has(key)) { seen.add(key); return m }
      removed.push(m)
      return ''
    })
  }
  return { text: out, removed }
}

/**
 * ④ 长度上限：超限时【优先删角色全要素复述】，且绝不截断受保护段（画风 token / 硬约束段）。
 * @param protectedSections 受保护的整段文本（命中则原样保留）
 */
export function enforcePromptLength(
  text: string,
  opts: { limit?: number; protectedSections?: string[] } = {},
): { text: string; removed: string[]; overLimit: boolean } {
  const limit = opts.limit ?? DEFAULT_PROMPT_LENGTH_LIMIT
  const src = String(text || '')
  const removed: string[] = []
  if (src.length <= limit) return { text: src, removed, overLimit: false }
  const protectedList = (opts.protectedSections || []).map(s => String(s || '').trim()).filter(Boolean)

  // ① 先删【角色全要素复述】（"keep facial features, hairstyles, … consistent with the character references" 这类）
  let out = src
  const fullRepeat = /[^.;]*\b(keep|maintain|preserve)\b[^.;]*\b(facial features|face|hairstyles?|body shapes?|clothing)\b[^.;]*[^.;]*/gi
  out = out.replace(fullRepeat, (m) => { removed.push(m.trim()); return '' })
  if (out.length <= limit) return { text: out, removed, overLimit: false }

  // ② 还超 ⇒ 【不做截断、不做句子级删除】★ 关键约束（画风段 / 硬约束段）绝不能被拦腰砍断。
  //   AC4 只要求: 超限时优先删【角色全要素复述】, 且画风段与硬约束段必须还在 ⇒ 超出的部分只报不改。
  void protectedList
  return { text: out, removed, overLimit: out.length > limit }
}
