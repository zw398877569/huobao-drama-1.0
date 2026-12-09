-- Migration: 2026-12-09 — msg-20261208-038 生图 prompt 覆盖层 (角色 / 道具 / 场景)
--
-- 背景: 剧集制作页的角色形象图 / 道具图 / 场景图, 页面上看不到实际送进模型的 prompt, 也没法调整。
--   用户拍板: ① 存储 = 新增独立的 prompt 覆盖层 (不改现有 prompt 列)
--             ② 只编辑【主体描述段】, 画风 token 与固定尾巴只读灰显
--             ③ 保存只落库, 不自动生图 (生成扣费由用户自己点『重新生成』触发)
--
-- ★ 后端启动时 backend/src/db/index.ts 也会 CREATE TABLE IF NOT EXISTS prompt_overrides —— 本脚本是
--   同一条 SQL 的可重复执行版本 (手动迁移存档), 两者都幂等, 重复跑不报错。
--
-- 回滚:
--   DROP INDEX IF EXISTS idx_prompt_overrides_asset;
--   DROP TABLE IF EXISTS prompt_overrides;
--
-- ★ 存量数据零影响: 新表 ⇒ 不动 characters / props / scenes 的任何一行、任何一列。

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
