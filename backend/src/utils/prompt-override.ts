/**
 * ★ msg-20261208-038: 生图 prompt 的【三段拆分 / 覆盖层重组】—— 纯函数模块 (零 import 副作用之外只依赖两个纯模块)
 *
 * 【背景】
 *   角色 / 道具 / 场景三类图片的 prompt 之前是黑盒 —— 用户看不到实际送进模型的提示词,
 *   也改不了 (今天的『道具图带出人』『角色图被审核拒』全靠人肉查生产库 + flow-log 才定位到)。
 *   用户拍板: ① 存储 = 新增独立覆盖层 (不改现有 prompt 列) ② 只编辑【主体描述段】,
 *   画风 token 与固定尾巴只读灰显 ③ 保存只落库, 不自动生图。
 *
 * 【最终 prompt 的结构 (由 composeFinalImagePrompt 决定, 顺序固定)】
 *   [画风 token 前缀] + [主体描述 + kind 硬约束] + [画风固定尾巴]
 *     · 画风 token 前缀 = prop / scene 前置; character 不前置 (角色图的画风 token 内嵌在角色模板里)
 *     · kind 硬约束   = applyKindConstraint 追加的那一段 (场景无人 / 角色无文字 / 道具无人无手) —— 只读
 *     · 固定尾巴     = 画风预设自己声明的 suffix (写实/电影感家族才有)
 *
 * 【拆分靠确定性锚点, 不猜】
 *   suffix 与 kind 硬约束都是【代码层确定性追加】的 ⇒ 可以从尾部精确剥掉;
 *   画风 token 前缀由画风预设算出 ⇒ 可以从头部精确剥掉。剥不掉就当没有 (不猜、不截断)。
 *
 * 【零回归保证】
 *   composeImagePromptWithOverride(..., override='') 直接返回原串 ⇒ 覆盖层为空时逐字不变 (AC2)。
 */
import { resolveVisualStyle, splitStyleTokens, LEGACY_CINEMATIC_TAIL } from './visual-style-prompt.js'
import { KIND_CONSTRAINTS } from './image-kind-constraints.js'

/** 三类入口 (用户拍板: 角色形象图 / 道具图 / 场景图; 镜头首尾帧不在本单范围) */
export type PromptOverrideAssetType = 'character' | 'prop' | 'scene'

export const PROMPT_OVERRIDE_ASSET_TYPES: PromptOverrideAssetType[] = ['character', 'prop', 'scene']

export function isPromptOverrideAssetType(v: unknown): v is PromptOverrideAssetType {
  return v === 'character' || v === 'prop' || v === 'scene'
}

export interface PromptSegmentOptions {
  /** drama.style (画风预设的来源 —— 决定 token 前缀与固定尾巴) */
  style?: string | null
  /** 三类入口 */
  assetKind: PromptOverrideAssetType
}

export interface PromptSegments {
  /** 画风 token 段 (只读; character = 空 —— 角色图的画风 token 内嵌在角色模板里, 不单独前置) */
  tokens: string
  /** 主体描述段 (★ 唯一允许编辑的一段) */
  subject: string
  /** 固定尾巴段 (kind 硬约束 + 画风固定尾巴; 只读) */
  tail: string
}

/**
 * 把一条【最终送模型的 prompt】拆成三段。
 *
 * @param finalPrompt 最终送给图片模型的完整提示词 (生产库 image_generations.prompt 就是它)
 */
export function splitImagePromptSegments(finalPrompt: string, opts: PromptSegmentOptions): PromptSegments {
  const src = String(finalPrompt || '').trim()
  if (!src) return { tokens: '', subject: '', tail: '' }

  const def = resolveVisualStyle(opts.style)
  const kind = opts.assetKind
  let rest = src
  const tailParts: string[] = []

  // ① 画风固定尾巴 (def.suffix) —— 从尾部精确剥
  const suffix = String(def.suffix || '').trim()
  if (suffix && rest.endsWith(suffix)) {
    tailParts.unshift(suffix)
    rest = rest.slice(0, rest.length - suffix.length).replace(/[,\s]+$/, '')
  }

  // ①bis ★ msg-20261211-007 (AC3): 固定尾巴不再【无条件追加】⇒ 存量 prompt 里还带着那句旧电影感尾时,
  //   仍要把它认成【固定尾巴段】—— 不许它掉进【主体描述段】变成用户可编辑的正文。
  const legacyTail = String(LEGACY_CINEMATIC_TAIL || '').trim()
  if (legacyTail && rest.endsWith(legacyTail)) {
    tailParts.unshift(legacyTail)
    rest = rest.slice(0, rest.length - legacyTail.length).replace(/[,\s]+$/, '')
  }

  // ② kind 硬约束 (applyKindConstraint 追加的那一段) —— 从尾部精确剥 (只读, 不许被用户改掉)
  const constraint = String(KIND_CONSTRAINTS[kind] || '').replace(/^[\s,]+/, '').trim()
  if (constraint && rest.endsWith(constraint)) {
    tailParts.unshift(constraint)
    rest = rest.slice(0, rest.length - constraint.length).replace(/[,\s]+$/, '')
  }

  // ③ 画风 token 前缀 —— 从头部精确剥 (character 不前置 ⇒ 不剥)
  let tokens = ''
  if (kind !== 'character') {
    const tokenStr = splitStyleTokens(def.shotTokens).join(', ').trim()
    if (tokenStr && rest.startsWith(tokenStr)) {
      tokens = tokenStr
      rest = rest.slice(tokenStr.length).replace(/^[\s,]+/, '')
    }
  }

  return { tokens, subject: rest.trim(), tail: tailParts.join(', ') }
}

/**
 * 用覆盖层里的【主体描述】重组最终 prompt。
 *
 * ★ 覆盖层为空 ⇒ 原样返回 (逐字不变, 零回归 · AC2)
 * ★ 覆盖层非空 ⇒ [画风 token] + [用户编辑的主体描述] + [固定尾巴] (AC6③: token 在最前、尾巴在最后)
 */
export function composeImagePromptWithOverride(
  finalPrompt: string,
  opts: PromptSegmentOptions,
  subjectOverride?: string | null,
): string {
  const override = String(subjectOverride ?? '').trim()
  if (!override) return String(finalPrompt || '')
  const { tokens, tail } = splitImagePromptSegments(finalPrompt, opts)
  return [tokens, override, tail].filter(Boolean).join(', ')
}

/**
 * 当前生效的主体描述 = 覆盖层优先, 没有覆盖层就用原 prompt 拆出来的体段。
 * (读取接口要把这两个值一起返回 —— 用户要能看到『上次送模型的 prompt』和『现在生效的主体描述』)
 */
export function effectivePromptSubject(
  finalPrompt: string,
  opts: PromptSegmentOptions,
  subjectOverride?: string | null,
): string {
  const override = String(subjectOverride ?? '').trim()
  if (override) return override
  return splitImagePromptSegments(finalPrompt, opts).subject
}
