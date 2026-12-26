/**
 * ★ qa-20261207-003: 画风样例图 URL 的取值优先级
 *
 * 【为什么有这条】provider(aitohumanize.com) 的外链只有 2 小时有效期 ⇒ 19 张画风样例图的
 *   image_url 几小时后就全 404（响应体原文 = "file not found, The resource is valid for 2 hours"），
 *   页面于是全是「暂无样例图」占位。而【本地副本一直都在】：
 *   localPath = 'static/images/<uuid>.png'，后端静态挂载点就是 /static/* ⇒ 永不过期。
 *   ⇒ 取图必须【优先本地副本】，外链只做最后兜底。
 *
 * 【优先级】localPath → minioUrl → imageUrl
 *   - localPath / local_path : 本地副本（相对路径 ⇒ 补前导 '/'）
 *   - minioUrl / minio_url   : 对象存储地址（http(s) 原样用）
 *   - imageUrl / image_url   : provider 外链（2 小时就死，只能兜底）
 *
 * 【纯函数】零 import、无副作用 ⇒ 可离线断言（scripts/assert/assert-style-thumb-local-first.ts）。
 */
export function styleThumbUrl(row: any): string {
  if (!row || typeof row !== 'object') return ''
  const local = firstNonEmpty(row.localPath, row.local_path)
  if (local) return toBrowserUrl(local)
  const minio = firstNonEmpty(row.minioUrl, row.minio_url)
  if (minio) return toBrowserUrl(minio)
  const external = firstNonEmpty(row.imageUrl, row.image_url)
  if (external) return toBrowserUrl(external)
  return ''
}

/** 相对路径补前导 '/'（后端静态挂载点 = /static/*，与既有惯例一致：'/' + item.localPath）；
 *  完整 http(s) 地址原样返回；容器内绝对路径 (/app/data/xxx) 截成静态相对路径。 */
export function toBrowserUrl(url: string): string {
  const u = String(url ?? '').trim()
  if (!u) return ''
  if (/^https?:\/\//i.test(u)) return u
  const rel = u.replace(/^\/app\/data\//, '').replace(/^\/+/, '')
  return '/' + rel
}

/**
 * ★ msg-20260726-001: 缩略图 URL（网格 / 样例图展示用）
 *
 * 【为什么】原图 ~1.65MB（角色美学实例图）/ ~2.5MB（画风样例图）, 而网格里的显示尺寸只有 ~168×95
 *   ⇒ 一次点开【角色风格】弹窗要拉 13.2MB ⇒ 浏览器连接池被占满 ⇒ 点别的页面半天不跳转。
 * 【怎么修】后端 /static 支持 ?w=<px> 现场缩略（落盘缓存）⇒ 这里给【本地副本】加上 ?w=。
 *   · 只改本地副本（/static/...）: provider 外链 / minio 不动（本来就快过期, 且没法缩放）。
 *   · 原图 URL 一字不动 ⇒ 点开放大仍然是原图（不额外请求）。
 *
 * 【纯函数】零 import、无副作用 ⇒ 可离线断言。
 */
export const THUMB_WIDTH = 360

export function thumbUrl(url: string, width: number = THUMB_WIDTH): string {
  const u = String(url ?? '').trim()
  if (!u) return ''
  if (!u.startsWith('/static/')) return u
  if (u.includes('?w=')) return u
  return `${u}?w=${width}`
}

function firstNonEmpty(...vals: any[]): string {
  for (const v of vals) {
    const s = typeof v === 'string' ? v.trim() : ''
    if (s) return s
  }
  return ''
}
