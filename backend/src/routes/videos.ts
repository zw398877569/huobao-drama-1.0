import { Hono } from 'hono'
import { eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
// ★ Sprint 43: 分辨率档位表 (给前端分辨率下拉用; 事实来源是 adapter 的 RESOLUTION_PROFILES)
import { AutoDLComfyUIWorkflowAdapter } from '../services/adapters/autodl-comfyui-workflow.js'
import { success, created, badRequest } from '../utils/response.js'
// ★ Sprint 41 追加单 176: 同一镜头不能被排进两个未完成的定时计划 (否则到点会生成两次、扣两次钱)
import {
  findEpisodeShotConflicts, formatConflictMessage, getShotNumbers,
} from '../services/batch-schedule-guard.js'
import { generateVideo, recheckVideoTaskById } from '../services/video-generation.js'
import { parseConfigIdWithModel, getConfigById } from '../services/ai.js'
// Sprint 045 QA msg-20261016-068 Bug-B: body.drama_id 缺失时按 storyboard 链路反查
import { lookupDramaIdByStoryboard } from '../utils/drama-lookup.js'
import { logTaskError, logTaskPayload, logTaskStart, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'

/**
 * 规范化 scheduled_at 输入: 无 Z/时区后缀的 ISO 字符串当 Asia/Shanghai 本地时间, 转 UTC ISO 存 DB
 * 修 Bug D: 历史 plan 1 (2026-10-14T15:30:00 无 Z) 在前端 new Date() 解析为本地时区, 渲染跟实际 UTC 时间差 8 小时
 */
function normalizeScheduledAt(input: string): string {
  if (!input) return input
  // 已有 Z 或 +HH:MM 时区后缀, 已是 ISO 8601, 直接返回
  if (/[Zz]$|[+-]\d{2}:?\d{2}$/.test(input)) return input
  // 无后缀: 加 +08:00 当 Asia/Shanghai 本地时间 (保持本地时间语义, 不转 UTC, 让 cron 字段跟 timezone 字段匹配)
  return input + '+08:00'  // 后续 isoToCron6 regex 接受 +HH:MM 后缀
}
import { now } from '../utils/response.js'
import { registerPlan, unregisterPlan, sweepExpiredPlans } from '../services/batch-video-scheduler.js'
// ★ msg-20261130-006 T1: 计划级【分辨率档位】的校验 (纯函数, 空 = 不传该参数)
import { resolveScheduleResolution } from '../services/schedule-resolution.js'
// ★ [piweb] msg-20261222-001: 工作流目录（定时计划页下拉同步）
import { listWorkflowCatalog } from '../constants/workflow-catalog.js'

const app = new Hono()

// POST /videos — Generate video
app.post('/', async (c) => {
  const body = await c.req.json()
  if (!body.prompt) return badRequest(c, 'prompt is required')

  try {
    // 防御性：兼容 "<configId>:<modelName>" 复合格式（多模型选择器）；目前前端用纯数字 ID，但保留解析以防未来改
    const { configId: explicitConfigId, model: explicitModel } = parseConfigIdWithModel(body.config_id)
    // 优先级: 用户在视频模型弹窗显式选的 > episode 锁定的 video_config_id > getActiveConfig fallback
    // (前端 Phase 2 之后, 弹窗选择是用户当前明确的意图, 不应被 episode 旧锁定覆盖)
    let configId: number | undefined = explicitConfigId
    // 自由创作不读 episode 锁定的 videoConfigId — 用户在表单里挑哪个 config 就用哪个
    if (configId === undefined && body.source !== 'free' && body.storyboard_id) {
      const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, Number(body.storyboard_id))).all()
      if (sb) {
        const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, sb.episodeId)).all()
        if (ep?.videoConfigId != null) configId = ep.videoConfigId
      }
    }

    logTaskStart('VideoAPI', 'generate', {
      storyboardId: body.storyboard_id,
      dramaId: body.drama_id,
      source: body.source === 'free' ? 'free' : 'storyboard',
      referenceMode: body.reference_mode,
      duration: body.duration,
    })
    logTaskPayload('VideoAPI', 'request body', body)

    // ★ [piweb] msg-20261222-003 (P4): 参考模式降级留痕 ——
    //   前端在"本该走首尾帧但尾帧未就绪"或"静镜只给首帧"时会上报原因;
    //   这里落 flow-log 且写进 video_generations.fallback_reason（空才写, 不覆盖 adapter 记的真换工作流原因）
    const degradeReason = typeof body.reference_degrade_reason === 'string' ? body.reference_degrade_reason.trim() : ''
    if (degradeReason) {
      logTaskWarn('VideoAPI', 'reference-mode-degraded', {
        storyboardId: body.storyboard_id,
        dramaId: body.drama_id,
        referenceMode: body.reference_mode,
        reason: degradeReason,
        hint: degradeReason === 'missing_last_frame'
          ? '尾帧未就绪 ⇒ 本次只给首帧, 可能与前后镜不连贯 (可回查本行)'
          : '判为静镜 ⇒ 只给首帧(有意如此, 不是降级)',
      })
    }
    // 自由创作模式: source='free' 时不查 episode 锁定的 videoConfigId,
    // 避免误用正式分镜的配置; 同时 storyboardId/dramaId 保持 null 即可
    const source: 'storyboard' | 'free' = body.source === 'free' ? 'free' : 'storyboard'
    const traceId = (c as any).get('traceId') as string | undefined

    // Sprint 045 QA msg-20261016-068 Bug-B: 修前只用 body.drama_id, 前端手动重跑 / 部分入口
    //   没传该字段 → video_generations.dramaId 为 null (历史 10/80 条 null 的根因)。
    //   修后: body.drama_id 缺失时按 storyboardId → episode → drama 反查 (跟 Bug-A 同一 helper)。
    //   ⚠️ free 场景 storyboardId 恒 null, 反查必然返回 null —— 这是正确的:
    //      自由创作脱离剧集, 本来就没有 drama 归属 (不能加 notNull 约束, 会打死这个功能)。
    const effectiveStoryboardId = source === 'free' ? null : body.storyboard_id
    const resolvedDramaId = body.drama_id
      ?? lookupDramaIdByStoryboard(effectiveStoryboardId)
      ?? undefined
    if (source === 'storyboard' && resolvedDramaId == null) {
      logTaskWarn('VideoAPI', 'drama-id-lookup-failed', {
        storyboardId: body.storyboard_id,
        hint: 'body.drama_id 缺失且 storyboard 链路反查不到 drama, video_generations.dramaId 将为 null',
      })
    }

    const id = await generateVideo({
      storyboardId: effectiveStoryboardId,
      dramaId: resolvedDramaId,
      source,
      prompt: body.prompt,
      model: body.model || explicitModel,
      referenceMode: body.reference_mode,
      imageUrl: body.image_url,
      firstFrameUrl: body.first_frame_url,
      lastFrameUrl: body.last_frame_url,
      referenceImageUrls: body.reference_image_urls,
      duration: body.duration,
      aspectRatio: body.aspect_ratio,
      // ★ Sprint 43: 前端分辨率下拉选的档位 (如 '960p')
      resolution: body.resolution,
      // ★ Sprint 52 (PM msg-20261117-207): 是否注入角色形象图 (只对 minimax_h3_803 生效)
      //   缺省 = 开 (不传这个参数的其它入口行为不变); 传 false = 关 (请求体与改动前逐字一致)
      includeCharacterRefs: body.include_character_refs === false ? false : undefined,
      negativePrompt: body.negative_prompt,
      seed: body.seed,
      configId,
      traceId,
    })

    const [record] = db.select().from(schema.videoGenerations)
      .where(eq(schema.videoGenerations.id, id)).all()
    logTaskSuccess('VideoAPI', 'generate', { generationId: id, provider: record?.provider })
    return created(c, record)
  } catch (err: any) {
    logTaskError('VideoAPI', 'generate', { error: err.message })
    return badRequest(c, err.message)
  }
})

// ─── Batch Video Schedules (Sprint 10 PM msg-20261014-001) ────────────
// 一次性定时批量生成视频计划, 项目内 node-cron 调度 (D 任务启动集成)
// 工单 user_4_decisions_locked: D1 触发时间 UI 选 / D2 一次性 / D3 status enum + 失败手动重跑 / D4 单 episode
//
// ⚠️ 路由声明顺序必须在 app.get('/:id') 和 app.delete('/:id') 之前 (Bug C 治本)
// 修前 (Sprint 10 B commit 4ab8107): POST/GET/DELETE /batch-schedules 声明在 L124/L175/L192,
//   晚于 app.get('/:id') (L87). 当 GET /videos/batch-schedules 请求进来,
//   :id 通配段抢先把 'batch-schedules' 当 id 参数 → Number('batch-schedules') = NaN
//   → db.select().where(id === NaN).all() 永远查不到 → success(c, null)
//   → 前端 useApi req() 拿到的 data 是 {code:200, data:null, ...} → useBatchVideoSchedule 兜底 list=[]
//   → console 看到 data:null, 页面空 (4 条 plan 在 DB 但永远渲染不出来)
// 修后: batch-schedules 三个路由上移到 :id 之前, 字面段优先匹配, handler 真正跑

// POST /videos/batch-schedules — 创建计划 (注册 cron job)
app.post('/batch-schedules', async (c) => {
  const body = await c.req.json()
  if (!body.episode_id) return badRequest(c, 'episode_id is required')
  if (!body.scheduled_at) return badRequest(c, 'scheduled_at is required')
  if (!Array.isArray(body.shot_ids) || body.shot_ids.length === 0) return badRequest(c, 'shot_ids must be non-empty array')

  const episodeId = Number(body.episode_id)
  const videoConfigId = body.video_config_id ? Number(body.video_config_id) : null
  // ★ Sprint 49 (PM msg-20261116-200): 计划级指定【具体工作流】(如 minimax_h3_803) ——
  //   不指定 = 沿用该视频配置的默认工作流 (存量计划行为完全不变)。
  const videoModelRaw = typeof body.video_model === 'string' ? body.video_model.trim() : ''
  const videoModel = videoModelRaw || null
  // ★ Sprint 57 T1 (PM msg-20261123-225): 工作流【必填】——
  //   不指定就静默用「配置清单里的第一个」= minimax_h3_lightx2v_no_pic (无图模式) → 跑出来的不是用户要的效果还照样计费。
  //   → 创建时就明确拒绝, 计划里必须写死工作流。
  if (!videoModel) {
    return badRequest(c, '必须指定视频工作流 (video_model): 定时计划不允许使用默认工作流 —— 请选一个具体工作流 (如 minimax_h3_803)')
  }
  if (videoModel && !/^[A-Za-z0-9_.-]{1,64}$/.test(videoModel)) {
    return badRequest(c, `video_model 非法: ${videoModel}`)
  }
  // 工作流 id 只有 AutoDL ComfyUI 认 (别的 provider 不认识 minimax_h3_*)
  if (videoModel && videoConfigId != null) {
    const wfCfg = getConfigById(videoConfigId)
    if (wfCfg && wfCfg.provider !== 'autodl-comfyui') {
      return badRequest(c, `工作流 ${videoModel} 只适用于 AutoDL ComfyUI 视频配置, 当前配置 (id=${videoConfigId}) 的 provider 是 ${wfCfg.provider}`)
    }
  }
  // ★ msg-20261130-006 T1: 计划级【分辨率档位】(纯档位, 如 '768p') ——
  //   空 = 不传该参数 → 视频生成沿用该工作流的默认档 (存量计划行为逐字不变)。
  //   显示文案 ('768p(只支持竖屏)') 一律拒绝 —— 显示文案不许进提交值。
  const resolution = resolveScheduleResolution(body.resolution)
  if (resolution.error) return badRequest(c, resolution.error)

  const shotIds = body.shot_ids.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
  if (shotIds.length === 0) return badRequest(c, 'shot_ids contain no valid integer IDs')

  // ★ Sprint 41 追加单 176 (PM msg-20261113-176): 【后端防呆】——
  //   同一个镜头已经在别的【未完成计划 (pending/running)】里 → 拒绝, 不新建计划记录。
  //   前端置灰只是体验, 绕过前端直接调接口也一样会重复生成 + 重复扣费 → 这一层必须有。
  //   ★ done / failed / cancelled 的计划不算占用 (用户要能重跑失败的镜头)。
  const conflicts = findEpisodeShotConflicts(episodeId, shotIds)
  if (conflicts.length) {
    const msg = formatConflictMessage(conflicts, getShotNumbers(conflicts.map(c => c.shotId)))
    return badRequest(c, msg)
  }

  try {
    const createdAt = now()
    const insertResult = db.insert(schema.batchVideoSchedules).values({
      episodeId,
      scheduledAt: normalizeScheduledAt(String(body.scheduled_at)),
      status: 'pending',
      videoConfigId,
      videoModel,
      resolution: resolution.value,
      shotIds: JSON.stringify(shotIds),
      shotCount: shotIds.length,
      successCount: 0,
      failedCount: 0,
      createdAt,
    }).returning().all()

    const plan = insertResult[0]
    if (!plan) return badRequest(c, 'insert failed')

    // 注册 cron job (stub 现在返回 cronJobId, C 任务填充实际调度逻辑)
    const cronJobId = await registerPlan({
      id: plan.id,
      episodeId: plan.episodeId,
      scheduledAt: plan.scheduledAt,
      shotIds: plan.shotIds,
      videoConfigId: plan.videoConfigId,
      videoModel: plan.videoModel,
      resolution: plan.resolution,
    })
    db.update(schema.batchVideoSchedules)
      .set({ cronJobId })
      .where(eq(schema.batchVideoSchedules.id, plan.id))
      .run()
    plan.cronJobId = cronJobId

    logTaskSuccess('BatchVideoSchedule', 'create', { planId: plan.id, episodeId, shotCount: shotIds.length })
    return created(c, plan)
  } catch (err: any) {
    logTaskError('BatchVideoSchedule', 'create', { error: err.message, episodeId })
    return badRequest(c, err.message)
  }
})

/**
 * Sprint 11c (PM msg-20261016-003): 给 plan 列表补耗时字段
 *
 * 耗时数据源全部现成, 不改表结构:
 *   - 单镜耗时: video_generations.completed_at − created_at,
 *     关联路径 plan.per_shot_status[i].video_generation_id → video_generations.id
 *   - plan 总耗时: 所有成功 shot 里【最早 created_at】→【最晚 completed_at】的差值。
 *     不能用 batch_video_schedules.started_at → finished_at: triggerPlan 是异步派发
 *     就返回 (实测两者只差 1.0~1.3s), 真实生成在后台串行跑。
 *   - 无成功 shot → 两个字段都 null (前端显示 '—')。
 *
 * 性能: 一次性收集所有 plan 引用到的 video_generation_id 去重, IN (...) 批量查一次,
 *       不做 N+1 逐条查 (per_shot_status 最多几十项, 但保持干净)。
 */
function attachElapsedTime(rows: any[]): any[] {
  // 1. 解析所有 plan 的 per_shot_status, 收集 video_generation_id
  const parsedByPlan = new Map<number, Array<{ shot_id: number; status: string; video_generation_id?: number; error?: string; durationSecs?: number | null }>>()
  const allIds = new Set<number>()
  for (const row of rows) {
    let items: any[] = []
    if (row.perShotStatus) {
      try {
        const parsed = JSON.parse(row.perShotStatus)
        if (Array.isArray(parsed)) items = parsed
      } catch {
        // 老数据 JSON 损坏时按空处理, 不影响其他 plan
      }
    }
    parsedByPlan.set(row.id, items)
    for (const it of items) {
      const vgId = Number(it?.video_generation_id)
      if (Number.isInteger(vgId) && vgId > 0) allIds.add(vgId)
    }
  }

  // 2. 批量查 video_generations (一次 IN 查询, 不 N+1)
  const vgById = new Map<number, { createdAt: string; completedAt: string | null }>()
  if (allIds.size > 0) {
    const vgRows = db.select({
      id: schema.videoGenerations.id,
      createdAt: schema.videoGenerations.createdAt,
      completedAt: schema.videoGenerations.completedAt,
    })
      .from(schema.videoGenerations)
      .where(inArray(schema.videoGenerations.id, [...allIds]))
      .all()
    for (const v of vgRows) vgById.set(v.id, { createdAt: v.createdAt, completedAt: v.completedAt })
  }

  // 3. 逐 plan 计算
  return rows.map((row) => {
    const items = parsedByPlan.get(row.id) || []
    let minCreatedMs: number | null = null
    let maxCompletedMs: number | null = null
    const perSecs: number[] = []

    const withDuration = items.map((it) => {
      const vgId = Number(it?.video_generation_id)
      const vg = vgId > 0 ? vgById.get(vgId) : undefined
      let durationSecs: number | null = null
      if (vg?.completedAt) {
        const cMs = Date.parse(vg.createdAt)
        const dMs = Date.parse(vg.completedAt)
        if (Number.isFinite(cMs) && Number.isFinite(dMs) && dMs > cMs) {
          durationSecs = Math.round((dMs - cMs) / 1000)
          perSecs.push(durationSecs)
          if (minCreatedMs === null || cMs < minCreatedMs) minCreatedMs = cMs
          if (maxCompletedMs === null || dMs > maxCompletedMs) maxCompletedMs = dMs
        }
      }
      // 失败 shot (无 video_generation_id 或未完成) → durationSecs 保持 null, 前端显示 '—'
      return { ...it, durationSecs }
    })

    const planDurationSecs = (minCreatedMs !== null && maxCompletedMs !== null && maxCompletedMs > minCreatedMs)
      ? Math.round((maxCompletedMs - minCreatedMs) / 1000)
      : null
    const avgDurationSecs = perSecs.length > 0
      ? Math.round(perSecs.reduce((a, b) => a + b, 0) / perSecs.length)
      : null

    return {
      ...row,
      // perShotStatus 原样保留 (前端已有 parsePerShotStatus 解析逻辑), 后端另附一份结构化结果
      perShotElapsed: withDuration,
      planDurationSecs,
      avgDurationSecs,
    }
  })
}

// GET /videos/batch-schedules?episode_id=N — 列出某 episode 的所有计划
app.get('/batch-schedules', async (c) => {
  const episodeId = c.req.query('episode_id')
  // Sprint 10 v2 Task C (PM msg-20261014-002): lazy sweep 过期 pending plan
  //   scheduledAt < now 的 pending plan mark cancelled (避免永远 pending)
  sweepExpiredPlans()
  try {
    let rows: any[] = db.select().from(schema.batchVideoSchedules).all() ?? []
    if (episodeId) rows = rows.filter(r => r.episodeId === Number(episodeId))
    rows.sort((a, b) => (b.scheduledAt || '').localeCompare(a.scheduledAt || ''))

    // Sprint 11c (PM msg-20261016-003): 补耗时字段
    //   plan 总耗时不能用 batch_video_schedules.started_at → finished_at ——
    //   实测只差 1.0~1.3s, 因为 triggerPlan 是异步派发就返回, 真实生成在后台跑。
    //   改用 video_generations 跨 shot 求: 最早 created_at → 最晚 completed_at。
    //   per_shot_status[i].video_generation_id 关联 video_generations.id 算单镜耗时。
    //   失败 shot 没有 video_generation_id, 单镜耗时为 null (不编造)。
    const enriched = attachElapsedTime(rows)
    return success(c, enriched)
  } catch (err: any) {
    // Bug C 防御: 抛错时也返回 200 with 空 array, 前端能正常显示 '没有计划' 不再 stuck
    logTaskError('BatchVideoSchedule', 'list-throw', { error: err?.message || String(err), stack: err?.stack?.slice(0, 500) })
    return success(c, [])
  }
})

/**
 * ★ [piweb] msg-20261222-001: PUT /videos/batch-schedules/:id —— 编辑【未触发】的定时计划。
 *
 * 【为什么】用户建完计划后想改时间/改镜头/换工作流, 以前只能取消再新建（还会丢历史）。
 * 【口径】
 *   · 只能改 status='pending' 的计划（running/done/failed/cancelled 一律拒绝, 免得改到正在跑的）
 *   · 校验与 POST 完全一致: 工作流必填 + 名字合法 + provider 匹配 + 分辨率档位合法 + 镜头不与他人冲突
 *   · 冲突检查要排除【自己】, 否则自己的镜头永远判成冲突
 *   · 改完重新注册 cron job（先 unregister 旧的, 避免同一计划被触发两次）
 */
app.put('/batch-schedules/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const [plan] = db.select().from(schema.batchVideoSchedules)
    .where(eq(schema.batchVideoSchedules.id, id)).all()
  if (!plan) return badRequest(c, `batch-schedule ${id} not found`)
  if (plan.status !== 'pending') {
    return badRequest(c, `只能编辑还没触发的计划 (当前状态 '${plan.status}') —— 已经跑过/取消的计划请新建一条`)
  }

  if (!body.scheduled_at) return badRequest(c, 'scheduled_at is required')
  if (!Array.isArray(body.shot_ids) || body.shot_ids.length === 0) return badRequest(c, 'shot_ids must be non-empty array')

  const episodeId = Number(body.episode_id || plan.episodeId)
  if (episodeId !== Number(plan.episodeId)) {
    return badRequest(c, '不能把计划改到别的剧集 (episode 不能变)')
  }
  const videoConfigId = body.video_config_id ? Number(body.video_config_id) : null
  const videoModelRaw = typeof body.video_model === 'string' ? body.video_model.trim() : ''
  const videoModel = videoModelRaw || null
  if (!videoModel) {
    return badRequest(c, '必须指定视频工作流 (video_model): 定时计划不允许使用默认工作流 —— 请选一个具体工作流 (如 minimax_h3_803)')
  }
  if (!/^[A-Za-z0-9_.-]{1,64}$/.test(videoModel)) {
    return badRequest(c, `video_model 非法: ${videoModel}`)
  }
  if (videoConfigId != null) {
    const wfCfg = getConfigById(videoConfigId)
    if (wfCfg && wfCfg.provider !== 'autodl-comfyui') {
      return badRequest(c, `工作流 ${videoModel} 只适用于 AutoDL ComfyUI 视频配置, 当前配置 (id=${videoConfigId}) 的 provider 是 ${wfCfg.provider}`)
    }
  }
  const resolution = resolveScheduleResolution(body.resolution)
  if (resolution.error) return badRequest(c, resolution.error)

  const shotIds = body.shot_ids.map((n: unknown) => Number(n)).filter((n: number) => Number.isInteger(n) && n > 0)
  if (shotIds.length === 0) return badRequest(c, 'shot_ids contain no valid integer IDs')

  // ★ 冲突检查排除自己
  const conflicts = findEpisodeShotConflicts(episodeId, shotIds, { excludePlanId: id })
  if (conflicts.length) {
    const msg = formatConflictMessage(conflicts, getShotNumbers(conflicts.map(c => c.shotId)))
    return badRequest(c, msg)
  }

  try {
    const scheduledAt = normalizeScheduledAt(String(body.scheduled_at))
    // 先卸旧 cron, 再写库, 最后注册新的 —— 顺序保证不会出现"同一计划两个 job"
    if (plan.cronJobId) await unregisterPlan(plan.cronJobId)

    db.update(schema.batchVideoSchedules)
      .set({
        scheduledAt,
        shotIds: JSON.stringify(shotIds),
        shotCount: shotIds.length,
        videoConfigId,
        videoModel,
        resolution: resolution.value,
        cronJobId: null,
      })
      .where(eq(schema.batchVideoSchedules.id, id))
      .run()

    const cronJobId = await registerPlan({
      id,
      episodeId,
      scheduledAt,
      shotIds: JSON.stringify(shotIds),
      videoConfigId,
      videoModel,
      resolution: resolution.value,
    })
    db.update(schema.batchVideoSchedules)
      .set({ cronJobId })
      .where(eq(schema.batchVideoSchedules.id, id))
      .run()

    const [updated] = db.select().from(schema.batchVideoSchedules)
      .where(eq(schema.batchVideoSchedules.id, id)).all()
    logTaskSuccess('BatchVideoSchedule', 'update', {
      planId: id, episodeId, shotCount: shotIds.length, videoModel, resolution: resolution.value,
      previous: { scheduledAt: plan.scheduledAt, shotCount: plan.shotCount, videoModel: plan.videoModel, resolution: plan.resolution },
    })
    return success(c, updated)
  } catch (err: any) {
    logTaskError('BatchVideoSchedule', 'update', { planId: id, error: err.message })
    return badRequest(c, err.message)
  }
})

// DELETE /videos/batch-schedules/:id — 取消 pending 计划 (unregister cron job, status -> cancelled)
app.delete('/batch-schedules/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [plan] = db.select().from(schema.batchVideoSchedules)
    .where(eq(schema.batchVideoSchedules.id, id)).all()
  if (!plan) return badRequest(c, `batch-schedule ${id} not found`)
  if (plan.status !== 'pending') return badRequest(c, `cannot cancel plan in status '${plan.status}' (only pending can cancel)`)

  if (plan.cronJobId) await unregisterPlan(plan.cronJobId)
  db.update(schema.batchVideoSchedules)
    .set({ status: 'cancelled', finishedAt: now() })
    .where(eq(schema.batchVideoSchedules.id, id))
    .run()

  logTaskSuccess('BatchVideoSchedule', 'cancel', { planId: id })
  return success(c)
})

// GET /videos/:id
/**
 * GET /videos/autodl-comfyui/resolutions —— 各工作流支持的【分辨率档位】+ 默认档
 *   ★ 给前端「分辨率」下拉用: 选完工作流就把该工作流的档位加载进下拉
 *   ★ 事实来源是后端 adapter 的 RESOLUTION_PROFILES → 前端不会跟后端漂移
 *   ★ 字面段路由必须排在 '/:id' 通配段之前 (否则会被 :id 抢先 match)
 */
app.get('/autodl-comfyui/resolutions', async (c) => {
  return success(c, { workflows: AutoDLComfyUIWorkflowAdapter.listResolutionTiers() })
})

/**
 * ★ [piweb] msg-20261222-001: AutoDL 工作流【目录】—— 定时计划页下拉用这个，不再只看配置 model 清单。
 *   事实源 = WORKFLOW_DURATION_LIMITS（知识库档案同步生成），所以平台新增工作流后跑同步脚本就能出现在这里。
 *   ★ 标签由前端 getModelLabel 渲染（后端不硬写中文名，避免两处漂移）。
 */
app.get('/autodl-comfyui/workflows', async (c) => {
  return success(c, { workflows: listWorkflowCatalog() })
})

/**
 * ★ msg-20261211-001: 手动『重新查状态』——
 *   查一次 provider 侧的任务状态并落库 (completed ⇒ 落 video_url + completed_at + 写回 storyboard)。
 * ★ 只查状态, 绝不重新生成、绝不扣费 (AC5)。
 */
app.post('/:id/recheck', async (c) => {
  const id = Number(c.req.param('id'))
  if (!Number.isFinite(id)) return badRequest(c, 'invalid video id')
  try {
    const result = await recheckVideoTaskById(id)
    return success(c, result)
  } catch (err: any) {
    logTaskError('VideoTask', 'recheck-fail', { id, error: err?.message || String(err) })
    return badRequest(c, err?.message || '重新查状态失败')
  }
})

app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [row] = db.select().from(schema.videoGenerations)
    .where(eq(schema.videoGenerations.id, id)).all()
  return success(c, row || null)
})

// GET /videos — List by storyboard_id / drama_id / source
app.get('/', async (c) => {
  const storyboardId = c.req.query('storyboard_id')
  const dramaId = c.req.query('drama_id')
  // source 过滤: ?source=free 取自由创作记录; ?source=storyboard 取正式分镜; 不传返回所有
  const source = c.req.query('source')

  let rows = db.select().from(schema.videoGenerations).all()

  if (storyboardId) rows = rows.filter(r => r.storyboardId === Number(storyboardId))
  if (dramaId) rows = rows.filter(r => r.dramaId === Number(dramaId))
  if (source === 'free' || source === 'storyboard') {
    rows = rows.filter(r => (r.source || 'storyboard') === source)
  }

  return success(c, rows)
})

// DELETE /videos/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  db.delete(schema.videoGenerations).where(eq(schema.videoGenerations.id, id)).run()
  return success(c)
})

export default app
