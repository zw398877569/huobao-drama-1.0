/**
 * ★ msg-20261214-013 —— 剧本显式构图约束的【代码层后补/注入】（纯函数 · 零 I/O · 零 DB）
 *
 * 【为什么必须有这一层】(PM 单 msg-20261214-013 的硬证据 + AC8 方向收紧)
 *   ep42 走 wizard 拆解时: step2 的 composition-constraint 检测【连续三次】命中
 *   scriptCount=22 / keptCount=0 / missingCount=22 —— 剧本里 22 处显式构图约束
 *   （「画面里没有人」「画面里只有她一个人」「画面里只有他一个人」「没有别的动静」）
 *   在画面描述里全丢; 每次「回喂给 LLM 重跑 step2」之后 LLM 依然全丢（keptCount 恒为 0）
 *   ⇒ 检测准、纠正压不住 ⇒ 最终以 DONE step2-done shotCount=36 结束, 流程不报错 ⇒ 22 处缺失被静默带过。
 *   ★ PM 方向: **不要再用"把约束喂回 LLM 让它重写"**（3 次重跑仍全丢; 还会加长输入输出、撞 80KB 解析上限、
 *     每次重跑多烧一次全量 LLM 费用）⇒ 职责划分改为:
 *       · LLM 只负责画面内容（描述 / 运镜 / 情绪）;
 *       · **代码负责把剧本的构图约束兜底写进提示词**（本模块）。
 *
 * 【怎么把约束落到具体某一镜】★ 用 wizard 的 source_shot（step2 产出里就带的"来源剧本镜号"）
 *   ① 剧本按「第N镜」切段 ⇒ 每段的显式构图约束句 + 它的正向可执行表述（ZH/EN 各一份）;
 *   ② 分镜按 source_shot 归组 ⇒ 同一剧本镜可能拆出多镜（007 的分组口径）⇒ 在该组里按
 *      【3 字 n-gram 重合度】挑最贴近剧本那一段的那一镜（LLM 丢的是约束句, 周围的内容通常还在）;
 *   ③ 把正向表述追加进该镜的【画面描述段】:
 *      · 中文描述 description ⇒ image_prompt 链路（首/尾帧图）;
 *      · 中文段 detailed_description_zh + 英文段 detailed_description ⇒ video_prompt 链路（视频）;
 *      ★ 镜30 的多余人物在【视频】里也出现过 ⇒ 两条链路都必须带上同一句约束。
 *
 * ★ 本模块【不改 009 的口径】: 009 说"约束必须保留并正向化", 本单只让它【真的生效】。
 */
import {
  SCRIPT_COMPOSITION_CONSTRAINT_PATTERNS,
  hasCompositionConstraint,
  splitClauses,
} from './script-composition-constraint.js'

export type ConstraintKind = 'no_person' | 'only_one_person' | 'no_other_motion' | 'other'

export interface ConstraintOccurrence {
  kind: ConstraintKind
  /** 命中的原文片段 */
  text: string
  /** 写回用的中文正向表述 */
  positiveZh: string
  /** 写回用的英文正向表述 */
  positiveEn: string
  /** 该约束所在的剧本镜号 */
  scriptShotNumber: number
}

/**
 * ★ msg-20261214-013 (QA R2): 缺失分【硬/软】两档（PM 拍板）——
 *   硬 = 角色在场/构图（no_person / only_one_person）⇒ 缺失 ⇒ 阻断落库 + 给出「哪一镜缺哪条」清单;
 *   软 = 灯具归属 / 否定句措辞（no_other_motion / other）⇒ 代码兜底 + 告警放行, 不为一句话卡住整集。
 *   ★ 一律静默 DONE 或一律阻断 ⇒ 都视为未达。
 */
export type ConstraintTier = 'hard' | 'soft'

export function constraintTierOf(kind: ConstraintKind): ConstraintTier {
  return (kind === 'no_person' || kind === 'only_one_person') ? 'hard' : 'soft'
}

export interface ScriptShot {
  shotNumber: number
  text: string
  constraints: ConstraintOccurrence[]
}

export interface EnforceableShot {
  /** 镜在产出数组里的下标 */
  index: number
  shot_number?: number
  /** ★ 来源剧本镜号（wizard 的 source_shot） */
  source_shot?: number | null
  description?: string | null
  action?: string | null
  detailed_description?: string | null
  detailed_description_zh?: string | null
}

export interface EnforcedConstraint {
  /** 镜下标 */
  shotIndex: number
  shotNumber?: number
  scriptShotNumber: number
  kind: ConstraintKind
  text: string
  positiveZh: string
  positiveEn: string
  /** 映射得分（组内择优用） */
  score: number
}

/**
 * ★ QA R2/R3: 缺失清单项 —— 每条都要说清【哪一镜缺哪条】+ 判定原因 + 硬软档位。
 */
export interface MissingConstraint {
  kind: ConstraintKind
  tier: ConstraintTier
  /** 命中的原文 */
  text: string
  /** 来源剧本镜号（0 = 与剧本镜号无关, 例如 source_shot 判不出的分镜） */
  scriptShotNumber: number
  /** 归属的分镜号（判不出 ⇒ null） */
  targetShotNumber: number | null
  /** 人可读说明 */
  detail: string
  reason: '映射不到分镜' | 'source_shot 判不出'
}

export interface EnforcementResult {
  /** 已写回的约束 */
  enforced: EnforcedConstraint[]
  /** 有约束、但没有任何分镜对应的剧本镜（⇒ 上层必须显式阻断, 不许静默落库） */
  unmapped: ConstraintOccurrence[]
  /** ★ 缺失清单（硬/软分级; 含 source_shot 判不出的分镜 ⇒ 不许只体现在计数里） */
  missing: MissingConstraint[]
  /** 剧本镜数 */
  scriptShotCount: number
  /** 剧本里的约束总条数 */
  constraintCount: number
  /**
   * ★ msg-20261214-014 (AC5): 本镜里【source_shot 为 NULL】（判不出来源剧本镜）的分镜数。
   *   schema.ts:214 注明 source_shot 可为 NULL ⇒ 任何按它做映射的地方都必须有 NULL 兜底:
   *   这些分镜【不会】被当成某个剧本镜的归属 ⇒ 对应剧本镜的约束就映射不到 ⇒ 必须显式报出来（不许静默丢）。
   */
  nullSourceShotCount: number
}

/**
 * ★ msg-20261214-013 (QA R1): 注入句必须是【纯正向 presence 句】——
 *   含否定、且含"人/人物/figure"字样的句子对扩散模型是【反向演绎风险】
 *   （"画面里没有人"会把人画出来; "不出现第二个人物"同理）⇒ 一律改成纯正向的表述。
 */
const POSITIVE_ZH: Record<ConstraintKind, string> = {
  no_person: '画面中只有已描述的画面元素。',
  only_one_person: '画面中只有已描述的这一位角色。',
  no_other_motion: '画面中只有已描述的画面元素，其余部分保持静止。',
  other: '画面中只有已描述的画面元素。',
}

const POSITIVE_EN: Record<ConstraintKind, string> = {
  no_person: 'Only the already described elements are visible.',
  only_one_person: 'The only visible character is the one already described.',
  no_other_motion: 'Only the already described elements are visible; everything else stays still.',
  other: 'Only the already described elements are visible.',
}

/** ★ 判类别（与 009 的 kindOf 同口径） */
export function constraintKindOf(clause: string): ConstraintKind {
  if (/(?:只(?:出现|剩下|剩有)(?:了)?(?:一|1)(?:个)?人)|(?:只|仅有)[^。；;]{0,8}(?:一|1)(?:个)?人|only (?:one|single) (?:person|figure|character)/i.test(clause)) {
    return 'only_one_person'
  }
  if (/没有别的(?:动静|声音|响动)|no other (?:movement|motion|figure)/i.test(clause)) return 'no_other_motion'
  if (/(?:画面|镜头)[^。；;]{0,8}没有(?:任何)?(?:人|人物|人影)|(?:空无一人|没有任何人|没有一个人|没有人出现在画面里)|无人(?:在画面|出现|在场|露面)|with no one present/i.test(clause)) {
    return 'no_person'
  }
  return 'other'
}

/**
 * ★ 剧本按「第N镜」切段（wizard 的 source_shot 就是这个 N ⇒ 映射现成, 无需人工对齐）。
 */
export function parseScriptShots(script: string | null | undefined): ScriptShot[] {
  const s = String(script || '')
  if (!s.trim()) return []
  const parts = s.split(/^第\s*(\d+)\s*镜[^\n]*\n?/m)
  const shots: ScriptShot[] = []
  for (let i = 1; i < parts.length; i += 2) {
    const shotNumber = Number(parts[i])
    const text = parts[i + 1] || ''
    if (!Number.isFinite(shotNumber) || shotNumber <= 0) continue
    shots.push({ shotNumber, text, constraints: extractConstraintsInText(text, shotNumber) })
  }
  return shots
}

/** ★ 从一段文本里抽出显式构图约束（复用 009 的词表 ⇒ 同一套口径） */
export function extractConstraintsInText(text: string, scriptShotNumber = 0): ConstraintOccurrence[] {
  const out: ConstraintOccurrence[] = []
  for (const clause of splitClauses(text)) {
    for (const p of SCRIPT_COMPOSITION_CONSTRAINT_PATTERNS) {
      const m = clause.match(p)
      if (!m) continue
      const kind = constraintKindOf(clause)
      out.push({
        kind,
        text: m[0],
        positiveZh: POSITIVE_ZH[kind],
        positiveEn: POSITIVE_EN[kind],
        scriptShotNumber,
      })
      break
    }
  }
  return out
}

/** ★ 3 字 n-gram 重合度（不用分词器 ⇒ 中英都能用） */
export function ngramOverlap(shotText: string, context: string): number {
  const t = String(shotText || '')
  const c = String(context || '')
  if (!t.trim() || !c.trim()) return 0
  let hit = 0
  const seen = new Set<string>()
  for (let i = 0; i + 3 <= c.length; i++) {
    const g = c.slice(i, i + 3)
    if (seen.has(g)) continue
    seen.add(g)
    if (t.includes(g)) hit++
  }
  return hit
}

/** ★ 一镜的可匹配文本（描述 + 动作 + 英文段 + 中文段） */
export function shotMatchText(shot: EnforceableShot): string {
  return [
    shot?.description,
    shot?.action,
    shot?.detailed_description,
    shot?.detailed_description_zh,
  ].filter(Boolean).join(' ')
}

/**
 * ★ 把剧本里的构图约束【落到具体某一镜】（按 source_shot 归组 + 组内 n-gram 择优）。
 */
export function enforceCompositionConstraints(opts: {
  script: string | null | undefined
  shots: EnforceableShot[]
}): EnforcementResult {
  const scriptShots = parseScriptShots(opts.script)
  const enforced: EnforcedConstraint[] = []
  const unmapped: ConstraintOccurrence[] = []

  for (const scriptShot of scriptShots) {
    if (!scriptShot.constraints.length) continue
    // ★ 同一剧本镜可能拆出多镜 ⇒ 在该组里挑最贴近剧本内容的那一镜
    const candidates = (opts.shots || []).filter(s => Number(s.source_shot) === scriptShot.shotNumber)
    if (!candidates.length) {
      unmapped.push(...scriptShot.constraints)
      continue
    }
    let best = candidates[0]
    let bestScore = -1
    for (const cand of candidates) {
      const score = ngramOverlap(shotMatchText(cand), scriptShot.text)
      if (score > bestScore) {
        bestScore = score
        best = cand
      }
    }
    for (const occ of scriptShot.constraints) {
      enforced.push({
        shotIndex: best.index,
        shotNumber: best.shot_number,
        scriptShotNumber: scriptShot.shotNumber,
        kind: occ.kind,
        text: occ.text,
        positiveZh: occ.positiveZh,
        positiveEn: occ.positiveEn,
        score: bestScore,
      })
    }
  }

  const nullSourceShots = (opts.shots || []).filter(s => s?.source_shot === null || s?.source_shot === undefined)
  const nullSourceShotCount = nullSourceShots.length
  // ★ 缺失清单: ①映射不到分镜的约束（带硬软档位）②source_shot 判不出的分镜（QA R3: 要单独列出来, 不许只体现在计数里）
  const missing: MissingConstraint[] = [
    ...unmapped.map(occ => ({
      kind: occ.kind,
      tier: constraintTierOf(occ.kind),
      text: occ.text,
      scriptShotNumber: occ.scriptShotNumber,
      targetShotNumber: null,
      detail: `剧本第${occ.scriptShotNumber}镜的「${occ.text}」找不到对应分镜（source_shot 映射不到）`,
      reason: '映射不到分镜' as const,
    })),
    ...nullSourceShots.map(s => ({
      kind: 'other' as ConstraintKind,
      tier: 'soft' as ConstraintTier,
      text: 'source_shot 判不出',
      scriptShotNumber: 0,
      targetShotNumber: s?.shot_number ?? null,
      detail: `分镜#${s?.shot_number ?? '?'} 的 source_shot 判不出 ⇒ 未映射约束`,
      reason: 'source_shot 判不出' as const,
    })),
  ]
  return {
    enforced,
    unmapped,
    missing,
    scriptShotCount: scriptShots.length,
    constraintCount: scriptShots.reduce((n, s) => n + s.constraints.length, 0),
    nullSourceShotCount,
  }
}

/**
 * ★ 把写回的约束真正【写进】镜的描述（中文描述 + 中文段 + 英文段 ⇒ 两条提示词链路都带上）。
 *   ★ 已经写过同一句的镜不动（幂等 ⇒ 重复跑不会叠加成两遍）。
 */
export function applyEnforcedConstraints<T extends EnforceableShot>(
  shots: T[],
  enforced: EnforcedConstraint[],
): { applied: EnforcedConstraint[]; skipped: EnforcedConstraint[] } {
  const applied: EnforcedConstraint[] = []
  const skipped: EnforcedConstraint[] = []
  for (const e of enforced) {
    const shot = shots[e.shotIndex]
    if (!shot) { skipped.push(e); continue }
    const zh = String(shot.description || '')
    const zhSegment = String(shot.detailed_description_zh || '')
    const enSegment = String(shot.detailed_description || '')
    const alreadyZh = zh.includes(e.positiveZh) || zhSegment.includes(e.positiveZh)
    const alreadyEn = enSegment.includes(e.positiveEn)
    if (alreadyZh && alreadyEn) { skipped.push(e); continue }
    // ★ 同类约束已经写过（LLM 自己写了正向形态）⇒ 不重复追加
    const whole = [zh, zhSegment, enSegment].join(' ')
    if (alreadyZh || alreadyEn || (hasCompositionConstraint(whole) && constraintKindOf(whole) === e.kind)) {
      skipped.push(e)
      continue
    }
    if (shot.description !== undefined) {
      shot.description = (zh.trim() ? `${zh.trim()} ${e.positiveZh}` : e.positiveZh).trim()
    }
    if (shot.detailed_description_zh !== undefined) {
      shot.detailed_description_zh = (zhSegment.trim() ? `${zhSegment.trim()} ${e.positiveZh}` : e.positiveZh).trim()
    }
    if (shot.detailed_description !== undefined) {
      shot.detailed_description = (enSegment.trim() ? `${enSegment.trim()} ${e.positiveEn}` : e.positiveEn).trim()
    }
    applied.push(e)
  }
  return { applied, skipped }
}
