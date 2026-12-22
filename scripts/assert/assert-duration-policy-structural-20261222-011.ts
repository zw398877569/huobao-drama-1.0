// ★ [piweb] msg-20261222-011 离线断言（组A 时长口径 + 组B 成片口径/过渡镜）
//   cd backend && npx tsx ../scripts/assert/assert-duration-policy-structural-20261222-011.ts
//
// 背景（PM 复核定稿）：公式估的 target 被当成硬指标 ⇒ ep48「5 镜×4s=20s 物理下界」与「对齐 target ±10%」
//   数学上无解 ⇒ 模型给 29s 被判超 → 压到 3~4 镜 → 撞 zod「主体镜 ≥5」→ 400。
// 定稿口径：公式=兜底/展示；模型 Σ=成片；体检只判结构；用户手填值=目标 ±20%。
// 本脚本守住:
//   A1 体检只判结构（镜数 / 单镜区间 / 台词装不下），不再按 target 比例压
//   A2 提示词里不再有「对齐 targetDuration ±10%」；audit hint 里不再有「0.9~1.1」
//   A3 target 下界 25s（脱离 5×4 死锁）；用户手填值走 ±20%
//   B1 过渡镜 2s 不被「五因子偏差覆盖」吃掉
//   B2 成片口径体检（落库 Σ vs plan Σ > 1.3× 告警）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  auditShotPlanDuration, MIN_TARGET_SECONDS, MIN_SHOT_PLAN_COUNT, MIN_SHOT_SECONDS, MAX_SHOT_SECONDS,
} from '../../backend/src/services/target-duration-estimator.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const shots = (durations: number[]) => durations.map(d => ({ duration: d, is_transition: false }))

console.log('[A1 体检只判结构]')
{
  // ep48 原案：5 镜 29s、target 18（公式）—— 现在应当【通过】
  const ep48 = auditShotPlanDuration(shots([6, 6, 6, 5, 6]), 18, { targetSource: 'derived-from-script', dialogueChars: 3 })
  check('★ ep48 原案（5 镜 29s / target 18）不再被判超', ep48.ok === true, ep48)

  const tooFew = auditShotPlanDuration(shots([6, 6, 6]), 30, { targetSource: 'derived-from-script' })
  check('★ 主体镜 < 5 仍判不合格（硬下限）', tooFew.ok === false && /下限/.test(tooFew.hint || ''), tooFew)

  const tooShort = auditShotPlanDuration(shots([6, 3, 6, 6, 6]), 30, { targetSource: 'derived-from-script' })
  check(`单镜 < ${MIN_SHOT_SECONDS}s 判不合格`, tooShort.ok === false && /超出/.test(tooShort.hint || ''), tooShort)

  const tooLong = auditShotPlanDuration(shots([6, 20, 6, 6, 6]), 30, { targetSource: 'derived-from-script' })
  check(`单镜 > ${MAX_SHOT_SECONDS}s 判不合格`, tooLong.ok === false, tooLong)

  const dlgTooLong = auditShotPlanDuration(shots([4, 4, 4, 4, 4]), 30, { targetSource: 'derived-from-script', dialogueChars: 300 })
  check('★ 台词装不下（300 字 ≈ 67s）判不合格', dlgTooLong.ok === false && /台词/.test(dlgTooLong.hint || ''), dlgTooLong)

  const manyShots = auditShotPlanDuration(shots(new Array(20).fill(6)), 30, { targetSource: 'derived-from-script' })
  check('★ 拆得过碎不再被"超 target"判错（结构合规就通过）', manyShots.ok === true, manyShots)
}

console.log('\n[A2 提示词/hint 里的"逼压缩"话术已删]')
{
  const GEN = read('backend/src/prompt-templates/general.ts')
  check('★ 提示词不再有「对齐 targetDuration ±10%」', !/对齐 targetDuration/.test(GEN))
  check('提示词明说"不是配额、由叙事节拍决定"', /不是必须凑够的配额/.test(GEN) && /叙事节拍/.test(GEN))
  const EST = read('backend/src/services/target-duration-estimator.ts')
  check('★ audit 代码里不再生成 "target×0.9~1.1" 的 hint', !/target \* 0\.9.*target \* 1\.1/.test(EST))
}

console.log('\n[A3 下界 25s + 用户手填 ±20%]')
{
  check('★ MIN_TARGET_SECONDS = 25（物理下界 20 之上留余量）', MIN_TARGET_SECONDS === 25, MIN_TARGET_SECONDS)
  check('常量自洽: 25 > 5 镜 × 4s', MIN_TARGET_SECONDS > MIN_SHOT_PLAN_COUNT * MIN_SHOT_SECONDS)
  const userOver = auditShotPlanDuration(shots([8, 8, 8, 8, 8]), 30, { targetSource: 'episode-setting' })
  check('★ 用户手填 30s / 实际 40s（+33%）判偏离', userOver.ok === false && /偏离/.test(userOver.hint || ''), userOver)
  const userOk = auditShotPlanDuration(shots([7, 6, 6, 6, 6]), 30, { targetSource: 'episode-setting' })
  check('用户手填 30s / 实际 31s（+3%）通过', userOk.ok === true, userOk)
  const derivedOver = auditShotPlanDuration(shots([8, 8, 8, 8, 8]), 30, { targetSource: 'derived-from-script' })
  check('★ 公式 target 时不做 ±20% 偏离判定（只判结构）', derivedOver.ok === true, derivedOver)
}

console.log('\n[B1 过渡镜 2s 不被五因子覆盖]')
{
  const P = read('backend/src/services/storyboard-planner-service.ts')
  check('★ 偏差覆盖块跳过 is_transition', /继续\s*$/.test('') || /__specIsTransition === true\) continue/.test(P))
  check('有注释说明 ep47 #7 落库 8s 的事故', /过渡镜 2s 会被五因子/.test(P))
}

console.log('\n[B2 成片口径体检]')
{
  const P = read('backend/src/services/storyboard-planner-service.ts')
  check('★ 有 episode-duration-drift 告警', /episode-duration-drift/.test(P))
  check('比的是 plan Σ vs 落库 Σ（都排除过渡镜）', /planSum/.test(P) && /finalSum/.test(P) && /__specIsTransition !== true/.test(P))
  check('只告警不阻断（软级）', !/episode-duration-drift[\s\S]{0,200}throw/.test(P))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
