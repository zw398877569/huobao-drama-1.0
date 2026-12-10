/**
 * ★ msg-20261209-040 追加 AC9~AC12 + qa-20261210-002 —— 【呈现方式类镜头】的判定 + 主体槽位
 *
 * 【现象】(PM 单硬证据: drama 33 / ep40 / 镜 #12 / storyboard id=1363)
 *   description:「特写窗纸上的女子轮廓。她坐在桌前一动不动，头部微微低垂，手臂姿态像在描画。…」
 *   实际出图: 人在窗前被照亮 —— 不是窗纸上的剪影。
 *   原因: 主体槽位的主语写的是【清晰可见的人】，「shadow silhouette on the paper window」
 *         只是末尾追加的一句定语 ⇒ 模型跟主体走。
 *
 * 【★ qa-20261210-002: 判定收窄 + 主体槽位占位】
 *   ① 主体槽位: 呈现方式段必须【排在画面描述之前】, 且画面描述里以【清晰可见的人】为主语的
 *      句子要剪影化（中文源层改, 英文措辞由后端 LLM 产出）。
 *   ② 判定收窄: 上一版把 722 条里的 25 条判成呈现方式镜, 其中至少 7 条是正常镜
 *      （墙面合影的剪影 / 霓虹轮廓 / 硬币轮廓 / 面部特写的侧光轮廓 / 屏光勾勒的轮廓 /
 *        镜中窗纸外的模糊轮廓 / 掠过窗纸的鬼脸）⇒ 正常镜被改坏（角色立绘被摘掉）。
 *      ★ 不对称性: 漏判 = 画面没按剪影画（可再修）; 误判 = 正常镜被改坏（不可逆）⇒ 拿不准一律不判。
 *
 * 【判定口径 —— 只认三类, 其余一律 false】
 *   A 强信号: 不露脸 / 不可辨识 / 辨不清 / 只见轮廓 / 虚化到看不清 …（本身就是『呈现方式』的说法）
 *   B 身影: 人物的身影 = 投影形态（★ 不受光源排除 —— '月光勾勒出她细长的身影' 仍算）
 *   C 投影式: 同一小句里同时出现 ①人物 ②呈现方式词(剪影/轮廓/silhouette/shadow)
 *              ③投影落点(映/投/印/衬/透 … 或 介质+的: 窗纸/纸窗/窗纱/屏风/布帘/纱帘…)
 *              且 ④ 不在排除语境里（照片/合影/窗外/镜中/霓虹/硬币/侧光/屏光/月光…）
 */

export interface PresentationStyleInput {
  /** 镜级 description（判定依据；result 不单独触发） */
  description?: string | null | undefined
  /** 镜级 result（只作补充，不单独触发判定） */
  result?: string | null | undefined
}

/** 【A 强信号】本身就是『呈现方式』的说法 —— 单独出现即判 */
const PRESENTATION_STRONG_PATTERNS: RegExp[] = [
  /不露脸/,
  /不见(?:她的?|他的?)?脸/,
  /看不见(?:她的?|他的?)?脸/,
  /面部不可见/,
  /面部不可辨/,
  /不可辨识/,
  /无法辨识/,
  /辨不清/,
  /认不出/,
  /看不清(?:她的?|他的?)?(?:脸|面孔)/,
  /只见轮廓/,
  /只有轮廓/,
  /仅有轮廓/,
  /只剩轮廓/,
  /仅见轮廓/,
  /虚化到看不清/,
  /虚焦到看不清/,
  /模糊到看不清/,
]

/**
 * 【B 规则】『身影』= 投影形态 —— 但**不能**单独判：
 *   '只看见他的黑色身影'（背影）、'一个穿朴素长袍的身影静静站立'（真人）都不是剪影。
 *   ⇒ 要求同小句里同时有【光源词】或【投射动词】（'月光勾勒出她细长的身影' ⇒ 投影 ⇒ 判）。
 */
const LIGHT_SOURCE_PATTERN =
  /月光|阳光|晨光|暮光|侧光|逆光|背光|顶光|光线|灯光|台灯|油灯|烛光|灯火|火把|路灯/

/** 【B】投射动词（光把形体投出来） */
const CAST_VERB_PATTERN = /勾勒|勾出|映出|投出|印出|衬出|透出|映在|投在|映于|投到/

/** 人物的身影 */
const PRESENTATION_SHADOW_PATTERN = /身影/

/** 【C 投影式】呈现方式词 */
const PRESENTATION_NOUN_PATTERN = /剪影|轮廓|silhouette|shadow/i

/** 【C 投影式】人物主体 */
const PERSON_SUBJECT_PATTERN =
  /女|她|他|男|人|女子|男子|人物|妇人|少女|少年|\bwoman\b|\bman\b|\bperson\b|\bfigure\b|\bgirl\b|\bboy\b/i

/** 【C 投影式】投影动词（落在介质上的动作） */
const PROJECTION_VERB_PATTERN = /映在|映于|投在|投到|印在|衬在|透过|显现在|映出|投出|印出/

/** 【C 投影式】投影介质（+『的』也算） */
const PROJECTION_MEDIA_PATTERN = /窗纸|纸窗|窗纱|纱窗|屏风|布帘|纱帘|门帘|纸门|窗玻璃|窗户玻璃/

/**
 * 【排除语境 —— 照片 / 反射 / 别处】出现任一 ⇒ 不是『只能以轮廓呈现』。
 * ★ 与光源词【分开】：'月光勾勒出她细长的身影' 是投影（要判），
 *   而 '暖黄侧光勾出…轮廓' / '屏光与台灯共同勾勒…轮廓' 是光影边缘（不判）。
 */
const PROJECTION_EXCLUDE_BASE_PATTERN =
  /照片|合影|相片|图片|墙上|背面|窗外|墙外|门外|镜中|镜里|霓虹|硬币/

/** 【轮廓 / 剪影】额外排除【光源词】—— 光勾出来的轮廓是光影边缘, 不是剪影 */
const PROJECTION_EXCLUDE_LIGHT_PATTERN =
  /月光|侧光|逆光|背光|顶光|轮廓光|屏光|台灯|灯光|光线|光影|暖光|冷光|昏黄|晨光|暮光|阳光/

/** 排除语境 —— 剪影 / 轮廓 用（含光源词） */
const PROJECTION_EXCLUDE_PATTERN = new RegExp(
  `${PROJECTION_EXCLUDE_BASE_PATTERN.source}|${PROJECTION_EXCLUDE_LIGHT_PATTERN.source}`,
)

/** 排除语境 —— 身影 用（不含光源词：光源下的身影是投影） */
const PROJECTION_EXCLUDE_SHADOW_PATTERN = PROJECTION_EXCLUDE_BASE_PATTERN

/** 把 description 切成小句（逗号 / 句号 / 分号 / 顿号 都算边界） */
function splitClauses(text: string): string[] {
  return String(text || '')
    .split(/[，,。；;、！!？?\n]+/)
    .map(s => s.trim())
    .filter(Boolean)
}

/**
 * 是不是【呈现方式类镜头】—— 本镜的主体是「怎么呈现出来的」而不是「清晰可见的人」。
 * ★ 拿不准一律 false（误判会把正常镜改坏）。
 */
export function isPresentationStyleShot(opts: PresentationStyleInput): boolean {
  const desc = String(opts?.description || '').trim()
  if (!desc) return false

  // ① 强信号 A
  if (PRESENTATION_STRONG_PATTERNS.some(re => re.test(desc))) return true

  // ② 投影式 B: 同一小句里 【光源/投射动词 + 人物的身影】⇒ 投影形态
  //    （'他的黑色身影' / '穿长袍的身影' 这类真人/背影不判）
  for (const clause of splitClauses(desc)) {
    if (!PRESENTATION_SHADOW_PATTERN.test(clause)) continue
    if (PROJECTION_EXCLUDE_SHADOW_PATTERN.test(clause)) continue
    if (LIGHT_SOURCE_PATTERN.test(clause) || CAST_VERB_PATTERN.test(clause)) return true
  }

  // ③ 投影式 C: 同一小句里 人物 + 呈现方式词 + 投影落点, 且不在排除语境
  for (const clause of splitClauses(desc)) {
    if (!PERSON_SUBJECT_PATTERN.test(clause)) continue
    if (!PRESENTATION_NOUN_PATTERN.test(clause)) continue
    if (PROJECTION_EXCLUDE_PATTERN.test(clause)) continue
    const hasProjection =
      PROJECTION_VERB_PATTERN.test(clause)
      || (PROJECTION_MEDIA_PATTERN.test(clause) && /的/.test(clause))
    if (hasProjection) return true
  }
  return false
}

/**
 * ★ 呈现方式镜的【主体槽位】文案（送 LLM 改写的中文源）。
 *
 * ★ qa-20261210-002: 这段必须【排在画面描述之前】—— 排在后面时 LLM 会跟画面描述走,
 *   把主体写成『清晰可见的人』, 剪影只落成末尾定语（用户实机复现: 还是有人物在窗前）。
 */
export const PRESENTATION_STYLE_SUBJECT_SECTION =
  '呈现方式(主体): 本镜主体是【轮廓呈现】—— 画面主体是人物的剪影/轮廓本身, 面部不可辨识、不呈现清晰五官; 不要画成清晰可见的人, 不要把呈现方式降格成末尾的一句定语'

/** 主体槽位文案（便于断言与复用） */
export function presentationStyleSubjectSection(): string {
  return PRESENTATION_STYLE_SUBJECT_SECTION
}

/**
 * ★ qa-20261210-002: 把画面描述里【以清晰可见的人为主语】的句子剪影化。
 *
 * 只在【呈现方式镜】时调用；只改【送给 LLM 的中文源】⇒ 库里 description 原文不动。
 * 例: 「她坐在桌前一动不动, 头部微微低垂, 手臂姿态像在描画。」
 *   → 「剪影坐在桌前一动不动, 头部微微低垂, 手臂姿态像在描画。」
 *
 * ★ qa-20261210-002 收紧: 主语除了人称代词『她/他』, 还要覆盖【角色名】
 *   （例「画皮女抬手将发丝别到耳后」⇒「剪影抬手将发丝别到耳后」）——
 *   否则中文源里仍然留着以清晰可见的人为主语的句子, LLM 照样跟它走。
 *
 * @param personNames 本镜角色名（可空；只用于替换【句首】的角色名主语）
 */
export function silhouetteSubjectDescription(description: string, personNames: string[] = []): string {
  const src = String(description || '')
  if (!src.trim()) return src
  const names = personNames.map(n => String(n || '').trim()).filter(Boolean).sort((a, b) => b.length - a.length)
  const subjectPattern = names.length
    ? new RegExp(`^(\\s*)(${names.map(escapeRegExp).join('|')}|她|他)(?=[\\u4e00-\u9fa5])`)
    : /^(\s*)(她|他)(?=[\u4e00-\u9fa5])/
  // 只换【句首的人称/角色名主语】⇒ 换完主语就是『剪影』, 画面主体不再是清晰可见的人
  return src
    .split(/([。；;！!？?\n]+)/)
    .map((seg, i) => (i % 2 === 1 ? seg : seg.replace(subjectPattern, '$1剪影')))
    .join('')
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * ★ qa-20261210-002: 【机械可判】的中文源检测器 ——
 *   找出【仍以清晰可见的人为主语】的句子。
 *   验收口径: 呈现方式镜组装出的中文源里, 这个函数必须返回【空数组】——
 *   即『不得同时存在以清晰可见的人为主语的句子』与『剪影为主体』的句子。
 */
export function findPersonSubjectSentences(text: string, personNames: string[] = []): string[] {
  const names = personNames.map(n => String(n || '').trim()).filter(Boolean).sort((a, b) => b.length - a.length)
  const out: string[] = []
  for (const seg of String(text || '').split(/[。；;！!？?\n]+/)) {
    const s = seg.trim()
    if (!s) continue
    if (/^(她|他)/.test(s)) { out.push(s); continue }
    for (const n of names) {
      if (s.startsWith(n)) { out.push(s); break }
    }
  }
  return out
}
