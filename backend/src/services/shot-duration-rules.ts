/**
 * ★ Sprint 47 T5 (PM msg-20261115-188): 时长链的【纯逻辑】部分 (不碰 DB → 可离线断言)
 *
 *   从 services/shot-duration.ts 拆出来 —— 那一半要查 DB (episodes/scenes/storyboards),
 *   打包离线跑不起来; 这里全是纯函数, 便于逐条断言:
 *   · 五因子估算 (computeShotDuration) / 钩子与场景 bonus / 场景密度规则
 *   · ★ 收敛硬下界 (convergeShotDurations 带台词 floor) / 场景压缩不破 floor (scaleShotDurations)
 *
 *   ★ 台词 floor 的【唯一口径】在 constants/shot-type-baseline.ts:
 *     computeEffectiveDialogueFloor(countDialogueChars(dialogue)) —— 收敛下界 (T5) 与拆解校验 (T9) 共用
 */
import {
  getBaselineFor,
  getMoveScale,
  FALLBACK_DENSITY_SCALE,
  computeDialogueFloor,
  SHORT_DIALOGUE_THRESHOLD,
  SHORT_DIALOGUE_MAX,
  VIDEO_MIN_DURATION,
  VIDEO_MAX_DURATION,
  computeEffectiveDialogueFloor,
  countDialogueChars,
  HOOK_OPENING_MIN,
  HOOK_CLOSING_MIN,
  HOOK_CLIFFHANGER_MIN,
  CLIFFHANGER_TAGS,
  SCENE_TRANSITION_BONUS,
  EPISODE_TARGET_TOLERANCE,
  CLIMAX_BONUS_COEFFICIENT,
} from '../constants/shot-type-baseline.js'
import { INTENTION_TEMPLATES, type DramaticFunctionKey } from '../agents/director-intent-templates.js'
import type { SceneTag } from '../lib/scene-classifier.js'

export { VIDEO_MIN_DURATION, VIDEO_MAX_DURATION }

/**
 * 五因子粒度模型 → candidate duration (秒)  [R1]
 *  factor-1: 景别 baseline (getBaselineFor)
 *  factor-2: 密度系数 (getDensityScale from intentTemplate.durationCoefficient)
 *  factor-4: 运镜速度系数 (getMoveScale from sp.movement)
 *  → baseline.min × density × move
 *  factor-3: dialogueFloor = ceil(对白字数 / 4.5) + 1
 *  → candidate = max(floor, scaled)
 *  P3: 短对白 (<10字) 压缩到 ≤ 8s
 *  最终: [VIDEO_MIN_DURATION, VIDEO_MAX_DURATION] clamp
 */
export function computeShotDuration(
  sp: { shot_type: string; dialogue?: string; movement?: string },
  intentTemplate: { durationCoefficient?: number; shotDensity?: string } | undefined,
  // Step 3.G: scene-classifier 标记 climax 时应用 CLIMAX_BONUS_COEFFICIENT,
  // 让该 scene 所有镜头延长 (但不破坏 intent-template 快慢节奏 + 不突破 VIDEO_MAX=15)
  sceneTag: SceneTag = 'normal',
): number {
  const baseline = getBaselineFor(sp.shot_type)
  const densityScale = intentTemplate?.durationCoefficient ?? FALLBACK_DENSITY_SCALE
  const moveScale = getMoveScale(sp.movement)
  // 对白按 char count (去空白), 中文 4.5 字/秒常识
  const dialogueChars = (sp.dialogue || '').replace(/\s/g, '').length
  const scaled = baseline.min * densityScale * moveScale
  const floor = computeDialogueFloor(dialogueChars)
  let candidate = Math.max(floor, scaled)
  // Step 3.G: climax bonus (scene-classifier 3-vote 标记 climax 时)
  //   1.3x 乘到 candidate, 让该 scene 镜头延长落点时间.
  //   Σ 收敛时 climax 镜相对延长比例 1.3:1 仍保留 (绝对时长会被 Σ 缩, 但相对节奏稳).
  if (sceneTag === 'climax') {
    candidate *= CLIMAX_BONUS_COEFFICIENT
  }
  // P3: 短对白压缩 (< 10 字 → ≤ 8s, 避免空转)
  if (dialogueChars > 0 && dialogueChars < SHORT_DIALOGUE_THRESHOLD) {
    candidate = Math.min(candidate, SHORT_DIALOGUE_MAX)
  }
  // ★ msg-20261213-010 (AC2): 五因子模型本身【不变】(取整口径仍是 round) ——
  //   『向上取整到 3 秒』只发生在【最终落库前】(planner 落库兜底 / agent 路径落库处),
  //   ⇒ 预算口径 (Σ / 删镜计划 / 场景密度) 完全不受影响。
  return Math.round(candidate)
}

/**
 * 钩子保留 (O3)  [R3]
 *  idx=0 → HOOK_OPENING_MIN (3s, 开场钩子)
 *  idx=last → HOOK_CLIFFHANGER_MIN (10s, 仅 cliffhanger) 或 HOOK_CLOSING_MIN (8s)
 *  其他 → 0 (不强制)
 */
export function getHookMin(idx: number, total: number, isCliffhanger: boolean): number {
  if (idx === 0) return HOOK_OPENING_MIN
  if (idx === total - 1) {
    return isCliffhanger ? HOOK_CLIFFHANGER_MIN : HOOK_CLOSING_MIN
  }
  return 0
}

/**
 * 场景过渡 bonus (O2)  [R3]
 *  每个 scene 第一个镜 +0.5s (观众认知切换需要缓冲)
 */
export function applySceneTransitionBonus(candidate: number, isFirstInScene: boolean): number {
  return isFirstInScene ? candidate + SCENE_TRANSITION_BONUS : candidate
}

/**
 * scene 内第一镜索引集合 (Phase 2 C, 用于场景过渡 bonus)  [R3]
 *  shot_plan 按 shot_number 顺序, 同一 scene_id 第一次出现算 first
 */
export function buildFirstInSceneIndices(
  shot_plan: Array<{ scene_id: number }>
): Set<number> {
  const seenScenes = new Set<number>()
  const firstIndices = new Set<number>()
  shot_plan.forEach((sp, i) => {
    if (!seenScenes.has(sp.scene_id)) {
      seenScenes.add(sp.scene_id)
      firstIndices.add(i)
    }
  })
  return firstIndices
}

/**
 * cliffhanger 判定  [R3]
 *  检查 scene 的 intention.function 字段是否命中 CLIFFHANGER_TAGS
 *  scene.intention 不存在 → false (无 cliffhanger)
 *  Phase 3: lib/scene-classifier.ts 会加 fallback 推断 (结构位置后 30% + description 冲突词 + 场景对峙)
 */
export function isCliffhangerScene(
  sceneId: number,
  sceneMap: Map<number, { intention?: { function?: string } | null }>
): boolean {
  const fn = sceneMap.get(sceneId)?.intention?.function
  return fn ? CLIFFHANGER_TAGS.includes(fn as typeof CLIFFHANGER_TAGS[number]) : false
}

/**
 * Σ 收敛 (Phase 2 C)  [R2]
 *  当 Σ > target × tolerance, 按比例缩放非钩子镜头
 *  钩子镜 (idx=0, idx=last 且 cliffhanger) 强制 >= hookMin 不被缩
 *  返回新的 durations 数组 (新数组, 不修改入参)
 *
 *  QA ISSUE-002 (msg-20260920-006) 修复保留: 缩放后非钩子镜必须 >= VIDEO_MIN_DURATION=4,
 *  否则会违反 H3 硬约束 (EP=5 Σ=258s scale≈0.43 大概率触发)。
 */
export function convergeShotDurations(
  durations: number[],
  episodeTargetSeconds: number,
  isCliffhanger: (idx: number) => boolean,
  // ★ Sprint 47 T5 (PM msg-20261115-188): 每镜的【台词 floor】(硬下界)。
  //   ★ 不传 = 老行为 (逐字一致, 零回归); 传了 = 缩放不得把某镜压到它自己的台词 floor 以下。
  //   ★ 台词可以少, 镜头不能少 → floor 之和超过 target 时整集允许变长 (PM D2), 不压台词。
  dialogueFloors: number[] = [],
): number[] {
  const total = durations.reduce((a, b) => a + b, 0)
  const maxAllowed = episodeTargetSeconds * EPISODE_TARGET_TOLERANCE
  if (total <= maxAllowed) return durations.slice()  // 不超, 不缩
  const scale = maxAllowed / total
  return durations.map((d, i) => {
    const hookMin = getHookMin(i, durations.length, isCliffhanger(i))
    if (hookMin > 0) return Math.max(d, hookMin)  // 钩子镜不缩
    // QA ISSUE-002 (msg-20260920-006): 之前用 Math.max(1, ...) 兜底, 缩放后非钩子镜可能跌到 1-3s
    //   违反 H3 VIDEO_MIN_DURATION=4 硬约束. EP=5 Σ=258s scale≈0.43 大概率触发.
    //   修复: 兜底用 VIDEO_MIN_DURATION=4, 钩子镜仍保留 hook_min 不被缩
    // ★ Sprint 47 T5: 再叠加【台词 floor】硬下界 —— 缩放不得把某镜压到装不下台词
    //   (64 字台词算出 floor=15, 被压到 6s → 台词念到一半没了, 字幕时间轴也超出音轨)
    const floor = Math.max(VIDEO_MIN_DURATION, dialogueFloors[i] ?? 0)
    return Math.max(floor, Math.round(d * scale))
  })
}

// ── 场景 Σ 密度区间 (Sprint 17 Task F④, 老路径 轴4.5) ──
//   ★ Sprint 47 T5: 提到模块级并导出 —— 离线断言/重跑模拟要用【同一份】规则, 别复制一份
export const SCENE_DENSITY_RULES = {
  // ★ Sprint 48 T1 (PM msg-20261116-194): 【场景 Σ 上限】放宽 —— 这是"台词被截断"的直接诱因。
  //   旧上限 (25/35/50) 决定的容量: ep21 有 5 个场景 → 容量上限 5×50 = 250 秒,
  //   而 1044 字台词需要 ~232 秒纯对白 → 几乎卡死 → LLM 为了满足规则就把台词截短。
  //   新上限按【容量】推导 (PM 口径: 68 镜 × ~5 秒 = 340 秒, 5~7 个场景 → 每场景 50~80 秒):
  //     high 70 / medium 80 / low 90 → 5 个场景至少装得下 350~450 秒
  //   ★ 【单镜下限】与【场景 Σ 下限】不变 (那是节奏规则, 不是容量规则)
  //   ★ 不得低于改写阶段的"每场景 30-60 秒"上限 (两个模块口径必须一致, 否则又打架)
  high:   { minMirror: 3, sceneMinTotal: 10, sceneMaxTotal: 70 },
  medium: { minMirror: 5, sceneMinTotal: 15, sceneMaxTotal: 80 },
  low:    { minMirror: 8, sceneMinTotal: 25, sceneMaxTotal: 90 },
} as const
export type DensityTier = keyof typeof SCENE_DENSITY_RULES

/**
 * ★ [piweb] msg-20261222-006（单1）: 场景密度档 = 本场【所有镜头里最紧的一档】。
 *
 * 【为什么】(2026-12-22 ep47 打斗场景测试)
 *   原来取【本场第一镜】的 intent_function ⇒ 第一镜是「铺垫」⇒ 整场按 low 档（单镜下限 8s）执行,
 *   而这场里明明有 2 个「高潮」+1 个「揭露」⇒ 一场打斗只能切成 6 镜、每镜 8 秒级
 *   ⇒ #5/#6 一镜塞两个 beat（"被推 + 撞墙 + 刀脱手"挤一句）⇒ 首帧只能落在结果态。
 *   ★ 密度档不进 step2 提示词 ⇒ 它只影响【事后 duration scale】与告警，
 *     所以本函数只负责"判定档位"，不负责"拆 beat"（拆 beat 是另一单）。
 *
 * 【口径】high > medium > low，取最紧；全部判不出 → fallback（默认 medium）。
 *   ★ 只在 tier 真的变了时才应该打日志（调用方负责）。
 */
export const DENSITY_RANK: Record<DensityTier, number> = { low: 0, medium: 1, high: 2 }

export function tightestDensityTier(
  tiers: Array<DensityTier | null | undefined>,
  fallback: DensityTier = 'medium',
): DensityTier {
  let best: DensityTier | null = null
  for (const t of tiers || []) {
    if (!t) continue
    if (!(t in DENSITY_RANK)) continue
    if (best === null || DENSITY_RANK[t] > DENSITY_RANK[best]) best = t
  }
  return best ?? fallback
}

/**
 * ★ Sprint 47 T5 (PM msg-20261115-188): 场景 Σ 缩放时单镜的下界/上界 (纯函数 → 可离线断言)。
 *
 *   · 压缩 (scale<1): 下界 = max(VIDEO_MIN_DURATION, 该镜台词 floor) —— ★ 台词装不下就不能压
 *   · 拉伸 (scale>1): 上界 = VIDEO_MAX_DURATION (平台硬约束)
 *   · 不传 floors = 老行为 (逐字一致, 零回归)
 */
export function scaleShotDurations(
  durations: number[],
  scale: number,
  floors: number[] = [],
): number[] {
  return durations.map((d, i) => {
    let next = Math.round(d * scale)
    const floor = Math.max(VIDEO_MIN_DURATION, floors[i] ?? 0)
    if (scale < 1) next = Math.max(floor, next)
    else next = Math.min(VIDEO_MAX_DURATION, next)
    return next
  })
}


// ─── ★ msg-20261213-008 (AC4): 两条路径的【统一时长入口】 ────────────────────

/**
 * 【为什么需要一个统一入口】(PM 单 msg-20261213-008)
 *   现状两条产出路径的时长口径【不一致】:
 *     · agent 路径 (单镜重新生成 storyboard-tools.ts) = 五因子估算 → clamp[4,15];
 *     · planner 路径 (整集拆解) = 五因子估算 (applyDurationPolicy 阶段1) 【之后又被 spec §5 覆盖】
 *       ⇒ spec §5 的单镜时长是【纯台词驱动】clamp(台词floor, 4, 12), 完全不看景别/密度/运镜
 *       ⇒ 同一镜两条路径算出不同秒数 (ep41 镜13: 全景+固定+low, 五因子应 ~8s, 实际落成 2s)。
 *   ★ 另外取值域有两处缺口 (已修, 见 constants/shot-type-baseline.ts):
 *     景别查表键是 'WS_全景' 而生产值是 '全景' ⇒ 长期走 MS fallback;
 *     运镜速度键是 '缓慢' 而生产值是 '缓慢推镜' ⇒ 长期走 fallback 1.0。
 *
 * 【口径】(AC4 原文)
 *   景别 baseline × 密度 × 运镜速度, floor = ceil(对白字数/4.5)+1, clamp ≤ 15s。
 *   ★ 密度取值【必须来自同一处】—— 统一用 intent_function → INTENTION_TEMPLATES[fn].durationCoefficient
 *     (agent 路径与 planner 路径原本就是这一处; 本函数把它固定下来, 禁止各写一份)。
 */
export interface UnifiedShotDurationInput {
  shot_type?: string | null
  movement?: string | null
  dialogue?: string | null
  /** 戏剧功能 (密度来源) */
  intent_function?: string | null
  /** 场景标签 (climax 加成) */
  sceneTag?: SceneTag
}

/** 统一时长入口的返回值 */
export interface UnifiedShotDuration {
  /** 最终秒数 (代码为准) */
  seconds: number
  /** 五因子估算值 (未叠 hook/bonus/clamp) */
  estimated: number
  /** 台词 floor */
  dialogueFloor: number
  /** 用的密度系数 (可查) */
  densityScale: number
  /** 用的密度来源 (可查: 哪个 intent_function 取到的) */
  densitySource: string
}

/**
 * ★ msg-20261213-008 (AC4): 两条路径共用的时长计算入口 (纯函数)。
 */
export function resolveShotDurationSec(input: UnifiedShotDurationInput): UnifiedShotDuration {
  const fn = input.intent_function as DramaticFunctionKey | null | undefined
  const intentTemplate = fn ? INTENTION_TEMPLATES[fn] : undefined
  const estimated = computeShotDuration(
    {
      shot_type: input.shot_type || '',
      dialogue: input.dialogue || '',
      movement: input.movement || '',
    },
    intentTemplate,
    input.sceneTag || 'normal',
  )
  const dialogueFloor = computeDialogueFloor(countDialogueChars(input.dialogue || ''))
  return {
    seconds: Math.max(VIDEO_MIN_DURATION, Math.min(VIDEO_MAX_DURATION, estimated)),
    estimated,
    dialogueFloor,
    densityScale: intentTemplate?.durationCoefficient ?? FALLBACK_DENSITY_SCALE,
    densitySource: fn ? `${fn}.durationCoefficient` : `fallback(${FALLBACK_DENSITY_SCALE})`,
  }
}

/**
 * ★ msg-20261213-008 (AC4): 模型给的时长与代码值偏差 > 30% 时的判定 (可查的告警记录用)。
 * ★ 口径: 【以代码值为准】(AC4 原文) —— 返回 shouldOverride + 偏差比例。
 */
export function evaluateDurationDeviation(opts: {
  modelSeconds: number | null | undefined
  codeSeconds: number
  /** 阈值 (默认 0.3 = 30%) */
  threshold?: number
}): { shouldOverride: boolean; deviationRatio: number; modelSeconds: number; codeSeconds: number } {
  const threshold = opts.threshold ?? 0.3
  const code = Number(opts.codeSeconds || 0)
  const model = Number(opts.modelSeconds || 0)
  if (!code || !model) return { shouldOverride: false, deviationRatio: 0, modelSeconds: model, codeSeconds: code }
  const deviationRatio = Math.abs(model - code) / code
  return {
    shouldOverride: deviationRatio > threshold,
    deviationRatio,
    modelSeconds: model,
    codeSeconds: code,
  }
}

/**
 * ★ [piweb] msg-20261222-009（单4）: 按【场景】算出密度档 —— 供 step2 提示词注入。
 *
 * 【为什么】(实测 2026-12-22): 密度档以前【完全不进 step2 提示词】⇒ 模型不知道这场该快切还是慢推
 *   ⇒ 一场打斗（有 2 个「高潮」）照样被写成 6 个 8 秒长镜、一镜塞两个 beat。
 *   ★ 与 `tightestDensityTier` 同一口径（本场最紧档），一条规则两处用，不另立标准。
 */
export function computeSceneDensityMap(
  shots: Array<{ scene_id?: number | null; intent_function?: string | null }>,
  densityOfFn: (fn: string | null | undefined) => DensityTier | null,
): Record<number, DensityTier> {
  const perScene = new Map<number, DensityTier[]>()
  for (const s of shots || []) {
    if (typeof s?.scene_id !== 'number') continue
    const d = densityOfFn(s.intent_function)
    if (!d) continue
    const list = perScene.get(s.scene_id)
    if (list) list.push(d)
    else perScene.set(s.scene_id, [d])
  }
  const out: Record<number, DensityTier> = {}
  for (const [sceneId, tiers] of perScene) out[sceneId] = tightestDensityTier(tiers, 'medium')
  return out
}

/**
 * ★ [piweb] msg-20261222-009（单4）: 「一镜多 beat」的软级兜底判定（只告警，不自动拆）。
 *
 * 判据（保守，宁可漏报不误伤）:
 *   · 该场景是 high 档（高潮/反转/情感爆发）—— 这些场按规则应一镜一 beat；
 *   · 且本镜动作线索 ≥ 3 个（`detectMotionSignals`，中英双词表）；
 *   · 且 duration ≥ 6s（说明这一镜要装下整段动作）。
 * ★ 真正"拆镜"由 step2 提示词按密度档执行；本函数只负责把漏网的记下来（flow-log 可查）。
 */
export function isLikelyMultiBeatShot(opts: {
  density: DensityTier | null | undefined
  durationSeconds: number | null | undefined
  motionSignals: string[]
  minSignals?: number
  minSeconds?: number
}): boolean {
  if (opts.density !== 'high') return false
  const signals = opts.motionSignals?.length ?? 0
  const secs = Number(opts.durationSeconds || 0)
  const minSignals = opts.minSignals ?? 3
  const minSeconds = opts.minSeconds ?? 6
  return signals >= minSignals && secs >= minSeconds
}
