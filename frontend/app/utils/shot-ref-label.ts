/**
 * ★ msg-20261211-005 —— 参考图的【语义标签】（前端同语义实现 · 零 import 纯函数）
 *
 * 【为什么】(证据 handoff/提示词拆解优化清单-20261211.md §②-12)
 *   参考图清单里出现过【无标注的『其它参考图』】⇒ 没法审计模型到底吃了哪张图
 *   (早期镜的彩笔就落在里面, 没有任何语义标签)。
 *
 * 【口径】(用户 2026-12-11 拍板 D5)
 *   每张参考图都要有语义标签: 场景·旧屋 / 道具·彩笔 / 角色立绘·画皮女 / 面部三视图·画皮女 /
 *   接力图 / 本镜首帧 / 本镜尾帧 …
 *   ★ 确实是外部第三方图时 ⇒ 标『外部图』+ 给一个原因字段（不许再出现无标注的『其它参考图』）。
 *   ★ ★ 只改【标签】, 不改 kind ⇒ 参考图优先级 / 6 张上限一个字不动 (AC4)。
 *
 * ⚠️ 与 backend/src/services/canonical-references.ts 必须保持一致 (两边改动要同步)。
 */

export type ReferenceLabelKind = 'scene' | 'prop' | 'character' | 'face_sheet' | 'external'

export interface ReferenceLabelEntry {
  path: string
  kind: ReferenceLabelKind
  label: string
}

export interface ReferenceLabelResult {
  kind: ReferenceLabelKind
  label: string
  /** 外部图的原因（kind=external 才有） */
  reason?: string
}

/** 未匹配到任何本集素材时的原因（固定措辞，前后端一致） */
export const EXTERNAL_REFERENCE_REASON = '未匹配本集场景/道具/角色素材（可能是历史版本或第三方图）'

function normalizePath(p: string | null | undefined): string {
  return String(p || '').trim().replace(/^\/+/, '')
}

/**
 * 给一张参考图定语义标签。
 * @param catalog 本集已知素材（场景 / 道具 / 角色立绘 / 面部三视图）—— 按路径匹配
 */
export function classifyReferenceLabel(
  path: string | null | undefined,
  catalog: ReferenceLabelEntry[] | null | undefined,
): ReferenceLabelResult {
  const key = normalizePath(path)
  for (const e of catalog || []) {
    if (!e || normalizePath(e.path) !== key) continue
    if (e.kind === 'external') {
      return { kind: 'external', label: e.label || '外部图', reason: EXTERNAL_REFERENCE_REASON }
    }
    return { kind: e.kind, label: e.label }
  }
  return { kind: 'external', label: '外部图', reason: EXTERNAL_REFERENCE_REASON }
}

/** 素材的语义标签措辞（与后端 canonicalLabel 同口径） */
export function referenceSemanticLabel(kind: ReferenceLabelKind, name: string): string {
  const n = String(name || '').trim()
  switch (kind) {
    case 'scene': return `场景·${n}`
    case 'prop': return `道具·${n}`
    case 'character': return `角色立绘·${n}`
    case 'face_sheet': return `面部三视图·${n}`
    default: return n
  }
}
