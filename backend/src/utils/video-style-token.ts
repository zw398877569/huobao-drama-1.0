/**
 * ★ msg-20261218-020: 生视频请求前置剧集画风 token —— 纯函数层
 *
 * 【为什么单独一个【零 import】的模块】
 *   · AC5 要求断言台能【零 import / 零库 / 零网络】地算出最终发给 video provider 的那条 prompt
 *     ⇒ 被断言的必须是纯函数: 不能牵 db / 网络 / 计时器 / 随机数。
 *   · 画风 token 的【取值】不在本模块 (那是 resolveVisualStyle 的活, 由调用方传进来)
 *     ⇒ 本模块零 import ⇒ 断言台可以直接 import 它, 且它【不可能】碰到图片链路。
 *
 * 【口径 (PM 2026-12-18 拍板 · msg-20261218-020)]
 *   · 画风唯一事实源 = 剧集画风设置 (dramas.style 对应的画风预设)。
 *   · 与出图侧【同一串 token、同一位置 = 提示词最前面】⇒ 本模块只做"前置"这一件事。
 *   · 没设画风 / 剧集查不到 / 自由创作 ⇒ 不注入 (输出与改动前逐字一致)。
 *   · 不改存库字段: storyboards.video_prompt 一字不动 ⇒ 不需要重拆、不需要重出图。
 */

export interface PrependVideoStyleTokensInput {
  /** 最终要发给 video provider 的提示词 (H3 四段结构 / general 段结构) */
  prompt: string
  /** 画风 token 列表 (调用方从 resolveVisualStyle(style).shotTokens 拆出来 ⇒ 与出图侧同一串) */
  styleTokens: string[]
}

export interface PrependVideoStyleTokensResult {
  /** 前置之后的提示词 (没前置时与入参逐字相同) */
  prompt: string
  /** 是否真的前置了 */
  applied: boolean
  /** 为什么不前置 (记账用) */
  reason: 'applied' | 'empty-prompt' | 'no-style-token' | 'already-present'
  /** 实际前置的那串 token (没前置时为 '') */
  tokenString: string
}

/**
 * 把 token 列表拼成【与出图侧逐字相同】的一串。
 * 出图侧 composeFinalImagePrompt 的取法 = splitStyleTokens(def.shotTokens).join(', ')
 * ⇒ 这里用同样的拼法, 保证两边逐字相同 (同源同值)。
 */
export function composeStyleTokenString(styleTokens: string[]): string {
  return (styleTokens || [])
    .map((t) => String(t || '').trim())
    .filter(Boolean)
    .join(', ')
}

/**
 * 把画风 token 前置到提示词【最前面】。
 *
 * · 用换行分隔 ⇒ 画风 token 自己占一行, 后面的段头 (subject_definitions: / detailed_description:
 *   / overall_soundscape: / non_diegetic_music: / integrated_multimodal_description:) 逐字不动
 *   (段不丢 / 不重排 ⇒ H3 官方结构完整)。
 * · 幂等: 已经以同一串 token 开头 ⇒ 不重复加 (重试 / 二次拼装不会叠两遍)。
 * · 不误伤: prompt 为空 / 没有画风 token ⇒ 原样返回。
 */
export function prependVideoStyleTokens(input: PrependVideoStyleTokensInput): PrependVideoStyleTokensResult {
  const prompt = String(input.prompt || '')
  const tokenString = composeStyleTokenString(input.styleTokens)
  if (!prompt.trim()) return { prompt, applied: false, reason: 'empty-prompt', tokenString: '' }
  if (!tokenString) return { prompt, applied: false, reason: 'no-style-token', tokenString: '' }
  if (prompt.startsWith(tokenString)) return { prompt, applied: false, reason: 'already-present', tokenString }
  return { prompt: `${tokenString}\n${prompt}`, applied: true, reason: 'applied', tokenString }
}
