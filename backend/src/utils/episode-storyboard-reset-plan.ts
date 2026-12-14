/**
 * ★ msg-20261214-002 —— 【重跑整集清旧分镜】的【作用域计算】纯函数 (零 import / 零 I/O / 零 DB)
 *
 * 【为什么单独拆一个文件】
 *   清理动作本身要连库(在事务里跑), 但『该清哪些分镜』这件事是纯计算 ——
 *   把它拆成纯函数 ⇒ ① 可被离线断言脚本直接 import (不碰生产库、不烧 token);
 *   ② 『只清该集、绝不碰别的集』这条口径 (AC2) 有唯一事实源, 前后端/断言都读同一份。
 *
 * 【口径】(AC2): 清理范围严格限定在【该集 episode_id】⇒ 同 drama 的其它集、其它 drama 一律不受影响。
 */

export interface EpisodeStoryboardResetPlan {
  episodeId: number
  /** 要删的分镜 id (严格属于该集) */
  storyboardIds: number[]
  /** 不该动的分镜 id (其它集) —— 断言用: 清理绝不能碰它们 */
  foreignStoryboardIds: number[]
}

/**
 * ★ 纯函数: 算出该集要清的分镜 id。
 * @param episodeId 本次重跑的目标集
 * @param storyboards 该 drama 现有的分镜行 (至少含 id 与 episodeId)
 */
export function planEpisodeStoryboardReset(input: {
  episodeId: number
  storyboards: Array<{ id: number; episodeId: number }>
}): EpisodeStoryboardResetPlan {
  const own: number[] = []
  const foreign: number[] = []
  for (const sb of input.storyboards || []) {
    if (!sb) continue
    if (sb.episodeId === input.episodeId) own.push(sb.id)
    else foreign.push(sb.id)
  }
  return { episodeId: input.episodeId, storyboardIds: own, foreignStoryboardIds: foreign }
}
