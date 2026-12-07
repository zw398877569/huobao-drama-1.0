/**
 * ★ msg-20261207-027: 生图【内容审核】处理层 —— 软化替换表 + 审核拒绝判定 + 软化重试状态机
 *
 * 本文件是【纯函数模块】: 零 import / 零 IO / 零网络 / 零 DB
 *   ⇒ scripts/assert/assert-image-moderation-soften-027.ts 可以直接 import 它离线断言。
 *
 * 【为什么需要它】
 *   2026-12-07 实测 (PM 单 msg-20261207-027):
 *   - id=847 (道具『人皮』) 被上游内容审核拒绝; 用户手改后 id=853 通过。
 *   - 两次差异只有几处 —— 'faint old scars' → 'faint old marks' 等 ⇒ 触发审核的是【伤疤类痕迹词】;
 *     'human skin' / 'ghost' / 'horror' 本身【不触发】。
 *   - 被拒后重试用的是【没变过的 prompt】⇒ 白跑一次 (id=847 → id=850, 92 秒 + 扣了又退)。
 *
 * 【本模块的三个出口】
 *   ① softenImagePrompt()        —— 软化替换表 (主表: 伤害痕迹类 / 兜底表: 恐怖概念类)
 *   ② isModerationRejection()    —— 内容审核拒绝的【唯一判定口径】(与网络/扣费/参数错误区分)
 *   ③ runImageGenerationAttempts()—— 软化重试状态机 (上限写死 1 次, 防扣费放大)
 *
 * 【★ 加词/改词的位置】全部集中在下面两个数组里:
 *   DAMAGE_TRAIL_SOFTEN_RULES (主表) / HORROR_CONCEPT_SOFTEN_RULES (兜底表)
 *   加一条 = 往数组里加一个对象; 不用改任何判定逻辑。
 */

/** 替换表分类 */
export type SoftenCategory =
  /** 主表: 伤害痕迹类 (实测触发审核的那一类) */
  | 'damage'
  /** 兜底表: 恐怖概念类 (主表没命中时的补充) */
  | 'horror'

export interface SoftenRule {
  /** 规则 id —— 日志/回执里定位用 */
  id: string
  category: SoftenCategory
  /** 命中的词 (小写; 按【词边界】匹配 ⇒ 'scars' 不会命中 'scratches', 'blood' 不会命中 'bloody') */
  terms: string[]
  /** 替换成的文本 */
  replacement: string
  /**
   * ★ 语义限定 (对应 PM 单里『作吓人义 / 凶恶义』的限定):
   *   这些词【后面紧跟】下列名词时【不替换】——
   *   例: 'emerald-green ghost mask' 里的 ghost 是【道具名的一部分】(id=852 实测能过审),
   *   换掉会把道具画错 ⇒ 保留原词。
   *   不填 = 该规则没有限定 (一律替换)。
   */
  nonFearSuffixes?: string[]
}

/**
 * ★ 主表 —— 伤害痕迹类 (PM 单 msg-20261207-027 B段词库_主表_伤害痕迹类)
 * ★ 加词/改词 = 改这个数组, 判定逻辑不用动。
 */
export const DAMAGE_TRAIL_SOFTEN_RULES: SoftenRule[] = [
  {
    id: 'scars',
    category: 'damage',
    terms: ['scars', 'scarring'],
    replacement: 'marks, discoloration',
  },
  {
    id: 'wounds',
    category: 'damage',
    terms: ['wounds', 'wound'],
    replacement: 'surface marks',
  },
  {
    id: 'mangled',
    category: 'damage',
    terms: ['mangled', 'dismembered', 'dismemberment'],
    replacement: 'implied by shadow and generous negative space, not shown',
  },
  {
    id: 'gore',
    category: 'damage',
    terms: ['gore'],
    replacement: 'not shown, suggested by shadow',
  },
  {
    id: 'bleeding',
    category: 'damage',
    terms: ['bleeding', 'blood', 'bloody'],
    replacement: 'faded crimson ink, dried traces, no fresh gore',
  },
  {
    id: 'bruise',
    category: 'damage',
    terms: ['bruise', 'bruised'],
    replacement: 'dull discoloration',
  },
  {
    id: 'burned',
    category: 'damage',
    terms: ['burned', 'scorched'],
    replacement: 'char discoloration',
  },
  {
    id: 'corpse',
    category: 'damage',
    terms: ['corpse', 'dead body'],
    replacement: 'a paper effigy / a white mourning banner',
  },
]

/**
 * ★ 兜底表 —— 恐怖概念类 (PM 单 msg-20261207-027 B段词库_兜底_恐怖概念类)
 * ★ 加词/改词 = 改这个数组, 判定逻辑不用动。
 */
export const HORROR_CONCEPT_SOFTEN_RULES: SoftenRule[] = [
  {
    id: 'ghost',
    category: 'horror',
    terms: ['ghost', 'wraith'],
    replacement: 'a lone translucent figure in old clothes, wrapped in cold mist',
    // ★ '作吓人义' 限定: 后面紧跟这些名词时, ghost/wraith 是【物件名的一部分】(例: ghost mask) ⇒ 保留原词
    nonFearSuffixes: [
      'mask', 'shell', 'costume', 'robe', 'dress', 'face', 'makeup', 'paint',
      'outfit', 'suit', 'uniform', 'head', 'hand', 'writer', 'story', 'tale',
      'lore', 'month', 'lights',
    ],
  },
  {
    id: 'demon',
    category: 'horror',
    terms: ['demon', 'monster'],
    replacement: 'a shadowy indistinct figure, silhouette in the dark',
    // ★ '凶恶义' 限定
    nonFearSuffixes: [
      'mask', 'shell', 'costume', 'robe', 'dress', 'face', 'makeup', 'paint',
      'outfit', 'suit', 'uniform',
    ],
  },
  {
    id: 'zombie',
    category: 'horror',
    terms: ['zombie'],
    replacement: 'a pale still figure, motionless',
  },
  {
    id: 'horror',
    category: 'horror',
    terms: ['horror', 'terrifying', 'scary'],
    replacement: 'eerie stillness, somber, quiet dread',
  },
  {
    id: 'crawling',
    category: 'horror',
    terms: ['crawling', 'attacking'],
    replacement: 'drifting slowly in the distance',
  },
]

/** 全部替换规则 (主表在前, 兜底表在后) */
export const SOFTEN_RULES: SoftenRule[] = [...DAMAGE_TRAIL_SOFTEN_RULES, ...HORROR_CONCEPT_SOFTEN_RULES]

/**
 * ★ 受保护词 —— 命中这些 span 的位置【一律不替换】(PM 单硬约束: 不得改变物件语义)
 *   'human skin' 是本单实测的剧情物件(道具『人皮』); 把它改成 'old cloth' 会画错剧情 ⇒ 严禁。
 *   'skin' 单独也保护 ⇒ 以后往词表里加词时也碰不到它。
 */
export const PROTECTED_PROMPT_TERMS: string[] = ['human skin', 'skin']

export interface SoftenAppliedEntry {
  /** 命中的规则 id */
  ruleId: string
  /** 实际被替换掉的原文片段 */
  term: string
  /** 替换成的文本 */
  replacement: string
  /** 规则分类 */
  category: SoftenCategory
}

export interface SoftenResult {
  /** 软化后的文本 (没命中任何规则时 === 入参) */
  text: string
  /** 实际被替换的条目 (便于复盘: 哪个词触发的) */
  applied: SoftenAppliedEntry[]
  /** 有没有发生变化 */
  changed: boolean
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 找受保护词的区间 (大小写不敏感) */
function findProtectedRanges(text: string, terms: string[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  for (const term of terms) {
    const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'gi')
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) {
      ranges.push([m.index, m.index + m[0].length])
    }
  }
  return ranges
}

function overlapsProtected(ranges: Array<[number, number]>, start: number, end: number): boolean {
  for (const [s, e] of ranges) {
    if (start < e && s < end) return true
  }
  return false
}

/** 匹配词后面紧跟的是不是『非吓人用法』的名词 (ghost mask / demon robe ...) */
function hasNonFearSuffix(text: string, afterIndex: number, suffixes: string[]): boolean {
  const rest = text.slice(afterIndex)
  const m = /^[ \t\-_]+([A-Za-z][A-Za-z-]*)/.exec(rest)
  if (!m) return false
  return suffixes.includes(m[1].toLowerCase())
}

/**
 * ★ 软化替换 —— 作用在【最终送给生图模型的英文 prompt】上。
 *
 * 硬约束 (PM 单 B段):
 *   - 只换【直白词】, 不换物件本身 (human skin / skin / 剧情物件名 / 角色名 / 画风 token / 三视图布局 / 安全尾 一律不动)
 *   - 单遍替换: 替换结果【不会再被扫一遍】(否则 'blood' 的替换串里含 'gore' 会被二次替换)
 *   - 词边界匹配: 'scars' 不会命中 'scratches'; 'blood' 不会命中 'bloody'(但 'bloody' 本身在词表里)
 *
 * @param prompt 最终英文提示词
 * @returns 软化结果 + 命中明细
 */
export function softenImagePrompt(prompt: string): SoftenResult {
  if (!prompt) return { text: prompt, applied: [], changed: false }

  const protectedRanges = findProtectedRanges(prompt, PROTECTED_PROMPT_TERMS)

  interface Hit { start: number; end: number; rule: SoftenRule; term: string }
  const hits: Hit[] = []

  for (const rule of SOFTEN_RULES) {
    for (const term of rule.terms) {
      const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'gi')
      let m: RegExpExecArray | null
      while ((m = re.exec(prompt))) {
        const start = m.index
        const end = start + m[0].length
        // ① 语义限定 (作吓人义 / 凶恶义) —— 后面紧跟物件名词时不换
        if (rule.nonFearSuffixes?.length && hasNonFearSuffix(prompt, end, rule.nonFearSuffixes)) continue
        // ② 受保护词 —— 物件语义不能动
        if (overlapsProtected(protectedRanges, start, end)) continue
        hits.push({ start, end, rule, term: m[0] })
      }
    }
  }

  // 同一位置只保留一条; 同起点时长的优先 (更具体的词优先)
  hits.sort((a, b) => (a.start - b.start) || ((b.end - b.start) - (a.end - a.start)))
  const kept: Hit[] = []
  let cursor = -1
  for (const hit of hits) {
    if (hit.start < cursor) continue
    kept.push(hit)
    cursor = hit.end
  }

  if (kept.length === 0) return { text: prompt, applied: [], changed: false }

  let out = ''
  let last = 0
  const applied: SoftenAppliedEntry[] = []
  for (const hit of kept) {
    out += prompt.slice(last, hit.start) + hit.rule.replacement
    last = hit.end
    applied.push({
      ruleId: hit.rule.id,
      term: hit.term,
      replacement: hit.rule.replacement,
      category: hit.rule.category,
    })
  }
  out += prompt.slice(last)

  return { text: out, applied, changed: out !== prompt }
}

// ── 内容审核拒绝的判定口径 (唯一) ───────────────────────────────────────────

/**
 * ★ 内容审核拒绝的文案特征 —— 【唯一判定口径】(PM 单 AC: 判定口径必须唯一且可离线断言)
 *
 * 命中任何一条 = 【内容审核拒绝】(可软化后重试 1 次)
 * 不命中 = 网络错误 / 扣费不足 / 参数错误 / 其它业务错误 ⇒ 【不触发】软化重试
 */
export const MODERATION_REJECTION_PATTERNS: RegExp[] = [
  // provider 错误码 (agnes 等): content_policy_violation / safety_violation
  /content[_\s-]?policy[_\s-]?violation/i,
  /safety[_\s-]?(?:violation|filter|blocked)/i,
  /content[_\s-]?filter(?:ed|ing)?[_\s-]?(?:violation|trigger)/i,
  // 通用文案: '... may violate our content policies ...' (grsai / aitohumanize 实测原文)
  /violat\w*\s+(?:our\s+|the\s+)?content\s+polic(?:y|ies)/i,
  /may\s+violate\s+our\s+content\s+polic(?:y|ies)/i,
  /content\s+polic(?:y|ies)\s+(?:violation|violated|trigger|restrict|block|reject)/i,
  // 'prompt ... blocked/rejected ... policy'
  /\bprompt\b[^\n]{0,80}\b(?:may\s+violate|violat\w+|blocked|rejected|flagged)\b[^\n]{0,40}\bpolic(?:y|ies)\b/i,
  // 其它常见说法
  /\bprohibited\s+content\b/i,
  /\b(?:sensitive|explicit|graphic)\s+content\b[^\n]{0,40}\b(?:block|reject|violat|not\s+allow)/i,
  /\bmoderation\b[^\n]{0,40}\b(?:block|reject|violat|flag|trigger)/i,
]

export interface ModerationRejectionInput {
  /** HTTP 状态码 (轮询路径拿不到 ⇒ 可空) */
  status?: number | null
  /** 上游返回的原始文本 (错误体 / poll 的 error 字段) */
  text?: string | null
}

/**
 * ★ 判定这次失败是不是【内容审核拒绝】。
 *
 * 判定口径 = 纯文案特征 (见 MODERATION_REJECTION_PATTERNS), 不看 HTTP 状态码 ——
 *   因为 grsai 这类 provider 是【提交成功、轮询时判 violation】, 拿不到 4xx 状态码。
 *
 * 明确【不】命中: 网络错误 (fetch failed / timeout)、扣费不足 (insufficient balance / quota)、
 *   参数错误 (invalid parameter / bad request) —— 见 scripts/assert/assert-image-moderation-soften-027.ts。
 */
export function isModerationRejection(input: ModerationRejectionInput): boolean {
  const text = String(input?.text || '')
  if (!text) return false
  return MODERATION_REJECTION_PATTERNS.some(re => re.test(text))
}

// ── 软化重试状态机 ───────────────────────────────────────────────────────────

/**
 * ★ 内容审核拒绝后的软化重试上限 —— 【写死 1 次】(PM 单: 上限写死, 防扣费放大)
 *   现状 (id=847 → id=850): 被拒后重试用的是【没变过的 prompt】⇒ 白跑一次。
 *   本单: 重试用【软化后的 prompt】, 且只 1 次。
 */
export const MAX_MODERATION_RETRIES = 1

/** 落库状态值 —— 第二次仍被拒时写进 image_generations.status (现有列, 不新增表/列) */
export const MODERATION_BLOCKED_STATUS = 'moderation_blocked'

/** 前端/落库用的明确提示 (★ 不是一句泛泛的『生成失败』) */
export const MODERATION_BLOCKED_MESSAGE =
  '触发内容审核，需人工调整（已自动软化重试 1 次仍未通过）—— 请改写提示词里的敏感描述或换一个画风/素材后重试'

export interface ImageAttemptOutcome {
  /** 上游是否判定为【内容审核拒绝】 */
  moderationRejected: boolean
  /** 非审核类失败的错误文案 */
  error?: string
  /** 是否成功 */
  ok?: boolean
}

export interface ImageAttemptContext {
  /** 第几次请求 (0 起) */
  attemptIndex: number
  /** 是不是【软化重试】那一次 (第 2 次起为 true ⇒ 用软化后的 prompt) */
  moderationRetry: boolean
}

export interface ImageAttemptResult {
  /** 实际发出的请求次数 */
  requestCount: number
  /** 实际用掉的软化重试次数 */
  moderationRetries: number
  /** 最后一次的结果 */
  outcome: ImageAttemptOutcome
}

/**
 * ★ 软化重试状态机 —— 服务端与离线断言【共用】这一个实现。
 *
 * 语义:
 *   - 第一次用【原始 prompt】;
 *   - 上游判定内容审核拒绝 ⇒ 再试 1 次, 且那一次必须用【软化后的 prompt】;
 *   - 再被拒 ⇒ 停止 (落库 moderation_blocked), 【不】无限重试;
 *   - 非审核类错误 (网络/扣费/参数) ⇒ 立即结束, 【不】触发软化重试。
 *
 * @param submit 真正的『发一次请求』函数 (服务端 = 提交+轮询; 断言 = 假实现)
 * @param opts.maxModerationRetries 软化重试上限 (默认写死 1)
 */
export async function runImageGenerationAttempts(
  submit: (ctx: ImageAttemptContext) => Promise<ImageAttemptOutcome>,
  opts?: { maxModerationRetries?: number },
): Promise<ImageAttemptResult> {
  const maxRetries = opts?.maxModerationRetries ?? MAX_MODERATION_RETRIES
  let moderationRetries = 0
  let requestCount = 0
  for (;;) {
    requestCount++
    const outcome = await submit({
      attemptIndex: requestCount - 1,
      moderationRetry: moderationRetries > 0,
    })
    if (!outcome.moderationRejected) {
      return { requestCount, moderationRetries, outcome }
    }
    if (moderationRetries >= maxRetries) {
      return { requestCount, moderationRetries, outcome }
    }
    moderationRetries++
  }
}
