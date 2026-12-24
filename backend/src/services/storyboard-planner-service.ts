/**
 * Storyboard Planner 3 步 Service (V4 架构, PM msg-20261010-003)
 *
 * 替代老的 1 步 endpoint 黑盒:
 *   - 老 /storyboard_breaker/planning 内部 redirect 到这里的 runAllStepsLegacy (auto mode, 跳过 user review)
 *   - 新 /storyboard_breaker/planning/step1/2/3 三个 endpoint 走 interactive wizard mode
 *     (用户每步能调参数/改 prompt, 完成后调下一步)
 *
 * 复用 Sprint 8 V3:
 *   - 5 维 enum 强约束 (PERMANENT_TRAITS_CATEGORIES) — step2 LLM 输出 schema 强制分流
 *   - salvageImagePromptPermanent fallback — step3 写 DB 前 salvage enum 边界外字符
 *   - V3ImagePromptPermanentSchema — step2 zod 校验 + step3 拼 imagePrompt 文本
 *
 * State machine (episodes.planning_data JSON):
 *   { step1_done_at, step1_plan, step2_done_at, step2_details, step3_done_at, step3_storyboard_ids }
 *   - step1 失败 → step1_done_at 空, 重跑 step1
 *   - step2 失败 → step1_plan 保留 (不重跑), 重跑 step2
 *   - step3 失败 → step2_details 保留 (不重跑), 重跑 step3
 *
 * 老 drama 8 ep 8 planning_data NULL 兼容, 老 endpoint 走 V3 拼接路径, 0 兼容成本.
 */
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { logTaskPayload, logTaskProgress, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
import { getConfigById, getTextChatCompletionsUrl, getTextConfig, type AIConfig } from './ai.js'
// Sprint 11 (PM msg-20261016-001 Task A + msg-20261016-002 R1/R2/R3):
//   V4 三步新链路接入共享模块 — 旧 agent 路径 (storyboard-tools.ts) 已改用同一份实现。
//   - ensureH3ThreePartPrompt: 补 H3 三段式 header (背景音少的根因)
//   - applyDurationPolicy: 时长体系 (因子估算 → 钩子/过渡 → Σ 收敛)
// Sprint 16 Bug-B: 台词嵌入 (V4 planner 路径此前漏了, 跟老全量路径对齐)
// Sprint 19 (PM msg-20261025-082): prompt 模板抽象层
//   step1/step2 的 prompt 文本 + schema + Step3 的组装规则 + 生成期注入, 全部由模板提供;
//   通用逻辑 (时长体系 / dialogue 规范化 / character_ids 恢复 / DB 落库) 留在这里不动。
import { getEpisodeTemplateId, getTemplate, resolveTemplateId } from '../prompt-templates/index.js'
import { Step1Schema, Step2Schema } from '../prompt-templates/schemas.js'
import type { ShotDetailsItem, ShotPlanItem } from '../prompt-templates/types.js'
export { Step1Schema, Step2Schema, ShotDetailsItemSchema } from '../prompt-templates/schemas.js'
export type { ShotDetailsItem, ShotPlanItem } from '../prompt-templates/types.js'
// Sprint 18 (QA msg-20261021-078): 台词角色白名单 + 落库前规范化
import { normalizeDialogueForStorage } from '../utils/dialogue-parser.js'
// ★ Sprint 47 T9 (PM msg-20261115-188): 拆解阶段的台词 floor 校验 (与 T5 收敛下界同一个常量)
import { checkDialogueFloor, formatDialogueFloorViolations, fixDialogueFloorDurations, VIDEO_MAX_DURATION, CHINESE_SPEECH_RATE } from '../constants/shot-type-baseline.js'
// ★ Sprint 48 T2 (PM msg-20261116-194): 拆解产出的台词必须原样引用剧本 (逐句比对)
import { checkDialogueVerbatim, formatVerbatimViolations, parseScriptDialogue, findUnassignedScriptLines, normalizeShotDialogueSpeakers, splitSpeakerLine } from './dialogue-preservation.js'
// ★ [piweb] msg-20261221-008: 别名参与「说话人 → 角色」匹配（改名不改剧本也能对上）
import { collectCharacterMatchNames, canonicalSpeakerName } from '../utils/character-alias.js'
// ★ [piweb] msg-20261221-011: 短剧本不再用硬编码 100s 目标时长 (会逼模型把动作拆碎凑时长)
import { auditShotPlanDuration, deriveTargetDurationFromScript, MIN_TARGET_SECONDS, MIN_SHOT_PLAN_COUNT, MIN_SHOT_SECONDS } from './target-duration-estimator.js'
// ★ [piweb] msg-20261222-009（单4）: 把场景密度档注入 step2 —— 让模型知道这场该快切还是慢推
import { computeSceneDensityMap, isLikelyMultiBeatShot } from './shot-duration-rules.js'
import { INTENTION_TEMPLATES, type DramaticFunctionKey } from '../agents/director-intent-templates.js'
// ★ [piweb] msg-20261222-003 (P3): 动作 beat 进行中不许插环境空镜（否则打斗被劈成几截）
import { removeEmptyShotsBetweenActionShots } from './action-beat-filler-guard.js'
// ★ msg-20261224-001: splitMultiBeatShot = 「一镜一个 beat」的可判定落地（纯函数, 复用既有动作线索词表）
import { detectMotionSignals, splitMultiBeatShot } from '../utils/static-shot-policy.js'
// ★ msg-20261202-008: 台词【出处】校验 (画面描述混进 dialogue → 一次终止, 不再白烧 LLM 预算)
import { findDescriptionLeaks, formatDescriptionLeakError, parseRealScriptDialogue } from './dialogue-provenance.js'
// ★ msg-20261203-002: 【同一句台词被分配到多镜】的独立检查 (逐字校验是逐句命中口径, 抓不到这种形态)
import { detectDuplicateDialogueAssignments, formatDuplicateDialogueError } from './dialogue-duplication.js'
// ★ qa-20261130-002: step2 逐字校验不通过时【只重生成不合规的那几镜】(局部重试, 不再整包重来)
import {
  decideStep2Retry, buildStep2LocalRetryPrompt, mergeStep2LocalRetryDetails,
  type Step2LocalRetryScope,
} from './step2-local-retry.js'
// ★ msg-20261130-003: 台词时长闸门也纳入局部重试 (阶梯: 只重问题镜 → 带相邻镜 → 报错让人改剧本)
import {
  planStep2DurationLocalRetry, buildStep2DurationLocalRetryPrompt, isStep2DurationScope,
  decideStep2DurationRound, findStep2DurationOverflows,
  type Step2DurationOverflow,
} from './step2-duration-local-retry.js'
// ★ msg-20261130-006 T2: 时长闸门【局部重试耗尽】时的错误消息 (其它分支一字不变; 多返回一镜的分支说清真实原因)
import {
  buildStep2DurationGateError, pickStep2ExtraShots,
} from './step2-duration-error-message.js'
import { resolveSpeakerWhitelist } from '../utils/speaker-whitelist.js'
// ★ msg-20261208-034 (AC7): 思考深度控制的唯一判定口径 (抽成共享工具, 不复制第二份)
import {
  supportsReasoningEffort,
  resolveReasoningEffort,
  fetchWithReasoningEffortFallback,
  isParameterRejectedStatus,
  REASONING_EFFORT_BY_CHAIN,
} from '../utils/reasoning-effort.js'
// ★ msg-20261216-001 (piweb 修改): provider 输出上限收敛 (纯模块, 不连库)
import { resolveTextMaxOutputTokens } from './text-provider-endpoint.js'
// Sprint 17 (PM msg-20261021-076): V4 重构丢失的 17 条影视规则 —— 规则本体在 utils/storyboard-rules.ts
import { findLeakedProps, resolveEffectiveCharacterIds } from '../utils/storyboard-rules.js'
// ★ msg-20261208-033: 「本镜画面里有谁」判据 (纯函数, 零 import)
import {
  buildOffScreenSpeakerIndex,
  resolveOffScreenSpeakers,
  filterOffScreenCharacterIds,
  resolveVisibleCategories,
  applyVisibilityAndOffScreenToPermanent,
  serializeOffScreenSpeakers,
  promptSpeakerLabel,
  stripOffScreenMarkersFromDialogue,
  // ★ msg-20261208-035: 「（画外）」只修饰声音来源 —— 是否出镜按本镜画面描述判
  resolveShotVisibility,
  resolveOnScreenLinkPlan,
} from '../utils/shot-visibility.js'
// ★ msg-20261213-007: 【不写角色名的可见身影指代】机械判定 (纯函数) —— 漏绑兜底
import { detectUnnamedVisiblePresence } from '../utils/shot-unnamed-presence.js'
// ★ msg-20261205-016: 过渡镜 permanent 剔人物外貌项 + 拆解链路产镜级道具关联 (都是零 import 纯函数)
import { stripTransitionPersonAppearanceTraits } from '../utils/transition-permanent-traits.js'
import { associatePropsToShots, buildShotVisualText } from '../utils/storyboard-prop-association.js'
// ★ msg-20261214-004 (AC1): 本镜地点兜底（location 空 ⇒ 取本镜所在场景的 location）
import { resolveShotLocation } from '../utils/video-camera-timeline.js'
// ★ msg-20261214-009 (AC9): 剧本显式构图/出场约束的保留与正向化判定（纯函数）
import {
  checkCompositionConstraintsPreserved,
  // ★ [piweb] msg-20261222-015: 散文剧本兜底（无「第N镜」标记时按单角色镜补正向句）
  extractScriptCompositionConstraints,
} from '../utils/script-composition-constraint.js'
import { parseScriptShots } from '../utils/composition-constraint-enforce.js'
// ★ [piweb] msg-20261222-016: 构图约束按文本定位（散文剧本也能精确落点）
import { locateConstraintShots } from '../utils/composition-constraint-locate.js'
// ★ msg-20261214-013: 剧本显式构图约束的【代码层后补/注入】（纯函数）+ step2 分批生成（AC4）
import { enforceCompositionConstraints, applyEnforcedConstraints } from '../utils/composition-constraint-enforce.js'
import { buildStep2Chunks, buildStep2ChunkPrompt, mergeChunkDetails, MAX_SHOTS_PER_STEP2_CALL } from './step2-chunked.js'
// ★ msg-20261214-010: 一镜多形态时, image_prompt 只拼【实体出镜】形态的 traits（纯函数判定）
import { selectPhysicalForms, decideTraitPlan } from '../utils/shot-physical-forms.js'
import { checkFormIdentityVisible } from '../utils/shot-form-identity-check.js'
// ★ msg-20261218-022: 多形态镜的【中文描述必须能指名该形态】(治上游: 写回描述 ⇒ 归属判定自然判得出)
import { nameFormsInDescription } from '../utils/shot-form-naming.js'
import {
  resolveVoiceOnlyRoles,
  resolveOnScreenRoleNames,
  collectVoiceOnlyPropLightSourceViolations,
  rewriteVoiceOnlyPropLighting,
} from '../utils/shot-voice-only-prop-light.js'
import {
  applyDurationPolicy,
  resolveShotDurationSec,
  evaluateDurationDeviation,
  // ★ msg-20261213-010: 向上取整到 3 秒 (时长取整口径)
  roundUpToSegment,
  getEpisodeTargetSeconds,
  alignEpisodeTargetDuration,
  isCliffhangerScene,
} from './shot-duration.js'
import { salvageImagePromptPermanent, salvageShotPlanArray } from './llm-schema-validator.js'
// ★ 单 qa-20261127-004: H3 non_diegetic_music 按镜头兜底
import { defaultMissingNonDiegeticMusic, validateShotCameraTimeline } from '../prompt-templates/minimax-h3.js'
// ★ Sprint 33 T2 (PM msg-20261103-140): 过渡镜的校验层后处理 (纯函数)
import { normalizeTransitionPlan, buildTransitionMap, applyTransitionDurationOverride } from '../utils/transition-shot.js'
// ★ msg-20261204-011 (spec §0~§9): 分镜拆解规则的纯函数层
//   T2 dialogue_id / T3 画面描述禁区 / T4 时长结算新口径 —— 全部规则都在这一个模块里定义。
import {
  buildScriptDialogueIndexFromScriptLines,
  mapShotDialogueToScript,
  detectSpecDuplicateDialogueById,
  detectSpecCrossShotSplitsById,
  formatSpecR1Error,
  formatSpecR2Error,
  sanitizeVisualDesc,
  settleSpecDurations,
  computeSpecBudgetSum,
  computeSpecDialogueFloor,
  buildSpecFillerShotDetail,
  computePlanDialogueSeconds,
  countSpecChars,
  SPEC_MAX_DURATION,
  SPEC_TRANSITION_DURATION,
  SPEC_S5_INTENT_FUNCTIONS,
  type SpecShot,
} from './storyboard-split-spec.js'
// ★ msg-20261208-035 (AC8~AC12): 剧本镜来源解析 + 内容驱动 target 口径 (纯函数层)
import {
  resolveScriptShotSources,
  computeContentDrivenTargetSeconds,
} from './storyboard-script-source.js'
// ★ msg-20261204-011 T5: 过渡镜按规则插入 (§9) —— applyRuleTransitions 与 findMissingTransitions 同源
import { applyRuleTransitions } from '../utils/transition-shot.js'
import { stripReasoningBlocks } from './ai.js'

// Sprint 11 QA msg-20261016-067 Bug-D: 默认 max_tokens 32768 → 49152
//   修前: drama 13 step1 首次跑 max_tokens 触顶 (completionTokens=32768 = 上限),
//         finishReason='length' → 靠 sprint 27 的自动 retry (×2 → 65536) 救回来,
//         但首次那 6-10 分钟白烧 (用户等一轮失败才看到成功)。
//   修后: 首次就给 1.5x 预算 (32768→49152), 大幅降低首次触顶概率;
//         retry ×2 兜底保留 (触顶时 → 98304), 极端 case 仍有容错。
//   为什么选 49152 而不是直接 131072:
//     - 用户 2026-10-16 拍板"最小调整", 131072 会显著抬高单次成本且多数场景用不到;
//     - 根因是 reasoning_effort=medium 让 reasoning_tokens 占预算, 属配置问题不是上限问题
//       (真要治本应调 reasoning_effort, 但那会改变 LLM 输出质量, 不属本次修复范围)。
const DEFAULT_MAX_TOKENS = 49152

/** 减半重试的下限 (再低 JSON 必被截断, 不如直接报错) */
const PLANNER_MIN_MAX_TOKENS = 4096

/**
 * ★ msg-20261216-001 (piweb 修改): 百炼/qwen 等 provider 的单次输出上限 < DEFAULT_MAX_TOKENS → 先收敛再发。
 *   收敛表在 services/text-provider-endpoint.ts (纯模块, 可被断言脚本直接测)。
 */
function resolvePlannerMaxTokens(config: AIConfig, requested: number): number {
  return resolveTextMaxOutputTokens(config.provider, requested)
}

// ─── Planning Data Storage ──────────────────────────────────────────────

export interface PlanningData {
  step1_done_at?: string
  step1_plan?: ShotPlanItem[]
  /** ★ [piweb] msg-20261222-012: step1 实际用的目标时长（step3 与展示都读它，避免"两个 target"） */
  step1_target?: number
  step2_done_at?: string
  step2_details?: ShotDetailsItem[]
  step3_done_at?: string
  step3_storyboard_ids?: number[]
}

export async function getPlanningData(episodeId: number): Promise<PlanningData> {
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
  if (!ep) throw new Error(`Episode ${episodeId} not found`)
  if (!ep.planningData) return {}
  try {
    return JSON.parse(ep.planningData) as PlanningData
  } catch {
    logTaskWarn('StoryboardPlanner', 'planning-data-parse-failed', { episodeId, raw: ep.planningData?.slice(0, 100) })
    return {}
  }
}

export async function savePlanningData(episodeId: number, partial: PlanningData): Promise<void> {
  const existing = await getPlanningData(episodeId)
  const merged: PlanningData = { ...existing, ...partial }
  db.update(schema.episodes)
    .set({ planningData: JSON.stringify(merged), updatedAt: now() })
    .where(eq(schema.episodes.id, episodeId))
    .run()
}

/**
 * Sprint 23 (PM msg-20261027-095 决策 3): 清掉指定步骤的中间态。
 *
 * 切换 prompt 模板时用:
 *   - step1 的产物 (shot_plan) 两种模板通用 → 【保留】
 *   - step2 的输出格式跟模板绑定 (general 的 permanent/description/plot_state 三段
 *     vs H3 的 subject_definitions/detailed_description/overall_soundscape/non_diegetic_music 四段)
 *     → 必须清, 否则 step3 拿旧格式去 assemble 会拼出空 prompt
 *     (general 的 assemble 读 permanent/description/plot_state, H3 的输出里没有这三段)
 *
 * ⚠️ 这里【只清 planning_data 里的标记】, 【不动 storyboards 表】——
 *   已落库的分镜要等重跑 step3 才被替换 (step3 persist 是 DELETE+INSERT 重建)。
 *   中间态 = 库里还是旧分镜 + 标记被清空 → 此时直接生成视频会用旧模板的 prompt,
 *   所以前端在切模板时会提示"需要重新拆解 (step1/step2 会重跑), 已有分镜会被替换"。
 */
export async function clearPlanningSteps(
  episodeId: number,
  steps: Array<'step2' | 'step3'>,
): Promise<boolean> {
  const existing = await getPlanningData(episodeId)
  const next: PlanningData = { ...existing }
  let changed = false
  if (steps.includes('step2')) {
    if (next.step2_done_at !== undefined) { delete next.step2_done_at; changed = true }
    if (next.step2_details !== undefined) { delete next.step2_details; changed = true }
  }
  if (steps.includes('step3')) {
    if (next.step3_done_at !== undefined) { delete next.step3_done_at; changed = true }
    if (next.step3_storyboard_ids !== undefined) { delete next.step3_storyboard_ids; changed = true }
  }
  if (!changed) return false
  db.update(schema.episodes)
    .set({ planningData: JSON.stringify(next), updatedAt: now() })
    .where(eq(schema.episodes.id, episodeId))
    .run()
  return true
}

// ─── Context Read (跟 readStoryboardContext tool 同源) ────────────────

interface StoryboardContext {
  episodeId: number
  dramaId: number
  script: string
  scenes: Array<{ id: number; location: string; time: string; prompt: string; image_url: string }>
  characters: Array<{
    id: number; name: string; role: string; description: string
    appearancePermanent: string; personality: string; voice_style: string
  }>
  // ★ msg-20261205-016 项2: 本集道具 (episode_props) —— 拆解链路用它产镜级道具关联
  props: Array<{ id: number; name: string }>
  existingStoryboards: Array<{ storyboardNumber: number; title: string }>
  targetDuration: number | null
}

export async function readStoryboardContextForPlanner(
  episodeId: number,
  dramaId: number,
): Promise<StoryboardContext> {
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
  if (!ep) throw new Error(`Episode ${episodeId} not found`)
  const script = ep.scriptContent || ep.content || ''

  const charLinks = db.select().from(schema.episodeCharacters)
    .where(eq(schema.episodeCharacters.episodeId, episodeId)).all()
  const sceneLinks = db.select().from(schema.episodeScenes)
    .where(eq(schema.episodeScenes.episodeId, episodeId)).all()
  const linkedCharacterIds = new Set(charLinks.map(l => l.characterId))
  const linkedSceneIds = new Set(sceneLinks.map(l => l.sceneId))

  const chars = db.select().from(schema.characters)
    .where(eq(schema.characters.dramaId, dramaId)).all()
    .filter(c => !c.deletedAt)
    .filter(c => !linkedCharacterIds.size || linkedCharacterIds.has(c.id))
  const scns = db.select().from(schema.scenes)
    .where(eq(schema.scenes.dramaId, dramaId)).all()
    .filter(s => !s.deletedAt)
    .filter(s => !linkedSceneIds.size || linkedSceneIds.has(s.id))
  const existingStoryboards = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId)).all()
  // ★ msg-20261205-016 项2: 本集道具 (episode_props 关联的 props)
  //   —— 拆解链路据此产【镜级】道具关联 (storyboard_props), 不再只挂到集上。
  const propRows = db.select({ id: schema.props.id, name: schema.props.name, deletedAt: schema.props.deletedAt })
    .from(schema.episodeProps)
    .innerJoin(schema.props, eq(schema.props.id, schema.episodeProps.propId))
    .where(eq(schema.episodeProps.episodeId, episodeId))
    .all()
    .filter(p => !p.deletedAt)

  return {
    episodeId,
    dramaId,
    script,
    targetDuration: ep.targetDuration ?? null,
    scenes: scns.map(s => ({
      id: s.id, location: s.location, time: s.time,
      prompt: s.prompt || '', image_url: s.imageUrl || '',
    })),
    characters: chars.map(c => ({
      id: c.id, name: c.name, role: c.role || '',
      description: c.description || '',
      appearancePermanent: c.appearancePermanent || '',
      personality: c.personality || '',
      voice_style: c.voiceStyle || '',
    })),
    props: propRows.map(p => ({ id: p.id, name: p.name || '' })),
    existingStoryboards: existingStoryboards.map(sb => ({
      storyboardNumber: sb.storyboardNumber,
      title: sb.title || '',
    })),
  }
}

// ─── Model capability check (PM msg-20261012-038) ──────────────────────

/**
 * ★ msg-20261208-034 (AC7): 「是否支持思考深度控制」的判定搬到了共享工具
 *   backend/src/utils/reasoning-effort.ts (supportsReasoningEffort) —— 判定实现逐字不变,
 *   这里不再保留第二份 (AC7: 不许复制第二份)。
 */

// ─── LLM Call Helper (response_format=json_object) ────────────────────

async function callLLMJson<T>(
  config: AIConfig,
  systemPrompt: string,
  userPrompt: string,
  validator: z.ZodType<T>,
  opts: {
    retry?: number
    maxTokens?: number
    reasoningEffort?: 'low' | 'medium' | 'high' | 'max'
    ctx?: Record<string, unknown>
    /** Sprint 44 FIX-061: zod fail 后尝试 salvage 修复字段 (省 retry). 例: shot_plan action>500 → truncate */
    salvage?: (parsed: unknown) => unknown
    /**
     * ★ 单 qa-20261127-004: 【zod 校验前】的确定性归一化 (只做已知的、语义安全的兜底)。
     *   用它在 H3 step2 里给缺失的 non_diegetic_music 补 "N/A" → 连 zod-validation-failed 都不会出现,
     *   更不会整包 retry。其它字段一律不动 (缺了照旧失败)。
     */
    preprocess?: (parsed: unknown) => unknown
    /** ★ msg-20261216-001 (piweb 修改): max_tokens 被服务端 4xx 拒后的减半重试计数 (内部用, 最多 2 次) */
    maxTokensShrinkAttempt?: number
  } = {},
): Promise<T> {
  // QA msg-20261010-006 ISSUE-020: 兼容 MiniMax-M3 (新 OpenAI 兼容 API 经常把内容放在 reasoning_content 而非 content)
  // retry 1 次 (跟 ai.ts callTextLLMForPrompt fallback 思路一致, LLM 临时不可用时 retry, 不无限循环)
  // QA msg-20261010-014 ISSUE-014 Fix 4: retry 1 → 2, LLM think 耗尽 token 概率较高, 多给一次机会
  const maxRetries = opts.retry ?? 2
  const url = getTextChatCompletionsUrl(config)
  let lastError: Error | null = null

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    logTaskProgress('LLMCall', 'llm-request', {
      ...opts.ctx, attempt, provider: config.provider, model: config.model, url,
    })
    // ★ msg-20261216-001 (piweb 修改): 百炼等 provider 的单次输出上限 < DEFAULT_MAX_TOKENS → 先收敛再发
    const usedMaxTokens = resolvePlannerMaxTokens(config, opts.maxTokens ?? DEFAULT_MAX_TOKENS)
    let resp: Response
    try {
      // ─── 先在 fetch 外面构造 payload (statements 不能写在 object literal 里), 再传 JSON 字符串 ───
      // QA msg-20261012-038: 仅支持深度思考控制的模型才发 reasoning_effort, MiniMax-M3 (老模型) 不支持
      const payload: Record<string, unknown> = {
        model: config.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
        response_format: { type: 'json_object' },
        temperature: 0,
        // QA msg-20261010-033 sprint 27: max_tokens 16384 → 32768 (V3 step 2 输出 ~30KB)
        // Sprint 11 Bug-D: 32768 → DEFAULT_MAX_TOKENS (49152), 降低首次触顶概率
        // ★ msg-20261216-001: 再按 provider 收敛 (百炼 32768), 见 resolvePlannerMaxTokens
        max_tokens: usedMaxTokens,
      }
      // ★ msg-20261208-034 (AC6/AC8): 删掉假字段 extra_body.reasoning (从来没生效) ⇒ 发顶层 reasoning_effort;
      //   ★ storyboard-planner 保持现有档位不变 (默认 medium) —— 共享工具按模型家族门控 + 档位白名单。
      const plannerEffort = resolveReasoningEffort(
        config.model,
        opts.reasoningEffort ?? REASONING_EFFORT_BY_CHAIN.storyboardPlanner,
      )
      if (plannerEffort) {
        payload.reasoning_effort = plannerEffort
        logTaskProgress('LLMCall', 'reasoning-effort-applied', {
          ...opts.ctx, model: config.model, effort: plannerEffort,
        })
      }
      // ★ msg-20261208-034 (AC10): 官方接口用 4xx 拒了这个参数 ⇒ 自动重试一次【不带 reasoning_effort】的请求
      const { resp: fetched, retriedWithoutEffort } = await fetchWithReasoningEffortFallback(
        fetch,
        url,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${config.apiKey}`,
          },
          // ★ msg-20261217-010 (piweb 修改): 420s → 900s
          //   分批生成后单批仍可能很慢 (实测 ep43 chunk2 = 391s, 离 420s 只差 29s 余量, 随时被 abort)。
          //   前端单次上限已提到 1800s ⇒ 这里放宽到 900s, 让"慢"不至于变成"失败"。
          signal: AbortSignal.timeout(900_000),
        },
        payload,
        { model: config.model, tier: plannerEffort, provider: config.provider },
      )
      resp = fetched
      if (retriedWithoutEffort) {
        logTaskWarn('LLMCall', 'reasoning-effort-rejected-retry', {
          ...opts.ctx, model: config.model, status: resp.status,
          hint: '官方接口用 4xx 拒了 reasoning_effort ⇒ 已自动重试一次不带该参数的请求',
        })
      }
    } catch (err: any) {
      throw new Error(`LLM HTTP failed: ${err?.message || String(err)}`)
    }

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '')
      // ★ msg-20261216-001 (piweb 修改): 百炼/qwen 等模型的输出上限比我们发的低 → 400 InvalidParameter(max_tokens)
      //   ⇒ 错误里明确带 max_tokens 且还有减半空间时自动减半重试 (最多 2 次), 别把配置问题原样抛给用户
      const shrinkAttempt = opts.maxTokensShrinkAttempt ?? 0
      const looksLikeMaxTokensRejection = isParameterRejectedStatus(resp.status)
        && /max[_ ]?tokens|max_completion_tokens|invalid.?parameter|out of range|取值范围/i.test(errText)
      if (looksLikeMaxTokensRejection && shrinkAttempt < 2 && usedMaxTokens > PLANNER_MIN_MAX_TOKENS) {
        const nextMaxTokens = Math.max(PLANNER_MIN_MAX_TOKENS, Math.floor(usedMaxTokens / 2))
        logTaskWarn('LLMCall', 'json-max-tokens-rejected-retry', {
          ...opts.ctx, attempt, provider: config.provider, model: config.model,
          status: resp.status, oldMaxTokens: usedMaxTokens, newMaxTokens: nextMaxTokens,
          error: errText.slice(0, 200),
          hint: '服务端 4xx 拒了 max_tokens (该模型输出上限更低) ⇒ 自动减半重试',
        })
        return await callLLMJson(config, systemPrompt, userPrompt, validator, {
          ...opts, maxTokens: nextMaxTokens, maxTokensShrinkAttempt: shrinkAttempt + 1,
        })
      }
      throw new Error(`LLM ${resp.status}: ${errText.slice(0, 200)}`)
    }

    const data = await resp.json() as any
    logTaskProgress('LLMCall', 'json-response-received', {
      ...opts.ctx, attempt, provider: config.provider, model: config.model,
      status: resp.status, url,
    })
    // QA msg-20261010-014 ISSUE-014 Fix 3: 专门 catch finish_reason=length (max_tokens 截断) / content_filter (敏感词被拒)
            //   之前 status=200 finish_reason=length 视为成功, JSON.parse 失败才 throw, 错误信息只显示 raw content 看不出根因
            //   现在明确报错: truncated (建议减小 max_tokens 或分多步生成) / content filter (输入有敏感词)
            const finishReason = data?.choices?.[0]?.finish_reason
            const usage = data?.usage ?? {}
            if (finishReason === 'length') {
              lastError = new Error(`LLM response truncated (max_tokens=${data?.usage?.completion_tokens ?? '?'} 触顶, LLM 还在生成 content). 建议: 减小 max_tokens + 让 LLM 输出更紧凑, 或分多步生成`)
              logTaskWarn('LLMCall', 'json-parse-truncated', {
                ...opts.ctx, attempt, model: config.model,
                finishReason, completionTokens: usage.completion_tokens,
                promptTokens: usage.prompt_tokens,
                maxTokens: usedMaxTokens,
                hint: 'max_tokens 触顶, LLM 还在生成 JSON content. 看 llm-debug-resp.log 确认 reasoning_tokens 占用',
              })
              // QA msg-20261010-033 sprint 27 Fix 2: 智能 retry — finish_reason=length 还有 retry 余量时, max_tokens × 2 续写
              // Sprint 11 Bug-D: 默认提到 49152, retry 时 → 98304 (48K→96K), 极端 case 容错
              // ★ msg-20261216-001: 2x 也不能超过该 provider 的上限 (百炼封顶 32768)
              if (attempt < maxRetries) {
                const newMaxTokens = resolvePlannerMaxTokens(config, usedMaxTokens * 2)
                if (newMaxTokens <= usedMaxTokens) {
                  throw lastError
                }
                logTaskWarn('LLMCall', 'json-parse-truncated-retry', {
                  ...opts.ctx, attempt, oldMaxTokens: usedMaxTokens, newMaxTokens,
                  hint: 'finish_reason=length 触发 retry, max_tokens 自动 2x 续写, 避免再次截断',
                })
                return await callLLMJson(config, systemPrompt, userPrompt, validator, {
                  ...opts,
                  retry: maxRetries - attempt - 1,
                  maxTokens: newMaxTokens,
                })
              }
              throw lastError
            }
            if (finishReason === 'content_filter') {
              throw new Error('LLM 触发 content filter, 内容被拒. 检查输入是否含敏感词 (鲜血/武器/死亡/燃烧 等)')
            }
    const message = data?.choices?.[0]?.message || {}
    // 优先读 content, fallback 到 reasoning_content (MiniMax-M3 / DeepSeek / Anthropic thinking 等)
    const raw = (message.content ?? message.reasoning_content ?? '').trim()
    if (!raw) {
      lastError = new Error('LLM empty response (content + reasoning_content both empty)')
      logTaskWarn('LLMCall', 'json-parse-empty', {
        ...opts.ctx, attempt, model: config.model,
        choiceKeys: Object.keys(data?.choices?.[0] ?? {}),
        messageKeys: Object.keys(message),
      })
      if (attempt < maxRetries) continue
      throw lastError
    }

    // 用 stripReasoningBlocks helper (剥 3 种 think/reflection/reasoning 块, 跟 ai.ts 共用一致性)
    const cleaned = stripReasoningBlocks(raw)

    let parsed: unknown
    try {
      parsed = JSON.parse(cleaned)
    } catch {
      // try extract first JSON object
      const m = cleaned.match(/\{[\s\S]*\}/)
      if (m) {
        try { parsed = JSON.parse(m[0]) } catch {}
      }
      if (!parsed) {
        lastError = new Error(`LLM response not JSON: ${cleaned.slice(0, 200)}`)
        logTaskWarn('LLMCall', 'json-parse-failed', {
          ...opts.ctx, attempt, model: config.model,
          rawLen: raw.length, cleanedLen: cleaned.length,
          rawPreview: raw.slice(0, 200),
        })
        if (attempt < maxRetries) continue
        throw lastError
      }
    }

    // ★ 单 004: 校验前归一化 (只跑调用方显式声明的确定性兜底; 失败不影响原流程)
    let parsedForValidation: unknown = parsed
    if (opts.preprocess) {
      try {
        parsedForValidation = opts.preprocess(parsed)
      } catch (preErr: any) {
        logTaskWarn('LLMCall', 'preprocess-failed', { ...opts.ctx, attempt, error: preErr?.message || String(preErr) })
        parsedForValidation = parsed
      }
    }

    let parseResult: T
    try {
      parseResult = validator.parse(parsedForValidation)
    } catch (err: any) {
      lastError = err
      const issueCount = err?.issues?.length ?? 0
      const firstIssue = err?.issues?.[0]
      logTaskWarn('LLMCall', 'zod-validation-failed', {
        ...opts.ctx, attempt, model: config.model,
        issueCount, firstIssue,
      })
      // Sprint 44 FIX-061: zod fail 后尝试 salvage 修复字段, 避免 retry 整个 response 浪费 token
      if (opts.salvage) {
        try {
          const salvaged = opts.salvage(parsed)
          const reparsed = validator.safeParse(salvaged)
          if (reparsed.success) {
            logTaskWarn('LLMCall', 'zod-salvaged-retry-succeeded', {
              ...opts.ctx, attempt, model: config.model,
              originalIssueCount: issueCount,
              hint: 'salvage 修字段后 zod 二次 pass, 节省 retry token',
            })
            return reparsed.data
          } else {
            const salvagedIssues = reparsed.error?.issues?.length ?? 0
            logTaskWarn('LLMCall', 'zod-salvage-still-failed', {
              ...opts.ctx, attempt, model: config.model,
              originalIssueCount: issueCount,
              salvagedIssueCount: salvagedIssues,
              firstSalvagedIssue: reparsed.error?.issues?.[0],
              hint: 'salvage 后 zod 仍 fail, 走原本 retry 路径',
            })
          }
        } catch (salvageErr: any) {
          logTaskWarn('LLMCall', 'zod-salvage-threw', {
            ...opts.ctx, attempt, model: config.model,
            salvageErrMsg: salvageErr?.message || String(salvageErr),
            hint: 'salvage 函数自身抛错, 走原本 retry 路径',
          })
        }
      }
      if (attempt < maxRetries) continue
      throw err
    }
    return parseResult
  }

  throw lastError ?? new Error('LLM call failed (unknown)')
}

// ─── Step 1: shot_plan ────────────────────────────────────────────────

export async function runStep1(opts: {
  dramaId: number
  episodeId: number
  textConfigId?: number
  modelOverride?: string
  /** Sprint 19: prompt 模板 id (默认 general); 未知 id 直接抛错, 不静默 fallback */
  templateId?: string
}): Promise<z.infer<typeof Step1Schema>> {
  const { dramaId, episodeId, textConfigId, modelOverride, templateId } = opts
  const tpl = getTemplate(resolveTemplateId(templateId))
  logTaskProgress('StoryboardPlanner', 'step1-begin', { dramaId, episodeId, templateId: tpl.id })

  const ctx = await readStoryboardContextForPlanner(episodeId, dramaId)
  const config = textConfigId
    ? (getConfigById(textConfigId) || getTextConfig())
    : getTextConfig()
  const finalConfig: AIConfig = modelOverride ? { ...config, model: modelOverride } : config

  const systemPrompt = tpl.step1.systemPrompt

  // ★ [piweb] msg-20261221-011: 用户没手工设目标时长时, 按剧本长度推导 ——
  //   旧口径硬编码兜底 100s ⇒ 1 场 17 行的短剧本被拆成 31 镜 (实测算出应为 38s / 6 镜)。
  //   ★ 推导值 clamp 到 [12, 100], 上限 = 老默认值 ⇒ 长剧本【完全不变】。
  const derivedTarget = deriveTargetDurationFromScript(
    ctx.script,
    collectCharacterMatchNames(ctx.characters as any[]),
    (ctx.scenes || []).length,
  )
  // ★ [piweb] msg-20261222-010: 目标时长兜到【5 镜 × 4s = 20s】——
  //   step1 有"主体镜 ≥5"的硬下限、单镜最小 4s ⇒ 目标 <20s 会让"体检压力"和"镜数下限"互相死锁
  //   （实测 ep48：目标 18s → 模型 5 镜 29s 被判超 → 压成 3 镜 → zod 撞下限 → 整轮 400）。
  const rawTarget = ctx.targetDuration ?? derivedTarget.seconds
  const effectiveTargetDuration = Math.max(MIN_TARGET_SECONDS, rawTarget)
  if (rawTarget !== effectiveTargetDuration) {
    logTaskWarn('StoryboardPlanner', 'target-duration-clamped-to-floor', {
      episodeId,
      requested: rawTarget,
      applied: effectiveTargetDuration,
      source: ctx.targetDuration != null ? 'episode-setting' : 'derived-from-script',
      hint: `目标时长低于物理下限（${MIN_SHOT_PLAN_COUNT} 镜 × ${MIN_SHOT_SECONDS}s = ${MIN_TARGET_SECONDS}s）⇒ 已抬到下限，避免与"主体镜 ≥5"死锁`,
    })
  }
  logTaskProgress('StoryboardPlanner', 'step1-target-duration', {
    episodeId,
    source: ctx.targetDuration != null ? 'episode-setting' : 'derived-from-script',
    targetDuration: effectiveTargetDuration,
    scriptChars: derivedTarget.scriptChars,
    dialogueChars: derivedTarget.dialogueChars,
    sceneCount: derivedTarget.sceneCount,
    hint: ctx.targetDuration != null
      ? '用户在剧集里手工设了目标时长'
      : '按剧本长度推导 (台词 4.5 字/秒 + 描述 18 字/秒 + 每场 6s 地板, clamp 12~100)',
  })

  const userPrompt = JSON.stringify({
    targetDuration: effectiveTargetDuration,
    ctx: {
      script: ctx.script.slice(0, 8000),
      scenes: ctx.scenes,
      characters: ctx.characters.map(c => ({
        id: c.id, name: c.name, role: c.role,
        appearancePermanent: c.appearancePermanent.slice(0, 300),
      })),
      existingStoryboards: ctx.existingStoryboards,
    },
  }, null, 2)

  const callStep1Once = async (extraHint?: string) => callLLMJson(
    finalConfig,
    extraHint ? `${systemPrompt}\n\n★★ 上一次拆解不合格 (必须修正):\n${extraHint}` : systemPrompt,
    userPrompt,
    tpl.step1.schema as z.ZodType<z.infer<typeof Step1Schema>>,
    {
      ctx: { dramaId, episodeId, step: 'step1' },
      salvage: (parsed) => {
        if (!parsed || typeof parsed !== 'object') return parsed
        const obj = parsed as Record<string, unknown>
        if (Array.isArray(obj.shot_plan)) {
          const { shot_plan: salvagedPlan } = salvageShotPlanArray(obj.shot_plan, { episodeId })
          return { ...obj, shot_plan: salvagedPlan }
        }
        return parsed
      },
    },
  )

  let result = await callStep1Once()

  // ★ [piweb] msg-20261221-011: 时长/镜数体检 —— 超出 targetDuration 太多就【带反馈重出一次】
  //   (实测 drama40/ep47: 剧本 585 字 / 台词 233 字 ⇒ 应为 ~71s, 模型却拆出 31 镜 Σ141s)
  //   ★ 只重试 1 次; 仍不合规 → 照常落库 + 告警 (绝不因为时长判 step1 失败)
  for (let attempt = 0; attempt < 1; attempt++) {
    const audit = auditShotPlanDuration(result.shot_plan, effectiveTargetDuration, {
      targetSource: ctx.targetDuration != null ? 'episode-setting' : 'derived-from-script',
      dialogueChars: derivedTarget.dialogueChars,
    })
    logTaskProgress('StoryboardPlanner', 'step1-duration-audit', {
      episodeId, attempt: attempt + 1, ...audit,
    })
    if (audit.ok) break
    result = await callStep1Once(audit.hint)
  }
  {
    const audit = auditShotPlanDuration(result.shot_plan, effectiveTargetDuration, {
      targetSource: ctx.targetDuration != null ? 'episode-setting' : 'derived-from-script',
      dialogueChars: derivedTarget.dialogueChars,
    })
    logTaskProgress('StoryboardPlanner', 'step1-duration-audit-final', { episodeId, ...audit })
  }

  // ★ Sprint 33 T2 (PM msg-20261103-140): 校验层后处理 ——
  //   过渡镜 duration 强制 2s (不靠 LLM) + shot_number 连续 1..N + total_duration 重算成片真实总长。
  //   ★ 没有过渡镜时原样返回 → 老剧集拆解产出与改动前逐字一致 (零回归)。
  // ★ Sprint 33 T6 (PM msg-20261103-140): 该有却没有过渡镜的边界 → 只告警不拦截
  //   (与 checkSceneOpensWithWideShot 同口径: LLM 漏加过渡镜时拆解仍然成功)

  // ★ msg-20261204-011 T5 (spec §9): 过渡镜改成【代码层确定性插入】 —— LLM 标的降级为参考, 不作准。
  //   规则算出来的过渡镜集合【完全等于】最终落库的集合 (AC10): 相邻主体镜 scene_id 不同 → space;
  //   同 scene 内前镜无人后镜有人 → character_entry; 每个边界最多 1 个, 不连锁。
  //   ★ 插在 step1 plan 里 → step2 照常给这镜写画面/提示词 (不需要额外的 LLM 调用)。
  const ruleTransitions = applyRuleTransitions(result.shot_plan)
  const withRuleTransitions = { ...result, shot_plan: ruleTransitions.shot_plan }
  const normalized = normalizeTransitionPlan(withRuleTransitions)
  logTaskProgress('StoryboardPlanner', 'transition-shots-inserted-by-rule', {
    episodeId,
    inserted: ruleTransitions.inserted.length,
    droppedLlmMarks: ruleTransitions.droppedLlmMarks,
    boundaries: ruleTransitions.inserted,
    hint: '过渡镜由代码层按 §9.1 规则插入 (duration 恒 2s / 无人物 / scene_id 按 §9.2); LLM 自己标的 is_transition 只作参考',
  })

  await savePlanningData(episodeId, {
    step1_done_at: now(),
    step1_plan: normalized.shot_plan,
    // ★ [piweb] msg-20261222-012: 把 step1 实际用的 target 存下来 ——
    //   step3 原来走 getEpisodeTargetSeconds()（episode.target_duration ?? 默认 90/100）,
    //   与 step1 的 25 不同源 ⇒ 实测 ep48 日志出现 "step1 target=25 / step3 target=90" 两个值。
    step1_target: effectiveTargetDuration,
  })
  logTaskSuccess('StoryboardPlanner', 'step1-done', {
    episodeId, shotCount: normalized.shot_plan.length, totalDuration: normalized.total_duration,
  })
  return normalized
}

// ─── Step 2: shot_details (V3 zod enum 强约束) ──────────────────────

export async function runStep2(opts: {
  dramaId: number
  episodeId: number
  shotPlanOverride?: ShotPlanItem[]
  textConfigId?: number
  modelOverride?: string
  /** Sprint 19: prompt 模板 id (默认 general); 未知 id 直接抛错, 不静默 fallback */
  templateId?: string
}): Promise<z.infer<typeof Step2Schema>> {
  const { dramaId, episodeId, shotPlanOverride, textConfigId, modelOverride, templateId } = opts
  const tpl = getTemplate(resolveTemplateId(templateId))
  logTaskProgress('StoryboardPlanner', 'step2-begin', { dramaId, episodeId, templateId: tpl.id })

  const planningData = await getPlanningData(episodeId)
  const plan = shotPlanOverride || planningData.step1_plan
  if (!plan || !plan.length) throw new Error('No step1 plan found, run step1 first')

  const ctx = await readStoryboardContextForPlanner(episodeId, dramaId)
  // ★ msg-20261202-009: 剧本台词行【只取真台词】——
  //   剧本的画面描述段落常带中文冒号 (例: ep31 第 13 镜的「前景：门牌「42」…」/ ep25 的「竖构图：…」) →
  //   平铺的 parseScriptDialogue 只看冒号 → 会把它们当成「角色：台词」行 →
  //   ① 被当成台词喂进 ctx.script_dialogue → 模型照抄 → 【画面描述混进 dialogue】(msg-20261202-008 的现象);
  //   ② 被算进剧本台词总字数 → 保留率/覆盖率永远不达标 (ep31 实测 keepRate 只有 49%)。
  //   ★ 角色名单为空 → 一行都不滤 (宁可放过, 也不误伤)。
  // ★ [piweb] msg-20261221-008: 名单 = 角色名 + 别名（用户改名、剧本说话人没改时也能对上）
  const characterNames: string[] = collectCharacterMatchNames(ctx.characters as any[])
  const realScriptLines = parseRealScriptDialogue(ctx.script, characterNames)
  const config = textConfigId
    ? (getConfigById(textConfigId) || getTextConfig())
    : getTextConfig()
  const finalConfig: AIConfig = modelOverride ? { ...config, model: modelOverride } : config

  const systemPrompt = tpl.step2.systemPrompt

  // ★ Sprint 48 单 197 (PM msg-20261116-197): step2 之前【拿不到剧本】——
  //   LLM 手里只有 step1_plan 的 action 残片, 台词只能【凭残片自己编】→ 台词对不上剧本 (长期现象, 不是某次改动引入的)。
  //   现在把剧本原文 + 剧本台词行一起送进来 → 台词的唯一来源 = 剧本原文 (逐字复制)。
  //   ★ script_dialogue 不截断 (逐句比对按整集剧本算覆盖率, 截断了模型永远凑不齐 → 整轮必然失败)。
  // ★ msg-20261208-033 (AC13): 说话人标签【保留画外标记】⇒ 模型能判「本镜画面里有谁」
  //   (之前标记在 splitSpeakerLine 里被剥掉 ⇒ 模型只看到「王生：…」⇒ 以为他在画面里)
  // ★ [piweb] msg-20261221-008: 说话人标签统一成【角色正式名】（别名命中即替换；匹配不到保留原样）
  //   —— 只影响送进提示词的标签, 台词正文与剧本原文都不动（逐字校验只比 text）。
  const scriptDialogueLines = realScriptLines.map((l) => {
    const canonical = canonicalSpeakerName(ctx.characters as any[], l.speaker)
    const speaker = canonical || l.speaker
    return `${promptSpeakerLabel(l.raw, speaker)}：${l.text}`
  })

  // ★ [piweb] msg-20261222-009（单4）: 场景密度档注入 step2（high/medium/low）。
  //   以前【完全不注入】⇒ 模型不知道这场该快切 ⇒ 打斗场（high）也照样写成 6 个 8 秒长镜、一镜两 beat。
  const densityOfFn = (fn: string | null | undefined): 'low' | 'medium' | 'high' | null => {
    if (!fn) return null
    const d = INTENTION_TEMPLATES[fn as DramaticFunctionKey]?.shotDensity
    return (d as 'low' | 'medium' | 'high') || null
  }
  const sceneDensity = computeSceneDensityMap(plan as any[], densityOfFn)
  logTaskProgress('StoryboardPlanner', 'step2-scene-density', {
    episodeId,
    sceneDensity,
    hint: '★ 单4: 密度档注入 step2 —— high=一镜一 beat(3-5s) / medium=4-6s / low=5-8s(允许停顿)',
  })

  const userPromptObj = {
    step1_plan: plan,
    ctx: {
      scene_density: sceneDensity,
      script: ctx.script.slice(0, 8000),
      script_dialogue: scriptDialogueLines,
      scenes: ctx.scenes,
      characters: ctx.characters.map(c => ({
        id: c.id, name: c.name, role: c.role,
        appearancePermanent: c.appearancePermanent.slice(0, 300),
      })),
    },
  }

  // ★ Sprint 48 单 198 (PM msg-20261116-198): step2 的【后置校验】失败要【真的重试】——
  //   以前 floor 违规 / 逐句违规都是直接抛错 → 整个 step2 失败 → 用户手动再点一次 →
  //   LLM 拿到完全相同的输入和提示 → 大概率给出完全一样的错 → 用户反复点、反复烧钱。
  //   现在:
  //     ① 台词装不下的镜 → 由【代码按 floor 公式直接调长 duration】(确定性计算, 不用 LLM 参与)
  //     ② 单镜上限也装不下 (raw floor > 15s) → 把违规详情回喂给 LLM 重出 (只重跑 step2, 不重跑整个拆解)
  //     ③ 整集覆盖率/保留率 (单 196) → 同样回喂重试, 并把【具体缺哪几句】列出来
  //   ★ floor 处理完必须继续往下跑 verbatim/coverage 校验 (以前 floor 抛错把那道闸挡住了)。
  const MAX_STEP2_VALIDATION_RETRIES = 2   // 最多 3 次 LLM 调用 (每次 ~2 分钟, 不能再多)
  // ★ msg-20261130-003: 时长闸门的阶梯轮次 (第 1 轮只重问题镜 / 第 2 轮带相邻镜)
  const MAX_STEP2_DURATION_LOCAL_ROUNDS = 2
  let result: z.infer<typeof Step2Schema>
  let attempt = 0
  let feedback = ''
  // ★ msg-20261130-003: 时长闸门已走过几轮局部重试 (0 = 还没走)
  let durationRound = 0
  // ★ msg-20261130-003: 上一轮局部重生成返回的镜数 (比目标镜多 = 模型想新增一镜 → 不合并, 继续阶梯)
  let lastLocalReturnedShots = 0
  // ★ qa-20261130-002: 本轮是不是【局部重生成】(只重出不合规的那几镜, 其余镜首轮结果原样保留)
  let localScope: Step2LocalRetryScope | null = null
  // 首轮 (整包) 的全部镜头 —— 局部重生成的结果要合并回它
  let fullDetails: any[] = []
  // ★ msg-20261214-013 (AC4): 单次输出体量不得越限 —— 整集镜头多时【分批生成】（每批 ≤ MAX_SHOTS_PER_STEP2_CALL 镜）
  //   ep42 实测: 36 镜单次输出 rawLen=80686 已顶到解析上限（json-parse-failed, 疑为尾部截断）
  //   ⇒ 分批后单次输出体量受控; 某批失败 ⇒ 只重跑那批（已完成批次的产出保留在 fullDetails ⇒ 进度不丢）。

  // ★ msg-20261218-001 (piweb 修改): 分批【流水线并发】—— 只预取下一批（最多 2 个请求在飞）
  //   实测 2026-12-17 ep43: 32 镜分 2 批【串行】= 702s（chunk1 5m11s + chunk2 6m31s）> 前端 600s 上限，
  //   用户看到"失败"而后端其实成功。预取后墙钟 ≈ 最慢一批 + 收尾（≈6-7 分钟）。
  //   ★ 只对【纯分批路径】预取（localScope 局部重生成 / feedback 回喂重跑都不预取 —— 那些每轮输入都不同）。
  //   ★ 预取失败不致命: await 到 rejected 就退回"串行直调本批"，并记 WARN。
  //   ★ 开关: STEP2_CHUNK_PREFETCH=0 关闭（默认开）。并发上限固定 2（再多容易撞 provider 限流）。
  const step2Schema = tpl.step2.schema as z.ZodType<z.infer<typeof Step2Schema>>

  const step2CharactersPayload = () => ctx.characters.map((c: any) => ({
    id: c.id, name: c.name, role: c.role,
    appearancePermanent: c.appearancePermanent.slice(0, 300),
  }))

  /** 某一批的 user prompt（与循环里 attemptPrompt 的 chunk 分支逐字一致） */
  const buildChunkPromptText = (targetChunk: any) => JSON.stringify(
    buildStep2ChunkPrompt(targetChunk, {
      plan,
      scenes: ctx.scenes,
      characters: step2CharactersPayload(),
      script: ctx.script,
      script_dialogue: scriptDialogueLines,
    }),
    null, 2,
  )

  /** step2 的 LLM 调用（预取与直调共用同一套 opts） */
  const callStep2LLM = (promptText: string, attemptIndex: number, scope: Step2LocalRetryScope | null) =>
    callLLMJson(finalConfig, systemPrompt, promptText, step2Schema, {
      ctx: {
        dramaId, episodeId, step: 'step2', attempt: attemptIndex,
        ...(scope ? {
          mode: isStep2DurationScope(scope) ? 'local_retry_duration' : 'local_retry',
          targetShotCount: scope.targetIndices.length,
          targetShotNumbers: scope.targetShotNumbers,
          ...(isStep2DurationScope(scope) ? { durationRound: scope.round } : {}),
        } : {}),
      },
      // ★★ 单 qa-20261127-004: H3 step2 的 non_diegetic_music 缺失/null/空 → 按【该镜头】补 "N/A"
      //   ★ 只兜底这一个字段 —— subject_definitions / detailed_description / overall_soundscape 仍严格必填
      //   ★ 在校验【之前】补 → 不再出现 zod-validation-failed, 也不会因为一个字段重跑整包 49 镜
      preprocess: (parsed) => {
        if (tpl.id !== 'minimax-h3') return parsed
        const r = defaultMissingNonDiegeticMusic(parsed)
        if (r.defaultedShots.length) {
          logTaskWarn('StoryboardPlanner', 'non_diegetic_music-defaulted', {
            dramaId, episodeId, attempt: attemptIndex,
            count: r.defaultedShots.length, shotNumbers: r.defaultedShots,
            hint: 'H3 step2 个别镜头漏写 non_diegetic_music → 按镜头补 N/A (其它必填段仍严格校验)',
          })
        }
        return r.parsed
      },
      // Sprint 44 FIX-061 follow-up: step 2 同样接 salvage hook, 跟 step 1 套路复用
      //   zod fail 多是 character_traits 空数组 → 复用 salvageImagePromptPermanent 补 placeholder
      //   character_ids 过滤非 int 元素 (salvageImagePromptPermanent 不处理 character_ids, 单独 inline)
      salvage: (parsed) => {
        if (!parsed || typeof parsed !== 'object') return parsed
        const obj = parsed as Record<string, unknown>
        if (!Array.isArray(obj.shot_details)) return parsed
        const salvagedDetails = obj.shot_details.map((det: any, i: number) => {
          if (!det || typeof det !== 'object') return det
          const detCopy: Record<string, unknown> = { ...det }
          if (Array.isArray(detCopy.character_ids)) {
            detCopy.character_ids = (detCopy.character_ids as unknown[]).filter(
              (n) => typeof n === 'number' && Number.isInteger(n),
            )
          }
          if (detCopy.image_prompt_permanent) {
            const salvaged = salvageImagePromptPermanent(detCopy.image_prompt_permanent, { episodeId, shotNumber: i + 1 })
            detCopy.image_prompt_permanent = salvaged.imagePromptPermanent ?? undefined
            if (salvaged.plotState) {
              const prev = typeof detCopy.image_prompt_plot_state === 'string' ? detCopy.image_prompt_plot_state : ''
              detCopy.image_prompt_plot_state = [prev, salvaged.plotState].filter(Boolean).join(' | ')
            }
          }
          return detCopy
        })
        return { ...obj, shot_details: salvagedDetails }
      },    })

  const chunkPrefetchEnabled = (process.env.STEP2_CHUNK_PREFETCH ?? '1') !== '0'
  /** key = 本批镜号; value = 已捕获拒绝的 settled promise ⇒ 不会触发 unhandledRejection */
  const chunkPrefetch = new Map<string, Promise<{ ok: boolean; result?: any; error?: any }>>()
  const chunkKeyOf = (c: any) => (c?.shotNumbers || []).join(',')

  const startChunkPrefetch = (targetChunk: any, attemptIndex: number) => {
    const settled = callStep2LLM(buildChunkPromptText(targetChunk), attemptIndex, null)
      .then((result: any) => ({ ok: true, result }), (error: any) => ({ ok: false, error }))
    chunkPrefetch.set(chunkKeyOf(targetChunk), settled)
    return settled
  }

  const chunkQueue = buildStep2Chunks(plan, MAX_SHOTS_PER_STEP2_CALL)

  for (;;) {
    // ★ qa-20261130-002: 局部重生成时只带【问题镜 + 相关台词行】, 不再把整包镜头重生成一遍
    // ★ msg-20261130-003: 时长闸门的局部轮用【自己的 prompt】 ——
    //   只有它里才允许「把装不下的那句拆到相邻两镜」 (口径③: 不在通用 prompt 里开放主动拆行)
    const localParts = {
      plan,
      scenes: ctx.scenes,
      characters: ctx.characters.map((c: any) => ({
        id: c.id, name: c.name, role: c.role,
        appearancePermanent: c.appearancePermanent.slice(0, 300),
      })),
    }
    // ★ msg-20261214-013 (AC4): 分批生成 —— 只让模型输出本批这几镜（整集级校验等全部批次完成后统一跑）
    const chunk = (!localScope && !feedback && chunkQueue.length > 0) ? chunkQueue[0] : null
    const attemptPrompt = chunk
      ? JSON.stringify(
          buildStep2ChunkPrompt(chunk, {
            plan,
            scenes: ctx.scenes,
            characters: ctx.characters.map((c: any) => ({
              id: c.id, name: c.name, role: c.role,
              appearancePermanent: c.appearancePermanent.slice(0, 300),
            })),
            script: ctx.script,
            script_dialogue: scriptDialogueLines,
          }),
          null, 2,
        )
      : (localScope
        ? JSON.stringify(
            isStep2DurationScope(localScope)
              ? buildStep2DurationLocalRetryPrompt(localScope, localParts)
              : buildStep2LocalRetryPrompt(localScope, localParts),
            null, 2,
          )
        : JSON.stringify(
            feedback ? { ...userPromptObj, previous_issues: feedback } : userPromptObj,
          null, 2,
        ))

    let llmResult: any
    try {
      if (chunk) {
        // ★ msg-20261218-001: ① 先把【下一批】发出去 —— 必须在 await 本批之前,
        //   否则等本批跑完才发下一批 = 串行, 并发等于没做。
        //   (第 i 轮处理 chunkQueue[0] 时预取 chunkQueue[1]；下一轮处理 chunk1 时预取 chunk2 ⇒ 覆盖 3+ 批)
        const nextChunk = chunkQueue[1]
        if (chunkPrefetchEnabled && nextChunk && !chunkPrefetch.has(chunkKeyOf(nextChunk))) {
          logTaskProgress('StoryboardPlanner', 'step2-chunk-prefetch', {
            episodeId, attempt: attempt + 1,
            currentChunkShotNumbers: chunk.shotNumbers,
            prefetchChunkShotNumbers: nextChunk.shotNumbers,
            hint: '★ 分批流水线: 边跑本批边把下一批发出去（并发上限 2）',
          })
          startChunkPrefetch(nextChunk, attempt + 1)
        }
        // ② 再看这一批有没有【已经预取好/在飞】的结果
        const pending = chunkPrefetch.get(chunkKeyOf(chunk))
        if (pending) {
          chunkPrefetch.delete(chunkKeyOf(chunk))
          const settled = await pending
          if (settled.ok) {
            llmResult = settled.result
          } else {
            logTaskWarn('StoryboardPlanner', 'step2-chunk-prefetch-failed-fallback', {
              episodeId, attempt: attempt + 1,
              chunkShotNumbers: chunk.shotNumbers,
              error: settled.error?.message || String(settled.error),
              hint: '预取的那一批失败了 ⇒ 退回串行直调这一批（正确性不变, 只是慢一点）',
            })
            llmResult = await callStep2LLM(attemptPrompt, attempt + 1, null)
          }
        } else {
          llmResult = await callStep2LLM(attemptPrompt, attempt + 1, null)
        }
      } else {
        llmResult = await callStep2LLM(attemptPrompt, attempt + 1, localScope)
      }
    } catch (callErr: any) {
      // ★ msg-20261214-013 (AC4): 某批失败 ⇒ 只重跑这一批（已完成批次的产出仍在 fullDetails ⇒ 进度不丢）
      if (chunk && attempt < MAX_STEP2_VALIDATION_RETRIES) {
        logTaskWarn('StoryboardPlanner', 'step2-chunk-failed-retry', {
          episodeId, attempt: attempt + 1,
          chunkShotNumbers: chunk.shotNumbers,
          keptShots: fullDetails.length,
          error: callErr?.message || String(callErr),
          hint: '★ 这一批生成失败（多半是单次输出过长被截断）⇒ 只重跑这一批, 已完成的批次进度保留',
        })
        attempt++
        continue
      }
      throw callErr
    }

    // ★ qa-20261130-002: 局部重生成的结果合并回整集 —— 合规镜 (不在 scope 里的) 一个字都不动
    if (localScope) {
      const merged = mergeStep2LocalRetryDetails(
        fullDetails, llmResult.shot_details as any[], localScope,
      )
      result = { ...(llmResult as any), shot_details: merged.merged as any }
      fullDetails = merged.merged
      // ★ msg-20261130-003: 记下这一轮返回的镜数 —— 返回得比目标镜多 = 模型想【新增一镜】来装下超长台词。
      //   多出来的镜【不合并】进整集 (镜数必须跟剧本一致, 插进去会把后面的镜号顶乱) → 明确记一条日志,
      //   并且这一轮不算"修好了" → 阶梯继续下一轮 (第 2 轮带相邻镜 → 在已有镜位里把这一句拆开)。
      lastLocalReturnedShots = (llmResult.shot_details as any[]).length
      logTaskProgress('StoryboardPlanner', 'step2-local-retry-merged', {
        episodeId, attempt: attempt + 1,
        totalShots: merged.merged.length,
        targetShots: localScope.targetIndices.length,
        replaced: merged.replacedIndices.length,
        missing: merged.missingIndices.length,
        hint: '局部重生成只换了不合规的那几镜, 其余镜头首轮结果原样保留',
      })
      if (merged.missingIndices.length > 0) {
        logTaskWarn('StoryboardPlanner', 'step2-local-retry-incomplete', {
          episodeId, attempt: attempt + 1,
          missingShotNumbers: merged.missingIndices.map((i) => {
            const k = localScope!.targetIndices.indexOf(i)
            return localScope!.targetShotNumbers[k] ?? (i + 1)
          }),
          hint: '这一轮没有返回这几镜 → 保留旧内容; 整集重新校验后可能再触发一次局部重试',
        })
      }
    } else if (chunk) {
      // ★ msg-20261214-013 (AC4): 分批结果合并回整集（只收本批的镜; 其余批次原样保留）
      fullDetails = mergeChunkDetails(fullDetails, llmResult.shot_details as any[], chunk)
      chunkQueue.shift()
      logTaskProgress('StoryboardPlanner', 'step2-chunk-merged', {
        episodeId, attempt: attempt + 1,
        chunkShotNumbers: chunk.shotNumbers,
        returned: (llmResult.shot_details as any[]).length,
        totalSoFar: fullDetails.length,
        remainingChunks: chunkQueue.length,
        hint: '★ 分批生成: 这一批已合并回整集（单次输出体量受控 ⇒ 不撞解析上限）',
      })
      attempt++
      if (chunkQueue.length > 0) continue   // 还有下一批 ⇒ 继续（整集级校验等全部批次完成后统一跑）
      result = { ...(llmResult as any), shot_details: fullDetails }
    } else {
      result = llmResult
      fullDetails = llmResult.shot_details as any[]
    }

    // ★ msg-20261202-009 (AC13): 产物里每行台词的【说话人前缀】去 markdown 星号 ——
    //   剧本角色名常写成 `**陈守义**` → ctx.script_dialogue 已去星号 (R5d), 这里再兜一层 →
    //   保证【新拆解产物】的 dialogue 里一个星号都不落 (星号会被带进配音角色名 / H3 提示词 / 字幕)。
    //   ★ 只动说话人前缀, 台词正文一个字都不动 (逐字校验口径不变); 存量 storyboards 不回溯 (R5e)。
    result = {
      ...(result as any),
      shot_details: (result.shot_details as any[]).map((d: any) => {
        if (!d || typeof d !== 'object' || typeof d.dialogue !== 'string') return d
                // ★ msg-20261208-033 (AC13): 模型可能把「（画外）」抄进 dialogue ⇒ 落库前剥掉,
        //   台词正文与说话人名逐字不变 (画外信息由 storyboards.off_screen_speakers 承载, AC5)
        const dialogue = stripOffScreenMarkersFromDialogue(normalizeShotDialogueSpeakers(d.dialogue))
        return dialogue === d.dialogue ? d : { ...d, dialogue }
      }),
    } as any

    // ★ qa-20261130-002: 后处理 (salvage / floor) 只作用在【本轮新生成或新合并】的镜上 ——
    //   首轮就合规的镜一个字段都不许动 (用户拍板: 其余镜头首轮的结果原样保留)
    // ★ msg-20261130-003: touchedEntries 保留【全局下标】 ——
    //   时长闸门要按整集下标定位问题镜 (局部轮里 touchedDetails 是被截出的子集)
    const touchedEntries: Array<{ globalIndex: number; detail: any }> = localScope
      ? localScope.targetIndices
          .map((i) => ({ globalIndex: i, detail: (result.shot_details as any[])[i] }))
          .filter((e) => e.detail)
      : (result.shot_details as any[]).map((d, i) => ({ globalIndex: i, detail: d }))
    const touchedDetails: any[] = touchedEntries.map((e) => e.detail)

    // QA msg-20261012-039 Fix 2.2: 治本不让 shot_type_ref (或 5 维) 非法值污染 planning_data.
    //   Step2Schema 已放宽 shot_type_ref 为 z.string().optional(), 这里用 salvageImagePromptPermanent 兜底:
    //   - character_traits category 不在 5 维 enum → 移到 description + log warn
    //   - shot_type_ref 不在 SHOT_TYPE_REFS → fallback '中景' + log warn
    //   - 其他非法 value (超 50 字) → 截断
    //   避免 zod reject + retry 整个 LLM 118s 浪费 (sprint 39 dispatch 案例)
    for (const det of touchedDetails) {
      if (!det.image_prompt_permanent) continue
      const salvaged = salvageImagePromptPermanent(det.image_prompt_permanent, { episodeId, shotNumber: det.shot_number })
      // salvage 返回 { imagePromptPermanent: T | null, plotState: string }, null 表示 LLM 输出完全无效; 这里我们保留 null 让下游知道
      det.image_prompt_permanent = salvaged.imagePromptPermanent ?? undefined
      // QA msg-20261012-040 Fix 1: 回填 plotState — salvage 从 character_traits 移出来的非法 category
      //   (如 category='clothing' value='红色连衣裙') 和超 10 条溢出项都在这里, 不填回就永久丢失。
      //   step3 再次 salvage 时 image_prompt_permanent 已干净, cleaned.plotState 必然为空, 救不回来。
      if (salvaged.plotState) {
        const prev = typeof det.image_prompt_plot_state === 'string' ? det.image_prompt_plot_state : ''
        det.image_prompt_plot_state = [prev, salvaged.plotState].filter(Boolean).join(' | ')
      }
    }

    // ★ msg-20261130-003: 剧本原文提到 floor 闸门之前读 (时长闸门要用它算「该带哪些台词行」)
    const scriptText = (await readStoryboardContextForPlanner(episodeId, dramaId)).script || ''

    // ★ msg-20261202-008: 台词【出处】校验 —— 必须排在【时长闸门】前面, 否则白烧 3 次 LLM 再报错。
    //   实测 (drama 28 / ep31《别数床》): 模型把【剧本第 13 镜的画面描述】原样塞进某镜的 dialogue →
    //   老流程把它当台词算字数 (175~182 字) → 时长闸门说「装不进单镜 15s 上限」→
    //   回喂这段【画面描述】给 LLM 重试 (mustUseLines 就是它) → 白烧 3 次 LLM (约 6 分钟) →
    //   最后报「台词 153 字装不进… 若剧本这一行本身太长 (>63 字), 需要改剧本」——
    //   ★ 剧本里根本没这行 (那是画面描述, 不是台词行) → 报错把用户指向错误方向。
    //   现在: 先查出处 → 是画面描述就【一次终止】, 并说清这段文字在剧本里的实际位置。
    //   ★ 阈值用时长闸门同一把尺子 (floor>15s ⟺ 字数>63): 短描述 (ep25 实测 46 字) 不报 → 不误伤既有样本。
    const descriptionLeaks = findDescriptionLeaks({
      script: scriptText,
      characterNames: (ctx.characters || []).map((c) => c.name),
      shots: touchedEntries.map((e) => ({
        index: e.globalIndex,
        shotNumber: e.detail?.shot_number,
        dialogue: e.detail?.dialogue,
      })),
      minChars: Math.round((VIDEO_MAX_DURATION - 1) * CHINESE_SPEECH_RATE),
    })
    if (descriptionLeaks.length > 0) {
      logTaskWarn('StoryboardPlanner', 'step2-dialogue-description-leak', {
        episodeId,
        count: descriptionLeaks.length,
        detail: descriptionLeaks
          .map((l) => `镜#${l.shotNumber ?? l.shotIndex + 1}: ${l.sourceLabel} (${l.chars} 字)`)
          .join('; '),
        hint: '某镜的 dialogue 里混进了剧本的画面描述 (不是台词) → 一次终止并报错; 不再把它当台词送进时长闸门重试 (不白烧 LLM 预算)',
      })
      throw new Error(formatDescriptionLeakError(descriptionLeaks))
    }

    // ── ① 台词 floor: 【代码自动调长】(确定性公式, 不该让 LLM 再来一遍) ──
    const floorFixes = fixDialogueFloorDurations(touchedDetails as any)
    const floorFixed = floorFixes.filter((f) => !f.impossible)
    const floorImpossible = floorFixes.filter((f) => f.impossible)
    if (floorFixed.length > 0) {
      logTaskProgress('StoryboardPlanner', 'step2-dialogue-floor-autofixed', {
        episodeId,
        count: floorFixed.length,
        detail: floorFixed.slice(0, 5).map((f) => `镜#${f.shotNumber ?? f.index + 1}: ${f.chars}字 ${f.duration}s → ${f.floor}s`).join('; '),
        hint: '台词装不下的镜, duration 已由代码按 floor 公式自动调长 (不用 LLM 重来, 流程继续)',
      })
    }
    // ★ msg-20261130-003: 时长闸门 —— 【台词本身】装不下单镜上限 (floor > 15s) 的镜 = 物理上装不下。
    //   ★ 不看模型把 duration 写成多少: 写成 23s 也装不下 (平台硬上限就是 15s) →
    //     step2 放行 → step3 的 applyDurationPolicy 把它 clamp 回 15s → checkDialogueFloor 抛
    //     "[拆解] 收敛后仍有 N 个镜装不下台词" → 整集在 step3 才炸 (白跑一轮)。
    //   ★ 实机 (2026-11-30, drama23 测试集 ep29, 93 字长台词): 模型把镜长写成 23s →
    //     老判定 (duration >= floor 就放过) → 闸门根本没触发 → step2 落库一个 23s 的镜。
    //   → 统一按台词字数判: 这类镜一律进局部阶梯 (第1轮只重问题镜, 第2轮带相邻镜一起重分配/拆行)。
    const durationOverflows = findStep2DurationOverflows({
      shots: result.shot_details as any[],
      indices: (result.shot_details as any[]).map((_, i) => i),
      // ★ msg-20261204-011 T4 (spec §5/§8): 拆解层的单镜上限收到 12s (剧本层口径)。
      //   代码常量 VIDEO_MAX_DURATION=15 仍是 H3 平台硬上限 (两层关系见 spec §8)。
      //   台词 floor > 12s 的镜 → 进局部阶梯让 LLM 把这句拆到相邻两镜 (spec §4 长独白规则), 不压词。
      maxDuration: SPEC_MAX_DURATION,
    })
    // ★ msg-20261130-003: 模型【新增了一镜】也不算修好 (多出来那镜不合并 → 那半句会丢) → 继续阶梯
    const ladderExtraShots = (localScope && isStep2DurationScope(localScope))
      ? Math.max(0, lastLocalReturnedShots - localScope.targetIndices.length)
      : 0
    if (floorImpossible.length > 0 || durationOverflows.length > 0 || ladderExtraShots > 0) {
      const detail = formatDialogueFloorViolations(floorImpossible as any)
      const overflowDetail = durationOverflows
        .map((o) => `镜#${o.shotNumber ?? o.index + 1}: 台词 ${o.chars} 字, 镜长 ${o.duration}s 装不下 (至少要 ${o.floor}s, 单镜上限 ${VIDEO_MAX_DURATION}s)`)
        .join('; ')
      if (!localScope) {
        // 首次触发 (整包生成出来的)
        logTaskWarn('StoryboardPlanner', 'step2-dialogue-floor-impossible', {
          episodeId, count: durationOverflows.length || floorImpossible.length,
          detail: durationOverflows.length > 0 ? overflowDetail : detail,
          hint: '台词装不进单镜上限 → 局部重试: 第1轮只重问题镜, 第2轮带相邻镜一起重分配 (允许把这一句拆到相邻两镜; 不再整包重跑)',
        })
      } else {
        // ★ 局部轮里又没修好 (模型把镜长拉过 15s / 新增了一镜) → 明确记一条, 便于追溯为什么又进了一轮
        logTaskWarn('StoryboardPlanner', 'step2-duration-still-overflow', {
          episodeId, count: durationOverflows.length,
          extraShots: ladderExtraShots,
          detail: (durationOverflows.length > 0 ? overflowDetail : detail)
            + (ladderExtraShots > 0 ? ` | 模型多返回了 ${ladderExtraShots} 镜 (不合并进整集)` : ''),
          hint: '局部重试后台词仍装不下单镜上限 (把镜长拉过 15s / 新增一镜 都不算修好) → 继续下一轮: 带相邻镜一起重分配 (允许把这一句拆到相邻两镜)',
        })
      }
      // ★ msg-20261130-003: 阶梯式局部重试 (不再整包重跑)
      //   第 1 轮: 只重生成装不下的那几镜 (其余镜首轮结果一字不动)
      //   第 2 轮: 带相邻镜一起重分配 (把超长台词拆到相邻两镜)
      //   两轮都不行 → 抛可读错误让人工改剧本 (不能无限重试, 也不能静默整包重跑)
      // ★ 按台词字数算出的溢出集合 (含 floorImpossible 那部分 —— 它是本集合的子集)
      const overflows: Step2DurationOverflow[] = durationOverflows.length > 0
        ? durationOverflows
        : floorImpossible.map((f) => ({
            index: touchedEntries[f.index]?.globalIndex ?? f.index,
            shotNumber: f.shotNumber,
            chars: f.chars,
            duration: f.duration,
            floor: f.floor,
          }))
      const durationDecision = decideStep2DurationRound({
        durationRound,
        attempt,
        maxRounds: MAX_STEP2_DURATION_LOCAL_ROUNDS,
        maxAttempts: MAX_STEP2_VALIDATION_RETRIES,
      })
      const durationScope = durationDecision.action === 'local'
        ? planStep2DurationLocalRetry({
            script: scriptText,
            shots: result.shot_details as any[],
            overflowIndices: overflows.map((o) => o.index),
            overflows,
            round: durationDecision.round,
            maxDuration: VIDEO_MAX_DURATION,
            // ★ msg-20261202-008: 回喂给 LLM 的 mustUseLines 里不许出现剧本画面描述 (AC4)
            characterNames: (ctx.characters || []).map((c) => c.name),
          })
        : null
      if (durationScope) {
        logTaskProgress('StoryboardPlanner', 'step2-duration-local-retry', {
          episodeId, attempt: attempt + 1,
          round: durationScope.round,
          reason: 'dialogue-floor-impossible',
          totalShots: (result.shot_details as any[]).length,
          targetShots: durationScope.targetShotNumbers.length,
          targetShotNumbers: durationScope.targetShotNumbers,
          carriedLines: durationScope.scriptLineRaws.length,
          hint: durationScope.round === 1
            ? '第1轮: 只重生成装不下的那几镜 (其余镜首轮结果一字不动) —— 不再整包重来'
            : '第2轮: 带相邻镜一起重分配 (把超长台词拆到相邻两镜, 两镜都写完整的「角色：台词」前缀)',
        })
        logTaskPayload('StoryboardPlanner', 'step2-duration-local-retry-payload', {
          round: durationScope.round,
          overflows: durationScope.overflows,
          target_groups: durationScope.groups,
          script_dialogue: durationScope.scriptLineRaws,
        })
        localScope = durationScope
        durationRound = durationScope.round
        attempt++
        continue
      }
      // ★ msg-20261130-006 T2: 时长闸门耗尽 → 最终错误消息 (分支选择在纯函数里, 可离线断言)
      //   改动前: 统一模板 → 【模型多返回了一镜】这个分支报成「有 0 个镜的台词装不进单镜上限 (15s), ...: 」
      //   → 数字是 0、明细是空 (QA 单 qa-20261130-003) → 看不出究竟发生了什么。
      //   现在: 该分支说清真实原因 (多返回了几镜 / 没并进整集 / 镜号 / 字数 / 至少多少秒);
      //   ★ 其它分支 (超时长 / 台词装不下) 的文案与镜数【逐字不变】(AC12)。
      const extraShots = pickStep2ExtraShots({
        returned: (llmResult.shot_details as any[]) || [],
        targetShotNumbers: localScope?.targetShotNumbers || [],
        extraCount: ladderExtraShots,
      })
      throw new Error(buildStep2DurationGateError({
        overflowCount: overflows.length,
        extraShotCount: ladderExtraShots,
        detail: overflowDetail || detail,
        extras: extraShots,
        maxDuration: VIDEO_MAX_DURATION,
        reason: durationDecision.action === 'stop' ? durationDecision.reason : `局部重试 ${durationRound} 轮仍不合规`,
        tooLongCharsLimit: Math.round((VIDEO_MAX_DURATION - 1) * CHINESE_SPEECH_RATE),
      }))
    }

    // ── ② 整集覆盖率 / 保留率 (单 196) —— floor 处理完必须跑到这道闸 ──
    const shotDialogues = (result.shot_details as any[]).map((d: any, i: number) => ({
      index: i, shotNumber: d?.shot_number, dialogue: d?.dialogue,
    }))
    const verbatim = checkDialogueVerbatim(scriptText, shotDialogues, realScriptLines)
    logTaskProgress('StoryboardPlanner', 'step2-dialogue-verbatim-check', {
      episodeId,
      keepRate: Math.round(verbatim.keepRate * 1000) / 10,
      keptChars: verbatim.keptChars,
      totalChars: verbatim.totalChars,
      detailChars: verbatim.detailChars,
      coverage: Math.round(verbatim.coverage * 1000) / 10,
      emptyShots: verbatim.emptyShots,
      hardCount: verbatim.hardCount,
      softCount: verbatim.softCount,
    })
    if (verbatim.episodeViolations.reasons.length > 0) {
      const detail = verbatim.episodeViolations.reasons.join('; ')
      // ★ 把【具体缺哪几句】算出来喂回去 (只说"覆盖不足"模型不知道要补什么)
      const missing = findUnassignedScriptLines(scriptText, shotDialogues, realScriptLines)
      logTaskWarn('StoryboardPlanner', 'step2-dialogue-coverage-violation', {
        episodeId,
        keepRate: Math.round(verbatim.keepRate * 1000) / 10,
        coverage: Math.round(verbatim.coverage * 1000) / 10,
        scriptChars: verbatim.totalChars,
        detailChars: verbatim.detailChars,
        emptyShots: verbatim.emptyShots,
        missingCount: missing.length,
        detail,
        hint: '台词没对上/输出被截断 → 回喂给 LLM 重跑 step2 (不是逐句匹配能发现的, 整集层面的兜底)',
      })
      const fb = [
        `【上一次输出的问题】${detail}`,
        missing.length > 0
          ? `剧本里这 ${missing.length} 句台词没有出现在任何一镜: ${missing.slice(0, 5).map((m) => `「${m}」`).join(' ')}${missing.length > 5 ? ' …' : ''}`
          : '',
        '→ 请把 ctx.script_dialogue 里【每一句】都逐字分配到某一镜 (按剧本顺序, 一句不许漏, 一字不许改)。',
      ].filter(Boolean).join('\n')
      if (attempt < MAX_STEP2_VALIDATION_RETRIES) {
        // ★ qa-20261130-002: 覆盖率缺口能不能局部补?
        //   能 (缺口台词都在问题镜的台词窗口里) → 只重生成问题镜; 不能 → 整包重试 (老路)
        const decision = decideStep2Retry({
          script: scriptText,
          scriptLines: realScriptLines,
          shots: result.shot_details as any[],
          violations: verbatim.violations as any[],
          unassignedLines: missing,
          coverageFailed: true,
        })
        if (decision.kind === 'local') {
          const scope = decision.scope
          logTaskProgress('StoryboardPlanner', 'step2-local-retry', {
            episodeId, attempt: attempt + 1,
            reason: 'dialogue-coverage',
            totalShots: (result.shot_details as any[]).length,
            targetShots: scope.targetShotNumbers.length,
            targetShotNumbers: scope.targetShotNumbers,
            carriedLines: scope.scriptLineRaws.length,
            hint: '只重生成不合规的那几镜 (其余镜头首轮结果原样保留) —— 不再整包重来',
          })
          logTaskPayload('StoryboardPlanner', 'step2-local-retry-payload', {
            target_groups: scope.groups,
            script_dialogue: scope.scriptLineRaws,
          })
          localScope = scope
          feedback = ''
          attempt++
          continue
        }
        logTaskProgress('StoryboardPlanner', 'step2-validation-retry', {
          episodeId, attempt: attempt + 1, reason: 'dialogue-coverage', detail,
          localRetrySkipped: decision.reason,
        })
        feedback = fb
        localScope = null
        attempt++
        continue
      }
      throw new Error(`[拆解] ${detail} (重试 ${attempt + 1} 次仍不合规)`)
    }
    if (verbatim.hardCount > 0) {
      const detail = formatVerbatimViolations(verbatim.violations)
      logTaskWarn('StoryboardPlanner', 'step2-dialogue-not-verbatim', {
        episodeId, hardCount: verbatim.hardCount, detail,
        keepRate: Math.round(verbatim.keepRate * 1000) / 10,
        hint: '台词必须原样引用剧本 (不许压缩/改写/合并) → 回喂给 LLM 重跑 step2',
      })
      const fb = [
        `【上一次输出的问题】有 ${verbatim.hardCount} 句台词不是剧本原句 (被截短/改写/凭空多出): ${detail}`,
        '→ 请从 ctx.script_dialogue 【逐字复制】(不许压缩/改写/合并/截短), 每一句整行搬进某一镜。',
      ].join('\n')
      if (attempt < MAX_STEP2_VALIDATION_RETRIES) {
        // ★ qa-20261130-002: 【只重生成不合规的那几镜】, 其余镜头首轮结果原样保留 ——
        //   旧逻辑是把整包镜头全部重新生成一次 (实测 49 镜 → 36 句不合规 → 385s 的活重来一遍,
        //   还可能撞上游 420s 超时 → step2 整体失败, 用户什么都拿不到)。
        const decision = decideStep2Retry({
          script: scriptText,
          scriptLines: realScriptLines,
          shots: result.shot_details as any[],
          violations: verbatim.violations as any[],
          unassignedLines: findUnassignedScriptLines(scriptText, shotDialogues, realScriptLines),
          coverageFailed: false,
        })
        if (decision.kind === 'local') {
          const scope = decision.scope
          logTaskProgress('StoryboardPlanner', 'step2-local-retry', {
            episodeId, attempt: attempt + 1,
            reason: 'dialogue-not-verbatim',
            totalShots: (result.shot_details as any[]).length,
            targetShots: scope.targetShotNumbers.length,
            targetShotNumbers: scope.targetShotNumbers,
            carriedLines: scope.scriptLineRaws.length,
            groups: scope.groups.length,
            hint: '只重生成不合规的那几镜 (其余镜头首轮结果原样保留) —— 不再整包重来',
          })
          logTaskPayload('StoryboardPlanner', 'step2-local-retry-payload', {
            target_groups: scope.groups,
            script_dialogue: scope.scriptLineRaws,
          })
          localScope = scope
          feedback = ''
          attempt++
          continue
        }
        logTaskProgress('StoryboardPlanner', 'step2-validation-retry', {
          episodeId, attempt: attempt + 1, reason: 'dialogue-not-verbatim', detail,
          localRetrySkipped: decision.reason,
        })
        feedback = fb
        localScope = null
        attempt++
        continue
      }
      throw new Error(`[拆解] 有 ${verbatim.hardCount} 句台词不是剧本原句 (保留率 ${(verbatim.keepRate * 100).toFixed(1)}%): ${detail} (重试 ${attempt + 1} 次仍不合规)`)
    }

    // ── ③ ★ msg-20261214-013: 剧本里的【显式构图约束】必须【真的写回】, 不许只靠回喂 LLM 重跑 ──
    //   ★ 背景 (ep42 实测): 检测连中三次 scriptCount=22 / keptCount=0 / missingCount=22 ——
    //     每次「回喂给 LLM 重跑 step2」后 LLM 依然全丢 ⇒ 检测准、纠正压不住 ⇒ 最终 DONE 静默带过。
    //   ★ PM 方向 (AC8): 不再用"把约束喂回 LLM 让它重写"（3 次重跑仍全丢; 还会加长输入输出、撞 80KB 解析上限、
    //     每次重跑多烧一次全量 LLM 费用）⇒ 职责划分: LLM 只写画面内容, 【代码负责把约束兜底写进提示词】。
    //   ★ 落法: 按【拆解镜 ↔ 剧本镜】(step2 产出里的 source_shot) 映射 ⇒ 把该镜的约束句（正向化版本）
    //     追加进画面描述段 —— image_prompt 链路的 description + video_prompt 链路的 detailed_description(_zh)
    //     （★ 镜30 的多余人物在【视频】里也出现过 ⇒ 两条链路都必须带上同一句约束）。
    //   ★ AC3: 写回之后仍有缺失 ⇒ 显式失败（宁可拆解失败, 也不许"看起来成功、实际约束全丢"）。
    const shotsForConstraints = result.shot_details as any[]
    const enforcement = enforceCompositionConstraints({
      script: scriptText,
      shots: shotsForConstraints.map((d: any, i: number) => ({
        index: i,
        shot_number: d?.shot_number,
        source_shot: d?.source_shot ?? null,
        description: d?.description,
        action: d?.action,
        detailed_description: d?.detailed_description,
        detailed_description_zh: d?.detailed_description_zh,
      })),
    })
    if (enforcement.enforced.length > 0) {
      const applied = applyEnforcedConstraints(shotsForConstraints, enforcement.enforced)
      logTaskWarn('StoryboardPlanner', 'step2-composition-constraint-enforced', {
        episodeId,
        attempt: attempt + 1,
        scriptConstraintCount: enforcement.constraintCount,
        enforcedCount: applied.applied.length,
        alreadyPresent: applied.skipped.length,
        unmappedCount: enforcement.unmapped.length,
        enforced: applied.applied.map((e) => ({
          shot: e.shotNumber ?? e.shotIndex + 1,
          scriptShot: e.scriptShotNumber,
          kind: e.kind,
          text: e.text,
        })),
        hint: '★ 剧本里的显式构图约束已由【代码层】写回对应镜的画面描述（不再只靠回喂 LLM 重跑）⇒ 两条提示词链路（首尾帧图 / 视频）都带上',
      })
    }
    // ★ [piweb] msg-20261222-016: 构图约束按【文本定位】落到分镜（不再要求剧本有「第N镜」）。
    //   背景: 12-22 ep48 实跑 —— 散文剧本（只有 ## S1 场景头）+「画面里只有他一个人」⇒
    //   原实现靠 source_shot(=剧本镜号) 映射, 散文剧本该值只能 null ⇒ 硬档必然 400。
    //   ★ 镜数是 step1 定的, 不该让用户回剧本补镜号 ⇒ 改成"约束所在段落 ↔ 分镜描述"的文本重合定位。
    //   仍认不出 ⇒ 交给下面的分级: 散文剧本降级软档（只告警）。
    {
      const shotDescList = (result.shot_details as any[])
      const constraints = extractScriptCompositionConstraints(scriptText)
        .filter(c => c.kind === 'no_person' || c.kind === 'only_one_person')
      const POS_ZH: Record<string, string> = {
        no_person: '画面中只有已描述的画面元素。',
        only_one_person: '画面中只有已描述的这一位角色。',
      }
      let patched = 0
      const located: any[] = []
      for (const c of constraints) {
        const sentence = POS_ZH[c.kind]
        if (!sentence) continue
        if (shotDescList.some(d => String(d?.description || '').includes(sentence))) continue
        const { hits, paragraph } = locateConstraintShots({
          script: scriptText,
          constraintText: c.text,
          shots: shotDescList,
          maxHits: c.kind === 'only_one_person' ? 1 : 2,
        })
        for (const h of hits) {
          const d = shotDescList[h.index]
          if (!d) continue
          const base = String(d.description || '').trim()
          d.description = `${base}${base ? ' ' : ''}${sentence}`
          if (typeof d.detailed_description_zh === 'string' && d.detailed_description_zh.trim()) {
            d.detailed_description_zh = `${d.detailed_description_zh.trim()} ${sentence}`
          }
          patched++
          located.push({ kind: c.kind, text: c.text, shotIndex: h.index, score: h.score, paragraph: (paragraph || '').slice(0, 40) })
        }
      }
      if (patched) {
        logTaskWarn('StoryboardPlanner', 'composition-constraint-located-by-text', {
          episodeId,
          patched,
          located,
          hint: '★ 构图约束按【约束所在剧本段落 ↔ 分镜描述】的文本重合定位并写回（不依赖剧本镜号）',
        })
      }
    }

    const compositionCheck = checkCompositionConstraintsPreserved({
      script: scriptText,
      descriptions: (result.shot_details as any[])
        .map((d: any) => [d?.description, d?.detailed_description_zh].filter(Boolean).join('\n'))
        .join('\n'),
    })
    // ★ msg-20261214-013 (QA R2): 缺失分【硬/软】两档（PM 拍板）——
    //   硬 = 角色在场/构图（no_person / only_one_person）⇒ 缺失 ⇒ 阻断落库 + 给出「哪一镜缺哪条」清单;
    //   软 = 灯具归属/否定句措辞（no_other_motion / other）+ source_shot 判不出的分镜 ⇒ 兜底 + 告警放行。
    //   ★ 一律静默 DONE 或一律阻断 ⇒ 都视为未达 ⇒ 必须按类分级。
    const hardMissing = [
      ...enforcement.missing.filter(m => m.tier === 'hard').map(m => m.detail),
      ...compositionCheck.missing
        .filter(m => (m.kind === 'no_person' || m.kind === 'only_one_person'))
        // ★ [piweb] msg-20261222-015: 散文剧本（无第N镜）⇒ 硬档不可执行 ⇒ 降级软档（补不上只告警, 不卡整集）
        .filter(() => parseScriptShots(scriptText).length > 0)
        .map(m => `剧本里「${m.text}」没能写回`),
    ]
    const softMissing = [
      ...enforcement.missing.filter(m => m.tier === 'soft').map(m => m.detail),
      ...compositionCheck.missing.filter(m => !(m.kind === 'no_person' || m.kind === 'only_one_person')).map(m => `剧本里「${m.text}」没能写回`),
    ]
    if (softMissing.length > 0) {
      logTaskWarn('StoryboardPlanner', 'step2-composition-constraint-missing-soft', {
        episodeId,
        missingCount: softMissing.length,
        missing: softMissing,
        hint: '★ 软档缺失（灯具归属/否定句措辞/source_shot 判不出）⇒ 兜底 + 告警放行, 不阻断整集拆解（PM: 不为一句话卡住整集）',
      })
    }
    if (hardMissing.length > 0) {
      const detail = hardMissing.join('; ')
      logTaskWarn('StoryboardPlanner', 'step2-composition-constraint-missing-hard', {
        episodeId,
        scriptCount: compositionCheck.scriptCount,
        keptCount: compositionCheck.keptCount,
        missingCount: hardMissing.length,
        detail,
        softMissingCount: softMissing.length,
        softMissing,
        unmapped: enforcement.unmapped.map((m) => `剧本第${m.scriptShotNumber}镜「${m.text}」`),
        nullSourceShotCount: enforcement.nullSourceShotCount,
        hint: '★ 硬档缺失（角色在场/构图）⇒ 阻断落库（宁可失败, 也不静默落库）',
      })
      throw new Error(
        `[拆解] 剧本里的 ${hardMissing.length} 处显式构图约束没能写回画面描述（${detail}）`
        + `；其中 source_shot 为 NULL（判不出来源剧本镜）的分镜: ${enforcement.nullSourceShotCount} 个`
        + ` ⇒ 已中止拆解（宁可失败, 也不静默落库）`,
      )
    }

    // ── ③ 【同一句台词被分配到多个镜】的独立检查 (msg-20261203-002) ──────────
    //   ★ 为什么必须独立于逐字校验: 逐字校验是【逐句命中】口径 —— 两镜各自都逐字命中剧本同一行,
    //     它就 0 硬违规 (保留率 100%) → 「同一句被分配给两镜」这种形态结构上抓不到。
    //     实测 (drama 28 / ep31): 台词行数 15 vs 剧本 14 —— 多出来的是「阿芬：拿好。别数。」,
    //     同时出现在镜 #18 与 #19 (剧本里只有 1 次) → 成片里这句连着念两遍。
    //   ★ 判定按【次数】比: 剧本里同一句合法写两遍 (ep31「夜班补贴按四十二张床结算。」在第 10/13 块各一遍)
    //     → 产物落 2 镜不算违规; 剧本 1 次 / 产物 2 次才算。
    //   ★ 命中即【一次终止】: 不回喂 LLM 重试、不自动删改任何台词内容 (PM 定: 用户接受重新拆解)
    //     → 抛出去后 step2_details 不落库, step3 不执行 → 不会产出带重复台词的 storyboards。
    const duplicates = detectDuplicateDialogueAssignments({
      scriptLines: realScriptLines,
      shots: shotDialogues,
    })
    if (duplicates.length > 0) {
      logTaskWarn('StoryboardPlanner', 'step2-dialogue-duplicate-assignment', {
        episodeId,
        count: duplicates.length,
        detail: duplicates.map((d) => ({
          line: d.line, scriptCount: d.scriptCount, productCount: d.productCount, shotNumbers: d.shotNumbers,
        })),
        hint: '同一句台词在剧本里出现几次, 产物里就只能出现几次 → 一次终止, 不删改任何台词内容 (重跑一次拆解即可)',
      })
      throw new Error(formatDuplicateDialogueError(duplicates))
    }

    // ── ④ ★ msg-20261204-011 T2 (spec §4 R1 / R2 / §7 A7'): 【id 级】归属检查 ──────────
    //   ★ 为什么要再加一道: 上面那道 (detectDuplicateDialogueAssignments) 是【字符串级】口径 ——
    //     角色重复念同一句 (slogan / 口头禅) 会假阳性, 标点/空格抖动会假阴性。
    //   ★ 这一道用【剧本行的 dialogue_id】(剧本层按行生成, 跨阶段稳定) —— 无假阳假阴。
    //   R1: 同一个 id 完整落在 2 镜 → 违规; 唯一合法例外是 R2 (在自然停顿点拆开) → 由 R2 检查判。
    const scriptDialogueIndex = buildScriptDialogueIndexFromScriptLines(realScriptLines)
    const dialogueRefs = mapShotDialogueToScript(shotDialogues, scriptDialogueIndex)
    const r1Violations = detectSpecDuplicateDialogueById(dialogueRefs, scriptDialogueIndex)
    if (r1Violations.length > 0) {
      logTaskWarn('StoryboardPlanner', 'step2-dialogue-duplicate-by-id', {
        episodeId,
        count: r1Violations.length,
        detail: r1Violations.map(v => ({
          dialogueId: v.dialogueId, scriptLine: v.scriptLine, shotNumbers: v.shotNumbers,
        })),
        hint: '同一个剧本行 id 落在多个镜 → R1 违规, 一次终止 (不删改任何台词内容)',
      })
      throw new Error(formatSpecR1Error(r1Violations))
    }
    const r2Result = detectSpecCrossShotSplitsById(dialogueRefs, scriptDialogueIndex)
    if (r2Result.violations.length > 0) {
      logTaskWarn('StoryboardPlanner', 'step2-dialogue-cross-shot-split-invalid', {
        episodeId,
        count: r2Result.violations.length,
        detail: r2Result.violations.map(v => ({
          dialogueId: v.dialogueId, scriptLine: v.scriptLine, shotNumbers: v.shotNumbers, reason: v.reason,
        })),
        hint: '跨镜拆分必须在自然停顿点 (spec §4 R2) —— 一次终止, 不自动删改台词内容',
      })
      throw new Error(formatSpecR2Error(r2Result.violations))
    }

    break
  }

  await savePlanningData(episodeId, {
    step2_done_at: now(),
    step2_details: result.shot_details,
  })
  // ★ Sprint 24 fix_4 (PM msg-20261026-104): step2 变了 → step3 的产物必然失效 → 清掉 step3 完成标记。
  //   不清的话 getPlanningState 会从 planning_data 里推断出 current_step=3 (陈旧)
  //   → 用户/前端以为 step3 已完成 → 直接去跑 step 6/8/9 → 用的是上一次的旧分镜
  //   (这次就是 95 字符空壳的 video_prompt)。
  //   ⚠️ 只清标记, 不动 storyboards 表 —— 已落库的分镜要等重跑 step3 才被 DELETE+INSERT 替换。
  const clearedStep3 = await clearPlanningSteps(episodeId, ['step3'])
  if (clearedStep3) {
    logTaskProgress('StoryboardPlanner', 'step2-rerun-cleared-step3', {
      episodeId,
      shotCount: result.shot_details.length,
      hint: 'step2 跑完 → step3 完成标记已失效 (库里的旧分镜要等重跑 step3 才被替换)',
    })
  }
  logTaskSuccess('StoryboardPlanner', 'step2-done', {
    episodeId, shotCount: result.shot_details.length,
  })
  return result
}

// ─── Step 3: persist (V4 治本: V3 zod 再校验 + DB 事务, 防 step2→step3 数据漂移) ─────────

/**
 * ★ msg-20261204-011 T2 (spec §7b): 本镜台词的【归属角色】(dialogue_owner)。
 *
 *   · 取台词【第一行】的说话人 → 在本镜 character_ids 里找对应角色。
 *   · ★ 找不到就返回 null (不猜) —— 归属者标错比不标更坏 (下游会照着它配音/对轴)。
 *   · 角色名比对走"去括号备注 + 去空白"的口径 (跟 H3 侧 normalizeH3SpeakerName 同思路)。
 */
function resolveSpecDialogueOwnerCharacterId(
  dialogue: string,
  characterIds: number[],
  characters: Array<{ id: number; name: string }>,
): number | null {
  const firstLine = String(dialogue || '').split('\n').map(l => l.trim()).find(Boolean)
  if (!firstLine) return null
  const sp = splitSpeakerLine(firstLine)
  if (!sp?.speaker) return null
  const norm = (x: string) => String(x || '')
    .replace(/[（(].*?[)）]/g, '')
    .replace(/[\s·・]/g, '')
    .trim()
  const target = norm(sp.speaker)
  const raw = String(sp.speaker || '').trim()
  const hit = (characters || []).find(c =>
    characterIds.includes(c.id) && (norm(c.name) === target || String(c.name || '').trim() === raw),
  )
  return hit ? hit.id : null
}

export async function runStep3(opts: {
  dramaId: number
  episodeId: number
  shotDetailsOverride?: ShotDetailsItem[]
  /** Sprint 19: prompt 模板 id (默认 general); 未知 id 直接抛错, 不静默 fallback */
  templateId?: string
}): Promise<{ createdStoryboardIds: number[] }> {
  const { dramaId, episodeId, shotDetailsOverride, templateId } = opts
  const tpl = getTemplate(resolveTemplateId(templateId))
  logTaskProgress('StoryboardPlanner', 'step3-begin', { dramaId, episodeId, templateId: tpl.id })

  const planningData = await getPlanningData(episodeId)
  const details = shotDetailsOverride || planningData.step2_details
  if (!details || !details.length) throw new Error('No step2 details found, run step2 first')

  // ★ Sprint 33 T3 (PM msg-20261103-140): 过渡镜标记 —— 按 shot_number 从 step1_plan 反查回填。
  //   ★ 不透传给 step2 LLM, 也不靠 step2 复述 (LLM 复述会漂/会漏) → 统一在这一层回填。
  //   step1_plan 已经在这里可取 (planningData.step1_plan)。
  const transitionMap = buildTransitionMap(planningData.step1_plan as any)

  // Task B (PM msg-20261010-003 task_B): 用 V3 zod 再次校验 (防 step2→step3 之间数据被改 / wizard 模式下用户编辑过的 details override)
  //   失败 throw 出去, 不进 DB 事务, 主流程返回 4xx
  //
  // ★ Sprint 23 fix_1 (PM msg-20261026-100): schema 必须取【模板自己的】item schema,
  //   不能再硬编码 general 的 ShotDetailsItemSchema ——
  //   z.object() 默认 strip 未声明的 key, general 的 schema 没声明 H3 的 4 个专有字段
  //   → 那 4 段在 revalidate 时被剥掉 → assembleH3 拿到 undefined → 18 镜 video_prompt 全是 95 字符空壳,
  //     而且全程没有任何日志告警 (静默产出)。
  //   general 模板的 itemSchema 就是同一个 ShotDetailsItemSchema 对象 → general 行为逐字不变。
  const revalidated = z.array(tpl.step2.itemSchema).safeParse(details)
  if (!revalidated.success) {
    const firstIssue = revalidated.error.issues[0]
    // zod v4 缺字段的 message 就是 "Invalid input" —— 不带字段名, 用户看不懂是哪缺了。
    //   把 issue.path 拼进去 (例: "step3 zod 校验失败 [shot_details.0.subject_definitions]: ...")。
    const issuePath = firstIssue?.path?.length ? firstIssue.path.join('.') : ''
    logTaskWarn('StoryboardPlanner', 'step3-zod-revalidation-failed', {
      episodeId,
      templateId: tpl.id,
      issueCount: revalidated.error.issues.length,
      issuePath,
      firstIssue,
    })
    throw new Error(`step3 zod 校验失败${issuePath ? ` [${issuePath}]` : ''}: ${firstIssue?.message || 'unknown'}`)
  }
  // QA msg-20261021-077 Bug-3: 按 shot_number 排序, 后续所有"上一镜/前面几镜"的推导都依赖这个顺序。
  //   修前: LLM 乱序返回 shot_details 时, 承接上一镜会承接错镜头, 道具时序的 earlierTexts 也不对;
  //         applyDurationPolicy 的"场景首镜"判定同样按数组位置算, 会一起错。
  const validatedDetails = revalidated.data.sort((a, b) => a.shot_number - b.shot_number)
  // ★ msg-20261213-008 (AC4): 记下【模型自报的 duration】—— 后面要拿它跟代码五因子值比偏差 (>30% ⇒ 以代码值为准 + 告警)。
  //   ★ 必须在 applyDurationPolicy 之前记 (那一步会把 duration 覆盖成代码值)。
  for (const det of validatedDetails as any[]) {
    det.__specModelDuration = Number(det.duration || 0)
  }

  // Sprint 17 (PM msg-20261021-076) Task A/B/C/F: 注入 + 校验需要 ctx
  //   ctx.characters → 角色外貌 (Task A) + character_ids 反查 (Task F③)
  //   ctx.scenes[].prompt → 场景 description (Task F① 道具时序校验的"合法来源")
  const ctx = await readStoryboardContextForPlanner(episodeId, dramaId)

  // ── Sprint 18 Task A (QA msg-20261021-078): 台词角色白名单 ──
  //   来源是【剧本原文】(ctx.script = episodes.script_content || episodes.content),
  //   跟 autoFillSpeakerFromScript 同源 —— PM 拍板 D2: 不用 characters 表,
  //   因为 characters 可能被改名/合并, 剧本原文才是真相。
  //   ★ msg-20261204-011 T4: 提前到这里 —— 新口径的台词字数按【规范化之后】的文本算
  //     (跟落库口径一致), 规范化必须在结算之前跑。
  const speakerWhitelist = resolveSpeakerWhitelist(ctx.script)

  // ── Sprint 11 R1/R2/R3 (PM msg-20261016-002): 时长体系接入 V4 新链路 ──
  //   修前: validatedDetails.map 直接用 det.duration (LLM 自由给值) 落库,
  //         19 镜全是 4/5/6s 匀速短镜头 (episode 12 实测 Σ=92s vs 旧链路 episode 3 Σ=327s),
  //         五因子估算 / 钩子保护 / 场景过渡 / Σ 收敛 全部失效 — 这是"AI 味""平"的直接原因。
  //   修后: applyDurationPolicy 统一入口, 顺序跟旧 agent 路径 (storyboard-tools.ts) 完全一致:
  //     阶段 1 (逐镜 R1+R3): 五因子估算 → 场景首镜 +0.5s → clamp [VIDEO_MIN=4, VIDEO_MAX=15]
  //     阶段 2 (整集 R2):     Σ 收敛到自动 target, 钩子镜豁免 + 非钩子镜不低于 4s
  //   VIDEO_MAX=15 是 H3 平台硬上限 (用户 2026-10-16 拍板 D2), 严禁放宽。
  // ★ msg-20261204-011 T4 (spec §5): 本集的【目标时长】= 预算等式里的 target。
  //   ★ 必须在 applyDurationPolicy 之前取 —— 那套旧口径会按【自己的 Σ 口径】回写 target_duration
  //     (过渡镜按估算时长算进 Σ / 无台词镜按 ~5.5s 算) → 与 spec §5.1 的 Σ 口径
  //     (过渡镜不进 Σ / 无台词镜恒 4s) 不是一回事; 拿被撑大的数当预算基准会算错。
  // ★ [piweb] msg-20261222-012: 统一 target 口径 —— 优先用 step1 实际用过的值。
  //   原来 step3 独立走 getEpisodeTargetSeconds()（episode.target_duration ?? 默认 90/100）,
  //   与 step1 的推导值（如 25）不同源 ⇒ 同一集会在日志里出现两个 target。
  const specTargetSeconds = (planningData.step1_target && planningData.step1_target > 0)
    ? planningData.step1_target
    : getEpisodeTargetSeconds(episodeId)

  //   ★ alignTarget: false —— 旧口径的 target 回写让位给新口径 (下面 spec 结算之后自己回写)。
  //     旧口径按自己的 Σ 算出来的 target 会把新口径的预算基准撑大 → 补齐机制会多补一堆镜。
  const convergedTotalDuration = applyDurationPolicy(episodeId, validatedDetails, { alignTarget: false })
  // ★ msg-20261203-002: 【同一句台词被分配到多个镜】的独立检查 —— 落库前的最后一道闸。
  //   ★ 为什么 step2 之外还要再卡一道: step2 命中时【不落 step2_details】(抛错在 savePlanningData 之前)
  //     → planning_data 里还留着【上一次】的 step2_details → 用户直接点 step3 会把那份旧的重复台词产物落库。
  //     这里再卡一道 → 任何路径都落不下带重复台词的 storyboards (PM: 终止时不得落 storyboards)。
  //   ★ 不改 step3 的落库/清库逻辑 (DELETE+INSERT 替换语义一行未动) —— 只是多一道校验闸。
  const step3Duplicates = detectDuplicateDialogueAssignments({
    scriptLines: parseRealScriptDialogue(ctx.script, (ctx.characters || []).map((c: any) => String(c.name || ''))),
    shots: validatedDetails.map((d: any, i: number) => ({ index: i, shotNumber: d?.shot_number, dialogue: d?.dialogue })),
  })
  if (step3Duplicates.length > 0) {
    logTaskWarn('StoryboardPlanner', 'step3-dialogue-duplicate-assignment', {
      episodeId, count: step3Duplicates.length,
      detail: step3Duplicates.map((d) => ({
        line: d.line, scriptCount: d.scriptCount, productCount: d.productCount, shotNumbers: d.shotNumbers,
      })),
      hint: '同一句台词在剧本里出现几次, 产物里就只能出现几次 → 落库前终止 (不删改任何台词内容)',
    })
    throw new Error(formatDuplicateDialogueError(step3Duplicates))
  }
  // ★ Sprint 33 追加单2 (PM msg-20261103-149): 过渡镜豁免全局时长策略 —— duration 强制 2s。
  //   applyDurationPolicy 是 Sprint 11 起的既有机制 (五因子估算 → 钩子保护 → Σ 收敛), 它不认识
  //   is_transition → 会把过渡镜的 2s 重算成 5.5s (而且它的 clamp 下限是 4s, 连钩子豁免也救不回)。
  //   ★ 放在【之后】覆写 → 非过渡镜的时长计算路径一行未动 (Sprint 11 R1/R2/R3 的设计不碰)。
  const transitionDurationFixed = applyTransitionDurationOverride(validatedDetails as any, transitionMap as any)
  // ★ msg-20261224-002: 过渡镜标记【一次性解析后随镜带下去】——
  //   改动前这标记在两处按【镜号】回查 transitionMap (specShots 组装时 + 结算后)，而结算会重排镜号
  //   ⇒ 回查会打到别的镜 / 查不到 ⇒ 过渡镜标记丢失或错位 (实测 ep47 #7 过渡镜落库 8s: 标记丢了 ⇒ 时长被当普通镜重算)。
  //   ⇒ 这里解析一次写进 det.__specIsTransition / __specTransitionKind, 后面一律【带下去】, 不再按镜号回查。
  for (const det of validatedDetails as any[]) {
    const tInfo = transitionMap.get(det?.shot_number)
    det.__specIsTransition = tInfo?.isTransition === true
    det.__specTransitionKind = tInfo?.kind ?? null
  }
  logTaskProgress('StoryboardPlanner', 'duration-policy-applied', {
    episodeId,
    shotCount: validatedDetails.length,
    convergedTotal: convergedTotalDuration,
    durationRange: {
      min: Math.min(...validatedDetails.map(d => d.duration ?? 0)),
      max: Math.max(...validatedDetails.map(d => d.duration ?? 0)),
    },
    transitionDurationFixed,
  })

  // ── ★ msg-20261204-011 T4 (spec §5 / §5.1 / §5.2 / §5.2b): 时长结算新口径 ──────────
  //   ★ 这一段是【新的结算口径】, 取代 applyDurationPolicy 的旧结算 (五因子估算 + 旧 Σ 收敛):
  //     · 单镜时长 = clamp(L_min, 4, 12)              (§5)
  //     · 钩子镜独立下限 (首 4s / 末 8s / 悬念 10s)     (§5.0)
  //     · Σ = Σ(台词镜) + 4 × count(无台词镜)          (§5.1; 过渡镜不进 Σ, §9.3)
  //     · 超预算 → 删无台词镜 (底线 0.9×target)         (§5.2①)
  //     · 欠预算 → 补无台词镜 (停点确定性)              (§5.2b)
  //   ★ 台词文本用【规范化之后】的那份 (落库口径) —— 字数算错 → floor 算错 → 镜长算错。
  const specNormalizedByDetail = new Map<any, { text: string; changed: boolean; splitLines: number[] }>()
  for (const det of validatedDetails as any[]) {
    try {
      specNormalizedByDetail.set(det, normalizeDialogueForStorage(det.dialogue, speakerWhitelist))
    } catch (err: any) {
      specNormalizedByDetail.set(det, { text: det.dialogue || '', changed: false, splitLines: [] })
      logTaskWarn('StoryboardPlanner', 'dialogue-normalize-failed', {
        episodeId,
        shotNumber: det.shot_number,
        error: err?.message || String(err),
        hint: 'dialogue 规范化失败, 保持原样落库 (不影响本次分镜拆解)',
      })
    }
  }
  // ── ★ msg-20261224-001: 「一镜一个 beat」的【可判定落地】────────────────────────────
  //   high 档场次里 description 同时写了『施力动作』与『受力结果』的镜 ⇒ 按【句边界】拆成
  //   『过程镜 + 结果镜』两镜 (零新增 LLM 调用)。
  //   ★ 判定复用既有 isLikelyMultiBeatShot() + 既有动作线索词表 (detectMotionSignals) ⇒ 不新建第二套词表。
  //   ★ 实测 ep48 镜#5: 『…两刀半空相撞迸出火星。拦路者被推得后退两步，后背撞上土墙，手中刀脱手…』
  //     ⇒ 拆成 A『猛冲上前/单刀劈下/横刀上迎/相撞迸出火星』 + B『被推得后退两步/撞上土墙/刀脱手』。
  //   ★ 拆出来的两镜都进下面的结算 (时长按 §5 重算) ⇒ 场景 Σ 由结算重新收敛到密度档区间内。
  const densityOfFn3 = (fn: string | null | undefined): 'low' | 'medium' | 'high' | null => {
    if (!fn) return null
    const d = INTENTION_TEMPLATES[fn as DramaticFunctionKey]?.shotDensity
    return (d as 'low' | 'medium' | 'high') || null
  }
  const densityMap3 = computeSceneDensityMap(validatedDetails as any[], densityOfFn3)
  {
    const splitLog: any[] = []
    const nextDetails: any[] = []
    for (const det of validatedDetails as any[]) {
      const density = densityMap3[Number(det?.scene_id)] || null
      const motionSignals = detectMotionSignals([det?.action, det?.description, det?.result])
      const isMulti = isLikelyMultiBeatShot({ density, durationSeconds: det?.duration, motionSignals })
      // ★ 过渡镜不拆 (桥镜本来就短, 拆了会把 2s 的桥镜变成两镜)
      if (!isMulti || (det as any).__specIsTransition === true) { nextDetails.push(det); continue }
      const split = splitMultiBeatShot({
        description: det?.description,
        action: det?.action,
        result: det?.result,
        startState: (det as any)?.start_state,
        durationSeconds: det?.duration,
      })
      if (!split.split || !split.halves) { nextDetails.push(det); continue }
      const [first, second] = split.halves
      // 过程镜 = 原 det 改写; 结果镜 = 新 det (其余字段沿用, 台词归过程镜)
      det.description = first.description
      det.result = first.result
      // ★ 标记: 这两半是【已按 beat 拆开】的镜 ⇒ 不该再被『多 beat 兜底』重复报警 (它按线索数判, 半段也可能有 3+ 个线索)
      ;(det as any).__specSplitShot = true
      if (first.startState) (det as any).start_state = first.startState
      const detB: any = { ...det }
      detB.description = second.description
      detB.result = second.result
      ;(detB as any).start_state = second.startState
      detB.dialogue = ''
      ;(detB as any).__specSplitShot = true
      // ★ 临时同号 ⇒ 结算后统一重排 (镜号已不参与任何标记判定)
      detB.shot_number = det.shot_number
      nextDetails.push(det, detB)
      splitLog.push({
        shotNumber: det.shot_number,
        sceneId: det.scene_id ?? null,
        density,
        signals: split.signals,
        splitSentence: split.splitSentence,
        firstDescription: first.description,
        secondDescription: second.description,
        firstSignals: first.signals,
        secondSignals: second.signals,
      })
    }
    if (splitLog.length) {
      validatedDetails.splice(0, validatedDetails.length, ...nextDetails)
      logTaskWarn('StoryboardPlanner', 'shot-multi-beat-split', {
        episodeId,
        count: splitLog.length,
        shots: splitLog,
        hint: '★ high 档场次里『过程 + 结果』同镜 ⇒ 已按句边界拆成过程镜 + 结果镜 (零新增 LLM 调用; 判定复用既有多 beat 口径)',
      })
    }
  }

  const specShots: SpecShot[] = (validatedDetails as any[]).map((det: any, i: number) => ({
    index: i,
    ref: det,
    shotNumber: det.shot_number,
    dialogue: specNormalizedByDetail.get(det)?.text || '',
    chars: countSpecChars(specNormalizedByDetail.get(det)?.text),
    duration: det.duration,
    // ★ msg-20261213-008 (AC4): 五因子估算下限 —— 与 agent 路径 (单镜重新生成) 同一把尺子。
    //   ★ 统一入口 resolveShotDurationSec(): 景别 baseline × 密度 × 运镜速度, floor=台词floor+1, clamp≤15。
    //   ★ 密度来源固定为 intent_function → INTENTION_TEMPLATES[fn].durationCoefficient (两条路径同源)。
    durationFloor: resolveShotDurationSec({
      shot_type: det.shot_type,
      movement: det.movement,
      dialogue: specNormalizedByDetail.get(det)?.text || '',
      intent_function: det.intent_function,
    }).seconds,
    // ★ msg-20261224-002: 用【一次性解析后带下来的标记】(不再按镜号回查 —— 结算会重排镜号)
    isTransition: (det as any).__specIsTransition === true,
    isEmotionalTurn: SPEC_S5_INTENT_FUNCTIONS.includes((det.intent_function || '') as any),
  }))

  // ── ★ msg-20261208-035 (AC8~AC12): 剧本镜来源解析 + 内容驱动 target 口径 ──────────
  //   · 每个主体镜判出【来源剧本镜号】+【剧本原有镜 / 拆细分镜】(AC8 ⇒ 落库成两列)
  //   · 判不出 ⇒ 删镜逻辑退回改动前行为 + WARN (AC10: 不静默改变结果)
  //   · target 显式包含【剧本里独立纯画面信息镜】的额度 (AC12, 上限 240s)
  const specCharacterNames = (ctx.characters || []).map((c: any) => String(c.name || '')).filter(Boolean)
  const specSourceResolution = resolveScriptShotSources({
    script: ctx.script || '',
    characterNames: specCharacterNames,
    shots: specShots.map((s, i) => ({
      index: i,
      dialogue: s.dialogue,
      declaredSourceShot: (s.ref as any)?.source_shot ?? null,
      visualText: `${(s.ref as any)?.description || ''} ${(s.ref as any)?.action || ''}`,
    })),
  })
  if (specSourceResolution.resolved) {
    for (const a of specSourceResolution.assignments) {
      const shot = specShots[a.index]
      if (!shot) continue
      shot.sourceShot = a.sourceShot
      shot.origin = a.origin
    }
  } else {
    logTaskWarn('StoryboardPlanner', 'spec-shot-source-unresolved', {
      episodeId,
      warnings: specSourceResolution.warnings,
      scriptShotCount: specSourceResolution.blocks.filter(b => b.shotNumber != null).length,
      hint: '判不出分镜的剧本来源 ⇒ 删镜逻辑退回改动前行为 (只看有没有台词) 并 WARN (msg-20261208-035 AC10)',
    })
  }


  // 末镜是不是悬念镜 (spec §5.0: 悬念末镜下限 10s) —— 判定口径跟既有 isCliffhangerScene 同源
  //   (scene 的 intention.function 命中 '悬念')。★ 数据源取 storyboards.scene_intention 聚合
  //   (scenes 表没有 intention 列) —— 跟 applyDurationPolicy 的 intentionByScene 同源。
  const specSceneIntention = new Map<number, { intention?: { function?: string } | null }>()
  {
    const sbs = db.select({
      sceneId: schema.storyboards.sceneId,
      sceneIntention: schema.storyboards.sceneIntention,
    }).from(schema.storyboards).where(eq(schema.storyboards.episodeId, episodeId)).all()
    for (const sb of sbs) {
      if (sb.sceneId == null) continue
      if (specSceneIntention.has(sb.sceneId)) continue
      let fn: string | undefined
      try {
        fn = sb.sceneIntention ? (JSON.parse(sb.sceneIntention) as any)?.function : undefined
      } catch { /* 坏 JSON → 忽略 */ }
      if (fn) specSceneIntention.set(sb.sceneId, { intention: { function: fn } })
    }
  }
  const specLastDetail = (validatedDetails as any[])[(validatedDetails as any[]).length - 1]
  const specLastIsCliffhanger = typeof specLastDetail?.scene_id === 'number'
    ? isCliffhangerScene(specLastDetail.scene_id, specSceneIntention)
    : false

  // ★ AC12: 内容驱动 target —— 台词额度按【计划里台词镜的时长】(含钩子下限), 纯画面额度按【剧本里的无台词镜数】
  //   ⇒ target ≈ 这一版计划的 Σ ⇒ 剧本里的独立纯画面镜不会被当成废镜删掉 (上限 240s)
  const specPlanDialogueSeconds = computePlanDialogueSeconds(specShots, {
    lastShotIsCliffhanger: specLastIsCliffhanger,
  })
  const specContentTarget = computeContentDrivenTargetSeconds({
    blocks: specSourceResolution.blocks,
    planDialogueSeconds: specPlanDialogueSeconds,
    baseTarget: specTargetSeconds,
  })
  const specEffectiveTarget = specContentTarget.target

  const specSettlement = settleSpecDurations(specShots, specEffectiveTarget, {
    lastShotIsCliffhanger: specLastIsCliffhanger,
    // 补齐镜的内容由代码层模板生成 (spec §5.2b + 本单"零新增 LLM 调用"硬约束)
    makeFiller: (anchorShot, ordinal) => ({
      ref: buildSpecFillerShotDetail(anchorShot?.ref as any, { shotNumber: 900000 + ordinal }),
    }),
  })

  // 结算结果落回 validatedDetails: 删掉的镜真删 / 补出来的镜插进去 / 时长回写 / 镜号重排
  //   ★ 过渡镜标记【挂到镜对象上】(不按 shot_number 查) —— 下面镜号要重排 1..N,
  //     而 transitionMap 是按【结算前】的镜号建的 → 重排后按镜号查会对错镜。
  // ★ [piweb] msg-20261222-009（单4）: 兜底扫「一镜多 beat」—— 只告警不自动拆（拆镜由 step2 提示词按密度档执行）。
  {
    // ★ msg-20261224-001: 密度图复用上面那份 (拆镜后 scene 不变 ⇒ 同一张图)
    // ★ msg-20261224-001: 已按 beat 拆开的两半【不算多 beat】(它按线索数判, 半段也常命中 3+ 个线索)
    const multiBeat = (validatedDetails as any[]).filter((det) => (det as any)?.__specSplitShot !== true
      && isLikelyMultiBeatShot({
        density: densityMap3[Number(det?.scene_id)] || null,
        durationSeconds: det?.duration,
        motionSignals: detectMotionSignals([det?.action, det?.description, det?.result]),
      }))
    if (multiBeat.length) {
      logTaskWarn('StoryboardPlanner', 'shot-multi-beat-detected', {
        episodeId,
        count: multiBeat.length,
        shots: multiBeat.map((det: any) => ({
          shotNumber: det?.shot_number,
          sceneId: det?.scene_id,
          density: densityMap3[Number(det?.scene_id)] || null,
          duration: det?.duration,
          signals: detectMotionSignals([det?.action, det?.description, det?.result]),
        })),
        hint: '★ high 档场景里仍有"一镜多 beat"的镜 —— step2 未按密度档拆开, 可考虑重跑 step2 或加大 beat 规则权重',
      })
    }
  }

  const specFinalDetails: any[] = []
  for (const s2 of specSettlement.shots) {
    const det = s2.ref as any
    if (!det) continue
    det.duration = s2.duration
    // ★ msg-20261224-002: 标记已在上游一次性解析 ⇒ 这里只带下去 (按镜号回查会打到重排后的别的镜)
    det.__specIsTransition = det.__specIsTransition === true
    det.__specTransitionKind = det.__specTransitionKind ?? null
    // ★ msg-20261208-035 (AC8): 本镜的【内容来源】随结算一起带走 (落库成两列)
    det.__specSourceShot = s2.sourceShot ?? null
    det.__specShotOrigin = s2.origin ?? null
    specFinalDetails.push(det)
  }
  // ★ msg-20261213-010: 落库前【兜底取整到 3 秒的整数倍】——
  //   前面各阶段 (五因子 / clamp / Σ 收敛 / spec §5) 都已各自取整, 这里再兜一次底,
  //   保证【最终落库的 duration ÷ 3 = 整数】⇒ 与 H3 的 3 秒时间轴分段严格对齐 (末段不留半截)。
  //   ★ 过渡镜例外: duration 恒 2s (§9.2 硬规则) ⇒ 不动 (它的时间轴会切成 1 段 0-2s, 末段同样不留半截)。
  for (const det of specFinalDetails as any[]) {
    if (det.__specIsTransition === true) continue
    det.duration = roundUpToSegment(det.duration)
  }
  // ★ msg-20261224-002 AC3: 过渡镜落库 duration 恒 2s（spec §9.2 硬规则）——
  //   结算层已按 isTransition 强制过 2s, 这里再兜一道 ⇒ 任何后续覆盖路径都不会把它放大成 8s
  //   (实测 ep47 #7 过渡镜曾落库 8s: 标记按镜号回查失效 ⇒ 被当普通镜重算)。
  for (const det of specFinalDetails as any[]) {
    if (det.__specIsTransition === true) det.duration = SPEC_TRANSITION_DURATION
  }
  // ★ [piweb] msg-20261222-003 (P3): 剔除【夹在两个动作实镜之间】的环境空镜 ——
  //   实测 ep47: 抡刀(#6) → 空镜(#7,#8) → 两刀相撞(#9) → 空镜(#10,#11) → 撞墙(#12)
  //   ⇒ 动作被劈成三截。LLM 自己写的空镜也要挡（代码兜底, 提示词只是第一层）。
  const trimGuard = removeEmptyShotsBetweenActionShots(specFinalDetails as any[])
  if (trimGuard.removed.length) {
    logTaskWarn('StoryboardPlanner', 'action-beat-empty-shots-removed', {
      episodeId,
      removedCount: trimGuard.removed.length,
      removedShotNumbers: trimGuard.removedShotNumbers,
      hint: '夹在两个动作实镜之间的环境空镜已剔除（动作段必须连贯; 首/末位置的空镜不受影响）',
    })
    specFinalDetails.length = 0
    specFinalDetails.push(...(trimGuard.kept as any[]))
  }

  specFinalDetails.forEach((det, i) => { det.shot_number = i + 1 })
  validatedDetails.length = 0
  validatedDetails.push(...(specFinalDetails as any[]))

  // ★ [piweb] msg-20261222-011（组B）: 成片口径体检 —— 落库 Σ vs step1 plan Σ。
  //   为什么: step1 的体检只看 plan（ep47 plan 38s 判 ratio 1.00 通过），
  //   而落库后 Σ 被五因子/密度 scale/过渡镜覆盖抬到 68s（1.79×）却【没有任何告警】。
  //   这里把"plan → 落库"的漂移记下来（只告警，不阻断）。
  {
    const planSum = ((planningData.step1_plan || []) as any[]).filter(p2 => p2?.is_transition !== true)
      .reduce((sum, p2) => sum + (Number(p2?.duration) || 0), 0)
    const finalSum = (specFinalDetails as any[]).filter(d => d?.__specIsTransition !== true)
      .reduce((sum, d) => sum + (Number(d?.duration) || 0), 0)
    const drift = planSum > 0 ? finalSum / planSum : 1
    if (planSum > 0 && drift > 1.3) {
      logTaskWarn('StoryboardPlanner', 'episode-duration-drift', {
        episodeId,
        planSum,
        finalSum,
        drift: Number(drift.toFixed(2)),
        targetDuration: specEffectiveTarget,
        hint: '★ 落库总时长比 step1 plan 涨了 >30% —— 五因子/密度 scale/过渡镜覆盖都可能抬时长；'
          + '这不是错误, 但说明"plan 的 Σ 不代表成片", 评估时长应以落库为准',
      })
    }
  }

  // ★ msg-20261213-008 (AC4): 【模型值 vs 代码值】偏差 > 30% ⇒ 以代码值为准 + 留可查的告警记录。
  //   ★ 模型值 = step2 LLM 自报的 duration (det.__specModelDuration); 代码值 = 五因子统一入口算出来的。
  //   ★ 告警记录落在 logTaskWarn('StoryboardPlanner', 'duration-model-deviation') ⇒ 可查、可回溯。
  for (const det of validatedDetails as any[]) {
    // ★ [piweb] msg-20261222-011（组B）: 过渡镜跳过偏差覆盖 ——
    //   spec §9.2 规定过渡镜 duration 恒 2s，而这里是"以五因子代码值为准"的覆盖块,
    //   过渡镜 2s 会被五因子（全景/跟镜≈8s）覆盖掉 ⇒ 实测 ep47 #7 过渡镜落库 8s（口径与成本双污染）。
    if ((det as any).__specIsTransition === true) continue
    const modelSeconds = Number(det.__specModelDuration || 0)
    if (!modelSeconds) continue
    const codeSeconds = resolveShotDurationSec({
      shot_type: det.shot_type,
      movement: det.movement,
      dialogue: det.dialogue,
      intent_function: det.intent_function,
    }).seconds
    const dev = evaluateDurationDeviation({ modelSeconds, codeSeconds })
    if (!dev.shouldOverride) continue
    // ★ 以代码值为准 (AC4) —— 但只在本镜时长【低于】代码值时覆盖 (代码值更长 ⇒ 画面更从容, 不截断台词)
    if (det.duration < dev.codeSeconds) {
      det.duration = dev.codeSeconds
      logTaskWarn('StoryboardPlanner', 'duration-model-deviation', {
        episodeId,
        shotNumber: det.shot_number,
        modelSeconds: dev.modelSeconds,
        codeSeconds: dev.codeSeconds,
        deviationRatio: Number(dev.deviationRatio.toFixed(3)),
        shotType: det.shot_type,
        movement: det.movement,
        hint: '★ 模型自报时长与代码五因子值偏差 >30% ⇒ 以代码值为准 (AC4)',
      })
    }
  }

  logTaskProgress('StoryboardPlanner', 'spec-duration-settled', {
    episodeId,
    target: specSettlement.target,
    bounds: [specSettlement.lowerBound, specSettlement.upperBound],
    sum: specSettlement.sum,
    deleted: specSettlement.deleted,
    filled: specSettlement.filled,
    overBudget: specSettlement.overBudget,
    shotCount: specFinalDetails.length,
    lastShotIsCliffhanger: specLastIsCliffhanger,
    events: specSettlement.events,
    budgetPolicy: 'content-first',
    hint: '★ msg-20261222-003: content-first —— 只结算单镜时长(台词floor/钩子下限/五因子), 超预算只告警不删镜, 欠预算不补空镜; 动作段空镜另行剔除',
  })

  // ★ Sprint 47 T9 (PM msg-20261115-188): 收敛之后【再校验一次】—— 落库前保证没有装不下台词的镜
  //   ★ msg-20261204-011 T4: 这道闸挪到【新口径结算之后】—— 新口径把单镜时长定成 clamp(L_min,4,12),
  //     台词装不下 (L_min > 12) 的镜只能靠 spec §4 长独白规则拆镜, 这里必须拦住 (不压词/不砍词)。
  const step3Violations = checkDialogueFloor(validatedDetails as any)
  if (step3Violations.length > 0) {
    const detail = formatDialogueFloorViolations(step3Violations)
    logTaskWarn('StoryboardPlanner', 'step3-dialogue-floor-violation', {
      episodeId, count: step3Violations.length, detail,
    })
    throw new Error(`[拆解] 收敛后仍有 ${step3Violations.length} 个镜装不下台词: ${detail}`)
  }

  // ── ★ msg-20261204-011 T3 (spec §3): 画面描述禁区 —— 画面描述不许复述台词 ──
  //   ★ 口径: 画面描述里【逐字重合】台词正文的小句整句删掉 (冲突时以台词为准, spec §3 仲裁)。
  //   ★ 只删逐字重合的那几小句, 其余一字不动 (语义层面的复述由 prompt 侧管, 见 general.ts)。
  for (const det of validatedDetails as any[]) {
    const normText = specNormalizedByDetail.get(det)?.text ?? det.dialogue ?? ''
    const sanitized = sanitizeVisualDesc(det.description, normText)
    if (sanitized.removed.length > 0) {
      det.description = sanitized.text
      logTaskWarn('StoryboardPlanner', 'spec-visual-desc-sanitized', {
        episodeId, shotNumber: det.shot_number, removed: sanitized.removed,
        hint: '画面描述里复述了台词正文 → 按 spec §3 以台词为准, 整句删掉 (其余一字不动)',
      })
    }
  }

  // ★ msg-20261208-033: 画外音索引 —— 从【剧本原文】扫出所有带「（画外）」标记的台词行。
  //   为什么必须扫剧本: 剧本写的是「王生（画外）：…」, 但这个标记在下游会被剥掉
  //   (说话人归一 / 括号噪声清理) ⇒ 只看 dialogue 永远读不出"这一镜他是画外音"。
  //   ★ 只读剧本原文, 一个字都不改 (台词与配音不受影响)。
  const offScreenIndex = buildOffScreenSpeakerIndex(ctx.script)

  // 准备 INSERT values (含 V3 salvage 清洗 + imagePrompt 拼接), 放进 DB 事务里
  // ── ★ msg-20261224-003: 【成片口径体检】落库主体镜 Σ vs step1 plan 主体镜 Σ ────────────
  //   体检原先只看 step1 的 plan (中间态) ⇒ plan 与成片的差没人管
  //   (实测 ep48 plan 主体镜 Σ 37s → 落库 54s = 1.46×; ep49 77s → 102s, 而该场 high 档 Σ 上限 70)。
  //   ★ 只告警, 不自动改任何时长 / 不回滚 / 不阻断 (阈值可配, 默认 1.3×)。
  {
    const threshold = Number(process.env.FINAL_DURATION_VS_PLAN_RATIO || 1.3)
    const planItems = Array.isArray(planningData.step1_plan) ? (planningData.step1_plan as any[]) : []
    const planSum = new Map<number, number>()
    const planCount = new Map<number, number>()
    for (const it of planItems) {
      if (!it || it.is_transition === true) continue
      const sid = Number(it.scene_id)
      if (!Number.isFinite(sid)) continue
      planSum.set(sid, (planSum.get(sid) || 0) + Number(it.duration || 0))
      planCount.set(sid, (planCount.get(sid) || 0) + 1)
    }
    const finalSum = new Map<number, number>()
    const finalCount = new Map<number, number>()
    for (const det of validatedDetails as any[]) {
      if (det?.__specIsTransition === true) continue
      const sid = Number(det?.scene_id)
      if (!Number.isFinite(sid)) continue
      finalSum.set(sid, (finalSum.get(sid) || 0) + Number(det?.duration || 0))
      finalCount.set(sid, (finalCount.get(sid) || 0) + 1)
    }
    const sceneIds = Array.from(new Set([...planSum.keys(), ...finalSum.keys()]))
    const breaches = sceneIds.map((sid) => {
      const pSum = planSum.get(sid) || 0
      const fSum = finalSum.get(sid) || 0
      return {
        sceneId: sid,
        planSumSeconds: pSum,
        finalSumSeconds: fSum,
        ratio: pSum > 0 ? Number((fSum / pSum).toFixed(3)) : 0,
        planShotCount: planCount.get(sid) || 0,
        finalShotCount: finalCount.get(sid) || 0,
      }
    }).filter((x) => x.planSumSeconds > 0 && x.ratio > threshold)
    if (breaches.length) {
      const planTotal = Array.from(planSum.values()).reduce((a, b) => a + b, 0)
      const finalTotal = Array.from(finalSum.values()).reduce((a, b) => a + b, 0)
      logTaskWarn('StoryboardPlanner', 'final-duration-vs-plan-exceeded', {
        episodeId,
        threshold,
        planSumSeconds: planTotal,
        finalSumSeconds: finalTotal,
        ratio: planTotal > 0 ? Number((finalTotal / planTotal).toFixed(3)) : 0,
        shotCount: validatedDetails.length,
        scenes: breaches,
        hint: '★ 落库主体镜 Σ 明显超过 step1 plan 的 Σ ⇒ 成片比计划长 (只告警, 不自动改时长 / 不回滚 / 不阻断)',
      })
    }
  }

  const insertPayloads = validatedDetails.map((det, idx) => {
    // ★ msg-20261224-002 AC1/AC2: start_state 落库前硬校验（① 至少 1 个汉字 ② 长度 ≤ 60 字）——
    //   不合规 ⇒ flow-log 告警（镜号 + 实际值 + 长度 + 语种判定）⇒ 不静默通过;
    //   ★ 不因此让整轮拆解失败（不新增 4xx）, 也不改首帧取材口径（首帧仍取 start_state, 缺失回退 description）。
    const rawStartState = String((det as any)?.start_state || '').trim()
    if (rawStartState) {
      const hasChinese = /[\u4e00-\u9fff]/.test(rawStartState)
      const length = rawStartState.length
      if (!hasChinese || length > 60) {
        logTaskWarn('StoryboardPlanner', 'start-state-invalid', {
          episodeId,
          shotNumber: det.shot_number,
          sceneId: det.scene_id ?? null,
          length,
          hasChinese,
          isEnglish: !hasChinese,
          overLength: length > 60,
          value: rawStartState.slice(0, 120),
          hint: '★ start_state 必须【中文 + ≤60 字】(只写画面可见的姿态/位置/朝向/手持物) —— 不合规已记告警, 本轮不中止',
        })
      }
    }
    const cleaned = salvageImagePromptPermanent(det.image_prompt_permanent, {
      episodeId, shotNumber: det.shot_number,
    })

    // ── Sprint 17 Task A/B/C: 把 V4 三步重构丢掉的影视规则补回 video_prompt ──
    //   A 角色外貌: ctx.characters[].appearancePermanent (跟角色立绘同源) + personality (老路径"气质"维)
    //   B 承接上一镜: 同场景上一镜的 result 作为本镜起始状态 (老路径 四.3)
    //   C 戏型节奏: 按本镜 intent_function 选老路径 8 戏型公式 (老路径 三)
    //   注入位置: 三段式的【描述段末尾】—— 台词时间轴是生成期注入的 (会插在更靠后) → 台词排在外观之后 ✓
    // ── Sprint 17 Task F③: character_ids 必填 (老路径 character_ids 必填规则) ──
    //   画面里画了角色 (image_prompt_permanent.character_traits 非空) 却给空数组 → 反查补齐 + warn
    //   ⚠️ 必须排在【角色外貌注入】之前 (QA msg-20261021-077 Bug-1):
    //      appearanceBlock 靠 character_ids 找角色, 先算外貌后补 character_ids 的话,
    //      补回来的角色拿不到外貌 → Task A 角色外貌注入对它完全失效 (正好击穿本单核心目标)。
    const traitCount = cleaned.imagePromptPermanent?.character_traits?.length || 0
    //   ★ msg-20261204-011 T5 / AC11: 过渡镜【画面里没有人】(两种 kind 都是, spec §9.2)
    //     → 过渡镜不走"反查补齐"(LLM 在 action 里写个角色名就会被补回 character_ids,
    //       画面里就凭空多出一个人)。过渡镜的 character_ids 一律空。
    const isSpecTransition = (det as any).__specIsTransition === true
    const transitionKind = (det as any).__specTransitionKind ?? null
    const characterNameList = ctx.characters.map((c) => ({ id: c.id, name: c.name }))
    const allCharacterNames = ctx.characters.map((c) => c.name)
    //   ★ msg-20261208-033 (AC1): 只有 character_entry 类过渡镜才是【画面里没有人】——
    //     space 类过渡镜实测画面里【有人】(#3 画皮女在画面边缘 / #12 王生蹲在亮窗下)
    //     ⇒ space 类按【画面描述 + 动作】判在场 (【不含台词】: 台词里提到 ≠ 出镜)。
    //     character_entry 类保持现状 (015/016 单的保护, AC2 一个字节都不破)。
    const charIdResult = (isSpecTransition && transitionKind === 'character_entry')
      ? { effectiveIds: [] as number[], recovered: [] as number[], needsReview: false, mentionedAnyName: false }
      : resolveEffectiveCharacterIds({
        declaredIds: det.character_ids,
        traitCount,
        mentionText: isSpecTransition
          ? `${det.description || ''} ${det.action || ''}`
          : `${det.description || ''} ${det.action || ''} ${det.dialogue || ''}`,
        characters: characterNameList,
        allowRecoverWithoutTraits: isSpecTransition,
      })
    //   ★ msg-20261208-033 (AC4) + msg-20261208-035 (用户 2026-12-08 拍板「b 方案」):
    //     offScreenNames = 台词/剧本里标了「（画外）」的角色 —— 它只修饰【这一句的声音来自画外】,
    //     ★ 不再修饰【人物是否出镜】(是否出镜一律按本镜画面描述判, 见下面 shotVisibility)。
    //     ★ 这份名单照常落库 (storyboards.off_screen_speakers) —— 那是【声音来源】的可读记录, 配音照旧要用。
    const offScreenNames = resolveOffScreenSpeakers({
      dialogue: det.dialogue,
      offScreenIndex,
      characterNames: allCharacterNames,
    })
    //   ★ msg-20261208-035 (AC2): 按【本镜画面描述】判出镜 —— 「（画外）」只修饰声音来源。
    //     · 描述里【可见形态】提到角色 ⇒ 他在画面里 (关联 + 外貌进 prompt);
    //     · 描述里【只有声音形态】(「画外王生压低声音发问」/「王生（画外）低声开口」) ⇒ 不在画面里;
    //     · 标了画外但描述里他【可见】⇒ 以画面为准 (画外标记被推翻, 下面留 WARN 留痕);
    //     · 标了画外、描述里【完全没提到】他 ⇒ 按不在画面处理 (033 的保护)。
    const shotVisibility = resolveShotVisibility({
      description: det.description,
      action: det.action,
      characters: characterNameList,
      offScreenNames,
    })
    //   ★ 不出镜的两类 (关联表与外貌块都剔掉): ① 画面描述里只有声音形态 ② 标了画外且描述里完全没提到他。
    const offScreenExcludeNames = [...new Set([...shotVisibility.voiceOnlyNames, ...shotVisibility.markerOnlyNames])]
    //   ★ msg-20261208-033 (AC6): 本镜【拍得到什么】(局部特写 ⇒ 拍不到的脸/发/身材不填)
    const visibleCategories = resolveVisibleCategories({
      shotType: det.shot_type,
      description: det.description,
      action: det.action,
    })
    const { ids: onScreenIds } = filterOffScreenCharacterIds({
      ids: charIdResult.effectiveIds,
      characters: characterNameList,
      offScreenNames: offScreenExcludeNames,
    })
    // ── ★ msg-20261208-035 (AC4): 落库自检 —— 画面描述里【可见】提到角色却没进关联表 ⇒ 自动补关联 + WARN。
    //   ★ character_entry 类过渡镜跳过 (015/016 的硬约束: 人物尚未入画, 不能凭空加人)。
    //   ★ 自动补的证据门槛见 resolveOnScreenLinkPlan: 模型声明过 id, 或本镜 permanent 里有【他本人的】外貌项。
    const linkPlan = resolveOnScreenLinkPlan({
      visibility: shotVisibility.visibility,
      characterIds: onScreenIds,
      declaredIds: det.character_ids || [],
      traits: cleaned.imagePromptPermanent?.character_traits || [],
      appearances: ctx.characters.map(c => ({ id: c.id, name: c.name, appearance: c.appearancePermanent })),
      skip: isSpecTransition && transitionKind === 'character_entry',
    })
    let characterIds = linkPlan.ids

    // ── ★ msg-20261213-007 (AC1/AC2): 【无名可见身影指代】兜底 ──
    //   背景: 画面里明明有个身影, 但描述【不写角色名】(『盯住前方背影』/『跟在女子身后』/『窗上女子剪影』) 时,
    //     模型既没声明 id、permanent 里也没有【他本人的】外貌项 ⇒ 035 的 link plan 两种证据都不占 ⇒ 漏绑
    //     ⇒ 该角色的形象图/面部三视图挂不上、视频 subject_definitions 里也没有他 (用户实机: 她对着镜头走)。
    //   口径 (DEV 复核后定, 与 035 同原则: 宁可不补, 不可凭空加人):
    //     · 只在【性别化证据 (女子/男子…) + 候选唯一】时自动补绑; 无性别证据 (背影/剪影/轮廓/身影) 与代词一律只报不绑;
    //     · 载体投影 (剪影映在/贴在纸|窗上) 与空镜标记 (本镜无人物) 排除 —— 否则会凭空加人;
    //     · 否定语境 (没有人影 / 不出现女子) 不判。
    //   ★ 判定文本 = description + action + image_prompt_plot_state (step2 直出字段, 组装前即可得)。
    const presenceBound = characterIds
      .map((cid) => ctx.characters.find((c) => c.id === cid))
      .filter((c): c is NonNullable<typeof c> => !!c)
      .map((c) => ({ id: c.id, name: c.name, archiveText: c.appearancePermanent }))
    const presenceCandidates = ctx.characters.map((c) => ({ id: c.id, name: c.name, archiveText: c.appearancePermanent }))
    const presence = detectUnnamedVisiblePresence({
      description: det.description,
      action: det.action,
      imagePrompt: det.image_prompt_plot_state,
      boundCharacters: presenceBound,
      candidates: presenceCandidates,
    })
    if (presence.bindableId && !characterIds.includes(presence.bindableId)) {
      const addedChar = ctx.characters.find((c) => c.id === presence.bindableId)
      characterIds = [...characterIds, presence.bindableId]
      logTaskWarn('StoryboardPlanner', 'unnamed-visible-presence-auto-linked', {
        episodeId,
        shotNumber: det.shot_number,
        added: { id: presence.bindableId, name: addedChar?.name },
        evidence: presence.hits.filter((h) => h.strong).map((h) => `${h.kind}:${h.phrase}`),
        hint: '★ 本镜画面描述里出现【不写角色名的可见身影指代】且该角色候选唯一 ⇒ 已自动补进 character_ids (形象图/面部三视图/视频主体定义会带上他)',
      })
    }
    if (presence.needReview.length > 0) {
      logTaskWarn('StoryboardPlanner', 'unnamed-visible-presence-need-review', {
        episodeId,
        shotNumber: det.shot_number,
        kinds: presence.needReview.map((h) => `${h.kind}:${h.phrase}`),
        hint: '★ 本镜画面描述里有可见身影指代, 但指不出是哪个角色 / 候选不唯一 ⇒ 未自动补关联 (宁可不补, 不可凭空加人), 需人工确认',
      })
    }

    // ── ★ msg-20261208-033: permanent 外貌项按【本镜出镜角色】与【本镜拍得到什么】裁 (AC4/AC6) ──
    //   ① 画外音角色那部分剔掉 (同一条 value 里只剔他那一段, 不整条清空);
    //   ② 局部特写镜里拍不到的脸/发/身材剔掉 (拍鞋 ⇒ 只留 outfit; 拍脸 ⇒ 只留 face)。
    //   ★ 判不出就【不裁】(visibleCategories=null ⇒ 原样返回) —— 零回归。
    const trimmedPermanent = applyVisibilityAndOffScreenToPermanent(cleaned.imagePromptPermanent, {
      visibleCategories,
      // ★ msg-20261208-035: 只剔【真正不在画面里】的那两类 (声音形态 / 标了画外且描述里没提到)。
      //   标了画外但画面描述里他可见的 (如 shot13 的王生) ⇒ 不剔 —— 以画面为准。
      offScreenNames: offScreenExcludeNames,
      allCharacterNames,
    })
    // ── ★ msg-20261208-035 (AC4): 两条落库自检告警 (不静默放过) ──
    if (linkPlan.added.length > 0) {
      logTaskWarn('StoryboardPlanner', 'onscreen-character-not-linked', {
        episodeId,
        shotNumber: det.shot_number,
        added: linkPlan.added,
        traitCount,
        hint: '★ 本镜画面描述里写了这个角色 (可见形态) 但 character_ids 里没有 ⇒ 已按画面描述自动补关联 (他出镜, 外貌也会进 prompt)',
      })
    }
    if (linkPlan.needReview.length > 0) {
      logTaskWarn('StoryboardPlanner', 'onscreen-character-mentioned-not-linked', {
        episodeId,
        shotNumber: det.shot_number,
        names: linkPlan.needReview.map(c => c.name),
        hint: '★ 本镜画面描述里提到了这个角色, 但既没写 character_ids 也没有人物外貌项 ⇒ 未自动补关联 (宁可不补, 不可凭空加人), 需人工确认画面里到底有没有他',
      })
    }
    if (shotVisibility.overriddenOffScreenNames.length > 0) {
      logTaskWarn('StoryboardPlanner', 'offscreen-marker-overridden', {
        episodeId,
        shotNumber: det.shot_number,
        names: shotVisibility.overriddenOffScreenNames,
        hint: '★ 台词标了「（画外）」(只修饰声音来源), 但本镜画面描述里这个角色【可见】⇒ 以画面为准: 他在画面里 (保留关联与外貌项)',
      })
    }
    // ★ msg-20261205-016 项1: 落库用的 permanent —— 过渡镜剔掉【人物外貌项】(场景/光线/色调一项不动)。
    //   ★ msg-20261208-033 修正: character_entry (人物尚未入画) 一律剔 (015/016 单的保护, AC2);
    //     space 类过渡镜【画面里有人】时保留 (AC1) —— 没人时才剔 (与改动前一致);
    //     普通镜的 permanent 逐字不变 (只是多做了"按拍得到什么"的裁剪, 判不出就不裁)。
    const shouldStripPersonAppearance = isSpecTransition
      ? (transitionKind === 'space' ? characterIds.length === 0 : true)
      : false
    const permanentForDb = shouldStripPersonAppearance
      ? stripTransitionPersonAppearanceTraits(trimmedPermanent, {
        isTransition: true,
        characterAppearances: ctx.characters.map(c => c.appearancePermanent).filter(Boolean),
      }).permanent
      : trimmedPermanent
    if (charIdResult.recovered.length > 0) {
      logTaskWarn('StoryboardPlanner', 'character-ids-recovered', {
        episodeId,
        shotNumber: det.shot_number,
        recovered: charIdResult.recovered,
        traitCount,
        hint: '本镜画了角色但 character_ids 为空, 已按正文里的角色名反查补齐 (老路径 character_ids 必填规则)',
      })
    } else if (charIdResult.needsReview && !isSpecTransition) {
      // ★ Sprint 33 追加单5 (PM msg-20261104-153): 告警语义升级 + 两种情况必须分开:
      //   ① 【真空镜】(正文里一个角色名都没有) → 常态, 代码层已自动剔除外貌 → 只需留痕
      //   ② 【正文里出现了角色名, 但 character_ids 空且反查补不齐】→ LLM 漏填了 id (不是空镜)
      //      → 必须继续提示人工确认, 不能一律说成『已自动处理』, 那样就把真问题盖住了。
      const strippedTraitCategories = (cleaned.imagePromptPermanent?.character_traits || [])
        .map((t: any) => t?.category).filter(Boolean)
      if (charIdResult.mentionedAnyName) {
        logTaskWarn('StoryboardPlanner', 'character-ids-empty-but-traits', {
          episodeId,
          shotNumber: det.shot_number,
          traitCount,
          strippedTraitCategories,
          hint: '★ 本镜正文里出现了角色名, 但 character_ids 为空且反查补不齐 —— 需要人工确认画面里到底有没有角色 (外貌描述已自动剔除)',
        })
      } else {
        logTaskWarn('StoryboardPlanner', 'character-traits-stripped-for-empty-shot', {
          episodeId,
          shotNumber: det.shot_number,
          traitCount,
          strippedTraitCategories,
          hint: '本镜 character_ids 为空 (纯环境空镜) 但 character_traits 非空 → 拼进 image_prompt 的外貌描述已自动剔除 (画面里应该没有人)',
        })
      }
    }

    // ── Sprint 17 Task F①: 道具时序 (老路径 轴5) ──
    //   本镜出现的"情节道具", 如果所属 scene 的 description 没提过、前面同场景镜头也没提过 → 提前泄露 warn
    const sceneDescription = ctx.scenes.find((s) => s.id === det.scene_id)?.prompt || ''
    const earlierSceneTexts = validatedDetails
      .slice(0, idx)
      .filter((d) => d.scene_id === det.scene_id)
      .map((d) => `${d.description || ''} ${d.image_prompt_plot_state || ''}`)
    const leakedProps = findLeakedProps(
      `${det.description || ''} ${det.image_prompt_plot_state || ''} ${det.video_prompt_plot_state || ''}`,
      sceneDescription,
      earlierSceneTexts,
    )
    if (leakedProps.length > 0) {
      logTaskWarn('StoryboardPlanner', 'prop-leaked-before-scene-mention', {
        episodeId,
        shotNumber: det.shot_number,
        sceneId: det.scene_id,
        props: leakedProps,
        hint: '本镜出现了场景 description 里还没提过的道具 (老路径 轴5 道具时序) —— 词表不全, 只告警不拦截, 人工确认是否剧情时序错乱',
      })
    }

    // ── Sprint 18 Task A: 落库前规范化 dialogue ──
    //   LLM 常把多角色台词挤成一行 ('？"王秀兰：'), 老 parser 认不出第二个角色 →
    //   整行归给第一个角色 → 配音用第一个音色念两句, 时间轴/字幕/口型同步全错
    //   (Sprint 14 传 ref_audio + Sprint 15 对白时间轴都因此打折)。
    //   这里按白名单把多角色行拆成"每行一段"再落库, 下游任何消费者都不用再猜角色边界。
    //   ⚠️ 规范化失败【绝不能】导致整个分镜拆解失败 —— 兜底保持原样落库 + warn。
    //   ★ msg-20261204-011 T4: 规范化在【结算之前】已经跑过一遍 (字数口径要跟落库口径一致)
    //     —— 这里直接取预计算结果, 不重复规范化 (省一次调用, 也保证两处口径同源)。
    const specNorm = specNormalizedByDetail.get(det)
    const dialogueText = specNorm?.text ?? det.dialogue ?? ''
    const dialogueNormalized: { before: string; after: string; splitLines: number } | null
      = (specNorm && specNorm.changed)
        ? {
          before: (det.dialogue || '').slice(0, 60),
          after: specNorm.text.slice(0, 120),
          splitLines: specNorm.splitLines.length,
        }
        : null

    // ── ★ msg-20261204-011 T2 (spec §7b): 台词归属者 (dialogue_owner) ──
    //   ★ 多角色镜 = 多条关联 → "台词归属"不能靠"关联表首条"(不可靠) → 用这一列显式标记。
    //   ★ 归属规则: 本镜台词【第一行说话人】(spec §7b 用单数"那条" → 一镜一个归属者)。
    //   ★ 找不到对应角色就【不标】(标错比不标更坏)。
    const dialogueOwnerCharacterId = resolveSpecDialogueOwnerCharacterId(
      dialogueText, characterIds, ctx.characters,
    )

    // ── Sprint 19: prompt 组装交给模板 (general 模板 = 重构前的逐字搬家) ──
    //   通用层 (character_ids 恢复 / dialogue 规范化 / 道具时序校验) 在上面算完, 这里只传数据。
    //   Sprint 20 的 H3 模板会在这里换成自己的组装方式, 通用逻辑不用动。
    // ★ msg-20261214-004 (AC1): <location> 标记要每镜都有 ——
    //   本镜 location 为空时兜底取【本镜所在场景】的 location（与 agent 落库路径 storyboard-tools.ts 同口径）。
    //   ep42 实测: 32/32 镜的 location 字段为空 ⇒ <location> 标记 0/32 ⇒ H3 拿不到地点。
    const sceneLocation = String(ctx.scenes.find((s) => s.id === det.scene_id)?.location || '').trim()
    const effectiveLocation = resolveShotLocation(det.location, sceneLocation)
    // ── ★ msg-20261214-010 (AC1/AC7): 一镜多形态 ⇒ image_prompt 只拼【实体出镜】形态的 traits ──
    //   背景: ep42 镜30 (id=1476) 首帧出现两个画皮女 —— 同一镜的 image_prompt 开头把两个条目的 traits
    //     【无差别并列拼接】⇒ 模型据此画出两个人。★ 绑定本身是对的（窗内=实体人形态、窗纸上=鬼脸投影）。
    //   ★ 判定: 同一实体的多个形态 ⇒ 只留【实体出镜】的那一套; 非实体呈现（投影/剪影/倒影）不拼。
    //   ★ 判不准 ⇒ 兜底只留一套（宁可少给, 不得双给）; 每次丢弃都带 reason 留痕（AC7 不许静默丢弃）。
    //   ★ 被丢那套外貌仍由 description 承载（相邻镜/尾帧会补上）。
    const formCharactersForShot = characterIds
      .map((cid) => ctx.characters.find((c) => c.id === cid))
      .filter((c): c is NonNullable<typeof c> => !!c)
      .map((c) => ({ id: c.id, name: c.name, appearance: c.appearancePermanent }))
    // ── ★ msg-20261218-022 (AC1/AC2): 多形态镜的【中文描述必须能指名该形态】 ──
    //   背景: ep42 镜28 (id=1536) 描述里只写『画皮女』⇒ 归属判定判不出本镜是哪个形态
    //   ⇒ 『画皮女·人皮美人形态』被记为『归属不可判定』而丢弃 ⇒ 画面提示词里只剩另一形态的外貌
    //   ⇒ 生图画成了另一个形态 (用户 2026-12-18 21:5x 实看画面确认)。
    //   ★ 治上游 (用户拍板): 把【本镜 traits 已指向的那个形态】的名字写进中文描述
    //     ⇒ 归属判定(读描述)自然判得出 ⇒ 【判定逻辑本身不动】(010/016 一个字未改)。
    //   ★ 判据同源: 复用 010 的 traitBelongsToCharacter + distinctiveAppearanceSegments
    //     (与 decideTraitPlan 用的是同一套归属证据 ⇒ 不新增第二个事实源)。
    //   ★ 幂等: 描述里已经点名 ⇒ 不写; 判不出 (无证据/证据并列) ⇒ 不写 ⇒ 016 的告警照旧留痕。
    const formNaming = nameFormsInDescription({
      characters: formCharactersForShot,
      traits: trimmedPermanent?.character_traits || [],
      description: det.description,
      action: det.action,
    })
    if (formNaming.applied) {
      det.description = formNaming.description
      logTaskWarn('StoryboardPlanner', 'shot-form-named-in-description', {
        episodeId,
        shotNumber: det.shot_number,
        named: formNaming.named.map(n => ({ id: n.id, name: n.name, evidence: n.evidence })),
        rewrites: formNaming.rewrites,
        unresolved: formNaming.unresolved,
        hint: '★ 多形态镜: 描述里没点名形态 ⇒ 归属判定判不出 ⇒ 该形态被丢弃 ⇒ 画面画成另一个形态; 本单把本镜 traits 已指向的形态名写进中文描述 ⇒ 归属判定自然判得出 (判定逻辑未动)',
      })
    }
    const physicalFormSelection = selectPhysicalForms({
      characters: formCharactersForShot,
      description: det.description,
      action: det.action,
      shotType: det.shot_type,
    })
    // ── ★ msg-20261214-016 (AC1/AC2/AC3): 多形态镜的【形态身份必须在画面描述里可见】──
    //   背景: ep42 镜30 (id=1476) 首帧出现两个"画皮女"(巷中鬼形态实体 + 窗内人形态)。
    //   绑定本身正确(一镜两形态属预期), 但画面描述只写"人皮美人""翠色鬼脸" ⇒ 没有形态全名/标签
    //   ⇒ 007 的可见度档回落 face_visible ⇒ 两个形态都被当实体出镜 ⇒ 组装层把两套 traits 并列拼接。
    //   ★ 判据同源 (AC3): 复用 010 的 isFormMentionedInText (形态全名/形态标签/标签前缀)。
    //   ★ 软档 (AC2): 告警 + 清单 + 放行 ⇒ 不阻断整集拆解 (010 的兜底继续兜住"不双拼")。
    const formIdentityCheck = checkFormIdentityVisible({
      characters: formCharactersForShot,
      description: det.description,
      action: det.action,
    })
    if (formIdentityCheck.missing.length > 0) {
      logTaskWarn('StoryboardPlanner', 'shot-form-identity-not-visible', {
        episodeId,
        shotNumber: det.shot_number,
        missingCount: formIdentityCheck.missing.length,
        missing: formIdentityCheck.missing,
        boundFormCount: formIdentityCheck.boundFormCount,
        groupCount: formIdentityCheck.groupCount,
        keptIds: physicalFormSelection.keptIds,
        droppedCount: physicalFormSelection.dropped.length,
        hint: '★ 多形态镜: 形态身份在画面描述里认不出来 ⇒ 可见度档会回落 face_visible ⇒ 组装层无法区分实体出镜/非实体呈现; 软档 ⇒ 告警 + 清单 + 放行 (010 的兜底继续保证不双拼) —— 不阻断整集拆解',
      })
    }
    const traitPlan = decideTraitPlan({
      characters: formCharactersForShot,
      traits: trimmedPermanent?.character_traits || [],
      selection: physicalFormSelection,
    })
    // ── ★ msg-20261214-017 (AC1): 画外声角色的标志物不得写成画面光源 ──
    //   真实缺口: 既有 ensureOwnerlessLamp() 只作用在【videoPromptText】上 (general.ts:331),
    //   而 ep42 镜3/4/5 的『局部昏黄更灯暖光』住在【image_prompt 的 scene_aesthetic】里 ⇒ 从未被改写。
    //   ⇒ 本单把【标志物的光源归属】在 image_prompt 侧也摘掉 (改归无角色归属的场景灯)。
    //   ★ 判据同源: 集级角色 traits (既有画外声 trait 词表 + VOICE_ONLY_APPEARANCE_PATTERN) + 既有 LAMP_WORDS。
    const voiceOnlyRolesForShot = resolveVoiceOnlyRoles({
      characters: (ctx.characters || []).map((c: any) => ({ id: c.id, name: c.name, appearancePermanent: c.appearancePermanent })),
      shotVoiceOnlyNames: offScreenNames,
    })
    // ── ★ qa-20261218-001 R2 (PM 拍板): 本镜【实体在场】的角色名 ──
    //   口径 = 【是否绑定 storyboard_characters (characterIds) + 该镜可见度档 (face_visible/back_side_partial)】,
    //   ★ 不是用 off_screen_speakers 里有没有他 (镜3/镜5 的 off_screen_speakers 是 NULL, 但他依然不在画面里)。
    //   作用: 【实体角色提灯出镜】的镜里, 那盏灯是他本人带的道具 ⇒ 合法, 不得被当成画外声标志物而改写。
    // ★ 口径 = 【绑定 storyboard_characters (characterIds) + 该镜可见度档】(face_visible/back_side_partial = 实体出镜)
    //   ★ 不是 off_screen_speakers 里有没有他 (镜3/镜5 的 off_screen_speakers 是 NULL, 但他依然不在画面里)。
    const onScreenRoleNamesForShot: string[] = resolveOnScreenRoleNames({
      characterIds,
      characters: (ctx.characters || []) as Array<{ id?: number; name: string }>,
      shotType: det.shot_type,
      description: det.description,
      action: det.action,
    })
    let permanentForImagePrompt = trimmedPermanent
      ? {
        ...trimmedPermanent,
        character_traits: traitPlan.rebuiltTraits
          ?? (trimmedPermanent.character_traits || []).filter((_, i) => traitPlan.keepIndexes.includes(i)),
      }
      : trimmedPermanent
    //   ★ R2 (PM 拍板): 【不再要求本镜能识别出画外声角色】—— 改写对【任何镜】生效。
    //   ★ 唯一豁免 = 【该灯具属于本镜实体在场角色】(他本人提灯出镜 ⇒ 合法)。
    let lampAttributionRewrites: Array<{ from: string; to: string }> = []
    // ★ R2: 画面提示词 = permanent(氛围档) + description + plot_state 三段 (general.ts / minimax-h3.ts 同构)
    //   ⇒ 三段走【同一套】逐子句改写:
    //     · 只改【承载照明职能】的子句 ⇒ 远景元素 (镜9『远处更灯在巷口摇动』) 逐字保留;
    //     · 只改【角色归属的灯具写法】(更灯/更夫…灯 ⇒ 巷口一盏旧灯; 通用灯具油灯/灯笼/提灯 不动);
    //     · 归属角色本人实体在场 (他本人提灯出镜) ⇒ 豁免不改。
    const rewriteImagePromptText = (text: string | null | undefined): string => {
      if (!text || !String(text).trim()) return typeof text === 'string' ? text : ''
      const r = rewriteVoiceOnlyPropLighting({
        text,
        voiceOnlyRoles: voiceOnlyRolesForShot,
        onScreenRoleNames: onScreenRoleNamesForShot,
      })
      if (r.applied) lampAttributionRewrites.push(...r.rewrites)
      return r.text
    }
    if (permanentForImagePrompt) {
      const sceneAesthetic = permanentForImagePrompt.scene_aesthetic
      if (Array.isArray(sceneAesthetic) && sceneAesthetic.length > 0) {
        permanentForImagePrompt = {
          ...permanentForImagePrompt,
          scene_aesthetic: sceneAesthetic.map((item) => rewriteImagePromptText(item)),
        }
      }
      // ★ msg-20261218-021: 【角色特质(traits)】同样不得把画外声标志物写成光源 ——
      //   ep42 镜3 的 character_traits.body = 『冷青夜色与远处暖黄更灯交映』(暖黄+更灯 同子句 ⇒ 必须改)。
      //   ★ 017 只改了 scene_aesthetic ⇒ traits 这一处从来没被扫过/改过 (本单补上)。
      const traitEntries = permanentForImagePrompt.character_traits
      if (Array.isArray(traitEntries) && traitEntries.length > 0) {
        permanentForImagePrompt = {
          ...permanentForImagePrompt,
          character_traits: traitEntries.map((t: any) => (
            typeof t?.value === 'string' ? { ...t, value: rewriteImagePromptText(t.value) } : t
          )),
        }
      }
    }
    // ★ R2: 画面提示词的另两段 (画面描述 / 瞬时动作) 同样不得把画外声标志物写成光源
    //   (ep42 镜3 的瞬时动作『远处更灯的暖光掠过她的身影』—— 光归在画外声角色的灯上 ⇒ 必须摘掉归属)
    const imagePromptDescription = rewriteImagePromptText(det.description)
    const imagePromptPlotState = det.image_prompt_plot_state
      ? rewriteImagePromptText(det.image_prompt_plot_state)
      : det.image_prompt_plot_state
    // ★ R2: permanent 里被 salvage 出来的 plot_state 也走同一套改写 (画面提示词第三段)
    //   ★ 就地改写 cleaned.plotState ⇒ 组装输入那一行保持原样 (msg-20261214-033 钉住的形状不动)
    if (cleaned.plotState) cleaned.plotState = rewriteImagePromptText(cleaned.plotState)
    if (physicalFormSelection.dropped.length > 0) {
      logTaskWarn('StoryboardPlanner', 'image-prompt-traits-dropped', {
        episodeId,
        shotNumber: det.shot_number,
        kept: physicalFormSelection.keptIds,
        dropped: physicalFormSelection.dropped,
        mode: physicalFormSelection.mode,
        rebuilt: !!traitPlan.rebuiltTraits,
        hint: '★ 一镜多形态: 非实体呈现/判不准的形态已从 image_prompt 的 traits 里剔除（宁可少给, 不得双给）; 被丢那套外貌仍由 description 承载',
      })
    }
    // ★ msg-20261218-021: 【落库的 permanent】也要过同一套改写 ——
    //   017 只改了【组装产物】(image_prompt), 落库的 image_prompt_permanent 仍留着『更灯』
    //   (实测 ep42 镜4 的 scene_aesthetic = ['远处更灯投下局部暖黄光'] ⇒ 库里与画面提示词两种写法并存)
    //   ⇒ 本单让落库文本与组装产物一致 (各归各位: scene_aesthetic 归 scene_aesthetic, traits 归 traits)。
    const permanentForDbWithLampFix = permanentForDb
      ? {
        ...permanentForDb,
        ...(Array.isArray(permanentForDb.scene_aesthetic)
          ? { scene_aesthetic: permanentForDb.scene_aesthetic.map((item: any) => rewriteImagePromptText(item)) }
          : {}),
        ...(Array.isArray(permanentForDb.character_traits)
          ? {
            character_traits: permanentForDb.character_traits.map((t: any) => (
              typeof t?.value === 'string' ? { ...t, value: rewriteImagePromptText(t.value) } : t
            )),
          }
          : {}),
      }
      : permanentForDb
    const assembleInput = {
      // ★ R2 + ★ msg-20261218-021: 画面描述/瞬时动作用【改写后】的副本
      //   (det 本身不动; 021 起, 落库的 description 也用改写后的那份 ⇒ 库里不再留着『更灯』)
      //   ★ 保持 msg-20261214-004 钉住的形状 (shot: effectiveLocation === String(det.location … / location: effectiveLocation,)
      shot: effectiveLocation === String(det.location || '').trim()
        ? { ...det, description: imagePromptDescription, image_prompt_plot_state: imagePromptPlotState }
        : { ...det, location: effectiveLocation, description: imagePromptDescription, image_prompt_plot_state: imagePromptPlotState },
      prevShot: idx > 0 ? validatedDetails[idx - 1] : null,
      dialogue: dialogueText,
      characters: characterIds
        .map((cid) => ctx.characters.find((c) => c.id === cid))
        .filter((c): c is NonNullable<typeof c> => !!c)
        .map((c) => ({
          id: c.id,
          name: c.name,
          appearance: c.appearancePermanent,
          personality: c.personality,
          role: c.role,
        })),
      cleanedPermanent: { ...cleaned, imagePromptPermanent: permanentForImagePrompt },
      // ★ Sprint 33 T5: 过渡镜标记 → assemble 据此决定要不要剔掉 permanent 里的角色外貌
      isTransition: (det as any).__specIsTransition === true,
      transitionKind: (det as any).__specTransitionKind ?? null,
      // ★ Sprint 33 追加单5: 本镜【实际生效】的 character_ids (含反查补齐) →
      //   为空 = 纯环境空镜 → assemble 剔掉 permanent 里的角色外貌 (画面里本来没人)
      characterIds: characterIds,
    }
    const assembled = tpl.assemble(assembleInput)

    // ★ Sprint 23 fix_4 (PM msg-20261026-100): 模板级产物自检 —— 产物有问题就 fail fast,
    //   别静默落库一份空 prompt (上次 H3 四段全空, 全程零告警, 要到出片阶段才暴露)。
    //   general 没实现这个钩子 → 不校验 → 行为不变。
    // ★ msg-20261213-008 (AC2/AC3/AC5): 视频提示词的【机械校验】—— 只告警不拦死。
    //   ★ 落库前跑一遍: 运镜是否与 movement 字段一致、有没有违禁措辞、时间轴分段与 <location> 标记齐不齐。
    //   ★ 告警留痕 (logTaskWarn) ⇒ 可查、可回溯; 不抛错 —— 拦死会让整集拆解因一镜措辞整批失败。
    const cameraCheck = validateShotCameraTimeline(assembleInput, assembled)
    if (cameraCheck.issues.length > 0) {
      logTaskWarn('StoryboardPlanner', 'video-prompt-camera-timeline-issues', {
        episodeId,
        shotNumber: det.shot_number,
        templateId: tpl.id,
        issues: cameraCheck.issues.slice(0, 8),
        hint: '★ 视频提示词的运镜一致性/措辞禁令/标记齐全自检有告警 (AC2/AC3/AC5) —— 只留痕不拦落库',
      })
    }

    const assembleError = tpl.validateAssembled?.(assembleInput, assembled)
    // ── ★ msg-20261214-017 (AC1/AC2/AC5): 画外声角色的标志物不得写成画面光源 ──
    //   背景: ep42 镜3/4/5 把『更夫』(画外声)的标志物『更灯』写成了画面照明来源
    //   (镜3 的 scene_aesthetic = ["深青灰冷蓝夜色", "局部昏黄更灯暖光"])。
    //   ★ 校验对象 = 【组装产物】(image_prompt / description / video_prompt / scene_aesthetic) ⇒ 真实产出链路。
    //   ★ 判据同源: 集级角色 traits (既有画外声 trait 词表 + VOICE_ONLY_APPEARANCE_PATTERN) + 既有 LAMP_WORDS。
    //   ★ 软档 (AC5): 告警 + 清单 + 放行 ⇒ 不阻断整集拆解 (口径与 009/010/014/016 一致)。
    const voiceOnlyRoles = resolveVoiceOnlyRoles({
      characters: (ctx.characters || []).map((c: any) => ({ id: c.id, name: c.name, appearancePermanent: c.appearancePermanent })),
      shotVoiceOnlyNames: offScreenNames,
    })
    {
      const voiceOnlyPropViolations = collectVoiceOnlyPropLightSourceViolations({
        shotNumber: det.shot_number,
        voiceOnlyNames: offScreenNames,
        voiceOnlyRoles,
        onScreenRoleNames: onScreenRoleNamesForShot,
        texts: [
          { field: 'image_prompt', text: assembled.imagePrompt },
          { field: 'description', text: det.description },
          { field: 'video_prompt', text: assembled.videoPrompt },
          // ★ msg-20261218-021: scene_aesthetic / character_traits 逐项扫 ——
          //   · 逐项 (不 join) ⇒ 相邻子句只在【同一项内】成立 ⇒ 不会跨项产生假相邻
          //   · 扫的是【改写前】的原文 ⇒ 清单留的是"改了什么"的审计痕迹 (改写后的产物本身干净)
          ...(((trimmedPermanent?.scene_aesthetic || []) as string[]).map((item, i) => ({ field: `scene_aesthetic[${i}]`, text: item }))),
          ...(((trimmedPermanent?.character_traits || []) as any[]).map((t: any, i: number) => ({
            field: `character_traits[${i}].${t?.category || ''}`,
            text: typeof t?.value === 'string' ? t.value : '',
          }))),
        ],
      })
      //   ★ 只留【承载照明职能】的 (可作远景元素保留的那部分不进清单, 避免噪音)
      const lightingViolations = voiceOnlyPropViolations.filter(v => v.hasLightingFunction)
      if (lightingViolations.length > 0) {
        logTaskWarn('StoryboardPlanner', 'voice-only-prop-used-as-light-source', {
          episodeId,
          shotNumber: det.shot_number,
          missingCount: lightingViolations.length,
          missing: lightingViolations,
          voiceOnlyRoles: voiceOnlyRoles.map(r => ({ name: r.name, propNames: r.propNames })),
          elementOnlyCount: voiceOnlyPropViolations.length - lightingViolations.length,
          rewrites: lampAttributionRewrites,
          hint: '★ 画外声角色的标志物被写成了画面光源 ⇒ 照明须改归画面内既有光源(纸窗透光/屋内油灯/月光等); 软档 ⇒ 告警 + 清单 + 放行, 不阻断整集拆解。★ 画外声的声音必须保留(例: 更夫梆子声从巷口传来)',
        })
      }
    }
    // ── ★ msg-20261214-017 (AC1/AC2/AC5): 画外声角色的标志物不得写成画面光源 ──
    //   背景: ep42 镜3/4/5 把『更夫』(画外声)的标志物『更灯』写成了画面照明来源
    //   (镜3 的 scene_aesthetic = ["深青灰冷蓝夜色", "局部昏黄更灯暖光"])。
    //   ★ 判据同源: 集级角色 traits (VOICE_ONLY_APPEARANCE_PATTERN + 既有画外声 trait 词表) + 既有 LAMP_WORDS。
    //   ★ 软档 (AC5): 告警 + 清单 + 放行 ⇒ 不阻断整集拆解 (口径与 009/010/014/016 一致)。
    if (assembleError) {
      logTaskWarn('StoryboardPlanner', 'step3-assemble-validation-failed', {
        episodeId,
        shotNumber: det.shot_number,
        templateId: tpl.id,
        error: assembleError,
        hint: '模板组装出的 prompt 有空段 —— 已中止 step3, 避免落库空 prompt',
      })
      throw new Error(`step3 组装自检失败: ${assembleError}`)
    }

    return {
      shot_number: det.shot_number,
      insertValues: {
        episodeId,
        storyboardNumber: det.shot_number,
        title: `镜头#${det.shot_number}`,
        shotType: det.shot_type || '',
        angle: det.angle || '',
        movement: det.movement || '',
        location: effectiveLocation,
        time: det.time || '',
        action: det.action || '',
        dialogue: dialogueText,
        // ★ msg-20261218-021: 落库的 description = 改写后的那份 ——
        //   017 的做法是「det 本身不动 ⇒ 落库的剧情描述保持原文」, 于是 ep42 镜4 的 description
        //   仍留着『远处更灯的暖光扫过她…』(而组装产物里已改成『远处巷口一盏旧灯的暖光…』)
        //   ⇒ 同一镜两种写法并存。021 的口径: 判定与改写要覆盖 description 正文 ⇒ 落库文本也必须是改写后的那份。
        description: imagePromptDescription || '',
        result: det.result || '',
        atmosphere: det.atmosphere || '',
        imagePrompt: assembled.imagePrompt,
        // 2026-10-13 sprint 44 FIX-056-VIDEO-PROMPT-FUSION (QA msg-20261013-056 P0):
        //   跟 imagePrompt 拼接方式一致 (permanent + description + plot_state 三段拼接),
        //   041 派单只改了 image_prompt_permanent 内部字段排序 (permanentToText), 没覆盖 video_prompt 拼接.
        //   之前 videoPrompt 只取 video_prompt_permanent, plot_state 字段存 db 但没拼, 视频提示词没剧情.
        // Sprint 11 Task A (PM msg-20261016-001): 三段式兜底 + 声音两列落库
        //   ensureH3ThreePartPrompt 补 "Overall soundscape:" + "Non-diegetic music:" 两段 header,
        //   内容分别取 sound_effect / bgm_prompt (缺失时填 'N/A')。
        //   修前: V4 新链路不调本函数, 19/19 video_prompt 缺三段式 → H3 自由发挥 → 13/19 镜静音。
        // Sprint 16 Bug-B (PM msg-20261020-072): 本路径也漏了台词嵌入。
        //   全量拆解的老路径 (storyboard-tools.ts saveStoryboards:1010) 一直有 dialogueInline,
        //   V4 planner 这条链没有 —— video_prompt 里只有动作没有台词, H3 不知道谁张嘴。
        //   embedDialogueInline 内部带「已有 开口: 就跳过」保护: Step2 prompt (sprint-15-a)
        //   已经要求 LLM 自己把台词写进 video_prompt_plot_state, LLM 照做了就不会重复嵌。
        videoPrompt: assembled.videoPrompt,
        // ★ Sprint 29 follow-up Task A (PM msg-20261102-133): 中文版视频提示词 (用户手写的源)
        //   · 只有 H3 模板会产出 (general 模板的 video_prompt 本来就是中文 → 这里留 null, 行为不变)
        //   · 拿不到中文 → null (前端中文框退回自由文本模式, 老剧集初值不变)
        videoPromptZh: assembled.videoPromptZh || null,
        imagePromptPlotState: assembled.imagePromptPlotState,
        // ★ [piweb] msg-20261222-012: 三时点起势态落库 —— 之前只给 agent 路径加了, planner 路径漏了
        //   ⇒ 实测 ep48 落库 start_state 全 NULL ⇒ 首帧只能回退 description（结果态）, 单2 白做一半
        startState: (det as any).start_state?.trim() || null,
        videoPromptPlotState: assembled.videoPromptPlotState,
        // Sprint 11 Task A: H3 声音两列落库 (下游消费路径 — Task F 本期不做真实音频生成,
        //   这两列进 video_prompt 由 H3 生成音频本身就是消费路径)
        soundEffect: det.sound_effect?.trim() || null,
        bgmPrompt: det.bgm_prompt?.trim() || null,
        imagePromptPermanent: permanentForDbWithLampFix
          ? JSON.stringify(permanentForDbWithLampFix)
          : null,
        // ★ msg-20261208-033 (AC5): 本镜的画外音角色 (JSON 数组字符串) —— 落库后可读字段。
        //   既有行保持 NULL (不批量回填, AC7) ⇒ 存量镜行为逐字不变。
        offScreenSpeakers: serializeOffScreenSpeakers(offScreenNames),
        sceneId: det.scene_id || null,
        // ★ Sprint 47 单 189 (PM msg-20261115-189): planner 明明每镜都给了 intent_function,
        //   之前存库时【直接丢了】 → 情绪推断的最高优先级(剧情目的)永远拿不到数据。
        //   现在落库 (单独一列, 不写 scene_intention —— 那列会被 scene-classifier 读 → 影响时长链)。
        dramaticFunction: det.intent_function || null,
        duration: det.duration || 10,
        // ★ msg-20261208-035 (AC8): 本镜的内容来源 (来源剧本镜号 + 剧本原有镜/拆细分镜)
        sourceShot: (det as any).__specSourceShot ?? null,
        shotOrigin: (det as any).__specShotOrigin ?? null,
        // ★ Sprint 33 T3: 过渡镜标记 (从 step1_plan 按 shot_number 反查回填; 老数据/无标记 → 0 / NULL)
        // ★ Sprint 33 追加单4: schema 改成 boolean mode 后这里要写 true/false (Drizzle 写库时自动转 1/0)
        isTransition: (det as any).__specIsTransition === true,
        transitionKind: (det as any).__specTransitionKind ?? null,
        createdAt: now(),
        updatedAt: now(),
      },
      characterIds,
      dialogueOwnerCharacterId,
      dialogueNormalized,
    }
  })

  // Task B: DB 事务包裹 DELETE + INSERT + link. 任一 INSERT 失败回滚, episodes.planning_data.step3_done_at 不更新.
  // ★ msg-20261205-016 项2: 拆解链路产【镜级道具关联】(storyboard_props)。
  //   以前只有前端「关联道具」按钮与重拆复制两处会写这张表 → 拆解落库的集永远 0 关联。
  //   规则是本地纯函数 (零 LLM / 零网络): 只看【画面描述 + 动作】, 按道具名对齐片段匹配。
  //   ★ 只在新落库时生效 → 既有 78 镜的 storyboard_props 不会被自动改写 (AC6, 回填等 PM 拍板)。
  const propAssociations = associatePropsToShots(
    (ctx.props || []).map(p => ({ id: p.id, name: p.name })),
    validatedDetails.map(d => ({
      shotNumber: d.shot_number,
      // ★ 只看画面里有什么的字段: description (画面描述) + action (动作)。
      //   不看 result (收尾状态) / image_prompt (含角色外貌档案 → 历史上 3-gram 假阳性的主因)。
      text: buildShotVisualText(d),
    })),
  )
  const propIdsByShot = new Map(propAssociations.map(a => [a.shotNumber, a.propIds]))
  const createdStoryboardIds: number[] = []
  let clearedCount = 0
  try {
    db.transaction((tx) => {
      // DELETE 老 storyboards + storyboard_characters (V4 schema 没 FK cascade, 手动两表清)
      const existingIds = tx.select({ id: schema.storyboards.id })
        .from(schema.storyboards)
        .where(eq(schema.storyboards.episodeId, episodeId))
        .all()
        .map(r => r.id)
      for (const id of existingIds) {
        tx.delete(schema.storyboardCharacters)
          .where(eq(schema.storyboardCharacters.storyboardId, id)).run()
      }
      // ★ msg-20261205-016: 老 storyboard 连带清 storyboard_props (否则重拆后残留悬空关联行)
      for (const id of existingIds) {
        tx.delete(schema.storyboardProps)
          .where(eq(schema.storyboardProps.storyboardId, id)).run()
      }
      if (existingIds.length) {
        tx.delete(schema.storyboards)
          .where(eq(schema.storyboards.episodeId, episodeId)).run()
      }
      clearedCount = existingIds.length

      // INSERT 新 storyboards
      for (const payload of insertPayloads) {
        const res = tx.insert(schema.storyboards).values(payload.insertValues).run()
        const storyboardId = Number(res.lastInsertRowid)
        createdStoryboardIds.push(storyboardId)
        for (const charId of payload.characterIds) {
          tx.insert(schema.storyboardCharacters).values({
            storyboardId,
            characterId: charId,
            // ★ msg-20261204-011 T2 (spec §7b): 台词归属者标记 (一镜最多一个 = true)
            //   存量行没有这一列 (NULL) → 语义不变, 可回滚 (只增不改)。
            dialogueOwner: charId === payload.dialogueOwnerCharacterId,
          }).run()
        }
        // ★ msg-20261205-016 项2: 本镜的道具关联 (拆解链路自己产的, 不是人工点的)
        const shotPropIds = propIdsByShot.get(payload.insertValues.storyboardNumber) || []
        for (const propId of shotPropIds) {
          tx.insert(schema.storyboardProps).values({ storyboardId, propId }).run()
        }
        if (payload.dialogueNormalized) {
          logTaskProgress('StoryboardPlanner', 'dialogue-normalized', {
            episodeId,
            storyboardId,
            before: payload.dialogueNormalized.before,
            after: payload.dialogueNormalized.after,
            splitLines: payload.dialogueNormalized.splitLines,
            hint: '多角色台词挤在一行 → 已按剧本角色白名单拆成每行一段 (Sprint 18 Task A)',
          })
        }
      }
    })
  } catch (err: any) {
    // 事务已自动回滚 (better-sqlite3 throw → ROLLBACK), 这里只记日志 + 抛给上层
    logTaskWarn('StoryboardPlanner', 'step3-transaction-failed', {
      episodeId,
      clearedCount,
      payloadCount: insertPayloads.length,
      error: err?.message || String(err),
      hint: '事务已 ROLLBACK, episodes.planning_data.step3_done_at 未更新, 用户可重试 step3',
    })
    throw err
  }

  // ── ★ msg-20261204-011 T4 (spec §5.1): 目标时长对齐到【新口径】的实际总长 ──
  //   ★ 只涨不跌 (沿用 alignEpisodeTargetDuration 的既有语义): 台词装不下时整集变长是对的
  //     (PM D2: target 允许跟着台词涨) —— 不压词、不砍词。
  //   ★ 涨到 spec Σ 之后, 预算等式变成 [0.9×Σ, Σ] —— Σ 正好落在上界 (A10 仍然成立)。
  const specFloors = (validatedDetails as any[]).map((d: any) => computeSpecDialogueFloor(
    countSpecChars(specNormalizedByDetail.get(d)?.text ?? d.dialogue),
  ))
  const specAligned = alignEpisodeTargetDuration(
    episodeId, specSettlement.sum, specEffectiveTarget, specFloors,
  )
  logTaskProgress('StoryboardPlanner', 'spec-target-aligned', {
    episodeId,
    sum: specSettlement.sum,
    targetBefore: specEffectiveTarget,
    targetBase: specTargetSeconds,
    targetContentDriven: specContentTarget.contentDriven,
    sourceResolved: specSourceResolution.resolved,
    sourceScriptShots: specSourceResolution.blocks.filter(b => b.shotNumber != null).length,
    targetAfter: specAligned.newTarget,
    overBy: specAligned.overBy,
    bounds: [specSettlement.lowerBound, specSettlement.upperBound],
    hint: 'spec §5.1: Σ ∈ [target×0.9, target×1.0]; 超了就只涨目标 (不压台词) —— 涨完 Σ = 新 target, 仍在区间上界',
  })

  logTaskProgress('StoryboardPlanner', 'step3-cleared', { episodeId, clearedCount })
  await savePlanningData(episodeId, {
    step3_done_at: now(),
    step3_storyboard_ids: createdStoryboardIds,
  })
  // ★ Sprint 33 T3: 过渡镜落库留痕 (flow-log 里能 grep 到是哪几镜 + 什么类型)
  const persistedTransitions = insertPayloads
    .filter(p => (p.insertValues as any).isTransition)
    .map(p => ({
      shotNumber: (p.insertValues as any).storyboardNumber,
      kind: (p.insertValues as any).transitionKind,
    }))
  if (persistedTransitions.length) {
    logTaskProgress('StoryboardPlanner', 'transition-shots-persisted', {
      episodeId,
      count: persistedTransitions.length,
      shots: persistedTransitions,
      hint: '过渡镜 (is_transition=1) 已落库; kind = space(跨 scene) / character_entry(人物入场)',
    })
  }
  logTaskSuccess('StoryboardPlanner', 'step3-done', {
    episodeId, clearedCount, createdCount: createdStoryboardIds.length,
  })
  return { createdStoryboardIds }
}

// ─── 老 endpoint redirect: runAllStepsLegacy (auto mode) ─────────────

export async function runAllStepsLegacy(opts: {
  dramaId: number
  episodeId: number
  textConfigId?: number
  modelOverride?: string
  /** Sprint 19: prompt 模板 id (默认 general); 未知 id 直接抛错, 不静默 fallback */
  templateId?: string
  onProgress?: (progress: { phase: string; status: string; tip?: string; [key: string]: unknown }) => void | Promise<void>
}): Promise<{ shot_plan: ShotPlanItem[]; shot_details: ShotDetailsItem[]; createdStoryboardIds: number[] }> {
  const { dramaId, episodeId, textConfigId, modelOverride, templateId, onProgress } = opts

  await onProgress?.({ phase: 'step1', status: 'running', tip: 'step1: 正在读取剧本和场景数据...' })
  const step1Result = await runStep1({ dramaId, episodeId, textConfigId, modelOverride, templateId })
  await onProgress?.({
    phase: 'step1', status: 'done',
    shotCount: step1Result.shot_plan.length,
    totalDuration: step1Result.total_duration,
  })

  await onProgress?.({ phase: 'step2', status: 'running', tip: 'step2: 正在生成每个镜头的 5 维 enum 提示词...' })
  const step2Result = await runStep2({
    dramaId, episodeId,
    shotPlanOverride: step1Result.shot_plan,
    textConfigId, modelOverride, templateId,
  })
  await onProgress?.({ phase: 'step2', status: 'done', shotCount: step2Result.shot_details.length })

  await onProgress?.({ phase: 'step3', status: 'running', tip: 'step3: 正在写入数据库...' })
  const step3Result = await runStep3({
    dramaId, episodeId,
    shotDetailsOverride: step2Result.shot_details,
    templateId,
  })
  await onProgress?.({ phase: 'step3', status: 'done', createdStoryboardIds: step3Result.createdStoryboardIds })

  return {
    shot_plan: step1Result.shot_plan,
    shot_details: step2Result.shot_details,
    createdStoryboardIds: step3Result.createdStoryboardIds,
  }
}

// ─── Get Planning State (PM msg-20261010-027 Part B) ──────────────────────
//   V4 wizard 重进 modal 时, 从 episodes.planning_data 恢复 step1/step2/step3 进度
//   不需要重跑 LLM, 直接读 backend 中间态 JSON
export async function getPlanningState(opts: {
  dramaId: number
  episodeId: number
}): Promise<{
  step1_plan: ShotPlanItem[] | null
  step2_details: ShotDetailsItem[] | null
  step3_storyboard_ids: number[] | null
  current_step: 0 | 1 | 2 | 3
  /** Sprint 19 (PM msg-20261025-082) Task C: 本集当前用的 prompt 模板 (前端 Sprint 20 选择器用) */
  templateId: string
}> {
  logTaskProgress('StoryboardPlanner', 'state-fetch-begin', { dramaId: opts.dramaId, episodeId: opts.episodeId })
  const pd = await getPlanningData(opts.episodeId)
  // 推断当前进度: step3 done > step2 done > step1 done > 0
  const currentStep: 0 | 1 | 2 | 3 =
    pd.step3_done_at ? 3 :
    pd.step2_done_at ? 2 :
    pd.step1_done_at ? 1 : 0
  logTaskSuccess('StoryboardPlanner', 'state-fetch-done', {
    dramaId: opts.dramaId, episodeId: opts.episodeId,
    currentStep,
    hasStep1: !!pd.step1_plan, hasStep2: !!pd.step2_details, hasStep3: !!pd.step3_storyboard_ids,
  })
  return {
    step1_plan: pd.step1_plan ?? null,
    step2_details: pd.step2_details ?? null,
    step3_storyboard_ids: pd.step3_storyboard_ids ?? null,
    current_step: currentStep,
    templateId: getEpisodeTemplateId(opts.episodeId),
  }
}
