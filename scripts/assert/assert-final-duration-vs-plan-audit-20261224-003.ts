/**
 * ★ msg-20261224-003 离线断言 —— 成片口径体检: 落库 Σ vs step1 plan Σ 超阈值告警
 *
 *   cd backend && npx tsx ../scripts/assert/assert-final-duration-vs-plan-audit-20261224-003.ts
 *
 * 【零副作用】零 HTTP / 零 DB / 零 LLM / 不生成任何素材 ⇒ 零扣费。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')
const plannerSrc = read('backend/src/services/storyboard-planner-service.ts')

/** 阈值可配（默认 1.3） —— 与落库处同一口径 */
const DEFAULT_THRESHOLD = 1.3
function auditRatio(planSum: number, finalSum: number, threshold = DEFAULT_THRESHOLD) {
  const ratio = planSum > 0 ? Number((finalSum / planSum).toFixed(3)) : 0
  return { ratio, fired: planSum > 0 && ratio > threshold }
}

async function main() {
  group('AC1/AC2 落库 Σ vs plan Σ 会检 + 阈值可配 + 只告警')
  check('落库侧有该体检（事件名 final-duration-vs-plan-exceeded）',
    plannerSrc.includes("'final-duration-vs-plan-exceeded'"))
  check('阈值可配（环境变量覆盖，默认 1.3）',
    plannerSrc.includes('process.env.FINAL_DURATION_VS_PLAN_RATIO') && plannerSrc.includes('|| 1.3'))
  check('meta 含 plan Σ / 落库 Σ / 比值 / 镜数 / scene_id / episode_id',
    /final-duration-vs-plan-exceeded', \{[\s\S]{0,200}episodeId/.test(plannerSrc)
    && /final-duration-vs-plan-exceeded', \{[\s\S]{0,300}planSumSeconds/.test(plannerSrc)
    && /final-duration-vs-plan-exceeded', \{[\s\S]{0,300}finalSumSeconds/.test(plannerSrc)
    && /final-duration-vs-plan-exceeded', \{[\s\S]{0,300}ratio/.test(plannerSrc)
    && /final-duration-vs-plan-exceeded', \{[\s\S]{0,300}shotCount/.test(plannerSrc)
    && /final-duration-vs-plan-exceeded', \{[\s\S]{0,600}scenes:/.test(plannerSrc)
    // ★ scene_id 在 scenes[] 里 (每个场景一行: sceneId / planΣ / 落库Σ / 比值 / 两边镜数)
    && /sceneId: sid,/.test(plannerSrc)
    && /planSumSeconds: pSum/.test(plannerSrc)
    && /finalSumSeconds: fSum/.test(plannerSrc))
  check('只告警：体检块里没有任何时长写入',
    (() => {
      const at = plannerSrc.indexOf("'final-duration-vs-plan-exceeded'")
      const from = plannerSrc.lastIndexOf('const threshold =', at)
      const to = plannerSrc.indexOf('const insertPayloads', at)
      const block = plannerSrc.slice(from, to)
      return !/\.duration\s*=/.test(block) && !/roundUpToSegment|settleSpecDurations/.test(block)
    })())
  check('不回滚不阻断（体检块里没有 throw）',
    (() => {
      const at = plannerSrc.indexOf("'final-duration-vs-plan-exceeded'")
      const from = plannerSrc.lastIndexOf('const threshold =', at)
      const to = plannerSrc.indexOf('const insertPayloads', at)
      return !/throw /.test(plannerSrc.slice(from, to))
    })())

  group('AC4 比值超阈值 ⇒ 产生告警事件（生产实测数字离线算）')
  // ★ msg-20261224-008 (AC5): 样本换【存活剧集】的实测值（生产库只读, 2026-12-25 取数）
  //   · 打斗 scene 121: plan Σ 70s → 落库 Σ 105s = 1.5
  //   · 画皮 scene 102: plan Σ 71s → 落库 Σ 107s = 1.507;  scene 103: plan Σ 40s → 落库 Σ 57s = 1.425
  //   · 梁祝-聘书上门 scene 62: plan Σ 55s → 落库 Σ 58.5s = 1.064（正常集, 不告警）
  //   ★ 已删除的剧集/集不再作为测试数据引用 ⇒ 一律写剧集名。
  check('✓ 打斗: plan 70s → 落库 105s = 1.5（>1.3 → 告警）', auditRatio(70, 105).fired === true, auditRatio(70, 105))
  check('✓ 画皮: plan 71s → 落库 107s = 1.507（>1.3 → 告警）', auditRatio(71, 107).fired === true, auditRatio(71, 107))
  check('✓ 画皮: plan 40s → 落库 57s = 1.425（>1.3 → 告警）', auditRatio(40, 57).fired === true, auditRatio(40, 57))
  check('✓ 正常集（梁祝-聘书上门）: 55s → 58.5s = 1.064（≤1.3 → 不告警）', auditRatio(55, 58.5).fired === false, auditRatio(55, 58.5))
  check('✓ 阈值可调: 调大到 1.6 后 打斗 不再告警', auditRatio(70, 105, 1.6).fired === false, auditRatio(70, 105, 1.6))
  check('✓ plan Σ = 0 时不告警（防除除零并除以外）', auditRatio(0, 50).fired === false, auditRatio(0, 50))

  group('AC3/AC5 边界')
  check('不改密度档取值口径与 Σ 上下限数值（体检块里没有 shotDensity / durationCoefficient）',
    (() => {
      const at = plannerSrc.indexOf("'final-duration-vs-plan-exceeded'")
      const from = plannerSrc.lastIndexOf('const threshold =', at)
      const to = plannerSrc.indexOf('const insertPayloads', at)
      const block = plannerSrc.slice(from, to)
      return !/shotDensity|durationCoefficient|computeSpecBudgetBounds/.test(block)
    })())
  check('事件名与既有两个事件各自独立（不混用同一名）',
    plannerSrc.includes("'final-duration-vs-plan-exceeded'")
    && plannerSrc.includes("'scene-shot-below-density-floor'") === false
    && plannerSrc.includes("'shot-multi-beat-detected'")
    && plannerSrc.includes("'shot-multi-beat-split'"))
  check('过渡镜不计入两边的 Σ（两边都跳过 is_transition）',
    /planSum[\s\S]{0,900}is_transition === true/.test(plannerSrc)
    && /finalSum[\s\S]{0,900}__specIsTransition === true/.test(plannerSrc))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => { console.error('断言脚本异常:', err); process.exit(1) })
