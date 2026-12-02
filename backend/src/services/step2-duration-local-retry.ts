/**
 * ★ msg-20261130-003: step2 【台词时长闸门】(单镜装不下 15s 上限) 纳入局部重试
 *
 * 【为什么要有】
 *   时长闸门 (fixDialogueFloorDurations 的 impossible 分支) 判的是:
 *   某一镜的台词按【中文 4.5 字/秒 + 1 秒余量】算出的最短时长 > VIDEO_MAX_DURATION(15s)
 *   → 拉长镜长也救不了 → 只能把台词拆到相邻镜。
 *   旧逻辑: 回喂给 LLM【整包重跑】(实测 drama23/ep25: 镜#1 台词 66 字 / 镜长 3s →
 *   整包重生成一次 256s, step2 总耗时 563s, 而且整包重跑本身可能撞上游 420s 超时 → 整集失败)。
 *   用户拍板的阶梯:
 *     第 1 轮: 只重生成【装不下的那几镜】(其余镜首轮结果一字不动)
 *     第 2 轮: 带【相邻镜】一起重分配 (把超长台词拆到相邻两镜)
 *     两轮都不行 → 抛可读错误, 让人工改剧本 (不再整包重跑)
 *
 * ★ 复用 qa-20261130-002 已建的骨架 (请求体裁剪 / 按 shot_number 合并回整集) —— 不另起炉灶。
 * ★ 台词一个字不许改 (口径⑤): 本模块只决定【重试范围 + 带哪些台词行】, 改写由校验器把关。
 */

import {
  parseScriptDialogue,
  parseShotDialogue,
  splitSpeakerLine,
  stripSpace,
} from './dialogue-preservation.js'
// ★ msg-20261202-008: 台词出处 (画面描述 vs 真台词)
import { buildScriptProvenance } from './dialogue-provenance.js'
import { buildStep2LocalRetryPrompt, type Step2LocalRetryScope, type Step2LocalRetryShot } from './step2-local-retry.js'
// ★ msg-20261130-003: floor 公式与单镜上限 (纯常量模块, 不引 DB)
import { computeDialogueFloor, countDialogueChars } from '../constants/shot-type-baseline.js'

/** 一处【台词装不下单镜上限】的详情 */
export interface Step2DurationOverflow {
  /** 装不下的镜在 shot_details 里的下标 (全局) */
  index: number
  shotNumber?: number
  /** 台词有效字数 */
  chars: number
  /** 该镜的 duration */
  duration: number
  /** 该镜台词需要的最少秒数 (raw floor) */
  floor: number
}

/** 时长闸门的局部重试范围 (在通用局部范围上加两样: 阶梯轮次 + 装不下的详情) */
export interface Step2DurationRetryScope extends Step2LocalRetryScope {
  /** 阶梯轮次: 1 = 只重出问题镜; 2 = 带相邻镜一起重分配 */
  round: 1 | 2
  /** 装不下的镜下标 (全局) */
  overflowIndices: number[]
  /** 每一处装不下的详情 */
  overflows: Step2DurationOverflow[]
}

/** 类型守卫: 这是不是【时长闸门】的局部范围 (决定用哪个 prompt 构造器) */
export function isStep2DurationScope(scope: Step2LocalRetryScope | null | undefined): scope is Step2DurationRetryScope {
  return !!scope && Array.isArray((scope as Step2DurationRetryScope).overflows)
}

/**
 * ★ msg-20261130-003: 找出【台词本身就装不下单镜上限】的镜 (【不看】它现在写了多少时长)。
 *
 * ★ 为什么不能只看 fixDialogueFloorDurations 的 impossible:
 *   那个函数在 "duration >= floor" 时直接 return (镜长已经够长就不管了) →
 *   模型只要把镜长写成 23s (> 平台 15s 硬上限) 就能"装下" 93 字的台词 → 闸门放行 →
 *   step2 落库一个 23s 的镜 → step3 的 applyDurationPolicy 把它 clamp 回 15s →
 *   checkDialogueFloor 直接抛 "[拆解] 收敛后仍有 1 个镜装不下台词" → 整集在 step3 才炸 (白跑一轮)。
 *   ★ 实机证据 (2026-11-30, drama23 测试集 ep29, 93 字长台词):
 *     step2-dialogue-floor-impossible "镜#1: 台词 97 字, 镜长 22s 装不下 (至少要 23s)"
 *     → 局部第 1 轮 → 模型把镜长写成 23s → 闸门放行 (step2 200, 8 镜) —— 但 23s > 15s 上限, 口径①不满足。
 *
 * ★ 口径①: 工作流侧仍严格 15s 上限 → 台词 floor > 15s 的镜就是【没修好】,
 *   不许靠"把镜长拉过 15s"糊弄过去 → 阶梯继续下一轮 (第 2 轮带相邻镜 → 允许把这一句拆到相邻两镜)。
 */
export function findStep2DurationOverflows(input: {
  /** 当前镜头 (顺序 = shot_details 顺序) */
  shots: Array<{ dialogue?: string | null; shot_number?: number | null; duration?: number | null }>
  /** 要检查的镜下标 (全局, 即 shot_details 的下标) */
  indices: number[]
  /** 单镜上限 (VIDEO_MAX_DURATION) */
  maxDuration: number
}): Step2DurationOverflow[] {
  const shots = input.shots || []
  const out: Step2DurationOverflow[] = []
  const seen = new Set<number>()
  for (const index of input.indices || []) {
    if (!Number.isInteger(index) || index < 0 || index >= shots.length) continue
    if (seen.has(index)) continue
    seen.add(index)
    const sp = shots[index]
    const chars = countDialogueChars(sp?.dialogue)
    if (chars <= 0) continue
    const floor = computeDialogueFloor(chars)
    if (floor <= input.maxDuration) continue   // 台词装得下 → 这一镜不是问题镜
    out.push({
      index,
      shotNumber: Number(sp?.shot_number ?? index + 1),
      chars,
      duration: Number(sp?.duration ?? 0),
      floor,
    })
  }
  return out
}

/**
 * ★ msg-20261130-003: 时长闸门的阶梯决策 (纯函数 → 可离线断言)。
 *   stop = 两轮都不行 / 预算用完 → 调用方抛可读错误让人工改剧本 (不再整包重跑)。
 */
export function decideStep2DurationRound(input: {
  /** 已走过的局部重试轮次 (0 = 还没走) */
  durationRound: number
  /** 已用掉的 LLM 调用次数 (0-based) */
  attempt: number
  /** 阶梯最多几轮 */
  maxRounds: number
  /** LLM 调用预算 (attempt 达到它就不许再调了) */
  maxAttempts: number
}): { action: 'local'; round: 1 | 2 } | { action: 'stop'; reason: string } {
  if (input.durationRound >= input.maxRounds) {
    return {
      action: 'stop',
      reason: `已局部重试 ${input.durationRound} 轮仍装不下单镜上限`,
    }
  }
  if (input.attempt >= input.maxAttempts) {
    return {
      action: 'stop',
      reason: `LLM 调用预算已用完 (${input.attempt + 1} 次)`,
    }
  }
  return { action: 'local', round: (input.durationRound + 1) as 1 | 2 }
}

/**
 * 算出时长闸门这一轮【只重生成哪几镜 + 带哪些台词行】。
 * ★ 与逐字闸门 (planStep2LocalRetry) 的区别: 逐字闸门能从 violations 里看出问题镜,
 *   时长闸门没有 violations (它是纯时长约束) → 目标镜由调用方按 floor 违规指定。
 */
export function planStep2DurationLocalRetry(input: {
  /** 剧本原文 */
  script: string
  /** 当前全集镜头 (顺序 = shot_details 顺序) */
  shots: Array<{ dialogue?: string | null; shot_number?: number | null }>
  /** 装不下的镜下标 (全局, 即 shot_details 的下标) */
  overflowIndices: number[]
  /** 每一处装不下的详情 */
  overflows: Step2DurationOverflow[]
  /** 阶梯轮次: 1 = 只重出问题镜; 2 = 带相邻镜 */
  round: 1 | 2
  /** 单镜上限 (VIDEO_MAX_DURATION) */
  maxDuration: number
  /** ★ msg-20261202-008: 本剧角色名 (用来认出台本画面描述, 不让它进 mustUseLines) */
  characterNames?: string[]
}): Step2DurationRetryScope | null {
  // ★ msg-20261202-008: 回喂给 LLM 的台词行【必须是真台词】——
  //   剧本画面描述里常带中文冒号 (例: '前景：门牌「42」…') → 会被 parseScriptDialogue 当成台词行 →
  //   一旦某镜的 dialogue 抄了这段描述, mustUseLines 就把【画面描述】回喂给模型 → 它继续当台词抄 (越改越歪)。
  //   口径: 角色名单为空 → 一行都不滤 (宁可原样, 不误伤)。
  const allScriptLines = parseScriptDialogue(input.script || '')
  const charNames = (input.characterNames || []).map((n) => stripSpace(n)).filter(Boolean)
  const descRaws = new Set<string>()
  if (charNames.length) {
    for (const l of buildScriptProvenance(input.script || '', charNames)) {
      if (!l.isDialogue) descRaws.add(l.raw)
    }
  }
  const scriptLines = allScriptLines.filter((line) => !descRaws.has(line.raw))
  const shots = input.shots || []
  if (!shots.length || !input.overflowIndices.length) return null

  const overflowSet = new Set<number>()
  for (const i of input.overflowIndices) {
    if (Number.isInteger(i) && i >= 0 && i < shots.length) overflowSet.add(i)
  }
  if (!overflowSet.size) return null

  // 第 1 轮: 只重出问题镜; 第 2 轮: 带相邻镜 (前后各一) 一起重分配
  const targetSet = new Set<number>()
  for (const i of overflowSet) {
    targetSet.add(i)
    if (input.round >= 2) {
      if (i - 1 >= 0) targetSet.add(i - 1)
      if (i + 1 < shots.length) targetSet.add(i + 1)
    }
  }
  const targetIndices = [...targetSet].sort((a, b) => a - b)

  // 每镜引用的台词正文 (归一化) —— 与逐字校验同一套口径
  const shotTexts: string[][] = shots.map((s) => parseShotDialogue(s as any)
    .map((line) => {
      const p = splitSpeakerLine(line)
      return stripSpace(p ? p.text : line)
    })
    .filter(Boolean))

  // 剧本台词 → 引用它的镜
  //   fullOwner: 整行都在这一镜 (完整引用)
  //   fragOwners: 这一镜只装了它的一部分 (拆行/截短)
  const fullOwner = new Map<number, number>()
  const fragOwners = new Map<number, number[]>()
  scriptLines.forEach((line, j) => {
    const T = stripSpace(line.text)
    if (!T) return
    for (let i = 0; i < shots.length; i++) {
      for (const S of shotTexts[i]) {
        if (S === T) {
          if (!fullOwner.has(j)) fullOwner.set(j, i)
        } else if (T.includes(S)) {
          const arr = fragOwners.get(j) || []
          if (!arr.includes(i)) arr.push(i)
          fragOwners.set(j, arr)
        }
      }
    }
  })

  // 连续的目标镜合成一组 (台词按剧本顺序分配给组内这几镜)
  const groups: Step2LocalRetryScope['groups'] = []
  let i = 0
  while (i < targetIndices.length) {
    const start = i
    while (i + 1 < targetIndices.length && targetIndices[i + 1] === targetIndices[i] + 1) i++
    const indices = targetIndices.slice(start, i + 1)
    i++
    const gset = new Set(indices)
    const lineIdx = new Set<number>()
    for (const [j, owner] of fullOwner) {
      if (gset.has(owner)) lineIdx.add(j)
    }
    for (const [j, owners] of fragOwners) {
      if (!owners.some((o) => gset.has(o))) continue
      const fo = fullOwner.get(j)
      // 整行已经被【组外的镜】完整引用 → 再带一遍会重复, 不带
      if (fo === undefined || gset.has(fo)) lineIdx.add(j)
    }
    groups.push({
      indices,
      shotNumbers: indices.map((idx) => Number(shots[idx]?.shot_number ?? idx + 1)),
      mustUseLines: [...lineIdx].sort((a, b) => a - b).map((j) => scriptLines[j].raw),
      distribute: indices.length > 1,
    })
  }

  // ★ msg-20261130-003 (加固): 剧本里【本身就装不下单镜】的台词行, 必须带进这一轮 ——
  //   不管上一轮模型是把它改写掉了还是整句丢了, 这一轮都要看见原文才有办法把它【拆到相邻两镜】。
  //   (实机 2026-11-30: 第 1 轮只有 1 个镜位, 模型把 93 字长台词改短 → 第 2 轮若不带原文就无从拆起)
  const overflowInGroup = (g: Step2LocalRetryScope['groups'][number]) =>
    g.indices.some((idx) => overflowSet.has(idx))
  scriptLines.forEach((line, j) => {
    const T = stripSpace(line.text)
    if (!T) return
    // 这一行本身就要 > 上限 → 单镜物理上装不下 → 必须拆 → 必须带进这一轮
    if (computeDialogueFloor(countDialogueChars(line.raw)) <= input.maxDuration) return
    const g = groups.find(overflowInGroup)
    if (!g) return
    if (!g.mustUseLines.includes(line.raw)) g.mustUseLines.push(line.raw)
  })

  // 每镜的问题说明
  const shotsInfo: Step2LocalRetryShot[] = targetIndices.map((idx) => {
    const ov = input.overflows.find((o) => o.index === idx)
    const issues = ov
      ? [
        `台词 ${ov.chars} 字, 镜长 ${ov.duration}s 装不下单镜上限 (至少要 ${ov.floor}s)`,
      ]
      : [
        '这一镜要参与台词重分配 (把装不下的那句接过来, 或把本镜的台词让给相邻镜)',
      ]
    return { index: idx, shotNumber: Number(shots[idx]?.shot_number ?? idx + 1), issues }
  })

  // 本轮带上的台词行 (去重, 剧本顺序)
  const allLineIdx = new Set<number>()
  for (const g of groups) {
    for (const raw of g.mustUseLines) {
      const j = scriptLines.findIndex((l) => l.raw === raw)
      if (j >= 0) allLineIdx.add(j)
    }
  }
  const scriptLineRaws = [...allLineIdx].sort((a, b) => a - b).map((j) => scriptLines[j].raw)

  return {
    groups,
    targetIndices,
    targetShotNumbers: targetIndices.map((idx) => Number(shots[idx]?.shot_number ?? idx + 1)),
    scriptLineRaws,
    shots: shotsInfo,
    // ★ 时长闸门只看【时长】, 不看覆盖率缺口 (逐字闸门那边才用这个字段)
    uncoveredLines: [],
    round: input.round,
    overflowIndices: [...overflowSet].sort((a, b) => a - b),
    overflows: input.overflows,
  }
}

/**
 * 构造【时长闸门局部重生成】的请求体。
 * ★ 只在这里说"可以把装不下的那句拆到相邻两镜" —— 通用 step2 prompt 里不许放开模型主动拆行 (口径③)。
 */
export function buildStep2DurationLocalRetryPrompt(
  scope: Step2DurationRetryScope,
  parts: {
    plan?: any[]
    scenes?: unknown
    characters?: unknown
  },
): Record<string, unknown> {
  const base = buildStep2LocalRetryPrompt(scope, parts)
  const overflowDetail = scope.overflows.map((o) =>
    `镜#${o.shotNumber ?? o.index + 1}: 台词 ${o.chars} 字, 镜长 ${o.duration}s 装不下 (至少要 ${o.floor}s)`,
  ).join('; ')
  const extra = [
    '【台词时长闸门】本轮要解决的镜: ' + overflowDetail,
    '→ 请在 target_groups 列出的这几镜之间【重新分配台词】: 台词一个字不许改 / 不许压缩 / 不许删, 仍然逐字来自 ctx.script_dialogue。',
    '→ 这一句确实装不下一镜时, 唯一合法的做法是【把同一句拆到相邻两镜】(两镜都写完整的「角色：台词」前缀; 前后两段拼起来 == 剧本那一整行原文, 一字不差)。',
    '→ ★ 不许把某一镜的 duration 写到 15s 以上 (平台硬上限就是 15s; 写了也会被裁回 15s, 后半句直接没)。',
    '→ ★ 只输出 target_groups 列出的这几镜, 不许新增镜 (镜数必须与列出的镜数一致)。',
    '→ 拆行只在这一句装不下时才能用; 组里其余台词仍整行搬进某一镜。',
    '→ 每镜的 duration 要装得下本镜的台词 (按 4.5 字/秒 + 1 秒余量), 且不超过 15s。',
  ].join('\n')
  return {
    ...base,
    mode: 'local_retry_duration',
    instructions: `${base.instructions}\n${extra}`,
    duration_overflow: scope.overflows.map((o) => ({
      shot_number: o.shotNumber ?? o.index + 1,
      chars: o.chars,
      duration: o.duration,
      floor: o.floor,
    })),
  }
}
