/**
 * ★ msg-20261207-027: 哪些图片 provider 的请求体【真的接受】negative prompt 字段。
 *
 * ★ 硬约束 (PM 单 A段): provider 不支持负面词时 —— 【静默忽略该参数并照常出图】,
 *   不能报错、不能拒绝生成。
 *   ⇒ 服务端只往这个白名单里的 provider 塞 negative_prompt; 其它 provider 一律不带
 *     (往不认识这个字段的接口塞未知字段 = 可能被上游判 400 ⇒ 图直接生成不出来)。
 *
 * ★ 落库不受影响: image_generations.negative_prompt 照旧写 (QA 只读查那列, 见 AC1);
 *   写的是『本次请求用的负面词』, 与是否发给了 provider 无关。
 *
 * ★ 加一个 provider 支持 = 往这个 Set 里加一行 (先确认对方接口文档里有这个字段)。
 */
export const IMAGE_PROVIDERS_SUPPORTING_NEGATIVE_PROMPT = new Set<string>([
  // dashscope / 通义万相 —— parameters.negative_prompt (既有代码里就是个空串占位)
  'ali',
])

/**
 * 该 provider 是否接受 negative prompt 字段 (大小写不敏感)。
 */
export function providerSupportsNegativePrompt(provider?: string | null): boolean {
  if (!provider) return false
  return IMAGE_PROVIDERS_SUPPORTING_NEGATIVE_PROMPT.has(String(provider).toLowerCase())
}
