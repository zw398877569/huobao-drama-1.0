/**
 * ★ msg-20261214-011 —— 人工创建角色条目的【判定与字段归一】（纯函数 · 零 I/O · 零 DB · 零网络）
 *
 * 【为什么】(PM 单 msg-20261214-011)
 *   系统原来没有【创建角色】的入口: 角色只能由拆解的提取规则产生 ⇒ 用户想手工补一条形态条目
 *   （如"画皮女·人形态"并给它出图）只能改剧本 + 等整集重拆（ep42 实测重拆会连带改写全部镜: 32→30 镜、id 全换）。
 *   ⇒ 本模块给"人工侧的可控入口"提供可离线断言的判定层。
 *
 * 【口径】(PM 2026-12-14/15 拍定)
 *   AC1 字段: 名称必填 / role / is_non_human / description / permanent_traits(复用 6 维枚举) / permanent_outfit /
 *              personality / voice_style; 落库 = characters 行 + episode_characters 绑本集。
 *   AC4 同名冲突 ⇒ 明确提示, 不静默覆盖/合并（本模块只判定, 由路由返回 409）。
 *
 * ★ traits / outfit 的清洗直接复用 llm-schema-validator 的 salvagePermanentTraits / salvagePermanentOutfit
 *   （与提取链路同一套 6 维枚举 + 截断口径 ⇒ 人工条目与自动产出条目【同口径】, 不另造一套）。
 */
import { salvagePermanentTraits, salvagePermanentOutfit } from '../services/llm-schema-validator.js'

export interface CharacterCreateInput {
  name?: string | null
  role?: string | null
  description?: string | null
  personality?: string | null
  voiceStyle?: string | null
  isNonHuman?: boolean | number | string | null
  traits?: Array<{ category?: string; value?: string }> | null
  outfit?: string[] | null
}

export interface ExistingCharacterLite {
  id: number
  name: string
}

export interface CharacterCreateFields {
  name: string
  role: string
  description: string
  personality: string
  voiceStyle: string
  isNonHuman: 0 | 1
  traits: Array<{ category: string; value: string }>
  outfit: string[]
  /** 兼容老 image_prompt 注入的文本列（格式: "trait | outfit | [fallback]"） */
  appearancePermanent: string
}

export interface CharacterCreateDecision {
  ok: boolean
  code: 'ok' | 'name_required' | 'name_conflict'
  message: string
  /** 同名冲突时的那条已有角色（AC4: 不静默覆盖/合并） */
  conflict?: ExistingCharacterLite
  fields: CharacterCreateFields
}

/** ★ 同名判定（同一剧集内, 软删除的不算）⇒ AC4 */
export function findNameConflict(
  name: string,
  existing: ExistingCharacterLite[],
): ExistingCharacterLite | null {
  const n = String(name || '').trim()
  if (!n) return null
  const hit = (existing || []).find(x => String(x?.name || '').trim() === n)
  return hit || null
}

/**
 * ★ 人工创建角色条目的判定 + 字段归一（路由与断言共用）。
 *   @param existing 同剧集已有的角色（用于同名冲突判定）
 *   @param dramaId   所属剧（salvage 的 ctx 用）
 */
export function decideCharacterCreate(opts: {
  input: CharacterCreateInput
  existing?: ExistingCharacterLite[]
  dramaId: number
}): CharacterCreateDecision {
  const input = opts.input || {}
  const name = String(input.name ?? '').trim()
  const emptyFields: CharacterCreateFields = {
    name: '',
    role: '',
    description: '',
    personality: '',
    voiceStyle: '',
    isNonHuman: 0,
    traits: [],
    outfit: [],
    appearancePermanent: '',
  }
  if (!name) {
    return {
      ok: false,
      code: 'name_required',
      message: '角色名称必填',
      fields: emptyFields,
    }
  }
  const conflict = findNameConflict(name, opts.existing || [])
  if (conflict) {
    return {
      ok: false,
      code: 'name_conflict',
      message: `本剧已有同名角色「${name}」（id=${conflict.id}）⇒ 已拒绝新建（不静默覆盖/合并）; 请换个名字, 或直接编辑那条`,
      conflict,
      fields: emptyFields,
    }
  }

  // ★ traits / outfit: 复用提取链路同一套清洗（6 维枚举 + 截断 + 非法项挪进 description）
  const { permanent_traits: cleanTraits, fallbackDescription } = salvagePermanentTraits(
    (input.traits as any) || [],
    { dramaId: opts.dramaId, characterName: name },
  )
  const cleanOutfit = salvagePermanentOutfit(
    (input.outfit as any) || [],
    { dramaId: opts.dramaId, characterName: name },
  )
  const traitText = cleanTraits.map(t => `${t.category}: ${t.value}`).join(' | ')
  const outfitText = cleanOutfit.join(' | ')
  const description = String(input.description ?? '').trim()
  const finalDescription = fallbackDescription
    ? `${description}${description ? ' / ' : ''}[plot_state_fallback]: ${fallbackDescription}`.trim()
    : description
  const appearancePermanent = [
    traitText,
    outfitText,
    fallbackDescription ? `[plot_state_fallback]: ${fallbackDescription}` : '',
  ].filter(Boolean).join(' / ')

  const rawNonHuman = input.isNonHuman
  const isNonHuman: 0 | 1 = (
    rawNonHuman === true || rawNonHuman === 1 || rawNonHuman === '1' || rawNonHuman === 'true'
  ) ? 1 : 0

  return {
    ok: true,
    code: 'ok',
    message: 'ok',
    fields: {
      name,
      role: String(input.role ?? '').trim(),
      description: finalDescription,
      personality: String(input.personality ?? '').trim(),
      voiceStyle: String(input.voiceStyle ?? '').trim(),
      isNonHuman,
      traits: cleanTraits,
      outfit: cleanOutfit,
      appearancePermanent,
    },
  }
}
