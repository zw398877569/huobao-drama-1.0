// ★ [piweb] msg-20261222-009（单4）离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-step2-beat-split-density-20261222-009.ts
//
// 背景: 密度档以前【完全不进 step2 提示词】⇒ 模型不知道这场该快切还是慢推
//   ⇒ ep47 打斗场（有 2 个「高潮」）照样 6 个 8 秒长镜、一镜塞两个 beat（"被推+撞墙+刀脱手"）。
// 单4（用户拍板 A = 真拆镜）三件：
//   ① planner 把 ctx.scene_density（本场最紧档）注入 step2
//   ② step2 模板加「按密度档切 beat」规则（high = 一镜一 beat 3-5s）
//   ③ 代码兜底：high 档 + 动作线索≥3 + ≥6s ⇒ flow-log shot-multi-beat-detected（只告警不自动拆）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeSceneDensityMap, isLikelyMultiBeatShot, tightestDensityTier } from '../../backend/src/services/shot-duration-rules.ts'
import { detectMotionSignals } from '../../backend/src/utils/static-shot-policy.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const D = (fn?: string | null) => ({ 铺垫: 'low', 余韵: 'low', 悬念: 'low', 揭露: 'medium', 对峙: 'medium', 反转: 'high', 高潮: 'high', 情感爆发: 'high' } as any)[fn || ''] || null

console.log('[① computeSceneDensityMap 纯函数]')
{
  const m = computeSceneDensityMap([
    { scene_id: 118, intent_function: '铺垫' },
    { scene_id: 118, intent_function: '高潮' },
    { scene_id: 119, intent_function: '铺垫' },
    { scene_id: 120, intent_function: null },
  ] as any[], D)
  check('★ 同场含「高潮」⇒ high（ep47 场景118 实测组合）', m[118] === 'high', m)
  check('全「铺垫」的场 ⇒ low', m[119] === 'low', m)
  check('判不出功能的场不产出条目', m[120] === undefined, m)
  check('与 tightestDensityTier 同口径', tightestDensityTier(['low', 'high']) === m[118])
  check('空输入 → 空 map', Object.keys(computeSceneDensityMap([], D)).length === 0)
}

console.log('\n[② 注入 + 模板规则]')
{
  const P = read('backend/src/services/storyboard-planner-service.ts')
  check('★ planner 把 scene_density 注入 step2 ctx', /scene_density: sceneDensity/.test(P))
  check('注入值走 computeSceneDensityMap（与单1 同口径）', /computeSceneDensityMap\(plan as any\[\], densityOfFn\)/.test(P))
  check('注入有 flow-log（灰度可观测）', /step2-scene-density/.test(P))

  for (const f of ['backend/src/prompt-templates/general.ts', 'backend/src/prompt-templates/minimax-h3.ts']) {
    const src = read(f)
    const name = f.split('/').pop()
    check(`${name}: beat 规则存在`, /按密度档切 beat/.test(src))
    check(`${name}: high = 一镜一 beat + 3~5s`, /high（高潮 \/ 反转 \/ 情感爆发）: 【一镜只演一个动作 beat】（3~5s）/.test(src))
    check(`${name}: 过程与结果必须分镜承载`, /过程（action）与结果（result）分镜承载/.test(src))
    check(`${name}: 密度档不是凑时长配额`, /不是"凑时长"的配额/.test(src))
    check(`${name}: 没给 scene_density 时按 medium（零回归）`, /没给 scene_density 时按 medium 处理/.test(src))
  }
}

console.log('\n[③ 兜底告警]')
{
  const P = read('backend/src/services/storyboard-planner-service.ts')
  check('★ 有 shot-multi-beat-detected 告警', /shot-multi-beat-detected/.test(P))
  check('兜底在 step3 自算密度（不依赖 step2 局部变量）', /densityMap3 = computeSceneDensityMap\(validatedDetails/.test(P))
  check('兜底是软级（不抛错）', !/shot-multi-beat-detected[\s\S]{0,200}throw/.test(P))

  // 判据本身
  const ep47_6 = '拦路者被推得连退两步，后背重重撞上土墙，手中单刀脱手掉在碎石地上弹了一下。'
  const sig6 = detectMotionSignals(['', ep47_6, ''])
  check('★ ep47 #6（被推+撞墙+脱手+弹跳）在 high 档 6s ⇒ 判多 beat', isLikelyMultiBeatShot({ density: 'high', durationSeconds: 6, motionSignals: sig6 }), sig6)
  check('同一镜若在 low 档 ⇒ 不判（low 允许长镜）', !isLikelyMultiBeatShot({ density: 'low', durationSeconds: 6, motionSignals: sig6 }))
  check('线索不足（只 1 个动作）⇒ 不判', !isLikelyMultiBeatShot({ density: 'high', durationSeconds: 6, motionSignals: ['走'] }))
  check('时长短（3s）⇒ 不判', !isLikelyMultiBeatShot({ density: 'high', durationSeconds: 3, motionSignals: sig6 }))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
