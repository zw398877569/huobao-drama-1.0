// ★ qa-20261207-003 离线断言脚本 (可复跑):
//   npx tsx scripts/assert/assert-style-thumb-local-first.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1  推荐候选卡片显示样例图 (剧集页)
 *   AC2  剧集页 19 图网格 + 当前画风样例图 (同一 composable ⇒ 一处修好)
 *   AC3  取值优先级 = localPath → minioUrl → imageUrl
 *   AC4  加载失败降级占位 (@error → markThumbFailed 保留)
 *   AC5  零后端改动 + images 接口其它消费点自查口径
 *   AC6  离线机械判定
 *   do_not_touch: 19 预设未动 / 未动全局配色 / 未改 images 接口返回结构
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { styleThumbUrl, toBrowserUrl } from '../../frontend/app/utils/style-thumb-url.ts'
import { VISUAL_STYLES } from '../../backend/src/utils/visual-style-prompt.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')
const stripComments = (src: string) => src.split('\n')
  .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')

const PAGE_EP = 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue'
const PAGE_DRAMA = 'frontend/app/pages/drama/[id]/index.vue'
const COMPOSABLE = 'frontend/app/composables/useStyleThumbs.ts'

group('A 取值优先级 (AC3, 纯函数)')
check('A1 localPath 优先于 imageUrl (★ AC3 核心)',
  styleThumbUrl({ localPath: 'static/images/a.png', imageUrl: 'https://x/y.png' }) === '/static/images/a.png')
check('A2 localPath 优先于 minioUrl',
  styleThumbUrl({ localPath: 'static/images/a.png', minioUrl: 'https://m/a.png' }) === '/static/images/a.png')
check('A3 三者齐全时 localPath 赢',
  styleThumbUrl({ localPath: 'static/images/a.png', minioUrl: 'https://m/a.png', imageUrl: 'https://x/y.png' }) === '/static/images/a.png')
check('A4 无 localPath ⇒ minioUrl',
  styleThumbUrl({ minioUrl: 'https://m/a.png', imageUrl: 'https://x/y.png' }) === 'https://m/a.png')
check('A5 只剩 imageUrl ⇒ 用外链 (兜底)',
  styleThumbUrl({ imageUrl: 'https://x/y.png' }) === 'https://x/y.png')
check('A6 snake_case 兜底 (local_path/minio_url/image_url)',
  styleThumbUrl({ local_path: 'static/images/a.png', minio_url: 'https://m/a.png', image_url: 'https://x/y.png' }) === '/static/images/a.png'
  && styleThumbUrl({ minio_url: 'https://m/a.png', image_url: 'https://x/y.png' }) === 'https://m/a.png'
  && styleThumbUrl({ image_url: 'https://x/y.png' }) === 'https://x/y.png')
check('A7 空串字段跳过 (localPath:"" ⇒ 落到 minioUrl)',
  styleThumbUrl({ localPath: '', minioUrl: 'https://m/a.png', imageUrl: 'https://x/y.png' }) === 'https://m/a.png')
check('A8 三个都没有 ⇒ 空串 (调用方渲染占位)',
  styleThumbUrl({ style: 'shaw' }) === '')
check('A9 已带前导斜杠不重复加',
  styleThumbUrl({ localPath: '/static/images/a.png' }) === '/static/images/a.png')
check('A10 http(s) 外链原样返回', toBrowserUrl('https://x/y.png') === 'https://x/y.png')
check('A11 null / undefined / 非对象 ⇒ 空串',
  styleThumbUrl(null) === '' && styleThumbUrl(undefined) === '' && styleThumbUrl('x') === '')

group('B 真实响应形状 (生产 GET /api/v1/images?image_type=style_thumbnail 的一行)')
const REAL_ROW = {
  style: 'shaw',
  imageType: 'style_thumbnail',
  imageUrl: 'https://file4.aitohumanize.com/file/f5c37840b9ff49528d510169d2aca049.png',
  minioUrl: null,
  localPath: 'static/images/b6c81cea-4017-44bd-8b0a-8a29e46bd6cd.png'
}
const realUrl = styleThumbUrl(REAL_ROW)
check('B1 真实行 ⇒ 取本地副本', realUrl === '/static/images/b6c81cea-4017-44bd-8b0a-8a29e46bd6cd.png', realUrl)
check('B2 真实行 ⇒ 绝不返回 provider 外链 (2 小时就 404)', !realUrl.includes('aitohumanize.com'))

group('C 接线 (AC1 / AC2 / AC4)')
const comp = read(COMPOSABLE)
const compCode = stripComments(comp)
check('C1 useStyleThumbs 走 styleThumbUrl 纯函数',
  /styleThumbUrl\s*\(/.test(compCode) && /from\s*['"]~\/utils\/style-thumb-url['"]/.test(comp))
check('C2 useStyleThumbs 不再直读 r?.image_url / r?.imageUrl',
  !/image_url/.test(compCode) && !/\.imageUrl/.test(compCode))
const ep = read(PAGE_EP)
const dr = read(PAGE_DRAMA)
check('C3 两个消费页都用 useStyleThumbs 的 thumbFor (候选卡片 + 19 网格)',
  ep.includes('useStyleThumbs') && ep.includes('thumbFor') && dr.includes('useStyleThumbs') && dr.includes('thumbFor'))
check('C4 两页都保留 @error → markThumbFailed 降级 (AC4)',
  ep.includes('@error="markThumbFailed(') && dr.includes('@error="markThumbFailed('))
check('C5 占位兜底仍在 (没有图时渲染占位框)', ep.includes('暂无样例图'))

group('D do_not_touch')
const fixCommit = execSync('git log --format=%H --diff-filter=A -1 -- frontend/app/utils/style-thumb-url.ts', { cwd: ROOT }).toString().trim()
if (fixCommit) {
  const base = execSync(`git rev-parse ${fixCommit}^`, { cwd: ROOT }).toString().trim()
  const backendDiff = execSync(`git diff --name-only ${base}..${fixCommit} -- backend/`, { cwd: ROOT }).toString().trim()
  check('AC5 零后端改动 (images 接口返回结构原样)', backendDiff === '', backendDiff)
  const frontendDiff = execSync(`git diff --name-only ${base}..${fixCommit} -- frontend/`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
  check('AC8 改动范围只在前端 (新 utils + useStyleThumbs; 页面不需改)', frontendDiff.length === 2, frontendDiff)
} else {
  console.log('  · (未找到本单 commit —— 「零后端改动 / 改动范围」两条待 commit 后复跑才判定)')
}
check('do_not_touch: 26 个画风预设（既有 20 个 + msg-20261219-003 新增 2 个 + msg-20261225-017 新增 4 个）', VISUAL_STYLES.length === 26 && VISUAL_STYLES.some(s => s.slug === 'shaw'))
check('do_not_touch: 后端 success() 统一响应形状没改',
  read('backend/src/utils/response.ts').includes("c.json({ code: 200, data, message: 'success' })"))

group('E 自检')
const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
const selfCode = self.split('// ── E 自检')[0].split('\n')
  .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')
check('本脚本零 HTTP (不发任何网络请求)',
  !/\$fetch\s*\(/.test(selfCode) && !/(?<![$\w])fetch\s*\(/.test(selfCode) && !/axios\.\w+\s*\(/.test(selfCode))
check('本脚本零扣费 (无生图/生视频/配音调用)',
  !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
check('本脚本不依赖工作树状态 (git 类断言只用 commit 对比)',
  !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
