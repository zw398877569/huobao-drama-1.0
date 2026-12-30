/**
 * ★ qa-20260730-002: 音色页【语种】/【方言】筛选 ⇒ agent 自动分配的候选集合过滤
 *
 * 背景：界面筛选只作用于【音色库列表】与【角色选择音色下拉】，
 *   自动分配（voice_assigner agent）拿不到筛选 ⇒ 筛了韩语仍分中文音色。
 *   ⇒ 本模块把筛选口径落成【纯函数】：前端（可见集合）与后端（分配候选集合）同一口径。
 *
 * ★ 口径（与 024 的 countryLabelOf 同口径）：一级【语种】= 中国 ⇒ 音色 language ∈ {中文, 粤语}；
 *   其余语种 = 后端原值（韩语 / 英语 / 葡萄牙语…）。二级【方言】只在【语种=中国】时可选
 *   ⇒ 选了方言就以方言为准（★ 前端可见集合与后端候选集合都按这个来）。
 */

export interface VoiceFilter {
  country?: string | null
  dialect?: string | null
}

/** 一级【语种】⇒ 允许的音色 language 集合（★ 只有中国是一对多） */
export const VOICE_COUNTRY_LANGUAGES: Record<string, string[]> = {
  // ★ 与前端 024 的 countryLabelOf 逐字一致（中文 / 粤语 / 普通话 / 汉语 ⇒ 中国）
  中国: ['中文', '粤语', '普通话', '汉语'],
}

/** 一级【语种】⇒ 允许的音色 language 集合 */
export function voiceFilterLanguages(country?: string | null): string[] {
  const c = String(country || '').trim()
  if (!c) return []
  return VOICE_COUNTRY_LANGUAGES[c] ? [...VOICE_COUNTRY_LANGUAGES[c]] : [c]
}

/** 规范化筛选（空 country = 全部语种 ⇒ 零漂移） */
export function normalizeVoiceFilter(filter?: VoiceFilter | null): {
  country: string
  dialect: string
  languages: string[]
} {
  const country = String(filter?.country || '').trim()
  const dialect = String(filter?.dialect || '').trim()
  return { country, dialect, languages: voiceFilterLanguages(country) }
}

/** 是否是【用户显式筛选】（★ 空 country = 全部语种 ⇒ 行为与改动前完全一致） */
export function isExplicitVoiceFilter(filter?: VoiceFilter | null): boolean {
  return !!String(filter?.country || '').trim()
}

/** 音色是否落在筛选集合内 */
export function matchesVoiceFilter(
  voice: { language?: string | null; dialect?: string | null },
  filter?: VoiceFilter | null,
): boolean {
  const f = normalizeVoiceFilter(filter)
  const lang = String(voice?.language || '').trim()
  // ★ 与前端 024 的 filterVoiceProfiles 逐字同口径：一级语种过滤 + 二级方言过滤【各自独立生效】
  //   （选了方言时以其为准 —— UI 里二级方言只在【语种=中国】时可选 ⇒ 方言命中即落在该语种内）
  if (f.country && !f.languages.includes(lang)) return false
  if (f.dialect && String(voice?.dialect || '').trim() !== f.dialect) return false
  return true
}
