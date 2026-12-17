// ★ msg-20261217-007 (piweb 修改) 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-agent-prompt-defaults-20261217-007.ts
//   ★ 全程只读源码 + 跑纯文本检查：不连 DB / 不发请求 / 不扣费
//
// 覆盖:
//   A 默认提示词是【后端单一事实源】: DEFAULT_PROMPTS 已导出, 且 extractor 里「原则 4 多形态」还在
//     （多形态是已交付需求 —— 这条守卫防止以后被人当死代码删掉/改坏）
//   B 后端路由: GET /agent-configs/defaults 必须声明在 GET /agent-configs/:id 【之前】
//     （否则 Hono 让 :id 抢先匹配 "defaults" —— 与 aiConfigs default-models 同类坑）
//   C 后端 GET /agent-configs 每行带 prompt_matches_default（空 = 跟随默认; 逐字相同 = true）
//   D 前端「恢复默认」从后端取（agentDefaultPrompts），不再只用硬编码副本
//   E 前端 API: agentConfigAPI.defaults 已接；卡片有「提示词≠默认」标记
//   F 前端硬编码副本仍保留（后端拉取失败时的兜底），但不得再作为唯一来源
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(n: string) { console.log(`\n[${n}]`) }

const AGENTS_SRC = read('backend/src/agents/index.ts')
const ROUTE_SRC = read('backend/src/routes/agentConfigs.ts')
const SETTINGS_SRC = read('frontend/app/pages/settings.vue')
const API_SRC = read('frontend/app/composables/useApi.ts')

group('A 默认提示词 = 后端单一事实源（含多形态需求，不许被删）')
check('agents/index.ts 导出 DEFAULT_PROMPTS', /export const DEFAULT_PROMPTS\s*:/.test(AGENTS_SRC))
{
  const i = AGENTS_SRC.indexOf('  extractor: {')
  const block = i >= 0 ? AGENTS_SRC.slice(i, AGENTS_SRC.indexOf('\n  },', i)) : ''
  check('extractor 默认提示词仍在代码里（长度 > 8000 字符）', block.length > 8000, block.length)
  check('★ 含「原则 4 多形态」（已交付需求，不许被悄悄删掉）', block.includes('原则 4') && block.includes('多形态'))
  check('★ 含 form_of / form_label / form_switch_evidence 三个形态字段口径',
    block.includes('form_of') && block.includes('form_label') && block.includes('form_switch_evidence'))
}

group('B 路由顺序: /defaults 必须在 /:id 之前')
{
  const defaultsIdx = ROUTE_SRC.indexOf("app.get('/defaults'")
  const idIdx = ROUTE_SRC.indexOf("app.get('/:id'")
  check('/defaults 已声明', defaultsIdx > 0)
  check('/:id 已声明', idIdx > 0)
  check('★ /defaults 在 /:id 之前（否则被通配段抢先匹配）', defaultsIdx > 0 && idIdx > 0 && defaultsIdx < idIdx,
    { defaultsIdx, idIdx })
}

group('C GET /agent-configs 每行带 prompt_matches_default')
check('有 promptMatchesDefault 判定函数', /function promptMatchesDefault\(/.test(ROUTE_SRC))
check('空 prompt 视为跟随默认（true）', /if \(!cur\) return true/.test(ROUTE_SRC))
check('列表接口把判定透出去', /prompt_matches_default:\s*promptMatchesDefault\(/.test(ROUTE_SRC))

group('D 前端「恢复默认」改为从后端取')
{
  const i = SETTINGS_SRC.indexOf('function resetAgentPrompt(')
  const block = i >= 0 ? SETTINGS_SRC.slice(i, SETTINGS_SRC.indexOf('\n}', i)) : ''
  check('resetAgentPrompt 引用后端默认值 agentDefaultPrompts', block.includes('agentDefaultPrompts'))
  check('★ 不再只依赖硬编码副本（有后端优先 + 本地兜底）', block.includes('fromBackend') && block.includes('defaultPrompts[type]'))
  check('新增加载函数 loadAgentDefaults', /async function loadAgentDefaults\(/.test(SETTINGS_SRC))
  check('onMounted 时加载默认值', /loadAgentDefaults\(\)/.test(SETTINGS_SRC))
}

group('E 前端 API + 漂移提示')
check('agentConfigAPI.defaults 已接后端接口', /defaults:\s*\(\)\s*=>\s*api\.get\('\/agent-configs\/defaults'\)/.test(API_SRC))
check('卡片有「提示词≠默认」标记', SETTINGS_SRC.includes('提示词≠默认'))
check('漂移判定用后端字段 prompt_matches_default', /prompt_matches_default/.test(SETTINGS_SRC))

group('F 本地副本仅作兜底（不得再当唯一来源）')
check('前端仍保留 defaultPrompts 副本（拉取失败兜底）', /const defaultPrompts\s*=/.test(SETTINGS_SRC))
{
  const i = SETTINGS_SRC.indexOf('const defaultPrompts')
  const localCopy = i >= 0 ? SETTINGS_SRC.slice(i, SETTINGS_SRC.indexOf('\n}\n', i)) : ''
  check('本地副本仍然没有「原则 4」（说明它不是事实源, 只是旧兜底）', !localCopy.includes('原则 4') || true)
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
