// ★ msg-20261205-016 项2 —— 拆解链路产镜级道具关联 (纯函数, 零 import)
//
// 【为什么需要它】
//   全代码库只有两处写 storyboard_props: 前端「关联道具」按钮 (routes/storyboards.ts)
//   与重拆时复制旧关联 (services/storyboard-split.ts) —— 拆解链路 step1/2/3 从不产关联。
//   ⇒ ④ 的 23 个道具只挂到集上 (episode_props), 镜级关联 0 条 ⇒
//     ① 道具参考图链路空转 (前端 collectShotPropAssets 无关联时走 3-gram 文本兜底,
//        而 23 个道具 image_url 全空 ⇒ 兜底也没图)
//     ② 道具表面文字注入不生效 (routes/images.ts 的 screen_text 只取显式关联的道具)
//        ⇒ 工牌上的「007」这类剧情关键文字不会被点名。
//
// 【本模块解决什么】
//   用【本地确定性规则】把本集道具关联到本集镜头 —— 零 LLM 调用、零网络、零扣费。
//   ★ 纯函数 + 零 import ⇒ 断言台可离线机械判定 (AC5)。
//
// 【规则为什么不用 3-gram —— 知识库 huobao-drama-prop-shotboard-association.md 的实测教训】
//   ① 只看【画面描述 + 动作】(画面里有什么), 不看 result (收尾状态) / image_prompt
//      (里面塞着角色外貌档案 —— 客服档案里的「工牌挂绳」会让每个有客服的镜都命中工牌,
//       这正是历史上 3-gram 假阳性的主因) / dialogue / atmosphere。
//   ② 只认【道具名的前缀或后缀】这种对齐片段, 不认 3-gram 那种任意滑窗
//      —— 任意滑窗会拿 "501" 这种纯数字去命中订单备注里的 "501"。
//      片段里必须含 ≥2 个汉字 ⇒ 纯数字片段永远匹配不上。
//   ③ 前缀片段必须【紧跟头部名词】(中间最多隔 2 个字符):
//      「排班屏」vs「排班小屏」✓ (隔 1 字) / 「话务屏」vs「话务工位…」✗ (隔 3 字)。
//   ④ 同名不同物时【更具体的道具名优先】: 文本里的「新工牌」归道具「新工牌0108」,
//      不再顺手挂到笼统的「007工牌」上 (限定词 新/旧 冲突裁决)。
//
// 【匹配判定】
//   道具名先归一: 去编号前缀 ("007工牌" → "工牌") / 去编号后缀 ("新工牌0108" → "新工牌")
//   / 拆复合名 ("转接键与升级键" → "转接键" + "升级键")。
//   然后拿归一名去镜头文本里找对齐片段:
//     ① 全名 ② 后缀 (对象核心, ≥2 汉字) ③ 前缀 + 紧跟的头部名词 (≥2 汉字前缀)。

export interface PropCandidate {
  id: number
  name: string
}

export interface ShotTextCandidate {
  shotNumber: number
  /** 本镜【画面里有什么】的文本 —— 只给 description + action */
  text: string
}

export interface ShotVisualFields {
  description?: string | null
  action?: string | null
}

/**
 * 本镜【画面里有什么】的文本 —— 只取 description (画面描述) + action (动作)。
 * ★ 不含 result (收尾状态) / image_prompt (里面塞着角色外貌档案) / dialogue / atmosphere
 *   —— 知识库 huobao-drama-prop-shotboard-association.md 的实测结论: 拿那些字段猜画面内容必然误判
 *   (历史上 3-gram 假阳性的主因就是 image_prompt 里的角色档案)。
 */
export function buildShotVisualText(shot: ShotVisualFields): string {
  return `${shot.description || ''} ${shot.action || ''}`.trim()
}

export interface PropShotMatch {
  propId: number
  propName: string
  /** 命中的那个对齐片段 (便于离线核对) */
  matchedText: string
}

export interface PropShotAssociation {
  shotNumber: number
  propIds: number[]
  matches: PropShotMatch[]
}

/** 新/旧 —— 唯一一组会互相矛盾的外貌限定词 (同一张卡不可能既新又旧) */
const CONTRAST_QUALIFIERS = ['新', '旧']

/** 前缀片段与头部名词之间最多允许隔几个字符 (「排班小屏」= 隔 1 个) */
const MAX_PREFIX_HEAD_GAP = 2

/** 命中详情 (给跨道具冲突裁决用) */
interface CanonicalMatch {
  /** 命中的证据文本 */
  span: string
  /** 片段在 canonical 里的起始下标 */
  canonicalIndex: number
  /** 片段在文本里的起始下标 */
  textIndex: number
}

/** 汉字个数 (CJK 统一表意文字) */
export function cjkLength(text: string | null | undefined): number {
  if (!text) return 0
  let n = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) || 0
    if (code >= 0x4e00 && code <= 0x9fff) n++
  }
  return n
}

/** 复合道具名拆开: "转接键与升级键" → ["转接键", "升级键"] */
export function splitCompositePropName(name: string | null | undefined): string[] {
  const raw = (name || '').trim()
  if (!raw) return []
  const parts = raw
    .split(/[与和、，,/／＋+]/)
    .map(p => p.trim())
    .filter(Boolean)
  return parts.length ? parts : [raw]
}

/** 去编号前缀: "007工牌" → "工牌"; "A007工单小票" → "工单小票" */
export function stripLeadingCode(name: string): string {
  let out = (name || '').trim()
  for (;;) {
    const m = out.match(/^([A-Za-z]{0,3}[-_]?\d+[A-Za-z]{0,2})(?=[\u4e00-\u9fff])/)
    if (!m) break
    out = out.slice(m[1].length).trim()
  }
  return out
}

/** 去编号后缀: "新工牌0108" → "新工牌" */
export function stripTrailingCode(name: string): string {
  return (name || '').trim().replace(/\d+[A-Za-z]*$/, '').trim()
}

/**
 * 道具名的归一形态 (可能有多个: 复合名拆开后每个部件各一个)。
 * ★ 归一只动【编号】, 不动汉字 —— 汉字部分原样保留, 匹配时才做片段对齐。
 */
export function canonicalPropNames(name: string | null | undefined): string[] {
  const out: string[] = []
  for (const part of splitCompositePropName(name)) {
    const noLeading = stripLeadingCode(part)
    const variants = [part, noLeading, stripTrailingCode(noLeading)]
    for (const v of variants) {
      const trimmed = v.trim()
      if (!trimmed) continue
      if (cjkLength(trimmed) < 2) continue
      if (!out.includes(trimmed)) out.push(trimmed)
    }
  }
  return out
}

/**
 * 归一名的后缀片段 (对象核心: 客服耳麦 → 耳麦 / 转接计数区 → 计数区), 长片段优先。
 */
export function propSuffixSpans(canonical: string): string[] {
  const spans: string[] = []
  for (let len = canonical.length - 1; len >= 2; len--) {
    const suf = canonical.slice(canonical.length - len)
    if (cjkLength(suf) >= 2) spans.push(suf)
  }
  return spans
}

/**
 * 归一名的前缀片段 (限定词部分), 长片段优先。
 */
export function propPrefixSpans(canonical: string): string[] {
  const spans: string[] = []
  for (let len = canonical.length - 1; len >= 2; len--) {
    const pre = canonical.slice(0, len)
    if (cjkLength(pre) >= 2) spans.push(pre)
  }
  return spans
}

/** 新/旧 限定词冲突? (canonical 里的限定词 vs 文本里的限定词) */
function contradicts(
  span: string,
  canonicalIndex: number,
  textIndex: number,
  canonical: string,
  text: string,
): boolean {
  const canonBefore = canonicalIndex > 0 ? canonical[canonicalIndex - 1] : ''
  const canonAfter = canonical[canonicalIndex + span.length] || ''
  const textBefore = textIndex > 0 ? text[textIndex - 1] : ''
  const textAfter = text[textIndex + span.length] || ''
  if (CONTRAST_QUALIFIERS.includes(canonBefore) && CONTRAST_QUALIFIERS.includes(textBefore) && canonBefore !== textBefore) return true
  if (CONTRAST_QUALIFIERS.includes(canonAfter) && CONTRAST_QUALIFIERS.includes(textAfter) && canonAfter !== textAfter) return true
  return false
}

/**
 * 前缀片段 + 紧跟的头部名词:
 *   「排班屏」的 "排班" 后面隔 ≤2 个字符找到 "屏" → 「排班小屏」✓
 *   「话务屏」的 "话务" 后面隔 3 个字符才到 "屏" → 「话务工位…屏幕光」✗
 */
function matchPrefixWithHead(canonical: string, prefix: string, text: string): CanonicalMatch | null {
  const head = canonical.slice(prefix.length)
  if (!head) return null
  let idx = text.indexOf(prefix)
  while (idx >= 0) {
    const headStart = idx + prefix.length
    for (let gap = 0; gap <= MAX_PREFIX_HEAD_GAP; gap++) {
      const at = headStart + gap
      if (text.startsWith(head, at)) {
        return { span: text.slice(idx, at + head.length), canonicalIndex: 0, textIndex: idx }
      }
    }
    idx = text.indexOf(prefix, idx + 1)
  }
  return null
}

/**
 * 道具归一名在本镜文本里命中了吗? 命中返回详情, 没命中返回 null。
 * ★ 确定性: 同样输入永远同样输出 (不依赖时间/随机/网络)。
 */
export function matchCanonical(canonical: string, text: string | null | undefined): CanonicalMatch | null {
  if (!canonical || !text) return null
  if (cjkLength(canonical) < 2) return null

  // ① 全名
  let fullIdx = text.indexOf(canonical)
  while (fullIdx >= 0) {
    if (!contradicts(canonical, 0, fullIdx, canonical, text)) {
      return { span: canonical, canonicalIndex: 0, textIndex: fullIdx }
    }
    fullIdx = text.indexOf(canonical, fullIdx + 1)
  }

  // ② 后缀 = 对象核心 (证据比前缀可靠 → 先试)
  for (const span of propSuffixSpans(canonical)) {
    const canonicalIndex = canonical.length - span.length
    let idx = text.indexOf(span)
    while (idx >= 0) {
      if (!contradicts(span, canonicalIndex, idx, canonical, text)) {
        return { span, canonicalIndex, textIndex: idx }
      }
      idx = text.indexOf(span, idx + 1)
    }
  }

  // ③ 前缀 + 紧跟的头部名词
  for (const prefix of propPrefixSpans(canonical)) {
    const hit = matchPrefixWithHead(canonical, prefix, text)
    if (hit) return hit
  }
  return null
}

/**
 * 道具归一名在本镜文本里命中了吗? 命中返回片段, 没命中返回 null。
 */
export function matchPropInText(canonical: string, text: string | null | undefined): string | null {
  return matchCanonical(canonical, text)?.span ?? null
}

/** 文本里命中片段前面那个字是不是 新/旧 限定词 */
function qualifierBefore(text: string, textIndex: number): string {
  return textIndex > 0 ? text[textIndex - 1] : ''
}

/**
 * 把本集道具关联到本集镜头。
 * ★ props 必须是【本集道具】(episode_props) —— 不跨集串 (与 storyboard_props 的既有口径一致)。
 * ★ 返回按入参顺序排列, 同样输入两次跑出完全一样的结果 (AC4 确定性)。
 */
export function associatePropsToShots(
  props: PropCandidate[],
  shots: ShotTextCandidate[],
): PropShotAssociation[] {
  const out: PropShotAssociation[] = []
  for (const shot of shots) {
    // ① 每个道具取第一个命中的归一名
    const hits: Array<{
      propId: number
      propName: string
      canonical: string
      match: CanonicalMatch
    }> = []
    for (const prop of props) {
      for (const canonical of canonicalPropNames(prop.name)) {
        const match = matchCanonical(canonical, shot.text)
        if (match) {
          hits.push({ propId: prop.id, propName: prop.name, canonical, match })
          break
        }
      }
    }
    if (hits.length === 0) continue

    // ② 同名不同物裁决: 文本里的「新工牌」归道具「新工牌0108」, 不再顺手挂到笼统的「007工牌」
    //    —— 本镜若已有【带同一限定词的道具】命中, 则不带该限定词的道具让位。
    const qualifiedHits = hits.filter(h => CONTRAST_QUALIFIERS.some(q => h.canonical.includes(q)))
    const kept = hits.filter(h => {
      const q = qualifierBefore(shot.text, h.match.textIndex)
      if (!CONTRAST_QUALIFIERS.includes(q)) return true
      if (h.canonical.includes(q)) return true
      const sameQualifierExists = qualifiedHits.some(
        other => other.propId !== h.propId && other.canonical.includes(q),
      )
      return !sameQualifierExists
    })

    out.push({
      shotNumber: shot.shotNumber,
      propIds: kept.map(h => h.propId),
      matches: kept.map(h => ({
        propId: h.propId,
        propName: h.propName,
        matchedText: h.match.span,
      })),
    })
  }
  return out
}
