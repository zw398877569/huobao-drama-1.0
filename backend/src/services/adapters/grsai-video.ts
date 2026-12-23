/**
 * ★ [piweb] msg-20261223-002: Grsai 视频 Adapter（wan-3.0 / happywan）
 *
 * 【文档】https://qmy27nhsd9.apifox.cn/531060669e0（Grsai「wan-video/happywan 接口」）
 *   提交: POST {base}/v1/api/generate    Authorization: Bearer <apiKey>
 *   查询: GET  {base}/v1/api/result?id=<taskId>（结果保留 2 小时）
 *
 * 【用户拍板的接入口径（2026-12-23）】
 *   ① 帧模式优先（方案 A）: firstFrame/lastFrame —— 保镜间衔接；代价是【不传角色参考图】
 *      （Grsai 文档明确 firstFrame/lastFrame 与 images/audios 互斥）
 *   ② 分辨率按 provider 分流: 本 adapter 只认 480p/720p/1080p（横竖由 aspectRatio 决定）
 *   ③ 参考素材用 base64 可接受（上游 normalizeVideoReferenceUrl 已把本地 static 文件转成 data URL）
 *
 * 【不做什么】
 *   · 不传 images/audios/videos（与帧模式互斥）—— 将来要接参考图/口型同步时按镜头类型另开模式
 *   · 不改任何既有 provider 的解析（本文件只多一个 registry key）
 */
import type {
  VideoProviderAdapter,
  ProviderRequest,
  AIConfig,
  VideoGenerationRecord,
  VideoGenResponse,
  VideoPollResponse,
} from './types'
import { joinProviderUrl } from './url'

/** 模型 → 生成时长上限（文档：wan-3.0 2~30s / happywan 2~45s） */
const MAX_DURATION_BY_MODEL: Record<string, number> = {
  'wan-3.0': 30,
  happywan: 45,
}
const MIN_DURATION = 2

/** Grsai 分辨率枚举（横竖由 aspectRatio 决定，不在这里带「竖/横」后缀） */
const RESOLUTIONS = ['480p', '720p', '1080p'] as const
type GrsaiResolution = typeof RESOLUTIONS[number]

export class GrsaiVideoAdapter implements VideoProviderAdapter {
  provider = 'grsai'

  /** 该 provider 支持的分辨率档位（前端下拉用；不是 autodl 那套 768p竖/1080p横） */
  static listResolutions(): { tiers: string[]; defaultTier: string } {
    return { tiers: [...RESOLUTIONS], defaultTier: '720p' }
  }

  buildGenerateRequest(config: AIConfig, record: VideoGenerationRecord): ProviderRequest {
    const model = String(record.model || config.model || 'wan-3.0').trim()
    const maxDuration = MAX_DURATION_BY_MODEL[model] ?? MAX_DURATION_BY_MODEL['wan-3.0']
    const duration = Math.min(maxDuration, Math.max(MIN_DURATION, Math.round(Number(record.duration) || 5)))

    const body: Record<string, any> = {
      model,
      prompt: record.prompt || '',
      // 竖屏短剧默认 9:16；record.aspectRatio 由 video-generation 从剧集 metadata 归一化传入
      aspectRatio: record.aspectRatio || '9:16',
      resolution: this.normalizeResolution(record.resolution),
      duration,
      // ★ 异步轮询（文档建议）：提交拿 id，再 GET /v1/api/result
      replyType: 'async',
      // 音轨默认开（happywan/wan-3.0 自带音效；台词口型同步需要另传 audios —— 本版不做）
      audio: true,
    }
    if (record.seed != null && Number.isFinite(Number(record.seed))) body.seed = Number(record.seed)

    // ★ 方案 A：帧模式（firstFrame/lastFrame）—— 与 images/audios 互斥，所以只传这两张
    const first = record.firstFrameUrl || record.imageUrl || null
    const last = record.lastFrameUrl || null
    if (first) body.firstFrame = first
    if (last) body.lastFrame = last

    return {
      url: joinProviderUrl(config.baseUrl, '/v1', '/api/generate'),
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.apiKey}`,
      },
      body,
    }
  }

  parseGenerateResponse(result: any): VideoGenResponse {
    const payload = result?.data ?? result ?? {}
    const id = payload?.id ? String(payload.id) : ''
    const status = String(payload?.status || '')
    // 少数情况下会同步返回成功（status=succeeded 且带 results[0].url）
    if (status === 'succeeded') {
      const url = this.extractVideoUrl(payload)
      if (url) return { isAsync: false, videoUrl: url }
    }
    if (!id) {
      const err = payload?.error || payload?.message || 'Grsai 提交未返回任务 id'
      throw new Error(String(err))
    }
    return { isAsync: true, taskId: id }
  }

  buildPollRequest(config: AIConfig, videoId: string, taskId?: string): ProviderRequest {
    const id = String(taskId || videoId || '').trim()
    if (!id) throw new Error('buildPollRequest: taskId 为空')
    return {
      url: `${joinProviderUrl(config.baseUrl, '/v1', '/api/result')}?id=${encodeURIComponent(id)}`,
      method: 'GET',
      headers: { Authorization: `Bearer ${config.apiKey}` },
      body: null as any,
    }
  }

  parsePollResponse(result: any): VideoPollResponse {
    const payload = result?.data ?? result ?? {}
    const status = String(payload?.status || '').toLowerCase()
    if (status === 'succeeded' || status === 'success' || status === 'completed') {
      const url = this.extractVideoUrl(payload)
      if (url) return { status: 'completed', videoUrl: url }
      return { status: 'failed', error: 'Grsai 返回成功但没有视频链接 (results[0].url 为空)' }
    }
    if (status === 'failed') return { status: 'failed', error: String(payload?.error || 'Grsai 任务失败') }
    if (status === 'violation') return { status: 'failed', error: String(payload?.error || 'Grsai 判定内容违规 (violation)') }
    if (status === 'running' || status === 'pending' || status === 'queued') return { status: 'processing' }
    // 未知状态（含空）→ 当进行中处理，避免误判失败；超时由上层轮询预算兜住
    return { status: 'processing' }
  }

  extractVideoUrl(result: any): string | null {
    const payload = result?.data ?? result ?? {}
    const first = Array.isArray(payload?.results) ? payload.results[0] : null
    return (
      first?.url
      || payload?.url
      || payload?.video_url
      || payload?.videoUrl
      || null
    )
  }

  private normalizeResolution(value?: string | null): GrsaiResolution {
    const raw = String(value || '').trim().toLowerCase()
    // 兼容我们别处可能传进来的「720P / 720p竖 / 960p」等写法：只认前三位数字档
    const hit = RESOLUTIONS.find(r => raw === r || raw.startsWith(r.slice(0, 3)))
    return (hit as GrsaiResolution) || '720p'
  }
}
