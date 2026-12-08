/**
 * ★ msg-20261208-030 (PM 单 PM_to_DEV_tts-voice-provider-mismatch-20261208-030):
 *   TTS 音色【平台归属】策略 + TTS 失败原因分类 —— 纯函数 (零 import / 不连库 / 不发请求) ⇒ 可离线断言。
 *
 * 【要解决的 bug】drama 32 第 39 集第 12 镜 (说话人「鬼」) 配音必然 400:
 *   说话人找不到角色行 → 回落音色取【ai_voices 里 minimax 的第一行】→ 把 minimax 的音色 id 发给
 *   bailian 引擎 → 400 InvalidParameter『[cosyvoice:]Engine error [411]: TTS speak operation failed』。
 *   根因 = 回落音色没有跟着【当前生效的 TTS 配置 provider】走 (bailian 集却拿 minimax 音色)。
 *
 * 【本模块的职责】(纯函数 ⇒ 离线断言脚本能直接跑, 不碰数据库/网络)
 *   ① 回落音色只能从【同一个 provider】里挑            → pickFallbackVoiceForProvider
 *   ② 送出前校验【音色平台 == 生效平台】, 不匹配就不发请求 → checkVoiceProviderMatch
 *   ③ 失败原因分两类 (音色/参数不合法 vs 内容审核拒绝)    → classifyTTSFailureKind
 *
 * 【口径边界】(本单 AC7) 不做『说话人→角色』别名表, 不改 schema —— 本模块只管【音色 ↔ 平台】的关系。
 */

/** TTS 失败的三类 (AC3: 音色/参数不合法 与 内容审核拒绝 必须能分开识别) */
export type TTSFailureKind = 'voice-or-parameter' | 'content-policy' | 'other'

/**
 * 失败类型 → 标记串。
 * ★ 前端 (frontend/app/utils/tts-failure-kind.ts) 按同一套标记解析 —— 改文案两边一起改
 *   (断言脚本 assert-tts-voice-provider-030.ts 会逐字比对两边的标记, 防漂移)。
 */
export const TTS_FAILURE_KIND_MARKERS: Record<TTSFailureKind, string> = {
  'voice-or-parameter': '[音色或参数不合法]',
  'content-policy': '[内容审核拒绝]',
  'other': '',
}

/** 失败类型 → 短标签 (前端 tag 上的字) */
export const TTS_FAILURE_KIND_LABELS: Record<TTSFailureKind, string> = {
  'voice-or-parameter': '音色/参数不合法',
  'content-policy': '内容审核拒绝',
  'other': '生成失败',
}

/** ai_voices 的一行 (只看回落音色挑选用得到的两个字段) */
export interface VoiceRow {
  voiceId: string
  provider: string
}

function norm(v: string | null | undefined): string {
  return String(v ?? '').trim().toLowerCase()
}

/**
 * ① 回落音色: 只从【与当前生效平台一致】的行里挑第一个。
 *   挑不到 → null (调用方据此【不发请求】, 而不是拿别的平台的音色凑合 —— 那必然 400)。
 */
export function pickFallbackVoiceForProvider<T extends VoiceRow>(rows: T[], provider: string): T | null {
  const p = norm(provider)
  if (!p) return null
  return rows.find((r) => norm(r?.provider) === p) ?? null
}

export interface VoiceProviderCheck {
  ok: boolean
  code: 'ok' | 'provider-mismatch' | 'voice-not-found'
  /** 人能读的判定依据 (进日志) */
  reason: string
}

/**
 * ② 校验【音色的平台归属】与【当前生效平台】是否一致。
 *   voiceProvider 为空 ⇒ 查不到这个音色属于哪个平台 ⇒ 判不通过 (不许猜)。
 */
export function checkVoiceProviderMatch(
  voiceProvider: string | null | undefined,
  effectiveProvider: string | null | undefined,
): VoiceProviderCheck {
  const vp = norm(voiceProvider)
  const ep = norm(effectiveProvider)
  if (!ep) {
    return { ok: false, code: 'voice-not-found', reason: '当前生效的 TTS 平台未知 (音频配置不可用)' }
  }
  if (!vp) {
    return { ok: false, code: 'voice-not-found', reason: `查不到音色属于哪个平台 (当前生效平台=${ep})` }
  }
  if (vp !== ep) {
    return {
      ok: false,
      code: 'provider-mismatch',
      reason: `音色属于 ${vp} 平台, 但当前生效的 TTS 平台是 ${ep}`,
    }
  }
  return { ok: true, code: 'ok', reason: `音色平台(${vp})与当前生效的 TTS 平台一致` }
}

/** 音色问题的四种成因 (决定可读文案怎么写) */
export type TTSVoiceProblemKind =
  | 'speaker-not-found'   // 角色表里没有这个说话人
  | 'voice-not-configured' // 有角色行但没配音色
  | 'provider-mismatch'    // 配了音色, 但那个音色不属于当前平台
  | 'no-fallback-voice'    // 同平台里也没有可用音色 ⇒ 拒绝合成
  | 'voice-not-found'      // 音色不在音色库里 ⇒ 查不到它属于哪个平台 ⇒ 拒绝猜

export interface TTSVoiceProblemInput {
  kind: TTSVoiceProblemKind
  speaker: string
  /** 当前生效的 TTS 平台 (本集实际会打到哪个引擎) */
  effectiveProvider: string
  /** 涉及的音色 id (provider-mismatch 时给) */
  voiceId?: string | null
  /** 音色所属平台 (provider-mismatch 时给) */
  voiceProvider?: string | null
  /** 同平台兜底音色 (成功路径: 已经用它合成了) */
  fallbackVoiceId?: string | null
  /** 补充上下文 (进日志, 不进主句) */
  detail?: string
}

/**
 * 说话人没有可用音色时的【可读原因】(AC2)。
 *   - 成功路径 (用了同平台兜底音色): 说明白【为什么用了别人的音色】
 *   - 失败路径 (同平台也没有音色 / 平台错配): 说明白【为什么拒绝合成】+ 下一步怎么修
 */
export function describeTTSVoiceProblem(input: TTSVoiceProblemInput): string {
  const who = `说话人「${input.speaker}」`
  const platform = `当前 TTS 平台=${input.effectiveProvider}`
  const detail = input.detail ? `${input.detail}, ` : ''
  switch (input.kind) {
    case 'voice-not-found':
      return `${who}未配置音色: 音色 ${input.voiceId} 不在音色库(查不到属于哪个平台), ${platform}, `
        + `拒绝合成(避免跨平台音色导致 400). 请在角色页给该角色重新分配一个 ${input.effectiveProvider} 平台的音色`
    case 'provider-mismatch':
      return `${who}未配置当前平台的音色: 音色 ${input.voiceId} 属于 ${input.voiceProvider} 平台, 但${platform}, `
        + `拒绝合成(避免跨平台音色导致 400). 请在角色页给该角色重新分配一个 ${input.effectiveProvider} 平台的音色`
    case 'no-fallback-voice':
      return `${who}未配置音色: ${detail}${platform}, 但音色库里没有 ${input.effectiveProvider} 平台的音色, `
        + `拒绝合成(避免把别的平台的音色发过去导致 400). 请在角色页给该角色配一个 ${input.effectiveProvider} 平台的音色`
    case 'speaker-not-found':
      return `${who}未配置音色: 角色表里没有名为「${input.speaker}」的角色行, ${detail}${platform}, `
        + `已用同平台兜底音色 ${input.fallbackVoiceId} 合成`
    case 'voice-not-configured':
    default:
      return `${who}未配置音色: ${detail}${platform}, 已用同平台兜底音色 ${input.fallbackVoiceId} 合成`
  }
}

/** 内容审核类特征 (AC3) —— 命中即判成『内容审核拒绝』 */
const CONTENT_POLICY_PATTERNS: string[] = [
  'content_policy', 'content policy', 'safety_violation', 'safety violation',
  'nsfw', '违规', '敏感内容', '内容审核', '内容安全', 'risk_control', 'risk control',
  '审查不通过', '不合规',
]

/** 音色/参数不合法类特征 (AC3) */
const VOICE_OR_PARAM_PATTERNS: string[] = [
  'invalidparameter', 'invalid parameter', '参数不合法', '参数错误', '参数校验失败',
  'invalid_request', 'invalid request', 'bad request',
  'engine error [411]', 'tts speak operation failed',
  'voice', '音色', 'model_not_found', 'not supported', 'unsupported',
]

/**
 * ③ TTS 失败原因分类 (AC3)。
 *   - 'voice-or-parameter': 音色/参数不合法 (例: InvalidParameter / 引擎 411 / 音色不存在)
 *   - 'content-policy'     : 内容审核拒绝
 *   - 'other'              : 其它 (网络/限流/鉴权等 —— 不加标记, 保持原文本)
 * ★ 判定顺序: 内容审核优先 —— 宁可把审核问题算成审核, 也不要算成参数问题。
 */
export function classifyTTSFailureKind(
  text: string | null | undefined,
  status?: number | null,
): TTSFailureKind {
  const lower = String(text ?? '').toLowerCase()
  for (const p of CONTENT_POLICY_PATTERNS) {
    if (lower.includes(p)) return 'content-policy'
  }
  for (const p of VOICE_OR_PARAM_PATTERNS) {
    if (lower.includes(p)) return 'voice-or-parameter'
  }
  if (status != null && (status === 400 || status === 422)) return 'voice-or-parameter'
  return 'other'
}

/** 给错误文本打上失败类型标记 (已经打过就不重复加; 'other' 不加标记 ⇒ 文本逐字不变) */
export function markTTSFailureKind(msg: string, kind: TTSFailureKind): string {
  const s = String(msg ?? '')
  const marker = TTS_FAILURE_KIND_MARKERS[kind]
  if (!marker) return s
  for (const m of Object.values(TTS_FAILURE_KIND_MARKERS)) {
    if (m && s.includes(m)) return s
  }
  return `${marker} ${s}`
}
