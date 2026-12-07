/**
 * ★ qa-20261207-004: 图片模型按钮的显示标签 = 【用户实际选中的那个模型】
 *
 * 【bug】imageConfigIds 存的是复合格式 "configId:modelName"（ModelSelector 的提交值格式，一字不改），
 *   但按钮标签只取了【该 config 清单里的第一个模型名】⇒ 用户选了 nano-banana-pro，
 *   按钮却仍写 nano-banana-fast ⇒ 用户以为「没选中」。
 *   ★ 选择本身是生效的（后端按复合格式拆出 modelName 落库）⇒ 纯显示层 bug。
 *   视频侧同款按钮一直是取复合格式里的 model 部分（currentVideoModelLabel）⇒ 本函数与之同口径。
 *
 * 【口径】
 *   - stored 带 model 后缀 ⇒ 显示【所选模型名】（与视频侧同口径）
 *   - stored 是旧格式（只有 configId、没有 ':'）⇒ 与改动前一致：返回空串，调用方回落 '未配置'
 *   - stored 有 ':' 但 model 段为空（'7:'）⇒ 与改动前一致：回落该 config 清单的第一个模型名
 *   - 找不到配置 / 配置没有模型名 ⇒ 与改动前一致：回落 config.name，再兜底
 *
 * 【纯函数】零 import、无副作用 ⇒ 可离线断言（scripts/assert/assert-image-model-label-004.ts）。
 */
export function imageModelLabel(stored: string | null | undefined, configs: any[]): string {
  if (!stored || typeof stored !== 'string') return ''
  const value = stored.trim()
  // 旧格式（没有 ':'）⇒ 与改动前一致：parseModelValue 返回 null ⇒ 调用方显示 '未配置'
  if (!value || !value.includes(':')) return ''
  const [idStr, modelPart] = value.split(':')
  const configId = Number(idStr)
  if (!Number.isFinite(configId) || !configId) return ''
  const cfg = (configs || []).find((c: any) => Number(c?.id) === configId)
  if (!cfg) return ''
  const selected = (modelPart || '').trim()
  // ★ 用户实际选中的那个模型
  if (selected) return selected
  // model 段为空 ⇒ 与改动前一致：取该 config 清单的第一个模型名
  return String(firstModelName(cfg) || cfg?.name || '')
}

/** 该 config 清单里的第一个模型名（解析口径与改动前逐字一致：数组 / JSON 字符串两种形状） */
function firstModelName(cfg: any): any {
  let modelStr: any = ''
  if (Array.isArray(cfg?.model)) {
    modelStr = cfg.model[0] || ''
  } else {
    try {
      const m = JSON.parse(cfg?.model || '[]')
      modelStr = Array.isArray(m) ? (m[0] || '') : (m || '')
    } catch { modelStr = cfg?.model || '' }
  }
  return modelStr
}
