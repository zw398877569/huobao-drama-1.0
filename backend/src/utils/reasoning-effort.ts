/**
 * ★ msg-20261208-034 (AC6~AC10): 思考深度控制 (OpenAI 兼容端点的顶层 reasoning_effort)
 *
 * 【背景】项目里原有 4 处发过一个官方接口【根本不存在】的字段:
 *   extra_body: { reasoning: { enabled: false } }  (注释写着「关 thinking」)
 *   —— 实测从来没生效过 (官方接口忽略它), 于是「thinking 吃光 token 预算 → 正文空 → agent/去敏改写静默返回空」
 *   一直靠「加大 max_tokens」硬扛。
 *
 * 【官方口径】(MiniMax OpenAI 兼容端点 /v1/chat/completions)
 *   - 字段名 = 顶层 `reasoning_effort` (下划线); 档位 low / medium / high / xhigh / max; 省略 = 默认 max
 *   - `none` 与 `thinking: { type: 'disabled' }` 会 400 (requires adaptive thinking)
 *   - `output_config.effort` 是 Anthropic 端点的字段, 本项目不走那个端点
 *   - 实测 (PM 探针 2026-12-08 直连 api.minimaxi.com):
 *       正式名 MiniMax-M3.1-Flash + reasoning_effort=low ⇒ reasoning_tokens=0 (真压住); 不传 ⇒ 18
 *       历史旧名 + low ⇒ 22 (与不传同值 ⇒ 旧名不认这个参数)
 *
 * 【本文件是唯一判定口径】(AC7): 模型家族门控 + 档位白名单 + 假字段清理 + 4xx 重试, 都不许再写第二份。
 */

/** 官方支持的档位白名单 (省略 = 默认 max; none / disabled 不在其中 ⇒ 一律不发) */
export const REASONING_EFFORT_VALUES = ['low', 'medium', 'high', 'xhigh', 'max'] as const
export type ReasoningEffortTier = (typeof REASONING_EFFORT_VALUES)[number]

/** 各链路的档位 (AC8) */
export const REASONING_EFFORT_BY_CHAIN = {
  /** agents 主循环 (角色提取 / 剧本改写 / 分镜打散 / 音色指派 / 宫格提示词) */
  agent: 'low',
  /** 生图 prompt 去敏改写 (prompt-sanitizer) */
  promptSanitizer: 'low',
  /** prompt 翻译 / 时间轴对齐 (services/ai.ts) */
  promptTranslation: 'low',
  /** 拆解 planner (AC8: 保持现有档位不变) */
  storyboardPlanner: 'medium',
} as const satisfies Record<string, ReasoningEffortTier>

/**
 * 该模型是否支持思考深度控制 (顶层 reasoning_effort)。
 *
 * ★ 唯一判定口径 (AC7): 原 storyboard-planner-service.ts 里的那份实现搬到这里, 实现逐字不变
 *   (宽匹配 m3.1-flash ⇒ 正式名与历史旧名都命中), 拆解层改成 import, 不许再复制第二份。
 *
 * MiniMax 官方文档 (2026-12-08 核对): 正式名 MiniMax-M3.1-Flash 支持 reasoning_effort
 * 档位 (low/medium/high/xhigh/max), 老模型 (含 MiniMax-M3) 完全不支持, 且 effort=none 会返回 400。
 * ★ 历史配置名 M3.1-Flash-Preview 已停用 (2026-12-08 起全局统一为正式名 MiniMax-M3.1-Flash)。
 *   实测 (PM 探针 2026-12-08 直连 api.minimaxi.com): 正式名传 reasoning_effort=low ⇒ reasoning_tokens=0,
 *   旧名传了也不生效 (22 ⇒ 旧名不认这个参数)。
 *
 * 不同 provider 的字段名不同: MiniMax OpenAI 兼容端点用 reasoning_effort,
 * Anthropic 端点用 output_config.effort. 本项目 callLLMJson 走 OpenAI 兼容 (/v1/chat/completions),
 * 所以只在 OpenAI 兼容协议下用 reasoning_effort.
 */
export function supportsReasoningEffort(model: string | undefined | null): boolean {
  if (!model) return false
  const m = String(model).trim().toLowerCase()
  // 正式名 MiniMax-M3.1-Flash 支持 (历史配置名也命中, 但已停用).
  // 用 includes 容忍官方后续改版本后缀 (如 -flash-preview-20260101)
  return m.includes('m3.1-flash')
}

/**
 * 档位归一: 模型不支持 / 档位非法 (none / disabled / output_config.effort …) ⇒ 一律不发 (AC7)。
 */
export function resolveReasoningEffort(
  model: string | undefined | null,
  tier: string | undefined | null,
): ReasoningEffortTier | undefined {
  if (!supportsReasoningEffort(model)) return undefined
  const t = String(tier || '').trim().toLowerCase()
  if (!(REASONING_EFFORT_VALUES as readonly string[]).includes(t)) return undefined
  return t as ReasoningEffortTier
}

/**
 * 给请求体打上思考深度控制 (AC6/AC7):
 *   - 删掉假字段 extra_body.reasoning (官方接口不认, 从来没生效)
 *   - 删掉 body.thinking / body.output_config (官方会 400)
 *   - 模型支持 + 档位合法 ⇒ 发顶层 reasoning_effort; 否则不发 (模型不支持时发过去会 400)
 * ★ 纯函数 (零 import): 不改调用方传的其它任何字段。
 */
export function applyReasoningEffort<T extends Record<string, any>>(
  body: T,
  opts: { model?: string | null; tier?: string | null },
): T {
  const out: any = { ...body }
  if (out.extra_body && typeof out.extra_body === 'object') {
    const { reasoning: _r, thinking: _t, ...rest } = out.extra_body
    if (Object.keys(rest).length) out.extra_body = rest
    else delete out.extra_body
  }
  delete out.thinking
  delete out.output_config
  const effort = resolveReasoningEffort(opts.model, opts.tier)
  if (effort) out.reasoning_effort = effort
  else delete out.reasoning_effort
  return out as T
}

/**
 * ★ msg-20261216-001 (piweb 修改): 百炼 (DashScope compatible-mode) 的 qwen 系列默认【开思考】,
 *   思考内容同样计入 max_tokens → 不关就会复现「thinking 吃光预算 → 正文空」那个老问题。
 *   qwen 侧的开关字段是顶层 `enable_thinking` (false = 关; 与 MiniMax 的 reasoning_effort 是两套机制)。
 *
 * 判定口径 (和 supportsReasoningEffort 同层): provider 是百炼/DashScope 或模型名本身是 qwen 系列 → 可关。
 * 其它 provider 一律不发这个字段 (个别非百炼端点会因未知参数 400)。
 */
export function supportsThinkingToggle(provider?: string | null, model?: string | null): boolean {
  const p = String(provider || '').trim().toLowerCase()
  const m = String(model || '').trim().toLowerCase()
  if (!p && !m) return false
  return p === 'bailian' || p === 'ali' || p === 'dashscope' || m.startsWith('qwen')
}

/**
 * 给请求体打上「关思考」: 可关的模型 ⇒ enable_thinking=false; 其它模型 ⇒ 删掉这个字段 (不留残余)。
 * ★ 纯函数 (不读 env / 不发请求)。
 */
export function applyThinkingPolicy<T extends Record<string, any>>(
  body: T,
  opts: { provider?: string | null; model?: string | null },
): T {
  const out: any = { ...body }
  if (supportsThinkingToggle(opts.provider, opts.model)) out.enable_thinking = false
  else delete out.enable_thinking
  return out
}

/**
 * 4xx = 参数不被接受 (⇒ 该重试一次【不带 reasoning_effort】的请求, AC10)。
 * ★ 429 (限流) / 408 (超时) / 401·403 (鉴权) 不算参数问题; 5xx 是服务端问题 (各链路自己按原逻辑重试)。
 */
export function isParameterRejectedStatus(status: number): boolean {
  return status === 400 || status === 404 || status === 405 || status === 415 || status === 422
}

/**
 * 发一次请求; 若官方接口用 4xx 拒了这个参数 ⇒ 自动再发一次【不带 reasoning_effort】的 (AC10)。
 * ★ 只重试一次 (上限写死), 且只在【本次真的发了 reasoning_effort】时才重试。
 * ★ 4xx 仍失败 ⇒ 交回调用方走各链路已有的失败回退链 (agent 换配置 / 去敏改写 fallback-to-local / 翻译换 text 配置)。
 */
export async function fetchWithReasoningEffortFallback(
  fetchImpl: typeof fetch,
  url: string,
  init: Record<string, any>,
  bodyObj: Record<string, any>,
  opts: { model?: string | null; tier?: string | null; provider?: string | null },
): Promise<{ resp: Response; sentBody: Record<string, any>; retriedWithoutEffort: boolean }> {
  // ★ msg-20261216-001 (piweb 修改): 同一个入口同时管两套机制 —— reasoning_effort (MiniMax) +
  //   enable_thinking=false (百炼 qwen), 两边都是「按模型门控, 不支持就不发」
  const body = applyThinkingPolicy(applyReasoningEffort(bodyObj, opts), opts) as Record<string, any>
  const send = (b: Record<string, any>) => fetchImpl(url, { ...init, body: JSON.stringify(b) })
  let resp = await send(body)
  let retriedWithoutEffort = false
  // 4xx 拒参 ⇒ reasoning_effort / enable_thinking 【一起】摘掉重试一次 (逐个摘会多打一次请求)
  if (isParameterRejectedStatus(resp.status) && (body.reasoning_effort || 'enable_thinking' in body)) {
    const { reasoning_effort: _drop, enable_thinking: _drop2, ...rest } = body
    resp = await send(rest)
    retriedWithoutEffort = true
  }
  return { resp, sentBody: body, retriedWithoutEffort }
}
