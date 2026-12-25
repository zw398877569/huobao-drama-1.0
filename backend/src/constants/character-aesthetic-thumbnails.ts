/**
 * ★ msg-20261224-009 (C 单) —— 角色美学【实例图】的 fixture 常量
 *   ★ msg-20261225-019: 档位表扩到 6 档 (族 3 + 修饰 3) ⇒ 本 fixture 自动变成 6 档 × 男女 = 12 张
 *
 * 【目标】
 *   给每个档位（族 3 + 修饰 3）各出 2 张实例图（女 + 男）= 12 张，
 *   作为用户选型对照的基线，也是 D 单扩到 7 档时的基线。
 *
 * 【三条设计口径】
 *   1. ★ **12 张之间唯一的变量是档位 token**：女 / 男各一套【主体常量】，所有档位共用同一套主体
 *      （主体里不写人种 / 脸型 / 发色 —— 那些是档位 token 的地盘，写进主体就等于把变量污染了）。
 *   2. ★ **光位与 seed 固定**：同一组参数可以【重跑一组对照】。
 *      ★ 措辞说明：provider 无确定性承诺 —— ali-image 自掷随机 seed、ComfyUI huno 一律不传 seed，
 *        只有 agnes / grsai 尊重 record.seed ⇒ 本模块只保证【同参数可重跑一组对照】，**不对两次跑出来的画面逐字一致做任何承诺**。
 *      （seed 仍要落库 —— 便于事后核对当时用的是哪组参数。）
 *   3. ★ **零新增列**：落库复用既有列 —— image_type（业务类型）/ style（档位 slug）/
 *      frame_type（主体标识 female|male）/ prompt（主体 + 档位 token + 光位）/ seed。
 *
 * 【本模块零副作用】纯常量 + 纯函数 ⇒ 不调 provider、不写库、断言台可离线机械判定。
 */
import { CHARACTER_AESTHETICS, getCharacterAestheticOption } from './character-aesthetics.js'

/** ★ 生图记录的 image_type —— 角色美学实例图（与画风样例图 'style_thumbnail' 分开，互不干扰） */
export const AESTHETIC_THUMBNAIL_IMAGE_TYPE = 'aesthetic_thumbnail'

/** 主体标识 —— 落进 image_generations.frame_type（female / male） */
export type AestheticThumbnailSubjectKey = 'female' | 'male'

export interface AestheticThumbnailSubject {
  key: AestheticThumbnailSubjectKey
  label: string
  /** ★ 主体提示词常量（英文）—— ★ 必须人种 / 脸型 / 发色中性（那些由档位 token 负责） */
  subject: string
}

/** ★ 主体常量（女 / 男各一套）—— 用户要过目的就是这两句 + 下面的光位 + seed */
export const AESTHETIC_THUMBNAIL_SUBJECTS: AestheticThumbnailSubject[] = [
  {
    key: 'female',
    label: '女',
    subject: 'a young adult woman, hair pulled back, plain white crew-neck top, calm neutral expression, front-facing head-and-shoulders portrait',
  },
  {
    key: 'male',
    label: '男',
    subject: 'a young adult man, short cropped hair, plain white crew-neck top, calm neutral expression, front-facing head-and-shoulders portrait',
  },
]

/** ★ 光位常量（英文）—— 12 张完全一致 */
export const AESTHETIC_THUMBNAIL_LIGHTING =
  'soft key light from the upper left at 45 degrees, gentle fill light from the right, subtle rim light separating the shoulders from the backdrop, even neutral color balance, crisp focus on the face, plain light grey seamless studio backdrop'

/** ★ 负面词常量（英文）—— 12 张完全一致 */
export const AESTHETIC_THUMBNAIL_NEGATIVE =
  'text, watermark, signature, extra people, props, clutter, harsh shadows, strong color cast, deformed hands, blurry face'

/** ★ seed 常量 —— 固定（12 张共用同一个; ★ 注意：provider 不保证确定性，见文件头说明） */
export const AESTHETIC_THUMBNAIL_SEED = 20241224

export interface AestheticThumbnailFixture {
  /** 档位 slug（落库进 image_generations.style） */
  tierSlug: string
  /** 档位 label */
  tierLabel: string
  /** 主体标识（落库进 image_generations.frame_type） */
  subjectKey: AestheticThumbnailSubjectKey
  /** 主体 label */
  subjectLabel: string
  /** 该档的 token（★ 逐字取自档位表 —— 不另写一份） */
  tierTokens: string
  /** 光位 */
  lighting: string
  /** 完整提示词 = 主体 + 档位 token + 光位 */
  prompt: string
  /** 固定 seed */
  seed: number
  /** 固定负面词 */
  negativePrompt: string
}

/**
 * 组出 12 组 fixture（6 档 × 男女）—— ★ 档位表加了新修饰档 ⇒ 这里自动跟着变。
 *   ★ 档位 token 一律从档位表逐字取（getCharacterAestheticOption）⇒ 不会与档位表走偏。
 *   ★ 中性档的 token 为空串 ⇒ 提示词里就不带那段（不是空句）。
 */
export function buildAestheticThumbnailFixtures(): AestheticThumbnailFixture[] {
  const out: AestheticThumbnailFixture[] = []
  for (const tier of CHARACTER_AESTHETICS) {
    const option = getCharacterAestheticOption(tier.slug)
    const tierTokens = option?.tokens ?? ''
    for (const subject of AESTHETIC_THUMBNAIL_SUBJECTS) {
      const prompt = [subject.subject, tierTokens, AESTHETIC_THUMBNAIL_LIGHTING]
        .map(s => String(s || '').trim())
        .filter(Boolean)
        .join(', ')
      out.push({
        tierSlug: tier.slug,
        tierLabel: tier.label,
        subjectKey: subject.key,
        subjectLabel: subject.label,
        tierTokens,
        lighting: AESTHETIC_THUMBNAIL_LIGHTING,
        prompt,
        seed: AESTHETIC_THUMBNAIL_SEED,
        negativePrompt: AESTHETIC_THUMBNAIL_NEGATIVE,
      })
    }
  }
  return out
}

/** 档位 slug → 该档的 fixture 列表（2 条：女 / 男） */
export function aestheticThumbnailFixturesOfTier(tierSlug: string): AestheticThumbnailFixture[] {
  return buildAestheticThumbnailFixtures().filter(f => f.tierSlug === tierSlug)
}

/**
 * ★ msg-20261224-009 (AC3): 默认视图排除角色美学实例图（显式带 image_type 时放行）。
 *   ★ 纯函数 ⇒ 断言台可离线机械判定（不必连库）。
 */
export function excludeAestheticThumbnailRows<T extends { imageType?: string | null }>(
  rows: T[],
  imageType?: string | null,
): T[] {
  if (imageType === AESTHETIC_THUMBNAIL_IMAGE_TYPE) return rows
  return (rows || []).filter(r => r?.imageType !== AESTHETIC_THUMBNAIL_IMAGE_TYPE)
}
