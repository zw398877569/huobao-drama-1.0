// ★ msg-20261205-016 项1 —— 过渡镜 permanent 剔人物外貌项 (纯函数, 零 import)
//
// 【为什么需要它】
//   assemble 层 (prompt-templates/minimax-h3.ts / general.ts) 早就把过渡镜 permanent 里的
//   character_traits 剔掉了再拼进 image_prompt (Sprint 33 T5 / 追加单5),
//   但【落库的 image_prompt_permanent 列本身】一直是原样写入的。
//   ⇒ 现在生图安全 (走 assemble 后的 image_prompt), 但 permanent 列里还留着人物外貌;
//     将来任何【直接读 permanent 拼 prompt】的新路径 (或让 LLM 重跑 step2 覆盖 permanent)
//     都会让过渡镜长出人脸 → 破坏「0 镜第二张脸」这条硬约束。
//
// 【本模块解决什么】
//   只把 permanent.character_traits 里【属于人物外貌】的条目剔掉,
//   场景 / 光线 / 色调 / 空间描述 (LLM 偶尔塞进 character_traits 的场景 trait) 一字不动。
//   ★ 判定全部是本地规则 —— 零 LLM 调用、零网络、零扣费。
//   ★ 纯函数 + 零 import ⇒ 断言台可离线机械判定 (AC5)。

export interface PermanentTrait {
  category?: string
  value?: string
}

export interface PermanentPromptLike {
  character_traits?: PermanentTrait[]
}

export interface StripPersonAppearanceOptions {
  /** 本集角色的 appearance_permanent 原文字 (逗号/竖线分隔的 "category: value" 串) */
  characterAppearances?: Array<string | null | undefined>
}

/**
 * 只属于人物外貌的 category。
 * ★ prompt 规范 (general.ts / minimax-h3.ts 的字段分工说明) 明确:
 *   场景氛围归 scene_aesthetic, character_traits 只放物理外貌 → 这 5 个 category 出现即人物项。
 *   ⚠️ 实测 LLM 偶尔把场景描述塞进 character_traits, 但只塞 body (见下方 body 判定),
 *      这 5 个 category 在生产数据里 100% 是人物外貌。
 */
const PERSON_ONLY_CATEGORIES = new Set(['gender', 'age', 'face', 'hair', 'outfit'])

/**
 * 人物体貌特征词 —— 用来判 body / 未知 category 里「这句写的是人的身材」还是「这句写的是场景」。
 * ★ 只收 2 字以上的词 (单字如「发」「手」在场景描述里太常见 → 误杀风险大)。
 */
const PERSON_APPEARANCE_MARKERS = [
  // 体格
  '身高', '体型', '体态', '身材', '身形', '身段', '高挑', '高大', '娇小', '瘦削', '魁梧', '匀称',
  '偏瘦', '偏胖', '胖瘦', '肌肉', '含胸', '驼背', '前倾', '比例', '肩', '腰', '胯', '腿', '脚踝',
  // 面部五官
  '脸颊', '眉眼', '眉毛', '眼睛', '眼尾', '双眸', '唇线', '嘴唇', '下巴', '前额', '面部', '五官',
  '容貌', '长相', '相貌', '面容', '皮肤', '肤色', '皱纹', '雀斑', '胡须', '胡子', '络腮',
  // 发型
  '发型', '头发', '发色', '马尾', '短发', '长发', '刘海', '碎发', '发丝', '发髻',
  // 穿着 (给未知 category 兜底)
  '制服', '上衣', '西装', '衬衫', '连衣裙', '外套', '领口', '袖口', '袖子', '长裤', '短裤',
  '工装', '夹克', '背心', '围裙', '披肩', '围巾', '项链', '耳环', '眼镜', '帽子', '鞋',
  '佩戴', '穿着', '挂绳', '工牌位',
]

/**
 * 场景 / 环境描述词 —— 只在【person-only category 下】用来保护场景描述不被误剔。
 * ★ 同时含人物特征词时不算场景 (如 "纯画外音，无实体面部造型" → 面部 → 仍算人物项)。
 */
const SCENE_DESCRIPTION_MARKERS = [
  '无人', '空置', '空无', '画外音', '无实体', '台面', '工位', '桌面', '屏光', '屏幕光',
  '质感', '色调', '光影', '氛围', '构图', '背景', '环境', '台灯', '冷蓝', '暖黄', '复古',
]

/** 归一化: 去空白 + 去常见标点 (只用于比较, 不改落库文本) */
export function normalizeTraitText(input: string | null | undefined): string {
  return (input || '')
    .replace(/[\s\u3000]/g, '')
    .replace(/[，。、；：！？…·「」『』（）()《》〈〉""''\-—_/\\]/g, '')
}

/**
 * 把 characters.appearance_permanent 原文字拆成一个个 trait value。
 *   "gender: 女性 | age: 约28-32岁 | body: 中等身高偏瘦" → ["女性", "约28-32岁", "中等身高偏瘦", ...]
 */
export function extractAppearanceTraitValues(appearance: string | null | undefined): string[] {
  const raw = (appearance || '').trim()
  if (!raw) return []
  const values: string[] = []
  for (const part of raw.split(/[|｜\n]/)) {
    const seg = part.trim()
    if (!seg) continue
    const colon = seg.indexOf(':')
    if (colon >= 0) {
      const value = seg.slice(colon + 1).trim()
      if (value) values.push(value)
    }
    values.push(seg)
  }
  return values
}

/**
 * trait value 与角色外貌档案是否重合 —— 「这句写的是这个角色」的最强证据。
 * ★ 档案原文字很长 (整张角色卡), 所以只跟【逐条 trait value】比, 不跟整张卡比。
 */
export function valueOverlapsAppearance(
  value: string | null | undefined,
  appearances: Array<string | null | undefined>,
): boolean {
  const nv = normalizeTraitText(value)
  if (nv.length < 4) return false
  for (const appearance of appearances || []) {
    for (const traitValue of extractAppearanceTraitValues(appearance)) {
      const na = normalizeTraitText(traitValue)
      if (na.length < 4) continue
      if (na === nv) return true
      if (na.includes(nv) && nv.length / na.length >= 0.6) return true
      if (nv.includes(na) && na.length / nv.length >= 0.6) return true
    }
  }
  return false
}

/** 这一条 trait 是不是「人物外貌项」? */
export function isPersonAppearanceTrait(
  trait: PermanentTrait | null | undefined,
  opts: StripPersonAppearanceOptions = {},
): boolean {
  const value = (trait?.value || '').trim()
  if (!value) return false
  const category = (trait?.category || '').trim().toLowerCase()

  // ① 与本集角色外貌档案重合 → 一定是这个人物的外貌
  if (valueOverlapsAppearance(value, opts.characterAppearances || [])) return true

  const hasPersonMarker = PERSON_APPEARANCE_MARKERS.some(m => value.includes(m))
  const hasSceneMarker = SCENE_DESCRIPTION_MARKERS.some(m => value.includes(m))

  // ② gender/age/face/hair/outfit → 人物项
  //    ⚠️ 但若这条明显在写场景 (且不含任何人物特征词) → 保守保留, 免得把场景描写一起删了
  if (PERSON_ONLY_CATEGORIES.has(category)) {
    if (hasSceneMarker && !hasPersonMarker) return false
    return true
  }

  // ③ body / 未知 category → 看文本本身像不像人物外貌 (LLM 偶尔把场景描述塞进 body)
  if (hasPersonMarker) return true
  return false
}

/**
 * 剔掉 permanent.character_traits 里的人物外貌项。
 *
 * ★ 只删【人物外貌条目】, 其他一律原样保留:
 *   - scene_aesthetic / shot_type_ref / angle / movement 一个字节都不改
 *   - 场景类 trait (category=body 但写的是场景) 也一条不删
 *   - character_traits 字段本身保留 (剔干净后是空数组, 不是空对象 / 不删字段)
 * ★ 返回新对象, 不改入参 (调用方自己决定写不写库)。
 */
export function stripPersonAppearanceTraits<T extends PermanentPromptLike>(
  permanent: T | null | undefined,
  opts: StripPersonAppearanceOptions = {},
): { permanent: T; removed: PermanentTrait[] } {
  if (!permanent || !Array.isArray(permanent.character_traits)) {
    return { permanent: permanent as T, removed: [] }
  }
  const traits = permanent.character_traits
  const kept: PermanentTrait[] = []
  const removed: PermanentTrait[] = []
  for (const trait of traits) {
    if (isPersonAppearanceTrait(trait, opts)) removed.push(trait)
    else kept.push(trait)
  }
  if (removed.length === 0) return { permanent, removed: [] }
  return {
    permanent: { ...permanent, character_traits: kept } as T,
    removed,
  }
}

export interface StripTransitionOptions extends StripPersonAppearanceOptions {
  /** 本镜是不是过渡镜 (is_transition=true) —— 只有过渡镜才剔人物外貌项 */
  isTransition: boolean
}

/**
 * 【落库口径的单一入口】只在过渡镜时剔人物外貌项。
 * ★ 普通镜 (isTransition=false) 原样返回 —— 调用方不可能误伤主体镜 (AC2)。
 */
export function stripTransitionPersonAppearanceTraits<T extends PermanentPromptLike>(
  permanent: T | null | undefined,
  opts: StripTransitionOptions,
): { permanent: T; removed: PermanentTrait[] } {
  if (!opts.isTransition) return { permanent: permanent as T, removed: [] }
  return stripPersonAppearanceTraits(permanent, opts)
}
