# 角色美学注入豁免（非人角色）· 项目 spec

> 生效单：PM 单 `msg-20261208-029`（2026-12-08 用户拍板：角色表新增「非人」标记，用户手动勾选）
> 闸门实现：`backend/src/utils/character-aesthetic-gate.ts`（纯函数，零 DB / 零网络 / 零 LLM）

## 一句话

角色美学（`dramas.character_aesthetic` = 东亚脸 / 欧美脸）往**角色立绘**和**镜头图首/尾帧**注入一段正向 token。
用户可以把某个角色标记为**非人**，标记后该角色的立绘与镜头图**不再注入**这段 token。

## 为什么要豁免

剧集 32《聊斋-画皮》角色「画皮女」（`characters.id=88`）自己的设定是
『翠色鬼面，皮肤如浸水青布，满口锯齿』，但注入的
`East Asian facial features / soft jawline / smooth skin texture / almond-shaped eyes`
与之直接冲突 ⇒ 立绘被掰成美颜脸（硬证据：生产库 `image_generations.id=855` 的 prompt 全文）。

镜头图侧还有一个更硬的问题：该镜**没有角色**时，024 组 D③ 的兜底会**追加一段独立的「角色外貌：」描述块** ⇒
没人出现的镜头也被塞进人脸描述（硬证据：`storyboards.id=1299`，画面明写『画面中没有人物』）。

## 三条口径

| # | 口径 | 实现 |
|---|---|---|
| 1 | **立绘**：角色被标记非人 ⇒ 不注入 | `decidePortraitAesthetic(tokens, isNonHuman)` |
| 2 | **镜头图**：只有**该镜确实含该角色**才注入；不含 ⇒ 不注入，也不追加独立块 | `injectAestheticIntoShotPrompt()` / `ensureAestheticTokensInShotPrompt()` |
| 3 | **默认关闭**：没标记的角色行为与改动前逐字一致（老数据零变化） | `characters.is_non_human` 默认 `0` |

## 标记方式（用户可控）

- 字段：`characters.is_non_human`（INTEGER，0/1；`NULL`/`0` = 未标记 = 按现状注入）。
- UI：两处都有显式开关，**默认不勾选**：
  - 剧集制作页 →「角色形象」页签 → 每个角色卡片上的「非人角色」勾选框（立即保存）；
  - 角色编辑页 `/characters/[id]` →「角色类型」卡片里的「非人角色」勾选框（立即保存）。
- API：`PUT /api/v1/characters/:id` 接受 `is_non_human`（也接受 `isNonHuman`）。
- ★ **不靠关键词猜测、不靠 LLM 推断** —— 只认用户手动勾选这一条来源。
- ★ 存量角色行一律保持 `0`（不回填），老数据零变化。

## 镜头图的判定顺序

1. 取该镜**确实出现**的角色（`storyboard_characters` 关联表 → `characters`）。
2. 角色美学 token 为空（中性 / 未知）⇒ 不注入（与改动前一致）。
3. 该镜**没有任何角色** ⇒ 不注入、**不追加独立块**（AC3）。
4. 该镜角色**全部标记为非人** ⇒ 不注入、不追加独立块。
5. 混合镜 ⇒ 只给**未标记**的角色外貌块注入；被标记的角色那块一个字节都不动。
6. 块的主人（角色名）认不出来、而本镜**有**非人角色 ⇒ 保守跳过（不冒险给非人角色注入）。

## 影响面 / 不动的东西

- 注入点：`backend/src/routes/characters.ts`（立绘 single + batch）、
  `backend/src/routes/images.ts`（镜头图首/尾帧）、
  `backend/src/agents/tools/storyboard-tools.ts`（**拆解期镜头图** imagePrompt 的角色永久外貌块）。
- ★ **视频链路（2026-12-20 起不再“不动”）**：`charRoles`（videoPrompt 拼接）现在**也**走非人豁免（msg-20261220-001 修的就是这条不对称：原先只有 image 侧豁免 ⇒ 非人角色在视频提示词里照样被注入人骨相 token） ⇒ 两条链路都调 `backend/src/utils/character-aesthetic-gate.ts` 的 `decideCharacterAestheticTokens()`（内部委托既有的 `decidePortraitAesthetic()` ⇒ 豁免语义全项目只此一处） ★ 两处的 **escape 行为仍然不同**（image 侧不 escape / video 侧 `escapeXml`）—— 刻意不统一（统一会改既有落库文本）。
- 不动：19 个画风预设与其安全尾、024 组 B「按画风重刷提示词」、组 D② 拆解期写实词清理、
  027 负面词通道、028 年龄锚点拆分、配音链路、角色原文与库里任何其它字段。
- 不自动重生成任何存量角色图 / 镜头图（重生成要扣费，由用户自己决定）。

## schema 变更与 migration

- 加列：`characters.is_non_human INTEGER DEFAULT 0`。
- 自动补列：`backend/src/db/index.ts` 的
  `ensureColumn('characters', 'is_non_human', 'INTEGER DEFAULT 0')`（启动时幂等执行）。
- 显式脚本 + 回滚说明：`backend/src/db/migrations/manual-2026-12-08-character-is-non-human.sql`。
- 回滚 = `ALTER TABLE characters DROP COLUMN is_non_human`（该列只是开关，丢弃无信息损失）。

## 离线验证

```bash
cd backend && npx tsx ../scripts/assert/assert-character-aesthetic-nonhuman-029.ts
```

断言零 HTTP、零 DB、零生图请求，覆盖：立绘豁免 / 无人镜不注入 / 混合镜只给真人注入 /
真人零回归 / 默认关闭 / schema + 接线静态核对 / 端点数不变 / 024 旧模块未被改动。
