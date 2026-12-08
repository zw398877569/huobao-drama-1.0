-- ★ msg-20261208-033 (AC5) —— storyboards 加「本镜画外音角色」列
--
-- 【为什么】剧本里写的是「王生（画外）：她的鞋，怎么不沾灰？」, 但这个标记在下游
--   (说话人归一 / 括号噪声清理) 会被剥掉 ⇒ 拆解层读不出「这一镜他是画外音」,
--   于是画外音角色被当成出镜角色 (进了 permanent 外貌块 + storyboard_characters +
--   生图 prompt ⇒ 首尾帧两人同框)。
--   本列存该镜的画外音角色名 (JSON 数组字符串), 供拆解层 / 生图侧 / 视频侧共用同一口径。
--
-- 【幂等】可重复执行 (先查列是否存在再加)。
-- 【存量】既有行保持 NULL ⇒ 存量镜行为逐字不变 (不批量回填)。
--
-- 用法 (在库所在机器上跑):
--   sqlite3 /app/data/huobao_drama.db < manual-2026-12-08-storyboard-off-screen-speakers.sql
--   (或 docker exec huobao-drama-1.0 sh -c "sqlite3 /app/data/huobao_drama.db 'ALTER TABLE storyboards ADD COLUMN off_screen_speakers TEXT'")

ALTER TABLE storyboards ADD COLUMN off_screen_speakers TEXT;
