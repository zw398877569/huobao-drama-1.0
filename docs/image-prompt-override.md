# 生图 prompt 覆盖层（角色 / 道具 / 场景）— msg-20261208-038

> 用户拍板（2026-12-09）：① 存储 = 新增独立的 prompt 覆盖层（不改现有 prompt 列）
> ② 只编辑【主体描述段】，画风 token 与固定尾巴只读灰显 ③ 保存只落库，**不**自动生图，
> 由用户自己点『重新生成』（生成扣费）。

## 1. 最终 prompt 的三段结构

最终送进图片模型的 prompt（`image_generations.prompt`）= 三段拼成，顺序固定：

```
[画风 token 前缀] + [主体描述 + kind 硬约束] + [画风固定尾巴]
```

| 段 | 内容 | 谁写 | 可否编辑 |
|---|---|---|---|
| 画风 token | 画风预设的 `shotTokens`（`prop` / `scene` 前置；`character` 不前置 —— 角色图的画风 token 内嵌在角色模板里） | `composeFinalImagePrompt()` | ✗ 只读 |
| 主体描述 | 道具/场景 = 素材描述；角色 = 五维外貌 + 背景约束 + 版式说明 | `sanitizeImagePrompt()` 的 LLM 改写结果 | ✓ **只有这一段可编辑** |
| 固定尾巴 | ① kind 硬约束（`KIND_CONSTRAINTS`：场景无人 / 角色无文字 / 道具无人无手）② 画风预设的 `suffix`（写实·电影感家族才有） | 代码层追加 | ✗ 只读 |

拆分靠**确定性锚点**（suffix 与 kind 硬约束都是代码层尾部追加 ⇒ 从尾部精确剥；画风 token 由预设算出 ⇒ 从头部精确剥），
剥不掉就当没有（不猜、不截断）。

纯函数实现：`backend/src/utils/prompt-override.ts`
（`splitImagePromptSegments()` / `composeImagePromptWithOverride()` / `effectivePromptSubject()`）。
★ 该模块零 IO ⇒ `scripts/assert/assert-prompt-override-038.ts` 可离线断言。

## 2. 存储：独立表 `prompt_overrides`

| 列 | 含义 |
|---|---|
| `asset_type` | `character` / `prop` / `scene`（三类语义一致） |
| `asset_id` | 对应 `characters.id` / `props.id` / `scenes.id` |
| `drama_id` | 冗余存一份，便于复盘 |
| `subject_override` | **只存主体描述段** |

* 唯一索引 `(asset_type, asset_id)`；建表走既有增量机制（`backend/src/db/index.ts` 的 `CREATE TABLE IF NOT EXISTS`，
  另有 `backend/migrations/manual-2026-12-09-prompt-overrides.sql` 可重复执行）。
* ★ `characters` / `props` / `scenes` 表**一个列都没加** —— 原值永远保留，随时可『恢复默认』。
* ★ 重拆 / 重抽（角色提取 / 道具抽取 / 场景生成）**不碰这张表** ⇒ 用户存过的覆盖层不会被冲掉。
  （重抽是按名字 merge 更新原行 ⇒ id 不变 ⇒ 覆盖层仍挂在同一个 id 上。）

## 3. 生效口径

`applyPromptOverride(assetType, assetId, style, finalPrompt)`（`backend/src/services/prompt-override-service.ts`）：

* 覆盖层为空 ⇒ **原样返回** ⇒ 与改动前逐字相同（零回归）。
* 覆盖层非空 ⇒ `[画风 token] + [用户编辑的主体描述] + [固定尾巴]`。

接线点（**在 `generateImage()` 之前**）：
`routes/characters.ts`（单个 + 批量两处）、`routes/props.ts`、`routes/scenes.ts`。
镜头首尾帧链路（`routes/images.ts`）**不在本单范围**。

## 4. API（3 个端点）

| 端点 | 作用 |
|---|---|
| `GET /prompt-overrides/:assetType/:assetId` | 返回**上次实际送模型的 prompt**（取自 `image_generations.prompt`）+ **当前生效的主体描述** + 三段拆分 |
| `PUT /prompt-overrides/:assetType/:assetId` | 写覆盖层（body `{ subject }`）—— **只落库，不触发生成，不产生任何生成记录** |
| `DELETE /prompt-overrides/:assetType/:assetId` | 清空覆盖层（恢复默认） |

## 5. 前端

剧集制作页 → 角色形象 / 道具 / 场景三个页签 → 每张图片卡片下方一行按钮：**查看 prompt** / **编辑 prompt**。

* 查看：只读展示上次送模型的完整 prompt（可复制）+ 三段；
* 编辑：三段呈现 —— 画风 token（只读灰显）/ 主体描述（可编辑）/ 固定尾巴（只读灰显）；
* 保存：只落库，提示『已保存 —— 点『重新生成』后生效』（**绝不自动生图**）；
* 覆盖层存在时出现『恢复默认』。

## 6. 离线断言

* `scripts/assert/assert-prompt-override-038.ts` —— 纯函数 + 源码静态核对 + 基线 commit 对比（零 HTTP / 零扣费 / 零 DB）。
* `scripts/assert/assert-prompt-override-038-runtime.ts` —— **临时 sqlite 库**跑一遍服务层
  （写覆盖层后生成记录条数不变 = 不触发生图；清空后送模型的 prompt 逐字复原）。跑完自动删临时库。
