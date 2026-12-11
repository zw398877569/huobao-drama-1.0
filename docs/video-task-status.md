# 视频任务状态与轮询（重启接管 / 兜底对账 / 手动重查）

> ★ 本文档口径来自 PM 单 `msg-20261211-001`（用户 2026-12-11 实机反馈触发）：
> 「三方平台已成功生成，项目里还是 processing，刷新也没用」。

## 0. 根因（一句话）

视频轮询原本是**进程内 in-process 循环**（`backend/src/services/video-generation.ts` 的
`pollVideoTask`，由 `generateVideo` 拉起）⇒ 容器被 CI 重建（部署）时，**正在跑的轮询进程被杀**
⇒ provider 侧照常完成，项目这边再没人去查状态 ⇒ 库里永远停在 `processing`。
而 `GET /videos/:id` 只读本地库 ⇒ **前端刷新无用**。

## 1. 三层自愈（现行口径）

| 层 | 触发时机 | 做什么 | 是否扣费 |
|---|---|---|---|
| ① **重启接管** | 服务启动时扫一次 | 接管库中 `status=processing` 且有 `task_id` 的在飞任务 | 否（只查状态） |
| ② **兜底对账** | 每 **2 分钟**扫一次 | 扫出**超过 3 分钟没更新**的在飞行，查一次 provider 状态并落库 | 否（只查状态） |
| ③ **手动重查** | 用户点「重新查状态」 | 查一次 provider 状态并落库 | 否（只查状态） |

★ 三层**都只查状态，绝不重新生成**。

### 落库规则（与既有成功路径同一套字段）

- provider 侧 `completed` ⇒ `video_url` + `local_path` + `status=completed` + `completed_at`，
  并把视频地址**写回对应的 `storyboard`**（复用 `handleVideoComplete`）。
- provider 侧 `failed` ⇒ `status=failed` + `error_msg`。
- provider 侧还在跑 ⇒ 什么都不写，下一轮再查。
- provider 查询本身出错（HTTP 非 2xx / 非 JSON / 网络失败）⇒ **不写终态**（可能是当前激活配置或
  端点不对，写 `failed` 会误伤用户数据），只记日志、下一轮再试。

## 2. 时间口径（`backend/src/services/video-generation.ts`）

| 常量 | 值 | 依据 |
|---|---|---|
| `VIDEO_POLL_MAX_DURATION_MS` | **120 分钟** | 原值 30 分钟不够用：provider 侧实测排队 8m26s + 推理约 4m，单任务总耗时 12m31s ⇒ 队列再长一点，还在正常排队的任务会被本地判成 `failed` |
| `VIDEO_POLL_MAX_ATTEMPTS` | 720 | 与 2 小时上限配套 |
| `VIDEO_POLL_RECOVER_STALE_MS` | 3 分钟 | 多久没更新就认为「原来的轮询者已经不在了」 |
| `VIDEO_POLL_RECOVER_INTERVAL_MS` | 2 分钟 | 兜底对账周期 |

★ **超时必须是终态**：轮询超时 ⇒ `status=failed` + `error_msg` 写明
「轮询超时: 超过 120 分钟仍未拿到结果 (provider 侧可能还在排队或推理)」，不许静默停在 `processing`。

## 3. 幂等（同一个任务不许被两个轮询者同时轮）

`backend/src/services/video-poll-recovery.ts` 里有一张**进程内认领表**（`task_id → 已认领`）：

- 进程内轮询（`generateVideo` 拉起）与兜底对账**互斥** ⇒ 同一个 `task_id` 只归一个轮询者。
- 进程重启 ⇒ 认领表清空 ⇒ 兜底对账可以重新接管被部署杀掉的那批任务（这正是 ① 层的意义）。

## 4. 手动重查（前端入口）

- 后端：`POST /videos/:id/recheck` ⇒ 查一次 provider 状态并落库。
  ★ 只查状态，**绝不重新生成、绝不扣费**。
- 前端：剧集制作页的分镜卡片上，若该镜最新一条视频任务在库里仍是 `processing`，
  显示「**重新查状态**」按钮（刷新页面后进程内 pending 状态会丢，只有库里的行还在）。
- 提示文案区分两种结果：
  - 「已重新查询: 结果已更新」⇒ provider 侧已完成并已落库
  - 「已重新查询: 对方平台还没有结果」⇒ provider 侧还在跑

## 5. 历史僵尸行（★ 待用户点头）

库里长期停在 `processing` 的老行（最老的到 2026-07-11）**不会**被自动对账碰：
超过任务总预算（2 小时）的行被单列为「历史僵尸行」，只**报数**、不写库。

★ 批量对账这些行（补登记 / 按 provider 实际状态置 `failed`）**必须先得到用户明确点头**才执行
（PM 单 `msg-20261211-001` 的 AC6）。单个镜头的「重新查状态」是用户主动动作，不属于批量清理。

## 6. 已知边界

- `video_generations` 表**没有** `config_id` 列（不新增列）⇒ 兜底对账只能用**当前激活的视频配置**，
  provider 对不上就跳过（`provider_mismatch`）。
- `vidu` 走 webhook（本来就不轮询）、`agnes` 的轮询 URL 需要 provider 侧 `video_id`（表里没存）
  ⇒ 这两个 provider 在兜底对账里被跳过。
