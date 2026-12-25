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

## 还没做的（后续单）

- 实例图 8 张（C 单，图由用户在 app 里点 ⇒ 扣费归用户）；剧集页已留展示位。
- 扩到 7 档 + 角色级 `characters.aesthetic_override`（D 单）。
- 换档触发「剔旧 token + 重刷」（E 单，扣费归用户）。
