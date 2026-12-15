/**
 * ★ msg-20261214-010 —— 一镜多形态时, 生图组装须区分【实体出镜】与【非实体呈现】（投影/剪影/倒影）
 *
 * 【问题】(PM 单 msg-20261214-010 + 用户实机现象)
 *   ep42 镜30 (id=1476) 首帧出现两个"画皮女"：巷中站着青面锯齿的鬼形态实体 + 窗内站着拿彩笔的美人形态。
 *   ★ 绑定本身是对的（窗内=实体人形态、窗纸上=鬼脸投影 ⇒ 一镜两形态属预期）;
 *     真正的问题在【生图组装层】: 同一镜 image_prompt 开头把两个条目的 traits【无差别并列拼接】
 *     ⇒ 模型据此画出两个人。
 *
 * 【触发条件】(DEV 只读定位, 已用仓库真函数对两镜真实 description 实测坐实)
 *   该形态在【中文 description】里没有被点名 ⇒ msg-20261211-002 的逐角色可见度档回落到 face_visible
 *   ⇒ 该形态被当成【实体出镜】⇒ 两套互斥外貌全量并列。
 *   · 镜28 (id=1474): description 点了"画皮女" ⇒ 鬼形态判成 back_side_partial（脸维度被裁）⇒ 只剩一套;
 *   · 镜30 (id=1476): description 只写"人皮美人""翠色鬼脸" ⇒ 两个形态都没被点名 ⇒ 都判 face_visible ⇒ 双拼。
 *
 * 【口径】(PM 2026-12-14/15 拍定)
 *   AC1: 组装 image_prompt 只拼【本镜实体出镜】形态的 traits; 非实体呈现不拼 ⇒ 不得同时出现两套互斥外貌。
 *   AC2: 参考图同步区分 —— 非实体形态不挂立绘与面部三视图。
 *   AC3: 判据优先复用 007 的逐角色可见度档; ★ 判不准必须走兜底: 同一镜最多拼一套 traits、只挂一套参考图
 *         （宁可少给, 不得双给）—— PM 裁决: 不改成"合并成一套描述"（半人半鬼比缺一套更糟）。
 *   AC7: 兜底触发时必须记录【丢了哪一套 traits + 判定原因】且断言可查 ⇒ 不允许静默丢弃。
 *
 * 【重要边界 · 不扩 007 口径】
 *   ★ 可见度档【只依据中文 description + action】, 英文 detailed_description 不参与判定
 *     （避免"中途转身露脸"的镜被误判成背影而强制"不露正脸"; 避免翻译产物成为第二个事实源）。
 *     ⇒ 朝向信息由【拆解层写进中文 description】来体现; 本模块不改 007 的判据、也不扩它的输入。
 */
import { resolveCharacterVisibilityTier, traitBelongsToCharacter } from './shot-visibility.js'

/** ★ 丢弃原因（AC7: 每次丢弃都必须带一个原因 ⇒ 静默丢弃在结构上不可能） */
export type PhysicalFormDropReason =
  /** 该形态在本镜是【非实体呈现】(纸面投影/剪影/倒影/花纹等) ⇒ 不拼 traits、不挂参考图 */
  | '非实体呈现'
  /** 归属不可判定（文本匹配无法确定属于谁, 或同实体多形态同时判为实体出镜 ⇒ 兜底只留一套） */
  | '归属不可判定'
  /** traits 本身不带 character_id/name 归属信息 ⇒ 只能靠文本匹配过渡 */
  | '无归属信息'

export interface PhysicalFormCharacter {
  id: number
  name: string
  /** characters.appearance_permanent（档案外貌文本）—— 用来把 traits 归属到具体形态 */
  appearance?: string | null
}

export interface PhysicalFormTrait {
  category?: string
  value?: string
}

export interface PhysicalFormDrop {
  id: number
  name: string
  reason: PhysicalFormDropReason
  detail: string
}

export interface PhysicalFormSelection {
  /** 实体出镜（保留 traits / 挂参考图）的形态 id */
  keptIds: number[]
  /** 被丢掉的形态（每条都带 reason ⇒ AC7 可查） */
  dropped: PhysicalFormDrop[]
  /** 'tier' = 靠可见度档判出来的; 'fallback' = 判不准走了兜底; 'single' = 本镜只有单一形态（未动） */
  mode: 'single' | 'tier' | 'fallback'
}

/** ★ 取形态的【基准实体名】: "画皮女·人皮美人形态" ⇒ "画皮女"（006/008 的形态命名约定） */
export function baseEntityName(name: string): string {
  const s = String(name || '').trim()
  const i = s.indexOf('·')
  return (i > 0 ? s.slice(0, i) : s).trim() || s
}

/** ★ 该形态在中文描述里【被点名】了吗（名字全称 / 形态标签 / 标签的短前缀都算） */
export function isFormMentionedInText(text: string | null | undefined, name: string): boolean {
  const t = String(text || '')
  if (!t.trim()) return false
  const n = String(name || '').trim()
  if (!n) return false
  if (t.includes(n)) return true
  const i = n.indexOf('·')
  if (i <= 0) return false
  const label = n.slice(i + 1).trim()
  if (!label) return false
  // 形态标签常被简称（"人皮美人形态" vs 描述里的"人皮美人"）⇒ 逐级缩短前缀试命中
  for (let len = label.length - 1; len >= 3; len--) {
    const prefix = label.slice(0, len)
    if (prefix.length >= 3 && t.includes(prefix)) return true
  }
  return false
}

interface FormState {
  char: PhysicalFormCharacter
  mentioned: boolean
  tier: string
}

/**
 * ★ 决定本镜哪些形态是【实体出镜】(保留 traits + 挂参考图), 哪些是【非实体呈现】(丢掉)。
 *   ★ 同一实体（同 baseEntityName）的多个形态 ⇒ 最多留一个（宁可少给, 不得双给）。
 *   ★ 判不准时的兜底顺序: ①face_visible 优先 ②绑定顺序在前者。
 */
export function selectPhysicalForms(opts: {
  characters: PhysicalFormCharacter[]
  description?: string | null | undefined
  action?: string | null | undefined
  shotType?: string | null | undefined
}): PhysicalFormSelection {
  const chars = (opts.characters || []).filter(c => c && c.id)
  const text = `${opts.description || ''} ${opts.action || ''}`
  const names = chars.map(c => c.name)
  const keptIds: number[] = []
  const dropped: PhysicalFormDrop[] = []
  let mode: PhysicalFormSelection['mode'] = 'single'

  const groups = new Map<string, PhysicalFormCharacter[]>()
  for (const c of chars) {
    const key = baseEntityName(c.name)
    const arr = groups.get(key) || []
    arr.push(c)
    groups.set(key, arr)
  }

  for (const [, members] of groups) {
    if (members.length === 1) {
      keptIds.push(members[0].id)   // ★ 单一形态 ⇒ 不动（零回归）
      continue
    }
    const states: FormState[] = members.map(c => ({
      char: c,
      mentioned: isFormMentionedInText(text, c.name),
      tier: resolveCharacterVisibilityTier({
        shotType: opts.shotType,
        description: opts.description,
        action: opts.action,
        characterName: c.name,
        characterNames: names,
      }).tier,
    }))
    const isPhysical = (s: FormState) =>
      s.mentioned && (s.tier === 'face_visible' || s.tier === 'back_side_partial')
    const isNonPhysical = (s: FormState) =>
      s.mentioned && (s.tier === 'silhouette' || s.tier === 'prop_only')
    const candidates = states.filter(isPhysical)
    const nonPhysical = states.filter(isNonPhysical)
    const unknown = states.filter(s => !s.mentioned)

    if (candidates.length >= 2) {
      // ★ 兜底①: 同一实体的多个形态同时判为实体出镜 ⇒ 判不准 ⇒ 只留一套
      const keeper = candidates.find(s => s.tier === 'face_visible') || candidates[0]
      keptIds.push(keeper.char.id)
      for (const s of states) {
        if (s === keeper) continue
        dropped.push({
          id: s.char.id,
          name: s.char.name,
          reason: isNonPhysical(s) ? '非实体呈现' : '归属不可判定',
          detail: isNonPhysical(s)
            ? `本镜该形态是剪影/纯道具等非实体呈现（档位=${s.tier}）⇒ 不拼 traits、不挂参考图`
            : `同一实体的多个形态同时判为实体出镜（${s.char.name} 档位=${s.tier}）⇒ 判不准 ⇒ 兜底只留一套（宁可少给, 不得双给）`,
        })
      }
      mode = 'fallback'
      continue
    }

    if (candidates.length === 1) {
      const keeper = candidates[0]
      keptIds.push(keeper.char.id)
      for (const s of states) {
        if (s === keeper) continue
        dropped.push({
          id: s.char.id,
          name: s.char.name,
          reason: isNonPhysical(s) ? '非实体呈现' : '归属不可判定',
          detail: isNonPhysical(s)
            ? `本镜该形态是剪影/纯道具等非实体呈现（档位=${s.tier}）⇒ 不拼 traits、不挂参考图`
            : `该形态在本镜的中文描述里没被点名 ⇒ 判不出是否实体出镜 ⇒ 兜底只留一套（宁可少给, 不得双给）`,
        })
      }
      mode = 'tier'
      continue
    }

    if (nonPhysical.length === members.length) {
      // ★ 全是非实体呈现（剪影/纯道具）⇒ 都不拼 traits
      for (const s of nonPhysical) {
        dropped.push({
          id: s.char.id,
          name: s.char.name,
          reason: '非实体呈现',
          detail: `本镜该形态是剪影/纯道具等非实体呈现（档位=${s.tier}）⇒ 不拼 traits、不挂参考图`,
        })
      }
      mode = 'tier'
      continue
    }

    // ★ 兜底②: 全都判不出实体出镜（描述里没点名任何形态）⇒ 只留第一套, 其余记为归属不可判定
    const keeper = states[0]
    keptIds.push(keeper.char.id)
    for (const s of states.slice(1)) {
      dropped.push({
        id: s.char.id,
        name: s.char.name,
        reason: '归属不可判定',
        detail: `同一实体的多个形态在本镜都判不出实体出镜（描述未点名）⇒ 兜底只留一套（宁可少给, 不得双给）`,
      })
    }
    mode = 'fallback'
  }

  return { keptIds, dropped, mode }
}

export interface TraitPlan {
  /** 保留的 traits 下标 */
  keepIndexes: number[]
  /** 被丢的 traits 下标（归属到被丢形态的） */
  dropIndexes: number[]
  /** ★ 兜底重建: 归属彻底判不出时, 用【保留形态自己的档案 traits】重建一套（保证只有一套） */
  rebuiltTraits: Array<{ category: string; value: string }> | null
}

/**
 * ★ 决定本镜的 traits 怎么拼（AC1 的核心）。
 *
 * 【归属是过渡方案】★★ traits 的 schema 只有 {category, value}, 【不带 character_id/name 归属】
 *   ⇒ 只能靠【trait.value 文本 ↔ 各形态档案外貌文本】的文本匹配来归属（复用 007 的 traitBelongsToCharacter）。
 *   ★ 过渡方案: 根治需 traits 带 character_id/name 归属（schema 改动, 另立项）。
 *
 * 【规则】
 *   ① 归属【唯一】落在被丢形态上的 traits ⇒ 丢（reason 记在 selection.dropped 里）;
 *   ② 归属在多个形态上（两边共有的 age/outfit 之类）⇒ 保留（不动, 避免误伤）;
 *   ③ 丢完之后若某个维度仍有两套互斥取值（face 出现两个不同值）⇒ 归属失败 ⇒ 兜底:
 *      只保留【保留形态自己的】traits（重建一套）⇒ 保证同镜不会同时出现两套互斥外貌。
 */
export function decideTraitPlan(opts: {
  characters: PhysicalFormCharacter[]
  traits: PhysicalFormTrait[]
  selection: PhysicalFormSelection
}): TraitPlan {
  const traits = opts.traits || []
  const chars = opts.characters || []
  const droppedIds = new Set(opts.selection.dropped.map(d => d.id))
  const kept = chars.filter(c => opts.selection.keptIds.includes(c.id))
  const keepIndexes: number[] = []
  const dropIndexes: number[] = []

  // ★ 归属只认【该形态独有的】档案片段（distinctive segments）——
  //   两个形态共有的片段（age 约30岁 / 古旧深色宽袖长袍）不构成归属证据, 否则会两边都命中 ⇒ 永远归属不清。
  const distinctive = new Map<number, string>()
  for (const c of chars) {
    distinctive.set(c.id, distinctiveAppearanceSegments(chars, c))
  }
  const ownersOf = (value: string): number[] => {
    const v = String(value || '').trim()
    if (!v) return []
    return chars.filter(c => traitBelongsToCharacter(v, distinctive.get(c.id) || '')).map(c => c.id)
  }

  const seen = new Set<string>()
  for (let i = 0; i < traits.length; i++) {
    const owners = ownersOf(traits[i]?.value || '')
    if (owners.length > 0 && owners.every(id => droppedIds.has(id))) {
      dropIndexes.push(i)     // ★ 归属在【被丢形态】上 ⇒ 丢
      continue
    }
    // 同一 (维度, 值) 重复出现（两个形态共有的 age 等）⇒ 只留一条, 免得 prompt 里出现重复项
    const key = `${String(traits[i]?.category || '').trim()}::${String(traits[i]?.value || '').trim()}`
    if (seen.has(key)) { dropIndexes.push(i); continue }
    seen.add(key)
    keepIndexes.push(i)       // 归属在保留形态 / 归属在多个形态（共有）/ 归属不明 ⇒ 先留着
  }

  // ③ 兜底: 丢完之后同一维度还有两套互斥取值 ⇒ 归属失败 ⇒ 用保留形态的档案重建一套
  const rebuiltTraits = detectConflictingTraitSets(traits, keepIndexes) && kept.length > 0
    ? rebuildFromAppearance(kept)
    : null
  if (rebuiltTraits) {
    return { keepIndexes: [], dropIndexes: traits.map((_, i) => i), rebuiltTraits }
  }
  return { keepIndexes, dropIndexes, rebuiltTraits: null }
}

/**
 * ★ 该形态【独有的】档案片段（其它形态没有的）⇒ 只用它做归属证据。
 *   ★ 共有的片段（age 约30岁 / 古旧深色宽袖长袍）不能当归属证据 ⇒ 否则一件 traits 两边都命中 ⇒ 永远归属不清。
 */
export function distinctiveAppearanceSegments(
  characters: PhysicalFormCharacter[],
  target: PhysicalFormCharacter,
): string {
  const mine = String(target?.appearance || '').trim()
  if (!mine) return ''
  const others = characters
    .filter(c => c.id !== target.id)
    .map(c => String(c?.appearance || ''))
    .filter(Boolean)
  const segs = mine
    .split(/[|｜\n]/)
    .map(s => s.trim())
    .filter(Boolean)
  const out: string[] = []
  for (const seg of segs) {
    const colon = seg.indexOf(':')
    const val = (colon >= 0 ? seg.slice(colon + 1) : seg).trim()
    if (!val || val.length < 4) continue
    // 别的形态的档案里也出现的片段 ⇒ 共有 ⇒ 不作归属证据
    const shared = others.some(o => o.includes(val))
    if (shared) continue
    out.push(seg)
  }
  return out.join(' | ')
}

/** ★ 同一维度出现两套互斥取值吗（face 出现两个不同值 ⇒ 会被模型画成两个人） */
export function detectConflictingTraitSets(
  traits: PhysicalFormTrait[],
  keepIndexes: number[],
): boolean {
  const byCategory = new Map<string, Set<string>>()
  for (const i of keepIndexes) {
    const t = traits[i]
    const cat = String(t?.category || '').trim()
    const val = String(t?.value || '').trim()
    if (!cat || !val) continue
    const set = byCategory.get(cat) || new Set<string>()
    set.add(val)
    byCategory.set(cat, set)
  }
  for (const [, vals] of byCategory) {
    if (vals.size >= 2) return true
  }
  return false
}

/** ★ 用角色档案外貌文本重建一套 traits（"gender: 女 | age: 约30岁 | face: …" ⇒ [{category, value}]） */
export function rebuildFromAppearance(characters: PhysicalFormCharacter[]): Array<{ category: string; value: string }> {
  const out: Array<{ category: string; value: string }> = []
  for (const c of characters) {
    const a = String(c.appearance || '').trim()
    if (!a) continue
    for (const seg of a.split(/[|｜\n]/).map(s => s.trim()).filter(Boolean)) {
      const colon = seg.indexOf(':')
      if (colon < 0) continue
      const category = seg.slice(0, colon).trim()
      const value = seg.slice(colon + 1).trim()
      if (!category || !value) continue
      out.push({ category, value })
    }
  }
  return out
}
