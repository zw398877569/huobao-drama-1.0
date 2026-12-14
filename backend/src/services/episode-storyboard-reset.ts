/**
 * ★ msg-20261214-002 —— 【重跑整集先清该集旧分镜】(replace_existing 语义)
 *
 * 【为什么需要它】(上游 v5.0.5 借鉴点: 分批保存时【第一批带 replace_existing: true 先清空该集旧分镜】,
 *   后续批次省略 ⇒ 追加保存)
 *   本仓 agent 落库路径的三个缺口:
 *     ① generate_shot_prompts 工具调用 runGenerateShotPrompts 时【没传 keepExisting】⇒ 默认 true
 *        ⇒ 旧镜保留 + 新镜追加 ⇒ 重跑整集后旧镜残留(带旧提示词/旧帧/旧视频混在新数据里);
 *     ② save_storyboards / generate_shot_prompts 的【删除与写入不在同一事务】⇒ 中途失败会留下
 *        『已清空但没写入』的空集;
 *     ③ 两条路径都只清 storyboard_characters, 【漏清 storyboard_props】⇒ 悬空道具关联行。
 *
 * 【本模块提供两件东西】
 *   ① planEpisodeStoryboardReset() —— 纯函数(零 I/O): 算出『该清哪些分镜 id』(严格限定 episode_id) ⇒ 供离线断言 (AC2/AC6)
 *   ② resetEpisodeStoryboards()    —— 在【调用方的事务】里清该集旧分镜 + 其角色/道具关联行 (AC1/AC2/AC4)
 *
 * 【边界】(AC4): 只清【分镜本身】与【分镜的关联行】(storyboard_characters / storyboard_props)。
 *   ★ 该集已生成的图片/帧/视频记录 (image_generations / video_generations 等)【不在清理范围】——
 *   它们是【生成资产与历史】, 与分镜行不是同一层实体; 清掉等于删用户已付费生成的资产与历史记录,
 *   且这些表与 storyboards 之间没有可安全级联的外键关系(无 FK cascade) ⇒ 本单不动, 策略与理由见回执。
 */

import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { planEpisodeStoryboardReset } from '../utils/episode-storyboard-reset-plan.js'

/** 最小 db 句柄 (drizzle 的事务对象也满足) */
export type StoryboardResetDb = {
  select: (...args: any[]) => any
  delete: (...args: any[]) => any
}

// ★ 作用域计算 = 纯函数模块 (可被离线断言直接 import, 不碰生产库)
export { planEpisodeStoryboardReset, type EpisodeStoryboardResetPlan } from '../utils/episode-storyboard-reset-plan.js'

/**
 * 在【调用方的事务】里清空该集旧分镜及其关联行。
 *   ★ 调用方必须把【清理 + 首批写入】放进同一个 db.transaction ⇒ 中途失败整体回滚 (AC3)。
 *   @returns 清掉的分镜数
 */
export function resetEpisodeStoryboards(tx: StoryboardResetDb, episodeId: number): number {
  const rows = tx.select({ id: schema.storyboards.id, episodeId: schema.storyboards.episodeId })
    .from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .all()
  const plan = planEpisodeStoryboardReset({
    episodeId,
    storyboards: rows.map((r: any) => ({ id: r.id, episodeId: r.episodeId })),
  })
  for (const id of plan.storyboardIds) {
    // ★ 角色关联行 (V4 schema 无 FK cascade ⇒ 手动清)
    tx.delete(schema.storyboardCharacters)
      .where(eq(schema.storyboardCharacters.storyboardId, id)).run()
    // ★ 道具关联行 (同 msg-20261205-016 口径: 否则重拆后残留悬空关联行)
    tx.delete(schema.storyboardProps)
      .where(eq(schema.storyboardProps.storyboardId, id)).run()
  }
  if (plan.storyboardIds.length) {
    tx.delete(schema.storyboards)
      .where(eq(schema.storyboards.episodeId, episodeId)).run()
  }
  return plan.storyboardIds.length
}
