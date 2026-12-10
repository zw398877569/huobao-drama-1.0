/**
 * ★ msg-20261210-044 —— 角色立绘 与 面部三视图 的【共用 prompt 段】
 *
 * 【为什么共用】
 *   PM 2026-12-10 拍板: 面部三视图与角色三视图必须【看起来是同一套角色设定】
 *   ⇒ 画风 token 段 + kind 硬约束段两处逐字相同, 只有『三视图布局』一句允许不同。
 *   ⇒ 把共用段抽到这里, 两个端点【调用同一个函数】⇒ 逐字相同由结构保证, 不靠人肉对齐。
 *
 * ★ kind 硬约束段 = applyKindConstraint('character') 追加的那一段 (两个端点 kind 都是 'character'
 *   ⇒ 由 image-kind-constraints.ts 统一加, 天然一致)。
 */

export const CHARACTER_PORTRAIT_KIND = 'character' as const

/** 角色形象图的中性影棚背景硬约束 (立绘与脸图逐字相同) */
export const PORTRAIT_BACKGROUND_CONSTRAINT =
  'neutral plain seamless studio backdrop, even soft lighting, no environment, no room, no street, no outdoor scenery'

/**
 * 角色身份一致性段 —— 分 A / B 两段, 因为立绘原 prompt 里【三视图布局句】夹在中间
 * (顺序: …A 段 → layout → B 段…)。★ 抽段必须按【立绘原顺序】切, 否则『逐字不变』会破。
 */
export const PORTRAIT_IDENTITY_SEGMENTS_A: string[] = [
  'character reference sheet, official character design, focusing on the character\'s permanent visual identity (appearance, look, expression, posture, outfit)',
  'do NOT include story-specific props, actions, or objects that only appear in particular scenes (e.g. "front paw rests on a red button" is a plot moment, not a permanent feature),',
  'AGE ANCHOR: if a numeric age is mentioned (e.g. "25 years old", "around 30"), pin the character to that exact integer; if vague ("young", "middle-aged"), default to 25-30 for protagonist or elderly for aged roles; do NOT free-render into 50+ when "around 30" is given;',
]

/**
 * 身份一致性段 B (layout 之后那段)
 * ★ msg-20261210-045: 'showing the same …' 那句移出去了 —— 立绘用
 *   PORTRAIT_FULL_BODY_CONSISTENCY (含 hairstyle + outfit, 原句逐字),
 *   脸图用 PORTRAIT_FACE_CONSISTENCY (只讲脸 —— 脸图不画服装)。
 *   ★ 段序与文案与改动前逐字一致 ⇒ 角色立绘 prompt 不变。
 */
export const PORTRAIT_IDENTITY_SEGMENTS_B: string[] = [
  'consistent character design across all views',
  'high quality, detailed illustration, professional character art',
]

/** ★ 唯一允许不同的一句: 三视图布局 (角色立绘) */
export const PORTRAIT_LAYOUT_FULL_BODY =
  'layout: large full-body portrait on left, three-view figures (front/side/back) on right'

/**
 * ★ msg-20261210-045: 面部三视图的构图口径 —— 【颈部以上头肩】+ 恰好三角度 + 禁背面视图。
 *
 * 【为什么】(2026-12-10 用户实机: face_sheet id=958 生成成了【全身四人转面】)
 *   ① 旧布局句 'the same character face from front, three-quarter and side view, showing the same
 *      facial features, hairstyle and outfit in every view' —— 要求『发型 + 服装』在每个角度都在
 *      ⇒ 必然是全身/半身构图; ★ 旧 prompt 里没有任何『裁到颈部以上 / 不要全身 / 不要背面』的硬约束
 *      ⇒ 模型照着全身参考图画了全身, 还自行补了背面视图。
 *   ② 参考图句 'the reference image is the full body character sheet of the same character'
 *      ⇒ 参考图对构图有支配力 ⇒ 构图硬约束必须【放在它后面】才能压过它。
 *
 * 【写法铁律】: 写成【画面本身】的描述, 不写条目清单; ★ 不用 'closeup' 这类会诱发大特写的措辞。
 */
export const PORTRAIT_LAYOUT_FACE_SHEET =
  'layout: three head-and-shoulders views of the same character face, cropped just above the collarbone so that only the head, neck and shoulders are visible while the rest of the body stays out of frame, the three views are the front view, the three-quarter view and the side view, exactly three views, no back view and no fourth angle'

/** 面部三视图的一致性句 (只讲脸 —— 立绘那版含 outfit, 脸图不能带) */
export const PORTRAIT_FACE_CONSISTENCY = 'showing the same facial features across all three views'

/** 角色立绘的一致性句 (原句逐字保留 ⇒ 立绘 prompt 逐字不变) */
export const PORTRAIT_FULL_BODY_CONSISTENCY =
  'showing the same facial features, hairstyle and outfit in every view'

/** 参考图在脸图里的用途限定 (放在参考图句之后、构图硬约束之前 ⇒ 构图硬约束权重更高) */
export const PORTRAIT_FACE_REFERENCE_USE_NOTE =
  'use the reference image only to confirm the identity of the face; the framing of this sheet is defined below'

/**
 * ★ msg-20261210-045: 面部三视图的最终 prompt 组装 (纯函数)。
 *   端点与断言【共用这一个函数】⇒ 断言判定的就是真正送模型的那一串 (AC1 要求)。
 */
export function buildFaceSheetPrompt(opts: {
  name: string
  identitySegments?: string | null | undefined
  styleTokens?: string | null | undefined
  aestheticTokens?: string | null | undefined
  ageAnchorTokens?: string | null | undefined
  referenceNote?: string | null | undefined
}): string {
  return [
    opts.name,
    opts.identitySegments,
    opts.referenceNote,
    PORTRAIT_FACE_REFERENCE_USE_NOTE,
    PORTRAIT_BACKGROUND_CONSTRAINT,
    ...buildPortraitSharedSegments({
      styleTokens: opts.styleTokens,
      aestheticTokens: opts.aestheticTokens,
      ageAnchorTokens: opts.ageAnchorTokens,
    }),
    // ★ 构图硬约束放在最后 ⇒ 压过前面的『参考图是全身角色图』
    PORTRAIT_LAYOUT_FACE_SHEET,
    PORTRAIT_FACE_CONSISTENCY,
    ...buildPortraitTrailingSegments(),
  ].filter(Boolean).join(', ')
}

/**
 * 角色立绘 与 面部三视图 共用的【画风 token 段 + 角色美学 + 年龄锚点 + 背景硬约束 + 身份一致性段】。
 * ★ 两个端点调用同一个函数 ⇒ 逐字相同 (AC2)。
 */
export function buildPortraitSharedSegments(opts: {
  styleTokens?: string | null | undefined
  aestheticTokens?: string | null | undefined
  ageAnchorTokens?: string | null | undefined
}): string[] {
  return [
    opts.styleTokens || '',
    opts.aestheticTokens || '',
    opts.ageAnchorTokens || '',
    ...PORTRAIT_IDENTITY_SEGMENTS_A,
  ].filter(Boolean)
}

/** layout 之后那段 (立绘与脸图逐字相同) */
export function buildPortraitTrailingSegments(): string[] {
  return [...PORTRAIT_IDENTITY_SEGMENTS_B]
}
