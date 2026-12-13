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

/**
 * ★ msg-20261213-007 (AC3): 声音形态 · 后缀形 (【只以声音出现】):
 *   「更夫只以远处画外声出现」/「女子仅用画外音开口」
 *   —— 旧口径只认『画外X / X（画外）/ X画外说』三种形态, 上面的写法一个都不匹配
 *      ⇒ ep41 镜4 的更夫 (只有远处画外声) 被判成在画面里 ⇒ 绑进了角色表 (AC3 要纠正)。
 */
export const VOICE_ONLY_MENTION_AFTER_VOICE_SOUND_PATTERN = /^(?:只|仅|只是|仅是)?(?:以|用|靠)?[^，。；;、]{0,8}?(?:画外声|画外音|画外的声音)/
/** 声音形态 · 后缀形 (【只有声音 / 只闻其声】): 「更夫只有声音」/「更夫只闻其声」 */
export const VOICE_ONLY_MENTION_AFTER_VOICE_ONLY_PATTERN = /^(?:只|仅)(?:有|闻|出)(?:其)?(?:声|音|人声)/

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
      // ★ msg-20261213-007 (AC3): 『只以远处画外声出现』这类写法也算【只有声音】
      || VOICE_ONLY_MENTION_AFTER_VOICE_SOUND_PATTERN.test(after)
      || VOICE_ONLY_MENTION_AFTER_VOICE_ONLY_PATTERN.test(after)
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


// ─── ⑥ 本镜可见度四档（msg-20261211-002 · 单一事实源） ─────────────────────────
//
// 【为什么】(PM 单 msg-20261211-002:『本镜拍得到什么』要有单一事实源)
//   既有判定 (resolveVisibleCategories) 只在【特写 + 部位线索命中】时才裁, 其余一律「判不出 ⇒ 不裁」。
//   ⇒ 背影镜 (ep40 镜3:『女子的完整背影…』) 照样把档案的『翠色鬼脸、满口锯齿』整段带进 prompt;
//     窗后剪影镜 (镜12 / 镜13 的画皮女) 也一样 —— 同一根因产生了多个症状。
//   ⇒ 本段把口径升级为【可见度四档】: 全身正面 / 背影侧影 / 剪影窗影 / 纯道具。
//
// 【四档 ⇒ 可见外貌维度】
//   face_visible       全身正面 / 脸部可见   ⇒ 全部维度 (gender/age/face/hair/body/outfit)
//   back_side_partial 背影 / 侧影 / 局部     ⇒ 不给 face（保留发型/身形/衣着/性别年龄）
//   silhouette         剪影 / 窗影           ⇒ 只留【轮廓与姿态】(gender/age/body)
//   prop_only          纯道具 / 画面无人      ⇒ 不写任何人物词（可见维度 = 空）
//   unknown            判不出                ⇒ visibleCategories = null ⇒【不裁】（保守, 零回归）
//
// ★ 不对称性（沿用 qa-20261210-002 的纪律）: 漏判 = 画面没按分档画（可再修）;
//   误判 = 正常镜被改坏（角色立绘/身份被摘掉）⇒ 拿不准一律不判（判不出 ⇒ 不裁）。
//
// ★ 本段零 import（纯函数）⇒ 可离线断言; 前后端两份实现必须【逐字同语义】
//   （033 单的既有约定: 两份实现 + 断言逐条比对, 防漂移）。
// ★ 档位判定【只看画面描述 + 动作】, 不看台词/result（与既有判据同源）。

/** 本镜可见度档位 */
export type ShotVisibilityTier = 'face_visible' | 'back_side_partial' | 'silhouette' | 'prop_only' | 'unknown'

export interface VisibilityTierResult {
  /** 档位 */
  tier: ShotVisibilityTier
  /** 本镜（或本角色）拍得到的外貌维度; null = 判不出 ⇒ 不裁 */
  visibleCategories: PermanentTraitCategory[] | null
}

/** 纯道具 / 画面无人（整镜级） */
const TIER_NO_PERSON_PATTERN = /画面中?没有人物|屋内没有人物|屋内空无一人|空无一人|没有人物|不见人物|没有完整人影|人物尚未入画|没有人影/

/** 背影 / 侧影（身体朝向; ★ 不含『侧脸』—— 侧脸是【脸可见】） */
const TIER_BACK_SIDE_PATTERN = /背影|背对|背身|侧身|转身离去/

/** 视线动词: 它后面的『背影/轮廓』说的是【别人】, 不是本角色 */
const TIER_GAZE_PATTERN = /紧盯|盯住|凝视|望着|看向|注视|窥视|窥|追看|看着|目睹|端详/

/** 剪影 / 投影式呈现（人物被画成轮廓）—— 与 qa-20261210-002 的呈现方式判定同口径 */
const TIER_SILHOUETTE_NOUN_PATTERN = /剪影|轮廓|虚影|silhouette|shadow/i
const TIER_SILHOUETTE_VERB_PATTERN = /映在|映于|映出|投在|投到|投出|印在|印出|衬在|衬出|透过|显现在|透出|勾勒|勾出/
const TIER_SILHOUETTE_MEDIA_PATTERN = /窗纸|纸窗|窗纱|纱窗|屏风|布帘|纱帘|门帘|纸门|窗玻璃|窗户玻璃/
const TIER_SILHOUETTE_PERSON_PATTERN = /女|她|他|男|人|女子|男子|人物|妇人|少女|少年|\bwoman\b|\bman\b|\bperson\b|\bfigure\b/i
/** 排除语境（照 002 单: 照片 / 反射 / 光影边缘 ⇒ 不是剪影） */
const TIER_SILHOUETTE_EXCLUDE_PATTERN = /照片|合影|相片|图片|墙上|背面|窗外|墙外|门外|镜中|镜里|霓虹|硬币|月光|侧光|逆光|背光|顶光|轮廓光|屏光|台灯|灯光|光线|光影|暖光|冷光|昏黄|晨光|暮光|阳光/

/** 脸部可见的线索（与既有 face 部位线索同口径: 侧脸/颈侧也算脸可见） */
const TIER_FACE_PATTERN = /脸|面孔|面庞|眉|眼|眸|唇|牙|齿|腮|颧|吻|颈侧|侧脸/

/** 局部特写里【身体】部位的线索（含 msg-20261210-047 补的 颈/锁骨 等） */
const TIER_BODY_PATTERN = /手|指|掌|腕|臂|肩|肘|腿|膝|腰|背|指节|手腕|脚踝|颈|脖颈|颈项|喉咙|下颌|锁骨|肩胛/
/** 【发型】线索 */
const TIER_HAIR_PATTERN = /头发|长发|短发|刘海|发髻|鬓|鬓角|发丝|发梢/
/** 【衣着】线索 */
const TIER_OUTFIT_PATTERN = /鞋|靴|足尖|鞋面|鞋跟|袖口|袖|衣角|衣摆|领口|裙摆|裙/

/** 全部维度 */
const TIER_ALL_CATEGORIES: PermanentTraitCategory[] = ['gender', 'age', 'face', 'hair', 'body', 'outfit']
/** 剪影档: 只留【轮廓与姿态】 */
const TIER_SILHOUETTE_CATEGORIES: PermanentTraitCategory[] = ['gender', 'age', 'body']
/** 背影 / 侧影 / 局部: 不给 face, 但发型/身形/衣着/性别年龄留着 */
const TIER_BACK_SIDE_CATEGORIES: PermanentTraitCategory[] = ['gender', 'age', 'hair', 'body', 'outfit']

function tierSplitClauses(text: string): string[] {
  return String(text || '')
    .split(/[，,。；;、！!？?\n]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

/**
 * 这一句是不是【把人物画成剪影/投影】的句子（与 qa-20261210-002 的投影式口径一致）。
 * @param personSubject 指定角色名时, 只认『这句里点了这个角色』的投影句
 */
function tierIsSilhouetteClause(clause: string, personSubject?: string): boolean {
  const c = String(clause || '')
  if (!c) return false
  if (!TIER_SILHOUETTE_NOUN_PATTERN.test(c)) return false
  if (personSubject) {
    if (!c.includes(personSubject)) return false
  } else if (!TIER_SILHOUETTE_PERSON_PATTERN.test(c)) {
    return false
  }
  if (TIER_SILHOUETTE_EXCLUDE_PATTERN.test(c)) return false
  const hasProjection = TIER_SILHOUETTE_VERB_PATTERN.test(c)
    || (TIER_SILHOUETTE_MEDIA_PATTERN.test(c) && c.includes('的'))
  return hasProjection
}

/** 文本里有没有【这个角色自己的】背影/侧影（排除『他在盯着别人的背影』这种） */
function tierHasOwnBackSide(text: string): boolean {
  for (const clause of tierSplitClauses(text)) {
    const m = clause.match(TIER_BACK_SIDE_PATTERN)
    if (!m || typeof m.index !== 'number') continue
    // 视线动词在前 ⇒ 这个『背影』说的是别人, 不是本角色
    if (TIER_GAZE_PATTERN.test(clause.slice(0, m.index))) continue
    return true
  }
  return false
}

/** 文本里能判出的部位维度 */
function tierPartCategories(text: string): PermanentTraitCategory[] {
  const cats = new Set<PermanentTraitCategory>()
  if (TIER_FACE_PATTERN.test(text)) cats.add('face')
  if (TIER_HAIR_PATTERN.test(text)) cats.add('hair')
  if (TIER_BODY_PATTERN.test(text)) cats.add('body')
  if (TIER_OUTFIT_PATTERN.test(text)) cats.add('outfit')
  return [...cats]
}

/**
 * ★ msg-20261211-002: 本镜【可见度档位】（整镜级, 不区分角色）。
 * @returns tier = 档位; visibleCategories = 可见外貌维度（null = 判不出 ⇒ 不裁）
 */
export function resolveVisibilityTier(opts: {
  shotType?: string | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
}): VisibilityTierResult {
  const text = `${opts?.description || ''} ${opts?.action || ''}`
  if (!text.trim()) return { tier: 'unknown', visibleCategories: null }
  if (TIER_NO_PERSON_PATTERN.test(text)) return { tier: 'prop_only', visibleCategories: [] }
  if (tierSplitClauses(text).some(c => tierIsSilhouetteClause(c))) {
    return { tier: 'silhouette', visibleCategories: [...TIER_SILHOUETTE_CATEGORIES] }
  }
  if (tierHasOwnBackSide(text)) {
    return { tier: 'back_side_partial', visibleCategories: [...TIER_BACK_SIDE_CATEGORIES] }
  }
  if (TIER_FACE_PATTERN.test(text)) {
    return { tier: 'face_visible', visibleCategories: [...TIER_ALL_CATEGORIES] }
  }
  const shotType = String(opts?.shotType || '').trim()
  if (shotType && CLOSEUP_SHOT_TYPES.some(t => shotType.includes(t))) {
    const parts = tierPartCategories(text).filter(c => c !== 'face')
    if (parts.length) {
      return {
        tier: 'back_side_partial',
        visibleCategories: [...new Set([...parts, 'age', 'gender'])] as PermanentTraitCategory[],
      }
    }
    // ★ 特写但【没有部位线索】⇒ 脸拍不到（msg-20261210-047 的既有分支, 不得回退）
    return {
      tier: 'back_side_partial',
      visibleCategories: TIER_BACK_SIDE_CATEGORIES.filter(c => c !== 'face'),
    }
  }
  return { tier: 'face_visible', visibleCategories: [...TIER_ALL_CATEGORIES] }
}

/**
 * ★ msg-20261211-002: 本镜【可见度档位】（逐角色）。
 *
 * 【为什么要逐角色】同一镜里可以有不同档位:
 *   ep40 镜13 =『纸窗上的女子轮廓始终不动。王生蹲到窗下…』⇒ 画皮女是【剪影档】, 王生是【正常档】。
 *   整镜一个档会把王生的身份也一起裁掉 ⇒ 必须逐角色判。
 *
 * @param characterName  本镜这个角色的名字（用来定位『他出场的句子』）
 * @param characterNames 本镜所有出镜角色名（用来判断谁是描述里没点名的那个人）
 */
export function resolveCharacterVisibilityTier(opts: {
  shotType?: string | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
  characterName?: string | null | undefined
  characterNames?: string[] | null | undefined
}): VisibilityTierResult {
  const text = `${opts?.description || ''} ${opts?.action || ''}`
  if (!text.trim()) return { tier: 'unknown', visibleCategories: null }
  if (TIER_NO_PERSON_PATTERN.test(text)) return { tier: 'prop_only', visibleCategories: [] }

  const name = String(opts?.characterName || '').trim()
  const names = (opts?.characterNames || []).map(n => String(n || '').trim()).filter(Boolean)
  const clauses = tierSplitClauses(text)
  const myClauses = name ? clauses.filter(c => c.includes(name)) : []

  // ① 剪影: 角色名出现在【投影式】句子里（例: 纸上映出贴在缝外的王生轮廓）
  if (name && myClauses.some(c => tierIsSilhouetteClause(c, name))) {
    return { tier: 'silhouette', visibleCategories: [...TIER_SILHOUETTE_CATEGORIES] }
  }
  // ② 剪影: 描述里没点他的名（写的是『女子』）+ 整镜是剪影呈现 + 他是唯一没被点名的出镜角色
  if (name && myClauses.length === 0 && names.length) {
    const unmentioned = names.filter(n => !clauses.some(c => c.includes(n)))
    if (unmentioned.length === 1 && unmentioned[0] === name
      && clauses.some(c => tierIsSilhouetteClause(c))) {
      return { tier: 'silhouette', visibleCategories: [...TIER_SILHOUETTE_CATEGORIES] }
    }
  }

  // ③ 背影 / 侧影（只看他自己出场的句子; 描述里没点他 ⇒ 用整镜文本）
  const scope = myClauses.length ? myClauses.join(' ') : text
  if (tierHasOwnBackSide(scope)) {
    return { tier: 'back_side_partial', visibleCategories: [...TIER_BACK_SIDE_CATEGORIES] }
  }
  // ④ 脸可见
  if (TIER_FACE_PATTERN.test(scope)) {
    return { tier: 'face_visible', visibleCategories: [...TIER_ALL_CATEGORIES] }
  }
  // ⑤ 局部特写
  const shotType = String(opts?.shotType || '').trim()
  if (shotType && CLOSEUP_SHOT_TYPES.some(t => shotType.includes(t))) {
    const parts = tierPartCategories(scope).filter(c => c !== 'face')
    if (parts.length) {
      return {
        tier: 'back_side_partial',
        visibleCategories: [...new Set([...parts, 'age', 'gender'])] as PermanentTraitCategory[],
      }
    }
    return {
      tier: 'back_side_partial',
      visibleCategories: TIER_BACK_SIDE_CATEGORIES.filter(c => c !== 'face'),
    }
  }
  // ⑥ 人物整体入画 ⇒ 全档案（维持现状）
  return { tier: 'face_visible', visibleCategories: [...TIER_ALL_CATEGORIES] }
}

/**
 * ★ msg-20261211-002: 把【既有可见维度】与【四档可见维度】求交集。
 *
 * ★ 既有判定 (resolveVisibleCategories) 的语义一个字都不动（033 / 047 的契约）,
 *   四档只做【更严】的裁剪 ⇒ 取交集 ⇒ 零回归。
 * · existing = null（判不出 ⇒ 不裁）⇒ 取四档的维度（四档也 null 时同样不裁）
 * · 四档 = null（判不出）⇒ 取既有维度
 * · prop_only 的空数组表示『不写任何人物词』⇒ 由调用方显式处理（trimAppearanceTextByVisibility
 *   把空数组当成『不裁』, 所以这里不做特殊处理, 由调用方判 tier）
 */
export function mergeVisibleCategories(
  existing: PermanentTraitCategory[] | null | undefined,
  tier: PermanentTraitCategory[] | null | undefined,
): PermanentTraitCategory[] | null {
  const ex = Array.isArray(existing) ? existing : null
  const tr = Array.isArray(tier) ? tier : null
  if (ex && !ex.length) return tr
  if (tr && !tr.length) return ex
  if (!ex) return tr
  if (!tr) return ex
  const allow = new Set<string>(tr.map(c => String(c).toLowerCase()))
  return ex.filter(c => allow.has(String(c).toLowerCase()))
}
