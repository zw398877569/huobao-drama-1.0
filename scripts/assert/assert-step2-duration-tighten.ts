// ★ msg-20261130-003 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-step2-duration-tighten.ts
//   ★ 全部是纯函数断言, 不连数据库/不调 LLM
/**
 * ★ msg-20261130-003 断言组 D (实机反馈后收紧的验收口径):
 *   实机 2026-11-30 (drama23 测试集 ep29, 93 字长台词):
 *     step2-dialogue-floor-impossible "镜#1: 台词 97 字, 镜长 22s 装不下 (至少要 23s)"
 *     → 局部第 1 轮 → 模型把镜长写成 23s → 闸门【放行】(step2 200, 8 镜)
 *     → 但 23s > 平台 15s 硬上限 → step3 的 applyDurationPolicy 会 clamp 回 15s → checkDialogueFloor 抛错
 *   → 收紧: 局部轮的"修好了"判定 = 【台词本身】装得下 15s 上限, 不许靠拉长镜长糊弄;
 *     模型【新增一镜】也不算修好 (多出来那镜不合并 → 那半句会丢)。
 */
import {
  findStep2DurationOverflows,
  planStep2DurationLocalRetry,
  buildStep2DurationLocalRetryPrompt,
  decideStep2DurationRound,
  type Step2DurationOverflow,
} from '../../backend/src/services/step2-duration-local-retry.js'
import { buildStep2LocalRetryPrompt } from '../../backend/src/services/step2-local-retry.js'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log('  ✓', name) }
  else { fail++; console.log('  ✗', name, extra !== undefined ? JSON.stringify(extra).slice(0, 240) : '') }
}

const LONG = '这碗汤我熬了二十二年，配方是我爹留下的，他临走前跟我说过一句话，做人做事都得守住本分，一碗汤端出去，良心就得端在手上，所以这些年外头怎么变，我都没换过那口老锅，你们说我死板也行，我认了。'
const SHORT = '老规矩，加两颗蛋。'
const SCRIPT = `陈守义：${LONG}\n\n老顾客：陈哥，那我这碗还是老规矩？\n\n陈守义：${SHORT}`

console.log('== D1: 台词装不下 15s 的镜, 不看它写了多少时长 ==')
{
  // 实机同款: 93 字台词 + 模型把镜长写成 23s (超过平台 15s 上限)
  const shots = [
    { shot_number: 1, dialogue: `陈守义：${LONG}`, duration: 23 },
    { shot_number: 2, dialogue: `陈守义：${SHORT}`, duration: 12 },
  ]
  const ov = findStep2DurationOverflows({ shots, indices: [0], maxDuration: 15 })
  check('镜长 23s (>15s) 也算没修好 → 仍然报 overflow', ov.length === 1, ov)
  check('overflow 记着台词字数 / floor', ov[0]?.chars === LONG.length + 4 && ov[0]?.floor === 23, ov[0])
  check('overflow 记着镜号', ov[0]?.shotNumber === 1, ov[0])

  const ok = findStep2DurationOverflows({ shots, indices: [1], maxDuration: 15 })
  check('台词装得下的镜 → 不算 overflow', ok.length === 0, ok)

  const shortShot = [{ shot_number: 1, dialogue: '陈守义：老规矩', duration: 4 }]
  check('台词很短 → 不算 overflow', findStep2DurationOverflows({ shots: shortShot, indices: [0], maxDuration: 15 }).length === 0)

  const noDialogue = [{ shot_number: 1, dialogue: '', duration: 4 }]
  check('没有台词的镜 → 不算 overflow', findStep2DurationOverflows({ shots: noDialogue, indices: [0], maxDuration: 15 }).length === 0)

  check('越界的下标被忽略', findStep2DurationOverflows({ shots, indices: [9, -1], maxDuration: 15 }).length === 0)
}

console.log('== D2: 局部轮判定 → 假修复会继续进第 2 轮 ==')
{
  const firstRoundShot = { shot_number: 1, dialogue: `陈守义：${LONG}`, duration: 23 }
  const stillBad = findStep2DurationOverflows({ shots: [firstRoundShot], indices: [0], maxDuration: 15 })
  check('第 1 轮"拉长镜长"后仍判定为没修好', stillBad.length === 1, stillBad)

  const d = decideStep2DurationRound({ durationRound: 1, attempt: 1, maxRounds: 2, maxAttempts: 2 })
  check('还有第 2 轮可用 → action=local, round=2', d.action === 'local' && d.round === 2, d)

  const d2 = decideStep2DurationRound({ durationRound: 2, attempt: 2, maxRounds: 2, maxAttempts: 2 })
  check('两轮用完 → action=stop (报错让人改剧本, 不无限重试)', d2.action === 'stop', d2)
  check('stop 的理由可读', d2.action === 'stop' && /装不下/.test(d2.reason), d2)
}

console.log('== D3: 加固 —— 装不下的那行原文必须带进下一轮 ==')
{
  const overflows: Step2DurationOverflow[] = [{
    index: 0, shotNumber: 1, chars: LONG.length + 4, duration: 23, floor: 23,
  }]
  // 模型在第 1 轮把长台词【改短了】→ 当前镜头不再引用那行原文
  const shotsAfterReword = [
    { shot_number: 1, dialogue: '陈守义：汤我熬了二十二年，配方是我爹留下的。', duration: 12 },
    { shot_number: 2, dialogue: `陈守义：${SHORT}`, duration: 12 },
  ]
  const scope = planStep2DurationLocalRetry({
    script: SCRIPT,
    shots: shotsAfterReword,
    overflowIndices: [0],
    overflows,
    round: 2,
    maxDuration: 15,
  })!
  check('长台词行仍被带进这一轮的 payload', scope.scriptLineRaws.some(r => r.includes('配方是我爹留下的')), scope.scriptLineRaws)
  check('长台词行进了目标组的 must_use_lines', scope.groups.some(g => g.mustUseLines.some(r => r.includes('配方是我爹留下的'))), scope.groups)
}

console.log('== D4: 时长 prompt 的口径 (拆行只能在这里放开) ==')
{
  const overflows: Step2DurationOverflow[] = [{ index: 0, shotNumber: 1, chars: 97, duration: 22, floor: 23 }]
  const shots = [{ shot_number: 1, dialogue: `陈守义：${LONG}`, duration: 22 }, { shot_number: 2, dialogue: `陈守义：${SHORT}`, duration: 12 }]
  const scope = planStep2DurationLocalRetry({
    script: SCRIPT, shots, overflowIndices: [0], overflows, round: 2, maxDuration: 15,
  })!
  const prompt = buildStep2DurationLocalRetryPrompt(scope, { plan: [], scenes: [], characters: [] })
  const text = String((prompt as any).instructions || '')
  check('prompt 里说【唯一合法做法 = 拆到相邻两镜】', /唯一合法的做法是【把同一句拆到相邻两镜】/.test(text), text.slice(0, 200))
  check('prompt 禁止把 duration 写到 15s 以上', /不许把某一镜的 duration 写到 15s 以上/.test(text))
  check('prompt 禁止新增镜', /不许新增镜/.test(text))
  check('prompt 说两镜都写完整的「角色：台词」前缀', /两镜都写完整的「角色：台词」前缀/.test(text))
  check('prompt 挂着 duration_overflow 明细', Array.isArray((prompt as any).duration_overflow) && (prompt as any).duration_overflow.length === 1)

  // ★ 口径③: 通用局部重试 prompt 里【不许】放开模型主动拆行
  const generic = buildStep2LocalRetryPrompt(
    { groups: [], targetIndices: [], targetShotNumbers: [], scriptLineRaws: [], shots: [], uncoveredLines: [] },
    { plan: [], scenes: [], characters: [] },
  )
  const genericText = String((generic as any).instructions || '')
  check('通用局部重试 prompt 不含"拆行/拆到相邻两镜"的许可', !/拆到相邻两镜|拆行/.test(genericText), genericText)
}

console.log(`\n断言组 D (收紧后的验收口径): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
