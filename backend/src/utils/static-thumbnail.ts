/**
 * ★ msg-20260726-001: /static 缩略图（?w=<px>）—— 治本方案
 *
 * 【背景 / 实测】
 *   · 剧集页【角色风格】弹窗一次拉 8 张角色美学实例图，每张原图 ~1.65MB（1672×941）
 *     ⇒ 单次点击 13.2MB；【剧集风格】弹窗单张画风样例图 ~2.5MB。
 *   · 浏览器对同一 host 只有 6 条 HTTP/1.1 连接 ⇒ 这些大图把连接池占满
 *     ⇒ 后续路由 chunk / 接口请求排队 ⇒ 用户看到「点别的页面半天不跳转」。
 *   · 而网格里的显示尺寸只有 ~168×95 ⇒ 原图 10 倍尺寸纯属浪费。
 *
 * 【做法】
 *   静态挂载点支持 ?w=<px> ⇒ 现场缩略（sharp 已在依赖里）+ 落盘缓存（data/static/.thumbs）
 *   ⇒ 单张 1.65MB → ~30KB。★ 原图 URL 一字不动 ⇒ 点开放大仍然是原图。
 *
 * 【路径写法】照 backend/src/utils/storage.ts（getAbsolutePath + process.env.STORAGE_PATH）
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import type { MiddlewareHandler } from 'hono'
import { getAbsolutePath } from './storage.js'

export const THUMB_MIN_WIDTH = 32
export const THUMB_MAX_WIDTH = 2048
export const THUMB_DEFAULT_WIDTH = 360
export const THUMB_QUALITY = 80
/** 缓存目录（相对 storage 的 static 之下 ⇒ 跟着 STORAGE_PATH 走） */
export const THUMB_CACHE_DIRNAME = 'static/.thumbs'

/**
 * 解析 ?w= ⇒ 合法宽度 or null（纯函数 · 可离线断言）
 *   · 只接受纯十进制正整数（'360' 合法；'360.5' / 'abc' / '-1' / '' 一律 null）
 *   · 越界（<32 或 >2048）⇒ null
 *   ★ null 的语义 =「这个 w 非法」⇒ 调用方一律 404（msg-20261227-002 AC3）
 *     ⇒ 绝不静默回落成『忽略 w 并返回原图 200』：那会让前端以为缩略生效了，
 *       实际仍在下 1.65MB 原图 ⇒ 卡顿照旧（本次线上事故的一半原因）
 */
export function parseThumbWidth(raw: unknown): number | null {
  if (raw === undefined || raw === null) return null
  const s = String(raw).trim()
  if (!s || !/^\d{1,5}$/.test(s)) return null
  const n = Number(s)
  if (!Number.isInteger(n) || n < THUMB_MIN_WIDTH || n > THUMB_MAX_WIDTH) return null
  return n
}

/**
 * 请求路径 ⇒ 相对路径（'/static/images/x.png' ⇒ 'static/images/x.png'）
 *   · 非 /static/ 前缀 ⇒ null
 *   · 含 '..' 或 NUL ⇒ null（目录穿越 ⇒ 回落原图）
 */
export function staticRelPathFromRequestPath(requestPath: string): string | null {
  const p = String(requestPath || '')
  const m = p.match(/^\/static\/(.+)$/)
  if (!m) return null
  const rest = m[1]
  if (!rest || rest.includes('..') || rest.includes('\0')) return null
  return 'static/' + rest
}

/** 缩略图缓存文件名（纯函数 · 同一路径+宽度 ⇒ 同一文件名） */
export function thumbCacheName(relPath: string, width: number): string {
  const base = path.basename(relPath).replace(/\.[^.]*$/, '')
  const hash = createHash('sha1').update(`${relPath}|${width}`).digest('hex').slice(0, 10)
  return `${base}-w${width}-${hash}.jpg`
}

/** 缩略图缓存绝对路径 */
export function thumbCachePath(relPath: string, width: number): string {
  return path.join(resolveThumbCacheDir(), thumbCacheName(relPath, width))
}

/**
 * 源图绝对路径（★ msg-20261227-002 修：生产默认路径）
 *   · 生产（不传 dataRoot）= getAbsolutePath(relPath)
 *     ⇒ 与 serveStatic({ root: <projectRoot>/data }) 指向【同一个文件】
 *       （getAbsolutePath('static/...') = join(STORAGE_ROOT, '..', 'static/...')，
 *         STORAGE_ROOT 默认 <data>/static ⇒ 结果 <data>/static/... = serveStatic 的 <data>/static/...）
 *   · ★ 旧写法（本次事故根因，已废）：path.dirname(getAbsolutePath('static/.thumbs')) = <data>/static
 *     ⇒ 再 join(rel = 'static/images/x.png') = <data>/static/static/images/x.png（双 static）
 *     ⇒ existsSync 永远 false ⇒ 每次都 next() 回落原图 ⇒ 线上 ?w= 全部无效
 *   · options.dataRoot 只给测试/替身用；生产不传（生产走默认分支）
 */
export function resolveStaticSourcePath(relPath: string, options?: { dataRoot?: string }): string {
  if (options?.dataRoot) return path.join(options.dataRoot, relPath)
  return getAbsolutePath(relPath)
}

/**
 * 缩略缓存目录
 *   · 生产：getAbsolutePath('static/.thumbs') = <data>/static/.thumbs（AC4 的目录）
 *   · 测试替身：<dataRoot>/static/.thumbs（与生产同形状）
 */
export function resolveThumbCacheDir(options?: { dataRoot?: string }): string {
  if (options?.dataRoot) return path.join(options.dataRoot, THUMB_CACHE_DIRNAME)
  return getAbsolutePath(THUMB_CACHE_DIRNAME)
}

/** 生成缩略图（sharp · EXIF 自动旋转 + 不放大小图） */
export async function buildThumbnail(input: string | Buffer, width: number): Promise<Buffer> {
  return sharp(input)
    .rotate()
    .resize({ width, withoutEnlargement: true })
    .jpeg({ quality: THUMB_QUALITY, mozjpeg: true })
    .toBuffer()
}

/**
 * 取缩略图（优先缓存；没有则现场生成并落盘）
 *   · relPath = 'static/images/x.png'（相对 data 根）⇒ 缓存文件名稳定（换机器也不变）
 *   · opts.absPath / opts.cacheDir 只给测试用；生产走 storage.ts 的 STORAGE_PATH
 *   · 生成失败 ⇒ 抛给调用方 ⇒ 调用方回落到原图（不 500）
 */
export async function getThumbnailBuffer(
  relPath: string,
  width: number,
  opts?: { absPath?: string; cacheDir?: string },
): Promise<Buffer> {
  const abs = opts?.absPath || getAbsolutePath(relPath)
  const cacheDir = opts?.cacheDir || resolveThumbCacheDir()
  const cachePath = path.join(cacheDir, thumbCacheName(relPath, width))
  try {
    return await fs.promises.readFile(cachePath)
  } catch {
    const buf = await buildThumbnail(abs, width)
    try {
      fs.mkdirSync(cacheDir, { recursive: true })
      await fs.promises.writeFile(cachePath, buf)
    } catch {
      /* 缓存写不进去（只读卷）⇒ 不影响本次返回 */
    }
    return buf
  }
}

/**
 * 缩略图中间件（挂在 /static/* 前面）
 *   · ?w=<px> ⇒ 现场缩略 + 落盘缓存 ⇒ 单张 1.65MB → ~30KB
 *   · 非法/越界 w ⇒ 404（AC3：不得静默回落成返原图）
 *   · 缩略生成异常 ⇒ next() 回落到原图（绝不 500 ⇒ 页面上的图不至于整片裂掉）
 *   · options.dataRoot 只给测试用（生产走 storage.ts 的 STORAGE_PATH）
 */
export function createStaticThumbnailMiddleware(options?: { dataRoot?: string }): MiddlewareHandler {
  return async (c, next) => {
    const raw = c.req.query('w')
    if (raw === undefined || raw === null) return next() // ★ 没有 w ⇒ 原图通道
    const width = parseThumbWidth(raw)
    // ★ 非法/越界 w ⇒ 404（绝不回落成『忽略 w 返原图 200』）
    if (!width) return c.notFound()
    try {
      const rel = staticRelPathFromRequestPath(c.req.path)
      if (!rel) return next()
      const abs = resolveStaticSourcePath(rel, options)
      if (!fs.existsSync(abs)) return next()
      const buf = await getThumbnailBuffer(rel, width, {
        absPath: abs,
        cacheDir: resolveThumbCacheDir(options),
      })
      c.header('Content-Type', 'image/jpeg')
      c.header('Cache-Control', 'public, max-age=31536000, immutable')
      return c.body(new Uint8Array(buf))
    } catch (err) {
      console.warn('[static-thumb] 缩略图失败 ⇒ 回落到原图:', (err as Error)?.message)
      return next()
    }
  }
}
