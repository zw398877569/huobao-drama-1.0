/**
 * ★ msg-20261224-002 离线断言 —— start_state 中文/长度硬校验 + 过渡镜落库时长不被放大
 *
 *   cd backend && npx tsx ../scripts/assert/assert-start-state-chinese-check-and-transition-duration-20261224-002.ts
 *
 * 【零副作用】零 HTTP / 零 DB / 零 LLM / 不生成任何素材 ⇒ 零扣费。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SPEC_TRANSITION_DURATION } from '../../backend/src/services/storyboard-split-spec.ts'
import { computeSpecBudgetSum } from '../../backend/src/services/storyboard-split-spec.ts'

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

/** ★ 校验口径 (AC2): ① 至少 1 个汉字 ② 长度 ≤ 60 字 —— 与落库前那份判定同一把尺子 */
const MAX_START_STATE_LEN = 60
function judgeStartState(text: string) {
  const v = String(text || '').trim()
  const hasChinese = /[一-鿿]/.test(v)
  const length = v.length
  return { value: v, hasChinese, length, ok: hasChinese && length <= MAX_START_STATE_LEN }
}

// ★ 历史构造样本（来源集已删除）—— start_state 全英文 + 语义漂移
//   ★ msg-20261224-008 (AC5): 现存剧集的 start_state 全是中文 ⇒ 这条违规样本换不了
//     ⇒ 保留样本本身, 但去掉集名字样 (已删除的剧集/集不再作为测试数据引用)。
const LEGACY_EN = 'A man in dark rough-cloth short garments stands alone in the center of a narrow earthen-walled alley at dusk, his right hand gripping a single-edged blade whose tip points downward beside his calf.'

async function main() {
  group('AC1/AC2 start_state 落库前硬校验 (中文 + ≤60 字) + 不静默通过')
  check('校验口径：至少 1 个汉字', judgeStartState('正面一个男人，右手单刀').ok === true)
  check('校验口径：全英文判不合规', judgeStartState(LEGACY_EN).ok === false && judgeStartState(LEGACY_EN).hasChinese === false)
  check('校验口径：中文但超 60 字判不合规', judgeStartState('正'.repeat(61)).ok === false && judgeStartState('正'.repeat(60)).ok === true)
  check('落库前存在该校验（planner 服务里有 start-state-invalid 告警事件）', plannerSrc.includes("'start-state-invalid'"))
  check('告警 meta 含测要的四项：镜号 + 实际值 + 长度 + 语种判定',
    /start-state-invalid', \{[\s\S]{0,400}shotNumber/.test(plannerSrc)
    && /start-state-invalid', \{[\s\S]{0,400}length/.test(plannerSrc)
    && /start-state-invalid', \{[\s\S]{0,400}hasChinese/.test(plannerSrc)
    && /start-state-invalid', \{[\s\S]{0,400}value:/.test(plannerSrc))
  check('校验口径在代码里是写死的（汉字正则 + 60 字阈值）',
    plannerSrc.includes('[\\u4e00-\\u9fff]') && /length > 60/.test(plannerSrc))
  check('不因校验不过而中止整轮拆解（不新增 4xx）',
    !/start-state-invalid[\s\S]{0,200}throw /.test(plannerSrc))
  check('不改首帧取材口径（仍是 start_state → 缺失回退 description）',
    plannerSrc.includes('startState: (det as any).start_state?.trim() || null'))

  group('AC3 过渡镜落库 duration = 2s 且不计入主体镜 Σ')
  check('SPEC_TRANSITION_DURATION = 2s', SPEC_TRANSITION_DURATION === 2, SPEC_TRANSITION_DURATION)
  check('过渡镜不计入主体镜 Σ（computeSpecBudgetSum 里跳过 isTransition）',
    (() => {
      const base = { index: 0, ref: null, shotNumber: 1, dialogue: '台词', chars: 2, duration: 8, isTransition: false }
      const withTransition = { index: 1, ref: null, shotNumber: 2, dialogue: '', chars: 0, duration: 2, isTransition: true }
      // ★ 加不加过渡镜, 主体镜 Σ 必须一模一样
      return computeSpecBudgetSum([base] as any) === computeSpecBudgetSum([base, withTransition] as any)
    })())
  check('落库前有“过渡镜 duration 恒 2s”的兼底强制',
    plannerSrc.includes('if (det.__specIsTransition === true) det.duration = SPEC_TRANSITION_DURATION'))
  check('过渡镜标记只解析一次并随镜带下去（不再按镜号回查）',
    plannerSrc.includes('det.__specIsTransition = tInfo?.isTransition === true')
    && plannerSrc.includes('isTransition: (det as any).__specIsTransition === true')
    && !plannerSrc.includes('det.__specIsTransition = tInfo?.isTransition === true\n    det.__specTransitionKind = tInfo?.kind ?? null\n    // § msg-20261208-035'))
  check('不回改存量（没有批量 UPDATE storyboards）',
    !/UPDATE storyboards/i.test(plannerSrc))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => { console.error('断言脚本异常:', err); process.exit(1) })
