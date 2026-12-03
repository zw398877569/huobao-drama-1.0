/**
 * H3 声音侧防护 (PM msg-20261203-004)
 *
 * 现象 (用户可见): ep31 第 25 镜 (id=1163, minimax_h3_803 音驱动) 的成片里多出一段
 * 【另一个人声、用英文、把本镜那句广播又念了一遍】(3.2-5.6s) + 6.4-7.0s 一句尾音碎片。
 *
 * 根因 (PM 已核实): 该镜英文提示词的 detailed_description 里有一句
 *   "An overhead hospital broadcast repeats the routine statement that night-shift allowance
 *    is calculated according to forty-two beds, ..."
 * → 模型把 'night-shift allowance is calculated according to forty-two beds' 这个
 *   【把台词内容复述成英文陈述的叙述从句】当成了可发声内容念了出来。
 *   803 是音驱动工作流 → decideSourceVoice keep=true (保留模型源音轨不叠 TTS)
 *   → 后处理抹不掉, 直接进成片。
 *
 * 本模块做三件事 (全是纯函数, 零 import, 可离线断言):
 *   ① 把"复述台词内容"的叙述从句从画面描述里摘掉 (英文按句法, 中文按台词原文逐字命中)
 *   ② 保证台词里出现的每个 <Subject N> 在 subject_definitions 里都有定义行 (旁白/无形象图角色也要有)
 *   ③ 有台词那套限制项补齐音频侧禁止项 (音乐/歌唱/本镜台词以外的额外人声与额外发声)
 *
 * ★ do_not_touch: 逐字校验口径 / 时长体系 / 阈值 / 槽位规则 / 源音轨口径 一律不动。
 */

// ─── ③ 限制项 ────────────────────────────────────────────────────────────────

/**
 * 官方限制项 —— 【有台词的镜】用这套 (Ref2VA 官方原版写法 + 音频侧禁止项)。
 * 出处: 来源说明.txt:41-42 "官方原版提示词的限制项标准写法: No text, subtitles, logos or watermarks of any kind"
 *
 * ★ msg-20261203-004 (用户拍板 B): 音频侧禁止项 —— 音驱动工作流 (803) 会把模型自己生成的多余
 *   人声原样带进成片, 所以限制项必须【明确禁止本镜台词以外的一切发声】:
 *   · 音乐: 只允许 non_diegetic_music 段指定的那一份, 其余一律不许 (写"除已指定的非剧情配乐外不许有音乐",
 *     否则与 non_diegetic_music 段自相矛盾 → 有配乐的镜会被压掉配乐)
 *   · 歌唱 / 哼鸣: 一律不许
 *   · 额外人声: 本镜台词行以外的任何声音 (旁白/闲聊/画外音/含混的嗓音) 一律不许
 */
export const H3_CONSTRAINTS_WITH_DIALOGUE =
  'No text, subtitles, logos or watermarks of any kind, single continuous shot without cuts, ' +
  'maintain spatial continuity, avoid character deformation and identity drift, ' +
  'no music beyond the non-diegetic music specified in this prompt, no singing or humming, ' +
  'and no extra voice, narration or vocal sound of any kind beyond the exact dialogue lines spoken in this shot.'

/**
 * 官方限制项 —— 【无台词的镜】用这套 (T2V 官方原版写法, 多一句 'no dialogue')。
 * 出处: 04-API版-文生视频T2V-极地飞行.txt:8 结尾 "No text, no logos, no dialogue."
 *
 * ★ Sprint 24 fix_2 (PM msg-20261026-109): 官方要靠【一整句 'no dialogue'】才压得住自发声
 *   (说明问题在"有没有明确禁止发声", 不在引号)。
 *   无台词的镜 H3 没有 <d> 块可依据, 最容易自己补话 (107 里 'moves his lips to answer' 就是这种症状)。
 *
 * ★ msg-20261203-004: 本套【逐字不变】—— 有台词那套加的音频侧禁止项不许漏到这里。
 */
export const H3_CONSTRAINTS_NO_DIALOGUE =
  'No text, subtitles, logos or watermarks of any kind, no dialogue, single continuous shot without cuts, ' +
  'maintain spatial continuity, avoid character deformation and identity drift.'

// ─── 台词正文提取 ────────────────────────────────────────────────────────────

/**
 * 台词正文 (去掉 '角色：' 前缀) —— 用来在画面描述里定位"复述了台词内容"的那一段。
 *
 * ★ 逐字校验口径一个字不动: 这里只是【读】台词, 不改台词、不改台词的分配。
 */
export function dialogueBodiesFromText(dialogue: string): string[] {
  return String(dialogue || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
    .map(line => {
      const m = /^[^:：]{1,24}[:：]\s*(.+)$/.exec(line)
      return (m ? m[1] : line).trim()
    })
    .filter(text => text.length > 0)
}

// ─── ① 画面描述里的"复述台词"从句 ─────────────────────────────────────────────

/** 叙述性引语动词 (speech-reporting verbs) —— 后面跟 that 从句 = 台词内容被复述成陈述句 */
const REPORTING_VERBS = [
  'repeats?', 'repeat(?:ed|ing)?',
  'says?', 'said',
  'states?', 'stated',
  'announces?', 'announced',
  'reads?', 'read',
  'recites?', 'recited',
  'confirms?', 'confirmed',
  'explains?', 'explained',
  'repl(?:y|ies|ied)',
  'responds?', 'responded',
  'mentions?', 'mentioned',
  'proclaims?', 'proclaimed',
  'utters?', 'uttered',
  'declares?', 'declared',
  'narrates?', 'narrated',
  'adds?', 'added',
]

/**
 * 英文: `<引语动词> ... that <从句>` —— 从句是【把台词内容复述成陈述句】的典型句法。
 * 例: "repeats the routine statement that night-shift allowance is calculated according to forty-two beds"
 */
const REPORTED_CLAUSE_RE = new RegExp(
  `\\b(${REPORTING_VERBS.join('|')})\\b([^,.;:!?]{0,80}?)\\bthat\\b([^,.;:!?]+)`,
  'gi',
)

/**
 * 从句像不像【补语从句】(自己的主语 + 自己的谓语 = 引语内容) —— 只有像的才摘。
 *
 * ★ 判定方式: 从左往右扫这个从句:
 *   · 先遇到并列连词 (and/but/so/... = 后面是另一个独立分句) → 不是补语从句 → 不摘
 *   · 先遇到谓语, 但它【前面没有名词】(从句一上来就是动词) → 那是【关系从句】
 *     (例: "in a calm voice that contrasts with the disturbing action") → 不摘
 *   · 谓语前面有【自己的主语】(名词短语) → 补语从句 → 摘
 *   · 全程没有谓语 (例: "that page again") → 不是引语内容 → 不摘
 *
 *   "night-shift allowance is calculated according to forty-two beds" → 主语(allowance)+谓语(is) → 摘 ✓
 *   "contrasts with the disturbing action"                          → 一上来就是谓语 → 不摘 ✓
 *   "page again and turns it over"                                  → 先遇到 and → 不摘 ✓
 *   "the nurse smiles at the camera"                                → 主语(nurse)+谓语(smiles) → 摘 ✓
 */
const CLAUSE_CONJUNCTIONS = new Set([
  'and', 'but', 'so', 'then', 'while', 'before', 'after', 'as', 'when', 'because', 'although', 'though',
])

const CLAUSE_FINITE_VERBS = new Set([
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'has', 'have', 'had', 'will', 'would', 'can', 'could',
  'shall', 'should', 'may', 'might', 'must', 'do', 'does', 'did', 'means', 'mean', 'contains', 'include',
  'remains', 'stays', 'becomes', 'turns', 'starts', 'ends', 'continues',
])

function clauseHasComplementPredicate(clause: string): boolean {
  let sawSubject = false
  for (const raw of String(clause || '').split(/\s+/)) {
    const token = raw.replace(/[^A-Za-z'-]/g, '').toLowerCase()
    if (!token) continue
    if (CLAUSE_CONJUNCTIONS.has(token)) return false
    const isVerb = CLAUSE_FINITE_VERBS.has(token) || /^[a-z]+(?:s|ed)$/.test(token)
    if (isVerb) {
      // 从句一上来就是动词 → 关系从句 (没有自己的主语) → 不摘
      // 有自己的主语 → 补语从句 (引语内容) → 摘
      return sawSubject
    }
    // 冠词/介词不算主语
    if (!['the', 'a', 'an', 'of', 'in', 'on', 'at', 'to', 'for', 'by', 'with', 'from'].includes(token)) {
      sawSubject = true
    }
  }
  return false
}

/** 标点/空白 —— 做"逐字命中"比对时忽略 (台词正文里的句号在画面描述里可能是逗号) */
function isPunctOrSpace(ch: string): boolean {
  return /[\s\u3000-\u303f\uff00-\uffef!-/:-@[-`{-~]/.test(ch)
}

/** 把文本压成"只留实义字符"的匹配形式 + 每个字符回原位的下标表 */
function toMatchForm(text: string): { key: string; map: number[] } {
  const chars: string[] = []
  const map: number[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (isPunctOrSpace(ch)) continue
    chars.push(ch)
    map.push(i)
  }
  return { key: chars.join(''), map }
}

export interface RestatementScrubResult {
  text: string
  /** 被摘掉的片段原文 (便于日志追溯) */
  removed: string[]
}

/**
 * 中文: 画面描述里【逐字复述了台词正文】的那一段 → 摘掉。
 *
 * ★ 判定是【逐字命中】(忽略标点/空白差异) —— 零误伤: 只有画面描述真的把台词正文抄了进去才摘。
 *   ep31 第 25 镜实测: "医院广播再次以恒定音量、平直语调宣布夜班补贴按四十二张床结算, 伴轻微电流底噪与空旷混响。"
 *   → 摘掉 '夜班补贴按四十二张床结算' → "医院广播再次以恒定音量、平直语调宣布, 伴轻微电流底噪与空旷混响。"
 *   ★ 只摘【内容】, 不摘"发声这件事"本身 (AC1: 画面描述不许删薄, 广播发生必须留着)。
 */
export function stripRestatedDialogueContent(text: string, bodies: string[]): RestatementScrubResult {
  let out = String(text || '')
  const removed: string[] = []
  for (const body of bodies || []) {
    const { key } = toMatchForm(String(body || ''))
    if (key.length < 4) continue
    // 同一句台词在画面描述里可能出现多次 → 全部摘掉
    for (let guard = 0; guard < 8; guard++) {
      const { key: hayKey, map } = toMatchForm(out)
      const at = hayKey.indexOf(key)
      if (at < 0) break
      const start = map[at]
      const end = map[at + key.length - 1] + 1
      removed.push(out.slice(start, end))
      out = out.slice(0, start) + out.slice(end)
    }
  }
  return { text: out, removed }
}

/**
 * 英文: `<引语动词> ... that <陈述句从句>` → 摘掉那个从句 (保留引语动词本身)。
 *   "repeats the routine statement that night-shift allowance is calculated according to forty-two beds"
 *   → "repeats the routine statement"  ← "广播发生" 还在, 台词内容没了。
 *
 * ★ 只在【本镜有台词】时启用 (调用方传 bodies 非空) —— 没有台词的镜, that 从句多半是画面描述本身,
 *   摘它是误伤 (而且无台词那套限制项本来就压得住发声)。
 */
export function stripReportedContentClauses(text: string): RestatementScrubResult {
  const removed: string[] = []
  const out = String(text || '').replace(REPORTED_CLAUSE_RE, (full, verb: string, mid: string, clause: string) => {
    if (!clause || !clauseHasComplementPredicate(clause)) return full
    removed.push(clause.trim())
    return `${verb}${mid}`
  })
  return { text: out.replace(/[ \t]{2,}/g, ' ').replace(/[ \t]+([,.;:!?])/g, '$1'), removed }
}

/**
 * 汇总入口: 把画面描述里的"复述台词内容"摘掉 (中英文各走各的规则, 互不误伤)。
 *
 * @param text  detailed_description (英文) 或 detailed_description_zh (中文)
 * @param bodies 台词正文数组 (dialogueBodiesFromText 的结果)
 */
export function stripNarrativeRestatement(text: string, bodies: string[]): RestatementScrubResult {
  const src = String(text || '')
  if (!src.trim()) return { text: src, removed: [] }
  const list = (bodies || []).map(b => String(b || '')).filter(Boolean)
  if (!list.length) return { text: src, removed: [] }
  const zh = stripRestatedDialogueContent(src, list)
  const en = stripReportedContentClauses(zh.text)
  return { text: en.text, removed: [...zh.removed, ...en.removed] }
}

// ─── ② subject_definitions 与台词里的 <Subject N> 同源 ─────────────────────────

export interface SpokenSubject {
  /** <Subject N> 的 N (代码层按 ctx.characters 顺序分配的编号) */
  index: number
  /** characters.role (旁白/主角/配角/路人…) */
  role?: string
  /** characters.appearance_permanent */
  appearance?: string
}

/** 只有声音、没有实体形象的角色 (旁白/广播/画外音) */
function isVoiceOnlySubject(subject: SpokenSubject): boolean {
  const role = String(subject.role || '')
  const appearance = String(subject.appearance || '')
  if (/旁白|narrat|voice|广播|画外|off[- ]?screen/i.test(role)) return true
  return /无实体|仅录音|只有.{0,4}声音|voice[- ]only|no physical/i.test(appearance)
}

/** 台词里出现 <Subject N> 时, subject_definitions 里必须有一行 <Subject N> … */
export function hasSubjectDefinition(subjectDefinitions: string, index: number): boolean {
  const re = new RegExp(`^\\s*<Subject\\s+${index}\\s*>`, 'im')
  return re.test(String(subjectDefinitions || ''))
}

/**
 * 补齐: 台词里出现的每个 <Subject N> 在 subject_definitions 段都要有对应的一行定义。
 *
 * ★ 为什么需要 (ep31 第 25 镜实测): 医院广播 (role=旁白, 没有形象图) 占 <Subject 5>,
 *   台词写的是 '<Subject 5> (S5) says' —— 而 LLM 写的 subject_definitions 只有
 *   <Subject 1> / <Subject 3> / <Audio 1> 三行, <Subject 5> 没有定义行 →
 *   模型不知道 <Subject 5> 是谁 → 自发了一段另一个人声 (ASR 转写 'is calculated to 42 beds')。
 *
 * ★ 编号规则一个字不动 (do_not_touch): 这里只【补定义行】, 不改任何 <Subject N> 的编号。
 */
export function ensureSpokenSubjectDefinitions(
  subjectDefinitions: string,
  spoken: SpokenSubject[],
): { text: string; added: string[] } {
  const src = String(subjectDefinitions || '')
  const lines = src.split('\n')
  const added: string[] = []
  // 同一镜里同一个编号可能出现在多句台词上 → 只补一次
  const ensured = new Set<number>()
  for (const subject of spoken || []) {
    const index = Number(subject?.index || 0)
    if (!Number.isInteger(index) || index <= 0) continue
    if (ensured.has(index)) continue
    if (hasSubjectDefinition(src, index)) { ensured.add(index); continue }
    const line = isVoiceOnlySubject(subject)
      ? `<Subject ${index}> is a voice-only subject with no physical presence in this shot, heard over a fixed off-screen source, matching the provided audio reference.`
      : `<Subject ${index}> is the character referenced by the opening frame of this shot, preserving their established appearance.`
    lines.push(line)
    added.push(line)
    ensured.add(index)
  }
  return { text: lines.join('\n'), added }
}
