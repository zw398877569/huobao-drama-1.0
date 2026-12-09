/**
 * ★ msg-20261209-040: 生图【正向 prompt】的『反向清单型措辞』剥离 + 道具档案『用途描述』剥离
 *
 * 本文件是【纯函数模块】: 零 import / 零 IO / 零网络 / 零 DB
 *   ⇒ scripts/assert/assert-image-prompt-negative-channel-040.ts 可以直接 import 它离线断言。
 *
 * 【为什么需要它】(PM 单 msg-20261209-040 硬证据)
 *   ① 反向清单型措辞 (no people / no characters / no human figures / no silhouettes /
 *      no human body parts / no text / no watermark …) 被写进了【正向 prompt】——
 *      在正向通道里反复向模型提及【被排除的对象】。
 *      实测: drama 33 ep40 镜 #01 的 prompt 明写 'no people', 画面却出了一张完整鬼脸。
 *   ② 道具档案里的【用途 / 剧情经过】描述被当成画面内容进了道具图 prompt
 *      ⇒ 道具『羊毫彩笔』(props id=108) 的参考图里画出了一张人脸
 *      ⇒ 引用该道具图的镜头再把脸带进画面 (ep40 镜 #01 / #02)。
 *
 * 【两条独立的出口】
 *   - stripNegativeListPhrases()   —— 通用: 剥正向 prompt 里的反向清单型措辞 (阴性清单)
 *   - stripPropUsageDescription()  —— 只作用道具图入口: 剥道具档案里的『用途 / 剧情』描述
 *
 * 【★ 口径: 哪些剥、哪些明确不剥】
 *   剥   = 对【people / characters / human figures / human body parts / silhouettes /
 *          text / letters / typography / labels / captions / annotations / signage /
 *          watermark / logos】的否定形式
 *   不剥 = ① 构图约束 (empty background / empty environment / architecture and furnishings only /
 *          no furniture in background / no one sitting or standing / no human activity …)
 *          ② 剧情性否定描述 (no visible outer garment / clothing is concealed beneath the skin …)
 *          ③ 镜级主体描述 (笔尖按在人皮眉骨上 —— 那正是那一镜要拍的东西)
 *
 * 【★ 为什么『不剥』清单比『剥』清单更重要】
 *   剥错了 = 把「画面里没有 X」的信息弄丢 ⇒ 模型自己编一个 X 出来 ⇒ 正是本单要治的病。
 *   所以判定顺序 = 【先查不剥名单, 再查剥名单】, 拿不准的一律【不剥】。
 */

/**
 * ★ 明确【不剥】的措辞 (构图约束 / 剧情性否定) —— 判定时【优先】于下面的剥除名单。
 *   命中其中任意一个子串 ⇒ 整条短语保留。
 */
export const NEGATIVE_LIST_KEEP_PHRASES: string[] = [
  // 构图约束
  'empty background',
  'empty environment',
  'empty room',
  'empty set',
  'architecture and furnishings only',
  'furniture',
  'background',
  'environment',
  'no room',
  'no street',
  'no outdoor scenery',
  // ★ PM 单列明要保留的两条 (AC1 与『不许误伤』段在这一句上有出入 —— 见 docs 备注)
  'one sitting or standing',
  'human activity',
  // 剧情性否定描述 (画面内容本身)
  'visible outer garment',
  'visible garment',
  'concealed beneath',
  'covered by',
]

/**
 * ★ 反向清单型措辞的【目标对象】(PM 单定死) —— 只对下列对象的否定形式才会被剥。
 *   目标串里可以带前置修饰词 (no any people / no visible text / no watermark …) ⇒
 *   判定时按【是否包含目标词】而不是【是否等于目标词】。
 */
export const NEGATIVE_LIST_TARGETS: string[] = [
  // 人 / 人物
  'people',
  'persons',
  'person',
  'characters',
  'character',
  'human figures',
  'human figure',
  'human bodies',
  'human body',
  // ★ human body parts 的具体形式 (属于同一类)
  'hands',
  'fingers',
  'arms',
  'shoulder',
  'face',
  // 剪影
  'silhouettes',
  'silhouette',
  // 画面文字类
  'text',
  'letters',
  'typography',
  'labels',
  'captions',
  'annotations',
  'signage',
  'watermark',
  'logos',
]

/** 否定前缀 —— 命中才可能是反向清单型措辞 */
const NEGATIVE_PREFIX_RE = /^(?:no|without|not|absent\s+of|free\s+of|zero|neither|nor)\s+/i

export interface NegativeListStripResult {
  /** 处理后的文本 */
  text: string
  /** 被剥掉的短语原文 (便于复盘: 到底剥了哪些) */
  stripped: string[]
  /** 被保留的【否定型但不是反向清单】的短语 (明确不剥的, 便于复盘) */
  kept: string[]
}

/**
 * 判断一个短语是不是【反向清单型措辞】。
 * 判定顺序 = ① 不剥名单优先 ② 再看目标对象。
 */
export function isNegativeListPhrase(phrase: string): boolean {
  const raw = String(phrase || '').trim()
  if (!raw) return false
  const m = NEGATIVE_PREFIX_RE.exec(raw)
  if (!m) return false
  const target = raw.slice(m[0].length).trim().toLowerCase()
  if (!target) return false
  // ① 不剥名单优先 (构图约束 / 剧情性否定 / PM 点名保留的)
  for (const keep of NEGATIVE_LIST_KEEP_PHRASES) {
    if (target.includes(keep.toLowerCase())) return false
  }
  // ② 目标对象
  for (const t of NEGATIVE_LIST_TARGETS) {
    if (target.includes(t.toLowerCase())) return true
  }
  return false
}

/**
 * 拆分正向 prompt 里的短语 (按逗号 / 分号 / 句号 / 顿号 / 换行), 保留分隔符以便逐字重组。
 */
function splitPhrases(text: string): Array<{ body: string; sep: string }> {
  const out: Array<{ body: string; sep: string }> = []
  // ★ 在【同一个字符串】上迭代 exec —— 不用 rest.slice() 切片:
  //   切片会因【开头的分隔符没被计入匹配】而产生偏移 (实测: '...' 前缀被吞,
  //   后面切出孤立的 'ed' 残片)。body 用 * ⇒ 连续分隔符也能原样保留。
  const re = /([^,;.、。；\n]*)([,;.、。；\n]?)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    out.push({ body: m[1], sep: m[2] || '' })
    if (m[0].length === 0) re.lastIndex++ // 防零宽匹配死循环
  }
  if (out.length === 0 && text) out.push({ body: text, sep: '' })
  return out
}

/**
 * ★ 剥离正向 prompt 里的【反向清单型措辞】。
 *
 * 只处理【短语级】(逗号 / 分号 / 句号 / 顿号 / 换行分隔) 的否定清单 ——
 * 句中的零散否定 (如 'a room with no people in it') 【不动】:
 *   句内删除会留下语法残渣, 而残句比否定词更容易让模型编出被排除的对象。
 *
 * @param prompt 正向 prompt
 * @returns 处理后的文本 + 被剥/被留的短语明细
 */
export function stripNegativeListPhrases(prompt: string): NegativeListStripResult {
  const src = String(prompt || '')
  if (!src.trim()) return { text: src, stripped: [], kept: [] }
  const parts = splitPhrases(src)
  const stripped: string[] = []
  const kept: string[] = []
  const keptBodies: string[] = []
  for (const p of parts) {
    const body = p.body
    const trimmed = body.trim()
    if (!trimmed) { keptBodies.push(body + p.sep); continue }
    if (isNegativeListPhrase(trimmed)) {
      stripped.push(trimmed)
      continue // 不保留这一段 (连同它的分隔符)
    }
    if (NEGATIVE_PREFIX_RE.test(trimmed)) kept.push(trimmed)
    keptBodies.push(body + p.sep)
  }
  let text = keptBodies.join('')
  // 清理: 被剥的位置可能留下 ' , ,' 或首尾逗号
  text = text.replace(/\s*,\s*(?=,)/g, ', ').replace(/^[\s,]+/, '').replace(/[\s,]+$/, '').trim()
  // 连续多个逗号 / 逗号前空格
  text = text.replace(/,\s*,+/g, ', ').replace(/\s+,/g, ',')
  return { text, stripped, kept }
}

/**
 * ★ 把被剥掉的【反向清单型措辞】并进 negative_prompt (逗号分隔, 去重)。
 *
 * 用途 = 正向通道不再提这些被排除的对象, 负词通道统一承担 ⇒
 *   ① 送 provider 的负词里一定含它们 (provider 支持 negative 时)
 *   ② 落库 image_generations.negative_prompt 里也含它们 ⇒ QA 可只读查
 */
export function mergeNegativePrompts(base: string, extra: string[]): string {
  const parts = [...String(base || '').split(/,\s*/), ...(extra || [])]
    .map(s => String(s).trim())
    .filter(Boolean)
  return [...new Set(parts)].join(', ')
}

// ── 道具档案『用途 / 剧情描述』剥离 ─────────────────────────────────────────

/**
 * ★ 判定一个句子是不是道具档案里的【用途 / 剧情经过】描述。
 *
 * 判定依据 (任一命中即判为『用途描述』):
 *   ① 道具被【使用】的代词指代: 用它 / 拿它 / 以此 / 用其 / 将其
 *   ② 明确的用途介词: 用来 / 用于 / 以便
 *   ③ 用途判断句: 是……的工具 / 作为……的道具 / 充当……的媒介
 *   ④ 【人物指代 + 动作】: 她/他 + 握/拿/持/举/攥/捏/完成/画/写/涂
 *
 * ★ 判定不到 ⇒ 【一律保留】(宁可多留一句, 也不能把道具本体特征删掉)。
 */
export function isPropUsageSentence(sentence: string): boolean {
  const s = String(sentence || '').trim()
  if (!s) return false
  if (/(用它|拿它|拿住它|拿在|用其|以其|将其|拿起来|握在|攥着|捏着|举着|挑着|提着)/.test(s)) return true
  if (/(用来|用于|以便|用来画|用来写|用来涂)/.test(s)) return true
  if (/(?:是|作为|充当)[^。；，]{0,14}(?:工具|道具|用品|媒介|载体|材料)/.test(s)) return true
  if (/(?:她|他|它)[^。；，]{0,8}(?:握|拿|持|举|攥|捏|完成|画|写|涂|挑|提)/.test(s)) return true
  return false
}

/**
 * 按【句】切分 (句号 / 分号 / 感叹 / 问号 / 换行) —— 保留分隔符以便逐字重组。
 * ★ 逗号不是句边界 (『描出眉、眼、唇』里的逗号切开会切碎句子)。
 */
function splitSentences(text: string): Array<{ body: string; sep: string }> {
  const out: Array<{ body: string; sep: string }> = []
  // ★ 同 splitPhrases: 在同一个字符串上迭代, 不用切片 (切片偏移会吃掉开头的分隔符)
  const re = /([^。；;!?！？\n]*)([。；;!?！？\n]?)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    out.push({ body: m[1], sep: m[2] || '' })
    if (m[0].length === 0) re.lastIndex++
  }
  if (out.length === 0 && text) out.push({ body: text, sep: '' })
  return out
}

/**
 * ★ qa-20261209-003: 【道具图入口的真实输入】—— route 真正会用的那个字段。
 *
 * ★ 为什么抽成纯函数: 040 单的断言用的是 props.description (中文),
 *   而 route 的优先级是 prompt 优先 (现网 113/113 条 props 的 prompt 都非空 ⇒ 全部走 prompt)
 *   ⇒ 断言绿、线上没修 (假绿)。
 *   ⇒ 【route 与断言共用这一个函数】⇒ 改这里两边同时变, 结构上杜绝再犯。
 *
 * 优先级与 routes/props.ts 改动前逐字一致: prompt → description → name 兜底。
 */
export function resolvePropImageSource(prop: {
  prompt?: string | null
  description?: string | null
  name?: string | null
}): string {
  const p = String(prop?.prompt || '').trim()
  if (p) return p
  const d = String(prop?.description || '').trim()
  if (d) return d
  return `${prop?.name || 'prop'}, product shot, high quality`
}

/**
 * ★ qa-20261209-003: 会让【人物面部】被画出来的措辞 (英文 prop.prompt 的实测形态)。
 *   例: props id=108 的 'a pale sheet of stretched human skin' ⇒ 道具参考图画出一张人皮/人脸。
 *   ★ 用词边界匹配 ⇒ 'surface' 不会被 'face' 命中, 'skinned' 不会被 'skin' 命中。
 */
export const PROP_HUMAN_SURFACE_TERMS: RegExp[] = [
  /\bhuman skin\b/i,
  /\bskin\b/i,
  /\bbrows?\b/i,
  /\beyes\b/i,
  /\blips\b/i,
  /\bface\b/i,
  /\bfacial features\b/i,
  /\bfacial\b/i,
  /\bhuman body\b/i,
]

/**
 * ★ qa-20261209-003: 【依附关系】的起点 —— 道具被搁在/压在某物上的说法。
 *   命中后只剥【从这里到短语末】⇒ 前面若是本体特征 (goat hair bristles ...) 不会被一起删掉。
 *
 * ★ qa-20261209-003 追加: 动词表扩了 (stretched / spread / painted / drawn / smeared …) ——
 *   安全性不靠动词表, 靠下面的【目标词必须出现在依附关系之后】那条。
 */
const PROP_RESTING_ON_RE =
  /\b(?:resting|lying|placed|positioned|propped|set|hovering|draped|laid|held|hung|balanced|perched|stretched|spread|painted|drawn|smeared|slapped|pressed|adhering|attached)\s+(?:on|upon|over|above|across|against|onto|in|at)\b/i

export interface PropUsageStripResult {
  /** 处理后的文本 */
  text: string
  /** 被摘掉的句子原文 */
  stripped: string[]
  /** 保留下来的句子 (道具本体特征) */
  kept: string[]
}

/**
 * ★ qa-20261209-003: 英文短语里的【人体材质 / 面部】措辞剥离。
 *
 * 两级:
 *   ① 若短语里能定位到【依附关系】的起点 (resting on / placed over / draped across …)
 *      ⇒ 只剥【起点 → 短语末】⇒ 前面的本体特征 (goat hair bristles ...) 逐字保留。
 *   ② 定位不到 ⇒ 整个短语剥掉 (它含人体材质词, 又没有可分离的本体部分)。
 *
 * @returns remainder = 留下的部分; stripped = 被剥掉的片段; changed = 有没有剥
 */
export function stripHumanSurfaceFromEnglish(phrase: string): {
  remainder: string
  stripped: string[]
  changed: boolean
} {
  const src = String(phrase || '')
  if (!src.trim()) return { remainder: src, stripped: [], changed: false }
  // ★★ qa-20261209-003 追加 (QA 复算生产库 113 条 props.prompt 后加的收窄):
  //   【只剥『把道具挂在人体物件上』的依附描述】——
  //   ① 定位不到【依附关系起点】⇒ 一律保留 (原兜底分支『整条剥』已删除:
  //      它把 037 HARD 保护的『人皮本体』道具 95/103/109 与工牌/印章的 face 用法 89/59/73/67 全剥了);
  //   ② 定位到了 ⇒ 目标词还必须出现在【依附关系的宾语里】才剥
  //      (否则 'A full human skin sheet laid flat and stretched on an old wooden bed'
  //       里的 'human skin' 是【道具本体】, 该保留)。
  //   ★ 拿不准 ⇒ 保留 (037 的 HARD 保护口径: 'human skin' = 剧情道具本体, 永远不许动)。
  const m = PROP_RESTING_ON_RE.exec(src)
  if (!m) return { remainder: src, stripped: [], changed: false }
  const after = src.slice(m.index + m[0].length)
  const hasSurface = PROP_HUMAN_SURFACE_TERMS.some(re => re.test(after))
  if (!hasSurface) return { remainder: src, stripped: [], changed: false }
  // ★ 只剥依附从句 —— 本体特征留在前面
  const remainder = src.slice(0, m.index).trim().replace(/[,\s]+$/, '')
  return { remainder, stripped: [src.slice(m.index).trim()], changed: true }
}

/**
 * ★ 剥离道具档案 description 里的【用途 / 剧情经过】描述 —— 只作用【道具图入口】。
 *
 * ★ 镜级 prompt 里描述人皮 / 面部局部是【允许且正确】的 (那是那一镜要拍的东西) ——
 *   所以这个函数【只】在 props 的生图入口调用, 镜级链路一字不碰。
 *
 * @param description 道具档案 description (原文)
 * @returns 处理后的文本 + 摘掉/保留的句子明细
 */
export function stripPropUsageDescription(description: string): PropUsageStripResult {
  const src = String(description || '')
  if (!src.trim()) return { text: src, stripped: [], kept: [] }
  const parts = splitSentences(src)
  const stripped: string[] = []
  const kept: string[] = []
  const keptBodies: string[] = []
  for (const p of parts) {
    const body = p.body
    const trimmed = body.trim()
    if (!trimmed) { keptBodies.push(body + p.sep); continue }
    // ① 中文: 句子级判定 (040 单的成果, 逐字不变)
    if (isPropUsageSentence(trimmed)) {
      stripped.push(trimmed)
      continue
    }
    // ② ★ qa-20261209-003: 英文 —— 【句内再按逗号切短语】逐短语判。
    //   ★ 只在句级判会连带剥掉后面所有短语 (实测把 'ink glistening wetly / extreme close-up /
    //     shallow depth of field / …' 全带走了) ⇒ 必须短语级。
    const enParts = splitPhrases(trimmed)
    const enKept: string[] = []
    let enChanged = false
    for (const ep of enParts) {
      const et = ep.body.trim()
      if (!et) { enKept.push(ep.body + ep.sep); continue }
      const er = stripHumanSurfaceFromEnglish(et)
      if (er.changed) {
        enChanged = true
        stripped.push(...er.stripped)
        if (er.remainder.trim()) enKept.push(er.remainder + ep.sep)
        continue
      }
      enKept.push(ep.body + ep.sep)
    }
    if (enChanged) {
      const rem = enKept.join('').replace(/[,\s]+$/, '').trim()
      if (rem) kept.push(rem)
      keptBodies.push(enKept.join(''))
      continue
    }
    kept.push(trimmed)
    keptBodies.push(body + p.sep)
  }
  let text = keptBodies.join('')
  text = text.replace(/\s*,\s*(?=,)/g, ', ').replace(/^[\s,]+/, '').replace(/[\s,]+$/, '').trim()
  return { text, stripped, kept }
}
