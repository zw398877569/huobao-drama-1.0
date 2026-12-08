/**
 * ★ msg-20261208-033 —— 「本镜拍得到什么」判据 · 【前端同语义实现】
 *
 * ⚠️ 与 backend/src/utils/shot-visibility.ts 必须保持一致 (两边改动要同步)。
 *
 * 【为什么前端也要一份】
 *   生图侧 (composables/useImageGeneration.ts) 会把角色的【档案外貌文本】
 *   (characters.appearance_permanent) 整段塞进镜头图 prompt ⇒ 拍鞋的特写镜里
 *   会出现「翠色鬼面、满口锯齿、乌黑长发、纤细挺直」这一整套脸与身材
 *   (AC11)。后端裁了 permanent 还不够 —— 前端这条注入路径也要按同一套
 *   「本镜拍得到什么」裁。
 *
 * 【口径一致性】
 *   下方常量与正则与后端逐字相同 (断言脚本 assert-shot-on-screen-033.ts
 *   会比对两边的常量与 fixture 结果, 防漂移)。
 */

/** permanent 维度 (5 维 enum + gender; 不新增任何维度) */
export const PERMANENT_TRAIT_CATEGORIES = ['gender', 'age', 'face', 'hair', 'body', 'outfit'] as const
export type PermanentTraitCategory = (typeof PERMANENT_TRAIT_CATEGORIES)[number]

/** 特写类景别 (只有特写才按「拍得到什么」裁) */
export const CLOSEUP_SHOT_TYPES = ['特写', '微距', '局部特写', '大特写']

/** 全身入画 → 各维度都拍得到 → 不裁 (保守) */
const WHOLE_PERSON_PATTERN = /全身|整个人|完整出现|完整露出|全身入画|全身镜头|全身貌|整个人物/

/** 部位线索 → 该部位对应的 category */
const PART_CLUE_GROUPS: Array<{ category: PermanentTraitCategory; re: RegExp }> = [
  { category: 'face', re: /脸|面孔|面庞|眉|眼|眸|唇|牙|齿|腮|颧|吻|颈侧|侧脸/ },
  { category: 'hair', re: /头发|长发|短发|刘海|发髻|鬓|鬓角|发丝|发梢/ },
  { category: 'body', re: /手|指|掌|腕|臂|肩|肘|腿|膝|腰|背|指节|手腕|脚踝/ },
  { category: 'outfit', re: /鞋|靴|足尖|鞋面|鞋跟|袖口|袖|衣角|衣摆|领口|裙摆|裙/ },
]

/**
 * 本镜【拍得到的外貌维度】。
 * @returns null = 判不出来 / 非特写 / 人物整体入画 ⇒ 【不裁】(保持现状)
 */
export function resolveVisibleCategories(opts: {
  shotType?: string | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
}): PermanentTraitCategory[] | null {
  const shotType = String(opts.shotType || '').trim()
  if (!shotType) return null
  if (!CLOSEUP_SHOT_TYPES.some(t => shotType.includes(t))) return null
  const text = `${opts.description || ''} ${opts.action || ''}`
  if (!text.trim()) return null
  if (WHOLE_PERSON_PATTERN.test(text)) return null
  const groups = new Set<PermanentTraitCategory>()
  for (const g of PART_CLUE_GROUPS) {
    if (g.re.test(text)) groups.add(g.category)
  }
  if (!groups.size) return null
  groups.add('age')
  groups.add('gender')
  return [...groups]
}

/**
 * 按「本镜拍得到什么」裁角色档案外貌文本。
 * ★ 格式 "gender: 女性 | age: 约28岁 | face: 翠色鬼面 | …" ⇒ 按 category 逐段裁。
 */
export function trimAppearanceTextByVisibility(
  text: string | null | undefined,
  visible: PermanentTraitCategory[] | null | undefined,
): string {
  const raw = String(text || '').trim()
  if (!raw) return raw
  if (!visible || !visible.length) return raw
  const allow = new Set(visible.map(v => String(v).toLowerCase()))
  const parts = raw.split(/[|｜\n]/)
  const kept: string[] = []
  let dropped = 0
  for (const part of parts) {
    const seg = part.trim()
    if (!seg) continue
    const colon = seg.indexOf(':')
    if (colon < 0) { kept.push(seg); continue }
    const cat = seg.slice(0, colon).trim().toLowerCase()
    const value = seg.slice(colon + 1).trim()
    if (!value) { kept.push(seg); continue }
    if (!PERMANENT_TRAIT_CATEGORIES.includes(cat as PermanentTraitCategory)) { kept.push(seg); continue }
    if (allow.has(cat)) kept.push(seg)
    else dropped++
  }
  if (!dropped) return raw
  return kept.join(' | ')
}

/** 解析 storyboards.off_screen_speakers 列 (JSON 数组字符串) */
export function parseOffScreenSpeakers(raw: string | null | undefined): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.map(x => String(x || '').trim()).filter(Boolean)
    return []
  } catch {
    return String(raw).split(/[,，;；]/).map(x => x.trim()).filter(Boolean)
  }
}
