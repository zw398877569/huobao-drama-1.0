/**
 * ★ msg-20261130-006 T1: 定时计划的【分辨率档位】下拉选项 —— 纯函数 (零 import, 可离线断言)
 *
 * 【口径 (PM msg-20261130-006 AC2/AC3)】
 *   ① 选项来源与视频生成页面【同一套】: 后端 adapter 的 RESOLUTION_PROFILES
 *      (GET /videos/autodl-comfyui/resolutions) → 每个工作流各自的档位清单。
 *   ② 选了工作流 → 只显示该工作流支持的档位。
 *   ③ 没选工作流 → 显示【所有工作流档位的并集】(默认留空 = 用默认档位)。
 *   ④ 返回值永远是【纯档位】('768p') —— 显示文案 ('768p(只支持竖屏)') 由
 *      resolutionTierLabel() 在模板里渲染, 不许进到选项值/提交值里。
 */

/** 后端档位表里的一条 (字段与 GET /videos/autodl-comfyui/resolutions 的返回一致) */
export interface ScheduleResolutionWorkflowEntry {
  tiers?: string[]
  defaultTier?: string
  aspects?: string[]
}

/** 档位排序: 按数字大小 ('480p' < '768p' < '960p' < '1080p' < '1088p' < '1440p') */
function sortTiers(list: string[]): string[] {
  const num = (t: string) => {
    const m = /^(\d+)p/.exec(String(t || ''))
    return m ? Number(m[1]) : NaN
  }
  return list.slice().sort((a, b) => {
    const na = num(a)
    const nb = num(b)
    if (Number.isFinite(na) && Number.isFinite(nb) && na !== nb) return na - nb
    return String(a).localeCompare(String(b))
  })
}

function dedupe(list: string[]): string[] {
  const out: string[] = []
  for (const t of list) {
    const v = String(t || '').trim()
    if (!v) continue
    if (!out.includes(v)) out.push(v)
  }
  return out
}

/**
 * 定时计划的分辨率下拉选项。
 * @param tiersByWorkflow 后端档位表 (workflow id → { tiers, defaultTier, aspects })
 * @param workflowId      当前选中的工作流 ('' / null = 没选工作流 → 显示全部并集)
 */
export function resolveScheduleResolutionOptions(input: {
  tiersByWorkflow?: Record<string, ScheduleResolutionWorkflowEntry> | null
  workflowId?: string | null
}): string[] {
  const map = input.tiersByWorkflow || {}
  const wf = String(input.workflowId || '').trim()
  // 选了工作流 → 只给这个工作流的档位 (后端是事实来源, 前端不硬编码)
  if (wf) {
    const entry = map[wf]
    const tiers = Array.isArray(entry?.tiers) ? dedupe(entry!.tiers!) : []
    if (tiers.length) return sortTiers(tiers)
    // 选了但这个工作流没有档位表 (不是 AutoDL 工作流 / 表还没拉到) → 退回全部并集
  }
  // 没选工作流 → 所有工作流档位的并集
  const all: string[] = []
  for (const entry of Object.values(map)) {
    if (!entry || !Array.isArray(entry.tiers)) continue
    all.push(...entry.tiers)
  }
  return sortTiers(dedupe(all))
}
