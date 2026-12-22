# prompt-references · 官方提示词参考原文（人读，不进提示词）

这些文件是 **MiniMax H3 / 宫格图** 官方提示词规范的原文备份，仅供人工查考。

## ⚠️ 重要：它们不会被注入到 agent 提示词里

`backend/src/agents/skills.ts` 的 `loadAgentSkills()` **只加载 `skills/<agent>/.../SKILL.md`**，
同目录下的其它 `.md` 一律不加载（`skills.ts:9` 注释：「跳过: 非 SKILL.md 命名的辅助文件」）。

agent 也没有「读文件」工具（工具集是业务工具：script/extract/storyboard 那些），
所以任何「先读 xxx.md」的指令都是**不可执行**的 —— 2026-12-22 清理时已把这类死指令从 SKILL 里删掉。

## 文件清单

| 文件 | 来源 | 说明 |
|---|---|---|
| `fl2va.md` | 原 `skills/storyboard_breaker/h3-official-prompt/fl2va.md` | T2VA / I2VA / FL2VA / L2VA 四类 prompt 完整结构 |
| `ref2va.md` | 原 `skills/storyboard_breaker/h3-official-prompt/ref2va.md` | R2V 多图参考模式规范（detailed_description / analysis / 6 段） |
| `grid-character-prompt.md` | 原 `skills/grid_prompt_generator/reference/character-prompt.md` | 角色图提示词模板 |
| `grid-scene-prompt.md` | 原 `skills/grid_prompt_generator/reference/scene-prompt.md` | 场景图提示词模板 |
| `grid-shot-prompt.md` | 原 `skills/grid_prompt_generator/reference/shot-prompt.md` | 宫格图提示词模板 |

## 项目里真正生效的约定在哪

- **Agent 提示词**：`backend/src/agents/index.ts` 的 `DEFAULT_PROMPTS`（代码单一事实源）
  → 运行时若 `agent_configs.system_prompt` 非空则覆盖它；设置页「恢复默认」= 把代码默认写回 DB
- **Agent 补充**：`skills/<agent_type>/**/SKILL.md`（只写补充项，冲突以主提示词为准）
- **分部拆解（step1/step2）模板**：`backend/src/prompt-templates/*.ts`（设置页「分部拆解 step1/step2」可只读查看）
- **video_prompt 时间轴/五维字段**：由代码层拼装（`agents/tools/storyboard-tools.ts` + `utils/video-camera-timeline.ts`）

如需把这里的某段规范变成生效规则，正确做法是**提炼成规则写进上面的 SKILL.md 或主提示词**，而不是让 agent 去"读文件"。
