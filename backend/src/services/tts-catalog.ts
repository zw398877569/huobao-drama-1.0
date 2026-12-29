/**
 * ★ msg-20260728-011: 语音【模型 / 音色 / 方言 / 语种】清单 —— 后端唯一事实源
 *
 * 【为什么要有这一份】
 *   · 前端原来把 MiniMax 的模型清单硬编码在 useSettingsAi.ts（只有 speech-2.8-hd）⇒ 新模型没法选
 *   · 音色同步（POST /ai-voices/sync）又把【非中文、非粤语】的音色全过滤掉 ⇒ 官方有的方言/多语种选不到
 *   · 适配器不发 language_boost ⇒ 粤语这类【需要 language_boost=Chinese,Yue 才生效】的音色实际用不起来
 *
 * 【官方出处】MiniMax 语音合成（同步）文档
 *   https://platform.minimax.cn/docs/api-reference/speech-t2a-http
 *   （model 枚举 / language_boost 枚举 / 音色分组 / 参数范围 / 废弃参数 —— 均取自该页 2026-12-29 实抓）
 *
 * ★ 本模块只放【清单 + 判定】纯逻辑（零 IO、零 DB、零网络）⇒ 可离线断言。
 */
import { isSupportedEmotion } from './character-voice-params.js'

export const MINIMAX_TTS_DOC_URL = 'https://platform.minimax.cn/docs/api-reference/speech-t2a-http'

export interface TtsModelOption {
  id: string
  label: string
  note?: string
}

export interface TtsLanguageOption {
  id: string
  label: string
  note?: string
}

/** ★ 与既有默认一致（不改用户现有默认语音模型选择） */
export const MINIMAX_DEFAULT_MODEL = 'speech-2.8-hd'

/** 官方 model 枚举（speech-t2a-http 文档 T2aV2Req.model.enum） */
export const MINIMAX_TTS_MODELS: TtsModelOption[] = [
  { id: 'speech-2.8-hd', label: 'speech-2.8-hd（最新 · 高清）' },
  { id: 'speech-2.8-turbo', label: 'speech-2.8-turbo（最新 · 快速）' },
  { id: 'speech-2.6-hd', label: 'speech-2.6-hd（上一代 · 高清）' },
  { id: 'speech-2.6-turbo', label: 'speech-2.6-turbo（上一代 · 快速）' },
  { id: 'speech-02-hd', label: 'speech-02-hd（旧 · 高清）', note: '旧系列：不支持 Persian / Filipino / Tamil' },
  { id: 'speech-02-turbo', label: 'speech-02-turbo（旧 · 快速）', note: '旧系列：不支持 Persian / Filipino / Tamil' },
  { id: 'speech-01-hd', label: 'speech-01-hd（旧旧 · 高清）', note: '旧系列：不支持 Persian / Filipino / Tamil' },
  { id: 'speech-01-turbo', label: 'speech-01-turbo（旧旧 · 快速）', note: '旧系列：不支持 Persian / Filipino / Tamil' },
]

/** 旧系列（speech-01 / speech-02）不支持的三个语种（官方文档明写） */
export const MINIMAX_LEGACY_MODEL_UNSUPPORTED_LANGUAGES = ['Persian', 'Filipino', 'Tamil']

/**
 * 官方 language_boost 枚举（40 语种标签 + Chinese,Yue + auto = 41 项）—— 用来「增强对指定小语种和方言的识别能力」
 * ★ 粤语必须传 Chinese,Yue（官方文档：粤语音色需将 language_boost 设为 Chinese,Yue）
 */
export const MINIMAX_LANGUAGE_BOOST_OPTIONS: TtsLanguageOption[] = [
  { id: 'auto', label: 'auto（模型自主判断）' },
  { id: 'Chinese', label: '中文（普通话）' },
  { id: 'Chinese,Yue', label: '中文（粤语）★ 粤语音色必填' },
  { id: 'English', label: '英语' },
  { id: 'Arabic', label: '阿拉伯语' },
  { id: 'Russian', label: '俄语' },
  { id: 'Spanish', label: '西班牙语' },
  { id: 'French', label: '法语' },
  { id: 'Portuguese', label: '葡萄牙语' },
  { id: 'German', label: '德语' },
  { id: 'Turkish', label: '土耳其语' },
  { id: 'Dutch', label: '荷兰语' },
  { id: 'Ukrainian', label: '乌克兰语' },
  { id: 'Vietnamese', label: '越南语' },
  { id: 'Indonesian', label: '印尼语' },
  { id: 'Japanese', label: '日语' },
  { id: 'Italian', label: '意大利语' },
  { id: 'Korean', label: '韩语' },
  { id: 'Thai', label: '泰语' },
  { id: 'Polish', label: '波兰语' },
  { id: 'Romanian', label: '罗马尼亚语' },
  { id: 'Greek', label: '希腊语' },
  { id: 'Czech', label: '捷克语' },
  { id: 'Finnish', label: '芬兰语' },
  { id: 'Hindi', label: '印地语' },
  { id: 'Bulgarian', label: '保加利亚语' },
  { id: 'Danish', label: '丹麦语' },
  { id: 'Hebrew', label: '希伯来语' },
  { id: 'Malay', label: '马来语' },
  { id: 'Persian', label: '波斯语', note: 'speech-01 / 02 系列不支持' },
  { id: 'Slovak', label: '斯洛伐克语' },
  { id: 'Swedish', label: '瑞典语' },
  { id: 'Croatian', label: '克罗地亚语' },
  { id: 'Filipino', label: '菲律宾语', note: 'speech-01 / 02 系列不支持' },
  { id: 'Hungarian', label: '匈牙利语' },
  { id: 'Norwegian', label: '挪威语' },
  { id: 'Slovenian', label: '斯洛文尼亚语' },
  { id: 'Catalan', label: '加泰罗尼亚语' },
  { id: 'Nynorsk', label: '新挪威语' },
  { id: 'Tamil', label: '泰米尔语', note: 'speech-01 / 02 系列不支持' },
  { id: 'Afrikaans', label: '南非荷兰语' },
]

export interface VoiceLanguageInfo {
  /** 语言标签（落 ai_voices.language） */
  language: string
  /** 方言标签（官方明确的方言才有；目前 = 粤语） */
  dialect?: string
  /** 该音色需要的 language_boost（官方要求时才带） */
  languageBoost?: string
}

/**
 * 官方音色 id 前缀 → 语言/方言（官方文档里出现的分组样例 + 项目既有推断口径兜底）
 * ★ 前缀规则优先；命中不了再走 inferVoiceLanguage 的名称推断（沿用项目既有口径，不发明新规则）
 */
export const MINIMAX_VOICE_LANGUAGE_RULES: Array<{ prefix: string; language: string; dialect?: string; languageBoost?: string }> = [
  { prefix: 'cantonese_', language: '粤语', dialect: '粤语', languageBoost: 'Chinese,Yue' },
  { prefix: 'chinese_', language: '中文' },
  { prefix: 'chinese', language: '中文' },
  { prefix: 'english_', language: '英语' },
  { prefix: 'english', language: '英语' },
  { prefix: 'japanese_', language: '日语' },
  { prefix: 'japanese', language: '日语' },
  { prefix: 'korean_', language: '韩语' },
  { prefix: 'korean', language: '韩语' },
  { prefix: 'russian_', language: '俄语' },
  { prefix: 'spanish_', language: '西班牙语' },
  { prefix: 'french_', language: '法语' },
  { prefix: 'portuguese_', language: '葡萄牙语' },
  { prefix: 'german_', language: '德语' },
  { prefix: 'italian_', language: '意大利语' },
  { prefix: 'turkish_', language: '土耳其语' },
  { prefix: 'indonesian_', language: '印尼语' },
  { prefix: 'vietnamese_', language: '越南语' },
  { prefix: 'arabic_', language: '阿拉伯语' },
  { prefix: 'hindi_', language: '印地语' },
  { prefix: 'thai_', language: '泰语' },
  { prefix: 'dutch_', language: '荷兰语' },
]

/** 名称/描述里的语种词（沿用项目既有推断口径，作为前缀规则命中不了时的兜底） */
const LANGUAGE_WORDS: Array<[string, string]> = [
  ['cantonese', '粤语'], ['粤', '粤语'],
  ['english', '英语'], ['aussie', '英语'],
  ['japanese', '日语'], ['日语', '日语'],
  ['korean', '韩语'], ['韩', '韩语'],
  ['spanish', '西班牙语'],
  ['portuguese', '葡萄牙语'],
  ['french', '法语'],
  ['indonesian', '印尼语'],
  ['german', '德语'],
  ['russian', '俄语'],
  ['italian', '意大利语'],
  ['arabic', '阿拉伯语'],
  ['turkish', '土耳其语'],
  ['ukrainian', '乌克兰语'],
  ['dutch', '荷兰语'],
  ['vietnamese', '越南语'],
  ['chinese', '中文'], ['mandarin', '中文'], ['中文', '中文'],
]

/** 音色 → 语言/方言（纯函数） */
export function resolveVoiceLanguage(voiceId: string, voiceName: string = ''): VoiceLanguageInfo {
  const id = String(voiceId || '').toLowerCase()
  for (const r of MINIMAX_VOICE_LANGUAGE_RULES) {
    if (id.startsWith(r.prefix)) {
      return { language: r.language, dialect: r.dialect, languageBoost: r.languageBoost }
    }
  }
  const text = `${voiceId} ${voiceName}`.toLowerCase()
  for (const [kw, lang] of LANGUAGE_WORDS) {
    if (text.includes(kw)) {
      const isCantonese = lang === '粤语'
      return { language: lang, dialect: isCantonese ? '粤语' : undefined, languageBoost: isCantonese ? 'Chinese,Yue' : undefined }
    }
  }
  return { language: '其他' }
}

/**
 * ★ 音色同步的保留规则（msg-20260728-011 改）
 *   旧规则：只保留【中文 + 粤语】⇒ 官方有的英语/日语/韩语等音色在项目里选不到
 *   新规则：**不按语种过滤**（官方有的都保留，让用户能选）⇒ 只过滤【与语种无关的垃圾音色】
 *   （垃圾音色名单沿用项目既有口径，来源见 aiVoices.ts 原注释）
 */
export const MINIMAX_EXCLUDED_VOICE_PATTERNS = [
  'jingpin', '-beta', 'cartoon_pig', 'cute_boy', 'lovely_girl', 'clever_boy', 'robot_armor',
  'news_anchor', 'male_announcer', 'radio_host', 'hk_flight_attendant',
]

export function shouldKeepMiniMaxVoice(voice: { voice_id?: string; voice_name?: string }): boolean {
  const text = `${voice?.voice_id || ''} ${voice?.voice_name || ''}`.toLowerCase()
  return !MINIMAX_EXCLUDED_VOICE_PATTERNS.some((p) => text.includes(p))
}

/** 百炼侧：官方基础音色目录（data/voice-catalog/qwen-audio-3.0-tts-plus.json，597 个）的语种分布 */
export const BAILIAN_TTS_MODELS: TtsModelOption[] = [
  { id: 'qwen-audio-3.0-tts-plus', label: 'qwen-audio-3.0-tts-plus（百炼 Token Plan TTS）' },
]

export const BAILIAN_CAPABILITY = {
  /** 官方基础音色总数（本地官方目录实测） */
  voiceTotal: 597,
  /** 语种分布（本地官方目录实测：中文 589 / 英文 8） */
  byLanguage: { 中文: 589, 英文: 8 },
  /** 方言：官方基础音色里没有方言音色 */
  dialects: '无',
  note: '百炼侧【没有方言音色】；多语种只有 8 个英文音色（官方基础音色 597 个里）⇒ 与 MiniMax 的 40 语种标签 + 粤语方言差距明显',
}

/** 整份清单（给只读接口用） */
export function listTtsCatalog(): Record<string, unknown> {
  return {
    minimax: {
      provider: 'minimax',
      docUrl: MINIMAX_TTS_DOC_URL,
      defaultModel: MINIMAX_DEFAULT_MODEL,
      models: MINIMAX_TTS_MODELS,
      languages: MINIMAX_LANGUAGE_BOOST_OPTIONS,
      legacyModelUnsupportedLanguages: MINIMAX_LEGACY_MODEL_UNSUPPORTED_LANGUAGES,
      voiceLanguageRules: MINIMAX_VOICE_LANGUAGE_RULES,
      dialectNote: '官方文档明确列出的方言分组 = 粤语（需 language_boost=Chinese,Yue）；其余官方音色按 get_voice 全量同步暴露',
      voiceListSource: 'MiniMax /v1/get_voice（只读清单接口，不扣费）—— 同步入口 POST /api/v1/ai-voices/sync',
    },
    bailian: {
      provider: 'bailian',
      models: BAILIAN_TTS_MODELS,
      capability: BAILIAN_CAPABILITY,
      dialectNote: BAILIAN_CAPABILITY.note,
      voiceListSource: '本地官方目录 data/voice-catalog/qwen-audio-3.0-tts-plus.json（597 个）',
    },
  }
}

export interface TtsSelectionInput {
  provider: string
  model?: string
  voice?: string
  speed?: number
  vol?: number
  pitch?: number
  emotion?: string
  languageBoost?: string
}

export interface TtsSelectionValidation {
  ok: boolean
  errors: string[]
  warnings: string[]
}

/**
 * 调用前校验（★ 只拦【必然失败】的参数，避免白花钱；未知模型只告警不拦）
 *   · speed ∈ [0.5, 2]（官方）
 *   · vol ∈ (0, 10]（项目既有口径）
 *   · pitch ∈ [-12, 12] 且为整数（项目既有口径）
 *   · language_boost 必须在官方枚举内（否则平台侧会报错）
 *   · emotion 不支持时【降级 neutral】（既有行为，只告警不改语义）
 *   · model 不在官方清单 ⇒ 只告警（不拦新模型）
 */
export function validateTtsSelection(input: TtsSelectionInput): TtsSelectionValidation {
  const errors: string[] = []
  const warnings: string[] = []

  if (!input.voice || !String(input.voice).trim()) {
    errors.push('voice_id 不能为空')
  }
  if (input.speed !== undefined) {
    const s = Number(input.speed)
    if (!Number.isFinite(s) || s < 0.5 || s > 2) errors.push(`speed 超出官方范围 [0.5,2]（收到 ${input.speed}）`)
  }
  if (input.vol !== undefined) {
    const v = Number(input.vol)
    if (!Number.isFinite(v) || v <= 0 || v > 10) errors.push(`vol 超出范围 (0,10]（收到 ${input.vol}）`)
  }
  if (input.pitch !== undefined) {
    const p = Number(input.pitch)
    if (!Number.isInteger(p) || p < -12 || p > 12) errors.push(`pitch 必须是 [-12,12] 之间的整数（收到 ${input.pitch}）`)
  }
  if (input.languageBoost) {
    const ok = MINIMAX_LANGUAGE_BOOST_OPTIONS.some((l) => l.id === input.languageBoost)
    if (!ok) errors.push(`language_boost 不在官方枚举内：${input.languageBoost}`)
  }
  if (input.emotion && !isSupportedEmotion(input.emotion)) {
    warnings.push(`emotion=${input.emotion} 平台不认 ⇒ 既有行为是降级成 neutral`)
  }
  if (input.provider === 'minimax' && input.model) {
    const known = MINIMAX_TTS_MODELS.some((m) => m.id === input.model)
    if (!known) warnings.push(`model=${input.model} 不在官方清单里（可能是新模型或自定义名）⇒ 放行不拦`)
  }

  return { ok: errors.length === 0, errors, warnings }
}
