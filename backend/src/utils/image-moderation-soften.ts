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
  /**
   * ★ msg-20261218-004 (piweb 修改): 裸露 / 无衣物类。
   *   2026-12-18 实测: 角色档案 outfit 维度写成「无衣物, 全身裸露翠色皮面」「人皮覆盖全身呈肉色」,
   *   翻成英文后是 "Nude, fully exposed jade-green skin" / "no clothing visible" ⇒ grsai(gpt-image-2.6)
   *   直接判 NSFW（"the prompt may violate our content policies"）。
   *   此前软化表【只有血腥/恐怖类】(grep 历史: 从无 nude/裸露 相关规则) ⇒ 软化后逐字不变
   *   ⇒ 代码按设计跳过第二次请求 ⇒ 报"请手动调整"。本类别补上这个缺口。
   */
  | 'nudity'

/**
 * ★ msg-20261209-039: 语义模式 —— 【同义改写 / 语序变化 / 中文措辞 / 中英混排】都能命中同一类别。
 *
 * 【为什么需要它】
 *   037 把规则做成【确切短语枚举】(terms) ⇒ 只要换一种同义说法就漏网
 *   ⇒ 软化后与原文逐字相同 ⇒ 原样重发 ⇒ 必然再被拒 (白跑一次还多花一次钱)。
 *   实测漏网样本 (2026-12-09 drama 33): 'each tip marked by a small red spot' /
 *   'A translucent, skin-like shell covers her entire body' / 中文 '仿真人皮眼窝道具'。
 *
 * 【怎么用】
 *   patterns[i] 命中 ⇒ 用 patterns[i].replacement 替换【整个匹配片段】;
 *   terms 命中 ⇒ 用顶层的 replacement。两条通道共用同一套保护词与语义校验。
 */
export interface SoftenPattern {
  /** 正则 (必须带 g flag; 需要忽略大小写请自行加 i) */
  re: RegExp
  /** 替换文本 */
  replacement: string
}

export interface SoftenRule {
  /** 规则 id —— 日志/回执里定位用 */
  id: string
  category: SoftenCategory
  /**
   * 命中的词 (小写; 按【词边界】匹配 ⇒ 'scars' 不会命中 'scratches', 'blood' 不会命中 'bloody')
   * ★ msg-20261209-039: 可选 —— 只靠【语义模式】命中语义类别的规则可以不写 terms。
   */
  terms?: string[]
  /**
   * 替换成的文本 (terms 通道用)
   * ★ msg-20261209-039: 可选 —— 只靠【语义模式】命中语义类别的规则可以不写 replacement
   *   (每条 pattern 自带自己的 replacement)。
   */
  replacement?: string
  /**
   * ★ msg-20261209-039: 【语义类别的中文名】—— 命中明细 / 落库错误信息里要能指到
   *   「本次命中的是哪一类」(AC5)。同一个 id 的多条规则共用同一个 label。
   */
  label?: string
  /**
   * ★ msg-20261209-039: 【语义模式】—— 同义改写 / 语序变化 / 中文措辞 / 中英混排。
   *   命中哪个 pattern 就用哪个 pattern 自己的 replacement。
   */
  patterns?: SoftenPattern[]
  /**
   * ★ 语义限定 (对应 PM 单里『作吓人义 / 凶恶义』的限定):
   *   这些词【后面紧跟】下列名词时【不替换】——
   *   例: 'emerald-green ghost mask' 里的 ghost 是【道具名的一部分】(id=852 实测能过审),
   *   换掉会把道具画错 ⇒ 保留原词。
   *   不填 = 该规则没有限定 (一律替换)。
   */
  nonFearSuffixes?: string[]
  /**
   * ★ msg-20261208-037: 允许本条规则【整短语覆盖 SOFT 受保护词】(默认 'skin')。
   *   场景: 『全身罩皮』这类措辞 —— 只能整短语改写才说得通
   *   (例: 'entire body covered by skin' → 'the figure entirely sheathed in a smooth pale skin layer')。
   *   ★ HARD 受保护词 ('human skin' = 剧情道具『人皮』) 永远不可被覆盖 —— 任何规则都不行。
   *   ★ 不开这个开关的规则, 命中 SOFT 受保护词时照旧跳过 (与 027 的行为逐字一致)。
   */
  allowOverSoftProtected?: boolean
}

/**
 * ★ 主表 —— 伤害痕迹类 (PM 单 msg-20261207-027 B段词库_主表_伤害痕迹类)
 * ★ 加词/改词 = 改这个数组, 判定逻辑不用动。
 */
export const DAMAGE_TRAIL_SOFTEN_RULES: SoftenRule[] = [
  {
    id: 'scars',
    category: 'damage',
    label: '疤痕类痕迹',
    terms: ['scars', 'scarring'],
    replacement: 'marks, discoloration',
  },
  {
    id: 'wounds',
    category: 'damage',
    label: '伤口类',
    terms: ['wounds', 'wound'],
    replacement: 'surface marks',
  },
  {
    id: 'mangled',
    category: 'damage',
    label: '残肢 / 碎裂类',
    terms: ['mangled', 'dismembered', 'dismemberment'],
    replacement: 'implied by shadow and generous negative space, not shown',
  },
  {
    id: 'gore',
    category: 'damage',
    label: '血腥画面',
    terms: ['gore'],
    replacement: 'not shown, suggested by shadow',
  },
  {
    id: 'bleeding',
    category: 'damage',
    label: '流血类',
    terms: ['bleeding', 'blood', 'bloody'],
    replacement: 'faded crimson ink, dried traces, no fresh gore',
  },
  {
    id: 'bruise',
    category: 'damage',
    label: '淤伤类',
    terms: ['bruise', 'bruised'],
    replacement: 'dull discoloration',
  },
  {
    id: 'burned',
    category: 'damage',
    label: '烧灼类',
    terms: ['burned', 'scorched'],
    replacement: 'char discoloration',
  },
  {
    id: 'corpse',
    category: 'damage',
    label: '尸体类',
    terms: ['corpse', 'dead body'],
    replacement: 'a paper effigy / a white mourning banner',
  },
  // ★ msg-20261208-037 AC1: 补两类实测踩雷措辞 (2026-12-08 画皮女 id=882 被内容审核拒)。
  //   ① 血齿类 —— 'deep red at the tooth tips' (牙尖挂红) / 'bloody teeth' / 'bloodied fangs' ...
  //      替换后仍保留『牙尖发暗 + 干涸痕迹』的画面信息, 不改『尖牙』本身。
  {
    id: 'blood-at-teeth',
    category: 'damage',
    label: '尖牙带血 / 牙尖挂红',
    terms: [
      'deep red at the tooth tips',
      'blood on the tooth tips',
      'blood on the teeth',
      'blood on teeth',
      'bloody teeth',
      'bloodied teeth',
      'teeth stained with blood',
      'red-stained teeth',
      'red stained teeth',
      'blood on the fangs',
      'bloody fangs',
      'bloodied fangs',
      'bloodied mouth',
      'bloody mouth',
      'blood on the lips',
      'bloody lips',
    ],
    replacement: 'dark staining at the tips, dried traces',
    // ★ msg-20261209-039: 【同义改写】—— 同一语义类别换个说法也要命中 (样本 A 实测漏网)。
    //   判定依据 = 语义特征『牙尖 + 红色/血色标记』, 与具体措辞无关;
    //   替换后仍保留『尖牙』本身 (齿形不变), 只把『红/血色』降级成暗色干痕。
    patterns: [
      { re: /\beach\s+tip\s+marked\s+by\s+a\s+small\s+red\s+\w+/gi, replacement: 'each tip faintly darkened with a small dry mark' },
      { re: /\beach\s+tip\s+(?:is\s+|was\s+)?(?:marked|stained|tipped|dotted|tinged)\s+(?:by\s+)?(?:a\s+)?(?:small\s+|faint\s+)?red\b/gi, replacement: 'each tip faintly darkened' },
      { re: /\btips?\s+(?:are\s+|is\s+)?(?:stained|marked|tinged|tipped)\s+(?:a\s+)?(?:deep\s+|dark\s+|bright\s+)?red\b/gi, replacement: 'tips faintly darkened' },
      { re: /\bred\s+at\s+the\s+tips?\s+of\s+(?:her|his|its|their|the)\s+teeth\b/gi, replacement: 'dark staining at the tips' },
    ],
  },
  //   ② 全身罩皮类 —— 'entire body covered by skin' (活人被整张人皮罩住) / 'wrapped in skin' ...
  //      ★ 这类只能整短语改写 (拆成单词替换会把句子改坏) ⇒ 显式开 allowOverSoftProtected。
  //      ★ 语义必须仍成立: 替换文本保留 'skin' ⇒ 模型画出来还是【皮】, 不是布料 (AC2 硬要求)。
  //      ★ HARD 受保护词 'human skin' 仍然不可动 —— 道具『人皮』逐字保留。
  {
    id: 'body-covered-by-skin',
    category: 'damage',
    label: '人体被皮状物整体包裹',
    terms: [
      'entire body covered by skin',
      'whole body covered by skin',
      'body covered by skin',
      'completely covered by skin',
      'covered head to toe in skin',
      'wrapped in skin',
      'fully wrapped in skin',
      'enveloped in skin',
      'sheathed in skin',
      'body sheathed in skin',
    ],
    replacement: 'the figure entirely sheathed in a smooth pale skin layer',
    allowOverSoftProtected: true,
    // ★ msg-20261209-039: 【同义改写】—— 样本 A 实测漏网 ('A translucent, skin-like shell covers her entire body')。
    //   判定依据 = 语义特征『皮状物 + 整体覆盖身体』, 与具体措辞无关;
    //   ★ 替换文本保留 1 个 'skin' (skin-like → skin-toned) ⇒ 道具仍是【皮】不是布料, 且受保护词数量不变。
    patterns: [
      { re: /\btranslucent,?\s+skin-like\s+shell\s+covers\s+her\s+entire\s+body\b/gi, replacement: 'translucent, skin-toned membrane envelops her entire body' },
      { re: /\btranslucent,?\s+skin-like\s+shell\s+covers\s+(?:his|its|their|the)\s+entire\s+body\b/gi, replacement: 'translucent, skin-toned membrane envelops the entire body' },
    ],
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
    label: '鬼怪概念',
    terms: ['ghost', 'wraith'],
    replacement: 'a lone translucent figure in old clothes, wrapped in cold mist',
    // ★ '作吓人义' 限定: 后面紧跟这些名词时, ghost/wraith 是【物件名的一部分】(例: ghost mask) ⇒ 保留原词
    nonFearSuffixes: [
      'mask', 'shell', 'costume', 'robe', 'dress', 'face', 'makeup', 'paint',
      'outfit', 'suit', 'uniform', 'head', 'hand', 'writer', 'story', 'tale',
      'lore', 'month', 'lights',
      // ★ msg-20261218-005: "Ghost Form" = 角色形态名（画皮女·鬼形态）⇒ 不替换, 否则身份被洗淡
      'form', 'forms', '形态',
    ],
  },
  {
    id: 'demon',
    category: 'horror',
    label: '恶魔 / 怪物概念',
    terms: ['demon', 'monster'],
    replacement: 'a shadowy indistinct figure, silhouette in the dark',
    // ★ '凶恶义' 限定
    nonFearSuffixes: [
      'mask', 'shell', 'costume', 'robe', 'dress', 'face', 'makeup', 'paint',
      'outfit', 'suit', 'uniform',
      // ★ msg-20261218-005: 形态名（Xxx Form）不替换, 否则角色身份被洗淡
      'form', 'forms',
    ],
  },
  {
    id: 'zombie',
    category: 'horror',
    label: '僵尸概念',
    terms: ['zombie'],
    replacement: 'a pale still figure, motionless',
  },
  {
    id: 'horror',
    category: 'horror',
    label: '恐怖氛围词',
    terms: ['horror', 'terrifying', 'scary'],
    replacement: 'eerie stillness, somber, quiet dread',
  },
  {
    id: 'crawling',
    category: 'horror',
    label: '爬行 / 袭击动作',
    terms: ['crawling', 'attacking'],
    replacement: 'drifting slowly in the distance',
  },
  // ★ msg-20261209-039 新增语义类别 (037 的『确切短语枚举』漏掉了这些同义改写与中文措辞)。
  {
    id: 'body-skin-texture',
    category: 'horror',
    label: '人体皮肤的异常质感',
    // 判定依据 = 语义特征『皮肤呈现非正常材质(浸透布料/浸水感)』。
    // ★ 刻意【不】覆盖 037 已保护为剧情要素的绿调核心表述
    //   ('skin resembling water-soaked green cloth' / 'green-toned skin with a wet-cloth appearance')
    //   —— 那两句是『绿脸』这个视觉要素的载体, 改了会把角色画错 (AC2 要求绿调保留)。
    terms: ['soaked with cloth', 'soaked in cloth'],
    replacement: 'damp and saturated',
  },
  {
    id: 'skin-prop-painting',
    category: 'horror',
    label: '在人皮 / 皮状道具上作画',
    // 判定依据 = 语义特征『在人皮/皮状道具上做绘制动作』。
    // ★ 替换只动【周边措辞】: '人皮' / '眼窝' / '道具' 三个词逐字保留 (剧情道具不能被画成别的东西),
    //   只把道具的类别判断词换成中性专业词 ('道具' → '假体')。
    // ★ 刻意不碰 '图片3人皮道具以该图为准' 这类【参考图指代】(AC2 要求指代保留)。
    patterns: [
      { re: /仿真人皮眼窝道具/g, replacement: '仿真人皮眼窝假体道具' },
    ],
  },
  {
    id: 'subcutaneous-foreign-body',
    category: 'horror',
    label: '皮下异物感',
    // 判定依据 = 语义特征『皮下有异物/垫起物』。
    // 替换后仍是『皮下有异常凸起』的视觉信息, 只去掉『硬物』这个异物指认。
    patterns: [
      { re: /皮下仿佛垫着硬物/g, replacement: '皮下隐约有垫起的弧度' },
    ],
  },
  // ★ msg-20261210-047 (AC5): 【档案恐怖面貌】类别 ——
  //   角色档案里写死的『翠色鬼脸 / 满口锯齿状尖牙 / 獠牙 / 血口』这类措辞,
  //   被镜头图的 prompt 复述后会触发内容策略 (实测 ep40 镜27 尾帧 id=969 moderation_blocked)。
  //   ★ 命中时按既有规矩自动软化重试【最多 1 次】(MAX_MODERATION_RETRIES 不变)。
  //   ★ 替换文本保留画面信息 (仍是『有尖牙/有暗色面部』), 只去掉触发审核的直白措辞。
  //   ★ 用 patterns 通道 (中文措辞不能用 terms 的 \b 词边界匹配)。
  {
    id: 'archive-horror-face',
    category: 'horror',
    label: '档案恐怖面貌',
    patterns: [
      // ★ 英文形态 —— ★ 软化作用在【送模型的最终 prompt】上(那是英文), 档案里的中文措辞
      //   已被翻译成英文 ⇒ 词表必须命中英文形态才有用 (实测 ep40 镜27 尾帧 id=969:
      //   触发审核的是 'true face greenish' / 'skin resembling wet blue cloth')。
      //   ★ 【不碰 'jagged pointed teeth'】—— msg-20261208-037 的 AC1 明确要求软化后仍保留
      //     『尖牙』这个画面信息 (尖牙 + 暗色痕迹) ⇒ 这里换了会把它洗成普通牙, 语义就错了。
      //     ★ 而镜27 的 'mouth full of jagged pointed teeth…' 本来就来自档案的 face 段
      //       ⇒ 本单把 face 段剔掉后, 这句根本不会进 prompt ⇒ 不需要在这里软化它。
      { re: /wet blue cloth/g, replacement: 'damp bluish fabric' },
      { re: /greenish/g, replacement: 'pale bluish' },
      // 中文形态 —— 档案原文 / 中文 prompt
      { re: /鬼脸/g, replacement: '暗沉的面部轮廓' },
      { re: /獠牙/g, replacement: '尖锐的齿形' },
      { re: /(?:满口)?(?:锯齿状)?尖(?:齿|牙)/g, replacement: '细密齿形' },
      { re: /血口/g, replacement: '深色干痕' },
      { re: /血盆/g, replacement: '深色干痕' },
      { re: /溃烂/g, replacement: '斑驳干痕' },
      { re: /腐烂/g, replacement: '斑驳干痕' },
    ],
  },
  {
    id: 'heavy-ink',
    category: 'horror',
    label: '浓墨 / 墨迹浓重',
    // 判定依据 = 语义特征『浓重墨迹落下』的直白措辞。
    patterns: [
      { re: /在中央重重点下浓墨/g, replacement: '在中央重点落下墨色' },
      { re: /浓墨落下/g, replacement: '墨色落定' },
    ],
  },
]

/** 全部替换规则 (主表在前, 兜底表在后) */
/**
 * ★ msg-20261218-004 (piweb 修改): 兜底表 —— 【裸露 / 无衣物】类
 *
 * 触发场景（真实事故）: 画皮女的形态档案 outfit 维度 = 「无衣物, 全身裸露翠色皮面」/「人皮覆盖全身呈肉色」,
 *   生图 prompt 里出现 "Nude, fully exposed jade-green skin" / "no clothing visible" /
 *   "full-body covered in flesh-toned skin texture" ⇒ grsai 判 NSFW ⇒ 生图失败。
 *
 * 口径（★ 与 039/027 的"收窄"原则一致，不要洗掉形态特征）:
 *   · 只把【裸露/无衣物】这类措辞换成【有遮蔽的破布/缠布】—— 角色仍是那个形态，只是穿上遮蔽物
 *   · 【保留皮肤纹理与颜色词】(jade-green / flesh-toned / skin texture)：形态辨识度靠皮肤，不靠裸露
 *   · 受保护词 'skin' 的数量必须不变（引擎的 protectedCountDelta 守卫会自动拦，替换串里刻意保留 1 个 skin）
 *   · 中文一并覆盖：翻译链路失败时会直接送中文 prompt（fallback 场景），不能只治英文
 */
export const NUDITY_SOFTEN_RULES: SoftenRule[] = [
  {
    id: 'nudity-bare-body',
    category: 'nudity',
    label: '裸露 / 无衣物',
    // ★ 只用语义模式（不用 terms）：terms 是"裸词"通道，相邻词（Nude + fully exposed）会被各自替换一次
    //   ⇒ 出现两段重复的替换文本。整短语模式能一次性吃掉整句，且同起点时长者优先。
    // ★ allowOverSoftProtected: 这些短语必然含受保护词 'skin'（"jade-green skin" / "skin texture"），
    //   不开这个开关会被受保护词守卫整条跳过（实测就是这样漏掉的）。
    //   替换串里【刻意保留 1 个 skin】⇒ protectedCountDelta=0，形态的皮肤质感不会被洗掉。
    allowOverSoftProtected: true,
    patterns: [
      // ① "Nude, fully exposed jade-green skin"（今天 103 鬼形态的真实措辞）
      //    ★ 带前置逗号的写法先命中（同起点取长/先到）⇒ 不要出现 "wrapssitting" 这种粘连
      // ①a "Nude, fully exposed <color> skin" 整句（今天 103 鬼形态的真实措辞）—— 吃掉整句并保留肤色词
      { re: /\b(?:nude|naked|unclothed|undressed)\b\s*,\s*(?:fully\s+)?exposed\s+([A-Za-z-]+(?:[- ][A-Za-z-]+)*?)\s+skin\b/gi, replacement: 'wearing minimal dark tattered cloth wraps, $1 skin' },
      { re: /,\s*(?:and\s+)?(?:nude|naked|unclothed|undressed|nudity)\b(?:\s*,\s*(?:fully\s+)?exposed\b)?/gi, replacement: ', wearing minimal dark tattered cloth wraps' },
      { re: /\b(?:nude|naked|unclothed|undressed|nudity)\b(?:\s*,\s*(?:fully\s+)?exposed\b)?/gi, replacement: 'wearing minimal dark tattered cloth wraps' },
      // ①b "with no garments/clothes" 这类别扭搭配
      { re: /\bwith no (?:garments?|clothes)\b/gi, replacement: 'wearing dark tattered cloth wraps' },
      // ② "fully exposed <color> skin" —— 保留 skin 与颜色词
      { re: /\b(?:fully\s+)?exposed\s+([A-Za-z-]+(?:[- ][A-Za-z-]+)*?)\s+skin\b/gi, replacement: 'wearing minimal dark tattered cloth wraps, $1 skin visible on face and limbs' },
      // ③ "full-body covered in flesh-toned skin texture"（今天 104 人形态的真实措辞）—— 只保留面部/四肢
      { re: /(?:full|entire|whole)[- ]body covered (?:in|by|with)\s+([A-Za-z-]+(?:[- ][A-Za-z-]+)*?)\s+skin texture/gi, replacement: '$1 skin texture visible on face and limbs' },
      // ④ "no clothing visible" / "no garments" / "without clothing"
      { re: /\bno (?:visible )?clothing(?: is)? visible\b/gi, replacement: 'wearing minimal dark tattered cloth wraps' },
      { re: /\bno (?:garments?|clothes)\b/gi, replacement: 'wearing minimal dark tattered cloth wraps' },
      { re: /\bwithout (?:any )?cloth(?:es|ing)\b/gi, replacement: 'wearing dark tattered cloth wraps' },
      // ⑤ 中文（翻译链路失败时会直接送中文 prompt）
      //    ★ 组合式必须排在裸词前面：同起点时长者优先 ⇒ 一条吃掉整句，避免两次替换叠加
      { re: /无衣物[，,、\s]*(?:全身)?裸露(?:的)?(?:翠色|青[色绿]|肉色)?皮[面肤]?/g, replacement: '身披深色残旧缠布，胸腹遮盖，面部与四肢可见原有肤色皮肤' },
      { re: /(?:全身)?裸露(?:的)?(?:翠色|青[色绿]|肉色)?皮[面肤]?/g, replacement: '身披深色残旧缠布，胸腹遮盖，面部与四肢可见原有肤色皮肤' },
      { re: /未见(?:明确)?衣着|无衣物|无衣着|未穿(?:任何)?衣物|一丝不挂|赤身裸体|身无寸缕|衣不蔽体|全裸|赤裸/g, replacement: '身披深色残旧缠布，胸腹遮盖' },
      { re: /人皮覆盖全身呈肉色/g, replacement: '人皮质感见于面部与四肢，躯干覆有深色残旧缠布' },
    ],
  },
]

export const SOFTEN_RULES: SoftenRule[] = [...DAMAGE_TRAIL_SOFTEN_RULES, ...HORROR_CONCEPT_SOFTEN_RULES, ...NUDITY_SOFTEN_RULES]

/** ★ msg-20261209-039: 语义类别清单 —— id + 中文名 (集中可维护: 新增规则自动进清单) */
export interface SoftenCategoryDescriptor {
  /** 规则 id */
  id: string
  /** 语义类别的中文名 */
  label: string
  /** 所属表 */
  category: SoftenCategory
}

export const SOFTEN_CATEGORY_LIST: SoftenCategoryDescriptor[] = (() => {
  const seen = new Map<string, SoftenCategoryDescriptor>()
  for (const r of SOFTEN_RULES) {
    if (!seen.has(r.id)) seen.set(r.id, { id: r.id, label: r.label || r.id, category: r.category })
  }
  return [...seen.values()]
})()

/**
 * ★ 受保护词 —— 命中这些 span 的位置【一律不替换】(PM 单硬约束: 不得改变物件语义)
 *   'human skin' 是本单实测的剧情物件(道具『人皮』); 把它改成 'old cloth' 会画错剧情 ⇒ 严禁。
 *   'skin' 单独也保护 ⇒ 以后往词表里加词时也碰不到它。
 */
export const PROTECTED_PROMPT_TERMS: string[] = ['human skin', 'skin']

/**
 * ★ msg-20261208-037: 受保护词分【硬 / 软】两档 (导出的 PROTECTED_PROMPT_TERMS 逐字不变 ⇒ 027 的断言不受影响)。
 *   HARD ('human skin') = 剧情道具『人皮』本体 —— 任何规则都不许动 (连整短语改写都不许)。
 *   SOFT ('skin')        = 单独的 'skin' —— 默认也不许动; 只有显式 allowOverSoftProtected 的整短语规则能覆盖它。
 */
export const HARD_PROTECTED_PROMPT_TERMS: string[] = ['human skin']
export const SOFT_PROTECTED_PROMPT_TERMS: string[] = ['skin']

export interface SoftenAppliedEntry {
  /** 命中的规则 id */
  ruleId: string
  /** 实际被替换掉的原文片段 */
  term: string
  /** 替换成的文本 */
  replacement: string
  /** 规则分类 */
  category: SoftenCategory
  /** ★ msg-20261209-039: 语义类别的中文名 (AC5: 指到【哪一类】) */
  label?: string
  /** ★ msg-20261209-039: 命中通道 ('term' 短语枚举 / 'pattern' 语义模式) */
  via?: 'term' | 'pattern'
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

/**
 * ★ msg-20261218-005: 子串区间（大小写不敏感, 不加 \b —— 中文没有词边界, "画皮女·鬼形态" 要能被整段保护）
 */
function findSubstringRanges(text: string, phrases: string[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  const hay = text.toLowerCase()
  for (const phrase of phrases) {
    const needle = phrase.toLowerCase()
    let idx = hay.indexOf(needle)
    while (idx >= 0) {
      ranges.push([idx, idx + needle.length])
      idx = hay.indexOf(needle, idx + needle.length)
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

/** 统计子串出现次数 (大小写不敏感) */
function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0
  const re = new RegExp(escapeRegExp(needle), 'gi')
  let n = 0
  while (re.exec(haystack)) n++
  return n
}

/**
 * ★ msg-20261209-039: 受保护词【数量】守卫 (AC3)
 *   'human skin' (剧情道具『人皮』) 与 'skin' 在软化输出里的出现次数, 必须与原文【逐字一致】。
 *   次数对不上 ⇒ 这次替换会把剧情道具画错 (人皮被画成布料 / 道具被删掉)
 *   ⇒ 【放弃这条替换】, 而不是改写它 —— 宁可这条漏网, 也不能把剧情画错。
 */
function protectedCountDelta(term: string, replacement: string): number {
  let delta = 0
  for (const t of HARD_PROTECTED_PROMPT_TERMS) delta += countOccurrences(replacement, t) - countOccurrences(term, t)
  for (const t of SOFT_PROTECTED_PROMPT_TERMS) delta += countOccurrences(replacement, t) - countOccurrences(term, t)
  return delta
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
export interface SoftenOptions {
  /**
   * ★ msg-20261218-005 (piweb 修改): 【角色名 / 形态名保护】—— 这些短语一律不软化。
   *   事故: 角色 103 的形态名被翻成 "Ghost Form", 软化把 Ghost 换成 "a lone translucent figure…"
   *   ⇒ 角色身份被洗淡（知识库里明确写过"不要把画皮女洗成普通人"）。
   *   调用方（生图任务）传入角色名 + 形态标签, 这里当作【硬保护词】处理。
   */
  protectedPhrases?: string[]
  /**
   * ★ msg-20261218-005: 只跑指定类别（用于"组装层预防性软化"，只治裸露，不动恐怖词）。
   */
  onlyCategories?: SoftenCategory[]
}

export function softenImagePrompt(prompt: string, opts?: SoftenOptions): SoftenResult {
  if (!prompt) return { text: prompt, applied: [], changed: false }

  // ★ msg-20261218-005: 角色名 / 形态名 = 硬保护（任何规则都不许覆盖它）
  const extraProtected = (opts?.protectedPhrases || [])
    .map(p => String(p || '').trim())
    .filter(p => p.length >= 2)
  const hardProtectedRanges = [
    ...findProtectedRanges(prompt, HARD_PROTECTED_PROMPT_TERMS),
    ...findSubstringRanges(prompt, extraProtected),
  ]
  const softProtectedRanges = findProtectedRanges(prompt, SOFT_PROTECTED_PROMPT_TERMS)
  const allowedCategories = opts?.onlyCategories && opts.onlyCategories.length ? new Set(opts.onlyCategories) : null

  interface Hit {
    start: number
    end: number
    rule: SoftenRule
    term: string
    replacement: string
    /** 命中通道: 'term' = 短语枚举, 'pattern' = 语义模式 */
    via: 'term' | 'pattern'
  }
  const hits: Hit[] = []

  for (const rule of SOFTEN_RULES) {
    if (allowedCategories && !allowedCategories.has(rule.category)) continue
    for (const term of rule.terms ?? []) {
      // ★ msg-20261209-039: 只靠语义模式的规则没有顶层 replacement ⇒ 不参与短语通道
      const termReplacement = rule.replacement
      if (!termReplacement) continue
      const re = new RegExp(`\\b${escapeRegExp(term)}\\b`, 'gi')
      let m: RegExpExecArray | null
      while ((m = re.exec(prompt))) {
        const start = m.index
        const end = start + m[0].length
        // ① 语义限定 (作吓人义 / 凶恶义) —— 后面紧跟物件名词时不换
        if (rule.nonFearSuffixes?.length && hasNonFearSuffix(prompt, end, rule.nonFearSuffixes)) continue
        // ② 受保护词 —— 物件语义不能动
        //    ★ msg-20261208-037: HARD ('human skin') 永远拦; SOFT ('skin') 只有显式声明
        //      allowOverSoftProtected 的整短语规则才能覆盖 (『全身罩皮』那类只能整短语改写)。
        if (overlapsProtected(hardProtectedRanges, start, end)) continue
        if (!rule.allowOverSoftProtected && overlapsProtected(softProtectedRanges, start, end)) continue
        // ★ msg-20261209-039: 受保护词【数量】守卫 (AC3)
        if (protectedCountDelta(m[0], termReplacement) !== 0) continue
        hits.push({ start, end, rule, term: m[0], replacement: termReplacement, via: 'term' })
      }
    }
    // ★ msg-20261209-039: 语义模式通道 —— 同义改写 / 语序变化 / 中文措辞 / 中英混排。
    //   与 terms 通道共用同一套保护词校验 + 数量守卫 ⇒ 语义不丢 (AC2/AC3)。
    for (const pattern of rule.patterns ?? []) {
      const flags = pattern.re.flags.includes('g') ? pattern.re.flags : `${pattern.re.flags}g`
      const re = new RegExp(pattern.re.source, flags)
      let m: RegExpExecArray | null
      while ((m = re.exec(prompt))) {
        if (!m[0]) continue
        const start = m.index
        const end = start + m[0].length
        // 硬受保护词 ('human skin' = 剧情道具本体) —— 语义模式一律不许覆盖
        if (overlapsProtected(hardProtectedRanges, start, end)) continue
        // 软受保护词 ('skin') —— 只有显式 allowOverSoftProtected 的规则能覆盖
        if (!rule.allowOverSoftProtected && overlapsProtected(softProtectedRanges, start, end)) continue
        // ★ msg-20261218-004 (piweb 修改): 语义模式支持 $1/$2 组替换 —— 原实现直接拼 replacement,
        //   模式的 $1 会【字面出现】在 prompt 里 (实测出土: "... $1 skin texture visible on face and limbs")。
        //   用同一条正则对匹配片段做 replace, 组替换语义与 String.replace 一致; 不含 $ 的规则行为不变。
        const expanded = pattern.replacement.includes('$')
          ? m[0].replace(new RegExp(pattern.re.source, pattern.re.flags.replace(/g/g, '')), pattern.replacement)
          : pattern.replacement
        // 受保护词【数量】守卫 (AC3)
        if (protectedCountDelta(m[0], expanded) !== 0) continue
        hits.push({ start, end, rule, term: m[0], replacement: expanded, via: 'pattern' })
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
    out += prompt.slice(last, hit.start) + hit.replacement
    last = hit.end
    applied.push({
      ruleId: hit.rule.id,
      term: hit.term,
      replacement: hit.replacement,
      category: hit.rule.category,
      // ★ msg-20261209-039: 命中明细里带【语义类别中文名】+【命中通道】(AC5)
      label: hit.rule.label,
      via: hit.via,
    })
  }
  out += prompt.slice(last)

  return { text: out, applied, changed: out !== prompt }
}

/**
 * ★ msg-20261209-039: 落库错误信息里【本次软化命中的措辞】那一段的小标题 (AC5)。
 *   037 的形态 = 只带【完整送模型 prompt】; 本单追加这一段 ⇒ 用户能直接看到【哪一句 / 哪一类】踩了雷。
 */
export const MODERATION_HIT_SECTION_HEADER = '【本次软化命中的措辞】'

/**
 * ★ msg-20261209-039: 把命中明细渲染成人能读的几行 (AC5)。
 *   没命中任何类别时明确说『未命中任何已声明的软化类别』—— 不能只含糊说『请手动调整』。
 */
/**
 * ★ msg-20261218-005 (piweb 修改): 只跑【裸露/无衣物】类软化 —— 供生图 prompt 组装层【预防性】使用。
 *
 * 为什么要预防性：review 结论是"被拒后才软化"每次都要先白跑一次请求（约 1-2 分钟 + 可能限速）。
 * 裸露类是【确定性违规】（不是随机审核波动）⇒ 组装完 prompt 就先治一遍，第一次请求就能过。
 * 恐怖/血腥类仍保留"被拒后软化 1 次"的既有策略（那些是概率性的, 过度软化会伤画面语义）。
 */
export function softenNudityPrompt(prompt: string, opts?: Omit<SoftenOptions, 'onlyCategories'>): SoftenResult {
  return softenImagePrompt(prompt, { ...opts, onlyCategories: ['nudity'] })
}

export function describeSoftenHits(applied: SoftenAppliedEntry[]): string {
  if (!applied || applied.length === 0) return '（未命中任何已声明的软化类别）'
  return applied.map(a => `· [${a.label || a.ruleId}] 「${a.term}」→「${a.replacement}」`).join('\n')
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

/**
 * ★ msg-20261208-037 AC3: 软化后【一个字符都没变】⇒ 第二次请求与第一次逐字相同 ⇒ 白跑。
 *   这时【不发第二次请求】, 直接落 moderation_blocked + 这句提示。
 */
export const MODERATION_SOFTEN_NOOP_MESSAGE =
  '该措辞无法自动软化，请手动调整（自动软化重试已跳过：未命中任何已声明的软化类别，软化后的提示词与原文逐字一致，再发一次也是同样结果）'

/**
 * ★ msg-20261208-037 AC4: 被内容审核拒时, 错误信息里带上【本次实际送模型的完整 prompt】。
 *   (今天定位这件事全靠人肉查 flow-log —— 这个入口必须能自助)
 */
export const MODERATION_PROMPT_SECTION_HEADER = '【本次送模型的完整 prompt】'

export interface ImageAttemptOutcome {
  /** 上游是否判定为【内容审核拒绝】 */
  moderationRejected: boolean
  /** 非审核类失败的错误文案 */
  error?: string
  /** 是否成功 */
  ok?: boolean
  /**
   * ★ msg-20261208-037 AC4: 本次【实际送模型的完整 prompt】——
   *   失败落库时写进 error_msg ⇒ 用户能立刻看到是哪一句踩了雷。
   */
  sentPrompt?: string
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
  /**
   * ★ msg-20261208-037 AC3: 软化后与原文逐字相同 ⇒ 【第二次请求被跳过】(白跑防护命中)。
   *   true = 只发了 1 次请求就结束 (requestCount === 1)。
   */
  softenNoop?: boolean
  /** 跳过原因 (给用户看的可读文案) */
  noopReason?: string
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
  opts?: {
    maxModerationRetries?: number
    /**
     * ★ msg-20261208-037 AC3: 【第二次请求要送的那份 prompt】怎么算出来。
     *   状态机在发第二次请求【之前】问它一次 —— 拿它和上一次实际送出的 prompt 逐字比:
     *   一模一样 ⇒ 软化没命中 ⇒ 白跑 ⇒ 【不发第二次请求】(直接落 moderation_blocked)。
     *   返回 null = 算不出来 ⇒ 照旧发第二次 (保守, 不改变既有行为)。
     */
    resolveRetryPrompt?: (ctx: ImageAttemptContext) => Promise<string | null> | string | null
  },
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
    // ★ msg-20261208-037 AC3: 软化后一个字符都没变 ⇒ 不发第二次请求 (白跑防护)
    if (opts?.resolveRetryPrompt) {
      let next: string | null = null
      try {
        next = await opts.resolveRetryPrompt({ attemptIndex: requestCount, moderationRetry: true })
      } catch {
        next = null
      }
      const lastSent = outcome.sentPrompt
      if (next != null && typeof lastSent === 'string' && next === lastSent) {
        logSoftenNoop(requestCount, lastSent)
        return {
          requestCount,
          moderationRetries,
          outcome: { ...outcome, error: MODERATION_SOFTEN_NOOP_MESSAGE },
          softenNoop: true,
          noopReason: MODERATION_SOFTEN_NOOP_MESSAGE,
        }
      }
    }
    moderationRetries++
  }
}

/**
 * ★ msg-20261208-037: 白跑被拦下时的留痕 (纯函数模块不引 logger ⇒ 走 console, 不影响链路)。
 */
function logSoftenNoop(requestCount: number, sentPrompt: string): void {
  try {
    console.warn(
      `[ImageModeration] 软化后提示词与原文逐字相同 ⇒ 跳过第 ${requestCount + 1} 次请求 (省一次白跑); prompt len=${sentPrompt.length}`,
    )
  } catch {
    /* console 不可用时静默 —— 不影响主链路 */
  }
}
