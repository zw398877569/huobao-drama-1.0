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
