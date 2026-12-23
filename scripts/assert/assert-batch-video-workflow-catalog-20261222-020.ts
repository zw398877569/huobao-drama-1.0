// ★ [piweb] msg-20261222-020 离线断言
//   cd backend && npx tsx ../scripts/assert/assert-batch-video-workflow-catalog-20261222-020.ts
//
// 现象（2026-12-23 批量生成视频弹窗）: 工作流下拉只有配置行 model 清单里的那 9 个,
//   平台已有的 801/802/804/805/zm_titi/zm_titim/zm_u22/adl_int8_action 全选不到。
// 修法:
//   A 批量视频弹窗改为【目录优先】（与定时计划页同一套 autodlWorkflowAPI.list()）
//   B 目录里 22 个工作流必须有【标签 + 价格】（否则下拉显示裸 id）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WORKFLOW_CATALOG_IDS } from '../../backend/src/constants/workflow-catalog.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const LABELS = read('frontend/app/composables/useSettingsAi.ts')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 批量视频弹窗目录优先]')
{
  const V = read('frontend/app/components/BatchVideoConfirmDialog.vue')
  check('★ 引入 autodlWorkflowAPI', /import \{ autodlWorkflowAPI \} from '~\/composables\/useApi'/.test(V))
  check('★ 挂载时拉目录', /onMounted\(\(\) => \{ loadWorkflowCatalog\(\) \}\)/.test(V))
  check('★ provider=autodl-comfyui 时用目录全集', /\(cfg\.provider \|\| ''\) === 'autodl-comfyui' && workflowCatalog\.value\.length/.test(V))
  check('存量已选但目录没有的 id 仍保留', /if \(cur && !ids\.includes\(cur\)\) ids\.push\(cur\)/.test(V))
  check('目录拉不到回落配置清单（不阻塞）', /workflowCatalog\.value = \[\]/.test(V))
}

console.log('[B 目录里每个工作流都有标签 + 价格]')
{
  const labelBlock = LABELS.slice(LABELS.indexOf('AUTODL_COMFYUI_MODEL_LABELS'), LABELS.indexOf('AUTODL_COMFYUI_MODEL_PRICES'))
  const priceBlock = LABELS.slice(LABELS.indexOf('AUTODL_COMFYUI_MODEL_PRICES'))
  const missLabel = WORKFLOW_CATALOG_IDS.filter(id => !new RegExp(`^\\s{2}${id}: '`, 'm').test(labelBlock))
  const missPrice = WORKFLOW_CATALOG_IDS.filter(id => !new RegExp(`^\\s{2}${id}: '`, 'm').test(priceBlock))
  check(`★ 目录 ${WORKFLOW_CATALOG_IDS.length} 个工作流都有中文标签`, missLabel.length === 0, missLabel)
  check('★ 目录里每个工作流都有价格文案', missPrice.length === 0, missPrice)
  check('新工作流 adl_int8_action 在目录里', WORKFLOW_CATALOG_IDS.includes('minimax_h3_adl_int8_action'))
  check('7 个补标签的有中文名（不是裸 id）', /minimax_h3_zm_titim: 'H3全自动多角色动迁替换'/.test(LABELS) && /minimax_h3_801: 'H3九图15s\(无字幕版\)'/.test(LABELS))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
