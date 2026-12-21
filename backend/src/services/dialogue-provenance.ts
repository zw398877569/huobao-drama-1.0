/**
 * ★ msg-20261202-008: 拆解台词的【出处校验】—— 这段文字到底是剧本台词, 还是剧本的画面描述?
 *
 * 【为什么要有】
 *   实测 (drama 28 / ep31《别数床》): step2 把【剧本第 13 镜的画面描述】原样塞进某镜的 dialogue →
 *   老流程把它当台词算字数 (175~182 字) → 时长闸门说「装不进单镜 15s 上限」→
 *   回喂这段【画面描述】给 LLM 重试 (mustUseLines 就是它) → 白烧 3 次 LLM (约 6 分钟) →
 *   最后报「台词 153 字装不进… 若剧本这一行本身太长 (>63 字), 需要改剧本」——
 *   ★ 剧本里根本没有这行 (那是画面描述, 不是台词行) → 报错把用户指向错误方向。
 *
 * 【本模块只做一件事】
 *   找出「某镜的 dialogue 里混进了剧本的画面描述」, 并说清这段文字在剧本里的实际位置
 *   (例: 第 13 镜画面描述) —— 供 planner 在【时长闸门之前】一次终止并报错 (不再拿它去重试)。
 *
 * ★ 为什么不改 parseScriptDialogue (既有逐字校验口径, do_not_touch):
 *   剧本的画面描述段落里常带中文冒号 (例: 「前景：门牌「42」…」) → 会被既有 parser 当成
 *   『角色：台词』行 → 污染剧本台词集 (scriptChars 被抬高) → 逐字校验把画面描述认成台词放行。
 *   ★ 既有样本 (ep25) 的 step2 产物里就有 1 镜的 dialogue 是纯画面描述 (46 字) → 若把口径改掉,
 *     ep25/ep21 的产物会变 → 与 AC7 (回归逐项一致) 冲突 → 本单只做【旁路校验 + 一次终止】。
 *
 * ★ 判定为什么必须"能定位到剧本里的描述原文"才报 (而不是"不像台词就报"):
 *   · 改写过的台词 (qa-20261130-002 那条链路) 也是【不像台词】的 —— 它该走逐字校验的局部重试,
 *     不该被本单抢走 (那条单子保持 open, 用户亲自在跑)。
 *   · 所以只报【能在剧本的画面描述里逐字找到出处】的那部分 —— 出处明确 = 不会误伤。
 *
 * ★ 阈值口径 (与时长闸门同一把尺子, 不另立标准):
 *   时长闸门 floor > 15s ⟺ 字数 > 63 (ceil(chars/4.5)+1 > 15)。
 *   → 只有【描述字数已经够触发时长闸门】时才报 —— 短描述 (ep25 实测 46 字) 不报,
 *     既不误伤既有样本, 也不会把没触发闸门的镜拦下来。
 */

import { parseScriptDialogue, parseShotDialogue, splitSpeakerLine, stripSpace, type ScriptLine } from './dialogue-preservation.js'

/** ★ 匹配用的最小字数 (比它短的文本不足以判定"出处") */
export const MIN_PROVENANCE_MATCH_CHARS = 15
/** ★ 短串至少要覆盖长串的这个比例才算同一段文字 (防误配) */
export const MIN_PROVENANCE_COVERAGE = 0.5

export interface ScriptProvenanceLine {
  /** 在剧本里的行号 (0 起) */
  lineIndex: number
  /** 整行原文 */
  raw: string
  /** 解析出的说话人 (不是台词行 → 空) */
  speaker: string
  /** 解析出的台词正文 (不是台词行 → 空) */
  text: string
  /** ★ 是不是"真台词行" (说话人是本剧角色 / 粗体包裹 / 带状态括号) */
  isDialogue: boolean
  /** 所属剧本块的镜号 (第N镜; 没有这种结构 → null) */
  shotNumber: number | null
  /** 展示用标签 (例: '第 13 镜画面描述') */
  label: string
  /** ★ 所属剧本块是不是【剧本标注了「(无台词)」】的块 (那种块里一个字都不该有台词) */
  blockNoDialogue: boolean
}

/** 剧本块 (按 '第N镜' 头切块) */
interface ScriptBlock {
  shotNumber: number | null
  lineIndexes: number[]
}

/** 把剧本按 '第N镜' 头切成块 (没有这种头 → 整篇算一块, shotNumber=null) */
export function parseScriptBlocks(script: string): ScriptBlock[] {
  const lines = String(script || '').replace(/\\n/g, '\n').split(/\r?\n/)
  const blocks: ScriptBlock[] = []
  let cur: ScriptBlock | null = null
  lines.forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    const m = line.match(/^#{0,4}\s*第\s*(\d+)\s*镜/)
    if (m) {
      cur = { shotNumber: Number(m[1]), lineIndexes: [] }
      blocks.push(cur)
      return
    }
    if (!cur) {
      cur = { shotNumber: null, lineIndexes: [] }
      blocks.push(cur)
    }
    cur.lineIndexes.push(i)
  })
  return blocks
}

/**
 * ★ [piweb] msg-20261221-009: 机位 / 景别 / 运镜 / 字幕类"说话人标签"。
 *
 * 【为什么需要】(实测 drama 39 / ep46, 2026-12-21)
 *   剧本为了写清机位，会写成 `过肩：老陈的侧脸在画面前景，…虚化到看不清五官。`（带冒号）
 *   ⇒ 平铺解析按「说话人：台词」认成台词 ⇒ 44 字被算进【剧本台词总字数】
 *   ⇒ 模型只输出真台词 57 字 ⇒ 覆盖率 57% < 80% 阈值 ⇒ step2 连试 3 次全被判违规 (整集卡死)。
 *   ★ 这些词在任何剧本里都不是角色名（角色名单匹配优先，本表只兜底未知说话人）。
 *   ★ 旁白 / 画外 不在表内 —— 它们是正经的台词来源。
 */
export const SHOT_DIRECTION_LABELS = new Set<string>([
  '过肩', '过肩镜', '过肩镜头', '反打', '正反打', '越轴',
  '特写', '大特写', '近景', '中景', '中近景', '中远景', '远景', '全景', '大全景', '远景镜', '空镜', '空镜头',
  '主镜', '主观', '主观镜头', '视角', '俯拍', '仰拍', '俯视', '仰视', '平视', '航拍', '鸟瞰', '跟拍', '手持',
  '推', '推近', '拉', '拉远', '摇', '摇镜', '移', '移镜', '升降', '镜头', '镜头推进', '镜头拉远', '变焦',
  '转场', '闪回', '回忆', '插入', '切入', '切', '跳切', '硬切', '淡入', '淡出', '黑场', '定格', '慢动作', '快切', '加速', '延时',
  '字幕', '贴字', '文字', '蒙太奇', '分屏', '构图', '竖构图', '横构图', '前景', '中景层', '背景',
])

/** 这一行是不是"真台词行": 说话人是本剧角色 / 粗体包裹 / 正文以状态括号开头 */
function isConfidentDialogue(raw: string, sp: { speaker: string; text: string } | null, names: Set<string>): boolean {
  if (!sp) return false
  if (/^\s*\*\*.+\*\*/.test(raw)) return true
  if (names.has(sp.speaker)) return true
  if (/^[（(]/.test(sp.text)) return true
  return false
}

/**
 * 剧本逐行分类: 哪些是"真台词行", 哪些是"画面描述"。
 * ★ 需要角色名单: 角色名单为空 → 一律当成台词行 (宁可放过, 也不误伤)。
 */
export function buildScriptProvenance(script: string, characterNames: string[]): ScriptProvenanceLine[] {
  const names = new Set((characterNames || []).map((n) => stripSpace(n)).filter(Boolean))
  const lines = String(script || '').replace(/\\n/g, '\n').split(/\r?\n/)
  const blocks = parseScriptBlocks(script)
  const blockOf = new Map<number, ScriptBlock>()
  for (const b of blocks) for (const i of b.lineIndexes) blockOf.set(i, b)

  // 每块的第一条"真台词行" → 之前的行都是画面描述 (剧本写法: 第N镜 → 画面描述 → 台词行)
  const firstDialogueByBlock = new Map<ScriptBlock, number>()
  if (names.size) {
    for (const b of blocks) {
      for (const i of b.lineIndexes) {
        const sp = splitSpeakerLine(lines[i].trim())
        if (isConfidentDialogue(lines[i].trim(), sp, names)) {
          firstDialogueByBlock.set(b, i)
          break
        }
      }
    }
  }

  // ★ 剧本标注了 (无台词) 的块 → 整块都是画面描述 (块里不该有任何台词)
  //   实测 (ep31 第 7 / 第 9 镜): 剧本写「(无台词)」→ 拆解出来的那镜 dialogue 必须为空
  const noDialogueBlocks = new Set<ScriptBlock>()
  if (names.size) {
    for (const b of blocks) {
      const marked = b.lineIndexes.some((i) => /[（(]?\s*无台词/.test(lines[i].trim()))
      if (marked && !firstDialogueByBlock.has(b)) noDialogueBlocks.add(b)
    }
  }

  const out: ScriptProvenanceLine[] = []
  lines.forEach((raw, i) => {
    const line = raw.trim()
    if (!line) return
    const sp = splitSpeakerLine(line)
    const block = blockOf.get(i) ?? null
    const shotNumber = block?.shotNumber ?? null
    const blockHasDialogue = block ? firstDialogueByBlock.has(block) : false
    const blockFirstDialogue = block ? firstDialogueByBlock.get(block) ?? -1 : -1

    let isDialogue = true
    let label = shotNumber !== null ? `第 ${shotNumber} 镜台词` : '剧本台词'
    if (block && noDialogueBlocks.has(block)) {
      // ★ 剧本标注 (无台词) → 这一块全是画面描述 (哪怕某行带冒号, 也不是台词行)
      isDialogue = false
      label = shotNumber !== null
        ? `第 ${shotNumber} 镜画面描述（剧本标注无台词）`
        : '剧本画面描述（剧本标注无台词）'
    } else if (!sp) {
      // ★ 整行都不是『角色：台词』形式 → 画面描述/旁白 (markdown 标题与表格行也在此列, 但它们太短, 不会被匹配上)
      isDialogue = false
      label = shotNumber !== null ? `第 ${shotNumber} 镜画面描述` : '剧本画面描述'
    } else if (sp && !names.has(stripSpace(sp.speaker)) && SHOT_DIRECTION_LABELS.has(stripSpace(sp.speaker))) {
      //   ★ 角色名单优先：万一真有个角色叫这类词，仍按台词算（只在"未知说话人"时才当机位提示）
      // ★ [piweb] msg-20261221-009: 机位/景别提示（`过肩：…` / `特写：…` / `字幕：…`）不是台词
      //   —— 台词行之后夹着的机位提示也要剔掉（之前只处理"第一条台词之前的描述"）
      isDialogue = false
      //   label 保持与"普通画面描述"完全一致 —— 下游按 label 匹配泄漏出处 (断言/报错文案), 不能加后缀
      label = shotNumber !== null ? `第 ${shotNumber} 镜画面描述` : '剧本画面描述'
    } else if (shotNumber !== null && blockHasDialogue && i < blockFirstDialogue) {
      // ★ 块里有真台词行, 而这行排在它前面 → 这行是画面描述 (例: '前景：门牌「42」…')
      isDialogue = false
      label = `第 ${shotNumber} 镜画面描述`
    } else if (shotNumber !== null && !blockHasDialogue && /[（(]?\s*无台词/.test(line)) {
      // ★ 剧本明确标了 (无台词) → 这一块没有台词, 其内容都是画面描述
      isDialogue = false
      label = `第 ${shotNumber} 镜画面描述（剧本标注无台词）`
    }

    out.push({
      lineIndex: i,
      raw: line,
      speaker: sp?.speaker ?? '',
      text: sp?.text ?? '',
      isDialogue,
      shotNumber,
      label,
      blockNoDialogue: block ? noDialogueBlocks.has(block) : false,
    })
  })
  return out
}

/**
 * ★ msg-20261202-009: 取剧本的【真台词行】—— 把画面描述段落剔掉。
 *
 * 【为什么需要】(实测 drama 28 / ep31《别数床》)
 *   剧本的画面描述段落常带中文冒号 (例: 第 13 镜的「前景：门牌「42」…」/ ep25 的「竖构图：陈守义站在…」) →
 *   平铺的 parseScriptDialogue 只看『冒号』→ 会把这些描述段落当成「角色：台词」行 →
 *   ① 它们被当成台词喂进 ctx.script_dialogue → 模型照抄 → 【画面描述混进 dialogue】(msg-20261202-008 的现象);
 *   ② 它们被算进【剧本台词总字数】→ 保留率/覆盖率永远不达标 (ep31 实测 keepRate 只有 49%)。
 *   ★ 本模块的块级判定 (第N镜 → 描述段落 → 台词行) 本来就能分清这两者 —— 这里直接复用, 不另立口径。
 *
 * 【口径】角色名单为空 → 一行都不滤 (宁可放过, 也不误伤) —— 与 isConfidentDialogue 同一把尺子。
 */
export function parseRealScriptDialogue(script: string, characterNames: string[]): ScriptLine[] {
  const all = parseScriptDialogue(script)
  const names = (characterNames || []).map((n) => stripSpace(n)).filter(Boolean)
  if (!names.length) return all
  const descRaws = new Set<string>()
  for (const l of buildScriptProvenance(script, names)) {
    if (!l.isDialogue) descRaws.add(l.raw)
  }
  return all.filter((line) => !descRaws.has(line.raw))
}

/** 两段文字是不是同一段 (短串是长串的子串, 且覆盖 ≥ MIN_PROVENANCE_COVERAGE) */
export function sameText(a: string, b: string): boolean {
  const x = stripSpace(a)
  const y = stripSpace(b)
  if (!x || !y) return false
  if (x === y) return true
  const short = x.length <= y.length ? x : y
  const long = x.length <= y.length ? y : x
  if (short.length < MIN_PROVENANCE_MATCH_CHARS) return false
  if (!long.includes(short)) return false
  return short.length / long.length >= MIN_PROVENANCE_COVERAGE
}

/**
 * ★ 宽松匹配: 一段包含另一段 (两段都要 ≥ MIN_PROVENANCE_MATCH_CHARS)。
 *   只给【剧本标注「(无台词)」的块】用 —— 那种块的画面描述一个字都不该进台词,
 *   模型抄了哪怕半句也要抓 (覆盖比例在这类块上不适用)。
 */
export function sameTextLoose(a: string, b: string): boolean {
  const x = stripSpace(a)
  const y = stripSpace(b)
  if (!x || !y) return false
  if (x.length < MIN_PROVENANCE_MATCH_CHARS || y.length < MIN_PROVENANCE_MATCH_CHARS) return false
  return x.includes(y) || y.includes(x)
}

/** 一段文字里有多少字 (去空白) —— 与 countDialogueChars 同一口径 */
export function countChars(s: string): number {
  return (s || '').replace(/\s/g, '').length
}

export interface DescriptionLeak {
  /** 拆解产物里的镜下标 */
  shotIndex: number
  /** 镜号 */
  shotNumber: number | null
  /** 拆解出的那一行原文 */
  got: string
  /** 这段描述的字数 (取【描述原文】与【拆解里那一行】里更长的那个) */
  chars: number
  /** ★ 整镜台词字数 (与时长闸门算 floor 同一份文本) */
  shotChars: number
  /** ★ 这镜的台词【整段】就是那段描述 (true) 还是【混进了】一段描述 (false) */
  wholeShot: boolean
  /** 出处标签 (例: '第 13 镜画面描述') */
  sourceLabel: string
  /** 出处镜号 */
  sourceShotNumber: number | null
}

/**
 * 找出『某镜的 dialogue 里混进了剧本画面描述』的情况。
 * @param minChars 只有描述字数超过这个阈值才报 —— 与时长闸门同一把尺子
 *                 (超过它才会触发时长闸门 → 才需要提前拦; 短描述不拦, 免得误伤既有样本)
 */
export function findDescriptionLeaks(input: {
  script: string
  characterNames: string[]
  shots: Array<{ index: number; shotNumber?: number; dialogue?: string | null }>
  minChars: number
}): DescriptionLeak[] {
  const names = (input.characterNames || []).map((n) => stripSpace(n)).filter(Boolean)
  // ★ 没有角色名单 → 认不出"画面描述" → 本单整个不生效 (宁可放过也不误伤)
  if (!names.length) return []
  const prov = buildScriptProvenance(input.script, names)
  const descriptions = prov.filter((l) => !l.isDialogue)
  if (!descriptions.length) return []

  const leaks: DescriptionLeak[] = []
  for (const shot of input.shots || []) {
    const lines = parseShotDialogue(shot as any)
    // ★ 整镜台词字数 (与时长闸门算 floor 用的是同一份 dialogue 文本)
    const shotChars = countChars(shot.dialogue || '')
    for (const line of lines) {
      const sp = splitSpeakerLine(line)
      const candidates = [line, sp?.text ?? ''].filter(Boolean)
      for (const desc of descriptions) {
        const descCandidates = [desc.raw, desc.text].filter(Boolean)
        const hit = candidates.some((c) => descCandidates.some((d) => (
          desc.blockNoDialogue ? sameTextLoose(c, d) : sameText(c, d)
        )))
        if (!hit) continue
        // ★ 什么时候要报:
        //   ① 剧本标注「(无台词)」的块 → 任何长度都算违规 (那种镜的 dialogue 必须是空的)
        //   ② 普通画面描述 → 只在【整镜台词字数够触发时长闸门】时报
        //      (与时长闸门同一把尺子: 不够触发闸门的描述一律放过 —— 既有成功样本里
        //       有一镜的 dialogue 就是 46 字的画面描述 (ep25 镜#1), 动它就回归了)
        const gotChars = countChars(line)
        if (gotChars < MIN_PROVENANCE_MATCH_CHARS) continue
        if (!desc.blockNoDialogue && shotChars <= input.minChars) continue
        const chars = Math.max(countChars(desc.raw), gotChars)
        leaks.push({
          shotIndex: shot.index,
          shotNumber: shot.shotNumber ?? null,
          got: line,
          chars,
          shotChars,
          wholeShot: chars >= shotChars * 0.9,
          sourceLabel: desc.label,
          sourceShotNumber: desc.shotNumber,
        })
        break
      }
    }
  }
  return leaks
}

/**
 * ★ 非台词的报错文案 (与【台词太长】的文案完全分开, 不共用模板):
 *   台词太长  →  [拆解] 有 N 个镜的台词装不进单镜上限 (15s), … (若剧本这一行本身太长 (>63 字), 需要改剧本…)
 *   非台词    →  [拆解] 有 N 个镜的台词不是剧本台词, 已终止: 镜#25: 第 13 镜画面描述 …
 */
export function formatDescriptionLeakError(leaks: DescriptionLeak[]): string {
  const detail = leaks
    .map((l) => {
      const head = `镜#${l.shotNumber ?? l.shotIndex + 1}`
      return l.wholeShot
        ? `${head}: 台词整段就是【${l.sourceLabel}】(${l.chars} 字) —— 那段文字在剧本里不是台词`
        : `${head}: 台词共 ${l.shotChars} 字, 其中【${l.sourceLabel}】(${l.chars} 字) 那段在剧本里不是台词`
    })
    .join('; ')
  return `[拆解] 有 ${leaks.length} 个镜的台词不是剧本台词, 已终止: ${detail}`
    + ' (台词必须逐字来自剧本的「角色：台词」行; 画面描述/旁白不能当台词 —— 这不是「台词太长」, 不用去改剧本的台词行)'
}
