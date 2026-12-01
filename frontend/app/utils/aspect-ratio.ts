/**
 * ★ msg-20261201-002: 画幅 → CSS aspect-ratio 纯函数 (预览容器跟随剧集画幅)
 *
 * ★ 背景: 预览容器以前写死 aspect-ratio: 16/9 → 竖屏剧集(9:16)的视频塞进去
 *   上下被裁 (人物看不到头和脚); 横屏剧集正常, 所以之前没暴露。
 *   本单口径 (用户 2026-12-01 拍板): 【容器比例跟随剧集画幅】(方案 A),
 *   不是只把 video 改成 contain 蒙混过去。
 *
 * ★ 本文件零 import (纯函数) → 可离线断言 (scripts/assert/assert-aspect-ratio.ts)。
 */

/** 兜底画幅: 与改动前硬编码的 16/9 一致 (认不出画幅时按横屏兜底) */
export const DEFAULT_ASPECT_RATIO = '16:9'

export interface ParsedAspectRatio {
  /** 宽 (数值, 例如 9) */
  w: number
  /** 高 (数值, 例如 16) */
  h: number
  /** CSS aspect-ratio 值 (不带空格, 形如 '16/9' / '9/16') */
  css: string
  /** 高 > 宽 = 竖屏 */
  portrait: boolean
}

/**
 * 解析 '9:16' / '16:9' / '4:3' / '1:1' 这类画幅字符串。
 * ★ 认不出 (空 / null / 'adaptive' / 非法格式) → 返回 null (调用方按 16/9 兜底)。
 */
export function parseAspectRatio(value?: string | null): ParsedAspectRatio | null {
  if (typeof value !== 'string') return null
  const raw = value.trim()
  if (!raw) return null
  const m = /^(\d+(?:\.\d+)?)\s*[:x×/]\s*(\d+(?:\.\d+)?)$/.exec(raw)
  if (!m) return null
  const w = Number(m[1])
  const h = Number(m[2])
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return null
  return { w, h, css: `${w}/${h}`, portrait: h > w }
}

/**
 * 画幅 → CSS aspect-ratio 值。
 * ★ 9:16 → '9/16' / 16:9 → '16/9' / 空或认不出 → '16/9' (兜底, 与改动前一致)
 */
export function aspectRatioCss(value?: string | null): string {
  return parseAspectRatio(value)?.css ?? `${DEFAULT_ASPECT_RATIO.replace(':', '/')}`
}

/**
 * 是否竖屏 (高 > 宽)。
 * ★ 认不出 → false (按横屏处理 → 老样式一个字不动)
 */
export function isPortraitAspectRatio(value?: string | null): boolean {
  return parseAspectRatio(value)?.portrait ?? false
}
