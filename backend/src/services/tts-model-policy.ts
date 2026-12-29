/**
 * ★ msg-20260729-022: 音频（MiniMax TTS）模型取用策略 —— 纯函数, 可离线断言
 *
 * 【为什么要有】
 *   · 用户在设置页能看到官方 8 个语音模型, 但合成时【永远只用清单第一个】
 *     (speech-2.8-hd) ⇒ turbo 等模型形同摆设, 且没有任何入口能切。
 *   · 旧系列模型 (speech-01* / speech-02*) 不支持 Persian / Filipino / Tamil,
 *     而现状只校验 language_boost 在不在官方 41 项枚举内 ⇒ 选了旧模型 + 这三种语种
 *     只能在【请求之后】报错, 用户白等一轮。
 *
 * 【口径】（用户 2026-12-29 拍板 D3 + AGENTS.md 既定生效顺序）
 *   页面显式传参 > 全局默认 (service_type='audio') > 本集音频配置（清单第一个）> 回落常量
 *   ★ 没配全局默认时, 取用结果与改动前完全一致（不因这一单让默认行为漂移）。
 *   ★ 每集锁到模型级（要加 schema）不在本单范围。
 */
import {
  MINIMAX_DEFAULT_MODEL,
  MINIMAX_LEGACY_MODEL_UNSUPPORTED_LANGUAGES,
  MINIMAX_TTS_MODELS,
  type TtsModelOption,
} from './tts-catalog.js'

/** 模型是从哪一层取到的（写进日志, 便于回溯"为什么用了这个模型"） */
export type TtsModelSource = 'request' | 'global_default' | 'config_first' | 'fallback_default'

export interface TtsModelDecision {
  ok: true
  model: string
  source: TtsModelSource
}

/**
 * 音频模型取用优先级（纯函数）
 *   ① 页面/调用方显式传参 → request
 *   ② 全局默认音频模型（global_default_models.service_type='audio'）→ global_default
 *   ③ 本集音频配置的模型清单第一个 → config_first
 *   ④ 都没有 → 回落常量 MINIMAX_DEFAULT_MODEL → fallback_default
 */
export function decideTtsModel(args: {
  /** 页面/调用方显式指定的模型（请求级覆盖, 不落库） */
  explicitModel?: string | null
  /** 全局默认音频模型的 model 名（不含 configId） */
  globalDefaultModel?: string | null
  /** 本集音频配置的模型清单 */
  configModels?: string[] | null
  /** 回落常量（默认 MINIMAX_DEFAULT_MODEL） */
  defaultModel?: string
}): TtsModelDecision {
  const explicit = (args.explicitModel || '').trim()
  if (explicit) return { ok: true, model: explicit, source: 'request' }
  const globalDefault = (args.globalDefaultModel || '').trim()
  if (globalDefault) return { ok: true, model: globalDefault, source: 'global_default' }
  const first = (args.configModels || []).map((m) => (m || '').trim()).filter(Boolean)[0]
  if (first) return { ok: true, model: first, source: 'config_first' }
  const fallback = (args.defaultModel || MINIMAX_DEFAULT_MODEL).trim() || MINIMAX_DEFAULT_MODEL
  return { ok: true, model: fallback, source: 'fallback_default' }
}

/** 旧系列模型（speech-01* / speech-02*）—— 官方不支持 Persian / Filipino / Tamil */
export function isLegacyTtsModel(model?: string | null): boolean {
  const m = (model || '').trim().toLowerCase()
  return m.startsWith('speech-01') || m.startsWith('speech-02')
}

export interface TtsLanguageSupport {
  ok: boolean
  /** 不可用时的可读原因（直接给用户看） */
  reason?: string
}

/**
 * 校验「模型 × language_boost」是否兼容 —— 请求前拦截, 不等平台报错
 *   · 旧系列模型 (speech-01* / speech-02*) + Persian/Filipino/Tamil ⇒ 拦
 *   · 其余组合一律放行（不误伤）
 */
export function checkTtsModelLanguageSupport(args: {
  model?: string | null
  languageBoost?: string | null
}): TtsLanguageSupport {
  const model = (args.model || '').trim()
  const boost = (args.languageBoost || '').trim()
  if (!boost || !isLegacyTtsModel(model)) return { ok: true }
  if (!MINIMAX_LEGACY_MODEL_UNSUPPORTED_LANGUAGES.includes(boost)) return { ok: true }
  return {
    ok: false,
    reason: `模型 ${model} 是旧系列, 官方不支持语种 ${boost}`
      + `（${MINIMAX_LEGACY_MODEL_UNSUPPORTED_LANGUAGES.join(' / ')} 三种语种只有 speech-2.6 及以上支持）`
      + ' ⇒ 请换一个模型（如 speech-2.8-turbo）或换一个 language_boost',
  }
}

/**
 * 给前端（023 单）用：某个 language_boost 下可选的模型清单
 *   ⇒ 前端按这个过滤下拉, 不用自己维护一张"模型 × 语种"表
 */
export function listTtsModelsForLanguageBoost(languageBoost?: string | null): TtsModelOption[] {
  const boost = (languageBoost || '').trim()
  return MINIMAX_TTS_MODELS.filter(
    (m) => checkTtsModelLanguageSupport({ model: m.id, languageBoost: boost }).ok,
  )
}

/** 每个模型不支持的 language_boost（目前只有旧系列三语种）—— 前端做选项过滤用 */
export function unsupportedLanguageBoostsByModel(): Record<string, string[]> {
  const out: Record<string, string[]> = {}
  for (const m of MINIMAX_TTS_MODELS) {
    const bad = MINIMAX_LEGACY_MODEL_UNSUPPORTED_LANGUAGES.filter(
      (b) => !checkTtsModelLanguageSupport({ model: m.id, languageBoost: b }).ok,
    )
    if (bad.length) out[m.id] = bad
  }
  return out
}
