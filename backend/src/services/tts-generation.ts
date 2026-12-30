/**
 * TTS 语音合成服务
 * 支持 MiniMax TTS (hex 音频响应) 和 OpenAI 兼容 /audio/speech
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { v4 as uuid } from 'uuid'
import { getAudioConfigById, getConfigById, getConfigModelList, getGlobalDefaultModel } from './ai.js'
import { getTTSAdapter } from './adapters/registry.js'
import { logTaskError, logTaskPayload, logTaskProgress, logTaskStart, logTaskSuccess, redactUrl } from '../utils/task-logger.js'
// ★ Sprint 41 T1: provider 错误的可重试分类 (生图/配音共用这一份关键词表)
import { classifyProviderError, markRetryable } from './provider-error-classify.js'
// ★ msg-20261208-030 (AC3): TTS 失败原因分类 (音色/参数不合法 vs 内容审核拒绝)
import { classifyTTSFailureKind, markTTSFailureKind } from './tts-voice-provider-policy.js'
// ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数 → 声音修饰
import { toVoiceModify, type CharacterVoiceParams } from './character-voice-params.js'
// ★ msg-20260729-022: 音频模型取用优先级 + 旧系列语种限制（纯策略）
import { checkTtsModelLanguageSupport, decideTtsModel } from './tts-model-policy.js'
// ★ msg-20260729-022: 粤语等语种随音色自动带 language_boost（与适配器同源）
import { resolveVoiceLanguage } from './tts-catalog.js'
// ★ msg-20260729-026: 试听样本文本按【音色】语种派生（纯函数 · 可离线断言）
import { voiceSampleText } from './tts-sample-text.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STORAGE_ROOT = process.env.STORAGE_PATH || path.resolve(__dirname, '../../../data/static')

interface TTSParams {
  text: string
  voice: string
  /**
   * ★ msg-20260729-022: 请求级模型覆盖（页面显式选择）
   *   不落库、不加 schema；不传时按【全局默认 → 本集配置清单第一个】取用
   */
  model?: string
  /** ★ msg-20260729-022: 请求级 language_boost（不传 = 按音色自动推导, 与改动前一致） */
  languageBoost?: string
  speed?: number
  emotion?: string
  configId?: number | null
  // ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数
  //   ★ 不传 = 保持现状 (vol→1 / pitch→0 / 请求体里不出现 voice_modify)
  /** 音量 voice_setting.vol —— (0,10] */
  vol?: number
  /** 音高 voice_setting.pitch —— 整数 [-12,12] */
  pitch?: number
  /** 声音修饰 voice_modify —— {pitch?, intensity?, timbre?, sound_effects?} (顶层字段) */
  voiceModify?: { pitch?: number; intensity?: number; timbre?: number; sound_effects?: string } | null
}

/**
 * 生成 TTS 音频，返回本地文件路径
 */
export async function generateTTS(params: TTSParams): Promise<string> {
  // ★ msg-20260729-022: 音频模型取用 —— 页面显式传参 > 全局默认(audio) > 本集配置清单第一个
  //   （没配全局默认时 = 本集配置清单第一个 = 改动前的行为，零漂移）
  const explicitModel = (params.model || '').trim()
  const globalDefault = explicitModel ? null : getGlobalDefaultModel('audio')
  // 全局默认自带配置（与图片/视频侧同一形态：换模型常常要连配置一起换）
  // ★ 先取全局默认的配置，取不到再走本集/激活配置 ⇒ 没有激活音频配置时也不会先抛错
  let config = globalDefault?.configId ? getConfigById(globalDefault.configId) : null
  if (globalDefault?.configId && !config) {
    logTaskError('AudioTask', 'tts-global-default-config-missing', {
      configId: globalDefault.configId,
      hint: '全局音频默认指向的配置已停用/被删 ⇒ 到设置页改默认音频模型',
    })
    throw new Error(
      `全局音频默认指向的配置 (id=${globalDefault.configId}) 不可用（可能已停用）—— 请到设置页改默认音频模型`,
    )
  }
  if (!config) config = getAudioConfigById(params.configId)
  const configModels = config.configId ? getConfigModelList(config.configId) : []
  const modelDecision = decideTtsModel({
    explicitModel,
    globalDefaultModel: globalDefault?.model,
    configModels,
  })
  const effectiveModel = modelDecision.model
  // language_boost 与适配器同源推导（粤语音色 → Chinese,Yue），保证拦截口径与请求体一致
  const effectiveLanguageBoost = params.languageBoost || resolveVoiceLanguage(params.voice, '').languageBoost
  // ★ msg-20260729-022: 旧系列模型 + 官方不支持的语种 ⇒ 请求前拦（不要等平台报错）
  const languageCheck = checkTtsModelLanguageSupport({
    model: effectiveModel,
    languageBoost: effectiveLanguageBoost,
  })
  if (!languageCheck.ok) {
    logTaskError('AudioTask', 'tts-model-language-unsupported', {
      model: effectiveModel,
      modelSource: modelDecision.source,
      languageBoost: effectiveLanguageBoost,
      reason: languageCheck.reason,
    })
    throw new Error(languageCheck.reason!)
  }
  const adapter = getTTSAdapter(config.provider)
  // ★ msg-20260729-022: 解析后的模型/语种透传到 provider 请求体
  const requestParams = { ...params, model: effectiveModel, languageBoost: effectiveLanguageBoost }

  logTaskStart('AudioTask', 'tts-generate', {
    provider: config.provider,
    voice: params.voice,
    model: effectiveModel,
    modelSource: modelDecision.source,
    textPreview: params.text.slice(0, 50),
    textLength: params.text.length,
  })
  logTaskPayload('AudioTask', 'tts params', {
    config: {
      provider: config.provider,
      model: config.model,
      baseUrl: config.baseUrl,
    },
    params,
  })

  const { url, method, headers, body } = adapter.buildGenerateRequest(config, requestParams)
  logTaskProgress('AudioTask', 'request', {
    provider: config.provider,
    voice: params.voice,
    method,
    url: redactUrl(url),
    model: effectiveModel,
  })
  logTaskPayload('AudioTask', 'request payload', {
    method,
    url,
    headers,
    body,
  })

  const resp = await fetch(url, {
    method,
    headers,
    body: JSON.stringify(body),
  })

  if (!resp.ok) {
    const errText = await resp.text()
    // ★ Sprint 41 T1 (PM msg-20261113-175): 文本形式的临时错误 (例: 'rate limit exceeded(RPM)')
    //   → 判成【可重试】并打标记 → 前端批量配音会退避重试这一条 (原来直接判死)
    const cls = classifyProviderError(errText, resp.status)
    // ★ msg-20261208-030 (AC3): 失败原因分两类 —— 音色/参数不合法 vs 内容审核拒绝 (日志 + 界面都要能分开看)
    const failureKind = classifyTTSFailureKind(errText, resp.status)
    const rawMsg = `TTS API error ${resp.status}: ${errText}`
    const kindMsg = markTTSFailureKind(rawMsg, failureKind)
    const finalMsg = cls.retryable ? markRetryable(kindMsg) : kindMsg
    logTaskError('AudioTask', 'tts-generate', {
      provider: config.provider, voice: params.voice, status: resp.status, error: finalMsg,
      retryable: cls.retryable, reason: cls.reason, matched: cls.matched,
      failureKind,
    })
    throw new Error(finalMsg)
  }

  const result = await resp.json()
  // 2026-10-13 sprint 43 FIX-6 (QA msg-20261013-050 P0): 临时 log (bfd9715) 调研完, 移除. 真修复在 adapters/minimax-tts.ts
  //   parseResponse: result.extra_info.audio_length 路径 (extra_info 在 result 顶层, 不在 data 下面)
  // ★ 单 001: 百炼 adapter 要先下载音频 → parseResponse 可能是 Promise, 统一 await
  const parsed = await adapter.parseResponse(result)

  // 将 hex 解码为二进制
  const buffer = Buffer.from(parsed.audioHex, 'hex')

  // 保存到本地
  const audioDir = path.join(STORAGE_ROOT, 'audio')
  fs.mkdirSync(audioDir, { recursive: true })
  const filename = `${uuid()}.${parsed.format || 'mp3'}`
  const filePath = path.join(audioDir, filename)
  fs.writeFileSync(filePath, buffer)

  const relativePath = `static/audio/${filename}`
  logTaskSuccess('AudioTask', 'tts-saved', {
    provider: config.provider,
    voice: params.voice,
    path: relativePath,
    bytes: buffer.length,
    audioMs: parsed.audioLength,
  })
  return relativePath
}

/**
 * 为角色生成试听音频
 * ★ Sprint 47 T1 (PM msg-20261115-188): 带上该角色的语音参数 —— 否则试听跟成片表现不一致,
 *   用户听不出音量/音高差在哪 (试听必须跟真正配音走同一套参数)。
 */
export async function generateVoiceSample(
  characterName: string,
  voiceId: string,
  configId?: number | null,
  voiceParams?: CharacterVoiceParams | null,
  /** ★ msg-20260729-022: 请求级模型覆盖（不传 = 全局默认 / 本集配置清单第一个） */
  model?: string,
  /**
   * ★ msg-20260729-026: 音色语种（决定试听样本的语言）
   *   不传 = 按音色 id 推断（tts-catalog.resolveVoiceLanguage）；判不出 ⇒ 回落中文样本（不报错）
   */
  voiceLanguage?: string | null,
): Promise<string> {
  // ★ msg-20260729-026: 样本文本按【音色】语种出（★ 不是按角色语种）
  //   ★ 中文音色逐字不变（= 改动前原文）；音色语种判不出 ⇒ 回落成现状（中文样本 + 不报错）
  const sampleLanguage = String(voiceLanguage || '').trim()
    || resolveVoiceLanguage(voiceId, '').language
  const sampleText = voiceSampleText(characterName, sampleLanguage)
  const p = voiceParams || {}
  return generateTTS({
    text: sampleText,
    voice: voiceId,
    configId,
    model,
    vol: p.vol,
    pitch: p.pitch,
    speed: p.speed,
    voiceModify: toVoiceModify(p),
  })
}
