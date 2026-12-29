/**
 * MiniMax 语音合成（TTS）Adapter
 * API: POST /v1/t2a_v2
 * 响应: { data: { audio: "<hex>", status: 2 }, ... }
 */
import type { TTSProviderAdapter } from './types'
import { joinProviderUrl } from './url'
// ★ Sprint 47 T3 (PM msg-20261115-188): 平台不认的情绪在请求前挡住 (whisper 对 2.8 不支持 → 会报 2013)
import { isSupportedEmotion } from '../character-voice-params.js'
// ★ msg-20260728-011: 官方清单 + 调用前校验（模型/语种/方言能力都来自这里）
import { MINIMAX_DEFAULT_MODEL, resolveVoiceLanguage, validateTtsSelection } from '../tts-catalog.js'

export interface TTSParams {
  text: string
  voice: string
  speed?: number
  model?: string
  emotion?: string
  // ★ Sprint 47 T1 (PM msg-20261115-188): 角色级音量/音高 + 声音修饰
  //   vol: (0,10] 默认 1 / pitch: 整数 [-12,12] 默认 0
  //   voiceModify: 顶层 voice_modify {pitch, intensity, timbre, sound_effects} (刻度 [-100,100], 与上面 pitch 不同刻度!)
  vol?: number
  pitch?: number
  // ★ msg-20260728-011: 官方 language_boost（粤语等方言/小语种靠它增强识别；不传 = 请求体与改动前逐字一致）
  languageBoost?: string
  // ★ msg-20260728-011: 官方发音词典（支持普通话拼音 / IPA / 粤语拼音）
  pronunciationDictTone?: string[]
  voiceModify?: { pitch?: number; intensity?: number; timbre?: number; sound_effects?: string } | null
}

/**
 * ★ msg-20260728-011: 请求体拼装（抽成纯函数 ⇒ 可离线断言）
 *   · language_boost / pronunciation_dict / voice_modify 都是【不传就不出现】⇒
 *     不传新参数时请求体与改动前逐字一致
 */
export function buildMinimaxTtsBody(params: TTSParams): any {
  const body: any = {
    model: params.model || MINIMAX_DEFAULT_MODEL,
    text: params.text,
    stream: false,
    voice_setting: {
      voice_id: params.voice,
      speed: params.speed ?? 1,
      // ★ Sprint 47 T1: 角色级音量/音高 (不配置时 = 1 / 0 → 与改动前逐字一致)
      vol: params.vol ?? 1,
      pitch: params.pitch ?? 0,
      // ★ Sprint 47 T3: 平台不认的取值降级 neutral (别发出去让平台报 2013)
      emotion: isSupportedEmotion(params.emotion) ? (params.emotion || 'neutral') : 'neutral',
    },
    audio_setting: {
      sample_rate: 32000,
      bitrate: 128000,
      format: 'mp3',
      channel: 1,
    },
    subtitle_enable: false,
  }

  // ★ msg-20260728-011: language_boost（官方：粤语必须 Chinese,Yue）
  //   项目没有 language_boost 的配置入口（角色级语音参数里没有这一项，加它要改 schema）
  //   ⇒ 按【官方 voice id 前缀口径】自动补：粤语音色一律带 Chinese,Yue，其它音色不带（请求体与改动前逐字一致）
  const langBoost = params.languageBoost || resolveVoiceLanguage(params.voice, '').languageBoost
  if (langBoost) body.language_boost = langBoost
  // ★ msg-20260728-011: 发音词典（官方 pronunciation_dict.tone：普通话拼音 / IPA / 粤语拼音）
  if (params.pronunciationDictTone && params.pronunciationDictTone.length > 0) {
    body.pronunciation_dict = { tone: params.pronunciationDictTone }
  }

  // ★ Sprint 47 T1: 声音修饰 (顶层 voice_modify) —— 同步接口也支持 (官方 speech-t2a-http 顶层字段)
  //   不配置时【不出现】这个 key → 请求体与改动前逐字一致
  if (params.voiceModify && Object.keys(params.voiceModify).length > 0) {
    body.voice_modify = params.voiceModify
  }
  return body
}

export interface TTSResult {
  audioHex: string
  audioLength: number
  sampleRate: number
  bitrate: number
  format: string
  channel: number
}

export class MiniMaxTTSAdapter implements TTSProviderAdapter {
  readonly provider = 'minimax'

  buildGenerateRequest(config: any, params: TTSParams): {
    url: string
    method: string
    headers: Record<string, string>
    body: any
  } {
    const url = joinProviderUrl(config.baseUrl, '/v1', '/t2a_v2')

    const headers: Record<string, string> = {
      'Authorization': `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
    }

    // ★ msg-20260728-011: 调用前校验 —— 拦住【必然失败】的参数（不白花钱）；未知模型只告警不拦
    const validation = validateTtsSelection({
      provider: 'minimax',
      model: params.model,
      voice: params.voice,
      speed: params.speed,
      vol: params.vol,
      pitch: params.pitch,
      emotion: params.emotion,
      languageBoost: params.languageBoost,
    })
    if (!validation.ok) {
      throw new Error(`MiniMaxTTS 参数不合法：${validation.errors.join('；')}`)
    }
    if (validation.warnings.length > 0) {
      console.warn('[MiniMaxTTS]', validation.warnings.join('；'))
    }

    const body = buildMinimaxTtsBody(params)

    return { url, method: 'POST', headers, body }
  }

  parseResponse(result: any): TTSResult {
    if (result.base_resp?.status_code !== 0) {
      throw new Error(result.base_resp?.status_msg || 'TTS generation failed')
    }

    const data = result.data
    if (!data?.audio) {
      throw new Error('No audio data in response')
    }

    return {
      audioHex: data.audio,
      // 2026-10-13 sprint 43 FIX-6 (QA msg-20261013-050 P0): extra_info 在 result 顶层, 不在 data 下面
      // dev minimax-tts.ts L77 写错 data.extra_info → result.extra_info. 实际路径 result.extra_info.audio_length
      // (bfd9715 临时 log 跑出真实值 3240 验证)
      audioLength: result.extra_info?.audio_length || 0,
      sampleRate: result.extra_info?.audio_sample_rate || 32000,
      bitrate: result.extra_info?.bitrate || 128000,
      format: result.extra_info?.audio_format || 'mp3',
      channel: result.extra_info?.audio_channel || 1,
    }
  }
}
