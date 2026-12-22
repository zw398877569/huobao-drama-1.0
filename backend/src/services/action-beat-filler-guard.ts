/**
 * ★ [piweb] msg-20261222-003（P3）: 动作 beat 进行中【不许插入环境空镜】。
 *
 * 【为什么】(2026-12-22 drama40 / ep47「打斗场景测试」实测)
 *   16 镜里 7 个是空镜, 其中 4 个插进了打斗核心段:
 *     抡刀(#6) → 空镜(#7,#8) → 两刀相撞(#9) → 空镜(#10,#11) → 撞墙脱刀(#12)
 *   ⇒ 动作被劈成三截, 观众看不到连续打斗。用户判定这是"打斗不连贯"的主因。
 *
 * 【口径】
 *   · 空镜 = 无台词 ∧ 无出镜角色 ∧ 非过渡镜
 *   · 动作实镜 = 有出镜角色 ∧ (动作线索命中 或 有台词)
 *   · 命中条件: 空镜(i) 且 前一个非空镜是动作实镜 且 后一个非空镜是动作实镜
 *   · 首/末位置的空镜【保留】(开场建立镜 / 收尾余韵镜是合法的)
 *   ★ 自动剔除 + 留痕（013 软级哲学: 不为一句话卡住整集）
 */
import { detectMotionSignals } from '../utils/static-shot-policy.js'

export interface TrimGuardShot {
  dialogue?: string | null
  character_ids?: number[] | null
  characterIds?: number[] | null
  is_transition?: boolean | null
  __specIsTransition?: boolean | null
  action?: string | null
  description?: string | null
  result?: string | null
  shot_number?: number | null
  [key: string]: unknown
}

/** 这一镜是不是"纯环境空镜"（无台词 / 无出镜角色 / 非过渡镜） */
export function isEmptyEnvironmentShot(shot: TrimGuardShot): boolean {
  if (!shot) return false
  if (shot.is_transition === true || shot.__specIsTransition === true) return false
  const dialogue = String(shot.dialogue ?? '').trim()
  if (dialogue) return false
  const ids = shot.character_ids ?? shot.characterIds
  return !Array.isArray(ids) || ids.length === 0
}

/** 这一镜是不是"动作实镜"（有角色 + 画面里确实在动 / 或有人说话） */
export function isActionBeatShot(shot: TrimGuardShot): boolean {
  if (!shot) return false
  if (isEmptyEnvironmentShot(shot)) return false
  if (String(shot.dialogue ?? '').trim()) return true
  return detectMotionSignals([shot.action, shot.description, shot.result]).length > 0
}

export interface TrimGuardResult<T> {
  kept: T[]
  removed: number[]
  removedShotNumbers: number[]
}

/**
 * 剔除【夹在两个动作实镜之间】的环境空镜（首/末位置的空镜不受影响）。
 */
export function removeEmptyShotsBetweenActionShots<T extends TrimGuardShot>(shots: T[]): TrimGuardResult<T> {
  const list = Array.isArray(shots) ? shots.slice() : []
  const keep = new Array<boolean>(list.length).fill(true)

  const prevActionIdx = (i: number): number => {
    for (let j = i - 1; j >= 0; j--) {
      if (shortCircuitedEmpty(list[j])) continue
      return isActionBeatShot(list[j]) ? j : -1
    }
    return -1
  }
  const nextActionIdx = (i: number): number => {
    for (let j = i + 1; j < list.length; j++) {
      if (shortCircuitedEmpty(list[j])) continue
      return isActionBeatShot(list[j]) ? j : -1
    }
    return -1
  }
  // 连续空镜之间互相跳过（只看"实镜"邻居）；纯过渡镜不算实镜也不算空镜遮挡
  function shortCircuitedEmpty(s: TrimGuardShot): boolean {
    return isEmptyEnvironmentShot(s)
  }

  const removed: number[] = []
  const removedShotNumbers: number[] = []
  for (let i = 0; i < list.length; i++) {
    if (!isEmptyEnvironmentShot(list[i])) continue
    if (prevActionIdx(i) < 0 || nextActionIdx(i) < 0) continue
    keep[i] = false
    removed.push(i)
    removedShotNumbers.push(Number(list[i].shot_number ?? 0))
  }

  return {
    kept: list.filter((_, i) => keep[i]),
    removed,
    removedShotNumbers,
  }
}
