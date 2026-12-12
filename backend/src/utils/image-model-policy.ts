/**
 * ★ msg-20261211-008 —— 生图模型解析的【单一事实源】（纯函数, 零 import, 可离线断言）
 *
 * 【为什么】同一集里出现过两代模型混排（生产 ep40 实测 75 条生成记录:
 *   gpt-image-2.5 × 67 / gpt-image-2.6 × 7 / 另一个 provider × 1）⇒ 两段帧的气质与指令权重不一致。
 *   根因不是"随机"，是【回落链】：入口没传本集锁定的配置时直接落到 getActiveConfig('image')
 *   ⇒ 同一个集里，传了 configId 的入口走【本集锁定】，没传的走【激活配置】= 两套代次。
 *
 * 【生效顺序】(PM 2026-12-12 拍板, 与 ~/.codex/AGENTS.md【全局默认模型的生效顺序】逐字一致)
 *   ① 页面显式选择  >  ② 全局默认（configId + model 一起换）  >  ③ 本集锁定的配置  >  ④ 现有回落（激活配置）
 *   ★ AC3③ 改述: 【无全局默认时, 本集锁定的配置仍然生效】。
 */

export type ImageModelSource = 'explicit' | 'global-default' | 'episode-locked' | 'active-fallback'

export interface ImageModelFacts {
  /** 页面显式选的模型（前端复合值 "configId:model" 解析出来的模型名） */
  explicitModel?: string | null
  /** 页面显式选的配置 id（route 层从 episode.image_config_id 回落而来时也是它） */
  explicitConfigId?: number | null
  /** 全局默认模型（复合值 "configId:model"） */
  globalDefault?: { configId: number; model: string } | null
  /** 本集锁定的配置 id（episodes.image_config_id） */
  episodeLockedConfigId?: number | null
  /** 现有回落：激活配置的 id */
  activeConfigId?: number | null
  /** 每个配置的清单第一个模型（configId → model） */
  configModels: Record<number, string>
}

export interface ImageModelResolution {
  configId: number | null
  model: string
  source: ImageModelSource
}

/**
 * 生图模型/配置解析（单一事实源）。
 * ★ 同一集、同一设置状态下 ⇒ 不管从哪个入口进来，解析结果逐字一致。
 */
export function resolveImageModel(facts: ImageModelFacts): ImageModelResolution {
  const explicitModel = (facts.explicitModel || '').trim()
  if (explicitModel) {
    // ① 页面显式选择：用户选的模型原样生效（配置没给就用现有回落）
    return { configId: facts.explicitConfigId ?? null, model: explicitModel, source: 'explicit' }
  }
  const gd = facts.globalDefault
  if (gd && gd.configId != null && gd.model) {
    // ② 全局默认：连配置一起换（换模型常常要换 provider）
    return { configId: gd.configId, model: gd.model, source: 'global-default' }
  }
  const episodeLockedId = facts.episodeLockedConfigId ?? null
  if (episodeLockedId != null) {
    // ③ 本集锁定的配置（无全局默认时仍生效）
    return { configId: episodeLockedId, model: facts.configModels[episodeLockedId] ?? '', source: 'episode-locked' }
  }
  const activeId = facts.activeConfigId ?? null
  if (activeId != null) {
    // ④ 现有回落：激活配置的清单第一个模型
    return { configId: activeId, model: facts.configModels[activeId] ?? '', source: 'active-fallback' }
  }
  return { configId: null, model: '', source: 'active-fallback' }
}
