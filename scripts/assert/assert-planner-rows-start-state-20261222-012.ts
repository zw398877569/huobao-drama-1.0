// ★ [piweb] msg-20261222-012 离线断言
//   cd backend && npx tsx ../scripts/assert/assert-planner-rows-start-state-20261222-012.ts
//
// 实跑（ep48 全流程）暴露的三个漏洞：
//   ① planner 落库漏 start_state（只给 agent 路径加过）⇒ 落库全 NULL ⇒ 首帧只能回退 description
//   ② step3 的 target 与 step1 不同源（step1=25 / step3=90）⇒ 日志出现两个 target
//   ③ 「推 + 连退 + 撞墙」这类镜只命中 1 个动作线索 ⇒ 多 beat 兜底漏报 + step2 未拆开
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectMotionSignals } from '../../backend/src/utils/static-shot-policy.ts'
import { isLikelyMultiBeatShot } from '../../backend/src/services/shot-duration-rules.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const PLANNER = read('backend/src/services/storyboard-planner-service.ts')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[① planner 落库 start_state]')
check('★ planner insert 里有 startState', /startState: \(det as any\)\.start_state\?\.trim\(\) \|\| null/.test(PLANNER))
check('空值落 null（不是空串）', /\|\| null,/.test(PLANNER))

console.log('\n[①b H3 step2 的【字段清单】必须列 start_state（实跑全 NULL 的真因）]')
{
  const H3 = read('backend/src/prompt-templates/minimax-h3.ts')
  check('★ H3 字段清单里有 start_state 行（且 schema 已声明，防 zod strip）', /^\s{2}start_state\s+\(string,/m.test(H3) && /start_state: z\.string\(\)\.nullish\(\)/.test(H3))
  check('H3 清单写明三时点/施动者', /三时点: start_state\(动作前\)/.test(H3) && /被动句写明施动者/.test(H3))
  const GEN = read('backend/src/prompt-templates/general.ts')
  check('general 的输出 JSON 清单也含 start_state', /description, result, start_state, atmosphere/.test(GEN))
}

console.log('\n[② target 口径统一]')
check('★ step1 把 step1_target 存进 planning_data', /step1_target: effectiveTargetDuration/.test(PLANNER))
check('PlanningData 有 step1_target 字段', /step1_target\?: number/.test(PLANNER))
check('★ step3 优先用 step1_target（不再独立取 90/100）', /planningData\.step1_target && planningData\.step1_target > 0/.test(PLANNER))

console.log('\n[③ 施力/位移词 + 兜底阈值]')
{
  const BE = read('backend/src/utils/static-shot-policy.ts')
  const FE = read('frontend/app/utils/static-shot-policy.ts')
  // ★ 刻意【不】收裸『推』——它会命中"缓慢推镜"这类运镜描述, 把静镜判成动作镜（已有回归断言守着）
  for (const w of ['推开', '推出', '推得', '逼退', '后退', '连退', '踉跄']) {
    check(`中文词表含「${w}」（前后端一致）`, BE.includes(`'${w}'`) && FE.includes(`'${w}'`))
  }
  check('★ 词表【不含】裸『推』（防"缓慢推镜"被判动作镜）', !BE.includes("'推',") && !FE.includes("'推',"))
  const d = '刀客顺着刀背将拦路者往外推，拦路者连退两步，后背重重撞上土墙。'
  const sig = detectMotionSignals([d, '', ''])
  check('★ ep48 #6 现在命中 ≥2 线索', sig.length >= 2, sig)
  check('★ 该镜在 high 档 6s 判「多 beat」', isLikelyMultiBeatShot({ density: 'high', durationSeconds: 6, motionSignals: sig }))
  check('兜底阈值 3（"走/走近"这类单 beat 不误报）', /minSignals = opts\.minSignals \?\? 3/.test(read('backend/src/services/shot-duration-rules.ts')))
  check('单 beat 短镜仍不误报', !isLikelyMultiBeatShot({ density: 'high', durationSeconds: 3, motionSignals: ['撞'] }))
  check('★ "走/走近"这类单 beat 长镜不误报（实跑曾 3 条误报）', !isLikelyMultiBeatShot({ density: 'high', durationSeconds: 8, motionSignals: ['走', '走近'] }))
  check('★ 三人剪影挥刀（挥/挥刀/交错 = 3 线索）仍判多 beat', isLikelyMultiBeatShot({ density: 'high', durationSeconds: 9, motionSignals: ['挥', '挥刀', '交错'] }))
}

console.log('\n[④ step2 模板加强：施力 + 受力结果不许同镜]')
for (const f of ['backend/src/prompt-templates/general.ts', 'backend/src/prompt-templates/minimax-h3.ts']) {
  const src = read(f)
  const n = f.split('/').pop()
  check(`${n}: 有「施力与受力结果不许同镜」`, /一镜不许同时包含"施力"与"受力结果"/.test(src))
  check(`${n}: 带正反例`, /镜A「刀客顺刀背推出去/.test(src))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
