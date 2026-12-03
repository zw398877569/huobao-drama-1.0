/**
 * ★ msg-20261203-003 (PM 派单 2026-12-03): 过渡镜的【尾帧】口径 —— 判定 + 文案 (纯函数, 可离线断言)。
 *
 * 事实 (ep31 生产库 25 镜实测): 过渡镜的【尾帧】= 后一镜的首帧 (同一 episode 内下一镜) →
 *   它从不被单独生成、也不被单独存储 → 视频生成时桥接复用后一镜首帧, 接缝 100% 连续。
 *   所以: ① 卡片上不该给过渡镜留一个空的尾帧格; ② 详情面板不该说它『待生成』;
 *        ③ 全站任何入口都不该能为过渡镜单独生成尾帧 (后端有兜底拒绝)。
 *
 * ★ 本文件只放【判定 + 文案】, 不碰任何生成逻辑 (前端单镜生成视频的尾帧解析逻辑一个字都不动)。
 *
 * 判定口径与 utils/transition.ts 完全一致 (is_transition / isTransition 两种字段名都兼容)。
 */
import { isTransitionShot } from './transition'

/** 过渡镜尾帧的固定说明文案 (详情面板 / 卡片上显示这一句, 不再写『待生成』) */
export const TRANSITION_TAIL_LABEL = '尾帧＝后一镜首帧 (自动桥接)'

/**
 * 『上一镜尾帧』的指代口径 —— 【同场景上一镜 (已跳过过渡镜)】。
 *
 * ★ 为什么必须写清: 接力图的来源是【同场景里上一个非过渡镜】的尾帧 (找上一镜时按设计跳过过渡镜)
 *   → 报出来的镜号常常不是数字相邻那镜 (例: 生成 #3 时报 #1, 中间的 #2 是过渡镜被跳过了)
 *   → 只写『上一镜 #N 的尾帧』会被读成『相邻那镜的尾帧』→ 用户以为系统在要过渡镜的尾帧。
 */
export const RELAY_TAIL_SCOPE = '同场景上一镜 (已跳过过渡镜)'

/** 该镜是不是过渡镜 (薄封装, 便于本文件内的其它函数统一调用) */
export function isTransitionTailShot(shot: any): boolean {
  return isTransitionShot(shot)
}

/** 卡片上要不要展示那个【空的尾帧格】—— 过渡镜不展示 (只展示首帧一张) */
export function showShotTailCell(shot: any): boolean {
  return !isTransitionShot(shot)
}

/**
 * 详情面板里尾帧那一格的说明文案:
 *   过渡镜 → 『尾帧＝后一镜首帧 (自动桥接)』(不是『待生成』, 也没有生成入口)
 *   非过渡镜 → null (走原来的『已生成 / 待生成』, 一个字都不改)
 */
export function transitionTailDetailLabel(shot: any): string | null {
  return isTransitionShot(shot) ? TRANSITION_TAIL_LABEL : null
}

/** 接力图来源的指代 (含镜号) —— 例: 『同场景上一镜 #3 (已跳过过渡镜)』 */
export function relayTailOwner(prevShotNumber: number | null | undefined): string {
  return `同场景上一镜 #${prevShotNumber ?? '?'} (已跳过过渡镜)`
}

/** 单张点击: 上一镜尾帧正在生成 → 等待提示 */
export function relayTailWaitingCopy(prevShotNumber: number | null | undefined): string {
  return `正在等待${relayTailOwner(prevShotNumber)}的尾帧, 以保证镜头衔接...`
}

/** 单张点击: 上一镜尾帧等完还没好 → 降级提示 */
export function relayTailNotReadyCopy(prevShotNumber: number | null | undefined): string {
  return `${relayTailOwner(prevShotNumber)}的尾帧还没生成好, 本镜无法接力`
}

/** 单张点击: 上一镜尾帧根本没生成 → 立即降级 + 建议 */
export function relayTailMissingCopy(prevShotNumber: number | null | undefined): string {
  return `${relayTailOwner(prevShotNumber)}还没有尾帧, 本镜无法接力 —— 建议先生成它的尾帧, 再生成本镜首帧`
}

/** 批量依赖判定不通过时的原因 (写进失败明细) */
export function relayTailDependencyReason(prevShotNumber: number | null | undefined): string {
  return `${relayTailOwner(prevShotNumber)} 的尾帧不存在`
}

/** 批量失败明细里的通用说明 (不写镜号, 但也不能用会被读成相邻镜号的裸表述) */
export function relayTailBatchDependencyHint(): string {
  return `${RELAY_TAIL_SCOPE}的尾帧没生成, 要先补那一镜`
}
