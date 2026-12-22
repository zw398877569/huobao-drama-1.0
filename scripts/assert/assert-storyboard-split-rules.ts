// ★ msg-20261204-011 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-storyboard-split-rules.ts
//   ★ 全部是纯函数断言, 不连数据库 / 不调 LLM / 不生成任何图·视频·配音。
//   ★ 覆盖 spec §7 的 A1~A11 + 工单 AC8 (补齐停点确定性) / AC9 (删镜底线)
//     / AC10 (过渡镜以规则为准) / AC11 (过渡镜属性)。
/**
 * ★ spec §7 验收断言 (给 QA 的清单) 的【机器可判定版】。
 *
 *   A1  任一句完整台词 (不含 R2 停顿点拆分) 的归属镜唯一        → R1 (id 级)
 *   A2  R2 拆分段的每段都包含自然停顿点且语义完整              → R2 (id 级)
 *   A3  visual_desc 中不存在 dialogue 的任意子句 (字符串级)     → §3
 *   A4  无镜的 duration < 4 或 > 12                            → §5
 *   A5  台词镜的 duration ≥ ceil(字数/4.5)+1                   → §5
 *   A6  预算等式成立 (§5.1)                                    → §5.1
 *   A7' 任一 dialogue_id 不得出现在 2 镜的 dialogue 里 (id 级)   → §1 铁律 + R1
 *   A8  同一说话人独白无单镜 > 12s (超长独白已拆镜)             → S6
 *   A9  钩子镜 duration ≥ §5.0 的独立下限                      → §5.0
 *   A10 每集 Σ 落在 [target×0.9, target×1.0] (过渡镜不进 Σ)     → §5.1
 *   A11 过渡镜的数量与 kind 完全等于代码层按 §9 规则算出的结果  → §9
 */
import {
  buildScriptDialogueIndex,
  mapShotDialogueToScript,
  detectSpecDuplicateDialogueById,
  detectSpecCrossShotSplitsById,
  findDialogueEchoInDescription,
  sanitizeVisualDesc,
  settleSpecDurations,
  computeSpecBudgetSum,
  computeSpecDialogueFloor,
  computeSpecShotDuration,
  planSpecShotDeletions,
  buildSpecFillerShotDetail,
  planSpecTransitions,
  SPEC_MIN_DURATION,
  SPEC_MAX_DURATION,
  SPEC_FILLER_DURATION,
  SPEC_TRANSITION_DURATION,
  type SpecShot,
} from '../../backend/src/services/storyboard-split-spec.ts'
import { applyRuleTransitions } from '../../backend/src/utils/transition-shot.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

// ══════════════════════════════════════════════════════════════════════
// 公共素材
// ══════════════════════════════════════════════════════════════════════

const SCRIPT_LINES = [
  { speaker: '陈守义', text: '你说这话是什么意思？' },
  { speaker: '林晚', text: '这三日原样还我，少一页我把你的字帖贴满墙。' },
  { speaker: '陈守义', text: '好。' },
]
const scriptIndex = buildScriptDialogueIndex(SCRIPT_LINES)

/** 剧本里同一句被角色念了两遍 (slogan / 口头禅) —— A7' 明确不许把它误判成"分摊到两镜" */
const REPEAT_SCRIPT = buildScriptDialogueIndex([
  { speaker: '陈守义', text: '这单我认。' },
  { speaker: '林晚', text: '我不认。' },
  { speaker: '陈守义', text: '这单我认。' },
])

function shot(index: number, dialogue: string, shotNumber = index + 1) {
  return { index, shotNumber, dialogue }
}

// ══════════════════════════════════════════════════════════════════════
// A1 / A7' · R1 唯一归属 (id 级断言)
// ══════════════════════════════════════════════════════════════════════

group('A1 / A7\' · R1 归属唯一 (id 级)')
{
  // 合规: 三行台词各归一镜
  const shots = [
    shot(0, '陈守义：你说这话是什么意思？'),
    shot(1, '林晚：这三日原样还我，少一页我把你的字帖贴满墙。'),
    shot(2, '陈守义：好。'),
  ]
  const refs = mapShotDialogueToScript(shots, scriptIndex)
  check('每行台词都映射到剧本行 id', refs.every(r => !!r.dialogueId), refs.map(r => r.dialogueId))
  check('id 就是剧本行号 (d1/d2/d3)', refs.map(r => r.dialogueId).join(',') === 'd1,d2,d3', refs.map(r => r.dialogueId))
  const v = detectSpecDuplicateDialogueById(refs, scriptIndex)
  check('A1 合规样 → 无 R1 违规', v.length === 0, v)
  check('A7\' 合规样 → 无 id 出现在 2 镜', v.length === 0, v)
}
{
  // 违规: 同一句台词被分摊到两镜 → 必须被抓出来
  const shots = [
    shot(0, '陈守义：你说这话是什么意思？'),
    shot(1, '陈守义：你说这话是什么意思？'),
  ]
  const refs = mapShotDialogueToScript(shots, scriptIndex)
  const v = detectSpecDuplicateDialogueById(refs, scriptIndex)
  check('A1 违规样 (同一行落两镜) → 抓到 1 条', v.length === 1, v)
  check('A1 违规样 → 指出落在哪两镜', v[0]?.shotNumbers.join(',') === '1,2', v[0])
}
{
  // ★ 无假阳性: 剧本里本来就有两句一模一样的 → 不许判成"分摊到两镜"
  const shots = [
    shot(0, '陈守义：这单我认。'),
    shot(1, '林晚：我不认。'),
    shot(2, '陈守义：这单我认。'),
  ]
  const refs = mapShotDialogueToScript(shots, REPEAT_SCRIPT)
  check('A7\' 重复台词 → 两个不同的 id', refs.map(r => r.dialogueId).join(',') === 'd1,d2,d3', refs.map(r => r.dialogueId))
  const v = detectSpecDuplicateDialogueById(refs, REPEAT_SCRIPT)
  check('A7\' 重复台词 → 不误判 (无假阳性)', v.length === 0, v)
}

// ══════════════════════════════════════════════════════════════════════
// A2 · R2 停顿点拆分
// ══════════════════════════════════════════════════════════════════════

group('A2 · R2 跨镜拆分必须落在自然停顿点')
{
  // 合规: 在逗号处切开, 两镜相邻
  const shots = [
    shot(0, '陈守义：你说这话是什么意思？'),
    shot(1, '林晚：这三日原样还我，'),
    shot(2, '林晚：少一页我把你的字帖贴满墙。'),
    shot(3, '陈守义：好。'),
  ]
  const refs = mapShotDialogueToScript(shots, scriptIndex)
  const r = detectSpecCrossShotSplitsById(refs, scriptIndex)
  check('A2 合规样 → 识别出 1 处跨镜拆分', r.splits.length === 1, r.splits)
  check('A2 合规样 → 两段同属一个 dialogue_id', r.splits[0]?.dialogueId === 'd2', r.splits[0])
  check('A2 合规样 → 无 R2 违规', r.violations.length === 0, r.violations)
}
{
  // 违规: 不在停顿点切 (切在词中间)
  const shots = [
    shot(0, '林晚：这三日原样还'),
    shot(1, '林晚：我，少一页我把你的字帖贴满墙。'),
  ]
  const refs = mapShotDialogueToScript(shots, scriptIndex)
  const r = detectSpecCrossShotSplitsById(refs, scriptIndex)
  check('A2 违规样 (断点不在停顿点) → 抓到违规', r.violations.length >= 1, r.violations)
  check('A2 违规样 → 原因是 not_at_pause', r.violations[0]?.reason === 'not_at_pause', r.violations[0])
}
{
  // 违规: 跨的不是相邻两镜
  const shots = [
    shot(0, '林晚：这三日原样还我，'),
    shot(1, '陈守义：好。'),
    shot(2, '林晚：少一页我把你的字帖贴满墙。'),
  ]
  const refs = mapShotDialogueToScript(shots, scriptIndex)
  const r = detectSpecCrossShotSplitsById(refs, scriptIndex)
  check('A2 违规样 (跨的不是相邻两镜) → 抓到违规', r.violations.length >= 1, r.violations)
  check('A2 违规样 → 原因是 not_adjacent', r.violations[0]?.reason === 'not_adjacent', r.violations[0])
}

// ══════════════════════════════════════════════════════════════════════
// A3 · 画面描述禁区 (visual_desc 不许复述台词)
// ══════════════════════════════════════════════════════════════════════

group('A3 · 画面描述禁区 (§3)')
{
  const dialogue = '陈守义：你说这话是什么意思？'
  const desc = '陈守义站在门口，逆着光。你说这话是什么意思？他伸手推开门。'
  const hits = findDialogueEchoInDescription(desc, dialogue)
  check('A3 → 认出画面描述复述了台词', hits.length === 1, hits)
  const s = sanitizeVisualDesc(desc, dialogue)
  check('A3 → 复述的那句被删掉', s.removed.length === 1, s.removed)
  check('A3 → 剩下的描述里不含台词正文', !s.text.includes('你说这话是什么意思'), s.text)
  check('A3 → 其余画面描述一字不动 (门/手/光)',
    s.text.includes('陈守义站在门口') && s.text.includes('伸手推开门'), s.text)
}
{
  const s = sanitizeVisualDesc('陈守义站在门口，逆着光，伸手推开门。', '陈守义：你说这话是什么意思？')
  check('A3 → 没有复述就一个字都不改', s.text === '陈守义站在门口，逆着光，伸手推开门。' && s.removed.length === 0, s)
}

// ══════════════════════════════════════════════════════════════════════
// A4 / A5 / A6 / A9 / A10 · 时长结算
// ══════════════════════════════════════════════════════════════════════

/** 造一集: n 个台词镜 (每句 chars 字) + m 个无台词镜 */
function makeShots(n: number, chars: number, m: number): SpecShot[] {
  const out: SpecShot[] = []
  for (let i = 0; i < n; i++) {
    out.push({
      index: out.length, shotNumber: out.length + 1,
      dialogue: '字'.repeat(chars), chars, duration: 0,
    })
  }
  for (let i = 0; i < m; i++) {
    out.push({ index: out.length, shotNumber: out.length + 1, dialogue: '', chars: 0, duration: 0 })
  }
  return out
}

group('A4 / A5 · 单镜时长区间 + 台词 floor')
{
  const shots = makeShots(6, 20, 3)
  const r = settleSpecDurations(shots, 100, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
  const durs = r.shots.map(s => s.duration!)
  check('A4 → 没有镜 < 4s', durs.every(d => d >= SPEC_MIN_DURATION), durs)
  check('A4 → 没有镜 > 12s', durs.every(d => d <= SPEC_MAX_DURATION), durs)
  const dialogueShots = r.shots.filter(s => (s.chars ?? 0) > 0)
  check('A5 → 台词镜 duration ≥ ceil(字数/4.5)+1',
    dialogueShots.every(s => s.duration! >= computeSpecDialogueFloor(s.chars!)), durs)
  const plainFillers = r.shots.filter((s, i) =>
    (s.chars ?? 0) === 0 && !s.isTransition && i !== 0 && i !== r.shots.length - 1)
  // ★ msg-20261213-010 (AC1): 这里断言的是【结算口径】的值 (spec §5 的输出, 仍含钩子镜的独立下限 4/8/10s,
  //   不在结算里取整 —— 取整会抬高台词镜时长 ⇒ 连带改变 Σ 预算与删镜行为, 超出本单 AC2 范围)。
  //   ★ 『最终落库值是 3 秒的整数倍』由落库前的兜底取整保证 ⇒ 见 assert-duration-rounding-ceil-010.ts。
  check('A5 → 无台词镜 ≥ 平台下限 (结算口径; 最终落库时再向上取整到 3s)',
    plainFillers.length > 0 && plainFillers.every(s => (s.duration ?? 0) >= SPEC_MIN_DURATION),
    plainFillers.map(s => s.duration))
}

group('A9 · 钩子镜独立下限 (§5.0)')
{
  const shots = makeShots(4, 6, 2)   // 末镜是【无台词】镜 → 正好检验钩子下限
  const r = settleSpecDurations(shots, 100, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
  check('A9 → 首镜 ≥ 4s', r.shots[0]!.duration! >= 4, r.shots[0]!.duration)
  check('A9 → 末镜 (普通收尾) ≥ 8s', r.shots[r.shots.length - 1]!.duration! >= 8, r.shots[r.shots.length - 1]!.duration)
  const r2 = settleSpecDurations(makeShots(4, 6, 2), 100, { lastShotIsCliffhanger: true, budgetPolicy: 'legacy' })
  check('A9 → 末镜 (悬念) ≥ 10s', r2.shots[r2.shots.length - 1]!.duration! >= 10, r2.shots[r2.shots.length - 1]!.duration)
}

group('A6 / A10 · 预算等式 (Σ ∈ [0.9×target, 1.0×target])')
{
  // 超预算 → 删无台词镜
  const over = settleSpecDurations(makeShots(12, 20, 12), 100, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
  check('A6 超预算 → 真的删了无台词镜', over.deleted > 0, { deleted: over.deleted, sum: over.sum })
  check('A10 超预算 → Σ 落在 [90, 100]', over.sum >= 90 && over.sum <= 100, over.sum)
  check('A10 超预算 → 不再补镜 (不乒乓)', over.filled === 0, over.filled)
  // 欠预算 → 补无台词镜
  const under = settleSpecDurations(makeShots(10, 20, 0), 100, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
  check('A6 欠预算 → 补了无台词镜', under.filled > 0, { filled: under.filled, sum: under.sum })
  check('A10 欠预算 → Σ 落在 [90, 100]', under.sum >= 90 && under.sum <= 100, under.sum)
  check('A10 欠预算 → Σ 不超过 target (补到 ≤ target 即停)', under.sum <= 100, under.sum)
  // Σ 口径: 过渡镜不进 Σ
  const withTransition: SpecShot[] = [
    { index: 0, shotNumber: 1, dialogue: '字'.repeat(20), chars: 20, duration: 0 },
    { index: 1, shotNumber: 2, dialogue: '', chars: 0, duration: 0, isTransition: true },
  ]
  // ★ target 选 6s: Σ=6 正好落在 [5.4, 6] → 不触发补齐/删镜 (只看 Σ 口径本身)
  const r = settleSpecDurations(withTransition, 6, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
  const sum = computeSpecBudgetSum(r.shots)
  check('A6 → 过渡镜不进 Σ', sum === computeSpecShotDuration(20), { sum, shotDurations: r.shots.map(s => s.duration) })
  check('A11 → 过渡镜 duration 恒 2s', r.shots[1]!.duration === SPEC_TRANSITION_DURATION, r.shots[1]!.duration)
}

group('AC8 · 补齐停点确定性 (同一份输入连跑两次完全一致)')
{
  const input = makeShots(10, 20, 0)
  const a = settleSpecDurations(input.map(s => ({ ...s })), 100, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
  const b = settleSpecDurations(input.map(s => ({ ...s })), 100, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
  const key = (r: typeof a) => JSON.stringify({
    sum: r.sum, filled: r.filled, deleted: r.deleted,
    shots: r.shots.map(s => ({ n: s.shotNumber, d: s.duration, c: s.chars })),
  })
  check('AC8 → 两次结算结果逐字一致', key(a) === key(b), { a: key(a), b: key(b) })
  // ★ msg-20261213-010 (AC1): 补出来的镜时长也向上取整到 3 秒 (4 → 6) ⇒ 断言同步为『3 秒的整数倍』。
  check('AC8 → 补出来的镜恒为 3 秒的整数倍 (向上取整口径)',
    a.shots.filter(s => s.chars === 0).every(s => (s.duration ?? 0) % 3 === 0),
    a.shots.filter(s => s.chars === 0).map(s => s.duration))
  check('AC8 → 补齐停点 = Σ ≤ target 的最近可达值',
    a.sum <= 100 && (a.sum + SPEC_FILLER_DURATION) > 100, a.sum)
}

group('AC9 · 删镜底线 (删到 Σ ≥ 0.9×target 即停, 不乒乓)')
{
  // ★ 先按 §5 逐镜算时长 (跟结算层同一把尺子), 再看删镜计划
  const shots = makeShots(12, 20, 12).map(s => ({
    ...s, duration: s.chars ? computeSpecShotDuration(s.chars) : SPEC_FILLER_DURATION,
  }))
  const plan = planSpecShotDeletions(shots, 100)
  check('AC9 → 删完不跌破 0.9×target', plan.sumAfter >= 90, { sumAfter: plan.sumAfter })
  check('AC9 → 删到 Σ ≤ 1.0×target 就停', plan.sumAfter <= 100, { sumAfter: plan.sumAfter })
  check('AC9 → 删除顺序确定 (同档镜号从大到小)',
    plan.deletionOrder.every((v, i, arr) => i === 0 || arr[i - 1]! > v), plan.deletionOrder)
  const plan2 = planSpecShotDeletions(
    makeShots(12, 20, 12).map(s2 => ({
      ...s2, duration: s2.chars ? computeSpecShotDuration(s2.chars) : SPEC_FILLER_DURATION,
    })), 100,
  )
  check('AC9 → 同一份输入连跑两次删除顺序一致',
    JSON.stringify(plan.deletionOrder) === JSON.stringify(plan2.deletionOrder),
    { a: plan.deletionOrder, b: plan2.deletionOrder })
  // 小 target → 触到"再删就跌破下界"的分支
  const small = planSpecShotDeletions(makeShots(2, 20, 4), 30)
  check('AC9 → 触到删镜底线时停手', small.stoppedByFloor || small.sumAfter <= 30, small)
  // 全流程不乒乓: 删完之后不会再触发补齐
  const r = settleSpecDurations(makeShots(12, 20, 12), 100, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
  check('AC9 → 结算里删了但没补 (无乒乓循环)', r.deleted > 0 && r.filled === 0, { deleted: r.deleted, filled: r.filled })
}

// ══════════════════════════════════════════════════════════════════════
// A8 · 超长独白不留在单镜 (≤ 12s, 装不下必须拆)
// ══════════════════════════════════════════════════════════════════════

group('A8 · 超长独白必须拆镜 (单镜 ≤ 12s)')
{
  const long = '字'.repeat(100)   // floor = ceil(100/4.5)+1 = 24s > 12s
  check('A8 → floor 确实超过 12s', computeSpecDialogueFloor(100) > SPEC_MAX_DURATION, computeSpecDialogueFloor(100))
  check('A8 → 单镜时长被 clamp 到 12s', computeSpecShotDuration(100) === SPEC_MAX_DURATION, computeSpecShotDuration(100))
  const r = settleSpecDurations([{ index: 0, shotNumber: 1, dialogue: long, chars: 100, duration: 0 }], 100, {})
  check('A8 → 结算后单镜 ≤ 12s (不靠加长单镜解决)', r.shots[0]!.duration! <= SPEC_MAX_DURATION, r.shots[0]!.duration)
  check('A8 → 装不下时由 floor 闸门拦 (floor > duration)',
    computeSpecDialogueFloor(100) > r.shots[0]!.duration!, { floor: computeSpecDialogueFloor(100), duration: r.shots[0]!.duration })
}

// ══════════════════════════════════════════════════════════════════════
// A11 / AC10 / AC11 · 过渡镜以代码层规则为准
// ══════════════════════════════════════════════════════════════════════

group('A11 / AC10 / AC11 · 过渡镜 = 规则算的结果 (不信 LLM 标的)')
{
  const plan = [
    { shot_number: 1, scene_id: 10, character_ids: [1], duration: 5 },
    { shot_number: 2, scene_id: 10, character_ids: [], duration: 4 },
    { shot_number: 3, scene_id: 10, character_ids: [2], duration: 5 },
    { shot_number: 4, scene_id: 20, character_ids: [2], duration: 5 },
  ]
  const rules = planSpecTransitions(plan as any)
  check('§9.1 → 规则算出 2 个过渡镜', rules.length === 2, rules)
  check('§9.1 → 边界 2→3 是 character_entry', rules[0]?.kind === 'character_entry', rules[0])
  check('§9.1 → 边界 3→4 是 space', rules[1]?.kind === 'space', rules[1])

  const out = applyRuleTransitions(plan as any)
  const transitions = out.shot_plan.filter(s => s.is_transition === true)
  check('A11 → 落库的过渡镜数 = 规则算出的数', transitions.length === rules.length, {
    inserted: transitions.length, rules: rules.length,
  })
  check('A11 → 过渡镜 kind 与规则逐条一致',
    transitions.map(t => t.transition_kind).join(',') === rules.map(r => r.kind).join(','),
    transitions.map(t => t.transition_kind))
  check('AC11 → 过渡镜 duration 恒 2s', transitions.every(t => t.duration === SPEC_TRANSITION_DURATION))
  check('AC11 → 过渡镜画面无人物', transitions.every(t => (t.character_ids || []).length === 0))
  check('AC11 → space 取后一镜的 scene_id', transitions.find(t => t.transition_kind === 'space')?.scene_id === 20,
    transitions.find(t => t.transition_kind === 'space'))
  check('AC11 → character_entry 取前后同一个 scene_id',
    transitions.find(t => t.transition_kind === 'character_entry')?.scene_id === 10,
    transitions.find(t => t.transition_kind === 'character_entry'))
  check('A11 → shot_number 重排成 1..N',
    out.shot_plan.every((s, i) => s.shot_number === i + 1), out.shot_plan.map(s => s.shot_number))

  // AC10: LLM 自己标的过渡镜不作准 —— 多标的要丢, 少标的要补
  const llmPlan = [
    { shot_number: 1, scene_id: 10, character_ids: [1], duration: 5 },
    { shot_number: 2, scene_id: 10, character_ids: [], duration: 4, is_transition: true, transition_kind: 'space' },
    { shot_number: 3, scene_id: 10, character_ids: [2], duration: 5 },
    { shot_number: 4, scene_id: 20, character_ids: [2], duration: 5 },
  ]
  const out2 = applyRuleTransitions(llmPlan as any)
  const t2 = out2.shot_plan.filter(s => s.is_transition === true)
  check('AC10 → LLM 多标的过渡镜被丢弃', out2.droppedLlmMarks === 1, out2.droppedLlmMarks)
  check('AC10 → 最终过渡镜集合 = 规则算的集合',
    t2.map(t => t.transition_kind).join(',') === planSpecTransitions(llmPlan.filter(p => p.is_transition !== true) as any).map(r => r.kind).join(','),
    t2.map(t => t.transition_kind))
  check('AC10 → LLM 标的镜不再留在 plan 里当过渡镜',
    !out2.shot_plan.some(s => s.is_transition === true && s.transition_kind === 'space' && s.scene_id === 10))
}

// ── 补齐镜的内容 (代码层模板, 零新增 LLM 调用) ──────────────────────
group('补齐镜内容 (代码层模板)')
{
  const anchor = {
    shot_number: 3, scene_id: 10, character_ids: [1], duration: 5,
    location: '客服中心', time: '白天', atmosphere: '压抑',
    image_prompt_permanent: { character_traits: [{ category: 'appearance', value: '白衬衫' }] },
    overall_soundscape: '空调低鸣', non_diegetic_music: 'N/A',
  }
  const f = buildSpecFillerShotDetail(anchor, { shotNumber: 900001 })
  check('补齐镜 → duration = 4s', f.duration === SPEC_FILLER_DURATION, f.duration)
  check('补齐镜 → 无台词', f.dialogue === '', f.dialogue)
  check('补齐镜 → 画面无人物', (f.character_ids || []).length === 0)
  check('补齐镜 → 角色外貌剔掉', (f.image_prompt_permanent?.character_traits || []).length === 0)
  check('补齐镜 → 继承锚点镜的场景', f.scene_id === 10 && f.location === '客服中心')
  check('补齐镜 → 有画面描述 (能落库)', typeof f.description === 'string' && f.description.length > 0, f.description)
  check('补齐镜 → H3 四段有正文 (assemble 自检不炸)',
    !!f.detailed_description && !!f.overall_soundscape && !!f.non_diegetic_music)
}

console.log(`\nspec §7 断言组 (msg-20261204-011): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
