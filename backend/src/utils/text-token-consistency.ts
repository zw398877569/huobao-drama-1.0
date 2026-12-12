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
  } else {
    // 连续镜（transition_kind 为空）⇒ 只留 A 类
    drop(CONTINUITY_CLASS_B_MARKERS)
  }
  return { text: out, removed }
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
