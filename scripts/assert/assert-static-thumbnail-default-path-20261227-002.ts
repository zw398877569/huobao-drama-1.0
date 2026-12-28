/**
 * ★ msg-20261227-002: /static 缩略 ?w= —— 【生产默认路径】端到端断言
 *
 * 【为什么必须单独有一条】
 *   旧断言（assert-static-thumbnail-20260726-001）把 dataRoot 注入成临时目录 ⇒ 走的是【替身分支】；
 *   生产走的【默认分支】一次都没被执行过 ⇒ 默认分支把数据根算成 <data>/static
 *   ⇒ 拼出 <data>/static/static/images/x.png（双 static）⇒ existsSync 永远 false
 *   ⇒ 每次都 next() 回落原图 ⇒ 线上 ?w= 全部无效（实测 2,926,688 字节 = 原图大小）
 *
 * 【本脚本怎么走生产默认路径】
 *   · 不传 dataRoot（生产也不传）⇒ 走 getAbsolutePath() 的默认分支
 *   · 用 STORAGE_PATH 指到临时 storage 根（★ 生产就是这个环境变量：
 *     STORAGE_ROOT 默认 <data>/static；容器里 /app/data/static）
 *   · 目录布局与生产一致：源图 <data>/static/images/x.png、缓存 <data>/static/.thumbs
 *
 * 【零扣费 · 零 HTTP】只用 app.request()（Hono 内建，不走 socket）+ 临时目录
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import sharp from '../../backend/node_modules/sharp/lib/index.js'
import { Hono } from '../../backend/node_modules/hono/dist/index.js'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

async function main() {
  // ── 生产形状的临时数据根：<data>/static/images/x.png（STORAGE_PATH = <data>/static）
  const dataRoot = mkdtempSync(join(tmpdir(), 'thumb-defpath-'))
  const storageRoot = join(dataRoot, 'static')
  mkdirSync(join(storageRoot, 'images'), { recursive: true })
  const bigPng = await sharp({
    create: { width: 1672, height: 941, channels: 3, background: { r: 120, g: 90, b: 160 } },
  }).png().toBuffer()
  writeFileSync(join(storageRoot, 'images', 'x.png'), bigPng)

  // ★ 必须在设置 STORAGE_PATH 之后再 import（storage.ts 在模块加载时读一次 env）
  process.env.STORAGE_PATH = storageRoot
  const {
    createStaticThumbnailMiddleware,
    resolveStaticSourcePath,
    resolveThumbCacheDir,
    THUMB_MIN_WIDTH,
    THUMB_MAX_WIDTH,
  } = await import('../../backend/src/utils/static-thumbnail.ts')

  // 与 backend/src/index.ts 同形状：缩略中间件在前、原图通道在后
  // ★ 原图通道用测试内的最小实现（hono 的 Web 版 serveStatic 在 node 下不可用；
  //   生产用的是 @hono/node-server/serve-static，本次改动没碰它 ⇒ 只验「中间件放行后拿到的就是原图」）
  const app = new Hono()
  app.use('/static/*', createStaticThumbnailMiddleware())
  app.use('/static/*', async (c) => {
    // ★ 生产 serveStatic 的 root = 数据根 ⇒ 文件 = <dataRoot> + URL 全路径（去首斜杠）
    //   （/static/images/x.png ⇒ <dataRoot>/static/images/x.png）
    const rel = c.req.path.replace(/^\//, '')
    const file = resolve(dataRoot, rel)
    if (!file.startsWith(resolve(dataRoot)) || !existsSync(file)) return c.notFound()
    const buf = readFileSync(file)
    return c.body(new Uint8Array(buf), 200, { 'Content-Type': 'image/png' })
  })

  group('A 生产默认路径：?w=360 真缩略（AC1）')
  const r360 = await app.request('/static/images/x.png?w=360')
  const b360 = Buffer.from(await r360.arrayBuffer())
  const m360 = b360.length ? await sharp(b360).metadata() : null
  check('A1 ?w=360 ⇒ 200', r360.status === 200, { status: r360.status })
  check('A2 Content-Type = image/jpeg', r360.headers.get('content-type') === 'image/jpeg', r360.headers.get('content-type'))
  check('A3 缩略图宽度 = 360', m360?.width === 360, { width: m360?.width })
  check('A4 字节数 ≤ 原图 5%', b360.length > 0 && b360.length < bigPng.length / 5, { orig: bigPng.length, thumb: b360.length })
  check('A5 缩略图确实是 jpeg', m360?.format === 'jpeg', m360?.format)

  group('B 原图通道不回归（AC2）')
  const rOrig = await app.request('/static/images/x.png')
  const bOrig = Buffer.from(await rOrig.arrayBuffer())
  check('B1 不带 w ⇒ 200', rOrig.status === 200, { status: rOrig.status })
  check('B2 不带 w ⇒ 字节数 = 原图字节数', bOrig.length === bigPng.length, { got: bOrig.length, orig: bigPng.length })

  group('C 非法/越界 w ⇒ 404（AC3：不得静默回落成返原图）')
  for (const [label, q] of [['w=abc', 'w=abc'], ['w=0', 'w=0'], ['w=-1', 'w=-1'], ['w=999999', 'w=999999'], ['w=360.5', 'w=360.5'], ['w=(空)', 'w=']] as const) {
    const r = await app.request(`/static/images/x.png?${q}`)
    check(`C ${label} ⇒ 404`, r.status === 404, { status: r.status })
  }
  const rMin = await app.request(`/static/images/x.png?w=${THUMB_MIN_WIDTH}`)
  const rMax = await app.request(`/static/images/x.png?w=${THUMB_MAX_WIDTH}`)
  check('C 边界宽度（下限/上限）⇒ 200（合法宽度不能被误杀）', rMin.status === 200 && rMax.status === 200, { min: rMin.status, max: rMax.status })

  group('D 缓存落盘 + 二次命中（AC4）')
  const cacheDir = join(storageRoot, '.thumbs')
  const files = existsSync(cacheDir) ? readdirSync(cacheDir) : []
  check('D1 <data>/static/.thumbs 下有缓存文件', files.length > 0, { cacheDir, files })
  check('D2 缓存文件名含 w360', files.some(f => f.includes('w360')), files.slice(0, 3))
  // 把源图换成 1×1 ⇒ 若缓存命中，返回的仍是第一次那张 360 宽缩略图（重生成会是 1px 宽）
  const tiny = await sharp({ create: { width: 1, height: 1, channels: 3, background: { r: 0, g: 255, b: 0 } } }).png().toBuffer()
  writeFileSync(join(storageRoot, 'images', 'x.png'), tiny)
  const rHit = await app.request('/static/images/x.png?w=360')
  const bHit = Buffer.from(await rHit.arrayBuffer())
  const mHit = bHit.length ? await sharp(bHit).metadata() : null
  check('D3 二次同参请求命中缓存（宽度仍 360，不是重新缩放的新源图）', mHit?.width === 360, { width: mHit?.width })
  check('D4 二次请求字节与首次一致（同一张缓存文件）', bHit.length === b360.length, { first: b360.length, second: bHit.length })

  group('E 默认分支的路径口径（生产真实解析）')
  const resolved = resolveStaticSourcePath('static/images/x.png')
  check('E1 解析到 <data>/static/images/x.png', resolved === join(storageRoot, 'images', 'x.png'), { resolved, expect: join(storageRoot, 'images', 'x.png') })
  check('E2 解析结果不含双 static（旧 bug 的形状）', !resolved.includes(`${join('static', 'static')}`), { resolved })
  check('E3 解析到的文件真实存在', existsSync(resolved), { resolved })
  check('E4 缓存目录 = <data>/static/.thumbs', resolveThumbCacheDir() === cacheDir, { got: resolveThumbCacheDir(), expect: cacheDir })

  group('F 生产接线（index.ts）')
  const indexTs = read('backend/src/index.ts')
  check('F1 index.ts 调 createStaticThumbnailMiddleware() 不传参数（生产走默认路径）',
    /app\.use\('\/static\/\*',\s*createStaticThumbnailMiddleware\(\)\)/.test(indexTs))
  const midIdx = indexTs.indexOf('createStaticThumbnailMiddleware()')
  const staticIdx = indexTs.indexOf("app.use('/static/*', serveStatic(")
  check('F2 缩略中间件排在 serveStatic 之前', midIdx > 0 && staticIdx > midIdx, { midIdx, staticIdx })
  check('F3 生产不再出现旧的双 static 写法（path.dirname(getAbsolutePath(...)) 当数据根）',
    !/dataRoot\s*=\s*options\?\.dataRoot\s*\|\|\s*path\.dirname\(getAbsolutePath/.test(indexTs)
    && !/path\.dirname\(getAbsolutePath\(THUMB_CACHE_DIRNAME\)\)/.test(read('backend/src/utils/static-thumbnail.ts')))

  group('G 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfCode = self.split('\n').filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') }).join('\n')
  check('G1 本脚本零 HTTP（只用 app.request，不发 socket）', !/(?<![$\w])fetch\s*\(/.test(selfCode) && !/https?:\/\//.test(selfCode.replace(/https?:\/\/[^\s'"]+/g, '')))
  check('G2 本脚本零扣费', !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
  check('G3 本脚本没有注入 dataRoot（否则就不是生产默认路径）', !/createStaticThumbnailMiddleware\s*\(\s*\{/.test(selfCode))
  check('G4 断言脚本只写临时目录（不碰生产 data/）', !/resolve\(ROOT,\s*'data/.test(selfCode))

  rmSync(dataRoot, { recursive: true, force: true })

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
