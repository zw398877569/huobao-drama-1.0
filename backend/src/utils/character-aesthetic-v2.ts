/**
 * ★ msg-20261224-007 —— 角色美学 v2 的【纯逻辑】(档位解析 / note 指纹 / 轻量降权 / 冲突词 / 拼接预览)
 *
 * 【为什么是纯函数】
 *   这套规则要同时被三处用: 后端生成期注入 (image + video + 立绘)、后端接口 (选项单一事实源 +
 *   最终拼接预览)、前端弹窗 (实时高亮 + 降权预览)。⇒ 规则只写一份, 全部走纯函数 ⇒
 *   断言台可离线机械判定 (AC12), 前端不硬编码档位表 (AC3)。
 *
 * 【四条口径】
 *   1. 档位解析顺序: v2 有值 → v2; 否则旧列 character_aesthetic; 否则 neutral (AC5 ⇒ 存量零回归)。
 *   2. note 是【剧级】⇒ 整条 prompt 只拼一次 (M2); 档位 token 是【角色级】⇒ 按角色段拼。
 *   3. 轻量降权 (AC8): note 命中某维 ⇒ 只删档位 token 里【该维对应的那一句】, 其余保留。
 *      ★ 不整档替换、不做数学降权; ★ 只删【档位 token 里的句子】, 绝不改用户的原文。
 *   4. 冲突词 (AC9): 只警告 + 行内高亮 + 显式「用我的写法替代该维度」按钮 ⇒ 【绝不自动剥词】。
 *
 * ★ 零 DB / 零网络 / 零 LLM (翻译在存时做, 不在本模块)。
 */
import { createHash } from 'node:crypto'
import {
  AESTHETIC_DIMENSIONS,
  CHARACTER_AESTHETICS,
  getCharacterAestheticOption,
  isCharacterAestheticFamily,
  isCharacterAestheticModifier,
  type CharacterAestheticOption,
} from '../constants/character-aesthetics.js'
import { VISUAL_STYLES } from '../utils/visual-style-prompt.js'

/** note_en 的指纹前缀 (头部带原文指纹 ⇒ 原文改了旧译文自动失效) */
export const NOTE_FP_PREFIX = 'fp:'

export type AestheticNoteStatus = 'none' | 'ok' | 'pending' | 'stale'

/**
 * 画风冲突词全集 —— 只读复用画风预设的 conflictWords + 画风 label (不动画风词表本身)。
 *   ★ 命中只警告 (AC9), 不自动剥词。
 */
export function styleConflictWordList(): string[] {
  const out: string[] = []
  for (const st of VISUAL_STYLES) {
    for (const w of st.conflictWords || []) if (w && !out.includes(w)) out.push(w)
    if (st.label && !out.includes(st.label)) out.push(st.label)
  }
  return out
}

/** 原文指纹 (sha1 前 12 位) */
export function noteFingerprint(note?: string | null): string {
  const raw = String(note ?? '').trim()
  if (!raw) return ''
  return createHash('sha1').update(raw).digest('hex').slice(0, 12)
}

/** 存译文时写进 note_en 的值: 指纹头 + 译文正文 */
export function encodeNoteTranslation(note: string, english: string): string {
  return `${NOTE_FP_PREFIX}${noteFingerprint(note)}\n${String(english || '').trim()}`
}

/**
 * 解 note_en ⇒ 只在【指纹与当前原文一致】时译文才生效。
 *   status: none(没写 note) / ok(生效) / pending(还没翻出来 / 翻失败) / stale(原文改了 ⇒ 旧译文失效)
 */
export function decodeNoteTranslation(
  stored: string | null | undefined,
  note: string | null | undefined,
): { english: string | null; status: AestheticNoteStatus } {
  const raw = String(stored ?? '').trim()
  const current = String(note ?? '').trim()
  if (!current) return { english: null, status: 'none' }
  if (!raw) return { english: null, status: 'pending' }
  const m = new RegExp(`^${NOTE_FP_PREFIX}([0-9a-f]{6,32})\\s*\\n?([\\s\\S]*)$`).exec(raw)
  if (!m) return { english: null, status: 'stale' }
  const english = String(m[2] || '').trim()
  if (!english) return { english: null, status: 'pending' }
  if (m[1] !== noteFingerprint(current)) return { english: null, status: 'stale' }
  return { english, status: 'ok' }
}

/**
 * ★ msg-20261225-015 (B1): 角色美学 v2 的【两段解析】—— 脸型族 + 修饰（纯函数, 零 DB ⇒ 可离线断言）。
 *   ① v2 ∈ 族集合         ⇒ 族 = v2、修饰 = null
 *   ② v2 = 'angular-sharp' ⇒ 族 = neutral（token 空串）+ 修饰 = 'angular-sharp'
 *                          ⇒ ★ 最终 token 与 B1 之前逐字一致（已有剧集画面不变）
 *   ③ v2 为空              ⇒ 族 = 旧列 character_aesthetic（是族才算）、修饰 = null
 *   ④ 全空                 ⇒ 族 = neutral、修饰 = null
 *   ★ 修饰优先级: 新列 character_aesthetic_modifier 的显式值 > ② 从 v2 推导出来的
 *     （⇒ 用户在 UI 里选族 + 修饰 = 真叠加; 没选修饰 = 走旧值推导 ⇒ 零回归）
 */
export function resolveAestheticSegments(
  v2?: string | null,
  legacy?: string | null,
  modifier?: string | null,
): { family: string; modifier: string | null } {
  let family = 'neutral'
  let mod = ''
  if (isCharacterAestheticModifier(v2)) {
    // ② B1 之前选的单档（棱角硬朗）⇒ 拆成 族=neutral + 修饰=angular-sharp
    family = 'neutral'
    mod = String(v2)
  } else if (isCharacterAestheticFamily(v2)) {
    // ① v2 落在族集合里
    family = String(v2)
  } else if (!v2 && isCharacterAestheticFamily(legacy)) {
    // ③ 没有 v2 ⇒ 走旧列
    family = String(legacy)
  }
  // ④ 全空 ⇒ family 保持 neutral
  if (isCharacterAestheticModifier(modifier)) mod = String(modifier)
  return { family, modifier: mod || null }
}

/**
 * ★ msg-20261225-015 (B1): 把【族 + 修饰】合成一个 effective tier。
 *   · tokens = 族 token + ', ' + 修饰 token（★ 族在前; 两段 token 本身逐字不动）
 *   · dimensions = 族.dimensions ∪ 修饰.dimensions
 *     ⇒ note 命中某维时, 只删【该维所在段】的那一句（族段的维在族 token 里、修饰段的维在修饰 token 里），
 *       其余保留 —— 对单段场景（无修饰）与 B1 之前行为完全一致。
 */
export function buildEffectiveAestheticTier(
  familySlug?: string | null,
  modifierSlug?: string | null,
): CharacterAestheticOption | null {
  const fam = getCharacterAestheticOption(familySlug || 'neutral')
  const mod = modifierSlug ? getCharacterAestheticOption(modifierSlug) : null
  if (!fam) return null
  if (!mod) return fam
  const tokens = [fam.tokens, mod.tokens].map(x => String(x || '').trim()).filter(Boolean).join(', ')
  return {
    ...fam,
    label: `${fam.label} + ${mod.label}`,
    tokens,
    keywords: [...(fam.keywords || []), ...(mod.keywords || [])],
    conflictWords: [...(fam.conflictWords || []), ...(mod.conflictWords || [])],
    dimensions: [...(fam.dimensions || []), ...(mod.dimensions || [])],
  }
}

/**
 * 档位解析顺序 (AC5): v2 → 旧列 → neutral。
 *   ★ 存量剧集 (没有 v2) ⇒ 走旧列 ⇒ 与改动前逐字一致。
 */
export function resolveAestheticTierSlug(v2?: string | null, legacy?: string | null): string {
  const v2Slug = String(v2 ?? '').trim()
  if (v2Slug && getCharacterAestheticOption(v2Slug)) return v2Slug
  const legacySlug = String(legacy ?? '').trim()
  if (legacySlug && getCharacterAestheticOption(legacySlug)) return legacySlug
  return 'neutral'
}

/**
 * note 命中了哪几个维度 (只扫自由文本 —— 不扫档位 token 本身)。
 *   ★ 只认【该档自己声明的维度】(别的维对这个档没有句子 ⇒ 无从删起)。
 */
export function detectDimensionHits(note?: string | null, tier?: CharacterAestheticOption | null): string[] {
  const text = String(note ?? '').toLowerCase()
  if (!text || !tier) return []
  const hits: string[] = []
  for (const d of tier.dimensions || []) {
    const def = AESTHETIC_DIMENSIONS.find(x => x.dim === d.dim)
    if (!def) continue
    if (def.keywords.some(k => k && text.includes(k.toLowerCase()))) hits.push(d.dim)
  }
  return hits
}

/**
 * 从 token 里删掉指定句子 (逗号串 / 句号串都支持) —— 只删那一句, 其余逐字保留。
 */
export function dropSentences(tokens: string, sentences: string[]): { tokens: string; dropped: string[] } {
  let out = String(tokens || '')
  const dropped: string[] = []
  for (const raw of sentences || []) {
    const needle = String(raw || '').trim()
    if (!needle) continue
    const idx = out.indexOf(needle)
    if (idx < 0) continue
    let end = idx + needle.length
    let start = idx
    const tailSep = /^\s*[.,;、]\s*/.exec(out.slice(end))
    if (tailSep) {
      end += tailSep[0].length
    } else {
      const headSep = /[.,;、]\s*$/.exec(out.slice(0, idx))
      if (headSep) start = idx - headSep[0].length
    }
    out = (out.slice(0, start) + out.slice(end)).replace(/\s{2,}/g, ' ').trim()
    dropped.push(needle)
  }
  return { tokens: out, dropped }
}

export interface TierComposition {
  /** 档位完整 token (未降权) */
  fullTokens: string
  /** 实际注入用的 token (降权后) */
  tokens: string
  /** note 命中的维度 (自动降权) */
  hitDimensions: string[]
  /** 实际被删掉的维度 (自动命中 + 用户显式指定) */
  droppedDimensions: string[]
  /** 被删掉的句子原文 */
  droppedSentences: string[]
}

/**
 * ★ AC8 轻量降权: note 命中某维 ⇒ 只删档位 token 里该维那一句; 其余保留。
 *   @param replacedDims 用户显式点了「用我的写法替代该维度」的维度 (AC9) —— 与自动命中合并。
 */
export function composeTierTokens(
  tier?: CharacterAestheticOption | null,
  note?: string | null,
  replacedDims: string[] = [],
): TierComposition {
  const fullTokens = tier?.tokens ?? ''
  if (!fullTokens || !tier) {
    return { fullTokens, tokens: fullTokens, hitDimensions: [], droppedDimensions: [], droppedSentences: [] }
  }
  const hitDimensions = detectDimensionHits(note, tier)
  const explicit = (replacedDims || []).filter(d => (tier.dimensions || []).some(x => x.dim === d))
  const droppedDimensions = Array.from(new Set([...hitDimensions, ...explicit]))
  if (!droppedDimensions.length) {
    return { fullTokens, tokens: fullTokens, hitDimensions, droppedDimensions: [], droppedSentences: [] }
  }
  const sentences = (tier.dimensions || []).filter(d => droppedDimensions.includes(d.dim)).map(d => d.sentence)
  const res = dropSentences(fullTokens, sentences)
  return { fullTokens, tokens: res.tokens, hitDimensions, droppedDimensions, droppedSentences: res.dropped }
}

/** note 拼进 prompt 的那一句 (剧级 ⇒ 整条 prompt 只拼一次, 且拼在档位 token 之后) */
export function buildNoteClause(english?: string | null): string {
  const e = String(english ?? '').trim()
  if (!e) return ''
  return `, character note: ${e}`
}

/**
 * 冲突词命中 (只警告 —— 【绝不自动剥词】, 后端不得改写用户原文)。
 *   @param text 自由文本 (note)
 *   @param blacklist 冲突词表 (画风 conflictWords 全集 + 画风 label)
 */
export function detectConflictWords(text: string, blacklist: string[]): string[] {
  const t = String(text || '').toLowerCase()
  if (!t) return []
  const hits: string[] = []
  for (const w of blacklist || []) {
    const k = String(w || '').toLowerCase()
    if (!k) continue
    if (t.includes(k) && !hits.includes(w)) hits.push(w)
  }
  return hits
}

/** note 里提到了【别的档位】⇒ 也是一种冲突 (只警告, 不自动换档) */
export function detectTierConflicts(note?: string | null, currentSlug?: string | null): string[] {
  const t = String(note || '').toLowerCase()
  if (!t) return []
  const hits: string[] = []
  for (const tier of CHARACTER_AESTHETICS) {
    if (tier.slug === currentSlug) continue
    if ((tier.keywords || []).some(k => k && t.includes(k.toLowerCase()))) hits.push(tier.label)
  }
  return hits
}

export interface AestheticComposition {
  tierSlug: string
  tierLabel: string
  fullTokens: string
  tierTokens: string
  hitDimensions: string[]
  droppedDimensions: string[]
  noteEnglish: string | null
  noteStatus: AestheticNoteStatus
  /** 最终拼接结果 (档位 token + note) —— 前端预览行用 */
  finalComposition: string
  /** 冲突词命中 (只警告) */
  conflictHits: string[]
  /** 命中了别的档位 (只警告) */
  tierConflictHits: string[]
}

/**
 * 组最终拼接预览 (AC10 的「最终拼接结果预览」一行) —— 规则与生成期注入【同源】。
 */
export function buildComposition(params: {
  tierSlug?: string | null
  note?: string | null
  noteEnglish?: string | null
  noteStatus?: AestheticNoteStatus
  replacedDims?: string[]
  blacklist?: string[]
}): AestheticComposition {
  const tier = getCharacterAestheticOption(params.tierSlug || 'neutral')
  const comp = composeTierTokens(tier, params.note, params.replacedDims || [])
  const noteStatus = params.noteStatus ?? 'none'
  const noteEnglish = noteStatus === 'ok' ? String(params.noteEnglish ?? '').trim() : ''
  const noteClause = buildNoteClause(noteEnglish)
  const conflictHits = detectConflictWords(params.note || '', params.blacklist || [])
  return {
    tierSlug: tier?.slug ?? 'neutral',
    tierLabel: tier?.label ?? '中性',
    fullTokens: comp.fullTokens,
    tierTokens: comp.tokens,
    hitDimensions: comp.hitDimensions,
    droppedDimensions: comp.droppedDimensions,
    noteEnglish: noteEnglish || null,
    noteStatus,
    finalComposition: `${comp.tokens}${noteClause}`,
    conflictHits,
    tierConflictHits: detectTierConflicts(params.note, tier?.slug),
  }
}
