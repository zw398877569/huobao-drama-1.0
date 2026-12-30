/**
 * Agent 聊天路由 — 非流式版本
 */
import { Hono } from 'hono'
import { streamSSE } from 'hono/streaming'
import { createAgent, validAgentTypes, getAgentEffectiveMaxTokens } from '../agents/index.js'
// ★ Sprint 48 T7 (PM msg-20261116-194): 识别"max_tokens 触顶 + 正文为空" → 报可读错误, 不静默返回空结果
import {
  extractUsage, detectTokenExhaustion, describeEmptyModelResult, describeUsage,
} from '../services/llm-token-guard.js'
import { parseConfigIdWithModel } from '../services/ai.js'
// ★ [piweb] msg-20261221-006: 拆解前置校验 —— 剧本没有「角色：台词」行时明确报错（防白跑 12 分钟拆解）
import { parseScriptDialogue } from '../services/dialogue-preservation.js'
import { runGenerateShotPrompts } from '../agents/tools/storyboard-tools.js'
import { runStep1, runStep2, runStep3, runAllStepsLegacy, getPlanningState, clearPlanningSteps } from '../services/storyboard-planner-service.js'
import { success, badRequest } from '../utils/response.js'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
import { db, schema } from '../db/index.js'
import { checkSplitStyleGate, STYLE_GATE_STATUS } from '../services/style-gate.js'
// ★ qa-20260730-002: 界面【语种】/【方言】筛选 ⇒ 传给 voice_assigner（候选音色只留筛选结果集合内）
import { getEpisodeAudioProvider, loadVoiceLibrary } from '../services/voice-library-db.js'
import { matchesVoiceFilter } from '../services/voice-filter.js'
import { eq } from 'drizzle-orm'
// ★ msg-20261214-007: 单镜重生成的身份判定（纯函数）
import { resolveSingleShotIdentity } from '../utils/single-shot-regen.js'
// Sprint 19 (PM msg-20261025-082) Task C: prompt 模板选择
import {
  getEpisodeTemplateId,
  invalidateEpisodeTemplateCache,
  resolveTemplateId,
} from '../prompt-templates/index.js'
import { now } from '../utils/response.js'

/**
 * 解析本次拆解用的 prompt 模板 id。
 *
 * - 传了 template_id → 以传入值为准 (本轮覆盖) 并落库到 episodes.prompt_template
 *   (这样下次进 wizard 能恢复这个选择);
 * - 没传 → 用 episode 已存的值 (老 episode 没这列 → 默认 general)。
 *
 * ⚠️ 未知 template_id 直接抛错 (由路由转成 400) —— 不能静默 fallback 到 general,
 *   否则前端传错 id 会"看起来选了新模板, 实际跑的是老模板", 极难查。
 */
/**
 * 解析本次拆解用的 prompt 模板, 并落库到 episodes.prompt_template。
 *
 * ★ Sprint 23 决策 3: 【切换模板时清掉 step2/step3】(step1 产物两种模板通用, 保留)。
 *   必须清的原因: step2 的输出格式跟模板绑定 —— general 的 step2 输出是
 *   permanent/description/plot_state 三段, H3 的是四段; 拿旧格式去 assemble 会拼出空 prompt。
 *   前端也会弹确认 ('切换提示词模板需要重新拆解…已有分镜会被替换')。
 */
async function resolveTemplateForEpisode(episodeId: number, templateId?: string | null): Promise<string> {
  const raw = templateId === undefined || templateId === null ? '' : String(templateId).trim()
  if (!raw) return getEpisodeTemplateId(episodeId)
  const tid = resolveTemplateId(raw)
  const prevTid = getEpisodeTemplateId(episodeId)   // ★ 旧值 (清缓存前读)
  db.update(schema.episodes)
    .set({ promptTemplate: tid, updatedAt: now() })
    .where(eq(schema.episodes.id, episodeId))
    .run()
  invalidateEpisodeTemplateCache(episodeId)
  if (prevTid && prevTid !== tid) {
    const cleared = await clearPlanningSteps(episodeId, ['step2', 'step3'])
    logTaskProgress('Agent', 'prompt-template-switched', {
      episodeId, from: prevTid, to: tid, cleared,
      hint: '切换模板 → 清掉 step2/step3 (step1 产物通用保留); 前端也会提示需要重新拆解',
    })
  }
  logTaskProgress('Agent', 'prompt-template-selected', { episodeId, templateId: tid })
  return tid
}

const app = new Hono()

function normalizeToolName(entry: any) {
  // ★ msg-20261217-006 (piweb 修改): 以前兜底到 entry?.type ⇒ 日志里 toolCalls 全是 "tool-call" / "tool-result",
  //   看不出到底调了哪几个工具 (2026-12-17 排查"提取角色变少"时为此多绕了一圈)。
  //   AI SDK v5 / Mastra 新版把工具名包在 payload 里 ⇒ 把这些位置都补上, 且【不再】回落到 type。
  return entry?.toolName
    || entry?.tool?.toolName
    || entry?.tool?.id
    || entry?.payload?.toolName
    || entry?.payload?.tool?.toolName
    || entry?.payload?.tool?.id
    || entry?.name
    || null
}

function normalizeToolResult(entry: any) {
  const result = entry?.result ?? entry?.output ?? entry?.data ?? entry?.payload?.result ?? entry?.payload?.output ?? null
  return typeof result === 'string' ? result : JSON.stringify(result)
}

/**
 * ★ [piweb] msg-20261221-006 — 拆解前置校验：剧本里到底有没有「角色：台词」行
 *
 * 背景（2026-12-21 实测 drama37/ep1）: 用户跳过「AI 改写」，剧本是一整段 630 字小说式叙述（0 个换行），
 *   `parseScriptDialogue` 按行解析 ⇒ 0 条台词 ⇒ step2 的 `ctx.script_dialogue` 为空（台词唯一来源）
 *   ⇒ 29 个镜头 dialogue 全空 ⇒ 配音页「0 条可生成配音」，而拆解已经白跑了 12 分钟。
 *
 * 策略：硬拦 + 可带 `allow_no_dialogue: true` 显式放行（纯动作/空镜集确实没台词）。
 */
function countScriptDialogueLines(episodeId: number): number {
  try {
    const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
    const script = String((ep as any)?.scriptContent || '')
    return parseScriptDialogue(script).length
  } catch {
    return -1   // 读不到就不拦（宁可放过）
  }
}

/**
 * 返回 409 响应体（调用方直接 return）。allow_no_dialogue=true ⇒ 返回 null（放行）。
 */
function guardScriptDialogueLines(body: any, episodeId: number): { code: number; message: string; error: string; style_code: string } | null {
  if (body?.allow_no_dialogue === true) return null
  const n = countScriptDialogueLines(episodeId)
  if (n !== 0) return null
  const message = '剧本里没有可识别的「角色：台词」行（当前剧本是连续叙述？）—— 台词是分镜/配音的来源，'
    + '继续拆解只会得到一集没有台词的分镜。建议先点「格式化（不改原文）」把叙述转成「角色：台词」每行一句，'
    + '或跑「AI 改写」，再回来拆解。（确实是无台词的空镜集可强制继续）'
  logTaskWarn('Agent', 'script-has-no-dialogue-lines', {
    episodeId,
    hint: '剧本台词行=0 ⇒ 拆解产物 dialogue 会全空 ⇒ 配音页 0 条。前端应引导先「格式化（不改原文）」或「AI 改写」；带 allow_no_dialogue=true 可强制继续',
  })
  return { code: 409, message, error: message, style_code: 'NO_DIALOGUE_LINES' }
}

// POST /agent/:type/chat — 非流式 Agent 对话
// POST /agent/storyboard_breaker/storyboard/:id — 重新生成本镜头(单镜头增量,不覆盖其他镜头)
app.post('/storyboard_breaker/storyboard/:id', async (c) => {
  const storyboardId = Number(c.req.param('id'))
  if (!storyboardId) {
    return badRequest(c, 'storyboard id is required')
  }
  const body = await c.req.json()
  const { drama_id, episode_id } = body
  if (!episode_id || !drama_id) {
    logTaskError('Agent', 'storyboard_breaker-incremental', { reason: 'missing drama_id or episode_id' })
    return badRequest(c, 'drama_id and episode_id are required')
  }

  // ★ msg-20261207-026: 拆解前置门 —— 未选画风不许启动拆解 (只拦「启动拆解」这一个动作;
  //   重刷提示词 / 生图 / 配音 / 合成 / 剧本改写 / 只读接口 一律不受影响)
  const styleGate = checkSplitStyleGate(Number(episode_id))
  if (styleGate.blocked) {
    logTaskWarn('Agent', 'storyboard_breaker-style-gate', { dramaId: drama_id, episodeId: episode_id })
    return c.json({ code: styleGate.status, message: styleGate.message, error: styleGate.message, style_code: styleGate.code }, STYLE_GATE_STATUS)
  }

  logTaskStart('Agent', 'storyboard_breaker-incremental', {
    dramaId: drama_id,
    episodeId: episode_id,
    storyboardId,
  })

  // incremental 模式:createAgent 只暴露 readStoryboardContext + updateStoryboard,防止 agent 误调 saveStoryboards 全量覆盖
  // ★ msg-20261214-007 (AC1): 把【被点的那一镜】传进 agent ⇒ 工具层限定只能改这一镜
  const agent = createAgent('storyboard_breaker', episode_id, drama_id, {
    toolsMode: 'incremental',
    singleShotStoryboardId: storyboardId,
  })
  if (!agent) {
    return badRequest(c, 'Agent not found')
  }

  // ★ msg-20261214-007 (AC2): 该镜的身份 —— 拆解层新增的镜(无对应剧本镜号)必须保持身份与位置,
  //   不得用"剧本第 N 镜"的内容顶替 ⇒ 提示里要写清【以它现有的 description 为依据重生成】。
  const [targetShot] = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.id, storyboardId)).all()
  const identity = resolveSingleShotIdentity(targetShot)
  const identityClause = identity.hasScriptCounterpart
    ? `- 该镜对应剧本第 ${identity.scriptShotNumber} 镜 ⇒ 保持它讲的那一件事(不要换成别的事件)`
    : `- ★ 该镜是【拆解层新增的镜】(无对应剧本镜号) ⇒ 保持它的身份与位置, 不得用"剧本第 N 镜"的内容顶替;
       请以它现有的 description 为依据重生成: ${identity.basisDescription || '(空)'}`

  const message = `请重新生成本镜头(id=${storyboardId})的所有 17 字段(标题、景别、机位、运镜、地点、时间、动作、结果、氛围、image_prompt、video_prompt、bgm_prompt、sound_effect、description、dialogue、duration、character_ids)。

注意:
- 这是单镜头增量更新,只能调 update_storyboard 修改 storyboard_id=${storyboardId},不要触碰其他任何镜头
  (★ 改成别的 storyboard_id 会被工具层直接拒绝)
${identityClause}
- 不要凭空创造新的 scene_id,只能从 read_storyboard_context 返回的 scenes 中选
- character_ids 只能从 read_storyboard_context 返回的角色中选
- video_prompt 必须把 dialogue 字段所有对白按时间顺序嵌入对应时间段
- 17 字段同全量模式的 4 轴 + 6 维 + 首帧延续约束`

  const startTime = performance.now()
  try {
    const result = await agent.generate(
      [{ role: 'user', content: message }],
      { maxSteps: 20 },
    )
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1)
    // ★ Sprint 48 T7: token 用量可观测 + 空结果守卫 (触顶 vs 正常空 要能区分)
    const usage = extractUsage(result)
    const maxTokens = getAgentEffectiveMaxTokens('storyboard_breaker')
    logTaskProgress('Agent', 'llm-token-usage', {
      agentType: 'storyboard_breaker', ...describeUsage(usage, maxTokens),
    })
    const tokenCheck = detectTokenExhaustion({ text: result.text, usage, maxTokens })
    if (tokenCheck.emptyOutput) {
      logTaskWarn('Agent', 'llm-empty-output', {
        agentType: 'storyboard_breaker', storyboardId,
        ...describeUsage(usage, maxTokens),
        reason: tokenCheck.reason, exhausted: tokenCheck.exhausted,
      })
      throw new Error(describeEmptyModelResult(tokenCheck))
    }
    logTaskSuccess('Agent', 'storyboard_breaker-incremental', { elapsedSeconds: elapsed, storyboardId })

    const toolCalls = result.toolCalls || []
    const toolResults = result.toolResults || []
    const normalizedToolCalls = toolCalls.map((tc: any) => ({
      toolName: normalizeToolName(tc),
      args: tc?.args ?? tc?.input ?? tc?.payload?.args ?? tc?.payload?.input ?? null,
    }))
    const normalizedToolResults = toolResults.map((tr: any) => ({
      toolName: normalizeToolName(tr),
      result: normalizeToolResult(tr),
    }))
    logTaskProgress('Agent', 'tool-summary', {
      agentType: 'storyboard_breaker-incremental',
      toolCalls: normalizedToolCalls.map((tc: any) => tc.toolName),
      toolResults: normalizedToolResults.map((tr: any) => tr.toolName),
    })
    logTaskPayload('Agent', 'storyboard_breaker-incremental tool-results', normalizedToolResults)
    return success(c, {
      type: 'done',
      text: result.text || '',
      storyboardId,
      toolCalls: normalizedToolCalls,
      toolResults: normalizedToolResults,
    })
  } catch (err: any) {
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1)
    logTaskError('Agent', 'storyboard_breaker-incremental', { storyboardId, elapsedSeconds: elapsed, error: err.message })
    console.error(err.stack || err)
    return badRequest(c, err.message || 'Agent execution failed')
  }
})

app.post('/:type/chat', async (c) => {
  const agentType = c.req.param('type')
  if (!validAgentTypes.includes(agentType)) {
    return badRequest(c, `Invalid agent type: ${agentType}`)
  }

  const body = await c.req.json()
  const { message, drama_id, episode_id } = body
  // ★ msg-20261217-004 (piweb 修改): 通用 agent 端点也接 text_config_id (复合 "configId:model") ——
  //   让【提取 / 改写 / 音色】跟分镜拆解一样能显式选模型 (剧集页「提取模型」下拉复用同一个 selectedTextConfigId)。
  //   不传 → 仍走 agent 配置 / active text config (历史行为不变)。
  const parsedTextConfig = parseConfigIdWithModel(body.text_config_id)
  const agentOpts: { textConfigId?: number; modelOverride?: string; voiceFilter?: { country?: string; dialect?: string } | null } = {}
  if (parsedTextConfig.configId) agentOpts.textConfigId = parsedTextConfig.configId
  if (parsedTextConfig.model) agentOpts.modelOverride = parsedTextConfig.model
  // ★ qa-20260730-002: 界面筛选（语种/方言）—— 不传 ⇒ 全部语种 ⇒ 行为与改动前完全一致
  const rawVoiceFilter = (body.voice_filter || body.voiceFilter || null) as any
  const voiceFilter = rawVoiceFilter
    ? { country: String(rawVoiceFilter.country || '').trim(), dialect: String(rawVoiceFilter.dialect || '').trim() }
    : null
  if (voiceFilter?.country) agentOpts.voiceFilter = voiceFilter

  logTaskStart('Agent', agentType, {
    dramaId: drama_id,
    episodeId: episode_id,
    message,
  })
  logTaskPayload('Agent', `${agentType} input`, body)

  if (!episode_id || !drama_id) {
    logTaskError('Agent', agentType, { reason: 'missing drama_id or episode_id' })
    return badRequest(c, 'drama_id and episode_id are required')
  }

  // ★ msg-20261207-026: 拆解前置门 —— 未选画风不许启动拆解。
  //   这条通用 chat 路由里只有 storyboard_breaker 带写库工具 (saveStoryboards) = 真拆解 ⇒ 只拦它;
  //   script_rewriter (剧本改写) / extractor (抽取) / voice_assigner (音色) 一律不拦 (PM AC6)。
  if (agentType === 'storyboard_breaker') {
    const styleGate = checkSplitStyleGate(Number(episode_id))
    if (styleGate.blocked) {
      logTaskWarn('Agent', 'storyboard_breaker-style-gate', { dramaId: drama_id, episodeId: episode_id })
      return c.json({ code: styleGate.status, message: styleGate.message, error: styleGate.message, style_code: styleGate.code }, STYLE_GATE_STATUS)
    }
  }

  const agent = createAgent(agentType, episode_id, drama_id, agentOpts)
  if (!agent) {
    logTaskError('Agent', agentType, { reason: 'agent not found' })
    return badRequest(c, 'Agent not found')
  }

  // 2026-09-28 QA msg-20260925-003 ISSUE-011 (P1): message 缺失时 agent.generate 抛 'role user must have content property'
  // 提前校验, 返 400 + 清晰错误, 不让 AI SDK 模糊错冒上来
  if (!message || (typeof message === 'string' && !message.trim())) {
    logTaskError('Agent', agentType, { reason: 'missing message', dramaId: drama_id, episodeId: episode_id })
    return badRequest(c, 'message is required (string with non-empty content)')
  }

  const startTime = performance.now()

  try {
    // ★★ 单 qa-20261127-003 B: 音色分配按【角色批次】执行 —— 每批 ≤4 个角色, 每批一个独立 agent 运行
    //   (A 已把 preview 的 base64 去掉; B 再保证单次 LLM 上下文有界, 7 角色不会挤爆窗口)
    //   ★ 某批失败不阻塞后续批次; 最终汇总未分配音色的角色 (绝不静默少人)
    let result: any
    if (agentType === 'voice_assigner') {
      // ★ qa-20260730-002: 显式筛选 ⇒ 候选音色为空 ⇒ 直接给可读错误
      //   （不跑 agent ⇒ 不写库、不清已有分配；前端也有一道同样的空集合守卫）
      if (voiceFilter?.country) {
        const provider = getEpisodeAudioProvider(Number(episode_id))
        const candidates = loadVoiceLibrary(provider).filter(v => matchesVoiceFilter(v, voiceFilter))
        if (!candidates.length) {
          const label = `${voiceFilter.country}${voiceFilter.dialect ? '·' + voiceFilter.dialect : ''}`
          logTaskWarn('Agent', 'voice-assign-empty-filter', {
            episodeId: episode_id, dramaId: drama_id, filter: label,
          })
          return badRequest(c, `当前筛选（${label}）下没有可用音色，未做任何改动 —— 请调整筛选或改为手动分配`)
        }
      }
      const all = db.select({ id: schema.characters.id, name: schema.characters.name, voiceStyle: schema.characters.voiceStyle })
        .from(schema.characters).where(eq(schema.characters.dramaId, drama_id)).all()
      const batches: typeof all[] = []
      for (let i = 0; i < all.length; i += 4) batches.push(all.slice(i, i + 4))
      logTaskProgress('Agent', 'voice-assign-batches', {
        episodeId: episode_id, dramaId: drama_id, totalCharacters: all.length,
        batches: batches.map((b, i) => ({ batch: i + 1, characters: b.map(c => `${c.name}(id=${c.id})`) })),
      })
      const texts: string[] = []
      const calls: any[] = []
      const toolResultList: any[] = []
      for (let bi = 0; bi < batches.length; bi++) {
        const b = batches[bi]
        const list = b.map(c => `${c.name}(id=${c.id})`).join('、')
        logTaskStart('Agent', 'voice-batch', { episodeId: episode_id, batch: bi + 1, totalBatches: batches.length, characterIds: b.map(c => c.id), names: b.map(c => c.name) })
        const batchAgent = createAgent(agentType, episode_id, drama_id, { voiceCharacterIds: b.map(c => c.id), ...agentOpts })
        const batchMsg = [
          `请为以下 ${b.length} 个角色分配音色 (★ 只处理这些角色, 其它角色由别的批次处理, 绝对不要动它们): ${list}。`,
          '要求: 每个角色必须先调 preview_voice_tts 试听 2-3 个候选 (每个角色最多 3 个; 记得传 character_id);',
          '某个候选试听失败就换下一个继续, 不要因此放弃整批;',
          '最终为这一批的【每个】角色都调 assign_voice (sample_text 用该角色真实台词)。',
        ].join('\n')
        try {
          if (!batchAgent) throw new Error('agent not found')
          const r: any = await batchAgent.generate([{ role: 'user', content: batchMsg }], { maxSteps: 20 })
          texts.push(`【批次 ${bi + 1}/${batches.length}: ${b.map(c => c.name).join('、')}】\n${r.text || ''}`)
          calls.push(...(r.toolCalls || []))
          toolResultList.push(...(r.toolResults || []))
          logTaskSuccess('Agent', 'voice-batch', { episodeId: episode_id, batch: bi + 1, characters: b.length })
        } catch (err: any) {
          logTaskWarn('Agent', 'voice-batch-failed', {
            episodeId: episode_id, batch: bi + 1, characterIds: b.map(c => c.id),
            error: err?.message || String(err),
            hint: '该批失败不阻塞后续批次; 未分配的角色会在最终汇总里列出',
          })
          texts.push(`【批次 ${bi + 1}/${batches.length}: ${b.map(c => c.name).join('、')}】失败: ${err?.message || String(err)}`)
        }
      }
      const after = db.select({ name: schema.characters.name, voiceStyle: schema.characters.voiceStyle })
        .from(schema.characters).where(eq(schema.characters.dramaId, drama_id)).all()
      const missing = after.filter(c => !c.voiceStyle)
      texts.push(missing.length
        ? `\n★ 最终未分配音色的角色: ${missing.map(c => c.name).join('、')} (原因见对应批次的失败信息)`
        : `\n★ 全部 ${after.length} 个角色均已分配音色`)
      logTaskProgress('Agent', 'voice-assign-summary', {
        episodeId: episode_id, total: after.length, assigned: after.length - missing.length,
        missing: missing.map(c => c.name), batches: batches.length,
      })
      result = { text: texts.join('\n\n'), toolCalls: calls, toolResults: toolResultList }
    } else {
      result = await agent.generate(
        [{ role: 'user', content: message }],
        { maxSteps: 20 },
      )
    }

    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1)
    // ★ Sprint 48 T7: token 用量可观测 + 空结果守卫 (触顶 vs 正常空 要能区分)
    const usage = extractUsage(result)
    const maxTokens = getAgentEffectiveMaxTokens(agentType)
    logTaskProgress('Agent', 'llm-token-usage', {
      agentType, ...describeUsage(usage, maxTokens),
    })
    const tokenCheck = detectTokenExhaustion({ text: result.text, usage, maxTokens })
    if (tokenCheck.emptyOutput) {
      logTaskWarn('Agent', 'llm-empty-output', {
        agentType, ...describeUsage(usage, maxTokens),
        reason: tokenCheck.reason, exhausted: tokenCheck.exhausted,
      })
      throw new Error(describeEmptyModelResult(tokenCheck))
    }
    logTaskSuccess('Agent', agentType, { elapsedSeconds: elapsed })

    // 收集所有 tool calls 和 results
    const toolCalls = result.toolCalls || []
    const toolResults = result.toolResults || []
    const normalizedToolCalls = toolCalls.map((tc: any) => ({
      toolName: normalizeToolName(tc),
      args: tc?.args ?? tc?.input ?? tc?.payload?.args ?? tc?.payload?.input ?? null,
    }))
    const normalizedToolResults = toolResults.map((tr: any) => ({
      toolName: normalizeToolName(tr),
      result: normalizeToolResult(tr),
    }))

    logTaskProgress('Agent', 'tool-summary', {
      agentType,
      toolCalls: normalizedToolCalls.map((tc: any) => tc.toolName),
      toolResults: normalizedToolResults.map((tr: any) => tr.toolName),
    })
    logTaskPayload('Agent', `${agentType} tool-results`, normalizedToolResults)

    return success(c, {
      type: 'done',
      text: result.text || '',
      toolCalls: normalizedToolCalls,
      toolResults: normalizedToolResults,
    })
  } catch (err: any) {
    const elapsed = ((performance.now() - startTime) / 1000).toFixed(1)
    logTaskError('Agent', agentType, { elapsedSeconds: elapsed, error: err.message })
    console.error(err.stack || err)
    return badRequest(c, err.message || 'Agent execution failed')
  }
})

// GET /agent/:type/debug
app.get('/:type/debug', async (c) => {
  const agentType = c.req.param('type')
  if (!validAgentTypes.includes(agentType)) return badRequest(c, 'Invalid agent type')
  return success(c, { agent_type: agentType, valid: true })
})

// ─── 两阶段分镜拆解 ────────────────────────────────────────────────────────────

// POST /agent/storyboard_breaker/planning — V4 架构: 老 endpoint 保留 (向后兼容)
// 内部 redirect 到 runAllStepsLegacy (auto mode, 跳过 user review). 老 UI 老按钮 'AI 拆解分镜' 用户无感.
// SSE 协议兼容老前端 (event: status / progress / done / error 跟旧版相同).
app.post('/storyboard_breaker/planning', async (c) => {
  const body = await c.req.json()
  const { drama_id, episode_id } = body
  if (!episode_id || !drama_id) {
    return badRequest(c, 'drama_id and episode_id are required')
  }

  // ★ msg-20261207-026: 拆解前置门 —— 未选画风不许启动拆解 (只拦「启动拆解」这一个动作;
  //   重刷提示词 / 生图 / 配音 / 合成 / 剧本改写 / 只读接口 一律不受影响)
  const styleGate = checkSplitStyleGate(Number(episode_id))
  if (styleGate.blocked) {
    logTaskWarn('Agent', 'storyboard_breaker-style-gate', { dramaId: drama_id, episodeId: episode_id })
    return c.json({ code: styleGate.status, message: styleGate.message, error: styleGate.message, style_code: styleGate.code }, STYLE_GATE_STATUS)
  }

  // Sprint 6 PM msg-20260930-001 Task B — text_config_id 可选 (用户测 DeepSeek 分镜)
  // 复合格式 "configId:modelName" 或纯数字 configId; null 时走 getActiveConfig('text') fallback
  const parsed = parseConfigIdWithModel(body.text_config_id)
  const opts: { textConfigId?: number; modelOverride?: string; templateId?: string } = {}
  if (parsed.configId) opts.textConfigId = parsed.configId
  if (parsed.model) opts.modelOverride = parsed.model
  // Sprint 19: 模板 id (未知 id → 400, 不静默 fallback)
  let templateId: string
  try {
    templateId = await resolveTemplateForEpisode(episode_id, body.template_id)
  } catch (err: any) {
    return badRequest(c, err?.message || '未知的 prompt 模板')
  }
  opts.templateId = templateId

  // ★ [piweb] msg-20261221-006: 剧本没有台词行 ⇒ 明确报错（防白跑整轮拆解后再发现配音页 0 条）
  const noDialogue1 = guardScriptDialogueLines(body, Number(episode_id))
  if (noDialogue1) return c.json(noDialogue1, 409)

  logTaskStart('Agent', 'storyboard_breaker-planning-v4', {
    dramaId: drama_id, episodeId: episode_id,
    textConfigId: opts.textConfigId ?? null,
    modelOverride: opts.modelOverride ?? null,
    templateId,
    note: 'V4 老 endpoint redirect to 3-step service (auto mode)',
  })

  return streamSSE(c, async (stream) => {
    const startTime = performance.now()
    try {
      // V4 架构: 老 endpoint 内部调 runAllStepsLegacy 连续跑 3 步 (跳过 user review)
      //   SSE event 跟旧版兼容 (status / done), 老前端解析逻辑不变.
      const result = await runAllStepsLegacy({
        dramaId: drama_id, episodeId: episode_id,
        textConfigId: opts.textConfigId, modelOverride: opts.modelOverride,
        templateId: opts.templateId,
        onProgress: async (p) => {
          // 把 p 字段放在前面, 显式 phase/status/tip 后覆盖 (避免 TS2783 'phase specified more than once')
          await stream.writeSSE({
            event: 'status',
            data: JSON.stringify({ ...p, phase: p.phase, status: p.status, tip: p.tip ?? '' }),
          }).catch(() => { /* SSE 已关闭, 静默 */ })
        },
      })
      const elapsed = ((performance.now() - startTime) / 1000).toFixed(1)
      const totalDuration = result.shot_details.reduce((s, d) => s + (d.duration || 10), 0)
      logTaskSuccess('Agent', 'storyboard_breaker-planning-v4', { elapsedSeconds: elapsed })

      await stream.writeSSE({
        event: 'done',
        data: JSON.stringify({
          phase: 'planning',
          status: 'done',
          shotCount: result.shot_plan.length,
          totalDuration,
          densityWarnings: 0,
          safetyWarnings: 0,
          elapsed,
          createdStoryboardIds: result.createdStoryboardIds,
        }),
      })
    } catch (err: any) {
      // 2026-09-28 QA msg-20260925-007 ISSUE-015 (P2): M3 安全过滤触发 (input new_sensitive (len) 风格)
      //   不是 dev bug, 是 M3 对输入触发 content filter. 给清晰 hint + SSE event, 避免误以为是 dev bug
      const errMsg = err?.message || String(err)
      const isSafetyFilter = /new_sensitive|input.*sensitive|content_policy|safety_filter|policy_violation|敏感/i.test(errMsg)
      if (isSafetyFilter) {
        logTaskWarn('Agent', 'm3-safety-filter-rejection', {
          error: errMsg,
          hint: 'M3 对当前输入触发安全过滤. 检查: 1) 上游脚本是否含敏感词 (鲜血/武器/死亡/燃烧) 2) agent 系统 prompt 是否有敏感示例 3) 考虑改用 deepseek-chat (sanitizer 专用配置)'
        })
        await stream.writeSSE({
          event: 'error',
          data: JSON.stringify({
            type: 'm3-safety-filter',
            message: errMsg,
            hint: 'M3 安全过滤. 检查输入或换模型 (见 flow log warn)'
          }),
        })
      } else {
        logTaskError('Agent', 'storyboard_breaker-planning-v4', { error: errMsg })
        await stream.writeSSE({
          event: 'error',
          data: JSON.stringify({ message: errMsg }),
        })
      }
    } finally {
      await stream.close()
    }
  })
})

// POST /agent/storyboard_breaker/planning/step1 — V4 wizard interactive mode
// 跑 step1 LLM plan, 存 episodes.planning_data.step1, 返回 shot_plan JSON
// body: { drama_id, episode_id, text_config_id? }
app.post('/storyboard_breaker/planning/step1', async (c) => {
  const body = await c.req.json()
  const { drama_id, episode_id } = body
  if (!episode_id || !drama_id) {
    return badRequest(c, 'drama_id and episode_id are required')
  }

  // ★ msg-20261207-026: 拆解前置门 —— 未选画风不许启动拆解 (只拦「启动拆解」这一个动作;
  //   重刷提示词 / 生图 / 配音 / 合成 / 剧本改写 / 只读接口 一律不受影响)
  const styleGate = checkSplitStyleGate(Number(episode_id))
  if (styleGate.blocked) {
    logTaskWarn('Agent', 'storyboard_breaker-style-gate', { dramaId: drama_id, episodeId: episode_id })
    return c.json({ code: styleGate.status, message: styleGate.message, error: styleGate.message, style_code: styleGate.code }, STYLE_GATE_STATUS)
  }
  const parsed = parseConfigIdWithModel(body.text_config_id)
  const opts: { textConfigId?: number; modelOverride?: string; templateId?: string } = {}
  if (parsed.configId) opts.textConfigId = parsed.configId
  if (parsed.model) opts.modelOverride = parsed.model
  // Sprint 19: 模板 id (未知 id → 400, 不静默 fallback)
  try {
    opts.templateId = await resolveTemplateForEpisode(episode_id, body.template_id)
  } catch (err: any) {
    return badRequest(c, err?.message || '未知的 prompt 模板')
  }

  // ★ [piweb] msg-20261221-006: 同上 —— step1 是拆解入口，先拦
  const noDialogue2 = guardScriptDialogueLines(body, Number(episode_id))
  if (noDialogue2) return c.json(noDialogue2, 409)

  try {
    const result = await runStep1({
      dramaId: drama_id, episodeId: episode_id, ...opts,
    })
    return success(c, {
      shot_plan: result.shot_plan,
      total_duration: result.total_duration,
      scene_distribution: result.scene_distribution,
    })
  } catch (err: any) {
    logTaskError('Agent', 'storyboard_breaker-planning-step1', { error: err?.message || String(err) })
    return badRequest(c, err?.message || 'step1 failed')
  }
})

// POST /agent/storyboard_breaker/planning/step2 — V4 wizard interactive mode (Q4 B 拍板)
// 跑 step2 LLM details, 存 episodes.planning_data.step2, 返回 shot_details JSON
// body: { drama_id, episode_id, text_config_id?, shot_plan? }  (shot_plan 可选, 传则覆盖 planning_data.step1)
app.post('/storyboard_breaker/planning/step2', async (c) => {
  const body = await c.req.json()
  const { drama_id, episode_id, shot_plan } = body
  if (!episode_id || !drama_id) {
    return badRequest(c, 'drama_id and episode_id are required')
  }

  // ★ msg-20261207-026: 拆解前置门 —— 未选画风不许启动拆解 (只拦「启动拆解」这一个动作;
  //   重刷提示词 / 生图 / 配音 / 合成 / 剧本改写 / 只读接口 一律不受影响)
  const styleGate = checkSplitStyleGate(Number(episode_id))
  if (styleGate.blocked) {
    logTaskWarn('Agent', 'storyboard_breaker-style-gate', { dramaId: drama_id, episodeId: episode_id })
    return c.json({ code: styleGate.status, message: styleGate.message, error: styleGate.message, style_code: styleGate.code }, STYLE_GATE_STATUS)
  }
  const parsed = parseConfigIdWithModel(body.text_config_id)
  const opts: { textConfigId?: number; modelOverride?: string; shotPlanOverride?: any[]; templateId?: string } = {}
  if (parsed.configId) opts.textConfigId = parsed.configId
  if (parsed.model) opts.modelOverride = parsed.model
  if (Array.isArray(shot_plan)) opts.shotPlanOverride = shot_plan
  // Sprint 19: 模板 id (未知 id → 400, 不静默 fallback)
  try {
    opts.templateId = await resolveTemplateForEpisode(episode_id, body.template_id)
  } catch (err: any) {
    return badRequest(c, err?.message || '未知的 prompt 模板')
  }

  try {
    const result = await runStep2({
      dramaId: drama_id, episodeId: episode_id, ...opts,
    })
    return success(c, { shot_details: result.shot_details })
  } catch (err: any) {
    logTaskError('Agent', 'storyboard_breaker-planning-step2', { error: err?.message || String(err) })
    return badRequest(c, err?.message || 'step2 failed')
  }
})

// POST /agent/storyboard_breaker/planning/step3 — V4 wizard interactive mode (Q5 A 拍板)
// step3 persist zod + DB 事务 (Task B 加), 写 episodes.planning_data.step3_storyboard_ids
// body: { drama_id, episode_id, shot_details? }  (shot_details 可选, 传则覆盖 planning_data.step2)
app.post('/storyboard_breaker/planning/step3', async (c) => {
  const body = await c.req.json()
  const { drama_id, episode_id, shot_details } = body
  if (!episode_id || !drama_id) {
    return badRequest(c, 'drama_id and episode_id are required')
  }

  // ★ msg-20261207-026: 拆解前置门 —— 未选画风不许启动拆解 (只拦「启动拆解」这一个动作;
  //   重刷提示词 / 生图 / 配音 / 合成 / 剧本改写 / 只读接口 一律不受影响)
  const styleGate = checkSplitStyleGate(Number(episode_id))
  if (styleGate.blocked) {
    logTaskWarn('Agent', 'storyboard_breaker-style-gate', { dramaId: drama_id, episodeId: episode_id })
    return c.json({ code: styleGate.status, message: styleGate.message, error: styleGate.message, style_code: styleGate.code }, STYLE_GATE_STATUS)
  }
  const opts: { shotDetailsOverride?: any[]; templateId?: string } = {}
  if (Array.isArray(shot_details)) opts.shotDetailsOverride = shot_details
  // Sprint 19: 模板 id (未知 id → 400, 不静默 fallback)
  try {
    opts.templateId = await resolveTemplateForEpisode(episode_id, body.template_id)
  } catch (err: any) {
    return badRequest(c, err?.message || '未知的 prompt 模板')
  }

  try {
    const result = await runStep3({
      dramaId: drama_id, episodeId: episode_id, ...opts,
    })
    return success(c, { createdStoryboardIds: result.createdStoryboardIds })
  } catch (err: any) {
    logTaskError('Agent', 'storyboard_breaker-planning-step3', { error: err?.message || String(err) })
    return badRequest(c, err?.message || 'step3 failed')
  }
})

// GET /agent/storyboard_breaker/planning/state — V4 wizard 重进 modal 时恢复进度 (PM msg-20261010-027 Part B)
//   返回 step1_plan / step2_details / step3_storyboard_ids / current_step
//   frontend openWizard 先 await fetchState, 不需要从 step 1 重跑 LLM
app.get('/storyboard_breaker/planning/state', async (c) => {
  const url = new URL(c.req.url)
  const dramaId = Number(url.searchParams.get('drama_id'))
  const episodeId = Number(url.searchParams.get('episode_id'))
  if (!dramaId || !episodeId) {
    return badRequest(c, 'drama_id and episode_id are required (query params)')
  }
  try {
    const state = await getPlanningState({ dramaId, episodeId })
    return success(c, state)
  } catch (err: any) {
    logTaskError('Agent', 'storyboard_breaker-planning-state', { error: err?.message || String(err) })
    return badRequest(c, err?.message || 'state fetch failed')
  }
})


// POST /agent/storyboard_breaker/execute — 阶段 2: 直接写入（不经过 LLM）
// shot_plan 由前端/用户提供，直接调代码侧函数生成 17 字段并保存
app.post('/storyboard_breaker/execute', async (c) => {
  const body = await c.req.json()
  const { drama_id, episode_id, shot_plan, replace } = body
  if (!episode_id || !drama_id || !shot_plan) {
    return badRequest(c, 'drama_id, episode_id, and shot_plan are required')
  }

  // ★ msg-20261207-026: 拆解前置门 —— 未选画风不许启动拆解 (只拦「启动拆解」这一个动作;
  //   重刷提示词 / 生图 / 配音 / 合成 / 剧本改写 / 只读接口 一律不受影响)
  const styleGate = checkSplitStyleGate(Number(episode_id))
  if (styleGate.blocked) {
    logTaskWarn('Agent', 'storyboard_breaker-style-gate', { dramaId: drama_id, episodeId: episode_id })
    return c.json({ code: styleGate.status, message: styleGate.message, error: styleGate.message, style_code: styleGate.code }, STYLE_GATE_STATUS)
  }

  logTaskStart('Agent', 'storyboard_breaker-execute', { dramaId: drama_id, episodeId: episode_id, shotCount: shot_plan.length })

  return streamSSE(c, async (stream) => {
    try {
      await stream.writeSSE({ event: 'status', data: JSON.stringify({ phase: 'execute', status: 'running' }) })

      const startTime = performance.now()
      const result = await runGenerateShotPrompts({
        episodeId: episode_id,
        dramaId: drama_id,
        shot_plan,
        keepExisting: replace === false,
        onProgress: ({ shot, total }) => {
          void stream.writeSSE({ event: 'progress', data: JSON.stringify({ shot, total, tip: `正在生成镜头 #${shot}/${total}` }) })
        },
      })
      const elapsed = ((performance.now() - startTime) / 1000).toFixed(1)

      logTaskSuccess('Agent', 'storyboard_breaker-execute', { elapsedSeconds: elapsed, ...result })
      await stream.writeSSE({
        event: 'done',
        data: JSON.stringify({ phase: 'execute', status: 'done', ...result, elapsed }),
      })
    } catch (err: any) {
      logTaskError('Agent', 'storyboard_breaker-execute', { error: err.message })
      await stream.writeSSE({ event: 'error', data: JSON.stringify({ message: err.message }) })
    } finally {
      await stream.close()
    }
  })
})

export default app
