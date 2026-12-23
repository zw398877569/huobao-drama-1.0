/**
 * ★ [piweb] msg-20261222-016: 构图约束 → 分镜 的【文本定位】（不依赖剧本镜号）。
 *
 * 【为什么】(2026-12-22 ep48 实跑)
 *   剧本是散文（只有 `## S1` 场景头，没有「第N镜」）⇒ 代码层原来靠 `source_shot`（=剧本第几镜）映射约束,
 *   而散文剧本里这个值只能是 null ⇒ 硬档必然阻断 400。
 *   用户说得对: **镜数是 step1 定的, 不该要求用户回剧本补「第N镜」**。
 *   ⇒ 改成【按文本定位】: 约束所在的那一段剧本（含"画面里只有他一个人"的段落）
 *     与哪个分镜的画面描述/动作最像, 就把约束落到哪个分镜。
 *
 * 【口径】
 *   · 中文按【字符 bigram】算重合度（不需要分词依赖）；英文按小写单词。
 *   · 只在"约束所在的剧本段落"与"分镜 description+action"之间比，不跨段乱配。
 *   · 重叠 ≥ minShared 才认（默认 2 个 bigram）⇒ 认不出就交给调用方降级（不瞎配）。
 */

/** 把剧本按空行切成段落（保留原顺序；去掉纯标题行/纯台词行之外的噪声由调用方决定） */
export function splitScriptParagraphs(script: string | null | undefined): string[] {
  return String(script || '')
    .split(/\n\s*\n/)
    .map(s => s.trim())
    .filter(Boolean)
}

const PUNCT_RE = /[\s，。、；：！？…—\-（）()「」『』“”"'’‘·,.;:!?/\\|]+/g

/** 取文本的匹配单元：中文 bigram + 英文小写词 */
export function textUnits(text: string | null | undefined): Set<string> {
  const raw = String(text || '').replace(PUNCT_RE, ' ').trim()
  const units = new Set<string>()
  if (!raw) return units
  for (const token of raw.split(' ')) {
    if (!token) continue
    if (/^[\x00-\x7F]+$/.test(token)) {
      if (token.length >= 2) units.add(token.toLowerCase())
      continue
    }
    for (let i = 0; i + 1 < token.length; i++) units.add(token.slice(i, i + 2))
    if (token.length === 1) units.add(token)
  }
  return units
}

export function sharedUnitCount(a: Set<string>, b: Set<string>): number {
  let n = 0
  for (const u of a) if (b.has(u)) n++
  return n
}

export interface LocateResult {
  /** 命中的分镜下标（按得分降序） */
  hits: Array<{ index: number; score: number }>
  /** 命中的剧本段落（方便日志/复盘） */
  paragraph: string | null
}

/**
 * 把一条约束句定位到分镜：先找【包含该约束的剧本段落】，再用段落文本与各分镜描述算重合度。
 * @param shots 分镜（description / action 会被拿来比）
 * @param opts.minShared 最少重合 bigram 数（默认 2，宁可不配也不瞎配）
 * @param opts.maxHits 最多返回几个落点（默认 3；only_one_person 这类通常 1 个）
 */
export function locateConstraintShots(opts: {
  script: string | null | undefined
  constraintText: string
  shots: Array<{ description?: string | null; action?: string | null }>
  minShared?: number
  maxHits?: number
}): LocateResult {
  const minShared = opts.minShared ?? 2
  const maxHits = opts.maxHits ?? 3
  const paragraphs = splitScriptParagraphs(opts.script)
  const target = String(opts.constraintText || '').trim()
  if (!paragraphs.length || !target) return { hits: [], paragraph: null }

  // ① 约束所在段落 = 【逐字包含约束原文】的那一段。
  //   ★ 不做"最相似段落"猜测: 约束句本身就是从剧本里正则抽出来的（必然逐字存在）,
  //     一旦找不到说明这条约束不是本剧本原文 ⇒ 宁可不配（交给上层降级），绝不瞎落到别的段落。
  const paragraph: string | null = paragraphs.find(p => p.includes(target)) || null
  if (!paragraph) return { hits: [], paragraph: null }

  // ② 段落 vs 每个分镜（description + action）
  const pUnits = textUnits(paragraph)
  const scored = (opts.shots || []).map((s, index) => ({
    index,
    score: sharedUnitCount(pUnits, textUnits(`${s?.description || ''} ${s?.action || ''}`)),
  }))
  const hits = scored
    .filter(x => x.score >= minShared)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxHits)
  return { hits, paragraph }
}
