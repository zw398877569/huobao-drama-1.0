/**
 * ★ msg-20261204-001: 后端启动时「火宝默认预设」对每一条 preset 该怎么做 —— ★ 纯逻辑, 无任何 import
 *
 * 背景 (2026-12-03 实测): 用户在设置页把「火宝默认音频服务」(minimax, id=4) 手动停用 (is_active=0),
 *   容器一重启, 启动钩子 applyHuobaoPreset() 的「预设行已存在」分支无条件 set isActive=true
 *   → 停用状态被复活, 设置页又显示成启用。用户想让「音频默认走百炼」, 但任何手动停用都撑不过一次重启。
 *
 * ★ 判定表:
 *   ① 显式 reset (overwriteExisting=true, 只有 POST /ai-configs/huobao-preset 走这条)
 *      → overwrite-all: 全字段覆盖 (含 is_active=true) —— 用户明确要求「按预设重置」, 保持原语义
 *   ② 预设行【已存在】且 is_active 为假 (0 / null)
 *      → skip-user-disabled: 一个字节都不写 (is_active / apiKey / updated_at 都不动)
 *   ③ 预设行【已存在】且 is_active 为真
 *      → refresh-apikey: 只在 key 真的变了时才写 apiKey (+updatedAt); 不再写 is_active 列
 *   ④ 预设行【不存在】+ 同 serviceType 已有 active 行
 *      → skip-insert-active-exists: 不插 (防 dev seed 默认值跟用户手动配的共存, priority 高被选 → 401)
 *   ⑤ 预设行【不存在】+ 同 serviceType 没有任何 active 行
 *      → insert: 按原意 seed 出来 (这条【必须】保住 —— 「库里还没有该预设行」与「用户手动停用」是两种情况)
 *
 * ★ 为什么不需要额外的「用户意图」记录 (不加列 / 不改 schema):
 *   全项目只有设置页的 PUT /ai-configs/:id 会把 is_active 写成 0;
 *   系统侧 (本函数的 insert 分支 / POST /ai-configs 创建) 只 ever 写 true。
 *   → 「行存在 + is_active 为假」⟺ 用户手动停用 —— is_active 本身就是那份意图记录。
 *
 * ★ 想恢复一条被停用的预设行: ① 在设置页启用它; 或 ② 删掉这一行 → 下次启动按 ⑤ 重新 seed。
 *
 * ★ 本文件刻意不 import 任何东西 → QA / DEV 都能直接 import 跑离线断言。
 */

/** 判定所需的「已存在的预设行」快照 (只取用得到的字段) */
export interface PresetRowSnapshot {
  id: number
  /** drizzle 的 boolean mode: 0 / null → false */
  isActive: boolean | null
  apiKey: string
}

export type PresetStartupAction =
  /** ① 显式 reset: 全字段覆盖 */
  | { kind: 'overwrite-all'; configId: number }
  /** ② 用户手动停用 → 不写这一行 */
  | { kind: 'skip-user-disabled'; configId: number }
  /** ③ 启用中 → 只在 key 变了时刷新 apiKey */
  | { kind: 'refresh-apikey'; configId: number; keyChanged: boolean }
  /** ④ 同 serviceType 已有 active 行 → 不插 */
  | { kind: 'skip-insert-active-exists' }
  /** ⑤ 库里没有该预设行 + 同 serviceType 无 active 行 → seed */
  | { kind: 'insert' }

export function decidePresetStartupAction(input: {
  /** 只有 POST /ai-configs/huobao-preset (用户显式 reset) 才是 true; 启动钩子是 false */
  overwriteExisting?: boolean
  /** 该 serviceType + 该 preset provider 的行 (没有就是 null) */
  existing?: PresetRowSnapshot | null
  /** 同 serviceType 是否已有任何 active 行 (只在 existing 为空时有意义) */
  hasActiveRowOfSameServiceType?: boolean
  /** 生效的 apiKey: 显式传参 > HUOBAO_API_KEY env > 库里已有 active 行复用 */
  effectiveKey: string
}): PresetStartupAction {
  const existing = input.existing ?? null

  if (existing) {
    // ① 显式 reset 优先于一切 (用户明确要求按预设重置)
    if (input.overwriteExisting) return { kind: 'overwrite-all', configId: existing.id }
    // ② ★ 用户手动停用 → 一个字节都不写
    if (!existing.isActive) return { kind: 'skip-user-disabled', configId: existing.id }
    // ③ 启用中 → 只刷 apiKey (key 没变就不写库 → 幂等, updated_at 保持用户最后一次操作的时刻)
    return {
      kind: 'refresh-apikey',
      configId: existing.id,
      keyChanged: input.effectiveKey !== existing.apiKey,
    }
  }

  // ④⑤ 库里没有该预设 provider 的行
  if (input.hasActiveRowOfSameServiceType) return { kind: 'skip-insert-active-exists' }
  return { kind: 'insert' }
}
