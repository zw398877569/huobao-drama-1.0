/**
 * ★ msg-20261130-004: 批量生成首尾帧的【勾选范围】纯函数 (零 import → 可离线断言)
 *
 * 【为什么单独抽一个纯函数】
 *   批量生成首尾帧的调度是【按 scene 分链】的: 同 scene 内严格串行 (镜N首帧要拿镜N-1的尾帧
 *   做接力参考图), 不同 scene 并行。勾选范围只应该【收窄提交哪些帧】, 不能改动这套调度语义。
 *
 *   范围收窄会碰到一个坑: 勾选的镜在 scene 内可能【不是第一镜】→ 它的【上一镜】可能没被勾选
 *   → 上一镜的尾帧不存在 → 这个镜的接力图拿不到 → 必须【跳过并说明原因】(不许降级硬生成)。
 *   所以「链」始终按【全集】分 (prev 查找用全集的链), 只有【提交哪些帧】才受勾选范围约束。
 *
 * 【口径】(PM 2026-11-30 拍定, 不要自行改动)
 *   · missing  = 只补缺失的 (默认): 已有帧的镜不提交请求、不重复扣费
 *   · overwrite= 覆盖重生成: 已存在的帧也提交请求 (会覆盖重做)
 *   · 过渡镜只生成首帧 (尾帧 = 后一镜首帧, 视频层复用) —— 与现状一致
 */

// ★ msg-20261203-003: 依赖判定的原因文案 —— 写清是【同场景上一镜 (已跳过过渡镜)】的尾帧
import { relayTailDependencyReason } from './transition-tail-frame'

/** 帧类型 */
export type BatchShotFrameType = 'first_frame' | 'last_frame'

/** 生成模式 */
export type BatchShotMode = 'missing' | 'overwrite'

/** 一个待提交的帧任务 */
export interface BatchShotScopeTask {
  /** storyboard id */
  shotId: number
  /** 镜号 (展示用) */
  shotNumber: number
  frameType: BatchShotFrameType
}

/** 规划入参 (全部回调注入 → 纯函数, 不依赖 Vue / 不依赖后端) */
export interface BatchShotPlanInput {
  /** 本集【全部】镜 (顺序无所谓, 内部会按 scene + 镜号重排) */
  shots: any[]
  /** 勾选的镜 id; null / 空 → 全集 (与旧的全量按钮一致) */
  scopeIds?: number[] | null
  /** missing (默认) = 只补缺失的; overwrite = 覆盖重生成 */
  mode?: BatchShotMode
  /** 只跑这些任务 (key = `${shotId}:${frameType}`) —— 『重试失败的 N 张』用 */
  taskFilter?: Set<string> | null
  /** 该镜是否已经有这一帧 */
  hasFrame: (shot: any, frameType: BatchShotFrameType) => boolean
  /** 该镜是不是过渡镜 (过渡镜不生成尾帧) */
  isTransition: (shot: any) => boolean
}

/** 规划结果 */
export interface BatchShotPlan {
  /** 需要【提交生成请求】的任务 (顺序 = 链顺序 → 同 scene 内串行) */
  tasks: BatchShotScopeTask[]
  /** 参与本次调度的 scene 链 (链内按镜号升序, 且是【全集的链】→ prev 查找不受勾选影响) */
  chains: any[][]
  /** 增量模式下因【已有帧】被跳过的帧数 (不提交 / 不扣费) */
  skippedExisting: number
  /** 增量模式下因【已有帧】被跳过的镜 id (去重) */
  skippedExistingShotIds: number[]
  /** 本次范围里的镜 id (勾选 = 勾选的; 全量 = 全集) */
  scopeShotIds: number[]
  /** 本次范围里【过渡镜】的镜号 (提示: 只生成了首帧) */
  transitionShotNumbers: number[]
}

export function shotIdOf(sb: any): number {
  return Number(sb?.id ?? 0)
}
export function shotNumberOf(sb: any): number {
  return Number(sb?.storyboard_number ?? sb?.storyboardNumber ?? 0)
}
export function sceneKeyOf(sb: any): string {
  return String(sb?.scene_id ?? sb?.sceneId ?? 0)
}

/** 同 scene 内的镜头, 按 storyboard_number 升序 (每条链 = 一个 scene) */
export function buildBatchChains(shots: any[]): any[][] {
  const sorted = [...(shots || [])].sort((a, b) => shotNumberOf(a) - shotNumberOf(b))
  const byScene = new Map<string, any[]>()
  for (const sb of sorted) {
    const key = sceneKeyOf(sb)
    if (!byScene.has(key)) byScene.set(key, [])
    byScene.get(key)!.push(sb)
  }
  return [...byScene.values()]
}

/** 同 scene 内的上一镜 (跳过过渡镜, 与 findPrevShot 同语义) */
export function prevInChain(chain: any[], sb: any, isTransition: (s: any) => boolean): any | null {
  const idx = chain.findIndex(s => shotIdOf(s) === shotIdOf(sb))
  if (idx <= 0) return null
  for (let i = idx - 1; i >= 0; i--) {
    if (!isTransition(chain[i])) return chain[i]
  }
  return null
}

/**
 * 规划本次批量要提交哪些帧。
 * ★ 链按【全集】分 (prev 查找不受勾选影响) → 勾选范围只收窄【提交什么】, 不改调度语义。
 */
export function planBatchShotTasks(input: BatchShotPlanInput): BatchShotPlan {
  const {
    shots, scopeIds, mode = 'missing', taskFilter,
    hasFrame, isTransition,
  } = input

  const scopeSet = scopeIds && scopeIds.length ? new Set(scopeIds.map(Number)) : null
  const allChains = buildBatchChains(shots || [])
  // 勾选模式下: 剔掉【一个勾选镜都没有】的链 (不占并发槽, 也不该跑)
  const chains = scopeSet
    ? allChains.filter(c => c.some(sb => scopeSet.has(shotIdOf(sb))))
    : allChains

  const tasks: BatchShotScopeTask[] = []
  const skippedExistingShotIds = new Set<number>()
  const scopeShotIds: number[] = []
  const transitionShotNumbers: number[] = []
  let skippedExisting = 0

  for (const chain of chains) {
    for (const sb of chain) {
      const sid = shotIdOf(sb)
      if (scopeSet && !scopeSet.has(sid)) continue
      if (!scopeShotIds.includes(sid)) scopeShotIds.push(sid)
      const isTrans = !!isTransition(sb)
      if (isTrans && !transitionShotNumbers.includes(shotNumberOf(sb))) {
        transitionShotNumbers.push(shotNumberOf(sb))
      }

      // 首帧 (所有镜都要)
      const k1 = `${sid}:first_frame`
      if (!taskFilter || taskFilter.has(k1)) {
        if (mode === 'missing' && hasFrame(sb, 'first_frame')) {
          skippedExisting++
          skippedExistingShotIds.add(sid)
        } else {
          tasks.push({ shotId: sid, shotNumber: shotNumberOf(sb), frameType: 'first_frame' })
        }
      }

      // 尾帧 (过渡镜不生成尾帧 —— 它的尾帧 = 后一镜首帧)
      if (!isTrans) {
        const k2 = `${sid}:last_frame`
        if (!taskFilter || taskFilter.has(k2)) {
          if (mode === 'missing' && hasFrame(sb, 'last_frame')) {
            skippedExisting++
            skippedExistingShotIds.add(sid)
          } else {
            tasks.push({ shotId: sid, shotNumber: shotNumberOf(sb), frameType: 'last_frame' })
          }
        }
      }
    }
  }

  return {
    tasks,
    chains,
    skippedExisting,
    skippedExistingShotIds: [...skippedExistingShotIds],
    scopeShotIds,
    transitionShotNumbers,
  }
}

/**
 * ★ qa-20261130-003: 估算本轮【实际会提交】多少张生成请求 (把接力依赖算进去)。
 *
 * 【为什么需要】
 *   全量『批量生成首尾帧』是【花钱入口】→ 点击后要先弹确认框, 框里写清『这轮要提交多少张』。
 *   那个数字必须与实际提交的请求数一致 → 不能只报『任务表长度』(任务表里含运行时才会因
 *   接力依赖没就绪而跳过的帧) → 这里按运行时同一套依赖规则先算一遍。
 *
 * 【运行时依赖规则】(见 composable 的 batchDependencyCheck)
 *   ① 尾帧 → 本镜的首帧必须已就绪
 *   ② 任何帧 → 同 scene 内上一镜 (跳过过渡镜) 的尾帧必须已就绪
 *   ★ 前提: 本轮计划内、且会成功的帧 → 跑完就有了 (所以 prev 的尾帧算『会就绪』)。
 */
export interface BatchShotSubmitEstimate {
  /** 会提交生成请求的帧数 */
  submit: number
  /** 因接力依赖没就绪、不会提交的帧数 */
  depSkipped: number
  /** 计划内的任务总数 (= submit + depSkipped) */
  planned: number
}

export function estimateBatchShotSubmissions(input: BatchShotPlanInput): BatchShotSubmitEstimate {
  const { scopeIds, hasFrame, isTransition } = input
  const plan = planBatchShotTasks(input)
  const plannedKeys = new Set(plan.tasks.map(t => `${t.shotId}:${t.frameType}`))
  const scopeSet = scopeIds && scopeIds.length ? new Set(scopeIds.map(Number)) : null

  // 跑完之后会存在的帧 = 已有的 + 本轮计划生成的
  const willHave = new Set<string>()
  for (const chain of plan.chains) {
    for (const sb of chain) {
      const sid = shotIdOf(sb)
      if (hasFrame(sb, 'first_frame')) willHave.add(`${sid}:first_frame`)
      if (hasFrame(sb, 'last_frame')) willHave.add(`${sid}:last_frame`)
    }
  }
  for (const key of plannedKeys) willHave.add(key)

  let submit = 0
  let depSkipped = 0
  for (const chain of plan.chains) {
    for (const sb of chain) {
      const sid = shotIdOf(sb)
      if (scopeSet && !scopeSet.has(sid)) continue
      const prev = prevInChain(chain, sb, isTransition)
      const prevOk = !prev || willHave.has(`${shotIdOf(prev)}:last_frame`)
      if (plannedKeys.has(`${sid}:first_frame`)) {
        if (prevOk) submit++; else depSkipped++
      }
      if (plannedKeys.has(`${sid}:last_frame`)) {
        const ownOk = willHave.has(`${sid}:first_frame`)
        if (ownOk && prevOk) submit++; else depSkipped++
      }
    }
  }
  return { submit, depSkipped, planned: plan.tasks.length }
}

/**
 * 依赖链检查 (纯函数)。
 *   ① 尾帧任务: 本镜自己的首帧必须已就绪
 *   ② 同 scene 内上一镜 (跳过过渡镜) 的尾帧必须已就绪 (scene 边界 → prev 为 null → 不等)
 * ★ 依赖没就绪 → 【不提交】(不许降级成『不传接力图硬生成』)
 */
export function checkBatchShotDependency(args: {
  frameType: BatchShotFrameType
  /** 本镜首帧是否已就绪 */
  hasOwnFirstFrame: boolean
  /** 同 scene 内上一镜的镜号 (null = scene 边界 / 链首) */
  prevShotNumber: number | null
  /** 上一镜尾帧是否已就绪 */
  hasPrevLastFrame: boolean
}): { ok: boolean; reason?: string } {
  const { frameType, hasOwnFirstFrame, prevShotNumber, hasPrevLastFrame } = args
  if (frameType === 'last_frame' && !hasOwnFirstFrame) {
    return { ok: false, reason: '本镜首帧未就绪' }
  }
  if (prevShotNumber !== null && !hasPrevLastFrame) {
    return { ok: false, reason: relayTailDependencyReason(prevShotNumber) }
  }
  return { ok: true }
}
