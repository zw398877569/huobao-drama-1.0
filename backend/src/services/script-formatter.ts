/**
 * ★ [piweb] msg-20261221-006 — 「剧本格式化（不改原文）」纯规则实现
 *
 * 背景（用户 2026-12-21 拍板）:
 *   · 用户常跳过「AI 改写」（怕 AI 顺句子/改内容），但原始素材往往是**小说式连续叙述**，
 *     里面没有任何「角色：台词」行 ⇒ 拆解链路拿不到台词（step2 的台词唯一来源 = 剧本台词行）
 *     ⇒ 29 个镜头 dialogue 全空 ⇒ 配音页「0 条可生成配音」。
 *   · 所以需要一个【只做结构转换、绝不改内容】的按钮。
 *
 * 硬约束（本文件的设计前提）:
 *   1. **不调 LLM**（LLM 一定会顺句子）；纯正则/规则，确定性、可断言。
 *   2. **可逐字验证**: 每个输出片段都记录 `original`（原文切片），把所有 original 按序拼回去
 *      （去掉空白比较）必须与原文**逐字相同** ⇒ "没改内容"是可证的，而不是靠信任。
 *   3. **判不出说话人时绝不猜**: 行首写 `待确认：`（用户在预览里手动改），台词正文一个字不动。
 *   4. 不编场景头/时间（原文没写就不写；拆解阶段会按剧情自己分段）。
 *
 * 输出形态（贴合 parseScriptDialogue: 每行 `角色名：台词`，说话人 ≤12 字）:
 *   动作/描述行原样成行；台词行 = `<说话人>：<台词正文>`（台词从原文逐字搬）
 */

export interface FormatSegment {
  kind: 'action' | 'dialogue'
  /** 输出到 script_content 的那一行（台词行含 `说话人：` 前缀） */
  text: string
  /** 对应的原文切片（用于逐字校验；也是"没改内容"的证据） */
  original: string
  /** 说话人是否待确认（只有 dialogue 段会有） */
  pending?: boolean
  /** 判定出的说话人（dialogue 段） */
  speaker?: string
  /** 被替换成说话人前缀的原文引导语，例：`手后面一个平静的声音说：` */
  replacedClause?: string
}

export interface FormatResult {
  formatted: string
  segments: FormatSegment[]
  stats: {
    rawChars: number
    dialogueLines: number
    actionLines: number
    pendingSpeakers: number
    /** 被替换掉的原文引导语（预览里要展示，让用户知道"这半句变成了说话人前缀"） */
    replacedClauses: string[]
  }
  verify: { ok: boolean; reason?: string }
}

/** 待确认说话人的占位（前端预览里可一键替换） */
export const PENDING_SPEAKER = '待确认'

/** 说话动词（决定从句尾剥离哪些字） */
const SPEECH_VERBS = '(?:低声|沉声|轻声|冷冷地|平静地|大声|小声|急促|缓缓|慢慢|顿时|忽然|突然|又|才|地)*(?:说|问|道|答|喊|叫|嚷|回答|反问|嘀咕|嘟囔|念叨|广播|念|读|笑)'

/** 代词/无名主语 —— 判不出就待确认，绝不硬猜 */
const PRONOUN_SPEAKERS = /^(?:他|她|它|他们|她们|它们|我|你|您|你们|有人|对方|那人|此人|声音|那个声音|一个声音|这个声音|广播声|旁白|narrator)$/

/** 从句首剥掉的场景修饰词（只影响说话人抽取，不改原文） */
const LEADING_MODIFIERS = /^(?:手后面|门后面|门后|身后|背后|角落里|角落|旁边|对面|远处|里面|外面|走廊尽头|一个|那个|这个|他的|她的|它的|男的|女的|年轻|年老|苍老|嘶哑的|低沉的|平静的|机械的|坏掉的|奇怪的|，|,|\s)+/

interface SentenceChunk { start: number; end: number; text: string }

/**
 * 按句切分，但**切片精确对应原文区间**（保证 original 可拼回原文）。
 * 分隔符：。！？…；换行（分隔符归属前一句，避免句子被切碎）
 */
function splitSentences(raw: string): SentenceChunk[] {
  const out: SentenceChunk[] = []
  // ★ 必须覆盖每个字符（连续的两个 … 都不能丢）：先试「正文+分隔符」，再试「正文」，最后换行
  const re = /[^。！？…；\n]*[。！？…；]|[^。！？…；\n]+|\n/g
  let m: RegExpExecArray | null
  while ((m = re.exec(raw))) {
    const text = m[0]
    if (!text) continue
    if (text === '\n') { out.push({ start: m.index, end: m.index + 1, text }); continue }
    out.push({ start: m.index, end: m.index + text.length, text })
  }
  return out
}

/** 找第一个「台词冒号」—— 排除时间/比例等（例 "7:30" / "1:2"） */
function findDialogueColon(s: string): number {
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === '：' || ch === ':') {
      const before = s.slice(0, i)
      const after = s.slice(i + 1)
      if (!after.trim()) return -1            // 冒号后没内容
      if (/^\d+$/.test(before.slice(-3))) return -1 // "7:30" 这类时间
      return i
    }
  }
  return -1
}

/** 从引导语里抽说话人；抽不出 → null（调用方用 PENDING） */
function extractSpeaker(clause: string, characterNames: string[]): { speaker: string | null; reason: string } {
  const trimmed = clause.trim()
  if (!trimmed) return { speaker: null, reason: 'empty-clause' }

  // ① 引导语里出现已知角色名（最长匹配优先）
  const hits = characterNames.filter(n => n && trimmed.includes(n)).sort((a, b) => b.length - a.length)
  if (hits.length) return { speaker: hits[0], reason: 'known-character' }

  // ② 剥掉"说/问/道…"+ 前置修饰
  let s = trimmed.replace(new RegExp(`${SPEECH_VERBS}\\s*$`), '').trim()
  s = s.replace(LEADING_MODIFIERS, '').trim()
  s = s.replace(/[的了吗呢]\s*$/, '').trim()

  if (!s) return { speaker: null, reason: 'no-noun' }
  if (PRONOUN_SPEAKERS.test(s)) return { speaker: null, reason: 'pronoun' }
  if (s.length > 6) return { speaker: null, reason: 'too-long' }   // "他抬头看见墙上那个倒扣的相框" 这类不是说话人
  if (!/^[\u4e00-\u9fa5A-Za-z·]{2,6}$/.test(s)) return { speaker: null, reason: 'not-name-like' }
  return { speaker: s, reason: 'noun-phrase' }
}

/**
 * 主入口：把（可能是小说式连续叙述的）原文转成项目可识别的剧本行。
 * ★ 不调 LLM；每个片段都保留 original，用于 verify。
 */
export function formatScriptForRecognition(
  raw: string,
  opts?: { characterNames?: string[]; pendingLabel?: string },
): FormatResult {
  const src = String(raw || '')
  const names = (opts?.characterNames || []).map(n => String(n || '').trim()).filter(Boolean)
  const pendingLabel = opts?.pendingLabel || PENDING_SPEAKER
  const segments: FormatSegment[] = []
  const replacedClauses: string[] = []

  for (const chunk of splitSentences(src)) {
    if (chunk.text === '\n') {
      segments.push({ kind: 'action', text: '', original: '\n' })
      continue
    }
    const text = chunk.text
    const colon = findDialogueColon(text)
    if (colon > 0) {
      const bodyRaw = text.slice(colon + 1)
      const body = bodyRaw.trim()
      let clause = text.slice(0, colon)
      // ★ 引导语过长（例 "天快亮时，…，站在队伍最后面，…，广播说："）→ 尾部短引导语做说话人判定，
      //   前面的部分原样留成动作行。★ 只有【确实要当台词】时才拆，否则会重复计入 original。
      let head = ''
      if (clause.length > 24) {
        const m = /^(.*[，,；;、—－-])\s*([^，,；;、—－-]{1,24})$/.exec(clause)
        if (m) { head = m[1]; clause = m[2] }
      }
      const bodyCore = body.replace(/[。！？…；，、\s]/g, '')
      const { speaker } = extractSpeaker(clause, names)
      // ★ [piweb] 只认「真台词」三种情形，避免把「画面：…」这类描述性冒号当台词：
      //   ① 引导语里出现【已知角色名】 ② 引导语以说话动词结尾（说/问/道/广播…） ③ 已是「待确认：」
      //   兜底：这一集还没有角色档案时（names 为空），按"名字像"接受（否则规范剧本会被全当动作行）
      const speechVerbInClause = new RegExp(`${SPEECH_VERBS}\\s*$`).test(clause)
        || /(?:在|正在)(?:数|念|读|喊|叫|说|唱)\s*$/.test(clause)
      const knownName = Boolean(speaker) && names.includes(speaker as string)
      const pendingAlready = /^待确认$/.test(clause.trim())
      const nameLikeFallback = names.length === 0 && Boolean(speaker)
      const looksLikeSpeech = bodyCore.length >= 2
        && (knownName || speechVerbInClause || pendingAlready || nameLikeFallback)
      if (looksLikeSpeech) {
        if (head.trim()) {
          segments.push({ kind: 'action', text: head, original: head })
        }
        const useSpeaker = speaker || pendingLabel
        segments.push({
          kind: 'dialogue',
          text: `${useSpeaker}：${body}`,
          // 拆过引导语时只算「尾部引导语+冒号+台词」；没拆就是整句
          original: head ? clause + text[colon] + bodyRaw : text,
          speaker: useSpeaker,
          pending: !speaker,
          replacedClause: `${clause}${text[colon]}`,
        })
        if (!speaker) replacedClauses.push(`${clause}${text[colon]}`)
        continue
      }
    }
    // 普通叙述 → 动作行（原文原样）
    segments.push({ kind: 'action', text: text, original: text })
  }

  const formatted = segments.map(s => s.text).join('\n')
  const dialogueLines = segments.filter(s => s.kind === 'dialogue')
  const actionLines = segments.filter(s => s.kind === 'action' && s.text.trim())

  // ── 逐字校验：把 segments 的 original 拼回去，去掉空白后必须与原文一致 ──
  const rebuild = segments.map(s => s.original).join('')
  const stripWs = (x: string) => x.replace(/\s+/g, '')
  const verifyOk = stripWs(rebuild) === stripWs(src)
  const verify = verifyOk
    ? { ok: true }
    : {
        ok: false,
        reason: `格式化前后内容不一致（原文 ${stripWs(src).length} 字 / 重建 ${stripWs(rebuild).length} 字）—— 已拒绝应用`,
      }

  return {
    formatted,
    segments,
    stats: {
      rawChars: src.length,
      dialogueLines: dialogueLines.length,
      actionLines: actionLines.length,
      pendingSpeakers: dialogueLines.filter(s => s.pending).length,
      replacedClauses,
    },
    verify,
  }
}
