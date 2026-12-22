// ★ [piweb] msg-20261222-007（单2）离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-start-state-three-timepoints-20261222-007.ts
//
// 背景（ep47 #6）：description/plot_state 写的是"过程+结果"，首帧图直接用它们 ⇒ 首帧画成"已撞墙"
//   ⇒ 视频从结果态插值 ⇒ 观众看不到"被推→撞墙"的过程。
// 单2 三件（+缓存与去重）：
//   ① 三时点字段 start_state（动作前）/ action（过程）/ result（动作后）
//   ② 首帧取材 = start_state（不取 image_prompt / plot_state）; 尾帧不变
//   ③ 单镜 update 改了内容字段 ⇒ image_prompt 标脏（否则旧缓存继续生效）
//   ④ image_prompt 组装去重（description 与 plot_state 重复不再叠加）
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

console.log('[① 三时点字段 start_state]')
{
  check('schema 有 startState 列', /startState: text\('start_state'\)/.test(read('backend/src/db/schema.ts')))
  check('ensureColumn 幂等加列（老库可升级）', /ensureColumn\('storyboards', 'start_state'/.test(read('backend/src/db/index.ts')))
  check('step2 zod schema 收 start_state（否则被 strip）', /start_state: textOrLines\.optional\(\)/.test(read('backend/src/prompt-templates/schemas.ts')))
  for (const f of ['backend/src/prompt-templates/general.ts', 'backend/src/prompt-templates/minimax-h3.ts']) {
    const src = read(f)
    check(`${f.split('/').pop()}: 三时点规则`, /三时点字段 · start_state/.test(src))
    check(`${f.split('/').pop()}: start_state 必须接住上一镜 result`, /必须能接住【上一镜 result】/.test(src))
    check(`${f.split('/').pop()}: 被动句必须写施动者（单3 同批落地）`, /被动句必须写明【施动者】/.test(src))
  }
}

console.log('\n[② 首帧取材 = start_state]')
{
  const FE = read('frontend/app/composables/useImageGeneration.ts')
  check('★ 首帧分支用 start_state', /frameType === 'first_frame'\s*\n?\s*\? \(startState/.test(FE))
  check('★ 首帧不再优先取 image_prompt（避免含结果态）', /const startState = \(sb\.start_state \|\| sb\.startState \|\| ''\)\.trim\(\)/.test(FE))
  check('老数据回退 description（不是 image_prompt）', /startState \|\| sb\.description \|\| fullImagePrompt/.test(FE))
  check('尾帧保持原口径（image_prompt 优先）', /fullImagePrompt \|\| sb\.description/.test(FE))
}

console.log('\n[③ 缓存失效 + ④ 去重]')
{
  const BE = read('backend/src/agents/tools/storyboard-tools.ts')
  check('★ 改内容字段 ⇒ image_prompt 标脏', /image-prompt-marked-stale/.test(BE) && /updates\.imagePrompt = null/.test(BE))
  check('内容字段清单含 description/result/action/start_state', /const contentTouched = \['description', 'result', 'action', 'start_state'\]/.test(BE))
  check('★ 组装去重函数存在', /function dedupePlotState\(/.test(BE))
  check('★ image_prompt 拼装已用去重结果', /dedupePlotState\(String\(sp\.description/.test(BE) && /plotStateDedup/.test(BE))
  check('去重被触发时有 flow-log', /plot-state-deduped/.test(BE))
  check('insert 落库 start_state', /startState: \(sp as any\)\.start_state/.test(BE))
}

console.log('\n[回归：单1 密度档改动仍在]')
{
  check('shot-duration 仍用 tightestDensityTier', /tightestDensityTier\(/.test(read('backend/src/services/shot-duration.ts')))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
