// ★ [piweb] msg-20261222-001 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-video-plan-workflow-catalog-edit-20261222-001.ts
//
// 需求（用户 2026-12-22）:
//   ① 视频计划页的工作流下拉没同步最新工作流（原来只读 ai_service_configs.model，
//      实测配置 id=5 只有 9 个，而平台档案已 24 个）
//   ② 已创建的计划不能编辑（以前只能取消再新建）
// 本脚本守住:
//   A 工作流目录 = WORKFLOW_DURATION_LIMITS 全集（单一事实源，新增工作流跑同步脚本就出现）
//   B 后端: GET /videos/autodl-comfyui/workflows（字面段在 /:id 之前）+ PUT /batch-schedules/:id
//   C 编辑口径: 只允许 pending；校验与创建一致；冲突检查排除自己；重注册 cron
//   D 前端: 目录优先的下拉、编辑按钮、编辑态复用同一弹窗、时间回填/提交成对纯函数
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKFLOW_CATALOG_IDS, listWorkflowCatalog } from '../../backend/src/constants/workflow-catalog.ts'
import { WORKFLOW_DURATION_LIMITS } from '../../backend/src/constants/workflow-duration-limits.ts'
import { toLocalInputValue, fromLocalInputValue } from '../../frontend/app/utils/schedule-datetime.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 工作流目录 = 单一事实源]')
{
  const canonical = Object.keys(WORKFLOW_DURATION_LIMITS).sort()
  check('★ 目录 id 与 WORKFLOW_DURATION_LIMITS 完全一致（不手写清单）', JSON.stringify(WORKFLOW_CATALOG_IDS) === JSON.stringify(canonical), { catalog: WORKFLOW_CATALOG_IDS.length, canonical: canonical.length })
  check('★ 目录规模 > 配置 id=5 的 9 个（新增工作流能出现）', WORKFLOW_CATALOG_IDS.length > 9, WORKFLOW_CATALOG_IDS.length)
  const items = listWorkflowCatalog()
  check('每项带 maxDuration（计划里判超长的依据）', items.every(i => typeof i.maxDuration === 'number' && i.maxDuration > 0))
  check('803 的时长上限 = 15s', items.find(i => i.id === 'minimax_h3_803')?.maxDuration === 15)
}

console.log('\n[B 后端端点]')
{
  const V = read('backend/src/routes/videos.ts')
  check('★ GET /autodl-comfyui/workflows 存在', /app\.get\('\/autodl-comfyui\/workflows'/.test(V))
  // /autodl-comfyui/workflows 是【两段】路径, 不会被单段通配 /:id 吃掉 → 顺序无关, 只验存在
  check('★ 工作流目录路由是字面多段路径（不会被 /:id 通配段抢）', /app\.get\('\/autodl-comfyui\/workflows'/.test(V))
  check('★ PUT /batch-schedules/:id 存在', /app\.put\('\/batch-schedules\/:id'/.test(V))
  // ★ 真正的历史坑: 单段字面路径 /videos/batch-schedules 必须早于 app.get('/:id')（否则被当成 id=NaN）
  // 用「行首」匹配真正的路由声明（注释里也出现过 app.get('/:id') 字样, indexOf 会误判）
  const batchIdx = V.search(/^app\.get\('\/batch-schedules'/m)
  const wildcardIdx = V.search(/^app\.get\('\/:id'/m)
  check('★ 单段字面路由 /batch-schedules 仍在 /:id 通配段之前（Bug C 不回归）', batchIdx > 0 && wildcardIdx > 0 && batchIdx < wildcardIdx, { batchIdx, wildcardIdx })
}

console.log('\n[C 编辑口径]')
{
  const V = read('backend/src/routes/videos.ts')
  const put = V.slice(V.indexOf("app.put('/batch-schedules/:id'"))
  const body = put.slice(0, put.indexOf('// DELETE /videos/batch-schedules/:id'))
  check('★ 只允许 pending（跑过/取消的不许改）', /if \(plan\.status !== 'pending'\)/.test(body))
  check('★ 工作流必填（与创建同一铁律）', /必须指定视频工作流 \(video_model\)/.test(body))
  check('★ provider 必须匹配 autodl-comfyui', /provider !== 'autodl-comfyui'/.test(body))
  check('★ 分辨率档位走同一个校验函数', /resolveScheduleResolution\(body\.resolution\)/.test(body))
  check('★ 冲突检查排除自己', /excludePlanId: id/.test(body))
  check('★ 先 unregister 旧 cron 再注册新的（不会双跑）', /unregisterPlan\(plan\.cronJobId\)/.test(body) && /await registerPlan\(/.test(body))
  check('不许把计划改到别的剧集', /不能把计划改到别的剧集/.test(body))
  const G = read('backend/src/services/batch-schedule-guard.ts')
  check('冲突检查支持 excludePlanId', /excludePlanId\?: number \| null/.test(G) && /plans\.filter\(p => Number\(p\.id\) !== Number\(opts\.excludePlanId\)\)/.test(G))
}

console.log('\n[D 前端]')
{
  const VUE = read('frontend/app/components/VideoSchedulePlan.vue')
  const API = read('frontend/app/composables/useApi.ts')
  const COMP = read('frontend/app/composables/useBatchVideoSchedule.ts')
  check('★ 目录接口前端已接', /autodlWorkflowAPI = \{[\s\S]{0,80}\/videos\/autodl-comfyui\/workflows/.test(API))
  check('★ 下拉目录优先（非 AutoDL 才退回配置清单）', /cfg\.provider \|\| ''\) === 'autodl-comfyui' && workflowCatalog\.value\.length/.test(VUE))
  check('存量计划里已选的旧工作流不会被丢掉', /if \(cur && !ids\.includes\(cur\)\) ids\.push\(cur\)/.test(VUE))
  check('★ pending 计划有「编辑」按钮', /@click="onEdit\(p\)"/.test(VUE))
  check('编辑复用同一个弹窗（标题/按钮随模式变）', /editingPlanId \? '编辑视频生成定时计划'/.test(VUE) && /editingPlanId \? '保存修改' : '创建'/.test(VUE))
  check('★ 编辑走 updatePlan（PUT），新建走 createPlan', /editingPlanId\.value[\s\S]{0,120}updatePlan\(editingPlanId\.value/.test(VUE))
  check('composable 暴露 updatePlan（PUT /videos/batch-schedules/:id）', /api\.put<\{ success: boolean; data: BatchVideoPlan \}>\(\s*`\/videos\/batch-schedules\/\$\{id\}`/.test(COMP))
  check('✎ 时间回填：+08:00 字面值 → datetime-local', toLocalInputValue('2026-12-22T09:56:00+08:00') === '2026-12-22T09:56')
  check('✎ 时间回填：Z 后缀也不转时区（按字面）', toLocalInputValue('2026-12-22T09:56:00Z') === '2026-12-22T09:56')
  check('✎ 时间回填：空/非法 → 空串', toLocalInputValue('') === '' && toLocalInputValue('abc') === '')
  check('✎ 提交：补秒且不转 UTC', fromLocalInputValue('2026-12-22T09:56') === '2026-12-22T09:56:00')
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
