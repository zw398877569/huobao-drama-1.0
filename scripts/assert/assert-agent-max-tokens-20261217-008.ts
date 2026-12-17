// ★ msg-20261217-008 (piweb 修改) 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-agent-max-tokens-20261217-008.ts
//   ★ 纯函数断言 + 源码静态核对：不连 DB / 不发请求 / 不扣费
//
// 覆盖:
//   A max_tokens 推荐值: 输出体积大的 3 个 agent = 16384; 有界输出的 2 个 = 8192
//   B 启动 sync 策略「只抬不降」: 用户调大的值必须保留 (2026-12-17 用户手改 16384 被重启打回的回归)
//   C 接线: ensureAgentDefaults 必须走纯函数判定 (不能又写回无条件的 params.maxTokens)
//   D agent 链路: max_tokens 被 4xx 拒 → 减半重试一次 (防止模型输出上限 < 推荐值时整条挂)
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { decideAgentParamSync } from '../../backend/src/services/agent-params-policy.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(n: string) { console.log(`\n[${n}]`) }

const AI_CFG = read('backend/src/routes/aiConfigs.ts')
const AGENTS_SRC = read('backend/src/agents/index.ts')

function recommendedMaxTokens(agentType: string): number | null {
  const re = new RegExp(`${agentType}:\\s*\\{[^}]*maxTokens:\\s*(\\d+)`)
  const m = AI_CFG.match(re)
  return m ? Number(m[1]) : null
}

group('A 推荐 max_tokens（按输出体积分级）')
check('script_rewriter = 16384（整集剧本改写，最长）', recommendedMaxTokens('script_rewriter') === 16384, recommendedMaxTokens('script_rewriter'))
check('extractor = 16384（一次所有角色/场景/道具）', recommendedMaxTokens('extractor') === 16384, recommendedMaxTokens('extractor'))
check('storyboard_breaker = 16384（17 字段 × N 镜）', recommendedMaxTokens('storyboard_breaker') === 16384, recommendedMaxTokens('storyboard_breaker'))
check('voice_assigner = 8192（每批 ≤4 角色，有界）', recommendedMaxTokens('voice_assigner') === 8192, recommendedMaxTokens('voice_assigner'))
check('grid_prompt_generator = 8192（宫格数固定，有界）', recommendedMaxTokens('grid_prompt_generator') === 8192, recommendedMaxTokens('grid_prompt_generator'))

group('B 启动 sync 策略：maxTokens 只抬不降')
const rec = { temperature: 0.3, maxTokens: 16384 }
{
  const d = decideAgentParamSync({ temperature: 0.3, maxTokens: 8192 }, rec)
  check('8192 + 推荐 16384 ⇒ 抬到 16384', d.next.maxTokens === 16384 && d.changed && d.raisedMaxTokens === 8192, d)
}
{
  const d = decideAgentParamSync({ temperature: 0.3, maxTokens: 32768 }, rec)
  check('★ 用户手调 32768 ⇒ 保留 32768（不被启动打回）', d.next.maxTokens === 32768 && d.keptUserMaxTokens, d)
  check('★ 保留用户值时不算"被覆盖"（raisedMaxTokens=0）', d.raisedMaxTokens === 0)
  check('值没变 ⇒ changed=false（幂等，不写库）', d.changed === false, d)
}
{
  const d = decideAgentParamSync({ temperature: 0.3, maxTokens: 16384 }, rec)
  check('已是推荐值 ⇒ 不写库', d.changed === false && d.next.maxTokens === 16384)
}
{
  const d = decideAgentParamSync(null, rec)
  check('DB 没这行/值为空 ⇒ 用推荐值', d.next.maxTokens === 16384 && d.changed)
}
{
  const d = decideAgentParamSync({ temperature: 0.3, maxTokens: 0 }, rec)
  check('maxTokens=0（异常值）⇒ 抬到推荐值', d.next.maxTokens === 16384 && d.changed)
}
{
  const d = decideAgentParamSync({ temperature: 0.9, maxTokens: 16384 }, rec)
  check('temperature 仍按既有语义同步（本单不改它）', d.next.temperature === 0.3 && d.changed)
}

group('C 接线：ensureAgentDefaults 必须走纯函数')
check('ensureAgentDefaults 调用 decideAgentParamSync', /decideAgentParamSync\(/.test(AI_CFG))
check('★ 不再无条件写 params.maxTokens（防回退）',
  !/set\(\{ temperature: params\.temperature, maxTokens: params\.maxTokens/.test(AI_CFG))
check('保留用户值时打日志（可排查）', AI_CFG.includes('agent-max-tokens-user-kept'))
check('抬升时打日志', AI_CFG.includes('agent-max-tokens-raised'))

group('D agent 链路：max_tokens 被 4xx 拒 ⇒ 减半重试')
check('引用 isParameterRejectedStatus', /isParameterRejectedStatus/.test(AGENTS_SRC))
check('有减半重试日志 agent-max-tokens-rejected-retry', AGENTS_SRC.includes('agent-max-tokens-rejected-retry'))
check('重试体用减半后的 max_tokens', /retryBody = \{ \.\.\.body, max_tokens: halved \}/.test(AGENTS_SRC))
check('有下限保护（不会无限减半）', /Math\.max\(AGENT_MIN_MAX_TOKENS \/ 2, Math\.floor\(body\.max_tokens \/ 2\)\)/.test(AGENTS_SRC))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
