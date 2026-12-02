/**
 * ★ msg-20261203-002: 【同一句台词被分配到多个镜】的独立检查。
 *
 * 【为什么要有这条 (与逐字校验完全独立的口径)]
 *   逐字校验 (checkDialogueVerbatim) 是【逐句命中】口径: 拆解产物里的每一句台词,
 *   只要能在剧本里逐字找到, 就算合规。
 *   → 于是「剧本里那一句被模型放进了两个镜」这种形态【结构上抓不到】:
 *     两镜各自都逐字命中剧本同一行 → 逐字校验 0 硬违规, 保留率 100%。
 *   实测 (drama 28 / ep31《别数床》Intel 生产库 25 镜):
 *     台词行数 15 vs 剧本台词行数 14 —— 多出来的那行是「阿芬：拿好。别数。」,
 *     它同时出现在镜 #18 与镜 #19 (剧本里只有 1 次)。
 *     用户侧后果: 成片里这句会连着念两遍 (观众直接听得出)。
 *
 * 【判定口径 (PM 拍板: 按【次数】比, 不能按【出现过即错】比)]
 *   产物里任一句台词的出现次数, 不得超过它在剧本里出现的次数。
 *   · 剧本里同一句本来就可能合法出现多次 (ep31 的「夜班补贴按四十二张床结算。」
 *     在第 10 块与第 13 块各写一遍 —— 前者铺垫、后者收尾交代) →
 *     产物把它落在两个不同镜里【不算违规】。
 *   · 所以必须按次数比: 剧本 2 次 / 产物 2 次 → 放行; 剧本 1 次 / 产物 2 次 → 违规。
 *
 * 【命中时的动作 (PM 定: 治本, 不当噪声留档)]
 *   一次终止 (流程不再往下走, 不重试、不回喂 LLM), 不产出 storyboards;
 *   ★ 绝不自动删除 / 合并 / 改写任何台词行或镜头内容 ——
 *     静默改内容会让观众看不出哪里被动过, 且可能把模型真正想表达的那句直接删掉。
 *   用户接受重新拆解 (模型抖动 → 重跑一次即可)。
 *
 * 【为什么口径独立、放在新模块里】
 *   逐字校验口径 (checkDialogueVerbatim 及其 providedLines 参数) 是 do_not_touch →
 *   本模块一行都不改它, 只【读】它的归一化结果 (splitSpeakerLine / stripSpace / stripPunct),
 *   保证「同一句」的认定跟逐字校验用的是同一把尺子 (不另立口径 → 不漂)。
 */

import {
  parseShotDialogue,
  splitSpeakerLine,
  stripMarkdownEmphasis,
  stripSpace,
  stripPunct,
  type ScriptLine,
} from './dialogue-preservation.js'

export interface DuplicateDialogueViolation {
  /** 台词原文 (取产物里那行的原样 —— 就是观众会听到的那句; 剧本原文见 scriptLine) */
  line: string
  /** 剧本里的原文 (带 markdown 粗体 / 状态括号 —— 与产物里那句不一样时一并报出来) */
  scriptLine: string
  /** 比对用的归一化键 */
  key: string
  /** 剧本里出现几次 */
  scriptCount: number
  /** 产物里出现几次 */
  productCount: number
  /** 产物里出现在哪几个镜号 (升序去重) */
  shotNumbers: number[]
  /** 产物里那几行原文 (便于指认是哪几行被重复放了) */
  productLines: string[]
}

/** 拆解产物的一镜 (与 ShotDialogue 同形, 这里放宽 shotNumber 可空) */
export interface DuplicateCheckShot {
  index: number
  shotNumber?: number | null
  dialogue?: string | null
}

/**
 * 归一化一把键: 说话人 + 正文 → 去空白 / 全角冒号→半角 / 去 markdown 强调。
 * ★ 剧本侧与产物侧【必须走同一个函数】(否则两边算的"同一句"不是同一句)。
 */
function dialogueKey(speaker: string, text: string): string {
  return stripSpace(`${speaker}:${text}`)
    .replace(/：/g, ':')
    .replace(/[*_`~]/g, '')
}

/** 宽松键: 标点差异不算另一句 (产物里标点被模型改了形状的情况) */
function looseDialogueKey(speaker: string, text: string): string {
  return stripPunct(`${speaker}:${text}`).replace(/：/g, ':')
}

/**
 * ★ 找出「同一句台词在产物里出现的次数超过它在剧本里出现的次数」的情况。
 *   纯函数 (零 I/O) → 可离线断言。
 *
 * 【口径细节】
 *   · 剧本侧: 按归一化键计数 (同一句合法写两遍 → 计数 2)
 *   · 产物侧: 只统计【能对上剧本】的行 —— 对不上的 (被改写/截短) 由逐字校验管, 这里不重复报;
 *     对得上但标点有差异的 → 落到宽松桶 (剧本宽松计数 vs 产物宽松计数)
 *   · 一行台词被【拆到相邻两镜】 (msg-20261130-003) 时, 两段各自是剧本原句的片段,
 *     片段拼起来才等于整行 → 片段的键对不上整行 → 不计入 → 合法拆行不会被误伤。
 */
export function detectDuplicateDialogueAssignments(input: {
  /** 剧本台词行集合 (真台词行 —— 用 parseRealScriptDialogue 的口径) */
  scriptLines: ScriptLine[]
  /** 本次 step2 产物逐镜 dialogue */
  shots: DuplicateCheckShot[]
}): DuplicateDialogueViolation[] {
  const scriptLines = input.scriptLines || []
  const shots = input.shots || []

  // ── 剧本侧: 两个桶 (精确 / 宽松) ────────────────────────────────────────
  const scriptExact = new Map<string, { count: number; raw: string }>()
  const scriptLoose = new Map<string, { count: number; raw: string }>()
  for (const l of scriptLines) {
    const exact = dialogueKey(l.speaker, l.text)
    const loose = looseDialogueKey(l.speaker, l.text)
    if (!exact) continue
    const e = scriptExact.get(exact)
    if (e) e.count++
    else scriptExact.set(exact, { count: 1, raw: l.raw })
    const lo = scriptLoose.get(loose)
    if (lo) lo.count++
    else scriptLoose.set(loose, { count: 1, raw: l.raw })
  }

  // ── 产物侧: 每行只落一个桶 (优先精确, 其次宽松, 都对不上 → 不参与) ──────
  type Bucket = {
    bucketId: string
    scriptCount: number
    raw: string
    productCount: number
    shotNumbers: number[]
    productLines: string[]
  }
  const buckets = new Map<string, Bucket>()
  for (const shot of shots) {
    const shotNo = Number(shot.shotNumber ?? shot.index + 1)
    for (const line of parseShotDialogue(shot as any)) {
      const sp = splitSpeakerLine(line)
      const exact = sp ? dialogueKey(sp.speaker, sp.text) : dialogueKey('', line)
      const loose = sp ? looseDialogueKey(sp.speaker, sp.text) : looseDialogueKey('', line)
      let bucketId = ''
      let scriptCount = 0
      let raw = ''
      if (scriptExact.has(exact)) {
        bucketId = `E:${exact}`
        scriptCount = scriptExact.get(exact)!.count
        raw = scriptExact.get(exact)!.raw
      } else if (scriptLoose.has(loose)) {
        bucketId = `L:${loose}`
        scriptCount = scriptLoose.get(loose)!.count
        raw = scriptLoose.get(loose)!.raw
      } else {
        continue   // 对不上剧本 → 逐字校验的事, 这里不报
      }
      const b = buckets.get(bucketId) || {
        bucketId, scriptCount, raw, productCount: 0, shotNumbers: [], productLines: [],
      }
      b.productCount++
      if (!b.shotNumbers.includes(shotNo)) b.shotNumbers.push(shotNo)
      b.productLines.push(line)
      buckets.set(bucketId, b)
    }
  }

  const violations: DuplicateDialogueViolation[] = []
  for (const b of buckets.values()) {
    if (b.productCount <= b.scriptCount) continue
    violations.push({
      line: b.productLines[0] || b.raw,
      scriptLine: b.raw,
      key: b.bucketId,
      scriptCount: b.scriptCount,
      productCount: b.productCount,
      shotNumbers: [...b.shotNumbers].sort((x, y) => x - y),
      productLines: b.productLines,
    })
  }
  return violations.sort((a, b) => (a.shotNumbers[0] ?? 0) - (b.shotNumbers[0] ?? 0))
}

/**
 * ★ 终止用的报错文案 (沿用 008 出处判定那套风格: 说清事实 + 不指向错误方向)。
 * ★ 必须含: 哪句台词 / 剧本里几次 / 产物里几次 / 哪几个镜号 (AC4)
 * ★ 必须【不含】: "台词太长" / "装不进单镜上限" / "需要改剧本" —— 那是 008 之前的老文案,
 *   沿用它们会把用户指向错误方向 (这不是时长问题, 也不是剧本的问题)。
 */
export function formatDuplicateDialogueError(violations: DuplicateDialogueViolation[]): string {
  const detail = violations.map((v) => {
    const shots = v.shotNumbers.map((n) => `#${n}`).join('、')
    const scriptTail = v.scriptLine && v.scriptLine !== v.line ? ` (剧本原文: 「${v.scriptLine}」)` : ''
    return `「${v.line}」${scriptTail}剧本里 ${v.scriptCount} 次, 产物里 ${v.productCount} 次 (落在 ${shots} 镜)`
  }).join('; ')
  return `[拆解] 有 ${violations.length} 句台词被重复分配到多个镜, 已终止: ${detail}`
    + ' (同一句台词在剧本里出现几次, 产物里就只能出现几次 —— 这次直接终止, 不自动删改任何台词内容; 重跑一次拆解即可)'
}
