/**
 * ★ qa-20261226-001: 【点开放大】语义判定助手（不写死字面量, 判定强度不降级）
 *
 * 【为什么要有它】
 *   msg-20260726-001 把弹窗网格改成【缩略图 ?w=360】展示, 而【点开放大】仍必须拿【原图 URL】
 *   ⇒ 模板里的写法从 `openLightbox(cell.url)` 变成 `openLightbox(cell.fullUrl || cell.url)`。
 *   旧断言写死了 `openLightbox(cell.url` / `openLightbox(selectedStyleSample.url` 字面量
 *   ⇒ 断言与实现不同步 ⇒ master 上 CI 判红（qa-20261226-001 的 3 条误判失败用例）。
 *
 * 【本助手怎么判 —— 语义级, 比旧断言更强】
 *   ① 从弹窗区段里取出 `@click="openLightbox(<表达式>)"` 的表达式（括号配平扫描, 不是死字符串匹配）;
 *   ② 用【假输入】求值: url = 缩略图(?w=360) / fullUrl = 原图, 且缩略图通道函数一律返回缩略图
 *      ⇒ 直接算出「放大层真正会拿到哪个 URL」;
 *   ③ 判定: 求值成功 && 结果 === 原图 URL && 结果不含 '?w=' ⇒ 才是『放大的是原图 URL』。
 *
 *   ★ 反向验证（qa-20261226-001 AC2）: 若实现改成把【带 ?w= 的缩略图】传给放大层
 *     （例如 `openLightbox(cell.url)` 或 `openLightbox(thumbUrl(cell.fullUrl))`），
 *     本助手求值出来的就是缩略图 URL ⇒ 相关用例【必判红】⇒ 证明没有把判定放宽成『只看调用存在』。
 *
 * 【纯函数】零 import、无副作用、不发任何 HTTP ⇒ 可离线断言。
 */

/** 假输入: 原图 URL（无 ?w=） */
export const ORIGINAL_URL = '/static/images/aaaabbbb-cccc-dddd-eeee-ffff00001111.png'
/** 假输入: 缩略图 URL（带 ?w=360） */
export const THUMB_URL = `${ORIGINAL_URL}?w=360`

export interface LightboxCall {
  /** 模板里传给 openLightbox 的表达式原文 */
  expr: string
  /** 假输入求值出来的结果（放大层真正会拿到的 URL） */
  value: string
  /** 求值是否成功（false ⇒ 表达式引用了未知标识符 ⇒ 判定不通过） */
  ok: boolean
  error?: string
}

/** 假输入上下文: 缩略图通道一律给缩略图, 原图通道一律给原图 */
function fakeContext(): Record<string, unknown> {
  const cell = {
    url: THUMB_URL,
    fullUrl: ORIGINAL_URL,
    label: '东亚脸 · 女',
    tier: 'east-asian',
    subject: 'female',
  }
  const selectedStyleSample = {
    url: THUMB_URL,
    fullUrl: ORIGINAL_URL,
    label: '东亚脸',
    hint: '',
  }
  return {
    cell,
    selectedStyleSample,
    // —— 缩略图通道（展示用）——
    styleThumbUrl: THUMB_URL,
    thumbFor: THUMB_URL,
    aestheticThumbUrl: THUMB_URL,
    // —— 原图通道（放大用）——
    styleThumbFullUrl: ORIGINAL_URL,
    thumbFullFor: ORIGINAL_URL,
    aestheticThumbFullUrl: ORIGINAL_URL,
  }
}

/** 用假输入求值一个 openLightbox 实参表达式 */
export function evaluateLightboxExpr(expr: string): LightboxCall {
  const ctx = fakeContext()
  try {
    const fn = new Function(...Object.keys(ctx), `return (${expr})`)
    const value = fn(...Object.values(ctx))
    return { expr, value: String(value ?? ''), ok: true }
  } catch (e) {
    return { expr, value: '', ok: false, error: String((e as Error)?.message || e).slice(0, 160) }
  }
}

/** 取出一个区段里所有 @click="openLightbox(<表达式>)" 调用（括号配平扫描） */
export function extractLightboxCalls(sectionSrc: string): LightboxCall[] {
  const out: LightboxCall[] = []
  const needle = '@click="openLightbox('
  let from = 0
  for (;;) {
    const i = sectionSrc.indexOf(needle, from)
    if (i < 0) break
    // openLightbox(url, alt) 有【两个】实参 ⇒ 只取第一个（放大层真正拿到的那个 URL）
    const argStart = i + needle.length
    let depth = 0
    let firstArg = ''
    let argDone = false
    let quote = ''
    let j = argStart
    for (; j < sectionSrc.length; j++) {
      const ch = sectionSrc[j]
      if (quote) {                      // 引号内（含逗号）⇒ 原样收进当前参数
        if (!argDone) firstArg += ch
        if (ch === quote) quote = ''
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') { quote = ch; if (!argDone) firstArg += ch; continue }
      if (ch === '(') { depth++; if (!argDone) firstArg += ch; continue }
      if (ch === ')') {
        if (depth === 0) break           // 整个调用结束
        depth--
        if (!argDone) firstArg += ch
        continue
      }
      if (ch === ',' && depth === 0) { argDone = true; continue }   // 第二个实参开始
      if (!argDone) firstArg += ch
    }
    out.push(evaluateLightboxExpr(firstArg.trim()))
    from = j + 1
  }
  return out
}

/** 判定: 这个调用点是不是『放大的是原图 URL』（求值成功 + 结果就是原图 + 不含 ?w=） */
export function passesOriginalUrl(call: LightboxCall): boolean {
  return call.ok && call.value === ORIGINAL_URL && !call.value.includes('?w=')
}

/** 取函数体（括号配平扫描; 找不到 ⇒ 空串） */
export function extractFunctionBody(src: string, fnName: string): string {
  const m = new RegExp(`function\\s+${fnName}\\s*\\(`).exec(src)
  if (!m) return ''
  const open = src.indexOf('{', m.index)
  if (open < 0) return ''
  let depth = 0
  for (let i = open; i < src.length; i++) {
    const ch = src[i]
    if (ch === '{') depth++
    else if (ch === '}') {
      depth--
      if (depth === 0) return src.slice(open, i + 1)
    }
  }
  return ''
}

/**
 * 判定: 【原图 URL 提供者】没有把原图再缩略一遍
 *   · body 必须从原始 map 取值（expect 形如 'styleThumbs.value['）
 *   · body 里不许出现 thumbUrl( —— 否则放大层会拿到 ?w= 缩略图
 */
export function providerReturnsOriginal(src: string, fnName: string, expect: string): boolean {
  const body = extractFunctionBody(src, fnName)
  if (!body) return false
  return body.includes(expect) && !body.includes('thumbUrl(')
}
