// ★ msg-20261203-003 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-transition-tail-frame.ts
//   ★ 全部是纯函数 + 页面源码断言, 不连数据库/不发请求/不烧额度
/**
 * ★ msg-20261203-003 离线断言组: 过渡镜的【尾帧】三件 (T1 UI + T2 文案 + T3 后端桥接)
 *   A 前端 UI 判定: 过渡镜卡片只展示首帧一张 + 详情面板写明『尾帧＝后一镜首帧 (自动桥接)』  → AC1 + AC2
 *   B 文案口径: 凡提到『上一镜尾帧』都写清是【同场景上一镜 (已跳过过渡镜)】              → AC5
 *   C 后端桥接: 过渡镜尾帧 = 后一镜首帧 (双图模式); 后一镜缺首帧 → 保持单图 + 说出缺哪一镜 → AC6 + AC7
 *   D 零回归: 非过渡镜的参考图判定与改动前逐字一致 (first_last / single / none)        → AC8
 *   E 源码断言: 卡片/详情/宫格/生图兜底/定时计划 五处都接上了新口径                    → AC3 + AC4
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  TRANSITION_TAIL_LABEL,
  relayTailWaitingCopy,
  relayTailNotReadyCopy,
  relayTailMissingCopy,
  relayTailDependencyReason,
  relayTailBatchDependencyHint,
  showShotTailCell,
  transitionTailDetailLabel,
} from '../../frontend/app/utils/transition-tail-frame.ts'
import { checkBatchShotDependency } from '../../frontend/app/utils/batch-shot-scope.ts'
import {
  decideShotVideoFrames,
  resolveTransitionTailFrame,
} from '../../backend/src/services/transition-tail-frame.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

/** 找仓库根 (从 cwd 往上找, 兼容在 backend/ 或仓库根跑) */
function findRepoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, 'frontend/app/pages/drama'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}
const ROOT = findRepoRoot()
function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf-8')
}

// ─────────────────────────────────────────────────────────────────────────────
group('A 前端 UI 判定 (AC1 卡片只展示首帧 / AC2 详情面板不写『待生成』)')
const transitionShot = { id: 2, storyboard_number: 2, is_transition: true, first_frame_image: 'a.jpg' }
const normalShot = { id: 1, storyboard_number: 1, first_frame_image: 'b.jpg', last_frame_image: 'c.jpg' }
check('过渡镜: 卡片不展示尾帧格', showShotTailCell(transitionShot) === false)
check('非过渡镜: 卡片照旧展示尾帧格', showShotTailCell(normalShot) === true)
check('过渡镜: 详情面板尾帧说明 = 尾帧＝后一镜首帧 (自动桥接)',
  transitionTailDetailLabel(transitionShot) === TRANSITION_TAIL_LABEL, { got: transitionTailDetailLabel(transitionShot) })
check('过渡镜: 详情面板文案里没有『待生成』', !String(transitionTailDetailLabel(transitionShot)).includes('待生成'))
check('非过渡镜: 详情面板走原来的『已生成/待生成』(返回 null)', transitionTailDetailLabel(normalShot) === null)

// ─────────────────────────────────────────────────────────────────────────────
group('B 文案口径 (AC5 三处提到『上一镜尾帧』都要写清口径)')
const owner = '同场景上一镜 #3 (已跳过过渡镜)'
check('等待提示写清口径', relayTailWaitingCopy(3).includes(owner) && relayTailWaitingCopy(3).includes('尾帧'), { got: relayTailWaitingCopy(3) })
check('等完没好提示写清口径', relayTailNotReadyCopy(3).includes(owner), { got: relayTailNotReadyCopy(3) })
check('没生成的提示写清口径', relayTailMissingCopy(3).includes(owner), { got: relayTailMissingCopy(3) })
check('批量依赖失败原因写清口径', relayTailDependencyReason(3).includes(owner), { got: relayTailDependencyReason(3) })
check('批量失败明细通用说明写清口径', relayTailBatchDependencyHint().includes('已跳过过渡镜'), { got: relayTailBatchDependencyHint() })
// ★ 只允许『同场景上一镜 …』这种写法; 裸的『上一镜』(没写同场景/已跳过过渡镜)一律判负
check('没有任何一处出现裸的『上一镜』(必须是『同场景上一镜 …已跳过过渡镜』)', ![
  relayTailWaitingCopy(3), relayTailNotReadyCopy(3), relayTailMissingCopy(3),
  relayTailDependencyReason(3), relayTailBatchDependencyHint(),
].some(s => /(?<!同场景)上一镜/.test(s)))
// 依赖判定的真实返回 (批量失败明细里的 detail 就是它)
const dep = checkBatchShotDependency({ frameType: 'first_frame', hasOwnFirstFrame: true, prevShotNumber: 5, hasPrevLastFrame: false })
check('checkBatchShotDependency 的原因已换成新口径',
  dep.ok === false && String(dep.reason).includes('同场景上一镜 #5 (已跳过过渡镜)'), { reason: dep.reason })
const depOk = checkBatchShotDependency({ frameType: 'first_frame', hasOwnFirstFrame: true, prevShotNumber: 5, hasPrevLastFrame: true })
check('依赖就绪时仍然 ok (调度口径零改动)', depOk.ok === true, depOk)

// ─────────────────────────────────────────────────────────────────────────────
group('C 后端桥接取帧 (AC6 双图模式 / AC7 缺后一镜首帧的降级)')
const shots = [
  { id: 1, storyboardNumber: 1, isTransition: false, firstFrameImage: 'f1.jpg', lastFrameImage: 'l1.jpg' },
  { id: 2, storyboardNumber: 2, isTransition: true, firstFrameImage: 'f2.jpg' },
  { id: 3, storyboardNumber: 3, isTransition: false, firstFrameImage: 'f3.jpg' },
  { id: 4, storyboardNumber: 4, isTransition: true, firstFrameImage: 'f4.jpg' },
]
const r2 = resolveTransitionTailFrame(shots, 2)
check('过渡镜: 尾帧 = 后一镜的首帧', r2.bridged === true && r2.tailUrl === 'f3.jpg', r2)
check('过渡镜: 记住了后一镜的镜号', r2.nextShotNumber === 3, r2)
const d2 = decideShotVideoFrames(shots[1], shots)
check('过渡镜桥接上 → 双图模式', d2.referenceMode === 'first_last', d2)
check('过渡镜桥接上 → 尾帧参数 = 后一镜首帧 URL', d2.lastFrameUrl === 'f3.jpg', d2)
check('过渡镜桥接上 → 首帧参数 = 本镜首帧', d2.firstFrameUrl === 'f2.jpg', d2)
check('过渡镜桥接上 → bridged = true', d2.bridged === true, d2)

// 后一镜首帧还没生成 → 保持单图 + 说出缺哪一镜 (拿过渡镜 #2 举例, 它的后一镜是 #3)
const shotsNoTail = shots.map(s => (s.id === 3 ? { ...s, firstFrameImage: null } : s))
const r4 = resolveTransitionTailFrame(shotsNoTail, 2)
check('后一镜没首帧 → 不桥接', r4.bridged === false, r4)
check('后一镜没首帧 → 原因 = next-first-frame-missing', r4.missingReason === 'next-first-frame-missing', r4)
check('后一镜没首帧 → 说出缺的是哪一镜', r4.missingShotNumber === 3, r4)
const d4 = decideShotVideoFrames(shotsNoTail[1], shotsNoTail)
check('后一镜没首帧 → 保持单图模式 (不硬造尾帧)', d4.referenceMode === 'single', d4)
check('后一镜没首帧 → 未桥接说明里带镜号', String(d4.bridgeNote).includes('#3'), { note: d4.bridgeNote })
check('后一镜没首帧 → 没有任何尾帧参数', !d4.lastFrameUrl, d4)

// 过渡镜没有后一镜
const solo = [{ id: 9, storyboardNumber: 9, isTransition: true, firstFrameImage: 'f9.jpg' }]
const r9 = resolveTransitionTailFrame(solo, 9)
check('过渡镜没有后一镜 → 原因 = no-next-shot', r9.bridged === false && r9.missingReason === 'no-next-shot', r9)
const d9 = decideShotVideoFrames(solo[0], solo)
check('过渡镜没有后一镜 → 保持单图模式', d9.referenceMode === 'single', d9)

// ─────────────────────────────────────────────────────────────────────────────
group('D 非过渡镜零回归 (AC8 参考图判定与改动前逐字一致)')
const d1 = decideShotVideoFrames(shots[0], shots)
check('有首帧+尾帧 → first_last', d1.referenceMode === 'first_last' && d1.firstFrameUrl === 'f1.jpg' && d1.lastFrameUrl === 'l1.jpg', d1)
const onlyFirst = decideShotVideoFrames({ id: 7, storyboardNumber: 7, firstFrameImage: 'f7.jpg' }, [])
check('只有首帧 → single', onlyFirst.referenceMode === 'single' && onlyFirst.imageUrl === 'f7.jpg', onlyFirst)
const noFrame = decideShotVideoFrames({ id: 8, storyboardNumber: 8 }, [])
check('都没有 → none', noFrame.referenceMode === 'none', noFrame)
check('非过渡镜永远不会被判成 bridged', d1.bridged === false && onlyFirst.bridged === false && noFrame.bridged === false)
check('直接读 sqlite 时 is_transition=1 (integer) 也认得出是过渡镜',
  decideShotVideoFrames({ id: 2, storyboardNumber: 2, is_transition: 1 as any, firstFrameImage: 'f2.jpg' },
    [{ id: 2, storyboardNumber: 2, is_transition: 1 as any, firstFrameImage: 'f2.jpg' },
     { id: 3, storyboardNumber: 3, firstFrameImage: 'f3.jpg' }]).lastFrameUrl === 'f3.jpg')

// ─────────────────────────────────────────────────────────────────────────────
group('E 源码断言 (AC3 全站入口 / AC4 后端兜底 / AC11 实机可验)')
const page = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const gridTool = read('frontend/app/composables/useGridTool.ts')
const imagesRoute = read('backend/src/routes/images.ts')
const scheduler = read('backend/src/services/batch-video-scheduler.ts')

check('卡片: 尾帧格带过渡镜判定', page.includes(`v-if="frameMode === 'first_last' && showShotTailCell(sb)"`))
check('卡片: frame-meta 的尾帧标记也带过渡镜判定', page.includes(`v-if="frameMode === 'first_last' && showShotTailCell(sb)" style="display:flex`))
check('详情面板: 尾帧状态用 transitionTailDetailLabel', page.includes('transitionTailDetailLabel(selectedSb)'))
check('详情面板: 尾帧预览格显示桥接说明', page.includes('v-else-if="transitionTailDetailLabel(selectedSb)"'))
check('页面: 引入了 transition-tail-frame 纯函数', page.includes("from '~/utils/transition-tail-frame'"))
check('宫格: 过渡镜的帧类型选项过滤掉 last_frame', gridTool.includes("o.value !== 'last_frame'"))
check('宫格: 换成过渡镜时自动把 last_frame 纠正成 first_frame', gridTool.includes("next[index] = { ...next[index], frame_type: 'first_frame' }"))

const rejectIdx = imagesRoute.indexOf('transition-tail-frame-rejected')
const genIdx = imagesRoute.indexOf('const id = await generateImage({')
check('生图兜底: 存在『为过渡镜生成尾帧』的拒绝分支', rejectIdx > 0)
check('生图兜底: 拒绝发生在 generateImage 之前 (不调 provider / 不落库)', rejectIdx > 0 && genIdx > 0 && rejectIdx < genIdx)
check('生图兜底: 拒绝时返回可读原因', imagesRoute.includes('过渡镜的尾帧＝后一镜首帧 (自动桥接), 不单独生成'))

check('定时计划: 用 decideShotVideoFrames 决定参考图', scheduler.includes('decideShotVideoFrames(sb'))
check('定时计划: 桥接成功有日志', scheduler.includes('transition-tail-bridged'))
check('定时计划: 没桥接上有日志 (含缺哪一镜)', scheduler.includes('transition-tail-not-bridged'))
check('定时计划: 未桥接说明写进 per_shot_status', scheduler.includes('note: frameDecision.bridgeNote'))

console.log(`\n断言组 (msg-20261203-003 过渡镜尾帧三件): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
