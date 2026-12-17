import { Hono } from 'hono'
import { eq, isNull, and } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, badRequest, now } from '../utils/response.js'
import { toSnakeCaseArray, toSnakeCase } from '../utils/transform.js'
// ★ msg-20261217-007 (piweb 修改): 默认提示词单一事实源（代码里的 DEFAULT_PROMPTS）
import { DEFAULT_PROMPTS } from '../agents/index.js'

const app = new Hono()

/**
 * ★ msg-20261217-007 (piweb 修改): 「这一行的提示词 == 代码里的默认提示词吗」
 *
 * 背景（2026-12-17 事故）：agent_configs.system_prompt 一旦有值就会【永久覆盖】代码默认
 *（createAgent 里 `dbConfig.systemPrompt || defaults.instructions`），而前端「恢复默认」用的是
 * 硬编码旧副本 ⇒ 一份 12-14 之前的旧提示词被写进 DB 后，代码新增的规则永远进不来，且【无从发现】。
 * 这里把判定透出去，前端就能标「⚠️ 与代码默认不一致」。
 *   · system_prompt 为空  ⇒ 视为跟随默认 (true)
 *   · 与代码默认逐字相同    ⇒ true
 *   · 其它（旧版快照 / 用户自定义）⇒ false
 */
function promptMatchesDefault(agentType: string, systemPrompt: string | null | undefined): boolean {
  const cur = String(systemPrompt || '').trim()
  if (!cur) return true
  const def = DEFAULT_PROMPTS[agentType]?.instructions || ''
  return Boolean(def) && cur === def.trim()
}

// GET /agent-configs
app.get('/', async (c) => {
  const rows = db.select().from(schema.agentConfigs)
    .where(isNull(schema.agentConfigs.deletedAt)).all()
  // ★ 每行带上「是否与代码默认提示词一致」，让设置页能提示旧版快照（A+ 需求）
  return success(c, toSnakeCaseArray(rows).map((row: any) => ({
    ...row,
    prompt_matches_default: promptMatchesDefault(row.agent_type, row.system_prompt),
  })))
})

/**
 * ★ msg-20261217-007 (A)：默认提示词（单一事实源）
 *   ⚠️ 必须声明在 '/:id' 之前 —— 否则 Hono 让 :id 通配段抢先匹配 "defaults"
 *   （与 aiConfigs.ts 的 default-models 同一类坑，见那处注释）
 */
app.get('/defaults', async (c) => {
  return success(c, Object.entries(DEFAULT_PROMPTS).map(([agentType, v]) => ({
    agent_type: agentType,
    name: v.name,
    instructions: v.instructions,
  })))
})

// GET /agent-configs/:id
app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [row] = db.select().from(schema.agentConfigs)
    .where(eq(schema.agentConfigs.id, id)).all()
  if (!row) return badRequest(c, 'Not found')
  return success(c, toSnakeCase(row))
})

// POST /agent-configs (upsert by agent_type)
app.post('/', async (c) => {
  const body = await c.req.json()
  if (!body.agent_type) return badRequest(c, 'agent_type required')
  const ts = now()

  // Check if exists (including soft-deleted)
  const [existing] = db.select().from(schema.agentConfigs)
    .where(eq(schema.agentConfigs.agentType, body.agent_type)).all()

  if (existing) {
    // Update existing
    db.update(schema.agentConfigs).set({
      name: body.name || existing.name,
      model: body.model ?? existing.model,
      systemPrompt: body.system_prompt ?? existing.systemPrompt,
      temperature: body.temperature ?? existing.temperature,
      maxTokens: body.max_tokens ?? existing.maxTokens,
      maxIterations: body.max_iterations ?? existing.maxIterations,
      isActive: body.is_active ?? true,
      deletedAt: null,
      updatedAt: ts,
    }).where(eq(schema.agentConfigs.id, existing.id)).run()
    const [row] = db.select().from(schema.agentConfigs).where(eq(schema.agentConfigs.id, existing.id)).all()
    return success(c, toSnakeCase(row))
  }

  const res = db.insert(schema.agentConfigs).values({
    agentType: body.agent_type,
    name: body.name || '',
    description: body.description || '',
    model: body.model || '',
    systemPrompt: body.system_prompt || '',
    temperature: body.temperature ?? 0.7,
    maxTokens: body.max_tokens ?? 4096,
    maxIterations: body.max_iterations ?? 10,
    isActive: body.is_active ?? true,
    createdAt: ts,
    updatedAt: ts,
  }).run()
  const [result] = db.select().from(schema.agentConfigs)
    .where(eq(schema.agentConfigs.id, Number(res.lastInsertRowid))).all()
  return success(c, toSnakeCase(result))
})

// PUT /agent-configs/:id
app.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const updates: Record<string, any> = { updatedAt: now() }

  if ('model' in body) updates.model = body.model
  if ('temperature' in body) updates.temperature = body.temperature
  if ('max_tokens' in body) updates.maxTokens = body.max_tokens
  if ('max_iterations' in body) updates.maxIterations = body.max_iterations
  if ('is_active' in body) updates.isActive = body.is_active
  if ('system_prompt' in body) updates.systemPrompt = body.system_prompt
  if ('name' in body) updates.name = body.name
  if ('description' in body) updates.description = body.description

  db.update(schema.agentConfigs).set(updates).where(eq(schema.agentConfigs.id, id)).run()
  const [row] = db.select().from(schema.agentConfigs).where(eq(schema.agentConfigs.id, id)).all()
  return success(c, toSnakeCase(row))
})

// DELETE /agent-configs/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  db.update(schema.agentConfigs).set({ deletedAt: now() }).where(eq(schema.agentConfigs.id, id)).run()
  return success(c)
})

export default app
