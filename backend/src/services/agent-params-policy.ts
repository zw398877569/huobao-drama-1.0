/**
 * ★ msg-20261217-008 (piweb 修改): Agent 参数 sync 策略 —— 纯函数（不连 DB / 不碰网络，可离线断言）
 *
 * 背景（2026-12-17）：`ensureAgentDefaults()` 在【每次后端启动】时把每个 agent 的
 * temperature / max_tokens【无条件】覆盖成推荐值（都写死 8192）。
 * 后果：用户在设置页把 Max Tokens 调成 16384，下一次 redeploy/重启就被打回 8192
 *（历史上 Sprint 24 已经踩过一次同样的坑，见 routes/aiConfigs.ts 注释）。
 *
 * 现在的口径（本文件是唯一判定）：
 *   · maxTokens：【只抬不降】
 *       - DB 值 < 推荐值 → 抬到推荐值（老库/被写小的值自动修复）
 *       - DB 值 > 推荐值 → 【保留用户的值】（用户明确调大过，不要覆盖）
 *       - DB 值缺失/非法 → 用推荐值
 *   · temperature：保持既有语义（直接同步成推荐值）
 *       ⚠️ 这条是历史行为，没在本单改 —— 如果以后也想"用户改过就别动"，
 *          先和用户确认再改（temperature 对输出风格影响更大，改动要单独评估）。
 */

export interface AgentParamRecommendation {
  temperature: number
  maxTokens: number
}

export interface AgentParamExisting {
  temperature?: number | null
  maxTokens?: number | null
}

export interface AgentParamSyncDecision {
  /** 最终应写入 DB 的值 */
  next: AgentParamRecommendation
  /** 与 DB 当前值是否不同（false ⇒ 调用方跳过写库，保持幂等） */
  changed: boolean
  /** maxTokens 相对推荐值的抬升量（0 = 没抬；>0 = 从更小的值抬上来） */
  raisedMaxTokens: number
  /** true ⇒ DB 里的 maxTokens 比推荐值大（用户自己调大的），本次保留不覆盖 */
  keptUserMaxTokens: boolean
}

/** 把非数字/负数/NaN 归一成 0（视为"没配"） */
function normalizeTokenCount(v: number | null | undefined): number {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

export function decideAgentParamSync(
  existing: AgentParamExisting | null | undefined,
  recommended: AgentParamRecommendation,
): AgentParamSyncDecision {
  const currentMax = normalizeTokenCount(existing?.maxTokens)
  const recommendedMax = normalizeTokenCount(recommended.maxTokens)
  // 只抬不降：用户调大过就保留；否则至少给到推荐值
  const nextMaxTokens = Math.max(currentMax, recommendedMax)
  const keptUserMaxTokens = currentMax > recommendedMax
  const raisedMaxTokens = Math.max(0, recommendedMax - currentMax)

  const next: AgentParamRecommendation = {
    temperature: recommended.temperature,
    maxTokens: nextMaxTokens,
  }
  const changed = normalizeTokenCount(existing?.maxTokens) !== nextMaxTokens
    || Number(existing?.temperature) !== next.temperature

  return { next, changed, raisedMaxTokens, keptUserMaxTokens }
}
