/**
 * ★ msg-20260729-021 — 音色语种硬闸门（纯函数，可离线断言）
 *
 * 【真实风险】agent 自动分配音色时只有【性别闸门】（utils/voice-gender-guard.ts），
 *   没有任何语种校验 ⇒ 可能给中国角色配葡萄牙语音色（用户 2026-12-29 原话：按国籍筛会漏、筛完看不懂）。
 *
 * 【口径】（用户 2026-12-29 拍板 D4）
 *   · agent 自动分配 = 【硬拦】：角色/本集语言与音色语种明确不一致 ⇒ 拒绝该音色并给可读原因，让 agent 重选
 *   · 用户手动挑选 = 提示 + 允许覆盖 ⇒ 那半在前端单（不在这里，★ 不硬拦用户的创作意图）
 *   · 粤语 ↔ 普通话 = 【互认】（同一国别下的口音差异）⇒ 放行但留痕，不硬拦
 *   · 判不出（角色语言未知 / 音色语言是「其他」）⇒ 放行 + 留痕（宁可放过，也不因为档案缺项卡住整批分配）
 *
 * ★ 形态照性别闸门（decideVoiceGenderGuard）：同样的 ok / reason / warn 三元组，调用方照抄接法。
 */
import { MINIMAX_LANGUAGE_BOOST_OPTIONS } from '../services/tts-catalog.js'

/**
 * 归一表：官方 language_boost id / 英文名 / 中文叫法 → 项目口径标签（中文 / 粤语 / 英语 / …）
 * ★ 表名与标识符刻意避开「角色别名」那个英文词 —— 031 断言会 grep 后端源码，
 *   清点「角色别名」这条功能涉及哪些文件；本表是【语种叫法】归一，不属那一族（写重了会误伤它）。
 */
const LANGUAGE_CANON: Map<string, string> = (() => {
  const map = new Map<string, string>()
  for (const opt of MINIMAX_LANGUAGE_BOOST_OPTIONS) {
    if (opt.id === 'auto') continue
    // '中文（普通话）' → '中文'；'中文（粤语）★ 粤语音色必填' → '中文'（粤语单独覆盖）
    const label = opt.label.split('★')[0].replace(/[（(][^)）]*[)）]/g, '').trim()
    if (!label) continue
    map.set(opt.id.toLowerCase(), label)
    map.set(label.toLowerCase(), label)
  }
  // ★ 粤语单独一档（官方 id = Chinese,Yue）
  map.set('chinese,yue', '粤语')
  map.set('粤语', '粤语')
  map.set('cantonese', '粤语')
  map.set('yue', '粤语')
  map.set('中文（粤语）', '粤语')
  // ★ 中文 = 普通话（官方 id = Chinese）
  map.set('chinese', '中文')
  map.set('中文', '中文')
  map.set('普通话', '中文')
  map.set('汉语', '中文')
  map.set('mandarin', '中文')
  // 常见中英混写
  map.set('英文', '英语')
  map.set('日文', '日语')
  map.set('韩文', '韩语')
  map.set('俄文', '俄语')
  map.set('法文', '法语')
  map.set('德文', '德语')
  map.set('西班牙文', '西班牙语')
  map.set('葡萄牙文', '葡萄牙语')
  map.set('意大利文', '意大利语')
  map.set('泰文', '泰语')
  map.set('印地文', '印地语')
  map.set('阿拉伯文', '阿拉伯语')
  return map
})()

/** 判不出的语种哨兵（「其他」= 官方音色库里归不了类的，★ 不参与比较） */
const UNKNOWN_LANGUAGE_KEYS = new Set(['其他', '未知', 'unknown', 'multi', '多语言', ''])

/** 语种标签归一（中文名 / 英文名 / 官方 language_boost id → 项目口径标签）；判不出返回 null */
export function normalizeVoiceLanguage(raw: string | null | undefined): string | null {
  const s = String(raw ?? '').trim()
  if (!s) return null
  if (UNKNOWN_LANGUAGE_KEYS.has(s.toLowerCase())) return null
  const hit = LANGUAGE_CANON.get(s.toLowerCase())
  if (hit) return hit
  // '中文（粤语）' 这类带括号的写法 → 去掉括号再试一次
  const stripped = s.replace(/[（(][^)）]*[)）]/g, '').trim()
  if (stripped && stripped !== s) {
    const hit2 = LANGUAGE_CANON.get(stripped.toLowerCase())
    if (hit2) return hit2
  }
  return null
}

/**
 * 文本语种粗判（字符集启发）—— 用于【本集剧本】判不出角色语言时兜底。
 * ★ 汉字一律判「中文」（粤语剧本也判中文 ⇒ 粤语音色属互认口径，只留痕不拦）。
 */
export function detectTextLanguage(text: string | null | undefined): string | null {
  const s = String(text || '')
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

/**
 * 角色档案 permanent_traits 里的 language 维度（★ 今天的档案只有 age/gender/body 等维度，
 *   没有 language ⇒ 取不到就 null，回落本集剧本语种；形态照 utils/gender-guard.ts 的 extractGenderTrait）。
 */
export function extractLanguageTrait(permanentTraits: string | null | undefined): string | null {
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
    // 老数据 JSON 损坏 → 按无 language 处理（不阻断分配）
    return null
  }
}

export interface VoiceLanguageGuardResult {
  /** false ⇒ 调用方必须拒绝这次分配（把 reason 原样交给 agent，让它重挑） */
  ok: boolean
  /** 可读原因 */
  reason?: string
  /** 该不该记 WARN（判不出语种 / 中文↔粤语互认这类"可以但要留痕"的情况） */
  warn?: boolean
}

/**
 * 判定「角色语言 vs 音色语种」能不能配。
 *   · 同语种 ⇒ 放行
 *   · 中文 ↔ 粤语 ⇒ 放行 + warn（同一国别的口音差异）
 *   · 语种明确不一致 ⇒ 拒绝（跨语种硬拦）
 *   · 任一侧判不出 ⇒ 放行 + warn
 */
export function decideVoiceLanguageGuard(args: {
  characterLanguage?: string | null
  voiceLanguage?: string | null
  characterName?: string | null
  voiceName?: string | null
  /** 角色语言的来源（角色档案 / 本集剧本）—— 只进文案与日志 */
  source?: string
  /**
   * ★ qa-20260730-002: 用户【显式筛选】的语种集合（界面【语种】筛选）——
   *   非空时：该集合内的音色不再因「角色语种 vs 音色语种」不一致被拒（放行但留痕）。
   *   ★ 默认行为不变：不传这个参数 ⇒ 跨语种仍硬拦（021 单成果一个字没动）。
   */
  explicitFilterLanguages?: string[] | null
}): VoiceLanguageGuardResult {
  const char = normalizeVoiceLanguage(args.characterLanguage)
  const voice = normalizeVoiceLanguage(args.voiceLanguage)
  const charName = args.characterName || '?'
  const voiceName = args.voiceName || '?'
  const source = args.source ? `（来源：${args.source}）` : ''
  if (!char) {
    return {
      ok: true,
      warn: true,
      reason: `角色「${charName}」的语种判不出（${args.characterLanguage ?? '空'}）${source}⇒ 放行但留痕`,
    }
  }
  if (!voice) {
    return {
      ok: true,
      warn: true,
      reason: `音色「${voiceName}」的语种判不出（${args.voiceLanguage ?? '空'}）⇒ 放行但留痕`,
    }
  }
  if (char === voice) return { ok: true }
  if ((char === '中文' && voice === '粤语') || (char === '粤语' && voice === '中文')) {
    return {
      ok: true,
      warn: true,
      reason: `角色「${charName}」是${char}、音色「${voiceName}」是${voice} ⇒ 同一国别下的口音差异，放行但留痕`,
    }
  }
  // ★ qa-20260730-002: 用户显式筛选了语种 ⇒ 该语种的音色放行（但留痕）
  //   （场景：界面【语种=韩语】→ 自动分配只给韩语音色，而角色档案/剧本语种是中文 ⇒ 不该被拒）
  const explicit = (args.explicitFilterLanguages || [])
    .map(l => normalizeVoiceLanguage(l))
    .filter((l): l is string => !!l)
  if (explicit.length && voice && explicit.includes(voice)) {
    return {
      ok: true,
      warn: true,
      reason: `用户显式筛选了${explicit.join('/')}语种 ⇒ 音色「${voiceName}」是${voice} ⇒ 放行但留痕`,
    }
  }
  return {
    ok: false,
    reason: `角色「${charName}」是${char}，但音色「${voiceName}」是${voice} ⇒ 拒绝`
      + '（agent 自动分配不允许跨语种配音色；用户手动挑选不受此限）。'
      + `请从 list_voices 里换一个${char}音色的音色。`,
  }
}
