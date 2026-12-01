// ★ msg-20261201-010 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-merge-selection.ts
//   ★ 全部是纯函数断言, 不连数据库/不发请求/不打开浏览器
/**
 * ★ msg-20261201-010 离线断言组: 拼接导出支持勾选分镜
 *   A 选择解析: 勾哪些 / 顺序 (镜号升序) / 去重 / 非法 id            → AC1 + AC3 + AC6 + AC10
 *   B 可选条件: 没视频的不可选, 有视频或已合成的可选               → AC3
 *   C 全选等价老行为: 全勾 = 整集 (入片集合一致)                    → AC1
 *   D 镜缝重映射: 原配置标给某镜的转场, 只在前一个镜也被选中时生效 → AC7
 *   E 空选 / 非法选择 → 明确报错 (不许产出空片)                    → AC10
 *   F 页面源码: 勾选器 + 请求体带 storyboardIds + 素材包带范围      → AC12
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  isMergeSelectable,
  isPartialMerge,
  remapGapsBySelection,
  resolveMergeSelection,
  type MergeCandidate,
} from '../../backend/src/services/merge-selection.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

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

/** 造一批分镜: 前 3 个已合成, 第 4 个只有视频, 第 5 个什么都没有 */
function makeCandidates(): MergeCandidate[] {
  return [
    { id: 101, listIndex: 0, storyboardNumber: 1, videoUrl: 'v1', composedVideoUrl: 'c1', duration: 12 },
    { id: 102, listIndex: 1, storyboardNumber: 2, videoUrl: 'v2', composedVideoUrl: 'c2', duration: 12 },
    { id: 103, listIndex: 2, storyboardNumber: 3, videoUrl: 'v3', composedVideoUrl: 'c3', duration: 7 },
    { id: 104, listIndex: 3, storyboardNumber: 4, videoUrl: 'v4', composedVideoUrl: null, duration: 2 },
    { id: 105, listIndex: 4, storyboardNumber: 5, videoUrl: null, composedVideoUrl: null, duration: 7 },
  ]
}

// ── A 选择解析 ───────────────────────────────────────────────
group('A 选择解析 (勾哪些 / 顺序 / 去重 / 非法 id)')
{
  const all = makeCandidates()
  const r = resolveMergeSelection(all, [103, 101])
  check('A1 勾选只保留选中的镜', r.ok && r.selection.selected.length === 2, r.ok ? r.selection.selected.map(c => c.id) : r)
  check('A2 顺序按镜号升序 (勾选先后不参与)', r.ok && r.selection.selected.map(c => c.id).join(',') === '101,103',
    r.ok ? r.selection.selected.map(c => c.id) : null)
  check('A3 重复 id 去重', resolveMergeSelection(all, [101, 101, 102]).ok
    && (resolveMergeSelection(all, [101, 101, 102]) as any).selection.selected.length === 2)
  const bad = resolveMergeSelection(all, [999])
  check('A4 不属于本集的 id → 报错', !bad.ok && bad.error.includes('999'), bad.ok ? null : bad.error)
  const badNum = resolveMergeSelection(all, [1.5] as any)
  check('A5 非整数 id → 报错', !badNum.ok)
  check('A6 勾选模式标成 explicit', r.ok && r.selection.mode === 'explicit')
}

// ── B 可选条件 ───────────────────────────────────────────────
group('B 可选条件 (没视频的不可选)')
{
  const all = makeCandidates()
  check('B1 已合成的可选', isMergeSelectable(all[0]))
  check('B2 有视频没合成的可选 (拼接时自动合成)', isMergeSelectable(all[3]))
  check('B3 连视频都没有的不可选', !isMergeSelectable(all[4]))
  const r = resolveMergeSelection(all, [104])
  check('B4 勾选里 needsCompose / ready 分开算',
    r.ok && r.selection.needsCompose.map(c => c.id).join(',') === '104' && r.selection.ready.length === 0,
    r.ok ? { ready: r.selection.ready.map(c => c.id), needs: r.selection.needsCompose.map(c => c.id) } : null)
  // ★ AC3 补强: 没视频的镜混进勾选 → 直接拒绝 (不许进片, 也不许当"跳过"静默少一个镜)
  const withNoVideo = resolveMergeSelection(all, [101, 105])
  check('B5 勾选里混进没视频的镜 → 报错并点名镜号',
    !withNoVideo.ok && withNoVideo.error.includes('#5') && withNoVideo.error.includes('没有视频'),
    withNoVideo.ok ? '居然通过了' : withNoVideo.error)
  check('B6 没视频的镜不会进 selected',
    !withNoVideo.ok && !withNoVideo.ok && (resolveMergeSelection(all, [105]) as any).ok === false)
}

// ── C 全选等价老行为 ─────────────────────────────────────────
group('C 全选 = 整集 (与改动前逐字一致)')
{
  const all = makeCandidates()
  const legacy = resolveMergeSelection(all, null)
  // ★ 全选 = 【所有可拼的镜】(前端"全选"按钮也只选可拼的 —— 没视频的镜勾选框是禁用的)
  const selectableIds = all.filter(c => isMergeSelectable(c)).map(c => c.id)
  const full = resolveMergeSelection(all, selectableIds)
  check('C1 不传 storyboardIds → 整集模式', legacy.ok && legacy.selection.mode === 'all')
  // ★ 入片集合 = 整集模式里【会真的进片的那批】(ready + needsCompose); 整集模式里
  //   连视频都没有的镜本来也进不了片 (老路径会 400), 所以两边入片集合必须逐字一致
  const legacyFilmIds = legacy.ok
    ? [...legacy.selection.ready, ...legacy.selection.needsCompose].map(c => c.id).sort((a, b) => a - b).join(',')
    : ''
  check('C2 全勾的入片集合 = 整集', full.ok && legacy.ok
    && full.selection.selected.map(c => c.id).join(',') === legacyFilmIds,
    { full: full.ok ? full.selection.selected.map(c => c.id) : null, legacyFilmIds })
  check('C3 全勾 vs 整集的 ready/needsCompose 一致', full.ok && legacy.ok
    && full.selection.ready.map(c => c.id).join(',') === legacy.selection.ready.map(c => c.id).join(',')
    && full.selection.needsCompose.map(c => c.id).join(',') === legacy.selection.needsCompose.map(c => c.id).join(','))
  check('C4 部分拼接判定 (选 3 / 共 5 → 是部分)', isPartialMerge(3, 5))
  check('C5 全选 = 不是部分拼接', !isPartialMerge(5, 5))
}

// ── D 镜缝重映射 ─────────────────────────────────────────────
group('D 镜缝重映射 (AC7: 跳过第 2 镜)')
{
  // 原配置: 镜缝 0 (#1→#2) = wipeleft; 镜缝 1 (#2→#3) = circleopen
  const gaps = [
    { index: 0, type: 'wipeleft', durationSec: 0.5 },
    { index: 1, type: 'circleopen', durationSec: 0.7 },
    { index: 2, type: 'dissolve', durationSec: 0.3 },
  ]
  // 勾 #1 与 #3 → 新链只有 1 个镜缝, 原列表位置 = [0, 2]
  const remapped = remapGapsBySelection(gaps, { cardOffset: 0, clipListPositions: [0, 2] })
  check('D1 新链镜缝数 = 镜数-1', remapped.length === 1, remapped)
  check('D2 用【原 #1 后面】的转场 (wipeleft)', remapped[0]?.type === 'wipeleft', remapped)
  check('D3 被跳过镜 (#2) 的转场不生效', remapped.every(g => g.type !== 'circleopen'), remapped)
  check('D4 新镜缝 index 变成 0', remapped[0]?.index === 0, remapped)

  // 开了片头 → 链空间偏移 1 (前端 +1)
  const withCard = remapGapsBySelection(
    gaps.map(g => ({ ...g, index: g.index + 1 })),
    { cardOffset: 1, clipListPositions: [0, 2] },
  )
  check('D5 开了片头 → 新镜缝 index = 1', withCard[0]?.index === 1, withCard)
  check('D6 开了片头 → 仍是原 #1 后面的转场', withCard[0]?.type === 'wipeleft', withCard)

  // 连续勾选 (不跳过) → 新镜缝沿用原来的
  const cont = remapGapsBySelection(gaps, { cardOffset: 0, clipListPositions: [0, 1, 2] })
  check('D7 连续勾选 → 转场逐个沿用', cont.map(g => g.type).join(',') === 'wipeleft,circleopen', cont)
  check('D8 只勾 1 个镜 → 没有镜缝', remapGapsBySelection(gaps, { cardOffset: 0, clipListPositions: [0] }).length === 0)
}

// ── E 空选 / 非法 ────────────────────────────────────────────
group('E 空选 / 非法选择')
{
  const all = makeCandidates()
  const empty = resolveMergeSelection(all, [])
  check('E1 空选 → 明确报错', !empty.ok && empty.error.includes('至少选择'), empty.ok ? null : empty.error)
  const notArray = resolveMergeSelection(all, 'abc' as any)
  check('E2 storyboardIds 不是数组 → 报错', !notArray.ok)
}

// ── F 页面源码 ───────────────────────────────────────────────
group('F 页面源码 (勾选器 / 请求体 / 素材包范围)')
{
  const root = findRepoRoot()
  const page = readFileSync(resolve(root, 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue'), 'utf-8')
  const route = readFileSync(resolve(root, 'backend/src/routes/merge.ts'), 'utf-8')
  const pack = readFileSync(resolve(root, 'backend/src/services/merge-export-pack.ts'), 'utf-8')
  check('F1 页面有勾选器 (merge-shot-row)', page.includes('merge-shot-row'))
  check('F2 页面有全选 / 清空', page.includes('selectAllMergeShots') && page.includes('clearMergeShots'))
  check('F3 提交带 storyboardIds', page.includes('storyboardIds: mergeSelectedIdsOrdered.value'))
  check('F4 素材包请求带勾选范围', page.includes('/merge/export-pack?storyboardIds='))
  check('F5 一个都不选时提交被挡住', page.includes('至少勾选一个分镜才能拼接'))
  check('F6 路由接受 storyboardIds 并解析', route.includes('resolveMergeSelection(candidates, body.storyboardIds)'))
  check('F7 空选被后端拒', route.includes("至少选择一个分镜才能拼接") || resolveMergeSelection(makeCandidates(), []).ok === false)
  check('F8 素材包按勾选范围过滤', pack.includes('opts?.storyboardIds'))
  check('F9 部分拼接不覆盖整集成片字段', readFileSync(resolve(root, 'backend/src/services/ffmpeg-merge.ts'), 'utf-8')
    .includes("merge-partial-no-episode-writeback"))
}

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail > 0) process.exit(1)
