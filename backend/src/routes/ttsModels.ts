/**
 * ★ msg-20260728-011: 语音模型 / 音色 / 方言 / 语种 清单（只读 · 不扣费）
 *
 * GET /api/v1/tts-models
 *   ⇒ 前端/agent 的模型与语种选项【一律从这里取】（前端不硬编码清单）
 *   ⇒ 数据源：MiniMax 官方文档 speech-t2a-http（模型枚举 / language_boost 枚举 / 音色分组）
 */
import { Hono } from 'hono'
import { success } from '../utils/response.js'
import { listTtsCatalog } from '../services/tts-catalog.js'
// ★ msg-20260729-022: 模型 × language_boost 兼容性（前端 023 单按这个过滤下拉）
import { unsupportedLanguageBoostsByModel } from '../services/tts-model-policy.js'

const app = new Hono()

app.get('/', (c) => success(c, {
  ...listTtsCatalog(),
  // ★ msg-20260729-022: 每个模型不支持哪些 language_boost（旧系列三语种）
  unsupportedLanguageBoostsByModel: unsupportedLanguageBoostsByModel(),
}))

export default app
