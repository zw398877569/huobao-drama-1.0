// ★ msg-20261218-003 (piweb 修改) 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-translate-global-model-20261218-003.ts
//   ★ 只读源码：不连 DB / 不发请求
//
// 需求（用户 2026-12-18 拍板）: 全局「LLM 翻译模型」
//   1. 全局（不是按集）
//   2. 翻译 和 去敏改写【两条链路都要受影响】
//   3. 值 = 复合值 "configId:modelName"
//   4. UI = 剧集页顶栏「按剧本推荐画风」右边的按钮 + 弹层（默认"自动"）
// 本脚本守住以上 4 条 + 失效自动回退。
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const ROUTES = read('backend/src/routes/aiConfigs.ts')
const AI = read('backend/src/services/ai.ts')
const SAN = read('backend/src/utils/prompt-sanitizer.ts')
const PAGE = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')

console.log('[A 全局存储: global_default_models(service_type=translate)')
check('GET /default-models 返回 translate', /translate: getGlobalDefaultModel\('translate'\)/.test(ROUTES))
check('PUT /default-models 白名单含 translate', /serviceType !== 'translate'/.test(ROUTES))
check('ai.ts 有 getTranslateOverrideConfig()', /export function getTranslateOverrideConfig\(\)/.test(AI))
check('★ 复合值解析复用 getGlobalDefaultModel（configId:model）', /getGlobalDefaultModel\('translate'\)/.test(AI))
check('★ 配置被停用/删除 ⇒ 返回 null（自动回退）', /const cfg = getConfigById\(preset\.configId\)\s*\n\s*if \(!cfg\) return null/.test(AI))

console.log('\n[B 两条链路都受影响（翻译 + 去敏改写）]')
check('★ 翻译候选链首位 = 全局翻译模型', /pushUniqueCandidate\(out, getTranslateOverrideConfig\(\), 'translate'\)/.test(AI))
check('★ 去敏候选链首位 = 全局翻译模型', /getTranslateOverrideConfig\(\)[\s\S]{0,200}source: 'translate'/.test(SAN))
check('去敏候选中保留 sanitizer 兜底（override 失效仍能用）', /const fast = getActiveConfig\('sanitizer'\)/.test(SAN))
check('翻译候选仍保留其它 text 配置兜底（2026-12-17 事故的修复没被回退）', /for \(const cfg of listActiveTextConfigs\(\)\)/.test(AI))

console.log('\n[C 前端: 顶栏按钮（按剧本推荐画风 右边）+ 弹层 + 自动兜底')
check('有「LLM 翻译 · 」按钮文案', PAGE.includes('LLM 翻译 · {{ translateModelLabel }}'))
check('按钮位置在「按剧本推荐画风」之后', PAGE.indexOf('LLM 翻译 ·') > PAGE.indexOf('按剧本推荐画风'))
check('有弹层 ModelSelector（options=文本配置复合值）',
  /translateModelPopoverOpen[\s\S]{0,400}:options="textConfigSelectOptions"/.test(PAGE))
check('保存走 setDefaultModel(translate, 复合值)', /setDefaultModel\('translate', v \|\| ''\)/.test(PAGE))
check('未设置时显示「自动」', /if \(!v\) return '自动'/.test(PAGE))
check('onMounted 会加载当前全局设置', /loadTranslateModel\(\)/.test(PAGE))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
