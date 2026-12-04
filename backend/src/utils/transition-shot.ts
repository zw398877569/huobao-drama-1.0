/**
 * ★ Sprint 33 T2 (PM msg-20261103-140): 过渡镜的校验层后处理 (纯函数, 便于离线断言)。
 *
 * 三件事:
 *   ① 过渡镜 duration 【强制 2s】—— 不靠 LLM 给 (LLM 可能给 2.5 / 3, 而平台侧本来也会 Math.floor)
 *   ② shot_number 连续 1..N —— 加了过渡镜后 N 变大了, LLM 容易跳号。
 *      ★ 只在【检测到不连续】时才重编号 → 正常情况逐字不变 (老剧集零回归)。
 *   ③ total_duration = 成片真实总长 (主体 Σ + 过渡镜 Σ)。
 *      ★ 只在【有过渡镜】时才重算 → 没有过渡镜的剧集, total_duration 保持 LLM 原值 (零回归)。
 *
 * 为什么单独成文件: 这段是本单最容易出静默 bug 的地方 (过渡镜无声消失 / 时长被 LLM 带偏),
 *   抽成纯函数才能用 mock plan 离线断言, 不必真跑一次 LLM。
 */

/** 过渡镜时长 —— 由代码层强制, 不靠 LLM (PM 拍板 D3) */
export const TRANSITION_DURATION = 2

/** 该镜是不是过渡镜 */
export function isTransitionShot(shot: { is_transition?: boolean | null } | null | undefined): boolean {
  return shot?.is_transition === true
}

/** step1 的 plan 项 (只要用到的字段) */
export interface TransitionPlanItem {
  shot_number: number
  duration: number
  is_transition?: boolean | null
  transition_kind?: 'space' | 'character_entry' | null
  // ★ 不带索引签名 —— 否则 interface 类型 (例 ShotPlanItem) 无法满足 extends 约束
  //   (interface 没有隐式索引签名), 泛型 applyRuleTransitions<T> 就推不出 T。
}

/**
 * ★ Sprint 33 T3 (PM msg-20261103-140): 从 step1_plan 建【shot_number → 过渡镜标记】的映射。
 *   step3 用它反查回填 (不透传给 step2 LLM, 也不靠 step2 复述)。
 *   抽成纯函数 → 能用 mock plan 离线断言, 不必真跑一次 LLM。
 */
export function buildTransitionMap(
  plan: Array<{ shot_number?: number; is_transition?: boolean | null; transition_kind?: string | null }> | null | undefined,
): Map<number, { isTransition: boolean; kind: 'space' | 'character_entry' | null }> {
  const map = new Map<number, { isTransition: boolean; kind: 'space' | 'character_entry' | null }>()
  for (const item of plan || []) {
    if (!item || typeof item.shot_number !== 'number') continue
    map.set(item.shot_number, {
      isTransition: item.is_transition === true,
      kind: item.transition_kind === 'space' || item.transition_kind === 'character_entry'
        ? item.transition_kind
        : null,
    })
  }
  return map
}

/**
 * ★ Sprint 33 T6 (PM msg-20261103-140): 扫出【该有却没有】过渡镜的边界 (只告警, 不拦截)。
 *
 * 两类边界 (与 step1 的轴 T 一致):
 *   ① space —— 相邻两镜 scene_id 不同 (跨 scene 空间切换)
 *   ② character_entry —— 同 scene 内, 前一镜 character_ids 为空 (纯环境空镜) 而后一镜非空
 *
 * 只 warn 不拦截 (与 checkSceneOpensWithWideShot 同口径): LLM 漏加过渡镜时拆解仍然成功。
 */
export function findMissingTransitions(
  plan: Array<{
    shot_number?: number
    scene_id?: number
    character_ids?: number[] | null
    is_transition?: boolean | null
  }> | null | undefined,
): Array<{
  kind: 'space' | 'character_entry'
  prevShotNumber: number
  curShotNumber: number
  prevSceneId: number | null
  curSceneId: number | null
}> {
  const list = (plan || []).filter(p => p && typeof p.shot_number === 'number')
  const missing: Array<{
    kind: 'space' | 'character_entry'
    prevShotNumber: number
    curShotNumber: number
    prevSceneId: number | null
    curSceneId: number | null
  }> = []
  for (let i = 1; i < list.length; i++) {
    const prev = list[i - 1]!
    const cur = list[i]!
    // 边界上已经有过渡镜 (过渡镜自己就在 prev 或 cur 的位置) → 不用报
    if (isTransitionShot(prev) || isTransitionShot(cur)) continue
    const prevScene = prev.scene_id ?? null
    const curScene = cur.scene_id ?? null
    const prevChars = prev.character_ids || []
    const curChars = cur.character_ids || []
    if (prevScene !== null && curScene !== null && prevScene !== curScene) {
      missing.push({
        kind: 'space',
        prevShotNumber: prev.shot_number!,
        curShotNumber: cur.shot_number!,
        prevSceneId: prevScene,
        curSceneId: curScene,
      })
      continue
    }
    if (prevScene === curScene && prevChars.length === 0 && curChars.length > 0) {
      missing.push({
        kind: 'character_entry',
        prevShotNumber: prev.shot_number!,
        curShotNumber: cur.shot_number!,
        prevSceneId: prevScene,
        curSceneId: curScene,
      })
    }
  }
  return missing
}

/**
 * ★ Sprint 33 追加单2 (PM msg-20261103-149): 过渡镜豁免全局时长策略 —— duration 强制 2s。
 *
 * 背景: applyDurationPolicy (Sprint 11 起的既有机制: 五因子估算 → 钩子保护 → Σ 收敛)
 *   不认识 is_transition → 会把过渡镜的 2s 重算成 5.5s; 而且它的 clamp 下限是 4s,
 *   连钩子豁免也救不回来 → 必须在它【之后】覆写。
 *
 * ★ 只改过渡镜 —— 非过渡镜的时长计算路径一个字节都不动 (Sprint 11 R1/R2/R3 的设计不碰)。
 *
 * @param shots          被原地修改的镜头数组 (applyDurationPolicy 之后)
 * @param transitionMap  shot_number → { isTransition } (buildTransitionMap 的产物)
 * @returns 被覆写的镜数
 */
export function applyTransitionDurationOverride(
  shots: Array<{ shot_number?: number; duration?: number }>,
  transitionMap: Map<number, { isTransition: boolean }>,
): number {
  let changed = 0
  for (const s of shots || []) {
    if (s?.shot_number == null) continue
    if (transitionMap.get(s.shot_number)?.isTransition) {
      s.duration = TRANSITION_DURATION
      changed++
    }
  }
  return changed
}

/**
 * step1 结果的后处理: 过渡镜 2s 强制 + shot_number 连续 + total_duration 重算。
 *
 * ★ 没有过渡镜 → 原样返回 (一个字段都不改) —— 老剧集拆解产出与改动前逐字一致。
 */
export function normalizeTransitionPlan<T extends { shot_plan: TransitionPlanItem[]; total_duration: number }>(
  result: T,
): T {
  const plan = Array.isArray(result?.shot_plan) ? result.shot_plan : []
  const hasTransition = plan.some(isTransitionShot)
  if (!hasTransition) return result

  // ① 过渡镜 duration 强制 2s
  let shot_plan = plan.map(s => (isTransitionShot(s) ? { ...s, duration: TRANSITION_DURATION } : s))

  // ② shot_number 连续 1..N (只有不连续时才重编号)
  const continuous = shot_plan.every((s, i) => s.shot_number === i + 1)
  if (!continuous) shot_plan = shot_plan.map((s, i) => ({ ...s, shot_number: i + 1 }))

  // ③ total_duration = 成片真实总长 (主体 Σ + 过渡镜 Σ)
  const total_duration = shot_plan.reduce((a, s) => a + (Number(s.duration) || 0), 0)

  return { ...result, shot_plan, total_duration }
}

// ══════════════════════════════════════════════════════════════════════════
// ★ msg-20261204-011 T5: 过渡镜改成【代码层确定性插入】 (spec §9)
// ══════════════════════════════════════════════════════════════════════════

/**
* ★ spec §9.1/§9.2: 按规则把过渡镜插进 step1 的 shot_plan。
*
* 【为什么改这里】(PM msg-20261204-011 T5)
*   现状是「LLM 在 step1 标 is_transition → 代码层回填」, 规则算的那条路径 (findMissingTransitions)
*   只 warn 不拦截 —— LLM 漏标就没有过渡镜, LLM 多标就多一个, 两头都不确定。
*   spec §9 定的是【方案 ②】: 过渡镜独立于切镜, 由代码层在 [2.5] 阶段按规则确定性插入,
*   LLM 标的 is_transition 【降级为参考, 不作准】。
*
* 【怎么插】
*   ① 主体镜序列 = plan 里 is_transition !== true 的那些镜 (LLM 标的过渡镜不参与规则计算)
*   ② 规则跑在主体镜序列上 (spec §9.1): 相邻主体镜 scene_id 不同 → space;
*      同 scene 内前镜无人后镜有人 → character_entry; 每个边界最多 1 个, 不连锁
*   ③ 插进去的过渡镜: duration 恒 2s / character_ids = [] (画面无人物) /
*      scene_id: space 取后一镜的, character_entry 取前后同一个 (§9.2)
*   ④ shot_number 重排 1..N
*
* 【LLM 标的过渡镜怎么处理】
*   ★ 降级为参考 → 【不保留】: 最终 plan 里的过渡镜集合【完全等于】规则算出来的集合 (AC10)。
*     LLM 多标的那些镜会被移除 (它们是桥镜, 内容由 step2 按规则镜的 action 重新生成);
*     LLM 少标的边界由规则补上。
*/
export interface RuleTransitionResult<T = TransitionPlanItem> {
  /** 插完之后的 shot_plan (过渡镜已按规则写好 is_transition / transition_kind) */
  shot_plan: T[]
  /** 规则算出来的过渡镜 (与落库的过渡镜集合一一对应) */
  inserted: Array<{ kind: 'space' | 'character_entry'; afterShotNumber: number; sceneId: number | null }>
  /** 被降级丢弃的 LLM 过渡镜数 (LLM 标的 is_transition 不作准) */
  droppedLlmMarks: number
}

/**
* ★ spec §9: 把过渡镜按规则插进 step1 plan (纯函数 → 可离线断言 A11)。
* @param plan step1 的 shot_plan (LLM 产物, 可能带 LLM 自己标的 is_transition)
*/
export function applyRuleTransitions<T extends TransitionPlanItem>(
  plan: T[] | null | undefined,
): RuleTransitionResult<T> {
  const list = (plan || []).filter(p => p && typeof p.shot_number === 'number')
  const droppedLlmMarks = list.filter(isTransitionShot).length

  // ① 主体镜序列 (LLM 标的过渡镜不参与规则计算)
  const main = list.filter(p => !isTransitionShot(p))

  // ② 规则算边界 (spec §9.1) —— 复用 findMissingTransitions 的那两条规则
  const boundaries = findMissingTransitions(main as any)

  // ③ 组装: 主体镜 + 规则算出来的过渡镜
  const out: T[] = []
  const inserted: RuleTransitionResult['inserted'] = []
  for (let i = 0; i < main.length; i++) {
    const shot = main[i]!
    out.push(shot)
    // 边界在【这一镜之后】(between main[i] 和 main[i+1])
    const boundary = boundaries.find(b => b.prevShotNumber === shot.shot_number)
    if (!boundary) continue
    const kind = boundary.kind
    // §9.2: space 取后一镜的 scene_id; character_entry 取前后同一个
    const sceneId = kind === 'space'
      ? boundary.curSceneId
      : (boundary.curSceneId ?? boundary.prevSceneId)
    out.push({
      shot_number: 0,   // 下面统一重排
      scene_id: sceneId ?? 0,
      duration: TRANSITION_DURATION,
      is_transition: true,
      transition_kind: kind,
      // ★ 画面里没有人 (AC11) —— 过渡镜不吃角色
      character_ids: [],
      intent_function: '铺垫',
      action: kind === 'space'
        ? '过渡镜：完成空间切换的桥镜，一个镜头内走完，不切机位。'
        : '过渡镜：完成人物入画的桥镜，一个镜头内走完，画面里先没有人。',
    } as unknown as T)
    inserted.push({ kind, afterShotNumber: shot.shot_number!, sceneId: sceneId ?? null })
  }

  // ④ shot_number 重排 1..N
  const shot_plan = out.map((s, i) => ({ ...s, shot_number: i + 1 })) as T[]
  return { shot_plan, inserted, droppedLlmMarks }
}
