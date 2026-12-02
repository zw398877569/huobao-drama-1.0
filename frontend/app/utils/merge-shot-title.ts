/**
 * ★ 单 qa-20261202-001: 拼接导出·拼接范围列表的【一行短标题】
 *
 * 【背景】
 *   拼接范围列表每行原来直接把 storyboards.description 整段铺出来 (几十~几百字)
 *   → 行高被撑成多行, 文字横向溢出卡片边界, 压住右侧『镜头概览』面板 (用户实机截图)。
 *   用户口径 (2026-12-02): 『剧集信息不用展示这么全的, 只展示大概的标题信息就行,
 *   反正已经有分镜号了』。
 *
 * 【口径】
 *   1. title 不是占位串 (『镜头#7』这类没有信息量的) → 直接当短标题
 *      (有些集的 title 本来就是真标题, 例: 『晨雾叫号』『机场往事』)
 *   2. title 是占位串 → 从 description 取【第一句】(再切到第一个冒号前) 当短标题
 *   3. 仍然超长 → 截断加省略号, 总长 ≤ maxLen (默认 24 → 远低于验收上限 40)
 *   4. 两个都没内容 → '—' (与改动前的兜底一致)
 *
 * ★ 本文件零 import (纯函数) → 可离线断言 (scripts/assert/assert-merge-shot-title.ts)。
 */

/** 短标题默认上限 (字符) —— 验收上限是 40, 这里留足余量, 保证一行能看完 */
export const MERGE_SHOT_TITLE_MAX = 24

/**
 * 占位标题判定: 『镜头#7』『分镜7』『镜 #7』『Shot 7』『#7』『第7镜』这类
 * (只有编号没有信息量 —— 而行里本来就有一列镜号, 重复展示没意义)
 */
export function isPlaceholderShotTitle(title?: string | null): boolean {
  const raw = (title ?? '').trim()
  if (!raw) return true
  return /^#\s*\d+$/.test(raw)
    || /^(?:镜头|分镜|镜|shot|scene)\s*#?\s*\d+$/i.test(raw)
    || /^第\s*\d+\s*[镜条]$/.test(raw)
}

/** 取描述的第一句 (切到句号/叹号/问号/分号/换行), 再切到第一个冒号前 */
function firstClause(desc: string): string {
  const sentence = desc.split(/[。！？；;!?\n]/)[0] ?? ''
  const beforeColon = sentence.split(/[：:]/)[0] ?? ''
  return (beforeColon || sentence).trim()
}

export interface MergeShotTitleSource {
  title?: string | null
  description?: string | null
}

/**
 * 拼接范围列表里每行显示的【一行短标题】。
 * ★ 永远不返回整段 description (AC2: ≤ 40 字符; 这里是 maxLen 默认 24)
 */
export function mergeShotShortTitle(
  sb: MergeShotTitleSource | null | undefined,
  maxLen: number = MERGE_SHOT_TITLE_MAX,
): string {
  const title = (sb?.title ?? '').trim()
  const desc = (sb?.description ?? '').trim()

  let base = ''
  if (title && !isPlaceholderShotTitle(title)) {
    // 有真标题 → 直接用
    base = title
  } else if (desc) {
    // 占位标题 → 从描述里取第一句
    base = firstClause(desc)
  }
  // else: 只有占位标题又没有描述 → 不显示 (行里已经有镜号)

  base = base.replace(/\s+/g, ' ').trim()
  if (!base) return '—'
  if (maxLen <= 0) return ''
  if (base.length > maxLen) {
    return maxLen === 1 ? base.slice(0, 1) : base.slice(0, maxLen - 1) + '…'
  }
  return base
}
