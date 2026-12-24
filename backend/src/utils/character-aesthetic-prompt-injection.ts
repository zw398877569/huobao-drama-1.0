/**
 * ★ msg-20261224-006 —— 角色美学 token 的【生成期注入】(生图侧补告警 + 生视频侧补注入)
 *
 * 【为什么要有这个模块】
 *   角色美学 (剧集级档位 / drama.character_aesthetic) 现在只在这两处进 prompt:
 *     · 拆解期老格式 (agents/tools/storyboard-tools.ts) —— 拼进 video_prompt 的 charRoles 段;
 *     · 生图侧生成期 (routes/images.ts) —— 注进『X外貌:』块 + 尾部兜底。
 *   ⇒ 【视频侧生成期】没有任何注入点: H3 新格式 (subject_definitions 一类) 的提示词里
 *     根本不会有角色美学 token ⇒ 用户设了角色美学却看不到效果, 也无从判断是没生效
 *     还是效果不明显 (生产库 video_generations.prompt 命中率极低)。
 *
 * 【口径】(PM msg-20261224-006 拍板; 与生图侧对齐, 不碰档位表 / 不碰产品语义)
 *   1. 只在【生成期】注入 (视频请求发出前的那一份 prompt) ⇒ 落库的 storyboards.video_prompt
 *      与 image_prompt 一个字都不动 ⇒ 换档位后不用重拆, 直接重生成即可生效。
 *   2. 闸门与生图侧同源 (decideShotAesthetic): 无人镜 / 全非人角色 ⇒ 一个字节都不改。
 *   3. 三级策略, 命中即止:
 *      ① 老格式 (general 模板的『角色外观 —— 王生(外貌:…)』) ⇒ 逐角色精确注进真人角色的外貌块;
 *      ② 新格式 (H3 的 subject_definitions 段) ⇒ 整段补一句
 *         (角色 → <Subject N> 的映射不可靠 —— 编号是 LLM 自己写的, 不能按角色名反推 ⇒ 不做逐角色定位);
 *      ③ 兜底 ⇒ 尾部补一句 (与生图侧 ensure 同口径)。
 *
 * ★ 纯函数 (零 DB / 零网络 / 零 LLM) ⇒ 断言台可离线机械判定。
 */
import {
  APPEARANCE_BLOCK_RE,
  decideShotAesthetic,
  type AestheticGateCharacter,
  type AestheticGateTextResult,
} from './character-aesthetic-gate.js'
import { buildNoteClause } from './character-aesthetic-v2.js'

/**
 * 从外貌块前缀里取出角色名。
 *   ★ 三种真实写法都要认得:
 *     ① '王生外貌:…'            (前端镜头图 prompt)            ⇒ '王生'
 *     ② '角色外观 —— 王生(外貌:…)' (general 模板的视频 prompt)  ⇒ '王生'
 *     ③ '…。角色外观(跨镜头保持一致) —— 王生(' ⇒ '王生'
 *   ⇒ 先取最后一个破折号之后, 再在最近的句号处截断, 最后去掉尾部左括号。
 */
function normalizeAppearanceOwner(prefix: string): string {
  let s = String(prefix || '').trim()
  const dash = s.lastIndexOf('——')
  if (dash >= 0) s = s.slice(dash + 2)
  const dot = Math.max(s.lastIndexOf('。'), s.lastIndexOf('.'))
  if (dot >= 0) s = s.slice(dot + 1)
  return s.trim().replace(/[（(【[]+$/g, '').trim()
}

/**
 * 取提示词里所有【角色外貌块】的主人 (角色名)。
 *   ★ 用它做关联表缺行时的兜底: 提示词自己写了『王生外貌:…』⇒ 这个角色就在画面里。
 *   ★ 认不出主人的块 (前缀里没有名字) 直接跳过。
 */
export function extractAppearanceBlockOwners(prompt: string): string[] {
  const src = String(prompt || '')
  if (!src) return []
  const re = new RegExp(APPEARANCE_BLOCK_RE.source, 'g')
  const out: string[] = []
  let m: RegExpExecArray | null
  while ((m = re.exec(src)) !== null) {
    const owner = normalizeAppearanceOwner(m[1] || '')
    if (owner && !out.includes(owner)) out.push(owner)
  }
  return out
}

/**
 * 老格式: 把 token 注进【本镜真人角色】的外貌块 (逐角色精确)。
 *   ★ 认不出主人的块一律不动 (保守: 不冒险给非人角色注入)。
 */
function injectTokensIntoVideoAppearanceBlocks(
  src: string,
  tokens: string,
  characters: AestheticGateCharacter[],
  skippedNonHuman: string[],
): { text: string; injectedCharacters: string[] } {
  const humanByName = new Map<string, AestheticGateCharacter>()
  const allByName = new Map<string, AestheticGateCharacter>()
  for (const c of characters) {
    const key = String(c.name || '').trim()
    if (!key) continue
    allByName.set(key, c)
    if (!c.isNonHuman) humanByName.set(key, c)
  }
  const injectedCharacters: string[] = []
  const re = new RegExp(APPEARANCE_BLOCK_RE.source, 'g')
  const text = src.replace(re, (full: string, prefix: string, colon: string, body: string) => {
    const owner = normalizeAppearanceOwner(prefix)
    const known = allByName.get(owner)
    if (known?.isNonHuman) {
      if (!skippedNonHuman.includes(owner)) skippedNonHuman.push(owner)
      return full
    }
    if (!humanByName.has(owner)) return full
    let cleanBody = String(body || '').replace(/[，,、\s]*$/, '')
    // ★ 老格式的外貌块包在括号里 ('王生(外貌:…)') ⇒ token 插在闭括号【前】, 别甩到括号外
    let closer = ''
    const closeMatch = /([)）])\s*$/.exec(cleanBody)
    if (closeMatch) {
      closer = closeMatch[1]
      cleanBody = cleanBody.slice(0, closeMatch.index).replace(/[，,、\s]*$/, '')
    }
    if (!injectedCharacters.includes(owner)) injectedCharacters.push(owner)
    return `${prefix}外貌${colon}${cleanBody}，${tokens}${closer}`
  })
  return { text, injectedCharacters }
}

/**
 * 新格式 (H3): 在 subject_definitions 段末尾补一句角色美学描述。
 *   ★ 只在该段存在时用; 四段结构 (subject_definitions / detailed_description /
 *     overall_soundscape / non_diegetic_music) 一个字不动, 只在段内追加。
 */
export function appendAestheticToSubjectDefinitions(
  prompt: string,
  tokens: string,
  note?: string | null,
): { text: string; changed: boolean; reason: string } {
  const src = String(prompt || '')
  if (!src) return { text: src, changed: false, reason: 'empty-prompt' }
  const hasTokens = tokens ? src.toLowerCase().includes(String(tokens).toLowerCase()) : false
  const noteClause = buildNoteClause(note)
  if (hasTokens && !noteClause) {
    return { text: src, changed: false, reason: 'already-present' }
  }
  const re = /((?:^|\n)(\s*)subject_definitions\s*:)([\s\S]*?)(?=\n\s*(?:detailed_description|overall_soundscape|non_diegetic_music)\s*:|$)/i
  const m = re.exec(src)
  if (!m) return { text: src, changed: false, reason: 'no-subject-definitions-section' }
  // ★ note 在主体声明段里单独成句 (段内是散文, 不能用『, character note:』这种尾部从句)
  const noteSentence = note ? ` Character note: ${String(note).trim()}.` : ''
  const clause = hasTokens ? noteSentence.trim() : `Character appearance: ${tokens}.${noteSentence}`
  const head = m[1]
  const body = String(m[3] || '').trim()
  const ended = /[.!?。！？]$/.test(body)
  const nextBody = body ? `${body}${ended ? ' ' : '. '}${clause}` : clause
  const next = src.slice(0, m.index) + head + '\n' + nextBody + src.slice(m.index + m[0].length)
  return { text: next, changed: next !== src, reason: 'appended-into-subject-definitions' }
}

/**
 * ★ 主入口 (视频侧): 把角色美学 token 注进【视频提示词】。
 *
 * @param prompt  最终发给 provider 的那份视频提示词 (翻译 / 清洗 / 注入之后)
 * @param tokens  已取好的角色美学正向 token (空串 = 中性/未知 ⇒ 不注入)
 * @param characters 该镜【确实出现】的角色 (来源: storyboard_characters 关联表)
 */
export function injectAestheticIntoVideoPrompt(
  prompt: string,
  tokens: string,
  characters: AestheticGateCharacter[],
  note?: string | null,
): AestheticGateTextResult {
  const src = String(prompt || '')
  const decision = decideShotAesthetic(tokens, characters)
  if (!decision.injected) return { ...decision, text: src }
  const t = decision.tokens
  if (src.toLowerCase().includes(t.toLowerCase())) {
    return { ...decision, injected: false, reason: 'already-present', injectedCharacters: [], text: src }
  }
  const list = Array.isArray(characters) ? characters : []
  const human = list.filter(c => !c.isNonHuman).map(c => String(c.name || '').trim()).filter(Boolean)
  const skippedNonHuman = [...decision.skippedNonHuman]
  // ★ msg-20261224-007 (AC7): note 是【剧级】⇒ 整条 prompt 只拼一次 (M2), 且拼在档位 token 之后。
  const noteClause = buildNoteClause(note)

  // ① 老格式: 逐角色精确注进真人角色的外貌块
  const blocks = injectTokensIntoVideoAppearanceBlocks(src, t, list, skippedNonHuman)
  if (blocks.injectedCharacters.length) {
    return {
      ...decision,
      injected: true,
      reason: `injected-into-${blocks.injectedCharacters.length}-appearance-block(s)`,
      injectedCharacters: blocks.injectedCharacters,
      skippedNonHuman,
      // 档位 token 在角色段里 ⇒ note 仍整条拼一次 (尾部)
      text: `${blocks.text.replace(/[；;，,\s]*$/, '')}${noteClause}`,
    }
  }

  // ② 新格式 (H3): subject_definitions 段末尾补一句 (档位 token + note 一起进段内)
  const subject = appendAestheticToSubjectDefinitions(src, t, note)
  if (subject.changed) {
    return {
      ...decision,
      injected: true,
      reason: 'appended-into-subject-definitions',
      injectedCharacters: human,
      skippedNonHuman,
      text: subject.text,
    }
  }

  // ③ 兜底: 尾部补一句 (与生图侧 ensure 同口径)
  return {
    ...decision,
    injected: true,
    reason: 'appended-at-tail',
    injectedCharacters: human,
    skippedNonHuman,
    text: `${src.replace(/[；;，,\s]*$/, '')}, character appearance: ${t}${noteClause}`,
  }
}

/**
 * ★ msg-20261224-007: 剧级 note 【单独】注入 —— 档位 token 为空时 (中性档) 也要能生效
 *   (用户只写了一句微调、档位留中性 ⇒ 微调不该被静默丢掉)。
 *   ★ 闸门与档位 token 同源: 该镜没有真人角色 ⇒ 不注 (不凭空往没人出现的镜头里塞人物描述)。
 *   ★ 整条 prompt 只拼一次 (M2: 同框多角色不重复)。
 */
export function ensureAestheticNoteInPrompt(
  prompt: string,
  characters: AestheticGateCharacter[],
  note?: string | null,
): AestheticGateTextResult {
  const src = String(prompt || '')
  const clause = buildNoteClause(note)
  const list = Array.isArray(characters) ? characters : []
  const human = list.filter(c => !c.isNonHuman).map(c => String(c.name || '').trim()).filter(Boolean)
  const skippedNonHuman = list.filter(c => c.isNonHuman).map(c => c.name)
  if (!clause) {
    return { tokens: '', injected: false, reason: 'no-note', injectedCharacters: [], skippedNonHuman, text: src }
  }
  if (!list.length) {
    return { tokens: '', injected: false, reason: 'no-characters-in-shot', injectedCharacters: [], skippedNonHuman, text: src }
  }
  if (!human.length) {
    return { tokens: '', injected: false, reason: 'all-characters-non-human', injectedCharacters: [], skippedNonHuman, text: src }
  }
  return {
    tokens: '',
    injected: true,
    reason: 'note-appended-at-tail',
    injectedCharacters: human,
    skippedNonHuman,
    text: `${src.replace(/[；;，,\s]*$/, '')}${clause}`,
  }
}
