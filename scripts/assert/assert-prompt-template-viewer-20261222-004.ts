// ★ [piweb] msg-20261222-004 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-prompt-template-viewer-20261222-004.ts
//
// 背景: 分部拆解真正生效的提示词是 prompt-templates/*.ts（代码常量），前端完全没有入口；
//   设置页能看到的「分镜拆解」agent 提示词其实【不生效】（只对单镜重生成生效）→ 用户反复改错地方。
// 本脚本守住:
//   A 后端只读接口: 列出两个模板 + 正文可取 + ★ 没有任何写接口
//   B 模板正文与代码一致（不是副本、不会漂移）
//   C 前端: 设置页有两张「分部拆解 step1 / step2」只读卡 + 模板切换 + 复制 + 占位说明
//   D 消除误导: 分镜拆解卡 / Skills 页都写明"不影响分部拆解"
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { listTemplates, getTemplate } from '../../backend/src/prompt-templates/index.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 只读接口]')
{
  const ROUTE = read('backend/src/routes/promptTemplates.ts')
  check('只有 GET 路由（没有任何 POST/PUT/DELETE）', /app\.get\('\/'/.test(ROUTE) && /app\.get\('\/:id'/.test(ROUTE) && !/app\.(post|put|delete)\(/.test(ROUTE))
  check('已挂载到 /prompt-templates', /api\.route\('\/prompt-templates', promptTemplates\)/.test(read('backend/src/index.ts')))
  const templates = listTemplates()
  check('★ 列表含 general + minimax-h3', templates.map(t => t.id).sort().join(',') === 'general,minimax-h3', templates.map(t => t.id))
  for (const t of templates) {
    check(`${t.id}: step1 有正文`, String(t.step1?.systemPrompt || '').trim().length > 500, String(t.step1?.systemPrompt || '').length)
    check(`${t.id}: step2 有正文`, String(t.step2?.systemPrompt || '').trim().length > 500, String(t.step2?.systemPrompt || '').length)
  }
}

console.log('\n[B 正文与代码同源]')
{
  const h3 = getTemplate('minimax-h3')
  const SRC = read('backend/src/prompt-templates/minimax-h3.ts')
  // step2 里应有 H3 四段字段名（证明拿到的是真模板, 不是占位）
  check('★ H3 模板正文包含四段结构关键字', /subject_definitions/.test(h3.step2.systemPrompt) && /non_diegetic_music/.test(h3.step2.systemPrompt))
  check('模板文件里同一段文本存在（同源, 不是副本）', SRC.includes('subject_definitions'))
  // 分部拆解用的就是这两份（planner 的接线不能断）
  const PLANNER = read('backend/src/services/storyboard-planner-service.ts')
  check('★ planner 仍从模板取 step1/step2 提示词', /tpl\.step1\.systemPrompt/.test(PLANNER) && /tpl\.step2\.systemPrompt/.test(PLANNER))
}

console.log('\n[C 设置页两张只读卡]')
{
  const VUE = read('frontend/app/pages/settings.vue')
  check('★ 卡片标签: 分部拆解 step1 / step2', /label: '分部拆解 step1'/.test(VUE) && /label: '分部拆解 step2'/.test(VUE))
  check('★ 只读标记（tag 只读 + textarea readonly）', /只读/.test(VUE) && /readonly/.test(VUE))
  check('模板可切换（BaseSelect + templateOptions）', /v-model="templateViewId"/.test(VUE) && /templateOptions/.test(VUE))
  check('有「复制全文」', /copyTemplateText/.test(VUE))
  check('★ 懒加载（点开才请求）', /if \(editingTemplate\.value\) loadTemplateText\(\)/.test(VUE))
  check('说明: 改动需要发版', /改动需要发版/.test(VUE))
  check('API 封装存在（promptTemplateAPI）', /promptTemplateAPI = \{[\s\S]{0,120}\/prompt-templates/.test(read('frontend/app/composables/useApi.ts')))
}

console.log('\n[D 消除误导]')
{
  const VUE = read('frontend/app/pages/settings.vue')
  check('★ 分镜拆解卡写明「分部拆解不用这张卡」', /分部拆解（step1\/step2）不用这张卡/.test(VUE))
  check('★ Skills 页写明 storyboard_breaker 的 Skills 不参与分部拆解', /这些 Skills 不参与分部拆解/.test(VUE))
  check('写明只对「单镜重生成」生效', /单镜重生成/.test(VUE))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
