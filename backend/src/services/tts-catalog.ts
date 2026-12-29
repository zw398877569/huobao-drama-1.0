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
  // ★ msg-20260729-021: 官方 language_boost 41 项里【剩下没覆盖的语种前缀】补全
  //   （补之前这 5 个小语种 + 印地/泰/乌克兰 等落成「其他」⇒ 按国籍筛会漏、筛完仍看不懂）
  { prefix: 'polish_', language: '波兰语' },
  { prefix: 'romanian_', language: '罗马尼亚语' },
  { prefix: 'greek_', language: '希腊语' },
  { prefix: 'czech_', language: '捷克语' },
  { prefix: 'finnish_', language: '芬兰语' },
  { prefix: 'hindi_', language: '印地语' },
  { prefix: 'ukrainian_', language: '乌克兰语' },
  { prefix: 'bulgarian_', language: '保加利亚语' },
  { prefix: 'danish_', language: '丹麦语' },
  { prefix: 'hebrew_', language: '希伯来语' },
  { prefix: 'malay_', language: '马来语' },
  { prefix: 'persian_', language: '波斯语' },
  { prefix: 'slovak_', language: '斯洛伐克语' },
  { prefix: 'swedish_', language: '瑞典语' },
  { prefix: 'croatian_', language: '克罗地亚语' },
  { prefix: 'filipino_', language: '菲律宾语' },
  { prefix: 'hungarian_', language: '匈牙利语' },
  { prefix: 'norwegian_', language: '挪威语' },
  { prefix: 'slovenian_', language: '斯洛文尼亚语' },
  { prefix: 'catalan_', language: '加泰罗尼亚语' },
  { prefix: 'nynorsk_', language: '新挪威语' },
  { prefix: 'tamil_', language: '泰米尔语' },
  { prefix: 'afrikaans_', language: '南非荷兰语' },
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
 * ★ msg-20260729-021: 音色类别（voiceKind）—— 「这条音色到底是什么」的第二维度
 *
 * 【为什么要有】官方 310 条音色里只有 language 一个标签 ⇒ 按「国籍 → 方言」筛时：
 *   ① 18 条中文角色音（青涩青年音色 / 少女音色 / 病娇弟弟…）落成「其他」
 *   ② 11 条英文彩蛋（Santa_Claus / Grinch / Sweet_Girl…）落成「其他」
 *   ③ 17 条小语种发音人（Polish / Romanian / Greek / Czech / Finnish）落成「其他」
 *   ⇒ 筛出来「其他 46 条」，用户看不懂是什么（用户 2026-12-29 原话）。
 *
 * 【口径】（用户 2026-12-29 拍板 D1/D2）
 *   · 国籍 = 语种/国家；★ 风格（角色音 / 彩蛋 / 发音人）**只做条目标签，不做筛选层**
 *   · 那 46 条**不单独分层**：归位到各自语种 + 条目标签（防误配交给语种闸门，见 utils/voice-language-guard.ts）
 *
 * 【怎么判】★ 只用【前缀 + id 形态 + 名称特征 + 官方描述】，**不硬编码 53 条名单** ⇒ 官方改名 / 加新音色不会漏：
 *   ① 官方多语种朗读样例形态 <语种>_<性别>_<序号>[a]_<sampleN|vN> ⇒ 发音人
 *   ② voice_id 以【语种前缀】开头 ⇒ 标准音色（官方多语种音色，含 Ukrainian_CalmWoman 这类）
 *   ③ ★ msg-20260729-023: 官方【description 声明普通话】⇒ 角色音（★ 判定优先级：描述声明的语言 > voice_id 形态）
 *   ④ voice_id 是【全小写拼音】且 voice_name 含中文 ⇒ 角色音（male-qn-qingse / bingjiao_didi…）
 *   ⑤ voice_id 是【驼峰英文单词式】（首字母大写：Santa_Claus / Grinch / Sweet_Girl…）⇒ 彩蛋
 */
export type VoiceKind = '标准音色' | '角色音' | '彩蛋' | '发音人'

/** 四类音色（前端 023 单按这个出小标签；★ 不做筛选层） */
export const VOICE_KINDS: VoiceKind[] = ['标准音色', '角色音', '彩蛋', '发音人']

/** 官方多语种朗读样例音色：Polish_male_1_sample4 / greek_male_1a_v1 / czech_female_5_v7 / Thai_male_1_sample8 */
const NARRATOR_VOICE_ID_RE = /^[a-z]+_(?:male|female)_\d+[a-z]?_(?:sample\d+|v\d+)$/
/** 驼峰英文单词式 id（官方彩蛋：Santa_Claus / Grinch / Sweet_Girl…）★ 首字母必须大写 */
const EGG_VOICE_ID_RE = /^[A-Z][A-Za-z_ ]*$/
/** 全小写拼音 id（官方经典中文角色音：male-qn-qingse / bingjiao_didi…） */
const PINYIN_VOICE_ID_RE = /^[a-z][a-z0-9_-]*$/
/** 中文名（官方角色音名全是中文：青涩青年音色 / 病娇弟弟…） */
const CJK_NAME_RE = /[\u4e00-\u9fff]/

/**
 * ★ msg-20260729-023: 官方 description 归一化（三种形态都收：数组 / JSON 字符串 / 纯文本）
 *   官方音色列表里 description 是字符串数组；落库时存成 JSON 字符串 ⇒ 三个调用点拿到的形态不同
 */
export function normalizeVoiceDescription(description?: string | string[] | null): string[] {
  if (description === null || description === undefined) return []
  if (Array.isArray(description)) {
    return description.map((x) => String(x ?? '').trim()).filter(Boolean)
  }
  const raw = String(description).trim()
  if (!raw) return []
  if (raw.startsWith('[') || raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return parsed.map((x) => String(x ?? '').trim()).filter(Boolean)
      if (typeof parsed === 'string') return parsed.trim() ? [parsed.trim()] : []
    } catch {
      // 不是 JSON ⇒ 当纯文本
    }
  }
  return [raw]
}

/**
 * ★ msg-20260729-023: 官方描述里声明了普通话/中文
 *   口径（用户 2026-12-29 拍定）：★官方 description 声明的语言 **高于** voice_id 前缀形态判定
 *   例：Arrogant_Miss（嚣张小姐）id 是英文驼峰形态，但官方描述写着「标准普通话」⇒ 归中文角色音
 */
export function voiceDescriptionDeclaresChinese(description?: string | string[] | null): boolean {
  const text = normalizeVoiceDescription(description).join(' ')
  return !!text && /普通话|中文/.test(text)
}

/** 音色 → 类别（纯函数，零 IO） */
export function resolveVoiceKind(voiceId: string, voiceName = '', description?: string | string[] | null): VoiceKind {
  const id = String(voiceId || '')
  const lower = id.toLowerCase()
  // ① 官方多语种朗读样例 ⇒ 发音人（★ 先判形态：它同时也带语种前缀）
  if (NARRATOR_VOICE_ID_RE.test(lower)) return '发音人'
  // ② 带语种前缀 ⇒ 标准音色（★ 优先级高于描述：21 条 Chinese (Mandarin)_* 的描述里也写着「普通话」）
  if (MINIMAX_VOICE_LANGUAGE_RULES.some((r) => lower.startsWith(r.prefix))) return '标准音色'
  // ③ ★ msg-20260729-023: 官方描述声明普通话 ⇒ 角色音（★ 描述声明的语言 > id 形态判定）
  if (voiceDescriptionDeclaresChinese(description)) return '角色音'
  // ④ 全小写拼音 id + 中文名 ⇒ 角色音（★ 必须先判这条：小写拼音 id 也符合英文单词形态）
  if (PINYIN_VOICE_ID_RE.test(id) && CJK_NAME_RE.test(String(voiceName || ''))) return '角色音'
  // ⑤ 驼峰英文单词式 id ⇒ 彩蛋
  if (EGG_VOICE_ID_RE.test(id)) return '彩蛋'
  return '标准音色'
}

export interface VoiceClassification {
  /** 语种/国别标签（用户的一级筛选维度） */
  language: string
  /** 方言（★ 官方 41 项里中文只有普通话与粤语两档 ⇒ 目前只有粤语非空） */
  dialect: string
  /** 音色类别（标准音色 / 角色音 / 彩蛋 / 发音人） */
  voiceKind: VoiceKind
  /** 官方要求的 language_boost（粤语 = Chinese,Yue） */
  languageBoost?: string
}

/**
 * ★ msg-20260729-021: 音色分类【唯一入口】—— 用户手挑 / agent 分配 / 落库 三处同源
 *   · 不改 ai_voices 表结构、不写迁移、不需要重新同步 ⇒ 存量 310 条立即生效
 *   · 百炼侧只有标准音色、官方基础音色也没有方言 ⇒ 不派生（用库里落库值）
 */
export function resolveVoiceClassification(args: {
  voiceId: string
  voiceName?: string
  /**
   * 官方音色描述（数组 / JSON 字符串 / 纯文本 都收）
   * ★ msg-20260729-023: 描述里声明普通话 ⇒ 归中文角色音（判定优先级高于 voice_id 形态）
   */
  description?: string | string[] | null
  provider?: string
  /** 库里已落库的 language（百炼侧落库值比推断准 ⇒ 用它） */
  storedLanguage?: string | null
}): VoiceClassification {
  const provider = args.provider || 'minimax'
  const base = resolveVoiceLanguage(args.voiceId, args.voiceName || '')
  if (provider !== 'minimax') {
    return {
      language: args.storedLanguage || base.language,
      dialect: '',
      voiceKind: '标准音色',
    }
  }
  const voiceKind = resolveVoiceKind(args.voiceId, args.voiceName || '', args.description)
  let language = base.language
  // ① 官方彩蛋是英文音色
  //   ★ msg-20260729-023 例外：描述里声明普通话的（Arrogant_Miss / 嚣张小姐）已在 resolveVoiceKind 判成「角色音」
  //     ⇒ 不会落到这条英语分支；口径 = 官方 description 声明的语言 > voice_id 形态
  if (voiceKind === '彩蛋') language = '英语'
  // ② 官方角色音是中文音色（普通话 ⇒ dialect 空）★ 含 023 改归的 Arrogant_Miss
  if (voiceKind === '角色音') language = '中文'
  return {
    language,
    dialect: base.dialect || '',
    voiceKind,
    languageBoost: base.languageBoost,
  }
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
