/**
 * Sprint 19 (PM msg-20261025-082) —— general 模板。
 *
 * ⚠️ 本文件是【纯搬家】: 下面的两个 systemPrompt 字符串和 assemble() 的组装逻辑,
 *   都是从 storyboard-planner-service.ts 【逐字符原样搬过来】的, 一行逻辑都没改。
 *   验收方式: 重构前后把两段 prompt 从源码里导出来做 diff, 必须为空
 *   (golden 基线见 handoff DEV_to_PM_msg-20261025-0xx.json)。
 *
 * 为什么 prompt 文本也要进模板:
 *   Sprint 20 的 H3 模板跟现在的差别不只是组装规则, step1/step2 的【输出结构】就不同
 *   (官方是 subject_definitions / summary / retention_analysis / detailed_description 六段),
 *   所以 prompt 文本 + schema + assemble 三样必须绑在一个模板里, 缺一样都切不开。
 */
import { logTaskProgress } from '../utils/task-logger'
import { positivizeVideoText, POSITIVIZE_PROMPT_RULES_ZH } from '../utils/prompt-positivize.js'
// ★ msg-20261214-009: 视频提示词的【否定句白名单 + 画外声角色的灯】规则（纯函数）
import { NEGATION_RULES_ZH, buildPresenceSentence, ensureNoDisallowedNegation, ensureOwnerlessLamp } from '../utils/prompt-negation-policy.js'
// ★ msg-20261214-009 (AC8): 不露脸镜的【朝向约束】规则 + 判定（纯函数）
import { ORIENTATION_RULES_ZH, buildBackFacingConstraintZh, hasBackFacingConstraint, resolveBackFacingRequirement } from '../utils/prompt-orientation-policy.js'
// ★ msg-20261214-009 (AC9): 剧本显式构图约束的保留与正向化规则（纯函数）
import { COMPOSITION_RULES_ZH } from '../utils/script-composition-constraint.js'
import { ensureH3ThreePartPrompt } from '../utils/h3-prompt.js'
import { embedDialogueInline } from '../utils/dialogue-timeline.js'
import { cleanupVideoPrompt } from '../utils/prompt-cleanup.js'
import {
  OPENING_FRAME_ANCHOR,
  buildAppearanceBlock,
  buildContinuityBlock,
  buildResultBlock,
  hasPlotStatePollution,
  ensureIntegratedHeader,
  getRhythmFormula,
  insertAtIntegratedStart,
  insertIntoIntegratedSection,
} from '../utils/storyboard-rules.js'
import { permanentToText } from '../services/llm-schema-validator.js'
import { Step1Schema, Step2Schema, ShotDetailsItemSchema } from './schemas.js'
import type { AssembleInput, AssembleOutput, PromptTemplate } from './types.js'

// ─── Step1 prompt (原 storyboard-planner-service.ts runStep1, 逐字符搬过来) ────
export const GENERAL_STEP1_SYSTEM_PROMPT = `你是资深影视分镜师 + 短剧节奏导演。
任务: 基于 ctx (script / scenes / characters / existingStoryboards / targetDuration), 规划本集所有镜头的 shot_plan。
约束:
  - scene_id 必须从 ctx.scenes 中选
  - character_ids 必须从 ctx.characters 中选
  - ★ msg-20261208-033 (AC13) 【画外音规则 · shot_plan】: 台词行带「（画外）/（画外音）/（off-screen）」标记的角色
  - ★ msg-20261208-035 【画外音规则 · shot_plan】: 台词说话人标签里的「（画外）/（画外音）/（off-screen）」【只修饰这一句的声音来自画外】,
    【不修饰人物是否出镜】—— 人物是否出镜一律按【本镜画面描述】判:
    · 画面描述里写了这个角色 (他在画面里有动作/身影/轮廓) ⇒ 他【在画面里】⇒ 必须列进 character_ids;
    · 画面描述里只以声音形态出现 (例:「画外王生压低声音发问」「王生（画外）低声开口」) ⇒ 他【不在画面里】⇒ 不许列进 character_ids;
    · ★ 反例: 剧本写「王生（画外）：窗上那个影, 不像个人。」, 但画面描述写「王生蹲在窗下阴影里」⇒ 王生【在画面里】, 必须列进 character_ids;
    ★ 他还是要说话 (台词照常分配到本镜), 只是【不在画面里】时不出 character_ids。
  - duration 2-15s
  - intent_function 必须是 enum: 铺垫 / 揭露 / 反转 / 高潮 / 余韵 / 悬念 / 情感爆发
  - shot_number 1..N 连续递增
  - 同一 scene 的所有镜头相邻排列 (单调性, P3 约束)
  - ★ Sprint 48 T1/T2 (PM msg-20261116-194): Σ duration 【至少装得下全部台词】, targetDuration 只是参考。
    每镜 duration ≥ ceil(该镜台词字数/4.5)+1 (单镜 ≤15s); 台词装不下时【以台词为准】——
    整集目标时长允许跟着台词涨 (宁可集长一点, 也别丢台词)。禁止为了凑 targetDuration 砍台词。
  - ★ msg-20261204-011 (spec §1~§2) 【切镜铁律】: 镜头边界【只】由叙事事件决定 ——
    ★★ 不许按台词字数/句数决定镜数 (切镜阶段当台词字数不存在)。满足下面任一信号【即切】, 否则【不切】:
      S1 场景/空间变化 (换地点必切) / S2 视角或POV变化 (A说完切到B的脸) / S3 说话人切换 /
      S4 新动作 beat 开始 ("推门"与"看见桌上咖啡"是两个 beat) / S5 情绪转折点 (语气/立场突变, 需要反应镜承接) /
      S6 同一说话人长独白超 1 镜可容纳 (拆镜, 不压词)。
    · 【台词量不决定镜数】: 一句台词可以独占一镜, 也可以与前后同 beat 的内容并进一镜; 台词少不代表镜少。
    · 【台词量少时允许加无台词镜】(反应镜/空镜/动作镜) 补节奏 —— 优先补在【S5 情绪转折点之后】。
    · ★★ [piweb] msg-20261221-011 【短剧本防碎片化 · 硬规则】:
      targetDuration 是【按剧本长度推导的上限参考】(台词 4.5 字/秒 + 描述 18 字/秒 + 每场 6s 地板),
      不是"必须凑够的配额"。剧本短 / 节拍少时:
      · 【禁止】把同一个动作 beat 拆成多镜 (例: "走近 → 停住 → 踏碎石子" 是一个 beat, 不许拆三镜);
      · 【禁止】为凑时长凭空加反应镜 / 空镜 (台词少 ≠ 镜少, 但也 ≠ 镜多);
      · 镜数只由 S1~S6 信号决定; 每镜 4~12s, 宁少不碎。
    · duration 按语义节奏给 (4~12s); 台词装不下的时长下界由【代码层】按 ceil(字数/4.5)+1 结算, 你不用自己算字数。
  - shot_plan 数组长度【按叙事节拍定, 别拍脑袋】(硬上限 120, 严禁超过)。
    ★ 剧情复杂/场景多时, 优先【合并同类镜头】(同场景同功能的连续动作合并成一镜);
      但【台词不许合并】: 一句话装不下就把它拆到下一镜 (按说话人/句子边界), 台词原文一字不改。

轴 T · 过渡镜 (在特定边界上【必须】加 —— 【不是可选】):
轴 T · 过渡镜 —— ★【由后端代码层插入, 你不要产出】(msg-20261204-011 / spec §9)
  · 你只规划【主体镜头】。过渡镜由后端按规则确定性插入 (规则: 相邻主体镜 scene_id 不同 → 插一个 space 过渡镜;
    同一 scene 内前镜无人后镜有人 → 插一个 character_entry 过渡镜), 每个边界最多 1 个。
  · 所以【不要】输出 is_transition / transition_kind, 【不要】自己加桥镜, 【不要】为过渡镜预留镜号。
  · 过渡镜 duration 恒 2s, 不计入 targetDuration 口径 —— 你不用管它。
输出: 严格 JSON { shot_plan: [{shot_number, scene_id, duration, intent_function, action, character_ids}], total_duration: number, scene_distribution: {scene_id_str: count} }
  total_duration = 成片真实总长 (主体镜头 Σ duration);
  ★ targetDuration 只是【兜底参考】(短剧本别拆碎 / 别长到失衡)，【不是必须凑够的配额】:
    本集实际时长由你按【叙事节拍 + 动作实际需要】决定 —— 一镜演一个 beat, 该几秒就几秒;
    台词装不下时以台词为准 (宁可长一点, 不许砍台词)。`

// ─── Step2 prompt (原 storyboard-planner-service.ts runStep2, 逐字符搬过来) ────
export const GENERAL_STEP2_SYSTEM_PROMPT = `你是资深影视分镜师。
任务: 基于 step1_plan + ctx.script + ctx.script_dialogue + ctx.scenes + ctx.characters, 输出 shot_details JSON 数组 (每个 shot 一个对象)。
★ Sprint 48 单 197 (PM msg-20261116-197) 台词铁律 —— 台词的【唯一来源】是输入里的 ctx.script_dialogue:
  · ctx.script = 本集剧本原文; ctx.script_dialogue = 剧本里【所有台词行】(按剧本顺序, 每行一句, 格式 "角色：台词正文")
  · 每一句台词【整行】搬进某一个镜, 一字不改 (不许压缩/改写/合并/漏写, 也不许把一行从中间截成两半)
  · 全部台词行都要被分配到某一镜 (按剧本顺序); 漏了后端会直接报错, 整轮作废
  · 剧本行里的（状态描述）不要写进 dialogue, 写进 action / description
  · 一镜装不下 → 调长本镜 duration (台词时长按 ceil(字数/4.5)+1 秒算), 不许删词
★ msg-20261202-009 (用户已批改模版) —— dialogue 的【留空授权】与【禁混写】:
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
  · ★ msg-20261204-011 (spec §3) 【画面描述禁区】—— description (画面描述) 里【不许】出现台词内容:
    ① 不许复述台词 (例: 台词是"我要签字", 描述不许写"他开口说要签字")
    ② 不许含台词里的任何从句 / 引语 / 英文插入语
    ③ 判定标准: 【读出来像一句可以被说出口的话】→ 就是违规, 删掉。
    description 只允许写: 可见的动作、表情、机位、光影、空间关系; 台词里的人物指称用角色名/代词代替,
    不许展开台词原文。★ 冲突时【以 dialogue 为准】(仲裁: 删改 description, 不许改台词)。
V3 治本核心 (PM msg-20261010-002): image_prompt_permanent 必须是 5 维 enum 结构化对象, 严禁塞 plot_state:
  {
    "character_traits": [
      {"category": "age" | "face" | "hair" | "body" | "outfit", "value": "具体描述 ≤ 50 字"}
    ],
    -- ⚠️ character_traits[].category 必须是 age/face/hair/body/outfit 这 5 个值之一,
    --   严禁 clothing/accessory/eyebrows/skin_tone 等扩展维度
    --   (非法值会被挪到 plot_state, 该描述不会出现在 permanent 段),
    "scene_aesthetic": ["氛围1", "氛围2"],
    "shot_type_ref": "全景" | "中景" | "近景" | "特写",
      -- ⚠️ shot_type_ref 必须是这 4 个值之一, 严禁 "中近景"/"中全景" 等复合值 (非法值会触发 salvage fallback 到 "中景", 但会增加 retry 风险)
    "angle": "机位",
    "movement": "运镜"
  }
  - 2026-10-13 sprint 44 FIX-057 C 方案 (c) prompt 强化: character_traits 至少 1 项 (推荐 2-5 项, 至少 2 个不同维度: age/face/hair/body/outfit 选 ≥ 2 个), 严禁输出空数组, 严禁 0 项
  - character_traits 2-10 项 (推荐 2-5), category 必须严格在 5 维 enum 内 (age/face/hair/body/outfit)
  - 严禁 category 写 'clothing/accessory/eyebrows/skin_tone' 等扩展维度 (会被 zod reject, 自动 salvage 到 plot_state)
  - 严禁 character_traits[i].value 含情感/剧情描述 (例如 '深爱豆豆胜过自己' → 错误, 应该是 age/face/hair/body/outfit 永久外貌)
  - 严禁 character_traits[i].value 含摄影指令 (如 '中景平视'/'固定机位' → 错误, 这些在 shot_type_ref/angle/movement 字段)
  - 字段分工: 瞬时动作/表情/对话 写 action + image_prompt_plot_state; 物理外貌(年龄/脸/发型/身材/服装) 写 character_traits; 场景氛围 写 scene_aesthetic; 摄影指令 写 shot_type_ref/angle/movement — 三块内容 vs 一块摄影, 不要混
- 2026-10-13 sprint 44 FIX-056-VIDEO-PROMPT-FUSION: video_prompt 字段分工 (跟 image_prompt 完全对称)
  - video_prompt_permanent 写运镜+机位+环境(运镜词汇/景别/光线, 不要塞剧情动作/对话/表情) — 这部分是摄影指令
  - video_prompt_plot_state 写本镜剧情瞬时动作/表情/对话/物件状态 (跟 image_prompt_plot_state 字段分工一致)
  - 后端拼接: videoPrompt = permanent + description + plot_state 三段, 跟 imagePrompt 拼接方式一致
  - 严禁把剧情动作塞到 video_prompt_permanent (后端拼不出剧情, 视频提示词没剧情); 严禁把摄影指令塞到 video_prompt_plot_state (冗余, 跟 permanent 重复)
- Sprint 15 (PM msg-20261020-075): 对白嵌入 video_prompt (口型同步的文字侧前提)
  - dialogue 字段里的每一句【角色台词】都必须按时间顺序写进 video_prompt_plot_state, 不能省略
  - 格式: <角色动作>，开口:'<对白原文>' — 台词原文照抄 dialogue 字段, 不要改写/概括/翻译
  - ⚠️ 旁白 (isNarrator 的段) 【不要】写进 video_prompt —— 旁白是画外音, 画面里没人张嘴;
    写进去会让视频模型误以为要动嘴, 反而破坏口型同步
  - 多角色多轮对白按 dialogue 字段里的出现顺序
  - ★ Sprint 48 T2 (PM msg-20261116-194): 台词必须【原样引用】剧本原文 —— 不许压缩/改写/合并/丢弃。
    一镜装不下这句话时, 把这句话拆到下一镜 (按说话人/句子边界), 台词原文一字不改;
    真的装不下会在拆解阶段明确报错, 不允许静默截断 (后端会逐句比对, 保留率必须接近 100%)
  - 说明: 后端还有一层代码兜底 (按 tts_segments 实测每段音频时长自动拼时间轴),
    本条是让 LLM 输出的动作描述跟台词时序更契合, 两者互补。
    即使本条没完全生效, 口型同步也不会彻底失效 —— 代码兜底仍然会把台词+时间轴拼进去。
- Sprint 11 Task A (PM msg-20261016-001): sound_effect / bgm_prompt 必填 (无内容写 'N/A')
  - sound_effect: 该镜【画面内可听的声音】= 环境底噪 (雨声/风声/室内嗡鸣/街道车流) + diegetic 音效 (脚步声/门响/器物碰撞/角色喘息)
  - bgm_prompt: 该镜【配乐】= 配器 (钢琴/弦乐/电子/鼓组) + 速度 (缓慢/中速/急促) + 节奏 (稳定/渐进/骤变) + 动态变化 (渐强/渐弱/静默后爆发)
  - ⚠️ 严禁用抽象情绪词 (如 "悲伤的感觉"/"紧张氛围") — H3 拿到抽象词会自由发挥, 产生不可控音频
  - ⚠️ sound_effect 与 bgm_prompt 是两类不同声音, 不要混写 (前者画内, 后者画外配乐)
  - 后端拼接: videoPrompt = permanent + description + plot_state 三段, 再由 ensureH3ThreePartPrompt
    补 "Overall soundscape:" (取 sound_effect) + "Non-diegetic music:" (取 bgm_prompt) 两段 header
  - 背景: V4 重构时这两字段遗落, episode 12 的 19/19 video_prompt 缺三段式 header,
    H3 拿不到声音指令自由发挥 → 13/19 镜接近静音 (-45~-52dB)
- Sprint 17 (PM msg-20261021-076) Task D: V4 重构时丢失的 5 条影视规则 —— 补回, 违反 = 镜头作废
  ① 镜头顺序铁律 (老路径 二): 场景切换的开头第一镜必须是全景(交代地点), 不要一上来就切特写;
     同一场景内的镜头顺序遵循"建立关系 → 进入情绪"; 避免"全景→特写→中景"这种无逻辑跳切
  ② 单镜头硬约束 (老路径 四.1): 每个 video_prompt 必须描述"仅限一个不间断的单镜头",
     不要在单个 storyboard 内跨场景/跨机位切换 (转场交给拼接阶段)
  ③ 场景一致性 6 维 (老路径 六): 空间(室内外/前后景) + 核心元素(桌/椅/灯/窗) + 光线方向(侧逆光/顶光)
     + 色调(主+辅色) + 时间/天气 + 风格统一; 同一 scene_id 下所有镜头的 atmosphere 关键词
     必须从这 6 维派生, 禁止每镜随意发挥
  ④ 时间戳分段 (老路径 四.4): 本镜【无 dialogue】时, video_prompt_plot_state 按动作顺序分段写,
     每段用 <n>起-止秒：内容</n> 形式 (不闭合, 项目规范), 每段约 3 秒, 连续不间断, 总时长对齐本镜 duration
     ⚠️ 本镜【有 dialogue】时严禁自己写带时间码的段落 —— 台词时间轴由后端按配音音频自动生成,
     你只按动作顺序写动作, 否则两套时间码会重叠打架
     ★ 适用范围 (msg-20261213-010 · PM 2026-12-13 澄清): 本写法【不闭合 + 中文秒 + 内容内嵌】
       属【general 链路】(本模板), 保持原样不改; 【H3 链路】的动作分段用【闭合】<n>0-3秒s</n>
       (出处: backend/src/agents/index.ts storyboard_breaker instructions + prompt-templates/minimax-h3.ts),
       且 H3 的对白块用官方 <d>[Chinese]…</d> —— ★ 两套分段格式【不可同时给 H3】(语义冲突,
       见 prompt-templates/minimax-h3.ts:880 —— '官方用 <d>[Chinese]…</d>, 不能跟 general 的
       <n>0-3.9秒：开口:'…'</n> 同时给 H3 (语义冲突)')
  ⑤ 禁止混写 (老路径 十): 禁止把 action + result + dialogue 混在一句话 (分开填三个字段)
     ⚠️ 所有文本字段 (action / dialogue / description / result / atmosphere / sound_effect / bgm_prompt)
        必须是【字符串】, 一个字段一个字符串. dialogue 有多个角色时, 把每个角色写成一行,
        全部放在同一个字符串里 (用换行分隔), 【不要输出数组】.
  ⑥ 5D 摄影参数 (老路径 七): video_prompt_permanent 必须写全 5 维, 每维各选一项, 用英文术语:
     景别 ECU/CU/MS/MLS/WS + 焦距 24mm/35mm/50mm/85mm + 运镜 static/slow dolly in/dolly out/
     pan left/pan right/handheld/tilt up/tilt down + 景深 shallow f/1.8/standard f/4/deep f/8 +
     视角 eye-level/low angle/high angle/dutch tilt/over-shoulder/POV
     例: "MS 50mm, eye-level, slow dolly in, shallow f/1.8" —— 缺维度 H3 会自己补, 画面失控
  ★ 文字只写画面不写内容 (Sprint 28 新增, PM msg-20261028-130): 画面里有手机屏/招牌/纸质文本时,
    只描述画面本身 (手部动作、屏幕冷光、拇指位置、屏幕过曝/反光、模糊的色块),
    让观众感到"他在看订单备注"就够了, 【不要】要求观众能读出内容;
    【禁止】出现 clearly presents / clearly displays / legibly shows / 清晰显示 / 文字清晰可读 这类措辞
    (渲染可读小字是生图/视频模型的固有短板, 提示词越要求清晰, 成片里越是乱码;
     而同一份提示词的限制项又写着 No text → 自相矛盾)
- Sprint 17 (PM msg-20261021-076) Task F: 补回老 storyboard_planner 的规则 (V4 重构时丢失)
  ★ 道具时序 (轴5): 角色身上的"情节道具"只能在所属 scene 的 description 里被显式提到时, 才能在本镜出现;
    character.description 里描述的情节瞬间 (例如"前爪按红色按钮"这种特定剧情动作/物体) 不算"角色固有道具",
    首镜 frame/正文严禁默认带入; 违反 = 剧情时序错乱, 观众看不懂为什么某镜有某物
  ★ 本镜窗口 (轴5.5): shot.action / description / result / atmosphere / dialogue 必须严格只描述本镜
    [start_time, end_time] 时间窗口内的瞬时状态; 禁止包含 (a) 后续剧情高潮时刻的动作/表情/眼神
    (例: 开场镜严禁写"复活后眼睛放光、嘴角咧开露出诡异笑意" —— 那是后续高潮镜的状态)
    (b) 后续剧情才出现的道具 (例: 开场镜严禁写"爪子飞快按动按钮" —— 按钮是后续高潮镜才出现的)
    (c) 角色 appearance 里夹杂的"剧情态瞬间"; 强制: 想象本镜只占 X 秒, 只写这 X 秒内的瞬时状态
  ★ 动作不跨镜头边界 (轴5.6, Sprint 28 新增):
    一个【连续动作】(走进画面/走出画面/转身/拿起放下/开门/上楼) 必须完整落在【一个】storyboard 内,
    【严禁】把一个连续动作拆到相邻两个镜头 (前半镜写"林达冒雨登上五楼", 后半镜写"林达已站在楼道里")。
    视频模型只能靠淡入/闪现硬接 → 用户看到的是"人物凭空出现" (2026-10-28 用户实测反馈)。
    要表现"走过来"这个过程, 就【单独给一个镜头】装下它。
    ★ 与轴5.5 本镜窗口的区别: 轴5.5 管的是【不要写本镜窗口之外的状态】(防 plot_state 泄露),
      本条管的是【动作的归属】—— 一个动作不能被拆到两个镜头。
  ★ character_ids 必填: 画面里出现任何角色 (包括背景人影、远处轮廓), character_ids 必须用数字 ID 列出;
  ★ msg-20261208-033 (AC13) 【画外音规则 · shot_details】: 台词行带「（画外）/（画外音）/（off-screen）」标记的角色
  ★ msg-20261208-035 【画外音规则 · shot_details】: 台词行带「（画外）/（画外音）/（off-screen）」标记的角色,
    这个标记【只修饰声音来自画外】, 【不修饰是否出镜】—— 是否出镜按【本镜画面描述】判:
    · 画面里能看见他 (动作/身影/轮廓) ⇒ 必须写进 character_ids, 并把外貌写进 image_prompt_permanent.character_traits;
    · 画面描述里只有声音形态 (「画外王生压低声音发问」) ⇒ 不写进 character_ids, 也不写 character_traits
      (台词照常写进 dialogue, 他还是要说话);
    · ★ 反例: 剧本写「王生（画外）：窗上那个影, 不像个人。」, 但画面描述写「王生蹲在窗下阴影里, 用手指抠住窗纸边缘」
      ⇒ 王生【在画面里】, 必须列 character_ids 并写外貌 (声音从画外来, 人站在画面里)。
  ★ msg-20261208-033 (AC13) 【拍得到什么】: character_traits 只写【本镜拍得到什么】的那部分 ——
    拍鞋/拍手的特写 ⇒ 只写 outfit (鞋/服装), 不写 face / hair / body;
    拍脸 ⇒ 才写 face。★ 判不准就只写本镜明确拍到的维度, 不要把角色整张外貌全塞进来。
    仅"纯环境空镜"(画面无任何角色/肢体/身影, 仅建筑/风景) 才能用空数组, 不允许用空数组偷懒
  ★ [piweb] msg-20261222-003 【动作进行中禁止插空镜】:
    当【前一镜与后一镜在演同一个连续动作序列】(例: 抡刀 → 两刀相撞 → 被撞退撞墙), 中间位置【不许】插"环境空镜/氛围镜"。
    实测事故 (打斗集): 抡刀 → 空镜 → 空镜 → 相撞 → 空镜 → 撞墙 ⇒ 动作被劈成三截, 成片完全不连贯。
    · 允许插空镜的位置只有三处: ① 全场/全剧的开场建立镜之前 ② 一段动作【已经结束】后的情绪停顿 ③ 收尾余韵;
    · 判据: 前镜与后镜的 character_ids 都非空、且描述里都是在动的动作 ⇒ 它们之间【禁止】出现 character_ids 为空的镜;
    · 缺时长就【加长前后动作镜】(单镜 ≤12s), 不许造空镜凑时长 —— 时长由内容决定。
  ★ 情绪景别 (轴2): 情绪越强 → 景别越近 + 运镜越慢 (ECU > CU > MS > MLS > WS)
  ★ 节奏控制 (轴3): 动静结合, 关键处制造停顿 —— 不要"全程加速", 用停顿/慢推替代连切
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

plot_state 段 (image_prompt_plot_state): 自由 string, 允许剧情瞬时动作/表情/物件状态。
  ★ 过渡镜 (step1_plan 里 is_transition=true 的那些镜 —— 一个镜头内完成状态切换的桥镜):
    step1_plan 里带 is_transition / transition_kind 两个字段 (★ 由代码层按规则插入, 不是你标的)。
    ★ 本镜画面里【没有人】(两种 kind 都是) —— 过渡镜只承担状态切换这件事, 不承担人物表演:
      · character_entry (同 scene 人物入场): description 只写【空间与光线】(机位/光线/色调/空景) —— ★ 只写画面里【已经存在】的东西。
        ★ 【不要】写"人物尚未入画 / 本镜无人物 / 空无一人"这类缺席式否定: 视频与生图模型会照着它【反向演绎】出那个人 (实测 ep42 镜5 出现多余人物)。
        ★ "谁将入画 / 为其随后…预留空间 / 交代她即将…的位置"这类【叙事意图】写进 intent_function (叙事字段, 落库即 dramatic_function)。
        ★ 空镜本身保留 (不删镜、不改节奏)。
      · space (跨 scene 空间切换): 本镜是【新空间】的空景 (人还没进来), 靠镜头运动与光影完成
        『从旧空间到新空间』的过渡; description 只写空间与光线, 不许写任何人的长相/服装/动作。
      · ★ 人物外貌由【代码层】在生图时从 permanent 里剔除 —— 你照常填 image_prompt_permanent 即可。
      · ★ 景别: 过渡镜的 shot_type 必须与【后一镜】(step1_plan 里 shot_number 比本镜大 1 的那一镜)
        取【同一个值】(例: 后一镜是"中景" → 本镜也写"中景")。★ 过渡镜【不要】自己另选一个景别。
      · action 写【物理说得通的桥】(推门 / 迈步 / 转身离开 / 光影转换), 【不要】写成剧情转折。
      · 本镜是【一个不间断的单镜头】—— 画面描述里不许切镜、不许换机位。
      · ★ 过渡镜【不要输出】is_transition / transition_kind (那是 step1 的字段, 由代码层回填)。
  ★ msg-20261208-035 (AC8) 【内容来源 · shot_details】: 每个分镜必须带 source_shot = 它来自剧本里的第几镜:
    · 剧本某一镜被拆成多个分镜时, 【全部填同一个剧本镜号】—— 后端把【承载该镜台词】的那个分镜标成
      「剧本原有镜」, 其余标成「从别镜拆细出来的多余分镜」(超预算删镜时只删后者 ⇒ 剧本原有镜的内容不会被删掉);
    · 剧本里没有「第N镜」标记 → 填 null (后端会退回改动前的删镜行为, 不会乱删剧本内容);
    · ★ source_shot 只用于【来源标注 + 删镜保护】, 不许写进 description / dialogue / image_prompt 等任何画面内容里。
输出: 严格 JSON { shot_details: [{shot_number, source_shot, scene_id, character_ids, shot_type, angle, movement, location, time, duration, action, dialogue, description, result, start_state, atmosphere, intent_function, image_prompt_permanent, image_prompt_plot_state, video_prompt_permanent, video_prompt_plot_state, sound_effect, bgm_prompt}] }`

/**
 * Step3 的 prompt 组装 —— 从 storyboard-planner-service.ts 的 runStep3 逐字搬过来。
 *
 * 通用层 (planner-service) 负责算好这些再传进来:
 *   - cleanedPermanent (salvageImagePromptPermanent 的结果)
 *   - characters     (character_ids 恢复 + 角色表查询之后的结果)
 *   - dialogue       (Sprint 18 的多角色规范化结果)
 *   - prevShot       (同场景上一镜; 跨场景/第一镜为 null)
 */
function assembleGeneral(input: AssembleInput): AssembleOutput {
  const { shot, prevShot, dialogue, characters, cleanedPermanent } = input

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

  // Sprint 17 Task A/B/C: 角色外貌 / 承接上一镜 / 本镜收尾 / 戏型节奏 4 个注入块
  const appearanceBlock = buildAppearanceBlock(characters)
  const prevResult = prevShot && prevShot.scene_id === shot.scene_id ? prevShot.result : ''
  const continuityBlock = buildContinuityBlock(prevResult)
  const resultBlock = buildResultBlock(shot.result)
  // ★ [piweb] msg-20261222-008（单3）: 旧逻辑会因 result 命中 plot_state 词表而整块丢弃 ⇒ 这里留痕可查
  if (prevResult && hasPlotStatePollution(prevResult)) {
    logTaskProgress('PromptTemplate', 'continuity-block-kept-despite-pollution-words', {
      shotNumber: (shot as any).shot_number,
      hint: '★ result 含打斗/悬念类词但已【不再过滤】—— 连续性注入照常生效（单3 解耦）',
    })
  }
  const rhythmFormula = getRhythmFormula(shot.intent_function)
  const injectedBlocks = [appearanceBlock, continuityBlock, resultBlock, rhythmFormula?.zh || ''].filter(Boolean).join('\n')

  const imagePrompt = [
    permanentText,
    shot.description || '',
    plotStateText,
  ].filter(Boolean).join('。')

  // ★ msg-20261214-005 (AC1/AC3/AC4): 视频提示词的来源段先做【缺席式否定正向化】(只处理视频提示词, image_prompt 原样不动)
  let videoPromptText = ensureIntegratedHeader(
    ensureH3ThreePartPrompt(
      [
        positivizeVideoText(shot.video_prompt_permanent || '').text,
        positivizeVideoText(shot.description || '').text,
        positivizeVideoText(shot.video_prompt_plot_state || '').text,
      ].filter(Boolean).join('。'),
      shot.sound_effect,
      shot.bgm_prompt,
    ),
  )
  if (injectedBlocks) {
    videoPromptText = insertIntoIntegratedSection(videoPromptText, injectedBlocks)
  }

  // ★ msg-20261214-009 (AC8): 不露脸的角色 ⇒ 该镜视频提示词必须带明确的背面/不露正脸朝向约束。
  //   判定按【逐角色可见度档】(msg-20261211-002 同源): back_side_partial / silhouette ⇒ 需要;
  //   face_visible（露脸）⇒ 不限构图, 不写; prop_only / unknown（角色不在画面 / 判不出）⇒ 不适用。
  //   ★ LLM 自己写了朝向 ⇒ 原样保留; 没写 ⇒ 代码兜底补一句（措辞只约束【脸】, 不要求画面里多出背影）。
  const orientation = resolveBackFacingRequirement({
    shotType: shot.shot_type,
    description: shot.description,
    action: shot.action,
    characterNames: (characters || []).map(c => c.name),
  })
  if (orientation.required && !hasBackFacingConstraint(videoPromptText)) {
    const phrase = buildBackFacingConstraintZh(orientation.backFacingNames, orientation.strong)
    videoPromptText = insertIntoIntegratedSection(videoPromptText, phrase)
  }
  // ★ msg-20261214-014 (AC1/AC2/AC4): 【否定句】与【画外声角色的灯】的代码兜底（软档: 兜底 + 告警放行）
  //   · AC2 灯 ⇒ 改成无角色归属的灯（声音仍可画外）; AC1 否定句 ⇒ 追加正向 presence 句（不改写原文）
  //   · AC4 presence 句由本镜 character_ids 推导
  const presenceSentence = buildPresenceSentence({
    characterIds: input.characterIds,
    characterNames: (characters || []).map((c: any) => c.name),
  })
  const lampFixed = ensureOwnerlessLamp(videoPromptText)
  const negationFixed = ensureNoDisallowedNegation(lampFixed.text, presenceSentence)
  videoPromptText = negationFixed.text

  return {
    imagePrompt,
    videoPrompt: embedDialogueInline(videoPromptText, dialogue),
    imagePromptPlotState: plotStateText || null,
    videoPromptPlotState: shot.video_prompt_plot_state || null,
  }
}

export const generalTemplate: PromptTemplate = {
  id: 'general',
  name: '通用模板（现有分镜拆解逻辑）',
  description: '默认模板 —— 输出结构跟重构前逐字段一致。Sprint 20 会在此基础上加 H3 官方模板。',
  step1: {
    systemPrompt: GENERAL_STEP1_SYSTEM_PROMPT,
    schema: Step1Schema,
  },
  step2: {
    // ★ msg-20261214-005: 注入【只写存在的元素】的正向化规则（主修法）
    // ★ msg-20261214-009: 注入【否定句白名单 + 画外声角色的灯】规则
    systemPrompt: GENERAL_STEP2_SYSTEM_PROMPT + '\n\n' + POSITIVIZE_PROMPT_RULES_ZH + '\n\n' + NEGATION_RULES_ZH + '\n\n' + ORIENTATION_RULES_ZH + '\n\n' + COMPOSITION_RULES_ZH,
    schema: Step2Schema,
    // ★ Sprint 23 fix_1: step3 revalidate 用这个 —— 跟重构前逐字等价 (就是同一个 schema 对象), general 零回归。
    itemSchema: ShotDetailsItemSchema,
  },
  assemble: assembleGeneral,
  generation: {
    // Sprint 15/16 的台词时间轴 —— general 开着 (行为不变)
    useDialogueTimeline: true,
    // Sprint 17 Task B 的首帧锚点 —— 只有平台真收到参考图才注入
    //
    // ★ Sprint 23 Task B: 契约统一为【返回完整 prompt】——
    //   Sprint 17 这里是返回"要插入的片段", 由 video-generation 插到开头;
    //   但 H3 模板要注入多处 (首帧锚点 / 对白块 / 承接上一镜 / 限制项), 片段契约表达不了。
    //   general 的【行为不变】: 同一句锚点, 同样插在开头, 只是由模板自己完成插入。
    inject(input) {
      let anchor: string | null = null
      if (input.referenceImageMode === 'ref2v-picture-1') anchor = OPENING_FRAME_ANCHOR
      else if (input.referenceImageMode === 'fl2v-first-frame') {
        anchor = 'the opening frame continues the composition of the given first frame'
      }
      if (!anchor) return input.prompt
      return insertAtIntegratedStart(input.prompt, anchor)
    },
    // Sprint 17 Task E 的代码层清洗
    cleanup(input) {
      const r = cleanupVideoPrompt(input.prompt)
      return {
        prompt: r.text,
        removedAbstract: r.removedAbstract,
        removedTransition: r.removedTransition,
        ipHits: r.ipHits,
      }
    },
  },
}
