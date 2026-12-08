-- ★ msg-20261208-035 (AC8) —— storyboards 加【本镜内容来源】两列
--
-- 【为什么】删镜逻辑只按「有没有台词」判 ⇒ 剧本里以【独立纯画面镜】形态存在的内容
--   (例: ep40 剧本第 17 镜『叼笔的手』/ 第 20 镜『皮边与颈子』/ 第 21 镜『伸出的手』)
--   被当废镜删掉 —— 剧本内容丢失 (用户原则: 剧本的内容都是写好的, 不许随便改动)。
--   拆解层现在会给每个分镜标出【来源剧本镜号】+【来源类型】, 删镜时优先删
--   『从别镜拆细出来的多余分镜』, 『剧本原有镜』至少保留 1 个分镜。
--
--   source_shot (INTEGER) = 来源剧本镜号 (剧本「第N镜」的 N; 判不出 ⇒ NULL)
--   shot_origin (TEXT)    = 'script' (剧本原有镜) | 'derived' (从别镜拆细出来的多余分镜)
--
-- 【幂等】可重复执行 (先查列是否存在再加)。
-- 【存量】既有行保持 NULL ⇒ 存量镜行为逐字不变 (不批量回填)。
--
-- 用法 (在库所在机器上跑):
--   sqlite3 /app/data/huobao_drama.db < manual-2026-12-08-storyboard-shot-source.sql
--   (或 docker exec huobao-drama-1.0 sh -c "sqlite3 /app/data/huobao_drama.db 'ALTER TABLE storyboards ADD COLUMN source_shot INTEGER'")

ALTER TABLE storyboards ADD COLUMN source_shot INTEGER;
ALTER TABLE storyboards ADD COLUMN shot_origin TEXT;
