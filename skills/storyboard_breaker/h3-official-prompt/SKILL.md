---
name: h3-official-prompt
description: Write MiniMax H3 video generation prompts for T2VA, I2VA, FL2VA, L2VA, and Ref2VA. Use when rewriting multimodal requests into H3 prompt structures, composing integrated_multimodal_description, overall_soundscape, and non_diegetic_music, aligning keyframes, or defining reference labels for images, videos, and audio.
agent: storyboard_breaker
---


# MiniMax H3 官方 Prompt 模板

本 skill 包含 MiniMax 官方发布的视频 prompt 写作规范，是写 `video_prompt` 时的权威参考。

## 优先级

- 与主提示词冲突时，**以主提示词为准** —— 时间轴标签、字段名、输出格式都由项目代码锚定。

---

## TL;DR — 写 `video_prompt` 时

1. **第一行必是 reference 指令**(I2VA / FL2VA / L2VA 各自固定句式)
2. **空一行**
3. **3 个 core 字段**:`integrated_multimodal_description:` / `overall_soundscape:` / `non_diegetic_music:`
4. **时间戳用 `<n>0-3s</n>` 闭合标签**(与项目代码解析一致; 秒数整数 + 字母 s, 不写小数)
5. 自检: 三段 core 字段齐全 + 时间轴标签闭合 + reference 指令在第一行

## 自检

你的 `video_prompt` 输出必须满足: 第一行 reference 指令 + 三个 core 字段 + 闭合时间轴标签。
如果套不进去,说明漏了 reference 指令行 / 缺了 3 个 core 字段 / 时间戳格式错。

## 关键事实(H3 必知)

- H3 时长范围 **4~15s**(项目 clamp 到 4~15, 推荐 5-10s)
- **首帧图像决定视觉风格** — image prompt 要明确风格/构图/光影(下游首帧用)
- I2VA / FL2VA 的 `<Picture 1>` / `<Picture 2>` 引用必须保留在 prompt 里
- `overall_soundscape` 涵盖**整段视频**的环境音,不要拆到每个 shot
- `non_diegetic_music` 角色听不见的音乐(纯旁白/情绪用)
