/**
 * ★ 单 msg-20261201-010 (PM 2026-12-01): 拼接导出支持【勾选分镜】—— 纯逻辑模块。
 *
 * 【为什么要它】
 *   以前拼接只能整集: 本集还有镜没合成 → 直接 400 (Only composed storyboards can be merged (13/49 ready))
 *   → 用户想先看已完成片段的成片效果时完全被挡住。
 *   现在: 用户勾选这次要拼哪几镜 → 只拼这几镜; 勾到还没合成的镜 → 拼接前先把它合成掉。
 *
 * 【为什么是纯函数】(零 import)
 *   这套判定全是"哪几个镜能选 / 选完之后顺序与镜缝怎么重映射"的规则 → 纯函数最好断言。
 *   ★ 拼接顺序永远按【镜号升序】(用户勾选的先后顺序不参与) —— 这里是唯一的排序真源。
 */

export interface MergeCandidate {
  /** storyboard.id */
  id: number
  /** 在本集分镜列表里的位置 (0 起, 按镜号升序) —— 镜缝重映射按它算 */
  listIndex: number
  /** 镜号 (展示用) */
  storyboardNumber: number
  /** 视频生成产物 (有 = 可以合成) */
  videoUrl?: string | null
  /** 合成产物 (有 = 直接能拼) */
  composedVideoUrl?: string | null
  /** 镜长 (秒, 展示用) */
  duration?: number | null
}

export type MergeSelectionMode = 'all' | 'explicit'

export interface MergeSelection {
  mode: MergeSelectionMode
  /** 参与这次拼接的镜 (按镜号升序) */
  selected: MergeCandidate[]
  /** 已有合成片 → 直接拼 */
  ready: MergeCandidate[]
  /** 有视频但还没合成 → 拼接前先合成 */
  needsCompose: MergeCandidate[]
}

export type MergeSelectionResult =
  | { ok: true; selection: MergeSelection }
  | { ok: false; error: string }

/**
 * 这个分镜能不能被勾选。
 *   有合成片 → 能 (直接拼)
 *   有视频没合成 → 能 (拼接时先合成)
 *   连视频都没有 → 不能 (用户原话: 『未生成视频的分镜不能选择』)
 */
export function isMergeSelectable(c: MergeCandidate): boolean {
  return !!(c.composedVideoUrl || c.videoUrl)
}

/**
 * 解析这次拼接要拼哪几镜。
 *   storyboardIds == null → 整集模式 (mode='all') —— 与改动前逐字一致的老路径
 *   storyboardIds 是数组  → 勾选模式 (mode='explicit')
 *     · 空数组 → 报错 (不许产出空片)
 *     · 不属于本集的 id → 报错
 *     · 重复 id → 去重
 *     · 顺序 → 一律按镜号升序 (用户勾选先后不参与)
 */
export function resolveMergeSelection(
  all: MergeCandidate[],
  storyboardIds?: number[] | null,
): MergeSelectionResult {
  const ordered = (all || []).slice().sort((a, b) => a.listIndex - b.listIndex)

  if (storyboardIds == null) {
    // 整集模式: 老行为 —— 一个都不少, 少的那些由调用方按老口径报错
    const selected = ordered
    const ready = selected.filter(c => !!c.composedVideoUrl)
    const needsCompose = selected.filter(c => !c.composedVideoUrl && !!c.videoUrl)
    return { ok: true, selection: { mode: 'all', selected, ready, needsCompose } }
  }

  if (!Array.isArray(storyboardIds)) {
    return { ok: false, error: 'storyboardIds 格式不对 (需要是一个数组)' }
  }
  if (storyboardIds.length === 0) {
    return { ok: false, error: '至少选择一个分镜才能拼接' }
  }

  const wanted = new Set<number>()
  for (const raw of storyboardIds) {
    const id = Number(raw)
    if (!Number.isInteger(id)) {
      return { ok: false, error: `storyboardIds 里有不是整数的值: ${JSON.stringify(raw)}` }
    }
    wanted.add(id)
  }

  const byId = new Map(ordered.map(c => [c.id, c]))
  const missing = [...wanted].filter(id => !byId.has(id))
  if (missing.length) {
    return { ok: false, error: `分镜 ${missing.join('、')} 不属于本集` }
  }

  const selected = ordered.filter(c => wanted.has(c.id))

  // ★ 单 010 AC3: 没视频的分镜【不许进这次拼接】—— 直接拒绝, 不当"跳过"处理。
  //   (前端已经把这些镜的勾选框禁掉了; 这里再兜一层, 保证接口层也不可能把它们送进来。
  //    之前的行为是: 混进来 → 合成阶段必然失败 → 被记成"合成失败 (未返回错误信息)" → 静默少一个镜)
  const notSelectable = selected.filter(c => !isMergeSelectable(c))
  if (notSelectable.length) {
    const nums = notSelectable.map(c => `#${c.storyboardNumber}`).join('、')
    return {
      ok: false,
      error: `分镜 ${nums} 没有视频, 不能参与拼接 (没视频就没法合成)`,
    }
  }

  const ready = selected.filter(c => !!c.composedVideoUrl)
  const needsCompose = selected.filter(c => !c.composedVideoUrl && !!c.videoUrl)
  return { ok: true, selection: { mode: 'explicit', selected, ready, needsCompose } }
}

/**
 * 镜缝重映射 —— 勾选模式下, 新链里的镜缝要用【原配置里标给前一个镜的那个转场】。
 *
 * 【规则】(PM 拍定)
 *   原配置里标给某镜的转场, 只有当它在选中集合里的【前一个镜也被选中】才生效。
 *   → 新链的第 j 个镜缝 (夹在 clip[j] 与 clip[j+1] 之间) 取【原列表里 clip[j] 后面那个镜缝】的设置。
 *   → 例: 勾了 #1 与 #3 (跳过 #2): 新链 1→3 这个镜缝用【原 #1 后面】的转场 (= 原 #1→#2 那个);
 *     而【原 #2 后面】的转场 (#2→#3) 不生效 (前一个镜没被选中)。
 *
 * @param gaps        原始镜缝配置 (index 在【链空间】: 开了片头时前端会 +1 偏移)
 * @param cardOffset  片头占位偏移 (开了片头 = 1, 否则 = 0)
 * @param clipListPositions 最终进片的每个镜在【原分镜列表】里的位置 (0 起)
 */
export function remapGapsBySelection<T extends { index: number }>(
  gaps: T[] | null | undefined,
  opts: { cardOffset: number; clipListPositions: number[] },
): T[] {
  const out: T[] = []
  const positions = opts.clipListPositions || []
  if (positions.length < 2) return out

  // 原链空间 → 原分镜列表空间 (片头偏移减掉)
  const byOriginalIndex = new Map<number, T>()
  for (const g of gaps || []) {
    const orig = Number(g.index) - (opts.cardOffset || 0)
    if (Number.isFinite(orig)) byOriginalIndex.set(orig, g)
  }

  for (let j = 0; j < positions.length - 1; j++) {
    const origGap = positions[j]           // 原列表里 clip[j] 后面那个镜缝
    const g = byOriginalIndex.get(origGap)
    if (!g) continue
    out.push({ ...g, index: j + (opts.cardOffset || 0) })
  }
  return out
}

/**
 * 这次拼接是不是【部分拼接】(选中的镜数 < 本集镜数)。
 *   部分拼接 → 不许覆盖整集成片字段 (episodes.videoUrl 代表整集成片)。
 */
export function isPartialMerge(selectedCount: number, episodeTotal: number): boolean {
  return selectedCount < episodeTotal
}
