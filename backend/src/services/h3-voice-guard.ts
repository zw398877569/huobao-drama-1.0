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
 * 本模块做三件事 (全是纯函数, 只 import 一份纯正则模块, 可离线断言):
 *   ① 把"复述台词内容"的叙述从句从画面描述里摘掉 (英文按句法, 中文按台词原文逐字命中)
 *   ② 保证台词里出现的每个 <Subject N> 在 subject_definitions 里都有定义行 (旁白/无形象图角色也要有)
 *   ③ 有台词那套限制项补齐音频侧禁止项 (音乐/歌唱/本镜台词以外的额外人声与额外发声)
 *
 * ★ do_not_touch: 逐字校验口径 / 时长体系 / 阈值 / 槽位规则 / 源音轨口径 一律不动。
 */

// ★ msg-20261208-033: 画外音判定口径与「本镜画面里有谁」共用同一份 ——
//   utils/shot-visibility.ts 是【逐镜】判定 (台词里的「（画外）」标记),
//   这边是【角色级】判定 (role=旁白 / 档案写"无实体") —— 判据同源, 不写两套。
import { VOICE_ONLY_ROLE_PATTERN, VOICE_ONLY_APPEARANCE_PATTERN } from '../utils/shot-visibility.js'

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


/**
 * 从句像不像【补语从句】(自己的主语 + 自己的谓语 = 引语内容) —— 只有像的才摘。
 *
 * ★ 判定方式 (★ msg-20261203-005 改过两处):
 *   · 只看【第一个并列分句】: "one person dies for love and the other dies as well" 判前半段;
 *     整段是一个被引述的内容, 不能只摘一半 (会留下 "..., and the other dies as well." 这种断口)
 *   · 先遇到谓语, 但它【前面没有名词】(从句一上来就是动词) → 那是【关系从句】
 *     (例: "in a calm voice that contrasts with the disturbing action") → 不摘
 *   · 谓语前面有【自己的主语】(名词短语) → 补语从句 → 摘
 *   · 全程没有谓语 (例: "that page again") → 不是引语内容 → 不摘
 *
 *   "night-shift allowance is calculated according to forty-two beds" → 主语(allowance)+谓语(is) → 摘 ✓
 *   "contrasts with the disturbing action"                          → 一上来就是谓语 → 不摘 ✓
 *   "page again and turns it over"                                  → 前半段没有谓语 → 不摘 ✓
 *   "the nurse smiles at the camera"                                → 主语(nurse)+谓语(smiles) → 摘 ✓
 */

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


// ─── ① 画面描述里的"复述台词"从句 ─────────────────────────────────────────────

/**
 * 言语行为动词 —— 用来识别"把台词内容复述成陈述句"的引语结构。
 *
 * ★ msg-20261203-005: 上一单 (msg-20261203-004) 的英文摘句规则只认
 *   '<引语动词> ... that <补语从句>' 一种句法, 于是两类句型漏网 ——
 *   ep31 #7  "... instructing the younger nurse to use the number 42 and asserting that ..."  (不定式短语)
 *   ep31 #9  "... and then asking whether everyone is signing number 42."                      (whether 名词性从句)
 *   台词内容仍以英文陈述形式留在画面描述里 → 音驱动工作流 (803) 照样会把它当台词念出来。
 *
 * ★ 分两级 (★ 关键: 别把【叙述者对角色的推测】也当成"说出来的话"摘掉):
 *   TIER1 —— 这个动词本身就是"说/告知/转述", 它的补语一定是被说出来的话 → 直接摘
 *   TIER2 —— 边界动词 (强调/暗示/传达/表现...), 补语可能只是叙述者的推测 →
 *            只有主语是【言语事件】(嘴唇/声音/台词...) 时才摘
 *            (否则 "her expression suggests that she expects a reply" 这种会被误摘)
 */

/** TIER1: 补语一定是被说出来的话 */
const SPEECH_VERB_STEMS_TIER1 = [
  'say', 'state', 'announce', 'read', 'recite', 'confirm', 'explain', 'reply', 'respond', 'mention',
  'proclaim', 'utter', 'declare', 'narrate', 'add', 'repeat', 'assert', 'claim', 'tell', 'ask',
  'instruct', 'order', 'request', 'insist', 'deny', 'remind', 'exclaim', 'intone', 'dictate',
  'report', 'quote', 'mutter', 'whisper', 'murmur', 'admit', 'assure', 'affirm', 'advise', 'plead',
  'protest', 'relay', 'transmit', 'broadcast', 'command', 'beg', 'warn', 'urge', 'note', 'remark',
  'specify', 'paraphrase', 'dispute', 'reassure', 'forbid', 'require', 'charge',
  'accuse', 'blame', 'invite', 'promise', 'threaten', 'argue', 'complain', 'thank', 'apologize',
  'acknowledge',
  'greet', 'answer', 'challenge', 'correct', 'object', 'counter', 'enjoin', 'spell', 'congratulate',
]

/**
 * TIER2: 边界动词 —— 只有【主语是言语事件】(嘴唇/声音/台词…) 时才摘。
 *   "her controlled expression suggests that ..." → 主语是"表情" → 叙述者的推测 → 不摘
 *   "his lips move as he insists that ..."          → 主语是"嘴唇" → 是真的在说 → 摘
 */
const SPEECH_VERB_STEMS_TIER2 = [
  'emphasize', 'suggest', 'convey', 'deliver', 'imply', 'indicate', 'reveal', 'show', 'hint',
  'signal', 'betray', 'reflect', 'demonstrate', 'label', 'name', 'call', 'voice', 'accept',
  'refuse', 'decline', 'reject', 'stress', 'underline', 'press',
]

/**
 * 指令类动词 —— 后面接不定式时, 不定式就是"让人去做的那件事" (= 说出来的话)。
 * ★ allow / permit / prompt / cue / encourage 不在其中:
 *   "the camera stays still, allowing the minute gestures to carry the shot" 是【镜头语言】,
 *   不是有人在说话 —— 放进来会误伤一大片画面描述 (msg-20261203-005 实测 7 镜)。
 */
const DIRECTIVE_VERB_STEMS = [
  'ask', 'instruct', 'tell', 'order', 'request', 'command', 'advise', 'remind', 'warn', 'urge',
  'plead', 'beg', 'enjoin', 'forbid', 'charge', 'invite', 'beseech', 'implore',
]

/** 言语事件的名词 —— TIER2 动词的主语是它们时, 补语才是"说出来的话" */
const SPEECH_EVENT_NOUNS = new Set([
  'lips', 'lip', 'mouth', 'mouths', 'voice', 'voices', 'tone', 'tones', 'words', 'word', 'statement',
  'statements', 'announcement', 'announcements', 'broadcast', 'line', 'lines', 'dialogue', 'utterance',
  'utterances', 'remark', 'remarks', 'speech', 'message', 'sentence', 'sentences', 'phrase', 'narration',
  'pronouncement', 'declaration', 'response', 'reply', 'question', 'questions', 'exclamation',
  'whisper', 'murmur', 'murmurs', 'call', 'cry', 'shout', 'chant', 'warning', 'warnings', 'order',
  'orders', 'command', 'commands', 'request', 'requests', 'greeting', 'toast', 'monologue',
  'conversation', 'chatter', 'comment', 'comments', 'questioning', 'mutter', 'murmuring',
])

/** 不规则过去式/过去分词 (用常规拼法生成不对的) */
const IRREGULAR_VERB_PAST: Record<string, string> = {
  say: 'said',
  reply: 'replied',
  read: 'read',
  tell: 'told',
  deny: 'denied',
  specify: 'specified',
  forbid: 'forbidden',
}

/** 过去式/分词要双写末尾辅音的动词 (stop → stopped / stopping) —— 只收单音节那一批 */
const DOUBLING_VERB_STEMS = new Set([
  'stop', 'plan', 'commit', 'admit', 'permit', 'occur', 'refer', 'regret', 'control', 'patrol',
  'propel', 'compel', 'expel', 'repel', 'rebel', 'plot', 'grab', 'jog', 'nod', 'rub', 'hug', 'beg',
  'dig', 'drag', 'flag', 'log', 'pin', 'tap', 'trap', 'wrap', 'drop', 'prefer', 'transmit',
])

type VerbKind = 'finite' | 'participle'

interface VerbInfo { kind: VerbKind; tier: 1 | 2 }

/** 生成各种形态 → 形态类别 + 层级 */
function buildSpeechVerbForms(stems: string[], tier: 1 | 2, into: Map<string, VerbInfo>): void {
  const put = (w: string, kind: VerbKind) => {
    const key = w.toLowerCase()
    if (!into.has(key)) into.set(key, { kind, tier })
  }
  for (const stem of stems) {
    put(stem, 'finite')
    // 辅音 + y → ies (reply → replies / carry → carries)
    if (/[^aeiou]y$/.test(stem)) put(`${stem.slice(0, -1)}ies`, 'finite')
    else if (/[sxz]$|[cs]h$/.test(stem)) put(`${stem}es`, 'finite')
    else put(`${stem}s`, 'finite')
    // ★ 过去式/分词要双写末尾辅音的动词 (admit → admitted / stopping)
    //   ★ 只收【单音节】那一批 —— 原来按 "辅音-元音-辅音" 去猜, 结果 order → "orderred" / "orderring",
    //     "ordering" 根本不在动词表里 → "then ordering her not to count" 摘不掉 (msg-20261203-005 实测踩到)。
    const cvc = DOUBLING_VERB_STEMS.has(stem)
    if (IRREGULAR_VERB_PAST[stem]) put(IRREGULAR_VERB_PAST[stem], 'finite')
    else if (cvc) put(stem + stem.slice(-1) + 'ed', 'finite')
    else put(stem + 'ed', 'finite')
    if (cvc) put(stem + stem.slice(-1) + 'ing', 'participle')
    else if (/e$/.test(stem)) put(stem.slice(0, -1) + 'ing', 'participle')
    else put(stem + 'ing', 'participle')
  }
}

const SPEECH_VERB_FORMS = (() => {
  const m = new Map<string, VerbInfo>()
  buildSpeechVerbForms(SPEECH_VERB_STEMS_TIER1, 1, m)
  buildSpeechVerbForms(SPEECH_VERB_STEMS_TIER2, 2, m)
  return m
})()

const DIRECTIVE_VERBS = (() => {
  const forms = new Map<string, VerbInfo>()
  buildSpeechVerbForms(DIRECTIVE_VERB_STEMS, 1, forms)
  return new Set(forms.keys())
})()

/**
 * 常见动词 (base / 三单 / 过去式 / 分词) —— 判断 "to + X" 里的 X 是不是动词,
 * 以及从句里哪个词是【谓语】。
 * ★ 不收进来 → 那个 to-phrase 就不是不定式 → 不摘 (宁可不摘, 也不把画面描述删坏)。
 */
const COMMON_VERB_STEMS = [
  'use', 'confirm', 'come', 'gather', 'take', 'leave', 'sign', 'write', 'draw', 'move', 'wait', 'sit',
  'stand', 'speak', 'talk', 'go', 'see', 'look', 'show', 'make', 'put', 'keep', 'let', 'help', 'begin',
  'start', 'stop', 'remain', 'stay', 'return', 'follow', 'answer', 'bring', 'carry', 'hold', 'open',
  'close', 'push', 'pull', 'raise', 'lower', 'place', 'set', 'drop', 'pick', 'mark', 'stamp', 'count',
  'number', 'check', 'verify', 'wear', 'remove', 'add', 'apply', 'press', 'lean', 'rest', 'hurry', 'try',
  'attempt', 'finish', 'avoid', 'accept', 'refuse', 'agree', 'prefer', 'choose', 'decide', 'plan',
  'hope', 'wish', 'want', 'need', 'mean', 'remember', 'forget', 'understand', 'learn', 'teach',
  'enter', 'exit', 'cross', 'pass', 'turn', 'lift', 'slide', 'rotate', 'point', 'wave', 'nod', 'smile',
  'frown', 'breathe', 'blink', 'glance', 'stare', 'gaze', 'reach', 'touch', 'feel', 'hear', 'listen',
  'watch', 'observe', 'fold', 'unfold', 'tear', 'cut', 'pour', 'fill', 'empty', 'load', 'unload',
  'pack', 'unpack', 'hang', 'post', 'send', 'receive', 'deliver', 'warn', 'ask', 'call',
  'order', 'command', 'request', 'insist', 'repeat', 'deny', 'revisit',
  'prepare', 'manage', 'fail', 'sink', 'settle', 'rise', 'fall', 'stretch', 'squat', 'kneel',
  // ★ msg-20261203-005 补: 不定式补语里的常用动词 ("asking him to sit down and eat" → 连 "eat" 一起摘)
  'eat', 'drink', 'sleep', 'wake', 'buy', 'sell', 'pay', 'serve', 'cook', 'wash', 'dry', 'sweep',
  'fix', 'build', 'break', 'lock', 'unlock', 'knock', 'ring', 'kiss', 'hug', 'bow', 'greet', 'salute',
  'treat', 'arrange', 'check', 'confirm', 'repeat', 'mention', 'explain', 'describe', 'discuss',
]

const COMMON_VERB_MAP = (() => {
  const forms = new Map<string, VerbInfo>()
  buildSpeechVerbForms(COMMON_VERB_STEMS, 1, forms)
  return forms
})()

const COMMON_VERB_FORMS = new Set(COMMON_VERB_MAP.keys())

/* ── 英文词类 ────────────────────────────────────────────────────────── */

const EN_DETERMINERS = new Set([
  'the', 'a', 'an', 'this', 'these', 'those', 'his', 'her', 'their', 'its', 'our', 'my', 'your',
  'one', 'ones', 'another', 'other', 'some', 'any', 'no', 'every', 'each', 'both', 'all', 'none',
  'such',
])

const EN_PREPOSITIONS = new Set([
  'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by', 'of', 'into', 'onto', 'over', 'under',
  'through', 'about', 'against', 'beside', 'behind', 'near', 'around', 'between', 'across', 'along',
  'beyond', 'toward', 'towards', 'upon', 'within', 'above', 'below', 'beneath', 'during', 'per',
  'via', 'up', 'down', 'out', 'off', 'after', 'before', 'without', 'amid', 'throughout', 'onto',
])

const EN_CONJUNCTIONS = new Set([
  'and', 'or', 'but', 'so', 'nor', 'yet', 'while', 'when', 'because', 'although', 'though', 'since',
  'until', 'unless', 'whereas', 'if', 'as', 'than',
])

const EN_AUXILIARIES = new Set([
  'is', 'are', 'was', 'were', 'be', 'been', 'being', 'am', 'has', 'have', 'had', 'do', 'does', 'did',
  'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must',
])

/** 代词主语 —— 摘掉 "V + 从句" 时, 前面若只剩一个代词主语, 会留下 "as she." 这种断口 */
const EN_PRONOUN_SUBJECTS = new Set(['she', 'he', 'they', 'it', 'we', 'i'])

/** 从句主语后面的引导词 —— "as she states that ..." 里的 as */
const EN_SUBORDINATORS = new Set(['as', 'while', 'when', 'before', 'after', 'then'])

/** 动词与补语之间可能夹的副词 */
const VERB_ADVERBS = new Set([
  'then', 'also', 'again', 'even', 'just', 'once', 'twice', 'quietly', 'softly', 'firmly', 'calmly',
  'clearly', 'gently', 'directly', 'openly', 'slowly', 'emphatically', 'flatly', 'aloud', 'together',
  'loudly', 'sternly', 'warmly', 'coldly', 'deliberately', 'earnestly', 'plainly', 'casually',
  'briefly', 'sharply', 'steadily', 'patiently', 'seriously', 'silently', 'boldly', 'confidently',
])

/** 摘掉一个从句时, 它前面可能有的引出词 (一并摘掉, 不留 "first, then." 这种断口) */
const LEADING_ADVERBS = new Set(['first', 'then', 'also', 'next', 'finally', 'later', 'afterwards', 'subsequently'])

/** 名词短语的收尾词 (介词/连词/助动词/代词/副词) —— 遇到它们就说明宾语 NP 结束了 */
const NP_STOP_WORDS = new Set([
  'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by', 'of', 'into', 'onto', 'over', 'under',
  'through', 'about', 'against', 'beside', 'behind', 'near', 'around', 'between', 'across', 'along',
  'beyond', 'toward', 'towards', 'upon', 'within', 'above', 'below', 'beneath', 'during', 'per',
  'via', 'up', 'down', 'out', 'off', 'and', 'or', 'but', 'so', 'nor', 'yet', 'than', 'as', 'while',
  'when', 'because', 'although', 'though', 'since', 'until', 'unless', 'whereas', 'if', 'is', 'are',
  'was', 'were', 'be', 'been', 'being', 'am', 'has', 'have', 'had', 'do', 'does',
  'did', 'will', 'would', 'shall', 'should', 'can', 'could', 'may', 'might', 'must', 'it', 'them',
  'him', 'her', 'us', 'me', 'he', 'she', 'they', 'we', 'you', 'i', 'who', 'whom', 'which', 'what',
  'whose', 'again', 'too', 'also', 'just', 'even', 'only', 'still', 'already', 'never', 'always',
  'quite', 'rather', 'very', 'well', 'hard', 'fast', 'together', 'aloud', 'away', 'now', 'first',
  'last', 'next', 'such', 'then', 'that', 'whether',
])

/** 代词/限定词 —— "to" 后面跟这些就不是不定式 (to the door ≠ to leave) */
const DETERMINER_OR_PRONOUN = new Set([
  'the', 'a', 'an', 'this', 'that', 'these', 'those', 'its', 'his', 'her', 'their', 'my', 'your',
  'our', 'some', 'any', 'no', 'every', 'each', 'both', 'all', 'none', 'another', 'other', 'such',
  'who', 'which', 'what', 'one', 'ones', 'them', 'him', 'us', 'me', 'it', 'he', 'she', 'they',
  'we', 'you', 'i', 'myself', 'herself', 'himself', 'themselves',
])

/** 数字词 (含 forty-two / twenty-three 这类复合) —— 判断"宾语里说的是不是台词里那个数" */
const NUMERAL_RE = /^(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety))?$/i

/** 句子终止标点 —— 从句遇到它就收尾 */
const EN_TERMINATORS = new Set([',', ';', '.', ':', '!', '?'])

/** 否定副词 —— 夹在宾语与不定式之间 ("ordering her not to count") */
const NEG_ADVERBS = new Set(['not', 'never', 'nor'])

/** 不定式后面可以直接跟的代词宾语 */
const INFINITIVE_OBJ_PRONOUNS = new Set(['it', 'them', 'him', 'her', 'us', 'me', 'one'])

/** 从句收尾后可以一并吞掉的并列连词 (and / and then / or ...) */
const CONNECTOR_TAIL_RE = /\s+(?:(?:and|or|but|so)(?:\s+(?:then|also))?)(?:\s+(?:(?:and|or|but|so)(?:\s+(?:then|also))?)*)*$/i

/** 摘完之后若紧跟一个介词短语, 前面那个逗号就多余 (speaks off-screen, in a calm voice → off-screen in a calm voice) */
const PP_AFTER_RE = /^\s*(,\s*)?(?:in|on|at|with|from|by|into|onto|over|under|about|near|behind|around|against|beside|between|across|through|during|for)\b/i

interface EnTok { w: string; s: number; e: number; word: boolean }

/** 英文分词 (词 = 字母/数字 + 内部的连字符/撇号) */
function tokenizeEn(text: string): EnTok[] {
  const toks: EnTok[] = []
  let i = 0
  while (i < text.length) {
    const ch = text[i]
    if (/[A-Za-z0-9\u4e00-\u9fff]/.test(ch)) {
      let j = i + 1
      while (j < text.length && /[A-Za-z0-9'’-]/.test(text[j])) j++
      toks.push({ w: text.slice(i, j), s: i, e: j, word: true })
      i = j
      continue
    }
    if (/\s/.test(ch)) { i++; continue }
    toks.push({ w: ch, s: i, e: i + 1, word: false })
    i++
  }
  return toks
}

function lowerTok(tok: EnTok): string { return tok.w.toLowerCase() }

/** 从 i 开始往后找的下一个【词】 (跳过标点) */
function nextWord(toks: EnTok[], i: number): string {
  for (let k = i; k < toks.length; k++) {
    if (toks[k].word) return lowerTok(toks[k])
  }
  return ''
}

/** 只要词 (丢掉标点) */
function wordsOf(text: string): string[] {
  return String(text || '').split(/[^A-Za-z0-9\u4e00-\u9fff'’-]+/).filter(Boolean)
}

/** 已知动词形态 (speech + common) */
function knownVerb(w: string): VerbInfo | undefined {
  return SPEECH_VERB_FORMS.get(w) || COMMON_VERB_MAP.get(w)
}

/** 像【限定动词】吗 (助动词 / 已知动词的限定形态 / 未知动词的三单) */
function looksLikeFiniteVerb(w: string): boolean {
  if (EN_AUXILIARIES.has(w)) return true
  const v = knownVerb(w)
  if (v) return v.kind === 'finite'
  // 未收录动词的三单 (-s): "belongs" / "signs" / "means"
  return /^[a-z]+s$/.test(w) && !/(?:ss|us|is)$/.test(w)
}

/** 像【分词】吗 (过去式/现在分词) */
function looksLikeParticiple(w: string): boolean {
  const v = knownVerb(w)
  if (v) return v.kind === 'participle'
  return /^[a-z]+(?:ed|ing)$/.test(w)
}

/** 像【名词性成分】吗 (能当主语/宾语) */
function isNounish(w: string): boolean {
  if (!w) return false
  if (EN_DETERMINERS.has(w) || EN_PREPOSITIONS.has(w) || EN_CONJUNCTIONS.has(w)) return false
  if (knownVerb(w) || EN_AUXILIARIES.has(w)) return false
  if (/^[a-z]+(?:ed|ing)$/.test(w)) return false
  if (/^[a-z]+s$/.test(w) && !/(?:ss|us|is)$/.test(w)) return false
  return true
}

/**
 * 从句像不像【补语从句】(引语内容) —— 像的才摘。
 *
 * ★ 判据 = 从句里【先有自己的主语, 再有自己的谓语】:
 *   "the marked space belongs to them"          → 主语(the marked space) + 谓语(belongs)  → 摘
 *   "contrasts with the disturbing action"       → 一上来就是谓语(没有自己的主语)          → 关系从句, 不摘
 *   "page again and turns it over"               → 并列的两段都没有【主语+谓语】              → 不摘
 *   "she has mistaken him for someone else"      → 主语(she) + 谓语(has)                   → 摘
 *
 * ★ 并列分句: 整段并列的任意一段满足"主语+谓语"就算数
 *   ("the grave and memorial tablet were provided by her" → 第二段才有谓语 → 算)
 *   ("page again and turns it over" → 两段都不算 → 不算)
 */
function clauseHasComplementPredicate(clause: string): boolean {
  const words = wordsOf(clause)
  if (!words.length) return false
  const lower = words.map(w => w.toLowerCase())
  // 并列分段 (and / or / but)
  const fragments: string[][] = [[]]
  for (let i = 0; i < lower.length; i++) {
    if ((lower[i] === 'and' || lower[i] === 'or' || lower[i] === 'but') && fragments[fragments.length - 1].length) {
      fragments.push([])
      continue
    }
    fragments[fragments.length - 1].push(words[i])
  }
  return fragments.some(frag => fragmentHasComplementPredicate(frag))
}

/** 一段并列分句里有没有【主语 + 谓语】 */
function fragmentHasComplementPredicate(words: string[]): boolean {
  if (!words.length) return false
  const lower = words.map(w => w.toLowerCase())
  // ① 找主语
  let subject = -1
  for (let i = 0; i < lower.length; i++) {
    const w = lower[i]
    if (EN_DETERMINERS.has(w) || EN_PREPOSITIONS.has(w) || EN_CONJUNCTIONS.has(w) || VERB_ADVERBS.has(w)) continue
    if (knownVerb(w) || EN_AUXILIARIES.has(w) || looksLikeParticiple(w) || looksLikeFiniteVerb(w)) {
      // 动词: 后面可能跟一个名词性成分 (定语分词 "the marked space" / "hearing the Ma family")
      let j = i + 1
      while (j < lower.length && (EN_DETERMINERS.has(lower[j]) || EN_PREPOSITIONS.has(lower[j]))) j++
      if (j < lower.length && isNounish(lower[j])) { subject = j; break }
      return false
    }
    subject = i
    break
  }
  if (subject < 0) return false
  // ② 找谓语
  for (let i = subject + 1; i < lower.length; i++) {
    const w = lower[i]
    const prev = i > subject ? lower[i - 1] : ''
    const next = i + 1 < lower.length ? lower[i + 1] : ''
    if (looksLikeParticiple(w) && !looksLikeFiniteVerb(w)) {
      // 定语分词 ("the marked space" 里的 marked) → 不是谓语
      if (EN_DETERMINERS.has(prev) && isNounish(next)) continue
      return true
    }
    if (looksLikeFiniteVerb(w)) return true
  }
  return false
}

/** 从 i 开始, 取到下一个终止标点为止的词 */
function clauseTextUntilTerminator(toks: EnTok[], i: number): string {
  const parts: string[] = []
  for (let k = i; k < toks.length; k++) {
    if (!toks[k].word) { if (EN_TERMINATORS.has(toks[k].w)) break; continue }
    parts.push(toks[k].w)
  }
  return parts.join(' ')
}

/**
 * 从 i 开始的一个从句 (到句读为止)。
 * ★ 句中的并列从句 ("one person dies for love and the other dies as well") 整段算一个从句 ——
 *   拆一半会留下 "..., and the other dies as well." 这种断口。
 */
function clauseSpan(toks: EnTok[], i: number): { text: string; end: number } | null {
  if (i >= toks.length) return null
  let last = -1
  for (let k = i; k < toks.length; k++) {
    const tk = toks[k]
    if (!tk.word) {
      if (EN_TERMINATORS.has(tk.w)) {
        // 逗号后面接 "and that / and whether" → 那是同一个补语的第二段, 不在这里收尾
        if (tk.w === ',') {
          const n1 = nextWord(toks, k + 1)
          const n2 = nextWord(toks, k + 2)
          // ★ ", while ..." / ", whereas ..." 是【并行发生的画面动作】, 不是被说出来的那句话
          //   → 到此收尾, 别把画面信息一起摘掉
          //   (ep31 #11: 台词内容只是前面的 that 从句; ", while the man's body continues forward
          //    without reacting" 是画面 → 摘完要留着)
          if (n1 === 'while' || n1 === 'whereas') break
          if (n1 === 'and' && (n2 === 'that' || n2 === 'whether')) continue
          // 逗号后面若还有一段【主语+谓语】, 也是同一个补语的第二段 → 从句继续
          const rest = clauseTextUntilTerminator(toks, k + 1)
          if (rest && fragmentHasComplementPredicate(wordsOf(rest))) continue
          // 逗号后面是省略式否定 ("..., not the male student from the academy") → 也是同一个从句
          const restWords = wordsOf(rest || '').map(w => w.toLowerCase())
          if (restWords[0] === 'not' || restWords[0] === 'nor') continue
        }
        break
      }
      continue
    }
    last = k
  }
  if (last < i) return null
  return { text: toks.slice(i, last + 1).map(t => t.w).join(' '), end: toks[last].e }
}

/**
 * 宾语名词短语。
 *
 * ★ stopAtVerb: 遇到另一个言语行为动词就停 —— "An overhead hospital broadcast repeats the routine
 *   statement that ..." 里 "broadcast" 是【名词】(广播), 它后面的 "repeats" 才是真正的引语动词;
 *   不截断的话, 名词 broadcast 会一路吞到 "that", 把 repeats 那一条摘句重复认领一遍。
 */
function npSpan(toks: EnTok[], i: number, stopAtVerb = false): { end: number; text: string } | null {
  if (i >= toks.length) return null
  const first = toks[i]
  if (!first.word || NP_STOP_WORDS.has(lowerTok(first))) return null
  let k = i
  while (k < toks.length && toks[k].word && !NP_STOP_WORDS.has(lowerTok(toks[k]))) {
    if (stopAtVerb && SPEECH_VERB_FORMS.has(lowerTok(toks[k]))) break
    k++
  }
  if (k === i) return null
  return { end: k, text: toks.slice(i, k).map(t => t.w).join(' ') }
}

/**
 * 宾语 NP 里说的是不是【台词里那个数】(数字内容)。
 *   "the number forty-two" → 是 (台词内容, 要摘)
 *   "the small metal plate marked 42" → 不是 (画面里本来就有这个门牌, 一个字都不许动)
 */
function isNumericContentNP(npText: string): boolean {
  const words = npText.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return false
  const hasNumeral = words.some(w => /^\d+$/.test(w) || NUMERAL_RE.test(w))
  if (!hasNumeral) return false
  if (words.some(w => w === 'number' || w === 'numeral')) return true
  return words.length === 1
}

/**
 * 不定式补语的结束位置 (to + 动词 + 自己的宾语 [+ 尾随介词短语] [+ 并列的不定式])
 *
 * ★ msg-20261203-005 实测补的三个坑:
 *   · "to come inside"     → 动词后面直接跟介词 → 介词本身算宾语 (原来只算到 "come", 留下 "inside and sit ...")
 *   · "for a while"        → 介词短语后面还跟着从属连词 → 一起算进去
 *   · "to sit down and eat"→ 并列的不定式 → 第二个也一起摘
 */
function infinitiveEnd(toks: EnTok[], i: number): number {
  let end = toks[i].e
  let idx = i // 当前最后一个词的下标
  // 代词直接跟在动词后面 ("to take it") —— 没有名词短语, 代词本身就是宾语
  const direct = toks[i + 1]
  if (direct && direct.word && INFINITIVE_OBJ_PRONOUNS.has(lowerTok(direct))) return direct.e

  const np = npSpan(toks, i + 1)
  if (np && np.end > i + 1) {
    end = toks[np.end - 1].e
    idx = np.end - 1
    // 代词宾语 ("to take it" → 别把 "it" 落在外面)
    if (np.end < toks.length && toks[np.end].word && INFINITIVE_OBJ_PRONOUNS.has(lowerTok(toks[np.end]))) {
      end = toks[np.end].e
      idx = np.end
    }
  } else {
    // ★ 动词后面直接跟介词 ("to come inside" / "to sit down") → 介词本身就是宾语
    const k = i + 1
    if (k < toks.length && toks[k].word && EN_PREPOSITIONS.has(lowerTok(toks[k]))) {
      const pp = npSpan(toks, k + 1)
      if (pp && pp.end > k + 1) { end = toks[pp.end - 1].e; idx = pp.end - 1 }
      else { end = toks[k].e; idx = k }
    }
  }
  // 尾随介词短语 ("of the moment" / "at the top of the hill")
  const k = idx + 1
  if (k < toks.length && toks[k].word && EN_PREPOSITIONS.has(lowerTok(toks[k]))) {
    const pp = npSpan(toks, k + 1)
    if (pp && pp.end > k + 1) { end = toks[pp.end - 1].e; idx = pp.end - 1 }
    else end = toks[k].e
  }
  // ★ "for a while" 这种 —— 介词短语后面还跟着一个从属连词 → 一起算进去
  const k2 = idx + 1
  if (k2 < toks.length && toks[k2].word && EN_SUBORDINATORS.has(lowerTok(toks[k2]))) {
    end = toks[k2].e
    idx = k2
  }
  // 嵌套的不定式: "to use the number 42 to mark the bed"
  const m = idx + 1
  if (m < toks.length && toks[m].word && lowerTok(toks[m]) === 'to'
    && m + 1 < toks.length && toks[m + 1].word && !DETERMINER_OR_PRONOUN.has(lowerTok(toks[m + 1]))) {
    end = infinitiveEnd(toks, m + 1)
    idx = m + 1
  }
  // ★ 并列的不定式 ("to sit down and eat") → 第二个也一起摘
  const c = idx + 1
  if (c < toks.length && toks[c].word && (lowerTok(toks[c]) === 'and' || lowerTok(toks[c]) === 'or')) {
    const v = c + 1
    // ★ 只认【常用动词】("to sit down and eat") —— 言语动词 ("... to use the number 42 and asserting that ...")
    //   由它自己的分支去摘, 在这里吞掉会只摘走动词、留下 "that ..." 这种断口。
    if (toks[v] && toks[v].word && COMMON_VERB_FORMS.has(lowerTok(toks[v]))) {
      end = infinitiveEnd(toks, v)
    }
  }
  return end
}

/**
 * TIER2 动词的主语是不是【言语事件】(嘴唇/声音/台词...)。
 *   "her controlled expression suggests that ..." → 主语是"表情" → 不是言语事件 → 不摘
 *   "his lips move as he insists that ..."          → 主语是"嘴唇" → 是言语事件 → 摘
 */
function hasSpeechEventSubject(toks: EnTok[], verbIdx: number): boolean {
  for (let k = verbIdx - 1; k >= 0; k--) {
    const tk = toks[k]
    if (!tk.word) continue
    const w = lowerTok(tk)
    if (SPEECH_EVENT_NOUNS.has(w)) return true
    // ★ 代词主语 = 有人在说话 → 算言语事件
    //   (msg-20261203-005 实测: d18e1#15 "She reveals that Xiaoman has been gone for five years.")
    //   ★ 必须在 NP_STOP_WORDS 判断【之前】: "she" 本身就在 NP_STOP_WORDS 里,
    //     放后面就永远走不到这一步。
    //   ★ "her controlled expression suggests that ..." 不受影响: 扫描先遇到 "expression" (不是代词)
    //     → 继续往前 → 撞上 "her" (限定词, 不是主语代词) → 停 → false。
    if (EN_PRONOUN_SUBJECTS.has(w)) return true
    if (NP_STOP_WORDS.has(w)) return false
  }
  return false
}

/**
 * 从句的起点 —— 前面若是【并列连词 + 同一个言语动词】("... and states that X"),
 *   连 [and + 动词] 一起摘, 否则左边留下 "and states." 这种断口。
 */
function clauseStartFor(toks: EnTok[], verbIdx: number, introIdx: number): number {
  const prev = toks[verbIdx - 1]
  if (!prev || !prev.word) return toks[introIdx].s
  const w = lowerTok(prev)
  if (w !== 'and' && w !== 'or' && w !== 'but' && w !== 'so') return toks[introIdx].s
  // 连词前面再是逗号 → 逗号也一起走
  let start = prev.s
  const before = toks[verbIdx - 2]
  if (before && !before.word && before.w === ',') start = before.s
  return start
}

/**
 * what 从句后面【紧跟逗号】的那个 that/whether 从句。
 *   "reports what she has noticed, that the case edge stopped at forty-one"
 *     → 内容在后面那个 that 从句里 (what 从句本身是"所见事实", 不是被说出来的话)
 *   ★ 只认【逗号后面紧跟】的 that/whether —— 相对从句 ("the case that the nurse dropped")
 *     不会被误认 (它前面没有逗号)。
 */
function findAppendedClauseIntro(toks: EnTok[], from: number): { idx: number; word: string } | null {
  for (let k = from; k < toks.length; k++) {
    const tk = toks[k]
    if (tk.word) continue
    if (tk.w === '.' || tk.w === ';' || tk.w === '!' || tk.w === '?') return null
    if (tk.w !== ',') continue
    let widx = -1
    for (let m = k + 1; m < toks.length; m++) {
      if (toks[m].word) { widx = m; break }
    }
    if (widx < 0) return null
    const w = lowerTok(toks[widx])
    if (w !== 'that' && w !== 'whether') continue
    const cl = clauseSpan(toks, widx + 1)
    if (!cl || !clauseHasComplementPredicate(cl.text)) continue
    return { idx: widx, word: w }
  }
  return null
}

/** 引语词的介词起点 ("about" / "of" / "on" / "regarding" ...) */
const ABOUT_PREPS = new Set(['about', 'of', 'on', 'regarding', 'concerning'])

/**
 * ④ '言语动词 + 宾语 NP + 引语词短语' —— 引语词短语里带着一个【分词/被动从句】时,
 *   那段引语词短语就是"被说出来的那句话"。
 *   "delivers a routine-sounding statement about the night-shift allowance being calculated according to forty-two beds"
 *     → 摘掉 "about the night-shift allowance being calculated according to forty-two beds"
 *   ★ 只在宾语 NP 的中心词是【言语事件名词】(statement / announcement / line ...) 时才认,
 *     否则 "the nurse shows concern about the patient" 这种画面信息会被误摘。
 */
function aboutContentClause(toks: EnTok[], idx: number): { end: number } | null {
  const tk = toks[idx]
  if (!tk || !tk.word) return null
  if (!ABOUT_PREPS.has(lowerTok(tk))) return null
  let sawContent = false
  for (let k = idx + 1; k < toks.length; k++) {
    const t = toks[k]
    if (!t.word) {
      if (t.w === '.' || t.w === ';' || t.w === '!' || t.w === '?') break
      continue
    }
    const w = lowerTok(t)
    if (w === 'being' || w === 'been') {
      const nxt = nextWord(toks, k + 1)
      if (nxt && (looksLikeParticiple(nxt) || knownVerb(nxt))) { sawContent = true; break }
    }
    if (looksLikeParticiple(w) && !looksLikeFiniteVerb(w)) {
      const prev = k > idx + 1 ? lowerTok(toks[k - 1]) : ''
      if (prev && isNounish(prev) && !EN_DETERMINERS.has(prev)) { sawContent = true; break }
    }
  }
  if (!sawContent) return null
  let end = -1
  for (let m = idx + 1; m < toks.length; m++) {
    const t = toks[m]
    if (!t.word) {
      if (t.w === '.' || t.w === ';' || t.w === '!' || t.w === '?') { end = t.s; break }
      continue
    }
    end = t.e
  }
  if (end < 0) return null
  return { end }
}

/** 宾语 NP 的中心词是不是【言语事件名词】 */
function npHeadIsSpeechEvent(npText: string): boolean {
  const words = npText.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return false
  return SPEECH_EVENT_NOUNS.has(words[words.length - 1])
}

/**
 * 摘掉 "V + 从句" 时, 前面那个代词主语要不要一起摘。
 *   "…as she states that X." → 连 "as she" 一起摘 → "…as his lips move." 不留 "as she."
 */
function subjectStartBefore(toks: EnTok[], verbIdx: number): number {
  let idx = verbIdx - 1
  while (idx >= 0 && !toks[idx].word) idx--
  if (idx < 0) return toks[verbIdx].s
  if (!EN_PRONOUN_SUBJECTS.has(lowerTok(toks[idx]))) return toks[verbIdx].s
  let j = idx - 1
  while (j >= 0 && !toks[j].word) j--
  // ★ 只在【从属连词 + 代词主语】("as she states that X") 时连主语一起吞 —— 否则留下 "as she states." 这种断口。
  //   没有从属连词时 ("She reveals that X" / "A poster states that X") 不吞主语:
  //   摘掉主语+动词会掏空句子 ("A poster." / ", attempting to ..." 这种断口), 与 004 口径一致 (只摘从句)。
  if (j >= 0 && EN_SUBORDINATORS.has(lowerTok(toks[j]))) return toks[j].s
  return toks[verbIdx].s
}

/**
 * 分词领的修饰语前面可能有的副词 —— 一起摘掉, 不留 "and then clearly." 这种断口。
 */
function adverbStartBefore(toks: EnTok[], idx: number): number {
  let j = idx - 1
  let start = toks[idx].s
  while (j >= 0) {
    if (!toks[j].word) { j--; continue }
    const w = lowerTok(toks[j])
    if (!VERB_ADVERBS.has(w) && !LEADING_ADVERBS.has(w)) break
    start = toks[j].s
    j--
  }
  return start
}

export interface RestatementCandidate {
  s: number
  e: number
  /** 摘掉的片段原文 (that 从句只记从句本身, 其余记整块) */
  text: string
  kind: 'that-clause' | 'whether-clause' | 'infinitive' | 'numeric-object' | 'about-clause'
}

/**
 * 找出画面描述里"复述台词内容"的引语结构。
 *
 * 四种句法 (★ msg-20261203-005):
 *   ① '<动词> ... that <补语从句>'        → 摘从句 (有限动词: 只摘从句, 留动词; 分词: 整块摘)
 *   ② '<动词> ... whether <名词性从句>'    → 同上
 *   ③ '<分词> <宾语> to <不定式>'          → 整块摘 ("instructing X to use the number 42")
 *   ④ '<分词> <数字内容宾语>'              → 摘动词+宾语 ("repeating the number forty-two")
 *
 * ★ 摘的【范围】按"摘完句子还通不通"来定:
 *   · 分词领的 (instructing / stating / asking) → 它是修饰语 → 连动词带从句整块摘掉
 *   · 有限动词 + 宾语 (repeats the routine statement that X) → 只摘从句, 动词和宾语留着
 *   · 有限动词 + 不定式标记 (to admit that X) → 连 "to" 一起摘, 否则留下 "to admit." 这种断口
 *   · 有限动词 + 没有宾语 (asks whether X) → 连动词带从句一起摘, 否则留下 "asks." 这种断口
 */
export function detectRestatements(src: string): RestatementCandidate[] {
  const toks = tokenizeEn(src)
  const out: RestatementCandidate[] = []
  const covered = (s: number, e: number) => out.some(c => s >= c.s && e <= c.e)

  for (let i = 0; i < toks.length; i++) {
    const tk = toks[i]
    if (!tk.word) continue
    const info = SPEECH_VERB_FORMS.get(lowerTok(tk))
    if (!info) continue
    if (covered(tk.s, tk.e)) continue
    // TIER2 边界动词: 主语不是言语事件 → 不摘 (那多半是叙述者的推测)
    if (info.tier === 2 && !hasSpeechEventSubject(toks, i)) continue

    // 动词后面可能先跟一个宾语名词短语, 再跟补语 ("repeats the routine statement that ...")
    //   ★ 宾语是【代词】时也算 ("tells her that X") —— 代词在 NP_STOP_WORDS 里, npSpan 取不到它。
    const np = npSpan(toks, i + 1, true)
    const pronounObj = !np && !!toks[i + 1] && toks[i + 1].word
      && INFINITIVE_OBJ_PRONOUNS.has(lowerTok(toks[i + 1]))
    const afterIdx = np ? np.end : (pronounObj ? i + 2 : i + 1)
    const after = toks[afterIdx]
    const afterWord = after && after.word ? lowerTok(after) : ''

    // ★ what 从句后面紧跟的那个 that/whether 从句 —— 那才是被说出来的话
    //   "reports what she has noticed, that the case edge stopped at forty-one"
    let introIdx = afterIdx
    let introWord = afterWord
    let whatObject = false
    if (afterWord === 'what') {
      const appended = findAppendedClauseIntro(toks, afterIdx + 1)
      if (appended) { introIdx = appended.idx; introWord = appended.word; whatObject = true }
      else introWord = ''
    }

    // ① that 补语从句 / ② whether 名词性从句 (只认 whether: "if" 多半是条件状语, 摘了会误伤)
    if (introWord === 'that' || introWord === 'whether') {
      const cl = clauseSpan(toks, introIdx + 1)
      if (cl && clauseHasComplementPredicate(cl.text)) {
        const kindLabel = introWord === 'that' ? 'that-clause' : 'whether-clause'
        if (info.kind === 'participle') {
          // 分词领的修饰语 → 连动词带从句整块摘 (前面挂着的副词也一起摘)
          const start = adverbStartBefore(toks, i)
          out.push({ s: start, e: cl.end, text: src.slice(start, cl.end), kind: kindLabel })
        } else {
          const prev = toks[i - 1]
          if (prev && prev.word && lowerTok(prev) === 'to') {
            // "to admit that X" → 连 "to" 一起摘
            out.push({ s: prev.s, e: cl.end, text: src.slice(prev.s, cl.end), kind: kindLabel })
          } else if (np || whatObject || pronounObj) {
            // "repeats the routine statement that X" / "reports what she has noticed, that X"
            //   → 只摘从句, 动词与宾语留着 (否则留下 "reports." 这种断口)
            out.push({ s: clauseStartFor(toks, i, introIdx), e: cl.end, text: src.slice(clauseStartFor(toks, i, introIdx), cl.end), kind: kindLabel })
          } else {
            // 没有宾语:
            //   · "as she states that X" → 连 [as + 代词主语 + 动词] 一起摘 (否则留下 "as she states." 这种断口)
            //   · "She reveals that X" / "A poster states that X" → 只摘从句 (与 004 口径一致:
            //     摘掉主语+动词会把句子掏空 —— "A poster." / ", attempting ..." 这种断口)
            const start = subjectStartBefore(toks, i)
            if (start < toks[i].s) {
              out.push({ s: start, e: cl.end, text: src.slice(start, cl.end), kind: kindLabel })
            } else {
              const cs = clauseStartFor(toks, i, introIdx)
              out.push({ s: cs, e: cl.end, text: src.slice(cs, cl.end), kind: kindLabel })
            }
          }
        }
      }
      continue
    }

    // ③ 不定式补语: "instructing the younger nurse to use the number 42" / "ordering her not to count"
    //    ★ 只对【指令类动词】+【分词形态】动手 —— 有限动词摘掉会把主句掏空 ("as she." )
    if (info.kind === 'participle' && DIRECTIVE_VERBS.has(lowerTok(tk))) {
      // 宾语可能是名词短语, 也可能是代词 ("ordering her not to count")
      let objEnd = i + 1
      if (np) objEnd = np.end
      else if (pronounObj) objEnd = i + 2
      // 宾语后面可能夹一个否定副词 ("her not to count")
      let toIdx = objEnd
      while (toIdx < toks.length && toks[toIdx].word && NEG_ADVERBS.has(lowerTok(toks[toIdx]))) toIdx++
      if (toks[toIdx] && toks[toIdx].word && lowerTok(toks[toIdx]) === 'to'
        && toIdx + 1 < toks.length && toks[toIdx + 1].word
        && COMMON_VERB_FORMS.has(lowerTok(toks[toIdx + 1]))) {
        const infEnd = infinitiveEnd(toks, toIdx + 1)
        const start = adverbStartBefore(toks, i)
        out.push({ s: start, e: infEnd, text: src.slice(start, infEnd), kind: 'infinitive' })
        continue
      }
    }


    if (!np) continue

    // ④ 宾语是"言语事件名词" + 后面跟引语词短语、且短语里带分词内容
    //   → 那段介词短语就是被说出来的那句话
    if (npHeadIsSpeechEvent(np.text)) {
      const pp = aboutContentClause(toks, afterIdx)
      if (pp) {
        const s0 = toks[afterIdx].s
        out.push({ s: s0, e: pp.end, text: src.slice(s0, pp.end), kind: 'about-clause' })
        continue
      }
    }

    // ④ 数字内容宾语: "repeating the number forty-two"
    if (info.kind === 'participle' && isNumericContentNP(np.text)) {
      const endPos = toks[np.end - 1].e
      const start = adverbStartBefore(toks, i)
      out.push({ s: start, e: endPos, text: src.slice(start, endPos), kind: 'numeric-object' })
    }
  }
  return out
}

/** 摘完之后把标点/空格收拾干净 (不留 ", ." / ", and" 这种断口) */
function tidyEnglish(text: string): string {
  return text
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/,\s*([.;:!?])/g, '$1')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\.{2,}/g, '.')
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
 * 英文: 把"把台词内容复述成英文陈述"的那一段摘掉。
 *
 * ★ msg-20261203-004 (原版): 只认 '<引语动词> ... that <补语从句>'。
 * ★ msg-20261203-005 (本次): 补上 '<引语动词> whether <名词性从句>' / '<分词> <宾语> to <不定式>'
 *   / '<分词> <数字内容宾语>' 三种句型 —— ep31 #7 与 #9 就漏在这两种句型上。
 *
 * ★ 只在【本镜有台词】时启用 (调用方传 bodies 非空) —— 没有台词的镜, 这些句法多半是画面描述本身,
 *   摘它是误伤 (而且无台词那套限制项本来就压得住发声)。
 */
export function stripReportedContentClauses(text: string): RestatementScrubResult {
  const src = String(text || '')
  if (!src.trim()) return { text: src, removed: [] }
  const candidates = detectRestatements(src)
  if (!candidates.length) return { text: src, removed: [] }

  const removed: string[] = []
  let out = src
  // 从后往前摘 —— 前面摘掉不会影响后面的坐标
  for (const cand of [...candidates].sort((a, b) => b.s - a.s)) {
    let head = out.slice(0, cand.s).replace(/\s+$/, '')
    let tail = out.slice(cand.e)
    // 前面已经是句号, 后面紧跟的逗号就多余 ("...calls out loudly." + ", attempting ..." → 不要 ",,")
    if (/[.!?]$/.test(head) && /^\s*,/.test(tail)) tail = tail.replace(/^(\s*),\s*/, '$1 ')
    // ★ 整句被摘空 → 句尾那个句号也跟着走 (别留一个光杆 ".")
    //   ("She reveals that X." → 整句没了, 不留 "." )
    if ((!head.trim() || /[.!?]$/.test(head.trim())) && /^\s*[.!?]/.test(tail)) {
      tail = tail.replace(/^\s*[.!?]\s*/, ' ')
    }
    // ② 左边的 "并列连词 + 副词" 一起摘 ("... and calmly explains that X" → 连 "and calmly" 一起走)
    const advTail = /\s+(?:and|or|but|so)\s+(?:then\s+|also\s+)?([a-z]+)\s*$/i.exec(head)
    if (advTail && (VERB_ADVERBS.has(advTail[1].toLowerCase()) || LEADING_ADVERBS.has(advTail[1].toLowerCase()))) {
      head = head.slice(0, advTail.index).replace(/,\s*$/, '')
    }
    // ① 左边并列连词一起摘 ("... and then asking whether ..." → 连 "and then" 一起走)
    const cm = CONNECTOR_TAIL_RE.exec(head)
    if (cm) head = head.slice(0, cm.index).replace(/,\s*$/, '')
    // ② 左边引出副词一起摘 ("..., first stating that X" → 不留 "first," )
    const am = /(^|\s)(first|then|also|next|finally|later|afterwards|subsequently)$/i.exec(head)
    if (am) head = head.slice(0, am.index).replace(/,\s*$/, '')
    // ③ 摘完之后紧跟介词短语 → 前面那个逗号多余 (off-screen, in a calm voice → off-screen in a calm voice)
    if (PP_AFTER_RE.test(tail) && /,\s*$/.test(head)) head = head.replace(/,\s*$/, '')
    removed.push(cand.text)
    out = head + tail
  }
  return { text: tidyEnglish(out).trim(), removed: removed.reverse() }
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
  if (VOICE_ONLY_ROLE_PATTERN.test(role)) return true
  return VOICE_ONLY_APPEARANCE_PATTERN.test(appearance)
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
