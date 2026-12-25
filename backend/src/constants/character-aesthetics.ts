/**
 * 角色美学维度 — 与 drama.style (剧集整体美术风格) 独立
 *
 * 设计动机 (2026-09-23 PM msg-20260923-002 fix #2):
 *   drama.style      控制"画风/镜头语言" (写实/动漫/电影感/水墨)
 *   characterAesthetic 控制"角色美学" (东亚脸/欧美脸/中性)
 *   之前 commit 93e3e81 把东亚锚硬绑进 realistic preset 是 dirty hack,
 *   现在独立维度让两者解耦 (用户能选"写实+东亚脸"或"写实+欧美脸"等组合)
 *
 * 注入位置:
 *   - src/routes/characters.ts 角色立绘模板 (imagePrompt)
 *   - src/agents/tools/storyboard-tools.ts 分镜 imagePrompt + videoPrompt charRoles
 *   注入方式: 在 stylePreset.positiveCharacterTokens 之后拼接此 token
 *
 * 兼容性:
 *   - character_aesthetic nullable, 默认 NULL → fallback 'neutral'
 *   - neutral = 空 token, 不注入任何额外提示, 模型自由发挥 → 等价于 93e3e81 之前的现状
 *
 * ★ msg-20261224-007 (角色美学 v2 本体): 3 档 → 4 档 + 维度映射 + 冲突词
 *   · 既有 3 档的 slug / label / hint / tokens 【逐字不变】(新增字段只是补挂上去)。
 *   · 新增第 4 档「棱角硬朗」(slug 'angular-sharp')。
 *   · 每档带 dimensions (维度 → 该档里的那一句) ⇒ note 命中某维时只删那一句 (轻量降权)。
 *   · 每档带 keywords (该档能被自由文本命中的词) + conflictWords (与该档相冲的画风词子集)。
 */

/** 角色美学维度 (全局 ≤6 维 —— AC8: 棱角 / 柔和 / 粗粝 / 通透 / 异化 / 沧桑) */
export type CharacterAestheticDim =
  | 'angular'      // 棱角
  | 'soft'         // 柔和
  | 'rugged'       // 粗粝
  | 'clear'        // 通透
  | 'alienated'    // 异化
  | 'weathered'    // 沧桑

export interface CharacterAestheticDimension {
  /** 维度 slug (对应 AESTHETIC_DIMENSIONS 的一条) */
  dim: CharacterAestheticDim
  /** 该维度在这个档位里对应的句子 —— 降权时【只删这一句】, 整句逐字来自 tokens */
  sentence: string
}

export type CharacterAesthetic = 'east-asian' | 'western' | 'neutral' | 'angular-sharp' | 'soft-cool' | 'weathered-rough'

export interface CharacterAestheticOption {
  slug: CharacterAesthetic
  label: string
  /** 正向提示词 token, 注入 imagePrompt (不注入时为空串) */
  tokens: string
  hint?: string
  /** 该档能被自由文本命中的词 (命中 ⇒ 降权: 删该维度对应的那一句) */
  keywords: string[]
  /** 与该档相冲的词 (画风冲突词全集的子集) —— 只警告, 不自动剥词 */
  conflictWords: string[]
  /** 维度 → 该档里对应的那一句 (轻量降权用) */
  dimensions: CharacterAestheticDimension[]
}

/**
 * ★ msg-20261224-007: 维度词表 (≤6 维) —— note 里命中某维 ⇒ 删掉档位 token 里该维那一句。
 *   ★ 只扫【自由文本】(note), 不扫档位 token 本身。
 */
export const AESTHETIC_DIMENSIONS: Array<{ dim: CharacterAestheticDim; label: string; keywords: string[] }> = [
  {
    dim: 'angular',
    label: '棱角',
    keywords: ['棱角', '硬朗', '硬派', '刚硬', '锐利', '锋利', '骨相硬', '轮廓硬', '方脸', 'angular', 'sharp', 'defined jaw'],
  },
  {
    dim: 'soft',
    label: '柔和',
    keywords: ['柔和', '温润', '柔美', '温柔', '圆润', 'soft', 'gentle', 'delicate', 'rounded'],
  },
  {
    dim: 'rugged',
    label: '粗粝',
    keywords: ['粗粝', '粗糙', '粗犷', '糙', 'rugged', 'rough', 'coarse', 'grainy'],
  },
  {
    dim: 'clear',
    label: '通透',
    keywords: ['通透', '清透', '干净', '透亮', '光洁', 'clear', 'crisp', 'clean', 'translucent'],
  },
  {
    dim: 'alienated',
    label: '异化',
    keywords: ['异化', '非人', '怪物', '鬼', '妖', 'alienated', 'inhuman', 'monstrous'],
  },
  {
    dim: 'weathered',
    label: '沧桑',
    keywords: ['沧桑', '风霜', '老态', '饱经风霜', '阅历', 'weathered', 'aged', 'timeworn'],
  },
]

export const CHARACTER_AESTHETICS: CharacterAestheticOption[] = [
  {
    slug: 'east-asian',
    label: '东亚脸',
    hint: '国内短剧/都市言情/东亚审美',
    tokens: 'East Asian facial features, soft jawline, smooth skin texture, almond-shaped eyes, black or dark brown hair',
    // ★ msg-20261224-007: 既有 3 档的 tokens 一字未动, 只补挂新字段。
    keywords: ['东亚脸', '东亚', 'east asian', 'asian'],
    conflictWords: ['anime', '二次元', '卡通', 'cartoon', '赛博朋克', 'cyberpunk'],
    dimensions: [
      // ★ tokens 里逐字对应 (不含标点) ⇒ 降权时只删这一段, 其余保留。
      { dim: 'soft', sentence: 'soft jawline' },
      { dim: 'clear', sentence: 'smooth skin texture' },
    ],
  },
  {
    slug: 'western',
    label: '欧美脸',
    hint: '欧美剧/西部片/异域题材',
    tokens: 'Western European facial features, defined jawline, light skin tone, varied eye colors, varied hair colors',
    keywords: ['欧美脸', '欧美', '西方', 'western', 'caucasian', 'european'],
    conflictWords: ['水墨', 'ink wash', '国画', '水彩', 'watercolor'],
    dimensions: [
      { dim: 'angular', sentence: 'defined jawline' },
      { dim: 'clear', sentence: 'light skin tone' },
    ],
  },
  {
    slug: 'neutral',
    label: '中性',
    hint: '不强制美学, 让模型自由发挥',
    tokens: '',
    keywords: ['中性', '不指定', 'neutral'],
    conflictWords: [],
    dimensions: [],
  },
  {
    // ★ msg-20261225-019: 新增修饰档「柔和清冷」—— 族无关, 任一族都能叠。
    //   008 定稿口径 (C6 五条硬约束) 逐条对照:
    //     ① 不写发色/瞳色 ② 不写年龄 ③ 不与 face 维同义 (只写渲染/材质, 不定义骨相形状)
    //     ④ ≤3 句且一句一维 ⑤ 不含画风词/情绪气质词/否定句
    //   ★ 维度归属 (供用户定稿): 第 1 句 ⇒ 柔和 (soft); 第 2 句 ⇒ 通透 (clear)
    //     —— 柔和 = 渲染边缘的软硬与过渡; 通透 = 表面质感与明暗层次的可读性 (都不碰骨相)
    slug: 'soft-cool',
    label: '柔和清冷',
    hint: '渲染柔和 + 表面通透（含柔和与通透两个维度，剧级微调可单独降权其中一维）',
    tokens: 'Soft, gently diffused rendering with feathered tonal transitions and low-contrast shading. Clean, translucent rendering with even luminosity and clearly separated tonal steps.',
    keywords: ['柔和清冷', '清冷', '柔冷', 'soft cool'],
    conflictWords: ['水彩', 'watercolor', '二次元', 'anime', '卡通', 'cartoon', '赛博朋克', 'cyberpunk'],
    dimensions: [
      { dim: 'soft', sentence: 'Soft, gently diffused rendering with feathered tonal transitions and low-contrast shading' },
      { dim: 'clear', sentence: 'Clean, translucent rendering with even luminosity and clearly separated tonal steps' },
    ],
  },
  {
    // ★ msg-20261225-019: 新增修饰档「沧桑粗粝」—— 族无关, 任一族都能叠。
    //   008 定稿口径同「柔和清冷」; ★ 维度归属 (供用户定稿):
    //     第 1 句 ⇒ 沧桑 (weathered); 第 2 句 ⇒ 粗粝 (rugged)
    //     —— 沧桑 = 表面做旧/磨损的材质感; 粗粝 = 颗粒与坑洼的质感强度 (都不碰骨相)
    slug: 'weathered-rough',
    label: '沧桑粗粝',
    hint: '渲染质感做旧 + 颗粒粗粝（含沧桑与粗粝两个维度，剧级微调可单独降权其中一维）',
    tokens: 'Weathered, timeworn rendering with patina-like surface wear and faded tonal depth. Coarse, grainy rendering with pronounced roughness and heavy pitted material texture.',
    keywords: ['沧桑粗粝', '沧桑', '粗粝做旧', 'weathered rough'],
    conflictWords: ['水彩', 'watercolor', '二次元', 'anime', '卡通', 'cartoon', '赛博朋克', 'cyberpunk'],
    dimensions: [
      { dim: 'weathered', sentence: 'Weathered, timeworn rendering with patina-like surface wear and faded tonal depth' },
      { dim: 'rugged', sentence: 'Coarse, grainy rendering with pronounced roughness and heavy pitted material texture' },
    ],
  },
  {
    // ★ msg-20261224-007 新增第 4 档「棱角硬朗」; ★ msg-20261224-008 改写第 1 句。
    //   C6 五条硬约束: ① 不写发色/瞳色 ② 不写年龄数字 ③ 不与 face 维同义 (只写渲染/材质,
    //   不定义骨相形状 —— 骨相归角色自己的 face 维) ④ ≤3 句且一句一维 ⑤ 不含画风词/情绪气质词/否定句。
    // ★ 008 修订原因: 第 1 句原来的 contours / sculptural relief 是在【定义形状·骨相】,
    //   而角色自己的 face 维本来就是骨相 (生产值例: 瘦长脸·颧骨高耸 / 棱角分明的方脸·眉骨突出)
    //   ⇒ 同一镜里出现两套形状指令 ⇒ 模型行为不可预测。
    //   ⇒ 按 C6③ + 需求文档 P3 勘误「剧集级 token 只调渲染强度/材质, 不定义形状」改写:
    //   第 1 句现在只讲【渲染锐度 + 明暗交界 + 影调过渡】, 一个形状/结构词都不出现。
    //   ★ 维度映射不动: 棱角 → 第 1 句 / 粗粝 → 第 2 句。
    slug: 'angular-sharp',
    label: '棱角硬朗',
    hint: '棱角光影 + 粗粝质感（含棱角与粗粝质感两个维度，剧级微调可单独降权粗粝那维）',
    tokens: 'Hard-edged, crisp rendering with sharply defined shadow terminators and clean tonal falloff. A dense, matte surface rendering with pronounced rugged texture and heavy tonal weight.',
    keywords: ['棱角硬朗', '硬朗', '棱角', '硬派', '刚毅', '冷硬', 'angular', 'sharp'],
    conflictWords: ['水彩', 'watercolor', '二次元', 'anime', '卡通', 'cartoon', '赛博朋克', 'cyberpunk'],
    dimensions: [
      { dim: 'angular', sentence: 'Hard-edged, crisp rendering with sharply defined shadow terminators and clean tonal falloff' },
      { dim: 'rugged', sentence: 'A dense, matte surface rendering with pronounced rugged texture and heavy tonal weight' },
    ],
  },
]

/**
 * ★ msg-20261225-015 (B1): 档位表拆成【脸型族】+【修饰】两段。
 *   · 【族】= 脸型: east-asian / western / neutral（决定脸型与肤色族）
 *   · 【修饰】= 渲染强度修饰: angular-sharp（任一族都能叠它）
 *   ★ 两段的 token 逐字不动; CHARACTER_AESTHETICS 仍是【两段合起来的全集】（前端旧接口不断）。
 */
export const CHARACTER_AESTHETIC_FAMILY_SLUGS = ['east-asian', 'western', 'neutral'] as const
// ★ msg-20261225-019: 修饰档扩到 3 个 (angular-sharp + soft-cool + weathered-rough)
export const CHARACTER_AESTHETIC_MODIFIER_SLUGS = ['angular-sharp', 'soft-cool', 'weathered-rough'] as const

export type CharacterAestheticFamily = (typeof CHARACTER_AESTHETIC_FAMILY_SLUGS)[number]
export type CharacterAestheticModifier = (typeof CHARACTER_AESTHETIC_MODIFIER_SLUGS)[number]

/** 是不是一个【脸型族】slug */
export function isCharacterAestheticFamily(slug?: string | null): boolean {
  return !!slug && (CHARACTER_AESTHETIC_FAMILY_SLUGS as readonly string[]).includes(slug)
}

/** 是不是一个【修饰】slug */
export function isCharacterAestheticModifier(slug?: string | null): boolean {
  return !!slug && (CHARACTER_AESTHETIC_MODIFIER_SLUGS as readonly string[]).includes(slug)
}

/** 【族】集合（按档位表顺序） */
export const CHARACTER_AESTHETIC_FAMILIES: CharacterAestheticOption[] =
  CHARACTER_AESTHETICS.filter(t => isCharacterAestheticFamily(t.slug))

/** 【修饰】集合（按档位表顺序） */
export const CHARACTER_AESTHETIC_MODIFIERS: CharacterAestheticOption[] =
  CHARACTER_AESTHETICS.filter(t => isCharacterAestheticModifier(t.slug))

/** slug → option 索引, 用于前端 dropdown */
export const CHARACTER_AESTHETIC_MAP: Record<CharacterAesthetic, CharacterAestheticOption> =
  Object.fromEntries(CHARACTER_AESTHETICS.map(a => [a.slug, a])) as any

/**
 * 根据 drama.characterAesthetic 拿到对应正向 token.
 * null / undefined / 未识别 slug 都 fallback 'neutral' (空 token).
 */
export function getCharacterAestheticTokens(aesthetic?: string | null): string {
  if (!aesthetic) return ''
  const opt = CHARACTER_AESTHETIC_MAP[aesthetic as CharacterAesthetic]
  return opt?.tokens ?? ''
}

/** 取整档定义 (未知 slug ⇒ null) —— v2 的解析/预览用 */
export function getCharacterAestheticOption(aesthetic?: string | null): CharacterAestheticOption | null {
  if (!aesthetic) return null
  return CHARACTER_AESTHETIC_MAP[aesthetic as CharacterAesthetic] ?? null
}

/**
 * 返回 slug (用于后端存盘前规范化).
 * 不合法值 fallback 'neutral'.
 */
export function normalizeCharacterAesthetic(aesthetic?: string | null): CharacterAesthetic {
  if (aesthetic && aesthetic in CHARACTER_AESTHETIC_MAP) {
    return aesthetic as CharacterAesthetic
  }
  return 'neutral'
}

/** 维度 slug → 维度定义 (含 label / keywords) */
export function getAestheticDimension(dim: string) {
  return AESTHETIC_DIMENSIONS.find(d => d.dim === dim) ?? null
}
