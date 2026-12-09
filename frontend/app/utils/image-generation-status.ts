/**
 * ★ msg-20261207-027: 生图记录状态判定 (纯函数, 无副作用 ⇒ 可离线断言)
 *
 * 背景: 上游内容审核拒绝时, 后端会:
 *   ① 用【软化后的提示词】自动重试 1 次 (上限写死, 防扣费放大);
 *   ② 仍被拒 ⇒ image_generations.status = 'moderation_blocked' (+ scenes/storyboards 同步这个状态值),
 *      error_msg 写明确提示 —— 不是一句泛泛的『生成失败』。
 *
 * 前端要做的: 把 'moderation_blocked' 当成【失败终态】(退出轮询), 并给出明确文案。
 * ★ 视频/配音链路【不用】这个文件 —— 那是另一套状态。
 */

/** 内容审核拦下的状态值 (与后端 utils/image-moderation-soften.ts 逐字一致) */
export const MODERATION_BLOCKED_STATUS = 'moderation_blocked'

/** 内容审核拦下时的明确提示 (与后端 MODERATION_BLOCKED_MESSAGE 逐字一致) */
export const MODERATION_BLOCKED_MESSAGE =
  '触发内容审核，需人工调整（已自动软化重试 1 次仍未通过）—— 请改写提示词里的敏感描述或换一个画风/素材后重试'

/** 这个状态是不是『被内容审核拦下』 */
export function isModerationBlockedStatus(status?: string | null): boolean {
  return String(status || '').trim() === MODERATION_BLOCKED_STATUS
}

/**
 * 生图的【失败终态】判定。
 * ★ 'failed' 与 'moderation_blocked' 都是终态 —— 两者都要退出轮询。
 */
export function isImageGenerationFailedStatus(status?: string | null): boolean {
  const s = String(status || '').trim()
  return s === 'failed' || s === MODERATION_BLOCKED_STATUS
}

/**
 * 生图失败时给用户看的文案。
 * @param record 生图记录 (image_generations 行, 或 scenes/storyboards 这种镜像行)
 * @param fallback 没有错误文案时的兜底
 */
export function imageGenerationErrorMessage(record: any, fallback = '图片生成失败'): string {
  const raw = record?.error_msg || record?.errorMsg
  // ★ msg-20261208-037 AC4: 被内容审核拒时, 后端把【本次送模型的完整 prompt】写进了 error_msg
  //   ⇒ 这里直接透出 (用户不用再人肉翻 flow-log 就能看到是哪一句踩了雷)。
  //   没有 error_msg 时仍回落到固定文案 (与后端 MODERATION_BLOCKED_MESSAGE 逐字一致)。
  if (isModerationBlockedStatus(record?.status)) {
    return (raw && String(raw).trim()) || MODERATION_BLOCKED_MESSAGE
  }
  return (raw && String(raw).trim()) || fallback
}
