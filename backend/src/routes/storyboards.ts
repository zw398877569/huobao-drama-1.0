import { Hono } from 'hono'
import { eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, created, now, badRequest } from '../utils/response.js'
import { toSnakeCase } from '../utils/transform.js'
import { generateTTS } from '../services/tts-generation.js'
import { generateTTSForDialogue } from '../services/tts-concat.js'
// ★ Sprint 47 T7 (PM msg-20261115-188): 超长镜拆分
// ★ Sprint 48 T5 (PM msg-20261116-194): 拆镜后异步触发配音 + 状态可查
import { splitShotIfNeeded, triggerAutoTtsForSplitShots } from '../services/storyboard-split.js'
import { getTtsJobStatuses, isStaleTtsJob } from '../services/tts-status.js'
import { getPresetByStyle } from '../services/negative-prompt-presets.js'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
import { analyzeSceneIntentionForScene, saveStoryboardIntent } from '../agents/scene-intention.js'
import { evaluateStoryboard, averageEvalScore } from '../services/evaluation.js'
import { retakeStoryboard, RETAKE_HARD_LIMIT, estimateRetakeCostCNY, RETAKE_DIMENSIONS } from '../services/retake.js'
// ★ Sprint 29 Task B (PM msg-20261028-129): 中文版视频提示词 → 翻译回写英文
import { getEpisodeTemplate } from '../prompt-templates/index.js'
import { translateZhVideoPrompt, translateH3ZhVideoPrompt, getStoryboardSpeakerNames } from '../utils/zh-video-prompt.js'
import { autoFillSpeakerFromScript, normalizeDialogueForStorage, parseDialogueSegments } from '../utils/dialogue-parser.js'
import { getEpisodeSpeakerWhitelist } from '../utils/speaker-whitelist.js'

const app = new Hono()

function syncStoryboardCharacters(storyboardId: number, characterIds: number[]) {
  db.delete(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId))
    .run()

  const uniqueIds = [...new Set((characterIds || []).filter(Boolean))]
  if (!uniqueIds.length) return

  for (const characterId of uniqueIds) {
    db.insert(schema.storyboardCharacters).values({
      storyboardId,
      characterId,
    }).run()
  }
}

/**
 * ★ Sprint 30 Task A (PM msg-20261029-132): 道具关联同步 (全量覆盖语义, 跟角色那条路一致)
 *   —— 传进来的集合 = 该镜最终关联 (原来有、这次没传的会被删掉)。
 */
function syncStoryboardProps(storyboardId: number, propIds: number[]) {
  db.delete(schema.storyboardProps)
    .where(eq(schema.storyboardProps.storyboardId, storyboardId))
    .run()

  const uniqueIds = [...new Set((propIds || []).filter(Boolean))]
  if (!uniqueIds.length) return

  for (const propId of uniqueIds) {
    db.insert(schema.storyboardProps).values({
      storyboardId,
      propId,
    }).run()
  }
}

/** 该集道具清单里的 prop_id 集合 (关联只允许指向本集的道具) */
function getEpisodePropIds(episodeId: number): Set<number> {
  return new Set(
    db.select({ propId: schema.episodeProps.propId })
      .from(schema.episodeProps)
      .where(eq(schema.episodeProps.episodeId, episodeId))
      .all()
      .map(r => r.propId)
  )
}

function getStoryboardPropIds(storyboardId: number): number[] {
  return db.select().from(schema.storyboardProps)
    .where(eq(schema.storyboardProps.storyboardId, storyboardId)).all()
    .map(r => r.propId)
}

function getStoryboardCharacterIds(storyboardId: number) {
  return db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, storyboardId)).all()
    .map(link => link.characterId)
}

function validateStoryboardBindings(episodeId: number, sceneId: number | null | undefined, characterIds: number[] | undefined) {
  const episodeSceneIds = new Set(
    db.select().from(schema.episodeScenes)
      .where(eq(schema.episodeScenes.episodeId, episodeId)).all()
      .map(link => link.sceneId),
  )
  const episodeCharacterIds = new Set(
    db.select().from(schema.episodeCharacters)
      .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
      .map(link => link.characterId),
  )

  if (sceneId != null && !episodeSceneIds.has(sceneId)) {
    throw new Error('scene_id 必须来自当前集已关联场景')
  }

  const invalidCharacterIds = (characterIds || []).filter(id => !episodeCharacterIds.has(id))
  if (invalidCharacterIds.length) {
    throw new Error('character_ids 必须来自当前集已关联角色')
  }
}

function resolveAutoNegativePrompt(episodeId: number, explicit?: string | null): string | null {
  if (explicit !== undefined && explicit !== null && explicit !== '') return explicit
  const [ep] = db.select({ dramaId: schema.episodes.dramaId })
    .from(schema.episodes)
    .where(eq(schema.episodes.id, episodeId)).all()
  if (!ep) return null
  const [drama] = db.select({ style: schema.dramas.style })
    .from(schema.dramas)
    .where(eq(schema.dramas.id, ep.dramaId)).all()
  return getPresetByStyle(drama?.style).prompt
}

// POST /storyboards
app.post('/', async (c) => {
  const body = await c.req.json()
  const ts = now()
  logTaskStart('StoryboardAPI', 'create', {
    episodeId: body.episode_id,
    shotNumber: body.storyboard_number || 1,
    sceneId: body.scene_id,
    characterIds: body.character_ids,
  })
  logTaskPayload('StoryboardAPI', 'create body', body)
  validateStoryboardBindings(body.episode_id, body.scene_id, body.character_ids)
  const res = db.insert(schema.storyboards).values({
    episodeId: body.episode_id,
    storyboardNumber: body.storyboard_number || 1,
    title: body.title,
    description: body.description,
    action: body.action,
    dialogue: body.dialogue,
    sceneId: body.scene_id,
    duration: body.duration || 10,
    negativePrompt: resolveAutoNegativePrompt(Number(body.episode_id), body.negative_prompt),
    createdAt: ts,
    updatedAt: ts,
  }).run()
  syncStoryboardCharacters(Number(res.lastInsertRowid), body.character_ids || [])
  const [result] = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, Number(res.lastInsertRowid))).all()
  logTaskSuccess('StoryboardAPI', 'create', {
    storyboardId: result.id,
    episodeId: result.episodeId,
    shotNumber: result.storyboardNumber,
  })
  return created(c, {
    ...toSnakeCase(result),
    character_ids: getStoryboardCharacterIds(result.id),
  })
})

// PUT /storyboards/:id
app.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const [storyboard] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).all()
  if (!storyboard) return badRequest(c, '镜头不存在')
  logTaskStart('StoryboardAPI', 'update', {
    storyboardId: id,
    episodeId: storyboard.episodeId,
    fields: Object.keys(body),
  })
  logTaskPayload('StoryboardAPI', 'update body', body)

  const fieldMap: Record<string, string> = {
    title: 'title', description: 'description', shot_type: 'shotType',
    angle: 'angle', movement: 'movement', action: 'action',
    dialogue: 'dialogue', duration: 'duration', video_prompt: 'videoPrompt',
    image_prompt: 'imagePrompt', scene_id: 'sceneId', location: 'location',
    time: 'time', atmosphere: 'atmosphere', result: 'result',
    bgm_prompt: 'bgmPrompt', sound_effect: 'soundEffect', scene_intention: 'sceneIntention',
    // ★ Sprint 29 Task B: 中文版视频提示词 (可编辑可保存, 保存时翻译回写英文)
    video_prompt_zh: 'videoPromptZh',
    // ★ Sprint 29: 反向提示词之前【不在白名单里】→ 失焦保存是存不进去的 (工单没提到, 但
    //   Task A 要求『一次把反向提示词也存了』→ 这里补上)
    negative_prompt: 'negativePrompt',
  }

  const updates: Record<string, any> = { updatedAt: now() }
  for (const [snakeKey, camelKey] of Object.entries(fieldMap)) {
    if (snakeKey in body) updates[camelKey] = body[snakeKey]
  }

  if ('dialogue' in body) {
    updates.ttsAudioUrl = null
    updates.subtitleUrl = null
    // Sprint 18 (QA msg-20261021-078) Task C 补: ttsSegments 也要一起清。
    //   改台词后音频虽然被清了, 但分段还是【旧台词】的 —— 三处会用到旧数据:
    //     ① 前端 dub-card 显示「N 段对白」= 旧 segments
    //     ② ffmpeg-compose 建字幕优先用 sb.ttsSegments (旧) → 字幕跟新声音对不上
    //     ③ video-generation 的 dialogue-timeline 读 sb.ttsSegments (旧)
    //        → 视频 prompt 里的台词时间轴还是旧台词, 口型同步直接错
    //   清掉之后: 配音页会重新生成 (compose 里 ttsAudioUrl 为空会重跑 generateTTSForDialogue),
    //   字幕回退到解析新 dialogue, 视频时间轴等重新生成配音后自然是对的。
    updates.ttsSegments = null
    // 兜底补 speaker 前缀,避免无前缀纯文本被 parseDialogueSegments 当旁白处理
    if (storyboard.episodeId) {
      const [ep] = db.select({ scriptContent: schema.episodes.scriptContent })
        .from(schema.episodes).where(eq(schema.episodes.id, storyboard.episodeId)).all()
      updates.dialogue = autoFillSpeakerFromScript(body.dialogue, ep?.scriptContent)
    } else {
      updates.dialogue = body.dialogue
    }
  }

  validateStoryboardBindings(
    storyboard.episodeId,
    'scene_id' in body ? body.scene_id : storyboard.sceneId,
    'character_ids' in body ? body.character_ids : getStoryboardCharacterIds(id),
  )

  // ★ Sprint 29 Task B (PM msg-20261028-129): 中文版 → 按【该剧集模板的翻译契约】翻成英文, 写回 video_prompt。
  //   数据方向 (PM 决策 D3): 中文版 = 源, 英文版 = 翻译产物 → 中文改了, 英文就被译文覆盖。
  //   ① 中文【没被改动】→ 不触发翻译, 也不覆盖英文框 (只把中文原样存下来)
  //   ② 翻译失败 → 【不能连带保存失败】: 中文照样存, 英文保持原值不动, 记 warn, 返回给前端提示
  let zhTranslate: { translated: boolean; skipped?: boolean; error?: string } | null = null
  if ('video_prompt_zh' in body) {
    const zh = String(body.video_prompt_zh || '').trim()
    const old = String(storyboard.videoPromptZh || '').trim()
    if (zh && zh !== old) {
      try {
        const tpl = getEpisodeTemplate(storyboard.episodeId)
        const contract = (tpl?.generation as any)?.videoTranslate
        const speakerNames = getStoryboardSpeakerNames(id)
        // ★ Sprint 29 follow-up Task B (PM msg-20261102-133): H3 模板走【四段保真翻译】——
        //   翻译器只吃【中文三段】, 英文的 subject_definitions 段原样拼回 →
        //   ① 写回后仍是完整四段 (injectH3 定位得到, 不会出现 h3-section-not-found)
        //   ② subject_definitions 逐字不变 (用户看不到也改不到它, 不能被 LLM 改写措辞)
        //   general 模板保持原样 (它的 video_prompt 本来就是中文三段式, 不套 H3 的四段逻辑)
        const isH3 = tpl?.id === 'minimax-h3'
          || ((contract?.sectionHeaders || []) as string[]).some(h => /subject_definitions/i.test(h))
        const english = isH3
          ? await translateH3ZhVideoPrompt(zh, contract, speakerNames, String(storyboard.videoPrompt || ''))
          : await translateZhVideoPrompt(zh, contract, speakerNames)
        updates.videoPrompt = english
        zhTranslate = { translated: true }
        logTaskProgress('StoryboardAPI', 'zh-prompt-translated', {
          storyboardId: id,
          templateId: tpl?.id,
          mode: isH3 ? 'h3-four-section' : 'plain',
          zhChars: zh.length,
          enChars: english.length,
          sections: isH3
            ? ['subject_definitions', 'detailed_description', 'overall_soundscape', 'non_diegetic_music']
                .filter(h => english.includes(`${h}:`))
            : undefined,
        })
      } catch (e: any) {
        logTaskWarn('StoryboardAPI', 'zh-prompt-translate-failed', {
          storyboardId: id,
          error: e?.message || String(e),
          hint: '中文已保存, 翻译成英文失败, 英文未更新',
        })
        zhTranslate = { translated: false, error: e?.message || '翻译失败' }
      }
    } else {
      zhTranslate = { translated: false, skipped: true }
    }
  }

  // ★ Sprint 30 Task A (PM msg-20261029-132): 道具关联 —— 全量覆盖语义
  //   (传进来的集合 = 该镜最终关联; 原来有、这次没传的会被删掉), 跟角色那条路一致。
  //   prop_id 必须属于【本集】的道具清单 (episode_props) —— 不能关联到别的集/别的剧的道具。
  let savedPropIds: number[] | null = null
  if ('prop_ids' in body) {
    const episodePropIds = getEpisodePropIds(storyboard.episodeId)
    const requested = [...new Set(((body.prop_ids || []) as any[]).filter(Boolean).map(Number))]
    const invalid = requested.filter(pid => !episodePropIds.has(pid))
    if (invalid.length) {
      logTaskWarn('StoryboardAPI', 'prop-assign-rejected', {
        storyboardId: id,
        episodeId: storyboard.episodeId,
        invalid,
        hint: '道具不属于本集, 已拒绝',
      })
      return badRequest(c, `道具不属于本集: ${invalid.join(', ')}`)
    }
    syncStoryboardProps(id, requested)
    savedPropIds = requested
  }

  db.update(schema.storyboards).set(updates).where(eq(schema.storyboards.id, id)).run()
  if ('character_ids' in body) syncStoryboardCharacters(id, body.character_ids || [])
  logTaskSuccess('StoryboardAPI', 'update', {
    storyboardId: id,
    updatedFields: Object.keys(updates),
    characterIds: body.character_ids,
    zhTranslate,
  })
  // ★ 把新的英文 prompt 与翻译状态回给前端 (前端要回填英文框 + 决定 toast 文案)
  return success(c, {
    video_prompt: (updates.videoPrompt ?? storyboard.videoPrompt ?? '') as string,
    zh_translate: zhTranslate,
    // ★ Sprint 30 Task A: 回传最终关联的道具 id (前端要回填勾选状态)
    prop_ids: savedPropIds ?? getStoryboardPropIds(id),
  })
})

// POST /storyboards/:id/generate-tts
// 2026-08-24 重写:多角色分段合成 — 每个 speaker 用自己的 voice 单独调 TTS,
// 然后 ffmpeg concat 拼接。解决之前"一个角色配音包含多人对话"的 bug。
app.post('/:id/generate-tts', async (c) => {
  const id = Number(c.req.param('id'))
  // ★ Sprint 41 T2 (PM msg-20261113-175): body 里可能带批量重试信息 (第几次尝试 / 这次等了多久)
  const body: any = await c.req.json().catch(() => ({}))
  const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).all()
  if (!sb) return badRequest(c, '镜头不存在')
  logTaskStart('StoryboardAPI', 'generate-tts', {
    storyboardId: id,
    episodeId: sb.episodeId,
    dialoguePreview: (sb.dialogue || '').slice(0, 40),
  })
  logTaskPayload('StoryboardAPI', 'generate-tts input', {
    storyboardId: id,
    episodeId: sb.episodeId,
    dialogue: sb.dialogue,
    // ★ Sprint 41 T2: 批量层的重试信息 (第几次尝试 / 这次等了多久) → 便于事后查"为什么重试了"
    batch_attempt: body?.attempt ?? null,
    batch_retry_delay_ms: body?.retry_delay_ms ?? null,
  })

  try {
    // ★ msg-20260729-022: 请求级模型覆盖（body.model）—— 不落库、不加 schema
    const result = await generateTTSForDialogue(id, sb.episodeId, sb.dialogue, sb.atmosphere, body?.model)
    if (result.ignored) {
      return badRequest(c, '该镜头没有可生成的对白或旁白')
    }
    // 写回 DB:ttsAudioUrl(拼接后的总 audio) + ttsSegments(分段 metadata,JSON)
    db.update(schema.storyboards)
      .set({
        ttsAudioUrl: result.audioPath,
        ttsSegments: JSON.stringify(result.segments),
        updatedAt: now(),
      })
      .where(eq(schema.storyboards.id, id))
      .run()

    logTaskSuccess('StoryboardAPI', 'generate-tts', {
      storyboardId: id,
      segmentCount: result.segments.length,
      speakers: result.segments.map(s => s.speaker).join(','),
      outPath: result.audioPath,
    })
    return success(c, {
      tts_audio_url: result.audioPath,
      tts_segments: result.segments,
    })
  } catch (err: any) {
    logTaskError('StoryboardAPI', 'generate-tts', { storyboardId: id, error: err.message })
    return badRequest(c, err.message)
  }
})

// POST /storyboards/:id/preview-dialogue
// Sprint 18 (QA msg-20261021-078) Task C: 配音页「编辑台词」的实时解析预览。
//   纯只读 —— 不落库、不改任何字段。
//   ⚠️ 前端【不做本地解析】(会跟后端 parser 漂移), 一律调这个接口拿结果。
app.post('/:id/preview-dialogue', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => ({}) as any)
  const dialogue = typeof body?.dialogue === 'string' ? body.dialogue : ''
  const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).all()
  if (!sb) return badRequest(c, '镜头不存在')

  // 剧本角色白名单 —— 跟配音生成用的是同一份, 预览结果才跟实际生成一致
  const speakerWhitelist = getEpisodeSpeakerWhitelist(sb.episodeId)
  const parsed = parseDialogueSegments(dialogue, speakerWhitelist)
  const normalized = normalizeDialogueForStorage(dialogue, speakerWhitelist)

  // 疑似没拆开: 只解析出 1 段, 但文本里还有白名单里的别的角色名 → 前端要醒目提示
  let suspect = false
  if (parsed.segments.length === 1 && speakerWhitelist.size > 0) {
    const only = parsed.segments[0]
    suspect = [...speakerWhitelist].some((s) => s.length >= 2 && only.text.includes(s))
  }

  return success(c, {
    segments: parsed.segments,
    normalized: normalized.text,
    changed: normalized.changed,
    suspect,
    whitelist_size: speakerWhitelist.size,
  })
})

// DELETE /storyboards/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  logTaskStart('StoryboardAPI', 'delete', { storyboardId: id })
  db.delete(schema.storyboardCharacters).where(eq(schema.storyboardCharacters.storyboardId, id)).run()
  db.delete(schema.storyboards).where(eq(schema.storyboards.id, id)).run()
  logTaskSuccess('StoryboardAPI', 'delete', { storyboardId: id })
  return success(c)
})


// ★ Sprint 47 T7 (PM msg-20261115-188): 拆分超长镜 (单镜上限 12 秒)
//   拆完: 两镜的配音按新台词重新生成 (T6 的实测回写会顺手把镜长对齐到音频长度)
app.post('/:id/split', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => ({}))
  const outcome = await splitShotIfNeeded(id, { useLlm: body?.use_llm !== false })
  if (!outcome.split) {
    return success(c, outcome)
  }
  // ★ Sprint 48 T5: 必须把【新镜的台词】从 DB 读出来传进去 ——
  //   generateTTSForDialogue 只认传入的 dialogue 参数 (不回查 DB), 之前传 undefined → 静默 ignored (没有声音)
  const newShots = (outcome.newShotIds || []).map((sid) => {
    const [row] = db.select({
      dialogue: schema.storyboards.dialogue,
      atmosphere: schema.storyboards.atmosphere,
    })
      .from(schema.storyboards)
      .where(eq(schema.storyboards.id, sid)).all()
    return { id: sid, dialogue: row?.dialogue ?? '', atmosphere: row?.atmosphere ?? '' }
  })
  // ★ 异步跑, 不阻塞拆分结果 (前端轮询 GET /storyboards/tts-status 看进行中/完成/失败)
  void triggerAutoTtsForSplitShots(newShots, outcome.episodeId ?? 0)
  return success(c, {
    ...outcome,
    tts: { status: 'started', storyboardIds: newShots.map((s) => s.id) },
  })
})

/**
 * ★ Sprint 48 T5: 配音状态查询 (拆镜后前端轮询; 多镜 → ids=1,2,3)
 * ★ 路由声明在 '/:id' 通配段之前 —— 否则会被抢先 match (项目老坑)
 */
app.get('/tts-status', (c) => {
  const ids = String(c.req.query('ids') || '')
    .split(',')
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
  const statuses = getTtsJobStatuses(ids)
  // 超过 10 分钟还"生成中" → 当成异常, 不再让用户一直等
  for (const [id, e] of Object.entries(statuses)) {
    if (isStaleTtsJob(e)) statuses[Number(id)] = { ...e, status: 'failed', error: '配音生成超时 (可手动重试)' }
  }
  return success(c, statuses)
})

// POST /storyboards/:id/analyze-intention
// Run scene_intention analysis for a single storyboard and persist the result
app.post('/:id/analyze-intention', async (c) => {
  const id = Number(c.req.param('id'))
  const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).all()
  if (!sb) return badRequest(c, '镜头不存在')

  logTaskStart('StoryboardAPI', 'analyze-intention', {
    storyboardId: id,
    episodeId: sb.episodeId,
  })

  const links = db.select().from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, id)).all()
  const characterIds = links.map((l) => l.characterId)
  const characterNames = characterIds.length
    ? db.select({ name: schema.characters.name }).from(schema.characters)
        .where(inArray(schema.characters.id, characterIds)).all()
        .map((row) => row.name)
    : ['未知角色']

  const intention = await analyzeSceneIntentionForScene({
    location: sb.location || '',
    time: sb.time || '',
    characters: characterNames,
    action: sb.action || '',
    dialogue: sb.dialogue || '',
    description: sb.description || '',
  })

  await saveStoryboardIntent(id, intention)
  const payload = JSON.stringify(intention)

  logTaskSuccess('StoryboardAPI', 'analyze-intention', {
    storyboardId: id,
    function: intention.function,
    intentionLength: intention.intention.length,
  })

  return success(c, { scene_intention: payload, intention })
})


// POST /storyboards/:id/evaluate
// Run quality evaluation on the generated first frame via vision LLM and persist scores
app.post('/:id/evaluate', async (c) => {
  const id = Number(c.req.param('id'))
  const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).all()
  if (!sb) return badRequest(c, '镜头不存在')

  try {
    const scores = await evaluateStoryboard(id)
    if (!scores) return badRequest(c, '镜头不存在')
    const avg = averageEvalScore({
      evalScorePrompt: scores.prompt_adherence,
      evalScoreVisual: scores.visual_quality,
      evalScoreMotion: scores.motion_naturalness,
      evalScoreContinuity: scores.continuity,
    })
    return success(c, {
      eval_score_prompt: scores.prompt_adherence,
      eval_score_visual: scores.visual_quality,
      eval_score_motion: scores.motion_naturalness,
      eval_score_continuity: scores.continuity,
      eval_notes: scores.notes,
      eval_average: avg,
    })
  } catch (e: any) {
    return badRequest(c, e?.message || '评估失败')
  }
})

// POST /storyboards/:id/retake
// Single-variable retake: regenerate image/video prompts while only
// adjusting the user-selected dimension. Enforces the attempt budget.
app.post('/:id/retake', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const dimension = String(body?.dimension || '')
  const userNote = String(body?.user_note || body?.userNote || '')

  if (!RETAKE_DIMENSIONS[dimension as keyof typeof RETAKE_DIMENSIONS]) {
    return badRequest(c, `未知重拍维度：${dimension}。可选：${Object.keys(RETAKE_DIMENSIONS).join(', ')}`)
  }

  const [sb] = db.select().from(schema.storyboards).where(eq(schema.storyboards.id, id)).all()
  if (!sb) return badRequest(c, '镜头不存在')

  // Soft UI-facing cap before service-level hard cap
  const currentCount = sb.retakeCount || 0
  if (currentCount >= 3) {
    return badRequest(c, `已达 UI 提示上限（3 次）。当前 ${currentCount}。继续请修改镜头结构。`)
  }

  try {
    const result = await retakeStoryboard(id, dimension as keyof typeof RETAKE_DIMENSIONS, userNote)
    const cost = estimateRetakeCostCNY(sb.duration || 10)
    return success(c, {
      image_prompt: result.image_prompt,
      video_prompt: result.video_prompt,
      change_summary: result.change_summary,
      retake_count: result.retake_count,
      retake_variable: dimension,
      estimated_cost_cny: cost,
      retake_hard_limit: RETAKE_HARD_LIMIT,
    })
  } catch (e: any) {
    return badRequest(c, e?.message || '重拍失败')
  }
})

export default app
