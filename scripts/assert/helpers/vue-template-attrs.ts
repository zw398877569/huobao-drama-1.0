/**
 * ★ msg-20261227-001: Vue 模板【非法属性名】检测器（纯函数 / 零 import / 可离线断言）
 *
 * 【背景 —— 为什么这类笔误只有 Safari 会炸】
 *   模板里写成
 *       <button
 *         @click="onGenerateAestheticThumbs"
 *         ">{{ … }}</button>          ← 闭合的 `>` 前面多了一个孤立的 `"`
 *   ⇒ HTML 解析器把 `"` 当成一个【名叫 `"` 的属性】⇒ Vue 编译出的 props 里出现 `'"': ''`
 *   ⇒ 运行时 Vue patchAttr 调 el.setAttribute('"', '')
 *      · Chromium(Blink)：属性名非空但非法 ⇒ 【静默忽略】（Blink 的非规范实现）⇒ 页面完全无感
 *      · WebKit(Safari)  ：【抛 InvalidCharacterError: Invalid qualified name: '"'】
 *                         ⇒ 该元素挂载失败 ⇒ 整棵弹窗子树挂不上 ⇒ 【弹窗根本不弹】+ 后续一串
 *                           `TypeError: null is not an object` 连坐
 *   ⇒ 这类缺陷在 Chrome 上【测不出来】，只靠 Chrome 回归会漏。
 *
 * 【本检测器判什么】
 *   扫 <template> 里的标签，抽出每个【属性名】，报告非法的那些：
 *     · 含引号（" 或 '）—— 本单的真凶
 *     · 空名
 *   HTML 规范：属性名不得为空，且不得含 空白 / " / ' / > / / / =
 *   ★ Vue 的指令语法（:prop / @evt / #slot / v-bind:x / :[动态参数]）按 HTML 规范算"非标准名"，
 *     但它们是 Vue 自己的语法 ⇒ 【不判红】（只判"含引号 / 空名"这两类真缺陷）。
 *
 * 【纯函数】零 import、无副作用 ⇒ 可离线断言（scripts/assert/assert-vue-template-attr-name-20261227-001.ts）。
 */

export interface InvalidAttrName {
  /** 非法属性名本身 */
  name: string
  /** 所在标签名 */
  tag: string
  /** 在传入文本中的下标 */
  index: number
  /** 上下文片段（便于定位） */
  context: string
}

/** 属性名是否合法（HTML 规范：非空且不含 空白 / " / ' / > / / / =） */
export function isValidAttrName(name: string): boolean {
  if (!name) return false
  if (/["'\s=>/]/.test(name)) return false
  return true
}

/** 取 .vue 源码里的 <template>…</template> 正文（第一个 <template> 到其 </template>） */
export function extractTemplateBlock(src: string): string {
  const start = src.indexOf('<template>')
  if (start < 0) return ''
  const from = start + '<template>'.length
  const end = src.indexOf('</template>', from)
  return end < 0 ? src.slice(from) : src.slice(from, end)
}

/**
 * 扫模板正文，返回【非法属性名】列表（空数组 = 干净）。
 * 逐个标签读属性名 + 可选值（引号值整段跳过），
 * 因此 `title="a > b"` / `:x="'<'"` / `<!-- 注释 -->` / 文本里的 `<` 都不会误判。
 */
export function findInvalidAttrNames(template: string): InvalidAttrName[] {
  const out: InvalidAttrName[] = []
  const len = template.length
  let i = 0
  while (i < len) {
    const lt = template.indexOf('<', i)
    if (lt < 0) break
    if (template.startsWith('<!--', lt)) {
      const end = template.indexOf('-->', lt)
      i = end < 0 ? len : end + 3
      continue
    }
    const c1 = template[lt + 1]
    if (c1 === '/' || c1 === '!' || c1 === '?') { i = lt + 1; continue }
    let j = lt + 1
    while (j < len && /[A-Za-z0-9:._-]/.test(template[j])) j++
    if (j === lt + 1) { i = lt + 1; continue } // 不是标签（文本里的 <）
    const tag = template.slice(lt + 1, j)
    while (j < len) {
      while (j < len && /\s/.test(template[j])) j++
      if (j >= len) break
      const c = template[j]
      if (c === '>') { j++; break }
      if (c === '/' && template[j + 1] === '>') { j += 2; break }
      const nameStart = j
      while (j < len && !/[\s=>/]/.test(template[j])) j++
      const name = template.slice(nameStart, j)
      if (!name.length) { j++; continue }
      let k = j
      while (k < len && /\s/.test(template[k])) k++
      if (template[k] === '=') {
        k++
        while (k < len && /\s/.test(template[k])) k++
        const q = template[k]
        if (q === '"' || q === "'") {
          const end = template.indexOf(q, k + 1)
          k = end < 0 ? len : end + 1
        } else {
          while (k < len && !/[\s>]/.test(template[k])) k++
        }
        j = k
      }
      if (!isValidAttrName(name)) {
        out.push({
          name,
          tag,
          index: nameStart,
          context: template.slice(Math.max(0, nameStart - 70), Math.min(template.length, nameStart + 70)).replace(/\s+/g, ' '),
        })
      }
    }
    i = j
  }
  return out
}
