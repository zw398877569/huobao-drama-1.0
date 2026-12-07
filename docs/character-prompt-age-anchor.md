# 角色立绘 Prompt · 年龄锚点口径（年龄信号 / 皮肤质感）

> 生效单：PM 单 `msg-20261207-028`（2026-12-07 用户拍板）
> 定义位置：`backend/src/constants/age-anchor.ts`

## 一句话

年龄锚点拆成两个维度：**年龄信号**（默认注入）与**皮肤质感**（默认**不注入**）。皮肤质感词全局不再出现在立绘 prompt 里。

## 为什么拆

剧集 32《聊斋-画皮》角色『画皮女』（`characters.id=88`）自己的设定是
『翠色鬼面，皮肤如浸水青布，满口锯齿』，但年龄锚点注入的
『firm skin, full facial volume, no obvious wrinkles, youthful vitality』
会直接压过她自己的设定 —— 用户诉求是『人物要凶，不要被和谐成美颜脸』。

根因是老的年龄锚点把两件不同的事混在一条 token 里：

| 维度 | 含义 | 处理 |
|---|---|---|
| **年龄信号** | 年龄本身带来的形体信号：皱纹 / 法令纹 / 发际线 / 轮廓 / 眼神 / 下颌线 | **默认注入** |
| **皮肤质感** | 皮肤质感与健康度：紧致 / 饱满 / 无明显皱纹 / 年轻有活力 / 皮肤松弛 | **默认不注入** |

2026-12-07 用户拍板：**全局去掉皮肤质感词**（不是只对非人角色豁免）——
判据容易扯皮，而且真人角色的写实图本来就有皮肤质感，写出来是废话。

## ★ 硬约束：不能整段删空

只摘『皮肤质感』那一类，**年龄信号词必须保留**。否则
20-29 / 30-39 / 40-49 / 50-59 四档会塌成同一句，人物年龄感直接消失
（这比原问题更严重，属回归）。

断言 `scripts/assert/assert-age-anchor-skin-texture-028.ts` 会离线校验
四档最终锚点**两两不等**，并逐档校验年龄信号词仍在。

## 四档定义（默认注入 = `ageSignalTokens`）

| 档位 | slug | 默认注入的年龄信号 | 皮肤质感（默认关） |
|---|---|---|---|
| 20-29 | `young_adult` | 清晰轮廓, 下颌线紧致 | 紧致肌肤, 饱满面部脂肪, 无明显皱纹, 年轻有活力 |
| 30-39 | `early_adult` | 轻微眼角纹, 下颌线紧致, 成熟干练 | 皮肤饱满微失弹性 |
| 40-49 | `middle_age` | 明显法令纹, 眼角纹加深, 发际线稳定, 沉稳气质 | 皮肤微松弛 |
| 50-59 | `mature` | 深刻皱纹, 花白或灰白发丝, 眼神深邃, 长者气质 | 皮肤松弛明显 |

★ 两处需要留痕的判断（PM 未在枚举里点名，按语义归位，如口径不同改常量即可）：

- `皮肤松弛明显`（50-59）归入**皮肤质感**维度（默认关）—— 与 `皮肤微松弛` / `皮肤饱满微失弹性` 同类。
- `长者气质`（50-59）保留在**年龄信号**位 —— 属气质/年龄态，不是皮肤质感。
- 20-29 档按纯减法只剩 `清晰轮廓`；为保四档可辨，保留清单里的 `下颌线紧致` 仍在信号位。

## 开关（留后路）

```ts
export const SKIN_TEXTURE_ANCHOR_ENABLED = false   // 默认关
export function composeAgeAnchorTokens(range, opts?: { skinTexture?: boolean }): string
export function getAgeAnchorTokens(text, opts?: { skinTexture?: boolean }): string
```

- `SKIN_TEXTURE_ANCHOR_ENABLED = false` ⇒ 默认只注入 `ageSignalTokens`。
- 打开时**逐字**返回 `legacyAnchorTokens`（= 本单改动前的老锚点字符串）⇒ 不会出半新半旧的混合文本。
- 单点开启：`getAgeAnchorTokens(text, { skinTexture: true })`。

★ **不做 UI 开关**：开关状态要持久化就得改 DB schema，而本单【不改 schema、不加端点】。
现在实现为**代码级集中开关 + 调用侧可选参数**；将来要开回来改一个常量即可，不用重写词表。

## 影响面

- **注入点**：`backend/src/routes/characters.ts` 的 `imagePrompt` 拼接
  （`aestheticTokens + faceArchiveTokens + ageAnchorTokens` 三段并列）。
  ★ 本单**没改 characters.ts** —— 口径变化全在常量模块内（默认值变化 ⇒ 调用侧零改动）。
- **年龄解析逻辑不变**：`parseAgeFromAppearance()` / `DEFAULT_AGE = 35` /
  `getAgeRangeForAge()` 一个字没改（怎么读出年龄、没读出用默认值 —— 都不动）。
- **视频链路不受影响**：视频生成链路（`video-generation.ts` 等）没有 age-anchor 引用。
- **不碰**：角色美学（`drama.character_aesthetic`）、画风预设、角色原文描述、
  库里任何字段（含 `characters.appearance_permanent` / `storyboards.image_prompt`）、
  三视图布局 / 背景约束 / 安全尾等 prompt 其它固定块。
- **不自动重生成**存量角色图 —— 已生成的图不会因为本单变化。

## 离线验证

```bash
cd backend && npx tsx ../scripts/assert/assert-age-anchor-skin-texture-028.ts
```

断言零 HTTP、零 DB、零生图请求，覆盖：皮肤质感词全局不再注入 / 年龄信号逐档仍在 /
四档两两不等 / 非人角色自身设定逐字保留 / 真人角色仍带年龄信号 / 口径留痕（本文件 + 知识库）。
