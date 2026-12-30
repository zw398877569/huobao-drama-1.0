/**
 * ★ msg-20260730-027: 成片 / 逐镜配音按【音色语种】出声（跨语种台词翻译）
 *
 * 用户 2026-12-30 拍板：
 *   ① 成片按【音色语种】出声（韩语音色 ⇒ 成片也说韩语）
 *   ② 实现方向 = 复用现有翻译系统那条线（翻译 prompt 那条链路）来处理台词
 *
 * ★ 可行性依据（027 单 AC1 的核心结论）：
 *   现有翻译链路 = services/ai.ts 的 translateImagePromptToEnglish / translateVideoPromptToEnglish，
 *   两者共用同一套底座：
 *     resolvePromptLLMConfigCandidates()  —— translate 配置 → sanitizer 快模型 → text 配置（最多 3 条）
 *     requestPromptLLM()                   —— temperature=0 / max_tokens / 超时 / 同配置内重试 / 换配置重试
 *   ⇒ 【机制】整段可复用；只有【system prompt 正文】是英文提示词专用
 *     （translateVideoPromptToEnglish 甚至明确要求"中文对白不许翻译"）⇒ 台词翻译另写一段 system prompt，
 *     底座（配置解析 / 重试 / 日志 / 计费口径）一个字不动。
 *
 * ★ 与既有翻译底座的关键差别（别踩）：
 *   callTextLLMForPrompt 失败时【静默返回原文】（prompt 场景能接受）；
 *   台词翻译失败必须【抛错】—— 027 单 AC6：不许静默回落成中文念 ⇒ 用 ai.ts 的 callTextLLMStrict。
 *
 * ★ 分层：
 *   · utils/dialogue-translate-policy.ts = 纯判定（要不要翻 / 翻成什么 / system prompt）⇒ 断言脚本直接引它
 *   · 本文件 = 查音色语种（DB）+ 调 LLM（扣费）⇒ 只在真的合成配音时走
 */

import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { resolveVoiceLanguage } from './tts-catalog.js'
import { callTextLLMStrict } from './ai.js'
import {
  buildDialogueTranslateSystem,
  normalizeForCompare,
} from '../utils/dialogue-translate-policy.js'

// ★ 纯判定层转出（service 与 policy 同源 ⇒ 合成链路与断言用的是同一套口径）
export {
  DIALOGUE_TRANSLATE_TARGETS,
  decideDialogueTranslation,
  buildDialogueTranslateSystem,
  isDialogueTranslateEnabled,
  type DialogueTranslateDecision,
  type DialogueTranslateReason,
} from '../utils/dialogue-translate-policy.js'

/**
 * 查音色语种：ai_voices.language（库里的权威标签）→ 兜底前缀规则（026 的同一把尺子）
 * ★ 查不到 = null（判不出 ⇒ 不翻译 + 留痕，AC4）
 */
const VOICE_LANGUAGE_CACHE = new Map<string, string | null>()

export function getVoiceLanguage(voiceId: string): string | null {
  const id = String(voiceId || '').trim()
  if (!id) return null
  if (VOICE_LANGUAGE_CACHE.has(id)) return VOICE_LANGUAGE_CACHE.get(id) || null

  let language = ''
  try {
    const [row] = db
      .select({ language: schema.aiVoices.language })
      .from(schema.aiVoices)
      .where(eq(schema.aiVoices.voiceId, id))
      .limit(1)
      .all()
    language = String(row?.language || '').trim()
  } catch {
    language = ''
  }
  if (!language) {
    try {
      language = String(resolveVoiceLanguage(id, '').language || '').trim()
    } catch {
      language = ''
    }
  }
  const result = language || null
  VOICE_LANGUAGE_CACHE.set(id, result)
  return result
}

/** 进程内译文缓存（同集重复生成配音不重复调 LLM ⇒ 不重复扣费） */
const DIALOGUE_TRANSLATE_CACHE = new Map<string, string>()

export interface TranslateDialogueArgs {
  text: string
  targetLanguage: string
  targetPrompt: string
  sourceLanguage: string | null
}

/**
 * 把一句台词翻成目标语种（★ 失败抛错 —— 不静默回落成原文）
 */
export async function translateDialogueToLanguage(args: TranslateDialogueArgs): Promise<string> {
  const cacheKey = `${args.targetLanguage}::${args.text}`
  const cached = DIALOGUE_TRANSLATE_CACHE.get(cacheKey)
  if (cached) return cached

  const systemPrompt = buildDialogueTranslateSystem(args.targetPrompt, args.sourceLanguage)
  const raw = await callTextLLMStrict(args.text, systemPrompt)
  const out = String(raw || '').trim()
  if (!out) throw new Error('翻译结果为空')
  if (normalizeForCompare(out) === normalizeForCompare(args.text)) {
    throw new Error('译文与原文相同（翻译没生效）')
  }
  DIALOGUE_TRANSLATE_CACHE.set(cacheKey, out)
  return out
}

/** 测试/断言用：清掉进程内缓存 */
export function clearDialogueTranslateCache(): void {
  DIALOGUE_TRANSLATE_CACHE.clear()
}
