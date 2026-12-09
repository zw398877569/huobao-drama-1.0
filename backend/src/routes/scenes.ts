import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, created, badRequest, now } from '../utils/response.js'
import { generateImage } from '../services/image-generation.js'
import { parseConfigIdWithModel } from '../services/ai.js'
import { sanitizeImagePrompt } from '../utils/prompt-sanitizer.js'
// ★ msg-20261208-038: prompt 覆盖层 (用户改过的【主体描述段】) —— 覆盖层为空 ⇒ 逐字不变。
import { applyPromptOverride } from '../services/prompt-override-service.js'
import { logTaskError, logTaskStart, logTaskSuccess } from '../utils/task-logger.js'

const app = new Hono()

// POST /scenes
app.post('/', async (c) => {
  const body = await c.req.json()
  const ts = now()
  const res = db.insert(schema.scenes).values({
    dramaId: body.drama_id,
    episodeId: body.episode_id,
    location: body.location,
    time: body.time || '',
    prompt: body.prompt || body.location,
    createdAt: ts,
    updatedAt: ts,
  }).run()
  const [result] = db.select().from(schema.scenes)
    .where(eq(schema.scenes.id, Number(res.lastInsertRowid))).all()
  return created(c, result)
})

// PUT /scenes/:id
app.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const updates: Record<string, any> = { updatedAt: now() }
  if (body.location !== undefined) updates.location = body.location
  if (body.time !== undefined) updates.time = body.time
  if (body.prompt !== undefined) updates.prompt = body.prompt
  db.update(schema.scenes).set(updates).where(eq(schema.scenes.id, id)).run()
  return success(c)
})

// POST /scenes/:id/generate-image
app.post('/:id/generate-image', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const [scene] = db.select().from(schema.scenes).where(eq(schema.scenes.id, id)).all()
  if (!scene) return badRequest(c, 'Scene not found')
  if (!body.episode_id) return badRequest(c, 'episode_id is required')
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, Number(body.episode_id))).all()
  if (!ep) return badRequest(c, 'Episode not found')

  // ★ msg-20261207-023: fallback 模板里的 '电影感' 是【画风词】—— 剧集选水彩/动漫等画风时,
  //   它会让场景图往写实电影感跑 (实测 drama 31 场景图 5 张全部带这句)。画风由代码层按
  //   drama.style 统一注入 (下面这一行), 模板里不该再硬塞一个画风词 ⇒ 去掉。
  const rawPrompt = scene.prompt || (scene.location + ', ' + (scene.time || '') + ', 高质量场景')
  // Sprint 21 (QA msg-20261025-085) fix_1: 场景图必须是【空场景】——
  //   场景图会作为镜头图的参考图, 里面多一个人 → 镜头里也多一个人 (而且经常跟角色设定冲突)。
  //   kind='scene' 让 LLM 知道只写环境, 并在 LLM 之后追加 no-people 硬约束 (不被洗掉)。
  // ★ msg-20261207-023: 场景图接【与镜头图同一套】剧集画风 token (AC5)
  const [drama] = db.select({ style: schema.dramas.style })
    .from(schema.dramas).where(eq(schema.dramas.id, scene.dramaId)).all()
  const prompt = await sanitizeImagePrompt(rawPrompt, { kind: 'scene', style: drama?.style ?? null })
  // ★ msg-20261208-038: 套用 prompt 覆盖层 (覆盖层为空 ⇒ 原样返回, 与改动前逐字一致 · AC2)
  const effectivePrompt = applyPromptOverride('scene', id, drama?.style ?? null, prompt)
  try {
    logTaskStart('SceneImage', 'generate', { sceneId: id, episodeId: ep.id, dramaId: scene.dramaId, location: scene.location })
    db.update(schema.scenes).set({ status: 'processing', updatedAt: now() }).where(eq(schema.scenes.id, id)).run()
    // config_id 兼容 "<configId>:<modelName>" 复合格式（多模型选择器）与纯数字 ID；model 用于覆盖 config.model
    const { configId: explicitConfigId, model: explicitModel } = parseConfigIdWithModel(body?.config_id)
    const effectiveConfigId = explicitConfigId ?? ep.imageConfigId
    const genId = await generateImage({ sceneId: id, dramaId: scene.dramaId, prompt: effectivePrompt, configId: effectiveConfigId ?? undefined, model: explicitModel })
    logTaskSuccess('SceneImage', 'generate', { sceneId: id, generationId: genId })
    return success(c, { image_generation_id: genId })
  } catch (err: any) {
    logTaskError('SceneImage', 'generate', { sceneId: id, error: err.message })
    db.update(schema.scenes).set({ status: 'failed', updatedAt: now() }).where(eq(schema.scenes.id, id)).run()
    return badRequest(c, err.message)
  }
})

// DELETE /scenes/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  db.delete(schema.scenes).where(eq(schema.scenes.id, id)).run()
  return success(c)
})

export default app
