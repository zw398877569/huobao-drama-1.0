/**
 * ★ msg-20261130-006 T1: 视频生成定时计划的【分辨率档位】—— 纯函数 (零 import, 可离线断言)
 *
 * 【为什么要有】
 *   视频生成页面早就有【分辨率】下拉 (档位来源 = 后端 adapter 的 RESOLUTION_PROFILES),
 *   但定时计划这条链路没有 → 计划跑出来的视频永远用工作流的默认档。
 *   本单把同一套档位接到定时计划上: 建计划时选 → 落库 → 执行时透传给视频生成。
 *
 * ★ 口径 (PM msg-20261130-006 AC1~AC8):
 *   ① 档位值是【纯档位】('768p') —— 显示文案 ('768p(只支持竖屏)') 只出现在下拉里, 不许进提交值/落库值。
 *   ② 空值 = 【不传该参数】→ 视频生成行为与改动前逐字一致 (存量计划该字段为空 → 零影响)。
 *   ③ 只允许形如 '480p' / '1088p' 的档位字面量; 带说明文字的 ('768p(只支持竖屏)') 一律拒绝。
 */

/** 档位字面量: '480p' / '768p' / '960p' / '1080p' / '1088p' / '1440p' */
export const SCHEDULE_RESOLUTION_PATTERN = /^\d{3,4}p$/

export interface ScheduleResolutionResolution {
  /** 落库值 (null = 空 = 用该工作流的默认档位) */
  value: string | null
  /** 传给视频生成的参数 —— 【空值时这个键不存在】→ 调用方不传该参数 (行为与改动前一致) */
  param?: string
  /** 校验失败原因 (有值 = 非法) */
  error?: string
}

/**
 * 解析定时计划提交的分辨率。
 * @param raw 请求体里的 resolution (可能是 undefined / null / '' / '768p' / 乱七八糟的字符串)
 */
export function resolveScheduleResolution(raw: unknown): ScheduleResolutionResolution {
  if (raw === null || raw === undefined) return { value: null }
  if (typeof raw !== 'string') return { value: null, error: 'resolution 必须是字符串' }
  const trimmed = raw.trim()
  // ★ 空 = 不传该参数 (存量计划 / 用户不选) —— 不传就是【沿用工作流默认档】
  if (!trimmed) return { value: null }
  if (!SCHEDULE_RESOLUTION_PATTERN.test(trimmed)) {
    return {
      value: null,
      error: `resolution 非法: ${trimmed} (只接受形如 '768p' 的纯档位; 显示文案不许提交)`,
    }
  }
  return { value: trimmed, param: trimmed }
}
