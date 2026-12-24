# 角色美学 token 的注入链路（生成期）· 项目 spec

> 生效单：PM 单 `msg-20261224-006`（2026-12-24 用户拍板：V1 先做 A0 —— 只修「token 有没有真的进 prompt」+ 静默变可见）
> 实现：`backend/src/utils/character-aesthetic-gate.ts`（闸门，纯函数）
> ＋ `backend/src/utils/character-aesthetic-prompt-injection.ts`（注入策略，纯函数）
> ＋ `backend/src/utils/shot-aesthetic-characters.ts`（事实源查询，只读）
> 相关：[[character-aesthetic-nonhuman]]（非人角色豁免，msg-20261208-029）

## 一句话

角色美学（`dramas.character_aesthetic` = 东亚脸 / 欧美脸 / 中性）是一段**正向提示词 token**
（`East Asian facial features, soft jawline, ...`）。它必须在**真正发给 provider 的那一份提示词**里，
否则用户设了档位也看不到效果。

## ★ 关键口径：生成期注入，**不掺进落库的 prompt**

| 口径 | 说明 |
|---|---|
| **落库的 `storyboards.image_prompt` / `video_prompt` 不含档位 token** | 拆解侧（planner / agent）一个字都不动 ⇒ 换档位后**不用重拆**，直接重生成即可生效，不制造"烘焙缓存" |
| **评估有没有生效，只看 `image_generations.prompt` / `video_generations.prompt`** | 那才是发给 provider 的那份；落库的 prompt 里查不到 token 是**正常的**，不代表没生效 |
| **注入点 = 生成期** | 生图侧在 `routes/images.ts`；生视频侧在 `services/video-generation.ts`（请求发出前的那一份） |

## 注入点在哪（三条链路）

| 链路 | 注入点 | 形态 |
|---|---|---|
| 角色立绘 | `routes/characters.ts`（模板层拼 prompt） | 老口径，msg-20260923-002 起就有 |
| 镜头图（首/尾帧） | `routes/images.ts` → `injectAestheticIntoShotPrompt()`（进『X外貌:』块）+ `ensureAestheticTokensInShotPrompt()`（尾部兜底） | 兜底跑在**两道 LLM 工序（改写 + 翻译）之后** ⇒ 送到 provider 的那份一定带 token |
| 生视频 | `services/video-generation.ts` → `injectAestheticIntoVideoPrompt()` | 落在**所有 prompt 改写之后**、画风 token 前置之前 ⇒ 这一份就是真正发出去的那份 |

### 生视频侧的三级策略（命中即止）

1. **老格式**（general 模板的『角色外观 —— 王生(外貌:…)』）⇒ 逐角色精确注进**真人角色**的外貌块
2. **新格式**（H3 的 `subject_definitions` 段）⇒ 整段末尾补一句
   （角色 → `<Subject N>` 的映射**不可靠** —— 编号是 LLM 自己写的，不能按角色名反推 ⇒ 不做逐角色定位）
3. **兜底** ⇒ 尾部补一句 `, character appearance: <token>`（与生图侧 ensure 同口径）

闸门与生图侧**同源**（`decideShotAesthetic`）：无人镜 / 全非人角色 ⇒ **一个字节都不改**（029 口径）。

## ★ 可观测：命中 / 未命中都能查

| 事件名 | 级别 | 触发 | 字段 |
|---|---|---|---|
| `character-aesthetic-injected` | INFO | 命中（结构化注入） | drama / storyboard / frame_type / aesthetic / injectedCharacters |
| `character-aesthetic-token-appended` | INFO | 命中（尾部兜底） | 同上 |
| `character-aesthetic-not-injected` | **WARN** | 本镜有角色、但提示词里**没有『X外貌:』块** ⇒ 结构化注入没注进去 | drama / storyboard / frame_type / **characters** / reason |
| `character-aesthetic-skipped` | INFO | 本来就不该注（无人镜 / 全非人角色） | 同上 |
| `character-aesthetic-characters-by-name` | INFO | 关联表缺行 ⇒ 按提示词里的『X外貌:』块反查角色 | drama / storyboard / characters |

★ 查「档位到底有没有生效」时：**先看 `image_generations.prompt` / `video_generations.prompt` 有没有 token**，
再看 flow-log 里有没有 `character-aesthetic-not-injected`（有 ⇒ 抽帧 prompt 的角色外貌段格式变了）。

## 死文件

`backend/src/utils/shot-aesthetic-injection.ts`（024 组 D③ 遗留）**已于 msg-20261224-006 删除** ——
它除断言外没有任何业务调用方。断言台里改测**活模块** `character-aesthetic-gate.ts`；
`assert-character-aesthetic-token-injection-20261224-006.ts` 守护「`backend/src` 下不得再引用它」。

## 还没覆盖的（留给下一单）

- **角色立绘**那条链路（`routes/characters.ts`）只有模板层注入，**没有**尾部兜底 ⇒ 两道 LLM 工序可能把 token 洗掉。
  本单没动它（不在 scope）⇒ 立绘的 token 命中率另有折损。
