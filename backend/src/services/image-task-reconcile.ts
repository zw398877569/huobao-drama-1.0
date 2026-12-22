/**
 * ★ [piweb] msg-20261221-014: 陈旧生图任务对账（僵尸 processing → failed）。
 *
 * 【为什么需要】(2026-12-22 实测)
 *   服务重启 / 请求被中断时，image_generations 里会留下 status='processing' 的行，
 *   它们【再也不会有人推进】→ 前端永远显示"生成中"（实测线上还有 2026-11-16 / 12-15 两条僵尸）。
 *   用户看到的"明明在生成中 / 项目说失败"这类错位，一半来自这种僵尸状态。
 *
 * 【口径】
 *   · 只动 status ∈ {processing, pending} 且【超过 30 分钟没更新】的行（正常出图 1-3 分钟）
 *   · 落 failed + 明确文案（可重试），绝不删数据
 *   · 惰性对账：GET /images 时顺带跑一次（无定时器 / 无额外进程）
 */
import { db, schema } from '../db/index.js'
import { and, eq, inArray, lt } from 'drizzle-orm'
import { now } from '../utils/response.js'

/** 生成超过这个时长还没更新 ⇒ 判定任务已死（正常出图 1~3 分钟） */
export const STALE_PROCESSING_MS = 30 * 60 * 1000

/** 给用户的文案（可重试，不是"生成失败"那种诱导重新扣费的措辞） */
export const STALE_PROCESSING_MESSAGE = '任务中断（服务重启/请求超时），可点重试继续；本条不一定已扣费'

/**
 * 纯函数: 这一行是不是"僵尸 processing"（可离线断言）。
 * @param row.status     行状态
 * @param row.updatedAt  最后更新时间（ISO 字符串或 Date）
 * @param nowMs          "现在"的毫秒时间戳（调用方传入, 便于断言）
 */
export function isStaleProcessing(
  row: { status?: string | null; updatedAt?: string | Date | null; createdAt?: string | Date | null },
  nowMs: number,
  maxAgeMs: number = STALE_PROCESSING_MS,
): boolean {
  const status = String(row?.status || '')
  if (status !== 'processing' && status !== 'pending') return false
  const raw = row?.updatedAt ?? row?.createdAt ?? null
  if (!raw) return false
  const ts = raw instanceof Date ? raw.getTime() : Date.parse(String(raw))
  if (!Number.isFinite(ts)) return false
  return nowMs - ts > maxAgeMs
}

/**
 * 惰性对账: 把超时的 processing/pending 行落成 failed。返回修好的条数。
 */
export function reconcileStaleImageTasks(opts?: {
  episodeId?: number | null
  dramaId?: number | null
  nowMs?: number
  maxAgeMs?: number
}): number {
  const nowMs = opts?.nowMs ?? Date.now()
  const maxAgeMs = opts?.maxAgeMs ?? STALE_PROCESSING_MS
  const cutoffIso = new Date(nowMs - maxAgeMs).toISOString()

  try {
    const conditions = [
      inArray(schema.imageGenerations.status, ['processing', 'pending']),
      lt(schema.imageGenerations.updatedAt, cutoffIso),
    ]
    if (opts?.dramaId != null) conditions.push(eq(schema.imageGenerations.dramaId, Number(opts.dramaId)))
    const rows = db.select().from(schema.imageGenerations).where(and(...conditions)).all()

    // episodeId 过滤要用 storyboard 反查（image_generations 只存 storyboardId）
    let episodeSbIds: Set<number> | null = null
    if (opts?.episodeId != null) {
      episodeSbIds = new Set(
        db.select({ id: schema.storyboards.id }).from(schema.storyboards)
          .where(eq(schema.storyboards.episodeId, Number(opts.episodeId))).all().map(r => r.id),
      )
    }

    const targets = rows.filter(r => {
      if (!isStaleProcessing(r as any, nowMs, maxAgeMs)) return false
      if (episodeSbIds && r.storyboardId != null && !episodeSbIds.has(r.storyboardId)) return false
      return true
    })
    if (!targets.length) return 0

    const stamp = now()
    for (const row of targets) {
      db.update(schema.imageGenerations)
        .set({ status: 'failed', errorMsg: STALE_PROCESSING_MESSAGE, updatedAt: stamp })
        .where(eq(schema.imageGenerations.id, row.id))
        .run()
    }
    return targets.length
  } catch {
    // 对账是"锦上添花"：绝不能因为对账失败影响正常的列表请求
    return 0
  }
}
