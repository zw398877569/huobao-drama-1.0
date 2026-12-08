/**
 * ★ msg-20261208-030 (AC2/AC3): 配音失败原因的【可读分类】(纯函数 → 可离线断言)。
 *
 * 后端 (backend/src/services/tts-voice-provider-policy.ts) 在错误文本里打标记:
 *   [音色或参数不合法] / [内容审核拒绝]
 * 前端按同一套标记解析 —— 断言脚本 assert-tts-voice-provider-030.ts 会逐字比对两边的
 * 标记与标签 (防漂移)。★ 改标记/标签要两边一起改。
 *
 * 【为什么要有】2026-12-08 用户点【生成配音】必然 400 (说话人「鬼」的音色跟平台对不上),
 * 但卡片上只剩『尚未生成语音文件』—— 用户完全看不到原因, 也不知道是音色问题还是内容审核问题。
 */

/** TTS 失败的三类 (与后端一致) */
export type TTSFailureKind = 'voice-or-parameter' | 'content-policy' | 'other'

/** 失败类型 → 标记串 (后端打, 前端认) */
export const TTS_FAILURE_KIND_MARKERS: Record<TTSFailureKind, string> = {
  'voice-or-parameter': '[音色或参数不合法]',
  'content-policy': '[内容审核拒绝]',
  'other': '',
}

/** 失败类型 → 短标签 (卡片 tag 上的字) */
export const TTS_FAILURE_KIND_LABELS: Record<TTSFailureKind, string> = {
  'voice-or-parameter': '音色/参数不合法',
  'content-policy': '内容审核拒绝',
  'other': '生成失败',
}

export interface TTSFailureInfo {
  /** 失败大类 (界面按它选文案) */
  kind: TTSFailureKind
  /** tag 上的短标签 */
  label: string
  /** 给用户看的完整原因 (已剥掉内部标记前缀) */
  reason: string
}

/** 解析后端返回的错误文本 → 可读的失败信息 */
export function parseTTSFailure(msg: string | null | undefined): TTSFailureInfo {
  const raw = String(msg ?? '').trim()
  let kind: TTSFailureKind = 'other'
  let reason = raw
  const entries = Object.entries(TTS_FAILURE_KIND_MARKERS) as Array<[TTSFailureKind, string]>
  for (const [k, marker] of entries) {
    if (marker && raw.includes(marker)) {
      kind = k
      reason = raw.split(marker).join('').trim()
      break
    }
  }
  return { kind, label: TTS_FAILURE_KIND_LABELS[kind], reason: reason || TTS_FAILURE_KIND_LABELS[kind] }
}

export interface TTSVoiceFallbackInfo {
  /** 这段是不是用了兜底音色 (说话人没角色行 / 没配音色) */
  used: boolean
  /** 可读原因 (后端写进 tts_segments 的 voiceFallbackReason) */
  reason?: string
}

/** 从 tts_segments 里读【兜底音色】信息 (前端卡片上要显示出来, 别让用户以为是自己配的音色) */
export function parseTTSVoiceFallback(segments: unknown): TTSVoiceFallbackInfo {
  const arr = Array.isArray(segments) ? segments : []
  const hit = arr.find((s: any) => s?.voiceFallback)
  if (!hit) return { used: false }
  return {
    used: true,
    reason: String(hit?.voiceFallbackReason || '说话人没有角色行/没有配音色, 已用同平台兜底音色合成'),
  }
}
