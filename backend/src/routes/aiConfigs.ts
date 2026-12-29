import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, notFound, created, badRequest, now } from '../utils/response.js'
import { toSnakeCase } from '../utils/transform.js'
import { joinProviderUrl } from '../services/adapters/url.js'
import { redactUrl, logTaskError, logTaskProgress, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
import { getGlobalDefaultModel, setGlobalDefaultModel } from '../services/ai.js'
import { buildBailianProbe } from '../services/text-provider-endpoint.js'
import { decidePresetStartupAction } from '../services/preset-startup-policy.js'
// ★ msg-20261217-008: Agent 参数 sync 策略（纯函数, maxTokens 只抬不降）
import { decideAgentParamSync } from '../services/agent-params-policy.js'

const app = new Hono()

const HUOBAO_PRESET_SERVICES = [
  { serviceType: 'text', label: '文本', provider: 'chatfire', baseUrl: 'https://api.chatfire.site', model: 'gemini-3-pro-preview', priority: 100 },
  { serviceType: 'image', label: '图片', provider: 'chatfire', baseUrl: 'https://api.chatfire.site', model: 'gemini-3-pro-image-preview', priority: 99 },
  { serviceType: 'video', label: '视频', provider: 'volcengine', baseUrl: 'https://api.chatfire.site/volcengine', model: 'doubao-seedance-1-5-pro-251215', priority: 98 },
  { serviceType: 'audio', label: '音频', provider: 'minimax', baseUrl: 'https://api.chatfire.site/minimax', model: 'speech-2.8-hd', priority: 97 },
  // 2026-10-12 sprint 43 FIX-2 (QA msg-20261012-043): 加 sanitizer serviceType seed
  //   prompt-sanitizer L411 优先查 'sanitizer' config, 缺失 fallback 'text'. 加 seed 让 fallback 多一层保险
  //   model 暂复用 text (gemini-3-pro-preview), PM 想换 deepseek-chat 单独配改 DB 这一行即可
  { serviceType: 'sanitizer', label: '提示词无害化', provider: 'chatfire', baseUrl: 'https://api.chatfire.site', model: 'gemini-3-pro-preview', priority: 96 },
] as const

const HUOBAO_AGENT_DEFAULTS = [
  { agentType: 'script_rewriter', name: '剧本改写' },
  { agentType: 'extractor', name: '角色场景提取' },
  { agentType: 'storyboard_breaker', name: '分镜拆解' },
  { agentType: 'voice_assigner', name: '音色分配' },
  { agentType: 'grid_prompt_generator', name: '图片提示词生成' },
] as const

const HUOBAO_AGENT_MODEL = 'gemini-3-pro-preview'

// 每 Agent 最优参数(2026-08-22 优化,基于 claude-memory/reference/ 沉淀的方法论):
// - script_rewriter: 长文改写,T 低=不乱发挥;MaxT 高=剧本不截断
// - extractor: 结构化 JSON 输出,T 极低=格式稳定
// - storyboard_breaker: 17 字段 × N 镜头,MaxT 必须高;T 中=兼顾创造+可控
// - voice_assigner: 选择决策类,T 不需高 —— 但 MaxT 仍要 8192 (见下面「MaxT 一律 8192」)
// - grid_prompt_generator: 中→英翻译 + 创意,T 中高平衡 —— MaxT 同样要 8192
//
// ★ MaxT 一律 8192 (Sprint 24 fix_1, PM msg-20261026-105):
//   ensureAgentDefaults() 在 startup 时会把 DB 的 T/MaxT 【无条件 sync 回本推荐值】
//   (只有 DB 值 == 推荐值时才 skipped 不写) → 推荐值偏小, 用户在 UI 里设的 8192
//   【每次重启 backend 都会被改回去】。实测 2026-10-26 11:02 容器启动时
//   用户用 SQL 设的 8192 被改回了 2048/4096。
//   → 推荐值必须跟用户想设的值一致, 两边相同 → 幂等跳过 → 永久生效。
//   ⚠️ 以后【不要】给这些 agent 写回 < 8192 的 MaxT (下面 ensureAgentDefaults 里有 WARN 守着)。
//   ⚠️ maxTokens 目前在 agent 调用链上是死字段 (agent.generate 没传 maxTokens),
//      实测走服务端默认、thinking 常态 2400-3000 token 够用 —— 改成 8192 是【防御性】:
//      将来谁给 agent.generate 补上 maxTokens 传参, 8192 才是安全值 (2048 必炸在 thinking 上)。
const HUOBAO_AGENT_PARAMS: Record<string, { temperature: number; maxTokens: number }> = {
  // ★ msg-20261217-008 (piweb 修改): 输出体积大的三个 agent 8192 → 16384
  //   依据: 这三个的单次输出都是"一次性大 JSON/长文本"(整集剧本 / 全部角色+场景+道具 / 17 字段×N 镜),
  //   8192 在角色/镜头多时容易触顶被截断 (截断表现 = 少角色/少镜头, 还很隐蔽)。
  //   voice_assigner / grid_prompt_generator 每批有界 (≤4 角色 / 宫格数固定), 维持 8192。
  //   ⚠️ 调低会重新出现截断; 用户自己调得更大 ⇒ 启动不再覆盖 (见 agent-params-policy.ts 的"只抬不降")
  script_rewriter:       { temperature: 0.5, maxTokens: 16384 },
  extractor:             { temperature: 0.3, maxTokens: 16384 }, // 2026-10-12 sprint 43 FIX-4: 4096 → 8192 → 本单 16384 (多角色一次输出)
  storyboard_breaker:    { temperature: 0.6, maxTokens: 16384 },
  // ★ Sprint 24 fix_1: 2048 → 8192 (原值会在 startup 时覆盖掉用户在 UI 设的 8192)
  voice_assigner:        { temperature: 0.4, maxTokens: 8192 },
  // ★ Sprint 24 fix_1: 4096 → 8192 (同上)
  grid_prompt_generator: { temperature: 0.6, maxTokens: 8192 },
}
// 兜底值给未来新加 Agent 用 —— ★ Sprint 24 fix_1: 同样提到 8192 (新 agent 走这个兜底时别又写回小值)
const AGENT_PARAMS_FALLBACK = { temperature: 0.5, maxTokens: 8192 }

/**
 * agent 推荐 maxTokens 的下限 (Sprint 24 fix_2, PM msg-20261026-105)。
 * 低于这个值的推荐值会在 startup 时把用户设的 max_tokens 覆盖回小值 → 启动时 WARN。
 */
const AGENT_MIN_RECOMMENDED_MAX_TOKENS = 8192

/**
 * 把每个 agent 的 T/MaxT sync 到 HUOBAO_AGENT_PARAMS 推荐值。
 * 只 sync T/MaxT,不动 systemPrompt / name / model / isActive(保留用户手动改的)。
 * 在 backend/src/index.ts startup 时调,以及 huobao-preset endpoint 触发时调。
 *
 * 设计: 已 sync 过的不重复写(幂等)— 只有当 DB 当前 T/MaxT 与推荐值不同时才 update,
 * 避免每次启动写 DB。如果用户手动改过 T/MaxT,会跟推荐值不同,会被覆盖(用户应在 UI 重新设置)。
 */
export function ensureAgentDefaults() {
  let updated = 0
  let skipped = 0
  const ts = now()
  for (const agent of HUOBAO_AGENT_DEFAULTS) {
    const params = HUOBAO_AGENT_PARAMS[agent.agentType] || AGENT_PARAMS_FALLBACK
    // ★ Sprint 24 fix_2 / msg-20261217-008: 推荐值 < 8192 → WARN (不抛错, 不影响启动)。
    //   推荐值偏小 = 会把用户设的 max_tokens 抬不上去 (历史上还会"降回去", 现在 maxTokens 只抬不降)。
    if (params.maxTokens < AGENT_MIN_RECOMMENDED_MAX_TOKENS) {
      logTaskWarn('AIConfig', 'agent-max-tokens-below-recommended', {
        agentType: agent.agentType,
        recommendedMaxTokens: params.maxTokens,
        minimum: AGENT_MIN_RECOMMENDED_MAX_TOKENS,
        hint: '推荐 maxTokens < 8192 —— ensureAgentDefaults 会把用户在 UI 设的值覆盖回推荐值; 请把 HUOBAO_AGENT_PARAMS 提到 8192',
      })
    }
    const [existing] = db.select().from(schema.agentConfigs)
      .where(eq(schema.agentConfigs.agentType, agent.agentType)).all()
    if (!existing) continue
    // ★ msg-20261217-008: 用纯函数判定（maxTokens 只抬不降 —— 用户调大的值不再被启动覆盖）
    const decision = decideAgentParamSync(
      { temperature: existing.temperature, maxTokens: existing.maxTokens },
      params,
    )
    if (decision.changed) {
      if (decision.keptUserMaxTokens) {
        logTaskProgress('AIConfig', 'agent-max-tokens-user-kept', {
          agentType: agent.agentType,
          userMaxTokens: existing.maxTokens,
          recommendedMaxTokens: params.maxTokens,
          hint: '用户在 UI 里调的 max_tokens 比推荐值大 ⇒ 保留用户值 (只抬不降)',
        })
      } else if (decision.raisedMaxTokens > 0) {
        logTaskProgress('AIConfig', 'agent-max-tokens-raised', {
          agentType: agent.agentType,
          from: existing.maxTokens ?? null,
          to: decision.next.maxTokens,
        })
      }
      db.update(schema.agentConfigs)
        .set({ temperature: decision.next.temperature, maxTokens: decision.next.maxTokens, updatedAt: ts })
        .where(eq(schema.agentConfigs.id, existing.id))
        .run()
      updated++
      continue
    }
    skipped++
  }
  if (updated > 0) {
    logTaskProgress('AIConfig', 'agent-defaults-synced', {
      updated, skipped, total: HUOBAO_AGENT_DEFAULTS.length,
    })
  }
  return { updated, skipped }
}

function bearerHeaders(apiKey?: string, withJson = false) {
  const headers: Record<string, string> = {}
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`
  if (withJson) headers['Content-Type'] = 'application/json'
  return headers
}

function geminiHeaders(apiKey?: string, withJson = false) {
  const headers: Record<string, string> = {}
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`
    headers['x-goog-api-key'] = apiKey
  }
  if (withJson) headers['Content-Type'] = 'application/json'
  return headers
}

function viduHeaders(apiKey?: string, withJson = false) {
  const headers: Record<string, string> = {}
  if (apiKey) headers.Authorization = `Token ${apiKey}`
  if (withJson) headers['Content-Type'] = 'application/json'
  return headers
}

function buildProbe(serviceType: string, provider: string, baseUrl: string, model?: string, apiKey?: string) {
  const p = provider.toLowerCase()
  const m = model || ''

  if (p === 'gemini') {
    const url = new URL(joinProviderUrl(baseUrl, '/v1beta', `/models/${m || 'gemini-2.5-flash'}:generateContent`))
    if (apiKey) url.searchParams.set('key', apiKey)
    return { method: 'POST', url: url.toString(), headers: geminiHeaders(apiKey, true), body: {} }
  }

  if (p === 'openai' || p === 'openrouter' || p === 'chatfire') {
    return {
      method: 'GET',
      url: joinProviderUrl(baseUrl, '/v1', '/models'),
      headers: bearerHeaders(apiKey),
      body: undefined,
    }
  }

  if (p === 'ali') {
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/api/v1', serviceType === 'video'
        ? '/services/aigc/video-generation/video-synthesis'
        : '/services/aigc/image-generation/generation'),
      headers: bearerHeaders(apiKey, true),
      body: {},
    }
  }

  if (p === 'volcengine') {
    const path = serviceType === 'video'
      ? '/contents/generations/tasks'
      : '/images/generations'
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/api/v3', path),
      headers: bearerHeaders(apiKey, true),
      body: {},
    }
  }

  if (p === 'minimax') {
    const path = serviceType === 'audio'
      ? '/t2a_v2'
      : serviceType === 'video'
        ? '/video_generation'
        : '/image_generation'
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/v1', path),
      headers: bearerHeaders(apiKey, true),
      body: {},
    }
  }

  if (p === 'bailian') {
    // ★ msg-20261216-001 (piweb 修改): 百炼同时是 text / audio provider —— 旧实现不管 serviceType 都打 TTS 端点,
    //   文本配置点「测试」也返回 200 (假绿), 真正要用的 chat/completions 从没被验过。
    //   → 按 serviceType 分流: text/sanitizer 打 compatible-mode/chat/completions; audio 打 TTS (判定表在纯模块里)。
    return buildBailianProbe({ serviceType, baseUrl, apiKey, model: m })
  }

  if (p === 'vidu') {
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '', '/ent/v2/img2video'),
      headers: viduHeaders(apiKey, true),
      body: {},
    }
  }

  if (p === 'agnes') {
    if (serviceType === 'image') {
      return {
        method: 'POST',
        url: joinProviderUrl(baseUrl, '/v1', '/images/generations'),
        headers: bearerHeaders(apiKey, true),
        body: { model: m || 'agnes-image-2.0-flash', prompt: 'test', size: '1024x768' },
      }
    }
    if (serviceType === 'video') {
      return {
        method: 'POST',
        url: joinProviderUrl(baseUrl, '/v1', '/videos'),
        headers: bearerHeaders(apiKey, true),
        body: { model: m || 'agnes-video-v2.0', prompt: 'test', num_frames: 121, frame_rate: 24 },
      }
    }
    // text
    return {
      method: 'POST',
      url: joinProviderUrl(baseUrl, '/v1', '/chat/completions'),
      headers: bearerHeaders(apiKey, true),
      body: { model: m || 'agnes-2.0-flash', messages: [{ role: 'user', content: 'hi' }] },
    }
  }

  return {
    method: 'GET',
    url: joinProviderUrl(baseUrl, '', m ? `/${m}` : '/'),
    headers: bearerHeaders(apiKey),
    body: undefined,
  }
}

// GET /ai-configs?service_type=text
app.get('/', async (c) => {
  const serviceType = c.req.query('service_type')
  let rows = db.select().from(schema.aiServiceConfigs).all()
  if (serviceType) rows = rows.filter(r => r.serviceType === serviceType)

  const parsed = rows.map(r => ({
    ...toSnakeCase(r),
    model: r.model ? JSON.parse(r.model) : [],
  }))
  return success(c, parsed)
})

// POST /ai-configs
app.post('/', async (c) => {
  const body = await c.req.json()
  const ts = now()

  // 验证必填字段
  if (!body.service_type || !body.provider) {
    return badRequest(c, 'service_type and provider are required')
  }

  const res = db.insert(schema.aiServiceConfigs).values({
    serviceType: body.service_type,
    provider: body.provider,
    name: body.name || `${body.provider}-${body.service_type}`,
    baseUrl: body.base_url || '',
    apiKey: body.api_key || '',
    model: JSON.stringify(body.model || []),
    // ★ 单 msg-20261128-001: bailian 的默认音色等存 settings (现成 TEXT 列, 不改 schema)
    settings: body.settings ? JSON.stringify(body.settings) : null,
    priority: body.priority || 0,
    isActive: true,
    createdAt: ts,
    updatedAt: ts,
  }).run()

  const [row] = db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.id, Number(res.lastInsertRowid))).all()

  return created(c, {
    ...toSnakeCase(row),
    model: row.model ? JSON.parse(row.model) : [],
  })
})

/**
 * 2026-10-13 sprint 43 FIX-2-RUNTIME (QA msg-20261012-046 P1): extract from huobao-preset endpoint
 *   让 startup 钩子能直接调 (不通过 HTTP 自我调用), apiKey 可选: 显式传 > HUOBAO_API_KEY env > DB 已有 active 行复用
 *   (这覆盖了 startup 时用户还没手动调 /ai-configs/huobao-preset 但 DB 已有部分 serviceType 的场景)
 */
export function applyHuobaoPreset(apiKey?: string, opts: { overwriteExisting?: boolean } = {}): { applied: number; serviceCount: number; agentCount: number; reason?: string } {
  let effectiveKey = (apiKey || process.env.HUOBAO_API_KEY || '').trim()
  if (!effectiveKey) {
    // Startup fallback: 复用 DB 已有 active 行的 apiKey (即使其他 serviceType, 同一 chatfire 站 key 通用)
    const [any] = db.select({ apiKey: schema.aiServiceConfigs.apiKey, isActive: schema.aiServiceConfigs.isActive })
      .from(schema.aiServiceConfigs)
      .all()
      .filter(r => r.isActive)
    effectiveKey = any?.apiKey || ''
  }
  if (!effectiveKey) {
    logTaskWarn('AIConfig', 'huobao-preset-skipped', { reason: 'no apiKey (env HUOBAO_API_KEY + DB row missing, user must POST /ai-configs/huobao-preset 手动 seed)' })
    return { applied: 0, serviceCount: HUOBAO_PRESET_SERVICES.length, agentCount: HUOBAO_AGENT_DEFAULTS.length, reason: 'no apiKey' }
  }

  const ts = now()
  let applied = 0

  for (const preset of HUOBAO_PRESET_SERVICES) {
    const [existing] = db.select().from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.serviceType, preset.serviceType)).all()
      .filter(row => row.provider === preset.provider)

    const values = {
      serviceType: preset.serviceType,
      provider: preset.provider,
      name: `火宝默认${preset.label}服务`,
      baseUrl: preset.baseUrl,
      apiKey: effectiveKey,
      model: JSON.stringify([preset.model]),
      priority: preset.priority,
      isActive: true,
      updatedAt: ts,
    }

    // ★ msg-20261204-001: 这条 preset 该怎么做 → 纯函数判定 (services/preset-startup-policy.ts)
    //   原实现在「预设行已存在」时无条件 set isActive=true → 用户在设置页手动停用的配置撑不过一次重启
    //   (2026-12-03 实测: 火宝默认音频服务 id=4 被复活)。判定表见那个文件。
    const existingRow = existing
      ? { id: existing.id, isActive: existing.isActive, apiKey: existing.apiKey }
      : null
    // 2026-10-13 sprint 43 FIX-052-INSERT-PATH (QA msg-20261013-052 P0):
    //   existing 找不到 (filter provider 没匹配), 但同 serviceType 可能还有 user 手动配的不同 provider 行
    //   (例: user 配 nano-banana image, 删 chatfire image 后 startup 跑 → existing=undefined 走这里会插回 chatfire)
    //   同 serviceType 已有任何 active 行 → skip insert, 避免 dev seed 默认值跟 user 手动配的共存 (priority 高被选 → 401)
    const anyActive = existingRow ? [] : db.select({
      id: schema.aiServiceConfigs.id,
      provider: schema.aiServiceConfigs.provider,
      isActive: schema.aiServiceConfigs.isActive,
    }).from(schema.aiServiceConfigs)
      .where(eq(schema.aiServiceConfigs.serviceType, preset.serviceType))
      .all()
      .filter(row => row.isActive)

    const decision = decidePresetStartupAction({
      overwriteExisting: opts.overwriteExisting,
      existing: existingRow,
      hasActiveRowOfSameServiceType: anyActive.length > 0,
      effectiveKey,
    })

    if (decision.kind === 'overwrite-all') {
      // 用户显式 reset (POST /ai-configs/huobao-preset): 全字段覆盖, 含 is_active=true —— 既有语义不变
      db.update(schema.aiServiceConfigs).set(values).where(eq(schema.aiServiceConfigs.id, decision.configId)).run()
    } else if (decision.kind === 'skip-user-disabled') {
      // ★ 用户手动停用 → 一个字节都不写 (is_active / apiKey / updated_at 全不动)
      logTaskProgress('AIConfig', 'huobao-preset-skip-user-disabled', {
        serviceType: preset.serviceType,
        provider: existing!.provider,
        configId: decision.configId,
        wrote: false,
        hint: '用户手动停用 → 启动保持停用 (不写库); 想恢复: 设置页启用, 或删除该行让下次启动重新 seed',
      })
    } else if (decision.kind === 'refresh-apikey') {
      // 2026-10-13 sprint 43 FIX-PRESET-OVERWRITE (QA msg-20261013-049 P0):
      //   修 TTS 404 regression — update 路径只 update apiKey, 保留 user 手动配的
      //   baseUrl/model/provider/name/priority/settings (防覆盖 user 主动配的非默认值)
      logTaskProgress('AIConfig', 'huobao-preset-preserve-user-config', {
        serviceType: preset.serviceType,
        provider: existing!.provider,
        preserved_baseUrl: existing!.baseUrl,
        preserved_model: existing!.model,
        updated_apiKey: decision.keyChanged,
        wrote: decision.keyChanged,
      })
      // ★ 不再写 isActive 列 (启动路径不改用户的启停意图); key 没变就不写库 → 幂等,
      //   updated_at 保持用户最后一次操作的时刻 (排查时能看出"这一行启动时没被动过")
      if (decision.keyChanged) {
        db.update(schema.aiServiceConfigs)
          .set({ apiKey: effectiveKey, updatedAt: ts })
          .where(eq(schema.aiServiceConfigs.id, decision.configId))
          .run()
      }
    } else if (decision.kind === 'skip-insert-active-exists') {
      logTaskProgress('AIConfig', 'huobao-preset-skip-insert-active-exists', {
        serviceType: preset.serviceType,
        existing_provider: anyActive[0].provider,
        skipped_preset_provider: preset.provider,
      })
    } else {
      db.insert(schema.aiServiceConfigs).values({
        ...values,
        createdAt: ts,
      }).run()
      applied++
    }
  }

  // 已有 agent config sync T/MaxT 到推荐值(不动 systemPrompt);新建时插推荐值
  ensureAgentDefaults()
  for (const agent of HUOBAO_AGENT_DEFAULTS) {
    const params = HUOBAO_AGENT_PARAMS[agent.agentType] || AGENT_PARAMS_FALLBACK
    const [existing] = db.select().from(schema.agentConfigs).where(eq(schema.agentConfigs.agentType, agent.agentType)).all()
    if (!existing) {
      db.insert(schema.agentConfigs).values({
        agentType: agent.agentType,
        description: '',
        model: HUOBAO_AGENT_MODEL,
        name: agent.name,
        systemPrompt: '',
        temperature: params.temperature,
        maxTokens: params.maxTokens,
        maxIterations: 10,
        isActive: true,
        createdAt: ts,
        updatedAt: ts,
      }).run()
    }
  }

  logTaskSuccess('AIConfig', 'huobao-preset-applied', {
    serviceCount: HUOBAO_PRESET_SERVICES.length,
    agentCount: HUOBAO_AGENT_DEFAULTS.length,
    applied,
  })
  return { applied, serviceCount: HUOBAO_PRESET_SERVICES.length, agentCount: HUOBAO_AGENT_DEFAULTS.length }
}

// POST /ai-configs/huobao-preset
app.post('/huobao-preset', async (c) => {
  const body = await c.req.json()
  const apiKey = String(body.api_key || '').trim()
  if (!apiKey) return badRequest(c, 'api_key is required')

  const result = applyHuobaoPreset(apiKey, { overwriteExisting: true })
  if (result.reason === 'no apiKey') return badRequest(c, 'api_key is required')

  const configs = db.select().from(schema.aiServiceConfigs).all().map(row => ({
    ...toSnakeCase(row),
    model: row.model ? JSON.parse(row.model) : [],
  }))
  const agents = db.select().from(schema.agentConfigs).all().map(row => toSnakeCase(row))

  return success(c, {
    configs,
    agents,
    agent_model: HUOBAO_AGENT_MODEL,
  })
})

// POST /ai-configs/test
app.post('/test', async (c) => {
  const body = await c.req.json()
  if (!body.service_type || !body.provider || !body.base_url) {
    return badRequest(c, 'service_type, provider and base_url are required')
  }

  const model = Array.isArray(body.model) ? body.model[0] : body.model
  const probe = buildProbe(body.service_type, body.provider, body.base_url, model, body.api_key)
  const probeUrl = redactUrl(probe.url)

  logTaskProgress('AIConfig', 'probe-start', {
    serviceType: body.service_type,
    provider: body.provider,
    method: probe.method,
    url: probeUrl,
  })

  try {
    const resp = await fetch(probe.url, {
      method: probe.method,
      headers: probe.headers,
      body: probe.body ? JSON.stringify(probe.body) : undefined,
    })
    const text = await resp.text()
    const reachable = [200, 204, 400, 401, 403].includes(resp.status)
    const payload = {
      ok: resp.ok,
      reachable,
      status: resp.status,
      status_text: resp.statusText,
      method: probe.method,
      url: probeUrl,
      message: reachable
        ? (resp.ok ? '端点可访问，认证与路径基本正常' : '端点已响应，请根据状态码判断认证或路径是否正确')
        : '端点未按预期响应，请检查 Base URL 和代理前缀',
      response_preview: text.slice(0, 240),
    }
    if (reachable) {
      logTaskSuccess('AIConfig', 'probe-done', {
        provider: body.provider,
        status: resp.status,
        url: probeUrl,
      })
    } else {
      logTaskError('AIConfig', 'probe-unexpected', {
        provider: body.provider,
        status: resp.status,
        url: probeUrl,
      })
    }
    return success(c, payload)
  } catch (error: any) {
    logTaskError('AIConfig', 'probe-failed', {
      provider: body.provider,
      url: probeUrl,
      error: error.message,
    })
    return success(c, {
      ok: false,
      reachable: false,
      method: probe.method,
      url: probeUrl,
      message: error.message || '请求失败',
      response_preview: '',
    })
  }
})

// GET /ai-configs/:id
// ★ Sprint 58 (PM msg-20261124-226): 全局默认模型 (image / video 各一条)
//   ★ 路由必须声明在 '/:id' 【之前】—— 否则 Hono 会让 :id 通配段抢先 match "default-models"
//     (跟 Sprint 10 Bug C 同一个坑)
app.get('/default-models', async (c) => {
  return success(c, {
    image: getGlobalDefaultModel('image'),
    video: getGlobalDefaultModel('video'),
    // ★ msg-20261218-003 (piweb 修改): 全局「LLM 翻译模型」—— 生图/视频提示词的【中译英】+【去敏改写】都用它
    translate: getGlobalDefaultModel('translate'),
    // ★ msg-20260729-022: 全局「音频模型」—— 语音合成用（service_type='audio'，复用同一张表）
    audio: getGlobalDefaultModel('audio'),
  })
})

// 保存 / 清空全局默认 (value 为空字符串 → 清空 = "没有默认")
app.put('/default-models', async (c) => {
  const body = await c.req.json()
  const serviceType = String(body?.service_type || '').trim()
  // ★ msg-20261218-003: 放开 translate（全局 LLM 翻译/去敏模型）
  // ★ msg-20260729-022: 放开 audio（全局音频模型）—— 与图片/视频同一张表、同一套读写接口
  if (serviceType !== 'image' && serviceType !== 'video' && serviceType !== 'translate' && serviceType !== 'audio') {
    return badRequest(c, `service_type 必须是 image / video / translate / audio (收到: ${serviceType})`)
  }
  const value = body?.value == null ? '' : String(body.value)
  const result = setGlobalDefaultModel(serviceType, value)
  if (!result.ok) {
    // ★ 原文返回给前端 (前端要把它显示出来)
    return badRequest(c, result.error)
  }
  return success(c, {
    cleared: result.cleared,
    default: getGlobalDefaultModel(serviceType),
  })
})

app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [row] = db.select().from(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, id)).all()
  if (!row) return notFound(c)
  return success(c, {
    ...toSnakeCase(row),
    model: row.model ? JSON.parse(row.model) : [],
  })
})

// PUT /ai-configs/:id
app.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const updates: Record<string, any> = { updatedAt: now() }

  if ('provider' in body) updates.provider = body.provider
  if ('name' in body) updates.name = body.name
  if ('base_url' in body) updates.baseUrl = body.base_url
  if ('api_key' in body) updates.apiKey = body.api_key
  if ('model' in body) updates.model = JSON.stringify(body.model)
  if ('settings' in body) updates.settings = body.settings ? JSON.stringify(body.settings) : null
  if ('priority' in body) updates.priority = body.priority
  if ('is_active' in body) updates.isActive = body.is_active

  db.update(schema.aiServiceConfigs).set(updates).where(eq(schema.aiServiceConfigs.id, id)).run()
  return success(c)
})

// DELETE /ai-configs/:id
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  // 2026-10-13 sprint 43 FIX-053-DELETE-FEEDBACK (QA msg-20261013-053 P1): 加 try/catch + 标准错误响应
  //   db.delete 可能因外键约束 / SQLite lock 抛错, 返 500 + 友好 message 给前端 toast 显示
  try {
    db.delete(schema.aiServiceConfigs).where(eq(schema.aiServiceConfigs.id, id)).run()
    return success(c)
  } catch (e: any) {
    logTaskError('AIConfig', 'delete-failed', { id, error: e?.message || String(e) })
    return c.json({ code: 500, message: '删除失败: ' + (e?.message || String(e)), data: null }, 500)
  }
})

// GET /ai-providers
export const aiProviders = new Hono()
aiProviders.get('/', async (c) => {
  const rows = db.select().from(schema.aiServiceProviders).all()
  const parsed = rows.map(r => ({
    ...toSnakeCase(r),
    preset_models: r.presetModels ? JSON.parse(r.presetModels) : [],
  }))
  return success(c, parsed)
})

export default app
