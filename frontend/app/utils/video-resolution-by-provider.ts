/**
 * ★ [piweb] msg-20261223-002: 视频【分辨率档位】按 provider 分流。
 *
 * 【为什么要分】
 *   autodl-comfyui 的档位带方向（'768p竖' / '1080p横'），来源是后端 adapter 的 RESOLUTION_PROFILES；
 *   而 Grsai（wan-3.0 / happywan）只认 480p / 720p / 1080p 三个纯档位，横竖由 aspectRatio 决定。
 *   ★ 本函数只做【分支】：provider 不是 grsai ⇒ 原样返回调用方给的 autodl 结果（零回归）。
 */
export const GRSAI_VIDEO_RESOLUTIONS = ['480p', '720p', '1080p'] as const
export const GRSAI_VIDEO_DEFAULT_RESOLUTION = '720p'

export function isGrsaiVideoProvider(provider?: string | null): boolean {
  return String(provider || '').trim().toLowerCase() === 'grsai'
}

/**
 * @param opts.provider 当前视频配置的 provider
 * @param opts.autodl   走 autodl 老逻辑时的结果（{ tiers, defaultTier } 或纯 tiers 数组）
 */
export function resolveVideoResolutionTiers(opts: {
  provider?: string | null
  autodl?: { tiers?: string[]; defaultTier?: string } | string[] | null
}): { tiers: string[]; defaultTier: string } {
  if (isGrsaiVideoProvider(opts.provider)) {
    return { tiers: [...GRSAI_VIDEO_RESOLUTIONS], defaultTier: GRSAI_VIDEO_DEFAULT_RESOLUTION }
  }
  const a = opts.autodl
  if (Array.isArray(a)) return { tiers: a.slice(), defaultTier: a[0] || '' }
  return { tiers: (a?.tiers || []).slice(), defaultTier: a?.defaultTier || (a?.tiers || [])[0] || '' }
}
