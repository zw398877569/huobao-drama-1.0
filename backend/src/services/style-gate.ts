/**
 * ★ msg-20261207-026: 拆解前置门 —— 【查库侧】(路由调用)
 *
 * 背景: 画风 = 剧集级字段 dramas.style。选画风原本放在【建剧集时】, 但用户实际是
 * 【剧本定完、准备拆解】时才知道该选什么画风 ⇒ 生产里已经出现「没选画风就开拆」的剧集,
 * 拆解产物每个镜头都带上写实兜底 token, 用户后面还得用「按画风重刷提示词」再洗一遍。
 *
 * ★ 门禁只拦【启动拆解】这一个动作:
 *   - 拦: 拆解 / 重新拆解 / 分步拆解 / 重新分步拆解 / 增量拆镜 (storyboard_breaker 家族)
 *   - 不拦: 按画风重刷提示词 / 生图 / 配音 / 合成 / 镜头编辑 / 剧本 AI 改写 / 任何只读操作
 *   - 边界 (PM msg-20261207-026 B4): 已拆解完成的集, 画风事后被清空 ⇒ 不拦任何操作,
 *     只在页面提示「画风已清空, 建议重新拆解」
 *
 * ★ 纯判定在 backend/src/utils/style-gate.ts (零 import, 断言脚本可直接 import, 不碰 db)。
 */
import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'
import {
  decideStyleGate,
  isStyleUnselected,
  STYLE_GATE_CODE,
  STYLE_GATE_MESSAGE,
  STYLE_GATE_STATUS,
  type StyleGateDecision,
} from '../utils/style-gate.js'

export { decideStyleGate, isStyleUnselected, STYLE_GATE_CODE, STYLE_GATE_MESSAGE, STYLE_GATE_STATUS }
export type { StyleGateDecision }

/**
 * 这一集的真实画风 —— 以 episode → drama 的外键为准 (不信请求体里的 drama_id:
 * 脚本 / 定时任务可能传错, 门禁必须按「这一集所属剧集」的画风判定)。
 */
export function getEpisodeStyle(episodeId: number): { style: string | null; dramaId: number | null } {
  const rows = db.select({ style: schema.dramas.style, dramaId: schema.dramas.id })
    .from(schema.episodes)
    .innerJoin(schema.dramas, eq(schema.dramas.id, schema.episodes.dramaId))
    .where(eq(schema.episodes.id, episodeId))
    .all()
  const row = rows[0]
  return { style: row?.style ?? null, dramaId: row?.dramaId ?? null }
}

/** 这一集是否已经拆解过 (有镜头 = 已拆解) */
export function episodeHasStoryboards(episodeId: number): boolean {
  const rows = db.select({ id: schema.storyboards.id })
    .from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .limit(1)
    .all()
  return rows.length > 0
}

/** 启动拆解前的门禁本体: blocked=true 时路由直接 4xx */
export function checkSplitStyleGate(episodeId: number): StyleGateDecision & { style: string | null } {
  const { style } = getEpisodeStyle(episodeId)
  const decision = decideStyleGate(style, episodeHasStoryboards(episodeId))
  return { ...decision, style }
}
