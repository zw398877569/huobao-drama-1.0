/**
 * AI 服务抽象层 — 从数据库配置中获取 provider 和 API key
 */
import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'
import { logTaskProgress, logTaskWarn } from '../utils/task-logger.js'
// ★ Sprint 31 追加 (PM msg-20261102-137): 画面内文字保护
import { hasScreenText } from '../utils/screen-text.js'
import { fetchWithReasoningEffortFallback, REASONING_EFFORT_BY_CHAIN } from '../utils/reasoning-effort.js'
import { joinProviderUrl } from './adapters/url.js'
// ★ msg-20261216-001 (piweb 修改): 端点前缀 / host 白名单抽成纯模块 (可被断言脚本直接 import, 不连库)
import { textProviderPath, isTextBaseUrlAllowed, TEXT_BASEURL_ALLOWED_HOSTS } from './text-provider-endpoint.js'

export type ServiceType = 'text' | 'image' | 'video' | 'audio' | 'sanitizer'

export interface AIConfig {
  provider: string
  baseUrl: string
  apiKey: string
  model: string
  /** ★ msg-20261211-008: 这份配置在 ai_service_configs 里的 id（模型解析单一事实源要按 id 记录来源） */
  configId?: number
  /** ★ 单 msg-20261128-001: ai_service_configs.settings 的解析结果 (如 bailian 的 { voice }) */
  settings?: Record<string, any> | null
}

/**
 * 返回带 provider 路径前缀的 base URL (无末尾 path 部分)
 * — 用于 Vercel AI SDK 这类需要自己拼 path 的库 (agents/index.ts:864)
 */
export function getTextProviderBaseUrl(config: AIConfig) {
  return joinProviderUrl(config.baseUrl, textProviderPath(config.provider), '')
}

/**
 * 返回完整的 chat completions URL — 多数 LLM provider 都用同一端点
 * — 替代之前 5 处手工拼接 (4 种写法), 见 PR commit message
 */
export function getTextChatCompletionsUrl(config: AIConfig): string {
  return joinProviderUrl(config.baseUrl, textProviderPath(config.provider), '/chat/completions')
}

// 2026-09-25 PM msg-20260924-002 决策 B: text config baseUrl 监控
// 当 text 服务 active config 的 baseUrl host 不在已知 provider 列表时, 记 WARN (config_drift)
// 防 voice_assigner 端点串入 deepseek 这类 silent breaking 再次发生 — 及时发现让 agentType 跑错端点
// ★ msg-20261216-001 (piweb 修改): host 白名单搬去了 text-provider-endpoint.ts (百炼 Token Plan / deepseek 已补进去)
function parseModelsJson(modelField: unknown): string {
  if (!modelField) return ''
  try {
    const arr = JSON.parse(modelField as string)
    return Array.isArray(arr) ? (arr[0] || '') : (modelField as string)
  } catch {
    return modelField as string
  }
}

function monitorTextConfigDrift(activeRow: any): void {
  // 仅 text 服务监控 (audio/image/video provider host 各自不同, 误报风险高, scope 控制)
  if (!isTextBaseUrlAllowed(activeRow.baseUrl)) {
    logTaskWarn('AIConfig', 'text-config-baseurlunexpected', {
      configId: activeRow.id,
      serviceType: 'text',
      provider: activeRow.provider,
      baseUrl: activeRow.baseUrl,
      model: parseModelsJson(activeRow.model),
      allowed_hosts: TEXT_BASEURL_ALLOWED_HOSTS,
      severity: 'config_drift',
      hint: 'active text config baseUrl 不在已知 provider host 列表, 可能是端点串入/配置漂移, 排查 DB aiServiceConfigs 表 + 任何 agentType getActiveConfig(\'text\') 链路上的 setBaseUrl override',
    })
  }
}

/**
 * 2026-10-12 sprint 43 FIX-7 (QA msg-20261012-043): 后端 GET episode 时返回当前生效的 video config label
 * 优先级: episode.videoConfigId (用户显式锁) > aiServiceConfigs serviceType='video' 优先级最高 active 行 (后端 fallback)
 * 返 label 字符串 (跟 useConfigLoading.ts:71-76 configLabel 格式一致), 没找到返 null
 */
export function getActiveVideoConfigLabel(videoConfigId: number | null | undefined): string | null {
  // 1. episode.videoConfigId 设了 → 查该 id 的 config
  let row: any = null
  if (videoConfigId) {
    const [r] = db.select().from(schema.aiServiceConfigs)
      .where(eq(schema.aiServiceConfigs.id, videoConfigId))
      .all()
    row = r
  }
  // 2. 没设 / 查不到 → 查 serviceType='video' 优先级最高 active 行 (跟 getActiveConfig 行为一致)
  if (!row) {
    const rows = db.select().from(schema.aiServiceConfigs)
      .where(eq(schema.aiServiceConfigs.serviceType, 'video'))
      .all()
      .filter(r => r.isActive)
      .sort((a, b) => (b.priority || 0) - (a.priority || 0))
    row = rows[0]
  }
  if (!row) return null
  // 跟 useConfigLoading.ts configLabel 同格式
  let modelName = ''
  try {
    const m = row.model ? JSON.parse(row.model) : []
    modelName = Array.isArray(m) ? (m[0] || '') : (m || '')
  } catch { modelName = row.model || '' }
  const suffix = row.isActive === false ? ' · 已停用' : ''
  return modelName ? `${row.name} · ${modelName} (${row.provider})${suffix}` : `${row.name} (${row.provider})${suffix}`
}

export function getActiveConfig(serviceType: ServiceType, opts?: { silent?: boolean }): AIConfig | null {
  const rows = db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.serviceType, serviceType))
    .all()
    .filter(r => r.isActive)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0)) // 高优先级优先

  const active = rows[0]
  if (!active) {
    // silent: 供「可选配置」探测用 (比如优先用快模型, 没配就回退), 不该每次调用都刷一条 warn
    if (!opts?.silent) {
      logTaskWarn('AIConfig', 'active-config-missing', { serviceType })
    }
    return null
  }

  const models = active.model ? JSON.parse(active.model) : []
  logTaskProgress('AIConfig', 'active-config-selected', {
    serviceType,
    configId: active.id,
    provider: active.provider,
    model: models[0] || '',
    priority: active.priority,
  })
  // 2026-09-25 PM msg-20260924-002 决策 B: 监控 — text 端点漂移检测
  if (serviceType === 'text') monitorTextConfigDrift(active)
  return {
    provider: active.provider || '',
    baseUrl: active.baseUrl,
    apiKey: active.apiKey,
    model: models[0] || '',
    configId: active.id,
  }
}

export function getTextConfig(): AIConfig {
  const config = getActiveConfig('text')
  if (!config) throw new Error('No active text AI config')
  return config
}

export function getAudioConfig(): AIConfig {
  const config = getActiveConfig('audio')
  if (!config) throw new Error('No active audio AI config — 请在设置中添加音频服务')
  return config
}

export function getAudioConfigById(id?: number | null): AIConfig {
  if (id) {
    const config = getConfigById(id)
    if (config) return config
  }
  return getAudioConfig()
}

export function getConfigById(id: number): AIConfig | null {
  const [row] = db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.id, id)).all()
  if (!row) {
    // ID 根本不存在 (数据库没有这行) — 与「存在但被关掉」是两种不同场景,分开记便于排查
    logTaskWarn('AIConfig', 'config-not-found', { configId: id })
    return null
  }
  if (!row.isActive) {
    // 行存在但 isActive=false — 用户在设置页关掉的配置被代码或前端选了。
    // 记 provider 方便定位是哪个服务的配置被关掉。
    logTaskWarn('AIConfig', 'config-inactive', { configId: id, provider: row.provider })
    return null
  }
  const models = row.model ? JSON.parse(row.model) : []
  logTaskProgress('AIConfig', 'config-by-id-selected', {
    configId: id,
    provider: row.provider,
    model: models[0] || '',
    serviceType: row.serviceType,
  })
  let settings: Record<string, any> | null = null
  if (row.settings) {
    try { settings = JSON.parse(row.settings) } catch { settings = null }
  }
  return {
    provider: row.provider || '',
    baseUrl: row.baseUrl,
    apiKey: row.apiKey,
    model: models[0] || '',
    configId: row.id,
    // ★ 单 001: 带上 settings (bailian 的默认音色等); 其它 provider 不读它 → 零影响
    settings,
  }
}

/**
 * ★ Sprint 57 T1 (PM msg-20261123-225): 取某配置【完整的】工作流(model)清单
 *
 * ★ 为什么不能直接用 getConfigById(): 它只返回 models[0] —— 也就是「清单里的第一个」。
 *   而「清单里的第一个」恰恰是 2026-11-23 批量视频事故的根因:
 *   缺工作流时静默落到 minimax_h3_lightx2v_no_pic (无图模式) → 11 个镜一次性提交并计费,
 *   跑出来的效果还不是用户要的。→ 要判断"是不是只有一个工作流(无歧义)", 必须拿到完整清单。
 */
export function getConfigModelList(configId: number): string[] {
  const [row] = db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.id, configId)).all()
  if (!row?.model) return []
  try {
    const arr = JSON.parse(row.model)
    return Array.isArray(arr)
      ? arr.filter((m: any) => typeof m === 'string' && m.trim()).map((m: string) => m.trim())
      : []
  } catch {
    return typeof row.model === 'string' && row.model.trim() ? [row.model.trim()] : []
  }
}

/**
 * ★ Sprint 58 (PM msg-20261124-226): 全局默认模型 —— 读取 / 校验 / 保存
 *
 * 背景: 用户忘了在生成页显式选模型时, 生成会吃【配置清单里的第一个】——
 *   而这两个"第一个"恰好都最容易挂: 图片 = nano-banana-fast (平台长期维护中),
 *   视频 = minimax_h3_lightx2v_no_pic (无图废模型) → 本单给出显式的全局默认。
 *
 * ★ 存的是【复合值】"configId:modelName" —— 因为换模型常常要连配置一起换
 *   (nano-banana provider 里【没有】gpt-image-2.5 → 必须 7 → 8 一起换)。
 */
export interface GlobalDefaultModel {
  serviceType: string
  /** 复合值 "configId:modelName" */
  value: string
  configId: number
  model: string
  /** 展示用 */
  configName: string
  modelLabel: string
}

/** 取某个 service_type 的全局默认 (没配 → null; 调用方按"没有默认"处理) */
export function getGlobalDefaultModel(serviceType: string): GlobalDefaultModel | null {
  const [row] = db.select().from(schema.globalDefaultModels)
    .where(eq(schema.globalDefaultModels.serviceType, serviceType)).all()
  if (!row?.value) return null
  const parsed = parseConfigIdWithModel(row.value)
  if (!parsed.configId || !parsed.model) return null
  const [cfgRow] = db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.id, parsed.configId)).all()
  return {
    serviceType,
    value: row.value,
    configId: parsed.configId,
    model: parsed.model,
    configName: (cfgRow as any)?.name || `配置#${parsed.configId}`,
    modelLabel: parsed.model,
  }
}

export type ValidateGlobalDefaultResult =
  | { ok: true; configId: number; model: string }
  | { ok: false; error: string }

/**
 * 校验一个全局默认值 —— ★ 不满足就拒绝, 不静默存一个非法值
 *   ① 复合值能解析出合法 configId ② 该 config 行存在且启用 ③ model 属于该 config 的清单
 */
export function validateGlobalDefaultValue(serviceType: string, rawValue: string): ValidateGlobalDefaultResult {
  const value = (rawValue || '').trim()
  if (!value) return { ok: false, error: '默认值不能为空' }
  const parsed = parseConfigIdWithModel(value)
  if (!parsed.configId) {
    return { ok: false, error: `默认值格式不对: ${value} (应为 "configId:modelName", 例如 8:gpt-image-2.5)` }
  }
  if (!parsed.model) {
    return { ok: false, error: `默认值必须指定具体模型: ${value} (例如 8:gpt-image-2.5)` }
  }
  const [cfgRow] = db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.id, parsed.configId)).all()
  if (!cfgRow) return { ok: false, error: `配置 id=${parsed.configId} 不存在` }
  if (!(cfgRow as any).isActive) {
    return { ok: false, error: `配置 id=${parsed.configId} (${(cfgRow as any).name}) 已停用, 不能设为默认` }
  }
  const models = getConfigModelList(parsed.configId)
  if (!models.includes(parsed.model)) {
    return {
      ok: false,
      error: `模型 ${parsed.model} 不属于配置 ${(cfgRow as any).name} (id=${parsed.configId}) 的清单 [${models.join(', ') || '空'}]`,
    }
  }
  return { ok: true, configId: parsed.configId, model: parsed.model }
}

/** 保存全局默认 (value 为空 → 清空 = "没有默认") */
export function setGlobalDefaultModel(
  serviceType: string,
  rawValue: string | null,
): { ok: true; cleared: boolean } | { ok: false; error: string } {
  const value = (rawValue || '').trim()
  if (!value) {
    db.delete(schema.globalDefaultModels)
      .where(eq(schema.globalDefaultModels.serviceType, serviceType)).run()
    return { ok: true, cleared: true }
  }
  const v = validateGlobalDefaultValue(serviceType, value)
  if (!v.ok) return v
  const ts = new Date().toISOString()
  const [existing] = db.select().from(schema.globalDefaultModels)
    .where(eq(schema.globalDefaultModels.serviceType, serviceType)).all()
  if (existing) {
    db.update(schema.globalDefaultModels)
      .set({ value, updatedAt: ts })
      .where(eq(schema.globalDefaultModels.serviceType, serviceType)).run()
  } else {
    db.insert(schema.globalDefaultModels)
      .values({ serviceType, value, createdAt: ts, updatedAt: ts }).run()
  }
  return { ok: true, cleared: false }
}

/**
 * 解析路由入参中的 config_id：
 *   - 数字 / 数字字符串         → { configId }
 *   - "8:gpt-image-2" 复合格式  → { configId: 8, model: "gpt-image-2" }
 *   - null / 空 / 非数字        → {}
 *
 * 用于支持多模型配置：同一 ai_service_configs 行可挂多个 model，
 * 前端模型选择器把 value 编为 "<configId>:<modelName>" 让用户精确选到具体 model，
 * 而不仅仅是 config 行。后端需要拆分 model 传给 generateImage / generateVideo，
 * 不然 getConfigById("8:gpt-image-2") 会查不到行（只匹配纯数字主键）。
 *
 * 返回的 model 用于覆盖 config.model（后者只取 models[0]），
 * 落库时确保是用户选中的那个 model 名。
 */
export function parseConfigIdWithModel(value: unknown): { configId?: number; model?: string } {
  if (value === null || value === undefined || value === '') return {}
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? { configId: value } : {}
  }
  if (typeof value !== 'string') return {}
  // 复合格式：按第一个冒号切（model 名只含 -/_ 等，不含 :）
  const colonIdx = value.indexOf(':')
  if (colonIdx > 0) {
    const idStr = value.slice(0, colonIdx).trim()
    const modelStr = value.slice(colonIdx + 1).trim()
    const id = Number(idStr)
    const out: { configId?: number; model?: string } = {}
    if (Number.isFinite(id) && id > 0) out.configId = id
    if (modelStr) out.model = modelStr
    return out
  }
  // 纯数字字符串
  const id = Number(value)
  return Number.isFinite(id) && id > 0 ? { configId: id } : {}
}

/**
 * 检测 prompt 是否包含非英文字符
 */
export function hasNonEnglishChars(text: string): boolean {
  return /[^\x00-\x7F]/.test(text)
}

/**
 * 剥掉推理模型输出的思考/反思/推理块 — 多个 provider (DeepSeek/MiniMax-M3/QwQ 等) 都会输出
 * <think>...</think> / <reflection>...</reflection> / <reasoning>...</reasoning>。
 * 这些块不应该进入发给上游图片/视频 API 的 prompt (会污染画面 / 触发审核 / 浪费 token)。
 *
 * 集中放在 helper, 让 translateImagePromptToEnglish / translateVideoPromptToEnglish
 * 与 utils/prompt-sanitizer.ts#extractPromptFromLLM 共用同一份剥离规则, 避免一处防护一处漏。
 */
export function stripReasoningBlocks(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<reflection>[\s\S]*?<\/reflection>/gi, '')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
    // QA msg-20261010-014 ISSUE-014 Fix 2: LLM 经常用 ```json ... ``` markdown fence 包裹 JSON 输出
    //   (LLM 系统 prompt 说 '严格 JSON', 但实际还是 markdown), 剥 fence 后再 JSON.parse
    .replace(/^\s*```(?:json)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim()
}

/**
 * 通用 prompt 翻译入口 — 调用 text provider LLM, 完成防护 (think 块剥离 / reasoning 禁用 / 截断降级)。
 *
 * @param userPrompt — 待翻译的原始 prompt
 * @param systemPrompt — 调用方提供的翻译指令 (image vs video 不同, 见下方两个包装函数)
 * @returns 清洗后的英文翻译; 任何失败路径 (无 text config / HTTP 错 / 空内容 / 截断) 都 fallback 原 prompt,
 *   保证上游生图链路不被打断。
 */
/**
 * Sprint 16 QA msg-20261021-073: 翻译/对齐调用的超时 + 重试策略。
 *
 * 背景: 30s 硬超时 + 零重试, MiniMax-M3 偶发慢响应 (实测 id=180 跑了 30.099s 才被掐断)
 *   就会 fallback 回原中文 prompt —— 对齐 (A2) 完全没跑, integrated 描述跟时间轴继续互相矛盾,
 *   用户观感就是「错角色说台词」。
 *   本函数还兼着 sprint-16 的描述/时间轴对齐职责, 比普通翻译更重, 30s 偏紧。
 *
 * 超时值参考同项目其它 LLM 链路: scene-intention.ts 60s, storyboard-planner-service 420s。
 * 这里取 120s (用户 2026-10-21 拍板) —— 正常路径 13s 左右返回, 超时只在真的慢的时候才吃到,
 * 不拖正常流程。
 *
 * 全部可用 env 覆盖 (不设就用默认值):
 *   PROMPT_TRANSLATION_TIMEOUT_MS      默认 120000
 *   PROMPT_TRANSLATION_MAX_RETRIES     默认 1
 *   PROMPT_TRANSLATION_RETRY_GAP_MS    默认 3000
 *   PROMPT_TRANSLATION_MODEL           默认不覆盖 (用 active text config 的模型);
 *                                     填了则只用这个模型做翻译/对齐, 不影响拆解/音色等其它链路
 */
const PROMPT_TRANSLATION_TIMEOUT_MS = Number(process.env.PROMPT_TRANSLATION_TIMEOUT_MS || 120_000)
const PROMPT_TRANSLATION_MAX_RETRIES = Number(process.env.PROMPT_TRANSLATION_MAX_RETRIES || 1)
const PROMPT_TRANSLATION_RETRY_GAP_MS = Number(process.env.PROMPT_TRANSLATION_RETRY_GAP_MS || 3_000)
/**
 * max_tokens 预算。
 *
 * 2600 → 8192 (sprint-16 QA msg-20261021-074): 实测 (历史配置名 M3.1-Flash-Preview) 返回
 *   finish_reason=length + content="" + reasoning_content 塞满 —— 2600 全被 thinking 吃了,
 *   正文一个字没输出。对齐任务比纯翻译重 (要按时间轴重写描述), thinking 更长。
 *   同项目其它 MiniMax 调用: prompt-sanitizer 3000 (任务简单得多), scene-intention 131072,
 *   planner 32768/49152。8192 是个够用又不夸张的档。
 */
const PROMPT_TRANSLATION_MAX_TOKENS = 8192

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * 选翻译/对齐这次调用用哪个 config。
 *
 * Sprint 16 (用户 2026-10-21 提出): 视频 prompt 翻译这步自 sprint-16 起还要兼做
 * 「描述/说话时间轴对齐」, 是个改写任务, 但走的是 text 配置的 MiniMax-M3 (推理模型),
 * 正常 13s, 偶发 30s+ (QA msg-20261021-073 id=180 就是这么超时的)。
 *
 * 而 'sanitizer' 这个 serviceType 的定位本来就是「专门放一个给 prompt 改写用的快模型」
 * (原始设计是 deepseek-chat, 不输出 thinking 块; 用户当时配的是历史配置名 MiniMax-M3.1-Flash-Preview,
 *   2026-12-08 起全局统一用正式名 MiniMax-M3.1-Flash)。
 * 视频 prompt 翻译/对齐跟生图 prompt 去敏改写是同一类活 —— 都是「按约束改写 prompt 结构」。
 *
 * 所以这里优先用 sanitizer 配置 (快模型), 没有就回退 text 配置。
 * ⚠️ 两条都指向 api.minimaxi.com (llm-debug 实测: 597 次 minimaxi 请求 = 491 次 M3 + 106 次
 *    M3.1-Flash), 所以同 host 同 key, 只是模型名不同。
 *
 * 开关: env PROMPT_TRANSLATION_FAST=0 可以关掉, 强制走 text 配置 (MiniMax-M3)。
 */
function resolvePromptLLMConfigCandidates(
  preferFast: boolean,
): Array<{ config: AIConfig; source: 'sanitizer' | 'text' | 'translate' }> {
  const out: Array<{ config: AIConfig; source: 'sanitizer' | 'text' | 'translate' }> = []
  // ★ msg-20261218-003: 用户显式选的「LLM 翻译模型」永远排第一（全局设置, 不跟随 active text 漂移）
  pushUniqueCandidate(out, getTranslateOverrideConfig(), 'translate')
  if (preferFast) {
    const fast = getActiveConfig('sanitizer', { silent: true })
    pushUniqueCandidate(out, fast as any, 'sanitizer')
  }
  pushUniqueCandidate(out, getActiveConfig('text') as any, 'text')
  // ★ msg-20261218-002: 再兜【其它】 active text 配置（按 priority 降序），最多凑 3 条。
  //   目的: 主配置额度耗尽/429 时自动换一条能用的（例如百炼），而不是整条链路失败。
  for (const cfg of listActiveTextConfigs()) {
    if (out.length >= 3) break
    pushUniqueCandidate(out, cfg, 'text')
  }
  return out
}



/**
 * ★ msg-20261218-003 (piweb 修改): 全局「LLM 翻译模型」(global_default_models.service_type='translate')。
 *
 * 用途: 生图前的【中译英】+ 生图 prompt 的【去敏改写】都用它（用户拍板: 两条链路都要受影响）。
 * 值格式 = 复合值 "configId:modelName"（跟 image/video 的全局默认一致）。
 * 失效即返回 null（配置被停用/删除）⇒ 调用方自动退回 sanitizer → text 的既有候选链。
 */
export function getTranslateOverrideConfig(): AIConfig | null {
  const preset = getGlobalDefaultModel('translate')
  if (!preset?.configId) return null
  const cfg = getConfigById(preset.configId)
  if (!cfg) return null
  return { ...cfg, model: preset.model || cfg.model }
}

/**
 * ★ msg-20261218-002 (piweb 修改): 列出【所有】active text 配置（按 priority 降序）。
 *
 * 为什么需要：翻译/去敏的候选链原来只有 sanitizer + 【一条】active text。
 *   2026-12-17 实测：MiniMax 额度耗尽（429 / "已达到 Token Plan 用量上限 (2056)"）时，
 *   生图前的「中译英」直接 all-configs-failed → CharacterImage 中止 → 生图失败；
 *   用户明明已经配了可用的百炼文本配置，却因为候选链只有一条而完全用不上。
 *   ⇒ 候选链补成 sanitizer → active text → 其它 active text（去重，最多 3 条）。
 */
function listActiveTextConfigs(): AIConfig[] {
  const rows = db.select().from(schema.aiServiceConfigs)
    .where(eq(schema.aiServiceConfigs.serviceType, 'text')).all()
    .filter(r => r.isActive)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0))
  const out: AIConfig[] = []
  for (const r of rows) {
    let models: string[] = []
    try { models = JSON.parse(r.model || '[]') } catch { models = [] }
    const model = Array.isArray(models) ? (models[0] || '') : ''
    if (!r.apiKey || !model) continue
    out.push({ provider: r.provider || '', baseUrl: r.baseUrl, apiKey: r.apiKey, model, configId: r.id })
  }
  return out
}

/** 同一份配置（baseUrl + model 都相同）只放一次 */
function pushUniqueCandidate(
  out: Array<{ config: AIConfig; source: 'sanitizer' | 'text' | 'translate' }>,
  config: AIConfig | null | undefined,
  source: 'sanitizer' | 'text' | 'translate',
) {
  if (!config?.apiKey || !config?.model) return
  if (out.some(c => c.config.model === config.model && c.config.baseUrl === config.baseUrl)) return
  out.push({ config, source })
}

/**
 * 翻译/对齐调用的主入口。
 *
 * 候选配置按顺序试, 第一个成功的就用它:
 *   1) sanitizer 配置 (快模型, MiniMax-M3.1-Flash; 历史配置名 M3.1-Flash-Preview) —— 只在 preferFastConfig 时启用
 *   2) text 配置 (MiniMax-M3) —— 兜底, 永远在候选里
 *
 * ⚠️ 为什么要兜底 (QA msg-20261021-074 实测): 快模型在本任务上会返回
 *   finish_reason=length + content="" (thinking 吃光 token 预算) —— 不是网络问题, 是模型适配问题。
 *   所以快模型失败【必须】自动回退 text 配置, 而不是直接 fallback 原 prompt。
 *   实测 id=179 用 text 配置 (MiniMax-M3) 13s 成功, 是本任务的已知good baseline。
 */
async function callTextLLMForPrompt(
  userPrompt: string,
  systemPrompt: string,
  opts?: { preferFastConfig?: boolean },
): Promise<string> {
  const candidates = resolvePromptLLMConfigCandidates(!!opts?.preferFastConfig)
  if (!candidates.length) {
    logTaskWarn('PromptTranslation', 'text-config-missing', { reason: 'skipping translation, using original prompt' })
    return userPrompt
  }

  let lastReason = 'unknown'
  for (let ci = 0; ci < candidates.length; ci++) {
    const { config, source } = candidates[ci]
    const result = await requestPromptLLM(config, source, userPrompt, systemPrompt, ci, candidates.length)
    if (result.ok) return result.text
    lastReason = result.reason
  }

  logTaskWarn('PromptTranslation', 'all-configs-failed', {
    reason: lastReason,
    candidates: candidates.map(c => c.source),
    hint: '所有候选配置都没产出可用结果, 本次用原 prompt (翻译/对齐没跑成)',
  })
  return userPrompt
}

/**
 * ★ msg-20260730-027: 严格模式的 LLM 调用 —— 失败【抛错】，不静默回落。
 *
 * ★ 与 callTextLLMForPrompt 的差别（027 单 AC6）：
 *   callTextLLMForPrompt 失败时返回原文（prompt 翻译场景能接受：宁可英文也别不出图）；
 *   台词翻译场景不行 —— 静默回落 = 韩语音色拿中文台词去念 = 用户反馈的那个 bug 原地复发。
 *   ⇒ 这里把失败抛给调用方，由调用方把失败暴露到配音页（可重试）。
 *
 * 底座与既有翻译链路完全一致：同一批候选配置（translate → sanitizer 快模型 → text）、
 * 同一套重试/超时/日志 ⇒ 计费口径不变（走用户配的【LLM 翻译模型】）。
 */
export async function callTextLLMStrict(userPrompt: string, systemPrompt: string): Promise<string> {
  const candidates = resolvePromptLLMConfigCandidates(true)
  if (!candidates.length) {
    throw new Error('没有可用的 LLM 配置（LLM 翻译模型 / 去敏 / 文本 三处都没配）')
  }

  let lastReason = 'unknown'
  for (let ci = 0; ci < candidates.length; ci++) {
    const { config, source } = candidates[ci]
    const result = await requestPromptLLM(config, source, userPrompt, systemPrompt, ci, candidates.length)
    if (result.ok) {
      const text = String(result.text || '').trim()
      if (text) return text
      lastReason = 'empty-output'
      continue
    }
    lastReason = result.reason
  }

  throw new Error(`LLM 调用失败（全部候选都不行）：${lastReason}`)
}

/**
 * 用某一个 config 调一次 LLM (含同配置内的 retry)。返回 ok=false 时由调用方换下一个 config。
 */
async function requestPromptLLM(
  config: AIConfig,
  source: 'sanitizer' | 'text' | 'translate',
  userPrompt: string,
  systemPrompt: string,
  configIndex: number,
  configCount: number,
): Promise<{ ok: boolean; text: string; reason: string }> {
  const url = getTextChatCompletionsUrl(config)
  const model = process.env.PROMPT_TRANSLATION_MODEL?.trim() || config.model || 'agnes-2.0-flash'
  // 日志底座: 排查「是慢还是失败」靠这几个数, 不用再去翻 llm-debug-*.log
  const logMeta = {
    provider: config.provider,
    configSource: source,
    configIndex,
    configCount,
    model,
    systemLen: systemPrompt.length,
    userLen: userPrompt.length,
    maxTokens: PROMPT_TRANSLATION_MAX_TOKENS,
    timeoutMs: PROMPT_TRANSLATION_TIMEOUT_MS,
  }

  let lastReason = 'unknown'
  for (let attempt = 0; attempt <= PROMPT_TRANSLATION_MAX_RETRIES; attempt++) {
    const startedAt = Date.now()
    let resp: Response
    try {
      // ★ msg-20261208-034 (AC6/AC8/AC10): 删掉假字段 extra_body.reasoning (从来没生效) ⇒ 改发顶层
      //   reasoning_effort=low (按模型家族门控); 官方接口用 4xx 拒参数时自动重试一次不带该参数的请求
      const { resp: fetched, retriedWithoutEffort } = await fetchWithReasoningEffortFallback(
        fetch,
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${config.apiKey}`,
          },
          signal: AbortSignal.timeout(PROMPT_TRANSLATION_TIMEOUT_MS),
        },
        {
          model,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
          temperature: 0,
          max_tokens: PROMPT_TRANSLATION_MAX_TOKENS,
        },
        { model, tier: REASONING_EFFORT_BY_CHAIN.promptTranslation, provider: config.provider },
      )
      resp = fetched
      if (retriedWithoutEffort) {
        logTaskWarn('PromptTranslation', 'reasoning-effort-rejected-retry', {
          ...logMeta, status: resp.status, model,
          hint: '官方接口用 4xx 拒了 reasoning_effort ⇒ 已自动重试一次不带该参数的请求',
        })
      }
    } catch (err: any) {
      const elapsedMs = Date.now() - startedAt
      lastReason = `http-threw:${err?.message || String(err)}`
      logTaskWarn('PromptTranslation', 'http-threw', {
        ...logMeta,
        elapsedMs,
        attempt,
        willRetry: attempt < PROMPT_TRANSLATION_MAX_RETRIES,
        error: err?.message || String(err),
      })
      // 网络/超时 → 同配置内重试
      if (attempt < PROMPT_TRANSLATION_MAX_RETRIES) {
        await sleepMs(PROMPT_TRANSLATION_RETRY_GAP_MS)
        continue
      }
      return { ok: false, text: '', reason: lastReason }
    }

    const elapsedMs = Date.now() - startedAt
    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      // 5xx / 429 是可重试的 (服务端抖 / 限流); 其它 4xx (鉴权/参数) 重试没有意义
      const retryable = resp.status >= 500 || resp.status === 429
      lastReason = `http-${resp.status}`
      logTaskWarn('PromptTranslation', 'translation-failed', {
        ...logMeta,
        elapsedMs,
        attempt,
        status: resp.status,
        retryable,
        willRetry: retryable && attempt < PROMPT_TRANSLATION_MAX_RETRIES,
        error: errText.slice(0, 200),
      })
      if (retryable && attempt < PROMPT_TRANSLATION_MAX_RETRIES) {
        await sleepMs(PROMPT_TRANSLATION_RETRY_GAP_MS)
        continue
      }
      return { ok: false, text: '', reason: lastReason }
    }

    let data: any
    try {
      data = await resp.json() as any
    } catch (err: any) {
      lastReason = 'response-not-json'
      logTaskWarn('PromptTranslation', 'response-not-json', {
        ...logMeta,
        elapsedMs,
        attempt,
        willRetry: attempt < PROMPT_TRANSLATION_MAX_RETRIES,
        error: err?.message || String(err),
      })
      if (attempt < PROMPT_TRANSLATION_MAX_RETRIES) {
        await sleepMs(PROMPT_TRANSLATION_RETRY_GAP_MS)
        continue
      }
      return { ok: false, text: '', reason: lastReason }
    }

    const choice = data?.choices?.[0]
    const raw = choice?.message?.content?.trim() || ''
    const finishReason = choice?.finish_reason
    if (!raw) {
      // 空正文 —— 多半是 reasoning 模型把 token 预算全花在 thinking 上 (finish_reason=length)。
      //   同配置重试没用 (temperature=0 + 同样输入 = 同样输出), 直接换下一个 config。
      lastReason = finishReason === 'length'
        ? 'empty-content-token-budget-exhausted'
        : 'empty-content'
      logTaskWarn('PromptTranslation', 'empty-translation', {
        ...logMeta,
        elapsedMs,
        attempt,
        finishReason: finishReason || null,
        hasReasoningContent: !!choice?.message?.reasoning_content,
        reason: 'no content in response',
        hint: finishReason === 'length'
          ? 'thinking 吃光了 max_tokens 预算 (正文为空) —— 换模型或加大 PROMPT_TRANSLATION_MAX_TOKENS'
          : undefined,
      })
      return { ok: false, text: '', reason: lastReason }
    }
    // 截断防护: max_tokens 触顶时不要用半截翻译 (后半段可能是中文残留 + 拼回去反而更糟)
    //   重试没用 (temperature=0 + 同样输入 = 同样输出), 所以不重试
    if (finishReason === 'length') {
      lastReason = 'truncated'
      logTaskWarn('PromptTranslation', 'truncated-fallback', {
        ...logMeta,
        elapsedMs,
        attempt,
        rawLen: raw.length,
        hint: 'max_tokens 触顶, 提高 PROMPT_TRANSLATION_MAX_TOKENS 或换更省 token 的模型',
      })
      return { ok: false, text: '', reason: lastReason }
    }
    // 二次防护: 即使模型没被 reasoning 禁用参数拦住 (provider 不支持), 也手动剥 think 块
    const cleaned = stripReasoningBlocks(raw)
    if (!cleaned) {
      lastReason = 'all-think-stripped'
      logTaskWarn('PromptTranslation', 'all-think-stripped', { ...logMeta, elapsedMs, attempt, reason: 'cleaned output empty' })
      return { ok: false, text: '', reason: lastReason }
    }
    logTaskProgress('PromptTranslation', 'translated', { ...logMeta, elapsedMs, attempt, outLen: cleaned.length })
    return { ok: true, text: cleaned, reason: 'ok' }
  }

  return { ok: false, text: '', reason: lastReason }
}

/**
 * 图片 prompt 翻译 — 用于角色图 / 场景图 / 道具图 / 分镜首尾帧。
 *
 * 跟视频不同, 图片 prompt 完全没有「中文对白」或「H3 三段式」需要保留,
 * 目标就是干净纯英文视觉描述, 给英文 diffusion 模型 (Grsai GPT/Nano Banana/Hailuo) 用。
 *
 * 旧 translatePromptToEnglish (video 专用 system) 误被 image 路径复用时, 模型因看不到
 * H3 / XML 等预期结构而困惑, 触发 chain-of-thought 输出 <think> 块泄露到最终 prompt
 * (2026-09-18 bug report) — 拆函数后两边 system prompt 各管各的, 不会再误触发 reasoning。
 */
export async function translateImagePromptToEnglish(prompt: string): Promise<string> {
  // ★ Sprint 31 追加 (PM msg-20261102-137): <screen_text> 块里是【画面里要显示的文字】
  //   (订单备注 / 门牌号) —— 它必须留在【原语言】, 否则画面上的中文线索读不出来。
  //   这是 'Do NOT preserve any Chinese' 的唯一例外。
  //   ★ 只有 prompt 里真的有 <screen_text> 块时才追加 → 其余 prompt 的 system prompt 逐字不变。
  const screenRule = hasScreenText(prompt)
    ? ' EXCEPTION: any [[SCREENTEXTn]] placeholder marks ON-SCREEN TEXT — keep that placeholder token EXACTLY as given; do NOT translate it, do NOT renumber it, do NOT drop it, and do NOT invent replacement text for it.'
    : ''
  const systemPrompt = (
    'You are translating an AI image generation prompt into fluent English. '
    + 'Preserve all concrete visual details: face / appearance / outfit / scene / lighting / color '
    + '/ camera angle / style tokens (cinematic, anamorphic, shallow DOF, etc.). '
    + 'Output ONLY the English translation — no commentary, no explanation, no thinking blocks. '
    + 'Do NOT preserve any Chinese in the output; the entire result should be English.'
    + screenRule
  )
  return callTextLLMForPrompt(prompt, systemPrompt)
}

/**
 * 视频 prompt 翻译 — 用于 storyboard video generation (H3 三段式 video_prompt)。
 *
 * 必须保留:
 *   - H3 三段式英文 header: 'Integrated multimodal description:', 'Overall soundscape:',
 *     'Non-diegetic music:'
 *   - XML 标签: <n>0-3s</n> 时间戳, <location>X</location>, <role>X</role>, <voice>X</voice>
 *   - 中文对白 (开口:'...' / <d>...</d> 内部) — 不能翻译成英文, 演员要照原语言念
 *   - 删掉 speaker 前缀 (如 "年轻人:" 应被剥掉, 只保留台词)
 */
/**
 * 视频 prompt 的翻译契约 —— 由【prompt 模板】提供 (PromptTemplate.generation.videoTranslate)。
 *
 * ★ Sprint 24 fix_1 (PM msg-20261026-102): 翻译器的 system prompt 原来硬编码了
 *   general 的三段式 ("Integrated multimodal description:" / "Overall soundscape:" /
 *   "Non-diegetic music:") → H3 模板的官方四段 (subject_definitions / detailed_description /
 *   overall_soundscape / non_diegetic_music) 每次翻译都被【重排】成三段 →
 *   injectH3 找不到 'detailed_description:' 段 → 对白块/首帧锚点/承接句全部兜底追加到 prompt 末尾。
 *   (实测 2026-10-26 16:56 drama 16 ep16 sb#7: 翻译后 3131 字符, 四个 H3 段名一个都不在)
 *
 * 不填这个契约 = general 的默认行为 (三段式 + Sprint 16 的描述/时间轴对齐) —— 逐字不变。
 */
export interface VideoTranslateContract {
  /** 必须原样保留的段标题 (带冒号); 顺序 = 输出顺序 */
  sectionHeaders: string[]
  /** 必须原样保留的引用标签 (如 <Subject N> / <Picture N>); 不许重编号/丢失 */
  preserveTags?: string[]
  /**
   * 是否做 Sprint 16 的「描述/说话时间轴对齐」。
   * H3 = false —— H3 用 <d>[Chinese]…</d> 对白块, 没有 general 的 <n>0-3秒：</n> 时间轴
   * (generation.useDialogueTimeline=false), 套 general 的对齐逻辑会误导翻译器。
   */
  alignSpeakingSchedule?: boolean
}

/**
 * 翻译器共用的规则段 (标签保护 / 中文台词保护 / 剥 speaker 前缀)。
 *
 * ⚠️ general 的 system prompt 必须【逐字不变】(验收要求 general 零回归) ——
 *   所以这里的片段和 general 原串是一字一句对齐的, 改这段等于改 general 的翻译行为。
 */
const TRANSLATE_SHARED_RULES = (
  'Keep XML-style tags intact: <n>0-3s</n> and <n>0-3秒：</n> timecodes, <location>X</location>, '
  + '<role>X</role>, <voice>X</voice>. '
  + 'CRITICAL: the Chinese words inside 开口:\'...\' or <d>...</d> are the SPOKEN lines. '
  + 'They MUST stay in the ORIGINAL Chinese language — do NOT translate the spoken words. '
  + 'They stay Chinese because they must match the Chinese voice audio. '
  + 'Translate ONLY the surrounding action/description. '
  + 'Strip speaker name prefix (e.g. "年轻人:" before the line should be removed, keep only the spoken words). '
)

/** general 的时间轴对齐规则 (Sprint 16) */
const TRANSLATE_SCHEDULE_RULES = (
  'SPEAKING SCHEDULE (critical): the user text ends with schedule lines shaped like '
  + '<n>0-4秒：王秀兰开口:\'...\'</n>. '
  + 'IMPORTANT: these schedule lines are ALREADY in their final form — copy them VERBATIM. '
  + 'Do NOT translate them, do NOT change their speaker names, their timecodes or their dialogue text, '
  + 'and do NOT add or remove any schedule line. ONLY the surrounding description gets translated into English. '
  + 'Then make the description agree with the schedule: inside each schedule time range, the listed speaker '
  + 'is the one talking / moving their mouth; never describe a character who is speaking in the schedule as '
  + 'still, motionless, silent or not moving; and never describe a non-speaking character as talking. '
)

const TRANSLATE_OUTPUT_RULE = 'Output ONLY the English translation, no commentary, no thinking blocks.'

/** general 的翻译 system prompt (三段式 + 对齐) —— 逐字保持原样 */
const GENERAL_VIDEO_TRANSLATE_SYSTEM = (
  'You are translating AND aligning a video generation prompt for an AI video model. '
  + 'Preserve the three H3 sections exactly with their English headers: '
  + '"Integrated multimodal description:", "Overall soundscape:", "Non-diegetic music:". '
  + TRANSLATE_SHARED_RULES
  + TRANSLATE_SCHEDULE_RULES
  + TRANSLATE_OUTPUT_RULE
)

/** 按模板给的契约拼 system prompt (H3 用) */
function buildContractTranslateSystem(contract: VideoTranslateContract): string {
  const headers = contract.sectionHeaders.map((h) => `"${h}"`).join(', ')
  const keepTags = contract.preserveTags?.length
    ? `Keep these references intact: ${contract.preserveTags.join(', ')} (do NOT renumber them, do NOT drop them). `
    : ''
  const schedule = contract.alignSpeakingSchedule
    ? TRANSLATE_SCHEDULE_RULES
    : 'There is NO speaking schedule in this prompt and you must NOT create one. '
  return (
    'You are translating a video generation prompt for an AI video model. '
    + `Preserve these ${contract.sectionHeaders.length} sections exactly, in the same order, with their exact headers: ${headers}. `
    + 'Do NOT rename them, do NOT merge them, do NOT add markdown prefixes such as "### ". '
    + keepTags
    + TRANSLATE_SHARED_RULES
    + schedule
    + TRANSLATE_OUTPUT_RULE
  )
}

export async function translateVideoPromptToEnglish(
  prompt: string,
  opts?: { contract?: VideoTranslateContract },
): Promise<string> {
  // Sprint 16 (PM msg-20261020-072) 在原有翻译职责上加了「描述/说话时间轴对齐」:
  //   翻译本质就是改写整个 prompt, 让同一次调用顺手把 integrated 描述里的角色动作
  //   跟末尾的说话时间轴对齐 —— 等于白捡一次对齐, 不额外花 LLM 调用。
  //   不对齐的后果 (QA 2026-10-20 实测): 描述写 "Linda sits completely still" 而音频里
  //   Linda 在说话, H3 两个都看到了 -> 画面让另一个人动嘴, 音频是 Linda 的声音。
  //
  // ★ Sprint 24 fix_1: 有契约 (H3) → 按契约拼; 没契约 (general) → 原串逐字不变。
  const systemPrompt = opts?.contract
    ? buildContractTranslateSystem(opts.contract)
    : GENERAL_VIDEO_TRANSLATE_SYSTEM
  // 视频翻译兼做对齐, 用快模型 (见 resolvePromptLLMConfig 注释)。PROMPT_TRANSLATION_FAST=0 可关。
  const preferFast = process.env.PROMPT_TRANSLATION_FAST !== '0'
  return callTextLLMForPrompt(prompt, systemPrompt, { preferFastConfig: preferFast })
}

/**
 * @deprecated 拆分为 translateImagePromptToEnglish / translateVideoPromptToEnglish 后保留 1 个 commit 周期,
 * 下个 commit 删。当前转发到 image 版保持 image 路径行为不变 (旧实现本身就有这个行为)。
 *
 * 之所以保留 fallback 而不是直接删: 调用方不止 image/video (video-generation.ts 也用过),
 * 留个 grep 余地让外部 caller (如果有) 自己迁移。
 */
export async function translatePromptToEnglish(prompt: string): Promise<string> {
  return translateImagePromptToEnglish(prompt)
}
