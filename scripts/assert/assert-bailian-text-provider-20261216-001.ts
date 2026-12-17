// ★ msg-20261216-001 (piweb 修改) 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-bailian-text-provider-20261216-001.ts
//   ★ 全程不连 DB、不发任何真实请求 (fetch 全用假实现) —— 只测纯函数
//
// 覆盖:
//   A 端点前缀: bailian → /compatible-mode/v1, deepseek → /v1, 未知 provider 不加前缀
//   B URL 拼接: baseUrl 带/不带 /compatible-mode/v1 都只出现一次
//   C host 白名单: 百炼 Token Plan / dashscope / deepseek 通过, 陌生 host 报警
//   D 百炼探测: text/sanitizer 打 chat/completions, audio 仍打 TTS
//   E 关思考: qwen 系列 enable_thinking=false, 其它模型删掉该字段
//   F 4xx 兜底: 端点拒 enable_thinking → 重试一次不带 enable_thinking / reasoning_effort
//   G 输出上限: bailian 收敛到 32768 (≤ requested), 未知 provider 原值不动
import {
  textProviderPath,
  isTextBaseUrlAllowed,
  buildBailianProbe,
  resolveTextMaxOutputTokens,
  pickAgentModel,
} from '../../backend/src/services/text-provider-endpoint.ts'
import {
  applyThinkingPolicy,
  fetchWithReasoningEffortFallback,
} from '../../backend/src/utils/reasoning-effort.ts'
import { joinProviderUrl } from '../../backend/src/services/adapters/url.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const TP = 'https://token-plan.cn-beijing.maas.aliyuncs.com'
const TP_COMPAT = `${TP}/compatible-mode/v1`

async function main() {
  // ── A 端点前缀 ─────────────────────────────────────────────
  group('A 端点前缀 textProviderPath')
  check('bailian → /compatible-mode/v1', textProviderPath('bailian') === '/compatible-mode/v1')
  check('bailian 大小写不敏感', textProviderPath('BaiLian') === '/compatible-mode/v1')
  check('ali 仍是 native /api/v1 (不改老行为)', textProviderPath('ali') === '/api/v1')
  check('deepseek → /v1', textProviderPath('deepseek') === '/v1')
  check('minimax/openai/chatfire/openrouter → /v1',
    ['minimax', 'openai', 'chatfire', 'openrouter'].every(p => textProviderPath(p) === '/v1'))
  check('未知 provider 不加前缀', textProviderPath('whatever') === '')

  // ── B URL 拼接不重复 ───────────────────────────────────────
  group('B URL 拼接 (兼容用户手写的 baseUrl)')
  const urlBare = joinProviderUrl(TP, textProviderPath('bailian'), '/chat/completions')
  const urlWithPath = joinProviderUrl(TP_COMPAT, textProviderPath('bailian'), '/chat/completions')
  check('baseUrl 不带兼容前缀 → 自动补上', urlBare === `${TP_COMPAT}/chat/completions`, urlBare)
  check('baseUrl 已带兼容前缀 → 不重复拼', urlWithPath === `${TP_COMPAT}/chat/completions`, urlWithPath)
  check('两写入参拼出同一个端点', urlBare === urlWithPath)
  const probeBare = buildBailianProbe({ serviceType: 'text', baseUrl: TP, apiKey: 'k', model: 'qwen3.8-flash' })
  const probePath = buildBailianProbe({ serviceType: 'text', baseUrl: TP_COMPAT, apiKey: 'k', model: 'qwen3.8-flash' })
  check('探测 URL 同样去重', probeBare.url === probePath.url && probeBare.url === `${TP_COMPAT}/chat/completions`, probeBare.url)

  // ── C host 白名单 ──────────────────────────────────────────
  group('C text baseUrl 白名单 (config_drift 监控)')
  check('百炼 Token Plan host 在白名单 (不再刷 WARN)', isTextBaseUrlAllowed(TP_COMPAT))
  check('dashscope compatible-mode 在白名单', isTextBaseUrlAllowed('https://dashscope.aliyuncs.com/compatible-mode/v1'))
  check('deepseek 在白名单', isTextBaseUrlAllowed('https://api.deepseek.com/v1'))
  check('MiniMax 老 host 仍在白名单', isTextBaseUrlAllowed('https://api.minimaxi.com/v1'))
  check('陌生 host 仍被判定为漂移', !isTextBaseUrlAllowed('https://evil.example.com/v1'))

  // ── D 百炼探测分流 ─────────────────────────────────────────
  group('D 百炼配置探测按 serviceType 分流')
  const pText = buildBailianProbe({ serviceType: 'text', baseUrl: TP, apiKey: 'secret', model: 'qwen3.8-flash' })
  check('text → POST chat/completions', pText.method === 'POST' && pText.url.endsWith('/compatible-mode/v1/chat/completions'), pText.url)
  check('text 探测带 key', pText.headers.Authorization === 'Bearer secret')
  check('text 探测 body 用选中的模型', (pText.body as any).model === 'qwen3.8-flash')
  check('text 探测带 messages (不是 TTS 的 input.text)', Array.isArray((pText.body as any).messages) && !(pText.body as any).input)
  check('text 探测 max_tokens 小 (不烧额度)', (pText.body as any).max_tokens === 16)
  check('text 探测不带可选开关 (避免误判不支持)', !('enable_thinking' in (pText.body as any)))
  const pSan = buildBailianProbe({ serviceType: 'sanitizer', baseUrl: TP, apiKey: 'k' })
  check('sanitizer 走 chat/completions', pSan.url.endsWith('/compatible-mode/v1/chat/completions'))
  check('没给模型时给个 qwen 兜底名', (pSan.body as any).model === 'qwen3.8-flash')
  const pAudio = buildBailianProbe({ serviceType: 'audio', baseUrl: TP, apiKey: 'k', model: 'qwen-audio-3.0-tts-plus' })
  check('audio 仍打 native TTS 端点 (老行为不变)', pAudio.url === `${TP}/api/v1/services/audio/tts/SpeechSynthesizer`, pAudio.url)
  check('audio 探测 body 仍是 TTS 结构', (pAudio.body as any).input?.voice === 'longanhuan_v3.6')

  // ── E 关思考 (qwen) ───────────────────────────────────────
  group('E 关思考 enable_thinking (百炼 qwen)')
  const qwenBody = applyThinkingPolicy({ model: 'qwen3.8-flash', max_tokens: 100 }, { provider: 'bailian', model: 'qwen3.8-flash' })
  check('bailian + qwen → enable_thinking=false', qwenBody.enable_thinking === false)
  check('纯 qwen 模型名 (provider 缺省) 也关', applyThinkingPolicy({}, { model: 'qwen3.6-flash' }).enable_thinking === false)
  check('其它字段原样保留', qwenBody.model === 'qwen3.8-flash' && qwenBody.max_tokens === 100)
  const m3Body = applyThinkingPolicy({ model: 'MiniMax-M3.1-Flash', enable_thinking: false }, { provider: 'openai', model: 'MiniMax-M3.1-Flash' })
  check('MiniMax 不沾这个字段 (会被 400)', !('enable_thinking' in m3Body))
  check('输入里带的陌生 enable_thinking 会被清掉', !('enable_thinking' in applyThinkingPolicy({ enable_thinking: true }, { model: 'gpt-4.1-mini' })))

  // ── F 4xx 兜底重试 ────────────────────────────────────────
  group('F 端点 4xx 拒 enable_thinking → 自动摘参数重试一次')
  async function fakeFallback(statuses: number[], provider: string, model: string, tier: string | null) {
    const seen: any[] = []
    let i = 0
    const fakeFetch: any = async (_url: string, init: any) => {
      seen.push(JSON.parse(init.body))
      const status = statuses[Math.min(i, statuses.length - 1)]
      i++
      return new Response(status === 200 ? '{}' : '{"error":"unknown param"}', { status })
    }
    const { resp, retriedWithoutEffort } = await fetchWithReasoningEffortFallback(
      fakeFetch, 'http://x/chat/completions', { method: 'POST' }, { model },
      { model, tier, provider },
    )
    return { seen, resp, retriedWithoutEffort }
  }
  const f1 = await fakeFallback([200], 'bailian', 'qwen3.8-flash', null)
  check('qwen 首发就带 enable_thinking=false', f1.seen.length === 1 && f1.seen[0].enable_thinking === false)
  const f2 = await fakeFallback([400, 200], 'bailian', 'qwen3.8-flash', null)
  check('400 后重试一次, 且重试体里没有 enable_thinking', f2.retriedWithoutEffort && f2.seen.length === 2 && !('enable_thinking' in f2.seen[1]))
  check('重试后状态 200', f2.resp.status === 200)
  const f3 = await fakeFallback([400, 400], 'openai', 'MiniMax-M3.1-Flash', 'low')
  check('MiniMax: 首次带 reasoning_effort, 4xx 后摘掉', f3.seen[0].reasoning_effort === 'low' && !('reasoning_effort' in f3.seen[1]))
  check('MiniMax 全程不带 enable_thinking', f3.seen.every((b: any) => !('enable_thinking' in b)))
  const f4 = await fakeFallback([200], 'openai', 'gpt-4.1-mini', null)
  check('非思考类模型两套字段都不发', f4.seen.length === 1 && !('enable_thinking' in f4.seen[0]) && !('reasoning_effort' in f4.seen[0]))

  // ── G 输出上限收敛 ────────────────────────────────────────
  group('G 单次输出上限 (planner max_tokens)')
  check('bailian: 49152 → 32768', resolveTextMaxOutputTokens('bailian', 49152) === 32768)
  check('bailian: 小值不被抬高', resolveTextMaxOutputTokens('bailian', 8192) === 8192)
  check('bailian 大小写不敏感', resolveTextMaxOutputTokens('BaiLian', 999999) === 32768)
  check('minimax: 原值不动 (老行为)', resolveTextMaxOutputTokens('minimax', 49152) === 49152)
  check('未知 provider: 原值不动', resolveTextMaxOutputTokens('whatever', 49152) === 49152)
  check('触顶 2x 也不能超上限', Math.min(resolveTextMaxOutputTokens('bailian', 32768 * 2), 32768) === 32768)

  // ── H Agent 模型名 vs 当前文本配置清单 ─────────────────────
  group('H Agent 固定模型与当前文本配置的匹配 (2026-12-17 线上 2013 unknown model 回归)')
  const cfgModels = ['qwen3.8-flash', 'qwen3.6-flash']
  const h1 = pickAgentModel({ agentModel: '', configModel: 'qwen3.8-flash', configModels: cfgModels, configId: 4, provider: 'bailian' })
  check('留空 → 跟随配置第一个模型', h1.model === 'qwen3.8-flash' && !h1.fallback)
  const h2 = pickAgentModel({ agentModel: 'qwen3.6-flash', configModel: 'qwen3.8-flash', configModels: cfgModels, configId: 4, provider: 'bailian' })
  check('命中清单 → 用 agent 配的模型', h2.model === 'qwen3.6-flash' && !h2.fallback)
  const h3 = pickAgentModel({ agentModel: 'qwen3.8-max', configModel: 'qwen3.8-flash', configModels: cfgModels, configId: 4, provider: 'bailian' })
  check('★ 不在清单 → 回落到配置模型 (不再让端点报 unknown model)', h3.model === 'qwen3.8-flash' && h3.fallback)
  check('★ 回落带可诊断原因 (含 configId / provider / 清单)', !!h3.reason
    && h3.reason.includes('qwen3.8-max') && h3.reason.includes('#4') && h3.reason.includes('bailian')
    && h3.reason.includes('qwen3.6-flash'))
  const h4 = pickAgentModel({ agentModel: 'qwen3.8-max', configModel: 'MiniMax-M3.1-Flash', configModels: ['MiniMax-M3.1-Flash'], configId: 1, provider: 'minimax' })
  check('★ 跨厂商串模型 (agent=qwen, 配置=minimax) → 回落 + 标记', h4.model === 'MiniMax-M3.1-Flash' && h4.fallback)
  const h5 = pickAgentModel({ agentModel: 'whatever', configModel: '', configModels: [], configId: 9, provider: 'custom' })
  check('老库 model 不是数组 (清单空) → 不校验, 原样使用', h5.model === 'whatever' && !h5.fallback)
  check('空清单 + 无配置模型 → 空字符串 (不抛错)', pickAgentModel({ agentModel: '', configModel: '', configModels: [] }).model === '')

  console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
  if (fail > 0) process.exit(1)
}

void main()
