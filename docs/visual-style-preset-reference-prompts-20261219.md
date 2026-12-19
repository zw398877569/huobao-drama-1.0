# 画风预设 · 已认可的验证提示词原文留档（2026-12-19）

> ★ msg-20261219-003 AC6【提示词留档】：把【用户已认可的最终版提示词原文】存进项目，便于复现 / 再调。
>
> **来源**：用户 2026-12-19 用 `gpt-image-2.5` 直连 grsai 网关（绕开项目画风注入层）反复实跑验证，
> 出图后由用户确认效果。原文当时写在生产机 `mac@192.168.3.16` 的 `/tmp/q_2d_c.txt` 等文件里，
> 这里逐字留档（**一字未改**，包括标点与大小写）。
>
> **对应的两张画风预设**（措辞直接取自下面的原文）：
>
> | 预设 | slug | 采用的是哪几篇原文 |
> |---|---|---|
> | 半写实厚涂（2.5D 漫改向） | `semi_realistic_2_5d` | `q_2d_c` / `q_2d_d`（用户确认「这回像了」+「人物棱角更鲜明」后的最终版） |
> | 游戏电影CG（爱死机向） | `game_cinematic_cg` | `q_ldr_c` / `q_ldr_d`（在 `p_ldr_a` / `p_ldr_b` 的风格串上加了风格化/雕塑化措辞，解决「人物太像真人」） |
>
> **验证图**：`~/Documents/aicg-collab/discuss/画风验证图/`（本地留档）与生产机 `static/images/`
> （`style-2d-a/b/c/d-20261219-*.png`、`style-ldr-a/b/c/d-20261219-*.png`）。
>
> **怎么复现**：直连 grsai 网关调 `gpt-image-2.5`，提示词 = 下面原文逐字（不改写、不加前后缀），
> 出图效果应与验证图一致。想再调时改这里 ⇒ 改完同步回 `VISUAL_STYLES` 的 token（唯一事实源是
> `backend/src/utils/visual-style-prompt.ts`）。

---

## ① 半写实厚涂 · `q_2d_c`（画廊背景 · 用户认可的最终版）

```
2.5D semi-realistic character illustration: a young woman with a short black bob and sunglasses pushed up on her head, thin gold earrings and a fine gold key pendant, wearing a burgundy sleeveless high-neck top and high-waisted dark trousers, standing in a clean modern gallery hall, white walls, framed dark fantasy artworks behind her.
Art style: 2.5D anime-influenced semi-realistic illustration, painterly thick-paint impasto rendering with visible sculpted brush strokes, stylized angular character design, strong defined bone structure, sharp cheekbones and jawline, crisp planar shapes, dimensional volumes cut by hard rim light, hand-painted surface texture instead of photographic skin.
Lighting: soft diffused indoor daylight plus a crisp rim light carving the silhouette, gentle bounce fill, subtle warm ambient, no flat frontal light.
Camera: 85mm equivalent, medium shot, shallow depth of field, eye level.
Finish: muted low-saturation palette with navy and burgundy accents, cool grey walls, visible brush grain, high-detail painted illustration.
Constraints: 2.5D painted illustration, semi-realistic with stylized angular features, not photorealistic, not a 3D render, not anime line art, not flat cel shading, not an oil painting on canvas, no text, no watermark, no logo.
```

## ② 半写实厚涂 · `q_2d_d`（纯底半身 · 用户认可的最终版）

```
2.5D semi-realistic character illustration: bust portrait of a young woman with a short black bob, sunglasses pushed up on her head, thin gold earrings and a fine gold key pendant, wearing a burgundy sleeveless high-neck top, plain soft grey backdrop.
Art style: 2.5D anime-influenced semi-realistic illustration, painterly thick-paint impasto rendering with visible sculpted brush strokes, stylized angular character design, strong defined bone structure, sharp cheekbones and jawline, crisp planar shapes, dimensional volumes cut by hard rim light, hand-painted surface texture instead of photographic skin.
Lighting: soft diffused studio daylight plus a crisp rim light carving the silhouette, gentle bounce fill, subtle warm ambient, no flat frontal light.
Camera: 85mm equivalent, medium close-up, shallow depth of field, eye level.
Finish: neutral low-saturation palette, visible brush grain, clean high-detail painted illustration.
Constraints: 2.5D painted illustration, semi-realistic with stylized angular features, not photorealistic, not a 3D render, not anime line art, not flat cel shading, not an oil painting on canvas, no text, no watermark, no logo.
```

## ③ 游戏电影CG · `p_ldr_a`（男 · 管道间 · 风格串一字未改的对照版）

```
High-end 3D CG character portrait of a man in his forties, weathered square face, short greying stubble, wearing a torn canvas work jacket with a respirator strap, standing in a rusted industrial pipe gallery.
Visual style: high-budget 3D CGI render, photorealistic skin pores and fabric weave, volumetric haze, scratched and rusted metal surfaces, gritty used-future industrial sci-fi.
Lighting: cold cyan rim light from a failing overhead panel, one warm sodium-vapour practical deep in the background, deep shadow, high contrast.
Camera: 85mm lens, medium close-up, shallow depth of field, slight low angle.
Finish: subtle 35mm film grain, mild chromatic aberration, desaturated teal-and-rust palette.
Constraints: photorealistic 3D render, not a painting, not anime, not comic, no text, no watermark, no logo, no extra limbs, no plastic skin.
```

> ★ 这一篇证明**风格串本身稳定**（只换角色与场景，画风没飘）；用户反馈「人物太像真人」⇒ 才有下面 ⑤/⑥ 的风格化版。

## ④ 游戏电影CG · `p_ldr_b`（女 · 地铁隧道 · 风格串一字未改的对照版）

```
High-end 3D CG character portrait of a young woman in her twenties, short dark hair, a smear of grease on her cheek, wearing a battered mechanical suit with an open collar, crouching in a derelict subway tunnel with dead fluorescent lights overhead.
Visual style: high-budget 3D CGI render, photorealistic skin pores and fabric weave, volumetric haze, scratched and rusted metal surfaces, gritty used-future industrial sci-fi.
Lighting: cold cyan rim light from a failing overhead panel, one warm sodium-vapour practical deep in the background, deep shadow, high contrast.
Camera: 85mm lens, medium close-up, shallow depth of field, slight low angle.
Finish: subtle 35mm film grain, mild chromatic aberration, desaturated teal-and-rust palette.
Constraints: photorealistic 3D render, not a painting, not anime, not comic, no text, no watermark, no logo, no extra limbs, no plastic skin.
```

## ⑤ 游戏电影CG · `q_ldr_c`（男 · 管道间 · ★ 预设采用的这一版）

```
High-end 3D CG character portrait of a man in his forties, angular square jaw, strong defined cheekbones, short greying stubble, wearing a torn canvas work jacket with a respirator strap, standing in a rusted industrial pipe gallery.
Visual style: high-budget 3D CGI game-cinematic character render, stylized angular facial proportions, sculpted planes, clean stylized features, stylized skin shading with sculpted form instead of real photographic pores, volumetric haze, scratched and rusted metal surfaces, gritty used-future industrial sci-fi.
Lighting: cold cyan rim light from a failing overhead panel, one warm sodium-vapour practical deep in the background, deep shadow, high contrast, half the face in shadow.
Camera: 85mm lens, medium close-up, shallow depth of field, slight low angle.
Finish: subtle 35mm film grain, mild chromatic aberration, desaturated teal-and-rust palette.
Constraints: stylized 3D CGI character render, game-cinematic, not a photorealistic human photo, not photorealistic skin, not a painting, not anime, not comic, no text, no watermark, no logo, no extra limbs.
```

## ⑥ 游戏电影CG · `q_ldr_d`（女 · 地铁隧道 · ★ 预设采用的这一版）

```
High-end 3D CG character portrait of a young woman in her twenties, angular jawline, short dark hair, a smear of grease on her cheek, wearing a battered mechanical suit with an open collar, crouching in a derelict subway tunnel with dead fluorescent lights overhead.
Visual style: high-budget 3D CGI game-cinematic character render, stylized angular facial proportions, sculpted planes, clean stylized features, stylized skin shading with sculpted form instead of real photographic pores, volumetric haze, scratched and rusted metal surfaces, gritty used-future industrial sci-fi.
Lighting: cold cyan rim light from a failing overhead panel, one warm sodium-vapour practical deep in the background, deep shadow, high contrast, half the face in shadow.
Camera: 85mm lens, medium close-up, shallow depth of field, slight low angle.
Finish: subtle 35mm film grain, mild chromatic aberration, desaturated teal-and-rust palette.
Constraints: stylized 3D CGI character render, game-cinematic, not a photorealistic human photo, not photorealistic skin, not a painting, not anime, not comic, no text, no watermark, no logo, no extra limbs.
```

---

## ★ 三个坑（加预设前必看，见 `docs/visual-style-presets.md` §⑥）

1. **`conflictWords` 必须精选**：`PHOTOREAL_CONFLICT_WORDS` / `ILLUSTRATED_CONFLICT_WORDS` 两族里
   含 `'cinematic'` / `'film grain'` / `'photographic'` / `'anime'` / `'hand-painted illustration'`，
   而本单两条新预设的 token 恰好带 `game-cinematic` / `35mm film grain` / `instead of photographic skin` /
   `anime-influenced` ⇒ 整体照抄 = 预设把自己的风格词剥掉。
2. **`cinematic` 会被提示词质量清单剥掉**：SLOP 规则里有 `cinematic`（`backend/src/services/prompt-quality.ts`），
   拆解入库前那一步会过 `applyQualityChecklist(image)` ⇒ 落库的镜头 image_prompt 里
   `game-cinematic` 会变成 `game-`（生成期前置的是完整 token ⇒ 真正发给 provider 的提示词里仍带完整短）。
3. **中文标签含 '写实' / '厚涂'**：`resolveVisualStyle` 的 keywords 是「按数组顺序先命中先赢」，
   `'写实'`（realistic）和 `'厚涂'`（oil_impasto）都在既有表里 ⇒ 用中文标签当 `drama.style` 会被它们抢走；
   ★ 界面下拉存的是 **slug**（`frontend/app/pages/index.vue` 的 `:value` = `s.slug`）⇒ 正常路径不受影响。

---

## §⑤ 004 返工记录（2026-12-20）：落库自剥 + keywords 互抢 ⇒ 措辞与命名的改动

> ★ msg-20261219-004（003 返工）。003 验收后 QA 用生产函数实跑复现两处**实现偏差**
> （003 的 AC2「自指不剥」/ AC5「解析唯一」只验了一半）：
>
> ① **落库路径自剥** —— 两条预设的 token 自带全局相冲词 ⇒ 落库那步
>    （`backend/src/agents/tools/storyboard-tools.ts:373/526` 的 `applyQualityChecklist`）
>    会削掉它们 ⇒ **落库文本与实际发给 provider 的 token 不一致**（库里是脏的）。
>    实测：`game-cinematic` → `game-`（`cinematic` 在提示词质量清单里）。
> ② **中文名被既有预设抢** —— `resolveVisualStyle('半写实厚涂')` 返回 `realistic`
>    —— 因为 `'写实'`（realistic 的 keyword）是 `'半写实厚涂'` 的子串，
>    而匹配口径是「按 VISUAL_STYLES 遍历顺序先命中先赢」（既有的排在前面）。
>
> ⇒ 修法（**只改预设内容，不动两套剥词机制本身**）：token 换【等义措辞】+ slug / label / keywords 去互抢。

### ⑤.1 token 措辞：旧 → 新（等义，画面观感不变）

| 预设 | 旧（003） | 新（004） | 为什么必须换 |
|---|---|---|---|
| 半写实厚涂 | `anime-influenced semi-realistic illustration` | `animation-influenced semi-real illustration` | `anime` ⊂ `anime-influenced`（全局词表里的词）；`realistic` ⊂ `semi-realistic` |
| 半写实厚涂 | `hand-painted surface texture instead of photographic skin` | `painted surface texture instead of photo-real skin` | `photographic` ⊂ 原句；`hand-painted` 还是【水彩】preset 的 keyword |
| 游戏电影CG | `game-cinematic character render` | `game-movie character render` | ★ `cinematic` 是 SLOP 词 ⇒ **落库那步实测被削成 `game-`** |
| 游戏电影CG | `instead of real photographic pores` | `instead of photo-real skin pores` | `photographic` ⊂ 原句 |
| 游戏电影CG | `subtle 35mm film grain` | `subtle 35mm analog grain` | `film grain` ⊂ 原句；`film` 还是【电影感】preset 的 keyword |

★ 上面 ①~⑥ 六篇**原文一字未改**（那是用户已认可的出图输入）；本节记的是【预设 token】为了不被剥词而做的等义改写。
★ 改写后两条 token 都不含任何全局相冲词（`styleWordLexicon()` 全表 + 提示词质量清单全表，子串判定）⇒ 落库文本与 provider 实收 token 一致。

### ⑤.2 slug / label / keywords 改名（互抢）

| | 旧（003） | 新（004） | 为什么必须换 |
|---|---|---|---|
| 厚涂 slug | `semi_realistic_2_5d` | `2_5d_thick_paint` | 旧 slug 含 `realistic`（realistic 的 keyword）⇒ keywords 路径会被抢 |
| 厚涂 中文名 | `半写实厚涂` | `2.5D 漫改` | `半写实厚涂` 含 `写实`（realistic）与 `厚涂`（oil_impasto）⇒ 中文名一定被抢 |
| 厚涂 hint | `2.5D 漫改 / 半写实人物 / 厚涂笔触 / 棱角分明的骨相` | `半写实厚涂 / 2.5D 漫改向 / 厚涂笔触 / 棱角分明的骨相` | ★ `半写实厚涂` 挪进 hint（hint 不参与匹配）⇒ 界面照样显示得到 |
| 游戏CG slug | `game_cinematic_cg` | `game_movie_cg` | 旧 slug 含 `cinematic`（电影感的 keyword） |
| 游戏CG keyword | `爱死机` | `末世工业游戏CG` | IP 词不进产品代码（PM 口径）⇒ 换中性描述，按中文名搜照样搜得到 |

★ 生产库核对（2026-12-20 只读）：**没有任何剧集在用这两个旧 slug** ⇒ 改名不会让谁的剧集画风掉回写实。
