// ★ msg-20261218-002 (piweb 修改) 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-translate-fallback-20261218-002.ts
//   ★ 只读源码：不连 DB / 不发请求
//
// 背景 (2026-12-17 11:06 实测): 角色生图失败 —— 生图前的「中译英」候选链只有 sanitiizer + 一条 active text,
//   MiniMax 额度耗尽 (429 / "已达到 Token Plan 用量上限 (2056)") ⇒ all-configs-failed ⇒ CharacterImage 中止。
//   用户明明配了可用的百炼文本配置，却因为候选链只有一条而用不上。
// 本脚本守住:
//   A 翻译候选链补【其它 active text 配置】兜底 + 去重 + 上限 3
//   B 「提示词无害化」类型下新增「百炼推荐」预设（用户手动加一条即可兜住）
//   C 百炼端点前缀仍在（sanitizer 走 OpenAI 兼容协议）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const AI = readFileSync(resolve(ROOT, 'backend/src/services/ai.ts'), 'utf8')
const FE = readFileSync(resolve(ROOT, 'frontend/app/composables/useSettingsAi.ts'), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 翻译/去敏候选链补兜底]')
check('有 listActiveTextConfigs()', /function listActiveTextConfigs\(\)/.test(AI))
check('按 isActive 过滤 + priority 降序', /filter\(r => r\.isActive\)[\s\S]{0,120}\(b\.priority \|\| 0\) - \(a\.priority \|\| 0\)/.test(AI))
check('★ resolvePromptLLMConfigCandidates 里会追加其它 text 配置', /for \(const cfg of listActiveTextConfigs\(\)\)/.test(AI))
check('★ 候选上限 3（别把一堆配置都试一遍）', /out\.length >= 3\) break/.test(AI))
check('去重函数 pushUniqueCandidate 存在且按 baseUrl + model 去重',
  /function pushUniqueCandidate\(/.test(AI) && /c\.config\.model === config\.model && c\.config\.baseUrl === config\.baseUrl/.test(AI))
check('sanitizer 仍是首选（preferFast 时）', /if \(preferFast\) \{[\s\S]{0,160}getActiveConfig\('sanitizer'/.test(AI))

console.log('\n[B 前端「提示词无害化」类型加百炼推荐]')
check('sanitizer 预设分组里有 bailian', /sanitizer: \{[\s\S]{0,400}bailian: \{/.test(FE))
check('百炼推荐用 Token Plan 域名', /bailian: \{[\s\S]{0,160}token-plan\.cn-beijing\.maas\.aliyuncs\.com/.test(FE))
check('默认模型用 flash（翻译/去敏要快）', /sanitizer: \{[\s\S]{0,400}models: \['qwen3\.8-flash', 'qwen3\.6-flash'\]/.test(FE))

console.log('\n[C 端点前缀]')
check('bailian → /compatible-mode/v1', /bailian: '\/compatible-mode\/v1'/.test(FE))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
