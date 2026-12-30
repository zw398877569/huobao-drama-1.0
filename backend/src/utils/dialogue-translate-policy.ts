/**
 * ★ msg-20260730-027: 台词跨语种翻译的【纯判定层】（零 import / 零 IO ⇒ 可离线断言）
 *
 * 与 services/dialogue-language-translate.ts 的分工：
 *   · 本文件 = 纯函数（要不要翻 / 翻成什么 / system prompt 怎么写）⇒ 断言脚本直接引它，不连 DB、不发请求
 *   · service = 查音色语种（DB）+ 调 LLM（扣费）⇒ 只在真的合成配音时走
 *
 * 用户 2026-12-30 拍板的口径（027 单）：
 *   ① 成片按【音色语种】出声（韩语音色 ⇒ 成片也说韩语）
 *   ② 复用现有翻译系统那条线（翻译 prompt 那条链路）来处理台词
 *   ④ 中文音色的成片台词逐字不变
 *   ⑤ 中文 ↔ 粤语不翻译
 *   ⑥ 语种判不出的角色 ⇒ 行为与改动前完全一致（放行 + 留痕，不静默改写台词）
 */

import { detectTextLanguage } from './voice-language-guard.js'

/**
 * 音色语种 → 翻译目标语言（中文名 + 英文名；给模型更稳）
 * ★ 中文 / 粤语 不在表里（不翻译，见 decideDialogueTranslation）
 */
export const DIALOGUE_TRANSLATE_TARGETS: Record<string, string> = {
  '韩语': 'Korean (韩语)',
  '日语': 'Japanese (日语)',
  '英语': 'English (英语)',
  '葡萄牙语': 'Portuguese (葡萄牙语)',
  '西班牙语': 'Spanish (西班牙语)',
  '印尼语': 'Indonesian (印尼语)',
  '俄语': 'Russian (俄语)',
  '法语': 'French (法语)',
  '泰语': 'Thai (泰语)',
  '波兰语': 'Polish (波兰语)',
  '罗马尼亚语': 'Romanian (罗马尼亚语)',
  '希腊语': 'Greek (希腊语)',
  '捷克语': 'Czech (捷克语)',
  '芬兰语': 'Finnish (芬兰语)',
  '印地语': 'Hindi (印地语)',
  '意大利语': 'Italian (意大利语)',
  '德语': 'German (德语)',
  '乌克兰语': 'Ukrainian (乌克兰语)',
  '阿拉伯语': 'Arabic (阿拉伯语)',
  '土耳其语': 'Turkish (土耳其语)',
  '越南语': 'Vietnamese (越南语)',
  '荷兰语': 'Dutch (荷兰语)',
}

/** 中文系音色语种（台词逐字不变） */
const CHINESE_LANGUAGES = new Set(['中文', '普通话', '汉语', '中文（普通话）'])
/** 粤语音色（中文 ↔ 粤语不翻译） */
const CANTONESE_LANGUAGES = new Set(['粤语'])

export type DialogueTranslateReason =
  | 'empty-text'
  | 'voice-language-unknown'
  | 'voice-language-unsupported'
  | 'chinese-voice'
  | 'cantonese-voice'
  | 'text-language-unknown'
  | 'text-already-target'
  | 'need-translate'

export interface DialogueTranslateDecision {
  /** 要不要翻译这一段台词 */
  translate: boolean
  /** 为什么（决定性证据，落日志 / 断言用） */
  reason: DialogueTranslateReason
  /** 台词本身的语种（判不出 = null） */
  sourceLanguage: string | null
  /** 目标语种（= 音色语种；不翻译时为 null） */
  targetLanguage: string | null
  /** 给 LLM 的目标语言描述 */
  targetPrompt: string | null
}

/**
 * 判定这一段台词要不要翻译（纯函数 ⇒ 可离线断言）
 *
 * 不翻译的情形（AC3 / AC4）：
 *   - 台词为空
 *   - 音色语种判不出（音色不在库里 / 前缀规则也认不出）⇒ 放行 + 留痕，行为与改动前完全一致
 *   - 音色语种标签不在翻译表内（未来新增语种没登记）⇒ 同上
 *   - 中文音色（台词逐字不变）
 *   - 粤语音色（中文 ↔ 粤语不翻译）
 *   - 台词语种判不出
 *   - 台词已经是目标语种
 */
export function decideDialogueTranslation(args: {
  text: string
  voiceLanguage?: string | null
}): DialogueTranslateDecision {
  const text = String(args.text || '')
  const voiceLanguage = String(args.voiceLanguage || '').trim()
  const base = {
    sourceLanguage: null as string | null,
    targetLanguage: null as string | null,
    targetPrompt: null as string | null,
  }

  if (!text.trim()) return { ...base, translate: false, reason: 'empty-text' }
  if (!voiceLanguage) return { ...base, translate: false, reason: 'voice-language-unknown' }
  if (CANTONESE_LANGUAGES.has(voiceLanguage)) return { ...base, translate: false, reason: 'cantonese-voice' }
  if (CHINESE_LANGUAGES.has(voiceLanguage)) return { ...base, translate: false, reason: 'chinese-voice' }

  const targetPrompt = DIALOGUE_TRANSLATE_TARGETS[voiceLanguage] || null
  if (!targetPrompt) return { ...base, translate: false, reason: 'voice-language-unsupported' }

  const sourceLanguage = detectTextLanguage(text)
  if (!sourceLanguage) return { ...base, translate: false, reason: 'text-language-unknown' }
  if (sourceLanguage === voiceLanguage) {
    return { sourceLanguage, targetLanguage: null, targetPrompt: null, translate: false, reason: 'text-already-target' }
  }
  return { sourceLanguage, targetLanguage: voiceLanguage, targetPrompt, translate: true, reason: 'need-translate' }
}

/**
 * 台词翻译用的 system prompt（配音口径：口语化、长度接近、不加解释）
 */
export function buildDialogueTranslateSystem(targetPrompt: string, sourceLanguage: string | null): string {
  const source = sourceLanguage || 'the source language'
  return [
    'You are a dubbing translator for short-drama voice acting.',
    `Translate the given dialogue line from ${source} into ${targetPrompt}.`,
    'Rules:',
    '- Output ONLY the translated line. No explanation, no quotes, no speaker label, no markdown.',
    '- Keep the meaning, the tone and the emotional color of the original line.',
    '- Make it natural to speak aloud, roughly the same length as the source.',
    '- Keep names, titles and proper nouns as they appear in the source unless the target language clearly needs another rendering.',
    '- Do not add narration, stage directions, extra sentences or sound effects.',
  ].join(' ')
}

/**
 * 开关：DIALOGUE_TRANSLATE=0 ⇒ 全链路关闭（回滚闸门，不删代码）
 */
export function isDialogueTranslateEnabled(): boolean {
  return String(process.env.DIALOGUE_TRANSLATE ?? '').trim() !== '0'
}

/** 去掉空白/标点后比较（判"翻译没生效"用） */
export function normalizeForCompare(text: string): string {
  return String(text || '').replace(/\s+/g, '').replace(/[.。!！?？,，;；:：]/g, '')
}
