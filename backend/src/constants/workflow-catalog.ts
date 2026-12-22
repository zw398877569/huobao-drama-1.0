/**
 * ★ [piweb] msg-20261222-001: AutoDL 工作流【目录】—— 定时计划页的工作流下拉不再只看配置里的 model 列表。
 *
 * 【为什么需要】
 *   定时计划页的工作流下拉原来取的是 `ai_service_configs.model` 数组（配置行里的清单）。
 *   实测 (2026-12-22): 配置 id=5 的清单只有 9 个工作流，而平台已同步到 24 个
 *   ⇒ 新增的工作流（adl_int8 / zm_titi / zm_u30 / 801~805 / z0901 ...）在计划页根本选不到，
 *     用户只能去别的页面选 → "计划页没同步最新工作流"。
 *
 * 【口径】
 *   · 唯一事实源 = WORKFLOW_DURATION_LIMITS（由知识库档案 scripts/sync-workflow-duration-limits.js 生成）
 *   · 这里【不硬写 id】，也不硬写标签 —— 标签由前端 getModelLabel 渲染（认不出就显示 id）
 */
import { WORKFLOW_DURATION_LIMITS, getWorkflowDurationLimit } from './workflow-duration-limits.js'

/** 目录里所有工作流 id（稳定排序: 有上限数字的按 id 字典序） */
export const WORKFLOW_CATALOG_IDS: string[] = Object.keys(WORKFLOW_DURATION_LIMITS).sort()

export interface WorkflowCatalogItem {
  id: string
  /** 该工作流的时长上限 (秒) —— 计划里每镜都不能超过它 */
  maxDuration: number
}

/** 给前端下拉用的目录（id + 时长上限） */
export function listWorkflowCatalog(): WorkflowCatalogItem[] {
  return WORKFLOW_CATALOG_IDS.map(id => ({ id, maxDuration: getWorkflowDurationLimit(id) }))
}

/**
 * 某工作流是否在目录里（用于"同步最新"之外的健壮性: 配置里有、目录里没有的旧 id 也算合法 —
 * 存量计划可能在用已下线的工作流，不许因此把它们判成非法）。
 */
export function isKnownWorkflow(id: string): boolean {
  return !!id && (id in WORKFLOW_DURATION_LIMITS)
}
