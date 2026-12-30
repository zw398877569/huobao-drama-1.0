/**
 * ★ qa-20261230-003: agent 分配的【试听样本】语种必须跟【音色语种】走
 *
 * 现象（用户 2026-12-30 实测）：音色页【语种=韩语】下点【重新分配】⇒ 角色分到韩语音色（002 的筛选跟随生效），
 *   但点【试听】播出来还是中文，点【重新试听】才是韩语 ⇒ 试听样本与音色语种脱钩。
 *
 * 根因：agent 的 assign_voice 工具带 sample_text 参数（agent 写的角色真实台词，通常是中文），
 *   而 `(sample_text || '').trim() || voiceSampleText(charName, voiceSampleLanguage)`
 *   让 agent 的文本【优先】⇒ 覆盖了 026/001 的「按音色语种派生」口径 ⇒ 韩语音色拿中文台词去念。
 *
 * 口径（QA 单 AC1~AC4；用户拍板口径的延伸，不得自行改）：
 *   · agent 自带 sample_text 只在【它的语种 == 音色语种】时采用；
 *   · 语种不符（含判不出）⇒ 丢弃它，改用【音色语种模板】派生；
 *   · 中文 ↔ 粤语互认（粤语音色用 Chinese,Yue 朗读中文文本是对的）⇒ 中文/粤语音色的老行为一字不变（AC3）；
 *   · 音色语种判不出 ⇒ 回落音色语种模板（模板再回落中文）⇒ 不报错、不打断分配（AC4）。
 *
 * ★ 纯函数（零 IO）⇒ 可离线断言；本文件不碰 021/026 的语种口径与样本文本表。
 */

import { detectTextLanguage } from '../utils/voice-language-guard.js'

/**
 * 中文系（含粤语）互认：
 *   粤语音色用官方 language_boost=Chinese,Yue 朗读中文文本是对的（026 的粤语模板本身就是中文文本）
 *   ⇒ 中文/粤语之间的 sample_text 不算【语种不符】。
 */
const CHINESE_FAMILY = new Set(['中文', '普通话', '汉语', '粤语'])

export type VoiceSampleTextSource = 'agent' | 'template'

export type VoiceSampleTextReason =
  | 'agent-sample-empty'
  | 'voice-language-unknown'
  | 'sample-language-unknown'
  | 'sample-language-mismatch'
  | 'sample-language-match'

export interface VoiceSampleTextDecision {
  /** 最终用于生成试听样本的文本 */
  text: string
  /** 用了 agent 自带文本，还是音色语种模板 */
  source: VoiceSampleTextSource
  /** 为什么（决定性证据，落日志 / 断言用） */
  reason: VoiceSampleTextReason
  /** agent 自带文本的语种（判不出 = null） */
  sampleLanguage: string | null
  /** 音色语种（判不出 = null） */
  voiceLanguage: string | null
}

/** 两个语种能不能共用一份文本（中文 ↔ 粤语互认） */
export function isVoiceSampleLanguageCompatible(
  sampleLanguage: string | null | undefined,
  voiceLanguage: string | null | undefined,
): boolean {
  const s = String(sampleLanguage || '').trim()
  const v = String(voiceLanguage || '').trim()
  if (!s || !v) return false
  if (s === v) return true
  return CHINESE_FAMILY.has(s) && CHINESE_FAMILY.has(v)
}

/**
 * 判定试听样本用哪份文本（纯函数 ⇒ 可离线断言）
 *
 * @param agentSampleText agent 自带的台词片段（可空）
 * @param voiceLanguage    音色语种（ai_voices.language → 前缀规则；判不出 = 空）
 * @param templateText     按音色语种模板派生出来的文本（调用方用 voiceSampleText(name, voiceLanguage) 算好）
 */
export function decideVoiceSampleText(args: {
  agentSampleText?: string | null
  voiceLanguage?: string | null
  templateText: string
}): VoiceSampleTextDecision {
  const agentText = String(args.agentSampleText || '').trim()
  const voiceLanguage = String(args.voiceLanguage || '').trim()
  const templateText = String(args.templateText || '')

  if (!agentText) {
    return { text: templateText, source: 'template', reason: 'agent-sample-empty', sampleLanguage: null, voiceLanguage: voiceLanguage || null }
  }
  if (!voiceLanguage) {
    // 音色语种判不出 ⇒ 回落音色语种模板（模板自己会回落中文）⇒ 不报错、不打断分配
    return { text: templateText, source: 'template', reason: 'voice-language-unknown', sampleLanguage: null, voiceLanguage: null }
  }

  const sampleLanguage = detectTextLanguage(agentText)
  if (!sampleLanguage) {
    // 自带文本语种判不出 ⇒ 不敢拿它去配韩语音色 ⇒ 丢弃，改用模板
    return { text: templateText, source: 'template', reason: 'sample-language-unknown', sampleLanguage: null, voiceLanguage }
  }
  if (!isVoiceSampleLanguageCompatible(sampleLanguage, voiceLanguage)) {
    return { text: templateText, source: 'template', reason: 'sample-language-mismatch', sampleLanguage, voiceLanguage }
  }
  return { text: agentText, source: 'agent', reason: 'sample-language-match', sampleLanguage, voiceLanguage }
}
