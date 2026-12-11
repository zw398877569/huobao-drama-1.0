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

**★ msg-20261209-039 起还有第二条通道 —— 语义模式 `patterns`**（同义改写 / 语序变化 /
中文措辞 / 中英混排都能命中同一语义类别；见 §6.6）：

```ts
{
  id: 'xxx', category: 'damage', label: '语义类别中文名',
  terms: ['确切短语'],                 // 可选
  replacement: '短语通道的替换文本',
  patterns: [                         // ★ 语义模式通道：每个 pattern 可有自己的替换文本
    { re: /\beach\s+tip\s+marked\s+by\s+a\s+small\s+red\s+\w+/gi, replacement: 'each tip faintly darkened' },
  ],
}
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

## 6.6 软化词表语义化（msg-20261209-039）

### 6.6.1 为什么改（037 的实现缺口）

037 把软化规则做成了**确切短语枚举**（`terms`）⇒ 只要换一种同义说法就漏网：

| 漏网样本（2026-12-09 drama 33 实测） | 037 是否命中 |
|---|---|
| `each tip marked by a small red spot`（血齿的同义改写） | ✗ |
| `A translucent, skin-like shell covers her entire body`（罩皮的同义改写） | ✗ |
| `仿真人皮眼窝道具` / `皮下仿佛垫着硬物` / `浓墨落下`（中文措辞） | ✗ |

⇒ 软化后与原文**逐字相同** ⇒ 系统判定「无法自动软化」⇒ 不发第二次请求 ⇒
用户看到的还是**同一镜重试 3 次全被拦**（换图片模型也没用，送模型的 prompt 一个字没变）。

### 6.6.2 两条命中通道

| 通道 | 字段 | 适用 | 例子 |
|---|---|---|---|
| 短语枚举 | `terms: string[]` | 确切说法 | `deep red at the tooth tips` |
| **语义模式** | `patterns: SoftenPattern[]` | 同义改写 / 语序变化 / 中文 / 中英混排 | `each tip marked by a small red spot` |

命中哪条通道就用哪条通道自己的替换文本（`patterns[i].replacement` 优先于顶层 `replacement`）。
命中明细 `applied[]` 里带 `via: 'term' | 'pattern'` 与 `label`（语义类别中文名）⇒
落库错误信息里能指到**「哪一类 / 原文哪一段」**。

### 6.6.3 语义类别清单（`SOFTEN_CATEGORY_LIST` 导出，新增规则自动进清单）

| id | 语义类别（label） | 判定依据 | 表 |
|---|---|---|---|
| `scars` | 疤痕类痕迹 | 疤痕 / 瘢痕 | 主表 |
| `wounds` | 伤口类 | 伤口 / 创伤 | 主表 |
| `mangled` | 残肢 / 碎裂类 | 肢解 / 碎裂 | 主表 |
| `gore` | 血腥画面 | 血腥 | 主表 |
| `bleeding` | 流血类 | 流血 / 血迹 | 主表 |
| `bruise` | 淤伤类 | 淤伤 | 主表 |
| `burned` | 烧灼类 | 烧焦 / 灼伤 | 主表 |
| `corpse` | 尸体类 | 尸体 / 死体 | 主表 |
| `blood-at-teeth` | 尖牙带血 / 牙尖挂红 | 牙尖 + 红色/血色标记 | 主表 |
| `body-covered-by-skin` | 人体被皮状物整体包裹 | 皮状物 + 整体覆盖身体 | 主表 |
| `ghost` | 鬼怪概念 | 鬼 / 幽灵 | 兜底表 |
| `demon` | 恶魔 / 怪物概念 | 恶魔 / 怪物 | 兜底表 |
| `zombie` | 僵尸概念 | 僵尸 | 兜底表 |
| `horror` | 恐怖氛围词 | 恐怖 / 可怕 | 兜底表 |
| `crawling` | 爬行 / 袭击动作 | 爬行 / 扑击 | 兜底表 |
| `body-skin-texture` | 人体皮肤的异常质感 | 皮肤呈现非正常材质（浸透布料 / 浸水感） | 兜底表 |
| `skin-prop-painting` | 在人皮 / 皮状道具上作画 | 在人皮 / 皮状道具上做绘制动作 | 兜底表 |
| `subcutaneous-foreign-body` | 皮下异物感 | 皮下有异物 / 垫起物 | 兜底表 |
| `heavy-ink` | 浓墨 / 墨迹浓重 | 浓重墨迹落下 | 兜底表 |

### 6.6.4 怎么加同义改写

**往对应规则的 `patterns` 里加一条**（判定逻辑不用改）：

```ts
patterns: [
  { re: /<同义改写的正则>/gi, replacement: '<改写文本>' },
]
```

注意：

* 正则要带 `g`（不给会自动补）；要忽略大小写就加 `i`。
* 中文措辞直接写字面量正则即可（**不需要**词边界 ``，那是给英文用的）。
* 替换文本**必须保住语义**（物件 / 人物 / 参考图指代 / 连续性约束不能丢）。
* `allowOverSoftProtected` 只在**整短语覆盖 `skin`** 时才开（`body-covered-by-skin` 那种），
  兜底表一律不开。

### 6.6.5 受保护词【数量】守卫（AC3）

除了「命中区间与 `human skin` / `skin` 重叠就不换」，本单再加一道**数量守卫**：

> 替换后 `human skin` 与 `skin` 的**出现次数必须与原文一致**，否则**放弃这条替换**。

理由：整短语改写（`entire body covered by skin` → `the figure entirely sheathed in a smooth pale skin layer`）
虽然保住了 `skin` 这个词，但**如果替换文本里少写一个 `skin`**，道具『人皮』就会被画错
（AC3 硬要求 + 027 断言的既有口径）。

### 6.6.6 命中片段段落（AC5）

`image_generations.error_msg` 现在多一段：

```
【本次软化命中的措辞】
· [尖牙带血 / 牙尖挂红] 「each tip marked by a small red spot」→「each tip faintly darkened with a small dry mark」

【本次送模型的完整 prompt】
<完整 prompt>
```

没命中任何类别时，这一段写 **「（未命中任何已声明的软化类别）」** —— 不再只含糊说「请手动调整」。

### 6.6.7 幂等

同一输入连续软化两次，结果**逐字一致**（替换文本本身不再命中任何规则 / 语义模式）。

## 6.7 正向 / 负词通道的职责划分（msg-20261209-040）

### 6.7.1 为什么要分

实测（drama 33 ep40）：镜 #01 的 prompt 里明写 `no people`，画面却出了一张完整鬼脸；
道具『羊毫彩笔』的参考图里画出一张人脸 ⇒ 引用该图的镜头再把脸带进画面。

两件都是**提示词组装层**的事：

* **反向清单型措辞**（`no people` / `no characters` / `no human figures` / `no silhouettes` /
  `no human body parts` / `no text` / `no watermark` …）写在**正向 prompt** 里
  ⇒ 在正向通道里反复向模型提及【被排除的对象】。
* **道具档案的『用途 / 剧情经过』**被当成**画面内容**进了道具图 prompt
  ⇒ 道具图画出人脸。

### 6.7.2 剥什么 / 不剥什么（判定顺序 = 先查不剥名单，再查剥名单）

**剥**（对下列对象的否定形式）：

| 类别 | 目标词 |
|---|---|
| 人 / 人物 | people / persons / person / characters / character |
| 人体 | human figures / human figure / human bodies / human body / hands / fingers / arms / shoulder / face |
| 剪影 | silhouettes / silhouette |
| 画面文字 | text / letters / typography / labels / captions / annotations / signage / watermark / logos |

**明确不剥**（`NEGATIVE_LIST_KEEP_PHRASES`，命中即保留）：

| 类型 | 例子 |
|---|---|
| 构图约束 | empty background / empty environment / architecture and furnishings only / no furniture in background / **no one sitting or standing** / no human activity / no room / no street / no outdoor scenery |
| 剧情性否定描述 | no visible outer garment / clothing is concealed beneath the skin / covered by |
| 镜级主体描述 | 『笔尖按在人皮眉骨上』—— 那正是那一镜要拍的东西 |

★ **拿不准的一律不剥**：剥错了 = 把「画面里没有 X」的信息弄丢 ⇒ 模型自己编一个 X 出来 ⇒ 正是本单要治的病。
★ 只处理**短语级**（逗号 / 分号 / 句号 / 顿号 / 换行分隔）的否定清单；句中零散否定（`a room with no people in it`）**不动**
—— 句内删除会留下语法残渣，残句比否定词更容易让模型编出被排除的对象。

### 6.7.3 落点

| 动作 | 落点 | 说明 |
|---|---|---|
| 剥正向清单型措辞 | `backend/src/services/image-generation.ts` **发送层**（`finalPrompt` 定稿后、`buildGenerateRequest` 之前） | 组装函数一字不改 ⇒ 038 的 prompt 覆盖层（从尾部精确剥 kind 硬约束）不受影响 |
| 并进 negative_prompt | `generateImage()` 落库处 + 发送层 | `image_generations.negative_prompt` 里也含这些措辞 ⇒ QA 可只读查 |
| 剥道具用途描述 | `backend/src/routes/props.ts` **道具图入口**（`rawPrompt` 送进 `sanitizeImagePrompt` 之前） | 只作用道具入口；镜级链路一字不碰 |

### 6.7.4 ★ provider 门控（重要）

**只有支持 negative prompt 的 provider 才剥正向措辞**（`providerSupportsNegativePrompt()`，目前白名单 = `ali`）。

原因：生产实际用的 `grsai` 走 OpenAI 兼容接口（`services/adapters/openai-image.ts` 的请求体**没有** `negative` 字段），
`nano-banana` 同样不支持。⇒ 对这些 provider 硬剥 ⇒ 这些约束**彻底消失**
⇒ 角色图会重新带文字（Sprint 24 fix_2 的 P0 回归）/ 场景图会带人。

⇒ **零回归优先**：负词通道真的能生效时才剥；否则正向原样保留（但措辞仍写进 `negative_prompt` 落库备查）。

### 6.8 事前改写：惊吓词 → 美术词替换表（msg-20261211-004）

**两层，别混**：

| 层 | 时机 | 做什么 | 代码位置 |
|---|---|---|---|
| ① **事前改写**（治本） | **每个请求**（送模型之前） | 惊吓词 → 等价美术词（保质感，不保触发词） | `backend/src/utils/image-scare-words.ts`（纯常量表 + `replaceScareWords()`） |
| ② **软化兜底** | **被拒之后** | 命中软化类别就重试，**上限 1 次** | `backend/src/utils/image-moderation-soften.ts`（`MAX_MODERATION_RETRIES = 1`） |

**① 的适用范围**：**只作用镜头图链路**（`image_generations.storyboard_id` 非空 = 镜头首尾帧）。
面部三视图 / 角色立绘 / 场景图 / 道具图**不替换** —— 脸图要的就是脸，改它会把角色画成另一个人。

**替换表怎么用**：`replaceScareWords(prompt)` 返回 `{ text, applied }`；
`applied` 里是 `{ ruleId, term, replacement, count }` ⇒ 命中明细会进 flow-log
（`ImageTask/scare-words-replaced`），被内容审核拒绝时也会写进落库错误信息的
「【本次事前改写命中的措辞】」段（与「本次软化命中的措辞」同口径）。

**两条纪律**：
- 只改**实际送模型的那份 prompt**，库里的原文一个字不动（可追溯）。
- 表里没有的普通描写**逐字不变**（不误伤）；表是**多词短语优先**（`green ghostlike face`
  要先于 `ghostlike` 命中）。

### 6.7.5 道具档案『用途描述』的判定依据

`stripPropUsageDescription()` 按**句**切分（逗号不是句边界），逐句判定，命中任一即判为『用途 / 剧情描述』：

1. 道具被【使用】的代词指代：用它 / 拿它 / 以此 / 用其 / 将其 / 握在 / 攥着 …
2. 明确的用途介词：用来 / 用于 / 以便
3. 用途判断句：是……的工具 / 作为……的道具 / 充当……的媒介
4. 【人物指代 + 动作】：她/他/它 + 握/拿/持/举/攥/捏/完成/画/写/涂

★ 判定不到 ⇒ **一律保留**（宁可多留一句，也不能把道具本体特征删掉）。
★ 例（props id=108『羊毫彩笔』）：剥掉『用它一笔一笔在摊平的人皮上描出眉、眼、唇，是画皮女完成画像的核心工具』与
『结尾仍被她握在指尖转过半圈』⇒ 只剩『一支细长的羊毫毛笔，笔杆色泽沉暗，笔尖蘸有未干的墨与一点红』。
★ 库里 `props.description` 原文**不动**（只在组装时剥离）。

### 6.7.6 ★ 剥离必须打在【route 真实输入】上（qa-20261209-003 补）

040 单的剥离只覆盖了**中文 description**，但 route 的输入优先级是 **prompt 优先**
（现网 113/113 条 `props.prompt` 都非空 ⇒ **全部走 prompt**）⇒ 英文 `prop.prompt` 里的
`a pale sheet of stretched human skin` 一路留在送模型的 prompt 里 ⇒ **道具参考图仍是一张人皮**
⇒ 用户报的『镜 #01 出了鬼脸』没解决。⇒ 断言绿、线上没修（**假绿**）。

**修法（两条）**：

1. **route 的输入解析抽成共享纯函数** `resolvePropImageSource(prop)`
   （优先级与改动前逐字一致：`prompt` → `description` → `name` 兜底）。
   `routes/props.ts` 与断言脚本**共用这一个函数** ⇒ 断言不可能再拿错字段 ⇒ 结构上杜绝假绿。
2. **英文也剥**：英文 `prop.prompt` 是【逗号分隔的短语列表】⇒ 按**短语**判（不是整句判 ——
   整句判会把后面所有短语一起带走，实测把 `ink glistening wetly / extreme close-up / …` 全剥了）。
   目标词（词边界匹配 ⇒ `surface` 不会被 `face` 命中）：`human skin` / `skin` / `brow(s)` /
   `eyes` / `lips` / `face` / `facial features` / `human body`。
   ★ 若短语里能定位到**依附关系**起点（`resting on` / `placed over` / `draped across` …）⇒
   **只剥起点之后的部分** ⇒ 前面的本体特征（`goat hair bristles` …）逐字保留。

★ **规则必须收窄（qa-20261209-003 追加项 · QA 拿生产库 113 条 props.prompt 全量复算后加的）**：

> 剥离**只针对【把道具挂在人体物件上】的依附描述**。
> ① 定位不到**依附关系起点** ⇒ **一律保留**（原兜底分支「整条剥」已删除 —— 它把 037 HARD 保护的
>    『人皮本体』道具 95/103/109 与工牌/印章的 face 用法 89/59/73/67 全剥了）；
> ② 定位到了 ⇒ 目标词还必须出现在**依附关系的宾语里**才剥
>    （否则 `A full human skin sheet laid flat and stretched on an old wooden bed` 里的
>    `human skin` 是【道具本体】, 该保留）；
> ③ **拿不准 ⇒ 保留**（037 的 HARD 保护口径：`human skin` = 剧情道具本体, 永远不许动）。

★ 收窄后的实测：**生产库全部 113 条 `props.prompt` 跑一遍 ⇒ 只有 id=108 被剥，其余 112 条逐字不变**。
（这份全量复算已固化成断言 `assert-prop-prompt-usage-strip-en-20261209-003.ts` 的样本集 —— 113 条生产真实
prompt 逐字写进断言，以后再改规则会被立刻抓出来。）

实例（props id=108 的 `prop.prompt`）：

```
剥掉: resting on or hovering above a pale sheet of stretched human skin
留下: A slender Chinese calligraphy brush with goat hair bristles and a dark aged bamboo shaft,
      tip loaded with wet black ink and a trace of red pigment, ink glistening wetly,
      extreme close-up, shallow depth of field, warm amber oil-lamp lighting,
      cinematic period horror realism, 35mm film grain
```

## 6.8 镜级主体槽位的【呈现方式】判定（msg-20261209-040 追加 AC9~AC12）

### 6.8.1 现象

drama 33 / ep40 / 镜 #12（storyboard id=1363，特写，character_ids=91 画皮女）：

* description：「特写窗纸上的女子轮廓。她坐在桌前一动不动，头部微微低垂，手臂姿态像在描画。…」
* 实际出图：**人在窗前被照亮**，不是窗纸上的剪影。

原因：镜级 prompt 的**主体槽位主语写的是「清晰可见的人」**，
「shadow silhouette on the paper window」只是末尾追加的一句定语 ⇒ 模型跟主体走。
同时 prompt 里还带着「character face, hairstyle, apparent age, body shape … consistent with image 2」
（image 2 = 角色立绘）⇒ 与剪影诉求直接矛盾；角色档案的
「entire body covered by a seamless skin layer」也被无条件塞进主体段。

### 6.8.2 判定（前端纯模块 `frontend/app/utils/shot-presentation-style.ts`）

**判定依据 = 镜级 description**；result 只作补充、**不单独触发**；description 为空 ⇒ 不判。

★ **不对称性**：漏判 = 画面没按剪影画（可再修）；误判 = 正常镜被改坏（角色立绘被摘掉，不可逆）
⇒ **拿不准一律不判**。

只认三类（其余一律 false）：

| 类 | 判据 | 例 |
|---|---|---|
| **A 强信号** | 本身就是「呈现方式」的说法：不露脸 / 不可辨识 / 辨不清 / 只见轮廓 / 只有轮廓 / 虚化到看不清 … | 「镜头不露脸」「画面不露脸」 |
| **B 投影式身影** | 同小句里 **光源词或投射动词** + 人物的身影 | 「月光勾勒出她细长的**身影**」 |
| **C 投影式轮廓/剪影** | 同小句里 **人物** + （剪影/轮廓/silhouette/shadow） + **投影落点**（映/投/印/衬… 或 介质+的：窗纸/纸窗/窗纱/屏风/布帘…），且**不在排除语境** | 「窗纸上的女子轮廓」「窗纸映出画皮女低头描画的僵硬轮廓」 |

**排除语境**（出现即不判）：
照片 / 合影 / 相片 / 图片 / 墙上 / 背面 / 窗外 / 墙外 / 门外 / 镜中 / 镜里 / 霓虹 / 硬币
＋ **轮廓专属**：月光 / 侧光 / 逆光 / 屏光 / 台灯 / 灯光 / 光线 / 光影 / 暖光 …（光勾出来的轮廓是**光影边缘**，不是剪影）

★ **光源词只排除「轮廓」，不排除「身影」** —— 否则「月光勾勒出她细长的身影」会被误杀。

★ **B 类的「身影」不能单独判**：`只看见他的黑色身影`（背影）、`一个穿朴素长袍的身影静静站立`（真人）
都不是剪影 ⇒ 必须同小句里有光源词或投射动词。

★ **生产库全量实测**：680 条有 description 的 storyboard ⇒ 判定集合 =
`[1193, 1207, 1287, 1308, 1309, 1362, 1363, 1364]`（收窄前是 25 条，含 7 条正常镜误判）。

### 6.8.3 三项动作

★ **qa-20261210-002 补充（AC9 的真正根因）**：
「呈现方式」段必须**排在「画面描述」之前** —— 排在后面时 LLM 会跟画面描述走，把主体写成
清晰可见的人（用户 2026-12-10 实机复现：重新生成还是有人物在窗前）；
且画面描述里**以清晰可见的人为主语**的句子要剪影化
（`她坐在桌前一动不动…` ⇒ `剪影坐在桌前一动不动…`，只改**送给 LLM 的那段**，库里原文不动）。

| AC | 动作 | 落点 |
|---|---|---|
| AC9 | 主体槽位以呈现方式为主语：送给 LLM 的中文源里加一段「呈现方式: 本镜主体是【轮廓呈现】—— 画面主体是人物的剪影/轮廓本身, 面部不可辨识、不呈现清晰五官; 不要画成清晰可见的人, 不要把呈现方式降格成末尾的一句定语」 | `useImageGeneration.ts` 的 `buildShotImagePrompt()`，**紧跟画面描述**（让 LLM 优先看到） |
| AC10 | 呈现方式镜**不挂角色立绘参考图** ⇒ 「角色一致性: ImageN 是 X 的形象参考…必须严格保持其脸部特征」段自动不进 ⇒ 送模型 prompt 里不再有 `consistent with image N` | `buildShotReferenceAssets()`：角色立绘循环条件加 `isPresentationStyle` |
| AC11 | 角色档案身体/服装特征不无条件进主体段 ⇒ 同上（角色立绘不挂 ⇒ 「角色名外貌:档案外貌」段自动不进） | 同上 |

★ **只禁角色立绘** —— 场景 / 道具参考图照旧保留（跨镜连续性需要）。
★ 呈现方式段是**条件加入** ⇒ 非呈现方式镜的 prompt 逐字不变。

## 7. 与本单无关、明确不碰的

* 19 个画风预设本身（`backend/src/utils/visual-style-prompt.ts`）—— 替换表是**独立的 prompt 组装层**。
* age anchor / 角色美学注入（另一张单 `msg-20261207-028`）。
* 角色 / 道具 / 场景 / 剧本原文与任何库里的 description / appearance_permanent / image_prompt。
* 视频 / 配音 / 合成链路；DB schema；后端端点数量。
