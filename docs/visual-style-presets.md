# 画风库（VISUAL_STYLES）

> ★ 2026-12-11 用户拍板 D9：新建『聊斋怪谈』preset，并治画风管线的 4 条根因。
> 事实来源：`backend/src/utils/visual-style-prompt.ts`（`VISUAL_STYLES`）。
> 负词表：`backend/src/services/negative-prompt-presets.ts`（`NEGATIVE_PROMPT_PRESETS`）。

## ① preset 结构（一个条目长什么样）

```ts
{
  slug: 'folk-horror',            // 唯一标识
  label: '聊斋怪谈',              // 界面显示名
  hint: '聊斋 / 民间怪谈 / 民俗惊悚', // 一句话说明
  keywords: ['folk-horror', '聊斋', '怪谈'], // drama.style 匹配用
  shotTokens: '…',                 // 镜头图 / 场景图 / 道具图 的画风 token
  characterTokens: '…',            // 角色图的画风 token
  suffix: '',                      // ★ 固定尾巴：默认空（见 §③）
  photorealFamily: false,          // 是否属于"写实家族"
  conflictWords: [...],            // 与该风格相冲的画风词（出现在风格位就要剥）
}
```

## ② 怎么为一个题材新增 preset（照这几步做，不用改判定代码）

1. 在 `VISUAL_STYLES` 里加一条（照上面的结构写全）。
2. `keywords` 要覆盖用户可能写的说法（英文 slug + 中文名 + 口语说法）⇒ `drama.style` 才能匹配上。
3. `shotTokens` / `characterTokens` 写【画面语言】（光线、影调、质感、年代），不要写剧情内容。
4. `conflictWords` 写【与它相冲的画风词】（写实族 + 插画族按需组合）。
5. `suffix` 留空（§③）。
6. 跑断言：`cd backend && npx tsx ../scripts/assert/assert-folk-horror-style-preset-20261211-007.ts`。

★ **新增 preset 不会自动切换任何既有剧集** —— `drama.style` 不动，只有用户在剧集设置里显式选它才生效。

## ③ 固定尾巴不再无条件追加（AC3）

- 旧口径：写实/电影感两个 preset 的 `suffix` 是 `cinematic still, dramatic tension, artistic composition`，
  **无条件**拼到每个 prompt 尾巴 ⇒ 34/34 行最终 prompt 都带同一句，把画面拽回写实电影感。
- 现口径：`suffix` 默认空；画风观感由 `shotTokens` / `characterTokens` 承载（逐字不动 ⇒ 既有 preset 不回退）。
  内容上确实需要这层语义的镜，由**模型环节按内容显式表达**，不由固定尾巴塞。
- 历史参照常量 `LEGACY_CINEMATIC_TAIL` 保留（用于把存量 prompt 里的旧尾巴剥掉）。

## ④ 负词真正送到模型（AC4）

- 生产用的 `grsai` 走 OpenAI 兼容接口，**请求体里没有 negative 字段** ⇒ 拆解侧存下来的
  `negative_prompt` 到了 provider 就没了 ⇒ 那批约束等于没送到模型。
- 现口径：provider **不支持**负词通道时，把负词条目**显式写成正向排除**再送出去
  （`no modern faces, no cartoon style, no extra limbs, no gore …`）⇒ 约束不丢，且不依赖 provider 支不支持。
  支持负词通道的 provider 仍走原生 `negative` 字段（逐字不变）。
- 代码：`backend/src/utils/negative-as-positive.ts`（`buildNegativeAsPositivePhrase` / `injectNegativeAsPositive`）。

## ⑤ 风格 token 的单一来源（AC2）

- 镜头图：画风 token 在**入库前**就随镜头的 image prompt 落库（拆解侧注入），
  生成期**不重复前置**（`composeFinalImagePrompt({ prependTokens: false })`）⇒ 一镜一份。
- 场景图 / 道具图：由 `composeFinalImagePrompt` 前置一次（这俩没有"入库前 prompt"）⇒ 也是一份。
- 两个资产类型各自的 token 都只从 `VISUAL_STYLES` 进管线 ⇒ 画风表改一处，两边同时生效。

断言：`cd backend && npx tsx ../scripts/assert/assert-folk-horror-style-preset-20261211-007.ts`

## ⑥ 新增 preset 时的三个硬约束（2026-12-19 补）

1. **`conflictWords` 必须【精选】，不能整体照抄 `PHOTOREAL_CONFLICT_WORDS` / `ILLUSTRATED_CONFLICT_WORDS`**。
   那两族里含 `'cinematic'` / `'film grain'` / `'photographic'` / `'anime'` / `'hand-painted illustration'`，
   而新画风自己的 token 很可能正好带这些词（例：`semi_realistic_2_5d` 带 `instead of photographic skin`、
   `anime-influenced`；`game_cinematic_cg` 带 `game-cinematic` / `35mm film grain`）
   ⇒ 照抄 = 预设把自己的风格词剥掉（剥词按词边界匹配，`game-cinematic` 会被剥成 `game-`）。
   断言：`assert-add-two-visual-style-presets-20261219-003.ts` 用真实的 `stripConflictingStyleWords()` 判【自指不剥】。
2. **`cinematic` 是提示词质量清单（SLOP）里的词**（`backend/src/services/prompt-quality.ts`）。
   拆解入库前那一步会过 `applyQualityChecklist(image)` ⇒ 落库的镜头 image_prompt 里 `game-cinematic` 会变成 `game-`；
   但生成期前置的是**完整 token** ⇒ 真正发给 provider 的提示词里仍带完整短（`composeFinalImagePrompt`）。
3. **中文标签里带 '写实' / '厚涂' 这类既有 keywords 的字** ⇒ 用中文标签当 `drama.style` 会被先到的既有预设抢走
   （`resolveVisualStyle` 按数组顺序先命中先赢，`'写实'` 在 `realistic`、`'厚涂'` 在 `oil_impasto`）。
   ★ 界面下拉存的是 **slug**（`frontend/app/pages/index.vue` 的 `:value` = `s.slug`）⇒ 正常路径不受影响。
   ★ 004 起：两条新预设的 slug / 中文名 / keywords 全部改成【不含任何既有 keyword 作子串】的写法。
4. **★【两套剥词口径，不同源】(2026-12-20 实测，msg-20261219-004)** ——
   - **落库路径**（`storyboard-tools.ts:373/526` → `applyQualityChecklist` → `services/prompt-quality.ts`）
     跑的是**提示词质量清单**（SLOP 词表：`cinematic` / `beautiful` / `zoom in` / `soft lighting` …）
     + 落库文本里带的画风 token。
   - **生成期**（`composeFinalImagePrompt` / `prepareStyleSlot` → `stripConflictingStyleWords`）
     跑的是**各预设自己的 `conflictWords`**（逐风格独立那张表）。
   - ★ 两张表**不是同一套** ⇒ 只验生成期那张表会漏掉落库那一步（003 就漏在这儿：
     `game-cinematic` 在落库时被削成 `game-`，而 provider 侧拿到的是完整 token ⇒ 库里是脏的）。
   - ⇒ **加画风时的硬要求**：token 不能含**任一张表**里的词（子串判定）——
     `styleWordLexicon()`（全局词表 = 全部预设的 keywords + 全部 conflictWords）∪
     提示词质量清单（`getSlopRules()`）。断言：`assert-fix-visual-style-preset-selfstrip-and-keyword-collision-20261219-004.ts`。
   - ★ 本期**不统一这两套口径**（动它会影响既有 22 条的落库文本，回归面大）⇒ 取舍记在交付回执的【遗留观察】。

### 现有 22 条（2026-12-19 起）

| slug | label | 适合题材 |
|---|---|---|
| `2_5d_thick_paint` | 2.5D 漫改 | 半写实厚涂 / 2.5D 漫改向 / 厚涂笔触 / 棱角分明的骨相 |
| `game_movie_cg` | 游戏电影CG | 3D CGI 游戏电影 / 脏锈工业 / 青橙对撞 / 胶片颗粒 |

★ 这两条**不绑模型**（2026-12-19 用户拍板）：预设只描述画面风格，出图模型仍由剧集/用户单独选。
措辞原文（用户已认可的验证提示词）留档：`docs/visual-style-preset-reference-prompts-20261219.md`。

## ⑦ 分组与新增 4 个预设（2026-12-25 · msg-20261225-017）

### ⑦-1 分组字段（`group`）
- `VisualStyleDefinition` 新增可选字段 `group?: string`，取值只有三类：**二维动画 / 三维与仿真 / 艺术与特殊**。
- ★ **只影响下拉分段显示**（剧集风格弹窗的画风下拉按组分段），**不参与任何判定**：
  画风解析（`resolveVisualStyle`）、token 注入、相冲词剥词、样例图生成一律只认 slug。
- ★ **新增预设永远追加在数组末尾** ⇒ 既有的解析顺序 / 回落顺序（`VISUAL_STYLES[0]` = 写实）一个字不变。

| slug | label | group |
|---|---|---|
| **二维动画** | | |
| anime | 动漫 | 二维动画 |
| ghibli | 吉卜力 | 二维动画 |
| comic | 美式漫画 | 二维动画 |
| guoman | 国漫 | 二维动画 |
| cel_flat | 平涂赛璐璐 | 二维动画 |
| korean_webtoon | 韩漫风 | 二维动画 |
| chibi_comedy | Q版沙雕漫 | 二维动画 |
| **三维与仿真** | | |
| realistic | 写实 | 三维与仿真 |
| cinematic | 电影感 | 三维与仿真 |
| shaw | 邵氏老港片 | 三维与仿真 |
| republic_bw | 民国黑白片 | 三维与仿真 |
| neon_hk | 港风霓虹夜 | 三维与仿真 |
| noir | 暗黑写实 | 三维与仿真 |
| animation_3d | 3D 动画 | 三维与仿真 |
| film_retro | 复古胶片写真 | 三维与仿真 |
| folk-horror | 聊斋怪谈 | 三维与仿真 |
| game_movie_cg | 游戏电影CG | 三维与仿真 |
| **艺术与特殊** | | |
| ink | 水墨 | 艺术与特殊 |
| watercolor | 水彩 | 艺术与特殊 |
| dunhuang | 敦煌壁画 | 艺术与特殊 |
| paper_cut | 剪纸皮影 | 艺术与特殊 |
| oil_impasto | 油画厚涂 | 艺术与特殊 |
| woodcut | 黑白版画 | 艺术与特殊 |
| 2_5d_thick_paint | 2.5D 漫改 | 艺术与特殊 |
| cyberpunk | 赛博朋克 | 艺术与特殊 |
| pixel_art | 像素艺术 | 艺术与特殊 |

### ⑦-2 本次新增的 4 个预设（token 逐字定稿）

### 韩漫风（`korean_webtoon`）

- **组**：二维动画
- **hint**：韩式条漫 / 甜宠 / 奇幻 / 都市恋爱
- **keywords**：`korean_webtoon、韩漫风、韩漫、韩式漫画、条漫、korean webtoon、manhwa、webtoon`
- **shotTokens**：`korean webtoon illustration, airy delicate brush strokes, glossy pastel romance palette, soft bloom highlights, manhwa panel staging`
- **characterTokens**：`korean webtoon character, slender elegant proportions, fine confident brush strokes, luminous glassy eyes, dewy rosy complexion`
- **suffix**：`korean webtoon finish, delicate brush accents`
- **photorealFamily**：`false`（四个新预设都不是写实家族）
- **conflictWords**：写实/摄影/电影感族 + 逐条精选的互斥画风词（写实族 36 词 + 本风格专属互斥词）

### Q版沙雕漫（`chibi_comedy`）

- **组**：二维动画
- **hint**：搞笑 / 日常 / 吐槽 / 职场喜剧
- **keywords**：`chibi_comedy、Q版沙雕漫、Q版、沙雕漫、搞笑漫画、chibi、silly comedy cartoon`
- **shotTokens**：`chibi comedy cartoon, oversized round head proportions, simplified rubbery silhouettes, flat pastel fills, playful comic staging`
- **characterTokens**：`chibi comedy character, huge round head, tiny stubby body, dot bead eyes, bright primary color blocks`
- **suffix**：`chibi comedy finish, clean flat pastel blocks`
- **photorealFamily**：`false`（四个新预设都不是写实家族）
- **conflictWords**：写实/摄影/电影感族 + 逐条精选的互斥画风词（写实族 36 词 + 本风格专属互斥词）

### 赛博朋克（`cyberpunk`）

- **组**：艺术与特殊
- **hint**：科幻 / 未来都市 / 义体改造 / 霓虹夜
- **keywords**：`cyberpunk、赛博朋克、赛博、霓虹赛博、未来都市、义体、cyber punk`
- **shotTokens**：`cyberpunk neo tokyo scene, rain sheened neon reflections, holographic ad projections, chrome and acrylic hardware, magenta and teal color grading`
- **characterTokens**：`cyberpunk character design, chrome cybernetic implants, neon rim light, layered techwear silhouette, high contrast teal and magenta palette`
- **suffix**：`cyberpunk neon finish, wet reflective surfaces`
- **photorealFamily**：`false`（四个新预设都不是写实家族）
- **conflictWords**：写实/摄影/电影感族 + 逐条精选的互斥画风词（写实族 36 词 + 本风格专属互斥词）

### 像素艺术（`pixel_art`）

- **组**：艺术与特殊
- **hint**：复古游戏 / 像素 RPG / 独立游戏
- **keywords**：`pixel_art、像素艺术、像素、像素风、8bit、16bit、retro game art`
- **shotTokens**：`pixel art scene, low resolution color blocks, visible dithered pixel grid, chunky stepped pixel sprite edges, limited retro game palette`
- **characterTokens**：`pixel art character sprite, chunky square pixels, small sprite proportions, hard stepped pixel outlines, scarce limited color palette`
- **suffix**：`pixel art finish, crisp pixel grid`
- **photorealFamily**：`false`（四个新预设都不是写实家族）
- **conflictWords**：写实/摄影/电影感族 + 逐条精选的互斥画风词（写实族 36 词 + 本风格专属互斥词）

### ⑦-3 样例图一键生成（缺样例图时）
- 入口：剧集风格弹窗里【当前选中的风格】没有样例图时出现「生成该风格样例图（会扣费）」；
- 通道：既有 `POST /images`（`image_type=style_thumbnail` + `style=<slug>` + 固定主体提示词），
  **不新增端点、不新增表、不改样例图落库口径**；
- ★ **不重复扣费**：同 slug **在跑**（status=processing）⇒ 只轮询复用；**15 分钟内刚出过一张** ⇒ 复用它，
  都不再 POST（后端那个 15 分钟幂等兜底只覆盖镜头帧，样例图没有 storyboard_id ⇒ 前端自己做这个窗口）；
- ★ **扣费动作由用户点按触发**，本单零生成零扣费。

### ⑦-4 硬约束（新增预设时照这几条走）
- **不得与既有预设撞车**：新 token 的逗号分段与既有 26 条零重复（离线断言机械比对）。
- **token 必须自带该风格特征**（像素艺术 ⇒ 像素化 / 低分辨率色块 / 点阵边缘），不能是通用词堆砌。
- **词表不要撞守卫**：token 里避免出现 `alias` 子串（别名链路守卫按子串扫 backend/src）——
  像素美术要表达「锯齿边缘」用 `stepped pixel`，不要写 `aliased`。
