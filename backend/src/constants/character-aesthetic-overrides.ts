/**
 * ★ msg-20261225-019 (AC3) —— 角色级【异化观感】档 (aesthetic override)
 *
 * 【为什么是另一条通道】
 *   剧集级的角色美学是【族 + 修饰】两段 (msg-20261225-015): 族管脸型, 修饰管渲染强度/材质。
 *   而『这个角色是个鬼 / 妖 / 器物 / 机器人』这种【非人观感】是**角色自己的形貌**,
 *   不是剧集级的渲染修饰 ⇒ 走【角色级 override】(characters.aesthetic_override), 不进族/修饰。
 *
 * 【三条口径】
 *   1. ★ 异化 token 走【角色 traits】通道 (角色自己的外貌描述), 不走剧集级族/修饰 ⇒
 *      两套 token 不会互相打架 (剧集级那套仍然受 029 的非人豁免约束, 一字不动)。
 *   2. ★ 存量行一律 NULL (不回填): 没设 override 的角色行为与改动前逐字一致。
 *   3. ★ 本表是【角色级】的形貌描述 —— 允许写形貌特征 (它就是角色自己的长相);
 *      剧集级 token 的 008 硬约束 (不定义形状·骨相) 不适用于这里, 因为这里没有第二套形状指令。
 *      但仍禁: 画风词 / 否定句 / 发色瞳色 / 年龄。
 *
 * 【零副作用】纯常量 + 纯函数 ⇒ 不连库、不发请求、不生成任何素材, 断言台可离线机械判定。
 */
import type { CharacterAestheticDimension } from './character-aesthetics.js'

export interface CharacterAestheticOverrideOption {
  /** 落进 characters.aesthetic_override 的 slug (null / '' = 无 override) */
  slug: string
  /** 中文 label (角色卡下拉显示) */
  label: string
  /** 一句话说明 (角色卡下拉副标题) */
  hint: string
  /** ★ 正向提示词 token (英文) —— 走角色 traits 通道注进角色自己的外貌描述 */
  tokens: string
  /** 该档能被自由文本命中的词 */
  keywords: string[]
  /** 维度 → 该档里对应的那一句 (角色级参考用; 不参与剧集级 note 降权) */
  dimensions: CharacterAestheticDimension[]
}

/**
 * ★ 非人异化档 (3 个) —— 供用户定稿; ★ token 逐条列在回执里。
 *   ★ slug 命名风格与既有 slug 一致 (小写连字符)。
 */
export const CHARACTER_AESTHETIC_OVERRIDES: CharacterAestheticOverrideOption[] = [
  {
    slug: 'beastly',
    label: '兽化',
    hint: '兽形特征（毛皮 / 吻部 / 爪）',
    tokens: 'Bestial traits, coarse matted fur texture, heavy lupine muzzle, clawed digits, feral hunched posture',
    keywords: ['兽化', '兽形', '兽', 'beastly', 'beast', 'feral'],
    dimensions: [
      { dim: 'alienated', sentence: 'Bestial traits, coarse matted fur texture, heavy lupine muzzle, clawed digits, feral hunched posture' },
    ],
  },
  {
    slug: 'ghostly',
    label: '鬼魅',
    hint: '半透明灵体（雾气 / 幽光 / 空洞）',
    tokens: 'Spectral translucent skin, faint vapor trailing off the form, hollow shadowed eye sockets, dim cold luminescence',
    keywords: ['鬼魅', '鬼气', '灵体', 'ghostly', 'spectral', 'ghost'],
    dimensions: [
      { dim: 'alienated', sentence: 'Spectral translucent skin, faint vapor trailing off the form, hollow shadowed eye sockets, dim cold luminescence' },
    ],
  },
  {
    slug: 'amorphous',
    label: '异形',
    hint: '不稳定形态（无定形 / 不对称 / 半透明）',
    tokens: 'Amorphous shifting form, uneven wet surface texture, asymmetrical limbs of uneven length, dim translucent flesh',
    keywords: ['异形', '非人形态', '变形', 'amorphous', 'shifting form', 'mutating'],
    dimensions: [
      { dim: 'alienated', sentence: 'Amorphous shifting form, uneven wet surface texture, asymmetrical limbs of uneven length, dim translucent flesh' },
    ],
  },
]

export const CHARACTER_AESTHETIC_OVERRIDE_SLUGS = CHARACTER_AESTHETIC_OVERRIDES.map(o => o.slug)

/** slug → option (不认得 ⇒ null) */
export function getCharacterAestheticOverrideOption(slug?: string | null): CharacterAestheticOverrideOption | null {
  const k = String(slug || '').trim()
  if (!k) return null
  return CHARACTER_AESTHETIC_OVERRIDES.find(o => o.slug === k) || null
}

/** slug → token (不认得 / 空 ⇒ 空串 ⇒ 不注入) */
export function getCharacterAestheticOverrideTokens(slug?: string | null): string {
  return getCharacterAestheticOverrideOption(slug)?.tokens || ''
}
