/**
 * ★ msg-20261211-007 (AC4) —— 负词在【provider 没有负词通道】时怎么不丢
 *
 * 【问题】(画风管线根因④)
 *   生产用的 grsai 走 OpenAI 兼容接口, 请求体里【没有 negative 字段】⇒ 拆解侧存下来的
 *   negative_prompt 到了 provider 就没了 ⇒ 那批约束（不要现代脸 / 不要卡通 / 不要多手多脚 / 不要血腥）
 *   等于【完全没送到模型】。
 *   ★ 040 单当时的处理是: provider 不支持负词 ⇒ 不剥正向里的反向措辞（避免把约束删干净）
 *     —— 零回归是对的, 但【约束没送到模型】这个洞还在。
 *
 * 【本单口径】provider 没有负词通道 ⇒ 把负词条目【显式写成正向排除】再送出去
 *   （"no modern faces, no cartoon style, no extra limbs, no gore"）⇒ 约束不丢, 且不依赖 provider 支不支持。
 *   ★ 只在【provider 不支持负词通道】时启用; 支持的 provider 仍走原生 negative 字段（逐字不变）。
 *
 * ★ 零 import 纯函数 ⇒ 可离线断言。
 */

/**
 * 负词串 → 正向排除句。
 * @param negative 逗号/换行分隔的负词条目（image_generations.negative_prompt 的形态）
 */
export function buildNegativeAsPositivePhrase(negative: string | null | undefined): string {
  const raw = String(negative || '').trim()
  if (!raw) return ''
  const items = raw
    .split(/[,，\n;；]+/)
    .map(x => String(x || '').trim())
    .filter(Boolean)
    .map(x => x.replace(/^no\s+/i, '').trim())   // 已有 no 前缀的先剥掉, 下面统一加
  if (!items.length) return ''
  const negatives = items.map(x => `no ${x}`).join(', ')
  return `Avoid: ${negatives}.`
}

/**
 * ★ 组装正向 prompt 时用: 把负词写进正向排除句。
 * @returns prompt + 写入的排除句（空串 = 没负词, 不动 prompt）
 */
export function injectNegativeAsPositive(
  prompt: string,
  negative: string | null | undefined,
): { prompt: string; injected: string } {
  const injected = buildNegativeAsPositivePhrase(negative)
  if (!injected) return { prompt: String(prompt || ''), injected: '' }
  const base = String(prompt || '').trim().replace(/[.。]\s*$/, '')
  return { prompt: base ? `${base}. ${injected}` : injected, injected }
}
