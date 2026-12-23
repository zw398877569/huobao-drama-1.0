/**
 * Provider Adapter 注册表
 * 根据 provider 名称返回对应的 Adapter 实例
 */
import { MiniMaxImageAdapter } from './minimax-image'
import { MiniMaxVideoAdapter } from './minimax-video'
import { MiniMaxOfficialVideoAdapter } from './minimax-official-video'
import { MiniMaxHailuoVideoAdapter } from './minimax-hailuo-video'
import { MiniMaxTTSAdapter } from './minimax-tts'
import { BailianTTSAdapter } from './bailian-tts'
import { MiniMaxTTSAsyncAdapter } from './minimax-tts-async'
import { OpenAIImageAdapter } from './openai-image'
import { GeminiImageAdapter } from './gemini-image'
import { VolcEngineImageAdapter } from './volcengine-image'
import { VolcEngineVideoAdapter } from './volcengine-video'
import { ViduVideoAdapter } from './vidu-video'
import { AliImageAdapter } from './ali-image'
import { AliVideoAdapter } from './ali-video'
import { AgnesImageAdapter } from './agnes-image'
import { AgnesVideoAdapter } from './agnes-video'
// ★ [piweb] msg-20261223-002: Grsai 视频（wan-3.0 / happywan）
import { GrsaiVideoAdapter } from './grsai-video'
import { AutoDLComfyUIWorkflowAdapter } from './autodl-comfyui-workflow'
import { AutoDLComfyUITTSAsyncAdapter } from './autodl-tts-async'
import { NanoBananaImageAdapter } from './nano-banana-image'
import type { ImageProviderAdapter, VideoProviderAdapter, TTSProviderAdapter } from './types'

// 图片 Adapter 注册表
export const imageAdapters: Record<string, ImageProviderAdapter> = {
  minimax: new MiniMaxImageAdapter(),
  openai: new OpenAIImageAdapter(),
  gemini: new GeminiImageAdapter(),
  volcengine: new VolcEngineImageAdapter(),
  ali: new AliImageAdapter(),
  agnes: new AgnesImageAdapter(),
  'nano-banana': new NanoBananaImageAdapter(),
  // Grsai 与 nano-banana 共享 /v1/api/generate 端点(同 Grsai 服务商),
  // gpt-image-2 / gpt-image-2.5 等模型只是 model 字段不同,复用 adapter。
  grsai: new NanoBananaImageAdapter(),
  // Chatfire - 待确认 API 格式，暂用 OpenAI
  chatfire: new OpenAIImageAdapter(),
}

// 视频 Adapter 注册表
export const videoAdapters: Record<string, VideoProviderAdapter> = {
  minimax: new MiniMaxVideoAdapter(),
  'minimax-official': new MiniMaxOfficialVideoAdapter(),
  'minimax-hailuo': new MiniMaxHailuoVideoAdapter(),
  volcengine: new VolcEngineVideoAdapter(),
  vidu: new ViduVideoAdapter(),
  ali: new AliVideoAdapter(),
  agnes: new AgnesVideoAdapter(),
  // ★ [piweb] msg-20261223-002: Grsai 视频 —— 与图片共用同一 provider key/base_url/apiKey
  grsai: new GrsaiVideoAdapter(),
  'autodl-comfyui': new AutoDLComfyUIWorkflowAdapter(),
  // Chatfire 视频 - 待确认 API 格式
}

// TTS Adapter 注册表
export const ttsAdapters: Record<string, TTSProviderAdapter> = {
  // ★ 单 msg-20261128-001: 百炼 Token Plan 作为第二个音频 provider (与 minimax 并存, 不替换)
  minimax: new MiniMaxTTSAdapter(),
  bailian: new BailianTTSAdapter(),
}

// 异步 TTS adapter 注册表
//   minimax       - 文档: https://platform.minimaxi.com/docs/guides/speech-t2a-async
//   autodl-comfyui - 走 autodl ComfyUI workflow `indextts2-v1` (情感 + 参考音频)
//
// 两者方法签名一致 (buildCreateRequest/parseCreateResponse/buildQueryRequest/parseQueryResponse),
// 共享 AsyncTTSAdapter 接口。这里用 `any` 是为了规避 TS 在 adapter 写不同实现时的结构差异。
export const ttsAsyncAdapters: Record<string, any> = {
  minimax: new MiniMaxTTSAsyncAdapter(),
  'autodl-comfyui': new AutoDLComfyUITTSAsyncAdapter(),
}

export function getTTSAsyncAdapter(provider: string): any | null {
  return ttsAsyncAdapters[provider.toLowerCase()] || null
}

export function getTTSAdapter(provider: string): TTSProviderAdapter {
  return ttsAdapters[provider.toLowerCase()] || ttsAdapters['minimax']
}

/**
 * 获取图片 Adapter
 * @param provider 厂商名称
 * @returns 对应的 Adapter，未知厂商返回 MiniMax 默认
 */
export function getImageAdapter(provider: string): ImageProviderAdapter {
  return imageAdapters[provider.toLowerCase()] || imageAdapters['minimax']
}

/**
 * 获取视频 Adapter
 * @param provider 厂商名称
 * @returns 对应的 Adapter，未知厂商返回 MiniMax 默认
 */
export function getVideoAdapter(provider: string): VideoProviderAdapter {
  return videoAdapters[provider.toLowerCase()] || videoAdapters['minimax']
}
