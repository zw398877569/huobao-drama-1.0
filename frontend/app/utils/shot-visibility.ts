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
  // ★ msg-20261210-047 (AC4): 补词 —— 颈/脖颈/颈项/喉咙/下颌/锁骨/肩胛 归入【身体】部位线索。
  //   补完之后『描述只提颈项』的镜头判为『拍得到身体、拍不到脸』⇒ face 段被裁 (AC2)。
  //   ★ face 组里的『颈侧/侧脸』保留 —— 侧脸可见, 脸确实在画面里。
  { category: 'body', re: /手|指|掌|腕|臂|肩|肘|腿|膝|腰|背|指节|手腕|脚踝|颈|脖颈|颈项|喉咙|下颌|锁骨|肩胛/ },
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
 * ★ msg-20261210-047 (AC1): 本镜【拍得到脸】吗?
 *
 * 【为什么要单独判】
 *   resolveVisibleCategories 返回 null 有【两种】含义, 现在混在一起:
 *     ① 人物整体入画 (全景/中景/近景, 或描述里写『全身』) ⇒ 维持现状 (全档案)
 *     ② 特写但描述里【没有任何可识别部位线索】⇒ ★ 本镜拍不到脸
 *   ② 那种镜 (镜27 拍颈项 / 镜9 侧身挤入门内 / 镜26 脸被人皮罩住) 不该再注入
 *   档案的 face 段 —— 复述『翠色鬼脸 / 满口锯齿状尖牙』既会触发内容审核, 又和
 *   『拍的是颈项』对不上; ★ 身份交给参考图里的全身立绘 / 面部三视图承担。
 *
 * @returns true = 拍得到脸 (注入 face 段); false = 拍不到脸 (不注入)
 */
export function isFaceVisibleInShot(opts: {
  shotType?: string | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
}): boolean {
  const shotType = String(opts?.shotType || '').trim()
  // ① 判不出景别 / 非特写 ⇒ 人物整体入画 ⇒ 维持现状 (全档案)
  if (!shotType) return true
  if (!CLOSEUP_SHOT_TYPES.some(t => shotType.includes(t))) return true
  const text = `${opts?.description || ''} ${opts?.action || ''}`
  if (!text.trim()) return true
  // ② 特写 ⇒ 只看【脸部位线索】有没有命中。
  //   ★ 注意: 描述里写『全身 / 整个人』不等于脸可见 (镜26: 人皮覆盖全身, 脸被罩住) ⇒ 不看 WHOLE_PERSON_PATTERN。
  const faceGroup = PART_CLUE_GROUPS.find(g => g.category === 'face')
  return !!(faceGroup && faceGroup.re.test(text))
}

/**
 * ★ msg-20261210-047 (AC2): 按【本镜拍得到脸】决定要不要保留档案的 face 段。
 *   拍不到脸 ⇒ 去掉 'face: …' 段 (其它维度维持现状)。
 */
export function applyFaceVisibilityToAppearance(
  text: string | null | undefined,
  opts: {
    shotType?: string | null | undefined
    description?: string | null | undefined
    action?: string | null | undefined
  },
): string {
  const raw = String(text || '').trim()
  if (!raw) return raw
  if (isFaceVisibleInShot(opts)) return raw
  const parts = raw.split(/[|｜\n]/)
  const kept: string[] = []
  for (const part of parts) {
    const seg = part.trim()
    if (!seg) continue
    const colon = seg.indexOf(':')
    if (colon < 0) { kept.push(seg); continue }
    const cat = seg.slice(0, colon).trim().toLowerCase()
    if (cat === 'face') continue
    kept.push(seg)
  }
  return kept.join(' | ')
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

// ─── ⑥ 本镜可见度四档（msg-20261211-002 · 单一事实源） ─────────────────────────
//
// 【为什么】(PM 单 msg-20261211-002:『本镜拍得到什么』要有单一事实源)
//   既有判定 (resolveVisibleCategories) 只在【特写 + 部位线索命中】时才裁, 其余一律「判不出 ⇒ 不裁」。
//   ⇒ 背影镜 (ep40 镜3:『女子的完整背影…』) 照样把档案的『翠色鬼脸、满口锯齿』整段带进 prompt;
//     窗后剪影镜 (镜12 / 镜13 的画皮女) 也一样 —— 同一根因产生了多个症状。
//   ⇒ 本段把口径升级为【可见度四档】: 全身正面 / 背影侧影 / 剪影窗影 / 纯道具。
//
// 【四档 ⇒ 可见外貌维度】
//   face_visible       全身正面 / 脸部可见   ⇒ 全部维度 (gender/age/face/hair/body/outfit)
//   back_side_partial 背影 / 侧影 / 局部     ⇒ 不给 face（保留发型/身形/衣着/性别年龄）
//   silhouette         剪影 / 窗影           ⇒ 只留【轮廓与姿态】(gender/age/body)
//   prop_only          纯道具 / 画面无人      ⇒ 不写任何人物词（可见维度 = 空）
//   unknown            判不出                ⇒ visibleCategories = null ⇒【不裁】（保守, 零回归）
//
// ★ 不对称性（沿用 qa-20261210-002 的纪律）: 漏判 = 画面没按分档画（可再修）;
//   误判 = 正常镜被改坏（角色立绘/身份被摘掉）⇒ 拿不准一律不判（判不出 ⇒ 不裁）。
//
// ★ 本段零 import（纯函数）⇒ 可离线断言; 前后端两份实现必须【逐字同语义】
//   （033 单的既有约定: 两份实现 + 断言逐条比对, 防漂移）。
// ★ 档位判定【只看画面描述 + 动作】, 不看台词/result（与既有判据同源）。

/** 本镜可见度档位 */
export type ShotVisibilityTier = 'face_visible' | 'back_side_partial' | 'silhouette' | 'prop_only' | 'unknown'

export interface VisibilityTierResult {
  /** 档位 */
  tier: ShotVisibilityTier
  /** 本镜（或本角色）拍得到的外貌维度; null = 判不出 ⇒ 不裁 */
  visibleCategories: PermanentTraitCategory[] | null
}

/** 纯道具 / 画面无人（整镜级） */
const TIER_NO_PERSON_PATTERN = /画面中?没有人物|屋内没有人物|屋内空无一人|空无一人|没有人物|不见人物|没有完整人影|人物尚未入画|没有人影/

/** 背影 / 侧影（身体朝向; ★ 不含『侧脸』—— 侧脸是【脸可见】） */
const TIER_BACK_SIDE_PATTERN = /背影|背对|背身|侧身|转身离去/

/** 视线动词: 它后面的『背影/轮廓』说的是【别人】, 不是本角色 */
const TIER_GAZE_PATTERN = /紧盯|盯住|凝视|望着|看向|注视|窥视|窥|追看|看着|目睹|端详/

/** 剪影 / 投影式呈现（人物被画成轮廓）—— 与 qa-20261210-002 的呈现方式判定同口径 */
const TIER_SILHOUETTE_NOUN_PATTERN = /剪影|轮廓|虚影|silhouette|shadow/i
const TIER_SILHOUETTE_VERB_PATTERN = /映在|映于|映出|投在|投到|投出|印在|印出|衬在|衬出|透过|显现在|透出|勾勒|勾出/
const TIER_SILHOUETTE_MEDIA_PATTERN = /窗纸|纸窗|窗纱|纱窗|屏风|布帘|纱帘|门帘|纸门|窗玻璃|窗户玻璃/
const TIER_SILHOUETTE_PERSON_PATTERN = /女|她|他|男|人|女子|男子|人物|妇人|少女|少年|\bwoman\b|\bman\b|\bperson\b|\bfigure\b/i
/** 排除语境（照 002 单: 照片 / 反射 / 光影边缘 ⇒ 不是剪影） */
const TIER_SILHOUETTE_EXCLUDE_PATTERN = /照片|合影|相片|图片|墙上|背面|窗外|墙外|门外|镜中|镜里|霓虹|硬币|月光|侧光|逆光|背光|顶光|轮廓光|屏光|台灯|灯光|光线|光影|暖光|冷光|昏黄|晨光|暮光|阳光/

/** 脸部可见的线索（与既有 face 部位线索同口径: 侧脸/颈侧也算脸可见） */
const TIER_FACE_PATTERN = /脸|面孔|面庞|眉|眼|眸|唇|牙|齿|腮|颧|吻|颈侧|侧脸/

/** 局部特写里【身体】部位的线索（含 msg-20261210-047 补的 颈/锁骨 等） */
const TIER_BODY_PATTERN = /手|指|掌|腕|臂|肩|肘|腿|膝|腰|背|指节|手腕|脚踝|颈|脖颈|颈项|喉咙|下颌|锁骨|肩胛/
/** 【发型】线索 */
const TIER_HAIR_PATTERN = /头发|长发|短发|刘海|发髻|鬓|鬓角|发丝|发梢/
/** 【衣着】线索 */
const TIER_OUTFIT_PATTERN = /鞋|靴|足尖|鞋面|鞋跟|袖口|袖|衣角|衣摆|领口|裙摆|裙/

/** 全部维度 */
const TIER_ALL_CATEGORIES: PermanentTraitCategory[] = ['gender', 'age', 'face', 'hair', 'body', 'outfit']
/** 剪影档: 只留【轮廓与姿态】 */
const TIER_SILHOUETTE_CATEGORIES: PermanentTraitCategory[] = ['gender', 'age', 'body']
/** 背影 / 侧影 / 局部: 不给 face, 但发型/身形/衣着/性别年龄留着 */
const TIER_BACK_SIDE_CATEGORIES: PermanentTraitCategory[] = ['gender', 'age', 'hair', 'body', 'outfit']

function tierSplitClauses(text: string): string[] {
  return String(text || '')
    .split(/[，,。；;、！!？?\n]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

/**
 * 这一句是不是【把人物画成剪影/投影】的句子（与 qa-20261210-002 的投影式口径一致）。
 * @param personSubject 指定角色名时, 只认『这句里点了这个角色』的投影句
 */
function tierIsSilhouetteClause(clause: string, personSubject?: string): boolean {
  const c = String(clause || '')
  if (!c) return false
  if (!TIER_SILHOUETTE_NOUN_PATTERN.test(c)) return false
  if (personSubject) {
    if (!c.includes(personSubject)) return false
  } else if (!TIER_SILHOUETTE_PERSON_PATTERN.test(c)) {
    return false
  }
  if (TIER_SILHOUETTE_EXCLUDE_PATTERN.test(c)) return false
  const hasProjection = TIER_SILHOUETTE_VERB_PATTERN.test(c)
    || (TIER_SILHOUETTE_MEDIA_PATTERN.test(c) && c.includes('的'))
  return hasProjection
}

/** 文本里有没有【这个角色自己的】背影/侧影（排除『他在盯着别人的背影』这种） */
function tierHasOwnBackSide(text: string): boolean {
  for (const clause of tierSplitClauses(text)) {
    const m = clause.match(TIER_BACK_SIDE_PATTERN)
    if (!m || typeof m.index !== 'number') continue
    // 视线动词在前 ⇒ 这个『背影』说的是别人, 不是本角色
    if (TIER_GAZE_PATTERN.test(clause.slice(0, m.index))) continue
    return true
  }
  return false
}

/** 文本里能判出的部位维度 */
function tierPartCategories(text: string): PermanentTraitCategory[] {
  const cats = new Set<PermanentTraitCategory>()
  if (TIER_FACE_PATTERN.test(text)) cats.add('face')
  if (TIER_HAIR_PATTERN.test(text)) cats.add('hair')
  if (TIER_BODY_PATTERN.test(text)) cats.add('body')
  if (TIER_OUTFIT_PATTERN.test(text)) cats.add('outfit')
  return [...cats]
}

/**
 * ★ msg-20261211-002: 本镜【可见度档位】（整镜级, 不区分角色）。
 * @returns tier = 档位; visibleCategories = 可见外貌维度（null = 判不出 ⇒ 不裁）
 */
export function resolveVisibilityTier(opts: {
  shotType?: string | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
}): VisibilityTierResult {
  const text = `${opts?.description || ''} ${opts?.action || ''}`
  if (!text.trim()) return { tier: 'unknown', visibleCategories: null }
  if (TIER_NO_PERSON_PATTERN.test(text)) return { tier: 'prop_only', visibleCategories: [] }
  if (tierSplitClauses(text).some(c => tierIsSilhouetteClause(c))) {
    return { tier: 'silhouette', visibleCategories: [...TIER_SILHOUETTE_CATEGORIES] }
  }
  if (tierHasOwnBackSide(text)) {
    return { tier: 'back_side_partial', visibleCategories: [...TIER_BACK_SIDE_CATEGORIES] }
  }
  if (TIER_FACE_PATTERN.test(text)) {
    return { tier: 'face_visible', visibleCategories: [...TIER_ALL_CATEGORIES] }
  }
  const shotType = String(opts?.shotType || '').trim()
  if (shotType && CLOSEUP_SHOT_TYPES.some(t => shotType.includes(t))) {
    const parts = tierPartCategories(text).filter(c => c !== 'face')
    if (parts.length) {
      return {
        tier: 'back_side_partial',
        visibleCategories: [...new Set([...parts, 'age', 'gender'])] as PermanentTraitCategory[],
      }
    }
    // ★ 特写但【没有部位线索】⇒ 脸拍不到（msg-20261210-047 的既有分支, 不得回退）
    return {
      tier: 'back_side_partial',
      visibleCategories: TIER_BACK_SIDE_CATEGORIES.filter(c => c !== 'face'),
    }
  }
  return { tier: 'face_visible', visibleCategories: [...TIER_ALL_CATEGORIES] }
}

/**
 * ★ msg-20261211-002: 本镜【可见度档位】（逐角色）。
 *
 * 【为什么要逐角色】同一镜里可以有不同档位:
 *   ep40 镜13 =『纸窗上的女子轮廓始终不动。王生蹲到窗下…』⇒ 画皮女是【剪影档】, 王生是【正常档】。
 *   整镜一个档会把王生的身份也一起裁掉 ⇒ 必须逐角色判。
 *
 * @param characterName  本镜这个角色的名字（用来定位『他出场的句子』）
 * @param characterNames 本镜所有出镜角色名（用来判断谁是描述里没点名的那个人）
 */
export function resolveCharacterVisibilityTier(opts: {
  shotType?: string | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
  characterName?: string | null | undefined
  characterNames?: string[] | null | undefined
}): VisibilityTierResult {
  const text = `${opts?.description || ''} ${opts?.action || ''}`
  if (!text.trim()) return { tier: 'unknown', visibleCategories: null }
  if (TIER_NO_PERSON_PATTERN.test(text)) return { tier: 'prop_only', visibleCategories: [] }

  const name = String(opts?.characterName || '').trim()
  const names = (opts?.characterNames || []).map(n => String(n || '').trim()).filter(Boolean)
  const clauses = tierSplitClauses(text)
  const myClauses = name ? clauses.filter(c => c.includes(name)) : []

  // ① 剪影: 角色名出现在【投影式】句子里（例: 纸上映出贴在缝外的王生轮廓）
  if (name && myClauses.some(c => tierIsSilhouetteClause(c, name))) {
    return { tier: 'silhouette', visibleCategories: [...TIER_SILHOUETTE_CATEGORIES] }
  }
  // ② 剪影: 描述里没点他的名（写的是『女子』）+ 整镜是剪影呈现 + 他是唯一没被点名的出镜角色
  if (name && myClauses.length === 0 && names.length) {
    const unmentioned = names.filter(n => !clauses.some(c => c.includes(n)))
    if (unmentioned.length === 1 && unmentioned[0] === name
      && clauses.some(c => tierIsSilhouetteClause(c))) {
      return { tier: 'silhouette', visibleCategories: [...TIER_SILHOUETTE_CATEGORIES] }
    }
  }

  // ③ 背影 / 侧影（只看他自己出场的句子; 描述里没点他 ⇒ 用整镜文本）
  const scope = myClauses.length ? myClauses.join(' ') : text
  if (tierHasOwnBackSide(scope)) {
    return { tier: 'back_side_partial', visibleCategories: [...TIER_BACK_SIDE_CATEGORIES] }
  }
  // ④ 脸可见
  if (TIER_FACE_PATTERN.test(scope)) {
    return { tier: 'face_visible', visibleCategories: [...TIER_ALL_CATEGORIES] }
  }
  // ⑤ 局部特写
  const shotType = String(opts?.shotType || '').trim()
  if (shotType && CLOSEUP_SHOT_TYPES.some(t => shotType.includes(t))) {
    const parts = tierPartCategories(scope).filter(c => c !== 'face')
    if (parts.length) {
      return {
        tier: 'back_side_partial',
        visibleCategories: [...new Set([...parts, 'age', 'gender'])] as PermanentTraitCategory[],
      }
    }
    return {
      tier: 'back_side_partial',
      visibleCategories: TIER_BACK_SIDE_CATEGORIES.filter(c => c !== 'face'),
    }
  }
  // ⑥ 人物整体入画 ⇒ 全档案（维持现状）
  return { tier: 'face_visible', visibleCategories: [...TIER_ALL_CATEGORIES] }
}

/**
 * ★ msg-20261211-002: 把【既有可见维度】与【四档可见维度】求交集。
 *
 * ★ 既有判定 (resolveVisibleCategories) 的语义一个字都不动（033 / 047 的契约）,
 *   四档只做【更严】的裁剪 ⇒ 取交集 ⇒ 零回归。
 * · existing = null（判不出 ⇒ 不裁）⇒ 取四档的维度（四档也 null 时同样不裁）
 * · 四档 = null（判不出）⇒ 取既有维度
 * · prop_only 的空数组表示『不写任何人物词』⇒ 由调用方显式处理（trimAppearanceTextByVisibility
 *   把空数组当成『不裁』, 所以这里不做特殊处理, 由调用方判 tier）
 */
export function mergeVisibleCategories(
  existing: PermanentTraitCategory[] | null | undefined,
  tier: PermanentTraitCategory[] | null | undefined,
): PermanentTraitCategory[] | null {
  const ex = Array.isArray(existing) ? existing : null
  const tr = Array.isArray(tier) ? tier : null
  if (ex && !ex.length) return tr
  if (tr && !tr.length) return ex
  if (!ex) return tr
  if (!tr) return ex
  const allow = new Set<string>(tr.map(c => String(c).toLowerCase()))
  return ex.filter(c => allow.has(String(c).toLowerCase()))
}
