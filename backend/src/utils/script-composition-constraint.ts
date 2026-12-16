/**
 * ★ msg-20261214-009 (AC9) —— 【剧本显式构图/出场约束句】的保留与正向化 (纯函数 · 零 import · 零 I/O)
 *
 * 【问题】(PM 单 msg-20261214-009 AC9 + 用户实机现象)
 *   ep42 镜30 (id=1476) 对应剧本第24镜原文明写「窗合上的一瞬，窗纸上落下一个人影，那张脸是翠色的，一口锯齿。
 *   屋里传出来的声音，还是那个美人的。★画面里没有人」——
 *   ★ 作者显式给出的构图约束（画面里没有人）被拆解丢掉了 ⇒ 生图把"窗纸上的鬼脸"当实体人物画出来
 *     ⇒ 首帧出现两个画皮女（巷中鬼形态实体 + 窗内人形态）。
 *   ★ 而且丢了两次: 重拆前/重拆后都丢 ⇒ 不是措辞偶发, 是【没有保约束的机制】。
 *
 * 【口径】(PM 2026-12-14/15 拍定 ⇒ AC3 白名单第③类)
 *   白名单第③类 = 剧本显式构图约束: 【允许保留, 但须正向化】。
 *   ⇒ 既不能因为"否定式缺席表述被禁"把它整条丢掉（AC9 的硬要求）, 也不能原样留着否定句喂给模型。
 *   ⇒ 正向化的形态: ★ 必须是【纯正向】句（QA msg-20261214-013 R1: 含否定 + 含"人/人物/figure"对扩散模型反向演绎）
 *     ⇒ 例: "画面中只有已描述的画面元素"。
 *
 * 【判定粒度】按【子句】(clause) 判, 和 009 的否定句白名单同一口径。
 */

/** ★ 剧本侧: 作者显式给出的构图/出场约束句（中文 + 英文） */
export const SCRIPT_COMPOSITION_CONSTRAINT_PATTERNS: RegExp[] = [
  // 中文: 画面里没有人 / 空无一人 / 没有任何人 / 没有一个人
  /(?:画面|镜头|画面中|画面里)[^。；;]{0,8}没有(?:任何)?(?:人|人物|人影|人影)/,
  /(?:空无一人|没有任何人|没有一个人|没有人出现在画面里|没有人出现在画面)/,
  /(?:屋里|房中|屋内|窗内)?[^。；;]{0,6}无人(?:在画面|出现|在场|露面)/,
  // 中文: 画面里只有她一个人 / 只出现一个人
  /(?:画面|镜头)[^。；;]{0,10}(?:只|仅有)[^。；;]{0,8}(?:一|1)(?:个)?人/,
  /(?:只(?:出现|剩下|剩有)(?:了)?(?:一|1)(?:个)?人)/,
  // 中文: 没有别的动静
  /没有别的(?:动静|声音|响动)/,
  // 英文
  /with no one present/i,
  /only (?:one|single) (?:person|figure|character)/i,
  /no other (?:movement|motion|figure)/i,
]

/** ★ 产出侧: 描述/提示词里【保留住了】构图约束的形态（含正向化后的形态） */
export const PRESERVED_COMPOSITION_CONSTRAINT_PATTERNS: RegExp[] = [
  // 否定形态（保留但未正向化 ⇒ 代码层会正向化, 这里只判"在不在"）
  /(?:画面|镜头|画面中|画面里)[^。；;]{0,8}没有(?:任何)?(?:人|人物|人影)/,
  /(?:空无一人|没有任何人|没有一个人|没有人出现在画面里)/,
  /(?:只(?:出现|剩下|剩有)(?:了)?(?:一|1)(?:个)?人)/,
  /没有别的(?:动静|声音|响动)/,
  /with no one present/i,
  // ★ 正向化形态（"画面中只有X" 这类 —— 白名单第③类的合法形态; ★ 纯正向, 不带"不出现XX人物"）
  /(?:画面|镜头)[^。；;]{0,10}(?:只|仅有)[^。；;]{0,12}(?:一|1)(?:个|位)?(?:人|人物|人影|身影|角色)/,
  /不出现第[二两]个人?物?/,
  /只有[^。；;]{0,10}(?:一位|一个|一名)?(?:人|人物|人影|身影)/,
  /(?:画面|镜头)[^。；;]{0,10}只有[^。；;]{0,14}(?:人影|身影|轮廓|剪影)/,
  /(?:屋里|房中|屋内|窗内)[^。；;]{0,10}只有[^。；;]{0,10}声音/,
  /with only the already described/i,
]

export type CompositionConstraintKind = 'no_person' | 'only_one_person' | 'no_other_motion' | 'other'

export interface CompositionConstraint {
  kind: CompositionConstraintKind
  /** 命中的原文片段 */
  text: string
}

/** 按【子句】切分（中英标点都切） */
export function splitClauses(text: string | null | undefined): string[] {
  return String(text || '')
    .split(/[.。;；!?！？\n]+|(?:\s*[,，]\s*)/)
    .map(s => s.trim())
    .filter(Boolean)
}

function kindOf(clause: string): CompositionConstraintKind {
  if (/(?:只(?:出现|剩下|剩有)(?:了)?(?:一|1)(?:个)?人)|(?:只|仅有)[^。；;]{0,8}(?:一|1)(?:个)?人|only (?:one|single) (?:person|figure|character)/i.test(clause)) {
    return 'only_one_person'
  }
  if (/没有别的(?:动静|声音|响动)|no other (?:movement|motion|figure)/i.test(clause)) return 'no_other_motion'
  if (/(?:画面|镜头)[^。；;]{0,8}没有(?:任何)?(?:人|人物|人影)|(?:空无一人|没有任何人|没有一个人|没有人出现在画面里)|无人(?:在画面|出现|在场|露面)|with no one present/i.test(clause)) {
    return 'no_person'
  }
  return 'other'
}

/** ★ 从剧本原文里抽出作者显式给出的构图/出场约束句 */
export function extractScriptCompositionConstraints(script: string | null | undefined): CompositionConstraint[] {
  const out: CompositionConstraint[] = []
  for (const clause of splitClauses(script)) {
    for (const re of SCRIPT_COMPOSITION_CONSTRAINT_PATTERNS) {
      const m = clause.match(re)
      if (m) {
        out.push({ kind: kindOf(clause), text: m[0] })
        break
      }
    }
  }
  return out
}

/** ★ 该文本里是否【保留住了】构图约束（否定形态或正向化形态都算） */
export function hasCompositionConstraint(text: string | null | undefined): boolean {
  const s = String(text || '')
  if (!s.trim()) return false
  return PRESERVED_COMPOSITION_CONSTRAINT_PATTERNS.some(re => re.test(s))
}

export interface CompositionConstraintCheck {
  /** 剧本里的约束条数 */
  scriptCount: number
  /** 产出描述里保留住的条数 */
  keptCount: number
  /** 剧本里有、产出里没保留住的约束 */
  missing: CompositionConstraint[]
  /** 剧本里的约束原文（供告警/回喂用） */
  scriptConstraints: CompositionConstraint[]
}

/**
 * ★ 核对【剧本里的显式构图约束】有没有在拆解产物里活下来（AC9 的机械判定）。
 *   ★ 按【条数】比（剧本约束数 vs 产出里保留的约束数）——
 *     拆解可能把一镜拆成两镜 / 把两镜并成一镜, 按句对齐不可靠 ⇒ 条数口径最稳。
 */
export function checkCompositionConstraintsPreserved(opts: {
  script?: string | null | undefined
  descriptions?: string | null | undefined
}): CompositionConstraintCheck {
  const scriptConstraints = extractScriptCompositionConstraints(opts.script)
  const kept = extractPreservedConstraints(opts.descriptions)
  // ★ 产出侧认不出类别时按 'other' 记（正向形态很难归类）⇒ 认不出的也算【保留住了】
  const missing = scriptConstraints.filter(c => c.kind !== 'other' && !kept.some(k => k.kind === c.kind || k.kind === 'other'))
  return {
    scriptCount: scriptConstraints.length,
    keptCount: kept.length,
    missing,
    scriptConstraints,
  }
}

/** 产出里保留住的构图约束（逐条） */
export function extractPreservedConstraints(text: string | null | undefined): CompositionConstraint[] {
  const out: CompositionConstraint[] = []
  for (const clause of splitClauses(text)) {
    for (const re of PRESERVED_COMPOSITION_CONSTRAINT_PATTERNS) {
      const m = clause.match(re)
      if (m) {
        out.push({ kind: kindOf(clause), text: m[0] })
        break
      }
    }
  }
  return out
}

/** ★ 注入拆解提示词的规则（中英各一份） */
export const COMPOSITION_RULES_ZH = `★ msg-20261214-009 (AC9)【剧本显式构图约束必须保留并正向化】
  · 剧本原文里作者显式给出的【构图/出场约束句】(画面里没有人 / 画面中只有她一个人 / 没有别的动静 / 只出现一个人 / 屋里只有声音传出 等) 在拆解后【必须保留】, 并改写为【纯正向可执行】的画面表述 (例: 剧本"画面里没有人" ⇒ 写"画面中只有已描述的画面元素")。★ 不要补"不出现XX人物"这类否定句（对扩散模型反向演绎）。
  · ★ 这类句【允许保留但须正向化】(白名单第③类) —— 不要因为"否定式缺席表述被禁"把它整条丢掉; ★ 改写成【纯正向】的画面表述 (先写画面里【有什么】), 不要补"不出现XX人物"这类否定句 (对扩散模型反向演绎)。
  · ★ 若剧本写明某人只有声音、其形象不入画 ⇒ 该镜画面里就不该有她的实体 (她的声音可以画外写, 画面里不出现她)。`

export const COMPOSITION_RULES_EN = `★ msg-20261214-009 (AC9) [script composition constraints must survive, in positive form]
  · When the script itself states a composition/cast constraint (nobody in frame / only her alone / no other movement / a single figure / the voice comes from inside the room), that constraint MUST survive the breakdown, rewritten as a PURELY POSITIVE, executable picture statement (e.g. script "nobody is in the frame" ⇒ write "only the elements already described are visible"). ★ Do NOT add a bounded negation such as "no second figure appears" — a sentence that negates a person is a reverse-deduction risk for diffusion models.
  · ★ Such statements are allowed to remain (whitelist category 3) but must be positive: state what IS in frame first, then add a bounded negation (no second figure).
  · ★ If the script says a character is only a voice with no physical presence, that character must NOT be drawn in this shot (the voice may still be off-screen).`
