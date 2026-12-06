/**
 * ★ msg-20261206-022: 剧集制作页【角色形象 / 场景图片 / 道具图片】三个『批量生成』入口的
 *   重复点按守卫 (纯函数 · 零 import · 可离线断言)。
 *
 * 【为什么要有】
 *   用户在『批量生成中』再点一次同一页的批量按钮 → 同一批资产被提交两遍 →
 *   后端对每个 id 都新建一条生成任务 (image_generations 加一行 processing, 无在途去重)
 *   → 同一张图付两次钱, 先完成的那份白花。
 *   实锤: 生产库 2026-12-06 drama 31 的 character_id 85/86/87 各有两条生成记录 (相隔 5~14 秒)。
 *
 * 【口径 (PM msg-20261206-022 定死)】
 *   · 互斥粒度 = 【同类】: 角色 / 场景 / 道具 三类各一份状态, 互不锁死 (不同资产, 允许并发)。
 *   · 批次进行中 → 拒绝启动 (按钮置灰 + 提示『批量生成已在进行中』)。
 *   · 批次结束 (成功或失败) → 立刻放行, 可再次发起; 不能永久锁死。
 *   · 本模块只管【前端按钮层】; 服务端『在途任务去重』是另一件事 (防直接调接口 / 多标签页), 不在本单范围。
 *
 * 【为什么状态是字符串而不是 boolean】
 *   AC 要求离线可判三档: 运行中 → 拒绝 / 未运行 → 放行 / 已到终态(成功或失败) → 放行。
 *   终态分成功与失败是为了让状态可读; ★ 对『锁』而言两者等价 (都放行)。
 */

export type BatchImageKind = 'character' | 'scene' | 'prop'

/** 批次状态: idle = 没跑过 / running = 在跑(锁住) / succeeded · failed = 终态(放行) */
export type BatchImageState = 'idle' | 'running' | 'succeeded' | 'failed'

/** 三类各一份状态 */
export type BatchImageStates = Record<BatchImageKind, BatchImageState>

export const BATCH_IMAGE_KINDS: BatchImageKind[] = ['character', 'scene', 'prop']

/** 初始状态 (三类都 idle) */
export function initialBatchImageStates(): BatchImageStates {
  return { character: 'idle', scene: 'idle', prop: 'idle' }
}

/**
 * 判定【当前能不能启动这一类批量】。
 * ★ 只看【这一类自己的状态】⇒ 三类天然互不误锁 (AC4)。
 */
export function canStartBatchImage(states: BatchImageStates, kind: BatchImageKind): boolean {
  return (states?.[kind] ?? 'idle') !== 'running'
}

/** 按钮文案: 运行中显示『批量生成中…』, 其余一律『批量生成』 */
export function batchImageButtonLabel(state: BatchImageState): string {
  return state === 'running' ? '批量生成中…' : '批量生成'
}

/** 被拦截时的提示文案 (与本页镜头首尾帧批量的既有口径一致) */
export function batchImageBlockedHint(): string {
  return '批量生成已在进行中'
}

/** 批次结束 → 终态 (成功 / 失败都解锁) */
export function batchImageTerminalState(result: 'succeeded' | 'failed'): BatchImageState {
  return result === 'succeeded' ? 'succeeded' : 'failed'
}

/** 不可变地改某一类的状态 (只动自己那一格 ⇒ 别的类不受影响) */
export function setBatchImageState(
  states: BatchImageStates,
  kind: BatchImageKind,
  state: BatchImageState,
): BatchImageStates {
  return { ...states, [kind]: state }
}
