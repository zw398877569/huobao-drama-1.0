/**
 * ★ msg-20260729-024 —— 音色页两级筛选器（语种一级 + 方言二级）+ 条目标签 + 音色下拉 label
 *   —— 纯函数模块（零 import，可离线断言）
 *
 * 【口径来源】用户 2026-12-29 逐条拍定（PM msg-20260729-024）：
 *   · 一级下拉 = 语种/国别；选项由后端 GET /api/v1/ai-voices 的 language 去重派生
 *     （★ 不硬编码语种清单 ⇒ 后端加语种前端自动跟着有）
 *   · 中文 / 粤语 都归到国别标签「中国」；其余语种沿用后端原值（韩语 / 英语 / 葡萄牙语 …）
 *   · 二级下拉 = 方言；★ 只有一级选中「中国」时才渲染（判据：DOM 里存在该元素）
 *     选项来自 dialect 字段去重
 *   · 下拉 :value 一律纯值：语种 = 国别标签、方言 = 后端 dialect 原值、音色 = 纯 voice_id
 *     （★ 显示文案不许进提交值 —— AGENTS.md 同一条纪律）
 *   · 跨语种 ★ 只提示、不拦：角色语种判不出 ⇒ 不提示（不许误报）；
 *     中文 ↔ 粤语 按 021 口径【互认】⇒ 不提示（同一国别的口音差异）
 */

export interface VoiceFilterProfile {
  id: string
  label?: string
  language?: string
  dialect?: string
  voiceKind?: string
  gender?: string
  traits?: string
  suitable?: string
}

export interface SelectOption {
  label: string
  value: string
}

/** 国别标签：中文（含粤语）都属中国 ⇒ 一级选中「中国」才出二级方言 */
export const CHINA_COUNTRY = '中国'

/** 一级下拉的「清空筛选」选项（value 为空串 = 不筛，不是显示文案） */
export const ALL_COUNTRY_OPTION: SelectOption = { label: '全部语种', value: '' }
export const ALL_DIALECT_OPTION: SelectOption = { label: '全部方言', value: '' }

/** 语种原值 → 国别标签（中文/粤语 ⇒ 中国；其余原样） */
export function countryLabelOf(language?: string | null): string {
  const s = String(language ?? '').trim()
  if (!s) return ''
  if (s === '中文' || s === '粤语' || s === '普通话' || s === '汉语') return CHINA_COUNTRY
  return s
}

/**
 * 一级（语种/国别）选项：★ :value = 纯国别标签（label 与 value 同值 ⇒ 显示文案不进提交值）
 * @param includeAll 是否带「全部语种」清空项（UI 用；纯派生口径默认不带）
 */
export function buildCountryOptions(
  profiles: VoiceFilterProfile[] = [],
  opts: { includeAll?: boolean } = {},
): SelectOption[] {
  const counts = new Map<string, number>()
  for (const p of profiles ?? []) {
    const c = countryLabelOf(p?.language)
    if (!c) continue
    counts.set(c, (counts.get(c) ?? 0) + 1)
  }
  const derived = [...counts.entries()]
    .sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1))
    .map(([label]) => ({ label, value: label }))
  return opts.includeAll ? [ALL_COUNTRY_OPTION, ...derived] : derived
}

/** 二级（方言）筛选器的渲染条件：★ 只有一级选中「中国」才为 true */
export function isDialectFilterVisible(country?: string | null): boolean {
  return countryLabelOf(country) === CHINA_COUNTRY
}

/**
 * 二级（方言）选项：来源 = dialect 字段去重（★ 只在国别 = 中国时才有值）
 * @param includeAll 是否带「全部方言」清空项
 */
export function buildDialectOptions(
  profiles: VoiceFilterProfile[] = [],
  country?: string | null,
  opts: { includeAll?: boolean } = {},
): SelectOption[] {
  if (!isDialectFilterVisible(country)) return opts.includeAll ? [ALL_DIALECT_OPTION] : []
  const seen = new Set<string>()
  for (const p of profiles ?? []) {
    if (countryLabelOf(p?.language) !== CHINA_COUNTRY) continue
    const d = String(p?.dialect ?? '').trim()
    if (d) seen.add(d)
  }
  const derived = [...seen]
    .sort((a, b) => (a < b ? -1 : 1))
    .map(d => ({ label: d, value: d }))
  return opts.includeAll ? [ALL_DIALECT_OPTION, ...derived] : derived
}

/** 筛选联动：两个筛选器共同决定可见音色集合（清空 ⇒ 全量） */
export function filterVoiceProfiles(
  profiles: VoiceFilterProfile[] = [],
  filters: { country?: string | null; dialect?: string | null } = {},
): VoiceFilterProfile[] {
  const country = String(filters.country ?? '').trim()
  const dialect = String(filters.dialect ?? '').trim()
  return (profiles ?? []).filter(p => {
    if (country && countryLabelOf(p?.language) !== country) return false
    if (dialect && String(p?.dialect ?? '').trim() !== dialect) return false
    return true
  })
}

/**
 * 音色下拉 label：★ 要能看出语种（方言非空时一并看出方言）
 * ★ 本函数只产【显示文案】；提交值永远是纯 voice_id（见 option 构造处）
 */
export function voiceSelectLabel(p: VoiceFilterProfile): string {
  const parts: string[] = []
  const label = String(p?.label ?? '').trim()
  if (label) parts.push(label)
  const lang = String(p?.language ?? '').trim()
  const dialect = String(p?.dialect ?? '').trim()
  if (lang) parts.push(dialect ? `${lang} / ${dialect}` : lang)
  else if (dialect) parts.push(dialect)
  const traits = String(p?.traits ?? '').trim()
  if (traits) parts.push(traits)
  return parts.join(' · ')
}

export interface VoiceTagChip {
  kind: 'language' | 'dialect' | 'style' | 'voiceKind'
  label: string
  text: string
}

/**
 * 音色库条目标签：语种 / 方言 / 风格
 * ★ 方言为空 ⇒ 不产出该标签（不许把空串渲染成可见的噪音标签）
 * ★ 文案用后端返回的原值（language / dialect 原值 + description 派生的 traits + 音色类别 voiceKind）
 */
export function voiceTagChips(p: VoiceFilterProfile): VoiceTagChip[] {
  const chips: VoiceTagChip[] = []
  const lang = String(p?.language ?? '').trim()
  if (lang) chips.push({ kind: 'language', label: '语种', text: lang })
  const dialect = String(p?.dialect ?? '').trim()
  if (dialect) chips.push({ kind: 'dialect', label: '方言', text: dialect })
  const style = String(p?.traits ?? '').trim()
  if (style) chips.push({ kind: 'style', label: '风格', text: style })
  const voiceKind = String(p?.voiceKind ?? '').trim()
  if (voiceKind) chips.push({ kind: 'voiceKind', label: '类别', text: voiceKind })
  return chips
}

/** 语种叫法归一（★ 只收「同一语种的不同写法」，不维护语种清单 ⇒ 后端加语种自动跟着走） */
const LANGUAGE_NAME_CANON: Record<string, string> = {
  '中文': '中文', '普通话': '中文', '汉语': '中文', 'mandarin': '中文', 'chinese': '中文',
  '粤语': '粤语', '粤語': '粤语', 'cantonese': '粤语', 'chinese,yue': '粤语', 'yue': '粤语',
  '英文': '英语', 'english': '英语',
  '韩文': '韩语', 'korean': '韩语',
  '日文': '日语', 'japanese': '日语',
  '俄文': '俄语', 'russian': '俄语',
  '法文': '法语', 'french': '法语',
  '德文': '德语', 'german': '德语',
  '西班牙文': '西班牙语', '葡萄牙文': '葡萄牙语',
  '意大利文': '意大利语', '泰文': '泰语',
  '印地文': '印地语', '阿拉伯文': '阿拉伯语',
}

/** 判不出的语种哨兵（「其他 / 未知 / 多语言」= 官方音色库归不了类的） */
const UNKNOWN_LANGUAGE_KEYS = new Set(['其他', '未知', 'unknown', 'multi', '多语言', ''])

/** 语种归一：判不出 ⇒ null；未收录的语种按原值参与比较 */
export function canonicalLanguage(raw?: string | null): string | null {
  const s = String(raw ?? '').trim()
  if (!s) return null
  if (UNKNOWN_LANGUAGE_KEYS.has(s.toLowerCase())) return null
  const hit = LANGUAGE_NAME_CANON[s.toLowerCase()]
  if (hit) return hit
  const stripped = s.replace(/[（(][^)）]*[)）]/g, '').trim()
  if (stripped && stripped !== s) {
    const hit2 = LANGUAGE_NAME_CANON[stripped.toLowerCase()]
    if (hit2) return hit2
  }
  return s
}

/** 文本语种粗判（字符集启发，★ 与后端 utils/voice-language-guard.ts 同口径） */
export function detectTextLanguage(text?: string | null): string | null {
  const s = String(text ?? '')
  if (!s.trim()) return null
  const count = (re: RegExp) => (s.match(re) || []).length
  if (count(/[\u3040-\u30ff]/g) > 0) return '日语'
  if (count(/[\uac00-\ud7af]/g) > 0) return '韩语'
  if (count(/[\u0e00-\u0e7f]/g) > 0) return '泰语'
  if (count(/[\u0600-\u06ff]/g) > 0) return '阿拉伯语'
  if (count(/[\u0400-\u04ff]/g) > 0) return '俄语'
  if (count(/[\u4e00-\u9fff]/g) > 0) return '中文'
  if (count(/[A-Za-zÀ-ÿ]/g) > 0) return '英语'
  return null
}

/** 角色档案 permanent_traits 里的 language 维度（★ 今天的档案没有 language 维 ⇒ 取不到就 null） */
export function extractLanguageTrait(permanentTraits?: string | null): string | null {
  if (!permanentTraits) return null
  try {
    const parsed = JSON.parse(permanentTraits)
    if (!Array.isArray(parsed)) return null
    for (const item of parsed) {
      if (item?.category === 'language' && typeof item.value === 'string' && item.value.trim()) {
        return item.value.trim()
      }
    }
    return null
  } catch {
    return null
  }
}

/**
 * 角色语种来源（★ 与后端 021 口径同序）：角色档案 language 维 → 本集剧本语种 → 判不出
 */
export function resolveCharacterLanguage(args: {
  permanentTraits?: string | null
  scriptText?: string | null
}): { language: string | null; source: string } {
  const fromTrait = extractLanguageTrait(args?.permanentTraits)
  if (fromTrait) return { language: fromTrait, source: '角色档案' }
  const fromScript = detectTextLanguage(args?.scriptText)
  if (fromScript) return { language: fromScript, source: '本集剧本' }
  return { language: null, source: '未知' }
}

export interface CrossLanguageHintInput {
  characterLanguage?: string | null
  voiceLanguage?: string | null
  characterName?: string | null
  voiceName?: string | null
}

/**
 * 全局默认音频模型的下拉选项
 *   · ★ 取值范围 = 该音频配置 models 清单里已有的模型（如 speech-2.8-hd / speech-2.8-turbo）
 *   · ★ value = 复合值 `configId:modelName`（与后端 global_default_models 的存法同格式）
 *   · 当前全局默认不在清单里时补一条（控件不空白，用户看得到自己现在生效的是什么）
 */
export function buildAudioModelOptions(args: {
  configId?: number | string | null
  models?: string[] | null
  current?: string | null
  currentLabel?: string | null
}): SelectOption[] {
  const cfgId = String(args?.configId ?? '').trim()
  const list = Array.isArray(args?.models) ? args.models : []
  const opts = list
    .filter(m => typeof m === 'string' && m.trim())
    .map(m => ({ label: m.trim(), value: `${cfgId}:${m.trim()}` }))
  const cur = String(args?.current ?? '').trim()
  if (cur && !opts.some(o => o.value === cur)) {
    opts.unshift({ label: args?.currentLabel ? String(args.currentLabel) : cur, value: cur })
  }
  return opts
}

/**
 * ★ msg-20260729-026: 本集音频模型下拉的选项
 *   ★ :value 必须是【纯模型名】（显示文案不许进提交值 —— AGENTS.md 纪律）
 *   ★ 选项来源 = 后端接口清单（当前音频配置的 models 清单）⇒ 后端加模型前端自动出现，零改前端
 */
export function buildEpisodeAudioModelOptions(args: {
  models?: string[] | null
  current?: string | null
}): SelectOption[] {
  const list = Array.isArray(args?.models) ? args.models : []
  const opts = list
    .filter(m => typeof m === 'string' && m.trim())
    .map(m => ({ label: m.trim(), value: m.trim() }))
  const cur = String(args?.current ?? '').trim()
  if (cur && !opts.some(o => o.value === cur)) {
    opts.unshift({ label: `${cur}（已不在当前清单）`, value: cur })
  }
  return opts
}

/**
 * 音频配置的模型清单（★ 兼容两种形态：数组 / JSON 字符串
 *   —— 后端 GET /ai-configs 列表返回的是解析后的数组，老路径可能是 JSON 串）
 */
export function parseAudioModels(raw: unknown): string[] {
  const clean = (arr: unknown[]) =>
    arr.filter((m): m is string => typeof m === 'string' && !!m.trim()).map(m => m.trim())
  if (Array.isArray(raw)) return clean(raw)
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) return clean(parsed)
    } catch {
      // 不是 JSON ⇒ 当成单个模型名
    }
    return [raw.trim()]
  }
  return []
}

/**
 * 跨语种软提示（★ 只提示、不拦 —— 不阻止、不回退用户的选择）
 *   · 角色语种判不出 ⇒ null（不许误报）
 *   · 音色语种判不出 ⇒ null（没有可比对象）
 *   · 同语种 ⇒ null
 *   · 中文 ↔ 粤语 ⇒ null（021 互认口径：同一国别的口音差异）
 *   · 其余不一致 ⇒ 提示文案（写明角色语种 + 音色语种）
 */
export function crossLanguageHint(input: CrossLanguageHintInput): string | null {
  const char = canonicalLanguage(input?.characterLanguage)
  const voice = canonicalLanguage(input?.voiceLanguage)
  if (!char || !voice) return null
  if (char === voice) return null
  if ((char === '中文' && voice === '粤语') || (char === '粤语' && voice === '中文')) return null
  const cName = String(input?.characterName ?? '').trim() || '该角色'
  const vName = String(input?.voiceName ?? '').trim() || '该音色'
  return `角色「${cName}」是${char}，所选音色「${vName}」是${voice} —— 跨语种只是提示，不影响选择，仍可试听/生成。`
}
