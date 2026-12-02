/**
 * ★ qa-20261130-002: step2 逐字校验不通过时【只重生成不合规的那几镜】
 *
 * 【为什么要有】
 *   step2 一次要出整集的全部镜头 (实测 49 镜)。台词逐字校验一旦不通过 (哪怕只有 36 句被截短),
 *   旧逻辑是【把整包 49 镜全部重新生成一次】:
 *     · 首轮本身就要 ~385s (贴着上游 420s 超时线), 整包重跑是最贵的一次调用;
 *     · 重跑还可能撞超时 → step2 整体失败, 用户什么都拿不到 (2026-11-30 drama23/ep25 实测)。
 *   用户拍板的方向: **只重新生成有问题的部分, 其余镜头首轮的结果原样保留**。
 *
 * 【怎么做】
 *   ① 校验器 (checkDialogueVerbatim) 已经能精确指出【哪一镜的哪一句】不合规 → 直接拿它的 violations;
 *   ② 用【剧本台词的归属顺序】算出每一镜应该占哪几句台词 (相邻合规镜夹出来的区间 = 这一镜的台词窗口);
 *   ③ 重试请求只带这些镜的 step1_plan + 这些台词行 + 这些镜的问题说明;
 *   ④ LLM 只返回这几镜 → 按 shot_number 合并回整集 (合规镜一个字都不动) → 整集重新走一遍校验。
 *
 * ★ 口径不许分叉: 归一化 (去空白 / 拆角色前缀) 复用 dialogue-preservation.ts 里逐字校验用的
 *   那两个函数 (只导出, 不复制) —— 复制一份就等于埋一个"校验口径与重试口径不一致"的坑。
 *
 * ★ 零 import 依赖 (只依赖 dialogue-preservation 的纯函数) → 可离线断言。
 */

import {
  parseScriptDialogue,
  parseShotDialogue,
  splitSpeakerLine,
  stripSpace,
  type ScriptLine,
} from './dialogue-preservation.js'

/** 校验器给出的违规 (与 DialogueVerbatimViolation 同构, 这里只声明用到的字段) */
export interface Step2LocalRetryViolation {
  index: number
  shotNumber?: number
  got: string
  expected: string
  kind: 'hard' | 'soft'
}

/** 单镜的问题说明 */
export interface Step2LocalRetryShot {
  index: number
  shotNumber?: number
  issues: string[]
}

/** 一组连续的待重生成镜 (台词按剧本顺序分配给组内这几镜) */
export interface Step2LocalRetryGroup {
  /** 组内镜下标 (升序且连续) */
  indices: number[]
  /** 组内镜号 */
  shotNumbers: number[]
  /** 这一组要逐字使用的剧本台词行 (raw, 剧本顺序) */
  mustUseLines: string[]
  /** 组内多于 1 镜 → 台词要按剧本顺序分配给这几镜 */
  distribute: boolean
}

/** 一轮局部重试的范围 */
export interface Step2LocalRetryScope {
  groups: Step2LocalRetryGroup[]
  /** 要重生成的全部镜下标 (升序) */
  targetIndices: number[]
  /** 要重生成的全部镜号 */
  targetShotNumbers: number[]
  /** 本轮要带上的剧本台词行 (去重, 剧本顺序) */
  scriptLineRaws: string[]
  /** 每镜的问题说明 */
  shots: Step2LocalRetryShot[]
  /** 剧本里【本轮覆盖不到】的台词行 (覆盖率缺口) —— 非空说明局部修不全 */
  uncoveredLines: string[]
}

/** 这一轮该怎么重试 */
export type Step2RetryDecision =
  /** 局部重生成: 只重出不合规的那几镜 */
  | { kind: 'local'; scope: Step2LocalRetryScope }
  /** 整包重试 (老路): 局部修不了的时候才走 */
  | { kind: 'full'; reason: string }

/**
 * 算出这一轮【只重生成哪几镜 + 带哪些台词】。
 * ★ 返回 null = 这一轮不适合局部重试 (调用方走整包重试的老路)。
 */
export function planStep2LocalRetry(input: {
  /** 剧本原文 */
  script: string
  /** ★ msg-20261202-009: 剧本的【真台词行】(剔掉画面描述段落后的集合) —— 不传就是老口径 */
  scriptLines?: ScriptLine[]
  /** 首轮生成的全部镜头 (顺序 = shot_details 顺序) */
  shots: Array<{ dialogue?: string | null; shot_number?: number | null }>
  /** 校验器给出的逐字违规 */
  violations: Step2LocalRetryViolation[]
  /** 校验器口径的『剧本里有但没被任何一镜引用』的台词行 (raw) —— 可空 */
  unassignedLines?: string[]
}): Step2LocalRetryScope | null {
  // ★ msg-20261202-009: 用【真台词行】(剔掉画面描述段落) —— 不传就是老口径
  const scriptLines = input.scriptLines ?? parseScriptDialogue(input.script || '')
  const shots = input.shots || []
  const hard = (input.violations || []).filter(v => v.kind === 'hard')
  if (!hard.length || !shots.length) return null

  // 目标镜 = 有硬违规的镜 (violation.index 就是 shot_details 的下标)
  const targetSet = new Set<number>()
  for (const v of hard) {
    if (Number.isInteger(v.index) && v.index >= 0 && v.index < shots.length) targetSet.add(v.index)
  }
  if (!targetSet.size) return null
  const targetIndices = [...targetSet].sort((a, b) => a - b)

  // 每镜引用的台词正文 (归一化后) —— 与逐字校验同一套口径
  const shotTexts: string[][] = shots.map((s) => parseShotDialogue(s as any)
    .map((line) => {
      const p = splitSpeakerLine(line)
      return stripSpace(p ? p.text : line)
    })
    .filter(Boolean))

  // 剧本台词 → 归属的镜 (第一个完整命中它的镜)
  const assignedShot = new Map<number, number>()
  const firstAssigned = new Map<number, number>()
  const lastAssigned = new Map<number, number>()
  scriptLines.forEach((line, j) => {
    const t = stripSpace(line.text)
    if (!t) return
    for (let i = 0; i < shots.length; i++) {
      if (shotTexts[i].includes(t)) {
        assignedShot.set(j, i)
        if (!firstAssigned.has(i)) firstAssigned.set(i, j)
        lastAssigned.set(i, j)
        break
      }
    }
  })

  const isTarget = (i: number) => targetSet.has(i)

  /** 目标镜 b 的台词窗口 = 相邻【合规镜】夹出来的剧本台词区间 (不含边界) */
  const windowOf = (b: number): { lo: number; hi: number } => {
    let lo = -1
    for (let i = b - 1; i >= 0; i--) {
      if (isTarget(i)) continue
      if (lastAssigned.has(i)) { lo = lastAssigned.get(i)!; break }
    }
    let hi = Number.POSITIVE_INFINITY
    for (let i = b + 1; i < shots.length; i++) {
      if (isTarget(i)) continue
      if (firstAssigned.has(i)) { hi = firstAssigned.get(i)!; break }
    }
    return { lo, hi }
  }

  // 连续的目标镜合成一组 (台词按剧本顺序分配给组内这几镜)
  const groups: Step2LocalRetryGroup[] = []
  let i = 0
  while (i < targetIndices.length) {
    const start = i
    while (i + 1 < targetIndices.length && targetIndices[i + 1] === targetIndices[i] + 1) i++
    const indices = targetIndices.slice(start, i + 1)
    i++

    const { lo, hi } = windowOf(indices[0])
    const lineIdx = new Set<number>()
    // ① 窗口内的剧本台词 (排除归属到【合规镜】的 —— 它们不在窗口里, 这里只是兜底)
    for (let j = lo + 1; j < Math.min(hi, scriptLines.length); j++) {
      const owner = assignedShot.get(j)
      if (owner !== undefined && !isTarget(owner)) continue
      lineIdx.add(j)
    }
    // ② 目标镜自己引用过的台词 (引到窗口外的也要带回来 —— 那句本身就是问题所在)
    for (const j of assignedShot.keys()) {
      const owner = assignedShot.get(j)!
      if (indices.includes(owner)) lineIdx.add(j)
    }
    const mustUseLines = [...lineIdx].sort((a, b) => a - b).map((j) => scriptLines[j].raw)
    groups.push({
      indices,
      shotNumbers: indices.map((idx) => Number(shots[idx]?.shot_number ?? idx + 1)),
      mustUseLines,
      distribute: indices.length > 1,
    })
  }

  // 每镜的问题说明
  const shotsInfo: Step2LocalRetryShot[] = targetIndices.map((idx) => ({
    index: idx,
    shotNumber: Number(shots[idx]?.shot_number ?? idx + 1),
    issues: hard
      .filter(v => v.index === idx)
      .map(v => `台词 "${v.got}" 不是剧本里的原句 (剧本里最接近: ${v.expected})`),
  }))

  // 本轮带上的台词行 (去重, 剧本顺序)
  const allLineIdx = new Set<number>()
  for (const g of groups) {
    g.mustUseLines.forEach((raw) => {
      const j = scriptLines.findIndex((l) => l.raw === raw)
      if (j >= 0) allLineIdx.add(j)
    })
  }
  const scriptLineRaws = [...allLineIdx].sort((a, b) => a - b).map((j) => scriptLines[j].raw)

  // 覆盖率缺口: 剧本里有、没被任何一镜引用, 且本轮【带不到】的台词行
  //   ★ 带不到 = 它不在任何一个目标组的台词窗口里 → 局部重试修不了它 → 调用方应该整包重试
  const carriedTexts = new Set(scriptLineRaws.map((raw) => {
    const l = scriptLines.find((x) => x.raw === raw)
    return stripSpace(l ? l.text : raw)
  }))
  const uncoveredLines = (input.unassignedLines || []).filter((raw) => {
    const l = scriptLines.find((x) => x.raw === raw)
    const t = stripSpace(l ? l.text : raw)
    return t && !carriedTexts.has(t)
  })

  return {
    groups,
    targetIndices,
    targetShotNumbers: targetIndices.map((idx) => Number(shots[idx]?.shot_number ?? idx + 1)),
    scriptLineRaws,
    shots: shotsInfo,
    uncoveredLines,
  }
}

/**
 * 构造【局部重生成】的请求体 (只带问题镜 + 相关台词)。
 * ★ systemPrompt 不变 (模板定义不许动) —— 只在 user prompt 里说明"只出这几镜"。
 */
export function buildStep2LocalRetryPrompt(
  scope: Step2LocalRetryScope,
  parts: {
    /** step1_plan 全量 (内部按镜号挑出目标镜) */
    plan?: any[]
    scenes?: unknown
    characters?: unknown
  },
): Record<string, unknown> {
  const targetNumbers = new Set(scope.targetShotNumbers)
  let planSubset: any[] = []
  const fullPlan = parts.plan || []
  planSubset = fullPlan.filter((p: any) => targetNumbers.has(Number(p?.shot_number)))
  if (planSubset.length !== scope.targetIndices.length) {
    // 兜底: plan 的镜号对不上 → 按位置取 (step1 的 shot_number 正常就是 index+1)
    planSubset = scope.targetIndices.map((idx) => fullPlan[idx]).filter(Boolean)
  }

  return {
    mode: 'local_retry',
    instructions: [
      '【局部重生成】上一次整集生成里有几镜的台词没有逐字复制剧本, 其余镜头已经定稿, 不要输出也不要改动。',
      '只输出下面 target_groups 里列出的这几镜, shot_details 数组的数量必须与列出的镜数一致。',
      '台词只能从 ctx.script_dialogue 里【逐字复制】(不许压缩/改写/合并/截短), 一句都不许漏。',
      'target_groups[].must_use_lines 是这几镜必须用上的台词原文 (按剧本顺序); 组里有多镜时, 按剧本顺序依次分配给这几镜。',
      '每镜的其它字段 (画面描述 / 景别 / 机位 / 运镜 / 时长 / image_prompt_permanent 等) 仍按字段要求填写。',
      'ctx 只给了本轮相关的内容 (整集其余部分已定稿) —— 按 ctx 里的信息写这几镜即可, 不要去补整集的内容。',
    ].join('\n'),
    target_groups: scope.groups.map((g) => ({
      shot_numbers: g.shotNumbers,
      distribute_by_script_order: g.distribute,
      must_use_lines: g.mustUseLines,
      shots: g.indices.map((idx) => {
        const info = scope.shots.find((s) => s.index === idx)
        return { shot_number: info?.shotNumber ?? idx + 1, issues: info?.issues || [] }
      }),
    })),
    step1_plan: planSubset,
    ctx: {
      script: scope.scriptLineRaws.join('\n'),
      script_dialogue: scope.scriptLineRaws,
      scenes: parts.scenes,
      characters: parts.characters,
    },
  }
}

/**
 * 这一轮该走【局部重生成】还是【整包重试】。
 * ★ 局部优先 (用户拍板: 只重新生成有问题的部分) —— 但只有当局部【真能修好】时才局部;
 *   覆盖率缺口覆盖不到时 (局部补不全) → 退回整包重试, 不做【注定修不好的】局部调用。
 */
export function decideStep2Retry(input: {
  script: string
  /** ★ msg-20261202-009: 剧本的【真台词行】(剔掉画面描述段落后的集合) —— 不传就是老口径 */
  scriptLines?: ScriptLine[]
  shots: Array<{ dialogue?: string | null; shot_number?: number | null }>
  violations: Step2LocalRetryViolation[]
  unassignedLines?: string[]
  /** 整集覆盖率/保留率那道闸是否也失败了 */
  coverageFailed?: boolean
}): Step2RetryDecision {
  const scope = planStep2LocalRetry(input)
  if (!scope) return { kind: 'full', reason: '没有可局部重生成的镜' }
  if (input.coverageFailed && scope.uncoveredLines.length > 0) {
    return { kind: 'full', reason: `有 ${scope.uncoveredLines.length} 句台词缺口本轮覆盖不到, 局部修不全` }
  }
  return { kind: 'local', scope }
}

/**
 * 把局部重生成的结果【合并回整集】。
 * ★ 合规镜 (不在 scope.targetIndices 里的) 一个字都不动 —— 用户拍板的核心。
 */
export function mergeStep2LocalRetryDetails(
  fullDetails: any[],
  localDetails: any[],
  scope: Step2LocalRetryScope,
): {
  merged: any[]
  /** 成功替换的镜下标 */
  replacedIndices: number[]
  /** 没拿到新内容的镜下标 (保留旧值) */
  missingIndices: number[]
} {
  const merged = (fullDetails || []).slice()
  const locals = Array.isArray(localDetails) ? localDetails : []
  const localByNumber = new Map<number, any>()
  for (const d of locals) {
    const n = Number(d?.shot_number)
    if (Number.isFinite(n) && !localByNumber.has(n)) localByNumber.set(n, d)
  }

  const anyNumberMatch = scope.targetIndices.some((i) => {
    const n = Number(merged[i]?.shot_number)
    return Number.isFinite(n) && localByNumber.has(n)
  })
  const usePositional = !anyNumberMatch && locals.length === scope.targetIndices.length

  const replacedIndices: number[] = []
  const missingIndices: number[] = []
  let positional = 0
  for (const i of scope.targetIndices) {
    const target = merged[i]
    const targetNumber = Number(target?.shot_number)
    let picked: any
    if (usePositional) {
      picked = locals[positional]
      positional++
    } else if (Number.isFinite(targetNumber) && localByNumber.has(targetNumber)) {
      picked = localByNumber.get(targetNumber)
    }
    if (!picked || typeof picked !== 'object') {
      missingIndices.push(i)
      continue
    }
    const next = { ...picked }
    // 镜号以原来的为准 (LLM 偶尔会把镜号写错 → 数组下标必须跟 step1 对得上)
    if (Number.isFinite(targetNumber)) next.shot_number = targetNumber
    merged[i] = next
    replacedIndices.push(i)
  }
  return { merged, replacedIndices, missingIndices }
}
