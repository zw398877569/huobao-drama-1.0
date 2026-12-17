/**
 * ★ msg-20261216-001 (piweb 修改): 文本类 provider 的端点前缀 + 白名单 + 百炼探测 (纯函数, 不碰 DB)
 *
 * 为什么单独成文件:
 *   - services/ai.ts 顶部 import 了 db (打开 SQLite + 跑 DDL) → 断言脚本没法在「不连库」前提下测端点拼接
 *   - 这里只依赖 adapters/url.ts 的 joinProviderUrl (纯字符串处理) → scripts/assert 可直接 import
 *
 * 背景: 百炼 (bailian) 原先只被注册成 audio provider (TTS), 文本走不通因为:
 *   ① textProviderPath 不认识 bailian → 端点拼成 <base>/chat/completions (缺 /compatible-mode/v1)
 *   ② text 配置的 baseUrl 不在白名单 → 每次调用都刷 text-config-baseurl-drift WARN
 *   ③ 设置页「测试」不管 serviceType 都打 TTS 端点 → 文本测试假绿
 */
import { joinProviderUrl } from './adapters/url.js'

/**
 * 各 LLM provider 的 OpenAI 兼容 base path 前缀。
 * 与 prompt-sanitizer.ts 旧版 getTextProviderBaseUrlPath 同源 —— 现在是唯一一份。
 *
 * 注意: minimax 也在 /v1 端点上 (OpenAI 兼容), 跟 openai/openrouter/chatfire/deepseek 同组
 * ★ bailian 是 /compatible-mode/v1 (不是 /api/v1 —— 那个是百炼 native 协议, TTS/万相走的那条)
 */
export function textProviderPath(provider: string): string {
  const p = (provider || '').toLowerCase()
  if (p === 'openai' || p === 'openrouter' || p === 'chatfire' || p === 'minimax' || p === 'deepseek') return '/v1'
  if (p === 'bailian') return '/compatible-mode/v1'
  if (p === 'volcengine') return '/api/v3'
  if (p === 'ali') return '/api/v1'
  return ''
}

/**
 * 已知 text provider host —— text 配置 baseUrl 漂移监控 (config_drift) 的白名单。
 * 不在列表里的 host 会被记为 WARN (见 services/ai.ts monitorTextConfigDrift)。
 */
export const TEXT_BASEURL_ALLOWED_HOSTS = [
  'minimaxi.com',                            // MiniMax openai 兼容端点
  'minimax.cn',                              // MiniMax 官方端点
  'chatfire.site',                           // chatfire 代理 (火宝预设默认)
  'openrouter.ai',                           // openrouter 备用
  'api.deepseek.com',                        // DeepSeek 预设
  'token-plan.cn-beijing.maas.aliyuncs.com', // ★ 百炼 Token Plan (专属域名)
  'dashscope.aliyuncs.com',                  // ★ 百炼标准 DashScope compatible-mode
] as const

export function isTextBaseUrlAllowed(baseUrl: string): boolean {
  const url = (baseUrl || '').toLowerCase()
  return TEXT_BASEURL_ALLOWED_HOSTS.some(host => url.includes(host))
}

/**
 * ★ msg-20261216-001 (piweb 修改): 各 provider 的【单次输出上限】收敛表。
 *
 * 49152 是给 MiniMax M3 定的; 百炼 compatible-mode 的 qwen 模型单次输出上限低于此,
 * 直接发 49152 会被 400 InvalidParameter 拒 → 用户把文本配置切到百炼后拆解第一发就挂。
 *   · bailian: 默认 32768 (可用 PLANNER_MAX_TOKENS_BAILIAN 覆盖), ali 同档
 *   · 真被拒时调用方还有减半重试 (storyboard-planner 的 maxTokensShrinkAttempt), 不靠猜硬编码兜底
 */
const MAX_OUTPUT_TOKENS_BY_PROVIDER: Record<string, number> = {
  bailian: Number(process.env.PLANNER_MAX_TOKENS_BAILIAN) || 32768,
  ali: 32768,
}

/** 按 provider 收敛 max_tokens (未知 provider → 原值不动, 跟历史行为一致) */
export function resolveTextMaxOutputTokens(provider: string, requested: number): number {
  const cap = MAX_OUTPUT_TOKENS_BY_PROVIDER[(provider || '').toLowerCase()]
  if (!cap) return requested
  return Math.min(requested, cap)
}

export interface ProviderProbe {
  method: string
  url: string
  headers: Record<string, string>
  body?: unknown
}

/**
 * ★ 百炼配置探测 —— 按 serviceType 分流:
 *   · text / sanitizer → POST /compatible-mode/v1/chat/completions (真正要用的那条链路)
 *   · audio            → POST /api/v1/services/audio/tts/SpeechSynthesizer (native 协议)
 *
 * 旧实现不管 serviceType 一律打 TTS 端点: 文本配置点「测试」返回 200 (假绿), 但 chat 端点从没被验过。
 * joinProviderUrl 自带 endsWith 去重 → baseUrl 写不写 /compatible-mode/v1 都拼得对。
 */
export function buildBailianProbe(args: {
  serviceType: string
  baseUrl: string
  apiKey?: string
  model?: string
}): ProviderProbe {
  const { serviceType, baseUrl, apiKey, model } = args
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`

  if (serviceType === 'text' || serviceType === 'sanitizer') {
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/compatible-mode/v1', '/chat/completions'),
      headers,
      // 探测只验 key + 网络 + 模型名是否被接受: max_tokens 给最小值, 不带任何可选开关
      body: {
        model: model || 'qwen3.8-flash',
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 16,
      },
    }
  }

  // audio: 百炼只返回音频 URL, body 给一句短文本 (voice 用实测 411-safe 的 longanhuan_v3.6, 见 aiVoices.ts)
  return {
    method: 'POST',
    url: `${(baseUrl || '').replace(/\/+$/, '')}/api/v1/services/audio/tts/SpeechSynthesizer`,
    headers,
    body: { model: model || 'qwen-audio-3.0-tts-plus', input: { text: '你好。', voice: 'longanhuan_v3.6' } },
  }
}

/**
 * ★ msg-20261217-003 (piweb 修改): Agent 固定模型与【当前文本配置】是否匹配 —— 纯函数, 可离线断言。
 *
 * 背景 (2026-12-17 线上实例): 设置页「Agent 配置 → 模型」下拉的 value 只是【模型名】(不带 configId/provider),
 *   而请求的 baseUrl/apiKey 来自【当前 active 文本配置】。用户在 Agent 里选了 qwen3.8-max,
 *   请求却发到了 MiniMax 端点 → `invalid params, unknown model 'qwen3.8-max' (2013)`
 *   (2013 = MiniMax 错误码), 前端只看到「角色提取失败」, 完全看不出是模型名和端点串了。
 *
 * 口径:
 *   · agentModel 为空 → 用配置自己的第一个模型 (跟随配置, 推荐)
 *   · agentModel 在该配置的模型清单里 → 用它
 *   · 不在清单里 → 【回落】+ 标记 fallback (调用方记 WARN 并把原因写清楚)
 *     ⚠️ 只回落不报错: 提取/改写这类链路宁可跑起来, 也不要因为一个填错的模型名整条挂掉;
 *        但必须留可诊断的日志(带配置 id / provider / 清单), 下次不用再猜。
 *   · configModels 为空 (老库 model 不是 JSON 数组) → 不做校验, 原样使用 (与历史行为一致)
 */
export function pickAgentModel(args: {
  agentModel?: string | null
  configModel?: string | null
  configModels?: string[] | null
  configId?: number | null
  provider?: string | null
}): { model: string; fallback: boolean; reason?: string } {
  const agentModel = (args.agentModel || '').trim()
  const configModel = (args.configModel || '').trim()
  const models = (args.configModels || []).filter(m => typeof m === 'string' && m.trim())
  if (!agentModel) return { model: configModel || (models[0] || ''), fallback: false }
  if (models.length === 0) return { model: agentModel, fallback: false }
  if (models.includes(agentModel)) return { model: agentModel, fallback: false }
  return {
    model: configModel || models[0] || agentModel,
    fallback: true,
    reason: `agent 配置的模型 ${agentModel} 不属于文本配置 #${args.configId ?? '?'} (${args.provider || '?'}) 的模型清单 [${models.join(', ')}] —— 模型名与端点不匹配时服务端会报 unknown model (如 MiniMax 2013); 已回落到 ${configModel || models[0] || ''}`,
  }
}
