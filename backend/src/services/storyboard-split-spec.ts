/**
 * ★ msg-20261204-011 · 分镜拆解规则落地 —— 【纯函数层】(零 I/O, 可离线断言)
 *
 * 【实现依据】huobao-drama-1.0/docs/storyboard-split-rules.md §0~§9
 *   (commit 727e0d40; 附录 A/B/C 是评审过程, 不是需求 —— 本文件只实现正文)
 *
 * 【为什么单独成文件】
 *   spec 的规则全是【算术 + 判定】, 不需要 DB / LLM / 网络 →
 *   全部抽到纯函数 → ① 流水线里直接调用 ② 断言台可离线跑 (AC13: A1~A11)。
 *   口径全部在本文件【唯一定义】, 别处不许各写一套 (跟台词 floor 同一原则)。
 *
 * 【本文件覆盖的 spec 条款】
 *   §3   画面描述禁区 (台词逐字重合 → 删改 visual_desc)
 *   §4   R1 唯一归属 / R2 停顿点拆分 (dialogue_id 粒度)
 *   §5   时长结算 (单镜 clamp(L_min,4,12) / 钩子下限 / 预算等式 / 删镜底线 / 补齐停点)
 *   §7b  dialogue_id 生成 (剧本层按行)
 *   §9   过渡镜确定性插入规则
 */

// ★ msg-20261213-010: 向上取整到 3 秒 (时长取整口径; 定义在 constants 层)
import { roundUpToSegment } from '../constants/shot-type-baseline.js'
import {
  stripMarkdownEmphasis,
  stripSpace,
  stripPunct,
  splitSpeakerLine,
  type ScriptLine,
} from './dialogue-preservation.js'

// ══════════════════════════════════════════════════════════════════════
// §5 · 时长常量 (spec §5 / §5.0 / §5.1 / §5.2b)
// ══════════════════════════════════════════════════════════════════════

/** 单镜下限 (spec §5: L_min = max(4, ceil(字数/4.5)+1)) */
export const SPEC_MIN_DURATION = 4
/**
 * 单镜上限 12s —— 【剧本/拆解层口径】(用户拍板)。
 * ★ 代码常量 VIDEO_MAX_DURATION=15 是 H3 平台硬上限, 保留作平台兜底 (spec §8)。
 *   两层关系必须写清: 拆解层收紧到 12, 平台层仍是 15。
 */
export const SPEC_MAX_DURATION = 12
/** 中文播读速率 (字/秒) —— 与既有台词 floor 口径一致 (ceil(字数/4.5)+1) */
export const SPEC_SPEECH_RATE = 4.5
/** 预算等式下界 (spec §5.1: target × 0.9) */
export const SPEC_BUDGET_LOWER_RATIO = 0.9
/** 预算等式上界 (spec §5.1: target × 1.0) */
export const SPEC_BUDGET_UPPER_RATIO = 1.0
/** 开场钩子镜下限 (spec §5.0) */
export const SPEC_HOOK_OPENING_MIN = 4
/** 收尾钩子镜下限 (普通收尾) (spec §5.0) */
export const SPEC_HOOK_CLOSING_MIN = 8
/** 收尾钩子镜下限 (悬念镜 cliffhanger) (spec §5.0) */
export const SPEC_HOOK_CLIFFHANGER_MIN = 10
/** 无台词镜起步时长 (spec §5.1: 4 × count(无台词镜)) */
/**
 * ★ msg-20261213-010: 无台词镜 (补齐镜) 在【Σ 口径】里的计费值 —— 【保持 4s 不变】。
 *
 * ★ 为什么【不】跟着取整改成 6:
 *   这个常量同时是 spec §5 的【预算口径】(computeSpecBudgetSum 按它给每个无台词镜计 4s)
 *   ⇒ 改成 6 会把整集 Σ 口径抬高 2s×无台词镜数 ⇒ 连带改变删镜计划与预算判定
 *   (实测: legacy 场景删镜数 3 → 10、Σ 口径 90 → 87) ⇒ 超出本单 AC2 的范围
 *   (『五因子模型本身不变, 只改最后一步取整』) ⇒ 保持原值。
 *
 * ★ 但【实际落库时长】仍必须是 3 的倍数 (AC1):
 *   补齐镜的 duration 走 roundUpToSegment(SPEC_FILLER_DURATION) ⇒ 实际 6s
 *   ⇒ 它的 H3 时间轴会切成 0-3s + 3-6s 两整段 (末段不留半截) ✓
 *   ⇒ 代价: Σ【口径】按 4s 计、【实际时长】是 6s ⇒ 预算口径比实际低 2s/无台词镜
 *     (与『钩子镜被抬到独立下限但 Σ 仍按普通镜计』是同一类既有失真) ⇒ 已在回执里记录。
 */
export const SPEC_FILLER_DURATION = 4
/** 过渡镜时长 (spec §9.2 —— 由代码层强制, 不靠 LLM) */
export const SPEC_TRANSITION_DURATION = 2

/** 情绪转折点 (S5) 的 intent_function 代理集合 —— 补齐副镜时优先补在这些镜之后 */
export const SPEC_S5_INTENT_FUNCTIONS = ['反转', '情感爆发', '高潮', '悬念'] as const

// ══════════════════════════════════════════════════════════════════════
// §5 · 单镜时长
// ══════════════════════════════════════════════════════════════════════

/** 台词有效字数 (去空白) —— 与 countDialogueChars 同一口径 (含说话人前缀) */
export function countSpecChars(dialogue?: string | null): number {
  return String(dialogue || '').replace(/\s/g, '').length
}

/**
 * ★ spec §5: 单镜下界 L_min = max(4, ceil(字数/4.5) + 1)
 *   —— 台词播读下界; 无台词镜 → 4 (spec §4 R4 / §5.1)
 */
export function computeSpecDialogueFloor(chars: number): number {
  if (!chars || chars <= 0) return SPEC_MIN_DURATION
  return Math.max(SPEC_MIN_DURATION, Math.ceil(chars / SPEC_SPEECH_RATE) + 1)
}

/**
 * ★ spec §5: 单镜时长 = clamp(L_min, 4, 12)
 *   —— 台词装不下 (L_min > 12) 时也不压词: 由 §4 长独白规则拆镜 (上层负责)。
 */
export function computeSpecShotDuration(chars: number): number {
  const floor = computeSpecDialogueFloor(chars)
  return Math.min(SPEC_MAX_DURATION, Math.max(SPEC_MIN_DURATION, floor))
}

/**
 * ★ spec §5.0: 钩子镜独立下限 (不按台词 floor 结算)
 *   首镜 4s / 末镜 8s (普通) / 10s (悬念)
 */
export function computeSpecHookMin(opts: {
  isFirst?: boolean
  isLast?: boolean
  isCliffhanger?: boolean
}): number {
  if (opts.isFirst) return SPEC_HOOK_OPENING_MIN
  if (opts.isLast) {
    return opts.isCliffhanger ? SPEC_HOOK_CLIFFHANGER_MIN : SPEC_HOOK_CLOSING_MIN
  }
  return 0
}

// ══════════════════════════════════════════════════════════════════════
// §5.1 · 预算等式 (Σ 口径)
// ══════════════════════════════════════════════════════════════════════

export interface SpecShot {
  /** 在镜组里的下标 (0 起) */
  index: number
  /** ★ 调用方挂的原始对象 (结算时原样搬运, 结算后回写时长用) */
  ref?: unknown
  shotNumber?: number
  /** 该镜台词原文 (空 = 无台词镜) */
  dialogue?: string | null
  /** 台词字数 (不给则由 dialogue 现算) */
  chars?: number
  /** 当前时长 (秒) */
  duration?: number
  /**
   * ★ msg-20261213-008 (AC4): 本镜的【五因子估算下限】(景别 baseline × 密度 × 运镜速度)。
   *   ★ 由调用方 (planner) 用统一入口 resolveShotDurationSec() 预先算好传进来 ——
   *     本模块保持纯函数 (不查 DB / 不依赖 intent_template), 两路径共用同一把尺子。
   *   ★ 作用: 单镜时长下限从【纯台词 floor】抬到【台词 floor 与五因子估算的较大者】——
   *     修 ep41 镜13 (全景+固定+low, 五因子 ~8s 却落成 2s) 这类【整集镜长集体偏短】。
   */
  durationFloor?: number
  /** 是不是过渡镜 (过渡镜不进 Σ) */
  isTransition?: boolean
  /** 是不是情绪转折点 (S5) —— 补齐副镜时优先补在它后面 */
  isEmotionalTurn?: boolean
  /**
   * ★ msg-20261208-035 (AC8): 来源剧本镜号 (剧本「第N镜」的 N)。
   *   由 planner 在 step3 用纯函数判好 (services/storyboard-script-source.ts)。
   */
  sourceShot?: number | null
  /**
   * ★ msg-20261208-035 (AC8): 来源类型 ——
   *   'script'  = 剧本原有镜 (该剧本镜的主镜)
   *   'derived' = 从别镜拆细出来的多余分镜
   *   null      = 判不出 (⇒ 删镜逻辑退回改动前行为, AC10)
   */
  origin?: 'script' | 'derived' | null
}

/**
 * ★ spec §5.1: 预算等式的 Σ
 *   Σ = Σ(台词镜 duration) + 4 × count(无台词镜)      ← 过渡镜【不进】Σ
 *   (过渡镜 duration 恒 2s, 只吃 1 张图 + 2s 片长, 不生成视频/配音 —— spec §9.3)
 */
export function computeSpecBudgetSum(shots: SpecShot[]): number {
  let sum = 0
  for (const s of shots || []) {
    if (!s) continue
    if (s.isTransition) continue
    const chars = s.chars ?? countSpecChars(s.dialogue)
    // ★ duration 缺失/为 0 时按台词字数现算 —— 口径跟 §5 的单镜公式同一把尺子
    //   (调用方若还没跑逐镜结算, 这里也不会算成 0)
    const dur = Number(s.duration ?? 0) > 0 ? Number(s.duration) : computeSpecShotDuration(chars)
    if (chars > 0) sum += dur
    else sum += SPEC_FILLER_DURATION
  }
  return sum
}

/** 预算等式的上下界 (spec §5.1) */
export function computeSpecBudgetBounds(target: number): { lower: number; upper: number } {
  return {
    lower: target * SPEC_BUDGET_LOWER_RATIO,
    upper: target * SPEC_BUDGET_UPPER_RATIO,
  }
}

// ══════════════════════════════════════════════════════════════════════
// §5.2 ① · 删无台词镜 (有底线: 0.9 × target)
// ══════════════════════════════════════════════════════════════════════

export interface SpecDeletionPlan {
  /** 要删的镜下标 (升序) */
  deletedIndices: number[]
  /**
   * ★ 【实际删除顺序】(同档内镜号从大到小, 档位顺序见 planSpecShotDeletions 的注释)。
   *   显式暴露出来 → QA 可以直接断言"同一个输入 → 同一个删除顺序"(AC9 的可复现要求)。
   */
  deletionOrder: number[]
  /** 删之前的 Σ */
  sumBefore: number
  /** 删之后的 Σ */
  sumAfter: number
  /** 因为会跌破 0.9×target 下界而停手 (spec §5.2① 的底线) */
  stoppedByFloor: boolean
  /** 删完之后仍然超预算 (→ 该走 §5.2②③④) */
  stillOverBudget: boolean
  /**
   * ★ msg-20261208-035 (AC9): 【被判保护、没删】的镜 + 原因 (QA 可直接断言)。
   *   'group-last'  = 删掉它这一组就没有分镜了 (剧本镜受保护, 至少保留 1 个分镜)
   *   'has-dialogue' = 带台词 (删掉会丢台词)
   */
  protectedIndices: Array<{ index: number; reason: 'group-last' | 'has-dialogue' }>
}

/**
 * ★ spec §5.2 ①: 删无台词镜, 删到 Σ ≥ 0.9×target 即停 (不许再删, 转 ②)
 *
 * 【删除顺序 (确定性 —— spec 要求可复现)】
 *   1) 连续 ≥3 个无台词镜里的【中间镜】 (删掉最不显眼)
 *   2) 连续 2 个无台词镜里的任意一个
 *   3) 孤立的单个无台词镜
 *   同一档内按【镜号从大到小】删 (保住开场)
 *   ★ 首镜 / 末镜不删 (钩子镜 —— spec §5.0 单独护着, 删了整集就没头/没尾)
 */
export function planSpecShotDeletions(shots: SpecShot[], target: number): SpecDeletionPlan {
  const list = shots || []
  const bounds = computeSpecBudgetBounds(target)
  let sum = computeSpecBudgetSum(list)
  const sumBefore = sum
  const deleted: number[] = []

  const isFiller = (s: SpecShot) => !s.isTransition && countSpecChars(s.dialogue) === 0
  const candidates = list
    .map((s, i) => ({ s, i }))
    .filter(({ s, i }) => isFiller(s) && i !== 0 && i !== list.length - 1)

  // 连续无台词镜分组
  const groups: number[][] = []
  let cur: number[] = []
  for (let i = 0; i < list.length; i++) {
    if (isFiller(list[i]!)) {
      cur.push(i)
    } else if (cur.length) {
      groups.push(cur)
      cur = []
    }
  }
  if (cur.length) groups.push(cur)

  const middleOfRun3: number[] = []
  const inRunOf2: number[] = []
  const isolated: number[] = []
  for (const g of groups) {
    if (g.length >= 3) {
      for (let k = 1; k < g.length - 1; k++) middleOfRun3.push(g[k]!)
    } else if (g.length === 2) {
      inRunOf2.push(...g)
    } else {
      isolated.push(...g)
    }
  }
  const candidateSet = new Set(candidates.map(c => c.i))
  const legacyOrder = [
    ...middleOfRun3.filter(i => candidateSet.has(i)),
    ...inRunOf2.filter(i => candidateSet.has(i)),
    ...isolated.filter(i => candidateSet.has(i)),
  ].sort((a, b) => b - a)   // 同档内镜号从大到小

  // ★ msg-20261208-035 (AC8/AC9/AC10): 来源感知的删除排序 ────────────────────────
  //   · 来源判得出 (每个主体镜都有 script/derived) ⇒ 按【来源】排序删镜:
  //     1) derived + 无台词 = 从别镜拆细出来的多余分镜 ⇒ 先删
  //     2) derived + 有台词 ⇒ 不删 (删了会丢台词半句)
  //     3) script  + 无台词 ⇒ 只有【这一组还剩别的分镜】时才删 (剧本镜至少保留 1 个分镜)
  //     4) script  + 有台词 ⇒ 不删
  //   · 来源判不出 (AC10) ⇒ 退回改动前的删镜行为 (legacyOrder), 一个字都不改。
  const mainShots = list.filter(s => !s.isTransition)
  const originKnown = mainShots.length > 0
    && mainShots.every(s => s.origin === 'script' || s.origin === 'derived')

  const runRank = new Map<number, number>()
  legacyOrder.forEach((i, k) => runRank.set(i, k))
  const tierOf = (i: number): number => {
    const s = list[i]!
    const withDialogue = countSpecChars(s.dialogue) > 0
    return s.origin === 'derived' ? (withDialogue ? 2 : 1) : (withDialogue ? 4 : 3)
  }
  const order = originKnown
    ? candidates.map(c => c.i)
        .filter(i => tierOf(i) === 1 || tierOf(i) === 3)
        .sort((a, b) => (tierOf(a) - tierOf(b))
          || ((runRank.get(a) ?? 1e9) - (runRank.get(b) ?? 1e9))
          || (b - a))
    : legacyOrder

  // ★ AC9: 剧本镜保护 —— 同一个 source_shot 的分镜算【一组】, 每组至少留 1 个分镜。
  //   (来源判不出时按【每镜自成一组】= 改动前的行为, 不引入任何新约束)
  const groupRemaining = new Map<string, number>()
  const groupKey = (i: number): string => {
    if (!originKnown) return `i${i}`
    return `s${list[i]!.sourceShot}`
  }
  for (let i = 0; i < list.length; i++) {
    if (list[i]!.isTransition) continue
    const k = groupKey(i)
    groupRemaining.set(k, (groupRemaining.get(k) ?? 0) + 1)
  }
  const protectedIndices: Array<{ index: number; reason: 'group-last' | 'has-dialogue' }> = []
  let stoppedByFloor = false
  for (const idx of order) {
    if (sum <= bounds.upper) break
    // ★ AC9: 剧本镜受保护 —— 删掉它这一组就没有分镜了 ⇒ 不删 (跳过, 继续看下一个候选)
    //   ★ 来源判不出时 (AC10) 【完全不套这层保护】—— 退回改动前的删镜行为, 一个字都不改。
    const gk = groupKey(idx)
    const gRemain = groupRemaining.get(gk) ?? 1
    if (originKnown && gRemain <= 1) {
      protectedIndices.push({ index: idx, reason: 'group-last' })
      continue
    }
    const nextSum = sum - SPEC_FILLER_DURATION
    // ★ 删镜底线: 这一次删完不许跌破 0.9×target (spec §5.2①)
    if (nextSum < bounds.lower) { stoppedByFloor = true; break }
    deleted.push(idx)
    groupRemaining.set(gk, gRemain - 1)
    sum = nextSum
  }

  return {
    deletedIndices: [...deleted].sort((a, b) => a - b),
    deletionOrder: [...deleted],
    sumBefore,
    sumAfter: sum,
    stoppedByFloor,
    stillOverBudget: sum > bounds.upper,
    protectedIndices,
  }
}

// ══════════════════════════════════════════════════════════════════════
// §5.2b · 补齐 (欠预算 → 加无台词镜)
// ══════════════════════════════════════════════════════════════════════

export interface SpecFillPlan {
  /** 要补几个无台词镜 */
  count: number
  /**
   * 每个补出来的镜插在【哪个下标之后】 (0 起, 指补齐前的镜组下标)
   * ★ 长度 = count, 顺序即插入顺序
   */
  anchorIndices: number[]
  /** 补之前的 Σ */
  sumBefore: number
  /** 补之后的 Σ (≤ target) */
  sumAfter: number
  /** 停点 (秒) —— Σ ≤ 该值即停 (spec §5.2b: 补到 ≤ target 的最近整秒) */
  stopAt: number
  /** 因为一个 4s 镜都加不下而没补 (差 < 4s) */
  exhausted: boolean
}

/**
 * ★ spec §5.2b: 欠预算 → 加无台词镜补节奏
 *   · 触发阈值: Σ < target × 0.9 (差 3s 不算「远低于」)
 *   · 停点【确定性】: min(target, 下一个 4s 整数镜边界) —— 每个副镜恒 +4s,
 *     所以可达的 Σ = Σ₀ + 4k; 取最大的 k 使 Σ₀ + 4k ≤ target → 每次落点一致, QA 可写断言。
 *   · 位置: 优先补在 S5 情绪转折点之后 (没有 S5 标记时按镜序轮转)
 */
export function planSpecFillerShots(shots: SpecShot[], target: number): SpecFillPlan {
  const list = shots || []
  const bounds = computeSpecBudgetBounds(target)
  const sumBefore = computeSpecBudgetSum(list)
  const stopAt = target

  if (sumBefore >= bounds.lower || list.length === 0) {
    return { count: 0, anchorIndices: [], sumBefore, sumAfter: sumBefore, stopAt, exhausted: false }
  }

  // 能补几个: 取最大的 k 使 sumBefore + 4k ≤ stopAt
  const capacity = Math.floor((stopAt - sumBefore) / SPEC_FILLER_DURATION)
  const count = Math.max(0, capacity)
  if (count === 0) {
    return { count: 0, anchorIndices: [], sumBefore, sumAfter: sumBefore, stopAt, exhausted: true }
  }

  // 锚点: S5 情绪转折点优先; 没有就按镜序轮转 (确定性)
  //   ★ 【不许锚在末镜上】—— 补出来的镜顶到末位, 末镜的钩子下限 (§5.0: 8s/10s) 就丢了
  //     → 末镜永远是原来那一镜 → A9/AC7 恒成立。
  const lastIndex = list.length - 1
  const s5 = list.map((s, i) => ({ s, i })).filter(({ s, i }) => s.isEmotionalTurn && i !== lastIndex)
  const candidateAnchors = s5.length
    ? s5.map(x => x.i)
    : list.map((_, i) => i).filter(i => i !== lastIndex)
  // 单镜集 (只有一镜) → 只能锚在它后面 (极端边界, 照旧处理)
  const anchors = candidateAnchors.length ? candidateAnchors : [lastIndex]

  const anchorIndices: number[] = []
  for (let k = 0; k < count; k++) anchorIndices.push(anchors[k % anchors.length]!)

  return {
    count,
    anchorIndices,
    sumBefore,
    sumAfter: sumBefore + count * SPEC_FILLER_DURATION,
    stopAt,
    exhausted: false,
  }
}

// ══════════════════════════════════════════════════════════════════════
// §5 · 时长结算主函数
// ══════════════════════════════════════════════════════════════════════

/**
 * ★ msg-20261208-035 (AC12): 计划口径的单镜时长 —— 与 settleSpecDurations 的第 ① 步【同一把尺子】。
 *   (单镜时长 = min(12, max(4, 台词 floor, 钩子下限)))
 */
export function computePlannedShotSeconds(opts: {
  chars: number
  isFirst?: boolean
  isLast?: boolean
  isCliffhanger?: boolean
}): number {
  const hookMin = computeSpecHookMin({
    isFirst: opts.isFirst,
    isLast: opts.isLast,
    isCliffhanger: opts.isCliffhanger,
  })
  const floor = computeSpecDialogueFloor(opts.chars)
  return Math.min(SPEC_MAX_DURATION, Math.max(SPEC_MIN_DURATION, floor, hookMin))
}

/**
 * ★ msg-20261208-035 (AC12): 计划里【台词镜】的时长和 (过渡镜不进, 无台词镜走纯画面额度)。
 *   —— 用来算内容驱动的 target (剧本纯画面镜的额度另算), 保证 target ≈ 这一版计划的 Σ。
 */
export function computePlanDialogueSeconds(
  shots: SpecShot[],
  opts: { lastShotIsCliffhanger?: boolean } = {},
): number {
  const list = shots || []
  const lastIdx = list.length - 1
  let sum = 0
  for (let i = 0; i < list.length; i++) {
    const s = list[i]!
    if (s.isTransition) continue
    const chars = s.chars ?? countSpecChars(s.dialogue)
    if (chars <= 0) continue
    sum += computePlannedShotSeconds({
      chars,
      isFirst: i === 0,
      isLast: i === lastIdx,
      isCliffhanger: opts.lastShotIsCliffhanger,
    })
  }
  return sum
}

export interface SpecSettlementEvent {
  code: string
  detail?: Record<string, unknown>
}

export interface SpecSettlementResult {
  /** 结算后的镜组 (durations 已改; 无台词镜可能已删; 补齐镜已加) */
  shots: SpecShot[]
  /** 结算后的 Σ (spec §5.1 口径) */
  sum: number
  target: number
  lowerBound: number
  upperBound: number
  /** 删掉的无台词镜数 (§5.2①) */
  deleted: number
  /** 补出来的无台词镜数 (§5.2b) */
  filled: number
  /** 结算后仍然超预算 (→ spec §5.2②③④, 本单不自动执行) */
  overBudget: boolean
  events: SpecSettlementEvent[]
}

/**
 * ★ [piweb] msg-20261222-003: 预算仲裁模式。
 *
 *   · 'content-first'（默认, 用户 2026-12-22 拍板）= 只结算单镜时长, 超预算【只告警不删镜】,
 *     欠预算【不补空镜】 —— 时长由内容决定, 不再为了凑 targetDuration 凭空造分镜。
 *   · 'legacy' = 老口径（§5.2① 删无台词镜 / §5.2b 补空镜）—— 只保留给历史断言与回归对照,
 *     生产链路不再使用。
 */
export type SpecBudgetPolicy = 'legacy' | 'content-first'

export interface SpecSettlementOptions {
  /** 末镜是不是悬念镜 (影响 §5.0 的下限: 8s / 10s) */
  lastShotIsCliffhanger?: boolean
  /** ★ msg-20261222-003: 预算仲裁模式 (默认 'content-first': 不删不补, 只告警) */
  budgetPolicy?: SpecBudgetPolicy
  /** 补齐时新镜的 id 起点 (默认 900000, 避免和真实镜号撞) */
  fillerIdStart?: number
  /** 补齐镜的生成函数 (默认: 纯占位 —— 上层负责填内容) */
  makeFiller?: (anchor: SpecShot, ordinal: number) => Partial<SpecShot> & Record<string, unknown>
}

/**
 * ★ spec §5 · 时长结算 (算术层)
 *
 *   ① 每镜时长 = clamp(L_min, 4, 12), 钩子镜取独立下限 (§5 / §5.0)
 *   ② Σ = Σ(台词镜) + 4×count(无台词镜), 过渡镜不进 (§5.1)
 *   ③ 超预算 → legacy: 删无台词镜到 0.9×target 即停 (§5.2①) / content-first: 只告警
 *   ④ 欠预算 → legacy: 加无台词镜补到 ≤ target (§5.2b) / content-first: 不补, 只告警
 *
 * ★ 过渡镜的 duration 不由本函数改 (恒 2s, §9.2 —— 由过渡镜那层强制)。
 */
export function settleSpecDurations(
  shots: SpecShot[],
  target: number,
  opts: SpecSettlementOptions = {},
): SpecSettlementResult {
  const list = (shots || []).map((s, i) => ({ ...s, index: i }))
  const bounds = computeSpecBudgetBounds(target)
  const events: SpecSettlementEvent[] = []
  const lastIdx = list.length - 1

  // ① 逐镜时长 (台词镜按 floor; 无台词镜 4s 起步; 钩子镜抬到独立下限)
  for (let i = 0; i < list.length; i++) {
    const s = list[i]!
    if (s.isTransition) { s.duration = SPEC_TRANSITION_DURATION; continue }
    const chars = s.chars ?? countSpecChars(s.dialogue)
    const hookMin = computeSpecHookMin({
      isFirst: i === 0,
      isLast: i === lastIdx,
      isCliffhanger: opts.lastShotIsCliffhanger,
    })
    const floor = computeSpecDialogueFloor(chars)
    // ★ msg-20261213-008 (AC4): 单镜时长下限 = max(台词 floor, 五因子估算 floor) —— 与 agent 路径同一把尺子。
    //   ★ 五因子 floor 由调用方传入 (durationFloor); 没传 ⇒ 行为与改动前逐字一致 (零回归)。
    const fiveFactorFloor = Number(s.durationFloor || 0)
    // ★ msg-20261213-010 (AC2): 结算口径【不变】(取整只在最终落库前做) ⇒ 预算/删镜行为零影响。
    s.duration = Math.min(SPEC_MAX_DURATION, Math.max(SPEC_MIN_DURATION, floor, fiveFactorFloor, hookMin))
  }

  const budgetPolicy: SpecBudgetPolicy = opts.budgetPolicy ?? 'content-first'

  // ③ 超预算 → 删无台词镜 (有底线)  ★ 只有 legacy 模式才真删
  let sum = computeSpecBudgetSum(list)
  let deleted = 0
  if (budgetPolicy === 'content-first' && sum > bounds.upper) {
    events.push({
      code: 'budget-over-warn-only',
      detail: { sum, upper: bounds.upper, target, overSeconds: sum - bounds.upper },
      note: '★ msg-20261222-003 content-first: 超预算只告警, 不删镜 (删镜会丢剧本内容)',
    } as SpecSettlementEvent)
  } else if (sum > bounds.upper) {
    const plan = planSpecShotDeletions(list, target)
    if (plan.deletedIndices.length) {
      const drop = new Set(plan.deletedIndices)
      for (let i = list.length - 1; i >= 0; i--) if (drop.has(i)) list.splice(i, 1)
      deleted = plan.deletedIndices.length
      // 重新编号
      list.forEach((s, i) => { s.index = i })
      events.push({
        code: 'budget-over-deleted-fillers',
        detail: { deleted: plan.deletedIndices.length, sumBefore: plan.sumBefore, sumAfter: plan.sumAfter },
      })
    }
    if (plan.stoppedByFloor) {
      events.push({
        code: 'budget-delete-floor-reached',
        detail: { lower: bounds.lower, sumAfter: plan.sumAfter },
        note: '删镜会跌破 0.9×target 下界 → 停手 (§5.2① 底线)',
      } as SpecSettlementEvent)
    }
    sum = computeSpecBudgetSum(list)
  }

  // ④ 欠预算 → 补无台词镜 (§5.2b)  ★ content-first 模式【不补】
  let filled = 0
  if (budgetPolicy === 'content-first' && sum < bounds.lower) {
    events.push({
      code: 'budget-under-warn-only',
      detail: { sum, lower: bounds.lower, target, underSeconds: bounds.lower - sum },
      note: '★ msg-20261222-003 content-first: 欠预算不补空镜 —— 时长由内容决定, 不为凑时长凭空造分镜',
    } as SpecSettlementEvent)
  } else if (sum < bounds.lower) {
    const plan = planSpecFillerShots(list, target)
    if (plan.count > 0) {
      const make = opts.makeFiller
      const inserts = plan.anchorIndices.map((anchorIdx, ord) => ({
        after: anchorIdx,
        payload: {
          index: -1,
          shotNumber: (opts.fillerIdStart ?? 900000) + ord,
          dialogue: '',
          chars: 0,
          // ★ msg-20261213-010 (AC1): 补齐镜的【实际时长】向上取整到 3 秒 (4 → 6)
          //   ⇒ 它的 H3 时间轴切成 0-3s + 3-6s 两整段 (末段不留半截)。
          //   ★ 而【Σ 口径】仍按 SPEC_FILLER_DURATION(4) 计 (computeSpecBudgetSum 用常量, 不看这个值)
          //   ⇒ 预算/删镜行为零影响。
          duration: roundUpToSegment(SPEC_FILLER_DURATION),
          isTransition: false,
          isEmotionalTurn: false,
          ...(make ? make(list[anchorIdx]!, ord) : {}),
        } as SpecShot,
      }))
      // 从后往前插 → 前面插入不影响后面的下标
      inserts.sort((a, b) => b.after - a.after)
      for (const ins of inserts) {
        list.splice(ins.after + 1, 0, ins.payload)
      }
      list.forEach((s, i) => { s.index = i })
      filled = plan.count
      events.push({
        code: 'budget-under-filled-fillers',
        detail: { filled: plan.count, sumBefore: plan.sumBefore, sumAfter: plan.sumAfter, stopAt: plan.stopAt },
      })
      sum = computeSpecBudgetSum(list)
    }
  }

  const overBudget = sum > bounds.upper
  if (overBudget) {
    events.push({
      code: 'budget-still-over',
      detail: { sum, upper: bounds.upper, target },
      note: '§5.2②压缩台词 / ③重跑[1] 都是 LLM 路径 —— 本单零新增 LLM 调用, 不自动执行',
    } as SpecSettlementEvent)
  }

  return {
    shots: list,
    sum,
    target,
    lowerBound: bounds.lower,
    upperBound: bounds.upper,
    deleted,
    filled,
    overBudget,
    events,
  }
}

// ══════════════════════════════════════════════════════════════════════
// §7b · dialogue_id (剧本层按行生成)
// ══════════════════════════════════════════════════════════════════════

export interface ScriptDialogueLine {
  /** 剧本行级唯一 id (剧本入库时按行生成) */
  dialogueId: string
  /** 在剧本台词行里的序号 (0 起) */
  index: number
  speaker: string
  text: string
  raw: string
  /** 台词有效字数 */
  chars: number
  /** 归一化比对键 (说话人+正文, 去空白) */
  norm: string
}

/** 归一化比对键 —— 剧本侧与产物侧必须走同一个函数 (否则不是「同一句」) */
export function specDialogueKey(speaker: string, text: string): string {
  return stripSpace(`${speaker}:${text}`).replace(/：/g, ':').replace(/[*_`~]/g, '')
}

/**
 * ★ spec §7b: dialogue_id 在【剧本入库时】按行生成 —— 剧本层按行发的唯一 id。
 *
 * 【为什么 id 必须来自剧本侧】
 *   msg-20261203-002 是「剧本 vs 分镜」的跨阶段比对 → id 必须在剧本侧就稳定;
 *   若改在 step1 生成 (step1 的输入就是剧本文本), 那还是字符串匹配, 只是多套一层。
 *
 * 【id 的形态】
 *   `d{行号}` —— 行号 = 真台词行在剧本里的顺序。
 *   ★ 纯函数: 同一份剧本 → 同一批 id → 跨阶段/跨进程/跨机器都一致 (不依赖任何存库状态)。
 *   ★ 不新增列 (工单只允许 2 处 schema 变更) → id 由剧本文本确定性派生,
 *     等价于「入库时生成、读取时同函数派生」—— 剧本一改, id 随行序一起变 (仍是稳定的)。
 */
export function buildScriptDialogueIndex(
  scriptLines: Array<{ speaker: string; text: string; raw?: string }>,
  opts: { prefix?: string } = {},
): ScriptDialogueLine[] {
  const prefix = opts.prefix ?? 'd'
  return (scriptLines || []).map((l, i) => ({
    dialogueId: `${prefix}${i + 1}`,
    index: i,
    speaker: l.speaker,
    text: l.text,
    raw: l.raw ?? `${l.speaker}: ${l.text}`,
    chars: countSpecChars(l.text),
    norm: specDialogueKey(l.speaker, l.text),
  }))
}

/** 把 parseRealScriptDialogue 的结果转成 dialogue_id 索引 */
export function buildScriptDialogueIndexFromScriptLines(
  scriptLines: ScriptLine[],
  opts: { prefix?: string } = {},
): ScriptDialogueLine[] {
  return buildScriptDialogueIndex(
    (scriptLines || []).map(l => ({ speaker: l.speaker, text: l.text, raw: l.raw })),
    opts,
  )
}

export interface ShotDialogueRef {
  shotIndex: number
  shotNumber?: number
  /** 该镜里的第几行台词 */
  lineIndex: number
  raw: string
  speaker: string
  text: string
  /** 对应的剧本行 id (对不上剧本 → null) */
  dialogueId: string | null
  /** 是不是【拆片】(镜里的台词只是剧本那一行的一部分) */
  isFragment: boolean
  /** 拆片时: 这一段在剧本原文里的结束位置 */
  fragmentEnd?: number
}

/**
 * ★ spec §4 R1 / §7 A7': 把拆解产物每一行台词映射到剧本行的 dialogue_id。
 *
 * 【匹配口径】
 *   ① 整行命中 (归一化后逐字相等) → dialogueId, isFragment=false
 *   ② 剧本那一行【包含】本镜这段 (前缀/后缀片段) → dialogueId, isFragment=true
 *      → 这就是 spec §4 的 R2「跨镜的是行段不是行」
 *   ③ 都对不上 → dialogueId=null (改写/截短 —— 归逐字校验管)
 */
export function mapShotDialogueToScript(
  shotDialogues: Array<{ index: number; shotNumber?: number | null; dialogue?: string | null }>,
  scriptIndex: ScriptDialogueLine[],
): ShotDialogueRef[] {
  const refs: ShotDialogueRef[] = []
  // ★ 顺序游标: 剧本行与产物台词都是【有顺序】的 —— 同名台词 (角色重复念同一句 / slogan)
  //   按出现顺序一一对应, 才能既不漏判 (同一行落两镜 → R1) 又不误判 (剧本里本来就有两句一样的)。
  //   游标只【向前】走: 剧本里第 k 行之后的台词不会回头去认第 k 行之前的行。
  let cursor = 0
  for (const shot of shotDialogues || []) {
    const lines = String(shot.dialogue || '')
      .split('\n')
      .map(l => l.trim())
      .filter(Boolean)
    lines.forEach((raw, lineIndex) => {
      const sp = splitSpeakerLine(raw)
      const speaker = sp ? sp.speaker : ''
      const text = sp ? sp.text : raw
      const key = specDialogueKey(speaker, text)

      // ① 整行命中: 先找游标之后的, 找不到再回头找第一行同内容的 (→ 同一行落两镜 = R1 违规)
      let hit = scriptIndex.find((l, i) => i >= cursor && l.norm === key)
      let isFragment = false
      let fragmentEnd: number | undefined
      if (!hit) {
        hit = scriptIndex.find(l => l.norm === key)
      }
      if (hit) {
        cursor = hit.index + 1
      } else {
        // ② 片段 (spec §4 R2): 剧本那一行【包含】本镜这段 (说话人相同)
        const bare = stripPunct(stripSpace(text))
        if (bare.length >= 2) {
          const isFragmentOf = (l: ScriptDialogueLine) => {
            if (l.speaker !== speaker) return false
            const full = stripPunct(stripSpace(l.text))
            return full.includes(bare)
          }
          hit = scriptIndex.find((l, i) => i >= cursor && isFragmentOf(l))
          if (!hit) hit = scriptIndex.find(isFragmentOf)
          if (hit) {
            isFragment = true
            // ★ 游标【不前进】: 这一行的下一段 (下一个镜) 仍然属于同一行 (R2 跨镜拆分)
            cursor = hit.index
            const full = stripPunct(stripSpace(hit.text))
            fragmentEnd = full.indexOf(bare) + bare.length
          }
        }
      }
      refs.push({
        shotIndex: shot.index,
        shotNumber: shot.shotNumber ?? undefined,
        lineIndex,
        raw,
        speaker,
        text,
        dialogueId: hit ? hit.dialogueId : null,
        isFragment,
        fragmentEnd,
      })
    })
  }
  return refs
}

// ══════════════════════════════════════════════════════════════════════
// §4 R1 / R2 · id 级归属检查
// ══════════════════════════════════════════════════════════════════════

export interface SpecR1Violation {
  dialogueId: string
  /** 剧本原文 */
  scriptLine: string
  /** 落在哪几个镜 (镜号) */
  shotNumbers: number[]
  /** 每镜里的那一行原文 */
  productLines: string[]
}

/**
 * ★ spec §4 R1 / §7 A7': 一个 dialogue_id 【不得】出现在 2 镜的 dialogue 里。
 *   id 级判定 → 没有字符串匹配的假阳性 (角色重复念同一句) / 假阴性 (标点抖动)。
 *   ★ 拆片 (R2) 不算 R1 违规 —— 那是 §4 明确允许的跨镜情形, 由 R2 检查单独管。
 */
export function detectSpecDuplicateDialogueById(
  refs: ShotDialogueRef[],
  scriptIndex: ScriptDialogueLine[],
): SpecR1Violation[] {
  const byId = new Map<string, ShotDialogueRef[]>()
  for (const r of refs || []) {
    if (!r.dialogueId || r.isFragment) continue
    const arr = byId.get(r.dialogueId) || []
    arr.push(r)
    byId.set(r.dialogueId, arr)
  }
  const out: SpecR1Violation[] = []
  for (const [dialogueId, arr] of byId) {
    const shotNumbers = [...new Set(arr.map(a => a.shotNumber ?? a.shotIndex + 1))].sort((a, b) => a - b)
    if (shotNumbers.length < 2) continue
    const sl = scriptIndex.find(l => l.dialogueId === dialogueId)
    out.push({
      dialogueId,
      scriptLine: sl ? sl.raw : '',
      shotNumbers,
      productLines: arr.map(a => a.raw),
    })
  }
  return out.sort((a, b) => (a.shotNumbers[0] ?? 0) - (b.shotNumbers[0] ?? 0))
}

/** 自然停顿点 (spec §4 R2: 句号/逗号/省略号…) */
const NATURAL_PAUSE = /[。！？…，、；：,!?;:\u2026]$/

export interface SpecR2Violation {
  dialogueId: string
  scriptLine: string
  shotNumbers: number[]
  /** 每段的原文 */
  fragments: string[]
  /** 原因 */
  reason: 'not_at_pause' | 'not_complete' | 'not_adjacent'
}

/**
 * ★ spec §4 R2: 跨镜拆分只允许在【自然停顿点】切, 且两段各自语义完整。
 *   ★ 前后两段必须同属一个 dialogue_id (跨镜的是「行段」不是「行」)。
 *
 * 【判定】
 *   · 同一 id 出现在 ≥2 镜 → 必须是拆片 (R2 情形), 否则报 R1
 *   · 拆片的第一段必须在【自然停顿点】断开 (拿剧本原文定位断点, 不靠标点抖动)
 *   · 各段拼起来必须逐字等于剧本那一行 (否则是截短/漏字 → 由逐字校验管, 这里也报)
 *   · 拆片必须落在【相邻两镜】
 */
export function detectSpecCrossShotSplitsById(
  refs: ShotDialogueRef[],
  scriptIndex: ScriptDialogueLine[],
): { splits: Array<{ dialogueId: string; scriptLine: string; shotNumbers: number[]; fragments: string[] }>; violations: SpecR2Violation[] } {
  const byId = new Map<string, ShotDialogueRef[]>()
  for (const r of refs || []) {
    if (!r.dialogueId) continue
    const arr = byId.get(r.dialogueId) || []
    arr.push(r)
    byId.set(r.dialogueId, arr)
  }
  const splits: Array<{ dialogueId: string; scriptLine: string; shotNumbers: number[]; fragments: string[] }> = []
  const violations: SpecR2Violation[] = []

  for (const [dialogueId, arr] of byId) {
    if (arr.length < 2) continue
    const sl = scriptIndex.find(l => l.dialogueId === dialogueId)
    if (!sl) continue
    const sorted = [...arr].sort((a, b) => (a.shotIndex - b.shotIndex))
    const shotNumbers = sorted.map(a => a.shotNumber ?? a.shotIndex + 1)
    const fragments = sorted.map(a => a.text)

    // 相邻两镜?
    for (let i = 0; i + 1 < sorted.length; i++) {
      if (sorted[i + 1]!.shotIndex !== sorted[i]!.shotIndex + 1) {
        violations.push({
          dialogueId, scriptLine: sl.raw, shotNumbers,
          fragments, reason: 'not_adjacent',
        })
        break
      }
    }
    // ★ 整句已经完整落在一镜里, 另一镜还有它的片段 → 不是合法拆分 (是重复分配, R1)
    const rawText = stripSpace(sl.text)
    const fullText = stripPunct(rawText)
    const firstBare = stripPunct(stripSpace(sorted[0]!.text))
    if (firstBare === fullText && fullText) {
      violations.push({ dialogueId, scriptLine: sl.raw, shotNumbers, fragments, reason: 'not_complete' })
      continue
    }

    // 断点必须在自然停顿点 —— 【拿剧本原文定位】(去掉标点的文本里找不到标点, 所以做一份下标映射)
    const bareToRaw: number[] = []
    for (let ri = 0; ri < rawText.length; ri++) {
      const b = stripPunct(rawText[ri]!)
      if (b) bareToRaw.push(ri)
    }
    let cursor = 0
    let badPause = false
    for (let i = 0; i < sorted.length - 1; i++) {
      const piece = stripPunct(stripSpace(sorted[i]!.text))
      if (!piece) { badPause = true; break }
      const at = fullText.indexOf(piece, cursor)
      if (at < 0) { badPause = true; break }
      const endBare = at + piece.length - 1
      const rawEndIdx = bareToRaw[endBare]
      if (rawEndIdx == null) { badPause = true; break }
      const nextChar = rawText[rawEndIdx + 1] ?? ''
      if (!NATURAL_PAUSE.test(nextChar)) { badPause = true; break }
      cursor = at + piece.length
    }
    if (badPause) {
      violations.push({ dialogueId, scriptLine: sl.raw, shotNumbers, fragments, reason: 'not_at_pause' })
      continue
    }
    // 各段拼起来必须等于剧本那一行
    const joined = fragments.map(f => stripPunct(stripSpace(f))).join('')
    if (joined !== fullText) {
      violations.push({ dialogueId, scriptLine: sl.raw, shotNumbers, fragments, reason: 'not_complete' })
      continue
    }
    splits.push({ dialogueId, scriptLine: sl.raw, shotNumbers, fragments })
  }
  return { splits, violations }
}

/**
* ★ spec §4 R1 违规的报错文案 (说清事实, 不指向错误方向 —— 不许写"台词太长/装不下")
*/
export function formatSpecR1Error(violations: SpecR1Violation[]): string {
  const detail = violations.map((v) => {
    const shots = v.shotNumbers.map((n) => `#${n}`).join('、')
    return `「${v.scriptLine || v.productLines[0] || ''}」(台词 ${v.dialogueId}) 落在 ${shots} 镜`
  }).join('; ')
  return `[拆解] 有 ${violations.length} 句台词被分配到多个镜 (按剧本行 id 判定), 已终止: ${detail}`
    + ' (一句台词只能有一个归属镜 —— 这次直接终止, 不自动删改任何台词内容; 重跑一次拆解即可)'
}

/** ★ spec §4 R2 违规的报错文案 */
export function formatSpecR2Error(violations: SpecR2Violation[]): string {
  const detail = violations.map((v) => {
    const shots = v.shotNumbers.map((n) => `#${n}`).join('、')
    const why = v.reason === 'not_at_pause'
      ? '断点不在自然停顿点 (句号/逗号/省略号)'
      : v.reason === 'not_adjacent'
        ? '跨的不是相邻两镜'
        : '各段拼起来不等于剧本原句'
    return `「${v.scriptLine}」在 ${shots} 镜被切开, 但${why}`
  }).join('; ')
  return `[拆解] 有 ${violations.length} 句台词的跨镜拆分不合规, 已终止: ${detail}`
    + ' (跨镜只允许在自然停顿点切, 且两段拼起来必须逐字等于剧本那一行 —— 这次直接终止, 不自动删改台词内容; 重跑一次拆解即可)'
}

// ══════════════════════════════════════════════════════════════════════
// §3 · 画面描述禁区
// ══════════════════════════════════════════════════════════════════════

/** 画面描述里出现这么长的台词片段就算「复述」 (低于这个长度多半是巧合, 不动) */
export const SPEC_ECHO_MIN_CHARS = 4

/**
 * ★ spec §3: 画面描述里出现了台词原文 → 找出来 (纯函数, 可离线断言 A3)
 *   判定: 描述里包含【台词正文】的连续子串 (长度 ≥ SPEC_ECHO_MIN_CHARS)
 */
export function findDialogueEchoInDescription(
  description: string | null | undefined,
  dialogue: string | null | undefined,
): string[] {
  const desc = stripSpace(String(description || ''))
  if (!desc) return []
  const lines = String(dialogue || '').split('\n').map(l => l.trim()).filter(Boolean)
  const hits: string[] = []
  for (const line of lines) {
    const sp = splitSpeakerLine(line)
    const text = stripPunct(stripSpace(sp ? sp.text : line))
    if (text.length < SPEC_ECHO_MIN_CHARS) continue
    if (!desc.includes(text)) continue
    hits.push(text)
  }
  return hits
}

/**
 * ★ spec §3 仲裁: visual_desc 与 dialogue 冲突 → 【以 dialogue 为准, 删改 visual_desc】。
 *   做法: 把画面描述按中文标点切成小句, 含台词原文的小句整句删掉 (其余一字不动)。
 *   ★ 只删【逐字重合】的小句 —— 语义层面的「读出来像一句能被说出口的话」由 prompt 侧管 (见 general.ts)。
 */
export function sanitizeVisualDesc(
  description: string | null | undefined,
  dialogue: string | null | undefined,
): { text: string; removed: string[] } {
  const original = String(description || '')
  if (!original.trim()) return { text: original, removed: [] }
  const hits = findDialogueEchoInDescription(original, dialogue)
  if (!hits.length) return { text: original, removed: [] }

  // 按句读切小句 (保留分隔符, 便于原样拼回)
  const parts = original.split(/(?<=[。！？；…\n])/)
  const kept: string[] = []
  const removed: string[] = []
  for (const part of parts) {
    const bare = stripPunct(stripSpace(part))
    if (!bare) { kept.push(part); continue }
    const isEcho = hits.some(h => bare.includes(h))
    if (isEcho) removed.push(part.trim())
    else kept.push(part)
  }
  if (!removed.length) return { text: original, removed: [] }
  return { text: kept.join('').replace(/\n{3,}/g, '\n\n').trim(), removed }
}

// ══════════════════════════════════════════════════════════════════════
// §9 · 过渡镜确定性插入
// ══════════════════════════════════════════════════════════════════════

export interface SpecTransitionInput {
  shot_number?: number
  scene_id?: number | null
  character_ids?: number[] | null
  is_transition?: boolean | null
}

export interface SpecTransitionPlanItem {
  kind: 'space' | 'character_entry'
  /** 插在这两镜之间 */
  prevShotNumber: number
  curShotNumber: number
  /** 过渡镜自己的 scene_id (§9.2) */
  sceneId: number | null
  prevSceneId: number | null
  curSceneId: number | null
}

/**
 * ★ spec §9.1: 过渡镜的【确定性】插入规则 (没有 LLM 判断空间)
 *   ① space          —— 相邻两【主体镜】的 scene_id 不同
 *   ② character_entry —— 同一 scene 内, 前一主体镜无人物 (character_ids 为空) 而后一主体镜有人
 *   每个边界最多插 1 个, 不连续插多个。
 *
 * ★ 规则跑在【主体镜序列】上 (过渡镜自己不是主体镜) —— 所以不会连锁插镜。
 */
export function planSpecTransitions(plan: SpecTransitionInput[]): SpecTransitionPlanItem[] {
  const main = (plan || []).filter(p => p && p.is_transition !== true)
  const out: SpecTransitionPlanItem[] = []
  for (let i = 1; i < main.length; i++) {
    const prev = main[i - 1]!
    const cur = main[i]!
    const prevScene = prev.scene_id ?? null
    const curScene = cur.scene_id ?? null
    const prevChars = prev.character_ids || []
    const curChars = cur.character_ids || []
    if (prevScene !== null && curScene !== null && prevScene !== curScene) {
      // ① space: 过渡镜自己的 scene_id = 后一镜的 (新空间)
      out.push({
        kind: 'space',
        prevShotNumber: prev.shot_number ?? i,
        curShotNumber: cur.shot_number ?? i + 1,
        sceneId: curScene,
        prevSceneId: prevScene,
        curSceneId: curScene,
      })
      continue
    }
    if (prevScene === curScene && prevChars.length === 0 && curChars.length > 0) {
      // ② character_entry: 过渡镜自己的 scene_id = 前后同一个
      out.push({
        kind: 'character_entry',
        prevShotNumber: prev.shot_number ?? i,
        curShotNumber: cur.shot_number ?? i + 1,
        sceneId: curScene,
        prevSceneId: prevScene,
        curSceneId: curScene,
      })
    }
  }
  return out
}

/**
 * ★ spec §9.2: 过渡镜自身的属性
 *   · duration = 2s (代码层强制)
 *   · 画面里【没有人】 → character_ids = []
 *   · scene_id: space 取后一镜的; character_entry 取前后同一个
 */
export function buildSpecTransitionShot(
  item: SpecTransitionPlanItem,
  opts: { shotNumber: number; sceneId?: number | null } = { shotNumber: 0 },
): {
  shot_number: number
  scene_id: number
  duration: number
  is_transition: true
  transition_kind: 'space' | 'character_entry'
  character_ids: number[]
  action: string
} {
  const sceneId = opts.sceneId ?? item.sceneId ?? item.curSceneId ?? 0
  return {
    shot_number: opts.shotNumber,
    scene_id: sceneId,
    duration: SPEC_TRANSITION_DURATION,
    is_transition: true,
    transition_kind: item.kind,
    character_ids: [],
    action: item.kind === 'space'
      ? '过渡镜：完成空间切换的桥镜，一个镜头内走完，不切机位。'
      : '过渡镜：完成人物入画的桥镜，一个镜头内走完，画面里先没有人。',
  }
}

// ══════════════════════════════════════════════════════════════════════
// §5.2b · 补齐镜的内容 (代码层模板 —— 零新增 LLM 调用)
// ══════════════════════════════════════════════════════════════════════

/**
 * ★ spec §5.2b: 欠预算时补出来的【无台词副镜】的内容由【代码层模板】生成。
 *
 * 【为什么不走 LLM】
 *   本单硬约束 = 不新增任何 LLM 调用 (零扣费) → 补齐镜不能回炉让模型写。
 *   spec §8.2 也说了: 副镜的【美学选择】不在本 spec 范围内 —— 本 spec 只管
 *   "该不该有、时长多少、放在哪"。所以这里只生成一个【结构完整、可落库】的
 *   环境空镜 (画面无人 / 4s / 承接锚点镜的场景), 具体画面质量不在本单承诺内。
 *
 * 【继承什么】
 *   ★ 继承锚点镜的【场景与模板特有字段】(location/time/atmosphere/scene_id/sound_effect/
 *     bgm_prompt/H3 四段里的 ambient 两段) —— 补出来的镜跟锚点镜在同一个场景里。
 *   ★ 覆盖【内容相关字段】: 画面无人物 / 无台词 / 4s / 环境空镜描述。
 */
export function buildSpecFillerShotDetail(
  anchor: any,
  opts: { shotNumber?: number; duration?: number } = {},
): any {
  const a = anchor || {}
  const location = String(a.location || '').trim()
  const time = String(a.time || '').trim()
  const atmosphere = String(a.atmosphere || '').trim()
  const where = location || '当前场景'
  const when = time || '同一时刻'
  const mood = atmosphere || '现场氛围'
  const description =
    `环境空镜：${where}（${when}），画面里没有人，只交代空间、光线与${mood}。`
  const action = '镜头在场景内缓慢移动，交代环境与现场气氛，不出现人物。'
  const permanent = a.image_prompt_permanent
    ? { ...a.image_prompt_permanent, character_traits: [] }
    : undefined

  return {
    // ★ 先继承锚点镜的全部字段 (模板特有字段, 例 H3 四段) → 再覆盖内容相关的
    ...a,
    shot_number: opts.shotNumber ?? a.shot_number,
    character_ids: [],
    duration: opts.duration ?? SPEC_FILLER_DURATION,
    action,
    dialogue: '',
    description,
    result: '',
    intent_function: '铺垫',
    image_prompt_permanent: permanent,
    image_prompt_plot_state: '',
    video_prompt_permanent: '',
    video_prompt_plot_state: '',
    // H3 四段 (模板特有字段): 画面无人 → subject_definitions 留空 (H3 侧有 EMPTY_SHOT 兜底)
    subject_definitions: '',
    detailed_description: description,
    detailed_description_zh: description,
    overall_soundscape: a.overall_soundscape || 'N/A',
    non_diegetic_music: a.non_diegetic_music || 'N/A',
  }
}
