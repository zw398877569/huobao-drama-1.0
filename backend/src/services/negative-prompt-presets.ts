/**
 * 反向提示词预设库
 *
 * 用途：storyboard 自动生成时，根据所属 drama 的 style 字段匹配最佳预设，
 *       自动填到 storyboard.negative_prompt 字段。前端 UI 也提供 chip 按钮让用户一键套用。
 *
 * 触发逻辑：关键词匹配（包含关系，case-insensitive）
 * fallback：通用预设（适用于任何场景）
 */

// ★ msg-20261207-023: 画风 token 的【单一事实源】挪到 utils/visual-style-prompt.ts (层 0 纯函数层)。
//   这里改成从那边取 —— 两处维护迟早分叉, 分叉 = 画风静默失效。
//   ★ token 字符串逐字不变 ⇒ /style-presets 接口输出不变 ⇒ 前端零回归。
import { VISUAL_STYLES, resolveVisualStyle } from '../utils/visual-style-prompt.js'

export interface NegativePromptPreset {
  /** 预设 ID（前端 chip 按钮的 key） */
  id: string
  /** 中文标签（前端 chip 显示） */
  label: string
  /** 触发关键词数组（任一命中即匹配） */
  keywords: string[]
  /** 反向提示词内容 */
  prompt: string
}

/**
 * 风格预设 — 统一管理正向提示词 token
 *
 * ★ slug / label 现在对应【19 种画风】—— 唯一事实源已挪到 utils/visual-style-prompt.ts 的 VISUAL_STYLES。
 *   本文件下面的 STYLE_PRESETS 是遗留兼容层（正向 token 取自 VISUAL_STYLES），别在这里另加画风。
 * positiveCharacterTokens 替换角色图 "anime-style illustration"。
 * positiveShotTokens 替换分镜图 "电影级画面，写实风格"。
 * keywords 用于 style 字符串匹配（含 bug 修复：cinematic 加入自己的关键词）。
 *
 * ⚠️ token 选取约束：不能含 SLOP_RULES 里的词（cinematic / dramatic lighting /
 *    beautiful / high quality 等）—— 故事板 prompt 在入库前会过
 *    applyQualityChecklist(image),会把这些词剥成空串。character prompt 目前
 *    不过 quality checklist,但为了未来加 whitelist 也不被剥,统一遵循此约束。
 *
 * 注意: negative prompt 仍由 getPresetByStyle(NEGATIVE_PROMPT_PRESETS) 算,
 * 不通过本表查 —— 本表只管 positive side,避免与 negative preset 维护两份 keywords。
 */
export interface StylePreset {
  slug: string
  label: string
  /** 前端 dropdown 的副标题 — 适合哪些类型的剧 (e.g. "都市写实 / 职场情感 / 家庭伦理") */
  hint?: string
  /** ★ msg-20261225-017: 下拉分段用的组名（二维动画 / 三维与仿真 / 艺术与特殊） */
  group?: string
  positiveCharacterTokens: string
  positiveShotTokens: string
  keywords: string[]
}

export const STYLE_PRESETS: StylePreset[] = VISUAL_STYLES.map((s) => ({
  slug: s.slug,
  label: s.label,
  hint: s.hint,
  // ★ msg-20261225-017: 下拉按组分段 ⇒ group 透传给前端
  group: s.group,
  positiveCharacterTokens: s.characterTokens,
  positiveShotTokens: s.shotTokens,
  keywords: s.keywords,
}))

/**
 * 根据 drama.style 字符串匹配风格预设
 */
export function getStylePreset(style?: string | null): StylePreset {
  // ★ msg-20261207-024 组 A: 委托给 resolveVisualStyle (单一事实源) ——
  //   两处各写一套匹配逻辑 ⇒ 加新画风时迟早分叉 (分叉 = 画风静默失效)。
  const def = resolveVisualStyle(style)
  return STYLE_PRESETS.find((p) => p.slug === def.slug) || STYLE_PRESETS[0]
}

/**
 * 预设库。当前 8 条 = 7 种旧画风 slug + 1 条 generic 兜底（keywords 任一命中即生效）。
 * ★ 19 种画风的【相冲词表】在 utils/visual-style-prompt.ts 的 VISUAL_STYLES[].conflictWords（逐风格独立）——
 *   与本文件这份反向提示词是两套东西，别混。
 * 新增风格：在数组末尾追加即可，keywords 数组任意一项命中即生效。
 */
export const NEGATIVE_PROMPT_PRESETS: NegativePromptPreset[] = [
  {
    // ★ msg-20261219-003 (AC4): 半写实厚涂 (2.5D 漫改向) 的反向词。
    //   ★ 与 VISUAL_STYLES[].conflictWords 是【两套机制】—— 这里管“模型别画成什么”,
    //     conflictWords 管“风格位里哪些画风词要剥掉”, 别混用。
    //   ★ 放在表头: 'realistic' 那条的 keywords 含 '写实' / '电影' ⇒ 放在它后面会被抢走
    //     (getPresetByStyle 按数组顺序先命中先赢)。
    // ★ msg-20261219-004: id / label / keywords 跟着 VISUAL_STYLES 改 (slug 改名 + 中文名去互抢),
    //   反向词内容一字未动 (反向词不是画风 token ⇒ 不参与相冲词表的剥词)。
    id: '2_5d_thick_paint',
    label: '2.5D 漫改',
    keywords: ['2_5d_thick_paint', '2.5D 漫改', '2.5D漫改', '2.5D 漫改向'],
    prompt:
      'photorealistic photo, photograph, realistic skin pores, 3d render, anime line art, flat cel shading, '
      + 'oil painting on canvas, glossy plastic skin, text, watermark, logo, low quality, extra fingers, bad anatomy',
  },
  {
    // ★ msg-20261219-003 (AC4): 游戏电影CG (爱死机向) 的反向词。
    //   ★ 刻意【不写】'3d render': 本风格本身就是 3D CGI —— 把 3D 渲染写进反向词 = 自己打自己。
    //     (AC4 的“与本风格相冲的词”三件套里, 3D 渲染对这一条不冲)。
    // ★ msg-20261219-004: id / keywords 跟着 VISUAL_STYLES 改 (slug 改名 + IP 词换中性词); 反向词内容一字未动。
    id: 'game_movie_cg',
    label: '游戏电影CG',
    keywords: ['game_movie_cg', '游戏电影CG', '游戏电影 CG', '3D CGI 游戏电影', '末世工业游戏CG'],
    prompt:
      'photorealistic photo, real human photo, realistic skin pores, anime, comic, cartoon, painting, '
      + 'line art, flat cel shading, watercolor, plastic skin, extra limbs, text, watermark, logo, bad anatomy',
  },
  {
    id: 'anime',
    label: '动漫',
    keywords: ['anime', '二次元', '漫画', '卡通', 'manga', 'cartoon', '动漫'],
    prompt:
      'realistic, photo, photograph, 3d render, live action, blurry, watermark, text, deformed, ugly, low quality, extra fingers, disfigured, bad anatomy',
  },
  {
    id: 'realistic',
    label: '写实',
    keywords: ['realistic', '真人', '电影', 'cinematic', 'live action', '写实'],
    prompt:
      'cartoon, anime, drawing, illustration, 3d render, blurry, watermark, text, deformed face, extra fingers, ugly, low quality, bad anatomy',
  },
  {
    id: 'ink',
    label: '水墨',
    keywords: ['水墨', 'ink', '国风', '水彩', 'ink wash', 'chinese painting'],
    prompt:
      'neon, vibrant colors, modern, cartoon, anime, 3d, photo, blurry, watermark, text, low quality',
  },
  {
    id: 'cinematic',
    label: '电影感',
    keywords: ['cinematic', 'film', '电影感', 'movie', 'epic', '大片', '商业片'],
    prompt:
      'cartoon, anime, drawing, flat lighting, overexposed, underexposed, blurry, watermark, text, low quality, amateur',
  },
  {
    id: 'ghibli',
    label: '吉卜力',
    keywords: ['ghibli', '吉卜力', '宫崎骏', 'studio ghibli'],
    prompt:
      'photorealistic, sharp photo, harsh lighting, neon colors, cyberpunk, modern, 3d render, blurry, watermark, text',
  },
  {
    id: 'comic',
    label: '美式漫画',
    keywords: ['comic', '美式', 'superhero', 'comic book'],
    prompt:
      'photorealistic, photo, photograph, realistic skin, 3d render, blurry, watermark, text, low quality',
  },
  {
    id: 'watercolor',
    label: '水彩',
    keywords: ['watercolor', '水彩', 'hand-painted', 'painting'],
    prompt:
      'photorealistic, photo, 3d render, digital art, neon, vibrant colors, sharp edges, blurry, watermark, text',
  },
  {
    id: 'generic',
    label: '通用',
    keywords: [], // 永不主动匹配，只作为 fallback
    prompt:
      'modern face, extra limbs, blurry, watermark, text, low quality, deformed, ugly, extra fingers, disfigured, bad anatomy, jpeg artifacts',
  },
]

/**
 * 根据 drama.style 字符串匹配最佳预设
 *
 * @param style 风格字符串（如 "中国古典神话水墨风格"，null/undefined 走 fallback）
 * @returns 命中的预设对象
 */
export function getPresetByStyle(style?: string | null): NegativePromptPreset {
  if (!style) return NEGATIVE_PROMPT_PRESETS[NEGATIVE_PROMPT_PRESETS.length - 1]
  const lower = style.toLowerCase()
  for (const preset of NEGATIVE_PROMPT_PRESETS) {
    if (preset.keywords.length === 0) continue // 跳过 fallback
    if (preset.keywords.some((kw) => lower.includes(kw.toLowerCase()))) {
      return preset
    }
  }
  return NEGATIVE_PROMPT_PRESETS[NEGATIVE_PROMPT_PRESETS.length - 1] // fallback 到通用
}

/**
 * 根据预设 ID 查预设（前端 chip 点击时用）
 */
export function getPresetById(id: string): NegativePromptPreset | undefined {
  return NEGATIVE_PROMPT_PRESETS.find((p) => p.id === id)
}

/**
 * ★ msg-20261207-027: 灵异 / 恐怖 / 猎奇类内容的【追加拦截词】。
 *   跟画风 preset 的 negative 词【并集】使用 —— 画风词负责『别跑偏成别的画风』,
 *   这组负责『别画出血腥猎奇』, 两者都进同一条 negative prompt。
 *   ★ 加词 = 往这个数组里追加, 其它地方不用改。
 */
export const HORROR_GUARD_NEGATIVE_TERMS: string[] = [
  'photorealistic horror',
  'gore',
  'blood',
  'corpse',
  'dismemberment',
  'jump scare',
  'disturbing',
  'mutilation',
  'realistic wounds',
  'graphic violence',
]

/**
 * ★ msg-20261207-027: 组装最终送给图片 provider 的 negative prompt。
 *
 * = 按剧集画风取对应 preset 的 negative 词 + 灵异/猎奇类追加拦截词
 *   (去重、保持顺序; style 为空 → 走 generic 兜底 preset)。
 *
 * ★ 【只作用图片生成链路】—— 视频链路 (AutoDL / H3) 没有 negative prompt 参数, 一律不碰。
 * ★ 【provider 不支持时静默忽略】: 落库照旧存, 但只有 IMAGE_PROVIDERS_SUPPORTING_NEGATIVE_PROMPT
 *   里的 provider 才会把它塞进请求体 (见 services/adapters/negative-prompt-support.ts)。
 */
export function buildNegativePrompt(style?: string | null): string {
  const preset = getPresetByStyle(style)
  const parts = [preset.prompt, ...HORROR_GUARD_NEGATIVE_TERMS]
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of parts) {
    const p = String(raw || '').trim()
    if (!p) continue
    const key = p.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(p)
  }
  return out.join(', ')
}
