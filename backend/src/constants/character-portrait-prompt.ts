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

/** 身份一致性段 B (layout 之后那段) */
export const PORTRAIT_IDENTITY_SEGMENTS_B: string[] = [
  'showing the same facial features, hairstyle and outfit in every view',
  'consistent character design across all views',
  'high quality, detailed illustration, professional character art',
]

/** ★ 唯一允许不同的一句: 三视图布局 */
export const PORTRAIT_LAYOUT_FULL_BODY =
  'layout: large full-body portrait on left, three-view figures (front/side/back) on right'
export const PORTRAIT_LAYOUT_FACE_SHEET =
  'layout: the same character face from front, three-quarter and side view'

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
