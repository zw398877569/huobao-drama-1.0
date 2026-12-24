/**
 * ★ msg-20261208-029 —— 角色美学注入豁免 (非人角色) · 纯函数闸门
 *
 * 【为什么】
 *   drama.character_aesthetic = 'east-asian' 时, 会往【角色立绘】和【镜头图首/尾帧】注入一段正向 token:
 *     'East Asian facial features, soft jawline, smooth skin texture, almond-shaped eyes, black or dark brown hair'
 *   对真人角色是加分项; 对『翠色鬼面, 皮肤如浸水青布, 满口锯齿』这种设定直接冲突
 *   (会把立绘掰成美颜脸 —— 生产库 image_generations id 855 的 prompt 全文就是证据)。
 *   ⇒ 用户手动把这类角色标记为【非人】⇒ 该角色的立绘与镜头图不再注入这段 token。
 *
 * 【三条口径】
 *   1. 立绘: 角色被标记非人 ⇒ 不注入 (逐角色粒度, 不靠关键词猜测 / 不靠 LLM 推断)。
 *   2. 镜头图: 只有【该镜确实含该角色】才注入 —— 该镜没有角色 ⇒ 一律不注入,
 *      也不允许追加独立的『角色外貌:』描述块 (024 组 D③ 那个"找不到外貌块就追加一段"的兜底, 本单起禁用)。
 *   3. 默认关闭: 没有被标记的角色行为与改动前【逐字一致】(老数据零变化, 存量行不回填)。
 *
 * 【纯函数】零 import / 零 DB / 零网络 / 零 LLM ⇒ 断言台可离线机械判定 (AC6)。
 *   ★ token 串由调用方用 getCharacterAestheticTokens() 取好后传进来 —— 本模块不认识 slug, 只管"注不注"。
 */

/** 本镜出现的一个角色 (名字与 characters.name 一致) */
// ★ msg-20261224-007: note 的拼接句式 (剧级 ⇒ 整条 prompt 只拼一次)
import { buildNoteClause } from './character-aesthetic-v2.js'

export interface AestheticGateCharacter {
  /** 角色名 (与 characters.name 一致) */
  name: string
  /** 是否被用户标记为非人 (null / undefined / false = 未标记 = 按现状注入) */
  isNonHuman?: boolean | null
}

/** 闸门判定结果 (注入与否都留痕 ⇒ AC6 可离线断言) */
export interface AestheticGateDecision {
  /** 最终要注入的 token (空串 = 不注入) */
  tokens: string
  /** 真的注入了没 */
  injected: boolean
  /** 判定原因 (排障 + 离线断言用) */
  reason: string
  /** 参与注入的角色名 */
  injectedCharacters: string[]
  /** 因标记为非人而被跳过的角色名 */
  skippedNonHuman: string[]
}

/** 带最终文本的判定结果 */
export interface AestheticGateTextResult extends AestheticGateDecision {
  text: string
}

/**
 * 【角色外貌块】的正则 —— 与前端 buildShotImagePrompt 的 '；' 分段口径一致。
 *   前端每段形如: '王生外貌:二十二三岁 | 鹅蛋脸, 柳叶眉'
 *   ★ 前缀不允许跨 '，' —— 这样取到的前缀就是【角色名】本身。
 *   ★ '永久外貌(年龄/脸型/...):xxx' 这种拆解期写法不匹配 ('外貌' 后面是 '(' 不是 ':')
 *     ⇒ 不会把拆解期的永久外貌块当角色块误注入。
 */
export const APPEARANCE_BLOCK_RE = /([^，,；;：:]{1,24})外貌([：:])([^；;]*)/g

/**
 * 立绘闸门 —— 角色被标记非人 ⇒ 不注入角色美学正向 token。
 * @param tokens 已取好的角色美学正向 token (空串 = 中性/未知 ⇒ 本来就不注入)
 * @param isNonHuman 用户标记 (默认 false = 按现状注入)
 * @param name 角色名 (只用于留痕)
 */
export function decidePortraitAesthetic(
  tokens: string,
  isNonHuman?: boolean | null,
  name?: string,
): AestheticGateDecision {
  const t = String(tokens || '')
  if (!t) {
    return { tokens: '', injected: false, reason: 'no-aesthetic-tokens', injectedCharacters: [], skippedNonHuman: [] }
  }
  if (isNonHuman) {
    return {
      tokens: '',
      injected: false,
      reason: 'character-marked-non-human',
      injectedCharacters: [],
      skippedNonHuman: name ? [name] : [],
    }
  }
  return {
    tokens: t,
    injected: true,
    reason: 'inject-as-before',
    injectedCharacters: name ? [name] : [],
    skippedNonHuman: [],
  }
}

/**
 * 镜头图闸门 —— 只有【该镜确实含非非人角色】才允许注入。
 * @param tokens 已取好的角色美学正向 token
 * @param characters 该镜【确实出现】的角色 (来自 storyboard_characters 关联表)
 */
export function decideShotAesthetic(
  tokens: string,
  characters: AestheticGateCharacter[],
): AestheticGateDecision {
  const t = String(tokens || '')
  const list = Array.isArray(characters) ? characters : []
  const skippedNonHuman = list.filter(c => c.isNonHuman).map(c => c.name)
  const human = list.filter(c => !c.isNonHuman).map(c => c.name)
  if (!t) {
    return { tokens: '', injected: false, reason: 'no-aesthetic-tokens', injectedCharacters: [], skippedNonHuman }
  }
  if (!list.length) {
    // ★ 无人镜 ⇒ 一律不注入 (AC3: 也不允许追加独立的『角色外貌:』描述块)
    return { tokens: '', injected: false, reason: 'no-characters-in-shot', injectedCharacters: [], skippedNonHuman: [] }
  }
  if (!human.length) {
    return { tokens: '', injected: false, reason: 'all-characters-non-human', injectedCharacters: [], skippedNonHuman }
  }
  return {
    tokens: t,
    injected: true,
    reason: 'inject-into-human-character-blocks',
    injectedCharacters: human,
    skippedNonHuman,
  }
}

/**
 * 把角色美学 token 注进【本镜角色】的外貌描述块。
 *   - 无人镜 / 全是非人角色 ⇒ 一个字节都不改 (不再追加独立块)。
 *   - 混合镜 (真人 + 非人) ⇒ 只给真人角色的外貌块注入, 非人角色的块原样保留。
 *   - 幂等: 提示词里已经有这组 token ⇒ 原样返回。
 */
export function injectAestheticIntoShotPrompt(
  prompt: string,
  tokens: string,
  characters: AestheticGateCharacter[],
): AestheticGateTextResult {
  const src = String(prompt || '')
  const decision = decideShotAesthetic(tokens, characters)
  if (!decision.injected) return { ...decision, text: src }
  const t = decision.tokens
  if (src.toLowerCase().includes(t.toLowerCase())) {
    return { ...decision, injected: false, reason: 'already-present', injectedCharacters: [], text: src }
  }
  const byName = new Map<string, AestheticGateCharacter>()
  for (const c of characters) byName.set(String(c.name || '').trim(), c)
  const hasNonHuman = decision.skippedNonHuman.length > 0
  const injectedCharacters: string[] = []
  const skippedNonHuman = [...decision.skippedNonHuman]
  const re = new RegExp(APPEARANCE_BLOCK_RE.source, 'g')
  const text = src.replace(re, (full: string, prefix: string, colon: string, body: string) => {
    const owner = String(prefix || '').trim()
    const ch = byName.get(owner)
    if (ch?.isNonHuman) {
      // 非人角色 ⇒ 这块一个 token 都不加
      if (!skippedNonHuman.includes(owner)) skippedNonHuman.push(owner)
      return full
    }
    if (!ch && hasNonHuman) {
      // 块的主人认不出来, 而本镜【有】非人角色 ⇒ 保守跳过 (不冒险给非人角色注入)
      if (!skippedNonHuman.includes(owner)) skippedNonHuman.push(owner)
      return full
    }
    const cleanBody = String(body || '').replace(/[，,、\s]*$/, '')
    injectedCharacters.push(owner)
    return `${prefix}外貌${colon}${cleanBody}，${t}`
  })
  if (!injectedCharacters.length) {
    // 没有可注入的角色外貌块 ⇒ 不追加独立块 (AC3)
    return { ...decision, injected: false, reason: 'no-appearance-block', injectedCharacters: [], skippedNonHuman, text: src }
  }
  return {
    ...decision,
    injected: true,
    reason: `injected-into-${injectedCharacters.length}-appearance-block(s)`,
    injectedCharacters,
    skippedNonHuman,
    text,
  }
}

/**
 * 兜底 —— 两道 LLM 工序 (改写 + 翻译) 可能把 token 改写掉, 补一句保证最终提示词里还查得到。
 * ★ 同样受闸门约束: 无人镜 / 全非人 ⇒ 不补 (不凭空往没人出现的镜头里塞人脸描述)。
 *
 * ★ msg-20261224-007 (AC7): 加 note (剧级中文微调的译文) —— 拼在档位 token 【之后】,
 *   整条 prompt 只拼一次 (M2: 同框多角色不重复)。
 *   ★ note 传空 ⇒ 行为与 A0 (msg-20261224-006) 逐字一致。
 */
export function ensureAestheticTokensInShotPrompt(
  prompt: string,
  tokens: string,
  characters: AestheticGateCharacter[],
  note?: string | null,
): AestheticGateTextResult {
  const src = String(prompt || '')
  const decision = decideShotAesthetic(tokens, characters)
  if (!decision.injected) return { ...decision, text: src }
  const t = decision.tokens
  const noteClause = buildNoteClause(note)
  if (src.toLowerCase().includes(t.toLowerCase())) {
    // 档位 token 已在 ⇒ 只有 note 还没拼时才继续 (note 为空 ⇒ 与 A0 逐字一致)
    if (!noteClause) {
      return { ...decision, injected: false, reason: 'already-present', injectedCharacters: [], text: src }
    }
    return {
      ...decision,
      injected: true,
      reason: 'note-appended-at-tail',
      text: `${src.replace(/[；;，,\s]*$/, '')}${noteClause}`,
    }
  }
  return {
    ...decision,
    reason: 'appended-at-tail',
    text: `${src.replace(/[；;，,\s]*$/, '')}, character appearance: ${t}${noteClause}`,
  }
}

/**
 * ★ msg-20261220-001: 角色美学 token 的【逐角色非人豁免】判定 —— 单一事实源。
 *
 *   拆解期的两条链路都调它:
 *     · 镜头图 imagePrompt 的 charDesc 段
 *     · 视频 videoPrompt 的 charRoles 段
 *   ★ 改动前: 只有 image 侧写了内联的非人判断, video 侧没有 ⇒ 非人角色在视频提示词里
 *     照样被注入人骨相 token (两侧不对称 = 隐患)。
 *   ★ 实现直接【委托 decidePortraitAesthetic】—— 豁免语义全项目仍然只此一处,
 *     这里只提供一个【链无关】的入口名 (原来那个名字带 Portrait, 用在视频链路上会误导)。
 *   ★ 本函数只管【要不要注入 token】; 两侧的 escape 行为 (image 不 escape / video escapeXml)
 *     保持原样, 不在本单范围内 (AC4)。
 */
export function decideCharacterAestheticTokens(
  tokens: string,
  isNonHuman?: boolean | null,
  name?: string,
): AestheticGateDecision {
  return decidePortraitAesthetic(tokens, isNonHuman, name)
}

/**
 * ★ msg-20261224-007 (AC11): 角色立绘的【尾部兜底注入】——
 *   立绘 prompt 里的档位 token 是【模板拼进去】的, 两道 LLM 工序 (改写 + 翻译) 可能把它洗掉
 *   ⇒ 在【送给 provider 之前】补一句保证查得到 (与镜头图侧 ensure 同一口径)。
 *   ★ 非人角色不注入 (029 豁免一字不动); ★ note (剧级) 一起补, 整条 prompt 只拼一次。
 *   ★ 立绘其余逻辑一个字不动 —— 本函数只在【送给 provider 之前】多跑一步。
 */
export function ensurePortraitAestheticTokens(
  prompt: string,
  tokens: string,
  isNonHuman: boolean | null | undefined,
  name: string,
  note?: string | null,
): { text: string; injected: boolean; reason: string } {
  const src = String(prompt || '')
  const decision = decidePortraitAesthetic(tokens, isNonHuman, name)
  if (!decision.injected) return { text: src, injected: false, reason: decision.reason }
  const t = decision.tokens
  const noteClause = buildNoteClause(note)
  if (src.toLowerCase().includes(t.toLowerCase())) {
    // 档位 token 还在 ⇒ 只补 note (note 为空 ⇒ 与改动前逐字一致)
    if (!noteClause) return { text: src, injected: false, reason: 'already-present' }
    return {
      text: `${src.replace(/[；;，,\s]*$/, '')}${noteClause}`,
      injected: true,
      reason: 'note-appended-at-tail',
    }
  }
  return {
    text: `${src.replace(/[；;，,\s]*$/, '')}, character appearance: ${t}${noteClause}`,
    injected: true,
    reason: 'appended-at-tail',
  }
}
