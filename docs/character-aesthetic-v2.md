# 角色美学 v2（4 档 + 剧级微调 + 单一事实源）· 项目 spec

> 生效单：PM 单 `msg-20261224-007`（2026-12-24 用户拍板「可以 派单吧」：V1-V5 / M2 / M3 / C6 / C3）
> 前置单：`msg-20261224-006`（A0 注入链路修复）· 相关：[[character-aesthetic-token-injection]] / [[character-aesthetic-nonhuman]]

## 一句话

角色美学从「整剧一刀切的 3 档」变成「**4 档 + 一句中文剧级微调**」：档位 token 按角色段拼，
中文微调（note）整条 prompt 只拼一次，冲突词只警告不自动剥词。

## 档位表（4 档）

| slug | label | token |
|---|---|---|
| `east-asian` | 东亚脸 | `East Asian facial features, soft jawline, smooth skin texture, almond-shaped eyes, black or dark brown hair`（逐字不变） |
| `western` | 欧美脸 | `Western European facial features, defined jawline, light skin tone, varied eye colors, varied hair colors`（逐字不变） |
| `neutral` | 中性 | 空串（逐字不变） |
| `angular-sharp` | **棱角硬朗**（新，★ msg-20261224-008 改写第 1 句） | `Hard-edged, crisp rendering with sharply defined shadow terminators and clean tonal falloff. A dense, matte surface rendering with pronounced rugged texture and heavy tonal weight.` |

★ 新档遵守 C6 五条硬约束：① 不写发色/瞳色 ② 不写年龄数字 ③ **不与 face 维同义**（只写渲染/材质，
不定义骨相形状 —— 骨相归角色自己的 face 维）④ ≤3 句且一句一维 ⑤ 不含画风词/情绪气质词/否定句。

★ **008 修订原因**：第 1 句原写 `contours` / `sculptural relief` —— 那是在**定义形状·骨相**，
而角色自己的 face 维本来就是骨相（生产值例：瘦长脸·颧骨高耸 / 棱角分明的方脸·眉骨突出）⇒ 同一镜里
出现两套形状指令 ⇒ 模型行为不可预测。⇒ 按 C6③ + 需求文档 P3 勘误「剧集级 token 只调渲染强度/材质、
不定义形状」改写为**只讲渲染锐度 + 明暗交界 + 影调过渡**，一个形状/结构词都不出现。

★ **hint**（008 同步）：`棱角光影 + 粗粝质感（含棱角与粗粝质感两个维度，剧级微调可单独降权粗粝那维）`
—— 不承诺骨相、不含气质/情绪词，并写明该档**同时含两个维度**（选它就同时吃这两样，粗粝那维可被 note 单独降权删掉）。

★ 维度映射（降权用；全局 ≤6 维：棱角 / 柔和 / 粗粝 / 通透 / 异化 / 沧桑）：

| 档位 | 维度 → 该档里的那一句 |
|---|---|
| 东亚脸 | 柔和 → `soft jawline`；通透 → `smooth skin texture` |
| 欧美脸 | 棱角 → `defined jawline`；通透 → `light skin tone` |
| 棱角硬朗 | 棱角 → `Hard-edged, crisp rendering with sharply defined shadow terminators and clean tonal falloff`；粗粝 → `A dense, matte surface rendering with pronounced rugged texture and heavy tonal weight` |
| 中性 | —（无 token ⇒ 无句可删） |

## 三列（`dramas`）

| 列 | 含义 |
|---|---|
| `character_aesthetic_v2` | 新档位 slug（**解析顺序：v2 → 旧列 `character_aesthetic` → neutral** ⇒ 存量剧集零回归） |
| `character_aesthetic_note` | 中文原文（剧级微调） |
| `character_aesthetic_note_en` | 存时翻好的译文，**头部带原文指纹**（`fp:<sha1前12>`）⇒ 原文一改，旧译文自动失效 |

走既有 `ensureColumn` 幂等机制（启动期自动补列，存量行保持 NULL 不回填）；回滚脚本：
`backend/src/db/migrations/manual-2026-12-24-character-aesthetic-v2.sql`。

## note 的四条口径

1. **存时翻一次**（复用 `translateImagePromptToEnglish`），保存立即回、后台翻完回填。
2. **翻译失败 ⇒ note 整条不生效**（生成期只用档位 token，**绝不塞中文原文**）+ UI 明示「暂未生效」+ 可重试。
3. **指纹不符 ⇒ 旧译文失效**（按同一失败口径处理）。
4. **档位 token 不受影响**（note 挂了不影响档位）。

## 拼接口径（M2 / M3）

- **档位 token 按角色段拼**（脸是角色属性）；**note 是剧级 ⇒ 整条 prompt 只拼一次**（同框多角色不重复），
  且拼在档位 token **之后**。
- 三条链路都走 A0 已交付的生成期注入点：**镜头图**（`routes/images.ts`）、**视频**
  （`services/video-generation.ts`，落在请求发出前）、**角色立绘**（`routes/characters.ts`，尾部兜底）。
- **落库的 `image_prompt` / `video_prompt` 一个字不动** ⇒ 换档位不用重拆（重刷属 E 单）。

## 轻量降权（AC8）

note 命中某维（维度词表 ≤6 维）⇒ **只删档位 token 里该维对应的那一句**，其余保留；
不整档替换、不做数学降权；**绝不改用户原文**。

## 冲突词（C3）

命中画风冲突词（只读复用画风 `conflictWords` 全集 + 画风 label）⇒ **实时高亮 + 行内警告**；
★ **不自动剥词**；另有显式按钮「用我的写法替代该维度」（可撤销；存在 `dramas.metadata` 里 ⇒ 留痕）。

## 单一事实源

`GET /api/v1/character-aesthetics` ⇒ 档位表 / 维度词表 / 冲突词全集 / 最终拼接预览（`?tier=&note=&drama_id=`）。
前端**不再硬编码档位列表**（`frontend/app/composables/useCharacterAesthetics.ts`）。

## C 单 · 实例图 8 张（msg-20261224-009）

### 用户在 app 里怎么点出这 8 张

1. 打开任意剧集页（`/drama/<id>`）⇒ 右上角「编辑剧集风格 / 角色美学」按钮 ⇒ 弹窗里选「角色美学」档位。
2. 弹窗里「角色美学」下方就是**实例图位**（4 档 × 男女 = 8 个格子，没图时显示「待生成」）。
3. 点格子下面的按钮 **「生成 8 张实例图（4 档 × 男女 · 会扣费）」** ⇒ 后端一次排 8 个生图任务
   （`POST /api/v1/character-aesthetics/thumbnails`）⇒ 格子刷新后显示图。
   - ★ 同一（档位, 主体）15 分钟内已有在跑的任务 ⇒ 复用那条，不会重复扣费。
   - ★ 扣费动作归用户；代码只提供入口，**本单不生成任何图**。
   - 图生成完在剧集页能一直看到（`GET /api/v1/images?image_type=aesthetic_thumbnail`）；
     ★ 不带 `image_type` 的默认视图**排除**这个类型（不混进素材库 / 剧集素材列表）。

### fixture 常量（用户要过目 · 与 token 定稿同口径）

主体常量（英文，**女 / 男各一套**；★ 不含人种 / 脸型 / 发色 —— 那些是档位 token 的地盘）：

```
female : a young adult woman, hair pulled back, plain white crew-neck top, calm neutral expression, front-facing head-and-shoulders portrait
male   : a young adult man, short cropped hair, plain white crew-neck top, calm neutral expression, front-facing head-and-shoulders portrait
```

光位常量（8 张共用）：

```
soft key light from the upper left at 45 degrees, gentle fill light from the right, subtle rim light separating the shoulders from the backdrop, even neutral color balance, crisp focus on the face, plain light grey seamless studio backdrop
```

负面词常量（8 张共用）：`text, watermark, signature, extra people, props, clutter, harsh shadows, strong color cast, deformed hands, blurry face`

seed（8 张共用，固定）：`20241224`

> ★ **措辞**：同一组参数**可重跑一组对照**。provider 无确定性承诺 —— ali-image 自掷随机 seed、
> ComfyUI huno 一律不传 seed，只有 agnes / grsai 尊重 `record.seed` ⇒ **不对两次跑出来的画面逐字一致做承诺**。
> seed 仍会落库（`image_generations.seed`），事后可核对当时用的是哪组参数。

### 落库字段（零新增列）

| 列 | 存什么 |
|---|---|
| `image_type` | `aesthetic_thumbnail` |
| `style` | 档位 slug（`east-asian` / `western` / `neutral` / `angular-sharp`） |
| `frame_type` | 主体标识（`female` / `male`） |
| `prompt` | 主体 + 档位 token + 光位（逐字取自档位表） |
| `seed` | 固定 seed |

## B1 · 族 + 修饰 两段结构（msg-20261225-015）

角色美学从「4 个并列档位」改成**两段**：**脸型族**（3 个）+ **修饰**（1 个）⇒ 最终 token = 族 token + 修饰 token（族在前）。

| 段 | 成员 | 存哪 |
|---|---|---|
| 脸型族 | 东亚脸 `east-asian` / 欧美脸 `western` / 中性 `neutral` | `dramas.character_aesthetic_v2` |
| 修饰 | 棱角硬朗 `angular-sharp` | `dramas.character_aesthetic_modifier`（新增列，null = 无修饰） |

### 解析四态（存量零回归）

| 情形 | 族 | 修饰 | 最终 token |
|---|---|---|---|
| ① v2 ∈ 族 | v2 | null | 族 token |
| ② v2 = `angular-sharp`（B1 之前选的单档） | `neutral`（token 空串） | `angular-sharp` | **与 B1 之前逐字一致** ⇒ 已有剧集画面不变 |
| ③ v2 为空 | 旧列 `character_aesthetic` | null | 族 token |
| ④ 全空 | `neutral` | null | 空 |

★ 修饰优先级：新列的显式值 > ② 从 v2 推导出来的 ⇒ 用户在 UI 里选族 + 修饰 = **真叠加**；没选修饰 = 走旧值推导 ⇒ 零回归。

### 降权跨段

note 命中某维 ⇒ 只删**该维所在段**的那一句（族段的维在族 token 里、修饰段的维在修饰 token 里）。
实现口径：把族 + 修饰合成一个 **effective tier**（`dimensions` = 族 ∪ 修饰）后复用既有降权 / 拼接 / 最终拼接预览逻辑 ⇒ 单段场景行为与 B1 之前完全一致。

### UI（单组，不做联动）

角色风格弹窗里两个**并列**下拉：「脸型族」与「修饰（可选）」—— 两者独立、可各自为空、不做级联 / 不做 optgroup。
★ 实例图沿用现有 8 张（3 族 × 男女 + 棱角硬朗 × 男女），本单零生图；UI 上标注哪 2 张是「修饰效果示意」。

## 还没做的（后续单）

- 实例图 8 张（C 单，图由用户在 app 里点 ⇒ 扣费归用户）；剧集页已留展示位。
- 扩到 7 档 + 角色级 `characters.aesthetic_override`（D 单）。
- 换档触发「剔旧 token + 重刷」（E 单，扣费归用户）。

## ⑦ 扩档与角色级 override（2026-12-25 · msg-20261225-019）

| 层 | 存哪 | 管什么 | note 降权 | 落库 prompt |
|---|---|---|---|---|
| 族（3） | `dramas.character_aesthetic_v2` | 脸型 / 肤色族 | ✔ | 不掺 token |
| 修饰（3） | `dramas.character_aesthetic_modifier` | 渲染强度 / 材质修饰 | ✔ | 不掺 token |
| 角色级 override（3） | `characters.aesthetic_override` | 非人角色自己的异化形貌 | ✘（不参与） | 走角色 traits 通道 |

- 新修饰档：`soft-cool`（柔和清冷：句1⇒柔和／句2⇒通透）、`weathered-rough`（沧桑粗粝：句1⇒沧桑／句2⇒粗粝）；
  token 全文见知识库 `claude-memory/projects/huobao-drama-prompt-pipeline.md` 与 PM 回执。
- 异化档（override 候选）：`beastly`（兽化）/ `ghostly`（鬼魅）/ `amorphous`（异形）。
- 非人豁免（029）一字未动；override 是另一条通道。
- 实例图 fixture 跟着档位表走 ⇒ 6 档 × 男女 = 12 张。
