// ★ [piweb] msg-20261221-011 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-step1-target-duration-20261221-011.ts
//
// 背景（2026-12-21 drama40 / ep47 实测）:
//   剧本 585 字 / 台词 233 字 / 4 场 → step1 却拆出 31 镜、Σ141s。
//   根因 = runStep1 的 targetDuration 硬编码兜底 100s, 且 prompt 要求"主体镜 Σ 对齐 targetDuration ±10%,
//   允许加无台词镜补节奏" ⇒ 模型为凑 100s 把每个动作拆成一镜。
// 本脚本守住:
//   A 估算器口径（台词 4.5 字/秒 + 描述 18 字/秒 + 每场 6s 地板, clamp 12~100）
//   B ★ 长剧本零回归（上限 = 老默认 100s, 只调小不调大）
//   C 体检纯函数（超 1.35 倍 → 判不合格并要求合并镜头; 欠 0.65 倍 → 判太少）
//   D 接线: runStep1 用推导值 + 体检不合格【带反馈重出一次】+ 过渡镜不计入口径
//   E prompt: 短剧本防碎片化硬规则
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  estimateTargetDuration, auditShotPlanDuration,
  MAX_TARGET_SECONDS, MIN_TARGET_SECONDS, MIN_SHOT_PLAN_COUNT, MIN_SHOT_SECONDS,
} from '../../backend/src/services/target-duration-estimator.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 估算器口径]')
{
  const ep47 = estimateTargetDuration({ scriptChars: 585, dialogueChars: 233, sceneCount: 4 })
  check('★ ep47（585 字 / 台词 233 字 / 4 场）→ 71s（不是老的 100s）', ep47.seconds === 71, ep47)
  const tiny = estimateTargetDuration({ scriptChars: 600, dialogueChars: 3, sceneCount: 1 })
  check('★ 17 行短剧本（台词 3 字）→ 34s 级别（老口径 100s → 拆 31 镜）', tiny.seconds >= 30 && tiny.seconds <= 40, tiny)
  const noDialogue = estimateTargetDuration({ scriptChars: 0, dialogueChars: 0, sceneCount: 1 })
  check('空剧本 → 场景地板 (6s) 抬起下限 12s', noDialogue.seconds === MIN_TARGET_SECONDS, noDialogue)
  const multi = estimateTargetDuration({ scriptChars: 10, dialogueChars: 0, sceneCount: 5 })
  check('多场景 → 每场 6s 地板生效 (5 场 → 30s)', multi.seconds === 30, multi)
}

console.log('\n[A2 台词地板（台词必须装得下）]')
{
  // ★ [piweb] msg-20261221-012: ep47 实测 —— 目标被压到 33s (dialogueChars 恒 0 的 bug) ⇒
  //   step2 反复判「台词装不进单镜上限」→ 局部重试两轮 → 用户体感"step2 很久"
  const cramped = estimateTargetDuration({ scriptChars: 585, dialogueChars: 585, sceneCount: 2 })
  check('★ 台词 585 字 (≈130s 口播) → 目标被台词地板抬到 ≥130s（不再压到 33s）', cramped.seconds >= 130, cramped)
  const huge = estimateTargetDuration({ scriptChars: 5000, dialogueChars: 4000, sceneCount: 6 })
  check('超长台词封顶 180s（ABSOLUTE_MAX）', huge.seconds === 180, huge)
}

console.log('\n[A3 剧本解析（dialogueChars 不再恒 0）]')
{
  const { deriveTargetDurationFromScript } = require('../../backend/src/services/target-duration-estimator.ts')
  const script = [
    '## S1 | 外景 · 巷 | 黄昏',
    '',
    '拦路者立在巷子中央，单刀垂在腿边。',
    '',
    '刀客：我走了三百里，不是来听这两个字的。',
    '',
    '拦路者：山门今晚封。你带的东西，交出来。',
  ].join('\n')
  const d = deriveTargetDurationFromScript(script, ['刀客', '拦路者'], 1)
  check('★ 真台词字数被算进来（不再是 0）', d.dialogueChars === 33, d)
  check('目标时长按台词 + 描述成立（小样本 → 抬到下限 12s）', d.seconds >= 12 && d.seconds <= 40, d)
}

console.log('\n[A4 目标下限 = 5 镜 × 4s（防与 shot_plan 硬下限死锁）]')
{
  const ep48 = estimateTargetDuration({ scriptChars: 313, dialogueChars: 3, sceneCount: 1 })
  // ★ msg-20261222-011（组A）: 下界从 20 → 25（物理下界 5×4=20 之上留 25% 余量）
  check('★ 313 字/3 台词/1 场 → 25s（物理下界 20s 之上留余量）', ep48.seconds === 25, ep48)
  check('★ 下限 25s > 物理下界 5 镜 × 4s', MIN_TARGET_SECONDS === 25 && MIN_TARGET_SECONDS > MIN_SHOT_PLAN_COUNT * MIN_SHOT_SECONDS, { MIN_TARGET_SECONDS })
  check('空剧本也抬到 25s', estimateTargetDuration({ scriptChars: 0, dialogueChars: 0, sceneCount: 1 }).seconds === 25)
  check('25s 下 5 镜平均 5s（单镜区间 4~15 内，可行）', Math.round(ep48.seconds / MIN_SHOT_PLAN_COUNT) === 5)
}

console.log('\n[B 长剧本零回归（上限 = 老默认 100）]')
{
  const long = estimateTargetDuration({ scriptChars: 5000, dialogueChars: 300, sceneCount: 8 })
  check('★ 长剧本封顶 100s（与老默认一致 ⇒ 行为不变）', long.seconds === MAX_TARGET_SECONDS, long)
  const overDialogue = estimateTargetDuration({ scriptChars: 900, dialogueChars: 800, sceneCount: 2 })
  // ★ msg-20261221-012 起: 台词装不下时会抬上限 (800/4.5≈178 ×1.15≈205) —— 不再是固定 100
  check('台词超长时按台词速度算（800/4.5 ≈ 178 → 抬到封顶 180s）', overDialogue.seconds === 180, overDialogue)
}

console.log('\n[C 体检纯函数]')
{
  // ★ msg-20261222-011（组A）: 体检改为【结构判据】—— 不再按 target 比例压
  const ok = auditShotPlanDuration([{ duration: 6 }, { duration: 6 }, { duration: 6 }, { duration: 6 }, { duration: 6 }], 30, { targetSource: 'derived-from-script' })
  check('5 镜合规 → 合格', ok.ok && ok.shotCount === 5, ok)
  const manyShots = auditShotPlanDuration(Array.from({ length: 31 }, () => ({ duration: 5 })), 71, { targetSource: 'derived-from-script' })
  check('★ 31 镜 Σ155s / target 71s → 现在【通过】（不再按 target 比例压）', manyShots.ok === true, manyShots)
  const tooFewShots = auditShotPlanDuration([{ duration: 6 }, { duration: 6 }, { duration: 6 }], 30, { targetSource: 'derived-from-script' })
  check('★ 主体镜 < 5 → 不合格（hard 下限）', !tooFewShots.ok && /下限/.test(tooFewShots.hint || ''), tooFewShots)
  check('★ 不合格 hint 要求"补足镜头"且不砍台词', /补足镜头/.test(tooFewShots.hint || '') && !/砍台词/.test(tooFewShots.hint || ''), tooFewShots.hint)
  const withTransition = auditShotPlanDuration([
    { duration: 6 }, { duration: 6 }, { duration: 6 }, { duration: 6 }, { duration: 6 },
    { duration: 2, is_transition: true },
  ], 10, { targetSource: 'derived-from-script' })
  check('★ 过渡镜 2s 不计入 Σ 口径（主体 5 镜 = 30s）', withTransition.ok && withTransition.totalDuration === 30 && withTransition.shotCount === 5, withTransition)
}

console.log('\n[D 接线]')
{
  const PLANNER = read('backend/src/services/storyboard-planner-service.ts')
  check('★ runStep1 用推导值（不再硬编码 ?? 100）', /ctx\.targetDuration \?\? derivedTarget\.seconds/.test(PLANNER) && !/targetDuration: ctx\.targetDuration \?\? 100/.test(PLANNER))
  check('推导值进提示词', /targetDuration: effectiveTargetDuration/.test(PLANNER))
  check('★ 体检不合格 → 带反馈重出一次（只一次）', /for \(let attempt = 0; attempt < 1; attempt\+\+\)/.test(PLANNER) && /callStep1Once\(audit\.hint\)/.test(PLANNER))
  check('体检结果进 flow-log（可复盘）', /step1-duration-audit/.test(PLANNER) && /step1-target-duration/.test(PLANNER))
  const EST = read('backend/src/services/target-duration-estimator.ts')
  check('★ 估算器用静态 import 拿剧本解析（ESM 里 require 不存在 → 台词字数曾恒为 0）',
    /^import \{ parseRealScriptDialogue \}/m.test(EST) && !/require\('\.\/dialogue-provenance/.test(EST))
}

console.log('\n[E prompt 硬规则]')
{
  const GEN = read('backend/src/prompt-templates/general.ts')
  check('★ 短剧本防碎片化规则在 step1 提示词里', /短剧本防碎片化/.test(GEN))
  check('禁止把同一动作 beat 拆成多镜', /禁止】把同一个动作 beat 拆成多镜/.test(GEN))
  check('禁止为凑时长凭空加反应镜/空镜', /凭空加反应镜 \/ 空镜/.test(GEN))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
