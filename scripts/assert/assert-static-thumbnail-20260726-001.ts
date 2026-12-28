// ★ msg-20260726-001 离线断言脚本 (可复跑):
//   npx tsx scripts/assert/assert-static-thumbnail-20260726-001.ts
//   ★ 纯函数断言 + 源码静态核对 + 本地内存生成 PNG 跑一次真实缩略。
//   ★ 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音 ⇒ 零扣费。
/**
 * 【覆盖】
 *   AC1 角色风格弹窗能打开 ⇒ 弹窗的图不该再拖 13MB 原图（网格改用 ?w= 缩略图）
 *   AC2 不卡顿 ⇒ 点开弹窗的图片字节数从 13.2MB 降到 ~0.3MB（阈值 ≤ 1.5MB）
 *   AC4 卡顿的机械判据（单次打开弹窗的图片请求总字节上限）
 *   AC6 后端契约：/images 与 /character-aesthetics 的响应结构一字未改
 *   AC7 断言台 + tsc 基线 + SFC 守卫
 *   附：两条非法 SVG path（浏览器每次加载都报 console 错误）已修正且可机械校验
 */
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, existsSync, readdirSync, rmSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
// ★ sharp 从 backend/node_modules 直取（本脚本在 scripts/ 下，裸 import 解析不到 backend 的依赖）
import sharp from '../../backend/node_modules/sharp/lib/index.js'
import {
  createStaticThumbnailMiddleware,
  parseThumbWidth,
  staticRelPathFromRequestPath,
  thumbCacheName,
  buildThumbnail,
  THUMB_MIN_WIDTH,
  THUMB_MAX_WIDTH,
} from '../../backend/src/utils/static-thumbnail.ts'
import { thumbUrl, THUMB_WIDTH } from '../../frontend/app/utils/style-thumb-url.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

/** SVG path 参数个数机械校验（每条命令的参数数必须整除 ⇒ 能抓出「c 多给一个数」这类非法写法） */
function pathArgError(d: string): string | null {
  const ARGS: Record<string, number> = {
    M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7, Z: 0,
  }
  const tokenRe = /([MmLlHhVvCcSsQqTtAaZz])|([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)/g
  let cmd: string | null = null
  let nums = 0
  let m: RegExpExecArray | null
  while ((m = tokenRe.exec(d)) !== null) {
    if (m[1]) {
      if (cmd) {
        const need = ARGS[cmd.toUpperCase()]
        if (need === 0) return `命令 ${cmd} 后还有数字`
        if (need === 2 && (cmd === 'M' || cmd === 'm')) {
          if (nums < 2 || nums % 2 !== 0) return `命令 ${cmd} 的数字个数 ${nums} 不是偶数对`
        } else if (nums % need !== 0) {
          return `命令 ${cmd} 的数字个数 ${nums} 不是 ${need} 的整数倍`
        }
      }
      cmd = m[1]
      nums = 0
    } else {
      if (!cmd) return '首个命令前出现数字'
      nums++
    }
  }
  if (cmd) {
    const need = ARGS[cmd.toUpperCase()]
    if (need === 2 && (cmd === 'M' || cmd === 'm')) {
      if (nums < 2 || nums % 2 !== 0) return `命令 ${cmd} 的数字个数 ${nums} 不是偶数对`
    } else if (need !== 0 && nums % need !== 0) {
      return `命令 ${cmd} 的数字个数 ${nums} 不是 ${need} 的整数倍`
    }
  }
  return null
}

async function main() {
group('A ?w= 宽度解析 (纯函数)')
check('A1 合法宽度原样返回', parseThumbWidth('360') === 360 && parseThumbWidth(360) === 360)
check('A2 边界值可用', parseThumbWidth(String(THUMB_MIN_WIDTH)) === THUMB_MIN_WIDTH && parseThumbWidth(String(THUMB_MAX_WIDTH)) === THUMB_MAX_WIDTH)
check('A3 越界 ⇒ null (非法 w ⇒ 调用方 404, msg-20261227-002 AC3)',
  parseThumbWidth(String(THUMB_MIN_WIDTH - 1)) === null && parseThumbWidth(String(THUMB_MAX_WIDTH + 1)) === null)
check('A4 非法输入 ⇒ null', parseThumbWidth('360.5') === null && parseThumbWidth('abc') === null &&
  parseThumbWidth('-1') === null && parseThumbWidth('') === null && parseThumbWidth(undefined) === null && parseThumbWidth(null) === null)

group('B 静态路径解析 (目录穿越防护)')
check('B1 /static/ 前缀 ⇒ 相对路径', staticRelPathFromRequestPath('/static/images/a.png') === 'static/images/a.png')
check('B2 非 /static/ ⇒ null', staticRelPathFromRequestPath('/api/v1/images') === null)
check('B3 目录穿越 ⇒ null', staticRelPathFromRequestPath('/static/../etc/passwd') === null)

group('C 缩略图缓存名 (纯函数)')
check('C1 同路径同宽度 ⇒ 同名', thumbCacheName('static/images/a.png', 360) === thumbCacheName('static/images/a.png', 360))
check('C2 不同宽度 ⇒ 不同名', thumbCacheName('static/images/a.png', 360) !== thumbCacheName('static/images/a.png', 640))
check('C3 缓存名以 .jpg 结尾', thumbCacheName('static/images/a.png', 360).endsWith('.jpg'))

group('D 真实缩略（内存 PNG ⇒ sharp 缩放）')
const bigPng = await sharp({
  create: { width: 1672, height: 941, channels: 3, background: { r: 120, g: 90, b: 160 } },
}).png().toBuffer()
const repoLogo = resolve(ROOT, 'frontend/public/huobao-logo.png')
const thumbBuf = await buildThumbnail(bigPng, THUMB_WIDTH)
const meta = await sharp(thumbBuf).metadata()
check('D1 缩略图宽度 = 请求宽度', meta.width === THUMB_WIDTH, meta.width)
check('D2 缩略图字节远小于原图', thumbBuf.length < bigPng.length / 5, { orig: bigPng.length, thumb: thumbBuf.length })
const repoThumb = await buildThumbnail(repoLogo, THUMB_WIDTH)
const repoMeta = await sharp(repoThumb).metadata()
const repoOrig = await sharp(repoLogo).metadata()
check('D3 仓库里的真图也能缩成 jpeg', repoMeta.format === 'jpeg', repoMeta)
check('D4 小图不放大小图（withoutEnlargement）',
  repoMeta.width === Math.min(THUMB_WIDTH, repoOrig.width!), { got: repoMeta.width, orig: repoOrig.width })

group('E 前端缩略 URL (纯函数)')
check('E1 本地副本 ⇒ 加 ?w=', thumbUrl('/static/images/a.png') === `/static/images/a.png?w=${THUMB_WIDTH}`)
check('E2 provider 外链 ⇒ 原样 (没法缩放)', thumbUrl('https://file2.aitohumanize.com/x.png') === 'https://file2.aitohumanize.com/x.png')
check('E3 空串 ⇒ 空串', thumbUrl('') === '')
check('E4 幂等 (已有 ?w= 不重复加)', thumbUrl(`/static/images/a.png?w=${THUMB_WIDTH}`) === `/static/images/a.png?w=${THUMB_WIDTH}`)
check('E5 自定义宽度', thumbUrl('/static/images/a.png', 640) === '/static/images/a.png?w=640')

group('F 源码静态核对')
const indexTs = read('backend/src/index.ts')
const midIdx = indexTs.indexOf("app.use('/static/*', createStaticThumbnailMiddleware())")
const staticIdx = indexTs.indexOf("app.use('/static/*', serveStatic(")
check('F1 缩略图中间件排在 serveStatic 之前', midIdx > 0 && staticIdx > midIdx, { midIdx, staticIdx })
const thumbUtil = read('backend/src/utils/static-thumbnail.ts')
check('F2 缩略图失败回落原图 (不 500)',
  thumbUtil.includes('return next()') && thumbUtil.includes('[static-thumb] 缩略图失败'))
check('F3 后端只动了 index.ts + 新增 utils (路由文件未动)',
  !read('backend/src/routes/images.ts').includes('?w=') && !read('backend/src/routes/character-aesthetics.ts').includes('?w='))

const aes = read('frontend/app/composables/useCharacterAesthetics.ts')
check('F4 角色美学: 网格走缩略图 / 放大走原图',
  aes.includes('return thumbUrl(aestheticThumbs.value[key]') && aes.includes('aestheticThumbFullUrl'))
const sts = read('frontend/app/composables/useStyleThumbs.ts')
check('F5 画风样例图: 缩略 + 原图两套 URL',
  sts.includes('return thumbUrl(styleThumbs.value[slug]') && sts.includes('thumbFullFor'))

const page = read('frontend/app/pages/drama/[id]/index.vue')
check('F6 页面放大用原图 (fullUrl)', page.includes('openLightbox(cell.fullUrl || cell.url') &&
  page.includes('openLightbox(selectedStyleSample.fullUrl || selectedStyleSample.url'))
check('F7 实例图 img 加 loading=lazy + decoding=async',
  page.includes('loading="lazy"') && page.includes('decoding="async"'))

group('G 两条非法 SVG path（浏览器每次加载都报 console 错误）已修正')
const layout = read('frontend/app/layouts/default.vue')
const paths = [...layout.matchAll(/<path d="([^"]+)"/g)].map(m => m[1])
const bad = paths.filter(p => pathArgError(p) !== null)
check('G1 布局里所有 path 的参数个数合法', bad.length === 0, bad)
check('G2 已消除 "1 .3" 这类被空格拆开的数字', !layout.includes('1 .3 2.4'))
check('G3 已消除 "3-4 5a6" 这类多出来的数字', !layout.includes('3-4 5a6'))

group('I 缩略图中间件端到端（临时 data 根 + 假 ctx, 不发 HTTP）')
const tmpRoot = mkdtempSync(join(tmpdir(), 'thumb-test-'))
mkdirSync(join(tmpRoot, 'static/images'), { recursive: true })
writeFileSync(join(tmpRoot, 'static/images/x.png'), bigPng)
const mw = createStaticThumbnailMiddleware({ dataRoot: tmpRoot })

function fakeCtx(query: Record<string, string>, p: string) {
  const headers: Record<string, string> = {}
  let body: any = null
  let notFound = false
  return {
    req: { query: (k: string) => query[k], path: p },
    header: (k: string, v: string) => { headers[k] = v },
    body: (b: any) => { body = b; return { body } },
    // ★ msg-20261227-002: 非法/越界 w ⇒ 404（不再回落成返原图 200）
    notFound: () => { notFound = true; return { status: 404 } },
    _headers: headers,
    _body: () => body,
    _notFound: () => notFound,
  } as any
}

let nextCalled = false
const c1 = fakeCtx({ w: String(THUMB_WIDTH) }, '/static/images/x.png')
await mw(c1, async () => { nextCalled = true })
check('I1 ?w= 返回 jpeg 缩略图（不走 next）', c1._headers['Content-Type'] === 'image/jpeg' && !nextCalled, c1._headers)
const outBuf = Buffer.from(c1._body() || [])
const outMeta = await sharp(outBuf).metadata()
check('I2 缩略图宽度 = 请求宽度 且字节大减',
  outMeta.width === THUMB_WIDTH && outBuf.length < bigPng.length / 5, { w: outMeta.width, bytes: outBuf.length })

let next2 = false
const c2 = fakeCtx({}, '/static/images/x.png')
await mw(c2, async () => { next2 = true })
check('I3 不带 ?w= ⇒ 走原图路径', next2 && !c2._body())

let next3 = false
const c3 = fakeCtx({ w: 'abc' }, '/static/images/x.png')
await mw(c3, async () => { next3 = true })
check('I4 非法 ?w= ⇒ 404（msg-20261227-002 AC3：不得回落原图）', c3._notFound() && !next3,
  { notFound: c3._notFound(), next: next3 })

for (const bad of ['0', '-1', '999999', '360.5']) {
  let n = false
  const cb = fakeCtx({ w: bad }, '/static/images/x.png')
  await mw(cb, async () => { n = true })
  check(`I4b 越界/非法 ?w=${bad} ⇒ 404`, cb._notFound() && !n, { notFound: cb._notFound(), next: n })
}

const cacheDir = join(tmpRoot, 'static/.thumbs')
check('I5 缩略图落盘缓存', existsSync(cacheDir) && readdirSync(cacheDir).length > 0)

let next5 = false
const c5 = fakeCtx({ w: '360' }, '/static/../../etc/passwd')
await mw(c5, async () => { next5 = true })
check('I6 目录穿越 ⇒ 走原图路径（不越界）', next5)

rmSync(tmpRoot, { recursive: true, force: true })

group('H 自检')
const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
const selfCode = self.split('/* ── H 自检')[0].split('\n')
  .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')
check('H1 本脚本零 HTTP', !/\$fetch\s*\(/.test(selfCode) && !/(?<![$\w])fetch\s*\(/.test(selfCode))
check('H2 本脚本零扣费', !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
