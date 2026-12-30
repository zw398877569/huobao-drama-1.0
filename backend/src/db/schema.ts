/**
 * Drizzle schema — 精确匹配现有 SQLite 数据库列名
 * 从 PRAGMA table_info() 逆向生成
 */
import { sqliteTable, text, integer, real, primaryKey } from 'drizzle-orm/sqlite-core'

export const dramas = sqliteTable('dramas', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  title: text('title').notNull(),
  description: text('description'),
  genre: text('genre'),
  style: text('style').default('realistic'),
  // 2026-09-23 PM msg-20260923-002 fix #2: 角色美学独立维度
  //   与 drama.style (剧集整体美术风格) 分离:
  //   - drama.style: 写实/动漫/电影感 (控制画风/镜头语言)
  //   - characterAesthetic: east-asian / western / neutral (控制角色脸型/肤色/发色)
  //   nullable, 默认 null → 代码 fallback 'neutral' → 不注入 token, 现状兼容
  characterAesthetic: text('character_aesthetic'),
  // ★ msg-20261224-007 (角色美学 v2): 三列 —— 新档位 / 中文原文 / 存时翻好的译文(带原文指纹)
  //   characterAestheticV2  : 新档位 slug (有值 ⇒ 优先于旧列 characterAesthetic; 解析顺序 v2 → 旧列 → neutral)
  //   characterAestheticNote : 中文原文 (剧级微调; 整条 prompt 只拼一次, 不按角色段重复)
  //   characterAestheticNoteEn: 存时翻好的译文 (★ 头部带原文指纹 ⇒ 原文改了旧译文自动失效, 绝不塞中文)
  //   ★ 存量行一律保持 NULL (走既有 ensureColumn 幂等机制, 不回填 ⇒ 存活剧集零回归)
  characterAestheticV2: text('character_aesthetic_v2'),
  // ★ msg-20261225-015 (B1): 修饰档 slug（角色美学 v2 的第二段: 族 + 修饰）
  //   ★ null = 无修饰（存量行全部为 NULL ⇒ 行为与 B1 之前逐字一致）
  characterAestheticModifier: text('character_aesthetic_modifier'),
  characterAestheticNote: text('character_aesthetic_note'),
  characterAestheticNoteEn: text('character_aesthetic_note_en'),
  totalEpisodes: integer('total_episodes').default(1),
  totalDuration: integer('total_duration').default(0),
  status: text('status').notNull().default('draft'),
  thumbnail: text('thumbnail'),
  tags: text('tags'),
  metadata: text('metadata'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const episodes = sqliteTable('episodes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  episodeNumber: integer('episode_number').notNull(),
  title: text('title').notNull(),
  content: text('content'),
  scriptContent: text('script_content'),
  // ★ 193 A (用户 2026-11-19 拍板): 剧本最后一次修改时间
  //   → 与分镜的创建时间比, 就能判断【剧本改过但没重拆】(实测: drama20/ep21 剧本改了没重拆 → 台词保留率 1.7%, 31 条硬违规)
  scriptUpdatedAt: text('script_updated_at'),
  description: text('description'),
  duration: integer('duration').default(0),
  status: text('status').default('draft'),
  videoUrl: text('video_url'),
  thumbnail: text('thumbnail'),
  imageConfigId: integer('image_config_id'),
  videoConfigId: integer('video_config_id'),
  audioConfigId: integer('audio_config_id'),
  // ★ msg-20260729-026: 本集锁定的【音频模型名】（episodes.audio_model）
  //   null = 未锁定 ⇒ 走原取用口径（全局默认 > 本集音频配置清单第一个 > 回落）
  //   ★ 换音频配置时若旧模型不属于新配置的清单 ⇒ 自动清空（见 routes/episodes.ts）
  audioModel: text('audio_model'),
  // Sprint 6 PM msg-20260930-001 Task A — 分镜拆解模型选择持久化 (跟 image/video/audio config 风格一致)
  textConfigId: integer('text_config_id'),
  // ★ msg-20261216-001 (piweb 修改): 分镜拆解选中的【具体模型名】, 与 textConfigId 成对
  //   一个文本配置可挂多个模型 (如百炼 qwen3.8-flash / qwen3.6-flash), 只存 configId 会退化成
  //   「清单里第一个」→ 用户在下拉里选的模型静默丢失。null = 用该配置的 models[0] (老数据零回归)。
  textModel: text('text_model'),
  // PM 派单 msg-20260920-004 Step 3.D: user-set target duration (s), null = estimator fallback
  targetDuration: integer('target_duration'),
  // V4 治本架构 (PM msg-20261010-003): 存 3 步 endpoint 中间态 (step1 plan + step2 details)
  //   JSON 序列化: { step1_done_at, step1_plan, step2_done_at, step2_details, step3_done_at, step3_storyboard_ids }
  //   失败可从中间态恢复, 不需要重跑 LLM. 老 drama 不写 (NULL), 0 兼容成本.
  planningData: text('planning_data'),
  // Sprint 19 (PM msg-20261025-082) Task C: 分镜拆解 prompt 模板选择持久化
  //   'general' = 现有通用模板 (默认, 行为跟重构前一致); Sprint 20 在此基础上加 H3 官方模板。
  //   迁移走 db/index.ts 的 ensureColumn 幂等加列 (TEXT NOT NULL DEFAULT 'general'),
  //   SQLite 加列时用 DEFAULT 填已有行, 老 episode 不会失败。
  // ★ Sprint 25 (PM msg-20261027-112): 默认值 'general' → 'minimax-h3' (PM 拍板默认模板换 H3)。
  //   ⚠️ 老库 (已建过这一列) 的默认值烤在 sqlite_master 里, 改这里只影响新装;
  //     老库靠【新建 episode 的插入路径显式写 DEFAULT_TEMPLATE_ID】保证 (见 routes/episodes.ts)。
  promptTemplate: text('prompt_template').notNull().default('minimax-h3'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  // ★ Sprint 26 Task B (PM msg-20261027-121): 剧集软删 (跟 drama 一致)
  //   非空 = 已删除, 查询时一律过滤 (软删 = 标记 + 列表隐藏, 磁盘文件不清理)。
  //   迁移走 db/index.ts 的 ensureColumn 幂等加列 (老库加列时已有行填 NULL = 未删除)。
  deletedAt: text('deleted_at'),

})

export const characters = sqliteTable('characters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  name: text('name').notNull(),
  role: text('role'),
  description: text('description'),
  // 永久外貌 (PERMANENT) — Sprint 1 ADD COLUMN, V2 治本 (msg-20261010-001) 后由 manual migration
  //   ALTER TABLE characters RENAME COLUMN appearance TO appearance_permanent 对齐列名。
  //   禁含 plot_state 关键词 (反转/狂笑/按下按钮/后期突变/诡异/死亡/灵宠/血契 等),
  //   仅允许: age / face / hair / body / outfit / demeanor。
  appearancePermanent: text('appearance_permanent'),
  // V3 character 治本扩面 (QA msg-20261010-006 ISSUE-023): permanent_traits 5 维 enum 结构化 JSON
  //   LLM 输出 array of {category: 'age'|'face'|'hair'|'body'|'outfit', value: string}, zod 强约束防 plot_state 混入。
  //   落库独立列, 后续 SQL 可查具体维度 (跟 storyboards.image_prompt_permanent 同步, 跨剧情通用不需关键词白名单)
  permanentTraits: text('permanent_traits'),
  // V3 character 治本扩面 (QA msg-20261010-006 ISSUE-023): permanent_outfit 自由 string 数组 JSON
  //   服装描述不需 enum (材质/款式/颜色变化多), 但限 max 50 字/项, max 10 项防 prompt 污染
  permanentOutfit: text('permanent_outfit'),
  personality: text('personality'),
  voiceStyle: text('voice_style'),
  imageUrl: text('image_url'),
  // ★ msg-20261210-042: 面部三视图 (face sheet) 的独立地址 —— 与 image_url(全身三视图)并列。
  //   为什么要独立一张: 参考图发 provider 前被压到 768px ⇒ 全身三视图里脸只占约 100px
  //   ⇒ 模型从 100px 的脸里提特征 ⇒ 跨镜脸漂是结构性的。
  //   一张独立面部三视图, 脸占满 768px ⇒ 正好绕开这个死穴 (★ 不走『从全身图裁脸』路线, 那样更糟)。
  //   ★ image_url 语义一字不变、reference_images 语义不变; 存量行保持 NULL (不回填)。
  faceImageUrl: text('face_image_url'),
  referenceImages: text('reference_images'),
  seedValue: text('seed_value'),
  sortOrder: integer('sort_order'),
  localPath: text('local_path'),
  voiceSampleUrl: text('voice_sample_url'),
  voiceProvider: text('voice_provider'),
  // ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数 JSON
  //   {vol?, pitch?, speed?, modifyPitch?, intensity?, timbre?, soundEffects?}
  //   ★ 空 = 不配置 → 主链路请求体与改动前逐字一致 (vol=1 / pitch=0 / 无 voice_modify)
  voiceParams: text('voice_params'),
  // ★ msg-20261208-029: 非人角色标记 (用户手动勾选) ——
  //   标记后: 该角色的立绘与镜头图【不再注入】角色美学正向 token (东亚脸/欧美脸那串)。
  //   用途: 鬼/狐/妖/器物/机器人 等 —— 自身设定 (翠色鬼面/青布皮肤) 与人类美学 token 冲突。
  //   ★ 默认 0 = 按现状注入 (老数据零变化); 存量行一律不回填 (AC7)。
  isNonHuman: integer('is_non_human', { mode: 'boolean' }),
  // ★ msg-20261208-031: 角色【别名】(用户手动填) —— 说话人 → 角色 的匹配兜底。
  //   用途: 剧本里的说话人写法跟角色名不一致时 (例: 剧本写『鬼』, 角色是『画皮女』),
  //         配音按别名也能找到那个角色, 用它的音色。
  //   存储: JSON 数组字符串 (如 '["鬼","鬼魂"]'); NULL = 未填 (存量行零变化, 行为与改动前逐字一致)。
  //   ★ 只用于【匹配】: 不改写 storyboard.dialogue 原文, 也绝不进任何生图/视频/配音的 prompt。
  aliases: text('aliases'),
  // ★ msg-20261225-019: 角色级【异化观感】override (slug; null = 无)
  //   用途: 非人角色 (鬼/狐/妖/器物/机器人) 自己那一套异化形貌 —— 走【角色 traits】通道,
  //   不进剧集级的族/修饰, 也不改 029 的非人豁免 (029 管的是"不给非人注入人骨相")。
  //   ★ 存量行一律 NULL (不回填) ⇒ 没设的行行为与改动前逐字一致。
  aestheticOverride: text('aesthetic_override'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

// Episode-Character many-to-many
export const episodeCharacters = sqliteTable('episode_characters', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  characterId: integer('character_id').notNull(),
  createdAt: text('created_at').notNull(),
})

// Episode-Scene many-to-many
export const episodeScenes = sqliteTable('episode_scenes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  sceneId: integer('scene_id').notNull(),
  createdAt: text('created_at').notNull(),
})

// Episode-Prop many-to-many (2026-09-10 关键道具关联)
export const episodeProps = sqliteTable('episode_props', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  propId: integer('prop_id').notNull(),
  // 该 prop 在本集里的出现强度 (1-3 镜头 = minor, 4-8 = major, 9+ = critical)
  appearanceWeight: text('appearance_weight').default('minor'),
  createdAt: text('created_at').notNull(),
})

export const scenes = sqliteTable('scenes', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  episodeId: integer('episode_id'),
  location: text('location').notNull(),
  time: text('time').notNull(),
  prompt: text('prompt').notNull(),
  storyboardCount: integer('storyboard_count').default(1),
  imageUrl: text('image_url'),
  status: text('status').default('pending'),
  localPath: text('local_path'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const storyboards = sqliteTable('storyboards', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  sceneId: integer('scene_id'),
  // ★ Sprint 47 单 189 (PM msg-20261115-189): 本镜的剧情目的 (V4 planner 的 intent_function 落库)
  //   ★ 不复用 scene_intention: 那列被 shot-duration 的 scene-classifier 读 (climax 系数 ×1.3),
  //     往里写会影响【时长链】(本单 T5~T9 的 scope) → 单独一列, 只给情绪推断用, 不碰时长
  dramaticFunction: text('dramatic_function'),
  storyboardNumber: integer('storyboard_number').notNull(),
  title: text('title'),
  location: text('location'),
  time: text('time'),
  shotType: text('shot_type'),
  angle: text('angle'),
  movement: text('movement'),
  action: text('action'),
  result: text('result'),
  atmosphere: text('atmosphere'),
  imagePrompt: text('image_prompt'),
  // shot 瞬时剧情态 (PLOT_STATE, per-shot episode window) — V2 治本 (msg-20261010-001) 新列。
  //   拼接 imagePrompt 时跟 LLM 输出的 image_prompt_permanent 段拼装,
  //   数据隔离后 LLM 不可能再把 plot_state 误塞进 character.appearance_permanent。
  imagePromptPlotState: text('image_prompt_plot_state'),
  // ★ [piweb] msg-20261222-007（单2）: 三时点口径的【起势态】—— 本镜动作【开始前】的画面状态。
  //   为什么单独一列: description / image_prompt_plot_state 写的是"动作过程+结果"（实测 880/899 与 result 语义重叠），
  //   首帧图直接用它们 ⇒ 首帧画出来就是结果态（『打斗』同款镜"被推两步后背撞墙"）⇒ 视频从结果态插值，观众看不到过程。
  //   口径: start_state(动作前) → action(过程, 可空) → result(动作后)；同 scene 内 start_state 必须接上一镜 result。
  startState: text('start_state'),
  videoPrompt: text('video_prompt'),
  // ★ Sprint 29 Task B (PM msg-20261028-129): 中文版视频提示词 (可空)。
  //   数据方向 (PM 决策 D3): 中文版 = 【源】(用户手写微调), 英文版 = 翻译产物。
  //   视频生成时 prompt 源【中文版优先】(中文版为空 → 用英文版, 行为与改动前逐字一致 = 零回归)。
  videoPromptZh: text('video_prompt_zh'),
  // shot 视频瞬时剧情态 (PLOT_STATE, 5秒视频窗口内的动作变化)。
  videoPromptPlotState: text('video_prompt_plot_state'),
  // V3 治本核心列 (PM msg-20261010-002): 存结构化 5 维 enum JSON。
  //   结构: { character_traits: [{category: 'age'|'face'|'hair'|'body'|'outfit', value: string}],
  //           scene_aesthetic: [string], shot_type_ref: '全景'|'中景'|'近景'|'特写',
  //           angle: string, movement: string }
  //   5 维 enum 强约束 (LLM 想写 '深爱豆豆胜过自己' 因没匹配 category 被 zod reject,
  //   不需关键词白名单, 跨剧情通用)。老 shot NULL 兼容 (V3 起的 shot 才写)。
  imagePromptPermanent: text('image_prompt_permanent'),
  negativePrompt: text('negative_prompt'),
  bgmPrompt: text('bgm_prompt'),
  soundEffect: text('sound_effect'),
  dialogue: text('dialogue'),
  // ★ msg-20261208-033 (AC5): 本镜的【画外音角色】(JSON 数组字符串, 例 ["王生"])。
  //   剧本里的「王生（画外）：…」标记在下游会被剥掉 ⇒ 单独存一列可读字段,
  //   让拆解层 / 生图侧 / 视频侧都能读出「这一镜他是画外音」(不出现在画面里, 但要配音)。
  //   ★ 既有行保持 NULL (不批量回填, AC7) ⇒ 存量镜行为逐字不变。
  // ★ msg-20261208-035 (AC8): 本镜的【内容来源】—— 拆解层判出来, 删镜时用来保护剧本原有镜。
  //   source_shot (INTEGER) = 来源剧本镜号 (剧本「第N镜」的 N; 判不出 ⇒ NULL)
  //   shot_origin (TEXT)    = 'script' (剧本原有镜) | 'derived' (从别镜拆细出来的多余分镜)
  //   ★ 既有行保持 NULL (不批量回填, AC7) ⇒ 存量镜行为逐字不变。
  sourceShot: integer('source_shot'),
  shotOrigin: text('shot_origin'),
  offScreenSpeakers: text('off_screen_speakers'),
  description: text('description'),
  duration: integer('duration').default(0),
  composedImage: text('composed_image'),
  firstFrameImage: text('first_frame_image'),
  lastFrameImage: text('last_frame_image'),
  referenceImages: text('reference_images'),
  videoUrl: text('video_url'),
  ttsAudioUrl: text('tts_audio_url'),
  // P2 TTS 多角色分段:JSON [{ speaker, text, voice, isNarrator, segmentPath }](2026-08-24)
  ttsSegments: text('tts_segments'),
  subtitleUrl: text('subtitle_url'),
  composedVideoUrl: text('composed_video_url'),
  status: text('status').default('pending'),
  // P0: Scene Intention field
  sceneIntention: text('scene_intention'),
  // Derived intention + visual strategy for the shot
  // P1 Take Triage: 4-dim quality evaluation (0-10) + retake bookkeeping
  evalScorePrompt: real('eval_score_prompt'),
  evalScoreVisual: real('eval_score_visual'),
  evalScoreMotion: real('eval_score_motion'),
  evalScoreContinuity: real('eval_score_continuity'),
  evalNotes: text('eval_notes'),
  evaluatedAt: text('evaluated_at'),
  retakeCount: integer('retake_count').default(0),
  retakeVariable: text('retake_variable'),
  // P2 Event Density Firewall: number of independent events detected in video_prompt
  // 1-2 = low, 3-4 = medium, 5+ = high (consider splitting into multiple shots)
  eventDensity: text('event_density').default('low'),
  eventList: text('event_list'), // JSON array of detected event descriptions
  // P2 IP-safe 改写: pre-flight rewrite of IP / celebrity / brand references
  // before the prompt is sent to the image / video provider. promptOriginal
  // keeps the user's literal text for diff display; safetyNotes is a JSON
  // array describing each rewrite.
  promptOriginal: text('prompt_original'),
  safetyFlagged: integer('safety_flagged').default(0),
  safetyNotes: text('safety_notes'),
  // (2026-08-29 removed: P1 状态门控 schema 字段 observed_final_state/observed_final_state_at。
  //  跨镜头连续性靠 storyboard_breaker agent prompt 自身的 vault-aligned 规则实现,
  //  不再走 "抽最后一帧 + vision LLM 描述" 这条路径。旧 DB 的两列会保留但不再写入。)
  // ★ Sprint 33 T3 (PM msg-20261103-140): 过渡镜标记 (拆解层垫的『桥镜』)
  //   · isTransition: 该镜是不是过渡镜 (一个镜头内完成状态切换) —— 老数据默认 0 (不是过渡镜)
  //   · transitionKind: space (跨 scene 空间切换) / character_entry (同 scene 人物入场); 非过渡镜为 NULL
  //   值由 step3 按 shot_number 从 step1_plan 反查回填 (不透传给 step2 LLM, 也不靠 step2 复述)
  // ★ Sprint 33 追加单4 (PM msg-20261104-152): 用 { mode: 'boolean' } —— Drizzle 读取时把
  //   INTEGER 的 0/1 自动映射成 false/true (与同文件 isDefault / isActive 写法一致)。
  //   ★ 修前是裸 integer → 接口返回数字 1, 而前端严格比较 === true → 永远 false
  //     → T5 生图层桥接的 4 处行为 (接力跳过过渡镜 / 场景图取前一镜 / character_entry 不传角色图 /
  //       视频侧尾帧=后一镜首帧) 全部失效, 且镜卡片上的『过渡镜』标记也显示不出来。
  //   ★ 不改表结构 (列本来就是 INTEGER; mode 只影响【读取】时的类型映射),
  //     老数据 is_transition=0 → 读成 false → 仍判为非过渡镜 (零影响)。
  isTransition: integer('is_transition', { mode: 'boolean' }).default(false),
  transitionKind: text('transition_kind'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const storyboardCharacters = sqliteTable('storyboard_characters', {
  storyboardId: integer('storyboard_id').notNull(),
  characterId: integer('character_id').notNull(),
  // ★ msg-20261204-011 T2 (spec §7b): 【台词归属者】标记
  //   多角色镜 = 多条关联 → 台词归属不能靠"关联表首条"(不可靠) → 用这一列显式标记。
  //   ★ 只增不改: 存量行一律 NULL (= 该镜没有台词归属者 / 未标记), 语义不变, 可回滚。
  dialogueOwner: integer('dialogue_owner', { mode: 'boolean' }),
}, (table) => ({
  pk: primaryKey({ columns: [table.storyboardId, table.characterId] }),
}))

/**
 * ★ Sprint 30 Task A (PM msg-20261029-132): 道具↔分镜 显式关联表。
 *
 * 结构完全对标 storyboard_characters (联合主键 + 2 个索引)。
 * ★ 为什么需要它: 项目里原来【只有 episode_props 按集关联】, storyboards 表没有 props 字段
 *   → 无法知道"哪个道具出现在哪个镜"。上一版用【道具名 3-gram 命中镜头文本】近似,
 *   实测误判严重 (ep19: 5~6 个假阳性 + 7 个假阴性) → 不相关的道具图占参考图名额,
 *   该进的道具图又进不来, 而且 legend 里写着本镜根本没有的道具 → 模型把别的道具画进画面。
 *
 * 一个 prop_id 出现在多个 storyboard_id 行里 = 一个道具关联多个分镜, 天然成立。
 */
export const storyboardProps = sqliteTable('storyboard_props', {
  storyboardId: integer('storyboard_id').notNull(),
  propId: integer('prop_id').notNull(),
}, (table) => ({
  pk: primaryKey({ columns: [table.storyboardId, table.propId] }),
}))

export const aiServiceConfigs = sqliteTable('ai_service_configs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  serviceType: text('service_type').notNull(),
  provider: text('provider'),
  name: text('name').notNull(),
  baseUrl: text('base_url').notNull(),
  apiKey: text('api_key').notNull(),
  model: text('model'),
  endpoint: text('endpoint'),
  queryEndpoint: text('query_endpoint'),
  priority: integer('priority').default(0),
  isDefault: integer('is_default', { mode: 'boolean' }).default(false),
  isActive: integer('is_active', { mode: 'boolean' }).default(true),
  settings: text('settings'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  // 注意: 此表无 deleted_at
})

export const aiServiceProviders = sqliteTable('ai_service_providers', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  name: text('name').notNull(),
  displayName: text('display_name'),
  serviceType: text('service_type').notNull(),
  provider: text('provider').notNull(),
  defaultUrl: text('default_url'),
  presetModels: text('preset_models'),
  description: text('description'),
  isActive: integer('is_active', { mode: 'boolean' }).default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const aiVoices = sqliteTable('ai_voices', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  voiceId: text('voice_id').notNull().unique(),   // MiniMax voice_id
  voiceName: text('voice_name').notNull(),         // 中文名
  description: text('description'),                // 描述数组 JSON
  language: text('language'),                     // 语言标签
  provider: text('provider').notNull(),           // minimax
  createdAt: text('created_at').notNull(),
})

export const agentConfigs = sqliteTable('agent_configs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  agentType: text('agent_type').notNull(),
  name: text('name').notNull(),
  description: text('description'),
  model: text('model'),
  systemPrompt: text('system_prompt'),
  temperature: real('temperature'),
  maxTokens: integer('max_tokens'),
  maxIterations: integer('max_iterations'),
  isActive: integer('is_active', { mode: 'boolean' }).default(true),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const imageGenerations = sqliteTable('image_generations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  storyboardId: integer('storyboard_id'),
  dramaId: integer('drama_id'),
  sceneId: integer('scene_id'),
  characterId: integer('character_id'),
  propId: integer('prop_id'),
  imageType: text('image_type'),
  frameType: text('frame_type'),
  provider: text('provider'),
  prompt: text('prompt'),
  negativePrompt: text('negative_prompt'),
  model: text('model'),
  size: text('size'),
  quality: text('quality'),
  style: text('style'),
  steps: integer('steps'),
  cfgScale: real('cfg_scale'),
  seed: integer('seed'),
  imageUrl: text('image_url'),
  minioUrl: text('minio_url'),
  localPath: text('local_path'),
  status: text('status').default('pending'),
  taskId: text('task_id'),
  errorMsg: text('error_msg'),
  width: integer('width'),
  height: integer('height'),
  referenceImages: text('reference_images'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  completedAt: text('completed_at'),
})

export const videoGenerations = sqliteTable('video_generations', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  storyboardId: integer('storyboard_id'),
  dramaId: integer('drama_id'),
  // 'storyboard' = 正式分镜流 (默认), 'free' = 自由创作 tab 生成
  source: text('source').default('storyboard'),
  provider: text('provider'),
  prompt: text('prompt'),
  model: text('model'),
  imageGenId: integer('image_gen_id'),
  referenceMode: text('reference_mode'),
  imageUrl: text('image_url'),
  firstFrameUrl: text('first_frame_url'),
  lastFrameUrl: text('last_frame_url'),
  referenceImageUrls: text('reference_image_urls'),
  duration: integer('duration'),
  fps: integer('fps'),
  resolution: text('resolution'),
  // ★ Sprint 52 (PM msg-20261117-207): 是否注入【角色形象图】(只对 minimax_h3_803 生效)
  //   1/NULL = 开 (默认); 0 = 关 (请求体与改动前逐字一致)
  includeCharacterRefs: integer('include_character_refs').default(1),
  aspectRatio: text('aspect_ratio'),
  style: text('style'),
  motionLevel: integer('motion_level'),
  cameraMotion: text('camera_motion'),
  seed: integer('seed'),
  negativePrompt: text('negative_prompt'),
  videoUrl: text('video_url'),
  minioUrl: text('minio_url'),
  localPath: text('local_path'),
  status: text('status').default('pending'),
  taskId: text('task_id'),
  errorMsg: text('error_msg'),
  /** Sprint 14 (PM msg-20261019-074): adapter 换 workflow 的原因码, 没换过为 null */
  fallbackReason: text('fallback_reason'),
  width: integer('width'),
  height: integer('height'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  completedAt: text('completed_at'),
  deletedAt: text('deleted_at'),
})

export const videoMerges = sqliteTable('video_merges', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id'),
  dramaId: integer('drama_id'),
  title: text('title'),
  provider: text('provider'),
  model: text('model'),
  status: text('status').default('pending'),
  scenes: text('scenes'), // JSON
  // ★ 单 msg-20261201-010: 这次拼接【入片的是哪几镜】(JSON 数组 of storyboard.id)
  //   部分拼接时用来回看『这条成片是哪几镜拼出来的』; 整集老路径写 null
  storyboardIds: text('storyboard_ids'),
  // ★ 单 msg-20261201-010: 勾选但最终没合成成功而被跳过的镜 (JSON 数组 of {id, storyboard_number, reason})
  skippedStoryboards: text('skipped_storyboards'),
  mergedUrl: text('merged_url'),
  duration: integer('duration'),
  taskId: text('task_id'),
  errorMsg: text('error_msg'),
  createdAt: text('created_at').notNull(),
  completedAt: text('completed_at'),
  deletedAt: text('deleted_at'),
})

export const props = sqliteTable('props', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id').notNull(),
  name: text('name').notNull(),
  type: text('type'),
  description: text('description'),
  prompt: text('prompt'),
  imageUrl: text('image_url'),
  referenceImages: text('reference_images'),
  localPath: text('local_path'),
  // 2026-09-10: 关键道具元数据 (用于 H3 Ref2V 跨镜头一致性)
  ownerCharacterId: integer('owner_character_id'),
  narrativeRole: text('narrative_role'),         // 信物 / 武器 / 随身工具 / 纪念品 / ...
  firstStoryboardNumber: integer('first_storyboard_number'),
  appearanceCount: integer('appearance_count').default(1),   // 跨集出现总次数, 累加
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})

export const assets = sqliteTable('assets', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  dramaId: integer('drama_id'),
  episodeId: integer('episode_id'),
  storyboardId: integer('storyboard_id'),
  storyboardNum: integer('storyboard_num'),
  name: text('name'),
  description: text('description'),
  type: text('type'),
  category: text('category'),
  url: text('url'),
  thumbnailUrl: text('thumbnail_url'),
  localPath: text('local_path'),
  fileSize: integer('file_size'),
  mimeType: text('mime_type'),
  width: integer('width'),
  height: integer('height'),
  duration: integer('duration'),
  format: text('format'),
  imageGenId: integer('image_gen_id'),
  videoGenId: integer('video_gen_id'),
  isFavorite: integer('is_favorite', { mode: 'boolean' }).default(false),
  viewCount: integer('view_count').default(0),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  deletedAt: text('deleted_at'),
})


// cron 任务监控 — 外部 launchd 任务 wrapper 上报 (来自 ~/bin/task-runner.sh)
// 与项目内任务 (logTask*) 隔离, 独立表, 不影响任何已有表
export const cronRuns = sqliteTable('cron_runs', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  runId: text('run_id').notNull().unique(),
  name: text('name').notNull(),
  status: text('status').notNull(),
  startedAt: integer('started_at').notNull(),
  endedAt: integer('ended_at'),
  exitCode: integer('exit_code'),
  output: text('output'),
  durationMs: integer('duration_ms'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
  // 2026-09-28 增量: 产出物路径数组 (JSON 序列化), wrapper 从 log "✓ label: /abs/path" 提取
  // 跨平台可读: dashboard / 后端统一消费这一列, 替代 grep log 的工作流
  outputs: text('outputs'),
  // 2026-10-09 增量: 完整 log 文本 (末尾 ~50KB), 跟 output (截 2000 字) 互补
  // 不影响原 output 字段, 仅在 wrapper 上传 log 后填
  outputFull: text('output_full'),
  // ★ Sprint 57 T2-A (PM msg-20261123-226): 来源
  //   'scheduled' = 定时器跑的 / 'manual' = 手动 kickstart / 'unknown' = 老记录(默认)
  //   ★ 没有它就分不清"定时跑"与"手动跑" → 调试跑会把定时覆盖率刷高 (定时器死了看板还全绿)
  source: text('source').notNull().default('unknown'),
  // ★ 命中的档位 key, 形如 '2026-11-25_2315' (老记录为空)
  slot: text('slot'),
  // ★ 单 msg-20261201-007 T2: 本次跑是不是【残缺】(采集侧跑批结束才知道)
  //   1 = 残缺 / 0 = 完整 / NULL = 没标记过 (★ 存量行保持 NULL, 不回填)
  degraded: integer('degraded'),
})

/**
 * ★ Sprint 57 T2-A (PM msg-20261123-226): cron 调度档位表 (每个任务什么时候该跑)
 *   slots = 逗号分隔的 HHMM (与 cron-guard.sh 同源格式, 例 '2200,2300,0000,0100')
 *   ★ 时区一律 Asia/Shanghai (跨天档位 22:45/00:45 按 UTC 会算错一天)
 */
export const cronSchedules = sqliteTable('cron_schedules', {
  taskName: text('task_name').primaryKey(),
  slots: text('slots').notNull(),
  timezone: text('timezone').notNull().default('Asia/Shanghai'),
  enabled: integer('enabled').notNull().default(1),
})

// face-archive 同步表 — 2026-09-29 Sprint 5 P0 (face-archive 集成)
// 数据源: ~/Obsidian/cronTask/aicg-demo/data/face-types.json (Mac cron 任务产出, 不进 git repo)
// 注入位置:
//   - src/routes/characters.ts imagePrompt 拼接 (code-side 1-2 条精选)
//   - src/agents/tools/grid-prompt-tools.ts generateCharacterPrompt (LLM-side few-shot 5-8 条)
// 关联表/字段: 不存 character_id, 无外键 — face-archive 是风格参考库, 不绑定具体 character.
// 多剧共用同一张表 (跨剧多样性 soft constraint 由 ORDER BY RANDOM() + few-shot 软约束保证).
// 索引在 manual-2026-09-29-face-type-entries.sql 里建 (4 个: factor_external unique + 3 查询索引).
export const batchVideoSchedules = sqliteTable('batch_video_schedules', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  episodeId: integer('episode_id').notNull(),
  // ISO datetime string, 浏览器本地时间 (scheduler 用 timezone 'Asia/Shanghai' 解析)
  scheduledAt: text('scheduled_at').notNull(),
  // pending / running / done / failed / cancelled
  status: text('status').notNull().default('pending'),
  // NULL 时 triggerPlan 用 episode.videoConfigId 锁定 fallback (用户拍板 D5/A)
  videoConfigId: integer('video_config_id'),
  // ★ Sprint 49 (PM msg-20261116-200): 计划级指定的【具体工作流】(如 minimax_h3_803)
  //   NULL = 沿用该视频配置的默认工作流 (存量计划行为完全不变)
  videoModel: text('video_model'),
  // ★ msg-20261130-006 T1: 计划级指定的【分辨率档位】(纯档位, 如 '768p')
  //   NULL = 用该工作流的默认档位 (存量计划该列为 NULL → 行为完全不变)
  resolution: text('resolution'),
  // JSON array of storyboard IDs, 一次批量生成的镜头
  shotIds: text('shot_ids').notNull(),
  shotCount: integer('shot_count').notNull().default(0),
  successCount: integer('success_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  // 失败时记最后一次错误 (重跑覆盖)
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
  startedAt: text('started_at'),
  finishedAt: text('finished_at'),
  // 多次手动重跑时记最近一次触发
  lastRunAt: text('last_run_at'),
  // node-cron 内存级 job ID, backend 重启后失效 (D 任务 initBatchVideoScheduler 重读 pending 重建)
  cronJobId: text('cron_job_id'),
  // Sprint 10 v2 Task B (PM msg-20261014-002): per-shot 执行状态 JSON
  // 格式: [{shot_id: number, status: 'completed' | 'failed', video_generation_id?: number, error?: string}]
  perShotStatus: text('per_shot_status'),
})

/**
 * ★ Sprint 58 (PM msg-20261124-226): 全局默认模型 —— 每个 service_type 一条 (image / video)
 *   值 = 复合字符串 "configId:modelName" (与前端 imageConfigIds / videoConfigIds 同格式)
 *   ★ 为什么必须存【配置+模型】而不是裸模型名: 换模型往往要连配置一起换
 *     (例: nano-banana provider 里【没有】gpt-image-2.5 → 必须 7 → 8 一起换)
 */
export const globalDefaultModels = sqliteTable('global_default_models', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  // image / video
  serviceType: text('service_type').notNull(),
  // 复合值 "configId:modelName"
  value: text('value').notNull(),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

export const faceTypeEntries = sqliteTable('face_type_entries', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  factor: text('factor').notNull(),
  externalId: text('external_id').notNull(),
  name: text('name').notNull(),
  nameEn: text('name_en'),
  data: text('data').notNull(),
  promptTokens: text('prompt_tokens'),
  gender: text('gender'),
  source: text('source').notNull().default('face-archive'),
  archivedAt: text('archived_at').notNull(),
  syncedAt: text('synced_at').notNull(),
  createdAt: text('created_at').notNull(),
})

// ★ msg-20261208-038: prompt 覆盖层 (角色 / 道具 / 场景 三类语义一致)
//   —— 用户在剧集制作页改过的【主体描述段】存这里。
//   ★ 独立表 (不改 characters / props / scenes 任何现有列) ⇒ 原值永远保留, 随时可『恢复默认』。
//   ★ 重拆 / 重抽 (角色提取 / 道具抽取 / 场景生成) 都不碰这张表 ⇒ 用户存过的覆盖层不会被冲掉 (F7)。
export const promptOverrides = sqliteTable('prompt_overrides', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  assetType: text('asset_type').notNull(),
  assetId: integer('asset_id').notNull(),
  dramaId: integer('drama_id'),
  subjectOverride: text('subject_override'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
})

// Sprint 6 PM msg-20260930-001 Task A — episodes.text_config_id
//   跟 image/video/audio config_id 风格一致 (持久化分镜拆解模型选择, 用户测 DeepSeek)
//   ensureColumn 自动 ALTER TABLE 加列 (backend/src/db/index.ts 启动时跑)
export {}
