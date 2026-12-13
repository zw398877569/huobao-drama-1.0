/**
 * 分镜粒度常量 — Phase 2 (msg-20260920-003)
 *
 * 把时长决策所有硬编码值集中到一处, 不混入业务逻辑.
 * 上游: agents/index.ts planner prompt (软引导) + agents/tools/storyboard-tools.ts (硬约束)
 *
 * 设计原则:
 *   - 越近的镜头反而越短 (情绪密度高, 短才打)
 *   - 密度是系数 (scale) 不是区间 (range), 跟 baseline 相乘
 *   - dialogueFloor 防 8 字塞 11.7s 这种空转
 *   - 运镜速度也是系数 (运镜快=信息密度高=时长短)
 */

// ── 景别 baseline 表 ────────────────────────────────────────
// 7 档常用景别, 跟 agents/index.ts planner prompt P2 措辞同步
// 超出表的 shotType (例如 "鸟瞰") → getBaselineFor() 用 MS fallback
export const SHOT_TYPE_BASELINE: Record<string, { min: number; max: number }> = {
  ECU_大特写: { min: 2, max: 3 },
  CU_特写:    { min: 3, max: 4 },
  MS_近景:    { min: 4, max: 5 },
  MLS_中景:   { min: 5, max: 6 },
  MLS_中全景: { min: 6, max: 8 },
  WS_全景:    { min: 7, max: 9 },
  WS_远景:    { min: 8, max: 10 },
}

// fallback: shotType 不在表里 (例如 "鸟瞰"/"主观"/"空镜") → 用 MS 4-5s
export const FALLBACK_BASELINE = SHOT_TYPE_BASELINE.MS_近景

/**
 * ★ msg-20261213-008 (AC4): 景别 → baseline 键的【归一】。
 *
 * 【为什么必须有】(实测)
 *   SHOT_TYPE_BASELINE 的键是 'WS_全景' / 'CU_特写' 这种【英文码_中文】复合键,
 *   但生产库里 storyboards.shot_type 存的是【纯中文】('全景' / '特写' / '中景' …) ——
 *   planner 的 step1/step2 枚举也是纯中文 ⇒ getBaselineFor('全景') 一直【查不到】,
 *   全部落到 FALLBACK_BASELINE (MS_近景 4-5s) ⇒
 *   ★ 五因子算出来的时长【与设计值系统性偏离】: '全景+固定+low' 本该 7×1.2=8.4s,
 *     实际按 4×1.2=4.8s 算 —— 整集镜长集体偏短。
 *
 * 【口径】
 *   ① 先按原键精确查 (键是复合键时照旧);
 *   ② 再按【中文部分】查 ('全景' → 'WS_全景');
 *   ③ 再按【英文码】查 ('WS' → 'WS_全景' / 'WS_远景', 取 min 较小者);
 *   ④ 都查不到 ⇒ FALLBACK_BASELINE (与改动前一致: 归不到就不猜)。
 */
export function normalizeShotTypeBaselineKey(shotType: string): string | null {
  const raw = String(shotType || '').trim()
  if (!raw) return null
  if (SHOT_TYPE_BASELINE[raw]) return raw
  // ② 中文部分: 'WS_全景' 的中文部分 = '全景'
  const zh = raw.includes('_') ? raw.split('_').slice(1).join('_') : raw
  for (const key of Object.keys(SHOT_TYPE_BASELINE)) {
    if (key.endsWith('_' + zh)) return key
  }
  // ③ 英文码: 'WS' → 'WS_全景' (取 min 较小者 ⇒ 更保守)
  const en = raw.toUpperCase()
  const candidates = Object.keys(SHOT_TYPE_BASELINE).filter((k) => k.split('_')[0] === en)
  if (candidates.length) {
    candidates.sort((a, b) => SHOT_TYPE_BASELINE[a].min - SHOT_TYPE_BASELINE[b].min)
    return candidates[0]
  }
  return null
}

export function getBaselineFor(shotType: string): { min: number; max: number } {
  const key = normalizeShotTypeBaselineKey(shotType)
  return (key ? SHOT_TYPE_BASELINE[key] : null) || FALLBACK_BASELINE
}

// ── 密度系数 (scale, 不是 range) ─────────────────────────────
// 跟 agents/director-intent-templates.ts 8 套模板的 durationCoefficient 字段同步
// low=1.2 (铺垫/余韵/悬念, 给时长) / high=0.6 (反转/高潮/情感爆发, 压缩)
export const DENSITY_SCALE: Record<'low' | 'medium' | 'high', number> = {
  low: 1.2,
  medium: 1.0,
  high: 0.6,
}

export const FALLBACK_DENSITY_SCALE = DENSITY_SCALE.medium

export function getDensityScale(density: string | undefined): number {
  if (density === 'low' || density === 'medium' || density === 'high') {
    return DENSITY_SCALE[density]
  }
  return FALLBACK_DENSITY_SCALE
}

// ── 运镜速度系数 (O1 修复: UI 摆设 → 第 4 因子) ──────────────
// 跟 agents/index.ts planner prompt factor-4 同步
export const MOVE_SCALE: Record<string, number> = {
  快速: 0.7,
  固定: 1.0,
  缓慢: 1.3,
}

export const FALLBACK_MOVE_SCALE = MOVE_SCALE.固定

/**
 * ★ msg-20261213-008 (AC4): 运镜 → 速度系数的【归一】。
 *
 * 【为什么必须有】(实测)
 *   MOVE_SCALE 的键是 '快速' / '固定' / '缓慢' 三个【纯速度词】,
 *   但生产库 storyboards.movement 存的是【运镜+速度的复合值】('缓慢推镜' / '快速推进' …) ——
 *   getMoveScale('缓慢推镜') 查不到 ⇒ 落 fallback(1.0) ⇒
 *   ★ 慢运镜镜头的时长【系统性偏短】(缓慢本该 ×1.3)。
 *
 * 【口径】
 *   ① 先按原值精确查 ('固定' / '缓慢' / '快速');
 *   ② 再按【速度前缀】查 ('缓慢推镜' → '缓慢' ×1.3);
 *   ③ 查不到 ⇒ FALLBACK_MOVE_SCALE (与改动前一致: 归不到就不猜)。
 */
export function normalizeMoveScaleKey(movement: string | undefined): string | null {
  const raw = String(movement || '').trim()
  if (!raw) return null
  if (MOVE_SCALE[raw]) return raw
  for (const key of Object.keys(MOVE_SCALE)) {
    if (raw.startsWith(key)) return key
  }
  return null
}

export function getMoveScale(movement: string | undefined): number {
  const key = normalizeMoveScaleKey(movement)
  return (key ? MOVE_SCALE[key] : null) ?? FALLBACK_MOVE_SCALE
}

// ── 对白下限 (中文 4.5 字/秒 常识) ──────────────────────────
export const CHINESE_SPEECH_RATE = 4.5  // 字/秒
export const DIALOGUE_FLOOR_BASE = 1    // floor 公式里的 +1 余量

export function computeDialogueFloor(dialogueChars: number): number {
  if (!dialogueChars || dialogueChars <= 0) return 0
  return Math.ceil(dialogueChars / CHINESE_SPEECH_RATE) + DIALOGUE_FLOOR_BASE
}

// ── 台词 floor 的【有效口径】(★ Sprint 47 T5, PM msg-20261115-188) ──
//   台词 floor = ceil(字数 / 4.5) + 1, 但它同时受平台 VIDEO_MAX_DURATION=15 约束:
//   ★ 64 字算出 floor=16 → 平台最高 15s → 有效 floor 取 15 (否则"floor 硬下界"永远满足不了)。
//   ★ 这是【唯一一份】台词 floor 口径 —— 收敛下界 (T5) 与拆解校验 (T9) 都读它, 不许两处各写一套。
export function computeEffectiveDialogueFloor(dialogueChars: number): number {
  return Math.min(computeDialogueFloor(dialogueChars), VIDEO_MAX_DURATION)
}

/**
 * ★ Sprint 48 单 198 (PM msg-20261116-198): 台词 floor 的【确定性修复】——
 *   floor 是公式算出来的 (ceil(字数/4.5)+1), 不该让 LLM 再来一遍 (它算不准: 实测它把 38 字排成 8s)。
 *   - duration 装不下、且 raw floor ≤ 单镜上限 → 直接把 duration 调长到 floor (代码改, 不重试, 不打断流程)
 *   - raw floor > 单镜上限 → 单镜物理上装不下 → 只能让 LLM 重新分配 (标 impossible)
 */
export interface DialogueFloorFix {
  index: number
  shotNumber?: number
  /** 台词有效字数 */
  chars: number
  /** 原 duration */
  duration: number
  /** 需要的最少秒数 (未截断的 raw floor) */
  floor: number
  /** 单镜上限也装不下 (raw floor > VIDEO_MAX) */
  impossible: boolean
}

export function fixDialogueFloorDurations(shots: Array<{
  dialogue?: string | null
  duration?: number | null
  shot_number?: number | null
}>): DialogueFloorFix[] {
  const fixes: DialogueFloorFix[] = []
  shots.forEach((sp, index) => {
    const chars = countDialogueChars(sp.dialogue)
    if (chars <= 0) return
    const floor = computeDialogueFloor(chars)
    const duration = Number(sp.duration ?? 0)
    if (duration >= floor) return
    const impossible = floor > VIDEO_MAX_DURATION
    // ★ 装得下 (floor ≤ 15s) → 就地调长; 装不下 → 不动 (让 LLM 重新分配台词)
    if (!impossible) sp.duration = floor
    fixes.push({ index, shotNumber: sp.shot_number ?? undefined, chars, duration, floor, impossible })
  })
  return fixes
}

/** 台词有效字数 (去空白) —— 与 computeShotDuration 里的口径一致 */
export function countDialogueChars(dialogue?: string | null): number {
  return (dialogue || '').replace(/\s/g, '').length
}

// ── 短对白压缩规则 (P3) ────────────────────────────────────
export const SHORT_DIALOGUE_THRESHOLD = 10  // 字
export const SHORT_DIALOGUE_MAX = 8          // 秒

// ── 配音实测回写镜长 (★ Sprint 47 T6, PM msg-20261115-188) ──
//   台词 floor (T5) 是按【字数估】的, 真实合成出来的音频可能更长 (语速/停顿/语气词)
//   → 镜长没跟上, 合成阶段音频就被裁到画面时长 → 台词念到一半没了。
//   配音完成后用 ffprobe 实测的音频长度回写镜长 (只涨不跌 + 幂等)。
export const TTS_DURATION_MARGIN_SEC = 0.5   // 留白: 盖住语速微调 (T1/T2) 与视频实际时长的小偏差

export function computeWrittenBackDuration(
  currentDuration: number,
  audioSec: number,
  margin: number = TTS_DURATION_MARGIN_SEC,
): number {
  if (!(audioSec > 0)) return currentDuration
  return Math.max(currentDuration, Math.ceil(audioSec + margin))
}

/**
 * ★ Sprint 47 T9 (PM msg-20261115-188): 拆解阶段的【台词装不下】校验。
 *   ★ 口径与 T5 的收敛硬下界【完全一致】(同一个 computeEffectiveDialogueFloor) —— 不两处各写一套。
 *   用途: 拆解产出时就把装不下的镜挑出来 (报错让拆解重试), 别等后面被压坏。
 */
export interface DialogueFloorViolation {
  index: number
  shotNumber?: number
  /** 该镜算出来的时长 (秒) */
  duration: number
  /** 该镜的台词 floor (秒) */
  floor: number
  /** 台词有效字数 */
  chars: number
}

export function checkDialogueFloor(shots: Array<{
  dialogue?: string | null
  duration?: number | null
  shot_number?: number | null
}>): DialogueFloorViolation[] {
  const violations: DialogueFloorViolation[] = []
  shots.forEach((sp, index) => {
    const chars = countDialogueChars(sp.dialogue)
    if (chars <= 0) return
    const floor = computeEffectiveDialogueFloor(chars)
    const duration = Number(sp.duration ?? 0)
    if (duration < floor) {
      violations.push({ index, shotNumber: sp.shot_number ?? undefined, duration, floor, chars })
    }
  })
  return violations
}

/** 校验失败的提示 (给 LLM retry 用, 也是给用户看的) */
export function formatDialogueFloorViolations(violations: DialogueFloorViolation[]): string {
  return violations.slice(0, 5).map((v) =>
    `镜#${v.shotNumber ?? v.index + 1}: 台词 ${v.chars} 字, 镜长 ${v.duration}s 装不下 (至少要 ${v.floor}s)`,
  ).join('; ') + (violations.length > 5 ? ` …共 ${violations.length} 处` : '')
}

/**
 * ★ Sprint 47 T6 (PM msg-20261115-188): 合成阶段的【音频裁切目标长度】。
 *   以前只按 videoDuration (视频实测时长) 裁 → 音频比画面长时【台词念到一半没了】。
 *   现在取三者最大: 视频实测时长 / TTS 实测音频时长 / 回写后的镜长 → 音频只补静音, 不裁。
 */
export function computeComposeAudioTarget(
  videoDuration: number,
  ttsAudioDuration: number,
  shotDuration: number,
): number {
  return Math.max(videoDuration || 0, ttsAudioDuration || 0, shotDuration || 0)
}

// ── 视频 API 硬约束 ─────────────────────────────────────────
/**
 * ★ msg-20261213-010: 时长取整口径 —— 【向上取整到 3 秒的整数倍】。
 *
 * 【为什么】(PM 单 msg-20261213-010)
 *   H3 的时间轴分段是【每段 3 秒】(<n>0-3s</n><n>3-6s</n>…) ⇒ 若 duration 不是 3 的倍数,
 *   末段就不满 3 秒 (实测 ep41 镜13 = 8s ⇒ 2.67 段) ⇒ 时长与分段轴对不齐。
 *   ⇒ 统一取整到 3 的倍数 ⇒ duration ÷ 3 = 整数 ⇒ 末段不留半截。
 *
 * 【注意】VIDEO_MIN_DURATION=4 是【H3 平台硬约束下限】(不是 3) ⇒ 取整必须在 clamp【之后】做:
 *   4 → 6 (≥平台下限 ✓ 且是 3 的倍数); 上限 15 本身是 3 的倍数 ✓。
 *
 * @param seconds 时长 (秒)
 * @param segmentSec 分段粒度 (默认 3 = H3 时间轴段长)
 */
export function roundUpToSegment(seconds: number, segmentSec: number = 3): number {
  const v = Number(seconds || 0)
  if (!Number.isFinite(v) || v <= 0) return 0
  const seg = Math.max(1, Math.round(segmentSec))
  return Math.ceil(v / seg) * seg
}

export const VIDEO_MIN_DURATION = 4  // H3 模型硬约束下限
export const VIDEO_MAX_DURATION = 15 // H3 模型硬约束上限

// ── 钩子空间 (O3) ───────────────────────────────────────────
export const HOOK_OPENING_MIN = 3       // 开场镜 idx=0 最小时长
export const HOOK_CLOSING_MIN = 8       // 结尾镜最小时长
export const HOOK_CLIFFHANGER_MIN = 10  // 结尾镜且 cliffhanger 时最小时长
// 戏剧目的标签里命中这些字符串算 cliffhanger (由 scene-classifier 复用)
// 但现在 scene-classifier 还是 Phase 3 的事, 这里只放常量
export const CLIFFHANGER_TAGS = ['悬念'] as const

// ── 场景切换过渡开销 (O2) ────────────────────────────────────
export const SCENE_TRANSITION_BONUS = 0.5  // isFirstInScene 镜头 +0.5s

// ── Σ 收敛 (Phase 2 C, 默认参数) ─────────────────────────────
export const DEFAULT_EPISODE_TARGET_SECONDS = 100  // AI 漫剧主流时长 (B3 调研 240 样本 P50=100s)
export const EPISODE_TARGET_TOLERANCE = 1.1       // Σ 允许超过 target × 1.1 才缩放

// ── Climax 系数 (Step 3.G, 2026-09-22) ────────────────────────
//   scene-classifier (lib/scene-classifier.ts) 标记 climax 时, computeShotDuration 应用此系数
//   让高潮镜头有更长落点时间. 不破坏 intent-template 的快慢节奏设计意图,
//   不突破 H3 VIDEO_MAX=15 硬约束, Σ 收敛时高潮镜头相对延长比例 1.3:1 仍保留.
//   1.3x 示例: 反转(0.6x)×CU(3s)=1.8s×1.3=2.34s→3s; 高潮(0.6x)×MS(4s)=2.4s×1.3=3.12s→3s;
//   高潮(0.6x)×WS(7s)=4.2s×1.3=5.46s→5s; 仍受 [VIDEO_MIN, VIDEO_MAX] + 短对白压缩 安全网约束.
export const CLIMAX_BONUS_COEFFICIENT = 1.3
