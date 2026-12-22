// ★ [piweb] msg-20261222-003 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-content-first-budget-20261222-003.ts
//
// 用户拍板（2026-12-22）:
//   P2 删掉「凑够目标时长」机制（§5.2b 补空镜 + §5.2① 删无台词镜）—— 时长由内容决定;
//      超预算只告警不删镜（选 A）。
//   P3 动作 beat 进行中禁止插环境空镜（提示词 + 代码兜底剔除 + 留痕）。
//   P4 高潮/揭露镜禁止判静镜 + 参考模式降级留痕。
// 本脚本守住:
//   A content-first 默认: 超预算不删 / 欠预算不补 / 有可查 event; legacy 仍可复用（回归对照）
//   B P3 兜底: ep47 真实结构里动作段空镜被剔除, 首/末空镜保留, 连续空镜全剔
//   C P4: 高潮/揭露强制非静镜（前后端两份一致）; 普通镜判定不变
//   D 接线: planner 用默认口径 + 剔除留痕; 前端/后端有降级留痕
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { settleSpecDurations } from '../../backend/src/services/storyboard-split-spec.ts'
import { removeEmptyShotsBetweenActionShots, isEmptyEnvironmentShot, isActionBeatShot } from '../../backend/src/services/action-beat-filler-guard.ts'
import { decideStaticShot, isBurstDramaticFunction } from '../../backend/src/utils/static-shot-policy.ts'
import { decideStaticShot as decideStaticShotFE } from '../../frontend/app/utils/static-shot-policy.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const mk = (over: number, noDlg: number, first: number) => {
  const shots: any[] = []
  for (let i = 0; i < over; i++) shots.push({ dialogue: '台词'.repeat(3), chars: 6, isTransition: false, character_ids: [1] })
  for (let i = 0; i < noDlg; i++) shots.push({ dialogue: '', chars: 0, isTransition: false, character_ids: [] })
  for (let i = 0; i < first; i++) shots.push({ dialogue: '', chars: 0, isTransition: true, character_ids: [] })
  return shots
}

console.log('[A content-first 是默认口径]')
{
  const over = settleSpecDurations(mk(12, 20, 0), 100)
  check('★ 超预算 → 一个镜都不删（deleted=0）', over.deleted === 0, { deleted: over.deleted, n: over.shots.length })
  check('★ 超预算留可查 event（budget-over-warn-only）', over.events.some(e => e.code === 'budget-over-warn-only'), over.events.map(e => e.code))

  const under = settleSpecDurations(mk(10, 0, 0), 100)
  check('★ 欠预算 → 一个空镜都不补（filled=0）', under.filled === 0, { filled: under.filled, n: under.shots.length })
  check('★ 欠预算留可查 event（budget-under-warn-only）', under.events.some(e => e.code === 'budget-under-warn-only'), under.events.map(e => e.code))

  const legacyOver = settleSpecDurations(mk(12, 20, 0), 100, { budgetPolicy: 'legacy' })
  check('legacy 口径仍可复用（超预算会删）', legacyOver.deleted > 0, { deleted: legacyOver.deleted })
  const legacyUnder = settleSpecDurations(mk(10, 0, 0), 100, { budgetPolicy: 'legacy' })
  check('legacy 口径仍可复用（欠预算会补）', legacyUnder.filled > 0, { filled: legacyUnder.filled })
}

console.log('\n[B P3 动作段空镜兜底剔除]')
{
  const empty = { dialogue: '', character_ids: [], action: '镜头在场景内缓慢移动，交代环境与现场气氛，不出现人物。', description: '环境空镜：当前场景，画面里没有人。', shot_number: 0 }
  const action = (n: number, desc: string) => ({ dialogue: '', character_ids: [1], action: '', description: desc, shot_number: n })
  // ep47 真实结构: 开场空镜 → 抡刀 → 空镜×2 → 相撞 → 空镜×2 → 撞墙 → 收尾空镜
  const ep47 = [
    { ...empty, shot_number: 1 },
    action(2, '刀客手腕一翻，单刀从右下方抡起至肩高停住。'),
    { ...empty, shot_number: 3 },
    { ...empty, shot_number: 4 },
    action(5, '拦路者猛冲上前单刀劈下，两刀在半空猛烈撞击。'),
    { ...empty, shot_number: 6 },
    { ...empty, shot_number: 7 },
    action(8, '拦路者被推得连退两步，后背撞上土墙，单刀脱手。'),
    { ...empty, shot_number: 9 },
  ]
  const r = removeEmptyShotsBetweenActionShots(ep47 as any)
  check('★ 动作段之间的空镜全被剔除（#3 #4 #6 #7）', JSON.stringify(r.removedShotNumbers) === JSON.stringify([3, 4, 6, 7]), r.removedShotNumbers)
  check('★ 开场空镜保留（建立镜合法）', r.kept.some((s: any) => s.shot_number === 1))
  check('★ 收尾空镜保留（余韵镜合法）', r.kept.some((s: any) => s.shot_number === 9))
  check('动作实镜一个不少', r.kept.filter((s: any) => isActionBeatShot(s)).length === 3)
  check('空镜判定口径: 无台词+无角色+非过渡', isEmptyEnvironmentShot(empty as any) && !isEmptyEnvironmentShot({ ...empty, character_ids: [1] } as any))
}

console.log('\n[C P4 爆点镜强制非静镜]')
{
  check('高潮/揭露 命中', isBurstDramaticFunction('高潮') && isBurstDramaticFunction('揭露'))
  check('铺垫/余韵 不命中', !isBurstDramaticFunction('铺垫') && !isBurstDramaticFunction('余韵'))
  const base = { movement: '固定', dialogue: '', characterIds: [1], result: '', action: '', description: '两人对视。' }
  const beNormal = decideStaticShot(base as any)
  check('普通镜按原判定（仍可判静镜）', beNormal.isStatic === true, beNormal.isStatic)
  const beBurst = decideStaticShot({ ...base, dramaticFunction: '高潮' } as any)
  check('★ 后端: 高潮镜 → 非静镜', beBurst.isStatic === false, beBurst.reasons)
  const feBurst = decideStaticShotFE({ ...base, dramaticFunction: '高潮' } as any)
  check('★ 前端: 与后端一致（高潮镜 → 非静镜）', feBurst.isStatic === false)
}

console.log('\n[D2 P3 提示词层（两份 step2 模板都要有）]')
{
  const GEN = read('backend/src/prompt-templates/general.ts')
  const H3 = read('backend/src/prompt-templates/minimax-h3.ts')
  for (const [label, src] of [['general', GEN], ['minimax-h3', H3]] as const) {
    check(`${label}: ★ 写明「动作进行中禁止插空镜」`, /动作进行中禁止插空镜/.test(src))
    check(`${label}: 给出允许插空镜的三处位置`, /开场建立镜之前/.test(src) && /情绪停顿/.test(src) && /收尾余韵/.test(src))
    check(`${label}: 要求"加长前后动作镜"而不是造空镜`, /加长前后动作镜/.test(src))
  }
}

console.log('\n[D 接线]')
{
  const PLANNER = read('backend/src/services/storyboard-planner-service.ts')
  check('planner 结算后调兜底剔除', /removeEmptyShotsBetweenActionShots\(specFinalDetails/.test(PLANNER))
  check('剔除有留痕（action-beat-empty-shots-removed）', /action-beat-empty-shots-removed/.test(PLANNER))
  check('结算日志标明 content-first', /budgetPolicy: 'content-first'/.test(PLANNER))
  const VUE = read('frontend/app/composables/useVideoGeneration.ts')
  check('★ 前端把 dramatic_function 传进静镜判定', /dramaticFunction: sb\.dramatic_function/.test(VUE))
  check('★ 尾帧未就绪 → toast + 上报降级原因', /missing_last_frame/.test(VUE))
  const V = read('backend/src/routes/videos.ts')
  check('★ 后端记录降级原因（reference-mode-degraded）', /reference-mode-degraded/.test(V))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
