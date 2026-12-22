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
 * ★ [piweb] msg-20261222-010: 目标时长下限 = 25s（物理下界 5×4=20s 之上留 25% 余量，避免与"对齐"要求死锁）。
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
export const MIN_TARGET_SECONDS = 25

/** step1 shot_plan 的主体镜硬下限（与 prompt-templates/schemas.ts 的校验同源） */
export const MIN_SHOT_PLAN_COUNT = 5
/** 单镜最小时长（与 storyboard-split-spec.ts 的 SPEC_MIN_DURATION 同源） */
export const MIN_SHOT_SECONDS = 4
/** 单镜最大时长（H3 平台硬上限） */
export const MAX_SHOT_SECONDS = 15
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
 * ★ [piweb] msg-20261221-011 起 / msg-20261222-011（组A）重写: step1 产出的【体检】。
 *
 * 【口径变更（PM 复核定稿）】
 *   · 公式估的 target **不再当硬指标** —— 它只是"兜底/展示"；
 *   · 体检只判【结构】: 主体镜数 / 单镜时长区间 / 台词装不装得下；
 *   · 只有当 target 来自**用户手填**（episode-setting）时，才额外用 ±20% 做一次"明显偏离"检查；
 *   · ★ 删掉了旧 hint 里的 "Σ 应落在 target×0.9~1.1"（那句话会把模型继续往 target 上逼，
 *     与 prompt 里"targetDuration 只是上限参考"自相矛盾 —— 实测 ep48 因此压到 3~4 镜撞 zod 下限 400）。
 *
 * 【为什么不再按比例判】(实测 2026-12-22)
 *   ep47 target=38(手填) → 模型 38（ratio 1.00）；ep48 target=18(公式) → 模型 29（ratio 1.61）。
 *   模型一直在朝 target 对齐，问题在 target 本身离自然长度太远 ⇒ 拿它当硬指标只会逼出碎镜/截台词。
 */
export function auditShotPlanDuration(
  shotPlan: Array<{ duration?: number | null; is_transition?: boolean | null; dialogue?: string | null }>,
  targetDuration: number,
  opts: {
    /** target 的来源：用户手填（才做 ±20% 偏离检查）/ 公式推导（只做结构判据） */
    targetSource?: 'episode-setting' | 'derived-from-script'
    /** 本集台词字数（去空白）—— 用来判"主体镜 Σ 装不装得下台词" */
    dialogueChars?: number
  } = {},
): { ok: boolean; totalDuration: number; shotCount: number; ratio: number; hint?: string } {
  const plan = Array.isArray(shotPlan) ? shotPlan : []
  // 过渡镜 duration 恒 2s 且不计入 targetDuration 口径 (与 spec §9 一致)
  const body = plan.filter(s => !s?.is_transition)
  const totalDuration = body.reduce((sum, s) => sum + (Number(s?.duration) || 0), 0)
  const shotCount = body.length
  const target = Number(targetDuration) || 0
  const ratio = target > 0 ? totalDuration / target : 1

  // ① 结构: 主体镜数下限（与 prompt-templates/schemas.ts 的 zod 同源）
  if (shotCount > 0 && shotCount < MIN_SHOT_PLAN_COUNT) {
    return {
      ok: false, totalDuration, shotCount, ratio,
      hint: `主体镜只有 ${shotCount} 个（下限 ${MIN_SHOT_PLAN_COUNT}）。请按叙事节拍补足镜头：`
        + `每个"动作 beat / 视角变化 / 说话人切换"都该是一镜，不要为了压时长把多拍合并（合并会丢过程与因果）。`,
    }
  }

  // ② 结构: 单镜时长区间（超界由代码 clamp，但体检要让它自己改对）
  const bad = body
    .map((s, i) => ({ i, d: Number(s?.duration) || 0 }))
    .filter(x => x.d > 0 && (x.d < MIN_SHOT_SECONDS || x.d > MAX_SHOT_SECONDS))
  if (bad.length) {
    return {
      ok: false, totalDuration, shotCount, ratio,
      hint: `有 ${bad.length} 个镜头的 duration 超出 ${MIN_SHOT_SECONDS}~${MAX_SHOT_SECONDS}s：`
        + bad.slice(0, 5).map(x => `#${x.i + 1}=${x.d}s`).join('、')
        + `。请按"一镜一个动作 beat"重排时长（过短的并拍、过长的拆拍）。`,
    }
  }

  // ③ 结构: 台词装不装得下（Σ 至少放得下口播时间）
  const dialogueChars = Math.max(0, Number(opts.dialogueChars) || 0)
  if (dialogueChars > 0) {
    const needSeconds = dialogueChars / 4.5
    if (totalDuration + 0.5 < needSeconds) {
      return {
        ok: false, totalDuration, shotCount, ratio,
        hint: `台词约需 ${Math.ceil(needSeconds)}s 口播，但主体镜 Σ 只有 ${totalDuration}s ⇒ 台词装不下。`
          + `请加长相关镜头或按"一镜一句"拆镜（台词原文必须逐字保留，不许压缩）。`,
      }
    }
  }

  // ④ 仅当 target 来自用户手填：允许 ±20%，超出才提示"与设定值偏离"（仍不许砍台词）
  if (opts.targetSource === 'episode-setting' && target > 0) {
    if (ratio > 1.2 || ratio < 0.8) {
      return {
        ok: false, totalDuration, shotCount, ratio,
        hint: `主体镜 Σ duration = ${totalDuration}s，与你设定的目标 ${target}s 偏离 ${Math.round((ratio - 1) * 100)}%（允许 ±20%）。`
          + `请微调镜头数或单镜时长向目标靠拢；★ 但台词装不下时以台词为准（宁可超一点，不许砍台词）。`,
      }
    }
  }

  return { ok: true, totalDuration, shotCount, ratio }
}
