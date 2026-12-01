// ★ msg-20261201-002 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-aspect-ratio.ts
//   ★ 全部是纯函数 + 页面源码断言, 不连数据库/不发请求/不打开浏览器
/**
 * ★ msg-20261201-002 离线断言组: 预览容器比例跟随剧集画幅 (方案 A)
 *   A 画幅 → CSS aspect-ratio 值 (9:16 → 9/16 / 16:9 → 16/9 …)   → AC1
 *   B 认不出/空/非法 → 一律 16/9 兜底 (不崩、不空白)            → AC4
 *   C 竖屏判定 (高 > 宽) → 9:16/3:4/2:3/4:5 竖, 16:9/4:3/1:1 横  → AC1 + AC5
 *   D 页面源码: 4 处容器 (视频卡片/详情预览/资产卡/首尾帧缩略图) 都跟画幅 → AC1 + AC2
 *   E 零回归 / do_not_touch: 横屏老规则一行没删、宫格缩略图没碰、
 *     没靠 object-fit: contain 蒙混 (方案 A 必须是容器跟画幅)     → AC3 + AC4
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  DEFAULT_ASPECT_RATIO,
  aspectRatioCss,
  isPortraitAspectRatio,
  parseAspectRatio,
} from '../../frontend/app/utils/aspect-ratio.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

/** 找仓库根 (从 cwd 往上找, 兼容在 backend/ 或仓库根跑) */
function findRepoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, 'frontend/app/pages/drama'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}

const ROOT = findRepoRoot()
const PAGE = resolve(ROOT, 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const src = readFileSync(PAGE, 'utf-8')
/** 统计子串出现次数 */
function countOf(needle: string): number {
  return src.split(needle).length - 1
}

/** 取某条 CSS 规则块 (从选择器到下一个 '}' 之间) */
function cssBlock(selector: string): string {
  const i = src.indexOf(selector)
  if (i < 0) return ''
  const j = src.indexOf('}', i)
  return j < 0 ? '' : src.slice(i, j + 1)
}

// ── A 画幅 → CSS aspect-ratio 值 ──────────────────────────────────────────
group('A 画幅 → CSS aspect-ratio 值 (AC1)')
check('9:16 → 9/16', aspectRatioCss('9:16') === '9/16', aspectRatioCss('9:16'))
check('16:9 → 16/9', aspectRatioCss('16:9') === '16/9', aspectRatioCss('16:9'))
check('4:3 → 4/3', aspectRatioCss('4:3') === '4/3', aspectRatioCss('4:3'))
check('1:1 → 1/1', aspectRatioCss('1:1') === '1/1', aspectRatioCss('1:1'))
check('3:4 → 3/4 (竖屏)', aspectRatioCss('3:4') === '3/4', aspectRatioCss('3:4'))
check('2:3 → 2/3', aspectRatioCss('2:3') === '2/3', aspectRatioCss('2:3'))
check('4:5 → 4/5', aspectRatioCss('4:5') === '4/5', aspectRatioCss('4:5'))
check('带空格 "9 : 16" → 9/16', aspectRatioCss(' 9 : 16 ') === '9/16', aspectRatioCss(' 9 : 16 '))
check('解析结果带 w/h/portrait', (() => {
  const p = parseAspectRatio('9:16')
  return !!p && p.w === 9 && p.h === 16 && p.portrait === true && p.css === '9/16'
})())

// ── B 兜底 ────────────────────────────────────────────────────────────────
group('B 认不出/空/非法 → 16/9 兜底 (AC4 不崩不空白)')
const FALLBACK = '16/9'
check('空串 → 16/9', aspectRatioCss('') === FALLBACK, aspectRatioCss(''))
check('纯空格 → 16/9', aspectRatioCss('   ') === FALLBACK)
check('null → 16/9', aspectRatioCss(null) === FALLBACK)
check('undefined → 16/9', aspectRatioCss(undefined) === FALLBACK)
check("'adaptive' → 16/9", aspectRatioCss('adaptive') === FALLBACK)
check("'abc' → 16/9", aspectRatioCss('abc') === FALLBACK)
check('0:16 (宽为 0) → 16/9', aspectRatioCss('0:16') === FALLBACK)
check('9:0 (高为 0) → 16/9', aspectRatioCss('9:0') === FALLBACK)
check('16:9:21 (非法格式) → 16/9', aspectRatioCss('16:9:21') === FALLBACK)
check('兜底常量就是 16:9', DEFAULT_ASPECT_RATIO === '16:9', DEFAULT_ASPECT_RATIO)

// ── C 竖屏判定 ────────────────────────────────────────────────────────────
group('C 竖屏判定 高 > 宽 (AC1 + AC5)')
check('9:16 是竖屏', isPortraitAspectRatio('9:16') === true)
check('3:4 是竖屏', isPortraitAspectRatio('3:4') === true)
check('2:3 是竖屏', isPortraitAspectRatio('2:3') === true)
check('4:5 是竖屏', isPortraitAspectRatio('4:5') === true)
check('16:9 不是竖屏', isPortraitAspectRatio('16:9') === false)
check('4:3 不是竖屏', isPortraitAspectRatio('4:3') === false)
check('1:1 不是竖屏', isPortraitAspectRatio('1:1') === false)
check('认不出 → 不算竖屏 (横屏老样式原样)', isPortraitAspectRatio('adaptive') === false)
check('空 → 不算竖屏', isPortraitAspectRatio('') === false)

// ── D 页面源码: 4 处容器都跟剧集画幅 ─────────────────────────────────────
group('D 页面源码: 4 处容器跟画幅 (AC1 + AC2)')
check('视频卡片 .prod-cover 绑定画幅 (2 处)', countOf('<div class="prod-cover" :style="{ aspectRatio: previewAspectCss }">') === 2,
  countOf('<div class="prod-cover" :style="{ aspectRatio: previewAspectCss }">'))
check('详情面板预览 .detail-preview-media 绑定画幅 (2 处)',
  countOf('<div class="detail-preview-media" :style="{ aspectRatio: previewAspectCss }">') === 2)
check('首尾帧缩略图 .frame-thumb 绑定画幅 (2 处)',
  countOf('<div class="frame-thumb" :style="{ aspectRatio: previewAspectCss }"') === 2)
check('资产卡 .asset-cover 用 assetCoverStyle (3 处: 角色/场景/道具)', countOf(':style="assetCoverStyle"') === 3,
  countOf(':style="assetCoverStyle"'))
check('资产卡 style 绑定数 = 3 且都在 asset-cover 上',
  countOf('<div class="asset-cover" :style="assetCoverStyle">') === 2
  && countOf('<div class="asset-cover wide" :style="assetCoverStyle">') === 1)
check('网格挂 is-portrait (prod-grid 2 + asset-grid 3 = 5)', countOf("'is-portrait': isPortraitPreview") === 7,
  countOf("'is-portrait': isPortraitPreview"))
check('previewAspectCss 来自纯函数', src.includes('const previewAspectCss = computed<string>(() => aspectRatioCss(dramaPreviewAspect.value))'))
check('isPortraitPreview 来自纯函数', src.includes('const isPortraitPreview = computed<boolean>(() => isPortraitAspectRatio(dramaPreviewAspect.value))'))
check('assetCoverStyle 只在竖屏给比例 (横屏 → undefined)',
  /const assetCoverStyle[\s\S]{0,200}isPortraitPreview\.value \? \{ aspectRatio: previewAspectCss\.value \} : undefined/.test(src))
check('画幅取【原始】metadata.aspect_ratio (不走生成侧白名单)',
  src.includes("const a = j?.aspect_ratio\n    return typeof a === 'string' && a.trim() ? a.trim() : '16:9'"))
check('CSS: .prod-grid.is-portrait 列宽收窄到 140px', /\.prod-grid\.is-portrait \{[^}]*minmax\(140px/.test(src))
check('CSS: .asset-grid.is-portrait 列宽收窄到 120px', /\.asset-grid\.is-portrait \{[^}]*minmax\(120px/.test(src))
check('CSS: .frame-thumb.is-portrait 缩略图收窄', /\.frame-thumb\.is-portrait \{[^}]*width:/.test(src))

// ── E 零回归 / do_not_touch ───────────────────────────────────────────────
group('E 零回归 / do_not_touch (AC3 + AC4)')
check('横屏兜底规则 .prod-cover aspect-ratio: 16/9 仍在', cssBlock('.prod-cover {').includes('aspect-ratio: 16/9'))
check('横屏兜底规则 .detail-preview-media aspect-ratio: 16/9 仍在', cssBlock('.detail-preview-media {').includes('aspect-ratio: 16/9'))
check('资产卡老比例 .asset-cover aspect-ratio: 1 仍在', cssBlock('.asset-cover {').includes('aspect-ratio: 1'))
check('资产卡老比例 .asset-cover.wide aspect-ratio: 16/9 仍在', cssBlock('.asset-cover.wide {').includes('aspect-ratio: 16/9'))
check('首尾帧老规则 width: 130px + aspect-ratio: 16/9 仍在', cssBlock('.frame-thumb {').includes('width: 130px') && cssBlock('.frame-thumb {').includes('aspect-ratio: 16/9'))
check('生成侧白名单 (横竖屏下拉默认值) 没动',
  src.includes("['16:9', '9:16', '4:3', '1:1'].includes(a) ? a : '16:9'"))
check('宫格缩略图 .grid-history-thumb 仍是 16 / 9 且没挂 is-portrait',
  cssBlock('.grid-history-thumb {').includes('aspect-ratio: 16 / 9')
  && !cssBlock('.grid-history-thumb {').includes('is-portrait'))
check('宫格缩略图 .latest-grid-strip-thumb 仍是 16 / 9 且没挂 is-portrait',
  /\.latest-grid-strip-thumb\s*\{[^}]*aspect-ratio: 16 \/ 9/.test(src)
  && !/\.latest-grid-strip-thumb[^{]*\{[^}]*is-portrait/.test(src))
check('方案 A: 4 处预览容器的【图片】规则仍是 cover (002 的修法是容器跟画幅, 不是改 img 的裁切)',
  ['.prod-cover img {', '.detail-preview-media img {', '.asset-cover img {', '.frame-thumb img {']
    .every((sel) => cssBlock(sel).includes('object-fit: cover')))
check('页面里 object-fit: contain 只有 2 处: 宫格大图 .grid-preview-img (改动前就有) + .prod-video (003 新增)',
  countOf('object-fit: contain') === 2
  && cssBlock('.grid-preview-img {').includes('object-fit: contain')
  && cssBlock('.prod-video {').includes('object-fit: contain'),
  countOf('object-fit: contain'))
check('Sprint 41 懒加载没动 (默认不挂 video + preload=none 仍在)',
  src.includes('preload="none"') && src.includes('shotVideoActive(sb, false)'))

// ── F .prod-video 全屏/放大态 (msg-20261201-003) ───────────────────────────
group('F .prod-video 全屏/放大态 (msg-20261201-003)')
check('★ .prod-video 的 object-fit 必须是 contain (不得再是 cover)',
  cssBlock('.prod-video {').includes('object-fit: contain')
  && !cssBlock('.prod-video {').includes('object-fit: cover'))
check('.prod-video 的其它属性没动 (width/height/background/display)',
  cssBlock('.prod-video {').includes('width: 100%')
  && cssBlock('.prod-video {').includes('height: 100%')
  && cssBlock('.prod-video {').includes('background: #000')
  && cssBlock('.prod-video {').includes('display: block'))
check('do_not_touch: .export-video 没写 object-fit (成片播放器全屏走 UA contain, 本来就不裁)',
  cssBlock('.export-video {').length > 0 && !cssBlock('.export-video {').includes('object-fit'))
check('do_not_touch: 002 的容器比例逻辑一行没动 (4 处仍绑 previewAspectCss / assetCoverStyle)',
  countOf(':style="{ aspectRatio: previewAspectCss }') === 6 && countOf(':style="assetCoverStyle"') === 3)
check('do_not_touch: .prod-grid / .asset-grid 列宽没动 (仍是 190px / 170px)',
  cssBlock('.prod-grid {').includes('minmax(190px, 1fr)')
  && cssBlock('.asset-grid {').includes('minmax(170px, 1fr)'))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
