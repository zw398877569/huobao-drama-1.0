/**
 * ★ [piweb] msg-20261222-001: 定时计划的「编辑」需要把库里的 scheduledAt 回填进
 *   `<input type="datetime-local">`（只认 'YYYY-MM-DDTHH:mm'）。
 *
 * 口径（与后端 normalizeScheduledAt 对齐）：
 *   · 计划时间按【北京本地字面值】存（'2026-12-22T09:56:00+08:00' / '…T09:56:00Z' 都有）
 *   · 回填时【按字面取】年月日时分，绝不 toISOString（那会 -8 小时，用户看到时间就变了）
 */
export function toLocalInputValue(scheduledAt?: string | null): string {
  const raw = String(scheduledAt || '').trim()
  if (!raw) return ''
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/)
  return m ? `${m[1]}T${m[2]}` : ''
}

/** datetime-local 的值 → 后端要的 ISO-ish 字符串（补秒；不转 UTC，保持本地时间语义） */
export function fromLocalInputValue(local: string): string {
  const raw = String(local || '').trim()
  if (!raw) return ''
  return raw.length === 16 ? `${raw}:00` : raw
}
