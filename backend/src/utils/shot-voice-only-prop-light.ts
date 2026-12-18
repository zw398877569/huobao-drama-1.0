/**
 * ★ msg-20261214-017 (AC1/AC2/AC5) —— 画外声角色的标志物不得写成画面光源
 *
 * 【为什么需要】
 *   ep42 (drama 35「画皮」/ ep 42) 的分镜提示词里,『更夫』(画外声)的标志物『更灯』
 *   被写成了画面里的照明来源:
 *     镜3 (id=1449)  scene_aesthetic = ["深青灰冷蓝夜色", "局部昏黄更灯暖光"]
 *     镜4 (id=1450)  scene_aesthetic = ["深青灰冷蓝夜巷", "摇晃更灯投下昏黄暖光"]
 *     镜5 (id=1451)  scene_aesthetic = ["深青灰冷蓝夜巷", "局部昏黄更灯暖光"]
 *   ⇒ 画面里出现了一个【不该在场的人】的实体道具当光源。
 *   对照: 镜9 (id=1455)『远处更灯在巷口摇动』作【远景元素】是允许的, 但照明须归纸窗。
 *   ★ 画外声那一侧是对的、不要动: 镜11『更夫梆子声从巷口传来, 更夫在画外报时』。
 *
 * 【与 msg-20261214-009/014 既有机制的关系 —— 不推翻, 只补漏】
 *   既有 prompt-negation-policy.ts 已有:
 *     · scanVoiceOnlyLampAttribution() —— 检测: 角色名与灯具词同子句 ⇒ 命中
 *     · ensureOwnerlessLamp()         —— 改写: 把"更灯"改成无角色归属的"巷口一盏旧灯"
 *   ★ 真实缺口 (本单实测确认):
 *     ensureOwnerlessLamp() 只作用在【videoPromptText】上 (general.ts:331 / minimax-h3.ts:483,525),
 *     而『局部昏黄更灯暖光』住在【image_prompt 的 scene_aesthetic】里 ⇒ 从未被改写 ⇒ 原样留在画面提示词。
 *     (检测层其实不缺: VOICE_ONLY_ROLE_PATTERN 本身含"更灯" ⇒ 既有扫描认得出来。)
 *   ⇒ 本单补的是【image_prompt 侧的改写】+【集级画外声角色的判据】+【可查清单】。
 *
 * 【判据来源 —— 必须同源, 不得新增第二个事实源】
 *   · 画外声角色名: 既有 off_screen_speakers (storyboards 列) + 既有 VOICE_ONLY_ROLE_PATTERN
 *   · 画外声 traits 标志: 既有 VOICE_ONLY_APPEARANCE_PATTERN (无实体/仅录音/只有…声音)
 *     + 既有【画外/未露脸】类 trait 词表 (见 VOICE_ONLY_TRAIT_MARKERS)
 *   · 灯具/标志物词: 既有 LAMP_WORDS (更灯 / 更夫的灯 / 灯笼 / 提灯 / 油灯 / lantern …)
 *   ⇒ 本单不新增词表, 只把既有判据用到 image_prompt 侧。
 *
 * 【档位】软档 (AC5): 告警 + 清单 + 放行 ⇒ 不阻断整集拆解(口径与 009/010/014/016 一致)。
 */
import { LAMP_WORDS, VOICE_ONLY_ROLE_PATTERN, splitClauses, ensureOwnerlessLamp } from './prompt-negation-policy.js'

import { VOICE_ONLY_APPEARANCE_PATTERN, resolveCharacterVisibilityTier } from './shot-visibility.js'

/** 一个【画外声角色】及其【标志物】(该角色在画面里会被人认出的那个道具) */
export interface VoiceOnlyRoleInfo {
  /** 角色名 */
  name: string
  /** ★ 该角色的标志物(道具)名 —— 源: 该角色的 permanent traits 正文 (例: 更夫 body='肩挑更灯、手执梆子沿巷缓行' ⇒ 标志物 = 更灯) */
  propNames: string[]
}

/** 角色 traits 正文里【标志物】的提取: 取灯具词 (更灯/提灯/灯笼/油灯/lantern…) */
function extractPropNames(traitsText: string | null | undefined): string[] {
  const t = String(traitsText || '')
  if (!t.trim()) return []
  const out: string[] = []
  for (const re of LAMP_WORDS) {
    const m = t.match(re)
    if (m && m[0] && !out.includes(m[0])) out.push(m[0])
  }
  return out
}

/** 角色 traits 正文里【画外声】的标志词 (全片只闻其声 / 始终未露脸 / 未露脸 / 多在画外 …) */
const VOICE_ONLY_TRAIT_MARKERS: RegExp[] = [
  /只闻其声|只闻声|只露侧脸|多在画外|从未露脸|始终未露脸|未露脸|不露脸|无面部信息|无发式信息|不在画面|画外/,
]

/**
 * ★ 识别【集级画外声角色】及其【标志物】。
 *   —— AC1 的口径是【集级】: 凡该角色被标记为画外声(off_screen_speakers)的集,
 *      其各镜都不得把该角色的标志物写成画面光源。
 *   ★ 判据来源: 角色 permanent traits 正文 (既有数据) —— 既有 VOICE_ONLY_APPEARANCE_PATTERN
 *     (无实体/仅录音/只有…声音) + 既有【画外/未露脸】类 trait 词表 ⇒ 不新增词表。
 *   ★ 标志物: 从该角色 traits 正文里取灯具词 (更灯/提灯/灯笼/油灯/lantern…) —— 同一个 LAMP_WORDS。
 *   ★★ qa-20261218-001 修正: 标志物的【归属】不能只靠角色 traits ——
 *     ep42 的更夫是 characters.id=99, traits 里【没有任何灯具词】(只有『腰挂梆子/腰间梆子与铜锣』)
 *     ⇒ 旧实现 props=[] ⇒ 改写永不触发 (真实链路上 applied=false)。
 *     ★ 正确口径 = 009 的既有语义: 『更灯』这个词本身就是【更夫的那盏灯】(角色归属的写法) ——
 *       见 LAMP_WORDS[0] 注释 与 ensureOwnerlessLamp 的 /更灯/ 规则 ⇒ 与角色 traits 无关。
 *     所以标志物 = 【角色名 + 既有 LAMP_WORDS 的角色归属写法】∪【traits 里的灯具词】。
 *
 * @param opts.characters       集级角色表 (id/name/appearancePermanent)
 * @param opts.shotVoiceOnlyNames 本镜已知的画外声角色名 (off_screen_speakers) —— 并入结果
 */
export function resolveVoiceOnlyRoles(opts: {
  characters: Array<{ id?: number; name: string; appearancePermanent?: string | null }>
  shotVoiceOnlyNames?: string[] | null | undefined
}): VoiceOnlyRoleInfo[] {
  const out: VoiceOnlyRoleInfo[] = []
  const seen = new Set<string>()
  for (const c of opts.characters || []) {
    const name = String(c?.name || '').trim()
    if (!name || seen.has(name)) continue
    const traits = String(c?.appearancePermanent || '')
    const isVoiceOnly = VOICE_ONLY_APPEARANCE_PATTERN.test(traits)
      || VOICE_ONLY_TRAIT_MARKERS.some(re => re.test(traits))
    const shotMarked = (opts.shotVoiceOnlyNames || []).some(n => String(n || '').trim() === name)
    if (!isVoiceOnly && !shotMarked) continue
    seen.add(name)
    out.push({ name, propNames: extractPropNames(traits) })
  }
  // 本镜标记的画外声角色(不在集级 traits 里体现的) ⇒ 也算 —— 标志物从集级 traits 取, 取不到则为空
  for (const n of opts.shotVoiceOnlyNames || []) {
    const name = String(n || '').trim()
    if (!name || seen.has(name)) continue
    const ch = (opts.characters || []).find(c => String(c?.name || '').trim() === name)
    seen.add(name)
    out.push({ name, propNames: extractPropNames(ch?.appearancePermanent || '') })
  }
  return out
}

/**
 * ★ qa-20261218-001 R2 (PM 拍板): 本镜【实体在场】的角色名。
 *   口径 = 【是否绑定 storyboard_characters (characterIds) + 该镜可见度档】——
 *   ★ 不用【off_screen_speakers 里有没有他】(ep42 镜3/镜5 的 off_screen_speakers 是 NULL, 但他依然不在画面里;
 *     反过来, 更夫实体在场的镜里 off_screen_speakers 也可能为空 ⇒ 两种口径都不成立)。
 *   实体在场 = 可见度档 face_visible / back_side_partial
 *     (同 msg-20261214-010 的既有口径: 剪影/纯道具/unknown 不算实体出镜)。
 *   ★ 用途: 【实体角色本人提灯出镜】的镜里, 那盏灯合法 ⇒ 不得被当成画外声标志物改写。
 */
export function resolveOnScreenRoleNames(opts: {
  characterIds?: number[] | null | undefined
  characters: Array<{ id?: number; name: string }>
  shotType?: string | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
}): string[] {
  const ids = (opts.characterIds || []).map(n => Number(n)).filter(n => Number.isFinite(n))
  const bound = ids
    .map(id => (opts.characters || []).find(c => Number(c.id) === id))
    .filter((c): c is { id?: number; name: string } => !!c)
  const names = bound.map(c => c.name)
  return bound.filter(c => {
    const tier = resolveCharacterVisibilityTier({
      shotType: opts.shotType,
      description: opts.description,
      action: opts.action,
      characterName: c.name,
      characterNames: names,
    }).tier
    return tier === 'face_visible' || tier === 'back_side_partial'
  }).map(c => c.name)
}

export interface VoiceOnlyLampHit {
  /** ★ 该子句里的灯具写法是不是属于【某个本镜实体在场角色】(他本人提灯出镜 ⇒ 不得误伤) */
  ownedByOnScreenRole: boolean
  /** 命中的子句(原文) */
  clause: string
  /** 命中的词 */
  pattern: string
  /** ★ 命中的那一支: '角色名同子句' = 既有规则(009); '灯具词独占' = 本单补的漏检 */
  branch: '角色名同子句' | '灯具词独占'
  /** 该子句是否【只有】灯具词(没有角色名) */
  lampOnly: boolean
  /** ★ msg-20261218-021: 照明职能的归属判定 (与改写器共用同一口径 ⇒ 检测器与改写器必须一致)
   *   '本子句'   = 该子句自己带照明职能词 (既有口径)
   *   '相邻子句' = 标志物与照明词分属【相邻子句】(本单补的跨子句形态: 『更灯在巷口摇曳，暖光扫过墙面』)
   *   '无'       = 不承载照明职能 ⇒ 可作远景元素逐字保留 (镜9『远处更灯在巷口摇动』)
   */
  lightingSource: '本子句' | '相邻子句' | '无'
  /** 相邻子句里的那段照明 (lightingSource='相邻子句' 时给出) */
  lightingClause?: string
}

/**
 * ★ 扫出【画外声角色的标志物被写成画面光源】的子句。
 *
 * 【两支判定】
 *   ① 角色名同子句 (既有 msg-20261214-009 AC4 口径): 子句里同时有角色名与灯具词
 *      ⇒ 更夫提灯照亮巷口 ⇒ 命中
 *   ② ★ 灯具词独占 (本单 msg-20261214-017 补的漏检): 子句里【只有】灯具词、没有角色名,
 *      且该灯具词确实【属于某个画外声角色】⇒ 命中
 *      ⇒ "局部昏黄更灯暖光" 这类写法被这条抓住
 *
 * @param opts.text           待扫文本(通常是 image_prompt / description / video_prompt)
 * @param opts.voiceOnlyNames 本镜已知的画外声角色名(来自 off_screen_speakers)
 * @param opts.voiceOnlyRoles 集级画外声角色及其标志物 ⇒ 用于"灯具词独占"那一支的归属判定
 */
export function scanVoiceOnlyPropAsLightSource(opts: {
  text: string | null | undefined
  voiceOnlyNames?: string[] | null | undefined
  voiceOnlyRoles?: VoiceOnlyRoleInfo[] | null | undefined
  /** ★ qa-20261218-001 R2 (PM 拍板): 本镜【实体在场】的角色名 —— 用来防误伤【实体角色提灯出镜】的镜。
   *   ★ 判定口径 = 【是否绑定 storyboard_characters + 该镜可见度档】(不是 off_screen_speakers 里有没有他) */
  onScreenRoleNames?: string[] | null | undefined
}): VoiceOnlyLampHit[] {
  const hits: VoiceOnlyLampHit[] = []
  const names = (opts.voiceOnlyNames || []).map(n => String(n || '').trim()).filter(Boolean)

  // ★ qa-20261218-001: 归属判定不再依赖「能否从角色 traits 推出该道具」。
  //   ep42 的更夫 id=99 traits 里没有灯具词, 且镜3/镜5 的 off_screen_speakers 为空 ⇒ 旧口径两条路都不通。
  //   ★ 009 既有语义: 『更灯』这个词本身就是【更夫的那盏灯】(角色归属的写法) —— LAMP_WORDS[0] 注释原文。
  //   ⇒ 该灯具写法本身命中 VOICE_ONLY_ROLE_PATTERN (009 既有词表含"更灯") ⇒ 归属成立。

  // ★ msg-20261218-021: 子句序列一次切好 —— 跨子句判定要用到【相邻子句】
  const clauses = splitClauses(opts.text)
  for (let ci = 0; ci < clauses.length; ci++) {
    const clause = clauses[ci]
    if (!clause) continue
    // ① 既有口径: 角色名与灯具词同子句
    const hasRoleName = names.some(n => clause.includes(n)) || VOICE_ONLY_ROLE_PATTERN.test(clause)
    // ★ R2 (PM 拍板): 该灯具是不是【某个本镜实体在场角色】本人的道具 (他本人提灯出镜 ⇒ 合法, 不得误伤)
    //   归属 = 灯具写法本身锚定的角色名 (更灯/更夫…灯 ⇒ 更夫; watchman…lantern ⇒ watchman) —— 见 roleBoundLampOwnerNames
    //   ∩ 本镜【实体在场】名单 (storyboard_characters 绑定 + 可见度档 face_visible/back_side_partial)
    const onScreen = (opts.onScreenRoleNames || []).map(n => String(n || '').trim()).filter(Boolean)
    for (const re of LAMP_WORDS) {
      const m = clause.match(re)
      if (!m) continue
      const ownedByOnScreenRole = roleBoundLampOwnerNames(m[0]).some(owner =>
        onScreen.some(n => n === owner || n.includes(owner) || owner.includes(n)))
      // ★ msg-20261218-021: 照明归属判定 (本子句 / 相邻子句 / 无) —— 与改写器同一函数 ⇒ 口径一致
      const lighting = attributeLighting(clauses, ci)
      if (hasRoleName) {
        hits.push({ clause, pattern: m[0], branch: '角色名同子句', lampOnly: false, ownedByOnScreenRole, lightingSource: lighting.source, lightingClause: lighting.lightingClause })
      } else if (isRoleBoundLamp(m[0])) {
        // ② ★ 本单补的漏检: 灯具词独占子句 (句中没有角色名, 但该写法本身就是角色归属写法)
        //    ★ 归属判定 = 该写法本身命中 009 的角色归属灯具写法 (更灯/更夫…灯/watchman…)
        //    ⇒ 不误伤通用场景灯具 (油灯/提灯/灯笼/lantern 那些不是角色归属写法)
        hits.push({ clause, pattern: m[0], branch: '灯具词独占', lampOnly: true, ownedByOnScreenRole, lightingSource: lighting.source, lightingClause: lighting.lightingClause })
      }
      break
    }
  }
  return hits
}

/**
 * ★ 该子句里的灯具词是否【只是画面元素】、没承载照明职能。
 *   —— 用于 AC2: 『远处更灯在巷口摇动』允许保留(远景元素), 但不得承载照明职能。
 *   照明职能 = 该子句同时含【光/照明】语义(暖光/昏黄/投下/扫过/照亮/光线…)。
 */
const LIGHTING_FUNCTION_WORDS: RegExp[] = [
  /暖光|冷光|灯光|光线|照明|光亮/,
  // ★ msg-20261218-021: 补【暖色光词】(暖黄/暗黄/橘黄/金黄) ——
  //   ep42 镜3 的 character_traits = 『冷青夜色与远处暖黄更灯交映』⇒ 没有『暖黄』这个词就判不出照明职能
  //   ⇒ traits 那一处永远扫不出来 (021 的覆盖面缺口之一)。★ 只增不减, 017 的既有用例逐字未变。
  /昏黄|暖黄|暗黄|橘黄|金黄|微黄|昏暗|明亮/,
  /投下|投射|照射|照亮|映出|扫过|掠过|笼罩/,
  /\blight\b|\blighting\b|\bglow\b|\billumination\b|\bcast(?:ing)?\b|\bbeam\b/i,
]

/** 该子句是否承载照明职能 */
export function carriesLightingFunction(clause: string | null | undefined): boolean {
  const c = String(clause || '')
  if (!c.trim()) return false
  return LIGHTING_FUNCTION_WORDS.some(re => re.test(c))
}

/**
 * ★ msg-20261218-021: 明确的【场景光源】词 ——
 *   相邻子句里出现它们 ⇒ 那段照明不是【标志物】的照明 ⇒ 跨子句不判违规。
 *
 * 【为什么需要】
 *   跨子句形态 (『更灯在巷口摇曳，暖光扫过墙面』) 要判违规, 但远景元素 (『远处更灯在巷口摇动』)
 *   必须逐字保留 —— 若只看"相邻子句有没有照明词", 遇到『更灯在巷口摇动，冷蓝的月光洒在湿石板上』
 *   就会把月光误算成那盏灯的照明 ⇒ 误伤。
 *   ⇒ 只有当相邻子句的照明【不像场景光源】(暖光/扫过这类) 时, 才判成标志物的照明。
 */
const SCENE_LIGHT_SOURCE_WORDS: RegExp = /月光|日光|阳光|晨光|暮光|天光|星光|霞光|夜光|窗光|纸窗|油灯|蜡烛|烛光|炉火|火光|冰光|雪光|荧光|霓虹|路灯|街灯|雷光|冷光|冷蓝/

/**
 * ★ msg-20261218-021: 【灯在动】= 这盏灯被写成【会动的光源】(摇曳/摇晃/晃动/摇摆/明灭/闪烁…)
 *   —— 只有这种灯, 它旁边的照明词才可能是【它自己的光】。
 *
 * 【为什么必须加这一道 (017 的已拍板口径不能破)】
 *   · 021 的例子: 『远处一盏更灯在巷口摇曳，暖光短暂扫过墙面』 ⇒ 摇曳 ⇒ 判违规 (跨子句)
 *   · 017 已销单、QA 已复验的用例: 『更灯在远处摇动，暖光扫过湿石板』 ⇒ 【远景元素逐字保留】(不改写)
 *   两者形状几乎一样, 差别只在【灯是不是被写成会动的光源】(摇曳 vs 摇动)
 *   ⇒ 只按"相邻子句有照明词"判 ⇒ 会把 017 的远景元素口径打破 (QA 断言会红)
 *   ⇒ 故: 跨子句归属 = 相邻子句承载照明职能(且非明确场景光源) + 【该灯在动】。
 *   ★ 仍保留 ① 的场景光源判定 (冷光/月光/窗光/油灯… ⇒ 那段照明不是这盏灯的)。
 */
const LIGHT_BEARING_LAMP_MOTION_WORDS: RegExp = /摇曳|摇晃|晃动|摇摆|明灭|闪烁|摇来|晃来/

export interface LightingAttribution {
  /** '本子句' | '相邻子句' | '无' */
  source: '本子句' | '相邻子句' | '无'
  /** 相邻子句里的那段照明 ('相邻子句' 时给出) */
  lightingClause?: string
}

/**
 * ★ msg-20261218-021: 某个子句的照明职能归属 ——
 *   ① 该子句自己带照明职能词            ⇒ '本子句'
 *   ② 相邻子句带照明职能词, 且那段照明【不是明确的场景光源】 ⇒ '相邻子句' (跨子句形态)
 *   ③ 其它                               ⇒ '无' (远景元素 ⇒ 逐字保留)
 *
 * ★ 检测器与改写器共用这一个函数 ⇒ 口径必然一致 (021 的硬要求)。
 */
export function attributeLighting(clauses: string[], idx: number): LightingAttribution {
  const own = clauses[idx]
  if (carriesLightingFunction(own)) return { source: '本子句' }
  // ★ 跨子句: 必须【该灯被写成会动的光源】(摇曳/摇晃…) ⇒ 才认领相邻子句的照明
  //   (否则 017 已销单的远景元素口径『更灯在远处摇动，暖光扫过湿石板』会被误改)
  if (!LIGHT_BEARING_LAMP_MOTION_WORDS.test(own)) return { source: '无' }
  for (const j of [idx - 1, idx + 1]) {
    const c = clauses[j]
    if (!c) continue
    if (!carriesLightingFunction(c)) continue
    if (SCENE_LIGHT_SOURCE_WORDS.test(c)) continue   // 明确的场景光源 ⇒ 不是标志物的照明
    return { source: '相邻子句', lightingClause: c }
  }
  return { source: '无' }
}

/**
 * ★ msg-20261218-021: 单个子句里【角色归属灯具】的改写 —— 沿用 009 的既有措辞, 不另起一套。
 *
 * 【窄口径形态】(本单新增, 只为不写出重复/拗口的句子)
 *   · 『一盏更灯』(整句已有『一盏』) ⇒ 『一盏旧灯』 —— 不再套『巷口一盏旧灯』(会变成『一盏巷口一盏旧灯』)
 *     ★ 其余一律走 009 的 ensureOwnerlessLamp (更灯 ⇒ 巷口一盏旧灯) —— 017 已拍板的措辞逐字不变
 */
export function rewriteClauseLampOwnership(clause: string): { text: string; rewrites: Array<{ from: string; to: string }> } {
  const rewrites: Array<{ from: string; to: string }> = []
  let s = String(clause || '')
  s = s.replace(/一盏更灯/g, (m) => { rewrites.push({ from: m, to: '一盏旧灯' }); return '一盏旧灯' })
  const fixed = ensureOwnerlessLamp(s)
  rewrites.push(...fixed.rewrites)
  return { text: fixed.text, rewrites }
}

/** 一条"标志物当光源"的清单项 —— 必须说清【哪一镜 / 哪个角色 / 哪一句】(AC5) */
export interface VoiceOnlyPropLightSourceViolation {
  /** 镜号 */
  shotNumber: number
  /** ★ msg-20261218-021: 命中的是【哪一处文本】(description / image_prompt / scene_aesthetic[i] / character_traits[i].<category>) */
  field: string
  /** 画外声角色名(命中时若有) */
  characterName: string
  /** 标志物/灯具词 */
  propName: string
  /** 命中的原文子句 */
  clause: string
  /** 命中分支 */
  branch: string
  /** 是否承载了照明职能(AC2: 只作远景元素可保留, 带照明职能才要改) */
  hasLightingFunction: boolean
  /** 人可读说明 */
  detail: string
}

/**
 * ★ 组装层用: 扫一镜的 image_prompt / description / video_prompt,
 *   产出【哪一镜 / 哪个角色 / 哪一句】的可查清单 (AC5)。
 *
 * @param opts.shotNumber    本镜镜号
 * @param opts.voiceOnlyNames 本镜/本集已知的画外声角色名
 * @param opts.voiceOnlyRoles 集级画外声角色及其标志物
 * @param opts.texts         待扫文本列表(按 [字段名, 文本] 给出, 便于清单里说清是哪一段)
 */
export function collectVoiceOnlyPropLightSourceViolations(opts: {
  shotNumber: number
  voiceOnlyNames?: string[] | null | undefined
  voiceOnlyRoles?: VoiceOnlyRoleInfo[] | null | undefined
  /** ★ R2 (PM 拍板): 本镜【实体在场】的角色名 —— 他本人提灯出镜 ⇒ 那盏灯合法 ⇒ 不进清单 */
  onScreenRoleNames?: string[] | null | undefined
  texts: Array<{ field: string; text: string | null | undefined }>
}): VoiceOnlyPropLightSourceViolation[] {
  const out: VoiceOnlyPropLightSourceViolation[] = []
  for (const { field, text } of opts.texts || []) {
    for (const hit of scanVoiceOnlyPropAsLightSource({
      text,
      voiceOnlyNames: opts.voiceOnlyNames,
      voiceOnlyRoles: opts.voiceOnlyRoles,
      onScreenRoleNames: opts.onScreenRoleNames,
    })) {
      // ★ R2: 归属角色本人实体在场 ⇒ 那盏灯是合法的 ⇒ 不算违规
      if (hit.ownedByOnScreenRole) continue
      // ★ msg-20261218-021: 照明归属用【扫描阶段已算好的归属】(本子句/相邻子句) ⇒ 检测器与改写器同一口径
      const hasFn = hit.lightingSource !== '无'
      const roleName = (opts.voiceOnlyNames || []).find(n => hit.clause.includes(String(n).trim())) || ''
        || (opts.voiceOnlyRoles || []).find(r => (r.propNames || []).includes(hit.pattern))?.name || ''
        // ★ R2: 认不出角色时 ⇒ 用【灯具写法锚定的归属角色】兜底 (更灯 ⇒ 更夫), 让清单可查
        || roleBoundLampOwnerNames(hit.pattern)[0] || ''
      out.push({
        shotNumber: opts.shotNumber,
        field,
        characterName: roleName,
        propName: hit.pattern,
        clause: hit.clause,
        branch: hit.branch,
        hasLightingFunction: hasFn,
        detail: hasFn
          ? `第${opts.shotNumber}镜 ${field}: 「${hit.clause}」把画外声角色的标志物「${hit.pattern}」写成了画面光源`
            + `${hit.lightingSource === '相邻子句' ? `(照明词在相邻子句「${hit.lightingClause}」)` : ''}`
            + `${roleName ? `(画外声角色「${roleName}」)` : ''} ⇒ 照明须改归画面内既有光源(纸窗透光/屋内油灯/月光等)`
          : `第${opts.shotNumber}镜 ${field}: 「${hit.clause}」出现画外声角色的标志物「${hit.pattern}」`
            + ` —— 可作远景元素保留, 但不得承载照明职能`,
      })
    }
  }
  return out
}

export interface VoiceOnlyPropRewriteResult {
  text: string
  applied: boolean
  rewrites: Array<{ from: string; to: string }>
}

/**
 * ★ 把【画外声角色的标志物】从画面提示词里摘掉 (保留为无角色归属的场景灯)。
 *
 * 【为什么需要 (真实缺口, 不推翻 009/014)】
 *   既有 msg-20261214-009 的 ensureOwnerlessLamp() 能把『更灯』改写成『巷口一盏旧灯』,
 *   ★ 但它只作用在【videoPromptText】上 (general.ts:331 / minimax-h3.ts:483,525)。
 *   ⇒ ep42 镜3/4/5 的『局部昏黄更灯暖光』『摇晃更灯投下昏黄暖光』住在
 *     image_prompt 的 scene_aesthetic 里 ⇒ 从未过那层改写 ⇒ 原样留在画面提示词里。
 *   ★ 本单把这层改写补到【画面提示词】(image_prompt / description / video_prompt)上。
 *
 * 【改写口径 — 只摘【角色归属】, 不动【画外声的声音】(AC3)】
 *   '更灯' / '更夫的灯' ⇒ '巷口一盏旧灯'   (与 009 的 ensureOwnerlessLamp 同措辞, 不另起一套)
 *   ★ 更夫的【梆子声】/【声音从画外传来】一个字节都不动 ⇒ 画外声必须保留。
 *
 * 【档位】软档 (AC5): 改写 + 告警 + 清单 + 放行 ⇒ 不阻断整集拆解。
 */
export function rewriteVoiceOnlyPropLighting(opts: {
  text: string | null | undefined
  voiceOnlyRoles?: VoiceOnlyRoleInfo[] | null | undefined
  /** ★ R2 (PM 拍板): 本镜【实体在场】的角色名 —— 他本人提灯出镜的镜不得误伤 */
  onScreenRoleNames?: string[] | null | undefined
}): VoiceOnlyPropRewriteResult {
  const original = String(opts.text || '')
  const roles = opts.voiceOnlyRoles || []
  if (!original.trim()) {
    return { text: original, applied: false, rewrites: [] }
  }

  // ★★ qa-20261218-001 修正: 归属判定【不再】依赖「能否从角色 traits 推出该道具」。
  //   旧实现要求 props 非空 (props = traits 里抽到的灯具词) ⇒ ep42 的更夫 id=99 traits 里没有灯具词
  //   ⇒ props=[] ⇒ 改写永不触发 (QA 实测 applied=false)。
  //   ★ 正确口径 (= 009 既有语义): 该灯具写法本身就是【画外声角色的标志物写法】就归属 ⇒ 与 traits 无关。
  //     009 的 LAMP_WORDS[0] 注释就写着『更灯 = 更夫的那盏灯（角色归属的写法）』。
  // ★ msg-20261218-021: 整段一次扫描 —— 跨子句归属要靠【相邻子句】才能判出来
  const hit = scanVoiceOnlyPropAsLightSource({
    text: original,
    voiceOnlyNames: roles.map(r => r.name),
    voiceOnlyRoles: roles,
    onScreenRoleNames: opts.onScreenRoleNames,
  })
  // ★ 只有【角色归属的灯具写法】才改写; 通用场景灯具 (油灯/灯笼/提灯) 不动。
  // ★ R2 (PM 拍板): 归属角色本人实体在场的那个子句 ⇒ 合法 ⇒ 豁免 (逐子句判, 不连累同段其它子句)。
  // ★ msg-20261218-021: 承载照明职能的判定 = 本子句 或 相邻子句 (跨子句形态) ⇒ 与检测器同一口径
  const needsFix = hit.some(h => isRoleBoundLamp(h.pattern) && !h.ownedByOnScreenRole && h.lightingSource !== '无')
  if (!needsFix) {
    return { text: original, applied: false, rewrites: [] }
  }

  // ★★ qa-20261218-001 AC①/AC②: 只改写【承载照明职能】的子句 ——
  //   『远处更灯在巷口摇动』(镜9) 是【远景元素】, 不承载照明 ⇒ 必须逐字保留;
  //   而『局部昏黄更灯暖光』(镜3/4/5) 承载照明 ⇒ 必须改。
  //   ★ 009 的 ensureOwnerlessLamp 是【整段无条件替换】(只作用在 video prompt 上, 从未区分照明职能) ⇒ 这里按子句做。
  const rewrites: Array<{ from: string; to: string }> = []
  let out = ''
  let cursor = 0
  for (const clause of splitClauses(original)) {
    const idx = original.indexOf(clause, cursor)
    if (idx < 0) continue
    // ★ msg-20261218-021: 该子句的命中 (整段扫描的结果 ⇒ 含跨子句归属)
    const clauseHit = hit.filter(h => h.clause === clause)
    const carriesLight = clauseHit.some(h => h.lightingSource !== '无')
    const roleBound = clauseHit.some(h => isRoleBoundLamp(h.pattern))
    // ★ R2 (PM 拍板): 该灯具的归属角色本人实体在场 (他本人提灯出镜) ⇒ 合法 ⇒ 该子句不改写。
    const ownedOnScreen = clauseHit.some(h => h.ownedByOnScreenRole)
    out += original.slice(cursor, idx)
    if (carriesLight && roleBound && !ownedOnScreen) {
      // ★ 复用 009 的既有改写 (同措辞, 不另起一套) + 021 的窄口径形态 (整句已有『一盏』/照明修饰词时不重复『巷口一盏』)
      const fixed = rewriteClauseLampOwnership(clause)
      out += fixed.text
      rewrites.push(...fixed.rewrites)
    } else {
      out += clause
    }
    cursor = idx + clause.length
  }
  out += original.slice(cursor)
  return { text: out, applied: rewrites.length > 0, rewrites }
}
/**
 * ★★ qa-20261218-001: 【角色归属的灯具写法】——
 *   既有 LAMP_WORDS 里前几条 (更灯 / 更夫…灯 / watchman…lantern) 本质是【某个画外声角色的标志物】,
 *   而『油灯/提灯/灯笼/lantern』是通用场景灯具 (正常存在, 不得动)。
 *   ★ 为什么要区分: ep42 的更夫 (characters.id=99) traits 里【没有】任何灯具词, 但镜3/4/5 的
 *   scene_aesthetic 写的就是『局部昏黄更灯暖光』⇒ 归属只能从【写法本身】认, 不能只看角色档案。
 *   ★ 不新增事实源: 这里只按【既有 LAMP_WORDS 的既有语义】把角色归属写法挑出来, 词表本身一字未改。
 */
const ROLE_BOUND_LAMP_PATTERNS: RegExp[] = [
  /更灯/,
  /更夫[^。；;，,]{0,8}灯/,
  /watchman[^.;]{0,20}lantern/i,
  /watchman[^.;]{0,24}\b(?:lantern|lamp|torch|light)\b/i,
]

/** 该灯具写法是不是【某个画外声角色的标志物】(而非通用场景灯具) */
function isRoleBoundLamp(text: string): boolean {
  return ROLE_BOUND_LAMP_PATTERNS.some(re => re.test(text))
}

/**
 * ★ 角色归属的灯具写法 → 它锚定的【归属角色名】。
 *   源 = 009 既有语义 (不新增事实源): ensureOwnerlessLamp() 的规则集把
 *   『更灯 / 更夫的灯 / 更夫…灯』锚在【更夫】, 把『watchman…lantern/lamp/torch/light』锚在【watchman】。
 *   ★ 只用于【实体在场豁免】判定: 归属角色本人就在画面里提灯 ⇒ 那盏灯合法 ⇒ 不得当成画外声标志物改写。
 */
function roleBoundLampOwnerNames(pattern: string): string[] {
  const out: string[] = []
  if (/更灯|更夫/.test(pattern)) out.push('更夫')
  if (/watchman/i.test(pattern)) out.push('watchman')
  return out
}
