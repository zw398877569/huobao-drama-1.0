/**
 * ★ msg-20261214-006 —— 角色提取的【形态拆分判定】纯函数 (零 import · 零 I/O · 零 DB)
 *
 * 【问题】(ep42 画皮女)
 *   同一实体有三段可辨识形态: 巷子段「鬼形态穿人衣不露脸」/ 作画段「人皮态·翠色脸+锯齿」/
 *   披皮后「人形态·铜镜美人脸」; 而 characters 表【一角色一档一张脸】(image_url 全身三视图 +
 *   face_image_url 面部三视图各一列) ⇒ 只有一条"画皮女"且只有翠脸 ⇒ 披皮后段没有活人脸图可用。
 *   且后端无创建角色端点、前端 characterAPI 无 create ⇒ 角色条目只能由拆解的角色提取产生 ⇒
 *   必须在【提取阶段】就拆出形态条目。
 *
 * 【拆分判据】(AC1, 保守: 两条【同时】满足才拆, 否则保持现状 ⇒ 其它剧本提取结果零变化)
 *   (a) 剧本里存在明确的【形态切换点】(镜级切换: 披皮/变身/显形…) ⇒ 每个形态条目都要给出切换点证据;
 *   (b) 两侧外貌【显著互斥】⇒ 存在某个维度(category)上两侧都有取值, 但取值的特征词互不重叠
 *       (例: 鬼形态 face="翠色鬼脸, 满口锯齿" vs 人形态 face="铜镜里的美人脸, 眉眼描得极好")。
 *
 * ★ 判定只吃【提取产物本身】(候选条目 + 切换点证据 + permanent_traits) ⇒ 可离线断言, 不依赖生产库。
 */

/** 提取阶段的一个角色候选条目 */
export interface CharacterFormCandidate {
  name: string
  /** 同一实体的基准名（形态条目才有; 普通角色为空） */
  formOf?: string | null
  /** 形态标签（如 鬼形态 / 人形态） */
  formLabel?: string | null
  /** 剧本里的形态切换点证据（镜级切换: 披皮/变身/显形…） */
  formSwitchEvidence?: string | null
  /** permanent_traits（用于判『外貌显著互斥』） */
  traits?: Array<{ category: string; value: string }> | null
  /** 该条目的描述（形态特征写这里） */
  description?: string | null
}

export interface FormSplitGroup {
  /** 基准实体名 */
  base: string
  /** 该组内的条目名 */
  names: string[]
  /** 是否判定为『应拆成多个角色条目』 */
  split: boolean
  /** 判定依据（可查: 为什么不拆 / 凭什么拆） */
  reason: string
}

export interface CharacterFormSplitDecision {
  /** 最终保留的条目（形态条目被判不拆时会被合并回基准条目 ⇒ 只剩基准那条） */
  kept: CharacterFormCandidate[]
  /** 被合并掉的形态条目（附原因） */
  merged: Array<{ name: string; reason: string }>
  /** 每个基准实体的判定 */
  groups: FormSplitGroup[]
}

/** 形态条目的名字: <基准名>·<形态标签>（AC3 命名可区分; 由代码层拼, 不靠 LLM 自由命名） */
export function formVariantName(base: string, label: string): string {
  const b = String(base || '').trim()
  const l = String(label || '').trim()
  if (!b || !l) return b || l
  return `${b}·${l}`
}

/**
 * 取值里的特征词。
 *   ★ 中文按【2-gram】切 (不是整段当一个词): 否则 "黑色长发贴面" 与 "黑色长发垂落"
 *     会被当成两个互不相干的整串 ⇒ 互斥判据过松（曾把明显同源的两种形态判成互斥）。
 *   拉丁词按整词, 长度 ≥2; 单字（如『脸』）不算特征词。
 */
function featureTerms(text: string): Set<string> {
  const out = new Set<string>()
  const s = String(text || '')
  for (const run of s.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    for (let i = 0; i + 2 <= run.length; i++) out.add(run.slice(i, i + 2))
  }
  for (const m of s.match(/[A-Za-z][A-Za-z0-9-]{1,}/g) || []) out.add(m.toLowerCase())
  return out
}

/** 两侧在某个维度上取值【互斥】(特征词不重叠) */
function traitsMutuallyExclusive(a: CharacterFormCandidate, b: CharacterFormCandidate): boolean {
  const byCat = (c: CharacterFormCandidate) => {
    const m = new Map<string, string>()
    for (const t of c.traits || []) {
      if (!t || !t.category) continue
      m.set(String(t.category), `${m.get(String(t.category)) || ''} ${t.value || ''}`.trim())
    }
    return m
  }
  const ma = byCat(a)
  const mb = byCat(b)
  for (const [cat, va] of ma) {
    const vb = mb.get(cat)
    if (!vb) continue
    const ta = featureTerms(va)
    const tb = featureTerms(vb)
    if (!ta.size || !tb.size) continue
    let shared = false
    for (const t of ta) if (tb.has(t)) { shared = true; break }
    if (!shared) return true
  }
  return false
}

/** 是否是一个『形态条目』（有基准名 + 形态标签） */
export function isFormVariant(c: CharacterFormCandidate): boolean {
  return !!(String(c?.formOf || '').trim() && String(c?.formLabel || '').trim())
}

/**
 * ★ R1 (qa-20261214-006 返工): 条目的【身份键】。
 *   ★ 形态条目的身份 = form_of + form_label —— 【不得依赖 LLM 是否自己拼了名字】:
 *     提示词明确要求 LLM 把 name 填成【基准角色名】(最终名字由代码层拼), 若去重键用 name,
 *     同名的形态条目会被静默吞掉 ⇒ 拆不出来（QA 复现）。
 *   普通角色条目的身份 = 它的名字。
 */
export function formCandidateKey(c: CharacterFormCandidate): string {
  if (isFormVariant(c)) {
    return `form:${String(c.formOf || '').trim()}|${String(c.formLabel || '').trim()}`
  }
  return `char:${String(c?.name || '').trim()}`
}

/**
 * ★ 2026-12-17 (piweb 修改): 不拆时若【没有普通基准条目】, 用第一个形态条目合成一条。
 *   背景: LLM 可能只输出 form 条目 (name 填基准名 + form_of/form_label), 不给普通条目;
 *   旧实现在这种情况下 addKept(null) ⇒ 角色被静默丢弃 (线上画皮女没入库)。
 *   ★ 合成后 form_of / form_label / form_switch_evidence 全部清掉 ⇒ 它就是一条普通角色条目。
 */
function synthesizeBaseEntryFromVariant(base: string, v?: CharacterFormCandidate | null): CharacterFormCandidate | null {
  if (!v) return null
  const name = String(base || v.name || '').trim()
  if (!name) return null
  return { ...v, name, formOf: null, formLabel: null, formSwitchEvidence: null }
}

/**
 * ★ AC1: 判定每个基准实体该【拆成多个角色条目】还是【保持一条】。
 *   ★ 保守: 拆的前提是 (a) 每个形态条目都有形态切换点证据 且各证据互不相同,
 *     (b) 任意两个形态条目的外貌【显著互斥】; 任一条不满足 ⇒ 整组不拆（形态条目被合并回基准条目）。
 */
export function decideCharacterFormSplit(candidates: CharacterFormCandidate[]): CharacterFormSplitDecision {
  const list = (candidates || []).filter(Boolean)
  const groups = new Map<string, CharacterFormCandidate[]>()
  const standalone: CharacterFormCandidate[] = []
  for (const c of list) {
    if (isFormVariant(c)) {
      const base = String(c.formOf || '').trim()
      const arr = groups.get(base) || []
      arr.push(c)
      groups.set(base, arr)
    } else {
      standalone.push(c)
    }
  }
  // ★ 普通角色条目 (没有形态声明) 原样保留 ⇒ 其它剧本的提取结果零变化
  //   ★ 按【身份键】去重 (R1): 形态条目按 form_of+form_label ⇒ LLM 把 name 填成基准名也不会被吞
  const keptByKey = new Map<string, CharacterFormCandidate>()
  const addKept = (c?: CharacterFormCandidate | null) => {
    if (!c) return
    const key = formCandidateKey(c)
    if (!keptByKey.has(key)) keptByKey.set(key, c)
  }
  for (const c of standalone) addKept(c)
  const merged: Array<{ name: string; reason: string }> = []
  const groupOut: FormSplitGroup[] = []
  for (const [base, variants] of groups) {
    const baseEntry = list.find(c => !isFormVariant(c) && String(c.name || '').trim() === base) || null
    const names = [baseEntry?.name || base, ...variants.map(v => v.name)]
    // (a) 形态切换点证据
    const evidences = variants.map(v => String(v.formSwitchEvidence || '').trim())
    const hasEvidence = evidences.every(e => e.length > 0) && new Set(evidences).size === evidences.length
    // (b) 外貌显著互斥
    let exclusive = true
    for (let i = 0; i < variants.length; i++) {
      for (let j = i + 1; j < variants.length; j++) {
        if (!traitsMutuallyExclusive(variants[i], variants[j])) { exclusive = false }
      }
    }
    const split = hasEvidence && exclusive
    const reason = split
      ? '满足拆分判据: (a) 各形态都有互不相同的形态切换点证据 (b) 两侧外貌显著互斥'
      : (!hasEvidence
        ? '不满足拆分判据 (a): 形态切换点证据缺失或重复 ⇒ 合并回一条'
        : '不满足拆分判据 (b): 两侧外貌没有显著互斥维度 ⇒ 合并回一条')
    groupOut.push({ base, names, split, reason })
    if (split) {
      addKept(baseEntry)
      for (const v of variants) addKept(v)
    } else {
      // 保守: 形态条目合并回基准条目（只保留基准那条 ⇒ 行为与拆分前一致）
      // ★ 2026-12-17 (piweb 修改) 修真实事故: LLM 只给了【形态条目】、没给普通基准条目时,
      //   baseEntry === null ⇒ addKept(null) 什么也不做, 而 variants 又被丢弃
      //   ⇒ 【整个角色静默消失】。线上实例: drama36/ep43 用 qwen3.8-max 提取, LLM 只给了
      //   两条 form 条目 (画皮女 鬼形态 / 人形态), 判据不满足 ⇒ 画皮女根本没入库 (只存下王生)。
      //   修法: 没基准条目时, 用第一个形态条目【合成】一条普通角色条目 (去掉 form_* 声明)。
      addKept(baseEntry ?? synthesizeBaseEntryFromVariant(base, variants[0]))
      for (const v of variants) merged.push({ name: v.name, reason })
    }
  }
  // 保留原有顺序: 基准条目 + 形态条目按输入顺序（★ 按身份键排序, 不用 name ⇒ 同名也不乱）
  const order = new Map<string, number>()
  list.forEach((c, i) => order.set(formCandidateKey(c), i))
  const kept = [...keptByKey.values()]
  kept.sort((a, b) => (order.get(formCandidateKey(a)) ?? 0) - (order.get(formCandidateKey(b)) ?? 0))
  return { kept, merged, groups: groupOut }
}

/** ★ AC3: permanent_traits 里不该出现『仅某段可见』这类剧情状态 ⇒ 挪到 description */
const SEGMENT_ONLY_PATTERN = /仅.{0,8}(段|镜|集|场)|只在.{0,8}(段|镜|集|场)|某段|某几镜|某几集|尚未入画|不露脸/

export interface TraitScrubResult {
  traits: Array<{ category: string; value: string }>
  /** 被挪出 traits 的描述（进 description） */
  moved: string[]
}

/** 把『仅某段可见』这类剧情状态从 permanent_traits 里挪出来 */
export function scrubSegmentOnlyTraits(
  traits: Array<{ category: string; value: string }> | null | undefined,
): TraitScrubResult {
  const keep: Array<{ category: string; value: string }> = []
  const moved: string[] = []
  for (const t of traits || []) {
    if (!t || !t.category) continue
    const value = String(t.value || '').trim()
    if (!value) continue
    if (SEGMENT_ONLY_PATTERN.test(value)) { moved.push(value); continue }
    keep.push({ category: String(t.category), value })
  }
  return { traits: keep, moved }
}

/** ★ PM 补充口径 (msg-20261214-006): 提取工具交给我们的【原始条目】形态（name 裸 z.string()） */
export interface CharacterFormInput {
  name?: string | null
  role?: string | null
  description?: string | null
  personality?: string | null
  permanent_traits?: Array<{ category: string; value: string }> | null
  permanent_outfit?: string[] | null
  form_of?: string | null
  form_label?: string | null
  form_switch_evidence?: string | null
}

/** 生效的角色条目（落库用） */
export interface EffectiveCharacterEntry {
  name: string
  role: string
  description: string
  personality: string
  permanent_traits: Array<{ category: string; value: string }>
  permanent_outfit: string[]
  /** 是不是形态条目 */
  isForm: boolean
  /** 形态标签（形态条目才有） */
  formLabel: string | null
  /** 形态切换点证据（形态条目才有） */
  formSwitchEvidence: string | null
}

export interface EffectiveCharacterEntriesResult {
  /** 生效条目（名字已由代码层拼好） */
  entries: EffectiveCharacterEntry[]
  /** 被合并掉的形态条目（附原因） */
  merged: Array<{ name: string; reason: string }>
  /** 每个基准实体的判定 */
  groups: FormSplitGroup[]
}

/**
 * ★ 真实链路的映射（提取工具直接用它 ⇒ 断言能跑同一条链路）:
 *   ① 形态条目的【最终名字由代码层拼】(`<基准名>·<形态标签>`) ⇒ LLM 填的 name 被【忽略】,
 *      形态后缀不靠 LLM 自觉 (PM 补充口径 ①);
 *   ② 形态条目的【身份/去重依据】= form_of + form_label ⇒ 与 LLM 是否拼名无关 (PM 补充口径 ②);
 *   ③ 形态切换证据与形态特征写 description; 『仅某段可见』这类剧情状态从 permanent_traits 挪出 (AC3)。
 */
export function buildEffectiveCharacterEntries(input: CharacterFormInput[]): EffectiveCharacterEntriesResult {
  const list = (input || []).filter(Boolean)
  const candidates: CharacterFormCandidate[] = list.map((c: any) => ({
    name: String(c.name || '').trim(),
    formOf: c.form_of ?? null,
    formLabel: c.form_label ?? null,
    formSwitchEvidence: c.form_switch_evidence ?? null,
    traits: Array.isArray(c.permanent_traits) ? c.permanent_traits : null,
    description: c.description ?? null,
  }))
  const decision = decideCharacterFormSplit(candidates)
  const entries: EffectiveCharacterEntry[] = []
  for (const kept of decision.kept) {
    const src = list.find((c: any) => {
      const sameForm = isFormVariant(kept)
        ? String(c.form_of || '').trim() === String(kept.formOf || '').trim()
          && String(c.form_label || '').trim() === String(kept.formLabel || '').trim()
        : String(c.name || '').trim() === String(kept.name || '').trim()
      return sameForm
    }) || (kept as any)
    const form = isFormVariant(kept)
    // ★ 形态条目: 名字【由代码层拼】⇒ LLM 写的 name 被忽略（形态后缀不靠 LLM 自觉）
    const name = form
      ? formVariantName(String(kept.formOf || '').trim(), String(kept.formLabel || '').trim())
      : String(src.name || '').trim()
    const scrubbed = scrubSegmentOnlyTraits(Array.isArray(src.permanent_traits) ? src.permanent_traits : null)
    const parts = [String(src.description || '').trim()]
    if (form) {
      const ev = String(kept.formSwitchEvidence || '').trim()
      if (ev) parts.push(`[形态切换]: ${ev}`)
    }
    for (const mv of scrubbed.moved) parts.push(`[形态特征·仅本形态]: ${mv}`)
    entries.push({
      name,
      role: String(src.role || ''),
      description: parts.filter(Boolean).join(' / '),
      personality: String(src.personality || ''),
      permanent_traits: scrubbed.traits,
      permanent_outfit: Array.isArray(src.permanent_outfit) ? src.permanent_outfit : [],
      isForm: form,
      formLabel: form ? String(kept.formLabel || '').trim() : null,
      formSwitchEvidence: form ? String(kept.formSwitchEvidence || '').trim() : null,
    })
  }
  return { entries, merged: decision.merged, groups: decision.groups }
}

/** ★ msg-20261214-008: 形态拆分的【结局分类】—— 让"没产出候选"与"被判据合并掉"两件事可区分、可查。 */
export type FormSplitOutcome =
  | 'no-candidates'          // ★ LLM 压根没提形态候选（提取阶段就没拆）
  | 'merged-not-qualifying'   // ★ 候选提了，但没通过保守判据 ⇒ 被合并回基准条目
  | 'split'                  // ★ 拆成了多个形态条目

export interface FormSplitOutcomeInput {
  groups?: FormSplitGroup[]
  merged?: Array<{ name: string; reason: string }>
  entries?: unknown[]
}

/** 按判定结果分类（AC2/AC3: 定位必须能分辨是哪一层丢了形态条目） */
export function classifyFormSplitOutcome(input: FormSplitOutcomeInput): FormSplitOutcome {
  const hasFormGroup = (input.groups || []).some(g => (g.names || []).length > 1)
  if (!hasFormGroup) return 'no-candidates'
  if ((input.merged || []).length > 0) return 'merged-not-qualifying'
  return 'split'
}
