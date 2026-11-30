// ★ msg-20261130-003 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-step2-duration-ladder.ts
//   ★ 全部是纯函数断言, 不连数据库/不调 LLM
/**
 * ★ msg-20261130-003 离线断言组 B: 时长闸门的【阶梯式局部重试】(T1)
 *   B1 第 1 轮: 只重生成问题的那 1 镜 (其余镜一字不动) — AC3
 *   B2 第 2 轮: 带相邻镜一起重分配 (其余镜仍原样保留) — AC4
 *   B3 兜底: 两轮都不行 → 可读报错 (不再整包重跑, 不无限重试) — AC5
 *   B4 拆分后: 每镜 duration 满足该镜台词下限 + 两镜都 <= 15s — AC7
 *   B5 拆分后: 逐字校验不判违规 + 保留率 100% (与 T2 联动) — AC1
 *   B6 通用 prompt 不允许主动拆行 (口径③) + 时长 prompt 才允许
 *   B7 局部请求体只带目标镜 (不是整包)
 */
import {
  planStep2DurationLocalRetry,
  buildStep2DurationLocalRetryPrompt,
  decideStep2DurationRound,
  isStep2DurationScope,
} from '../../backend/src/services/step2-duration-local-retry.ts'
import {
  buildStep2LocalRetryPrompt,
  mergeStep2LocalRetryDetails,
} from '../../backend/src/services/step2-local-retry.ts'
import {
  checkDialogueVerbatim,
  findUnassignedScriptLines,
} from '../../backend/src/services/dialogue-preservation.ts'
import {
  fixDialogueFloorDurations,
  computeDialogueFloor,
  VIDEO_MAX_DURATION,
} from '../../backend/src/constants/shot-type-baseline.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

/** 造一段指定字数的正文 (不含标点, 免得跟 split 判定打架) */
function body(n: number, seed: number): string {
  const src = '甲乙丙丁戊己庚辛壬癸子丑寅卯辰巳午未申酉戌亥一二三四五六七八九十'
  let out = ''
  while (out.length < n) out += src[(out.length + seed) % src.length]
  return out.slice(0, n)
}

const LINE1_BODY = body(66, 0)   // 镜#1 的台词正文 (66 字 → floor > 15s)
const LINE2_BODY = body(10, 3)
const LINE3_BODY = body(8, 6)
const LINE1 = `陈守义：${LINE1_BODY}`
const LINE2 = `林晚：${LINE2_BODY}`
const LINE3 = `陈守义：${LINE3_BODY}`
const SCRIPT = [LINE1, LINE2, LINE3].join('\n')

// 拆行: 两段拼回来必须逐字 == 剧本那一整行
const HALF1 = LINE1_BODY.slice(0, 33)
const HALF2 = LINE1_BODY.slice(33)

/** 首轮生成出来的镜头 (镜#1 台词装不下 → 时长闸门判 impossible) */
const initialShots: any[] = [
  { shot_number: 1, dialogue: LINE1, duration: 3 },
  { shot_number: 2, dialogue: LINE2, duration: 5 },
  { shot_number: 3, dialogue: LINE3, duration: 4 },
  { shot_number: 4, dialogue: '', duration: 3 },
]
const plan = [
  { shot_number: 1, action: 'a' }, { shot_number: 2, action: 'b' },
  { shot_number: 3, action: 'c' }, { shot_number: 4, action: 'd' },
]

// ── 时长闸门: 首轮结果里哪几镜装不下 ──
function overflowsOf(shots: any[]) {
  const probe = shots.map((s) => ({ ...s }))
  const fixes = fixDialogueFloorDurations(probe as any)
  return {
    probe,
    impossible: fixes.filter((f) => f.impossible).map((f) => ({
      index: f.index, shotNumber: f.shotNumber, chars: f.chars, duration: f.duration, floor: f.floor,
    })),
  }
}

group('B1 第 1 轮: 只重生成问题的那 1 镜')
let durationRound = 0
let attempt = 0
{
  const { impossible } = overflowsOf(initialShots)
  check('首轮: 镜#1 判 impossible', impossible.length === 1 && impossible[0].index === 0, impossible)
  const expectFloor = computeDialogueFloor(String(initialShots[0].dialogue).replace(/\s/g, '').length)
  check('首轮: floor > 15s 上限', impossible[0]?.floor === expectFloor && expectFloor > VIDEO_MAX_DURATION,
    { floor: impossible[0]?.floor, expectFloor })

  const decision = decideStep2DurationRound({ durationRound, attempt, maxRounds: 2, maxAttempts: 2 })
  check('阶梯决策: 第 1 轮', decision.action === 'local' && decision.round === 1, decision)

  const scope = planStep2DurationLocalRetry({
    script: SCRIPT,
    shots: initialShots,
    overflowIndices: impossible.map((o) => o.index),
    overflows: impossible,
    round: 1,
    maxDuration: 15,
  })!
  check('第 1 轮范围: 只有问题的那 1 镜', scope.targetIndices.length === 1 && scope.targetIndices[0] === 0, scope.targetIndices)
  check('第 1 轮范围: 镜号是 #1', scope.targetShotNumbers.length === 1 && scope.targetShotNumbers[0] === 1, scope.targetShotNumbers)
  check('第 1 轮范围: 带上那条超长的台词行', scope.scriptLineRaws.includes(LINE1), scope.scriptLineRaws)
  check('第 1 轮范围: 不带别的镜的台词行', !scope.scriptLineRaws.includes(LINE2), scope.scriptLineRaws)
  check('第 1 轮: 是时长范围 (类型守卫)', isStep2DurationScope(scope))
}

group('B2 第 2 轮: 带相邻镜一起重分配')
{
  const { impossible } = overflowsOf(initialShots)
  durationRound = 1
  attempt = 1
  const decision = decideStep2DurationRound({ durationRound, attempt, maxRounds: 2, maxAttempts: 2 })
  check('阶梯决策: 第 2 轮', decision.action === 'local' && decision.round === 2, decision)

  const scope = planStep2DurationLocalRetry({
    script: SCRIPT,
    shots: initialShots,
    overflowIndices: impossible.map((o) => o.index),
    overflows: impossible,
    round: 2,
    maxDuration: 15,
  })!
  check('第 2 轮范围: 问题镜 + 相邻镜', scope.targetIndices.length === 2 && scope.targetIndices[0] === 0 && scope.targetIndices[1] === 1, scope.targetIndices)
  check('第 2 轮范围: 带上超长台词行', scope.scriptLineRaws.includes(LINE1), scope.scriptLineRaws)
  check('第 2 轮范围: 也带上相邻镜自己的台词行', scope.scriptLineRaws.includes(LINE2), scope.scriptLineRaws)
  check('第 2 轮范围: distribute = true (台词要分配给两镜)', scope.groups[0].distribute === true)
}

group('B3 兜底: 两轮都不行 → 可读报错')
{
  const decision = decideStep2DurationRound({ durationRound: 2, attempt: 2, maxRounds: 2, maxAttempts: 2 })
  check('两轮后: stop', decision.action === 'stop', decision)
  check('两轮后: 理由可读 (说清轮次)', decision.action === 'stop' && decision.reason.includes('2 轮'), decision)
  const decision2 = decideStep2DurationRound({ durationRound: 0, attempt: 2, maxRounds: 2, maxAttempts: 2 })
  check('预算用完: stop (不无限重试)', decision2.action === 'stop', decision2)
}

group('B4+B5 拆分后: 时长合规 + 逐字校验不判违规')
{
  // 第 2 轮: 模型把超长那句拆到相邻两镜 (两镜都带完整「角色：台词」前缀), 相邻镜保留自己的台词
  const localResult: any[] = [
    { shot_number: 1, dialogue: `陈守义：${HALF1}`, duration: 9 },
    { shot_number: 2, dialogue: `${LINE2}\n陈守义：${HALF2}`, duration: 11 },
  ]
  const scope = planStep2DurationLocalRetry({
    script: SCRIPT,
    shots: initialShots,
    overflowIndices: [0],
    overflows: [{ index: 0, shotNumber: 1, chars: 66, duration: 3, floor: 16 }],
    round: 2,
    maxDuration: 15,
  })!
  const merged = mergeStep2LocalRetryDetails(initialShots as any[], localResult, scope)
  check('合并: 目标镜都被替换', merged.replacedIndices.length === 2 && merged.missingIndices.length === 0, merged)

  // 其余镜一个字段都不许动
  check('合并: 镜#3 一字不动', JSON.stringify(merged.merged[2]) === JSON.stringify(initialShots[2]))
  check('合并: 镜#4 一字不动', JSON.stringify(merged.merged[3]) === JSON.stringify(initialShots[3]))

  // 时长闸门: 拆完之后每镜都装得下 + 都 <= 15s
  const probe = merged.merged.map((s: any) => ({ ...s }))
  const fixes = fixDialogueFloorDurations(probe as any)
  check('拆完之后: 没有装不下的镜', fixes.filter((f) => f.impossible).length === 0, fixes)
  check('拆完之后: 每镜 duration >= 该镜台词 floor', probe.every((s: any) => {
    const chars = String(s.dialogue || '').replace(/\s/g, '').length
    return Number(s.duration) >= computeDialogueFloor(chars)
  }), probe.map((s: any) => ({ d: s.duration, chars: String(s.dialogue || '').replace(/\s/g, '').length, floor: computeDialogueFloor(String(s.dialogue || '').replace(/\s/g, '').length) })))
  check('拆完之后: 每镜 duration <= 15s', probe.every((s: any) => Number(s.duration) <= VIDEO_MAX_DURATION), probe.map((s: any) => s.duration))

  // 逐字校验: 拆行豁免生效 (与 T2 联动)
  const shotDialogues = merged.merged.map((d: any, i: number) => ({ index: i, shotNumber: d?.shot_number, dialogue: d?.dialogue }))
  const v = checkDialogueVerbatim(SCRIPT, shotDialogues)
  check('拆完之后: 无硬违规', v.hardCount === 0, { hardCount: v.hardCount, violations: v.violations })
  check('拆完之后: keepRate 100%', v.keepRate === 1, { keepRate: v.keepRate, keptChars: v.keptChars, totalChars: v.totalChars })
  check('拆之后: 不报未分配', findUnassignedScriptLines(SCRIPT, shotDialogues).length === 0, findUnassignedScriptLines(SCRIPT, shotDialogues))
}

group('B6 prompt 口径')
{
  const scope = planStep2DurationLocalRetry({
    script: SCRIPT,
    shots: initialShots,
    overflowIndices: [0],
    overflows: [{ index: 0, shotNumber: 1, chars: 66, duration: 3, floor: 16 }],
    round: 2,
    maxDuration: 15,
  })!
  const durationPrompt = buildStep2DurationLocalRetryPrompt(scope, { plan, scenes: [], characters: [] })
  const genericPrompt = buildStep2LocalRetryPrompt(scope, { plan, scenes: [], characters: [] })
  const durText = JSON.stringify(durationPrompt)
  const genText = JSON.stringify(genericPrompt)
  check('时长 prompt: 允许把装不下的那句拆到相邻两镜', durText.includes('\u62c6\u5230\u76f8\u90bb\u4e24\u955c'), durText.slice(0, 200))
  check('时长 prompt: 台词一个字不许改', durText.includes('\u4e00\u4e2a\u5b57\u4e0d\u8bb8\u6539'))
  check('通用 prompt: 不允许主动拆行 (口径③)', !genText.includes('\u62c6\u5230\u76f8\u90bb\u4e24\u955c'), genText.slice(0, 400))
  check('通用 prompt: 不含时长闸门的字样', !genText.includes('\u65f6\u957f\u95f8\u95e8'))
}

group('B7 局部请求体只带目标镜')
{
  const scope = planStep2DurationLocalRetry({
    script: SCRIPT,
    shots: initialShots,
    overflowIndices: [0],
    overflows: [{ index: 0, shotNumber: 1, chars: 66, duration: 3, floor: 16 }],
    round: 1,
    maxDuration: 15,
  })!
  const prompt = buildStep2DurationLocalRetryPrompt(scope, { plan, scenes: [], characters: [] })
  const planSubset = (prompt as any).step1_plan as any[]
  check('第 1 轮请求体只带目标镜的 step1_plan', planSubset.length === 1 && planSubset[0].shot_number === 1, planSubset)
  check('第 1 轮请求体 ctx 只带本轮的台词行', (prompt as any).ctx.script_dialogue.length === 1, (prompt as any).ctx.script_dialogue)
}

console.log(`\n断言组 B (T1 时长闸门阶梯): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
