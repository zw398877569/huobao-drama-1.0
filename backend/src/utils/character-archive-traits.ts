/**
 * ★ msg-20261210-044 —— 角色档案 (characters.appearance_permanent) 的【维度抽取】(纯函数 · 零 import)
 *
 * 【为什么需要】
 *   面部三视图的 prompt 原本【完全没有角色档案】⇒ 模型只能靠【脸仅约 100px】的全身立绘认人
 *   ⇒ 认不准 ⇒ 自由发挥 ⇒ 画出普通美人脸 + 凭空饰品 (用户 2026-12-10 实机: 画皮女的脸图
 *   变成白皮红唇的普通古装美人、还多一支档案里没有的玉簪)。
 *   ⇒ 脸图 prompt 必须带该角色档案的【face / hair / body】三段原文。
 *
 * 【口径】
 *   · 只取 face / hair / body 三段; ★ 不带 outfit、★ 不带性格。
 *   · ★ 只抽【档案里明确写了维度标签】的段; 抽不出就返回空 (不做关键词猜测、不编造)。
 *   · 档案原文逐字保留 (不改写用户的档案)。
 */

export interface CharacterArchiveTraits {
  face: string[]
  hair: string[]
  body: string[]
  /** ★ 仅用于内部核对 (本单不把 outfit / 性格带进 prompt) */
  outfit: string[]
  age: string[]
  gender: string[]
  /** 其它未分类的段落 */
  other: string[]
}

/** 档案里维度标签的拼写变体 */
const DIMENSION_ALIASES: Record<string, keyof Omit<CharacterArchiveTraits, 'other'>> = {
  face: 'face', facial: 'face', faces: 'face',
  hair: 'hair', hairstyle: 'hair',
  body: 'body', physique: 'body',
  outfit: 'outfit', clothing: 'outfit', costume: 'outfit',
  age: 'age',
  gender: 'gender',
}

/**
 * 从档案原文里按维度标签抽段。
 * @param permanent characters.appearance_permanent 原文
 */
export function extractCharacterArchiveTraits(permanent: string | null | undefined): CharacterArchiveTraits {
  const out: CharacterArchiveTraits = { face: [], hair: [], body: [], outfit: [], age: [], gender: [], other: [] }
  const raw = String(permanent || '')
  if (!raw.trim()) return out
  // 档案是 '维度: 内容' 的分段文本; 分隔符常见 ' | ' 或换行
  const chunks = raw.split(/\s*\|\s*|\n+/).map(s => s.trim()).filter(Boolean)
  for (const chunk of chunks) {
    const m = /^([A-Za-z_]+)\s*:\s*([\s\S]*)$/.exec(chunk)
    if (!m) { out.other.push(chunk); continue }
    const key = DIMENSION_ALIASES[m[1].toLowerCase()]
    const value = m[2].trim()
    if (!value) continue
    if (key) out[key].push(value)
    else out.other.push(chunk)
  }
  return out
}

/**
 * ★ 只给【face / hair / body】三段 —— 拼成 prompt 里的一段文本。
 *   ★ 不含 outfit / 性格 (PM 2026-12-10 拍板)。
 * @returns 形如 'face: … | hair: … | body: …' 的原文串; 三段都没有 ⇒ 空串
 */
export function archiveIdentitySegments(permanent: string | null | undefined): string {
  const t = extractCharacterArchiveTraits(permanent)
  const parts: string[] = []
  if (t.face.length) parts.push(`face: ${t.face.join(' ')}`)
  if (t.hair.length) parts.push(`hair: ${t.hair.join(' ')}`)
  if (t.body.length) parts.push(`body: ${t.body.join(' ')}`)
  return parts.join(' | ')
}

/** 逐段列出 (给『被拒时告诉用户是档案哪一段』用) */
export function archiveIdentitySegmentList(permanent: string | null | undefined): string[] {
  const t = extractCharacterArchiveTraits(permanent)
  const out: string[] = []
  if (t.face.length) out.push(`face 段: ${t.face.join(' ')}`)
  if (t.hair.length) out.push(`hair 段: ${t.hair.join(' ')}`)
  if (t.body.length) out.push(`body 段: ${t.body.join(' ')}`)
  return out
}
