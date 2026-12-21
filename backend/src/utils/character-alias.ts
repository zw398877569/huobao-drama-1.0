/**
 * ★ msg-20261208-031 (PM 单 PM_to_DEV_character-alias-20261208-031):
 *   角色【别名】—— 说话人 → 角色 的匹配兜底 (纯函数: 零 import / 不连库 / 不发请求 ⇒ 可离线断言)。
 *
 * 【要解决的洞】drama 32 (聊斋-画皮) EP1 的剧本里有 4 个说话人 (更夫 / 王生 / 鬼 / 画皮女),
 *   但角色表里只有 3 个角色 (画皮女 / 王生 / 更夫) —— 抽取器判定『鬼』与『画皮女』是同一个人,
 *   只留了主称呼。拆解把剧本原始说话人标签『鬼』原样写进 storyboard.dialogue ⇒
 *   配音按标签找角色找不到 ⇒ 回落音色 (音色错配那半由 030 单覆盖)。
 *   ★ 前端没有『新增角色』入口 ⇒ 用户连登记这个称呼的地方都没有 —— 本单用【别名】补这个洞。
 *
 * 【本模块的职责】
 *   ① 别名串的解析 / 归一 / 落库序列化      → parseAliases / serializeAliases
 *   ② 说话人 → 角色 的匹配 (先名字后别名)    → findSpeakerCharacterMatch
 *   ③ 一个别名命中多个角色时的可读说明       → describeAliasAmbiguity
 *
 * 【硬边界 (AC4/AC5)】
 *   - 别名只用于【匹配】; 绝不改写 storyboard.dialogue 原文, 也绝不进任何生图/视频/配音的 prompt。
 *   - 名字命中优先于别名命中; 别名命中走的是与名字命中【完全同一条】代码路径 (用该角色的 voice_style)。
 *   - 旁白 (name='旁白') 不参与别名匹配 —— 别名是给【角色说话人】用的。
 */

/** 一条角色行 (只用到匹配需要的字段; 保持结构化以便离线断言) */
export interface AliasCharacterRow {
  id?: number | null
  name: string
  /** 别名列: JSON 数组字符串, 如 '["鬼","鬼魂"]'; NULL / 空 = 未填 */
  aliases?: string | null
  [key: string]: any
}

/** 别名个数上限 (防止用户把一整段话塞进来) */
export const MAX_ALIAS_COUNT = 20
/** 单个别名长度上限 (超长截断 —— 说话人标签不会有这么长) */
export const MAX_ALIAS_LENGTH = 40
/** 旁白角色名 (默认; 调用方一般会传自己的常量) */
export const DEFAULT_NARRATOR_NAME = '旁白'

/** 用户手填多个别名时的分隔符 (中英文标点 + 换行 + 斜杠) */
const ALIAS_SEPARATORS = /[;；,，、|\/\n\r\t]+/

/**
 * 解析别名串 → 干净的别名数组。
 *   接受三种写法 (用户手填 / 前端提交 / 库里存的 JSON):
 *     - JSON 数组字符串: '["鬼","鬼魂"]'
 *     - 分隔文本:        '鬼；鬼魂' / '鬼, 鬼魂' / '鬼\n鬼魂'
 *     - 单个别名:        '鬼'
 *   规则: 去空白 / 去空串 / 去重 (逐字) / 单条截断到 MAX_ALIAS_LENGTH / 总数截断到 MAX_ALIAS_COUNT。
 *   ★ 非字符串元素一律忽略 (不把数字/对象转成别名)。
 */
export function parseAliases(raw: unknown): string[] {
  const out: string[] = []
  const push = (v: unknown) => {
    if (typeof v !== 'string') return
    const t = v.trim()
    if (!t) return
    const clipped = t.length > MAX_ALIAS_LENGTH ? t.slice(0, MAX_ALIAS_LENGTH) : t
    if (out.includes(clipped)) return
    out.push(clipped)
  }
  const pushAll = (arr: unknown[]) => { for (const x of arr) push(x) }
  const pushSplit = (s: string) => { pushAll(s.split(ALIAS_SEPARATORS)) }

  if (raw === null || raw === undefined) return []
  if (Array.isArray(raw)) {
    pushAll(raw)
    return out.slice(0, MAX_ALIAS_COUNT)
  }
  if (typeof raw !== 'string') return []
  const s = raw.trim()
  if (!s) return []
  // JSON 数组字符串优先 (库里的落库格式)
  if (s.startsWith('[')) {
    try {
      const parsed = JSON.parse(s)
      if (Array.isArray(parsed)) pushAll(parsed)
      else if (typeof parsed === 'string') push(parsed)
      else pushSplit(s)
    } catch {
      pushSplit(s)
    }
    return out.slice(0, MAX_ALIAS_COUNT)
  }
  // JSON 字符串 ('"鬼"') 或普通分隔文本
  try {
    const parsed = JSON.parse(s)
    if (typeof parsed === 'string') push(parsed)
    else if (Array.isArray(parsed)) pushAll(parsed)
    else pushSplit(s)
  } catch {
    pushSplit(s)
  }
  return out.slice(0, MAX_ALIAS_COUNT)
}

/**
 * 落库格式 = JSON 数组字符串 ('["鬼","鬼魂"]')。
 *   空 / 未填 → null (列留 NULL = 未填别名 ⇒ 行为与改动前逐字一致)。
 */
export function serializeAliases(raw: unknown): string | null {
  const list = parseAliases(raw)
  if (!list.length) return null
  return JSON.stringify(list)
}

/** 说话人 → 角色 的匹配结果 */
export type SpeakerMatchKind =
  | 'name'       // 角色名精确命中 (与改动前 chars.find(c => c.name === speaker) 完全一致)
  | 'alias'      // 名字没命中, 别名命中 (唯一一个)
  | 'none'       // 没命中
  | 'ambiguous'  // 一个别名命中多个角色 ⇒ 必须让用户自己解决, 不许静默取第一个

export interface SpeakerMatch {
  kind: SpeakerMatchKind
  /** kind='name'/'alias' → 命中的角色行 (名字命中取第一个, 与改动前逐字一致) */
  character: AliasCharacterRow | null
  /** 命中的角色行 (kind='ambiguous' 时是全部命中的行) */
  matches: AliasCharacterRow[]
  /** kind='alias' 时命中的那个别名 */
  matchedAlias: string | null
}

export interface SpeakerMatchOptions {
  /** 旁白说话人: 只按名字匹配 (别名的角色名), 不参与别名匹配 */
  isNarrator?: boolean
  /** 旁白角色名 (默认 '旁白') */
  narratorName?: string
}

/**
 * ★ [piweb] msg-20261221-008: 把角色的「名字 + 别名」摊平成一个名单。
 *
 * 用途（拆解链路）: `parseRealScriptDialogue(script, characterNames)` 用名单判断"哪些行是台词"。
 *   用户把角色改名为「神秘人」而剧本说话人还是「手后面的声音」时，只要旧名进了 aliases，
 *   这里就能把它当成"已知角色"⇒ 台词行不会被当描述行过滤掉。
 *   ★ 只用于【匹配/过滤】；别名不会被写进任何 prompt（守 character-alias 的硬边界 AC4/AC5）。
 */
export function collectCharacterMatchNames(chars: readonly AliasCharacterRow[]): string[] {
  const out: string[] = []
  for (const c of chars || []) {
    const name = String(c?.name || '').trim()
    if (name && !out.includes(name)) out.push(name)
    for (const a of parseAliases(c?.aliases)) {
      if (!out.includes(a)) out.push(a)
    }
  }
  return out
}

/**
 * ★ [piweb] msg-20261221-008: 说话人 → 【规范角色名】（名字优先，再别名；命中不了返回 null）。
 *
 * 用途: 给拆解 LLM 的 `ctx.script_dialogue` 里把说话人标签统一成角色正式名，
 *   这样"角色改名但剧本没改"也能正确绑定（例: 剧本写「手后面的声音」，角色叫「神秘人」→ 标签换成「神秘人」）。
 *   ★ 只改【送进提示词的说话人标签】，不改 storyboard.dialogue 的台词正文，也不改剧本原文。
 *   ★ 逐字校验只比 text、不比 speaker（dialogue-preservation:checkDialogueVerbatim 口径），所以安全。
 */
export function canonicalSpeakerName(
  chars: readonly AliasCharacterRow[],
  speaker: string,
  opts: SpeakerMatchOptions = {},
): string | null {
  const m = findSpeakerCharacterMatch(chars, speaker, opts)
  if (m.kind === 'none' || m.kind === 'ambiguous') return null
  const name = String(m.character?.name || '').trim()
  return name || null
}

/**
 * 说话人 → 角色 的匹配 (AC3): 【先角色名精确匹配 → 命中不了再按别名匹配】。
 *   - 名字命中优先 (哪怕某个角色名同时是别人的别名)。
 *   - 别名命中唯一一个 → kind='alias' (调用方用该角色的 voice_style, 与名字命中同一条代码路径)。
 *   - 别名命中多个 → kind='ambiguous' (调用方必须给出可读提示, 不许静默取第一个)。
 */
export function findSpeakerCharacterMatch(
  chars: readonly AliasCharacterRow[],
  speaker: string,
  opts: SpeakerMatchOptions = {},
): SpeakerMatch {
  const list = Array.isArray(chars) ? chars : []
  if (opts.isNarrator) {
    const narratorName = opts.narratorName ?? DEFAULT_NARRATOR_NAME
    const hit = list.find((c) => c?.name === narratorName) ?? null
    return { kind: hit ? 'name' : 'none', character: hit, matches: hit ? [hit] : [], matchedAlias: null }
  }
  // ① 角色名精确匹配 (逐字 —— 不 trim, 与改动前 chars.find(c => c.name === speaker) 行为完全一致)
  const byName = list.filter((c) => c?.name === speaker)
  if (byName.length) {
    return { kind: 'name', character: byName[0], matches: byName, matchedAlias: null }
  }
  // ② 名字没命中 → 再按别名匹配 (别名比时会 trim 两边)
  const target = String(speaker ?? '').trim()
  if (!target) return { kind: 'none', character: null, matches: [], matchedAlias: null }
  const hits = list.filter((c) => parseAliases(c?.aliases).includes(target))
  if (hits.length === 1) {
    return { kind: 'alias', character: hits[0], matches: hits, matchedAlias: target }
  }
  if (hits.length > 1) {
    return { kind: 'ambiguous', character: null, matches: hits, matchedAlias: target }
  }
  return { kind: 'none', character: null, matches: [], matchedAlias: null }
}

/**
 * 一个别名命中多个角色时的可读说明 (AC6) —— 让用户自己去角色档案里改别名。
 */
export function describeAliasAmbiguity(
  speaker: string,
  matches: readonly AliasCharacterRow[],
): string {
  const names = (matches || []).map((m) => m?.name || '(未命名角色)').join(' / ')
  return `说话人「${speaker}」命中了多个角色的别名 (${names}), 无法确定该用哪个角色的音色. `
    + `请在角色档案的『别名』里把它改成唯一的说法 (或只留一个角色用这个别名), 然后重新生成配音`
}
