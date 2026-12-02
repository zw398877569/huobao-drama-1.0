/**
 * ★ Sprint 48 T2 (PM msg-20261116-194): 拆解产出的 dialogue 必须【原样引用】剧本台词
 *
 * 【为什么要有】
 *   现状: drama20/ep21 的剧本 68 句/1044 字 → 拆解后只剩 33 句/573 字 (保留率 55%)。
 *   丢失不在配音层 (配音是忠实的), 而在【拆解】: planner 被容量/时长约束逼到装不下时,
 *   选择了把台词截短 (例: "祝英台:这书里的女子,宁可剪断喉咙,也不肯嫁别人。先生,你说她傻不傻?"
 *   → "祝英台:你说她傻不傻?")。
 *
 * 【怎么校验 (纯函数 → 可离线断言)]
 *   逐句比对: 拆解出的每一句台词必须在剧本原句里【逐字命中】(只允许空白差异)。
 *   · 逐字不命中 → 【硬违规】: 文字被改写/合并/凭空多出 → 报错让拆解重试
 *   · 只差标点/空白 → 【软违规】: 只告警 (不阻断, 免得因为标点风格把整轮拆解打回)
 *
 * ★ 保留率 = 命中的台词字数 / 剧本台词总字数 (目标 ≥95%, 理想 100%)
 */

/** 剧本里的一行台词 (角色：台词) */
export interface ScriptLine {
  index: number
  /** 整行原文 */
  raw: string
  /** 角色名 */
  speaker: string
  /** 台词正文 */
  text: string
  /** ★ 归一化后的 "角色：台词" (剥掉状态描述) —— 比对用这个 */
  norm: string
}

/**
 * ★ Sprint 48 单 196 (PM msg-20261116-196): 整体覆盖阈值。
 *   现状缺陷: 比对循环遇到【空 dialogue】的镜时根本不进 → 既不计入 keptChars 也不记违规
 *   → "剧本 255 字、拆解 0 字" 这种最严重的情况 hardCount=0 → 直接放行 (单 196 实测)。
 *   ★ 兜底: 拆解台词总量必须达到剧本台词总量的这个比例, 否则整体判硬违规 → 报错让 step2 重试。
 */
export const DIALOGUE_COVERAGE_MIN = 0.8

/**
 * ★ Sprint 48 单 196: 保留率阈值 (逐句匹配命中的字数 / 剧本台词字数)。
 *   ★ 不能只看逐句命中: 整集被截断时, 单句比对可能都 miss → hardCount=0 但保留率极低 → 照样放行。
 */
export const DIALOGUE_RETENTION_MIN = 0.85

/** 拆解出来的一镜台词 */
export interface ShotDialogue {
  index: number
  shotNumber?: number
  dialogue?: string | null
}

export interface DialogueVerbatimViolation {
  index: number
  shotNumber?: number
  /** 拆解出的这一句 */
  got: string
  /** 剧本里最接近的一句 */
  expected: string
  /** hard = 文字被改写/合并/凭空多出; soft = 只差标点 */
  kind: 'hard' | 'soft'
}

/** ★ 单 196: 整集层面的违规 (台词整体缺失/被截断) */
export interface DialogueEpisodeViolation {
  /** 剧本台词总字数 */
  scriptChars: number
  /** 拆解台词总字数 */
  detailChars: number
  /** 覆盖比例 (拆解/剧本) */
  coverage: number
  /** 保留率 (逐句命中的字数/剧本) */
  retention: number
  /** 空 dialogue 的镜数 */
  emptyShots: number
  /** 违规原因 (可读) */
  reasons: string[]
}

/**
 * ★ 剥掉括号里的状态描述 (例: "（合上书卷,抬眼）先生也在读梁祝？" → "先生也在读梁祝？")
 *   —— 与 utils/speaker-whitelist.ts 的 stripParenNoise 逐字一致 (那边同模块引了 DB,
 *   这里内联一份纯函数, 便于离线断言; 改那边时记得同步)。
 */
function stripParenNoise(s: string): string {
  return String(s || '').replace(/[（(].+?[)）]/g, '').trim()
}

/**
 * ★ msg-20261202-009 (R5d / AC13): 剥掉 markdown 强调标记。
 *   剧本里的角色名常写成 `**陈守义**` / `**医院广播（画外）**` →
 *   星号会被当成角色名的一部分 → 一路带进 ctx.script_dialogue → 模型逐字抄 → 落进 dialogue /
 *   配音角色名 / H3 提示词 / 字幕 (实测 ep25 既有产物里就是 `**陈守义**：别急，一人一碗，汤管够。`)。
 *   ★ 只作用于【说话人】—— 台词正文一个字都不动 (逐字校验口径不变)。
 */
export function stripMarkdownEmphasis(s: string): string {
  return String(s || '').replace(/[*_`~]/g, '').trim()
}

/** 去掉空白 (半角/全角) */
export function stripSpace(s: string): string {
  return String(s || '').replace(/[\s　]/g, '')
}

/** 去掉标点 (用于"只差标点"的软判定) */
export function stripPunct(s: string): string {
  return stripSpace(s).replace(/[，。！？、；：""''（）《》…—~,.!?;:"'()<>\[\]\-]/g, '')
}

/** 取"角色：台词"形式的一行 (★ 剥掉括号里的状态描述, 与配音链路同口径) */
export function splitSpeakerLine(line: string): { speaker: string; text: string } | null {
// ★ qa-20261130-002: 上面两个归一化函数导出给 step2-local-retry.ts 复用 ——
//   ★ 【判定口径不许分叉】: 局部重试算『某句台词属于哪一镜』必须跟这里逐字校验用同一套归一化,
//   所以只导出、不复制实现 (复制一份就等于埋一个口径漂移的坑)。
  const m = String(line || '').match(/^\s*([^：:]{1,12})\s*[：:]\s*(.+)$/)
  if (!m) return null
  // ★ msg-20261202-009 (R5d): 说话人去 markdown 星号 —— 剧本里角色名常写成 `**陈守义**`
  //   (剧本行 raw 本身不动 —— 只有解析出来的【说话人】去星号; 台词正文一个字都不动)
  const speaker = stripMarkdownEmphasis(stripParenNoise(m[1]))
  const text = stripParenNoise(m[2]).trim()
  if (!speaker || !text) return null
  return { speaker, text }
}

/**
 * ★ 解析剧本里的台词行 (只取"角色：台词"形式; 旁白/状态描述行不算台词)。
 */
export function parseScriptDialogue(script: string): ScriptLine[] {
  const out: ScriptLine[] = []
  String(script || '').split('\n').forEach((raw, index) => {
    const line = raw.trim()
    if (!line) return
    const sp = splitSpeakerLine(line)
    if (!sp) return
    out.push({ index, raw: line, speaker: sp.speaker, text: sp.text, norm: `${sp.speaker}:${sp.text}` })
  })
  return out
}

/** 拆解出的镜 → 逐句台词 */
export function parseShotDialogue(shot: ShotDialogue): string[] {
  return String(shot.dialogue || '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
}

/**
 * ★ msg-20261202-009 (AC13): 把【拆解产物里每行台词的说话人前缀】的 markdown 星号去掉。
 *
 * 【为什么还要这一层】(prompt 侧已经去星号了, 这里兜底)
 *   ctx.script_dialogue 里的角色名已经不含星号 (R5d) → 模型【逐字抄】时正常不会带星号;
 *   但模型仍可能自己给角色名加粗 (`**阿芬**：…`) → 落库后星号会进配音角色名 / H3 提示词 / 字幕。
 *   ★ 只重写【每行的说话人前缀】(第一个冒号之前那一段), 台词正文一个字都不动
 *     → 逐字校验口径不变 (比较时两边都走 splitSpeakerLine, 同样去星号)。
 *   ★ 存量 storyboards 不回溯 (R5e) —— 本函数只作用在【新拆解】的产物上。
 */
export function normalizeShotDialogueSpeakers(dialogue: string): string {
  return String(dialogue || '')
    .split('\n')
    .map((line) => {
      const m = line.match(/^(\s*)([^：:]{1,12}?)\s*([：:])(.*)$/)
      if (!m) return line
      const speaker = stripMarkdownEmphasis(m[2])
      if (speaker === m[2]) return line
      return `${m[1]}${speaker}${m[3]}${m[4]}`
    })
    .join('\n')
}

/**
 * ★ msg-20261130-003: 一行剧本台词被【拆到相邻两镜】时的形态。
 *   例: 剧本一行 "陈守义：前半句…后半句…" (66 字, 装不进单镜 15s 上限)
 *        → 镜A "陈守义：前半句…" / 镜B "陈守义：后半句…" (两镜都带完整前缀)
 *   ★ 判定前提 (缺一不可):
 *     ① 两镜【相邻】(数组下标差 1)
 *     ② 两镜的片段拼起来 == 剧本那一整行原文 (逐字, 去空白后比较)
 *     ③ 两镜片段的角色前缀 == 剧本那一行的角色 (口径②: 两镜都写完整的「角色：台词」前缀)
 *   ★ 反向 (截短 / 改写 / 合并 / 漏字) 一律【不放宽】: 片段拼不回整行 → 仍判硬违规。
 */
export interface CrossShotSplit {
  /** 剧本行下标 (parseScriptDialogue 的顺序) */
  scriptLineIndex: number
  /** 两镜的数组下标 (升序, 差 1) */
  shotPositions: [number, number]
  /** 两镜里片段所在的行序号 (该镜的第几行台词) */
  linePositions: [number, number]
  /** 两镜的片段正文 (归一化: 去空白) */
  fragments: [string, string]
}

/**
 * ★ msg-20261130-003: 找出【一行剧本台词被拆到相邻两镜】的所有情形。
 *   ★ 逐字校验与「未分配台词」检查共用这一份实现 → 两处口径不会分叉。
 */
export function findCrossShotSplits(script: string, shots: ShotDialogue[], providedLines?: ScriptLine[]): CrossShotSplit[] {
  // ★ msg-20261202-009: 允许调用方传【真台词行】(剔掉画面描述段落后的集合) —— 不传就是老口径
  const scriptLines = providedLines ?? parseScriptDialogue(script)
  // 每镜的每一行台词 → { 行序号, 角色, 正文(去空白) }
  const perShot: Array<Array<{ li: number; speaker: string; text: string }>> = (shots || []).map((s) =>
    parseShotDialogue(s)
      .map((line, li) => {
        const p = splitSpeakerLine(line)
        return { li, speaker: p ? p.speaker : '', text: stripSpace(p ? p.text : line) }
      })
      .filter((x) => x.text),
  )
  const out: CrossShotSplit[] = []
  scriptLines.forEach((line, j) => {
    const T = stripSpace(line.text)
    if (!T) return
    // 收集每一镜里属于这一行的【片段】(镜里的台词是这一行的真子串; 整行都在这镜 → 不算片段)
    const frag = new Map<number, { li: number; text: string }>()
    for (let i = 0; i < perShot.length; i++) {
      for (const sl of perShot[i]) {
        if (sl.speaker !== line.speaker) continue
        if (sl.text === T) continue
        if (!T.includes(sl.text)) continue
        if (!frag.has(i)) frag.set(i, { li: sl.li, text: sl.text })
      }
    }
    if (frag.size < 2) return
    const keys = [...frag.keys()].sort((a, b) => a - b)
    for (const i of keys) {
      const k = i + 1
      if (!frag.has(k)) continue
      const a = frag.get(i)!
      const b = frag.get(k)!
      // ★ 两段拼起来必须【逐字等于】剧本那一整行 —— 否则是截短/漏字, 不豁免
      if (a.text + b.text === T) {
        out.push({
          scriptLineIndex: j,
          shotPositions: [i, k],
          linePositions: [a.li, b.li],
          fragments: [a.text, b.text],
        })
        return
      }
    }
  })
  return out
}

/** 片段在镜里的唯一键 (镜下标 + 行序号) */
function splitFragmentKey(shotPosition: number, linePosition: number): string {
  return `${shotPosition}#${linePosition}`
}

/**
 * ★ 逐句比对: 拆解出的台词是否原样来自剧本。
 */
export function checkDialogueVerbatim(
  script: string,
  shots: ShotDialogue[],
  providedLines?: ScriptLine[],
): {
  violations: DialogueVerbatimViolation[]
  hardCount: number
  softCount: number
  /** 命中的台词字数 */
  keptChars: number
  /** 剧本台词总字数 */
  totalChars: number
  /** 保留率 (0~1) */
  keepRate: number
  /** 拆解台词总字数 */
  detailChars: number
  /** 空 dialogue 的镜数 */
  emptyShots: number
  /** 覆盖比例 (拆解/剧本) */
  coverage: number
  /** ★ 单 196: 整集层面的违规 */
  episodeViolations: DialogueEpisodeViolation
} {
  // ★ msg-20261202-009: 允许调用方传【真台词行】(剔掉画面描述段落后的集合) —— 不传就是老口径
  const scriptLines = providedLines ?? parseScriptDialogue(script)
  // ★ 比对用【归一化】的 "角色：台词" (剥掉状态描述) —— 剧本里带 "（合上书卷,抬眼）" 的行也能匹配上
  const scriptRaw = scriptLines.map((l) => stripSpace(l.norm))
  const scriptNoPunct = scriptRaw.map((s) => stripPunct(s))
  // ★ 只看【台词正文】(不含角色前缀) —— 截短常见形态是"丢掉前半句, 保留后半句",
  //   带角色前缀去比会因为前缀不在子串里而匹配不上
  const scriptTexts = scriptLines.map((l) => stripSpace(l.text))
  const totalChars = scriptLines.reduce((a, l) => a + stripSpace(l.text).length, 0)
  // ★ msg-20261130-003: 跨镜拆行的片段豁免 ——
  //   一行台词被拆到相邻两镜时, 两段各自是剧本原句的真子串 → 逐字比对会判成"截短",
  //   但拼起来 == 整行原文 → 属于合法拆行, 不记硬违规 (口径: 只为这一种形态开豁免)。
  const splitFragmentKeys = new Set<string>()
  for (const sp of findCrossShotSplits(script, shots, scriptLines)) {
    splitFragmentKeys.add(splitFragmentKey(sp.shotPositions[0], sp.linePositions[0]))
    splitFragmentKeys.add(splitFragmentKey(sp.shotPositions[1], sp.linePositions[1]))
  }

  const violations: DialogueVerbatimViolation[] = []
  let keptChars = 0
  let detailChars = 0
  let emptyShots = 0

  for (let shotPosition = 0; shotPosition < shots.length; shotPosition++) {
    const shot = shots[shotPosition]
    const lines = parseShotDialogue(shot)
    if (lines.length === 0) {
      // ★ 单 196: 空台词的镜要计数 (它不进比对循环 → 既不计入 keptChars 也不记违规)
      emptyShots++
    }
    for (let linePosition = 0; linePosition < lines.length; linePosition++) {
      const line = lines[linePosition]
      const parsedLine = splitSpeakerLine(line)
      // ★ 同样归一化 (剥掉状态描述) 后再比
      const raw = stripSpace(parsedLine ? `${parsedLine.speaker}:${parsedLine.text}` : line)
      if (!raw) continue
      detailChars += stripSpace(parsedLine?.text ?? line).length
      // 1) 逐字命中 (原样引用) → 完全保留
      if (scriptRaw.includes(raw)) {
        keptChars += stripSpace(parsedLine?.text ?? line).length
        continue
      }
      // 2) 台词正文是某句剧本台词的【子串】→ 前缀被丢了 (截短) → 保留子串的字数, 但记硬违规
      const rawText = stripSpace(parsedLine?.text ?? line)
      if (rawText.length >= 4) {
        const partial = scriptTexts.find((sr) => sr.includes(rawText))
        if (partial) {
          keptChars += stripSpace(parsedLine?.text ?? line).length
          // ★ msg-20261130-003: 跨镜拆行豁免 —— 这段是「剧本某行被拆到相邻两镜」的一段,
          //   跟相邻镜的那段拼起来 == 剧本整行原文 → 合法拆行, 不记硬违规。
          //   ★ 拼不回整行的 (截短/改写/合并/漏字) 仍照旧记硬违规 —— 判定强度不许放宽 (AC2)。
          if (splitFragmentKeys.has(splitFragmentKey(shotPosition, linePosition))) continue
          violations.push({
            index: shot.index, shotNumber: shot.shotNumber,
            got: line, expected: '(剧本原句的前半段被丢掉)', kind: 'hard',
          })
          continue
        }
      }
      // 只差标点 → 软违规
      //   ★ 只跟【单行】比 (不跟整篇比) —— 否则"把两句合并成一行"会被误判成"只差标点"
      const noPunct = stripPunct(raw)
      if (noPunct && scriptNoPunct.some((s) => s.includes(noPunct))) {
        keptChars += stripSpace(parsedLine?.text ?? line).length
        violations.push({
          index: shot.index, shotNumber: shot.shotNumber,
          got: line, expected: '(仅标点差异)', kind: 'soft',
        })
        continue
      }
      // 文字被改写/合并/凭空多出 → 硬违规
      let expected = '(剧本里没有这句)'
      for (const l of scriptLines) {
        const t = stripSpace(l.text)
        if (t && (t.includes(raw.slice(0, Math.min(12, raw.length))) || raw.includes(t.slice(0, Math.min(12, t.length))))) {
          expected = l.raw
          break
        }
      }
      violations.push({
        index: shot.index, shotNumber: shot.shotNumber,
        got: line, expected, kind: 'hard',
      })
    }
  }

  const hardCount = violations.filter((v) => v.kind === 'hard').length
  const softCount = violations.length - hardCount
  const keepRate = totalChars > 0 ? Math.min(1, keptChars / totalChars) : 1

  // ★ 单 196: 整集层面的兜底 (逐句判不出来的情况)
  const reasons: string[] = []
  if (totalChars > 0) {
    const coverage = Math.min(1, detailChars / totalChars)
    if (coverage < DIALOGUE_COVERAGE_MIN) {
      reasons.push(
        `拆解台词总量只有剧本的 ${Math.round(coverage * 100)}% (剧本 ${totalChars} 字, 拆解 ${detailChars} 字) `
        + `→ 台词整体缺失或被截断 (低于 ${Math.round(DIALOGUE_COVERAGE_MIN * 100)}% 阈值)`,
      )
    }
    if (keepRate < DIALOGUE_RETENTION_MIN) {
      reasons.push(
        `台词保留率只有 ${Math.round(keepRate * 100)}% (低于 ${Math.round(DIALOGUE_RETENTION_MIN * 100)}% 阈值)`,
      )
    }
  }

  return {
    violations, hardCount, softCount, keptChars, totalChars, keepRate,
    detailChars,
    emptyShots,
    coverage: totalChars > 0 ? Math.min(1, detailChars / totalChars) : 1,
    episodeViolations: { scriptChars: totalChars, detailChars, coverage: totalChars > 0 ? Math.min(1, detailChars / totalChars) : 1, retention: keepRate, emptyShots, reasons },
  }
}

/**
 * ★ Sprint 48 单 198 (PM msg-20261116-198): 找出【剧本里有、但没出现在任何一镜里】的台词行。
 *   用途: LLM 重试时不能只说"覆盖不足", 要把【具体缺哪几句】喂回去, 它才知道要补什么。
 */
export function findUnassignedScriptLines(script: string, shots: ShotDialogue[], providedLines?: ScriptLine[]): string[] {
  // ★ msg-20261202-009: 允许调用方传【真台词行】(剔掉画面描述段落后的集合) —— 不传就是老口径
  const scriptLines = providedLines ?? parseScriptDialogue(script)
  const allText = shots.map((s) => stripSpace(String(s.dialogue || ''))).join('')
  // ★ msg-20261130-003: 被拆到相邻两镜的那一行 → 拼回来 == 整行 → 已分配, 不报未分配 (AC1)
  const splitLineIdx = new Set(findCrossShotSplits(script, shots, scriptLines).map((sp) => sp.scriptLineIndex))
  const out: string[] = []
  for (let j = 0; j < scriptLines.length; j++) {
    const l = scriptLines[j]
    if (splitLineIdx.has(j)) continue
    const t = stripSpace(l.text)
    if (!t) continue
    if (!allText.includes(t)) out.push(l.raw)
  }
  return out
}

/** 硬违规的提示 (给 LLM retry 用) */
export function formatVerbatimViolations(violations: DialogueVerbatimViolation[], limit = 5): string {
  const hard = violations.filter((v) => v.kind === 'hard')
  const lines = hard.slice(0, limit).map((v) =>
    `镜#${v.shotNumber ?? v.index + 1}: "${v.got}" 不是剧本里的原句 (剧本里最接近: ${v.expected})`,
  )
  return lines.join('; ') + (hard.length > limit ? ` …共 ${hard.length} 处` : '')
}
