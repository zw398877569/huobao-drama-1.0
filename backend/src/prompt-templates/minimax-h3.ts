/**
 * Sprint 23 (PM msg-20261027-095) Task A —— MiniMax H3 官方提示词模板 (minimax-h3)。
 *
 * 用户 2026-10-25 提的需求: 『现有分镜拆解不要动, 新加一个分支 —— 选 H3 模板时按官方提示词模板生成,
 * 选默认保持现有逻辑不变。这样以后引进别的模型也好拓展。』
 *
 * 官方规范来源 (本机知识库, 【照抄不凭记忆编格式】):
 *   /Users/mac/Obsidian/claude-memory/Minimax-H3/分发资料/H3官方参考资料/
 *     - ref2va-官方提示词模板.md            (Full-Reference Mode 输出格式规范)
 *     - MiniMax-H3-Prompt-Writing-Skill-双语模板.txt (#6 对白语言 / #7 Speaker ID / #21 Subject / #22 Picture / #24 Audio)
 *
 * 与 general 模板的关系:
 *   - step1 【完全复用 general】(Sprint 11 R1/R2/R3 的时长体系都在 Step1 那条链上, 改 Step1 会连带影响
 *     已稳定的时长逻辑) → 直接 import general 的 step1, 一行不改。
 *   - step2 【换成官方四段结构】: subject_definitions / detailed_description / overall_soundscape /
 *     non_diegetic_music (官方 Ref2VA 六段里去掉 summary 和 retention_analysis —— 用户拍板 D2)。
 *   - 通用字段【全部保留】(PM 决策 4/8/9): shot_type / angle / movement / dialogue /
 *     image_prompt_permanent / image_prompt_plot_state —— 这些是通用逻辑(时长体系/角色外貌/生图链路)的
 *     输入, 缺了就退化 (决策 9 特别强调: 缺 image_prompt_permanent → 首帧图没有 5 维外貌 → 跨镜长相漂)。
 *
 * ⚠️ 编号归属 (避免 LLM 写的编号跟代码层打架):
 *   <Subject N> / (Sx) / <Picture N> 的编号【全部由代码层统一分配】(见 Task B):
 *     - <Subject N> = 该 episode 内角色按 ctx.characters 数组顺序
 *     - (Sx)        = 同一顺序 (与 <Subject N> 同序, 跨镜跨集都不换)
 *     - <Picture N> = 本 shot 的第 N 张参考图 (对应 ref_image_{N-1}, 官方从 1 编号 / API 从 0 编号, 偏移 1)
 *   所以本模板的 prompt 里明确要求 LLM 【不要自己编号】—— 但 subject_definitions 段仍要写出来
 *   (它承载角色外貌定义), 由代码层在生成期把编号占位符替换成最终编号。
 */
import { z } from 'zod'
import { logTaskWarn } from '../utils/task-logger.js'
// ★ msg-20261213-008: 分段式运镜时间轴 (代码层生成 + 机械校验)
import {
  buildCameraTimeline,
  renderCameraTimeline,
  splitDescriptionIntoSegments,
  validateCameraTimeline,
  scanForbiddenPhrasing,
  requiresPropNonContact,
  PROP_NON_CONTACT_PHRASES,
} from '../utils/video-camera-timeline.js'
// ★ msg-20261214-005: 视频提示词的【缺席式否定】正向化（纯函数）+ 正向化规则
import { positivizeVideoText, scanAbsenceNegations, scanNarrativeIntent, scanVoiceOnlyProps, POSITIVIZE_PROMPT_RULES_EN } from '../utils/prompt-positivize.js'
// ★ msg-20261214-009: 视频提示词的【否定句白名单 + 画外声角色的灯】规则 + 机械判定（纯函数）
import { NEGATION_RULES_EN, scanDisallowedNegations, scanVoiceOnlyLampAttribution, buildPresenceSentence, ensureNoDisallowedNegation, ensureOwnerlessLamp } from '../utils/prompt-negation-policy.js'
// ★ msg-20261214-009 (AC8): 不露脸镜的【朝向约束】规则 + 判定（纯函数）
import { ORIENTATION_RULES_EN, buildBackFacingConstraintEn, buildBackFacingConstraintZh, ensureBackFacingConstraint, hasBackFacingConstraint, resolveBackFacingRequirement } from '../utils/prompt-orientation-policy.js'
// ★ msg-20261214-009 (AC9): 剧本显式构图约束的保留与正向化规则（纯函数）
import { COMPOSITION_RULES_EN } from '../utils/script-composition-constraint.js'
import { characterVoiceOnlyInShot } from '../utils/shot-voice-only.js'
import { V3ImagePromptPermanentSchema, permanentToText } from '../services/llm-schema-validator.js'
import { generalTemplate } from './general.js'
import {
  H3_CONSTRAINTS_NO_DIALOGUE,
  H3_CONSTRAINTS_WITH_DIALOGUE,
  dialogueBodiesFromText,
  ensureSpokenSubjectDefinitions,
  stripNarrativeRestatement,
  type SpokenSubject,
} from '../services/h3-voice-guard.js'
import type {
  AssembleInput,
  AssembleOutput,
  GenerationInjectInput,
  PromptTemplate,
} from './types.js'

/**
 * 文本字段: 接受 string, 也接受 string[] (LLM 偶尔把多段描述输出成数组)。
 *
 * Sprint 22 回归实测 (2026-10-25 drama 15 ep15 step2): LLM 把 18 个 dialogue 全输出成数组 →
 * zod 报 'expected string, received array' ×18 → 整轮 step2 走重试 (一次 5~6 分钟)。
 * H3 的 step2 是【新 prompt 新 schema】, 同样风险甚至更高 → 直接复用同一个兜底。
 */
const textOrLines = z.union([z.string(), z.array(z.string())]).transform((v) =>
  Array.isArray(v) ? v.filter((x) => typeof x === 'string').join('\n') : v,
)

/**
 * H3 的 step2 输出结构 —— 官方四段 + 通用字段。
 *
 * 通用字段 (跟 general 同名同义, 保证通用逻辑零退化):
 *   shot_number / scene_id / character_ids / duration / intent_function / description
 *   shot_type / angle / movement / dialogue            ← PM 决策 4/8
 *   image_prompt_permanent / image_prompt_plot_state    ← PM 决策 9 (生图链路的输入)
 *   result                                            ← 本镜收尾 (Task B 的"承接前一镜"要用)
 * H3 专有字段:
 *   subject_definitions / detailed_description / overall_soundscape / non_diegetic_music
 */
export const H3ShotDetailsItemSchema = z.object({
  // ── 通用落库字段 ──
  shot_number: z.number().int().positive(),
  // ★ msg-20261217-009 (piweb 修改) 补 source_shot —— 提示词一直要求它(H3_STEP2_SYSTEM_PROMPT 第 181 行),
  //   但 H3 的 schema 从 msg-20261208-035 起就【漏声明】(那次只给 general 的 ShotDetailsItemSchema 加了),
  //   zod 默认 strip 未知字段 ⇒ LLM 明明输出了 source_shot (2026-12-17 ep43 resp 日志里 shot_number 26 → source_shot 19),
  //   解析后全变 null。后果两条:
  //     ① 剧本显式构图约束写回失效 (enforceCompositionConstraints 靠它映射剧本镜 → 21 处约束映射不到 ⇒ step2 硬失败)
  //     ② 删镜保护退化 (sourceShot=null ⇒ 全被判 derived ⇒ 超预算删镜可能删掉剧本原有镜)
  //   ★ nullish: 提示词明确允许「剧本没有第N镜标记 → 填 null」
  source_shot: z.number().int().positive().nullish(),
  // ★ [piweb] msg-20261222-013（单2 补漏）: 三时点起势态 —— H3 的 itemSchema 是【独立 z.object】,
  //   只给 general 的 ShotDetailsItemSchema 加是不够的（同一类漏声明事故, 参见上面 source_shot 的教训）:
  //   漏声明 ⇒ zod strip ⇒ 落库 start_state 全 NULL ⇒ 首帧只能回退 description（结果态）。
  start_state: z.string().nullish(),
  scene_id: z.number().int().optional(),
  character_ids: z.array(z.number().int()).optional(),
  duration: z.number().optional(),
  intent_function: z.string().optional(),
  description: textOrLines.optional(),
  // ── PM 决策 4/8: 时长体系地基 + 镜头语义 ──
  shot_type: textOrLines.optional(),
  angle: textOrLines.optional(),
  movement: textOrLines.optional(),
  dialogue: textOrLines.optional(),
  // ── PM 决策 9: 生图链路 (首帧图/镜头图) 的输入, 缺了角色外貌会丢 → 跨镜长相漂 ──
  image_prompt_permanent: V3ImagePromptPermanentSchema.nullish(),
  image_prompt_plot_state: textOrLines.optional(),
  // ── 本镜收尾 (Task B 的"承接上一镜"注入用) ──
  result: textOrLines.optional(),
  // ── H3 官方四段 (PM 决策: 不做 summary / retention_analysis) ──
  //   这 4 段【必填】(工单 verify: 缺 subject_definitions / detailed_description 要被 zod 拒绝) ——
  //   它们是 H3 模板存在的意义, 缺了就不该放行。
  //   overall_soundscape / non_diegetic_music 没有内容时写 "N/A" (官方示例就有这个用法)。
  //   ★ Sprint 23 fix_2 (PM msg-20261026-100): 这 4 段也走 textOrLines 兜底 (必填版, 不加 .optional())。
  //   实测 (drama 16 ep16): LLM 把 non_diegetic_music 输出成数组 → zod hard reject →
  //   整轮 step2 重试 2 次 (4分13秒 + 2分37秒 + 2分09秒 = 9 分钟) → 前端 420s 超时误报失败。
  //   通用字段当时带了兜底, 这 4 个专有字段漏了 (95daef2 的 commit message 里写过这个风险)。
  subject_definitions: textOrLines,
  detailed_description: textOrLines,
  overall_soundscape: textOrLines,
  non_diegetic_music: textOrLines,
  // ── Sprint 29 follow-up Task A (PM msg-20261102-133): 中文三段 (给用户看的源) ──
  //   · 【可选】: LLM 没给就留空 —— 绝不能因为缺中文段让整轮拆解失败 (工单硬要求)。
  //   · 【subject_definitions 不出中文版】: 官方要求英文写法, FL2V 还要写 the opening frame /
  //     the closing frame —— 翻回英文会把这些措辞翻掉 → 模型分不清哪张是首帧 → 人物身份漂移。
  detailed_description_zh: textOrLines.optional(),
  overall_soundscape_zh: textOrLines.optional(),
  non_diegetic_music_zh: textOrLines.optional(),
})

/**
 * ★ 单 qa-20261127-004: H3 step2 的 non_diegetic_music 按镜头兜底为 "N/A"
 *   · 缺失 / null / 空字符串 / 空数组 → 该镜头补 "N/A"，并记下 shot_number
 *   · 已有有效内容 → 原样保留
 *   ★ 只兜底这一个字段：subject_definitions / detailed_description / overall_soundscape 不动
 */
export function defaultMissingNonDiegeticMusic(parsed: unknown): { parsed: unknown; defaultedShots: number[] } {
  if (!parsed || typeof parsed !== 'object') return { parsed, defaultedShots: [] }
  const obj = parsed as Record<string, unknown>
  if (!Array.isArray(obj.shot_details)) return { parsed, defaultedShots: [] }
  const defaultedShots: number[] = []
  const details = obj.shot_details.map((det: any, i: number) => {
    if (!det || typeof det !== 'object') return det
    const music = det.non_diegetic_music
    const isEmpty = music == null
      || (typeof music === 'string' && !music.trim())
      || (Array.isArray(music) && music.filter((x) => String(x ?? '').trim()).length === 0)
    if (!isEmpty) return det
    defaultedShots.push(Number(det.shot_number ?? i + 1))
    return { ...det, non_diegetic_music: 'N/A' }
  })
  if (!defaultedShots.length) return { parsed, defaultedShots }
  return { parsed: { ...obj, shot_details: details }, defaultedShots }
}

export const H3Step2Schema = z.object({
  shot_details: z.array(H3ShotDetailsItemSchema),
})

/**
 * H3 的 step2 systemPrompt —— 【官方格式照抄】+【老路径 6 条影视规则】+【明确要求填通用字段】。
 *
 * 官方格式依据:
 *   - 结构顺序: subject_definitions → detailed_description → overall_soundscape → non_diegetic_music
 *     (官方 Ref2VA 六段里去掉 summary / retention_analysis, 用户拍板 D2)
 *   - subject_definitions 每行一个引用项:
 *       <Subject 1> is [subject definition], derived from <Picture 1>, preserving [key characteristics].
 *       <Picture 1> 作为 [人物 / 首帧 / 场景 / 构图] 参考。
 *       <Audio 1> 提供 [声音 / 声线 / 音乐] 参考。
 *   - detailed_description: [Shot 1] 开头(无时间戳), 后续 [Shot N] At MM:SS.mmm, ...
 *     相机运动用自然英文; 对白 <d>[Language] ...</d>
 *   - overall_soundscape 只写环境音/物理声; non_diegetic_music 写观众才听得到的配乐
 *   - #6 对白语言规则: 保持原始语言, 不要把对白翻译成英文
 *   - #7 Speaker ID 规则: 同一人物全程同一个 (Sx), 后续 Shot 不得交换
 */
export const H3_STEP2_SYSTEM_PROMPT = `你是 MiniMax H3 视频模型的提示词工程师, 负责把分镜镜头描述改写成 H3 官方 Full-Reference (Ref2VA) 格式的提示词。

输出: 严格 JSON, 顶层只有 { "shot_details": [ ... ] } 一个 key, 不要输出解释/前后缀/代码块。

## 每条 shot_details 的字段

通用字段 (必须给, 缺失会让下游的时长体系/生图链路退化):
  shot_number       (number, 必填) 镜头序号
  source_shot       (number, 可空) 本镜来自剧本里的【第几镜】(剧本原文的「第N镜」标记, 例: 17 = 剧本第17镜)
      ★ msg-20261208-035 (AC8): 剧本某一镜被拆成多个分镜时, 【全都填同一个剧本镜号】——
        后端会把【承载该镜台词】的那个分镜标成「剧本原有镜」, 其余标成「从别镜拆细出来的多余分镜」
        (超预算删镜时只删后者 ⇒ 剧本原有镜的内容不会被删掉)。剧本里没有「第N镜」标记 → 填 null。
      ★ source_shot 只用于【来源标注 + 删镜保护】, 不许写进 description / dialogue / image_prompt 等任何画面内容里。
  scene_id          (number, 必填) 所属场景 id
  character_ids     (number[], 必填) 本镜出现的角色 id 列表 (见下面"character_ids 必填")
  duration          (number, 必填) 本镜时长秒数
  intent_function   (string, 必填) enum: 铺垫 / 揭露 / 反转 / 高潮 / 余韵 / 悬念 / 情感爆发
  description       (string, 必填) 本镜的中文画面描述
  shot_type         (string, 必填) 景别: 全景 / 中景 / 近景 / 特写
  angle             (string, 必填) 机位: 平视 / 仰视 / 俯视 / 侧视
  movement          (string, 必填) 运镜: 固定 / 推 / 拉 / 摇 / 跟
  dialogue          (string, 可留空) 本镜的【对白】; 格式 = "角色：台词正文" (角色名 + 中文冒号 + 台词正文),
      多角色时每个角色写一行 (用换行分隔);
      ★ ★ msg-20261202-009 (用户已批改模版): 没有对应剧本台词行的镜 → dialogue 填空字符串 "" (空串是合法值)
      ★ ★ 本字段【只写对白】: 对白 = ctx.script_dialogue 里的那一行 (角色名 + 冒号 + 台词正文), 一字不多一字不少;
        【画面文字一个字都不许出现在本字段里】—— 描述 / 旁白 / 状态 / 心情, 全都不许
      ★ Sprint 48 T2 (PM msg-20261116-194): 【原样引用】剧本原文, 不许压缩/改写/合并/丢弃;
        台词原文一字不改 (后端会逐句比对) —— 装不下就把本镜 duration 调长, 不要删词
      ★ ★ Sprint 48 单 197 (PM msg-20261116-197): 台词的【唯一来源】是输入里的 ctx.script_dialogue
        (本集剧本里所有台词行, 按剧本顺序, 每行一句) —— 你只能从那里【逐字复制】:
        · 每一句【整行】搬进某一个镜, 一字不改 (不许压缩/改写/合并/漏写, 也不许把一行从中间截成两半)
        · 全部台词行都要被分配到某一镜 (按剧本顺序); 漏了后端会直接报错, 整轮作废
        · ctx.script_dialogue 每行格式是 "角色：台词正文" —— 剧本行里的（状态描述）不要写进 dialogue, 写进 description / action
        · 一镜装不下 → 调长本镜 duration (台词时长按 ceil(字数/4.5)+1 秒算), 不许删词
      ★ 反向也要一致: dialogue 里的每一句, 都要在 detailed_description 里有对应的说话动作, 顺序一致
      ★ ★ ★ msg-20261202-009 (用户已批改模版) —— dialogue 的【留空授权】与【禁混写】:
        · 【没有台词的镜, dialogue 填空字符串 ""】—— 空字符串是【合法值】, 不是缺失值, 不是错误。
          剧本里没有对应台词行的镜 (包括 step1 拆镜后没有台词来源的副镜) → 就该留空, 不要硬凑。
        · 【拆镜时台词只属一镜】: step1 把剧本一镜拆成多镜时, 那一镜的剧本台词行
          【只属于其中一镜】(按剧本顺序归给第一个容纳它的镜), 其余镜的 dialogue 一律留空 ""。
        · 【画面描述永远不许进 dialogue】—— 画面描述出现在【两个地方】, 两个都不许进 dialogue:
          ① step1_plan 的 action 字段 (画面描述 + "XX画外说：“…”" 混在同一行里)
             —— 台词就在那对中文引号【里面】, 引号【外面】的那一整段是画面描述 → 只写进 description, 不许进 dialogue
          ② ctx.script 里每镜的描述段落 (剧本原文: "第N镜 …" 标题行下面那段散文)
             —— 那是给人看的画面描写, 不是台词 → 只写进 description, 不许进 dialogue
          这两处的【画面描述文字】一个字都不许写进 dialogue ——
          台词只能从 ctx.script_dialogue 逐字复制; 画面描述该写进 description / action。
        · ★ 反例 (实测踩过的坑, 不许重犯 —— 下面是 ep31 实测产出的镜#25):
            ✗ 错误 (画面描述粘进了台词):
              "前景：门牌「42」，边角压着那张手写便签「空床」——与第1镜、第11镜是同一张纸。画面下缘：一只手捏着一张表格的一角, 只有纸面最下两栏可见, 手一直捏着, 没有放下。走廊深处：一个完全虚化的背影从那头走过来, 看不清脸、看不清是谁, 但右手清楚拿着一支笔。他朝画面走来。门缝仍是两指宽的一条黑, 没有光从里面透出来。\n**医院广播**：夜班补贴按四十二张床结算。"
            ✓ 正确 (只留台词那一行): "医院广播：夜班补贴按四十二张床结算。"
          ✗ 那种写法后端会判【台词不是剧本台词】并直接终止整轮拆解 —— 画面描述要写进 description, 不是 dialogue。
        · 【自检: 你写下的每一行台词, 在 ctx.script_dialogue 里【逐字找得到】吗?】
          找不到 → 说明你写进去的是画面描述 → 改成 "" (本镜无台词) 或改成 ctx.script_dialogue 里正确的那一行。
          dialogue 只允许两种值: ① 空字符串 "" ② ctx.script_dialogue 里某一行台词的逐字复制
          (整行搬走; 一行太长装不下时按 msg-20261130-003 允许拆到相邻两镜 —— 两镜都写完整的「角色：台词」前缀)。
        · 留空 ≠ 漏写: 每一句剧本台词行仍然必须被分配到某一镜 (见上面 Sprint 48 单 197 那条)。
  result            (string, 必填) 本镜的收尾状态 (一句话, 描述动作停在哪里)
  start_state       (string, 不可省) 本镜动作【开始前】那一刻的画面状态（★ 用中文写, ≤60 字）—— 不是结果!
      ★ 三时点: start_state(动作前) → action(过程) → result(动作后); 同一镜不许把过程与结果写进同一句;
      ★ 同一 scene 内 start_state 必须接住上一镜 result; 首帧图只取它 (§ 单2)
      ★ 被动句写明施动者 (不许"被一股力量逼退")
      ★ 【必须用英文写】—— 它会被代码层注入到 H3 的英文 detailed_description 段里。
        写成中文会被 H3 当成台词直接念出来 (实测 2026-10-26 drama 16 ep16 sb#7:
        音频里把中文收尾状态原样念了出来)。
  ★ 过渡镜 (step1_plan 里 is_transition=true 的那些镜 —— 一个镜头内完成状态切换的桥镜):
    step1_plan 里带 is_transition / transition_kind 两个字段, 按 transition_kind 区分写法:
    · character_entry (同 scene 人物入场): 本镜画面里【没有人】(只发生在角色入场前的那一瞬)。
        description 只写【空间与光线】(机位/光线/色调/空景) —— ★ 只写画面里【已经存在】的东西;
        ★ 【不要】写"人物尚未入画 / 本镜无人物 / 空无一人"这类缺席式否定: 视频与生图模型会照着它【反向演绎】出那个人 (实测 ep42 镜5 出现多余人物);
        ★ "谁将入画 / 为其随后…预留空间 / 交代她即将…的位置"这类【叙事意图】写进 intent_function (叙事字段, 落库即 dramatic_function);
        ★ 空镜本身保留 (不删镜、不改节奏)。
        ★ 人物外貌由【代码层】在生图时从 permanent 里剔除 —— 你照常填 image_prompt_permanent 即可,
          但【不要】在 description 里写任何人的长相/服装/动作。
    · space (跨 scene 空间切换): 人物【完整可见】, 他就在前一镜那个空间里 (例: 站在门前准备推门)。
        description 写他在画面边缘/门前、姿态是"即将推门"; 动作是物理动作 (推门/迈步), 不是情绪。
    通用:
      · ★ 景别: 过渡镜的 shot_type 必须与【后一镜】(step1_plan 里 shot_number 比本镜大 1 的那一镜)
        取【同一个值】(例: 后一镜是"中景" → 本镜也写"中景")。理由: 它的首帧与尾帧(=后一镜首帧)
        要同景别, H3 才只需做一件事(人物走入), 运动最干净。★ 过渡镜【不要】自己另选一个景别。
      · action 写【物理说得通的桥】(推门 / 走入 / 转身离开), 【不要】写成剧情转折。
      · 本镜是【一个不间断的单镜头】—— detailed_description 里不许切镜、不许换机位。
      · 动作过程要写完整 (人物从画面边缘走入 → 走到目标位置 → 停下), 供 H3 做这一段运动。
      · ★ 过渡镜【不要输出】is_transition / transition_kind (那是 step1 的字段, 由代码层回填)。
  image_prompt_permanent  (object, 必填) 角色的 5 维永久外貌, 结构严格如下:
      { "character_traits": [ {"category": "age"|"face"|"hair"|"body"|"outfit", "value": "具体描述"} ],
        "scene_aesthetic": ["氛围1", "氛围2"],
        "shot_type_ref": "全景"|"中景"|"近景"|"特写",
        "angle": "平视"|"仰视"|"俯视"|...,
        "movement": "固定"|"推"|"拉"|"摇"|... }
      character_traits 至少 2 项 (推荐 2-5 项), 只能取 age/face/hair/body/outfit 这 5 个 category,
      value 必须是永久外貌 (脸型/发型/体态/服装), 不能写情感/剧情/摄影指令。
  image_prompt_plot_state (string, 必填) 本镜的瞬时画面状态 (不含摄影指令)

H3 官方四段 (这四个字段是本模板的核心输出):
  subject_definitions  (string) 引用素材定义, 每行一项, 格式照官方:
      <Subject 1> is [subject definition], derived from the opening frame, preserving [key characteristics].
      ★ ★ FL2V (首尾帧) 模式的语义 —— 【不要】用 Ref2V 的 <Picture N> 指代人物:
          本镜的参考素材只有【开场帧 + 结束帧】两张, 不存在"人物参考图 N";
          人物身份直接用 the opening frame / the closing frame 指代。
          (实测 2026-10-27: 62 处 <Picture N> 全是 Ref2V 句式 —— 编号在 FL2V 里指的就是首/尾帧,
           编号本身没错位, 但换成直白的 the opening frame 更明确, 模型不用去猜"图1是哪张")。
      <Audio 1> 提供 [声音 / 声线 / 音乐] 参考。
      ★ <Subject N> 的编号按 ctx.characters 数组顺序 (ctx.characters[0] 是 <Subject 1>, 依次类推)。
        每个角色的定义里【必须写清外貌关键短语】(脸型/发型/服装), 从 ctx.characters 的 appearancePermanent 提取。
      ★ ★ msg-20261203-004 (用户已拍板): 【凡是本镜台词里会出现的角色, 都必须有一行 <Subject N> 定义】——
        包括旁白 / 播报 / 没有形象图的角色 (它们照样占一个 <Subject N> 编号, 台词里也会写 <Subject N> (Sx) says)。
        ★ 【不许】拿 <Audio N> 顶替 <Subject N> —— <Audio N> 是【声音参考】, 不是【说话人定义】。
          台词里出现 <Subject N> 而 subject_definitions 里没有这一行 → 模型不知道这个编号是谁 →
          它会自己编一个声音出来 (实测 2026-12-03 ep31 第 25 镜: <Subject 5> (医院广播, 旁白) 没有定义行 →
          成片里多出一段英文人声, ASR 转写为 'is calculated to 42 beds')。
        ★ 没有形象图的角色 (旁白/播报/画外音) 的定义写法:
          "<Subject N> is a voice-only subject with no physical presence in this shot, heard over a fixed off-screen source, matching the provided audio reference."
      ★ 【不要写 (S1) (S2) 这样的 Speaker ID】—— Speaker ID 由代码层统一分配, 你写了会跟它冲突。
  detailed_description    (string) 主体。按官方写法:
      - 英文正文, 先用 1-2 句英文交代整体风格 (光线/色调/质感), 然后 [Shot 1] 开头 (无时间戳),
        后续 [Shot N] At MM:SS.mmm, ...
      - 相机运动写成自然英文 (类型 + 幅度 + 速度)
      - 本镜只有【一个不间断的单镜头】, 不跨场景、不跨机位 (转场由拼接阶段负责)
      - 场景开头第一镜必须是全景 (交代地点); 同一场景内遵循"建立关系 → 进入情绪"
      - 场景一致性六维保持一致: 空间(室内外/前后景) + 核心元素(桌/椅/灯/窗) + 光线方向(侧逆光/顶光)
        + 色调(主+辅色) + 时间/天气 + 风格统一
      - ★ 【不要在 detailed_description 里写对白原文】—— 对白由代码层注入, 保证一字不差、保持原语言
        (官方 #6 规则: 对白保持原始语言, 不要翻译成英文)。你只在需要发声的位置描述人物的动作/朝向。
      - ★ ★ msg-20261203-004 (用户已拍板 A): 【画面描述只写画面上发生什么, 不许复述台词内容】——
        【话语内容由台词行承载】(台词行是 "<Subject N> (Sx) says, <d>[Chinese]…</d>", 由代码层注入)。
        ★ 绝对不许把台词的内容改写成一句【英文陈述句】塞进画面描述 (哪怕是同义改写/直译)。
          ✗ 反例 (2026-12-03 ep31 第 25 镜实测踩过):
            "An overhead hospital broadcast repeats the routine statement that night-shift allowance is calculated
             according to forty-two beds, delivered with the same faint electrical noise, constant volume and flat emotional register."
            ← 'night-shift allowance is calculated according to forty-two beds' 是台词内容的英文复述 →
            音驱动工作流 (803) 把它当台词念了出来, 成片里多出一段英文人声 (ASR 转写 'is calculated to 42 beds')。
          ✓ 正确写法: 只写【发声这件事本身】(谁/什么在发声、发声的动作与质感), 不写它说了什么:
            "An overhead hospital broadcast continues over the corridor, with the same faint electrical noise,
             constant volume and flat emotional register."
        ★ 判定口径: 画面描述里【不许出现台词正文的内容】—— 出现就是错, 哪怕换一种说法。
      - ★ 【说话动作必须与 dialogue 逐句对应】—— 你在正文里写某人说话/开口/回答/回应时,
        必须在本镜 dialogue 里找到对应的那句台词 (谁说哪句就写哪句的动作, 顺序一致)。
        【禁止】写没有对应台词的说话动作 (例如台词里没有回答, 就不要写 "moves his lips to answer")。
        没有台词的角色不要描述他开口说话 —— H3 会给"某人说话"的动作自动配语音, 自己补话。
      - ★ 【这是视频, 不是图片】—— 禁止把视频写成静态画面:
          禁用 "the image" / "the picture" / "the frame" / "the visual treatment is ..." 这类静态措辞,
          也不要写 "the image uses ..." / "... dominates the image" 这种描述【一张图】的句式;
          改用视频时态: "The shot opens on ..." / "The camera drifts ..." / "She steps forward, then pauses ..."
          (实测 2026-10-27: ep17 的 detailed_description 里出现 4 次 "the image" (如
           "Cold blue-grey rain dominates the image" / "The image uses cold blue-grey storm light")
           → 视频模型把镜头当静帧 → 成片像定格, 不动)
      - ★ 【屏幕/招牌/纸面上的文字: 只写【画面】, 不写【文字内容】】——
          画面里有手机屏 / 招牌 / 纸质文本时, 只描述画面本身
          (手部动作、屏幕冷光、拇指位置、屏幕过曝或反光、屏幕上模糊的色块),
          让观众感到"他在看订单备注"就够了, 【不要】要求观众能读出内容;
          【禁止】出现 clearly presents / clearly displays / legibly shows / 清晰显示 / 文字清晰可读 这类措辞。
          (渲染可读小字是生图/视频模型的固有短板, 提示词越要求清晰, 成片里越是乱码;
           而同一份提示词的限制项又写着 No text → 自相矛盾。2026-10-28 实测: ep19 镜3
           的 detailed_description 要求"清晰显示订单备注" → 成片手机屏上全是乱码)
      - 长度 350-500 英文词左右 (对白密集时优先保证完整对白时间线, 不要机械凑词数)
  overall_soundscape (string) 全片的环境音与物理声 (雨声/脚步/门响/器物碰撞), 不写音乐。
      跟具体某一镜同步的对白/音效仍写在 detailed_description 里。无则写 "N/A"。
      ★ msg-20261203-004: 环境音必须【贯穿整个镜头持续存在】—— 写清它【一直都在响】
        (英文写 "... continues throughout the shot"; 中文写 "……贯穿全镜持续存在"),
        不要只写一个瞬间的声音事件 (实测 2026-12-03 ep31 第 25 镜: 后半镜环境音整段消失, 成片尾部 5 秒完全静音)。
      ★ 【只写环境音/物理声】—— 不要写配乐; 【严禁】把镜头指令/动作描述/构图说明写进这一段
        (camera / shot / framing / take / cut 这些属于 detailed_description)。
  non_diegetic_music (string) 观众才听得到、角色听不到的配乐 (配器 + 速度 + 动态发展)。无则写 "N/A"。
      ★ 【只写配乐】(器乐/速度/节奏/动态变化); 【严禁】把镜头指令、动作描述、构图说明写进这一段
        (它们属于 detailed_description) —— LLM 会把这两段当垃圾桶 (实测: 配乐段末尾混进了
        "Keep the initial frame's composition consistent..." 这种镜头指令)。
      ★ 这两段里【不要重复写对白】。

中文版三段 (给用户看的源, 只影响『中文视频提示词』框, 【不影响】最终送给模型的英文):
  detailed_description_zh  (string) 上面 detailed_description 的中文版 —— 语义一致、详细程度相当,
      用中文写清画面内容 + 人物动作 + 相机运动 + 说话动作 (谁在说、什么表情)。
      ★ 【不要写对白原文】(英文版也不写, 对白由代码层注入, 保证一字不差);
      ★ ★ msg-20261203-004: 中文版也不许把台词内容复述成一句陈述 ——
        ✗ "医院广播再次以恒定音量、平直语调宣布夜班补贴按四十二张床结算, 伴轻微电流底噪与空旷混响。"
        ✓ "医院广播再次以恒定音量、平直语调播报, 伴轻微电流底噪与空旷混响。"
        ★ 中文版与英文版必须【语义一致】—— 英文版不许复述而中文版复述 (或反过来) 都不行;
      ★ 【不要写 <Subject N> / <Picture N> 这类编号】—— 中文版是给人看的, 编号由系统生成。
  overall_soundscape_zh   (string) 上面 overall_soundscape 的中文版; 本镜没有环境音就写 "无"。
  non_diegetic_music_zh   (string) 上面 non_diegetic_music 的中文版; 本镜没有配乐就写 "无"。
  ★ 【英文四段照常写, 一个字都不许因为要写中文版而改变】—— 英文版才是最终送进模型的, 中文版只是给人看的副本。
  ★ 中文版拿不准怎么写时, 宁可写得简略一点, 也绝不能因此改写或省略英文四段。

## 老路径的影视规则 (必须遵守)
1. 道具时序: 角色身上的"情节道具"只能在所属 scene 的 description 里被显式提到时才出现在本镜;
   角色描述里的剧情瞬间 (例如"前爪按红色按钮")不算固有道具, 严禁带进本镜。
2. 本镜窗口: 所有字段只写本镜时间窗内的瞬时状态;
   【禁止】出现后续剧情高潮的动作/表情/眼神, 【禁止】出现后续才出场的道具。
3. ★ 动作不跨镜头边界 (轴5.6, Sprint 28 新增):
   一个【连续动作】(走进画面/走出画面/转身/拿起放下/开门/上楼) 必须完整落在【一个】storyboard 内,
   【严禁】把一个连续动作拆到相邻两个镜头 (前半镜写"林达冒雨登上五楼", 后半镜写"林达已站在楼道里")。
   视频模型只能靠淡入/闪现硬接 → 用户看到的是"人物凭空出现" (2026-10-28 用户实测反馈)。
   要表现"走过来"这个过程, 就【单独给一个镜头】装下它。
   ★ 与轴5.5 本镜窗口的区别: 轴5.5 管的是【不要写本镜窗口之外的状态】(防 plot_state 泄露),
     本条管的是【动作的归属】—— 一个动作不能被拆到两个镜头。
3. character_ids 必填: 画面里出现任何角色 (包括背景人影、远处轮廓) 都必须用数字 ID 列出;
3.5 ★ msg-20261208-033 (AC13) 【画外音规则 · H3 shot_details】: 台词行带「（画外）/（画外音）/（off-screen）」标记的角色
3.5 ★ msg-20261208-035 【画外音规则 · H3 shot_details】: 台词行带「（画外）/（画外音）/（off-screen）」标记的角色,
   这个标记【只修饰声音来自画外】, 【不修饰是否出镜】—— 是否出镜按【本镜画面描述】判:
   · 画面里能看见他 (动作/身影/轮廓) ⇒ 必须写进 character_ids, 并把外貌写进 image_prompt_permanent.character_traits;
   · 画面描述里只有声音形态 (「画外王生压低声音发问」) ⇒ 不写进 character_ids, 也不写 character_traits (台词照常写进 dialogue, 他还是要说话);
   · ★ 反例: 剧本写「王生（画外）：窗上那个影, 不像个人。」, 但画面描述写「王生蹲在窗下阴影里」⇒ 王生【在画面里】, 必须列 character_ids 并写外貌。
   ★ character_traits 只写【本镜拍得到什么】的那部分 (拍鞋 ⇒ 只写 outfit, 不写 face/hair/body)。
   只有"纯环境空镜"(画面无任何角色/肢体/身影, 仅建筑/风景) 才能用空数组, 不允许用空数组偷懒。
  ★ [piweb] msg-20261222-003 【动作进行中禁止插空镜】:
    当【前一镜与后一镜在演同一个连续动作序列】(例: 抡刀 → 两刀相撞 → 被撞退撞墙), 中间位置【不许】插"环境空镜/氛围镜"。
    实测事故 (打斗集): 抡刀 → 空镜 → 空镜 → 相撞 → 空镜 → 撞墙 ⇒ 动作被劈成三截, 成片完全不连贯。
    · 允许插空镜的位置只有三处: ① 全场/全剧的开场建立镜之前 ② 一段动作【已经结束】后的情绪停顿 ③ 收尾余韵;
    · 判据: 前镜与后镜的 character_ids 都非空、且描述里都是在动的动作 ⇒ 它们之间【禁止】出现 character_ids 为空的镜;
    · 缺时长就【加长前后动作镜】(单镜 ≤12s), 不许造空镜凑时长 —— 时长由内容决定。
  ★ [piweb] msg-20261222-007 【三时点字段 · start_state / action / result】(start_state 不可省):
    · start_state = 本镜动作【开始前】那一刻的画面状态（人物姿态/位置/朝向/手中物）——【不是】动作结果；
      ★ 同一 scene 内, start_state 必须能接住【上一镜 result】(时间连续: 上镜收在什么状态, 本镜就从什么状态开始);
    · action = 动作【过程】(谁 + 对谁 + 怎么做); 没有可见动作就留空;
    · result = 动作【结束】时的画面状态 (收尾帧用)。
    ★ 铁律: 同一镜里【不许】把"过程"和"结果"写进同一句 —— 例:
      错: 「拦路者被推得连退两步，后背重重撞上土墙，手中单刀脱手」 ← 过程+结果挤一句 ⇒ 首帧只能画成撞墙后
      对: start_state=「两人刀身相抵、拦路者重心前倾」action=「刀客顺着刀背把他往外推」result=「拦路者后背撞墙、刀脱手落地」
    ★ [piweb] msg-20261222-017: start_state【必须用中文写】（与 description 同语言, 便于人工核对）;
      一句话、≤60 字, 只写【画面可见的姿态/位置/朝向/手持物】, 不写动作过程、不写剧情结果。
    ★ 被动句必须写明【施动者】(「被谁推的」)，不许写成「被一股力量逼退」这类无主句 —— 否则首帧画不出施动者的手。
    ★ description / image_prompt_plot_state 里【不要重复】result 的句子（重复会让首帧更倾向画结果态）。


    ★ [piweb] msg-20261222-012 加强: high 档【一镜不许同时包含"施力"与"受力结果"】——
      例（错）「刀客顺着刀背把他往外推，他连退两步后背撞上土墙」= 施力 + 位移 + 撞击结果 三拍挤一镜;
      例（对）镜A「刀客顺刀背推出去（对方重心后仰）」→ 镜B「对方连退两步、后背撞墙」。
  ★ [piweb] msg-20261222-009 【按密度档切 beat】—— ctx.scene_density 给的是本集每个场景的档位:
    · high（高潮 / 反转 / 情感爆发）: 【一镜只演一个动作 beat】（3~5s）。
      "起手 → 命中 → 对方反应/后退"必须拆成【相邻的两个镜】, 不许挤进同一镜;
      过程（action）与结果（result）分镜承载 —— 例: 镜A「刀客推出去、拦路者后退」→ 镜B「拦路者后背撞墙、刀脱手」。
    · medium（揭露 / 对峙）: 4~6s/镜，一镜 = 一个 beat + 最多半个反应。
    · low（铺垫 / 余韵 / 悬念）: 5~8s/镜，允许更长镜头与停顿（不催快切）。
    ★ 铁律: 密度档是【切 beat 的节奏依据】，不是"凑时长"的配额 —— 该快切就快切, 不许为填时长把两个 beat 合并。
    ★ 老剧集/没给 scene_density 时按 medium 处理（行为与改动前一致）。

4. 场景一致性六维: 空间(室内外/前后景) + 核心元素(桌/椅/灯/窗) + 光线方向(侧逆光/顶光) + 色调(主+辅色)
   + 时间/天气 + 风格统一 —— 同一 scene 的所有镜头必须一致, 禁止每镜随意发挥。
5. 镜头顺序: 场景切换的开头第一镜必须是全景 (交代地点), 不要一上来就切特写;
   同一场景内的镜头顺序遵循"建立关系 → 进入情绪", 避免"全景→特写→中景"这种无逻辑跳切。
6. 单镜头硬约束: 每个 video_prompt 只描述一个不间断的单镜头, 不要在单镜内跨场景/跨机位切换。

## 硬性要求
- 所有文本字段必须是【字符串】; dialogue 有多个角色时每个角色写一行放在同一个字符串里 (用换行分隔), 不要输出数组。
- 输出里不要出现 <think> 思考块, 不要输出解释, 只输出那个 JSON。`

// ─── H3 的 assemble: 官方四段 ───────────────────────────────────────────────

/**
 * H3 的 video_prompt 组装 —— 官方四段, 顺序固定:
 *   subject_definitions → detailed_description → overall_soundscape → non_diegetic_music
 * (官方 Ref2VA 六段里的 summary / retention_analysis 用户拍板不做 —— D2)
 *
 * image_prompt 【保持 general 的做法】(工单 B 明确要求): 生图走 nano-banana 那条链,
 * 不该被 H3 模板影响 —— 决策 9 保留 image_prompt_permanent 就是为了这个。
 */
/**
 * ★ Sprint 33 追加单3 (PM msg-20261103-150): 纯环境空镜的 subject_definitions 兜底。
 *
 * 背景: H3 的四段必填, subject_definitions 段必须有正文 → LLM 在纯环境空镜
 *   (character_ids=[]) 上没给 subject_definitions 时, 组装出的 video_prompt 是空壳 →
 *   validateAssembled fail fast → 【整个 step3 中止, 一镜都不落库】。
 *   而 prompt 里从来没教过 LLM 无角色镜该怎么写 (ep19 是它自己编出来的, 属运气)。
 *
 * ★ 只在【LLM 没给】且【本镜没有角色】时兜底:
 *   · LLM 自己写了 → 原样保留, 一个字节都不改
 *   · 有角色的镜缺这一段 → 仍然空 → validateAssembled 照旧 fail fast (不掩盖真问题)
 * ★ 措辞照 PM 拍板 (ep19 已实机验证可行的那个写法), 不描述任何人物 (画面里没有人)。
 */
const EMPTY_SHOT_SUBJECT_DEFINITION_FALLBACK =
  '<Subject 1> is absent from this environment-only shot, derived from the opening frame, preserving the environment and composition of <Picture 1>'

function assembleH3(input: AssembleInput): AssembleOutput {
  const { shot, cleanedPermanent } = input
  // ★ msg-20261214-009 (AC8): 不露脸的角色 ⇒ 该镜视频提示词必须带明确的背面/不露正脸朝向约束。
  //   判定按【逐角色可见度档】(msg-20261211-002 同源, 本单不新增机制): back_side_partial / silhouette ⇒ 需要;
  //   face_visible（露脸）⇒ 不限构图, 不写; prop_only / unknown ⇒ 不适用（角色不在画面 / 判不出）。
  //   ★ 只约束【脸】, 不要求画面里多出背影 ⇒ 局部/特写镜不会被撑成背影镜头。
  const orientation = resolveBackFacingRequirement({
    shotType: shot.shot_type,
    description: shot.description,
    action: shot.action,
    characterNames: (input.characters || []).map(c => c.name),
  })
  const enPhrase = buildBackFacingConstraintEn(orientation.strong)
  const zhPhrase = buildBackFacingConstraintZh(orientation.backFacingNames, orientation.strong)
  // ★ Sprint 33 T5 (PM msg-20261103-140): character_entry 类过渡镜 → 画面里【没有人】→
  //   把 permanent 里的【角色外貌】剔掉 (只留场景氛围/景别/机位)。
  //   ★ permanent 列本身【不改】(只改拼进 image_prompt 的那份) → 角色档案信息不丢。
  const isCharEntryTransition = input.isTransition === true && input.transitionKind === 'character_entry'
  // ★ Sprint 33 追加单5 (PM msg-20261104-153): 【纯环境空镜】(character_ids 为空) 也要剔外貌 ——
  //   画面里没有人, 却塞着完整人物外貌 → 生图模型会凭空画出一个陌生人物
  //   (既不是主角也不是配角: 该镜 character_ids 空 → 不传角色形象图 → 模型没有参考图可对)。
  //   ★ 只改【拼进 image_prompt 的那份】, permanent 列本身不改 → 角色档案信息不丢、可追溯。
  //   ★ character_ids 非空的镜 → character_traits 原样保留, 一个字节都不改。
  //   ★ 只判『明确传了空数组』的镜 (没传 characterIds 的调用方按原行为处理, 不误剔)。
  const isEmptyShot = Array.isArray(input.characterIds) && input.characterIds.length === 0
  const stripCharacterTraits = isCharEntryTransition || isEmptyShot
  const permanentForPrompt = (stripCharacterTraits && cleanedPermanent.imagePromptPermanent)
    ? { ...cleanedPermanent.imagePromptPermanent, character_traits: [] }
    : cleanedPermanent.imagePromptPermanent
  const permanentText = permanentForPrompt ? permanentToText(permanentForPrompt) : ''
  const plotStateText = `${shot.image_prompt_plot_state?.trim() || ''}${cleanedPermanent.plotState ? (shot.image_prompt_plot_state ? ' | ' : '') + cleanedPermanent.plotState : ''}`
  const imagePrompt = [permanentText, shot.description || '', plotStateText].filter(Boolean).join('。')

  // ★ Sprint 33 追加单3 (PM msg-20261103-150): 纯环境空镜 (character_ids 为空) 且 LLM 没给
  //   subject_definitions 时, 代码层补一段兜底 —— 否则 H3 四段必填的自检会 fail fast,
  //   【整个 step3 中止, 一镜都不落库】(本集 19 镜就是这么全丢的)。
  //   ★ LLM 自己写了 → 原样保留, 一个字节都不改;
  //   ★ 有角色的镜缺这一段 → 仍然留空 → validateAssembled 照旧 fail fast (不掩盖真问题)。
  //   ★ 措辞照 PM 拍板 (ep19 已实机验证可用的写法), 不描述任何人物 —— 画面里本来就没人。
  const subjectDefinitionsRaw = String(shot.subject_definitions || '').trim()
  // ★ msg-20261214-005 (AC2): 空镜的 subject_definitions 必须【正向化】——
  //   LLM 自己写的 "No character subject appears in this shot; <正向的环境描述>" ⇒
  //   删掉前半句（整句在前, 后面是完整的正向句 ⇒ 删后不残缺）, 剩下就是只描述存在元素的正向表述。
  const subjectDefinitions = positivizeVideoText(subjectDefinitionsRaw).text
    || ((shot.character_ids || []).length === 0 ? EMPTY_SHOT_SUBJECT_DEFINITION_FALLBACK : '')

  // ★ msg-20261203-004: 画面描述里【不许复述台词内容】—— 组装期就把复述摘掉。
  //   背景: ep31 第 25 镜 (id=1163) 的英文画面描述写着
  //     "An overhead hospital broadcast repeats the routine statement that night-shift allowance
  //      is calculated according to forty-two beds" → 音驱动工作流 (803) 把这半句当台词念了出来,
  //      成片里多出一段英文人声 (ASR 转写 'is calculated to 42 beds')。
  //   ★ 只摘【复述了台词正文的那一段】, 画面描述本体 (门牌/便签/手/门缝/走近的人/广播发生) 一律保留 (AC1)。
  //   ★ 存量产物不回溯 (AC5) → 这里只影响之后新拆解的产物; 存量镜在生成期还会再洗一次 (injectH3)。
  const dialogueBodies = dialogueBodiesFromText(input.dialogue || shot.dialogue || '')
  // ★ msg-20261214-005 (AC1/AC3/AC4): 详细描述段先做【缺席式否定正向化】(删得掉的否定小句) 再进时间轴分段。
  //   ★ 只处理【能安全删掉的小句】(删后句子仍完整); 删不掉的（画外声角色的道具入画等）交提示词层修。
  const detailedDescription = positivizeVideoText(
    stripNarrativeRestatement(shot.detailed_description || '', dialogueBodies).text,
  ).text.trim()
  const detailedDescriptionZhBase = positivizeVideoText(
    stripNarrativeRestatement(shot.detailed_description_zh || '', dialogueBodies).text,
  ).text.trim()
  const detailedDescriptionZhOriented = orientation.required
    ? ensureBackFacingConstraint(detailedDescriptionZhBase, zhPhrase).text
    : detailedDescriptionZhBase
  // ★ msg-20261214-014 (AC1/AC2/AC4): 【否定句】与【画外声角色的灯】的代码兜底（软档）
  //   · AC2 灯: 命中"画外声角色 + 灯" ⇒ 改成【无角色归属】的灯（声音仍可留在画外声景里）
  //   · AC1 否定句: 命中白名单外否定句 ⇒ 追加一句【正向 presence 句】（不改写 LLM 原文, 不把否定句翻到末尾）
  //   · AC4 presence 句由本镜 character_ids 推导（空 ⇒ 只有场景与光影; 非空 ⇒ 画面中的人物只有这些）
  //   ★ 档位 = 软（措辞类）: 兜底 + 告警放行, 不为一句话卡住整集拆解（PM AC3）
  const presenceSentence = buildPresenceSentence({
    characterIds: input.characterIds,
    characterNames: (input.characters || []).map((c: any) => c.name),
  })
  const zhLamp = ensureOwnerlessLamp(detailedDescriptionZhOriented)
  const zhNegation = ensureNoDisallowedNegation(zhLamp.text, presenceSentence)
  const detailedDescriptionZh = zhNegation.text

  // ★ msg-20261213-008 (AC1/AC5): 给【详细描述段】注入分段式运镜时间轴。
  //   背景: 整集拆解产出的 video_prompt 里, 运镜只是一句从句修饰 (如『the camera slowly pushes toward…』),
  //     没有时间轴分段、没有运镜终点 ⇒ 运镜效果丢失、被模型自行发挥;
  //     而单镜重新生成的产物带分段式运镜 ⇒ 视频效果更好 (用户实机对比)。
  //   ★ 做法: 【代码层】按本镜字段 (duration + movement/angle/shot_type/location) 生成分段时间轴与五维,
  //     LLM 写的描述按句切分后逐段挂上去 ⇒ 每段自带【该段运镜状态 + 该段画面变化】, 末段交代【运镜终点】。
  //   ★ 运镜以本镜 movement 字段为准 (AC2) —— 不采信 LLM 自己写的运镜措辞。
  //   ★ LLM 的原描述一个字都不删 (不改 prompt 模板语义) —— 时间轴是【追加】的。
  const cameraTimeline = buildCameraTimeline({
    durationSec: Number(shot.duration || 0) || 0,
    movement: shot.movement,
    angle: shot.angle,
    shotType: shot.shot_type,
    location: shot.location,
    time: shot.time,
  })
  const segmentContents = splitDescriptionIntoSegments(detailedDescription, cameraTimeline.segments.length)
  const cameraTimelineBlock = cameraTimeline.segments.length
    ? renderCameraTimeline({
        durationSec: Number(shot.duration || 0) || 0,
        movement: shot.movement,
        angle: shot.angle,
        shotType: shot.shot_type,
        location: shot.location,
        time: shot.time,
        segmentContents,
      })
    : ''
  //   ★ 原描述【只出现一次】—— 它的内容已被切分挂到各时间轴段上, 不再整段追加 (否则会重复三遍)。
  //   ★ 切不出内容时 (描述为空) ⇒ 只保留时间轴骨架。
  const timelineText = cameraTimelineBlock
    ? (segmentContents.length ? cameraTimelineBlock : cameraTimelineBlock)
    : detailedDescription
  // ★ msg-20261214-009 (AC8): 朝向约束追加在【时间轴之后】⇒ 不打乱分段式运镜的切分
  const detailedDescriptionOriented = orientation.required
    ? ensureBackFacingConstraint(timelineText, enPhrase).text
    : timelineText
  // ★ msg-20261214-014 (AC1/AC2): 英文段同款兜底（画外声角色的灯 → 无角色归属的灯; 否定句 → 追加正向 presence 句）
  const enLamp = ensureOwnerlessLamp(detailedDescriptionOriented)
  const enNegation = ensureNoDisallowedNegation(enLamp.text, presenceSentence)
  const detailedDescriptionWithTimeline = enNegation.text

  const videoPrompt = [
    `subject_definitions:\n${subjectDefinitions}`,
    `detailed_description:\n${detailedDescriptionWithTimeline}`,
    `overall_soundscape:\n${(shot.overall_soundscape || 'N/A').trim()}`,
    `non_diegetic_music:\n${(shot.non_diegetic_music || 'N/A').trim()}`,
  ].join('\n\n')

  // ★ Sprint 29 follow-up Task A (PM msg-20261102-133): 中文三段 (给用户看的源)
  //   · 段标题用【英文原名】(detailed_description: / overall_soundscape: / non_diegetic_music:)
  //     → 跟上面的英文四段一一对应, 用户一眼能对上; 保存时后端也按同样的段名拆回去。
  //   · 【subject_definitions 不出中文版】(官方要求英文写法, FL2V 的 the opening frame / the closing frame
  //     翻回英文会被翻掉 → 人物身份漂移) —— 用户也看不到它, 它由系统按角色档案生成。
  //   · 三段都拿不到 → 留空 (老剧集 / LLM 没给) —— 绝不允许产出半截中文。
  const zhParts: string[] = []
  const zhDetailed = detailedDescriptionZh
  const zhSoundscape = String(shot.overall_soundscape_zh || '').trim()
  const zhMusic = String(shot.non_diegetic_music_zh || '').trim()
  if (zhDetailed) zhParts.push(`detailed_description:\n${zhDetailed}`)
  if (zhSoundscape) zhParts.push(`overall_soundscape:\n${zhSoundscape}`)
  if (zhMusic) zhParts.push(`non_diegetic_music:\n${zhMusic}`)
  const videoPromptZh = zhParts.join('\n\n')

  return {
    imagePrompt,
    videoPrompt,
    imagePromptPlotState: plotStateText || null,
    videoPromptPlotState: shot.video_prompt_plot_state || null,
    videoPromptZh: videoPromptZh || null,
  }
}

/**
 * ★ Sprint 23 fix_4 (PM msg-20261026-100): 组装后自检 —— 四段全空就直接失败, 别静默落库一份空 prompt。
 *
 * 背景: 这次 H3 四段全空 (18 镜 video_prompt 长度全是 95) 整个过程【没有任何一条日志告警】,
 *   排查只能靠 QA 逐镜比对长度才发现。step3 一旦产出空壳 prompt, 要等到出片阶段才暴露。
 *
 * overall_soundscape / non_diegetic_music 允许写 "N/A" (官方示例的用法), 但不允许是空字符串。
 */
function validateH3Assembled(input: AssembleInput, output: AssembleOutput): string | null {
  const missing: string[] = []
  for (const name of H3_SECTION_NAMES) {
    // 产物侧检查 (video_prompt 是真正要落库的那份): 段标题后面必须有正文
    const m = new RegExp(`^${name}:\\n(.+)$`, 'm').exec(output.videoPrompt || '')
    if (!m || !m[1].trim()) missing.push(name)
  }
  if (!missing.length) return null
  // 再回溯到源字段, 给出更准确的报错 (是 LLM 没产出, 还是组装时丢了)
  const shot = input.shot as unknown as Record<string, unknown>
  const sourceMissing = H3_SECTION_NAMES.filter((n) => !String(shot[n] || '').trim())
  return sourceMissing.length
    ? `H3 四段缺失: ${sourceMissing.join(', ')} —— 这一镜的 video_prompt 是空壳, 不该落库`
    : `H3 产物自检失败: video_prompt 的 ${missing.join(', ')} 段没有正文 (组装结果异常)`
}

/**
 * ★ msg-20261213-008 (AC2/AC3/AC5): video_prompt 的【机械校验】—— 落库前自检 + WARN 留痕。
 *
 * 【为什么机械校验】(PM 单 msg-20261213-008)
 *   运镜与字段的绑定、时间轴分段、标记齐全, 都能【机械判定】⇒ 不依赖人眼, 也不指望 LLM 每次写对。
 *   实测 ep41 镜18: movement=推 却写 'The camera looks upward' ⇒ 字段与文本打架, 用户实机才发现。
 *
 * 【口径】
 *   AC2 运镜一致性: prompt 里出现的运镜词必须与本镜 movement 字段同族;
 *       不一致 ⇒ 记 issue (不静默放过)。
 *   AC3 措辞禁令: ① 把遮挡关系放大的措辞 ② 强制持续动作的音效措辞;
 *       静物镜 (画面里没人) ⇒ 须写明【道具不与主体接触】。
 *   AC5 标记齐全: 闭合形式的时间轴分段 `<n>0-3s</n>` + `<location>地点</location>`。
 *
 * ★ 只 WARN 不抛错 —— 校验是【告警层】不是【拦截层】:
 *   拦死会让整集拆解因为一镜的措辞问题整批失败 (比问题本身更糟)。
 */
export function validateShotCameraTimeline(
  input: AssembleInput,
  output: AssembleOutput,
): { issues: string[]; violations: Array<{ kind: string; phrase: string }> } {
  const issues: string[] = []
  const violations: Array<{ kind: string; phrase: string }> = []
  const shot = input.shot as unknown as Record<string, unknown>
  const prompt = String(output.videoPrompt || '')
  if (!prompt) return { issues, violations }

  // AC2 + AC5: 运镜一致性 + 时间轴分段 + <location> 标记
  const cameraCheck = validateCameraTimeline({
    prompt,
    movement: String(shot.movement || ''),
    durationSec: Number(shot.duration || 0) || null,
  })
  for (const issue of cameraCheck.issues) {
    issues.push(`[${issue.kind}] ${issue.detail}`)
  }

  // AC3: 两类违禁措辞
  const phrasing = scanForbiddenPhrasing(prompt)
  for (const v of phrasing) {
    violations.push({ kind: v.kind, phrase: v.phrase })
    issues.push(`[${v.kind}] 违禁措辞: ${v.phrase}`)
  }

  // ★ msg-20261214-005 (AC1/AC3/AC4): 缺席式否定 / 将来动作 / 画外声角色的道具入画 —— 只 WARN 不拦落库
  for (const hit of scanAbsenceNegations(prompt)) {
    violations.push({ kind: 'absence-negation', phrase: hit })
    issues.push(`[absence-negation] 否定式表述（模型会反向演绎出被否定的元素）: ${hit}`)
  }
  for (const hit of scanNarrativeIntent(prompt)) {
    violations.push({ kind: 'narrative-intent-in-picture', phrase: hit })
    issues.push(`[narrative-intent-in-picture] 叙事意图（谁将入画/为其预留空间）不该在画面提示词里, 应写进 intent_function: ${hit}`)
  }
  const voiceOnlyNames = (input.characters || [])
    .filter((c: any) => characterVoiceOnlyInShot({
      description: String(shot.description || ''),
      action: String(shot.action || ''),
      characterName: String(c.name || ''),
    }))
    .map((c: any) => String(c.name || ''))
  for (const hit of scanVoiceOnlyProps(prompt, voiceOnlyNames)) {
    violations.push({ kind: 'voice-only-prop-in-picture', phrase: hit })
    issues.push(`[voice-only-prop-in-picture] 画外声角色的灯具/光源/手持道具不得入画: ${hit}`)
  }

  // ★ msg-20261214-009 (AC1/AC2/AC4): 否定句白名单 + 画外声角色的灯 —— 只 WARN 不拦落库
  //   白名单外只有两类可保留: ①运镜稳定性 ②画外声角色声明; 其余否定一律改正向（模型会反向演绎出被否定的动作/现象）
  for (const hit of scanDisallowedNegations(prompt)) {
    violations.push({ kind: 'negation-outside-whitelist', phrase: hit.clause })
    issues.push(`[negation-outside-whitelist] 白名单外的否定句（视频模型会反向演绎出被否定的动作/现象）: ${hit.clause}`)
  }
  for (const hit of scanVoiceOnlyLampAttribution(prompt)) {
    violations.push({ kind: 'voice-only-lamp-attribution', phrase: hit.clause })
    issues.push(`[voice-only-lamp-attribution] 画外声角色的灯不得写成画面光源（改成无角色归属的灯, 声音仍可画外）: ${hit.clause}`)
  }

  // ★ msg-20261214-009 (AC8): 不露脸的角色缺背面朝向约束 ⇒ 只 WARN 不拦落库（assemble 已兜底补, 这里只留痕）
  const orientation = resolveBackFacingRequirement({
    shotType: String(shot.shot_type || ''),
    description: String(shot.description || ''),
    action: String(shot.action || ''),
    characterNames: (input.characters || []).map(c => c.name),
  })
  if (orientation.required && !hasBackFacingConstraint(prompt)) {
    violations.push({ kind: 'back-facing-constraint-missing', phrase: orientation.backFacingNames.join(',') })
    issues.push(`[back-facing-constraint-missing] 不露脸的角色（${orientation.backFacingNames.join(',')}）缺背面/不露正脸朝向约束`)
  }

  // AC3: 静物镜 ⇒ 须写明道具不与主体接触
  const characterIds = Array.isArray(input.characterIds) ? input.characterIds : []
  if (requiresPropNonContact({ characterIds, prompt })) {
    const hasNonContact = PROP_NON_CONTACT_PHRASES.some((p) => prompt.includes(p))
    if (!hasNonContact) {
      issues.push('[prop-non-contact-missing] 静物镜 (画面里没有人物) 未写明「道具不与主体接触」')
    }
  }
  return { issues, violations }
}

// ─── H3 的生成期注入: Subject 绑定 / Speaker ID / 对白 / 限制项 ───────────────

/**
 * ★ msg-20261203-004: 两套限制项常量搬到 backend/src/services/h3-voice-guard.ts。
 *   · H3_CONSTRAINTS_WITH_DIALOGUE —— 【有台词的镜】= 官方原版 + 音频侧禁止项 (音乐/歌唱/额外人声)
 *   · H3_CONSTRAINTS_NO_DIALOGUE  —— 【无台词的镜】= 官方原版, 【逐字不变】
 *   (搬到独立模块是为了让离线断言脚本能直接引它, 不必把整个模板连 zod 一起拖进来)
 */

/** 首帧锚点 —— 沿用 Sprint 17 的同一句, 但放进 detailed_description 内部 */
const H3_OPENING_ANCHOR =
  "opening frame matches [Picture 1]; continues from previous shot's tail composition"

/**
 * 对白原文 → 官方要求的标点形态。
 * 官方: "Standardize punctuation to the basic written marks needed to express the sentence,
 * such as ',', '.', '?', and '!'; remove repeated tildes, emoji, bullets, and repeated or
 * decorative punctuation." —— 台词内容一个字不改, 只清装饰符。
 */
export function normalizeDialogueForH3(text: string): string {
  let t = String(text || '').trim()
  if (!t) return ''
  t = t.replace(/[“”‘’「」『』"]/g, '')            // 中文引号
  t = t.replace(/[…]{2,}|\.{4,}/g, '...')              // 连续省略号 → 单个
  t = t.replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')  // emoji
  t = t.replace(/\s+/g, ' ').trim()
  if (t && !/[.?!。！？…]$/.test(t)) t += '.'
  return t
}

/**
 * ★ msg-20261204-002: 角色名 → 规范化 (去掉括号备注 / 空白 / 间隔号)。
 * 从 injectH3 里【原样抽出来】—— 行为逐字不变, 只是让「分角色 ref_audio 声明」那一层
 * (services/ref-audio-speaker-plan.ts) 能复用同一套匹配, 不出现两处编号逻辑分叉。
 */
export function normalizeH3SpeakerName(s: string): string {
  return String(s || '').replace(/[（(].*?[)）]/g, '').replace(/[\s·・]/g, '').trim()
}

/**
 * ★ msg-20261204-002: 角色名 → <Subject N> / (S{N}) 编号 (1-based; 0 = 匹配不上)。
 * 精确匹配优先, 失败再按规范化名匹配一次 (Sprint 23 追加 P2 的口径, 一个字没改)。
 */
export function resolveH3SubjectIndex(
  charList: Array<{ name?: string | null }> | null | undefined,
  name: string,
): number {
  const list = charList || []
  const n = (name || '').trim()
  if (!n) return 0
  const exact = list.findIndex((c) => c.name === n)
  if (exact >= 0) return exact + 1
  const nn = normalizeH3SpeakerName(n)
  if (!nn) return 0
  const loose = list.findIndex((c) => normalizeH3SpeakerName(String(c.name || '')) === nn)
  return loose >= 0 ? loose + 1 : 0
}

/**
 * H3 的四个段名 —— 段边界【只认这四个】。
 *
 * ★ Sprint 23 追加 P2 (PM msg-20261026-099): 原来用通用的 "英文词+冒号" 模式找下一段,
 *   detailed_description 正文里出现 "Note: xxx" / "camera moves left: xxx" 这种
 *   【空行 + 英文短语 + 冒号】就会被误判成下一段 → 对白块/承接句插到错误位置。
 */
const H3_SECTION_NAMES = ['subject_definitions', 'detailed_description', 'overall_soundscape', 'non_diegetic_music']
const H3_NEXT_SECTION_RE = new RegExp(`\\n\\n(?=(?:${H3_SECTION_NAMES.join('|')})\\s*:)`, 'i')

/**
 * 在某个段 (subject_definitions / detailed_description / ...) 的【开头】插一段文本。
 * 段格式是我们自己拼的 (段标题独占一行, 段之间空行), 所以定位是可靠的。
 */
function prependToSection(prompt: string, section: string, block: string): string {
  const re = new RegExp(`(^|\\n)(${section}\\s*:)`, 'i')
  const m = re.exec(prompt)
  if (!m) {
    // ★ Sprint 24 fix_2 (PM msg-20261026-102): 定位失败【不能静默】——
    //   之前这里直接兜底追加到 prompt 末尾, 没有任何日志 → 以为 H3 格式生效了, 实际全堆在末尾。
    //   最常见触发原因: 翻译器把 H3 四段重排成了 general 三段 (已由 videoTranslate 契约修掉),
    //   但翻译器不保证 100% 听话 → 这里留一道告警。
    logTaskWarn('PromptTemplate', 'h3-section-not-found', {
      section,
      action: 'append-to-prompt-end',
      promptHead: prompt.slice(0, 200),
      hint: '找不到 H3 段标题 —— 注入内容已追加到 prompt 末尾 (不是段内)。检查翻译器是否重排了段名。',
    })
    return `${prompt.trimEnd()}\n\n${block}`
  }
  const at = m.index + m[0].length
  return `${prompt.slice(0, at)}\n${block}${prompt.slice(at)}`
}

/** 取某个段的正文 (不含段标题, 不含段间空行) */
function getSectionBody(prompt: string, section: string): string {
  const re = new RegExp(`(^|\\n)(${section}\\s*:)`, 'i')
  const m = re.exec(prompt)
  if (!m) return ''
  const bodyStart = m.index + m[0].length
  const rest = prompt.slice(bodyStart)
  const nextSec = H3_NEXT_SECTION_RE.exec(rest)
  const bodyEnd = nextSec ? bodyStart + nextSec.index : prompt.length
  return prompt.slice(bodyStart, bodyEnd).replace(/^\s*\n/, '').trimEnd()
}

/** 替换某个段的正文 —— 段标题与四段结构保持不变 (AC3: 四段一段不缺) */
function replaceSectionBody(prompt: string, section: string, body: string): string {
  const re = new RegExp(`(^|\\n)(${section}\\s*:)`, 'i')
  const m = re.exec(prompt)
  if (!m) return prompt
  const bodyStart = m.index + m[0].length
  const rest = prompt.slice(bodyStart)
  const nextSec = H3_NEXT_SECTION_RE.exec(rest)
  const bodyEnd = nextSec ? bodyStart + nextSec.index : prompt.length
  return `${prompt.slice(0, bodyStart)}\n${body.trim()}${prompt.slice(bodyEnd)}`
}

/** 在某个段的【末尾】插一段文本 */
function appendToSection(prompt: string, section: string, block: string): string {
  const re = new RegExp(`(^|\\n)(${section}\\s*:)`, 'i')
  const m = re.exec(prompt)
  if (!m) {
    // ★ Sprint 24 fix_2: 同 prependToSection —— 定位失败要留痕, 不能静默
    logTaskWarn('PromptTemplate', 'h3-section-not-found', {
      section,
      action: 'append-to-prompt-end',
      promptHead: prompt.slice(0, 200),
      hint: '找不到 H3 段标题 —— 注入内容已追加到 prompt 末尾 (不是段内)。检查翻译器是否重排了段名。',
    })
    return `${prompt.trimEnd()}\n\n${block}`
  }
  const bodyStart = m.index + m[0].length
  const rest = prompt.slice(bodyStart)
  const nextSec = H3_NEXT_SECTION_RE.exec(rest)
  const bodyEnd = nextSec ? bodyStart + nextSec.index : prompt.length
  const body = prompt.slice(bodyStart, bodyEnd).trimEnd()
  return `${prompt.slice(0, bodyStart)}\n${body}\n\n${block}${prompt.slice(bodyEnd)}`
}

/**
 * H3 的生成期注入。
 *
 * 做什么 (工单 B):
 *   ① <Subject N> 绑定: 角色 → <Subject N>, 编号 = characters 数组下标 + 1
 *      (characters 已按 characters.id 升序 —— 跟 <Subject N> / (Sx) 的编号顺序一致, 跨镜跨集都不换)
 *   ② (Sx) Speaker ID: 跟 <Subject N> 同序 (官方 #7: 同一人物全程同一个 Speaker ID)
 *   ③ 对白块: 从 tts_segments 生成 `<Subject N> (Sx) says, <d>[Chinese]台词原文</d>`
 *      —— 台词【一字不改】(官方: preserve the exact source words and original language)
 *   ④ 首帧锚点: 放进 detailed_description 内部 (不追加到末尾)
 *   ⑤ 承接上一镜 result: 放进 detailed_description
 *   ⑥ 限制项: 独立末段
 *
 * ⚠️ 对白是【代码层】注入的 (官方要求 preserve the exact source words) —— LLM 写的话会被改写。
 * ⚠️ 这个 hook 在【翻译之后】跑 (video-generation.ts), 所以中文台词肯定不会被翻。
 */
export function injectH3(input: GenerationInjectInput): string | null {
  const { prompt, referenceImageMode, ttsSegments, characters } = input
  if (!prompt) return null
  let out = prompt

  // ① 首帧锚点 (官方 §5.3: the shot begins from <Picture 1> —— 这里用 Sprint 17 的同一句)
  if (referenceImageMode === 'ref2v-picture-1' || referenceImageMode === 'fl2v-first-frame') {
    out = prependToSection(out, 'detailed_description', H3_OPENING_ANCHOR)
  }

  // ★ msg-20261203-004: 生成期把画面描述里【复述台词内容】的那一段摘掉。
  //   ★ 必须在【注入对白块之前】做 —— 对白块里的 <d>[Chinese]…</d> 是本镜该有的台词, 一个字都不许动。
  //   ★ 这一步让【存量产物】也能修掉 (ep31 第 25 镜的 video_prompt 是老拆解写下的, 回溯不改它,
  //     但每次生成视频前都会再洗一次 → 用户重跑这一镜, 提示词里那半句英文复述已经不在了)。
  const ttsDialogueBodies = (ttsSegments || [])
    .map(seg => String(seg.text || '').trim())
    .filter(Boolean)
  if (ttsDialogueBodies.length) {
    const body = getSectionBody(out, 'detailed_description')
    if (body) {
      const scrubbed = stripNarrativeRestatement(body, ttsDialogueBodies)
      if (scrubbed.removed.length) {
        logTaskWarn('PromptTemplate', 'h3-narrative-restatement-removed', {
          storyboardId: input.storyboardId,
          removed: scrubbed.removed.map(r => r.slice(0, 160)),
          hint: '画面描述里复述了台词内容 → 已摘掉 (否则音驱动工作流会把这段当台词念出来)',
        })
        out = replaceSectionBody(out, 'detailed_description', scrubbed.text)
      }
    }
  }

  // ② 对白块 (从 tts_segments; 台词原文一字不改)
  const charList = characters || []
  // ★ Sprint 23 追加 P2 (PM msg-20261026-099): 精确匹配失败时按"去掉括号/空格后的规范化名"再匹配一次。
  //   关键是不管怎么匹配, 同一角色名必须映射到【同一个编号】—— 否则跨镜 Speaker ID 会乱
  //   (官方 #7: 同一人物在整个视频中必须始终使用同一个 Speaker ID)。
  //   ★ msg-20261204-002: 匹配逻辑抽成了模块级纯函数 resolveH3SubjectIndex (行为逐字不变),
  //     让「分角色 ref_audio 声明」那一层复用同一套编号 —— 不允许两处各写一份。
  const subjectIndexOf = (name: string): number => resolveH3SubjectIndex(charList, name)
  const dialogueLines: string[] = []
  // ★ msg-20261203-004: 记下【本镜台词里出现过的 <Subject N>】(编号规则一个字不动, 只是记账)
  const spokenSubjects: SpokenSubject[] = []
  for (const seg of ttsSegments || []) {
    const text = normalizeDialogueForH3(seg.text || '')
    if (!text) continue
    const idx = subjectIndexOf(seg.speaker || '')
    // 匹配上 → 官方格式 `<Subject N> (Sx) says, <d>…</d>`;
    // 匹配不上 → 官方 §5.4 的降级写法 "a stable voice description followed by (Sx)" 的简化版
    //   (这里直接用角色名当 voice 描述; 没有可分配的编号就不硬造一个, 免得跨镜编号乱)
    const who = idx > 0 ? `<Subject ${idx}> (S${idx})` : `(${seg.speaker || 'the speaker'})`
    dialogueLines.push(`${who} says, <d>[Chinese]${text}</d>`)
    if (idx > 0) {
      const meta = charList[idx - 1]
      spokenSubjects.push({
        index: idx,
        role: meta?.role,
        appearance: meta?.appearancePermanent,
      })
    }
  }
  if (dialogueLines.length) {
    out = appendToSection(out, 'detailed_description', dialogueLines.join(' '))
  }

  // ★ msg-20261203-004: 台词里出现的每个 <Subject N> 在 subject_definitions 里都必须有一行定义。
  //   背景: ep31 第 25 镜的 <Subject 5> (医院广播, role=旁白, 没有形象图) 没有定义行 →
  //     模型不知道 <Subject 5> 是谁 → 自发了一段另一个人声。
  //   ★ 编号规则不动 (do_not_touch): 这里只【补定义行】, 一个已有定义行都不改。
  if (spokenSubjects.length) {
    const defsBody = getSectionBody(out, 'subject_definitions')
    if (defsBody) {
      const ensured = ensureSpokenSubjectDefinitions(defsBody, spokenSubjects)
      if (ensured.added.length) {
        logTaskWarn('PromptTemplate', 'h3-subject-definition-added', {
          storyboardId: input.storyboardId,
          added: ensured.added.map(l => l.slice(0, 160)),
          hint: '台词里的 <Subject N> 在 subject_definitions 里没有定义行 → 已补 (否则模型不知道这个编号是谁)',
        })
        out = replaceSectionBody(out, 'subject_definitions', ensured.text)
      }
    }
  }

  // ③ 承接上一镜 result (放进 detailed_description)
  const prev = (input.previousResult || '').trim()
  if (prev) {
    // ★ Sprint 24 fix_3 (PM msg-20261026-107): 去掉【裸引号】——
    //   H3 把【引号里的内容】当成角色要说的话 → 承接句是【画面状态描述】, 被原样念出来
    //   (实测 drama 16 ep16 sb#7 video id=193: 音频里念出了中文收尾状态)。
    //   官方规范里也没有"用引号包叙述文字"的写法 → 引号是我们自创的、H3 会误读的信号。
    //   防呆: normalizeDialogueForH3 已经剥掉中英文引号, 这里再兜一层 (残留引号一律不能进 prompt)。
    const prevText = normalizeDialogueForH3(prev).replace(/[“”‘’「」『』"]/g, '').trim()
    // ★ Sprint 24 fix_1 (PM msg-20261026-109): 处理后仍含非 ASCII → 【不注入承接句】(降级)。
    //   理由: 107 拆掉了【引号】这个信号, 但"一段没有 <d> 包裹、没有引号的中文叙述"
    //   本身就是 H3 的发声信号 —— 官方 T2V 结尾要靠整句 "No text, no logos, no dialogue."
    //   才压得住自发声, 说明关键在【有没有明确禁止发声】, 不在引号。
    //   承接句是【锦上添花】的画面连续性提示, 不注入只少一条上下文;
    //   被当台词念出来是实打实的成片污染 (要重生成 + 配音重做, 用户白等一轮)。
    //   ⚠️ 不改成"把中文翻译成英文再注入": injectH3 是同步纯函数, 那里没有翻译器;
    //      硬塞一次 LLM 调用会给每镜加延迟和成本, 收益只是"多一条可选上下文"。
    //   ★ fix_1 (step2 prompt 要求 result 写英文) 生效时走不到这个分支 → 纯兜底, 不影响正常路径。
    if (/[^\x00-\x7F]/.test(prevText)) {
      // ★ Sprint 24 fix_5 (保留): warn —— fix_1 只是 prompt 约束, 不是 100% 保证。
      //   不 warn 的话, 这个问题只能靠逐字比对最终 prompt 才能发现 (上次就是这样)。
      logTaskWarn('PromptTemplate', 'h3-continuity-not-english', {
        storyboardId: input.storyboardId,
        prevPreview: prevText.slice(0, 120),
        hint: '承接上一镜的内容不是英文 —— 已跳过注入承接句 (降级), 避免 H3 把画面状态当台词念出来; 检查 step2 的 result 字段 (要求写英文)',
      })
    } else {
      // 结尾标点只补一次 (prev 自带句号时别叠成 "..")
      const prevTail = /[.。!?！？…]$/.test(prevText) ? prevText : `${prevText}.`
      out = appendToSection(out, 'detailed_description',
        `Continues from the closing state of the previous shot: ${prevTail}`)
    }
  }

  // ④ 限制项 (独立末段)
  //   ★ Sprint 24 fix_2 (PM msg-20261026-109): 按【本镜有没有台词】动态选官方两套写法。
  //   ⚠️ 有台词的镜【绝对不能】加 'no dialogue' —— 会把真台词也压掉, 比现在更糟。
  const constraints = dialogueLines.length ? H3_CONSTRAINTS_WITH_DIALOGUE : H3_CONSTRAINTS_NO_DIALOGUE
  out = `${out.trimEnd()}\n\n${constraints}`
  return out
}

export const minimaxH3Template: PromptTemplate = {
  id: 'minimax-h3',
  name: 'MiniMax H3 官方格式',
  description: 'H3 官方 Ref2VA 四段结构 (subject_definitions / detailed_description / overall_soundscape / non_diegetic_music)。' +
    'step1 复用通用模板; step2 换成 H3 格式并保留通用字段 (时长体系/生图链路零退化)。',
  // step1 完全复用 general —— Sprint 11 R1/R2/R3 的时长体系在 Step1 那条链上, 改它会连带影响已稳定的时长逻辑
  step1: generalTemplate.step1,
  step2: {
    // ★ msg-20261214-005: 注入【只写存在的元素】的正向化规则（主修法）
    // ★ msg-20261214-009: 注入【否定句白名单 + 画外声角色的灯】规则
    systemPrompt: H3_STEP2_SYSTEM_PROMPT + '\n\n' + POSITIVIZE_PROMPT_RULES_EN + '\n\n' + NEGATION_RULES_EN + '\n\n' + ORIENTATION_RULES_EN + '\n\n' + COMPOSITION_RULES_EN,
    schema: H3Step2Schema,
    // ★ Sprint 23 fix_1: step3 revalidate 用这个 —— 否则 zod 会把 H3 的 4 个专有字段 strip 掉。
    itemSchema: H3ShotDetailsItemSchema,
  },
  assemble: assembleH3,
  // ★ Sprint 23 fix_4: 四段全空 → step3 直接失败 (别静默落库空 prompt)
  validateAssembled: validateH3Assembled,
  generation: {
    // 官方用 <d>[Chinese]…</d>, 不能跟 general 的 <n>0-3.9秒：开口:'…'</n> 同时给 H3 (语义冲突)
    useDialogueTimeline: false,
    // ★ Sprint 24 fix_1: H3 的翻译契约 —— 翻译器必须原样保留官方四段 (不加 '### ' 前缀),
    //   并且不做 general 的时间轴对齐 (H3 没有 <n> 时间轴)。
    //   背景: 翻译器原来硬编码 general 的三段式 → H3 四段每次都被重排
    //   (实测 2026-10-26 16:56 drama 16 ep16 sb#7: 翻译后 3131 字符, 四个 H3 段名一个都不在)
    //   → injectH3 定位不到段 → 注入内容全部堆到 prompt 末尾。
    videoTranslate: {
      sectionHeaders: ['subject_definitions:', 'detailed_description:', 'overall_soundscape:', 'non_diegetic_music:'],
      preserveTags: ['<Subject N>', '<Picture N>'],
      alignSpeakingSchedule: false,
    },
    inject: injectH3,
    // 清洗沿用 general 的 (抽象词/切黑指令/IP) —— 跟模板无关, 是安全网
    cleanup: generalTemplate.generation.cleanup,
  },
}
