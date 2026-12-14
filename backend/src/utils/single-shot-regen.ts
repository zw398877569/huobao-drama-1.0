/**
 * ★ msg-20261214-007 —— 单镜重生成（重新生成本镜头）的【作用域 / 身份 / 内容重复】判定 (纯函数 · 零 import)
 *
 * 【问题】(ep42 实机: 镜5 id=1419 点【重新生成本镜头】后)
 *   ① 目标镜的内容被替换成【剧本另一镜】的内容 (⇒ 全集出现重复镜);
 *   ② 原来占该位的"空巷墙根"空镜内容被顶到别的镜号上 (⇒ 镜号↔内容对应关系整体错位);
 *   ③ 该按钮自身说明写着"只重做当前选中镜头的 17 字段, 不影响其他镜头" ⇒ 行为与说明不符。
 *   根因: 增量模式只限制了【暴露哪些工具】(read + update), 没限制【只能改哪一镜】⇒
 *   LLM 可以把 update_storyboard 打到别的 storyboard_id 上。
 *
 * 【本模块提供三件东西】
 *   ① resolveSingleShotUpdateScope()  —— 作用域闸门: 增量模式下只允许改【被点的那一镜】
 *   ② resolveSingleShotIdentity()    —— 身份判定: 该镜有没有对应的剧本镜（拆解层新增的镜 ⇒ 没有）
 *   ③ applySingleShotRegen()          —— 应用后的全集（镜数不变 / 未选中镜原样 / 重复内容被拒）
 *
 * ★ 零 import ⇒ 可离线断言（AC3）。
 */

/** 本集的一镜（判定所需字段） */
export interface SingleShotRow {
  id: number
  storyboardNumber?: number | null
  description?: string | null
  /** 对应的剧本镜号（拆解层新增的镜 ⇒ null） */
  sourceShot?: number | null
  /** 'script' | 'derived'（拆解层新增 ⇒ derived） */
  shotOrigin?: string | null
  duration?: number | null
  movement?: string | null
  characterIds?: number[] | null
}

/** 该镜的身份（AC2: 拆解层新增的镜没有对应的剧本镜号） */
export interface SingleShotIdentity {
  /** 有没有对应的剧本镜 */
  hasScriptCounterpart: boolean
  /** 对应的剧本镜号（没有 ⇒ null） */
  scriptShotNumber: number | null
  /** 是不是拆解层新增的镜 */
  isDerivedShot: boolean
  /** 重生成的依据（该镜现有 description） */
  basisDescription: string
}

/** 该镜的身份判定 */
export function resolveSingleShotIdentity(shot: SingleShotRow | null | undefined): SingleShotIdentity {
  const sourceShot = shot?.sourceShot ?? null
  const isDerived = sourceShot == null || String(shot?.shotOrigin || '') === 'derived'
  return {
    hasScriptCounterpart: !isDerived,
    scriptShotNumber: sourceShot,
    isDerivedShot: isDerived,
    basisDescription: String(shot?.description || '').trim(),
  }
}

/** 描述归一化（比较内容是否重复: 去空白/标点/统一大小写） */
export function normalizeShotContent(text: string | null | undefined): string {
  return String(text || '')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[，,。.；;：:！!？?、"'""''（）()【】\[\]「」《》]/g, '')
    .toLowerCase()
}

export interface SingleShotUpdateScope {
  /** 是否允许这次写入 */
  allowed: boolean
  /** 判定依据（可查） */
  reason: string
}

/**
 * ★ 作用域闸门 (AC1): 增量(单镜重生成)模式下, 只允许改【被点的那一镜】。
 *   ★ 全量模式 (整集拆解/重跑) 不受此闸门约束 (AC4: 不动 replace_existing 语义)。
 */
export function resolveSingleShotUpdateScope(input: {
  mode: 'full' | 'incremental'
  targetStoryboardId?: number | null
  requestedStoryboardId: number
}): SingleShotUpdateScope {
  if (input.mode !== 'incremental') {
    return { allowed: true, reason: '全量模式: 不受限 (整集拆解/重跑路径语义不变)' }
  }
  const target = Number(input.targetStoryboardId || 0)
  const requested = Number(input.requestedStoryboardId || 0)
  if (!target) {
    return { allowed: false, reason: '增量模式但没有指定目标镜 ⇒ 一律拒绝 (只允许改被点的那一镜)' }
  }
  if (requested !== target) {
    return {
      allowed: false,
      reason: `增量模式: 只允许改被点的那一镜 (storyboard_id=${target}), 拒绝改 storyboard_id=${requested}`,
    }
  }
  return { allowed: true, reason: `增量模式: 目标镜一致 (storyboard_id=${target})` }
}

/** 在本集里找【与给定内容重复】的别的镜 (AC1: 不得让全集出现内容重复的镜) */
export function findDuplicateShotId(input: {
  shots: SingleShotRow[]
  targetStoryboardId: number
  description?: string | null
}): number | null {
  const target = Number(input.targetStoryboardId || 0)
  const needle = normalizeShotContent(input.description)
  if (!needle) return null
  for (const s of input.shots || []) {
    if (Number(s.id) === target) continue
    if (normalizeShotContent(s.description) === needle) return Number(s.id)
  }
  return null
}

export interface SingleShotRegenResult {
  /** 这次写入是否被允许（作用域） */
  allowed: boolean
  /** 判定依据 */
  reason: string
  /** 应用后的全集（镜数不变; 未选中镜原样; 重复内容被拒 ⇒ 目标镜保留原描述） */
  shots: SingleShotRow[]
  /** 实际被改动的镜 id */
  changedIds: number[]
  /** 若新内容与别的镜重复 ⇒ 那个镜的 id（此时描述不写入） */
  duplicateOfStoryboardId: number | null
}

/**
 * ★ 单镜重生成的应用（纯计算, 不落库）: 镜数不变 / 未选中镜字段完全未变 / 重复内容被拒。
 *   ★ 落库侧只写 changedIds 里那一镜 ⇒ 其它镜的任一字段都不会被动到 (AC1)。
 */
export function applySingleShotRegen(input: {
  shots: SingleShotRow[]
  targetStoryboardId: number
  requestedStoryboardId: number
  mode?: 'full' | 'incremental'
  description?: string | null
  duration?: number | null
  movement?: string | null
  characterIds?: number[] | null
}): SingleShotRegenResult {
  const mode = input.mode || 'incremental'
  const scope = resolveSingleShotUpdateScope({
    mode,
    targetStoryboardId: input.targetStoryboardId,
    requestedStoryboardId: input.requestedStoryboardId,
  })
  if (!scope.allowed) {
    return { allowed: false, reason: scope.reason, shots: input.shots || [], changedIds: [], duplicateOfStoryboardId: null }
  }
  const target = Number(input.targetStoryboardId || 0)
  const dup = findDuplicateShotId({
    shots: input.shots || [],
    targetStoryboardId: target,
    description: input.description,
  })
  const changedIds: number[] = []
  const shots = (input.shots || []).map((s) => {
    if (Number(s.id) !== target) return s            // ★ 未选中镜: 一个字段都不动
    const next: SingleShotRow = { ...s }
    if (input.description != null && dup == null) { next.description = input.description }
    if (input.duration != null) { next.duration = input.duration }
    if (input.movement != null) { next.movement = input.movement }
    if (input.characterIds != null) { next.characterIds = [...input.characterIds] }
    changedIds.push(Number(s.id))
    return next
  })
  return {
    allowed: true,
    reason: dup == null ? scope.reason : `${scope.reason}; 新内容与镜#${dup} 重复 ⇒ 描述不写入(保留原内容, 不引入重复镜)`,
    shots,
    changedIds,
    duplicateOfStoryboardId: dup,
  }
}
