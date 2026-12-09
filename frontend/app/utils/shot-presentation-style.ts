/**
 * ★ msg-20261209-040 追加 AC9~AC12 —— 【呈现方式类镜头】的判定 + 主体槽位文案
 *
 * 【为什么需要它】(PM 单硬证据: drama 33 / ep40 / 镜 #12 / storyboard id=1363)
 *   description:「特写窗纸上的女子轮廓。她坐在桌前一动不动，头部微微低垂，手臂姿态像在描画。…」
 *   实际出图: 人在窗前被照亮 —— 不是窗纸上的剪影。
 *   原因: 主体槽位的主语写的是【清晰可见的人】，「shadow silhouette on the paper window」
 *         只是末尾追加的一句定语 ⇒ 模型跟主体走。
 *   同时 prompt 里还带着「character face, hairstyle, apparent age, body shape … consistent with image 2」
 *   (image 2 = 角色立绘) ⇒ 与剪影诉求直接矛盾。
 *
 * 【口径：判定依据 = 镜级 description；result 只作补充、不单独触发】
 *   ★ 不做关键词一刀切 ——「backlit」单独出现不等于剪影镜，「silhouette of the mountain range」
 *     也不是人物剪影镜。⇒ 判据 = 【呈现方式表达】×【人物性主体】的组合，或强信号单独成立。
 *
 * 【三项动作】
 *   AC9  呈现方式占主语位 → 送 LLM 的中文源里加一段【呈现方式】主体描述
 *   AC10 呈现方式镜不挂角色立绘 → 角色立绘不挂 ⇒ 「角色一致性…consistent with image N」句式自动消失
 *   AC11 角色档案特征不无条件进主体段 → 角色立绘不挂 ⇒ 「角色名外貌:档案外貌」段自动不进
 *        (★ AC10 与 AC11 由同一个开关达成：跳过角色立绘资产)
 */

/** 【强信号】本身就表达「呈现方式」的 —— 单独出现即判（它们不是光线词、不是普通构图词） */
const PRESENTATION_STRONG_PATTERNS: RegExp[] = [
  /不露脸/,
  /看不见(?:她|他|人物)?的?脸/,
  /面部不可见/,
  /面部不可辨/,
  /不可辨识/,
  /无法辨识/,
  /辨不清/,
  /认不出/,
  /看不清(?:她的|他的)?脸/,
  /只见轮廓/,
  /只有轮廓/,
  /仅有轮廓/,
  /只剩轮廓/,
  /仅见轮廓/,
  /虚化到看不清/,
  /虚焦到看不清/,
  /模糊到看不清/,
  // 轮廓/剪影/身影 被【投到/映在】某个介质上 ⇒ 呈现形态本身就是主体
  /(?:轮廓|剪影|身影)[^。；，,]{0,8}(?:映在|映于|投在|投到|显在|显于|呈现在|映在)/,
]

/**
 * 【弱信号】指向「呈现形态」但不自带主体 —— 必须配【人物性主体】才成立。
 * ★ 纯光线词（背光 / 逆光 / 侧光 / 轮廓光）【不在这里】——
 *   AC12 明写「backlit 不等于剪影」，把它们算进来会误伤正常的光线描述。
 */
const PRESENTATION_WEAK_PATTERNS: RegExp[] = [
  /剪影/,
  /轮廓/,
  /silhouette/i,
  /窗后/,
  /窗纸上/,
  /纸窗/,
  /窗纸/,
  /纸上/,
  /纱帘/,
  /布帘/,
  /屏风上/,
]

/** 【人物性主体】—— 用来给弱信号配语境（排除「山峦的剪影」这类非人物呈现） */
const PERSON_SUBJECT_PATTERN =
  /女|她|他|男|人影|身影|女子|男子|人物|角色|身形|身姿|妇人|少女|少年|\bwoman\b|\bman\b|\bperson\b|\bfigure\b|\bgirl\b|\bboy\b/i

/**
 * 是不是【呈现方式类镜头】—— 本镜的主体是「怎么呈现出来的」而不是「清晰可见的人」。
 *
 * @param opts.description 镜级 description（判定依据；result 不单独触发）
 */
export function isPresentationStyleShot(opts: {
  description?: string | null | undefined
  result?: string | null | undefined
}): boolean {
  const desc = String(opts?.description || '').trim()
  if (!desc) return false
  // ① 强信号单独成立
  if (PRESENTATION_STRONG_PATTERNS.some(re => re.test(desc))) return true
  // ② 弱信号 × 人物性主体（组合判定 ⇒ 不做关键词一刀切）
  const hasWeak = PRESENTATION_WEAK_PATTERNS.some(re => re.test(desc))
  if (!hasWeak) return false
  return PERSON_SUBJECT_PATTERN.test(desc)
}

/**
 * ★ 呈现方式镜的【主体槽位】文案（送 LLM 改写的中文源）。
 *
 * 目的 = 让主体槽位的【主语】是呈现方式本身，而不是「清晰可见的人 + 末尾追加一句剪影」。
 * 例: 镜 #12 ⇒ 「特写窗纸上的女子轮廓…」 ⇒ 期望英文主体段
 *     'a backlit silhouette of a woman behind a paper window, features indistinct'
 */
export const PRESENTATION_STYLE_SUBJECT_SECTION =
  '呈现方式: 本镜主体是【轮廓呈现】—— 画面主体是人物的剪影/轮廓本身, 面部不可辨识、不呈现清晰五官; 不要画成清晰可见的人, 不要把呈现方式降格成末尾的一句定语'

/** 主体槽位文案（便于断言与复用） */
export function presentationStyleSubjectSection(): string {
  return PRESENTATION_STYLE_SUBJECT_SECTION
}
