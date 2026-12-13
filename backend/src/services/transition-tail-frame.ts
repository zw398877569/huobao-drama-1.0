/**
 * ★ msg-20261203-003 (PM 派单 2026-12-03): 过渡镜的【尾帧】桥接 —— 后端批量/定时视频路径用。
 *
 * 事实 (ep31 生产库 25 镜实测): 过渡镜的 last_frame_image 从不被单独生成、也不被单独存储
 *   → 它的【尾帧】= 同一 episode 内【后一镜的首帧】(同一张图) → 视频生成时桥接复用 → 接缝 100% 连续。
 *
 * ★ 为什么后端也要做: 前端【单镜生成视频】早就解析对了 (尾帧＝后一镜首帧), 但
 *   【定时计划 / 批量视频】这条后端路径是直接读 storyboards 行 → 过渡镜只有首帧 → 走单图模式
 *   → 模型自己脑补尾帧 → 接缝硬切。本模块让后端这条路径与前端一致。
 *
 * ★ 纯函数 (零 I/O) → 可离线断言 (scripts/assert/assert-transition-tail-frame.ts)。
 *
 * 判定口径与 utils/transition-shot.ts 一致 (is_transition / isTransition 两种字段名都兼容)。
 */

import { decideStaticShot, type StaticShotDecision } from '../utils/static-shot-policy.js'

/** 参与桥接计算的一镜 (只用到这几个字段) */
export interface TransitionTailShot {
  id: number
  storyboardNumber?: number | null
  /** drizzle 行上是 isTransition; step1 plan 上是 is_transition; 直接读 sqlite 时是 integer 0/1 → 都认 */
  isTransition?: boolean | number | null
  is_transition?: boolean | number | null
  firstFrameImage?: string | null
  lastFrameImage?: string | null
  duration?: number | null
  /** ★ msg-20261213-009 (AC2): 静镜判据要用的字段 —— 【全部现成, 不新增字段】。
   *   ★ 缺了 (undefined) ⇒ 判不了 ⇒ 一律按【非静镜】处理 (保持改动前的行为, 零回归)。
   */
  movement?: string | null
  dialogue?: string | null
  characterIds?: number[] | null
  result?: string | null
  action?: string | null
  description?: string | null
}

/** 未桥接的原因 (AC7: 日志/结果里要能看出『未桥接 + 缺哪一镜』) */
export type TransitionTailMissingReason =
  | 'not-transition'          // 不是过渡镜 (桥接不适用)
  | 'no-next-shot'           // 过渡镜, 但同一 episode 内没有后一镜
  | 'next-first-frame-missing' // 过渡镜, 有后一镜, 但后一镜的首帧还没生成

export interface TransitionTailResolution {
  /** 本镜是不是过渡镜 */
  isTransition: boolean
  /** 后一镜的镜号 (null = 没有后一镜) */
  nextShotNumber: number | null
  /** 桥接到的尾帧 URL (null = 没桥接上) */
  tailUrl: string | null
  /** 是否成功桥接 */
  bridged: boolean
  /** 没桥接上的原因 */
  missingReason: TransitionTailMissingReason | null
  /** 缺的是哪一镜的镜号 (null = 不是缺某一镜的首帧) */
  missingShotNumber: number | null
}

/**
 * 该镜是不是过渡镜。
 *   · DB 行 (drizzle) → isTransition 是 boolean
 *   · step1 plan      → is_transition 是 boolean
 *   · ★ 直接读 sqlite → is_transition 是 integer 0/1 (drizzle 的 mode:'boolean' 才会转)
 *     → 所以这里三种形态都认 (1 = true), 免得绕过 drizzle 读库时把过渡镜当成普通镜。
 */
export function isTransitionTailShot(shot: TransitionTailShot | null | undefined): boolean {
  if (!shot) return false
  return shot.isTransition === true || shot.is_transition === true
    || shot.isTransition === 1 || shot.is_transition === 1
}

function numberOf(shot: TransitionTailShot | null | undefined): number {
  return Number(shot?.storyboardNumber ?? 0)
}

/**
 * 过渡镜的尾帧解析: 尾帧 = 同一 episode 内【后一镜】的首帧。
 *
 * ★ 后一镜的判定与前端 findNextShot 同口径: 镜号 = 本镜镜号 + 1 (数字相邻那一镜)。
 *   → 两条路径算出来的尾帧 URL 必然一致 (AC6 的对拍要求)。
 *
 * @param shots   同一 episode 的镜 (至少包含本镜; 传全量则自己找后一镜)
 * @param shotId  本镜 id
 */
export function resolveTransitionTailFrame(
  shots: TransitionTailShot[] | null | undefined,
  shotId: number,
): TransitionTailResolution {
  const list = shots || []
  const shot = list.find(s => s?.id === shotId) || null
  const isTransition = isTransitionTailShot(shot)
  if (!isTransition) {
    return {
      isTransition: false,
      nextShotNumber: null,
      tailUrl: null,
      bridged: false,
      missingReason: 'not-transition',
      missingShotNumber: null,
    }
  }
  const myNum = numberOf(shot)
  const next = list.find(s => s && s.id !== shotId && numberOf(s) === myNum + 1) || null
  if (!next) {
    return {
      isTransition: true,
      nextShotNumber: null,
      tailUrl: null,
      bridged: false,
      missingReason: 'no-next-shot',
      missingShotNumber: null,
    }
  }
  const nextNum = numberOf(next)
  const tail = next.firstFrameImage || null
  if (!tail) {
    return {
      isTransition: true,
      nextShotNumber: nextNum,
      tailUrl: null,
      bridged: false,
      missingReason: 'next-first-frame-missing',
      missingShotNumber: nextNum,
    }
  }
  return {
    isTransition: true,
    nextShotNumber: nextNum,
    tailUrl: tail,
    bridged: true,
    missingReason: null,
    missingShotNumber: null,
  }
}

/** 后端视频请求的参考图决策结果 */
export interface ShotVideoFrameDecision {
  referenceMode: 'first_last' | 'single' | 'none'
  firstFrameUrl?: string
  lastFrameUrl?: string
  imageUrl?: string
  /** 这次是不是靠【过渡镜尾帧桥接】走成双图模式 */
  bridged: boolean
  /** 没桥接上时的说明 (缺哪一镜) —— 与前端那条未桥接提示同口径 */
  bridgeNote?: string
  /** ★ msg-20261213-009 (AC1): 本镜被判成了【静镜】⇒ 走单图模式 (只给首帧), 不走首尾帧驱动 */
  staticShot?: boolean
  /** ★ msg-20261213-009 (AC2): 静镜判定的可查依据 (三条判据 + 命中的动作线索) */
  staticDecision?: StaticShotDecision
}

/** 未桥接时的说明文案 (与前端 useVideoGeneration 的那条同口径) */
export function transitionTailBridgeNote(resolution: TransitionTailResolution): string {
  if (resolution.bridged) return ''
  if (resolution.missingReason === 'no-next-shot') {
    return '本镜未桥接: 本镜是过渡镜但没有后一镜可接, 无法保证接缝连续。'
  }
  const n = resolution.missingShotNumber
  return `本镜未桥接: 缺后一镜#${n}的首帧 (本镜的尾帧), 接缝会是硬切。建议先生成后一镜#${n}的首帧, 再重新生成本镜即可无缝。`
}

/**
 * 一镜的视频请求用哪些参考图 (★ 非过渡镜的判定与改动前逐字一致)。
 *
 * 过渡镜:
 *   · 桥接上 (后一镜首帧存在) → 双图模式 (first_last), 尾帧 = 后一镜首帧 URL
 *   · 没桥接上                → 保持单图模式 (不许硬造一张尾帧), 并给出未桥接说明
 */
export function decideShotVideoFrames(
  shot: TransitionTailShot | null | undefined,
  shots: TransitionTailShot[] | null | undefined,
): ShotVideoFrameDecision {
  const first = shot?.firstFrameImage || undefined
  const last = shot?.lastFrameImage || undefined
  if (isTransitionTailShot(shot)) {
    const r = resolveTransitionTailFrame(shots || (shot ? [shot] : []), shot!.id)
    if (r.bridged && r.tailUrl && first) {
      return {
        referenceMode: 'first_last',
        firstFrameUrl: first,
        lastFrameUrl: r.tailUrl,
        bridged: true,
      }
    }
    // 没桥接上 → 保持原来的单图/无图判定 (不硬造尾帧), 附上未桥接说明
    if (first) {
      return {
        referenceMode: 'single',
        imageUrl: first,
        bridged: false,
        bridgeNote: transitionTailBridgeNote(r),
      }
    }
    return {
      referenceMode: 'none',
      bridged: false,
      bridgeNote: transitionTailBridgeNote(r),
    }
  }
  // ★ msg-20261213-009 (AC1/AC2): 非过渡镜 —— 先判【静镜】。
  //   静镜 (三条判据同时满足: 无可见运动 ∧ 无对白 ∧ (无出镜角色 ∨ 运镜固定类))
  //   ⇒ 它的首尾帧必然几乎一样 ⇒ 再走首尾帧驱动 = 给模型两张一样的图让它编动作
  //   ⇒ 改成【只给首帧】(single)。
  //   ★ 判据判不出来 (movement/dialogue 没给) ⇒ isStatic=false ⇒ 行为与改动前逐字一致 (零回归)。
  const staticDecision = decideStaticShot({
    movement: shot?.movement,
    dialogue: shot?.dialogue,
    characterIds: shot?.characterIds,
    result: shot?.result,
    action: shot?.action,
    description: shot?.description,
  })
  if (first && last) {
    if (staticDecision.isStatic) {
      return {
        referenceMode: 'single',
        imageUrl: first,
        bridged: false,
        staticShot: true,
        staticDecision,
      }
    }
    return {
      referenceMode: 'first_last',
      firstFrameUrl: first,
      lastFrameUrl: last,
      bridged: false,
      staticDecision,
    }
  }
  if (first) {
    return { referenceMode: 'single', imageUrl: first, bridged: false, staticDecision }
  }
  return { referenceMode: 'none', bridged: false, staticDecision }
}
