// ★ msg-20261130-006 T2 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-step2-duration-error-message.ts
//   ★ 全部是纯函数断言, 不连数据库/不调 LLM
/**
 * ★ msg-20261130-006 T2 离线断言组: step2 局部重试耗尽时的错误消息
 *   A 【模型多返回了一镜】分支: 镜数 != 0 + 明细非空 + 含镜号/字数/至少秒数 → AC10 / AC11 / AC14
 *   B 其它分支: 文案与镜数【一字不变】(golden string 锁死)                → AC12
 *   C 分支选择: overflowCount>0 走老分支; ==0 且多返回一镜走新分支          → AC12 / AC10
 *   D 多出来的镜怎么认出来 (镜号优先, 兜底按位置)                          → AC11
 *   E 重试上限与合并逻辑没被动 (回归)                                     → AC13
 */
import {
  pickStep2ExtraShots,
  buildStep2DurationGateError,
  buildStep2DurationGateMessage,
} from '../../backend/src/services/step2-duration-error-message.ts'
import {
  decideStep2DurationRound,
} from '../../backend/src/services/step2-duration-local-retry.ts'
import {
  mergeStep2LocalRetryDetails,
} from '../../backend/src/services/step2-local-retry.ts'
import {
  VIDEO_MAX_DURATION, CHINESE_SPEECH_RATE, computeDialogueFloor, countDialogueChars,
} from '../../backend/src/constants/shot-type-baseline.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const TOO_LONG = Math.round((VIDEO_MAX_DURATION - 1) * CHINESE_SPEECH_RATE)   // 63
const STOP_REASON = '已局部重试 2 轮仍装不下单镜上限'

// ── A 【模型多返回了一镜】分支 (AC10 / AC11 / AC14) ───────────────────────
group('A 【模型多返回了一镜】分支 (镜数 != 0 + 明细非空)')
{
  // 场景: 局部轮目标镜 [5,6], 模型返回了 [5,6,7] → 多 1 镜 (7 号镜带那句装不下的长台词)
  const returned = [
    { shot_number: 5, dialogue: '甲:短句一' },
    { shot_number: 6, dialogue: '乙:短句二' },
    { shot_number: 7, dialogue: '丙:'.padEnd(2, '丙') + '这'.repeat(66) },
  ]
  const extras = pickStep2ExtraShots({ returned, targetShotNumbers: [5, 6], extraCount: 1 })
  check('认出多出来的那 1 镜', extras.length === 1 && extras[0].shotNumber === 7, extras)

  const msg = buildStep2DurationGateError({
    overflowCount: 0,
    extraShotCount: 1,
    detail: '',
    extras,
    maxDuration: VIDEO_MAX_DURATION,
    reason: STOP_REASON,
    tooLongCharsLimit: TOO_LONG,
  })
  console.log(`  → 实际消息: ${msg}`)
  check('镜数不再是 0', !msg.includes('有 0 个镜'), msg)
  check('镜数 = 真实多出来的镜数 (1)', msg.includes('有 1 个镜'), msg)
  check('说得出真实原因: 模型多返回了 1 镜', msg.includes('模型多返回了 1 镜'), msg)
  check('说得出真实原因: 没并进整集', msg.includes('没并进整集'), msg)
  check('明细里有镜号 (镜#7)', msg.includes('镜#7'), msg)
  check('明细里有台词字数', /台词 \d+ 字/.test(msg), msg)
  check('明细里有至少需要多少秒', /至少要 \d+s/.test(msg), msg)
  const detailPart = msg.split(': ').slice(1).join(': ')
  check('冒号后有明细 (不再为空)', detailPart.trim().length > 0, detailPart)
  check('尾部提示还在', msg.includes(`(若剧本这一行本身太长 (>${TOO_LONG} 字), 需要改剧本或把它拆成两行)`), msg)
}

// ── B 其它分支: 一字不变 (AC12) ──────────────────────────────────────────
group('B 其它分支的文案与镜数一字不变 (golden string)')
{
  // ★ 这条 golden string 就是 msg-20261130-006 改动前的原始模板 (逐字照搬)
  const GOLDEN = '[拆解] 有 2 个镜的台词装不进单镜上限 (15s), 已局部重试 2 轮仍装不下单镜上限: 镜#1: 台词 66 字, 镜长 3s 装不下 (至少要 16s) (若剧本这一行本身太长 (>63 字), 需要改剧本或把它拆成两行)'
  const msg = buildStep2DurationGateError({
    overflowCount: 2,
    extraShotCount: 0,
    detail: '镜#1: 台词 66 字, 镜长 3s 装不下 (至少要 16s)',
    extras: [],
    maxDuration: VIDEO_MAX_DURATION,
    reason: STOP_REASON,
    tooLongCharsLimit: TOO_LONG,
  })
  check('超时长分支与改动前逐字一致', msg === GOLDEN, { got: msg, want: GOLDEN })
  check('buildStep2DurationGateMessage 与改动前逐字一致', buildStep2DurationGateMessage({
    overflowCount: 2,
    maxDuration: VIDEO_MAX_DURATION,
    reason: STOP_REASON,
    detail: '镜#1: 台词 66 字, 镜长 3s 装不下 (至少要 16s)',
    tooLongCharsLimit: TOO_LONG,
  }) === GOLDEN)

  // 整包重试那条分支 (durationDecision.action === 'local' 的文案) 也一字不变
  const GOLDEN2 = '[拆解] 有 1 个镜的台词装不进单镜上限 (15s), 局部重试 2 轮仍不合规: 镜#3: 台词 40 字 (若剧本这一行本身太长 (>63 字), 需要改剧本或把它拆成两行)'
  const msg2 = buildStep2DurationGateError({
    overflowCount: 1,
    extraShotCount: 0,
    detail: '镜#3: 台词 40 字',
    extras: [],
    maxDuration: VIDEO_MAX_DURATION,
    reason: '局部重试 2 轮仍不合规',
    tooLongCharsLimit: TOO_LONG,
  })
  check('另一条停止原因的分支也一字不变', msg2 === GOLDEN2, { got: msg2, want: GOLDEN2 })
}

// ── C 分支选择 (AC10 / AC12) ─────────────────────────────────────────────
group('C 分支选择')
{
  const extras = [{ shotNumber: 7, chars: 66, floor: 16 }]
  const withOverflow = buildStep2DurationGateError({
    overflowCount: 1, extraShotCount: 1, detail: '镜#1: 台词 66 字, 镜长 3s 装不下 (至少要 16s)',
    extras, maxDuration: VIDEO_MAX_DURATION, reason: STOP_REASON, tooLongCharsLimit: TOO_LONG,
  })
  check('有装不下的镜 → 仍走老分支 (不因这次改动被带偏)',
    withOverflow.startsWith('[拆解] 有 1 个镜的台词装不进单镜上限 (15s)'), withOverflow)
  check('有装不下的镜 → 老分支里没有『没并进整集』字样', !withOverflow.includes('没并进整集'), withOverflow)

  const bothEmpty = buildStep2DurationGateError({
    overflowCount: 0, extraShotCount: 0, detail: '', extras: [],
    maxDuration: VIDEO_MAX_DURATION, reason: STOP_REASON, tooLongCharsLimit: TOO_LONG,
  })
  check('两个都没有 → 仍是老模板 (老行为不变)',
    bothEmpty === '[拆解] 有 0 个镜的台词装不进单镜上限 (15s), 已局部重试 2 轮仍装不下单镜上限:  (若剧本这一行本身太长 (>63 字), 需要改剧本或把它拆成两行)',
    bothEmpty)
}

// ── D 多出来的镜怎么认出来 (AC11) ───────────────────────────────────────
group('D 多出来的镜的识别')
{
  const returned = [
    { shot_number: 5, dialogue: '甲:短句一' },
    { shot_number: 6, dialogue: '乙:短句二' },
    { shot_number: 7, dialogue: '丙:这'.slice(0, 3) + 'x'.repeat(60) },
  ]
  const one = pickStep2ExtraShots({ returned, targetShotNumbers: [5, 6], extraCount: 1 })
  check('按镜号认出多出来的那镜', one.length === 1 && one[0].shotNumber === 7, one)
  check('字数与 floor 按同一口径算 (countDialogueChars / computeDialogueFloor)',
    one[0].chars === countDialogueChars(returned[2].dialogue) && one[0].floor === computeDialogueFloor(one[0].chars), one)

  const two = pickStep2ExtraShots({ returned: [...returned, { shot_number: 8, dialogue: '丁:另一句' }], targetShotNumbers: [5, 6], extraCount: 2 })
  check('多 2 镜 → 认出 2 镜', two.length === 2 && two[0].shotNumber === 7 && two[1].shotNumber === 8, two)

  const dup = pickStep2ExtraShots({
    returned: [{ shot_number: 5, dialogue: '甲:一' }, { shot_number: 5, dialogue: '甲:二' }],
    targetShotNumbers: [5], extraCount: 1,
  })
  check('模型把镜号写重复 → 兜底按位置取尾部 (明细条数仍对)', dup.length === 1, dup)

  check('extraCount=0 → 没有多余明细', pickStep2ExtraShots({ returned, targetShotNumbers: [5, 6], extraCount: 0 }).length === 0)
}

// ── E 重试上限与合并逻辑没被动 (AC13) ───────────────────────────────────
group('E 重试上限与局部合并逻辑 (回归)')
{
  check('第 1 轮 → local', decideStep2DurationRound({ durationRound: 0, attempt: 0, maxRounds: 2, maxAttempts: 2 }).action === 'local')
  const stop = decideStep2DurationRound({ durationRound: 2, attempt: 2, maxRounds: 2, maxAttempts: 2 })
  check('两轮用完 → stop (上限没变)', stop.action === 'stop', stop)

  // 合规镜一个字段都不动 (局部合并逻辑回归)
  const full = [
    { shot_number: 1, dialogue: '甲:一', duration: 5 },
    { shot_number: 2, dialogue: '乙:二', duration: 5 },
    { shot_number: 3, dialogue: '丙:三', duration: 5 },
  ]
  const merged = mergeStep2LocalRetryDetails(
    full,
    [{ shot_number: 2, dialogue: '乙:二改', duration: 6 }],
    { groups: [], targetIndices: [1], targetShotNumbers: [2], scriptLineRaws: [], shots: [], uncoveredLines: [] } as any,
  )
  check('不合规的镜被替换', merged.merged[1].dialogue === '乙:二改', merged.merged)
  check('合规的镜一个字段都不动', merged.merged[0].dialogue === '甲:一' && merged.merged[2].dialogue === '丙:三', merged.merged)
}

console.log(`\n断言组 (T2 时长闸门错误消息): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
