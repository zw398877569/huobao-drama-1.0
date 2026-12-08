/**
 * ★ msg-20261208-033 —— 「本镜画面里有谁」判据 (纯函数, 零 import / 零 DB / 零网络 / 零 LLM)
 *
 * 【为什么需要它】
 *   拆解/组装层一直不知道「这一镜画面里到底有谁」⇒ 三组现象:
 *     A. space 类过渡镜的人物外貌项被误剔 (画面里明明有人) → 生图模型凭空编人;
 *     B. 画外音 (「王生（画外）：…」) 被当成出镜角色 → 首尾帧两人同框;
 *     C. 局部特写 (拍鞋) 仍塞整张脸/头发/身材 → 绿脸被要求画进一只鞋里。
 *   三处同源 ⇒ 判据集中在本文件, 拆解层 / 生图侧 / 视频侧共用同一份。
 *
 * 【铁律】
 *   1. 零 import —— 断言台可离线机械判定 (AC9)。
 *   2. 不改任何既有文本: 台词一个字不动、permanent 维度 enum 不变、角色档案原文不动。
 *   3. 判不出来就【不裁】(返回 null / 原样返回) —— 宁可少裁, 不可误伤 (AC7 零回归)。
 *
 * 【与 h3-voice-guard 的口径】
 *   画外判定共用同一份正则 (VOICE_ONLY_ROLE_PATTERN / VOICE_ONLY_APPEARANCE_PATTERN) ——
 *   h3-voice-guard.ts 直接 import 本文件 ⇒ 两边不会写出互相打架的判定 (AC5)。
 */

/**
 * ★ 只有声音、没有实体形象的角色 (旁白 / 广播 / 画外音 …)。
 * ★ 与 h3-voice-guard.ts 的 isVoiceOnlySubject 逐字同源 (那边改为 import 本常量)。
 */
export const VOICE_ONLY_ROLE_PATTERN = /旁白|narrat|voice|广播|画外|off[- ]?screen/i

/** 只有声音的【档案侧】特征 (无实体 / 仅录音 / 只有…声音 / voice-only / no physical) */
export const VOICE_ONLY_APPEARANCE_PATTERN = /无实体|仅录音|只有.{0,4}声音|voice[- ]only|no physical/i

/** permanent.character_traits 的合法 category (5 维 enum + gender; 不新增任何维度) */
export const PERMANENT_TRAIT_CATEGORIES = ['gender', 'age', 'face', 'hair', 'body', 'outfit'] as const
export type PermanentTraitCategory = (typeof PERMANENT_TRAIT_CATEGORIES)[number]

// ─── ① 说话人标签解析 (画外音识别) ─────────────────────────────────────────

export interface ParsedSpeakerLabel {
  /** 去掉括号备注与 markdown 星号后的角色名 */
  name: string
  /** 这一行是不是【画外音 / 只有声音】 */
  offScreen: boolean
  /** 命中的标记原文 (可读, 便于日志与断言) */
  marker: string | null
}

/**
 * 解析说话人标签: 「王生（画外）」→「王生」+ offScreen=true。
 * ★ 括号里的备注一律从【名字】里剔掉 (与既有 stripParenNoise 同口径),
 *   但【先看】括号内容是不是画外标记 —— 判据与 h3-voice-guard 共用同一份正则。
 */
export function parseSpeakerLabel(label: string | null | undefined): ParsedSpeakerLabel {
  const raw = String(label || '').trim()
  if (!raw) return { name: '', offScreen: false, marker: null }
  const noMd = raw.replace(/[*_`~]/g, '').trim()
  let marker: string | null = null
  const parenRe = /[（(]([^）)]*)[)）]/g
  let m: RegExpExecArray | null
  while ((m = parenRe.exec(noMd)) !== null) {
    const inner = m[1] || ''
    if (VOICE_ONLY_ROLE_PATTERN.test(inner)) marker = inner.trim() || marker
  }
  const name = noMd.replace(/[（(][^）)]*[)）]/g, '').trim()
  // 角色名本身就带标记 (例: 「旁白」/「广播」) → 也算画外
  if (!marker && VOICE_ONLY_ROLE_PATTERN.test(name)) marker = name
  return { name: name || noMd, offScreen: !!marker, marker }
}

export interface DialogueSpeakerLine {
  /** 角色名 (去括号 / 去星号) */
  name: string
  /** 台词正文 */
  text: string
  /** 这一行是不是画外音 */
  offScreen: boolean
}

/** 把一段 dialogue 拆成「说话人 + 正文」行 (只读, 不改任何原文) */
export function parseDialogueSpeakerLines(dialogue: string | null | undefined): DialogueSpeakerLine[] {
  const out: DialogueSpeakerLine[] = []
  for (const rawLine of String(dialogue || '').split('\n')) {
    const line = rawLine.trim()
    if (!line) continue
    const m = line.match(/^([^：:]{1,40}?)\s*[：:]\s*(.*)$/)
    if (!m) { out.push({ name: '', text: line, offScreen: false }); continue }
    const parsed = parseSpeakerLabel(m[1])
    const body = m[2].trim()
    // 形态二: 「王生：（画外）她的鞋…」—— 标记写在正文开头
    const lead = body.match(/^[（(]([^）)]*)[)）]\s*(.*)$/)
    let offScreen = parsed.offScreen
    if (!offScreen && lead && VOICE_ONLY_ROLE_PATTERN.test(lead[1] || '')) offScreen = true
    out.push({ name: parsed.name, text: lead ? lead[2] : body, offScreen })
  }
  return out
}

/** 这一段 dialogue 里, 哪些说话人是画外音 (角色名去重) */
export function extractOffScreenSpeakers(dialogue: string | null | undefined): string[] {
  const names = new Set<string>()
  for (const line of parseDialogueSpeakerLines(dialogue)) {
    if (line.offScreen && line.name) names.add(line.name)
  }
  return [...names]
}

// ─── ② 剧本层的画外音索引 (标记被剥掉也能找回) ────────────────────────────

export interface OffScreenScriptLine {
  /** 角色名 */
  name: string
  /** 台词正文 */
  text: string
}

/**
 * 从【剧本原文】扫出所有画外音台词行。
 * ★ 为什么必须从剧本扫: 剧本写的是「**王生（画外）**：她的鞋，怎么不沾灰？」,
 *   但这条标记在下游会被剥掉 (说话人归一 / 括号噪声清理) ⇒ 只看 dialogue 永远读不出画外。
 * ★ 只读剧本原文, 一个字都不改 (AC4: 台词与配音不受影响)。
 */
export function buildOffScreenSpeakerIndex(script: string | null | undefined): OffScreenScriptLine[] {
  const out: OffScreenScriptLine[] = []
  for (const rawLine of String(script || '').replace(/\\n/g, '\n').split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const m = line.match(/^([^：:]{1,40}?)\s*[：:]\s*(.*)$/)
    if (!m) continue
    const parsed = parseSpeakerLabel(m[1])
    if (!parsed.offScreen || !parsed.name) continue
    out.push({ name: parsed.name, text: m[2].trim() })
  }
  return out
}

/** 去空白 + 去标点 (只用于比较两段文字是否同一句) */
function normalizeBody(text: string | null | undefined): string {
  return String(text || '')
    .replace(/[\s\u3000]/g, '')
    .replace(/[，。、；：！？…·「」『』（）()《》〈〉"'""''\-—_/\\]/g, '')
}

/** 两段文字是不是同一句 (宽松: 一段包含另一段, 且短的 ≥4 字) */
function sameBody(a: string, b: string): boolean {
  const x = normalizeBody(a)
  const y = normalizeBody(b)
  if (!x || !y) return false
  if (x === y) return true
  const short = x.length <= y.length ? x : y
  const long = x.length <= y.length ? y : x
  if (short.length < 4) return false
  if (!long.includes(short)) return false
  return short.length / long.length >= 0.6
}

/**
 * 判定本镜哪些角色是【画外音】(不出现在画面里)。
 * 两条来源 (任一命中即算):
 *   ① 本镜台词行自带标记 (「王生（画外）：…」) —— 标记还在时直接认;
 *   ② 本镜台词正文与剧本里的画外音台词逐字对上 —— 标记被剥掉也能找回 (AC5)。
 */
export function resolveOffScreenSpeakers(opts: {
  dialogue: string | null | undefined
  offScreenIndex?: OffScreenScriptLine[]
  /** 本集角色名 (给定则只认本集角色, 避免同名噪声) */
  characterNames?: string[]
}): string[] {
  const known = new Set((opts.characterNames || []).map(n => String(n || '').trim()).filter(Boolean))
  const index = opts.offScreenIndex || []
  const names = new Set<string>()
  for (const line of parseDialogueSpeakerLines(opts.dialogue)) {
    if (!line.name) continue
    if (known.size && !known.has(line.name)) continue
    if (line.offScreen) { names.add(line.name); continue }
    if (!line.text) continue
    const hit = index.some(item => item.name === line.name && sameBody(item.text, line.text))
    if (hit) names.add(line.name)
  }
  return [...names]
}

// ─── ③ 出镜角色过滤 ─────────────────────────────────────────────────────────

/**
 * 从本镜关联的角色里, 剔掉【画外音】角色 (AC4)。
 * ★ 只影响出镜判定 —— 台词与配音不受影响 (画外音角色照样要说话)。
 */
export function filterOffScreenCharacterIds(opts: {
  ids: number[]
  characters: Array<{ id: number; name: string }>
  offScreenNames: string[]
}): { ids: number[]; removed: number[] } {
  const off = new Set((opts.offScreenNames || []).map(n => String(n || '').trim()).filter(Boolean))
  if (!off.size) return { ids: opts.ids || [], removed: [] }
  const removed: number[] = []
  const kept: number[] = []
  for (const id of opts.ids || []) {
    const ch = (opts.characters || []).find(c => c.id === id)
    const name = String(ch?.name || '').trim()
    if (name && off.has(name)) removed.push(id)
    else kept.push(id)
  }
  return { ids: kept, removed }
}

// ─── ④ 本镜拍得到什么 (可见维度) ────────────────────────────────────────────

/** 特写类景别 (只有特写才按「拍得到什么」裁 —— 近景/中景/全景一律不裁) */
export const CLOSEUP_SHOT_TYPES = ['特写', '微距', '局部特写', '大特写']

/** 全身入画 → 人物各维度都拍得到 → 不裁 (保守) */
const WHOLE_PERSON_PATTERN = /全身|整个人|完整出现|完整露出|全身入画|全身镜头|全身貌|整个人物/

/** 部位线索 → 该部位对应的 category (判据是「本镜拍得到什么」, 不是「本镜提到了谁」) */
const PART_CLUE_GROUPS: Array<{ category: PermanentTraitCategory; re: RegExp }> = [
  { category: 'face', re: /脸|面孔|面庞|眉|眼|眸|唇|牙|齿|腮|颧|吻|颈侧|侧脸/ },
  { category: 'hair', re: /头发|长发|短发|刘海|发髻|鬓|鬓角|发丝|发梢/ },
  { category: 'body', re: /手|指|掌|腕|臂|肩|肘|腿|膝|腰|背|指节|手腕|脚踝/ },
  { category: 'outfit', re: /鞋|靴|足尖|鞋面|鞋跟|袖口|袖|衣角|衣摆|领口|裙摆|裙/ },
]

/**
 * 本镜【拍得到的外貌维度】。
 * @returns null = 判不出来 / 本镜是全景中景 / 人物整体入画 ⇒ 【不裁】(保持现状, 零回归)
 */
export function resolveVisibleCategories(opts: {
  shotType?: string | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
}): PermanentTraitCategory[] | null {
  const shotType = String(opts.shotType || '').trim()
  if (!shotType) return null
  if (!CLOSEUP_SHOT_TYPES.some(t => shotType.includes(t))) return null
  const text = `${opts.description || ''} ${opts.action || ''}`
  if (!text.trim()) return null
  if (WHOLE_PERSON_PATTERN.test(text)) return null
  const groups = new Set<PermanentTraitCategory>()
  for (const g of PART_CLUE_GROUPS) {
    if (g.re.test(text)) groups.add(g.category)
  }
  if (!groups.size) return null
  // 年龄 / 性别是【人物整体属性】, 局部特写里也常被引用 ⇒ 保留 (避免把一致性信息裁没)
  groups.add('age')
  groups.add('gender')
  return [...groups]
}

export interface TraitLike {
  category?: string
  value?: string
}

/**
 * 按「本镜拍得到什么」裁 permanent.character_traits。
 * ★ visible = null ⇒ 原样返回 (判不出来就不裁)。
 * ★ category 不在合法枚举里的条目原样保留 (只裁能确定拍不到的维度)。
 */
export function filterTraitsByVisibility<T extends TraitLike>(
  traits: T[] | null | undefined,
  visible: PermanentTraitCategory[] | null | undefined,
): T[] {
  if (!Array.isArray(traits)) return traits || []
  if (!visible || !visible.length) return traits
  const allow = new Set(visible.map(v => String(v).toLowerCase()))
  return traits.filter(t => {
    const cat = String(t?.category || '').trim().toLowerCase()
    if (!cat) return true
    if (!PERMANENT_TRAIT_CATEGORIES.includes(cat as PermanentTraitCategory)) return true
    return allow.has(cat)
  })
}

/**
 * 按「本镜拍得到什么」裁角色档案外貌文本 (characters.appearance_permanent)。
 * ★ 档案格式是 "gender: 女性 | age: 约28岁 | face: 翠色鬼面、满口锯齿 | …" ⇒ 按 category 逐段裁。
 * ★ visible = null ⇒ 原样返回。
 */
export function trimAppearanceTextByVisibility(
  text: string | null | undefined,
  visible: PermanentTraitCategory[] | null | undefined,
): string {
  const raw = String(text || '').trim()
  if (!raw) return raw
  if (!visible || !visible.length) return raw
  const allow = new Set(visible.map(v => String(v).toLowerCase()))
  const parts = raw.split(/[|｜\n]/)
  const kept: string[] = []
  let dropped = 0
  for (const part of parts) {
    const seg = part.trim()
    if (!seg) continue
    const colon = seg.indexOf(':')
    if (colon < 0) { kept.push(seg); continue }
    const cat = seg.slice(0, colon).trim().toLowerCase()
    const value = seg.slice(colon + 1).trim()
    if (!value) { kept.push(seg); continue }
    if (!PERMANENT_TRAIT_CATEGORIES.includes(cat as PermanentTraitCategory)) { kept.push(seg); continue }
    if (allow.has(cat)) kept.push(seg)
    else dropped++
  }
  if (!dropped) return raw
  return kept.join(' | ')
}

// ─── ⑤ 外貌块里按角色切段 (只剔画外音那部分, 不整条清空) ───────────────────

export interface TraitChunk {
  /** 这段写的是哪个角色 (null = 前面没有角色名的引子) */
  name: string | null
  /** 这段的原文 */
  text: string
}

/**
 * 把一条 trait value 按【角色名出现位置】切段。
 *   「画皮女翠色鬼面、满口锯齿；王生清瘦长脸、浓眉」
 *     → [{name:'画皮女', text:'画皮女翠色鬼面、满口锯齿；'}, {name:'王生', text:'王生清瘦长脸、浓眉'}]
 *   「画皮女25岁左右，王生20岁上下」
 *     → [{name:'画皮女', text:'画皮女25岁左右，'}, {name:'王生', text:'王生20岁上下'}]
 */
export function splitTraitValueByCharacterNames(
  value: string | null | undefined,
  names: string[],
): TraitChunk[] {
  const raw = String(value || '')
  if (!raw.trim()) return []
  const usable = (names || [])
    .map(n => String(n || '').trim())
    .filter(n => n.length >= 2)
    .sort((a, b) => b.length - a.length)
  if (!usable.length) return [{ name: null, text: raw }]
  const hits: Array<{ index: number; name: string }> = []
  for (const name of usable) {
    let from = 0
    for (;;) {
      const idx = raw.indexOf(name, from)
      if (idx < 0) break
      hits.push({ index: idx, name })
      from = idx + name.length
    }
  }
  hits.sort((a, b) => a.index - b.index)
  if (!hits.length) return [{ name: null, text: raw }]
  const chunks: TraitChunk[] = []
  if (hits[0].index > 0) chunks.push({ name: null, text: raw.slice(0, hits[0].index) })
  for (let i = 0; i < hits.length; i++) {
    const start = hits[i].index
    const end = i + 1 < hits.length ? hits[i + 1].index : raw.length
    chunks.push({ name: hits[i].name, text: raw.slice(start, end) })
  }
  return chunks
}

/**
 * 剔掉画外音角色那部分, 保留真正出镜角色的部分 (AC4)。
 * ★ 只剔该角色对应的段 —— 不整条清空。
 * @returns 剔完后的 value (空串 = 这条整个是画外音角色的 → 调用方应删掉这条 trait)
 */
export function removeOffScreenPartsFromTraitValue(
  value: string | null | undefined,
  offScreenNames: string[],
  allCharacterNames: string[],
): string {
  const raw = String(value || '')
  if (!raw.trim()) return raw
  const off = new Set((offScreenNames || []).map(n => String(n || '').trim()).filter(Boolean))
  if (!off.size) return raw
  const chunks = splitTraitValueByCharacterNames(raw, allCharacterNames || [])
  const kept = chunks.filter(c => !(c.name && off.has(c.name)))
  if (kept.length === chunks.length) return raw
  return kept.map(c => c.text).join('').replace(/[，,；;]\s*$/, '').trim()
}

/**
 * 从 permanent.character_traits 里剔掉画外音角色的部分。
 * ★ 剔空的那条 trait 直接删掉; 其它 trait 一个字节都不改。
 */
export function removeOffScreenPartsFromTraits<T extends TraitLike>(
  traits: T[] | null | undefined,
  offScreenNames: string[],
  allCharacterNames: string[],
): T[] {
  if (!Array.isArray(traits)) return traits || []
  const off = (offScreenNames || []).map(n => String(n || '').trim()).filter(Boolean)
  if (!off.length) return traits
  const out: T[] = []
  for (const trait of traits) {
    const value = String(trait?.value || '')
    const next = removeOffScreenPartsFromTraitValue(value, off, allCharacterNames || [])
    if (!next.trim()) continue
    if (next === value) { out.push(trait); continue }
    out.push({ ...trait, value: next })
  }
  return out
}

// ─── ⑥ 落库列 (storyboards.off_screen_speakers) ─────────────────────────────

/** 把 storyboards.off_screen_speakers 列 (JSON 数组字符串) 解析成名字数组 */
export function parseOffScreenSpeakers(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.map(x => String(x || '').trim()).filter(Boolean)
    return []
  } catch {
    // 兼容逗号分隔的旧写法
    return String(raw).split(/[,，;；]/).map(x => x.trim()).filter(Boolean)
  }
}

/** 序列化成落库用的 JSON 数组字符串 (空数组 ⇒ null) */
export function serializeOffScreenSpeakers(names: string[] | null | undefined): string | null {
  const arr = (names || []).map(n => String(n || '').trim()).filter(Boolean)
  if (!arr.length) return null
  return JSON.stringify([...new Set(arr)])
}

/**
 * permanent.character_traits 的统一裁剪入口 (AC4 + AC6 一起做)。
 *   ① 剔掉画外音角色那部分 (只剔他那一段, 不整条清空);
 *   ② 按【本镜拍得到什么】剔掉拍不到的维度 (判不出 ⇒ 不裁)。
 * ★ 场景类 trait (scene_aesthetic 等) 一个字节都不动。
 */
export function applyVisibilityAndOffScreenToPermanent<T extends { character_traits?: TraitLike[] }>(
  permanent: T | null,
  opts: {
    visibleCategories?: PermanentTraitCategory[] | null
    offScreenNames?: string[]
    allCharacterNames?: string[]
  },
): T | null {
  if (!permanent) return null
  if (!Array.isArray(permanent.character_traits)) return permanent
  let traits = permanent.character_traits
  traits = removeOffScreenPartsFromTraits(traits, opts.offScreenNames || [], opts.allCharacterNames || [])
  traits = filterTraitsByVisibility(traits, opts.visibleCategories || null)
  return { ...permanent, character_traits: traits }
}

// ─── ⑦ prompt 侧: 让模型看得懂「谁在这一镜是画外音」 (AC13) ──────────────────

/**
 * 剧本【原始行】→ 喂给模型的说话人标签。
 * ★ 只保留【画外标记】(（画外）/（画外音）/（off-screen）), 其它括号备注照旧剥掉
 *   (状态备注如「（合上书卷,抬眼）」是剧本行文, 不是出镜信息)。
 * ★ 作用: step1/step2 的模型能直接读到「这一句是画外音」⇒ 判「本镜画面里有谁」(AC13)。
 */
export function promptSpeakerLabel(rawLine: string | null | undefined, fallbackName: string): string {
  const raw = String(rawLine || '').trim()
  const m = raw.match(/^([^：:]{1,40}?)\s*[：:]\s*(.*)$/)
  if (!m) return fallbackName
  const parsed = parseSpeakerLabel(m[1])
  let marker: string | null = parsed.marker
  if (!marker) {
    // 形态二: 「王生：（画外）她的鞋…」—— 标记写在正文开头
    const lead = m[2].match(/^[（(]([^）)]*)[)）]/)
    if (lead && VOICE_ONLY_ROLE_PATTERN.test(lead[1] || '')) marker = lead[1].trim()
  }
  if (!marker) return fallbackName
  const name = parsed.name && !/[（(]/.test(parsed.name) ? parsed.name : fallbackName
  if (!name || name === marker) return name || fallbackName
  return `${name}（${marker}）`
}

/**
 * 剥掉说话人标签里的【画外标记】括号 (只剥命中画外标记的那一个括号, 其它括号备注原样保留)。
 */
export function stripOffScreenMarkerFromSpeakerLabel(label: string | null | undefined): string {
  return String(label || '').replace(/[（(]([^）)]*)[)）]/g, (full, inner) => (
    VOICE_ONLY_ROLE_PATTERN.test(String(inner || '')) ? '' : full
  ))
}

/**
 * 剥掉台词里【每一行说话人】的画外标记 (落库口径, AC5 的「另存一个可读字段」分支)。
 * ★ 台词正文与说话人名逐字不变 ⇒ 时长字数 / 逐字校验 / 配音角色名与改动前逐字一致;
 *   「（画外）」这条信息改由 storyboards.off_screen_speakers 这一列承载。
 */
export function stripOffScreenMarkersFromDialogue(dialogue: string | null | undefined): string {
  return String(dialogue || '')
    .split('\n')
    .map(line => {
      const m = line.match(/^(\s*)([^：:]{1,40}?)(\s*[：:].*)$/)
      if (!m) return line
      const speaker = stripOffScreenMarkerFromSpeakerLabel(m[2])
      return `${m[1]}${speaker}${m[3]}`
    })
    .join('\n')
}

// ─── ⑧ 画外音判定口径 v2 (msg-20261208-035) ──────────────────────────────────

/**
 * ★ msg-20261208-035 (用户 2026-12-08 拍板「b 方案」):
 *   台词说话人标签里的「（画外）/（画外音）/（off-screen）」【只修饰这一句的声音来自画外】,
 *   【不修饰人物是否出镜】—— 人物是否出镜一律按【本镜画面描述】判。
 *
 *   实测现场 (drama 33 / ep40 shot13): 台词写「王生（画外）：窗上那个影, 不像个人。」
 *   但画面描述写「王生蹲在窗下阴影里, 用手指抠住窗纸边缘」⇒ 人【在画面里】, 声音来自画外。
 *   旧口径 (033) 一律按「不在画面里」处理 ⇒ permanent 里存着他的 5 项外貌、关联表却是空的 ⇒
 *   生图 prompt 里没有他 ⇒ 模型凭空编一张脸 (用户实机看到的「AI 编出来的角色」)。
 *
 *   判据 (本文件, 纯函数 / 零 import / 零 DB / 零网络 / 零 LLM):
 *     ① 画面描述里【可见形态】提到角色 ⇒ 他在画面里 (进 character_ids 关联 + 外貌进 prompt);
 *     ② 画面描述里【只有声音形态】(「画外王生压低声音发问」/「王生（画外）低声开口」) ⇒ 他不在画面里;
 *     ③ 台词标了画外、但画面描述里他【可见】⇒ 以画面为准 (画外标记被推翻) + WARN 留痕;
 *     ④ 台词标了画外、画面描述里【完全没提到】他 ⇒ 按不在画面处理 (033 的保护), 名单单独可查。
 */

/** 声音形态 · 前缀形: 「画外王生压低声音发问」/「画外音的王生」 */
export const VOICE_ONLY_MENTION_BEFORE_PATTERN = /画外(?:音)?(?:的)?\s*$/
/** 声音形态 · 后缀形 (带括号): 「王生（画外）低声开口」/「王生(画外音)」 */
export const VOICE_ONLY_MENTION_AFTER_PATTERN = /^[（(]\s*画外(?:音)?\s*[)）]/
/** 声音形态 · 后缀形 (无括号): 「王生画外说」/「王生画外的声音」 */
export const VOICE_ONLY_MENTION_AFTER_BARE_PATTERN = /^画外(?:音)?(?:的)?\s*(?:声音|说|问|答|道|开口|低语|喊|呼|念|讲)/

export interface CharacterVisibility {
  id: number
  name: string
  /** 本镜画面描述/动作里提到了这个角色 */
  mentioned: boolean
  /** 只以【声音形态】出现 (「画外王生…」) ⇒ 不在画面里 */
  voiceOnly: boolean
  /** 按本镜画面描述判定: 他在画面里 */
  onScreen: boolean
}

export interface ShotVisibility {
  /** 每个角色的出镜判定 */
  visibility: CharacterVisibility[]
  /** 画面描述里只有声音形态 ⇒ 不出镜 (关联表与外貌块都剔掉) */
  voiceOnlyNames: string[]
  /** 按画面描述判定在画面里 */
  onScreenNames: string[]
  /** 台词标了画外、但画面描述里他【可见】⇒ 画外标记被推翻 (以画面为准) */
  overriddenOffScreenNames: string[]
  /** 台词标了画外、画面描述里【完全没提到】他 ⇒ 按不在画面处理 (033 的保护) */
  markerOnlyNames: string[]
}

/**
 * 把【本镜画面描述】里对某个角色的提及分成【可见形态】与【声音形态】。
 * ★ 名字 <2 个字不参与匹配 (1 个字容易误命中, 与 storyboard-rules 的既有口径一致)。
 */
function classifyNameMentions(text: string, name: string): { mentioned: boolean; allVoiceOnly: boolean } {
  if (!name || name.length < 2) return { mentioned: false, allVoiceOnly: false }
  let from = 0
  let mentioned = false
  let allVoiceOnly = true
  for (;;) {
    const idx = text.indexOf(name, from)
    if (idx < 0) break
    from = idx + name.length
    mentioned = true
    const before = text.slice(Math.max(0, idx - 12), idx)
    const after = text.slice(idx + name.length, idx + name.length + 12)
    const voiceOnly = VOICE_ONLY_MENTION_BEFORE_PATTERN.test(before)
      || VOICE_ONLY_MENTION_AFTER_PATTERN.test(after)
      || VOICE_ONLY_MENTION_AFTER_BARE_PATTERN.test(after)
    if (!voiceOnly) allVoiceOnly = false
  }
  return { mentioned, allVoiceOnly }
}

/**
 * ★ msg-20261208-035: 本镜出镜判定 —— 「（画外）」只修饰声音来源, 是否出镜按本镜画面描述判。
 * @param offScreenNames 台词/剧本里被标了画外的角色 (【声音来源】标记, 与是否出镜无关)
 */
export function resolveShotVisibility(opts: {
  description?: string | null
  action?: string | null
  characters: Array<{ id: number; name: string }>
  offScreenNames?: string[]
}): ShotVisibility {
  const text = `${opts.description || ''} ${opts.action || ''}`
  const marked = new Set((opts.offScreenNames || []).map(n => String(n || '').trim()).filter(Boolean))
  const visibility: CharacterVisibility[] = []
  for (const ch of opts.characters || []) {
    const name = String(ch?.name || '').trim()
    if (!name) continue
    const m = classifyNameMentions(text, name)
    const voiceOnly = m.mentioned && m.allVoiceOnly
    visibility.push({
      id: ch.id,
      name,
      mentioned: m.mentioned,
      voiceOnly,
      onScreen: m.mentioned && !voiceOnly,
    })
  }
  const voiceOnlyNames = visibility.filter(v => v.voiceOnly).map(v => v.name)
  const onScreenNames = visibility.filter(v => v.onScreen).map(v => v.name)
  const overriddenOffScreenNames = visibility.filter(v => v.onScreen && marked.has(v.name)).map(v => v.name)
  const markerOnlyNames = visibility.filter(v => marked.has(v.name) && !v.mentioned).map(v => v.name)
  return { visibility, voiceOnlyNames, onScreenNames, overriddenOffScreenNames, markerOnlyNames }
}

export interface OnScreenLinkPlan {
  /** 最终落库的 character_ids */
  ids: number[]
  /** 自动补上的 (画面描述里可见、但没进关联表) */
  added: Array<{ id: number; name: string }>
  /** 提到了但证据不足 (没有 id、没有外貌项) ⇒ 不自动补, 交人工确认 */
  needReview: Array<{ id: number; name: string }>
}

/**
 * ★ msg-20261208-035 (AC4): 落库自检 —— 画面描述里【可见】提到角色却没进关联表 ⇒ 自动补 + 留痕。
 * ★ 自动补的证据门槛 (宁可不补, 不可凭空加人 —— 033 的教训):
 *   ① 模型自己在 character_ids 里声明过他; 或
 *   ② 本镜 permanent 里有【他本人的】外貌项 (按档案文本逐段比对归因 —— 不是「本镜有人物外貌项」就算他)。
 *   两者都没有 ⇒ 只报 needReview (人工确认), 不自动补。
 */
export function resolveOnScreenLinkPlan(opts: {
  visibility: CharacterVisibility[]
  /** 已经算好的 character_ids (剔掉画外音之后) */
  characterIds: number[]
  /** 模型在 step2 里声明的 character_ids */
  declaredIds?: number[]
  /** 本镜 permanent 的人物外貌项 (用来判断本镜画的是谁) */
  traits?: Array<{ category?: string; value?: string }>
  /** 角色档案外貌文本 (characters.appearance_permanent) —— 用来把外貌项归因到具体角色 */
  appearances?: Array<{ id: number; name: string; appearance?: string }>
  /** character_entry 类过渡镜: 人物尚未入画 ⇒ 一律不补 (015/016 的硬约束) */
  skip?: boolean
}): OnScreenLinkPlan {
  const ids = [...(opts.characterIds || [])]
  const added: Array<{ id: number; name: string }> = []
  const needReview: Array<{ id: number; name: string }> = []
  if (opts.skip) return { ids, added, needReview }
  const declared = new Set((opts.declaredIds || []).map(Number).filter(Boolean))
  const traits = opts.traits || []
  const appearanceOf = (id: number): string => {
    const hit = (opts.appearances || []).find(a => a.id === id)
    return String(hit?.appearance || '')
  }
  const hasOwnTraitEvidence = (id: number): boolean => {
    const appearance = appearanceOf(id)
    if (!appearance) return false
    return traits.some(t => traitBelongsToCharacter(t?.value, appearance))
  }
  for (const v of opts.visibility || []) {
    if (!v.onScreen) continue
    if (ids.includes(v.id)) continue
    if (declared.has(v.id) || hasOwnTraitEvidence(v.id)) {
      ids.push(v.id)
      added.push({ id: v.id, name: v.name })
    } else {
      needReview.push({ id: v.id, name: v.name })
    }
  }
  return { ids, added, needReview }
}

/**
 * ★ msg-20261208-035: 本镜 permanent 里的某个外貌项到底是谁的?
 *   档案格式 = "gender: 男 | age: 约二十岁上下 | face: 清瘦长脸…" ⇒ 按【分段】逐个比对。
 *   ★ 长度门槛 4: 「黑发」这种太短的片段会同时命中多个角色 ⇒ 不算证据。
 */
export function traitBelongsToCharacter(
  traitValue: string | null | undefined,
  appearance: string | null | undefined,
): boolean {
  const v = String(traitValue || '').trim()
  const a = String(appearance || '').trim()
  if (!v || !a || v.length < 4) return false
  if (a.includes(v)) return true
  for (const seg of a.split(/[|｜\n]/).map(s => s.trim()).filter(Boolean)) {
    const colon = seg.indexOf(':')
    const val = (colon >= 0 ? seg.slice(colon + 1) : seg).trim()
    if (!val || val.length < 4) continue
    if (val === v || val.includes(v) || v.includes(val)) return true
  }
  return false
}

