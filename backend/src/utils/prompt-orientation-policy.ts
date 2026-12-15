/**
 * ★ msg-20261214-009 (AC8) —— 【不露脸的镜自动带背面朝向约束】的判定与注入 (纯函数 · 零 I/O · 零 DB)
 *
 * 【为什么】(PM 单 msg-20261214-009 AC8 + 用户实机证据)
 *   ep42 镜4 (id=1450) 在中文提示词里手加"始终只见背影"后, 生成的首尾帧图与视频全程背对镜头
 *   ⇒ 证明【提示词层的朝向约束】能覆盖正面构图的角色立绘参考图。
 *   ⇒ 反面: 提示词没写朝向时, 模型会照着【正面立绘参考图】把角色转过来 ⇒ 画面朝向跑偏。
 *
 * 【判定口径】按【逐角色可见度档】(msg-20261211-002 的同一套判据, 本单不新增机制):
 *   face_visible       露脸 / 正面      ⇒ 不限构图, 不写背面约束
 *   back_side_partial  背影 / 侧影 / 局部 ⇒ 必须带明确的背面/不露正脸朝向约束
 *   silhouette         剪影 / 窗影       ⇒ 必须带明确的背面/不露正脸朝向约束
 *   prop_only          纯道具 / 画面无人  ⇒ 不适用（角色不在画面里）
 *   unknown            判不出            ⇒ 不适用（保守: 判不出 ⇒ 不判）
 *
 * 【机械核对】(AC8 要求的判定式)
 *   提示词含背面约束词  OR  该角色该镜可见度档 = face_visible（/ 不适用档）
 */
import { resolveCharacterVisibilityTier, type ShotVisibilityTier } from './shot-visibility.js'

/** 需要背面朝向约束的档位（= 不露脸） */
export const BACK_FACING_TIERS: ShotVisibilityTier[] = ['back_side_partial', 'silhouette']

/**
 * ★【背影句】的判定 —— 与 007 的 TIER_BACK_SIDE_PATTERN 同口径（背影/背对/背身/侧身/转身离去）。
 *   用途: 区分两种不露脸的镜 ——
 *     ① 真的只拍到背影 ⇒ 可以写强约束（"始终只见背影、背对镜头、不露正脸"）
 *     ② 只是局部/特写（没有脸, 画面里也没有背影）⇒ 只能写【只约束脸】的弱约束,
 *        否则模型会为了满足"只见背影"把画面撑成背影镜头（改坏原构图）。
 *   ★ 007 的档位把这两类都算 back_side_partial ⇒ 这里再按句子分一次, 只影响约束的措辞, 不改档位。
 */
export const BACK_FACING_CLAUSE_PATTERN = /背影|背对|背身|侧身|转身离去/

/** 该文本里有没有【真的只拍到背影】的句子 */
export function hasBackFacingClause(text: string | null | undefined): boolean {
  return BACK_FACING_CLAUSE_PATTERN.test(String(text || ''))
}

/** ★ 强约束（真的只拍到背影）—— 中文 */
export const BACK_FACING_CONSTRAINT_ZH_STRONG =
  '该角色始终只见背影，背对镜头，全镜不露正脸。'
/** ★ 强约束（真的只拍到背影）—— 英文 */
export const BACK_FACING_CONSTRAINT_EN_STRONG =
  'The character shown from behind stays turned away from the camera throughout; only the back is visible and the frontal face never appears in frame.'

/** ★ 弱约束（局部/特写, 画面里没有背影）—— 只约束【脸】, 不要求画面里多出背影 —— 中文 */
export const BACK_FACING_CONSTRAINT_ZH_WEAK =
  '该角色全程不露正脸（画面只拍到局部，不出现正面五官）。'
/** ★ 弱约束 —— 英文 */
export const BACK_FACING_CONSTRAINT_EN_WEAK =
  'The character’s frontal face never appears in this shot (only a partial view of the character is shown).'

/**
 * ★ 中文约束句带上【角色名】—— 同一镜里可能一个角色不露脸、另一个露脸
 *   ⇒ 泛指的"该角色"会被模型套到错的人身上 ⇒ 中文侧点名（中文提示词里就是中文名）。
 */
export function buildBackFacingConstraintZh(names: string[] | null | undefined, strong: boolean): string {
  const who = (names || []).map(n => String(n || '').trim()).filter(Boolean).join('、')
  if (!who) return strong ? BACK_FACING_CONSTRAINT_ZH_STRONG : BACK_FACING_CONSTRAINT_ZH_WEAK
  return strong
    ? `${who}始终只见背影，背对镜头，全镜不露正脸。`
    : `${who}全程不露正脸（画面只拍到局部，不出现正面五官）。`
}

/** ★ 英文侧没有角色名（英文提示词里用 "Subject N" / "the woman"）⇒ 用【上下文指代】消歧 */
export function buildBackFacingConstraintEn(strong: boolean): string {
  return strong ? BACK_FACING_CONSTRAINT_EN_STRONG : BACK_FACING_CONSTRAINT_EN_WEAK
}

/** ★ 提示词里【已经写了】背面朝向约束的判定（中英）—— 只认明确的约束句, 不认"顺带提到背影" */
export const BACK_FACING_PRESENT_PATTERNS: RegExp[] = [
  // 中文
  /(?:始终|全程|一直|自始至终)?\s*(?:只见|只见到|只看到|仅有|只留|只露)\s*(?:她的?|他的?|人物的?|人物的?)?\s*背影/,
  /背对(?:镜头|画面|摄影机|观众|前方|我们)/,
  /(?:不|未|无|没有)(?:露|见|出现|显出|展示|呈现|拍到)(?:其|她|他|该角色的?)?正?脸/,
  /正脸(?:不|未)出现/,
  /(?:全镜|整镜|本镜)[^。；;]{0,8}不(?:露|见)正?脸/,
  // 英文
  /turn(?:ed|s)? away from the camera/i,
  /(?:seen|viewed|shown|visible)\s+only\s+from behind/i,
  /only\s+(?:his|her|their|the)\s+back\s+is\s+visible/i,
  /back to the camera/i,
  /frontal face never appears/i,
  /never shows a frontal face/i,
  /face never (?:appears|turns|is seen)/i,
]

/** 该文本里是否已带明确的背面朝向约束 */
export function hasBackFacingConstraint(text: string | null | undefined): boolean {
  const s = String(text || '')
  if (!s.trim()) return false
  return BACK_FACING_PRESENT_PATTERNS.some(re => re.test(s))
}

export interface OrientationCharacter {
  name: string
  tier: ShotVisibilityTier
}

export interface BackFacingRequirement {
  /** 本镜是否需要背面朝向约束（至少一个角色是不露脸档） */
  required: boolean
  /** 本镜逐角色的可见度档 */
  characters: OrientationCharacter[]
  /** 其中不露脸（需要约束）的角色名 */
  backFacingNames: string[]
  /** ★ 是否【真的只拍到背影】（true ⇒ 用强约束措辞; false ⇒ 用只约束脸的弱措辞） */
  strong: boolean
}

/**
 * ★ PM 2026-12-15 裁决【不扩 007 口径】: 可见度档【只依据中文 description + action】,
 *   英文 detailed_description 不参与判定 ——
 *   · 避免"中途转身露脸"的镜被误判成背影、从而被强制写"不露正脸"（把戏写死）;
 *   · 避免翻译产物成为第二个事实源（中文源与英文译文口径打架）。
 *   ⇒ 朝向信息由【拆解层写进中文 description】来体现; 本模块不改 007 的判据、也不扩它的输入。
 *
 * ★ 按【逐角色可见度档】判本镜是否需要背面朝向约束（AC8 的判定入口）。
 *   ★ 与 msg-20261211-002 同源（同一套 resolveCharacterVisibilityTier）⇒ 不新增机制、不改 007 的口径。
 *   ★ 判不出（unknown）/ 角色不在画面（prop_only）⇒ 不适用, 不写约束（保守, 与 007 同向）。
 */
export function resolveBackFacingRequirement(opts: {
  shotType?: string | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
  characterNames?: string[] | null | undefined
}): BackFacingRequirement {
  const names = (opts.characterNames || []).map(n => String(n || '').trim()).filter(Boolean)
  const characters: OrientationCharacter[] = names.map(name => ({
    name,
    tier: resolveCharacterVisibilityTier({
      shotType: opts.shotType,
      description: opts.description,
      action: opts.action,
      characterName: name,
      characterNames: names,
    }).tier,
  }))
  const backFacingNames = characters.filter(c => BACK_FACING_TIERS.includes(c.tier)).map(c => c.name)
  const strong = hasBackFacingClause(`${opts.description || ''} ${opts.action || ''}`)
  return { required: backFacingNames.length > 0, characters, backFacingNames, strong }
}

/**
 * ★ 确保文本里带上背面朝向约束（已带 ⇒ 原样返回; 空文本 ⇒ 不动）。
 *   返回 applied 便于告警/断言区分【本来就写了】与【代码补的】。
 */
export function ensureBackFacingConstraint(
  text: string | null | undefined,
  phrase: string,
): { text: string; applied: boolean } {
  const s = String(text || '')
  if (!s.trim()) return { text: s, applied: false }
  if (hasBackFacingConstraint(s)) return { text: s, applied: false }
  const p = String(phrase || '').trim()
  if (!p) return { text: s, applied: false }
  return { text: `${s.trimEnd()}\n${p}`, applied: true }
}

/** ★ 注入拆解提示词的规则（中英各一份） */
export const ORIENTATION_RULES_ZH = `★ msg-20261214-009【不露脸的镜必须写明朝向】
  · 若某角色在本镜【不露脸】(只拍到背影/侧影/剪影/局部), 详细描述里必须明确写出朝向: "始终只见背影、背对镜头、不露正脸" ⇒ 画面朝向不会因角色立绘是正面构图而跑偏。
  · 若该角色正面朝向或【露脸】, 不要写背面约束 (露脸镜不限构图)。
  · 若该角色不在画面里(纯道具/空镜) 或朝向判不出, 不要写。`

export const ORIENTATION_RULES_EN = `★ msg-20261214-009 [shots without a visible face must state the orientation]
  · When a character is shown WITHOUT a visible face (only the back / a side profile / a silhouette / a partial view), the detailed description MUST state the orientation explicitly: "only her back is seen, she stays turned away from the camera, her frontal face never appears".
  · When the character faces the camera or the face IS visible, do NOT write a back-facing constraint (face-visible shots are unrestricted).
  · When the character is not in frame (prop-only / empty shot) or the orientation cannot be judged, do not write it.`
