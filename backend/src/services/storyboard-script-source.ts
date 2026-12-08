/**
 * ★ msg-20261208-035 (AC8~AC12): 【剧本镜来源解析】+【内容驱动 target 口径】—— 纯函数层
 *
 * 【要解决的线上问题 (ep40 实测)]
 *   剧本 24 镜 / 9 行台词; 拆解产出 24 个主体镜 (1:1), Σ=102s (9 个台词镜 42s + 15 个纯画面镜 4s)。
 *   旧 target=90 (场景+台词+戏剧功能口径) ⇒ Σ 超 12s ⇒ 删镜逻辑按【有没有台词】判,
 *   把剧本第 17/20/21 镜 (叼笔的手 / 皮边与颈子 / 伸出的手) 三个【独立纯画面镜】当废镜删了
 *   ⇒ 剧本内容丢失 (用户原则: 剧本的内容都是写好的, 不许随便改动)。
 *
 * 【本模块负责三件事 (零 I/O, 可离线断言)]
 *   ① parseScriptShotBlocks     —— 解析剧本「第N镜」块 (哪块有台词 / 哪块是纯画面镜)
 *   ② resolveScriptShotSources  —— 给每个分镜判出【来源剧本镜号】+【剧本原有镜 / 拆细分镜】
 *   ③ computeContentDrivenTargetSeconds —— target 口径: 显式包含【独立纯画面信息镜】的额度
 *
 * 【口径唯一性]
 *   · 「哪一行算台词」复用 dialogue-provenance 的 buildScriptProvenance (不另写一套)
 *   · 「台词行怎么拆说话人/正文」复用 dialogue-preservation 的 splitSpeakerLine
 *   · 单镜时长 floor 复用 storyboard-split-spec 的 computeSpecDialogueFloor
 */

import { buildScriptProvenance } from './dialogue-provenance.js'
import { splitSpeakerLine, stripPunct, stripSpace } from './dialogue-preservation.js'

// ─── 常量 ────────────────────────────────────────────────────────────────

/** 分镜来源: 剧本原有镜 (该剧本镜的主镜) */
export const SHOT_ORIGIN_SCRIPT = 'script' as const
/** 分镜来源: 从别镜拆细出来的多余分镜 (同组里非主镜) */
export const SHOT_ORIGIN_DERIVED = 'derived' as const
export type ShotOrigin = typeof SHOT_ORIGIN_SCRIPT | typeof SHOT_ORIGIN_DERIVED

/** target 下限 (与 lib/episode-duration-estimator 的 clamp 同值) */
export const SPEC_TARGET_MIN_SECONDS = 60
/** target 上限 —— ★「单集不得无节制变长」的硬上限 (与 estimator 同值) */
export const SPEC_TARGET_MAX_SECONDS = 240

/** 相似度阈值: 候选块与分镜的文本重合度 ≥ 这个值才敢判「同一块」 */
export const SHOT_SOURCE_SIM_MIN = 0.12
/** 相似度领先幅度: 最优候选要比次优高这么多才采信 (不够 ⇒ 走顺序对齐) */
export const SHOT_SOURCE_SIM_MARGIN = 0.03

// ─── ① 剧本块解析 ────────────────────────────────────────────────────────

export interface ScriptShotBlock {
  /** 剧本里的镜号 (第N镜 的 N); 解析不到 (剧本没有「第N镜」结构) → null */
  shotNumber: number | null
  /** 这个剧本镜有没有台词行 */
  hasDialogue: boolean
  /** 台词行 (说话人 / 正文 / 字数 / 原文) */
  dialogueLines: Array<{ speaker: string; text: string; chars: number; raw: string }>
  /** 画面描述行 (非台词行) */
  descriptionLines: string[]
}

/**
 * ★ 解析剧本块 (按「第N镜」切块) —— 台词判定复用 buildScriptProvenance (不另写一套口径)。
 *
 * @param script       剧本原文 (episodes.script_content)
 * @param characterNames 本集角色名 (帮 buildScriptProvenance 判「这行是不是真台词」)
 */
export function parseScriptShotBlocks(
  script: string,
  opts: { characterNames?: string[] } = {},
): ScriptShotBlock[] {
  const prov = buildScriptProvenance(script, opts.characterNames || [])
  const order: Array<number | null> = []
  const byKey = new Map<string, ScriptShotBlock>()
  for (const p of prov) {
    const key = p.shotNumber == null ? 'null' : String(p.shotNumber)
    let b = byKey.get(key)
    if (!b) {
      b = { shotNumber: p.shotNumber, hasDialogue: false, dialogueLines: [], descriptionLines: [] }
      byKey.set(key, b)
      order.push(p.shotNumber)
    }
    if (p.isDialogue) {
      b.hasDialogue = true
      b.dialogueLines.push({
        speaker: p.speaker,
        text: p.text,
        chars: stripSpace(p.text).length,
        raw: p.raw,
      })
    } else {
      b.descriptionLines.push(p.raw)
    }
  }
  const out: ScriptShotBlock[] = []
  for (const k of order) {
    const b = byKey.get(k == null ? 'null' : String(k))!
    out.push(b)
  }
  return out
}

// ─── ② 分镜 → 剧本镜 来源解析 ────────────────────────────────────────────

export interface PlanShotSourceInput {
  /** 分镜在计划里的下标 (0 起) */
  index: number
  /** 该镜台词 (空 = 无台词镜) */
  dialogue?: string | null
  /** 模型声明的源镜号 (step2 的 source_shot) */
  declaredSourceShot?: number | null
  /** 该镜的画面文字 (description + action) —— 只用于【拆细分镜】的相似度判定 */
  visualText?: string | null
}

export type ShotSourceConfidence = 'declared' | 'dialogue' | 'aligned' | 'none'

export interface ShotSourceAssignment {
  /** 分镜下标 */
  index: number
  /** 来源剧本镜号 (判不出 → null) */
  sourceShot: number | null
  /** 来源类型 (判不出 → null) */
  origin: ShotOrigin | null
  /** 判定依据 (QA 可机械核对) */
  confidence: ShotSourceConfidence
}

export interface ScriptSourceResolution {
  /** ★ 全部主体镜都判出了来源 → true; 判不出 → false (调用方必须退回改动前行为 + WARN) */
  resolved: boolean
  /** 每个分镜的来源判定 (下标 = 分镜下标) */
  assignments: ShotSourceAssignment[]
  /** 剧本块 (含「第N镜」编号的块) */
  blocks: ScriptShotBlock[]
  /** 判定过程中的告警 (模型声明与台词出处打架等) */
  warnings: string[]
}

/** 台词比对键 (说话人 + 正文, 去空白/标点/星号) */
function dialogueKey(speaker: string, text: string): string {
  return stripPunct(stripSpace(`${speaker}${text}`))
}

/** 分镜台词 → 若干条 (说话人, 正文) */
export function splitPlanDialogueLines(dialogue: string | null | undefined): Array<{ speaker: string; text: string }> {
  const out: Array<{ speaker: string; text: string }> = []
  for (const raw of String(dialogue || '').split('\n')) {
    const line = raw.trim()
    if (!line) continue
    const sp = splitSpeakerLine(line)
    if (!sp) continue
    out.push({ speaker: sp.speaker, text: sp.text })
  }
  return out
}

/** 二元组集合 (中文按字切, 英文按 2 字符切) */
function bigrams(text: string): Set<string> {
  const t = stripSpace(text)
  const out = new Set<string>()
  for (let i = 0; i < t.length - 1; i++) out.add(t.slice(i, i + 2))
  if (!out.size && t) out.add(t)
  return out
}

/** 包含度相似度 = |A∩B| / min(|A|,|B|) (短文本被长文本包含 ⇒ 接近 1) */
function containmentSimilarity(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0
  let inter = 0
  for (const x of a) if (b.has(x)) inter++
  return inter / Math.min(a.size, b.size)
}

/**
 * ★ 判一个分镜属于哪个剧本镜 —— 三级依据 (强 → 弱):
 *   ① 台词出处: 该镜台词能在剧本某一行逐字找到 (含拆片: 一半也是它) ⇒ 最强
 *   ② 模型声明: step2 的 source_shot (模型自己标的源镜号)
 *   ③ 顺序对齐: 按剧本镜顺序 + 【拆细延续】的相似度判定 ⇒ 兜底
 *
 * ★ 判不出 → resolved=false → 调用方必须退回改动前的删镜行为并 WARN (AC10)。
 */
export function resolveScriptShotSources(opts: {
  script: string
  shots: PlanShotSourceInput[]
  characterNames?: string[]
}): ScriptSourceResolution {
  const blocks = parseScriptShotBlocks(opts.script, { characterNames: opts.characterNames })
  const numbered = blocks.filter(b => b.shotNumber != null)
  const warnings: string[] = []
  const shots = opts.shots || []

  const assignments: ShotSourceAssignment[] = shots.map(s => ({
    index: s.index,
    sourceShot: null,
    origin: null,
    confidence: 'none',
  }))

  if (!numbered.length) {
    warnings.push('剧本里解析不到「第N镜」块 ⇒ 来源判不出')
    return { resolved: false, assignments, blocks, warnings }
  }

  const blockPos = new Map<number, number>()
  numbered.forEach((b, i) => blockPos.set(b.shotNumber!, i))

  // ── ① 台词出处锚点 ───────────────────────────────────────────────────
  const anchored = new Map<number, { blockPos: number; confidence: ShotSourceConfidence }>()
  const rawAnchors = new Map<number, Array<{ blockPos: number; score: number }>>()
  shots.forEach((shot, i) => {
    const lines = splitPlanDialogueLines(shot.dialogue)
    if (!lines.length) return
    const matches: Array<{ blockPos: number; score: number }> = []
    for (const line of lines) {
      const key = dialogueKey(line.speaker, line.text)
      if (!key) continue
      numbered.forEach((b, bp) => {
        for (const dl of b.dialogueLines) {
          const dkey = dialogueKey(dl.speaker, dl.text)
          if (!dkey) continue
          // 逐字相同 (最强) 或 一方是另一方的子串 (拆片)
          let score = 0
          if (dkey === key) score = 3
          else if (dkey.includes(key) || key.includes(dkey)) score = 2
          if (score > 0) matches.push({ blockPos: bp, score })
        }
      })
    }
    if (matches.length) rawAnchors.set(i, matches)
  })

  // ★ 剧本里【同一句台词可能重复出现】(ep40: 第 9 镜与第 23 镜都是「子时三刻，平安无事」)
  //   ⇒ 锚点必须【按顺序单调 + 每个剧本块只消费一次】地分配,
  //     否则后面那镜会被锚到前面那个剧本镜 ⇒ 来源标错 ⇒ 删镜保护打偏。
  const consumedBlocks = new Set<number>()
  let lastAnchorPos = -1
  for (const [i, matches] of rawAnchors) {
    const sorted = matches.slice().sort((a, b) => b.score - a.score || a.blockPos - b.blockPos)
    // 优先: 还没被消费过、且不早于上一个锚点的块 (保持单调)
    const forward = sorted.filter(m => !consumedBlocks.has(m.blockPos) && m.blockPos >= lastAnchorPos)
    // 退而求其次: 还没被消费过的块 (模型把镜重排了的情况)
    const anyFree = sorted.filter(m => !consumedBlocks.has(m.blockPos))
    const pick = forward[0] || anyFree[0]
    if (pick) {
      consumedBlocks.add(pick.blockPos)
      lastAnchorPos = Math.max(lastAnchorPos, pick.blockPos)
      anchored.set(i, { blockPos: pick.blockPos, confidence: 'dialogue' })
    } else {
      // 全都被消费了 ⇒ 同一句台词被拆成多个分镜 ⇒ 复用上一个锚点
      anchored.set(i, { blockPos: lastAnchorPos >= 0 ? lastAnchorPos : sorted[0]!.blockPos, confidence: 'dialogue' })
    }
  }

  // ── ② 模型声明锚点 (台词锚点优先 —— 逐字出处比模型自报可信) ────────────
  shots.forEach((shot, i) => {
    if (anchored.has(i)) {
      const declared = shot.declaredSourceShot
      if (declared != null && blockPos.has(declared)) {
        const anchorBlock = numbered[anchored.get(i)!.blockPos]
        if (anchorBlock.shotNumber !== declared) {
          warnings.push(
            `分镜 #${i} 的台词出自剧本第 ${anchorBlock.shotNumber} 镜, 但模型声明 source_shot=${declared} ⇒ 以台词出处为准`,
          )
        }
      }
      return
    }
    const declared = shot.declaredSourceShot
    if (declared != null && blockPos.has(declared)) {
      anchored.set(i, { blockPos: blockPos.get(declared)!, confidence: 'declared' })
    }
  })

  // ── ③ 顺序对齐 (未锚定的镜) ──────────────────────────────────────────
  const blockVisual = numbered.map(b => bigrams(b.descriptionLines.join(' ')))
  let cursor = 0   // 下一个可分配块的位置
  let prevBlockPos: number | null = null
  for (let i = 0; i < shots.length; i++) {
    const shot = shots[i]!
    const anchor = anchored.get(i)
    if (anchor) {
      assignments[i] = {
        index: i,
        sourceShot: numbered[anchor.blockPos]!.shotNumber,
        origin: null,
        confidence: anchor.confidence,
      }
      cursor = Math.max(cursor, anchor.blockPos + 1)
      prevBlockPos = anchor.blockPos
      continue
    }
    // 未锚定: 候选 = 上一镜所在块 (拆细延续) + 顺序上的下一个未分配块
    const shotBigrams = bigrams(shot.visualText || '')
    const candidates: number[] = []
    if (prevBlockPos != null && prevBlockPos >= cursor - 1) candidates.push(prevBlockPos)
    if (cursor < numbered.length) candidates.push(cursor)
    if (cursor + 1 < numbered.length) candidates.push(cursor + 1)
    let bestPos: number | null = null
    let bestScore = 0
    let secondScore = 0
    for (const c of candidates) {
      if (c < 0 || c >= numbered.length) continue
      const score = containmentSimilarity(shotBigrams, blockVisual[c]!)
      if (score > bestScore) { secondScore = bestScore; bestScore = score; bestPos = c }
      else if (score > secondScore) secondScore = score
    }
    const useSimilar = bestPos != null
      && bestScore >= SHOT_SOURCE_SIM_MIN
      && bestScore - secondScore >= SHOT_SOURCE_SIM_MARGIN
    const target = useSimilar ? bestPos! : (cursor < numbered.length ? cursor : Math.max(0, numbered.length - 1))
    assignments[i] = {
      index: i,
      sourceShot: numbered[target]!.shotNumber,
      origin: null,
      confidence: 'aligned',
    }
    if (target >= cursor) cursor = target + 1
    prevBlockPos = target
  }

  // ── ④ 组内定 origin: 承载台词的那一镜 = 剧本原有镜; 其余 = 拆细分镜 ────
  const groups = new Map<number, number[]>()
  assignments.forEach((a, i) => {
    if (a.sourceShot == null) return
    const arr = groups.get(a.sourceShot) || []
    arr.push(i)
    groups.set(a.sourceShot, arr)
  })
  for (const [, idxs] of groups) {
    const withDialogue = idxs.find(i => splitPlanDialogueLines(shots[i]?.dialogue).length > 0)
    const primary = withDialogue != null ? withDialogue : idxs[0]!
    for (const i of idxs) {
      assignments[i]!.origin = i === primary ? SHOT_ORIGIN_SCRIPT : SHOT_ORIGIN_DERIVED
    }
  }

  const unresolved = assignments.filter(a => a.sourceShot == null || a.origin == null)
  if (unresolved.length) {
    warnings.push(`${unresolved.length} 个分镜判不出剧本来源 ⇒ 来源判不出`)
  }

  return {
    resolved: unresolved.length === 0 && numbered.length > 0,
    assignments,
    blocks,
    warnings,
  }
}

// ─── ③ 内容驱动 target 口径 ─────────────────────────────────────────────

export interface ContentDrivenTargetInput {
  /** 剧本块 (含编号的块; 无编号的块不计入) */
  blocks: ScriptShotBlock[]
  /** 计划里台词镜的时长和 (与 §5.1 的 Σ 口径同一把尺子, 含钩子下限) */
  planDialogueSeconds: number
  /** 改动前的 target (场景+台词+戏剧功能 口径) */
  baseTarget: number
  /** 无台词镜起步时长 (默认 4s, 与 SPEC_FILLER_DURATION 同值) */
  fillerDuration?: number
}

export interface ContentDrivenTargetResult {
  /** 生效的 target (已 clamp) */
  target: number
  /** 内容驱动口径的原值 (未 clamp) */
  contentDriven: number
  /** 剧本里的独立纯画面信息镜数 (无台词的剧本镜) */
  scriptPureVisualCount: number
  /** 改动前的 target */
  baseTarget: number
  /** 是否被上限截断 */
  clampedHigh: boolean
}

/**
 * ★ msg-20261208-035 (AC12): target 口径 —— 显式包含【独立纯画面信息镜】的额度。
 *
 *   内容驱动口径 = 计划里台词镜的时长和 + 剧本里【无台词镜】数 × 4s
 *   生效 target   = clamp(max(改动前 target, 内容驱动口径), 60, 240)
 *
 * 【为什么是 max 而不是相加】
 *   相加 (旧 target + 纯画面额度) 会把 target 撑到远超剧本实际体量 (ep40: 90+60=150)
 *   ⇒ 与 AC13 的「Σ ≤ 约 110s」冲突。max() 保证:
 *     ① target 显式覆盖了剧本纯画面镜的额度 (旧公式完全没算这一块);
 *     ② target 不会比改动前更小 (零回归);
 *     ③ target 与【剧本内容量】挂钩 (剧本纯画面镜多的集给得多)。
 *
 * 【上限 240】= 「单集不得无节制变长」的硬上限 (与 estimator 同值)。
 */
export function computeContentDrivenTargetSeconds(input: ContentDrivenTargetInput): ContentDrivenTargetResult {
  const filler = input.fillerDuration ?? 4
  const scriptPureVisualCount = (input.blocks || []).filter(b => b.shotNumber != null && !b.hasDialogue).length
  const contentDriven = Math.round(input.planDialogueSeconds + scriptPureVisualCount * filler)
  const raw = Math.max(input.baseTarget || 0, contentDriven)
  const target = Math.max(SPEC_TARGET_MIN_SECONDS, Math.min(SPEC_TARGET_MAX_SECONDS, raw))
  return {
    target,
    contentDriven,
    scriptPureVisualCount,
    baseTarget: input.baseTarget,
    clampedHigh: raw > SPEC_TARGET_MAX_SECONDS,
  }
}
