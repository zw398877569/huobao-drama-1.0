// ★ msg-20261130-004 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-batch-shot-scope.ts
//   ★ 全部是纯函数断言, 不连数据库/不发请求
/**
 * ★ msg-20261130-004 离线断言组: 批量生成首尾帧的【勾选范围】(T1 + T2)
 *   A 范围过滤: 只有勾选的镜进任务表 (其余镜一个请求都不发)  → AC3
 *   B 依赖跳过: 上一镜尾帧没就绪 → 不提交 + 带镜号与原因   → AC4
 *   C 增量跳过: 已有帧的镜不提交 (默认口径)                 → AC5
 *   D 覆盖开关: overwrite 模式下已有帧也进任务表             → AC6
 *   E 进度口径: 任务总数 / 链 / 过渡镜 只算勾选范围内的项    → AC7 + AC8 + AC11
 *   F 回归: 不传 scope (全量老路径) 的任务表与旧口径一致     → AC9
 * ★ qa-20261130-003 离线断言组: 全量批量的【提交数估算】(确认框里的数字)
 *   G 估算提交数: 确认框里的数字 = 实际会提交的请求数         → AC2 + AC3
 */
import {
  planBatchShotTasks,
  checkBatchShotDependency,
  estimateBatchShotSubmissions,
  buildBatchChains,
  prevInChain,
} from '../../frontend/app/utils/batch-shot-scope.ts'
import { isTransitionShot } from '../../frontend/app/utils/transition.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

// ── 测试数据: 2 个 scene, 共 5 镜 (#3 是过渡镜) ──────────────────────────
const SHOTS = [
  { id: 101, storyboard_number: 1, scene_id: 1 },
  { id: 102, storyboard_number: 2, scene_id: 1 },
  { id: 103, storyboard_number: 3, scene_id: 1, is_transition: true },
  { id: 104, storyboard_number: 4, scene_id: 2 },
  { id: 105, storyboard_number: 5, scene_id: 2 },
]
const noFrames = () => false
const has = (id: number) => (sb: any) => sb.id === id

// ── A 范围过滤 (AC3) ────────────────────────────────────────────────────
group('A 范围过滤 (只有勾选的进任务表)')
{
  const plan = planBatchShotTasks({
    shots: SHOTS,
    scopeIds: [102, 105],           // 只勾了 #2 与 #5
    mode: 'missing',
    hasFrame: noFrames,
    isTransition: isTransitionShot,
  })
  const ids = [...new Set(plan.tasks.map(t => t.shotId))].sort()
  check('任务表只含勾选的镜', JSON.stringify(ids) === JSON.stringify([102, 105]), { ids })
  check('未勾选的镜一个任务都没有', !plan.tasks.some(t => t.shotId === 101 || t.shotId === 103 || t.shotId === 104))
  check('#2 首帧+尾帧 两个任务', plan.tasks.filter(t => t.shotId === 102).length === 2)
  check('#5 首帧+尾帧 两个任务', plan.tasks.filter(t => t.shotId === 105).length === 2)
  check('范围 = 勾选的 2 个镜', plan.scopeShotIds.length === 2 && plan.scopeShotIds.includes(102) && plan.scopeShotIds.includes(105))
}

// ── B 依赖跳过 (AC4) ────────────────────────────────────────────────────
group('B 依赖跳过 (不提交 + 写清镜号与原因)')
{
  // ① 尾帧任务: 本镜首帧没就绪
  const d1 = checkBatchShotDependency({
    frameType: 'last_frame', hasOwnFirstFrame: false, prevShotNumber: null, hasPrevLastFrame: true,
  })
  check('本镜首帧未就绪 → 不提交', d1.ok === false)
  check('本镜首帧未就绪 → 原因写明', /首帧/.test(d1.reason || ''), { reason: d1.reason })

  // ② 首帧任务: 同 scene 上一镜尾帧没就绪 (AC4 的 #7 / #5 场景)
  const d2 = checkBatchShotDependency({
    frameType: 'first_frame', hasOwnFirstFrame: false, prevShotNumber: 5, hasPrevLastFrame: false,
  })
  check('上一镜尾帧不存在 → 不提交', d2.ok === false)
  // ★ msg-20261203-003: 原因文案改成写清口径 —— 『同场景上一镜 #N (已跳过过渡镜)』 (镜号可能不是数字相邻那镜)
  check('上一镜尾帧不存在 → 原因写清是【同场景上一镜 (已跳过过渡镜)】并带镜号',
    d2.reason === '同场景上一镜 #5 (已跳过过渡镜) 的尾帧不存在', { reason: d2.reason })

  // ③ scene 边界 (prev = null) → 不等上一镜
  const d3 = checkBatchShotDependency({
    frameType: 'first_frame', hasOwnFirstFrame: false, prevShotNumber: null, hasPrevLastFrame: false,
  })
  check('scene 边界 → 不拦', d3.ok === true)

  // ④ 依赖都就绪 → 放行
  const d4 = checkBatchShotDependency({
    frameType: 'last_frame', hasOwnFirstFrame: true, prevShotNumber: 5, hasPrevLastFrame: true,
  })
  check('依赖都就绪 → 放行', d4.ok === true)

  // ⑤ prev 查找: 链内找上一镜 (跳过过渡镜); scene 边界的镜没有上一镜
  const chains = buildBatchChains(SHOTS)
  const chain1 = chains[0]
  const chain2 = chains[1]
  check('链内按镜号升序', chain1.map(s => s.storyboard_number).join(',') === '1,2,3')
  check('scene2 的链只含 scene2 的镜', chain2.map(s => s.storyboard_number).join(',') === '4,5')
  // #3 是过渡镜 → 它的尾帧不生成, 但它【不算】任何镜的上一镜 (接力链跳过过渡镜)
  const prevOf3 = prevInChain(chain1, SHOTS[2], isTransitionShot)
  check('过渡镜自己也有上一镜 (#2)', prevOf3 && prevOf3.id === 102, { prev: prevOf3?.id })
  const prevOf5 = prevInChain(chain2, SHOTS[4], isTransitionShot)
  check('同 scene 上一镜 (#4)', prevOf5 && prevOf5.id === 104, { prev: prevOf5?.id })
  const prevOf4 = prevInChain(chain2, SHOTS[3], isTransitionShot)
  check('scene 边界 → 没有上一镜', prevOf4 === null, { prev: prevOf4 })
}

// ── C 增量跳过 (AC5) ────────────────────────────────────────────────────
group('C 增量跳过 (默认只补缺失的)')
{
  // #2 已有首帧, #5 全有帧
  const plan = planBatchShotTasks({
    shots: SHOTS,
    scopeIds: [102, 105],
    mode: 'missing',
    hasFrame: (sb: any, ft: string) => (sb.id === 102 && ft === 'first_frame') || sb.id === 105,
    isTransition: isTransitionShot,
  })
  check('#2 已有首帧 → 首帧不进任务表', !plan.tasks.some(t => t.shotId === 102 && t.frameType === 'first_frame'))
  check('#2 尾帧缺失 → 尾帧进任务表', plan.tasks.some(t => t.shotId === 102 && t.frameType === 'last_frame'))
  check('#5 全有帧 → 一个任务都没有', !plan.tasks.some(t => t.shotId === 105))
  check('跳过的帧被计数', plan.skippedExisting === 3, { skipped: plan.skippedExisting })
  check('任务总数 = 1 (进度条口径)', plan.tasks.length === 1)
}

// ── D 覆盖开关 (AC6) ────────────────────────────────────────────────────
group('D 覆盖模式开关 (已有帧也重做)')
{
  const plan = planBatchShotTasks({
    shots: SHOTS,
    scopeIds: [102, 105],
    mode: 'overwrite',
    hasFrame: (sb: any, ft: string) => (sb.id === 102 && ft === 'first_frame') || sb.id === 105,
    isTransition: isTransitionShot,
  })
  check('覆盖模式: 已有帧的镜也进任务表', plan.tasks.some(t => t.shotId === 102 && t.frameType === 'first_frame'))
  check('覆盖模式: 任务总数 = 4', plan.tasks.length === 4, { total: plan.tasks.length })
  check('覆盖模式: 不计跳过', plan.skippedExisting === 0)
}

// ── E 进度口径 / 链 / 过渡镜 (AC7 + AC8 + AC11) ─────────────────────────
group('E 进度口径 + 链 + 过渡镜')
{
  const plan = planBatchShotTasks({
    shots: SHOTS,
    scopeIds: [103, 105],           // 勾了过渡镜 #3 与 #5
    mode: 'missing',
    hasFrame: noFrames,
    isTransition: isTransitionShot,
  })
  check('过渡镜只生成首帧 (无尾帧任务)', plan.tasks.filter(t => t.shotId === 103).length === 1
    && plan.tasks.find(t => t.shotId === 103)?.frameType === 'first_frame')
  check('过渡镜被记下来 (提示用)', plan.transitionShotNumbers.join(',') === '3', { ts: plan.transitionShotNumbers })
  check('进度总数只算勾选范围', plan.tasks.length === 3, { total: plan.tasks.length })

  // 链按【全集】分 → 勾选范围只收窄【提交什么】, 不改调度语义 (同 scene 内串行)
  check('两个 scene 各一条链', plan.chains.length === 2)
  check('链里保留全集的镜 (prev 查找不受勾选影响)',
    plan.chains[0].length === 3 && plan.chains[1].length === 2,
    { lens: plan.chains.map(c => c.length) })
  check('只勾了 scene2 的镜 → scene1 的链被剔除 (不占并发槽)', (() => {
    const p2 = planBatchShotTasks({
      shots: SHOTS, scopeIds: [105], mode: 'missing', hasFrame: noFrames, isTransition: isTransitionShot,
    })
    return p2.chains.length === 1 && p2.chains[0][0].id === 104
  })())
}

// ── F 回归: 全量老路径 (不传 scope) ────────────────────────────────────
group('F 回归 (全量老路径的任务表)')
{
  const plan = planBatchShotTasks({
    shots: SHOTS,
    scopeIds: null,
    mode: 'missing',
    hasFrame: noFrames,
    isTransition: isTransitionShot,
  })
  // 5 镜: 过渡镜只 1 个任务, 其余 4 镜各 2 个 → 9
  check('全量任务总数 = 9', plan.tasks.length === 9, { total: plan.tasks.length })
  check('全量范围 = 全部 5 镜', plan.scopeShotIds.length === 5)
  check('全量不产生跳过计数', plan.skippedExisting === 0)

  // 重试过滤: 只跑上次失败的那几个
  const retry = planBatchShotTasks({
    shots: SHOTS,
    scopeIds: null,
    mode: 'missing',
    taskFilter: new Set(['102:first_frame', '105:last_frame']),
    hasFrame: noFrames,
    isTransition: isTransitionShot,
  })
  check('重试只跑失败的那几个', retry.tasks.length === 2
    && retry.tasks.every(t => (t.shotId === 102 && t.frameType === 'first_frame') || (t.shotId === 105 && t.frameType === 'last_frame')),
    { tasks: retry.tasks })
}

// ── G 估算提交数 (qa-20261130-003: 确认框里的数字) ───────────────
group('G 估算提交数 (确认框的数字 = 实际提交的请求数)')
{
  const base = { shots: SHOTS, mode: 'missing' as const, hasFrame: noFrames, isTransition: isTransitionShot }

  // 全量: 9 个任务全都会提交 (上一镜的尾帧本轮就会生成好 → 依赖能满足)
  const full = estimateBatchShotSubmissions({ ...base, scopeIds: null })
  check('全量: submit = 9', full.submit === 9, full)
  check('全量: depSkipped = 0', full.depSkipped === 0, full)
  check('全量: planned = 9', full.planned === 9, full)

  // 勾选 #5: 上一镜 #4 不在范围且没尾帧 → #5 的首帧/尾帧都不会提交
  const only5 = estimateBatchShotSubmissions({ ...base, scopeIds: [105] })
  check('只勾 #5: submit = 0', only5.submit === 0, only5)
  check('只勾 #5: depSkipped = 2 (首帧+尾帧)', only5.depSkipped === 2, only5)

  // 勾选 #4 #5 (scene2 整段): #4 是链首 → 依赖能满足 → 4 张全提交
  const scene2 = estimateBatchShotSubmissions({ ...base, scopeIds: [104, 105] })
  check('勾选 #4 #5: submit = 4', scene2.submit === 4, scene2)
  check('勾选 #4 #5: depSkipped = 0', scene2.depSkipped === 0, scene2)

  // 已有帧: #1 的尾帧已存在 → 任务少一个 (不重复生成), 但不影响其它镜
  const withExisting = estimateBatchShotSubmissions({
    ...base,
    scopeIds: null,
    hasFrame: (sb: any, ft: string) => sb.id === 101 && ft === 'last_frame',
  })
  check('已有 1 张帧: submit = 8', withExisting.submit === 8, withExisting)
  check('已有 1 张帧: depSkipped = 0', withExisting.depSkipped === 0, withExisting)

  // 覆盖模式: 已有帧也进任务表 → 与无帧时同样的 9 张
  const overwrite = estimateBatchShotSubmissions({ ...base, scopeIds: null, mode: 'overwrite' })
  check('覆盖模式: submit = 9', overwrite.submit === 9, overwrite)

  // 重试模式: 只重试失败的那几张 → 依赖没就绪的不提交
  const retry = estimateBatchShotSubmissions({
    ...base,
    scopeIds: null,
    taskFilter: new Set(['105:last_frame']),
  })
  check('重试: 只算失败的那几张', retry.planned === 1, retry)
  check('重试: 依赖没就绪 → 不提交', retry.submit === 0 && retry.depSkipped === 1, retry)
}

console.log(`\n断言组 (msg-20261130-004 勾选范围 + qa-20261130-003 提交数估算): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
