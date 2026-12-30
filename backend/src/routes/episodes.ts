import { Hono } from 'hono'
import { eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { DEFAULT_TEMPLATE_ID } from '../prompt-templates/index.js'
import { success, notFound, badRequest, now } from '../utils/response.js'
import { toSnakeCaseArray, toSnakeCase } from '../utils/transform.js'
// ★ Sprint 47 单 189 (PM msg-20261115-189): 已有剧集补齐本镜剧情目的
import { backfillEpisodeDramaticFunction } from '../services/dramatic-function-backfill.js'
import { logTaskProgress, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
// ★ msg-20261207-024 组 B/C: 重刷本集提示词 (零扣费) + 按剧本推荐画风 (只调文本模型, 只展示不写入)
import { refreshShotImagePrompt } from '../services/image-prompt-refresh.js'
import { episodeCharacterVisibility } from '../services/episode-character-visibility.js'
// ★ msg-20261219-001: 删集连带清素材 (软删语义不变, 只多清磁盘文件)
import { cleanupEpisodeAssets } from '../services/asset-cleanup-service.js'
import { recommendStylesForScript } from '../services/style-recommendation.js'
// ★ msg-20261216-001 (piweb 修改): 校验分镜模型名确实属于所选文本配置的模型清单
import { getConfigModelList } from '../services/ai.js'
// ★ [piweb] msg-20261221-006: 剧本格式化（不改原文，纯规则）—— 修「跳过 AI 改写 ⇒ 没有台词行 ⇒ 配音页 0 条」
import { formatScriptForRecognition } from '../services/script-formatter.js'

const app = new Hono()

// POST /episodes — Create a new episode
app.post('/', async (c) => {
  const body = await c.req.json()
  if (!body.drama_id) return badRequest(c, 'drama_id required')
  if (!body.image_config_id || !body.video_config_id || !body.audio_config_id) {
    return badRequest(c, 'image_config_id, video_config_id and audio_config_id are required')
  }
  const ts = now()

  // Get next episode number
  const existing = db.select().from(schema.episodes)
    .where(eq(schema.episodes.dramaId, body.drama_id))
    .orderBy(schema.episodes.episodeNumber).all()
  const nextNum = existing.length ? Math.max(...existing.map(e => e.episodeNumber)) + 1 : 1

  // Step 4.E: target_duration 可选 (UI 滑块), null 表示用 estimator 自动算
  const targetDuration = (typeof body.target_duration === 'number' && body.target_duration > 0)
    ? Math.round(body.target_duration) : null

  const res = db.insert(schema.episodes).values({
    dramaId: body.drama_id,
    episodeNumber: nextNum,
    title: body.title || `第${nextNum}集`,
    imageConfigId: body.image_config_id,
    videoConfigId: body.video_config_id,
    audioConfigId: body.audio_config_id,
    // ★ Sprint 25 (PM msg-20261027-112): 新建 episode 的 prompt 模板默认 H3。
    //   必须【显式写】—— 列是 TEXT NOT NULL DEFAULT 'general', 不写就落到数据库默认值,
    //   DEFAULT_TEMPLATE_ID 改了也白改 (老库的列默认值烤在 sqlite_master 里, 改不动)。
    promptTemplate: (body.prompt_template ? String(body.prompt_template).trim() : '') || DEFAULT_TEMPLATE_ID,
    // Step 4.E: schema 列由 Step 3.D 添加 (db/index.ts:41)
    ...(targetDuration != null ? { targetDuration } : {}),
    createdAt: ts,
    updatedAt: ts,
  }).run()

  const [ep] = db.select().from(schema.episodes)
    .where(eq(schema.episodes.id, Number(res.lastInsertRowid))).all()
  return success(c, {
    id: ep.id,
    episode_number: ep.episodeNumber,
    title: ep.title,
    image_config_id: ep.imageConfigId,
    video_config_id: ep.videoConfigId,
    audio_config_id: ep.audioConfigId,
    text_config_id: ep.textConfigId ?? null,  // Sprint 6 Task F — 分镜拆解模型选择持久化
    // ★ msg-20261216-001 (piweb 修改): 具体模型名 (null = 用该配置的 models[0])
    text_model: ep.textModel ?? null,
    // ★ msg-20260729-026: 本集锁定的音频模型（音色页模型下拉）
    audio_model: ep.audioModel ?? null,
    target_duration: ep.targetDuration,
  })
})

/**
 * ★ [piweb] msg-20261221-006 — 剧本格式化（不改原文）
 *
 * 用途：用户跳过「AI 改写」（怕 AI 顺句子）时，原始素材往往是小说式连续叙述（无「角色：台词」行）
 *   ⇒ 拆解拿不到台词 ⇒ 配音页 0 条。这个接口【纯规则】把叙述转成「动作行 + 角色：台词行」。
 *
 * body:
 *   source?: 'script_content' | 'content'   // 默认 script_content
 *   apply?: boolean                          // false/缺省 = 只预览；true = 写入 script_content
 *   script?: string                          // apply 时可选：用户在前端编辑后的最终文本（不传就用服务端生成的）
 *
 * 返回: { formatted, segments, stats, verify, applied }
 *   ★ verify.ok=false 时【拒绝写入】（格式化前后内容必须逐字一致，保证"不改内容"）
 */
app.post('/:id/format-script', async (c) => {
  const id = Number(c.req.param('id'))
  const ep = getActiveEpisode(id)
  if (!ep) return notFound(c, 'Episode not found')
  const body = await c.req.json().catch(() => ({} as any))
  const source = body?.source === 'content' ? 'content' : 'script_content'
  const raw = String((source === 'content' ? (ep as any).content : (ep as any).scriptContent) || '')
  if (!raw.trim()) return badRequest(c, `episodes.${source} 是空的，没有可格式化的内容`)

  const names = db.select({ name: schema.characters.name }).from(schema.characters)
    .where(eq(schema.characters.dramaId, (ep as any).dramaId)).all()
    .map(r => String((r as any).name || '')).filter(Boolean)

  const result = formatScriptForRecognition(raw, { characterNames: names })
  logTaskProgress('ScriptFormat', 'format-preview', {
    episodeId: id, source, rawChars: result.stats.rawChars,
    dialogueLines: result.stats.dialogueLines, pendingSpeakers: result.stats.pendingSpeakers,
    verifyOk: result.verify.ok,
    hint: '纯规则格式化（不调 LLM）: 逐字校验通过才允许写入',
  })

  if (!body?.apply) {
    return success(c, {
      formatted: result.formatted,
      segments: result.segments,
      stats: result.stats,
      verify: result.verify,
      applied: false,
    })
  }

  if (!result.verify.ok) {
    logTaskWarn('ScriptFormat', 'format-verify-failed', { episodeId: id, reason: result.verify.reason })
    return badRequest(c, `格式化校验未通过, 已拒绝写入: ${result.verify.reason || ''}`)
  }

  const finalText = typeof body?.script === 'string' && body.script.trim() ? String(body.script) : result.formatted
  const ts = now()
  const changed = finalText !== String((ep as any).scriptContent || '')
  db.update(schema.episodes)
    .set({ scriptContent: finalText, ...(changed ? { scriptUpdatedAt: ts } : {}), updatedAt: ts })
    .where(eq(schema.episodes.id, id))
    .run()
  logTaskSuccess('ScriptFormat', 'format-applied', {
    episodeId: id, source, dialogueLines: result.stats.dialogueLines,
    pendingLeft: finalText.split('\n').filter(l => l.trim().startsWith('待确认：')).length,
    edited: finalText !== result.formatted,
  })

  return success(c, {
    formatted: finalText,
    segments: result.segments,
    stats: result.stats,
    verify: result.verify,
    applied: true,
  })
})

// POST /episodes/estimate-target-duration — 智能估算目标时长 (Step 4.E)
//   body: { drama_id: number, episode_number?: number }
//   用途: UI 在创建集表单上点 "智能估算" 按钮时调用, 给一个建议值
//   策略 (heuristic, 新集没有 scenes/storyboards 不能跑完整 estimator):
//     - 基线 100s (AI 漫剧主流时长, B3 调研 P50)
//     - 加权: 现有 episode 已有 targetDuration → 取均值
//       现有 episode 没设置 → 用上面基线 (其决策被 estimator 给忽略)
//     - 边界: clamp 到 [60, 240] (UI 滑块范围)
//   真正完整版 (post估算): 调 lib/episode-duration-estimator.estimateTargetDuration(episodeId)
app.post('/estimate-target-duration', async (c) => {
  const body = await c.req.json().catch(() => ({} as any))
  const dramaId = Number(body.drama_id)
  if (!dramaId) return badRequest(c, 'drama_id required')

  // Step 4.E default baseline: 100s (跟 DEFAULT_EPISODE_TARGET_SECONDS 对齐)
  const BASELINE = 100
  const MIN_S = 60
  const MAX_S = 240

  // 取本 drama 已有 episode 的 targetDuration 平均值作为 prior
  const eps = db.select({ targetDuration: schema.episodes.targetDuration })
    .from(schema.episodes)
    .where(eq(schema.episodes.dramaId, dramaId))
    .all()
  const explicit = eps.map(e => e.targetDuration).filter((v): v is number => typeof v === 'number' && v > 0)
  const heuristic = explicit.length
    ? Math.round(explicit.reduce((a, b) => a + b, 0) / explicit.length)
    : BASELINE
  const clamped = Math.max(MIN_S, Math.min(MAX_S, heuristic))

  return success(c, {
    target_duration: clamped,
    source: explicit.length ? 'drama-average' : 'baseline',
    sample_count: explicit.length,
  })
})

// PUT /episodes/:id - Update episode fields
app.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  // ★ Sprint 26 Task B follow-up (可选边界 a): 已软删的集当不存在 —— 不允许再改名/改配置。
  const currentEp = getActiveEpisode(id)
  if (!currentEp) return notFound(c, 'Episode not found')
  const body = await c.req.json()

  // Step 4.E: target_duration 加入允许字段 (UI 编辑 episode 也可改)
  // ★ Claude: audio_config_id 加入允许字段 — 工作台"分配音色"面板加音频配置切换后,
  //   已建集也能切音频 provider (原来 audio_config_id 只在 POST /episodes 建集时定死, 没有入口改)。
  // ★ msg-20260729-026 + qa-20261230-001: 白名单漏 audio_model ⇒ 前端只传 {audio_model} 时
  //   updates 为空 ⇒ 400 'no valid fields'（音色页【音频模型】下拉选不中、刷新即丢）。
  //   ★ 白名单与落库分支必须同时有：下面 'audio_model' in updates 的处理才有对象可读。
  const allowed = ['content', 'script_content', 'title', 'description', 'status', 'target_duration', 'text_config_id', 'text_model', 'audio_config_id', 'audio_model']
  const updates: Record<string, any> = {}
  for (const key of allowed) {
    if (key in body) updates[key] = body[key]
  }
  if (Object.keys(updates).length === 0) return badRequest(c, 'no valid fields')

  // Map snake_case to camelCase for drizzle
  const drizzleUpdates: Record<string, any> = { updatedAt: now() }
  if ('content' in updates) drizzleUpdates.content = updates.content
  if ('script_content' in updates) {
    drizzleUpdates.scriptContent = updates.script_content
    // ★ 193 A: 剧本一改就记时间 → 前端拿它跟分镜创建时间比, 提示"剧本已改, 分镜还是旧的"
    // ★ 单 221 T2: 【内容真的变了】才记 —— 前端 saveScr() 会被【提取】等流程无条件调用一次
    //   (一个字没改也保存) → 无条件记时间会让"剧本已改"提示【必然误报】, 用户会白拆一遍分镜。
    if (String(updates.script_content ?? '') !== String(currentEp.scriptContent ?? '')) {
      drizzleUpdates.scriptUpdatedAt = now()
    }
  }
  if ('title' in updates) drizzleUpdates.title = updates.title
  if ('description' in updates) drizzleUpdates.description = updates.description
  if ('status' in updates) drizzleUpdates.status = updates.status
  // Step 4.E: target_duration 校验 + 写入, null 表示恢复自动估算
  if ('target_duration' in updates) {
    const v = updates.target_duration
    drizzleUpdates.targetDuration = (typeof v === 'number' && v > 0) ? Math.round(v) : null
  }
  // Sprint 6 Task F — 分镜拆解模型选择持久化 (D1 决策, 跟 image/video/audio config_id 一致)
  // null = 清除, 走 active text config fallback (Task B 'text-config-fallback' log)
  if ('text_config_id' in updates) {
    const v = updates.text_config_id
    drizzleUpdates.textConfigId = (typeof v === 'number' && v > 0) ? v : null
    // ★ msg-20261216-001 (piweb 修改): 只换配置没带模型名时, 旧 text_model 可能属于【别的配置】→ 清掉,
    //   否则会拿旧模型名钉死新配置 (发出去被拒)。换配置且模型名仍属于新清单 → 保留 (用户已在同一配置内切模型)。
    if (!('text_model' in updates)) {
      const prevModel = currentEp.textModel
      if (!drizzleUpdates.textConfigId) {
        drizzleUpdates.textModel = null
      } else if (prevModel) {
        const models = getConfigModelList(drizzleUpdates.textConfigId)
        if (models.length > 0 && !models.includes(prevModel)) drizzleUpdates.textModel = null
      }
    }
  }
  // ★ msg-20261216-001 (piweb 修改): 分镜模型的【具体模型名】与 text_config_id 成对落库。
  //   只存 configId 时, 多模型配置 (如百炼 qwen3.8-flash / qwen3.6-flash) 会退化成 models[0],
  //   用户在下拉里选的模型刷新后就没了。
  //   ★ 校验: 同一次请求里给了 configId + model 时, model 必须在那个配置的清单里
  //     (避免锁到一个发不出去的模型名, 到拆解时才报错)。存量行 model 不是 JSON 数组时清单为 [] → 跳过校验。
  if ('text_model' in updates) {
    const v = updates.text_model
    const model = (typeof v === 'string' && v.trim()) ? v.trim() : null
    const configId = 'text_config_id' in updates ? drizzleUpdates.textConfigId : currentEp.textConfigId
    if (model && configId) {
      const models = getConfigModelList(configId)
      if (models.length > 0 && !models.includes(model)) {
        return badRequest(c, `模型 ${model} 不属于文本配置 #${configId} 的模型清单 [${models.join(', ')}]`)
      }
    }
    drizzleUpdates.textModel = model
  }
  // ★ msg-20260729-026: 本集锁定的音频模型（episodes.audio_model）
  //   null = 未锁定 ⇒ 走原取用口径（全局默认 > 本集音频配置清单第一个 > 回落），不发生默认行为漂移
  //   ★ 校验: 模型必须属于【本集音频配置】的模型清单（防锁到发不出去的模型名）
  if ('audio_model' in updates) {
    const v = updates.audio_model
    const model = (typeof v === 'string' && v.trim()) ? v.trim() : null
    const configId = 'audio_config_id' in updates ? drizzleUpdates.audioConfigId : currentEp.audioConfigId
    if (model && configId) {
      const models = getConfigModelList(configId)
      if (models.length > 0 && !models.includes(model)) {
        return badRequest(c, `模型 ${model} 不属于音频配置 #${configId} 的模型清单 [${models.join(', ')}]`)
      }
    }
    drizzleUpdates.audioModel = model
  }
  // ★ Claude: 音频配置切换 — 校验 config 存在且是 audio 服务类型 (防锁到 image/video 配置 → 配音全炸)
  if ('audio_config_id' in updates) {
    const v = updates.audio_config_id
    if (v === null || (typeof v === 'number' && v > 0)) {
      if (v !== null) {
        const cfg = db.select().from(schema.aiServiceConfigs)
          .where(eq(schema.aiServiceConfigs.id, v)).all()[0]
        if (!cfg) return badRequest(c, `音频配置 #${v} 不存在, 请先在设置里创建`)
        if (cfg.serviceType !== 'audio') return badRequest(c, `配置 #${v} 是 ${cfg.serviceType} 服务, 不是音频配置`)
      }
      drizzleUpdates.audioConfigId = v
      // ★ msg-20260729-026: 换音频配置时，本集锁定的音频模型可能属于【旧配置】⇒ 清掉
      //   （否则会拿旧模型名钉死新配置 → 发出去被拒）
      if (!('audio_model' in updates)) {
        const prevModel = currentEp.audioModel
        if (!drizzleUpdates.audioConfigId) {
          drizzleUpdates.audioModel = null
        } else if (prevModel) {
          const models = getConfigModelList(drizzleUpdates.audioConfigId)
          if (models.length > 0 && !models.includes(prevModel)) drizzleUpdates.audioModel = null
        }
      }
    } else {
      return badRequest(c, 'audio_config_id 必须是正整数或 null')
    }
  }

  await db.update(schema.episodes).set(drizzleUpdates).where(eq(schema.episodes.id, id))
  return success(c)
})

/**
 * 同一 episode 下按 storyboard_number 去重 (保留 id 最大的那条)。
 *
 * 反复拆解/重新生成本镜头时, 数据库会残留重复 storyboard_number 记录
 * (GET /episodes/:episode_id/storyboards 原本就有这个去重, 见那里的注释)。
 * ★ Sprint 26 Task B follow-up (PM msg-20261027-123): stats 接口也必须用同一套去重 ——
 *   否则确认框里的分镜数会翻倍 (实测 ep4: 原始 84 行 → 实际 42 镜)。
 * 两处共用这个函数 → 口径永远一致。
 */
function dedupeStoryboards<T extends { id: number; storyboardNumber: number }>(rows: T[]): T[] {
  const dedupeMap = new Map<number, T>()
  for (const r of rows) {
    const cur = dedupeMap.get(r.storyboardNumber)
    if (!cur || r.id > cur.id) dedupeMap.set(r.storyboardNumber, r)
  }
  return Array.from(dedupeMap.values()).sort((a, b) => a.storyboardNumber - b.storyboardNumber)
}

/**
 * 取 episode —— 已软删的当【不存在】(Sprint 26 Task B, PM msg-20261027-121)
 *
 * ★ episodes 表本来就有 deleted_at 列 (schema + 用户的库里都有), 只是从来没启用过软删逻辑。
 *   这里开始启用它: 非空 = 已删除 → 所有按 episodeId 查的接口都要当它不存在。
 */
function getActiveEpisode(episodeId: number) {
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
  if (!ep || ep.deletedAt) return null
  return ep
}

// GET /episodes/:id/stats — 删除前的规模统计 (Sprint 26 Task B)
//   给前端的二次确认框用: 让用户知道删的是什么规模。
//   ⚠️ 走【预查】而不是 DELETE 的响应 —— 确认框在删除【之前】弹, DELETE 的返回已经晚了。
app.get('/:id/stats', async (c) => {
  const episodeId = Number(c.req.param('id'))
  const ep = getActiveEpisode(episodeId)
  if (!ep) return notFound(c, 'Episode not found')

  // ★ 先按 storyboard_number 去重 (跟 GET /episodes/:episode_id/storyboards 同一套口径)
  //   不去重的话, 反复拆解/重新生成残留的重复行会让分镜数翻倍 (实测 ep4: 84 行 → 实际 42 镜)。
  const sbs = dedupeStoryboards(
    db.select().from(schema.storyboards)
      .where(eq(schema.storyboards.episodeId, episodeId)).all()
  )
  // 图片数口径: 该集分镜里【已经产出图】的【镜】数 (首帧/尾帧任一非空)。
  //   不用 image_generations 的记录数 —— 那会把废弃的重新生成版本也算进去, 数字偏大。
  const imageCount = sbs.filter(s => !!(s.firstFrameImage || s.lastFrameImage)).length
  // ★ 视频数口径跟图片数【完全对称】: 同一份去重后的分镜列表里【已经产出视频】的镜数。
  //   原来用的是 video_generations 的【记录数】(ep17 = 4, 其中 storyboard 910 生成了两次
  //   —— id 195 @02:08 与 id 197 @03:19, 后者是重新生成) → 与图片数自相矛盾。
  //   现在跟图片数一样按【实际产出的镜】算 → ep17 = 3。
  const videoCount = sbs.filter(s => !!(s.videoUrl)).length

  return success(c, {
    episode_id: episodeId,
    episode_title: ep.title,
    storyboard_count: sbs.length,
    image_count: imageCount,
    video_count: videoCount,
  })
})

// DELETE /episodes/:id — 软删 (Sprint 26 Task B)
//   照抄 dramas.ts:156 的做法: 只打 deletedAt 标记, 【不删】storyboards / 图片 / 视频 / 磁盘文件。
//   删一集连带毁掉 N 个分镜 + 图片 + 视频, 不可恢复风险太大 → 软删, 跟 drama 保持一致。
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, id)).all()
  if (!ep) return notFound(c, 'Episode not found')
  if (ep.deletedAt) return success(c, { id, already_deleted: true })
  await db.update(schema.episodes)
    .set({ deletedAt: now(), updatedAt: now() })
    .where(eq(schema.episodes.id, id))
    .run()
  // ★ msg-20261219-001: 删集连带清【该集引用的】素材文件 (images/videos/merged/composed/audio/subtitles)
  //   ★ 软删语义不变 (deleted_at 照旧打、storyboards 行照旧不删) —— 这里只多清磁盘文件
  //   ★ 只清该集自己的行里引用到的路径 ⇒ 不会误清别的集/别的剧的素材
  const assets = cleanupEpisodeAssets(id)
  return success(c, {
    id,
    assets_cleaned: { paths: assets.paths, files: assets.files, bytes: assets.bytes, skipped: assets.skipped, errors: assets.errors },
  })
})

// GET /episodes/:id/characters — characters linked to this episode
app.get('/:id/characters', async (c) => {
  const episodeId = Number(c.req.param('id'))
  if (!getActiveEpisode(episodeId)) return notFound(c, 'Episode not found')
  const links = db.select().from(schema.episodeCharacters)
    .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
  const charIds = links.map(l => l.characterId)
  if (!charIds.length) return success(c, [])
  const allChars = db.select().from(schema.characters).all()
  const result = allChars.filter(ch => charIds.includes(ch.id) && !ch.deletedAt)
  // ★ msg-20261213-006: 带上【本集是否有任何一镜画面里看得到他】——
  //   前端工作台（清单 / 计数 / 卡片 / 批量入口）用【同一个判定】characterCanGenerateImages ⇒ 不出两套口径。
  const visibility = episodeCharacterVisibility(episodeId)
  const withVisibility = result.map(ch => ({ ...ch, visibleInAnyShot: visibility.get(ch.id) ?? true }))
  return success(c, toSnakeCaseArray(withVisibility))
})

// GET /episodes/:id/scenes — scenes linked to this episode
app.get('/:id/scenes', async (c) => {
  const episodeId = Number(c.req.param('id'))
  if (!getActiveEpisode(episodeId)) return notFound(c, 'Episode not found')
  const links = db.select().from(schema.episodeScenes)
    .where(eq(schema.episodeScenes.episodeId, episodeId)).all()
  const sceneIds = links.map(l => l.sceneId)
  if (!sceneIds.length) return success(c, [])
  const allScenes = db.select().from(schema.scenes).all()
  const result = allScenes.filter(sc => sceneIds.includes(sc.id) && !sc.deletedAt)
  return success(c, toSnakeCaseArray(result))
})

// GET /episodes/:id/props — key props linked to this episode
//   2026-09-10 review pass: 用 inArray 避免 N+1, JOIN owner_character_name + appearance_weight
//   排序: critical > major > minor (剧情重要性)
app.get('/:id/props', async (c) => {
  const episodeId = Number(c.req.param('id'))
  if (!getActiveEpisode(episodeId)) return notFound(c, 'Episode not found')
  const links = db.select().from(schema.episodeProps)
    .where(eq(schema.episodeProps.episodeId, episodeId)).all()
  if (!links.length) return success(c, [])
  const weightByPropId = new Map(links.map(l => [l.propId, l.appearanceWeight]))
  const propIds = links.map(l => l.propId)
  // inArray SQL 过滤, 不再全表扫
  const propRows = db.select().from(schema.props)
    .where(inArray(schema.props.id, propIds)).all()
    .filter(p => !p.deletedAt)
  // JOIN characters 拿 owner 名字
  const ownerIds = Array.from(new Set(propRows.map(p => p.ownerCharacterId).filter(Boolean))) as number[]
  const owners = ownerIds.length
    ? db.select().from(schema.characters).where(inArray(schema.characters.id, ownerIds)).all()
    : []
  const ownerById = new Map(owners.map(c => [c.id, c.name]))
  // 排序权重: critical(3) > major(2) > minor(1)
  const weightRank: Record<string, number> = { critical: 3, major: 2, minor: 1 }
  const result = propRows
    .map(p => ({
      ...p,
      owner_character_name: p.ownerCharacterId ? ownerById.get(p.ownerCharacterId) || null : null,
      appearance_weight: weightByPropId.get(p.id) || 'minor',
    }))
    .sort((a, b) => (weightRank[b.appearance_weight!] || 0) - (weightRank[a.appearance_weight!] || 0))
  return success(c, toSnakeCaseArray(result))
})

// GET /episodes/:episode_id/storyboards
app.get('/:episode_id/storyboards', async (c) => {
  const episodeId = Number(c.req.param('episode_id'))
  if (!getActiveEpisode(episodeId)) return notFound(c, 'Episode not found')
  // 2026-09-10: 查询时按 storyboardNumber 去重, 同一 episode 下保留 id 最大(最新)的一条,
  // 避免反复拆解/重新生成本镜头时数据库残留重复 storyboard_number 记录, 导致
  // 前端配音列表里出现两条相同 # 编号。
  const rows = dedupeStoryboards(
    db.select().from(schema.storyboards)
      .where(eq(schema.storyboards.episodeId, episodeId))
      .all()
  )
  const links = db.select().from(schema.storyboardCharacters).all()
  const charIdsByStoryboard = new Map<number, number[]>()
  for (const link of links) {
    const arr = charIdsByStoryboard.get(link.storyboardId) || []
    arr.push(link.characterId)
    charIdsByStoryboard.set(link.storyboardId, arr)
  }

  // ★ Sprint 30 Task A: 每镜已关联的道具 (前端要显示已关联状态)
  const propLinks = db.select().from(schema.storyboardProps).all()
  const propIdsByStoryboard = new Map<number, number[]>()
  for (const link of propLinks) {
    const arr = propIdsByStoryboard.get(link.storyboardId) || []
    arr.push(link.propId)
    propIdsByStoryboard.set(link.storyboardId, arr)
  }

  const episodeCharIds = db.select().from(schema.episodeCharacters)
    .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
    .map(link => link.characterId)
  const allChars = db.select().from(schema.characters).all()
    .filter(ch => episodeCharIds.includes(ch.id) && !ch.deletedAt)

  return success(c, rows.map((row) => ({
    ...toSnakeCase(row),
    character_ids: charIdsByStoryboard.get(row.id) || [],
    // ★ Sprint 30 Task A: 该镜已关联的道具 id
    prop_ids: propIdsByStoryboard.get(row.id) || [],
    characters: allChars
      .filter(ch => (charIdsByStoryboard.get(row.id) || []).includes(ch.id))
      .map(ch => toSnakeCase(ch)),
  })))
})

// ★ Sprint 47 单 189 (PM msg-20261115-189): 给【已有剧集】补齐本镜剧情目的
//   来源 = episodes.planning_data 里 planner 的 intent_function (零 LLM 成本, 不用重跑拆解)
//   body: { overwrite?: boolean } (默认只补空的)
app.post('/:id/backfill-dramatic-function', async (c) => {
  const id = Number(c.req.param('id'))
  if (!getActiveEpisode(id)) return notFound(c, 'Episode not found')
  const body = await c.req.json().catch(() => ({}))
  const result = backfillEpisodeDramaticFunction(id, { overwrite: body?.overwrite === true })
  if (result.source === 'none') {
    logTaskWarn('EpisodeAPI', 'backfill-dramatic-function-no-source', { episodeId: id })
  } else {
    logTaskSuccess('EpisodeAPI', 'backfill-dramatic-function', {
      episodeId: id, updated: result.updated, skipped: result.skipped, missing: result.missing,
    })
  }
  return success(c, result)
})

// GET /episodes/:id/pipeline-status — 流水线进度
app.get('/:id/pipeline-status', async (c) => {
  const episodeId = Number(c.req.param('id'))
  const ep = getActiveEpisode(episodeId)
  if (!ep) return notFound(c, 'Episode not found')

  const chars = db.select().from(schema.characters).where(eq(schema.characters.dramaId, ep.dramaId)).all()
  const scenes = db.select().from(schema.scenes).where(eq(schema.scenes.dramaId, ep.dramaId)).all()
  const sbs = db.select().from(schema.storyboards).where(eq(schema.storyboards.episodeId, episodeId)).all()
  const merges = db.select().from(schema.videoMerges).where(eq(schema.videoMerges.episodeId, episodeId)).all()

  const charsWithVoice = chars.filter(c => c.voiceStyle)
  const charsWithSample = chars.filter(c => c.voiceSampleUrl)
  const sbsWithImage = sbs.filter(s => s.composedImage)
  const sbsWithVideo = sbs.filter(s => s.videoUrl)
  const sbsComposed = sbs.filter(s => s.composedVideoUrl)
  const latestMerge = merges[merges.length - 1]

  function stepStatus(done: boolean, partial?: boolean) {
    if (done) return 'done'
    if (partial) return 'partial'
    return 'pending'
  }

  return success(c, {
    episode_id: episodeId,
    steps: {
      script_rewrite: { status: ep.scriptContent ? 'done' : (ep.content ? 'ready' : 'pending') },
      extract_characters: { status: stepStatus(chars.length > 0), count: chars.length },
      extract_scenes: { status: stepStatus(scenes.length > 0), count: scenes.length },
      assign_voices: { status: stepStatus(charsWithVoice.length === chars.length && chars.length > 0, charsWithVoice.length > 0), assigned: charsWithVoice.length, total: chars.length },
      generate_voice_samples: { status: stepStatus(charsWithSample.length === charsWithVoice.length && charsWithVoice.length > 0, charsWithSample.length > 0), completed: charsWithSample.length, total: charsWithVoice.length },
      extract_storyboards: { status: stepStatus(sbs.length > 0), count: sbs.length },
      generate_images: { status: stepStatus(sbsWithImage.length === sbs.length && sbs.length > 0, sbsWithImage.length > 0), completed: sbsWithImage.length, total: sbs.length },
      generate_videos: { status: stepStatus(sbsWithVideo.length === sbs.length && sbs.length > 0, sbsWithVideo.length > 0), completed: sbsWithVideo.length, total: sbs.length },
      compose_shots: { status: stepStatus(sbsComposed.length === sbs.length && sbs.length > 0, sbsComposed.length > 0), completed: sbsComposed.length, total: sbs.length },
      merge_episode: { status: latestMerge?.status === 'completed' ? 'done' : (latestMerge ? latestMerge.status : 'pending'), merged_url: latestMerge?.mergedUrl },
    },
  })
})

// ══════════════════════════════════════════════════════════════════════════
// ★ msg-20261207-024 组 B —— 按当前剧集画风重刷本集全片 image_prompt
//   只重组提示词 (零扣费): 不重跑拆解 / 不调 LLM / 不生图。
//   ★ 只作用【本集】(不跨集、不回溯其它集)。dry_run=true 时只算影响面不写库 (前端确认框用)。
// ══════════════════════════════════════════════════════════════════════════
app.post('/:id/refresh-image-prompts', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => ({} as any))
  const dryRun = body?.dry_run === true
  const [ep] = db.select({
    id: schema.episodes.id,
    dramaId: schema.episodes.dramaId,
    title: schema.episodes.title,
  }).from(schema.episodes).where(eq(schema.episodes.id, id)).all()
  if (!ep) return notFound(c, 'Episode not found')

  const [drama] = db.select({ style: schema.dramas.style })
    .from(schema.dramas).where(eq(schema.dramas.id, ep.dramaId)).all()
  const style = drama?.style ?? null

  const rows = db.select({
    id: schema.storyboards.id,
    imagePrompt: schema.storyboards.imagePrompt,
    permanent: schema.storyboards.imagePromptPermanent,
    description: schema.storyboards.description,
    plotState: schema.storyboards.imagePromptPlotState,
  }).from(schema.storyboards).where(eq(schema.storyboards.episodeId, id)).all()

  const results = rows.map((r) => refreshShotImagePrompt({
    imagePrompt: r.imagePrompt,
    permanent: r.permanent,
    description: r.description,
    plotState: r.plotState,
    style,
  }))
  const changedCount = results.filter((r) => r.changed).length

  if (!dryRun) {
    const ts = now()
    rows.forEach((r, i) => {
      const out = results[i]
      if (!out || !out.changed) return
      // ★ 只写 image_prompt 一列 —— 时长/台词/角色/道具关联等一律不动 (AC6)
      db.update(schema.storyboards)
        .set({ imagePrompt: out.prompt, updatedAt: ts })
        .where(eq(schema.storyboards.id, r.id))
        .run()
    })
  }

  logTaskSuccess('EpisodeAPI', 'refresh-image-prompts', {
    episodeId: id,
    style,
    total: rows.length,
    changed: changedCount,
    dryRun,
  })
  return success(c, {
    episode_id: id,
    style_slug: results[0]?.styleSlug ?? null,
    total_shots: rows.length,
    refreshed: changedCount,
    dry_run: dryRun,
    cost: 'free',
    notice: `只更新 ${changedCount} 镜的提示词（不扣费）；要看到新画风还需重新生图（扣费）`,
  })
})

// ══════════════════════════════════════════════════════════════════════════
// ★ msg-20261207-024 组 C —— 按这个剧本推荐画风 (只调文本模型; ★ 只展示不写入)
//   推荐结果绝不写进 dramas.style —— 必须由人点选 (前端 PUT /dramas/:id { style }) 才生效。
//   失败时返回 ok:false, 不阻断拆解流程。
// ══════════════════════════════════════════════════════════════════════════
app.post('/:id/recommend-style', async (c) => {
  const id = Number(c.req.param('id'))
  const [ep] = db.select({
    id: schema.episodes.id,
    scriptContent: schema.episodes.scriptContent,
    content: schema.episodes.content,
  }).from(schema.episodes).where(eq(schema.episodes.id, id)).all()
  if (!ep) return notFound(c, 'Episode not found')
  const script = ep.scriptContent || ep.content || ''
  if (!script.trim()) {
    return success(c, { ok: false, candidates: [], message: '这一集还没有剧本, 先把剧本写好再推荐画风' })
  }
  try {
    const result = await recommendStylesForScript(script)
    return success(c, { ok: true, candidates: result.candidates, applied: false })
  } catch (err: any) {
    logTaskWarn('EpisodeAPI', 'recommend-style-failed', { episodeId: id, error: err?.message || String(err) })
    return success(c, { ok: false, candidates: [], message: err?.message || '推荐画风失败, 可手动选择画风（不阻断拆解）' })
  }
})

export default app
