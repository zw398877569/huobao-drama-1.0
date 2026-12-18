/**
 * ★ msg-20261218-022 —— 多形态镜的【中文描述必须能指名该形态】
 *
 * 【为什么需要 (ep42 镜28 id=1536 实测, 2026-12-18 21:2x 重拆后)】
 *   该镜描述里只写『画皮女』⇒ 归属判定 (010 的 selectPhysicalForms) 判不出本镜是哪个形态
 *   ⇒ 『画皮女·人皮美人形态』被记为『归属不可判定』而丢弃 ⇒ 画面提示词里只剩另一形态的外貌
 *   ⇒ 生图画成了另一个形态 (用户实看画面确认)。
 *
 * 【口径 (用户 2026-12-18 21:5x 拍板 · 治上游 A)】
 *   · 治【上游】: 让中文描述能指名该形态 ⇒ 归属判定自然判得出
 *   · ★ 归属判定逻辑本身不动: 010 的 selectPhysicalForms / 016 的 checkFormIdentityVisible 一个字未改
 *   · ★ 判据同源: 复用 010 的 traitBelongsToCharacter + distinctiveAppearanceSegments
 *     (与 decideTraitPlan 判断『traits 属于哪个形态』用的是同一套归属证据 ⇒ 不新增第二个事实源)
 *
 * 【指名怎么来 —— 落在【组装写入侧】(step3 组装前)】
 *   本镜【自己的 traits】(拆解模型按形态档案写的) 已经指向了某个形态
 *   ⇒ 把那个形态的名字写进中文描述 ⇒ 归属判定(读描述)自然判得出 ⇒ 该形态不再被丢弃
 *   · 描述/动作里已经点名了 ⇒ 不写 (幂等)
 *   · 证据不足 (判不出 / 多个形态证据并列) ⇒ 不写 ⇒ 016 的告警照旧留痕 (不静默)
 *   · 本模块是纯函数 (零 DB / 零 HTTP / 零 LLM) ⇒ 可离线断言
 */
import {
  baseEntityName,
  distinctiveAppearanceSegments,
  isFormMentionedInText,
  type PhysicalFormCharacter,
  type PhysicalFormTrait,
} from './shot-physical-forms.js'
import { traitBelongsToCharacter } from './shot-visibility.js'

/** 一个形态在本镜的指名状态 */
export interface FormNamingMember {
  id: number
  name: string
  /** 该形态在【描述/动作】里被点名了 */
  mentioned: boolean
}

/** 一个【同一实体的多形态组】的指名状态 */
export interface FormNamingGroupState {
  /** 基准实体名 (例: 画皮女) */
  baseName: string
  members: FormNamingMember[]
  /** 描述/动作里点名的形态 */
  named: FormNamingMember[]
  /** ★ 本镜 traits 指向的形态 (归属证据最强的那一个) —— 判不出时为空 */
  inferred?: { id: number; name: string; evidence: string[] }
  /** ★ 判不出 = 推断不出, 或推断出的形态没被点名 */
  unresolved: boolean
  /** 人可读的判不出原因 */
  reason: string
}

export interface FormJudgeability {
  groups: FormNamingGroupState[]
  /** 本镜绑定的形态条目数 */
  boundFormCount: number
  /** ★ 有【多形态组判不出】(缺指名) */
  hasUnresolved: boolean
}

/**
 * ★ 归属证据: 本镜的 traits 指向哪个形态 ——
 *   证据 = 该形态【独有的】档案片段 (distinctiveAppearanceSegments) 与本镜 trait 值的文本匹配
 *   (与 010 的 decideTraitPlan 同一套判据 ⇒ 同源)
 *   · 证据并列 ⇒ 判不出 (不猜)
 */
function inferFormFromTraits(
  chars: PhysicalFormCharacter[],
  traits: PhysicalFormTrait[],
  members: PhysicalFormCharacter[],
): { id: number; name: string; evidence: string[] } | undefined {
  const scores = new Map<number, { count: number; evidence: string[] }>()
  for (const m of members) {
    const distinctive = distinctiveAppearanceSegments(chars, m)
    if (!distinctive) continue
    const evidence: string[] = []
    for (const t of traits || []) {
      const v = String(t?.value || '').trim()
      if (!v) continue
      if (traitBelongsToCharacter(v, distinctive)) {
        evidence.push(`${String(t?.category || '').trim()}: ${v}`)
      }
    }
    if (evidence.length > 0) scores.set(m.id, { count: evidence.length, evidence })
  }
  if (scores.size === 0) return undefined
  const sorted = [...scores.entries()].sort((a, b) => b[1].count - a[1].count)
  const [topId, top] = sorted[0]
  // ★ 证据并列 ⇒ 判不出 (宁可不动, 也不猜一个形态)
  if (sorted.length > 1 && sorted[1][1].count === top.count) return undefined
  const member = members.find(m => m.id === topId)
  if (!member) return undefined
  return { id: member.id, name: member.name, evidence: top.evidence }
}

/**
 * ★ 022 的纯函数 (AC3): 给定【角色的形态表 + 本镜的 traits + 描述】⇒
 *   算出【本镜应可判定的形态集合】, 并把【缺指名 ⇒ 判不出】这一情形显式识别出来 (不再靠人眼看)。
 */
export function resolveFormJudgeability(opts: {
  characters: PhysicalFormCharacter[]
  traits?: PhysicalFormTrait[] | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
}): FormJudgeability {
  const chars = (opts.characters || []).filter(c => c && c.id && String(c.name || '').trim())
  const text = `${opts.description || ''} ${opts.action || ''}`
  const byBase = new Map<string, PhysicalFormCharacter[]>()
  for (const c of chars) {
    const key = baseEntityName(c.name)
    const arr = byBase.get(key) || []
    arr.push(c)
    byBase.set(key, arr)
  }
  const groups: FormNamingGroupState[] = []
  for (const [base, members] of byBase) {
    if (members.length < 2) continue     // ★ 单形态 ⇒ 不检查不写 (零回归)
    const ms: FormNamingMember[] = members.map(m => ({
      id: m.id,
      name: m.name,
      mentioned: isFormMentionedInText(text, m.name),
    }))
    const named = ms.filter(m => m.mentioned)
    const inferred = inferFormFromTraits(chars, opts.traits || [], members)
    const inferredMentioned = !!inferred && ms.some(m => m.id === inferred.id && m.mentioned)
    const unresolved = !inferred || !inferredMentioned
    const reason = !inferred
      ? '本镜的 traits 归属不到任何一个形态 ⇒ 判不出 ⇒ 不写 (016 的告警照旧留痕)'
      : (inferredMentioned
        ? ''
        : `描述里点名的形态与本镜 traits 指向的形态「${inferred.name}」不一致 ⇒ 判不出`)
    groups.push({ baseName: base, members: ms, named, inferred, unresolved, reason })
  }
  return {
    groups,
    boundFormCount: chars.length,
    hasUnresolved: groups.some(g => g.unresolved),
  }
}

export interface FormNamingResult {
  /** 写回之后的描述 (没写时与入参逐字相同) */
  description: string
  /** 是否真的写了 */
  applied: boolean
  /** 被写进描述的形态 */
  named: Array<{ id: number; name: string; evidence: string[] }>
  /** 仍判不出的组 (基准实体名) */
  unresolved: string[]
  rewrites: Array<{ from: string; to: string }>
}

/**
 * ★ 022 的写回: 把【本镜 traits 指向的那个形态】的名字写进中文描述 ⇒ 归属判定自然判得出。
 *
 * 【写法】
 *   · 描述里出现基准实体名 ⇒ 把它的每一处替换成【形态全名】(例: 画皮女 ⇒ 画皮女·人皮美人形态)
 *     ★ 形态全名后面带 '·' ⇒ 不会把别的形态名(画皮女·鬼形态)里的基准名也替换掉
 *   · 描述里没有基准实体名 ⇒ 在描述最前面加上【形态全名，】
 *   · 描述里已经点名了该形态 ⇒ 不写 (幂等)
 *   · 判不出 (无证据 / 证据并列) ⇒ 不写
 */
export function nameFormsInDescription(opts: {
  characters: PhysicalFormCharacter[]
  traits?: PhysicalFormTrait[] | null | undefined
  description?: string | null | undefined
  action?: string | null | undefined
}): FormNamingResult {
  const desc = String(opts.description || '')
  const state = resolveFormJudgeability({
    characters: opts.characters,
    traits: opts.traits,
    description: opts.description,
    action: opts.action,
  })
  let out = desc
  const rewrites: Array<{ from: string; to: string }> = []
  const named: Array<{ id: number; name: string; evidence: string[] }> = []
  for (const g of state.groups) {
    const inferred = g.inferred
    if (!inferred) continue                                     // 判不出 ⇒ 不写
    if (g.named.some(n => n.id === inferred.id)) continue        // 已点名 ⇒ 不写 (幂等)
    const full = inferred.name
    const base = g.baseName
    // ★ 写【形态标签】(人皮美人形态) 而不是形态全名 (画皮女·人皮美人形态) ——
    //   原因: 全名里含【基准实体名】(画皮女) ⇒ 基准条目也会被判成"被点名"
    //   ⇒ 同一实体的两个形态都成了实体出镜 ⇒ 归属判定落到兜底①(只留一套) ⇒ 仍会挑错形态。
    //   ⇒ 只写标签 ⇒ 基准名从描述里消失 ⇒ 基准条目不再被点名 ⇒ 被点名的只有那个形态。
    const dot = full.indexOf('·')
    const label = dot > 0 ? full.slice(dot + 1).trim() : full
    const token = label || full
    const escaped = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    // ★ 负向先行: 形态全名里那个 '·' 之后的部分不算 (避免把别的形态名一起改掉)
    const re = new RegExp(`${escaped}(?!·)`, 'g')
    if (out && re.test(out)) {
      out = out.replace(re, token)
      rewrites.push({ from: base, to: token })
    } else {
      out = `${token}，${out}`
      rewrites.push({ from: '(描述开头)', to: `${token}，` })
    }
    named.push({ id: inferred.id, name: full, evidence: inferred.evidence })
  }
  return {
    description: out,
    applied: rewrites.length > 0,
    named,
    unresolved: state.groups.filter(g => g.unresolved).map(g => g.baseName),
    rewrites,
  }
}
