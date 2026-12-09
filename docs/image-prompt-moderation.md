# 生图内容审核 · 负面词通道 · 软化重试（spec）

> 单号：`msg-20261207-027`（2026-12-07）｜落地：`backend/src/utils/image-moderation-soften.ts` +
> `backend/src/services/image-generation.ts` + `backend/src/services/negative-prompt-presets.ts` +
> `frontend/app/utils/image-generation-status.ts`
> 离线断言：`scripts/assert/assert-image-moderation-soften-027.ts`

## 0. 背景（2026-12-07 实测）

| 记录 | 内容 | 结果 |
|---|---|---|
| id=847 | 道具『人皮』，prompt 含 `faint old scars` | failed（上游内容审核拒绝） |
| id=850 | 同一 prompt 再次提交 | failed（**白跑一次**：92 秒 + 扣了又退） |
| id=853 | 用户手改 `scars → marks` 等几处 | completed |

⇒ 触发审核的是**伤疤类痕迹词**；`human skin` / `ghost` / `horror` 本身**不触发**
（全库含 `horror` 的 11 条全部 completed，id=852 的 `emerald-green ghost mask` 也过了）。
⇒ 被拒后重试用的是**没变过的 prompt** —— 这一轮要修的就是它。

## 1. 内容审核拒绝的判定口径（唯一）

**判定函数**：`backend/src/utils/image-moderation-soften.ts` → `isModerationRejection({ status, text })`

* 口径 = **文案特征**（`MODERATION_REJECTION_PATTERNS`），**不看 HTTP 状态码** ——
  因为 grsai / aitohumanize 这类是「**提交成功、轮询时判 `violation`**」，拿不到 4xx。
* 命中 ⇒ 内容审核拒绝（可软化后重试 1 次）。
* **不命中** ⇒ 网络错误 / 扣费不足 / 参数错误 / 其它业务错误 ⇒ **不触发**软化重试（AC10）。

覆盖到的文案：

| 类别 | 例子 |
|---|---|
| provider 错误码 | `content_policy_violation`、`safety_violation` |
| 通用文案 | `We are so sorry, but the prompt may violate our content policies. ...`（grsai 实测原文） |
| 其它说法 | `prohibited content`、`content policy violation`、`moderation ... blocked` |

**明确不命中**（断言覆盖）：`fetch failed` / `ECONNRESET` / `timeout` / `socket hang up` /
`insufficient balance` / `quota exceeded` / `invalid parameter` / `bad request`。

## 2. 软化重试上限 = 1（写死）

* 常量：`MAX_MODERATION_RETRIES = 1`（`image-moderation-soften.ts`）。
* 状态机：`runImageGenerationAttempts(submit)` —— **服务端与离线断言共用同一个实现**。
  1. 第 1 次用**原始 prompt**；
  2. 上游判内容审核拒绝 ⇒ 再试 1 次，且那一次**必须用软化后的 prompt**；
  3. 再被拒 ⇒ 停止，落库 `moderation_blocked`（**不**无限重试、**不**硬失败）。
* ⇒ 被拒两次 ⇒ **实际请求次数 = 2**（首次 + 1 次软化重试），不会有第 3 次。

## 3. 替换表在哪 + 怎么加词

**文件**：`backend/src/utils/image-moderation-soften.ts`

| 表 | 常量 | 内容 |
|---|---|---|
| 主表（伤害痕迹类） | `DAMAGE_TRAIL_SOFTEN_RULES` | scars / wounds / mangled / gore / bleeding / bruise / burned / corpse |
| 兜底表（恐怖概念类） | `HORROR_CONCEPT_SOFTEN_RULES` | ghost / demon / zombie / horror / crawling |
| 受保护词 | `PROTECTED_PROMPT_TERMS` | `human skin`、`skin`（**物件语义不能动**） |

**加词方式**：往对应数组里加一个对象即可，**判定逻辑不用改**：

```ts
{ id: 'xxx', category: 'damage', terms: ['xxx', 'xxxy'], replacement: '换个说法' }
```

**硬约束**：

* 只换**直白词**，不换物件本身 —— `human skin` / `skin` / 剧情物件名 / 角色名 / 画风 token /
  三视图布局 / 安全尾 一律不动（把 `human skin` 改成 `old cloth` 会画错剧情）。
* 词边界匹配：`scars` 不命中 `scratches`；`blood` 不命中 `bloody`（但 `bloody` 本身在词表里）。
* **单遍替换**：替换结果不再被扫一遍（`blood → ... no fresh gore` 里的 `gore` 不会被二次替换）。
* 语义限定：PM 单里 `ghost / wraith` 标了「作吓人义」、`demon / monster` 标了「凶恶义」——
  后面紧跟**物件名词**（`ghost mask` / `demon robe`）时**保留原词**
  （id=852 的 `emerald-green ghost mask` 实测能过审，换掉会画错道具）。
* 作用点 = **最终送给生图模型的英文 prompt**（翻译 → 去 `<screen_text>` 标签 → 软化），
  **不改写库里任何原文字段**（`storyboards.image_prompt` / `characters.description` /
  `props.description` / `image_generations.prompt` 一律不动）。

## 4. 负面词通道

* 组装：`backend/src/services/negative-prompt-presets.ts` → `buildNegativePrompt(style)`
  = 按画风取对应 preset 的 negative 词 **+** 灵异/猎奇追加拦截词
  （`HORROR_GUARD_NEGATIVE_TERMS`：photorealistic horror / gore / blood / corpse /
  dismemberment / jump scare / disturbing / mutilation / realistic wounds / graphic violence）。
* 落库列：`image_generations.negative_prompt`（**现有列**，不新增表、不改 schema）。
  路由侧显式传（`routes/images.ts`），没传的入口由 service 按 `drama.style` 兜底算一份。
* **只作用图片生成链路** —— 视频链路（AutoDL / H3）没有 negative prompt 参数，一律不碰。
* **provider 不支持时静默忽略**：`backend/src/services/adapters/negative-prompt-support.ts`
  的 `IMAGE_PROVIDERS_SUPPORTING_NEGATIVE_PROMPT` 目前只有 `ali`（dashscope 的
  `parameters.negative_prompt`）；其它 provider 不往请求体里塞这个字段 ⇒ **照常出图，不报错**。
  ★ 加一个 provider = 往这个 Set 里加一行（先确认对方接口文档里有这个字段）。

## 5. `moderation_blocked` 落在哪一列 + 怎么查

| 表 | 列 | 值 |
|---|---|---|
| `image_generations` | `status` | `moderation_blocked` |
| `image_generations` | `error_msg` | `触发内容审核，需人工调整（已自动软化重试 1 次仍未通过）—— 请改写提示词里的敏感描述或换一个画风/素材后重试` |
| `scenes` | `status` | `moderation_blocked`（同步回写，供前端同步判定） |
| `storyboards` | `status` | `moderation_blocked`（同上；首尾帧/成片 URL 同时清空） |

查法（只读）：

```sql
SELECT id, status, error_msg, drama_id, scene_id, prop_id, character_id, storyboard_id
FROM image_generations
WHERE status = 'moderation_blocked'
ORDER BY id DESC;
```

前端：`frontend/app/utils/image-generation-status.ts`
→ `isModerationFailedStatus()` 把它当**失败终态**（退出轮询），
`imageGenerationErrorMessage()` 给出**明确提示**（不是一句泛泛的「生成失败」）。

## 6. 复盘线索（被拒的 prompt + 所属对象）

`ImageTask` 日志（flow-log）里：

* `moderation-rejected`：被拒那次的原始报错片段 + `dramaId / storyboardId / sceneId / propId / characterId`；
* `moderation-soften-applied`：软化重试时命中了哪几条规则（`ruleId` + 原词）；
* `poll-moderation-rejected`：轮询阶段判 violation 的情况（grsai 走的是这条）。

## 6.5 软化词表扩类 + 白跑防护（msg-20261208-037）

### 6.5.1 词表扩类（加词还是往数组里加一个对象）

| 规则 id | 命中词 | 替换成 | 为什么 |
|---|---|---|---|
| `blood-at-teeth` | `deep red at the tooth tips` / `bloody teeth` / `bloodied fangs` / `red-stained teeth` … | `dark staining at the tips, dried traces` | 血齿类（2026-12-08 id=882 实测踩雷） |
| `body-covered-by-skin` | `entire body covered by skin` / `body covered by skin` / `wrapped in skin` / `sheathed in skin` … | `the figure entirely sheathed in a smooth pale skin layer` | 全身罩皮类（只能整短语改写；替换文本仍保留 `skin` ⇒ 画出来还是**皮**不是布料） |

★ **受保护词分两档**（`HARD_PROTECTED_PROMPT_TERMS` / `SOFT_PROTECTED_PROMPT_TERMS`）：

* **HARD**（`human skin` = 剧情道具『人皮』）—— 任何规则都不许动，连整短语改写都不行；
* **SOFT**（单独的 `skin`）—— 默认也不许动；**只有**显式声明 `allowOverSoftProtected` 的整短语规则能覆盖它。

★ 导出的 `PROTECTED_PROMPT_TERMS` 逐字不变（`['human skin', 'skin']`）⇒ 027 的断言不受影响。

### 6.5.2 白跑防护（软化没命中 ⇒ 不发第二次请求）

现状事故（2026-12-08 id=882）：attemptIndex 0 / 1 的 prompt **逐字相同**（1332 字符）⇒ 白跑一次请求。

* `runImageGenerationAttempts(submit, { resolveRetryPrompt })`：状态机在发第二次请求**之前**问一次
  「这次要送的 prompt 是什么」，与上一次**实际送出**的 prompt 逐字比；
* **一模一样** ⇒ 软化没命中 ⇒ **不发第二次请求**，直接落 `moderation_blocked` +
  `MODERATION_SOFTEN_NOOP_MESSAGE`（『该措辞无法自动软化，请手动调整』）；
* 算不出来（`resolveRetryPrompt` 没给 / 返回 null）⇒ 照旧发第二次（保守，不改既有行为）。

★ 两份 prompt 必须同源：`resolveBasePrompt()`（翻译 + 剥 `<screen_text>` 标签）抽出成独立函数，
第 1 次送出与「软化前原文」都从它出（翻译结果仍复用 `promptCache.english` ⇒ 重试不多调文本模型）。

### 6.5.3 被拒时错误信息带上【本次实际送模型的完整 prompt】

`image_generations.error_msg` = 明确提示 + `【本次送模型的完整 prompt】` + 完整 prompt
⇒ 用户不用再人肉翻 flow-log 就能看到是哪一句踩了雷（前端 `imageGenerationErrorMessage()` 原样透出）。

## 7. 与本单无关、明确不碰的

* 19 个画风预设本身（`backend/src/utils/visual-style-prompt.ts`）—— 替换表是**独立的 prompt 组装层**。
* age anchor / 角色美学注入（另一张单 `msg-20261207-028`）。
* 角色 / 道具 / 场景 / 剧本原文与任何库里的 description / appearance_permanent / image_prompt。
* 视频 / 配音 / 合成链路；DB schema；后端端点数量。
