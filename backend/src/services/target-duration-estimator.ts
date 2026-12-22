import { parseRealScriptDialogue } from './dialogue-provenance.js'

/**
 * ★ [piweb] msg-20261221-011: 按【剧本长度】估算整集目标时长 (targetDuration 的默认值)。
 *
 * 【为什么需要】(实测 drama40 / ep47, 2026-12-21)
 *   剧本只有 1 场、17 行动作、台词 1 句(3 字) —— 但 runStep1 里 targetDuration 硬编码兜底 100s,
 *   step1 prompt 又要求"主体镜 Σ duration 对齐 targetDuration ±10% 且允许加无台词镜补节奏"
 *   ⇒ 模型为了凑 100s 把每个动作拆成一镜 ⇒ 拆出 31 镜 / Σ141s。
 *   用户自己设计的测试方案是 6 镜 / 38s —— 差距的根源就是那个 100。
 *
 * 【口径】
 *   · 台词: 4.5 字/秒 (与拆解层 ceil(字数/4.5)+1 同一把尺子)
 *   · 画面: 描述文字 18 字/秒 (华语短剧运镜节奏经验值: 一段 18 字描述 ≈ 1 秒画面)
 *   · 场景地板: 每场至少 6s (进景/建立镜, 避免多场景集被算得过短)
 *   · 结果 clamp 到 [12, 100] —— 上限就是老默认值 ⇒ 长剧本行为【完全不变】(只调小, 不调大)
 */

/** 台词阅读速度 (字/秒) */
export const DIALOGUE_CHARS_PER_SEC = 4.5
/** 画面描述折算速度 (字/秒) */
export const VISUAL_CHARS_PER_SEC = 18
/** 每场最少的画面时长 (秒) */
export const SCENE_FLOOR_SECONDS = 6
/**
 * ★ [piweb] msg-20261222-010: 目标时长下限 = 【5 镜 × 单镜最小 4s】= 20s。
 *
 * 【为什么】(2026-12-22 新建剧集 ep48 step1 直接失败)
 *   step1 的 shot_plan 有【硬下限 5 个主体镜】（`prompt-templates/schemas.ts:54`），
 *   而单镜最小 4s（`SPEC_MIN_DURATION`）⇒ 任何成片【最少 20s】。
 *   原来的推导下限是 12s（空剧本/超短剧本会落到 12~18s）⇒ 目标 18s 时：
 *     · 模型给 5 镜 29s → 体检判"超 ×1.61" → 带反馈重出
 *     · 模型照反馈压缩 → 只剩 3~4 镜 → 撞「少于 5 镜」硬下限 → zod 失败
 *     · 3 次重试后整轮 400（用户看到的就是"分部拆解 step1 报错"）
 *   ⇒ 目标时长必须 ≥ 5×4=20s，否则两条硬约束互斥（死锁）。
 */
export const MIN_TARGET_SECONDS = 20

/** step1 shot_plan 的主体镜硬下限（与 prompt-templates/schemas.ts 的校验同源） */
export const MIN_SHOT_PLAN_COUNT = 5
/** 单镜最小时长（与 storyboard-split-spec.ts 的 SPEC_MIN_DURATION 同源） */
export const MIN_SHOT_SECONDS = 4
/** 老默认值 —— 默认上限 (短/中等剧本零回归: 只调小, 不调大) */
export const MAX_TARGET_SECONDS = 100
/**
 * ★ [piweb] msg-20261221-012: 台词装不下时的硬上限。
 *   实测 (ep47): 台词 233 字 ≈ 52s 的口播, 但目标被压到 33s ⇒ step2 反复判
 *   「台词装不进单镜上限」→ 局部重试两轮 (每轮一整包 LLM, 3 分钟级) ⇒ 用户体感"step2 很久"。
 *   ⇒ 目标时长【必须装得下台词】: 上限 = max(100, 台词秒数 × 1.15), 再夹到 180 封顶。
 */
export const ABSOLUTE_MAX_TARGET_SECONDS = 180

function clampInt(n: number, lo: number, hi: number): number {
  const v = Math.round(Number.isFinite(n) ? n : lo)
  return Math.min(hi, Math.max(lo, v))
}

/**
 * 纯函数: 给定字数算目标时长 (可离线断言)。
 */
export function estimateTargetDuration(opts: {
  /** 剧本【去空白】总字数 */
  scriptChars: number
  /** 其中台词字数 (去空白) */
  dialogueChars: number
  /** 场景数 (至少 1) */
  sceneCount?: number
}): { seconds: number; speechSeconds: number; visualSeconds: number; sceneFloorSeconds: number } {
  const scriptChars = Math.max(0, Number(opts.scriptChars) || 0)
  const dialogueChars = Math.max(0, Math.min(scriptChars, Number(opts.dialogueChars) || 0))
  const scenes = Math.max(1, Number(opts.sceneCount) || 1)
  const speechSeconds = dialogueChars / DIALOGUE_CHARS_PER_SEC
  const visualSeconds = Math.max(0, scriptChars - dialogueChars) / VISUAL_CHARS_PER_SEC
  const sceneFloorSeconds = scenes * SCENE_FLOOR_SECONDS
  // ★ [piweb] msg-20261221-012: 台词必须装得下 —— 上限随台词长度抬 (否则 step2 会反复局部重试)
  const speechFloorSeconds = speechSeconds * 1.15
  const hi = Math.min(ABSOLUTE_MAX_TARGET_SECONDS, Math.max(MAX_TARGET_SECONDS, Math.ceil(speechFloorSeconds)))
  const raw = Math.max(speechSeconds + visualSeconds, sceneFloorSeconds, speechFloorSeconds)
  return {
    seconds: clampInt(raw, MIN_TARGET_SECONDS, hi),
    speechSeconds,
    visualSeconds,
    sceneFloorSeconds,
  }
}

/**
 * 从剧本原文推导目标时长 (带台词拆分: 只算【真台词行】的字数, 机位提示不算 —— 见 msg-20261221-009)
 */
export function deriveTargetDurationFromScript(
  script: string,
  characterNames: string[] = [],
  sceneCount = 1,
): { seconds: number; scriptChars: number; dialogueChars: number; sceneCount: number } {
  const raw = String(script || '')
  const scriptChars = raw.replace(/\s/g, '').length
  // ★ [piweb] msg-20261221-012: 这里以前用 require() 懒加载 —— ESM 构建里 require 不存在,
  //   异常被 catch 吞掉 ⇒ dialogueChars 恒为 0 ⇒ 目标时长按"没有台词"算 (ep47 实测 33s, 应为 71s)。
  //   改成顶部静态 import (dialogue-provenance 不依赖本模块, 无循环依赖)。
  let dialogueChars = 0
  try {
    const lines = parseRealScriptDialogue(raw, characterNames || [])
    dialogueChars = lines.reduce((sum, l) => sum + String(l.text || '').replace(/\s/g, '').length, 0)
  } catch {
    dialogueChars = 0
  }
  const { seconds } = estimateTargetDuration({ scriptChars, dialogueChars, sceneCount })
  return { seconds, scriptChars, dialogueChars, sceneCount }
}

/**
 * ★ [piweb] msg-20261221-011: step1 产出的【时长/镜数体检】(纯函数, 可离线断言)。
 *
 * 判据 (与 step1 prompt 的 "对齐 targetDuration ±10%" 同一口径, 但给到 1.35 倍容忍):
 *   · 主体镜 Σ duration > target × 1.35 → 拆碎了 / 加戏了
 *   · 主体镜 Σ duration < target × 0.65 → 拆太粗 (会丢节拍)
 * ★ 超限只触发【一次带反馈重出】, 仍不合规照常落库 (不阻塞用户)。
 */
export function auditShotPlanDuration(
  shotPlan: Array<{ duration?: number | null; is_transition?: boolean | null }>,
  targetDuration: number,
): { ok: boolean; totalDuration: number; shotCount: number; ratio: number; hint?: string } {
  const plan = Array.isArray(shotPlan) ? shotPlan : []
  // 过渡镜 duration 恒 2s 且不计入 targetDuration 口径 (与 spec §9 一致)
  const body = plan.filter(s => !s?.is_transition)
  const totalDuration = body.reduce((sum, s) => sum + (Number(s?.duration) || 0), 0)
  const shotCount = body.length
  const target = Number(targetDuration) || 0
  const ratio = target > 0 ? totalDuration / target : 1
  if (ratio > 1.35) {
    return {
      ok: false, totalDuration, shotCount, ratio,
      hint: `主体镜 Σ duration = ${totalDuration}s 远超目标 ${target}s (×${ratio.toFixed(2)})；镜数 ${shotCount} 偏多。`
        + `请【合并同类镜头】: 同一动作 beat 拆成多镜的并回一镜 (每镜 4~12s), 删掉为凑时长凭空加的反应镜/空镜；`
        + `镜数必须由叙事节拍决定, 不许按 targetDuration 硬凑。改造后 Σ duration 应落在 ${Math.round(target * 0.9)}~${Math.round(target * 1.1)}s。`,
    }
  }
  if (ratio < 0.65) {
    return {
      ok: false, totalDuration, shotCount, ratio,
      hint: `主体镜 Σ duration = ${totalDuration}s 明显少于目标 ${target}s (×${ratio.toFixed(2)})；`
        + `节拍被压得太粗 → 请按动作 beat / 视角变化合理拆到每镜 4~12s, Σ duration 落在 ${Math.round(target * 0.9)}~${Math.round(target * 1.1)}s。`,
    }
  }
  return { ok: true, totalDuration, shotCount, ratio }
}
