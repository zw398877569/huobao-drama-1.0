import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import * as schema from './schema.js'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DB_PATH = process.env.DB_PATH || path.resolve(__dirname, '../../../data/huobao_drama.db')

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true })

const sqlite = new Database(DB_PATH, { timeout: 30000 })
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('busy_timeout = 30000')

sqlite.exec(`
  CREATE TABLE IF NOT EXISTS dramas (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT,
    genre TEXT,
    style TEXT DEFAULT 'realistic',
    total_episodes INTEGER DEFAULT 1,
    total_duration INTEGER DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'draft',
    thumbnail TEXT,
    tags TEXT,
    metadata TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS episodes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER NOT NULL,
    episode_number INTEGER NOT NULL,
    title TEXT NOT NULL,
    content TEXT,
    script_content TEXT,
    description TEXT,
    duration INTEGER DEFAULT 0,
    status TEXT DEFAULT 'draft',
    video_url TEXT,
    thumbnail TEXT,
    image_config_id INTEGER,
    video_config_id INTEGER,
    audio_config_id INTEGER,
    target_duration INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    role TEXT,
    description TEXT,
    appearance TEXT,
    personality TEXT,
    voice_style TEXT,
    image_url TEXT,
    reference_images TEXT,
    seed_value TEXT,
    sort_order INTEGER,
    local_path TEXT,
    voice_sample_url TEXT,
    voice_provider TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS scenes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER NOT NULL,
    episode_id INTEGER,
    location TEXT NOT NULL,
    time TEXT NOT NULL,
    prompt TEXT NOT NULL,
    storyboard_count INTEGER DEFAULT 1,
    image_url TEXT,
    status TEXT DEFAULT 'pending',
    local_path TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS storyboards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    scene_id INTEGER,
    storyboard_number INTEGER NOT NULL,
    title TEXT,
    location TEXT,
    time TEXT,
    shot_type TEXT,
    angle TEXT,
    movement TEXT,
    action TEXT,
    result TEXT,
    atmosphere TEXT,
    image_prompt TEXT,
    video_prompt TEXT,
    negative_prompt TEXT,
    bgm_prompt TEXT,
    sound_effect TEXT,
    dialogue TEXT,
    description TEXT,
    duration INTEGER DEFAULT 0,
    composed_image TEXT,
    first_frame_image TEXT,
    last_frame_image TEXT,
    reference_images TEXT,
    video_url TEXT,
    tts_audio_url TEXT,
    subtitle_url TEXT,
    composed_video_url TEXT,
    status TEXT DEFAULT 'pending',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS episode_characters (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    character_id INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_episode_characters_episode_id
    ON episode_characters (episode_id);
  CREATE INDEX IF NOT EXISTS idx_episode_characters_character_id
    ON episode_characters (character_id);

  CREATE TABLE IF NOT EXISTS episode_scenes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    scene_id INTEGER NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_episode_scenes_episode_id
    ON episode_scenes (episode_id);
  CREATE INDEX IF NOT EXISTS idx_episode_scenes_scene_id
    ON episode_scenes (scene_id);

  CREATE TABLE IF NOT EXISTS storyboard_characters (
    storyboard_id INTEGER NOT NULL,
    character_id INTEGER NOT NULL,
    PRIMARY KEY (storyboard_id, character_id)
  );
  -- ★ msg-20261204-011 T2: dialogue_owner 列 (台词归属者标记) —— 存量库由下面的 ensureColumn 补
  CREATE INDEX IF NOT EXISTS idx_storyboard_characters_storyboard_id
    ON storyboard_characters (storyboard_id);
  CREATE INDEX IF NOT EXISTS idx_storyboard_characters_character_id
    ON storyboard_characters (character_id);

  -- Sprint 30 Task A (PM msg-20261029-132): 道具↔分镜 显式关联表 (对标 storyboard_characters)
  CREATE TABLE IF NOT EXISTS storyboard_props (
    storyboard_id INTEGER NOT NULL,
    prop_id INTEGER NOT NULL,
    PRIMARY KEY (storyboard_id, prop_id)
  );
  CREATE INDEX IF NOT EXISTS idx_storyboard_props_storyboard_id
    ON storyboard_props (storyboard_id);
  CREATE INDEX IF NOT EXISTS idx_storyboard_props_prop_id
    ON storyboard_props (prop_id);

  CREATE TABLE IF NOT EXISTS ai_service_configs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_type TEXT NOT NULL,
    provider TEXT,
    name TEXT NOT NULL,
    base_url TEXT NOT NULL,
    api_key TEXT NOT NULL,
    model TEXT,
    endpoint TEXT,
    query_endpoint TEXT,
    priority INTEGER DEFAULT 0,
    is_default INTEGER DEFAULT 0,
    is_active INTEGER DEFAULT 1,
    settings TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_service_providers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    display_name TEXT,
    service_type TEXT NOT NULL,
    provider TEXT NOT NULL,
    default_url TEXT,
    preset_models TEXT,
    description TEXT,
    is_active INTEGER DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS ai_voices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    voice_id TEXT NOT NULL UNIQUE,
    voice_name TEXT NOT NULL,
    description TEXT,
    language TEXT,
    provider TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS agent_configs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    agent_type TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT,
    model TEXT,
    system_prompt TEXT,
    temperature REAL,
    max_tokens INTEGER,
    max_iterations INTEGER,
    is_active INTEGER DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS image_generations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    storyboard_id INTEGER,
    drama_id INTEGER,
    scene_id INTEGER,
    character_id INTEGER,
    prop_id INTEGER,
    image_type TEXT,
    frame_type TEXT,
    provider TEXT,
    prompt TEXT,
    negative_prompt TEXT,
    model TEXT,
    size TEXT,
    quality TEXT,
    style TEXT,
    steps INTEGER,
    cfg_scale REAL,
    seed INTEGER,
    image_url TEXT,
    minio_url TEXT,
    local_path TEXT,
    status TEXT DEFAULT 'pending',
    task_id TEXT,
    error_msg TEXT,
    width INTEGER,
    height INTEGER,
    reference_images TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
  );

  CREATE TABLE IF NOT EXISTS video_generations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    storyboard_id INTEGER,
    drama_id INTEGER,
    provider TEXT,
    prompt TEXT,
    model TEXT,
    image_gen_id INTEGER,
    reference_mode TEXT,
    image_url TEXT,
    first_frame_url TEXT,
    last_frame_url TEXT,
    reference_image_urls TEXT,
    duration INTEGER,
    fps INTEGER,
    resolution TEXT,
    aspect_ratio TEXT,
    style TEXT,
    motion_level INTEGER,
    camera_motion TEXT,
    seed INTEGER,
    negative_prompt TEXT,
    video_url TEXT,
    minio_url TEXT,
    local_path TEXT,
    status TEXT DEFAULT 'pending',
    task_id TEXT,
    error_msg TEXT,
    width INTEGER,
    height INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS video_merges (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER,
    drama_id INTEGER,
    title TEXT,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    scenes TEXT,
    merged_url TEXT,
    duration INTEGER,
    task_id TEXT,
    error_msg TEXT,
    created_at TEXT NOT NULL,
    completed_at TEXT,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS props (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER NOT NULL,
    name TEXT NOT NULL,
    type TEXT,
    description TEXT,
    prompt TEXT,
    image_url TEXT,
    reference_images TEXT,
    local_path TEXT,
    -- 2026-09-10 关键道具扩展字段 (created_at/updated_at/deleted_at 后面)
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );

  -- 2026-09-10 关键道具关联表
  CREATE TABLE IF NOT EXISTS episode_props (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    prop_id INTEGER NOT NULL,
    appearance_weight TEXT DEFAULT 'minor',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS assets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    drama_id INTEGER,
    episode_id INTEGER,
    storyboard_id INTEGER,
    storyboard_num INTEGER,
    name TEXT,
    description TEXT,
    type TEXT,
    category TEXT,
    url TEXT,
    thumbnail_url TEXT,
    local_path TEXT,
    file_size INTEGER,
    mime_type TEXT,
    width INTEGER,
    height INTEGER,
    duration INTEGER,
    format TEXT,
    image_gen_id INTEGER,
    video_gen_id INTEGER,
    is_favorite INTEGER DEFAULT 0,
    view_count INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    deleted_at TEXT
  );

  CREATE TABLE IF NOT EXISTS cron_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_id TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    exit_code INTEGER,
    output TEXT,
    duration_ms INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_cron_runs_started_at ON cron_runs(started_at DESC);
  CREATE INDEX IF NOT EXISTS idx_cron_runs_name ON cron_runs(name);

  -- Sprint 10 PM msg-20261014-001: batch_video_schedules 表 (项目内 node-cron 调度视频生成)
  CREATE TABLE IF NOT EXISTS batch_video_schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    episode_id INTEGER NOT NULL,
    scheduled_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    video_config_id INTEGER,
    shot_ids TEXT NOT NULL,
    shot_count INTEGER NOT NULL DEFAULT 0,
    success_count INTEGER NOT NULL DEFAULT 0,
    failed_count INTEGER NOT NULL DEFAULT 0,
    last_error TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    last_run_at TEXT,
    cron_job_id TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_batch_video_schedules_episode_id ON batch_video_schedules(episode_id);
  CREATE INDEX IF NOT EXISTS idx_batch_video_schedules_status ON batch_video_schedules(status);
  -- Sprint 58 (PM msg-20261124-226): 全局默认模型 (image / video 各一条)
  -- value = 复合字符串 "configId:modelName" (换模型时要连配置一起换)
  CREATE TABLE IF NOT EXISTS global_default_models (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    service_type TEXT NOT NULL,
    value TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_global_default_models_service_type ON global_default_models(service_type);

  -- ★ Sprint 57 T2-A (PM msg-20261123-226): cron 调度档位表 (应跑 N 的来源)
  --   slots = 逗号分隔的 HHMM (与 cron-guard.sh 同源格式, 例 '2200,2300,0000,0100')
  --   ★ 时区一律 Asia/Shanghai (跨天档位 22:45/00:45 按 UTC 会算错一天)
  -- ★ msg-20261208-038: prompt 覆盖层 (角色 / 道具 / 场景 三类)
  --   ★ 独立表 ⇒ 不动 characters / props / scenes 的任何现有列; 存量行零影响。
  --   ★ 唯一索引 (asset_type, asset_id) ⇒ 一个资产只有一条覆盖层 (三类 id 各自独立)。
  CREATE TABLE IF NOT EXISTS prompt_overrides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    asset_type TEXT NOT NULL,
    asset_id INTEGER NOT NULL,
    drama_id INTEGER,
    subject_override TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_prompt_overrides_asset
    ON prompt_overrides (asset_type, asset_id);

  CREATE TABLE IF NOT EXISTS cron_schedules (
    task_name TEXT PRIMARY KEY,
    slots TEXT NOT NULL,
    timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai',
    enabled INTEGER NOT NULL DEFAULT 1
  );
  -- 初始 4 行 (PM 逐项校验过); ★ INSERT OR IGNORE = 幂等, 且【不会覆盖用户改过的 slots】
  INSERT OR IGNORE INTO cron_schedules (task_name, slots, timezone, enabled) VALUES
    ('dailylearn', '2200,2300,0000,0100,0200,0300,0400,0500,0600', 'Asia/Shanghai', 1),
    ('minimaxlearn', '2230,2330,0030,0130,0230,0330,0430,0530,0630', 'Asia/Shanghai', 1),
    ('videounderstand', '2245,2345,0045,0145,0245,0345,0445,0545', 'Asia/Shanghai', 1),
    ('face-archive', '2315,2355,0035,0115,0155,0235,0315,0355', 'Asia/Shanghai', 1);
`)

function ensureColumn(table: string, column: string, definition: string) {
  const tableExists = sqlite.prepare(
    `SELECT 1 as ok FROM sqlite_master WHERE type='table' AND name=? LIMIT 1`,
  ).get(table) as { ok: number } | undefined
  if (!tableExists) return
  const columns = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  if (!columns.some(col => col.name === column)) {
    sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  }
}

// ★ Sprint 57 T2-A (PM msg-20261123-226): cron_runs 加 source (区分定时跑/手动跑) + slot (命中的档位)
//   老记录不动 (source 默认 unknown -> 不计入"实跑", 宁可显示漏跑也不虚报全绿)
ensureColumn('cron_runs', 'source', "TEXT NOT NULL DEFAULT 'unknown'")
ensureColumn('cron_runs', 'slot', 'TEXT')
// ★ 单 msg-20261201-007 T2: cron_runs 加 degraded (本次跑是否残缺)
//   ★ 存量行保持 NULL (不回填、不改任何存量数据) —— 加列走 ensureColumn 幂等机制
ensureColumn('cron_runs', 'degraded', 'INTEGER')
// ★ 单 msg-20261201-010: video_merges 加两列 (勾选分镜)
//   存量行的这两列保持 NULL (不改任何存量数据) —— 加列走 ensureColumn 幂等机制
ensureColumn('video_merges', 'storyboard_ids', 'TEXT')
// ★ msg-20261210-042: characters.face_image_url —— 面部三视图地址 (可空)。
//   ★ 走项目既有 ensureColumn 幂等机制 (存量库启动时自动补列, 可重复执行不报错)。
//   ★ 存量行保持 NULL (不回填、不改任何存量数据) ⇒ 既有角色的 image_url 零改动。
//   ★ 回滚方式: ALTER TABLE characters DROP COLUMN face_image_url; (SQLite 3.35+ 支持 DROP COLUMN)
//     —— 回滚只删这一列, 不影响 image_url / reference_images / 任何其它数据。
ensureColumn('characters', 'face_image_url', 'TEXT')
ensureColumn('video_merges', 'skipped_storyboards', 'TEXT')
ensureColumn('episodes', 'image_config_id', 'INTEGER')
// ★ msg-20260729-026: 本集锁定的音频模型（episodes.audio_model）—— 存量行保持 NULL（不改存量数据）
ensureColumn('episodes', 'audio_model', 'TEXT')
ensureColumn('episodes', 'video_config_id', 'INTEGER')
ensureColumn('episodes', 'audio_config_id', 'INTEGER')
ensureColumn('episodes', 'target_duration', 'INTEGER')
// Sprint 6 PM msg-20260930-001 Task A — episodes.text_config_id (分镜拆解模型持久化)
ensureColumn('episodes', 'text_config_id', 'INTEGER')
// ★ msg-20261216-001 (piweb 修改): episodes.text_model —— 分镜拆解选中的具体模型名
//   只存 configId 时, 多模型配置 (如百炼 qwen3.8-flash / qwen3.6-flash) 会退化成 models[0],
//   用户在下拉里选的模型静默丢失。走既有 ensureColumn 幂等机制; 存量行保持 NULL (= 用 models[0], 零回归)。
ensureColumn('episodes', 'text_model', 'TEXT')
// Sprint 19 (PM msg-20261025-082) Task C — episodes.prompt_template (分镜拆解 prompt 模板)
//   TEXT NOT NULL DEFAULT 'general' —— SQLite 的 ALTER TABLE ADD COLUMN 带 NOT NULL 时必须有
//   DEFAULT, 已有行会被 DEFAULT 填上, 不会失败 (PM 工单要求 dev 实测确认, 已在 win host 验证)。
ensureColumn('episodes', 'prompt_template', "TEXT NOT NULL DEFAULT 'minimax-h3'")

// 2026-11-19 Sprint 55 / 193 A (用户拍板): episodes 加 script_updated_at 列
//   剧本最后一次保存时间 → 前端用它跟【分镜创建时间】比, 判断"剧本改过但分镜还是旧的"。
ensureColumn('episodes', 'script_updated_at', 'TEXT')
ensureColumn('storyboards', 'negative_prompt', 'TEXT')
// ★ msg-20261208-033 (AC5): storyboards 加 off_screen_speakers (本镜的画外音角色, JSON 数组字符串)
//   —— 走既有 ensureColumn 幂等机制; 存量行保持 NULL (不批量回填, AC7)。
ensureColumn('storyboards', 'off_screen_speakers', 'TEXT')

// ★ msg-20261208-035 (AC8): storyboards 加两列 —— 本镜的【内容来源】
//   source_shot (INTEGER) = 来源剧本镜号 (剧本「第N镜」的 N)
//   shot_origin (TEXT)    = 'script' (剧本原有镜) | 'derived' (从别镜拆细出来的多余分镜)
//   —— 走既有 ensureColumn 幂等机制; 存量行保持 NULL (不批量回填, AC7 零回归)。
ensureColumn('storyboards', 'source_shot', 'INTEGER')
ensureColumn('storyboards', 'shot_origin', 'TEXT')

// ★ msg-20261224-007 (AC4): dramas 加三列 —— 角色美学 v2 (新档位 / 中文原文 / 存时译文)
//   · character_aesthetic_v2   新档位 slug (有值 ⇒ 优先于旧列 character_aesthetic)
//   · character_aesthetic_note 中文原文 (剧级微调)
//   · character_aesthetic_note_en 存时翻好的译文 (头部带原文指纹 ⇒ 原文改了旧译文自动失效)
//   —— 走既有 ensureColumn 幂等机制 (启动期自动补列); 存量行保持 NULL 不回填 (零回归)。
ensureColumn('dramas', 'character_aesthetic_v2', 'TEXT')
// ★ msg-20261225-019 (AC3): 角色级【异化观感】override 列 (slug; null = 无)
//   —— 走既有 ensureColumn 幂等机制 (启动期自动补列); 存量行保持 NULL 不回填 (零回归)。
ensureColumn('characters', 'aesthetic_override', 'TEXT')
// ★ msg-20261225-015 (B1): 角色美学 v2 的第二段 —— 修饰档 slug（null = 无修饰 ⇒ 存量行零回归）
ensureColumn('dramas', 'character_aesthetic_modifier', 'TEXT')
ensureColumn('dramas', 'character_aesthetic_note', 'TEXT')
ensureColumn('dramas', 'character_aesthetic_note_en', 'TEXT')

// P0 Scene Intention: derived from scene_intention agent
ensureColumn('storyboards', 'scene_intention', 'TEXT')

// P1 Take Triage: quality evaluation + retake bookkeeping
ensureColumn('storyboards', 'eval_score_prompt', 'REAL')
ensureColumn('storyboards', 'eval_score_visual', 'REAL')
ensureColumn('storyboards', 'eval_score_motion', 'REAL')
ensureColumn('storyboards', 'eval_score_continuity', 'REAL')
// P2 TTS 多角色分段(2026-08-24):JSON 数组存每段 speaker/text/voice/path
ensureColumn('storyboards', 'tts_segments', 'TEXT')
// ★ Sprint 47 单 189 (PM msg-20261115-189): 本镜剧情目的 (情绪推断最高优先级的数据源)
ensureColumn('storyboards', 'dramatic_function', 'TEXT')
ensureColumn('storyboards', 'eval_notes', 'TEXT')
ensureColumn('storyboards', 'evaluated_at', 'TEXT')
ensureColumn('storyboards', 'retake_count', 'INTEGER DEFAULT 0')
ensureColumn('storyboards', 'retake_variable', 'TEXT')

// 2026-09-10 关键道具元数据迁移
ensureColumn('props', 'owner_character_id', 'INTEGER')
ensureColumn('props', 'narrative_role', 'TEXT')
ensureColumn('props', 'first_storyboard_number', 'INTEGER')
ensureColumn('props', 'appearance_count', "INTEGER DEFAULT 1")

// P2 Event Density Firewall: density classification + detected events list
ensureColumn('storyboards', 'event_density', "TEXT DEFAULT 'low'")
// ★ [piweb] msg-20261222-007（单2）: 三时点口径的【起势态】（本镜动作开始前）。老数据 NULL ⇒ 首帧回退 description（零回归）。
ensureColumn('storyboards', 'start_state', 'TEXT')
ensureColumn('storyboards', 'event_list', 'TEXT')

// P2 IP-safe 改写: original prompt + flag + rewrite notes
ensureColumn('storyboards', 'prompt_original', 'TEXT')
ensureColumn('storyboards', 'safety_flagged', "INTEGER DEFAULT 0")
ensureColumn('storyboards', 'safety_notes', 'TEXT')

// P1 状态门控: vision LLM description of the actual final frame
// 视频生成负面提示词: storyboards/image_generations 都有,video_generations 漏了 (2026-08-27)
// 修复后 agnes-video adapter 的 negative_prompt 才不会在重生成/重试时丢失
ensureColumn('video_generations', 'negative_prompt', 'TEXT')
// 自由创作来源标记: 'storyboard' = 正式分镜流 (默认), 'free' = 自由创作 tab 生成
// 列表接口可按 ?source= 过滤
ensureColumn('video_generations', 'source', "TEXT DEFAULT 'storyboard'")

// 2026-10-19 Sprint 14 (PM msg-20261019-074): video_generations.fallback_reason 降级留痕
//   背景: video_generations.model 存的是「用户选的」model, 不是实际跑的 workflowId,
//     所以 adapter 换了 workflow 之后前端完全看不出来 (「选了 zm_u08 但没口型同步」查不出根因)。
//   存 adapter 回填的原因码, 已知值:
//     no_audio_fallback       = 音频工作流缺配音 -> 自动退普通 Ref2V (正常兜底, 前端不提示)
//     mode_mismatch_ref2v     = (历史值) 模式不匹配 -> 改跑 Ref2V。
//                              ★ Sprint 36 (PM msg-20261106-156) 起【不再写入】:
//                                D1 其实是「工作流没换」, 弹 tag 会让用户以为模型被换掉了。
//                                现在只有【工作流真的换了】才写 fallback_reason。
//     mode_mismatch_no_images = 模式不匹配且无图可参考 -> 只能 T2V (前端提示)
//   没降级时为 NULL, 老数据 NULL 兼容 (前端 null 时不渲染 tag)。
//   启动 ensureColumn 自动加列, 无需手动 docker exec / 手动跑 SQL。
ensureColumn('video_generations', 'fallback_reason', 'TEXT')

// 2026-11-17 Sprint 52 (PM msg-20261117-207): video_generations 加 include_character_refs 列
//   是否注入【角色形象图】(只对 minimax_h3_803 生效)。1/默认 = 开; 0 = 关。
//   ★ 视频生成是异步的 (前端提交 → 建 record → 排队 → adapter 执行) → 开关必须落库, 否则排队期间就丢了。
ensureColumn('video_generations', 'include_character_refs', 'INTEGER DEFAULT 1')

// 2026-09-24 split appearance: 拆 characters.appearance 为永久外貌 (PERMANENT) + 剧情态变化 (PLOT_STATE)
// PM msg-20260924-002 — 解决角色立绘 plot 态污染 (dramaId=7 characterId=21 案例)
// 2026-10-10 V2 治本 (PM msg-20261010-001): 见上方注释, plot_state 从 character 移到 storyboard, characters.appearance_plot_state 列被 manual migration DROP
// 2026-10-10 V2 治本 (PM msg-20261010-001) — plot_state 归属从 character 移到 storyboard, character 不再存 plot_state
//   characters.appearance_plot_state 列被 manual migration DROP, ensureColumn 这一行去掉 (no-op 也不能留, 会跟 manual DROP 冲突)
//   characters.appearance_permanent 列保留 (Sprint 1 已加)
ensureColumn('characters', 'appearance_permanent', 'TEXT')

// 2026-10-10 V3 character 治本扩面 (QA msg-20261010-006 ISSUE-023): 加 2 列存结构化 JSON
//   permanent_traits: 5 维 enum 结构化 JSON (LLM 输出 array of {category, value} 强约束)
//   permanent_outfit: 服装/装饰自由 string 数组 JSON (限 max 50 字/项, max 10 项)
// 老 character NULL 兼容 (新链路只对新建 drama 11+ 生效, 老 data 读时 fallback appearancePermanent text)
ensureColumn('characters', 'permanent_traits', 'TEXT')
ensureColumn('characters', 'permanent_outfit', 'TEXT')

// ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数 (音量/音高/语速/声音修饰) JSON 列
ensureColumn('characters', 'voice_params', 'TEXT')

// ★ msg-20261208-029: characters 加 is_non_human (非人角色标记, 用户手动勾选) ——
//   存量行默认 0 (= 按现状注入角色美学), 本单【不批量回填】任何既有角色行。
ensureColumn('characters', 'is_non_human', 'INTEGER DEFAULT 0')

// ★ msg-20261208-031: characters 加 aliases (角色别名, JSON 数组字符串) ——
//   存量行默认 NULL (= 未填别名 ⇒ 配音匹配行为与改动前逐字一致), 本单【不批量回填】任何既有角色行。
//   ★ 与 029 的 is_non_human 列互不冲突 (两列不同名, 各自加列, 先做哪个都能跑通)。
ensureColumn('characters', 'aliases', 'TEXT')

// 2026-10-10 V2 治本 (PM msg-20261010-001) — storyboards 加 shot 瞬时剧情态两列
//   image_prompt_plot_state / video_prompt_plot_state 由 planner agent LLM 在 shot JSON 中填,
//   拼接 imagePrompt / videoPrompt 时按 permanent + plot_state 两段拼装, 物理隔离防 plot_state 污染 character.appearance_permanent
ensureColumn('storyboards', 'image_prompt_plot_state', 'TEXT')
// ★ Sprint 29 Task B (PM msg-20261028-129): 中文版视频提示词列 (加列时已有行填 NULL = 没中文版)
ensureColumn('storyboards', 'video_prompt_zh', 'TEXT')
ensureColumn('storyboards', 'video_prompt_plot_state', 'TEXT')
// ★ Sprint 33 T3 (PM msg-20261103-140): 过渡镜标记两列
//   老数据 is_transition 默认 0 (= 不是过渡镜) / transition_kind 为 NULL → 行为与改动前一致
ensureColumn('storyboards', 'is_transition', 'INTEGER')
ensureColumn('storyboards', 'transition_kind', 'TEXT')

// 2026-10-10 V3 治本 (PM msg-20261010-002) — storyboards 加 image_prompt_permanent 列
//   存结构化 5 维 enum JSON (character_traits / scene_aesthetic / shot_type_ref / angle / movement),
//   5 维 enum 强约束防 plot_state 关键词混入 V2 imagePrompt 拼接段, 跨剧情通用不需关键词白名单
//   老 shot NULL 兼容 (不 UPDATE 老数据, PM 拍板"不做 UPDATE")
ensureColumn('storyboards', 'image_prompt_permanent', 'TEXT')

// 2026-10-15 Sprint 10 v2 Task B (PM msg-20261014-002): batch_video_schedules 加 per_shot_status 列
//   存 triggerPlan 逐 shot 执行结果 JSON 数组: [{shot_id, status (completed/failed), video_generation_id?, error?}]
//   老 plan NULL 兼容 (NULL 时前端 planView 不展开 per-shot 行, 跟没有数据兼容).
//   启动 ensureColumn 自动加列, 无需手动 docker exec.
ensureColumn('batch_video_schedules', 'per_shot_status', 'TEXT')

// 2026-11-16 Sprint 49 (PM msg-20261116-200): batch_video_schedules 加 video_model 列
//   计划级指定【具体工作流】(如 minimax_h3_803)。NULL = 用该视频配置的默认工作流 (存量计划不变)。
ensureColumn('batch_video_schedules', 'video_model', 'TEXT')

// 2026-11-30 msg-20261130-006 T1: batch_video_schedules 加 resolution 列
//   计划级指定【分辨率档位】(纯档位, 如 '768p')。NULL = 用该工作流的默认档位 (存量计划行为逐字不变)。
//   ★ 本单只允许给 batch_video_schedules 加列 —— 存量数据一行不动 (老行该列为 NULL)。
ensureColumn('batch_video_schedules', 'resolution', 'TEXT')

// 2026-10-16 Sprint 045 QA msg-20261016-068: video_generations.drama_id 历史 null 行回填
//   背景: 158 条 video_generations 里 80 条 (50.6%) drama_id=null, 无法追溯所属剧集。
//     根因是调用方传 undefined (batch-video-scheduler.ts 显式 undefined + routes/videos.ts
//     只用 body.drama_id), 已在新代码里用 utils/drama-lookup.ts 修掉 (只影响新数据)。
//   这里做一次性回填: storyboard_id → storyboards.episode_id → episodes.drama_id 两跳。
//   ⚠️ 自由创作 (source='free') 的记录 storyboard_id 也是 null, 无法反填 —— 这是正确的,
//      自由创作脱离剧集本来就没有 drama 归属 (QA 实测 3 条, 保持 null 不强行造数据)。
//   ⚠️ 不加 NOT NULL 约束: 自由创作天然无 drama_id, 加约束会打死该功能 (见 Bug-C 修正版)。
//   ⚠️ 用 SQL 注释 (--), SQLite 不认 JS 风格 // (sprint 10 task B 翻车教训)。
try {
  const backfillResult = sqlite.prepare(`
    UPDATE video_generations
       SET drama_id = (
             SELECT e.drama_id
               FROM storyboards s
               JOIN episodes e ON e.id = s.episode_id
              WHERE s.id = video_generations.storyboard_id
           )
     WHERE drama_id IS NULL
       AND storyboard_id IS NOT NULL
       AND source != 'free'
       AND EXISTS (
             SELECT 1
               FROM storyboards s
               JOIN episodes e ON e.id = s.episode_id
              WHERE s.id = video_generations.storyboard_id
                AND e.drama_id IS NOT NULL
           )
  `).run()
  if (backfillResult.changes > 0) {
    console.log(`[DB] video_generations.drama_id backfilled: ${backfillResult.changes} rows`)
  }
} catch (err: any) {
  // 回填失败不阻断启动 (表结构可能还没建 / 数据异常), 只记 warn
  console.warn(`[DB] video_generations.drama_id backfill skipped: ${err?.message || err}`)
}

// 2026-09-28 增量: cron_runs 加 outputs 字段 (wrapper 从脚本 log 提 ✓ 路径)
// 后端启动时 ALTER TABLE 自动加, 已有数据 outputs=NULL
ensureColumn('cron_runs', 'outputs', 'TEXT')
// 2026-10-09 增量: cron_runs 加 output_full 字段 (Mac 完整 log 末尾 ~50KB)
// 不影响原 output 截断字段 (后端启动 ALTER TABLE, 已有数据 output_full=NULL)
ensureColumn('cron_runs', 'output_full', 'TEXT')

// 2026-10-10 V4 架构 (PM msg-20261010-003) — episodes 加 planning_data 列
//   存 3 步 endpoint 中间态 JSON (step1 plan + step2 details),
//   失败可从中间态恢复, 不需要重跑 LLM. 老 episode NULL 兼容 (老 endpoint 走 V3 拼接逻辑, 0 兼容成本).
ensureColumn('episodes', 'planning_data', 'TEXT')
// ★ Sprint 26 Task B (PM msg-20261027-121): 剧集软删标记列 (加列时已有行填 NULL = 未删除)
ensureColumn('episodes', 'deleted_at', 'TEXT')

// ★ msg-20261204-011 T2 (spec §7b): storyboard_characters 加 dialogue_owner 列 (台词归属者标记)
//   ★ 只增不改: 存量 532 镜的关联行这一列一律 NULL (= 未标记), 行内容与语义都不变 → 可回滚。
ensureColumn('storyboard_characters', 'dialogue_owner', 'INTEGER')
export const db = drizzle(sqlite, { schema })
export { schema }
export type DB = typeof db
