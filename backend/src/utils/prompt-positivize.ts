/**
 * ★ msg-20261214-005 —— 视频提示词的【缺席式否定】正向化 (纯函数 · 零 I/O · 零 DB · 零网络)
 *
 * 【问题】(ep42 全集 32/32 镜命中)
 *   拆解产出的 video_prompt 普遍用【否定句】表达"画面里不存在某元素":
 *   "No character subject appears in this shot" / "with no one present" / "nothing enters" /
 *   "no identifiable figure forms" / "no footprint is impressed" / 中文"空无一人"
 *   ⇒ 视频模型会【反向演绎】出被否定的元素（实机: 镜4 用户删掉"始终没有回头"后不再转头 ⇒ 否定句确实会被演绎）。
 *
 * 【两层修法】
 *   ① 提示词层 (主): POSITIVIZE_PROMPT_RULES 注入拆解提示词 ⇒ 让 LLM 只写存在的元素。
 *   ② 代码层 (兜底, 可机械判定): positivizeVideoText() 把【能安全删掉的否定小句】删掉（删后句子仍完整）;
 *      删不掉的（如画外声角色的灯具入画、整句的将来动作）交由提示词层修 —— 强删会让句子残缺。
 *
 * 【例外】(AC1): 约束【镜头自身】的否定可以保留（"no abrupt camera motion" / "without changing position" /
 *   "no camera cut" / "without interruption"），但必须同时给出等价正向表述（如 camera holds a fixed position）。
 *   ⇒ 下面的【缺席式否定】模式不会命中这些（镜头主体不在元素清单里），正向等义表述的要求写在提示词规则里。
 */

/** AC1: 否定式『某元素不存在』的模式（中英）—— 命中即算违规 */
export const ABSENCE_NEGATION_PATTERNS: RegExp[] = [
  // "No person/figure/character/face/hand/limb/silhouette/artist/body ... is/are present|visible|shown"
  /\bno\s+(?:person|people|figure|character|face|hand|limb|silhouette|artist|body|one)\b[^.;!?]{0,50}?\b(?:is|are)\b[^.;!?]{0,20}?\b(?:present|visible|shown)\b/i,
  // "No character subject appears" / "No face ... enters" / "no identifiable figure forms"
  /\bno\s+(?:identifiable\s+|recognizable\s+|visible\s+|recognisable\s+)?(?:person|people|figure|character|face|hand|limb|silhouette|artist|body|one)\b[^.;!?]{0,40}?\b(?:appears?|enters?|forms?)\b/i,
  // "with no one present" / "no face visible"（无 is/are 的简写形态）
  /\bno\s+(?:person|people|figure|character|face|hand|limb|silhouette|artist|body|one)\s+(?:is\s+|are\s+)?(?:present|visible|shown)\b/i,
  /\bnothing\s+enters\b/i,
  /\bno\s+footprints?\s+(?:is|are)\s+impressed\b/i,
  /\bno\s+objects?\s+moves\b/i,
  // 中文: 空无一人 / 没有任何人 / 没有人物出现 …
  /(?:空无一人|没有任何人|没有一个人|没有人出现在|没有人出现|没有人物出现在|没有人物出现|画面中没有人|无人在场)/,
]

/** AC4: 静态镜/空镜里的【将来动作】表述（为后续人物预留空间之类） */
export const FUTURE_ACTION_PATTERNS: RegExp[] = [
  /establish(?:ing|es)?\s+the\s+(?:exact\s+)?(?:space|area|room|entrance)\s+for\s+[^.;!?]{0,40}?(?:next|following|later|upcoming)/i,
  /allowing\s+[^.;!?]{0,50}?\s+to\s+unfold/i,
  /reserve(?:s|d|ing)?\s+(?:the\s+)?(?:space|area|room|entrance)\s+for\s+[^.;!?]{0,40}?(?:next|later|future)/i,
  /(?:为|给)[^。；！？]{0,20}?(?:后续|接下来|下一位|后面)[^。；！？]{0,20}?(?:人物|角色|入场)[^。；！？]{0,10}?(?:预留|留出|腾出|准备好)/,
]

/**
 * ★ msg-20261214-005 (PM 追加证据): 【叙事意图】模式族 —— 拆解层在过渡镜的 description 里
 *   【有意生成】的"谁将入画 / 为其预留空间"式表述（ep42 7 镜的稳定模式, 不是偶发措辞）。
 *   ★ 用户已拍板: 叙事意图写进 intent_function/dramatic_function 等【叙事字段】, 不进画面提示词;
 *     空镜本身保留（不删镜、不改节奏）。
 */
export const NARRATIVE_INTENT_PATTERNS: RegExp[] = [
  /尚未入画/,                                   // "王生尚未入画"
  /画面先?无人物/,                               // "画面先无人物"
  /(?:为其|为其后|给其)[^。；！？]{0,30}?(?:预留|留出|腾出|准备)[^。；！？]{0,12}?空间/,   // "为其随后从墙后探出预留空间"
  /保留[^。；！？]{0,16}?(?:供|给)其[^。；！？]{0,28}?空间/,                                // "保留供其随后贴墙等候的空间"
  /保留[^。；！？]{0,28}?所需的?空间/,                                                  // "保留人皮落向头顶前所需的空间"
  /交代[^。；！？]{0,20}?即将[^。；！？]{0,24}?(?:的位置|空间|走位)/,                      // "交代她即将站回的位置"
]

/** AC1 例外: 约束【镜头自身】的否定（保留，但须同时给正向等义表述） */
export const CAMERA_NEGATION_EXCEPTIONS: RegExp[] = [
  /no abrupt camera motion/i,
  /without changing position/i,
  /no camera cut/i,
  /without interruption/i,
]

/** 可安全删掉的否定小句（删掉后句子仍完整）—— 中文 + 英文 */
const DROPPABLE_CLAUSES: Array<{ re: RegExp; label: string }> = [
  // ★ AC2: 空镜的 subject_definitions 否定式人物存在描述（整句在前, 后面是完整的正向句）
  { re: /^\s*No character subject appears in this shot[.;]?\s*/i, label: 'No character subject appears in this shot' },
  { re: /^\s*No character subject is present[.;]?\s*/i, label: 'No character subject is present' },
  // ★ AC1: 句尾的 "…, with no one present" 之类
  // ★ msg-20261214-009 (AC9): 上面两类【剧本显式构图约束】(with no one present / with no figures present)
  //   ⇒ 【不许删掉】(删掉 = 约束丢失 ⇒ 生图会把被约束的元素画出来) ⇒ 改走下面的 COMPOSITION_CONSTRAINT_REWRITES 正向化保留。
  { re: /,?\s*with no footprints? (?:is|are) impressed\b/i, label: 'with no footprints impressed' },
  { re: /,?\s*with no objects? moves\b/i, label: 'with no object moves' },
  { re: /,?\s*with nothing enters\b/i, label: 'with nothing enters' },
  { re: /,?\s*with no (?:face|hand|limb) (?:is|are) (?:present|visible|shown)\b/i, label: 'with no <body part> present' },
]

/**
 * ★ msg-20261214-009 (AC9)【剧本显式构图/出场约束句】—— 允许保留但须正向化（AC3 白名单第③类）。
 *
 * 【为什么不能删】(PM 单 AC9 + 用户实机现象)
 *   ep42 镜30 (id=1476) 的剧本原文明写「画面里没有人」⇒ 拆解两次都把这条约束丢了
 *   ⇒ 生图把"窗纸上的鬼脸"当实体人物画出来 ⇒ 首帧出现两个画皮女。
 *   ★ 删掉 = 约束丢失 ⇒ 这类句【不许删】, 但也不能原样留着否定句喂给模型（模型会反向演绎）⇒ 正向化后保留。
 *
 * 【正向化的形态】先写画面里【有什么】, 再补有界否定（"不出现第二个人物"）——
 *   这正是 PM 给的正例: 剧本「画面里没有人」⇒「画面中只有窗内的人影, 不出现第二个人物」。
 */
export const COMPOSITION_CONSTRAINT_REWRITES: Array<{ re: RegExp; to: string; label: string }> = [
  // 中文: 画面里没有人 / 画面中没有人 / 没有人出现在画面里
  { re: /[，,；;]?\s*(?:画面|镜头|画面中|画面里)[^。；;]{0,6}没有(?:任何)?(?:人|人物|人影)(?=[。；;]|$)/g,
    to: '，画面中只有已描述的画面元素，不出现人物实体', label: '画面中没有人' },
  { re: /[，,；;]?\s*(?:空无一人|没有任何人|没有一个人)/g,
    to: '，画面中只有已描述的画面元素，不出现人物实体', label: '空无一人' },
  // 中文: 没有别的动静
  { re: /[，,；;]?\s*没有别的(?:动静|声音|响动)/g,
    to: '，画面中只有已描述的画面元素，其余部分保持静止', label: '没有别的动静' },
  // 中文: 只出现一个人 / 只有她一个人
  { re: /[，,；;]?\s*(?:只(?:出现|剩下|剩有)(?:了)?(?:一|1)(?:个)?人|只有[^。；;]{0,6}(?:一|1)(?:个)?人)/g,
    to: '，画面中只有已描述的这一位人物，不出现第二个人物', label: '只出现一个人' },
  // 英文: with no one present / with no figures present
  { re: /,?\s*with no one present\b/gi,
    to: ', with only the already described elements and no physical figure in frame', label: 'with no one present' },
  { re: /,?\s*with no (?:identifiable\s+)?(?:figures?|persons?|characters?|people|silhouette|body)\s+(?:is|are)\s+(?:present|visible|shown|form\w*)\b/gi,
    to: ', with only the already described elements and no physical figure in frame', label: 'with no figures present' },
]

export interface PositivizeResult {
  /** 处理后的文本 */
  text: string
  /** 实际删掉的否定小句标签 */
  removed: string[]
  /** ★ msg-20261214-009 (AC9): 被【正向化后保留】的构图约束标签（不是删掉 ⇒ 约束不丢） */
  positivized: string[]
}

/**
 * ★ 把【能安全删掉的】否定小句删掉（删后句子仍完整 ⇒ 不会产出残句）。
 *   ★ 删不掉的（画外声角色的道具入画、整句的将来动作…）不硬删 —— 交提示词层修（规则见 POSITIVIZE_PROMPT_RULES）。
 */
export function positivizeVideoText(text: string | null | undefined): PositivizeResult {
  let out = String(text || '')
  const removed: string[] = []
  const positivized: string[] = []
  // ★ msg-20261214-009 (AC9): 剧本显式构图约束 ⇒ 正向化后【保留】（先做, 别被后面的删句规则吃掉）
  for (const c of COMPOSITION_CONSTRAINT_REWRITES) {
    if (c.re.test(out)) {
      out = out.replace(c.re, c.to)
      positivized.push(c.label)
    }
  }
  for (const c of DROPPABLE_CLAUSES) {
    if (c.re.test(out)) {
      out = out.replace(c.re, '')
      removed.push(c.label)
    }
  }
  return { text: out.trim(), removed, positivized }
}

/** AC1/AC4: 扫出文本里的违规（缺席式否定 / 将来动作） */
export function scanAbsenceNegations(text: string | null | undefined): string[] {
  const s = String(text || '')
  const hits: string[] = []
  for (const re of ABSENCE_NEGATION_PATTERNS) {
    const m = s.match(re)
    if (m) hits.push(m[0])
  }
  for (const re of FUTURE_ACTION_PATTERNS) {
    const m = s.match(re)
    if (m) hits.push(m[0])
  }
  return hits
}

/** ★ msg-20261214-005 (PM 追加证据): 扫出【叙事意图】表述（该进 intent_function, 不该在画面提示词里） */
export function scanNarrativeIntent(text: string | null | undefined): string[] {
  const s = String(text || '')
  const hits: string[] = []
  for (const re of NARRATIVE_INTENT_PATTERNS) {
    const m = s.match(re)
    if (m) hits.push(m[0])
  }
  return hits
}

/** AC3: 画外声角色的【灯具/光源/手持道具】不得作为画面元素入画 */
export function voiceOnlyPropPatterns(voiceOnlyNames: Array<string | null | undefined>): RegExp[] {
  const props = '(?:lantern|lamp|light|torch|candle|fan|stick|blade|umbrella|lanterns|lights|灯|灯笼|提灯|光源|火把|折扇|扇子|道具)'
  const out: RegExp[] = []
  for (const raw of voiceOnlyNames || []) {
    const name = String(raw || '').trim()
    if (!name) continue
    const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    out.push(new RegExp(`(?:${esc}'s|${esc}的)[^.;!?]{0,24}?${props}`, 'i'))
  }
  return out
}

/** AC3: 扫出【画外声角色的道具】是否被写进了画面描述 */
export function scanVoiceOnlyProps(text: string | null | undefined, voiceOnlyNames: Array<string | null | undefined>): string[] {
  const s = String(text || '')
  const hits: string[] = []
  for (const re of voiceOnlyPropPatterns(voiceOnlyNames)) {
    const m = s.match(re)
    if (m) hits.push(m[0])
  }
  return hits
}

/**
 * ★ 注入拆解提示词的【正向化规则】（主修法）—— 让 LLM 直接只写存在的元素。
 *   ★ 中英各一份：H3 模板的 step2 走英文段, general 模板走中文段。
 */
export const POSITIVIZE_PROMPT_RULES_ZH = `★ msg-20261214-005【画面描述只写"存在的元素", 不写"不存在"的否定句】
  · 禁止用否定句描述画面里没有某人/某物: ✗"空无一人" "没有任何人" "没有人出现" "画面中没有人" ⇒ 改成只写存在元素的正向句
    ✓"画面里只有阴影、湿石板与砖墙" "整条巷子只有摇曳的灯影"
  · 禁止: ✗"nothing enters" "no figure forms" "no footprint is impressed" "no object moves" ⇒ 同样改成正向描述
  · 例外: 约束【镜头自身】的否定可以留, 但必须同时给等价正向表述: ✗"no abrupt camera motion" ⇒ ✓"镜头始终保持固定机位"
  · 空镜的 subject_definitions 只描述环境元素, 不写"没有角色出现": ✓"the opening frame defines an empty shadowed section of the old-city alley."
  · 画外声角色(只有声音/画外出现)的【灯具、光源、手持道具】不得写进详细描述(它们不入画); 它的声音可以写在 overall_soundscape 并标明画外
  · 静态镜/空镜不要写"为后续人物预留的入口或空间"式将来动作: ✗"establishing the exact space for the woman's next movement" "allowing the covering process to unfold"
  · ★【叙事意图】("谁将入画" "为其随后…预留空间" "交代她即将…的位置")写进 intent_function(叙事字段, 落库即 dramatic_function), 不要写进 description/detailed_description/video_prompt;
    画面描述只写画面里已经存在的东西。★ 空镜本身要保留(不删镜、不改节奏)。`

export const POSITIVIZE_PROMPT_RULES_EN = `★ msg-20261214-005 [describe ONLY what is present; never write absence-negations]
  · Never state that a person/object is absent: X "No character subject appears in this shot." X "with no one present." X "nothing enters." X "no figure forms."
    => write the positive equivalent instead: O "the frame contains only shadows, wet flagstones and brick walls." O "the alley holds on an empty stretch of wet stone."
  · Exception: negations that constrain the CAMERA may stay, but must carry a positive equivalent: X "no abrupt camera motion" => O "the camera holds a fixed position"
  · For an empty shot, subject_definitions describes the environment only: O "the opening frame defines an empty shadowed section of the old-city alley."
  · A voice-only character (heard off-screen) must NOT bring their lantern/lamp/light/prop into the picture; their sound may still appear in overall_soundscape, marked as off-screen
  · Static/empty shots must not describe future business: X "establishing the exact space for the woman's next movement" X "allowing the covering process to unfold"
  · Narrative intent (who will enter, space reserved for them) goes into intent_function (narrative field, stored as dramatic_function), NOT into description/detailed_description/video_prompt;
    the description states only what is already in frame. Keep the empty shot itself (do not delete shots or change pacing).`
