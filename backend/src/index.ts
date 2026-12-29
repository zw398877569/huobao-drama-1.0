// 全局 undici dispatcher (2026-09-21):
//   LLM API 偶发 5 分钟无响应 → undici headersTimeout 报 UND_ERR_HEADERS_TIMEOUT
//   (Minimax-M3 拆解剧情 + tools schema 大,首次调用 streaming 响应偏慢).
//   undici 默认 headersTimeout=300000 (5 分钟). 提高到 10 分钟容忍上游慢响应.
//   任何 fetch (包括 @ai-sdk/* / Mastra / node-fetch) 自动走这个 dispatcher.
// undici 装成 npm 依赖了 (backend/package.json), 正常 import 即可
import { Agent, setGlobalDispatcher } from 'undici'
setGlobalDispatcher(new Agent({
  headersTimeout: 10 * 60 * 1000,  // 10 分钟
  bodyTimeout: 10 * 60 * 1000,
}))

// 一次性 LLM 请求 + 响应 debug 日志:
//   写三个文件 (QA msg-20261010-006 ISSUE-024 加 response log):
//     /app/data/llm-debug-meta.log  — 每请求/响应一行 meta (小, <300B)
//     /app/data/llm-debug-body.log  — 每请求完整 body (多 KB-MB, 含 messages 文本 + tools schema)
//     /app/data/llm-debug-resp.log  — 每响应 meta 一行 + 完整 response body (max 50KB truncate, 防膨胀)
//   用法: docker exec huobao-drama-1.0 tail -f /app/data/llm-debug-{meta,body,resp}.log
//   关闭: DEBUG_LLM_FILE_META/DEBUG_LLM_FILE_BODY/DEBUG_LLM_FILE_RESP 任一设空值, 或问题定位完删代码.
// ★ msg-20261219-001: llm-debug-* 改成【按天切】(每天一份 dated 文件, 保留期由脚本清)
//   ★ 坑: 不能在外部进程里 rename 一个正被本进程持有的文件 (POSIX 下写入会继续落进被改名的 inode)
//     ⇒ 轮转必须由持有 fd 的这侧做 ⇒ 这里直接按天写各自的 dated 文件 (不丢行的等价做法)
import { RotatingDailyFile } from './utils/llm-debug-rotate.js'
// ★ Sprint 57 T3: health 的构建标识格式化 (与前端同格式, 统一 UTC)
import { formatBuildStamp } from './utils/response.js'
const DEBUG_LLM_FILE_META = process.env.DEBUG_LLM_FILE_META ?? '/app/data/llm-debug-meta.log'
const DEBUG_LLM_FILE_BODY = process.env.DEBUG_LLM_FILE_BODY ?? '/app/data/llm-debug-body.log'
const DEBUG_LLM_FILE_RESP = process.env.DEBUG_LLM_FILE_RESP ?? '/app/data/llm-debug-resp.log'
const metaLogger = DEBUG_LLM_FILE_META ? new RotatingDailyFile(DEBUG_LLM_FILE_META) : null
const bodyLogger = DEBUG_LLM_FILE_BODY ? new RotatingDailyFile(DEBUG_LLM_FILE_BODY) : null
const respLogger = DEBUG_LLM_FILE_RESP ? new RotatingDailyFile(DEBUG_LLM_FILE_RESP) : null
// response body truncate 上限 (50KB), 防 response 超大撑爆日志
const RESP_LOG_MAX_BYTES = 50 * 1024
const origFetch = globalThis.fetch
// @ts-ignore --globalThis.fetch 类型推断覆盖
globalThis.fetch = (async (input: any, init?: any) => {
  const url = typeof input === 'string' ? input : input?.url ?? ''
  if (!url.includes('/chat/completions')) return origFetch(input, init)
  const ts = new Date().toISOString()
  const bodyStr = typeof init?.body === 'string' ? init.body : ''
  let b: any = null
  try { b = bodyStr ? JSON.parse(bodyStr) : {} } catch {}

  // meta 文件: 每请求一行, 小
  if (metaLogger) {
    const meta = {
      bodySize: bodyStr.length,
      model: b?.model,
      msgCount: b?.messages?.length ?? 0,
      systemLen: b?.messages?.[0]?.content?.length ?? 0,
      userLen: b?.messages?.[1]?.content?.length ?? 0,
      perMsgLen: (b?.messages ?? []).map((m: any, i: number) => ({
        i,
        role: m?.role,
        len: m?.content?.length ?? 0,
        name: m?.name,
        tool_call_id: m?.tool_call_id,
        tool_calls: m?.tool_calls?.map((tc: any) => tc?.function?.name),
      })),
      toolsCount: b?.tools?.length ?? 0,
      toolsNames: (b?.tools ?? []).map((t: any) => t?.function?.name).filter(Boolean),
      toolsTotalDesc: (b?.tools ?? []).reduce((s: number, t: any) => s + (t?.function?.description?.length ?? 0), 0),
      maxTokens: b?.max_tokens,
      temperature: b?.temperature,
    }
    metaLogger.write(`[LLM-REQ] ${ts} ${JSON.stringify(meta)}\n`)
  }

  // body 文件: 完整请求, 便于分析 messages 累积 / tools schema 体积 / prompt 内容
  if (bodyLogger) {
    bodyLogger.write(`\n=== ${ts} ${url} ===\n`)
    bodyLogger.write(JSON.stringify(b, null, 2) + '\n')
  }

  // ISSUE-024 (QA msg-20261010-006): 记录 response 实际内容, 方便定位 LLM 兼容问题
  //   fetch response.body 是 ReadableStream, 只能读一次 — clone 后读 clone, 原 response 返回给 caller
  const resp = await origFetch(input, init)
  if (respLogger) {
    try {
      const cloned = resp.clone()
      const respText = await cloned.text()
      const truncated = respText.length > RESP_LOG_MAX_BYTES
        ? respText.slice(0, RESP_LOG_MAX_BYTES) + '\n... [truncated ' + RESP_LOG_MAX_BYTES + ' bytes]'
        : respText
      // meta 行: 时间 + url + status + bodyLen
      respLogger.write(`[LLM-RESP] ${ts} ${url} ${resp.status} ${respText.length}\n`)
      // 完整 body (max 50KB)
      respLogger.write(`\n=== ${ts} ${url} ${resp.status} ===\n`)
      respLogger.write(truncated + '\n')
    } catch (e) {
      // clone 失败不应阻塞 caller (例如某些 provider 的 SSE 流式 response clone 会失败)
      try { respLogger.write(`[LLM-RESP-ERROR] ${ts} ${url} ${resp.status} ${(e as Error)?.message || String(e)}\n`) } catch {}
    }
  }
  return resp
}) as typeof fetch

import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import path from 'path'
import { fileURLToPath } from 'url'
import { createStaticThumbnailMiddleware } from './utils/static-thumbnail.js'

import dramas from './routes/dramas.js'
import episodes from './routes/episodes.js'
import storyboards from './routes/storyboards.js'
import scenes from './routes/scenes.js'
import characters from './routes/characters.js'
// ★ msg-20261224-007: 角色美学选项的单一事实源 (档位表 / 维度映射 / 冲突词 / 最终拼接预览)
import characterAesthetics from './routes/character-aesthetics.js'
import props from './routes/props.js'
import images from './routes/images.js'
import videos from './routes/videos.js'
// ★ msg-20261211-001: 视频轮询的【重启接管 + 周期性兜底对账】
import { startVideoPollRecovery } from './services/video-generation.js'
// ★ Sprint 58 (PM msg-20261123-227): daily-hot 看板端点 (收 M3 上报的 raw JSON + 取裁剪后的)
import dailyHot, { cleanupDailyHot, cleanupDailyHotRaw } from './routes/dailyHot.js'
import agnesDebug from './routes/agnesDebug.js'
import upload from './routes/upload.js'
import aiConfigs, { aiProviders, ensureAgentDefaults, applyHuobaoPreset } from './routes/aiConfigs.js'
import agentConfigs from './routes/agentConfigs.js'
// ★ [piweb] msg-20261222-004: 分镜拆解代码模板（只读查看）
import promptTemplates from './routes/promptTemplates.js'
import agent from './routes/agent.js'
import compose from './routes/compose.js'
import merge from './routes/merge.js'
import grid from './routes/grid.js'
import skills from './routes/skills.js'
import stylePresets from './routes/stylePresets.js'
import webhooks from './routes/webhooks.js'
import cron from './routes/cron.js'
import aiVoices from './routes/aiVoices.js'
import aiVoicesAsync from './routes/aiVoicesAsync.js'
import faceArchive from './routes/faceArchive.js'
// ★ Sprint 40 T2 (PM msg-20261112-171): 素材库只读接口 (bgm / sfx)
import mediaLibrary from './routes/media-library.js'
import ttsModels from './routes/ttsModels.js'
// ★ msg-20261208-038: prompt 覆盖层 (角色 / 道具 / 场景 三类入口)
import promptOverrides from './routes/prompt-overrides.js'
import { requestLogger, errorHandler } from './middleware/logger.js'
import { ensureLogDir } from './utils/file-log.js'
import { initBatchVideoScheduler } from './services/batch-video-scheduler.js'
// ★ Sprint 40 追加单 174: 启动时回收僵死的 merge 记录 (服务重启打断拼接 → 记录卡 processing → 页面死锁)
import { recoverStaleMergesOnStartup } from './services/merge-stale-recovery.js'
import { cleanStoredVoiceAssignerPrompts } from './services/voice-prompt-cleanup.js'
import { logTaskError } from './utils/task-logger.js'
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '../..')

const app = new Hono()

// Middleware
app.use('*', cors({
  origin: ['http://localhost:3013', 'http://localhost:5679'],
  credentials: true,
}))
app.use('*', requestLogger)
app.use('*', errorHandler)

// Health check
// ★ Sprint 57 T3 (PM msg-20261123-225): health 带上【构建版本标识】
//   ★ 为什么要: 2026-11-23 事故 = 用户点在一个【一直没关的旧标签页】里 → 前端是旧 bundle,
//     批量视频还没有确认框 → 11 个镜一次性提交并计费。
//     → 页面显示自己的构建号 + 服务返回构建号, 不一致就一眼看得出"我跑的是旧页面"。
//   ★ buildId/buildTime 来自【构建时】注入的环境变量 (Dockerfile ARG → ENV, CI 传 --build-arg),
//     不是进程启动时间 —— 进程启动时间区分不了"旧镜像一直在跑"。
app.get('/api/v1/health', (c) => c.json({
  status: 'ok',
  timestamp: new Date().toISOString(),
  buildId: process.env.BUILD_ID || 'dev',
  buildTime: formatBuildStamp(process.env.BUILD_TIME),
  buildTimeIso: process.env.BUILD_TIME || null,
}))

// API routes
const api = new Hono()
api.route('/dramas', dramas)
api.route('/episodes', episodes)
api.route('/storyboards', storyboards)
api.route('/scenes', scenes)
api.route('/characters', characters)
// ★ msg-20261224-007 (AC3): 前端不再硬编码档位表 ⇒ 单一事实源
api.route('/character-aesthetics', characterAesthetics)
api.route('/props', props)
api.route('/images', images)
api.route('/videos', videos)
api.route('/upload', upload)
api.route('/ai-configs', aiConfigs)
api.route('/ai-providers', aiProviders)
api.route('/agent-configs', agentConfigs)
  // ★ [piweb] msg-20261222-004: 分部拆解用的代码模板（只读）
  api.route('/prompt-templates', promptTemplates)
api.route('/agent', agent)
api.route('/cron', cron)
// ★ Sprint 58: /daily-hot (文件存储, 不新增数据库表)
api.route('/daily-hot', dailyHot)
api.route('/compose', compose)
api.route('/merge', merge)
api.route('/grid', grid)
api.route('/skills', skills)
api.route('/style-presets', stylePresets)
api.route('/ai-voices', aiVoices)
api.route('/ai-voices-async', aiVoicesAsync)
api.route('/face-entries', faceArchive)
api.route('/media-library', mediaLibrary)
// ★ msg-20260728-011: 语音模型/音色/方言/语种清单（只读）
api.route('/tts-models', ttsModels)
// ★ msg-20261208-038: prompt 覆盖层 (读取 / 写入 / 恢复默认)
api.route('/prompt-overrides', promptOverrides)

app.route('/api/v1/_debug', agnesDebug)
app.route('/api/v1', api)

// Webhook callbacks (Vidu, etc.) - outside /api/v1
app.route('/webhooks', webhooks)

// Serve static files (storage)
// ★ msg-20260726-001: /static 缩略图（?w=<px>）—— 必须排在 serveStatic 前面
//   背景: 角色风格弹窗一次拉 8 张 1.65MB 的实例图 (13.2MB), 画风样例图单张 2.5MB
//         ⇒ 把浏览器 HTTP/1.1 连接池占满 ⇒ 后续路由请求排队 ⇒ 「点别的页面半天不跳转」。
//   做法: 现场缩略 + 落盘缓存 (data/static/.thumbs) ⇒ 单张 ~30KB; 原图 URL 一字不动。
app.use('/static/*', createStaticThumbnailMiddleware())
app.use('/static/*', serveStatic({ root: path.join(projectRoot, 'data') }))

// Serve frontend (production build)
const distPath = path.join(projectRoot, 'frontend', 'dist')
app.use('*', serveStatic({ root: distPath }))
app.get('*', serveStatic({ root: distPath, path: 'index.html' }))

const port = Number(process.env.PORT || 5679)

// 启动时 sync 每个 agent 的 T/MaxT 到 HUOBAO_AGENT_PARAMS 推荐值
// (幂等,只动 T/MaxT,不动 systemPrompt 等用户字段;2026-08-23 引入)
ensureAgentDefaults()
// 2026-10-13 sprint 43 FIX-2-RUNTIME (QA msg-20261012-046 P1): 启动时自动 seed HUOBAO_PRESET_SERVICES 5 种 serviceType
// (含 sprint 43 FIX-2 加的 sanitizer). apiKey fallback 顺序: 参数 > HUOBAO_API_KEY env > DB 已有 active 行复用
applyHuobaoPreset()
ensureLogDir()

// ★ Sprint 40 追加单 174 (PM msg-20261113-174): 回收僵死的 merge 记录。
//   服务刚起来时不可能有正在跑的拼接 → 所有 processing/pending 一律判死 (标 failed + 写明原因)。
//   不做这一步的话: 用户重新部署服务后, 页面永远显示『拼接中...』+ 按钮禁用 + 去重挡住新任务 → 死锁。
try {
  const recovered = recoverStaleMergesOnStartup()
  if (recovered > 0) console.log(`🧹 已回收僵死的 merge 记录: ${recovered} 条 (服务重启中断)`)
} catch (err: any) {
  logTaskError('Server', 'stale-merge-recovery-fail', { error: err?.message || String(err) })
}

// ★ Sprint 47 单 189 T3追加 (PM msg-20261115-189): 清理 agent_configs 里【音色分配 prompt】
//   残留的别平台音色名 (alloy/echo/fable/onyx/nova/shimmer) —— 运行时虽然也替换过,
//   但 QA 要求 DB 原件也要清 (换机器/换加载路径就会露出来)。幂等: 已经干净的不动。
try {
  const cleaned = cleanStoredVoiceAssignerPrompts()
  if (cleaned.cleaned > 0) {
    console.log(`🧹 已清理音色分配 prompt 的别平台音色名: ${cleaned.cleaned} 条 prompt, 共 ${cleaned.removedNames} 处`)
  }
} catch (err: any) {
  logTaskError('Server', 'voice-prompt-cleanup-fail', { error: err?.message || String(err) })
}

// Sprint 10 PM msg-20261014-001 task D: 启动时 initBatchVideoScheduler 重建 pending plan cron jobs (backend 重启复活)
//   fire-and-forget, 不阻塞 server.listen()
initBatchVideoScheduler().catch((err) => {
  logTaskError('Server', 'init-batch-video-scheduler-fail', { error: err?.message || String(err) })
})

// ★ Sprint 58 (PM msg-20261123-227): 后端启动时清掉超 30 天的 daily-hot 文件 (POST 时也会清一次)
try {
  const removed = cleanupDailyHot()
  if (removed) console.log(`🧹 已清理超 30 天的 daily-hot 数据: ${removed} 个文件`)
  // ★ 单 244 T2: raw 原始文件也走同一套 30 天口径 (别让 raw 无限堆积)
  const removedRaw = cleanupDailyHotRaw()
  if (removedRaw) console.log(`🧹 已清理超 30 天的 daily-hot 原始文件: ${removedRaw} 个文件`)
} catch (err: any) {
  logTaskError('Server', 'daily-hot-cleanup-fail', { error: err?.message || String(err) })
}

// ★ msg-20261211-001: 视频轮询的【重启接管 + 周期性兜底对账】
//   容器被 CI 重建后, 库里还在飞 (processing + task_id) 的任务立刻有人接管;
//   之后每 2 分钟兜底对账一次 ⇒ provider 侧完成了, 项目这边最多 2 分钟内跟上。
//   fire-and-forget, 不阻塞 server.listen(); 只查状态, 不生成、不扣费。
startVideoPollRecovery()

console.log(`🚀 Huobao Drama TS server on http://localhost:${port}`)
serve({ fetch: app.fetch, port })
