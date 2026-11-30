/**
 * ★ msg-20261130-006 T2: step2 局部重试耗尽时的错误消息 —— 纯函数 (可离线断言)
 *
 * 【为什么要有】
 *   msg-20261130-003 交付的时长闸门阶梯 (局部轮 → 带相邻镜) 里有一条失败分支:
 *   【模型多返回了一镜】(局部轮返回的镜数比目标镜多, 多出来的那镜不合并进整集,
 *   因为镜数必须跟剧本一致 → 插进去会把后面的镜号顶乱)。
 *   ★ 这个分支失败时, 改动前的报错走的是【统一模板】:
 *       [拆解] 有 0 个镜的台词装不进单镜上限 (15s), 局部重试 2 轮仍不合规:
 *     —— 数字是 0 (超时长集合与装不下集合都为空), 冒号后【没有任何明细】,
 *     用户和 DEV 看不出究竟发生了什么 (QA 单 qa-20261130-003)。
 *
 * ★ 本单只改【这个分支】的措辞与明细 (PM msg-20261130-006 T2):
 *   ① 其它分支 (超时长 / 台词装不下 / 整包重试) 的文案与镜数【一字不变】→ buildStep2DurationGateMessage
 *      逐字照搬改动前的模板, 并用离线断言的 golden string 锁死。
 *   ② 新分支要说清真实原因: 多返回了几镜 / 没并进整集 / 涉及哪些镜号 / 台词多少字 / 至少要多少秒。
 *   ③ 重试次数上限、局部范围计算、合并逻辑 —— 本模块一个字都不碰 (纯函数, 只拼字符串)。
 */

import { computeDialogueFloor, countDialogueChars } from '../constants/shot-type-baseline.js'

/** 模型多出来的那一镜 (或多几镜) 的详情 */
export interface Step2ExtraShotDetail {
  /** 镜号 (模型返回的 shot_number) */
  shotNumber?: number
  /** 台词有效字数 (与其它分支同一口径: countDialogueChars) */
  chars: number
  /** 这句台词至少需要多少秒 (floor: ceil(字数/4.5)+1) */
  floor: number
}

/**
 * ★ 找出【模型多返回的那几镜】。
 *   判据: 本轮返回的 shot_details 里, 镜号【不在】本轮目标镜集合里的那些 = 多出来的。
 *   ★ 兜底: 模型把镜号写错/重复时按位置取尾部 N 个 —— 保证明细条数 == 多出来的镜数 (AC11/AC14)。
 */
export function pickStep2ExtraShots(input: {
  /** 本轮 LLM 返回的 shot_details (原样) */
  returned: Array<{ shot_number?: number | null; dialogue?: string | null }>
  /** 本轮的目标镜号 (scope.targetShotNumbers) */
  targetShotNumbers: number[]
  /** 多出来的镜数 (= 返回数 - 目标数) */
  extraCount: number
}): Step2ExtraShotDetail[] {
  const count = Math.max(0, Math.floor(Number(input.extraCount) || 0))
  if (!count) return []
  const targets = new Set((input.targetShotNumbers || []).map((n) => Number(n)))
  const returned = Array.isArray(input.returned) ? input.returned : []
  // ① 镜号不在目标集合里的 = 多出来的那几镜
  let extras = returned.filter((d) => !targets.has(Number(d?.shot_number)))
  // ② 数量对不上 (镜号写错/重复) → 按位置取尾部 N 个, 保证明细条数与真实多出来的镜数一致
  if (extras.length !== count) {
    extras = returned.slice(Math.max(0, returned.length - count))
  }
  return extras.slice(0, count).map((d) => {
    const chars = countDialogueChars(d?.dialogue)
    const shotNumber = Number(d?.shot_number)
    return {
      shotNumber: Number.isFinite(shotNumber) ? shotNumber : undefined,
      chars,
      floor: computeDialogueFloor(chars),
    }
  })
}

/** 明细文案 (与其它分支同一口径: 镜号 + 台词字数 + 至少需要多少秒) */
export function formatStep2ExtraShotsDetail(
  extras: Step2ExtraShotDetail[],
  maxDuration: number,
): string {
  if (!extras || !extras.length) return '模型多返回的镜没有台词明细'
  return extras
    .map((e) => `镜#${e.shotNumber ?? '?'}: 台词 ${e.chars} 字, 至少要 ${e.floor}s (单镜上限 ${maxDuration}s)`)
    .join('; ')
}

/**
 * ★ 其它分支的报错文案 —— ★ 逐字照搬改动前的模板 (AC12: 一字不变)。
 *   改动前 (storyboard-planner-service.ts 内联拼接):
 *     `[拆解] 有 ${overflows.length} 个镜的台词装不进单镜上限 (${VIDEO_MAX_DURATION}s), ${reason}: ${overflowDetail || detail}`
 *     + ` (若剧本这一行本身太长 (>${Math.round((VIDEO_MAX_DURATION - 1) * CHINESE_SPEECH_RATE)} 字), 需要改剧本或把它拆成两行)`
 */
export function buildStep2DurationGateMessage(input: {
  /** 装不下的镜数 (= 改动前的 overflows.length) */
  overflowCount: number
  /** 单镜上限 (VIDEO_MAX_DURATION) */
  maxDuration: number
  /** 停止原因 (decideStep2DurationRound 的 reason / '局部重试 N 轮仍不合规') */
  reason: string
  /** 明细 (改动前的 overflowDetail || detail) */
  detail: string
  /** 『剧本这一行太长』的提示门槛 (改动前的 Math.round((VIDEO_MAX_DURATION-1) * CHINESE_SPEECH_RATE)) */
  tooLongCharsLimit: number
}): string {
  return `[拆解] 有 ${input.overflowCount} 个镜的台词装不进单镜上限 (${input.maxDuration}s), ${input.reason}: ${input.detail}`
    + ` (若剧本这一行本身太长 (>${input.tooLongCharsLimit} 字), 需要改剧本或把它拆成两行)`
}

/**
 * ★ 时长闸门失败时的【最终错误消息】—— 分支选择也放在这里 (可离线断言)。
 *   ① overflowCount > 0 → 其它分支 (超时长 / 台词装不下) → 文案与镜数【一字不变】(AC12)
 *   ② overflowCount == 0 且 extraShotCount > 0 → 【模型多返回了一镜】→ 说清真实原因 (AC10/AC11)
 *   ③ 其余 (两个都没有) → 走 ① 的模板 (老行为, 不改)
 */
export function buildStep2DurationGateError(input: {
  /** 装不下的镜数 (改动前的 overflows.length) */
  overflowCount: number
  /** 多出来的镜数 (= 返回数 - 目标数; 0 = 不是这个分支) */
  extraShotCount: number
  /** 其它分支的明细 (改动前的 overflowDetail || detail) */
  detail: string
  /** 多出来的那几镜的明细 (pickStep2ExtraShots 算出来的) */
  extras: Step2ExtraShotDetail[]
  /** 单镜上限 (VIDEO_MAX_DURATION) */
  maxDuration: number
  /** 停止原因 */
  reason: string
  /** 『剧本这一行太长』的提示门槛 */
  tooLongCharsLimit: number
}): string {
  if (input.overflowCount === 0 && input.extraShotCount > 0) {
    return buildStep2ExtraShotsDurationGateMessage({
      extraShotCount: input.extraShotCount,
      extras: input.extras,
      maxDuration: input.maxDuration,
      reason: input.reason,
      tooLongCharsLimit: input.tooLongCharsLimit,
    })
  }
  return buildStep2DurationGateMessage({
    overflowCount: input.overflowCount,
    maxDuration: input.maxDuration,
    reason: input.reason,
    detail: input.detail,
    tooLongCharsLimit: input.tooLongCharsLimit,
  })
}

/**
 * ★ 【模型多返回了一镜】这个分支的报错文案 (新增) —— 说清真实原因:
 *   多返回了几镜 / 没并进整集 / 涉及哪些镜号 / 台词多少字 / 至少要多少秒。
 */
export function buildStep2ExtraShotsDurationGateMessage(input: {
  /** 多出来的镜数 (= 改动前报 0 的那个数字) */
  extraShotCount: number
  /** 多出来的那几镜的明细 */
  extras: Step2ExtraShotDetail[]
  /** 单镜上限 (VIDEO_MAX_DURATION) */
  maxDuration: number
  /** 停止原因 */
  reason: string
  /** 『剧本这一行太长』的提示门槛 */
  tooLongCharsLimit: number
}): string {
  const detail = formatStep2ExtraShotsDetail(input.extras, input.maxDuration)
  return `[拆解] 有 ${input.extraShotCount} 个镜没并进整集 (模型多返回了 ${input.extraShotCount} 镜, 镜数必须与剧本一致), ${input.reason}: ${detail}`
    + ` (若剧本这一行本身太长 (>${input.tooLongCharsLimit} 字), 需要改剧本或把它拆成两行)`
}
