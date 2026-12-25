/**
 * ★ msg-20261207-023 —— 剧集画风 → 图片提示词 的【纯逻辑层】(层 0)
 *
 * 【为什么需要它】
 *   用户把剧集画风选成『水彩』, 产出的图却偏写实电影感。生产库只读核对 (drama_id=31, 34 行):
 *     · 34/34 行最终 prompt 都带同一句无条件尾巴 "cinematic still, dramatic tension, artistic composition"
 *     · 镜头图 16 张 → 14 张带 watercolor token (但排在【最后】, 主体写完了才轮到它)
 *     · 场景图 5 张 / 道具图 7 张 → watercolor token 各 0 张 (这两类根本没接画风)
 *   镜 #2 首帧 (image_generations.id=807) 一条 prompt 里三处画风打架:
 *     ① 中段 "realistic rural cinematic mood"   ← 模型自己写的 (源头: scene_aesthetic 里"写实乡土电影风格")
 *     ② 末尾 "watercolor painting style, ..."    ← 用户选的水彩, 但排在最后
 *     ③ 尾巴 "cinematic still, dramatic tension, artistic composition" ← 无条件拼上去
 *
 * 【本模块解决什么】
 *   把"剧集画风 → 最终发给图片 provider 的那条提示词"做成【零 import 纯函数】:
 *     · 画风 token 前置 (在主体描述之前, 不许只挂末尾)
 *     · 固定尾巴按风格走 (写实/电影感保留; 动漫/水墨/吉卜力/美式漫画/水彩 不带这句)
 *     · 风格位 (scene_aesthetic) 里与所选风格相冲的画风词兜底剥除 —— 【只剥风格位, 不整条剥】
 *   ★ 零 import / 不连生产库 / 不发任何 HTTP ⇒ 断言台可离线机械判定 (AC1)。
 *   ★ 零 LLM 调用 ⇒ 零扣费。
 *
 * 【单一事实源】
 *   风格 token 原文搬自 services/negative-prompt-presets.ts 的 STYLE_PRESETS (逐字不变),
 *   本单把那张表倒过来从这里取 —— 两处维护迟早分叉, 分叉 = 画风静默失效。
 */

export type VisualStyleAssetKind = 'shot' | 'scene' | 'prop' | 'character' | 'grid'

export interface VisualStyleDefinition {
  slug: string
  label: string
  hint?: string
  /** 与 getStylePreset 逐字一致 (匹配 drama.style 用) */
  keywords: string[]
  /** 镜头图 / 场景图 / 道具图 用的画风 token (逐字 = 原 STYLE_PRESETS.positiveShotTokens) */
  shotTokens: string
  /** 角色图用的画风 token (逐字 = 原 STYLE_PRESETS.positiveCharacterTokens) */
  characterTokens: string
  /**
   * 该风格自己的固定尾巴 —— ★ 由【风格预设自己声明】要不要加、加哪句 (空串 = 不加)。
   *
   * ★ 2026-12-07 口径修订 (PM msg-20261207-023 AC2): 不按风格 slug 写死白名单 ——
   *   加一个新画风 (例: 用户提的【邵氏】老港片电影感) = 在这里多一条声明,
   *   判定代码与断言脚本都不用回来改。
   */
  suffix: string
  /**
   * 这个风格是不是【写实家族】(写实 / 电影感 / 将来像【邵氏】这种老港片电影感)。
   *
   * ★ 用途只有一个: 模型环节规则 I 的措辞 —— 写实家族中性陈述,
   *   其它画风要明确禁止模型往写实方向带。
   * ★ 与【尾巴】无关 (尾巴看 suffix) —— 别把这两件事又耦合回去。
   * ★ 同样由预设自己声明 (口径修订): 加新画风不用回来改判定代码。
   */
  photorealFamily?: boolean
  /** 与该风格相冲的画风词 (出现在【风格位】里就要剥) */
  conflictWords: string[]
  /**
   * ★ msg-20261225-017: 该画风归哪一组 (下拉按组分段展示)。
   *   取值 ∈ {二维动画, 三维与仿真, 艺术与特殊}。
   *   ★ 只影响【下拉怎么分段】, 不影响注入 / 剥词逻辑 (那两处一个字没动)。
   */
  group?: string
}

/**
 * 旧的固定电影感尾巴 —— 【无条件追加】是本单要治的病根。
 * 保留它逐字不变: 写实/电影感两种风格继续用它 (零回归), 其它风格不用它。
 */
export const LEGACY_CINEMATIC_TAIL = 'cinematic still, dramatic tension, artistic composition'

/** 旧尾巴的三个 marker —— 判"旧尾巴是否已注入"用 (与改动前 SUFFIX_MARKERS 一致) */
export const LEGACY_TAIL_MARKERS = ['cinematic still', 'artistic composition', 'dramatic tension']

/**
 * 写实/摄影/电影感 家族的画风词。
 *
 * ⚠️ 收窄原则 (PM msg-20261207-023 AC4②): 只收【画风词】, 不收"质感/影调"这类
 *   常常修饰真实物体的中性词 (例: "棉布的质感") —— 收了会误伤合法内容描述。
 *   ★ "质感/影调" 只写进【模型环节的约束】(那里有上下文可判断), 不进代码层剥词表。
 */
const PHOTOREAL_CONFLICT_WORDS = [
  // ── 英文 ──
  'photorealistic', 'photorealism', 'photographic', 'photography', 'photorealistic render',
  'realistic', 'realism', 'lifelike', 'hyperrealistic',
  'cinematic', 'cinematography', 'film still', 'movie still', 'film grain', 'anamorphic',
  'dramatic lighting', 'cinematic lighting', 'studio photography', 'candid photography',
  '3d render', '3d-rendered', 'digital art', 'dslr', 'hdr photo', 'octane render',
  // ── 中文 ──
  '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感',
  '电影感', '电影风格', '电影剧照', '剧照', '摄影感', '实景拍摄', '高清摄影',
]

/**
 * 插画/二次元 家族的画风词 —— 写实/电影感两种风格的相冲词。
 */
const ILLUSTRATED_CONFLICT_WORDS = [
  // ── 英文 ──
  'anime', 'manga', 'cel-shaded', 'cel shading', 'cartoon', 'comic book', 'halftone',
  'watercolor', 'watercolour', 'ink wash', 'traditional chinese painting', 'xieyi',
  'hand-painted illustration', 'hand painted illustration', 'oil painting', 'gouache',
  'line art', 'storyboard art', 'picture book illustration',
  // ── 中文 ──
  '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意',
  '手绘', '插画风', '绘本', '工笔画', '油画',
]

export const VISUAL_STYLES: VisualStyleDefinition[] = [
  {
    slug: 'realistic',
    label: '写实',
    group: '三维与仿真',
    hint: '都市写实 / 职场情感 / 家庭伦理',
    keywords: ['realistic', '写实', '真人', 'photorealistic'],
    shotTokens: 'photorealistic cinematography, natural lighting, realistic film still',
    // 2026-09-23 PM msg-20260923-002 fix #2: 回退 93e3e81 — realistic preset 不再硬绑东亚脸
    //   角色美学 (east-asian / western / neutral) 改由 drama.characterAesthetic 独立维度控制
    //   candidate CHARACTER_AESTHETICS 注入点见 routes/characters.ts + storyboard-tools.ts
    //   ★ 本预设只管【画风】(shotTokens / characterTokens), 角色美学不在这条线上 —— 别把它绑回来。
    characterTokens: 'photorealistic character portrait, natural skin texture, candid photography, realistic proportions',
    // 写实/电影感 = 保留旧尾巴 (零回归)
    // ★ msg-20261211-007 (AC3): 固定尾巴不再【无条件追加】—— 画风观感由 shotTokens/characterTokens 承载
    //   (逐字不动 ⇒ 既有 preset 不回退); 内容上确实需要这层语义的镜, 由模型环节按内容显式表达。
    suffix: '',
    photorealFamily: true,
    conflictWords: ILLUSTRATED_CONFLICT_WORDS,
  },
  {
    slug: 'cinematic',
    label: '电影感',
    group: '三维与仿真',
    hint: '电影感 / 悬疑 / 犯罪 / 谍战',
    keywords: ['cinematic', '电影感', 'film', 'cinematography'],
    shotTokens: 'film still aesthetic, anamorphic lens, shallow DOF, film grain, teal-orange color grade',
    characterTokens: 'film still character portrait, anamorphic look, atmospheric practical lighting, shallow depth of field',
    // ★ msg-20261211-007 (AC3): 固定尾巴不再【无条件追加】—— 画风观感由 shotTokens/characterTokens 承载
    //   (逐字不动 ⇒ 既有 preset 不回退); 内容上确实需要这层语义的镜, 由模型环节按内容显式表达。
    suffix: '',
    photorealFamily: true,
    conflictWords: ILLUSTRATED_CONFLICT_WORDS,
  },
  {
    slug: 'anime',
    label: '动漫',
    group: '二维动画',
    hint: '日系热血 / 校园 / 奇幻 / 轻改',
    keywords: ['anime', '动漫', '二次元', '漫画', 'manga', 'cartoon'],
    shotTokens: 'anime scene illustration, cel-shaded, vibrant color palette, anime key visual style',
    characterTokens: 'anime key visual, cel shading, vibrant color, official anime art style',
    // ★ msg-20261207-024 组 D① (OBS-1): 每种非写实画风补一条【同风格】安全尾 (不是电影感尾)。
    suffix: 'clean anime key art finish, crisp line accents',
    // ★ msg-20261207-024 组 A: 去掉 'hand-painted illustration' —— 那是【水彩】自己的 token,
    //   留着 = 选『动漫』会把『水彩』的词剥掉 (AC2 的『选了 A 不被剥成 B』)。
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, '水彩', 'watercolor', '水墨', 'ink wash', '国画', 'traditional chinese painting', '手绘'],
  },
  {
    slug: 'ink',
    label: '水墨',
    group: '艺术与特殊',
    hint: '国风 / 仙侠 / 江湖 / 古装',
    keywords: ['ink', '水墨', '国画', '写意', 'xieyi', 'chinese painting'],
    shotTokens: 'ink wash background, traditional Chinese painting composition, soft brush stroke texture, generous negative space',
    characterTokens: 'traditional Chinese ink painting, brush stroke aesthetic, monochrome with selective color wash, xieyi freehand style',
    suffix: 'flowing brush contour, sparse composition',
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, '水彩', 'watercolor', '二次元', 'anime', '动漫', '卡通', 'cartoon', '赛博朋克', 'cyberpunk'],
  },
  {
    slug: 'ghibli',
    label: '吉卜力',
    group: '二维动画',
    hint: '吉卜力 / 治愈 / 童话 / 自然',
    keywords: ['ghibli', '吉卜力', '宫崎骏', 'studio ghibli'],
    shotTokens: 'Studio Ghibli background art, watercolor texture, soft pastel, dreamy atmosphere',
    characterTokens: 'Studio Ghibli style, watercolor texture, soft pastel colors, Hayao Miyazaki art style',
    suffix: 'hand painted pastel background, warm gentle daylight',
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, '赛博朋克', 'cyberpunk', '恐怖片', 'horror'],
  },
  {
    slug: 'comic',
    label: '美式漫画',
    group: '二维动画',
    hint: '欧美图像小说 / 超级英雄 / 暗黑',
    keywords: ['comic', '漫画', '美式', 'superhero', 'comic book'],
    shotTokens: 'comic book panel, bold ink lines, halftone shading, dynamic comic composition',
    characterTokens: 'American comic book art, ink linework, halftone shading, superhero comic aesthetic',
    suffix: 'bold ink contour, flat comic color fill',
    // ★ msg-20261207-024 组 A: 同上 —— 'hand-painted illustration' 是【水彩】自己的 token, 不能出现在别的表里。
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, '水彩', 'watercolor', '水墨', 'ink wash', '国画', 'anime', '二次元', '手绘'],
  },
  {
    slug: 'watercolor',
    label: '水彩',
    group: '艺术与特殊',
    hint: '水彩插画 / 文艺 / 民国 / 江南',
    keywords: ['watercolor', '水彩', 'hand-painted', 'painting'],
    shotTokens: 'watercolor painting style, soft washes, paper texture, hand-painted illustration',
    characterTokens: 'watercolor illustration, soft washes, paper texture, hand-painted watercolor style',
    suffix: 'soft pigment wash, delicate paper bleed',
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, 'anime', '二次元', '动漫', '赛博朋克', 'cyberpunk'],
  },
  // ═══════════════════════════════════════════════════════════════════════════
  // ★ msg-20261207-024 组 A —— 新增 12 种画风 (追加在数组末尾 ⇒ 现有 7 种的解析顺序零回归)
  //
  // 【相冲词表逐风格独立 (AC2)】每张表写成字面量, 不从任何共享基表 spread ——
  //   共用一张表 = 选了 A 也会剥掉 B 自己的词 (『选了 A 被剥成 B』)。
  // ★ 不误伤硬规则: 新增画风的表里不许出现【别的画风自己的 token】(精确 token 比对),
  //   也不许出现别的画风相冲词表里的词 ⇒ 断言台逐条机械判定 (scripts/assert/assert-visual-style-system-2.0.ts)。
  // ═══════════════════════════════════════════════════════════════════════════
  {
    slug: 'shaw',
    label: '邵氏老港片',
    group: '三维与仿真',
    hint: '老港片 / 志怪 / 民国 / 武侠 / 年代戏',
    keywords: ['shaw', '邵氏', 'shaw brothers', '老港片'],
    // ★ 邵氏基准 token = PM 2026-12-07 拍板的 E 版 (年代感更重), 逐字不改。
    shotTokens: '1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography',
    characterTokens: '1960s Shaw Brothers period costume character portrait, warm tungsten stage lighting, stage makeup, painted studio backdrop, melodramatic period drama still',
    // 写实/电影感家族 ⇒ 尾巴照旧 (PM 2026-12-07 拍板: 邵氏 = 保留旧电影感尾)。
    // ★ msg-20261211-007 (AC3): 固定尾巴不再【无条件追加】—— 画风观感由 shotTokens/characterTokens 承载
    //   (逐字不动 ⇒ 既有 preset 不回退); 内容上确实需要这层语义的镜, 由模型环节按内容显式表达。
    suffix: '',
    photorealFamily: true,
    conflictWords: [
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '3d render', '3d-rendered', 'digital art', 'octane render',
      '邵氏', '老港片',
    ],
  },
  {
    slug: 'republic_bw',
    label: '民国黑白片',
    group: '三维与仿真',
    hint: '民国 / 年代 / 悬疑 / 黑白胶片',
    keywords: ['republic_bw', '民国', '黑白片', '银盐'],
    shotTokens: 'silver gelatin monochrome emulsion, aged silver print texture, 1930s Shanghai studio portrait lighting, soft halation around highlights, deep charcoal shadows, vintage emulsion grain',
    characterTokens: '1930s Shanghai period character portrait, silver gelatin monochrome, soft studio key light, faint halation, grayscale tonal range',
    suffix: 'silver gelatin monochrome tone, soft halation glow, aged print patina',
    photorealFamily: true,
    conflictWords: [
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '3d render', '3d-rendered', 'digital art', 'octane render',
      '黑白片', '银盐', '民国老照片',
    ],
  },
  {
    slug: 'neon_hk',
    label: '港风霓虹夜',
    group: '三维与仿真',
    hint: '都市 / 犯罪 / 悬疑 / 赛博夜色',
    keywords: ['neon_hk', '霓虹', '霓虹夜', '港风'],
    shotTokens: 'cold cyan and magenta neon glow, rain slicked asphalt reflections, handheld street snapshot feel, dense city signage bokeh, moody high contrast night grade',
    characterTokens: 'neon lit street character portrait, cold cyan rim light with magenta fill, wet night air haze, sharp cheekbone highlights',
    suffix: 'cold neon night grade, wet street reflection, deep shadow falloff',
    photorealFamily: true,
    conflictWords: [
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '3d render', '3d-rendered', 'digital art', 'octane render',
      '霓虹', '夜雨反光', '港风夜色',
    ],
  },
  {
    slug: 'noir',
    label: '暗黑写实',
    group: '三维与仿真',
    hint: '恐怖 / 鬼故事 / 悬疑 / 犯罪',
    keywords: ['noir', '暗黑', '暗黑写实', '黑色电影'],
    shotTokens: 'low key underexposed thriller look, heavy atmospheric haze, hard single source shadow, desaturated cold grade, crushed blacks with faint detail',
    characterTokens: 'low key thriller character portrait, single hard source shadow, cold desaturated skin tones, deep set eyes, subtle rim light',
    suffix: 'low key noir lighting, crushed shadow detail, cold desaturated grade',
    photorealFamily: true,
    conflictWords: [
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '3d render', '3d-rendered', 'digital art', 'octane render',
      '暗黑', '低照度', '黑色电影',
    ],
  },
  {
    slug: 'dunhuang',
    label: '敦煌壁画',
    group: '艺术与特殊',
    hint: '神话 / 佛道 / 志怪 / 古典壁绘',
    keywords: ['dunhuang', '敦煌', '壁画'],
    shotTokens: 'Dunhuang mural painting, mineral pigment palette of earth red and stone blue, flat decorative composition, flying ribbon motifs, aged plaster wall texture',
    characterTokens: 'Dunhuang mural figure, flowing ribbon drapery, mineral pigment earth red and stone blue, gilded outline accents',
    suffix: 'faded mineral pigment, aged plaster grain, decorative ribbon flow',
    conflictWords: [
      'photorealistic', 'photographic', 'photography', 'realistic', 'realism', 'lifelike',
      'cinematic', 'cinematography', 'film still', 'movie still', 'anamorphic', 'dramatic lighting',
      'studio photography', '3d render', '3d-rendered', 'digital art', 'dslr', 'hdr photo', 'octane render',
      '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感', '电影感', '电影风格', '电影剧照', '剧照',
      '摄影感', '实景拍摄', '高清摄影',
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '敦煌', '壁画', '矿物颜料',
    ],
  },
  {
    slug: 'paper_cut',
    label: '剪纸皮影',
    group: '艺术与特殊',
    hint: '寓言 / 民间传说 / 志怪 / 童趣',
    keywords: ['paper_cut', '剪纸', '皮影', '剪纸皮影'],
    shotTokens: 'flat cut-paper silhouettes, two-tone red and black color blocking, crisp scissor-cut edges, side lit shadow play, fibrous handmade paper texture',
    characterTokens: 'cut-paper character silhouette, flat red and black color blocking, crisp scissor edges, shadow puppet profile',
    suffix: 'hand cut paper grain, flat two tone color blocking',
    conflictWords: [
      'photorealistic', 'photographic', 'photography', 'realistic', 'realism', 'lifelike',
      'cinematic', 'cinematography', 'film still', 'movie still', 'anamorphic', 'dramatic lighting',
      'studio photography', '3d render', '3d-rendered', 'digital art', 'dslr', 'hdr photo', 'octane render',
      '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感', '电影感', '电影风格', '电影剧照', '剧照',
      '摄影感', '实景拍摄', '高清摄影',
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '剪纸', '皮影', '镂空剪影',
    ],
  },
  {
    slug: 'oil_impasto',
    label: '油画厚涂',
    group: '艺术与特殊',
    hint: '史诗 / 权谋 / 古装 / 油画质感',
    keywords: ['oil_impasto', '油画厚涂', '厚涂', '油画'],
    shotTokens: 'thick impasto oil brushwork, heavy pigment layering, visible canvas weave texture, rich glazing depth, museum varnish sheen',
    characterTokens: 'oil painted portrait with impasto brushstrokes, thick pigment texture, warm varnish glow, ochre studio backdrop',
    suffix: 'thick visible brush strokes, heavy pigment texture',
    conflictWords: [
      'photorealistic', 'photographic', 'photography', 'realistic', 'realism', 'lifelike',
      'cinematic', 'cinematography', 'film still', 'movie still', 'anamorphic', 'dramatic lighting',
      'studio photography', '3d render', '3d-rendered', 'digital art', 'dslr', 'hdr photo', 'octane render',
      '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感', '电影感', '电影风格', '电影剧照', '剧照',
      '摄影感', '实景拍摄', '高清摄影',
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画',
      '厚涂', '笔触堆积', '画布纹理',
    ],
  },
  {
    slug: 'animation_3d',
    label: '3D 动画',
    group: '三维与仿真',
    hint: '儿童 / 合家欢 / 奇幻 / 动画',
    keywords: ['animation_3d', '3D 动画', '3D动画', '三维动画'],
    shotTokens: 'rounded friendly character shapes, soft global illumination, plush subsurface material, stylized 3d animation look',
    characterTokens: 'stylized 3d animation character, soft rounded forms, subsurface skin shading, playful family friendly design',
    suffix: 'rounded stylized 3d forms, soft global light',
    conflictWords: [
      'photorealistic', 'photographic', 'photography', 'realistic', 'realism', 'lifelike',
      'cinematic', 'cinematography', 'film still', 'movie still', 'anamorphic', 'dramatic lighting',
      'studio photography', 'dslr', 'hdr photo',
      '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感', '电影感', '电影风格', '电影剧照', '剧照',
      '摄影感', '实景拍摄', '高清摄影',
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '3D 动画', '三维动画', 'CG 渲染',
    ],
  },
  {
    slug: 'guoman',
    label: '国漫',
    group: '二维动画',
    hint: '国风 / 古风 / 仙侠 / 国漫',
    keywords: ['guoman', '国漫', '中式线稿'],
    shotTokens: 'Chinese manhua linework, ink contour with colored wash, elegant negative space, delicate costume pattern detail',
    characterTokens: 'Chinese manhua character portrait, elegant ink contour lines, soft wash color, refined hanfu collar detail',
    suffix: 'flowing ink contour, wide empty margin',
    conflictWords: [
      'photorealistic', 'photographic', 'photography', 'realistic', 'realism', 'lifelike',
      'cinematic', 'cinematography', 'film still', 'movie still', 'anamorphic', 'dramatic lighting',
      'studio photography', '3d render', '3d-rendered', 'digital art', 'dslr', 'hdr photo', 'octane render',
      '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感', '电影感', '电影风格', '电影剧照', '剧照',
      '摄影感', '实景拍摄', '高清摄影',
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour',
      'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '手绘', '插画风', '绘本',
      '国漫', '中式线稿', '汉服纹样',
    ],
  },
  {
    slug: 'cel_flat',
    label: '平涂赛璐璐',
    group: '二维动画',
    hint: '青春 / 校园 / 二次元 / 动画',
    keywords: ['cel_flat', '平涂', '赛璐璐', '赛璐璐动画'],
    shotTokens: 'clean bold outlines, flat color blocking, hard shadow shapes, simple stylized face design',
    characterTokens: 'flat cel animation character, clean bold outlines, flat color blocking, simplified facial features',
    suffix: 'flat cel color blocks, clean bold contour',
    conflictWords: [
      'photorealistic', 'photographic', 'photography', 'realistic', 'realism', 'lifelike',
      'cinematic', 'cinematography', 'film still', 'movie still', 'anamorphic', 'dramatic lighting',
      'studio photography', '3d render', '3d-rendered', 'digital art', 'dslr', 'hdr photo', 'octane render',
      '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感', '电影感', '电影风格', '电影剧照', '剧照',
      '摄影感', '实景拍摄', '高清摄影',
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '赛璐璐', '平涂', '平涂色块',
    ],
  },
  {
    slug: 'film_retro',
    label: '复古胶片写真',
    group: '三维与仿真',
    hint: '日常 / 文艺 / 回忆 / 都市',
    keywords: ['film_retro', '复古胶片', '胶片写真', '复古'],
    shotTokens: 'Kodak Portra color rendering, light leak artifacts, warm faded highlights, home movie snapshot framing, gentle analog softness',
    characterTokens: 'retro film portrait, warm faded skin tone, soft analog grain, nostalgic everyday tone',
    suffix: 'warm analog fade, gentle light leak, soft memory tone',
    photorealFamily: true,
    conflictWords: [
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '3d render', '3d-rendered', 'digital art', 'octane render',
      '复古胶片', '胶片写真', '柯达',
    ],
  },
  {
    slug: 'woodcut',
    label: '黑白版画',
    group: '艺术与特殊',
    hint: '讽刺 / 纪实 / 民国黑白 / 强对比',
    keywords: ['woodcut', '版画', '木刻', '黑白版画'],
    shotTokens: 'bold carved black and white linework, coarse paper grain texture, woodcut relief carving, stark black and white contrast, rough cut edge',
    characterTokens: 'woodcut carved portrait, bold black linework, rough hatching, stark ink contrast',
    suffix: 'rough carved line texture, stark black and white contrast',
    conflictWords: [
      'photorealistic', 'photographic', 'photography', 'realistic', 'realism', 'lifelike',
      'cinematic', 'cinematography', 'film still', 'movie still', 'anamorphic', 'dramatic lighting',
      'studio photography', '3d render', '3d-rendered', 'digital art', 'dslr', 'hdr photo', 'octane render',
      '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感', '电影感', '电影风格', '电影剧照', '剧照',
      '摄影感', '实景拍摄', '高清摄影',
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'hand painted illustration', 'oil painting', 'gouache',
      'line art', 'storyboard art', 'picture book illustration',
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意', '手绘', '插画风', '绘本', '工笔画', '油画',
      '版画', '木刻', '刀刻线条',
    ],
  },
  {
    // ★ msg-20261211-007 (AC1): 聊斋怪谈 / 民俗惊悚 画风 (2026-12-11 用户拍板新建)。
    //   ★ 只新增 —— 既有剧集不会被自动切到这个 preset（drama.style 不动 ⇒ 用户显式选择才生效）。
    //   ★ 样例图由用户生成, 本单不负责出图。
    slug: 'folk-horror',
    label: '聊斋怪谈',
    group: '三维与仿真',
    hint: '聊斋 / 民间怪谈 / 民俗惊悚 (冷青环境 + 油灯暖琥珀双光源)',
    keywords: ['folk-horror', 'folk_horror', '聊斋', '怪谈', '民俗惊悚', '灵异'],
    shotTokens: 'folk horror period cinematography, cold jade-green environment tones, warm amber oil-lamp key light, '
      + 'high contrast chiaroscuro, heavy 35mm film grain, aged archival print texture, subtle supernatural haze',
    characterTokens: 'folk horror character portrait, cold jade-green complexion under warm amber lamplight, '
      + 'aged archival texture, high contrast chiaroscuro, restrained folkloric styling',
    // ★ 同风格安全尾（各画风自带, 不是那句旧电影感尾 —— 024/2.0 单的口径）
    suffix: 'cold jade-green shadow, faint oil-lamp glow, restrained folk-horror grain',
    photorealFamily: false,
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, ...ILLUSTRATED_CONFLICT_WORDS],
  },
  {
    // ★ msg-20261219-003 (AC1): 半写实厚涂 (2.5D 漫改向) —— 用户 2026-12-19 拍板新增。
    //   ★ 措辞逐字来自【用户已认可的那一版】提示词原文 (gpt-image-2.5 直连实测;
    //   style-2d-c / style-2d-d 两张; 原文存 docs/visual-style-preset-reference-prompts-20261219.md)
    //   ⇒ 不自创风格描述, 不做同义改写。
    //   ★ conflictWords 必须【精选】(AC2): 禁止整体照抄 PHOTOREAL / ILLUSTRATED 两族 ——
    //     那两张表含 'photographic' / 'anime' / 'hand-painted illustration' 等词,
    //     而本预设的 token 恰好带 'instead of photographic skin' 与 'anime-influenced'
    //     ⇒ 照抄 = 预设把自己的风格词剥掉。
    // ★ msg-20261219-004 (返工 · AC1/AC3/AC4) —— 003 交付后 QA 实跑复现两处偏差：
    //   ① 【落库路径自剥】token 里带全局相冲词 ('semi-realistic' 含 'realistic'、'anime-influenced'
    //      含 'anime'、'instead of photographic skin' 含 'photographic') ⇒ 落库那步的全局相冲词表
    //      会削掉它们 ⇒ 落库文本与【实际发给 provider 的 token】不一致 ⇒ 换成【不含相冲词的等义措辞】
    //      (画面观感不变; 旧→新对照见 docs/visual-style-preset-reference-prompts-20261219.md §⑤)。
    //   ② 【keywords 互抢】slug/label/keywords 里有既有 keyword 作子串 ('semi_realistic_2_5d' 含 'realistic'、
    //      '半写实厚涂' 含 '写实'(realistic) 与 '厚涂'(oil_impasto)) ⇒ 中文名被既有预设抢走。
    //      ⇒ slug / label / keywords 全部改成【不含任何既有 keyword 子串】的写法;
    //      ★ 中文名里的『半写实厚涂』挪进 hint (hint 不参与匹配) ⇒ 界面照样显示得到。
    slug: '2_5d_thick_paint',
    label: '2.5D 漫改',
    group: '艺术与特殊',
    hint: '半写实厚涂 / 2.5D 漫改向 / 厚涂笔触 / 棱角分明的骨相',
    keywords: ['2_5d_thick_paint', '2.5D 漫改', '2.5D漫改', '2.5D 漫改向', '2.5D 笔触漫改', 'thick-paint 2.5d'],
    shotTokens: '2.5D animation-influenced semi-real illustration, painterly thick-paint impasto rendering with visible sculpted brush strokes, '
      + 'stylized angular character design, strong defined bone structure, sharp cheekbones and jawline, crisp planar shapes, '
      + 'dimensional volumes cut by hard rim light, painted surface texture instead of photo-real skin',
    characterTokens: '2.5D semi-real character illustration, painterly thick-paint impasto rendering with visible sculpted brush strokes, '
      + 'stylized angular character design, strong defined bone structure, sharp cheekbones and jawline, crisp planar shapes, '
      + 'painted surface texture instead of photo-real skin',
    // ★ 同风格安全尾 (逐字取自已认可提示词的 Finish 段)
    suffix: 'visible brush grain, high-detail painted illustration',
    photorealFamily: false,
    conflictWords: [
      // ── 写实 / 照片向 (★ 004: token 已不含 'photographic' / 'realistic' ⇒ 这两个词现在可以安全留在表里) ──
      //   ★ 表内容与 003 交付时【逐字一致】(do_not_touch: 003 的已实现部分) ——
      //     本预设的 token 已不含 'photographic' / 'realistic' ⇒ 这两个词不在表里也不会自剥;
      //     风格位是中文, 中文那批 ('写实' / '真人' …) 仍在表里 ⇒ 剥词覆盖没缺口。
      'photorealistic', 'photography', 'realism', 'lifelike', 'hyperrealistic',
      'studio photography', 'dslr', 'hdr photo', 'octane render', 'film still', 'movie still', 'anamorphic',
      //   ★ 不含 'film grain' —— 那是【电影感】preset 自己的 token
      //     (跨预设: 相冲表不许含别的画风的 token, 否则选了 A 会被剥成 B)。
      'cinematic', 'cinematography', 'cinematic lighting', 'dramatic lighting',
      '3d render', '3d-rendered', 'digital art',
      // ── 中文 写实 / 摄影向 ──
      '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感',
      '摄影感', '实景拍摄', '高清摄影', '电影感', '电影风格', '电影剧照', '剧照',
      // ── 插画 / 线稿 / 平涂 向 (★ 不含 'anime' —— 本风格就是 2.5D 漫改向, 不是二次元平涂) ──
      'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'oil painting', 'gouache', 'line art', 'storyboard art',
      'picture book illustration', 'flat cel shading',
      // ── 中文 插画 / 线稿 / 平涂 向 (★ 不含 '厚涂' / '半写实' / '手绘' / '插画风' —— 都是本风格自己) ──
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意',
      '绘本', '工笔画', '油画', '线稿', '平涂', '赛璐璐', '3D 渲染', 'CG 渲染',
    ],
  },
  {
    // ★ msg-20261219-003 (AC1): 游戏电影CG (爱死机向) —— 用户 2026-12-19 拍板新增。
    //   ★ 措辞逐字来自【用户已认可的那一版】提示词原文 (gpt-image-2.5 直连实测;
    //   style-ldr-a / style-ldr-b 的风格串一字未改; style-ldr-c / style-ldr-d 是【人物更 CG 化】那一版;
    //   原文全部存 docs/visual-style-preset-reference-prompts-20261219.md)。
    //   ★ 用户反馈『人物太像真人』⇒ 采用加了风格化/雕塑化措辞的那一版 (ldr-c/d 的 Visual style 段)。
    //   ★ msg-20261219-004 (返工 · AC1/AC3/AC4):
    //     ① token 换成【不含全局相冲词】的等义措辞 —— 'game-cinematic' 含 'cinematic' ⇒ 落库那步
    //        (applyQualityChecklist 的 SLOP 词表) 会把它削成 'game-' ⇒ 落库文本与 provider 实收 token 不一致;
    //        'real photographic pores' 含 'photographic'、'35mm film grain' 含 'film grain' ⇒ 一并换掉。
    //     ② slug 'game_cinematic_cg' 含 'cinematic'(电影感的 keyword) ⇒ keywords 路径会被抢 ⇒ slug 改 'game_movie_cg'。
    //     ③ IP 词 '爱死机' 换成中性描述 '末世工业游戏CG' (PM 口径: IP 词不进产品代码)。
    slug: 'game_movie_cg',
    label: '游戏电影CG',
    group: '三维与仿真',
    hint: '3D CGI 游戏电影 / 脏锈工业 / 青橙对撞 / 胶片颗粒',
    keywords: ['game_movie_cg', '游戏电影CG', '游戏电影 CG', '3D CGI 游戏电影', 'game-movie cg', '末世工业游戏CG'],
    shotTokens: 'high-budget 3D CGI game-movie character render, stylized angular facial proportions, sculpted planes, '
      + 'clean stylized features, stylized skin shading with sculpted form instead of photo-real skin pores, volumetric haze, '
      + 'scratched and rusted metal surfaces, gritty used-future industrial sci-fi, subtle 35mm analog grain',
    characterTokens: 'high-budget 3D CGI game-movie character render, stylized angular facial proportions, sculpted planes, '
      + 'clean stylized features, stylized skin shading with sculpted form instead of photo-real skin pores, volumetric haze, '
      + 'scratched and rusted metal surfaces, gritty used-future industrial sci-fi, subtle 35mm analog grain',
    // ★ 同风格安全尾 (逐字取自已认可提示词的 Finish 段)
    suffix: 'mild chromatic aberration, desaturated teal-and-rust palette',
    photorealFamily: false,
    conflictWords: [
      // ── 写实 / 照片向 (★ 004: token 已不含 'photographic' ⇒ 它现在可以安全留在表里) ──
      //   ★ 表内容与 003 交付时【逐字一致】(do_not_touch: 003 的已实现部分) ——
      //     本预设的 token 已不含 'photographic' ⇒ 它不在表里也不会自剥。
      'photorealistic', 'photography', 'realistic', 'realism', 'lifelike', 'hyperrealistic',
      'studio photography', 'dslr', 'hdr photo', 'octane render', 'film still', 'movie still', 'anamorphic',
      'cinematic lighting', 'dramatic lighting',
      //   ★ 不含 'cinematic' / 'film grain' —— 这两个词是【本风格自己的签名】(电影感 + 胶片颗粒), 不是相冲项。
      // ── 插画 / 线稿 / 平涂 向 ──
      'anime', 'manga', 'cartoon', 'comic book', 'halftone', 'watercolor', 'watercolour', 'ink wash',
      'traditional chinese painting', 'xieyi', 'oil painting', 'gouache', 'line art', 'storyboard art',
      'picture book illustration', 'flat cel shading',
      // ── 中文 写实 / 摄影向 (★ 保留 '真人' —— 本风格明确不要真人感) ──
      '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感',
      '摄影感', '实景拍摄', '高清摄影',
      // ── 中文 插画 / 线稿 / 平涂 向 (★ 不含 '电影感' —— 本风格本身就是游戏电影感) ──
      '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意',
      '绘本', '工笔画', '油画', '线稿', '平涂', '赛璐璐', '手绘', '插画风',
    ],
  },
  {
    // ★ msg-20261225-017: 新增预设 —— 韩漫风（韩式条漫 / 甜宠 / 奇幻 / 都市恋爱）
    slug: 'korean_webtoon',
    label: '韩漫风',
    group: '二维动画',
    hint: '韩式条漫 / 甜宠 / 奇幻 / 都市恋爱',
    keywords: ['korean_webtoon', '韩漫风', '韩漫', '韩式漫画', '条漫', 'korean webtoon', 'manhwa', 'webtoon'],
    shotTokens: 'korean webtoon illustration, airy delicate brush strokes, glossy pastel romance palette, soft bloom highlights, manhwa panel staging',
    characterTokens: 'korean webtoon character, slender elegant proportions, fine confident brush strokes, luminous glassy eyes, dewy rosy complexion',
    suffix: 'korean webtoon finish, delicate brush accents',
    photorealFamily: false,
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, '水彩', 'watercolor', '水墨', 'ink wash', '国画', 'traditional chinese painting', '油画厚涂', 'oil painting', '3d render', '三维渲染', '像素艺术', 'pixel art', 'Q版', 'chibi'],
  },
  {
    // ★ msg-20261225-017: 新增预设 —— Q版沙雕漫（搞笑 / 日常 / 吐槽 / 职场喜剧）
    slug: 'chibi_comedy',
    label: 'Q版沙雕漫',
    group: '二维动画',
    hint: '搞笑 / 日常 / 吐槽 / 职场喜剧',
    keywords: ['chibi_comedy', 'Q版沙雕漫', 'Q版', '沙雕漫', '搞笑漫画', 'chibi', 'silly comedy cartoon'],
    shotTokens: 'chibi comedy cartoon, oversized round head proportions, simplified rubbery silhouettes, flat pastel fills, playful comic staging',
    characterTokens: 'chibi comedy character, huge round head, tiny stubby body, dot bead eyes, bright primary color blocks',
    suffix: 'chibi comedy finish, clean flat pastel blocks',
    photorealFamily: false,
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, '写实', 'realistic', '3d render', '三维渲染', '像素艺术', 'pixel art', '恐怖', 'horror', '水墨', 'ink wash', '油画厚涂', 'oil painting'],
  },
  {
    // ★ msg-20261225-017: 新增预设 —— 赛博朋克（科幻 / 未来都市 / 义体改造 / 霓虹夜）
    slug: 'cyberpunk',
    label: '赛博朋克',
    group: '艺术与特殊',
    hint: '科幻 / 未来都市 / 义体改造 / 霓虹夜',
    keywords: ['cyberpunk', '赛博朋克', '赛博', '霓虹赛博', '未来都市', '义体', 'cyber punk'],
    shotTokens: 'cyberpunk neo tokyo scene, rain sheened neon reflections, holographic ad projections, chrome and acrylic hardware, magenta and teal color grading',
    characterTokens: 'cyberpunk character design, chrome cybernetic implants, neon rim light, layered techwear silhouette, high contrast teal and magenta palette',
    suffix: 'cyberpunk neon finish, wet reflective surfaces',
    photorealFamily: false,
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, '水彩', 'watercolor', '水墨', 'ink wash', '国画', 'traditional chinese painting', '剪纸皮影', 'paper cut', '黑白版画', 'woodcut', '水墨写实'],
  },
  {
    // ★ msg-20261225-017: 新增预设 —— 像素艺术（复古游戏 / 像素 RPG / 独立游戏）
    slug: 'pixel_art',
    label: '像素艺术',
    group: '艺术与特殊',
    hint: '复古游戏 / 像素 RPG / 独立游戏',
    keywords: ['pixel_art', '像素艺术', '像素', '像素风', '8bit', '16bit', 'retro game art'],
    shotTokens: 'pixel art scene, low resolution color blocks, visible dithered pixel grid, chunky stepped pixel sprite edges, limited retro game palette',
    characterTokens: 'pixel art character sprite, chunky square pixels, small sprite proportions, hard stepped pixel outlines, scarce limited color palette',
    suffix: 'pixel art finish, crisp pixel grid',
    photorealFamily: false,
    conflictWords: [...PHOTOREAL_CONFLICT_WORDS, '水彩', 'watercolor', '水墨', 'ink wash', '国画', 'traditional chinese painting', '赛博朋克', 'cyberpunk', 'Q版', 'chibi', '黑白版画', 'woodcut'],
  },
]

/**
 * 按 drama.style 解析画风。
 * ★ 匹配口径与 services/negative-prompt-presets.ts 的 getStylePreset 逐字一致
 *   (同样的 keywords、同样的顺序、同样的 fallback) —— 解析结果不能因为搬了家而变。
 */
export function resolveVisualStyle(style?: string | null): VisualStyleDefinition {
  if (!style) return VISUAL_STYLES[0]
  const lower = String(style).toLowerCase()
  // ★ msg-20261207-024 组 A: 【slug 全等优先】——
  //   新画风之间会互相抢 (例: 'film_retro' 里含 'film' → 被【电影感】抢走;
  //   'noir'/'写实' 家族同理) ⇒ 先按 slug 全等命中, 再走原来的 keywords 顺序。
  //   ★ keywords 与遍历顺序逐字未动 ⇒ 现有 7 种的解析结果零回归 (断言台钉住)。
  const exact = VISUAL_STYLES.find((p) => p.slug.toLowerCase() === lower)
  if (exact) return exact
  for (const preset of VISUAL_STYLES) {
    if (preset.keywords.some((kw) => lower.includes(kw.toLowerCase()))) return preset
  }
  return VISUAL_STYLES[0]
}

/**
 * 这个风格是不是【写实家族】。
 *
 * ★ 判定来自【风格预设自己的声明】(photorealFamily), 不按 slug 写死白名单 ——
 *   加一个新画风 (例: 【邵氏】老港片电影感) = 预设里多一条声明, 这里不用改。
 * ★ 注意: 本函数【不决定尾巴】(尾巴看 def.suffix), 只用于模型环节规则 I 的措辞。
 */
export function isPhotorealStyle(style?: string | null): boolean {
  return resolveVisualStyle(style).photorealFamily === true
}

/** 把 'a, b, c' 拆成 token 数组 (顺序不变) */
export function splitStyleTokens(tokenStr: string): string[] {
  return String(tokenStr || '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean)
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function isAsciiWord(w: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9 \-']*$/.test(w)
}

/**
 * 从一段文本里剥掉给定的一批画风词。
 *
 * ⚠️ 【只允许作用在风格位上】(PM msg-20261207-023 AC4②) ——
 *   对整条提示词做这件事会误伤合法内容描述 (例: 场景本身就是"写实的老街")。
 *   调用方负责保证传进来的 text 就是风格位那一段。
 *
 * ★ 英文按词边界匹配 (避免 'anime' 命中 'animate' 之类), 中文按子串匹配。
 * ★ 长词优先 (先剥 'photorealistic' 再剥 'realistic' —— 否则 'realistic' 会把
 *   'photorealistic' 劈成 'photo' + 残留)。
 */
export function stripConflictingStyleWords(text: string, conflictWords: string[]): { text: string; removed: string[] } {
  const src = String(text || '')
  if (!src || !conflictWords?.length) return { text: src, removed: [] }
  const removed: string[] = []
  let out = src
  const sorted = [...conflictWords].filter(Boolean).sort((a, b) => b.length - a.length)
  for (const word of sorted) {
    // ⚠️ 两条路径的 replace 回调【参数含义不同】, 不能共用一个回调:
    //   · 英文词用带捕获组的正则 → (match, lead, trail)
    //   · 中文词用无捕获组的正则 → (match, offset, wholeString) ← p1 是【偏移量】不是 lead!
    //   共用回调会把 offset 当成 lead 拼回去 (实测把 "写实的老街" 变成 "0写实的老街的老街")。
    let next: string
    if (isAsciiWord(word)) {
      const re = new RegExp(`(^|[^A-Za-z0-9])${escapeRegExp(word)}([^A-Za-z0-9]|$)`, 'gi')
      next = out.replace(re, (_m: string, p1: string, p2: string) => `${p1 ?? ''}${p2 ?? ''}`)
    } else {
      const re = new RegExp(escapeRegExp(word), 'g')
      next = out.replace(re, '')
    }
    if (next === out) continue
    removed.push(word)
    out = next
  }
  out = out
    .replace(/[,，]\s*(?=[,，])/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\s*[,，]\s*$/, '')
    .trim()
  return { text: out, removed }
}

/**
 * 剥掉【旧电影感尾巴】(整句 + 只剩单个 marker 的残骸)。
 *
 * 为什么必须剥而不是直接跳过追加: AC2 要求"任何风格下都不得出现旧尾巴残留" ——
 *   旧尾巴有三个来源: ① applySafetySuffix 无条件追加 ② SYSTEM_INSTRUCTION 规则 E 让 LLM 自己加
 *   ③ 模型自己写的。只处理 ① 的话, ② ③ 照样会漏进来。
 */
export function removeLegacyTail(text: string): { text: string; removed: string[] } {
  const src = String(text || '')
  if (!src) return { text: src, removed: [] }
  const removed: string[] = []
  let out = src
  // ① 整句 (含前后可能有的逗号)
  const phraseRe = new RegExp(`\\s*[,，]?\\s*${escapeRegExp(LEGACY_CINEMATIC_TAIL)}\\s*[,，]?`, 'gi')
  if (phraseRe.test(out)) {
    removed.push(LEGACY_CINEMATIC_TAIL)
    out = out.replace(phraseRe, ', ')
  }
  // ② 只剩单个 marker 的残骸 (模型可能只写了其中一句)
  for (const marker of LEGACY_TAIL_MARKERS) {
    const re = new RegExp(`\\s*[,，]?\\s*${escapeRegExp(marker)}\\s*[,，]?`, 'gi')
    if (!re.test(out)) continue
    removed.push(marker)
    out = out.replace(re, ', ')
  }
  out = out
    .replace(/([,，]\s*){2,}/g, ', ')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/^\s*[,，]\s*/, '')
    .replace(/\s*[,，]\s*$/, '')
    .trim()
  return { text: out, removed }
}

/** 文本里是否已经带旧尾巴 (三个 marker 全在) */
export function hasLegacyTail(text: string): boolean {
  const src = String(text || '')
  return LEGACY_TAIL_MARKERS.every((m) => src.includes(m))
}

/**
 * 【代码层兜底】只剥【风格位】(scene_aesthetic) 里与所选风格相冲的画风词。
 *
 * @param assembled   已组装好的那段提示词 (镜头图 = 前端拼好的中文 prompt)
 * @param styleSlot   风格位条目 (storyboards.image_prompt_permanent.scene_aesthetic 数组)
 * @param style       drama.style
 *
 * ★ 只替换【风格位那几条】在 assembled 里的原文 —— 其它内容一字不动
 *   (主体描述 / 场景描述 / 台词 一律不碰)。这就是 AC4②「禁止整条提示词正则剥词」的落地形态。
 * ★ 剥的是【中文原文】(拆解阶段 scene_aesthetic 就是中文) —— 剥完再喂 LLM,
 *   模型就看不到"写实乡土电影风格"这种词, 自然不会再翻成 "realistic rural cinematic mood"。
 */
export function prepareStyleSlot(
  assembled: string,
  styleSlot?: string[] | null,
  style?: string | null,
): { assembled: string; removed: string[] } {
  const src = String(assembled || '')
  const entries = (styleSlot || []).map((e) => String(e || '').trim()).filter(Boolean)
  if (!src || !entries.length) return { assembled: src, removed: [] }
  const def = resolveVisualStyle(style)
  const removed: string[] = []
  let out = src
  for (const entry of entries) {
    const cleaned = stripConflictingStyleWords(entry, def.conflictWords)
    if (!cleaned.removed.length) continue
    removed.push(...cleaned.removed)
    // 字面替换 (不走正则) —— 只动风格位那【第一处】出现:
    //   风格位在 image_prompt 里的位置 = permanentToText 拼出来的 character_traits 之后、
    //   description 之前 (见 services/llm-schema-validator.ts permanentToText) ⇒
    //   同一个词若主体描述里也出现 (例: "写实的老街"), 那处是【合法内容描述】, 不能动。
    const at = out.indexOf(entry)
    if (at < 0) continue
    out = out.slice(0, at) + cleaned.text + out.slice(at + entry.length)
  }
  return { assembled: out, removed }
}

export interface ComposeFinalImagePromptInput {
  /** drama.style */
  style?: string | null
  /** 产物类型 —— 决定用哪套画风 token + 要不要前置 */
  assetKind: VisualStyleAssetKind
  /** 主体/场景/道具描述 (已经过 LLM 改写或本地兜底) */
  subject: string
  /** 必须原样保留的其它段 (参考图说明 / 连续性 / 画面文字) */
  extra?: string
  /** 画风 token 是否前置 (默认 true) */
  prependTokens?: boolean
}

export interface ComposeFinalImagePromptResult {
  prompt: string
  styleSlug: string
  styleLabel: string
  /** 实际前置的画风 token */
  tokens: string[]
  /** 实际追加的固定尾巴 ('' = 没加) */
  suffix: string
  /** 被剥掉的旧尾巴残骸 */
  removedLegacyTail: string[]
}

/**
 * ★ 层 0 的主入口 —— 「给定剧集风格 + 组装产物 → 最终发给图片 provider 的那条提示词」。
 *
 * 步骤 (顺序固定, 断言台按这个顺序判定):
 *   ① 剥旧电影感尾巴 (含残骸) —— 保证"新尾巴没加、旧尾巴还在"不可能发生
 *   ② 前置画风 token (在主体描述之前)
 *   ③ 按风格追加固定尾巴 (写实/电影感才有)
 *
 * ★ character / grid 不前置 token:
 *   角色图的画风 token 由 routes/characters.ts 内嵌在角色模板里 (本单不动角色图);
 *   宫格的画风 token 由拆解期的宫格模板内嵌 —— 再前置一遍就是重复。
 */
export function composeFinalImagePrompt(input: ComposeFinalImagePromptInput): ComposeFinalImagePromptResult {
  const def = resolveVisualStyle(input.style)
  const assetKind = input.assetKind
  const shouldPrepend = input.prependTokens !== false && (assetKind === 'shot' || assetKind === 'scene' || assetKind === 'prop')

  const cleaned = removeLegacyTail(String(input.subject || ''))
  const tokens = shouldPrepend ? splitStyleTokens(def.shotTokens) : []

  const parts: string[] = []
  if (tokens.length) parts.push(tokens.join(', '))
  const subject = cleaned.text.trim()
  if (subject) parts.push(subject)
  const extra = String(input.extra || '').trim()
  if (extra) parts.push(extra)

  let prompt = parts.join(', ')
  let suffix = ''
  if (def.suffix) {
    // 幂等: 已经带旧尾巴的 (剥完就没有了) —— 这里只防"重复追加同一个尾巴"
    if (!hasLegacyTail(prompt)) {
      suffix = def.suffix
      prompt = prompt ? `${prompt}, ${suffix}` : suffix
    }
  }
  return {
    prompt,
    styleSlug: def.slug,
    styleLabel: def.label,
    tokens,
    suffix,
    removedLegacyTail: cleaned.removed,
  }
}

/**
 * 画风词表 (断言台用): 所有风格 token + 旧尾巴 marker 的合集。
 * AC1(d)「最终提示词里的画风 token 集合 == 风格预设定义的集合(不多不少)」用它来判"有没有多出来的画风词"。
 */
/**
 * 【所有画风词】总词表 (全部预设的 keywords + conflictWords 的并集 + 旧尾巴 marker)。
 *
 * ★ 这不是相冲词表 —— 相冲词表仍然【逐风格独立】(AC2 硬要求)。这张表只有一个用途:
 *   组 B『按当前剧集画风重刷』时, 把风格位里的【旧画风痕迹】(中文画风名 / 画风词) 一次清干净
 *   —— 换画风之后旧画风不能继续留在风格位里 (否则新图里两套画风混着)。
 * ★ 它不进生图链路 (生图链路只认逐风格的相冲词表), 只在重刷这一个动作里用。
 */
export function styleWordLexicon(): string[] {
  const out: string[] = []
  for (const s of VISUAL_STYLES) {
    out.push(...s.keywords)
    out.push(...s.conflictWords)
  }
  out.push(...LEGACY_TAIL_MARKERS)
  return Array.from(new Set(out.map((w) => String(w || '').trim()).filter(Boolean)))
}

export function styleVocabulary(): string[] {
  const out: string[] = []
  for (const s of VISUAL_STYLES) {
    out.push(...splitStyleTokens(s.shotTokens))
    out.push(...splitStyleTokens(s.characterTokens))
    // ★ msg-20261207-024 组 D①: 【安全尾】的 token 也进词表 ——
    //   否则断言 (d)「最终提示词里的画风 token 集合 == 预设定义的集合(不多不少)」
    //   会把尾巴里的词当成"多出来的画风词"而误报。
    out.push(...splitStyleTokens(s.suffix))
  }
  out.push(...LEGACY_TAIL_MARKERS)
  return Array.from(new Set(out.map((t) => t.toLowerCase())))
}
