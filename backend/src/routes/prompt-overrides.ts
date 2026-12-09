/**
 * ★ msg-20261208-038: 生图 prompt 覆盖层 (角色 / 道具 / 场景 三类入口)
 *
 * 【三个端点】
 *   GET    /prompt-overrides/:assetType/:assetId  → 上次实际送模型的 prompt + 当前生效的主体描述 + 三段拆分
 *   PUT    /prompt-overrides/:assetType/:assetId  → 写覆盖层 (只落库, 【绝不】触发生成 · AC3)
 *   DELETE /prompt-overrides/:assetType/:assetId  → 清空覆盖层 (恢复默认 · F5)
 *
 * ★ assetType ∈ character | prop | scene (镜头首尾帧不在本单范围 —— 用户拍板三类入口)。
 * ★ 本路由【不产生任何生成记录】、不调用任何生成服务 —— 生成扣费的事只由用户点『重新生成』触发。
 */
import { Hono } from 'hono'
import { success, badRequest, notFound } from '../utils/response.js'
import {
  PROMPT_OVERRIDE_ASSET_TYPES,
  isPromptOverrideAssetType,
  type PromptOverrideAssetType,
} from '../utils/prompt-override.js'
import {
  buildPromptOverrideView,
  clearPromptOverride,
  setPromptOverride,
  getAssetContext,
} from '../services/prompt-override-service.js'
import { logTaskStart, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'

const app = new Hono()

function parseAssetType(raw: string): PromptOverrideAssetType | null {
  const t = String(raw || '').trim()
  return isPromptOverrideAssetType(t) ? t : null
}

// GET /prompt-overrides/:assetType/:assetId —— 读取 (上次送模型的 prompt + 当前生效的主体描述)
app.get('/:assetType/:assetId', async (c) => {
  const assetType = parseAssetType(c.req.param('assetType'))
  if (!assetType) return badRequest(c, `asset_type 必须是 ${PROMPT_OVERRIDE_ASSET_TYPES.join(' / ')}`)
  const assetId = Number(c.req.param('assetId'))
  if (!Number.isFinite(assetId) || assetId <= 0) return badRequest(c, 'asset_id 不合法')
  const view = buildPromptOverrideView(assetType, assetId)
  if (!view.dramaId) return notFound(c, '资产不存在')
  return success(c, view)
})

// PUT /prompt-overrides/:assetType/:assetId —— 写覆盖层 (只落库; 不触发生成)
app.put('/:assetType/:assetId', async (c) => {
  const assetType = parseAssetType(c.req.param('assetType'))
  if (!assetType) return badRequest(c, `asset_type 必须是 ${PROMPT_OVERRIDE_ASSET_TYPES.join(' / ')}`)
  const assetId = Number(c.req.param('assetId'))
  if (!Number.isFinite(assetId) || assetId <= 0) return badRequest(c, 'asset_id 不合法')
  let body: any = {}
  try {
    body = await c.req.json()
  } catch {
    body = {}
  }
  const subject = String(body?.subject ?? '')
  const ctx = getAssetContext(assetType, assetId)
  if (!ctx) return notFound(c, '资产不存在')
  if (!subject.trim()) {
    // 空内容 = 清空覆盖层 (恢复默认)
    clearPromptOverride(assetType, assetId)
    logTaskStart('PromptOverride', 'clear', { assetType, assetId })
    return success(c, { assetType, assetId, hasOverride: false, cleared: true })
  }
  const saved = setPromptOverride(assetType, assetId, ctx.dramaId, subject)
  logTaskSuccess('PromptOverride', 'save', { assetType, assetId, dramaId: ctx.dramaId, length: subject.length })
  return success(c, {
    assetType,
    assetId,
    hasOverride: true,
    overrideSubject: saved.subjectOverride,
    updatedAt: saved.updatedAt,
  })
})

// DELETE /prompt-overrides/:assetType/:assetId —— 清空覆盖层 (恢复默认)
app.delete('/:assetType/:assetId', async (c) => {
  const assetType = parseAssetType(c.req.param('assetType'))
  if (!assetType) return badRequest(c, `asset_type 必须是 ${PROMPT_OVERRIDE_ASSET_TYPES.join(' / ')}`)
  const assetId = Number(c.req.param('assetId'))
  if (!Number.isFinite(assetId) || assetId <= 0) return badRequest(c, 'asset_id 不合法')
  const cleared = clearPromptOverride(assetType, assetId)
  if (!cleared) logTaskWarn('PromptOverride', 'clear-noop', { assetType, assetId })
  return success(c, { assetType, assetId, hasOverride: false, cleared })
})

export default app
