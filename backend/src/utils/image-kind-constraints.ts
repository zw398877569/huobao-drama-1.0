/**
 * ★ msg-20261208-038: 各 kind 在【LLM 之后】追加的硬约束 (不会被 LLM 洗掉) —— 抽成独立【纯模块】。
 *
 * 【为什么抽出来】
 *   prompt-sanitizer.ts 依赖 services/ai.js + db (重) ⇒ 离线断言不能 import 它。
 *   本模块零 import ⇒ scripts/assert/assert-prompt-override-038.ts 可以直接 import。
 *   ★ prompt-sanitizer.ts 仍然 re-export applyKindConstraint / ImagePromptKind —— 既有调用方一字不改。
 *
 * 【本模块的语义】(与抽出前逐字一致)
 *   kind 硬约束 = 『这条图必须遵守的最后一道闸』(场景无人 / 角色中性背景无文字 / 道具无人无手)。
 *   ★ 它属于【固定尾巴】—— 用户在 prompt 编辑器里改主体描述时, 这一段不许被改掉。
 */

export type ImagePromptKind = 'character' | 'scene' | 'prop' | 'shot' | 'grid'

/**
 * 各 kind 在【LLM 之后】追加的硬约束 (不会被 LLM 洗掉)。
 *
 * ★ prop 已升级 (msg-20261208-036: 道具参考图带出人物 ⇒ 加『只写道具本体 / 无人无手』分支)。
 * ⚠️ shot / grid 仍暂不加 —— QA msg-20261025-085 fix_3 说"先调查不要直接改",
 *   等 dev 给影响面结论再决定是否升级为单。character / scene 是 fix_1 / fix_2 的 P0/P1 范围。
 */
export const KIND_CONSTRAINTS: Record<ImagePromptKind, string> = {
  scene: ', empty environment, no people, no characters, no human figures, no silhouettes, no human body parts, no one sitting or standing, architecture and furnishings only, no human activity',
  // ★ Sprint 24 fix_2 (PM msg-20261026-101): 角色形象图加 no text 硬约束。
  //   现象 (drama 16 两张角色图都带文字标签 (林达中英混合清单 / 王秀兰俄文乱码 + 幻觉小字))。
  //   原因: characters.ts 模板把中文结构化档案 + 清单式措辞拼进 prompt,
  //         模型理解成"要标注在图上的清单" → 生成类似文字的东西 (语种随机, 是模型渲染不出中文的乱码)。
  //   ⚠️ 已确认 nano-banana adapter 【不支持 negative prompt】
  //      (backend/src/services/adapters/nano-banana-image.ts 里没有 negative 相关代码)
  //      → 只能靠 prompt 里写 no text, 这条是唯一可行的硬手段。
  //   这条约束在【LLM 改写之后】追加 (applyKindConstraint 的位置) → 不会被 LLM 洗掉。
  character: ', plain neutral seamless studio backdrop, even soft lighting, no environment, no room, no street, no outdoor scenery, no furniture in background, character sheet presentation, no text, no letters, no typography, no labels, no captions, no annotations, no signage, no watermark',
  // ★ msg-20261208-036 (AC2): 道具图加『无人无手』硬约束 —— 放在【LLM 改写之后】追加, 不会被洗掉。
  //   这是 AC2 的最后一道闸: 即使 LLM 改写漏了持有人, 生图模型也会收到这条。
  //   ★ 画风 token 在【更后面】由 composeFinalImagePrompt 前置拼接 (kind=prop 本来就拼) ⇒ 不会被这条约束挤掉。
  prop: ', single prop reference image, one isolated prop only, product photography of the object alone, plain neutral seamless studio backdrop, no people, no person, no human figure, no human body parts, no hands, no fingers, no arms, no shoulder, no face, no holder, no one holding it, no one carrying it',
  shot: '',
  grid: '',
}

/** 追加 kind 硬约束 (幂等 —— 已有就不重复追加) */
export function applyKindConstraint(prompt: string, kind: ImagePromptKind): string {
  const constraint = KIND_CONSTRAINTS[kind]
  if (!constraint) return prompt
  const trimmed = String(prompt || '').replace(/[,\s]+$/, '')
  // 幂等判据 (Sprint 21 follow-up, QA msg-20261025-087): 用【完整约束串】判重。
  //
  // ⚠️ 修前用的是 constraint.split(',')[1] (第一个内容短语):
  //   scene     → 'empty environment'
  //   character → 'plain neutral seamless studio backdrop'
  //   这两个都是 LLM 很可能自己写出来的词 —— 一旦命中, 整条硬约束被误判成"已加过"而跳过,
  //   丢掉的正好是 fix_1/fix_2 的核心 (no people 全家桶 / no street / no outdoor scenery /
  //   no furniture in background / character sheet presentation) ⇒ fix_1/fix_2 静默失效,
  //   表现为"这次好了下次又跑偏", 不报错不 fallback, 极难查。
  //
  // 为什么不用"特征短语"判据 (QA 的 fix_A): 特征短语仍有可能被 LLM 写出来 → 还是同一类假跳过。
  //   重复几个词无害, 整条约束消失有害 ⇒ 宁可重复, 不能漏。
  //   (QA 的 fix_C = 完整串 + 特征短语两条一起上, 特征短语那半仍留着假跳过风险, 故未采用)
  if (trimmed.includes(constraint.trim())) return trimmed
  return trimmed + constraint
}

