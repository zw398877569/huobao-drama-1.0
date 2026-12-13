---
metadata:
  last_updated: 2026-12-13
  invalid_if: 断言台目录结构或 .github/workflows/assert-suite.yml 被改写
status: active
---

# 断言台怎么跑（msg-20261213-001）

> 一句话：**本地只跑受影响的 1~3 个脚本、只读最后那行 JSON 汇总；全量交给 CI。**

## 为什么这么定

2026-12-12 实测：当天 8 张单的代码改动极小，额度却烧光。主因是【反复跑 69 个断言脚本并读全文输出】——
单脚本 stdout 1.6~8KB / 20~115 行，全量 ≈ 330KB / 5100 行 ≈ 15K token；而每次「读失败输出 → 分析 → 改 → 重跑」
都要重发一整份上下文。全量断言台搬进 CI 后，CI 跑全量不烧 agent 额度。

## 本地（agent 日常）

```bash
# 只跑受影响的脚本（名字可带或不带 .ts 后缀）
scripts/assert/run-selected.sh assert-aspect-ratio assert-canonical-refs-and-labels-20261211-005

# 看有哪些脚本可选
scripts/assert/run-selected.sh --list
```

输出**最后一行是一行 JSON 汇总**，只抽这一行读就行：

```json
{"kind":"assert-suite","mode":"selected","total":2,"passed":2,"failed":0,"cases":{"passed":118,"failed":0,"total":118},"scripts":[{"name":"assert-aspect-ratio.ts","status":"passed","passed":40,"failed":0,"total":40,"duration_ms":912}]}
```

★ **不带参数 = 只打用法并退出**（不会默认跑全量）。

## 失败输出是折叠版

断言失败时默认只给：失败用例名 + 期望 vs 实际 + 第一个错误堆栈，其余用例折叠/截断；
真要细查再加 `--verbose` 看全文：

```bash
scripts/assert/run-selected.sh --all --verbose
```

## 全量（CI 用，别在本地跑）

```bash
scripts/assert/run-selected.sh --all --out /tmp/assert-summary.json
```

- GitHub Actions：`.github/workflows/assert-suite.yml`，**push 到 master 触发**，跑全量 `scripts/assert/*.ts` + backend `tsc --noEmit`，
  结果进 job 状态（红即报警）+ `$GITHUB_STEP_SUMMARY` 汇总表 + artifact（JSON 汇总）。
- ★ 本 workflow **不阻断合并**（是否阻断由 PM 另行拍板），也不改 `deploy.yml` 的镜像构建流程。

## tsc 基线机制

`scripts/assert/tsc-baseline.json` 记着 backend 已知的 20 个历史遗留错误（按文件计数）。
CI 判红的条件只有两个：**出现基线里没有的新文件**，或**某文件错误数超过基线**。
★ 错误清零后删掉 `tsc-baseline.json` ⇒ 自动变严格闸门（任何错误都判红）。

## 『本机专用断言』：标记写在脚本自己身上

有的断言依赖**本机资源**（个人 Obsidian 知识库 `$HOME/Obsidian/claude-memory/**`）⇒ 本地过、CI 上必然失败。
这类用例在**脚本头部**自带一行标记（源）：

```
// ★ 本机专用断言: AC7 口径写进知识库 | 依赖路径: $HOME/Obsidian/claude-memory/projects/huobao-drama-prompt-pipeline.md | 原因: 个人 Obsidian 知识库（CI runner 上不存在）
```

CI 编排层（`runner.mjs`）按这个标记豁免（记 `env_skipped`，**不判红但逐条可见 + 带原因**），
`ci-env-exemptions.json` 只作原因登记与兜底；两边不一致时 runner 会打「豁免清单与脚本标记不一致」告警。
★ 判定逻辑一字未改 —— 只在脚本里多了这行元信息。

★ **流程强制**：新增【本机专用】用例时，标记里**必须同时声明依赖路径**（`依赖路径: <p1,p2>`）。
**不声明依赖路径 ⇒ 该用例不会被豁免、照常判红**（fail-safe：宁可误判红，也不漏判红），
但它也就不是「本机专用」用例了 —— 本地同样会红，等于白标。

## 条件豁免规则（什么时候会 skip）

1. 断言脚本**头部**自带一行标记（这是唯一的**事实来源**）：
   ```
   // ★ 本机专用断言: <用例名> | 依赖路径: $HOME/Obsidian/claude-memory/... | 原因: ...
   ```
2. 编排层（`runner.mjs`）判定：
   - **依赖路径全部不存在** ⇒ 这条用例的失败记 `env_skipped`（不判红，但逐条列出：脚本名 + 依赖路径 + 原因）；
   - **依赖路径还有一条存在** ⇒ 照常判红/判绿（★ 不掩盖真回归）；
   - 脚本没标记 ⇒ 一律判红（编排层清单 `ci-env-exemptions.json` 只是审计镜像，不能单独豁免）。
3. **`--strict`**：不做任何豁免 —— 依赖路径缺失直接判失败。
   ```bash
   scripts/assert/run-selected.sh --all --strict          # 严格模式
   scripts/assert/run-selected.sh assert-xxx --strict       # 单脚本严格模式
   ```
   产物（`assert-summary.json`）里 `strict: true/false` 会写明本次用的哪种模式。
4. `ci-env-exemptions.json` 是**审计镜像**（从脚本标记生成），只用于人读索引 + 漂移告警。
5. ★ **本地跑这几个脚本前**：先确认知识库文件都在（`$HOME/Obsidian/claude-memory/**`）。
   依赖**半缺**（声明的多条路径里只缺一部分）⇒ 按真失败判红、exit 1 —— 这是条件豁免的正确行为，不是 bug；
   想明确表达「缺依赖就是失败」，加 `--strict`（效果等价，且产物里会写明 `strict: true`）。

## 两套「基线」机制（都是为了让 CI 判红＝真回归）

| 机制 | 文件 | 管什么 | 判红条件 |
|---|---|---|---|
| tsc 基线 | `tsc-baseline.json` | backend `tsc --noEmit` 的 20 个历史遗留错误 | 出现基线外的新文件，或某文件错误数超过基线 |
| CI 环境豁免 | `ci-env-exemptions.json` | 依赖**本机资源**（个人知识库等）、CI 上必然失败的断言用例 | 这些用例记 `env_skipped`，不判红但逐条列出 |

★ 两个文件都是**白名单**：白名单里的问题不判红，白名单外的一律判红；错误清零后删掉对应文件即变严格闸门。
★ 分类只发生在 runner 编排层，**69 个断言脚本逐字未改**。

## 谁来验

QA 验收时**不在本地跑全量**，走 CI 的 job 结果（`msg-20261213-001` 的验收单 = `QA_to_PM_msg-20261213-001.json`）。
