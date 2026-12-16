/**
 * ★ msg-20261214-009 —— 视频提示词的【否定句白名单】判定 (纯函数 · 零 import · 零 I/O · 零 DB)
 *
 * 【问题】(ep42 整集重拆后实测: 30 镜里仍有 11 条白名单外的否定句 + 4 镜把画外声角色的灯写成画面光源)
 *   "Subject 1 does not react: …" / "Her old shoes contact the pavement without raising dust…" /
 *   "The shoe carries no visible soil or damp grit." / "It presses down with almost no disturbance…" /
 *   "the neighboring stone seams retain their original contours…"
 *   ⇒ 视频模型会照着否定句【反向演绎】出被否定的动作/现象。
 *
 * 【白名单】(PM 2026-12-14 拍定) 允许保留的否定【只有两类】:
 *   ① 运镜稳定性类: camera does not pan / never cuts / remains still / without changing position / without interrupting…
 *   ② 画外声角色声明类: voice-only subject … no physical presence / no visible reaction from inside…
 *   其余（否定人物存在/行为/反应、否定物理现象如不扬灰/不沾灰）⇒ 一律改正向状态描述。
 *   ★ "已确立信息保持不变"类是否保留 —— 本单不含（PM 另行拍板）。
 *
 * 【画外声角色的灯】(AC4): 灯具可以作为【场景光源】存在, 但不得把光源绑定到画外声角色身上
 *   (更灯 / 更夫的灯 / watchman 提灯) ⇒ 改写为无角色归属的表述（巷口一盏旧灯 / 远处一盏灯）;
 *   该角色的【声音】仍可写, 并标明自画外传来。
 *
 * 【判定粒度】★ 按【子句】(clause) 判, 不按整句 —— 否则 "The camera remains still, and her shoes
 *   touch the ground without raising dust." 这种【白名单子句 + 白名单外子句同现】的句子会被整句豁免 ⇒ 漏检。
 *   子句 = 句号/分号/换行/逗号 切分出来的片段。
 */

/** 白名单①: 运镜稳定性类否定 */
export const WHITELIST_CAMERA_NEGATION: RegExp[] = [
  /the\s+camera\s+(?:does\s+not|doesn't|never|remains\s+still|stays|holds|keeps)\b[^,;]{0,80}/i,
  /without\s+(?:changing\s+position|interrupting\s+the\s+action|cutting|shifting|moving)\b/i,
  /no\s+camera\s+(?:move|motion|cut|reframe)\b/i,
]

/** 白名单②: 画外声角色声明类否定 */
export const WHITELIST_VOICE_ONLY_NEGATION: RegExp[] = [
  /voice[-\s]?only\s+subject\b[^,;]{0,120}\bno\s+physical\s+presence\b/i,
  /\bno\s+visible\s+reaction\s+from\s+(?:inside|within|off[-\s]?screen)\b/i,
]

/** 白名单外: 禁止的否定（否定人物存在/行为/反应 + 否定物理现象） */
export const DISALLOWED_NEGATION: RegExp[] = [
  // ── 否定人物反应 / 行为 ──
  /\b(?:does|do|did)\s+not\s+react\b/i,
  /\b(?:does|do|did)\s+not\s+(?:turn|move|step|leave|shift|flinch|blink|speak|talk|reach|lift)\b/i,
  /\bwithout\s+(?:him|her|them|it)\s+\w+ing\b/i,
  /\bremains?\s+motionless\b/i,
  /一动不动/,
  /没有反应/,
  /毫无(?:扰动|反应)/,
  /没有走开/,
  // ── ★ msg-20261214-009 (R1, QA 遗留观察项②): 英文 never + 人物行为动词 ──
  //   ★ 病句实例: "She never looks back."（本剧镜4 的真实病句）—— 属【否定人物行为】⇒ 必须判出来。
  //   ★ 只收【人物行为动词】; 运镜类（never cuts / never pans）由白名单①豁免, 不进这张表。
  /\bnever\s+(?:look|turn|move|step|leave|react|flinch|blink|smile|laugh|cry|speak|talk|raise|reach|lower|open|close|glance|stir)\w*\b/i,
  // ── 否定物理现象 ──
  /\bno\s+visible\s+(?:soil|dust|grit|reaction|movement|footprint|trace|depression)\b/i,
  /\bcarries\s+no\s+/i,
  /\bnothing\s+(?:moves|changes|shifts|disturbs)\b/i,
  /\bwithout\s+raising\s+(?:visible\s+)?(?:dust|mist|water|smoke)\b/i,
  /\balmost\s+no\s+(?:disturbance|movement|sound)\b/i,
  /\bwithout\s+leaving\s+(?:depressions?|tracks?|marks?|prints?|footprints?)\b/i,
  /\bretains?\s+their\s+original\s+contours?\b/i,
  // ★ msg-20261214-009 (R2, QA 遗留观察项②): "保持原样" 的其它说法（keep/keeps/keeping/maintains/holds … original outline）
  //   ★ 必须带 original（运镜的 "holds its fixed position" 不带 original ⇒ 不误伤）。
  /\b(?:keep|keeps|keeping|kept|maintain|maintains|maintaining|preserve|preserves|preserving|hold|holds|holding)\s+(?:its|their|the|his|her)\s+original\s+(?:outline|outlines|contour|contours|shape|shapes|profile|profiles|form|forms)\b/i,
  // ── 中文源同类（中文是源, 英文是译文 ⇒ 中文也必须治）──
  /不扬(?:起)?(?:灰|尘)/,
  /没有扬起(?:灰|尘)/,
  /不沾(?:灰|土|泥|污)/,
  /不留下?(?:凹痕|脚印|痕迹)/,
  /保持原本的?轮廓/,
]

/** 灯具词（灯具本身可以是场景光源） */
export const LAMP_WORDS: RegExp[] = [
  /更灯/,            // ★ 更夫的那盏灯（角色归属的写法）
  /更夫[^。；;，,]{0,8}灯/,
  /watchman[^.;]{0,20}lantern/i,
  // ★ msg-20261214-009 (R3, QA 遗留观察项②): watchman + light/lamp/torch（没有 lantern 也要判）
  //   ⇒ 把光源绑定到画外声角色身上 ⇒ 同一样本用别的灯词写也跑不掉。
  /watchman[^.;]{0,24}\b(?:lantern|lamp|torch|light)\b/i,
  /lantern|油灯|提灯|灯笼/,
]

/** 画外声角色名（与灯具词出现在【同一子句】⇒ 光源被绑到了画外声角色身上） */
export const VOICE_ONLY_ROLE_PATTERN = /更夫|watchman|更灯/i

export interface NegationHit {
  clause: string
  pattern: string
}

/**
 * ★ 按【子句】切分（句号/分号/问号/叹号/换行/逗号 都切）——
 *   切得比句子细 ⇒ 白名单子句豁免时不会连带豁免同句里的白名单外否定。
 */
export function splitClauses(text: string | null | undefined): string[] {
  return String(text || '')
    .split(/[.。;；!?！？\n]+|(?:\s*[,，]\s*)/)
    .map(s => s.trim())
    .filter(Boolean)
}

/** 该子句是否命中白名单（命中即豁免） */
export function isWhitelistedNegation(clause: string): boolean {
  return [...WHITELIST_CAMERA_NEGATION, ...WHITELIST_VOICE_ONLY_NEGATION].some(re => re.test(clause))
}

/**
 * ★ 扫出【白名单外】的否定子句（AC1/AC2 的机械判定）。
 */
export function scanDisallowedNegations(text: string | null | undefined): NegationHit[] {
  const hits: NegationHit[] = []
  for (const clause of splitClauses(text)) {
    if (isWhitelistedNegation(clause)) continue
    for (const re of DISALLOWED_NEGATION) {
      const m = clause.match(re)
      if (m) { hits.push({ clause, pattern: m[0] }); break }
    }
  }
  return hits
}

/**
 * ★ 画外声角色的灯被写成画面光源（AC4）—— 角色名与灯具词出现在【同一子句】即命中。
 *   ★ 该角色的【声音】可以写（"更夫的梆子声自画外传来" 不含灯具词 ⇒ 不命中）。
 */
export function scanVoiceOnlyLampAttribution(text: string | null | undefined): NegationHit[] {
  const hits: NegationHit[] = []
  for (const clause of splitClauses(text)) {
    if (!VOICE_ONLY_ROLE_PATTERN.test(clause)) continue
    for (const re of LAMP_WORDS) {
      const m = clause.match(re)
      if (m) { hits.push({ clause, pattern: m[0] }); break }
    }
  }
  return hits
}

/**
 * ★ msg-20261214-014 (AC4): 按本镜【character_ids】推导【正向 presence 句】。
 *
 * 【为什么要正向】(PM 口径说明)
 *   『画面里没人』含"人"字 ⇒ 直接塞进提示词对扩散模型反向失效 ⇒ 必须转成正向的"画面中唯一人物是…"。
 *   ⇒ 本函数只产出**正向**表述（写明画面里有谁 / 只有什么），不产任何"没有人"式的否定句。
 *   ★ character_ids 为空 ⇒ 画面里没有角色 ⇒ 表述为"只有场景与光影"（同样不出现"人物"二字）。
 */
export function buildPresenceSentence(opts: {
  characterIds?: number[] | null | undefined
  characterNames?: string[] | null | undefined
}): string {
  const ids = (opts.characterIds || []).map(n => Number(n)).filter(n => Number.isFinite(n))
  const names = (opts.characterNames || []).map(n => String(n || '').trim()).filter(Boolean)
  // ★ character_ids 是【在场角色】的单一事实源 ⇒ ids 为空 ⇒ 画面里没有角色 ⇒ 不用 names
  const use = ids.length > 0 ? names : []
  if (!use.length) return '画面中只有场景与光影。'
  if (use.length === 1) return `画面中唯一的人物是${use[0]}。`
  return `画面中的人物只有${use.join('、')}。`
}

/**
 * ★ msg-20261214-014 (AC1): 【否定句的代码兜底】—— 仿 ensureBackFacingConstraint 的范本。
 *
 * 【规则】(PM AC1)
 *   · 命中白名单外否定句 ⇒ 由【代码】追加一句【正向 presence 句】;
 *   · ★ 不改写 LLM 原文（原文保留在原位）;
 *   · ★ 不把否定句"翻到末尾"（那对扩散模型无效 —— 含"人"字的否定句仍会被反向演绎）。
 *
 * 【档位】软档（措辞类）: 兜底 + 告警放行 ⇒ 不为一句话卡住整集拆解（PM AC3）。
 */
export function ensureNoDisallowedNegation(
  text: string | null | undefined,
  presenceSentence: string,
): { text: string; applied: boolean; hits: NegationHit[] } {
  const s = String(text || '')
  const hits = scanDisallowedNegations(s)
  if (!hits.length) return { text: s, applied: false, hits }
  const p = String(presenceSentence || '').trim()
  if (!p || s.includes(p)) return { text: s, applied: false, hits }
  if (!s.trim()) return { text: p, applied: true, hits }
  return { text: `${s.trimEnd()}\n${p}`, applied: true, hits }
}

/**
 * ★ msg-20261214-014 (AC2): 【画外声角色的灯 ⇒ 改写成无角色归属的灯】。
 *
 * 【规则】(PM AC2)
 *   命中"画外声角色 + 灯/光源" ⇒ 把灯的归属去掉（更灯/更夫的灯/watchman's lantern ⇒ 巷口一盏旧灯 / an old lamp）;
 *   ★ 该角色的【声音】仍可留在画外声景里（只改灯, 不改声音）。
 *   【档位】软档: 兜底 + 告警放行（PM AC3）。
 */
export function ensureOwnerlessLamp(
  text: string | null | undefined,
): { text: string; applied: boolean; rewrites: Array<{ from: string; to: string }> } {
  let s = String(text || '')
  const rewrites: Array<{ from: string; to: string }> = []
  const RULES: Array<{ re: RegExp; to: string }> = [
    { re: /更夫的灯/g, to: '巷口一盏旧灯' },
    { re: /更夫[^。；;，,]{0,4}?(?:灯笼|油灯|提灯|灯)/g, to: '巷口一盏旧灯' },
    { re: /更灯/g, to: '巷口一盏旧灯' },
    { re: /the\s+watchman'?s?\s+(?:lantern|lamp|torch|light)/gi, to: 'an old lamp' },
    { re: /watchman[^.;]{0,12}?(?:lantern|lamp|torch|light)/gi, to: 'an old lamp' },
  ]
  for (const rule of RULES) {
    s = s.replace(rule.re, (...args) => {
      const from = args[0]
      rewrites.push({ from, to: rule.to })
      return rule.to
    })
  }
  return { text: s, applied: rewrites.length > 0, rewrites }
}

/** ★ 注入拆解提示词的规则（中英各一份） */
export const NEGATION_RULES_ZH = `★ msg-20261214-009【否定句白名单 + 画外声角色的灯】
  · 允许保留的否定【只有两类】: ①运镜稳定性类 (镜头不摇/不切/保持固定机位/不改变机位/不打断动作…); ②画外声角色声明类 (voice-only 角色没有实体在场/画面里看不到反应…)。其余一律改正向。
  · 禁止: 否定人物存在/行为/反应 (如"她没有反应""他没有走开""她一动不动") ⇒ 改成正向状态 (例: 她维持垂首静坐的姿态, 梆子声传来时身形与呼吸都保持原来的样子)。
  · 禁止: 否定物理现象 (如"不扬灰""鞋面没有沾土""几乎没有扰动""不留凹痕""石缝保持原本的轮廓") ⇒ 剧本要的【反常感】用状态表达 (例: 鞋面依旧洁净, 石面浮灰层完整平滑)。
  · 灯具可以是场景光源, 但【不得绑到画外声角色身上】(更灯/更夫的灯/watchman 提灯) ⇒ 改成无角色归属的表述 (例: 巷口一盏旧灯/远处一盏灯); 画外声角色的【声音】仍可写, 并标明自画外传来 (例: 更夫的梆子声自画外传来)。`

export const NEGATION_RULES_EN = `★ msg-20261214-009 [negation whitelist + no lamp attributed to a voice-only character]
  · The ONLY negations you may keep are: ① camera stability (the camera does not pan/cut, never cuts, remains still, without changing position, without interrupting the action); ② voice-only declaration (a voice-only subject has no physical presence / no visible reaction from inside). Everything else becomes positive.
  · Never negate a person's presence/action/reaction ("she does not react", "he does not step away", "she remains motionless") => state it positively (e.g. she holds the bowed, seated posture, her outline and breathing keeping the same shape while the clapper sound carries on).
  · Never negate a physical fact ("without raising dust", "no visible soil", "almost no disturbance", "without leaving depressions", "the stone seams retain their original contours") => express the uncanny part as state (e.g. the shoe surface stays clean, the layer of dust on the stone smooth and unbroken).
  · A lamp may light the scene, but it must NOT be attributed to a voice-only character (no "the watchman's lantern", no "更灯") => write it without an owner (e.g. "an old lamp at the alley mouth", "a lamp far down the lane"); the voice-only character's SOUND may still appear, marked as off-screen.`
