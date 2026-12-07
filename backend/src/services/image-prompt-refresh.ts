/**
 * ★ msg-20261207-024 组 B —— 『按当前剧集画风重刷本集全片 image_prompt』的纯逻辑层。
 *
 * 【为什么需要它】
 *   用户改了剧集画风之后, 已落库镜头的 image_prompt 里还写着【旧画风的 token】⇒ 同一集里
 *   新旧两套画风混着用; 而项目里根本没有"把旧 token 换成新 token"的入口 (只能整集重跑拆解, 烧 token)。
 *
 * 【这个模块做什么 (纯函数: 零 DB / 零网络 / 零 LLM / 零生成请求)】
 *   ① base   —— 优先用库里已有的 image_prompt (它已经含角色外貌 / 场景 / 氛围 / no text 等既有内容,
 *               一字不动); 没有才用 permanent + description + plot_state 重新拼一条。
 *   ② 剥旧画风 —— 把【所有画风的 token】从 base 里剥掉 (旧画风 token + 旧电影感尾巴一起消失)。
 *   ③ 剥相冲词 —— 只对【风格位】(permanent.scene_aesthetic) 那几条, 剥掉与【新画风】相冲的画风词。
 *   ④ 加新画风 —— 追加【新画风】自己的镜头 token。
 *
 * ★ 零扣费: 本模块不调 LLM、不请求任何生成接口、不生图。改完提示词后画面要变, 仍需用户自己
 *   去点批量生图 (那一步扣费) —— 本单不新增任何扣费入口。
 */
import {
  resolveVisualStyle,
  splitStyleTokens,
  stripConflictingStyleWords,
  styleVocabulary,
  styleWordLexicon,
} from '../utils/visual-style-prompt.js'

export interface PermanentBlock {
  traits: string[]
  sceneAesthetic: string[]
  shotType?: string
  angle?: string
  movement?: string
}

export interface RefreshShotInput {
  /** 库里已有的 image_prompt (优先用它当底 —— 既有内容一字不动) */
  imagePrompt?: string | null
  /** image_prompt_permanent (JSON 字符串或已解析对象) */
  permanent?: string | Record<string, any> | null
  description?: string | null
  plotState?: string | null
  /** drama.style */
  style?: string | null
}

export interface RefreshShotResult {
  prompt: string
  styleSlug: string
  styleLabel: string
  styleTokens: string
  /** 被剥掉的旧画风 token */
  removedStyleTokens: string[]
  /** 被剥掉的【旧画风痕迹】(风格位里的中文画风名 / 画风词) */
  removedStyleWords: string[]
  /** 与传入的旧 prompt 相比是否真的变了 */
  changed: boolean
}

/**
 * 解析 image_prompt_permanent。
 * ★ 兼容两种历史形态: character_traits 元素可能是字符串, 也可能是 { category, value } 对象
 *   (拆解期 V3 schema 输出的是对象, 早期数据是字符串) —— 两种都要能读。
 */
export function parsePermanentBlock(raw?: string | Record<string, any> | null): PermanentBlock | null {
  if (!raw) return null
  let obj: any = raw
  if (typeof raw === 'string') {
    try { obj = JSON.parse(raw) } catch { return null }
  }
  if (!obj || typeof obj !== 'object') return null
  const traits: string[] = Array.isArray(obj.character_traits)
    ? obj.character_traits
        .map((t: any) => (typeof t === 'string' ? t : (t?.value ?? '')))
        .map((t: any) => String(t || '').trim())
        .filter(Boolean)
    : []
  const sceneAesthetic: string[] = Array.isArray(obj.scene_aesthetic)
    ? obj.scene_aesthetic.map((x: any) => String(x ?? '').trim()).filter(Boolean)
    : []
  return {
    traits,
    sceneAesthetic,
    shotType: obj.shot_type_ref ? String(obj.shot_type_ref) : undefined,
    angle: obj.angle ? String(obj.angle) : undefined,
    movement: obj.movement ? String(obj.movement) : undefined,
  }
}

/**
 * permanent → 文本 (与拆解期 permanentToText 同口径: 外貌 | 场景氛围 | 摄影参数)。
 * ★ 顺序逐字对齐 services/llm-schema-validator.ts 的 permanentToText —— 两处口径不能分叉。
 */
export function permanentBlockToText(block: PermanentBlock | null): string {
  if (!block) return ''
  const parts: string[] = []
  if (block.traits.length) parts.push(block.traits.join(' | '))
  if (block.sceneAesthetic.length) parts.push(block.sceneAesthetic.join(' '))
  if (block.shotType) parts.push(block.shotType)
  if (block.angle) parts.push(block.angle)
  if (block.movement) parts.push(block.movement)
  return parts.join('。')
}

/**
 * 从一段文本里剥掉【所有画风 token】(旧的画风 token + 旧电影感尾巴)。
 *
 * ★ 长词优先: 'heavy 35mm film grain' 先被剥, 短词 'film grain' 就不会再把剩下的碎片剥出半句。
 * ★ 顺带清掉 023 之前前端拼的 '# 风格: ' 残骸 (token 被剥后它会剩一个空标签)。
 */
export function stripStyleTokensFromText(text: string): { text: string; removed: string[] } {
  const src = String(text || '')
  if (!src) return { text: src, removed: [] }
  const removed: string[] = []
  let out = src
  const tokens = [...new Set(styleVocabulary())].sort((a, b) => b.length - a.length)
  for (const token of tokens) {
    if (!token) continue
    const re = new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
    if (!re.test(out)) continue
    out = out.replace(re, '')
    removed.push(token)
  }
  // 023 之前前端拼的 '# 风格: xxx' —— token 剥完后只剩一个空标签, 顺手去掉
  out = out.replace(/(?:^|[，,。；;])\s*#?\s*风格\s*[:：]?\s*/g, (m, p1) => (p1 ? p1 : ''))
  return { text: tidyPromptText(out), removed }
}

/** 收尾: 去掉空段 / 重复标点 / 尾巴上的悬空分隔符 (不改一个字的内容) */
export function tidyPromptText(text: string): string {
  let out = String(text || '')
  out = out.replace(/[，,]\s*(?=[，,。；;])/g, '')
  out = out.replace(/\s+([。；;，,])/g, '$1')
  out = out.replace(/([。；;]\s*){2,}/g, '。')
  out = out.replace(/^[。；;，,\s]+/, '')
  out = out.replace(/[。；;，,\s]+$/, '')
  out = out.replace(/[ \t]{2,}/g, ' ')
  return out.trim()
}

/**
 * 主入口: 重组一镜的 image_prompt (只动画风相关内容, 其它内容一字不动)。
 */
export function refreshShotImagePrompt(input: RefreshShotInput): RefreshShotResult {
  const def = resolveVisualStyle(input.style)
  const block = parsePermanentBlock(input.permanent)
  const existing = String(input.imagePrompt || '').trim()
  const rebuilt = [
    permanentBlockToText(block),
    String(input.description || '').trim(),
    String(input.plotState || '').trim(),
  ].filter(Boolean).join('。')
  const base = existing || rebuilt

  // ① 剥掉【英文画风 token】(老数据里可能写死过) + 旧电影感尾巴
  const stripped = stripStyleTokensFromText(base)
  // ② 清理【风格位】: 把风格位里所有【已知画风词】(中文画风名 / 画风词) 剥掉 ——
  //   ★ 旧画风痕迹一律不留 (不只剥与新画风相冲的那几个): 换画风之后, 风格位里那句
  //   『老港片风格』/『写实乡土电影风格』之类必须一起走, 否则新图里两套画风继续混着。
  //   只动【风格位那几条】(scene_aesthetic), 主体描述 / 台词 / 神态 一字不动。
  const lexicon = styleWordLexicon()
  const removedStyleWords: string[] = []
  let text = stripped.text
  for (const entry of block?.sceneAesthetic ?? []) {
    const cleaned = stripConflictingStyleWords(entry, lexicon)
    if (cleaned.removed.length) removedStyleWords.push(...cleaned.removed)
    if (!text.includes(entry)) continue
    text = text.split(entry).join(cleaned.text)
  }
  // ③ 前置【新画风】自己的镜头 token (与 composeFinalImagePrompt 同一形状: token 在主体描述之前)
  const tokens = splitStyleTokens(def.shotTokens)
  const prompt = tidyPromptText(tokens.length ? `${tokens.join(', ')}, ${text}` : text)

  return {
    prompt,
    styleSlug: def.slug,
    styleLabel: def.label,
    styleTokens: tokens.join(', '),
    removedStyleTokens: stripped.removed,
    removedStyleWords,
    changed: prompt !== existing,
  }
}
