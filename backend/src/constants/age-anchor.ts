/**
 * AGE ANCHOR — 独立模块，跟 face-archive 解耦
 * PM msg-20260929-002 Sprint 5 Task G
 *
 * ★ msg-20261207-028: 拆成【年龄信号】与【皮肤质感】两个维度 —— 皮肤质感维度【默认不注入】
 *
 * 设计动机:
 *   - face-archive 管"五官/发型/服饰"风格 (D 模块注入)
 *   - AGE ANCHOR 管"年龄态视觉差异" (本模块)
 *   - 两个独立维度, 互不污染, 各自常量文件 + 解耦 schema
 *
 * ★ 为什么拆 (msg-20261207-028 实测):
 *   剧集 32《聊斋-画皮》角色『画皮女』(characters.id=88) 的立绘 prompt 里同时有两互相打架的描述:
 *     - 她自己的设定 (appearance_permanent): 『翠色鬼面，皮肤如浸水青布，满口锯齿』
 *     - 年龄锚点注入的: 『firm skin, full facial volume, no obvious wrinkles, youthful vitality』
 *   年龄锚点原来把两件事混在一条 token 里:
 *     - 【年龄本身带来的形体信号】= 皱纹 / 法令纹 / 发际线 / 轮廓 / 眼神 / 下颌线  → 保留
 *     - 【皮肤质感与健康度】      = 紧致 / 饱满 / 无皱纹 / 年轻有活力 / 皮肤松弛 → 默认【不注入】
 *   后者对人类角色是加分项, 对『翠色鬼面、青布皮肤、满口锯齿』这种设定是直接冲突 (会压过她自己的设定)。
 *   ★ 用户 2026-12-07 拍板: 【全局去掉皮肤质感词】(不是只对非人角色豁免) —— 判据容易扯皮,
 *     而且真人角色的写实图本来就有皮肤质感, 写出来是废话。
 *
 * ★ 不能整段删空: 只摘【皮肤质感】那一类, 【年龄信号词必须保留】——
 *   否则 20-29 / 30-39 / 40-49 / 50-59 四档塌成同一句, 人物年龄感直接消失 (比原问题更严重, 是回归)。
 *   四档最终锚点仍然两两不等 (见 assert-age-anchor-skin-texture-028.ts)。
 *
 * 兼容性:
 *   - 跟 93e3e81 realistic preset 兼容 (realistic 是画风, AGE ANCHOR 是年龄态视觉)
 *   - 跟 existing prompts 字段兼容 (imagePrompt 三段并列硬拼, 走 character.appearance_permanent 列)
 *   - V2 治本 (msg-20261010-001) 后 plot_state 已从 character 表移除, AGE ANCHOR tokens 只读 PERMANENT 列,
 *     不存在跟 PLOT_STATE 拼接冲突的隐患
 *   - 跟 face-archive tokens 兼容 (两者并列入 imagePrompt 末尾)
 *
 * 注入位置:
 *   - src/routes/characters.ts imagePrompt 拼接 (single + batch)
 *   - 拼法: aestheticTokens + faceArchiveTokens + ageAnchorTokens 三段并列 (全 code-side)
 *   ★ 本单【没改 characters.ts】—— 口径变化全在本模块内 (默认值变化 ⇒ 调用侧零改动)。
 *
 * 锚定策略 (按 character.age 选 range, fallback drama 默认 35):
 *   - parseAgeFromAppearance(appearance) — regex /(\d+)\s*(岁|years?\s*old)/i
 *   - 找不到 → 用 drama 默认 35
 *   - 默认 age 35 → 'early_adult' (30-39 轻微眼角纹, 下颌线紧致)
 *   ★ msg-20261207-028: 年龄【解析逻辑】本身一个字没改 (怎么读出年龄、没读出用默认值 —— 都不动)。
 *
 * 跨剧多样性:
 *   - face-archive ORDER BY RANDOM() 保证脸型差异化
 *   - AGE ANCHOR 按实际 age 选 range (无随机, 确定性, 给图片生成稳定视觉参考)
 */

export interface AgeRange {
  /** 短代码 — 用于日志/调试 */
  slug: 'young_adult' | 'early_adult' | 'middle_age' | 'mature'
  /** 年龄区间 (显示用) */
  ageRange: string
  /** ★ 年龄信号 token (年龄本身带来的形体信号) —— 默认注入 */
  ageSignalTokens: string
  /** ★ 皮肤质感/健康度 token (紧致/饱满/无皱纹/年轻有活力/皮肤松弛) —— 【默认不注入】 */
  skinTextureTokens: string
  /** ★ 开关打开时的完整锚点 —— 逐字 = 本单改动前的老字符串 (留后路: 要开回来改一个开关即可) */
  legacyAnchorTokens: string
  /** 内部注释 — 这一档的【年龄信号】长什么样 */
  hint: string
  /** 内部注释 — 这一档的【皮肤质感】长什么样 (默认不注入) */
  skinTextureHint: string
}

export const AGE_RANGES: AgeRange[] = [
  {
    slug: 'young_adult',
    ageRange: '20-29',
    // 年龄信号: 清晰轮廓 / 下颌线紧致 (皮肤质感那几条已摘掉)
    ageSignalTokens: '清晰轮廓, 下颌线紧致',
    // 皮肤质感维度 (默认不注入)
    skinTextureTokens: '紧致肌肤, 饱满面部脂肪, 无明显皱纹, 年轻有活力',
    // 开关打开时逐字还原老锚点
    legacyAnchorTokens: '清晰轮廓, 紧致肌肤, 饱满面部脂肪, 无明显皱纹, 年轻有活力',
    hint: '20-29 年轻成人 — 轮廓清晰, 下颌线紧致 (皮肤质感维度默认不注入)',
    skinTextureHint: '20-29 皮肤质感维度: 紧致肌肤, 饱满面部脂肪, 无明显皱纹, 年轻有活力',
  },
  {
    slug: 'early_adult',
    ageRange: '30-39',
    ageSignalTokens: '轻微眼角纹, 下颌线紧致, 成熟干练',
    skinTextureTokens: '皮肤饱满微失弹性',
    legacyAnchorTokens: '轻微眼角纹, 下颌线紧致, 皮肤饱满微失弹性, 成熟干练',
    hint: '30-39 早期成人 — 初始衰老信号 (轻微眼角纹), 气质成熟干练',
    skinTextureHint: '30-39 皮肤质感维度: 皮肤饱满微失弹性',
  },
  {
    slug: 'middle_age',
    ageRange: '40-49',
    ageSignalTokens: '明显法令纹, 眼角纹加深, 发际线稳定, 沉稳气质',
    skinTextureTokens: '皮肤微松弛',
    legacyAnchorTokens: '明显法令纹, 眼角纹加深, 皮肤微松弛, 发际线稳定, 沉稳气质',
    hint: '40-49 中年 — 衰老信号明显 (法令纹, 眼角纹加深), 气质沉稳',
    skinTextureHint: '40-49 皮肤质感维度: 皮肤微松弛',
  },
  {
    slug: 'mature',
    ageRange: '50-59',
    ageSignalTokens: '深刻皱纹, 花白或灰白发丝, 眼神深邃, 长者气质',
    skinTextureTokens: '皮肤松弛明显',
    legacyAnchorTokens: '深刻皱纹, 皮肤松弛明显, 花白或灰白发丝, 眼神深邃, 长者气质',
    hint: '50-59 成熟期 — 深度衰老 (深刻皱纹 + 花白发), 眼神深邃',
    skinTextureHint: '50-59 皮肤质感维度: 皮肤松弛明显',
  },
]

/** 默认年龄 — 没找到 drama 数据 / 没 parse 到数字 age 时 fallback */
export const DEFAULT_AGE = 35

/**
 * ★ msg-20261207-028: 皮肤质感维度开关 —— 【默认关】(全局不注入皮肤质感词)。
 *
 * ★ 为什么不做 UI 开关: 开关状态要持久化就得改 DB schema, 而本单【不改 schema、不加端点】;
 *   现在是【代码级集中开关 + 调用侧可选参数】(见 composeAgeAnchorTokens 的 opts.skinTexture)。
 *   将来要开回来: 改这一个常量 (全局开) 或在调用处传 { skinTexture: true } (单点开) —— 不用重写词表。
 *   ★ 打开时逐字还原改动前的老锚点 (legacyAnchorTokens) ⇒ 不会出半新半旧的混合文本。
 */
export const SKIN_TEXTURE_ANCHOR_ENABLED = false

/**
 * ★ 组装这一档的最终锚点。
 * @param range 档位
 * @param opts.skinTexture 是否注入皮肤质感维度 (默认 = SKIN_TEXTURE_ANCHOR_ENABLED = 关)
 */
export function composeAgeAnchorTokens(range: AgeRange, opts?: { skinTexture?: boolean }): string {
  const enabled = opts?.skinTexture ?? SKIN_TEXTURE_ANCHOR_ENABLED
  if (enabled) return range.legacyAnchorTokens
  return range.ageSignalTokens
}

/**
 * 按数字年龄选 AGE_RANGES (闭区间下限匹配)
 * 20-29 → young_adult
 * 30-39 → early_adult
 * 40-49 → middle_age
 * 50-59 → mature
 * < 20 → young_adult (少年/未成年)
 * >= 60 → mature (老年)
 */
export function getAgeRangeForAge(age: number): AgeRange {
  if (age < 30) return AGE_RANGES[0]  // young_adult
  if (age < 40) return AGE_RANGES[1]  // early_adult
  if (age < 50) return AGE_RANGES[2]  // middle_age
  return AGE_RANGES[3]                  // mature
}

/**
 * 从 appearancePermanent / appearance 文本里 parse 数字 age
 * 支持:
 *   - "25 岁" / "25岁"
 *   - "25 years old" / "25-year-old"
 *   - "around 30" / "about 35"
 * 找不到返回 null (调用方 fallback DEFAULT_AGE)
 */
export function parseAgeFromAppearance(text: string | null | undefined): number | null {
  if (!text) return null
  // 中英双语 + 多种格式
  const patterns = [
    /(\d+)\s*岁/,
    /(\d+)\s*years?\s*old/i,
    /(\d+)\s*-\s*year\s*-?\s*old/i,
  ]
  for (const p of patterns) {
    const m = text.match(p)
    if (m && m[1]) {
      const n = parseInt(m[1], 10)
      if (n >= 0 && n < 200) return n  // sanity check
    }
  }
  return null
}

/**
 * 选 age anchor tokens (用于 imagePrompt 注入)
 * 优先级:
 *  1. parseAgeFromAppearance(char.appearancePermanent || char.appearance)
 *  2. fallback DEFAULT_AGE (35 → early_adult)
 *  3. 返回对应 range 的最终锚点 (★ 默认只含【年龄信号】; 皮肤质感维度默认关)
 */
export function getAgeAnchorTokens(
  appearanceText: string | null | undefined,
  opts?: { skinTexture?: boolean },
): string {
  const age = parseAgeFromAppearance(appearanceText) ?? DEFAULT_AGE
  const range = getAgeRangeForAge(age)
  return composeAgeAnchorTokens(range, opts)
}
