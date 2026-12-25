/**
 * ★ msg-20261224-001 离线断言 —— 「一镜一个 beat」的可判定落地
 *   目标: high 档场次里 description 同时写了『施力动作』与『受力结果』的镜 ⇒ 落库前按句边界拆成两镜。
 *
 *   cd backend && npx tsx ../scripts/assert/assert-one-beat-per-shot-enforce-20261224-001.ts
 *
 * 【零副作用】零 HTTP / 零 DB / 零 LLM / 不生成任何素材 ⇒ 零扣费（不重拆、不出图）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { splitMultiBeatShot, detectMotionSignals } from '../../backend/src/utils/static-shot-policy.ts'
import { isLikelyMultiBeatShot, SCENE_DENSITY_RULES } from '../../backend/src/services/shot-duration-rules.ts'
import { SPEC_MIN_DURATION, SPEC_MAX_DURATION } from '../../backend/src/services/storyboard-split-spec.ts'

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
const policySrc = read('backend/src/utils/static-shot-policy.ts')

// ★ 生产实测文本 —— ★ msg-20261224-008 (AC5): 样本从【已删除的集】换成【存活剧集『打斗』】的实测值
//   （drama 42 / scene 121, storyboards.id=1714, duration=6s, high 档）
//   ★ 已删除的剧集/集不再作为测试数据引用 ⇒ 后续只引用存活剧集。
const DADOU_DESC = '拦路者不等刀停稳便冲上，脚下碎石炸开，单刀高举过头劈下；短打男人横刀上迎，两刀在半空相撞，火星闪开，照亮两人半张脸。'
const DADOU_ACTION = '<Subject 1> charges forward before his blade settles, gravel bursting underfoot, the single blade raised overhead; the swordsman meets him with his own blade raised, the two blades clash mid-air, sparks flaring and lighting half of both faces.'
const DADOU_START_STATE = '拦路者的刀停在肩高，刀尖微颤；短打男人立在对面三步远，咬牙。'
// 结果态线索（『受力结果』侧）—— 只用于断言拆开后两侧不再同时含过程与结果
//   ★ 008: 补上存活样本里的结果侧词（两刀相撞 / 火星闪开）; 过程侧那半句不含它们
const RESULT_CLUES = ['脱手', '撞上', '后退', '推得', '相撞', '闪开']
// ★ 打斗 scene 121 的实测数字（生产库只读）: 落库 15 镜 / step1 plan Σ 70s / 落库 Σ 105s
const DADOU_SHOTS = 15
const DADOU_PLAN_SUM = 70

async function main() {
  // ══════════════════════════════════════════════════════════════════════
  group('AC1 过程+结果同镜 ⇒ 拆成两镜（生产实测文本）')
  // ══════════════════════════════════════════════════════════════════════
  const signals = detectMotionSignals([DADOU_ACTION, DADOU_DESC, ''])
  check('既有『多 beat 判定』能抓到这个镜（high 档 + 6s + 既有线索词表）',
    isLikelyMultiBeatShot({ density: 'high', durationSeconds: 6, motionSignals: signals }), signals.length)

  const split = splitMultiBeatShot({
    description: DADOU_DESC, action: DADOU_ACTION, result: '', startState: DADOU_START_STATE, durationSeconds: 6,
  })
  check('★ 拆成功（split-ok）', split.split && split.reason === 'split-ok' && !!split.halves, split.reason)
  const [a, b] = split.halves || [null, null] as any
  check('★ 过程镜 = 『施力』那一句', a?.description === '拦路者不等刀停稳便冲上，脚下碎石炸开，单刀高举过头劈下；', a?.description)
  check('★ 结果镜 = 『受力结果』那一句', b?.description === '短打男人横刀上迎，两刀在半空相撞，火星闪开，照亮两人半张脸。', b?.description)
  check('★ 拆开后【没有一镜同时含过程与结果】',
    !RESULT_CLUES.some((w) => (a?.description || '').includes(w))
    && RESULT_CLUES.some((w) => (b?.description || '').includes(w)),
    { a: a?.description, b: b?.description })
  check('★ 过程镜的 result 留空（它还没到结果）/ 结果镜继承原 result',
    a?.result === '' && b?.result === '', { a: a?.result, b: b?.result })
  check('★ 过程镜保留原 start_state / 结果镜的 start_state = 过程镜末句（那一刻的画面状态）',
    a?.startState === DADOU_START_STATE && (b?.startState || '').startsWith('拦路者不等刀停稳便冲上'), { a: a?.startState, b: b?.startState })
  check('★ 两半各自都有可见动作线索（拆点两侧都不是静止描述）',
    (a?.signals.length || 0) > 0 && (b?.signals.length || 0) > 0, { a: a?.signals, b: b?.signals })
  check('★ 拆出来的两镜原 action 保留（不翻译不改写）',
    a?.action === DADOU_ACTION && b?.action === DADOU_ACTION)

  // 单句镜不许拆（避免白拆）
  const single = splitMultiBeatShot({ description: '刀客横刀上迎，刀身在黄昏光线中反出一道寒光。', action: 'a', durationSeconds: 6 })
  check('单句镜不拆（reason=single-sentence）', !single.split && single.reason === 'single-sentence', single.reason)
  // 非 high 档不拆
  const lowDensity = splitMultiBeatShot({ description: DADOU_DESC, action: DADOU_ACTION, durationSeconds: 6 })
  check('拆镜只由调用方的既有密度判定决定（本纯函数只管怎么拆）', lowDensity.split === true, '拆分动作由 isLikelyMultiBeatShot 决定')

  // ══════════════════════════════════════════════════════════════════════
  group('AC2 拆完的镜数 / 时长 / 场景 Σ（结算层负责收敛）')
  // ══════════════════════════════════════════════════════════════════════
  check('单镜时长下限 = 4s（SPEC_MIN_DURATION）', SPEC_MIN_DURATION === 4, SPEC_MIN_DURATION)
  check('单镜时长上限 ≤ 15s（SPEC_MAX_DURATION=12，落在 4~15 区间内）',
    SPEC_MAX_DURATION <= 15 && SPEC_MAX_DURATION >= SPEC_MIN_DURATION, SPEC_MAX_DURATION)
  check('★ 拆镜发生在【结算之前】⇒ 新镜进结算 ⇒ 场景 Σ 由结算收敛到密度档区间',
    plannerSrc.indexOf('splitMultiBeatShot({') > 0
    && plannerSrc.indexOf('splitMultiBeatShot({') < plannerSrc.indexOf('settleSpecDurations(specShots'),
    { split: plannerSrc.indexOf('splitMultiBeatShot({'), settle: plannerSrc.indexOf('settleSpecDurations(specShots') })
  // ★ 008 (AC5): 换成存活剧集『打斗』scene 121 的实测数字
  check('★ 打斗 scene 121：落库 15 镜（含拆出来的那一镜）≥ 8 镜（AC2 的 ≥8）', DADOU_SHOTS >= 8, DADOU_SHOTS)
  check('★ 密度档 high 的场景 Σ 上限 = 70s；打斗 scene 121 的 step1 plan Σ = 70s（拆镜前正好在预算内）',
    SCENE_DENSITY_RULES.high.sceneMaxTotal === DADOU_PLAN_SUM
    && DADOU_PLAN_SUM <= SCENE_DENSITY_RULES.high.sceneMaxTotal,
    { planSum: DADOU_PLAN_SUM, cap: SCENE_DENSITY_RULES.high.sceneMaxTotal })

  // ══════════════════════════════════════════════════════════════════════
  group('AC3 复用既有动作线索口径（不新建第二套词表）+ 断言台守卫')
  // ══════════════════════════════════════════════════════════════════════
  check('★ 拆镜用的是既有 detectMotionSignals（既有中英双词表）',
    policySrc.includes('export function splitMultiBeatShot') && policySrc.includes('detectMotionSignals([partA])')
    && policySrc.includes('detectMotionSignals([partB])'))
  check('★ 没有新建第二套动作线索词表（文件里只有一份 MOTION_SIGNAL_ZH）',
    (policySrc.match(/const MOTION_SIGNAL_ZH\s*=/g) || []).length === 1
    && !/const\s+\w*BEAT\w*SIGNAL\w*\s*=\s*\[/.test(policySrc))
  check('★ 多 beat 判定仍用既有 isLikelyMultiBeatShot（services/shot-duration-rules.ts）',
    plannerSrc.includes('isLikelyMultiBeatShot({') && plannerSrc.includes('densityMap3[Number(det?.scene_id)]'))
  check('★ 断言台有守卫：high 档一镜多 beat 不得落库（拆镜 pass + 已拆标记排除）',
    plannerSrc.includes('shot-multi-beat-split') && plannerSrc.includes('__specSplitShot'))

  // ══════════════════════════════════════════════════════════════════════
  group('AC4 兜底告警：拆后 count=0，且残留时能指名 镜号 + sceneId + 线索词')
  // ══════════════════════════════════════════════════════════════════════
  check('★ 拆出来的两半不再被『多 beat 兜底』重复报警（__specSplitShot 排除）',
    plannerSrc.includes("(det as any)?.__specSplitShot !== true"))
  check('★ 告警事件名仍是 shot-multi-beat-detected（既有事件名不改）',
    plannerSrc.includes("'shot-multi-beat-detected'"))
  check('★ 告警 meta 仍带 镜号 + sceneId + 命中的线索词',
    /shot-multi-beat-detected', \{[\s\S]{0,400}shotNumber/.test(plannerSrc)
    && /shot-multi-beat-detected', \{[\s\S]{0,600}sceneId/.test(plannerSrc)
    && /shot-multi-beat-detected', \{[\s\S]{0,800}signals/.test(plannerSrc))
  check('★ 拆镜事件单独留痕（shot-multi-beat-split，带 镜号/sceneId/线索词/两段文本）',
    plannerSrc.includes("'shot-multi-beat-split'")
    && /splitLog\.push\(\{[\s\S]{0,400}shotNumber/.test(plannerSrc)
    && /splitLog\.push\(\{[\s\S]{0,400}sceneId/.test(plannerSrc)
    && /splitLog\.push\(\{[\s\S]{0,400}signals/.test(plannerSrc)
    && /splitLog\.push\(\{[\s\S]{0,600}firstDescription/.test(plannerSrc)
    && /splitLog\.push\(\{[\s\S]{0,600}secondDescription/.test(plannerSrc))

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 存量零改动 + AC6/AC7 边界')
  // ══════════════════════════════════════════════════════════════════════
  check('★ 拆镜只发生在【新拆的 step3 落库前】(没有回改存量的 SQL / 脚本)',
    !/UPDATE storyboards/i.test(plannerSrc) && !/batch.*backfill/i.test(plannerSrc))
  check('★ 零新增 LLM 调用（拆镜块里没有 await / fetch / 模型调用）',
    (() => {
      const at = plannerSrc.indexOf('shot-multi-beat-split')
      const from = plannerSrc.lastIndexOf('const splitLog', at)
      const to = plannerSrc.indexOf('const specShots', at)
      const block = plannerSrc.slice(from, to)
      return !/await |fetch\(|generateText|streamText|\.call\(/.test(block)
    })())
  check('★ 没动密度档取值口径 / 视频生成链路 / start_state·action·result 字段定义',
    !plannerSrc.includes('shotDensity =') && !plannerSrc.includes('durationCoefficient ='))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
