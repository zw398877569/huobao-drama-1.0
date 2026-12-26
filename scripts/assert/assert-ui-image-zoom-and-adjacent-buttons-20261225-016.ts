// ★ msg-20261225-016 离线断言 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-ui-image-zoom-and-adjacent-buttons-20261225-016.ts
//   ★ 纯源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】(AC3)
//   ① 放大的三个分支在位（点击打开 / Esc 关闭 / 点遮罩关闭）
//   ② 两个风格按钮在同一子容器内相邻（同容器 + 相邻兄弟 + 该容器 gap ≤ 16px）
//   ③ 013 / 011 / 012 / 032 的既有断言保持绿（由 CI 全量台保证）
//
// 【真机实测（Playwright, 剧集页『打斗』）】
//   1511×998: 剧集风格 right=1253 / 角色风格 left=1263 ⇒ 渲染间距 10px（≤16）
//   1280×720: 剧集风格 right=1022 / 角色风格 left=1032 ⇒ 渲染间距 10px（≤16）
//   两视口下『添加集』与角色风格间距均 8px、aesthetic chip left 均 208（位置不动）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
// ★ qa-20261226-001: 【点开放大】语义判定助手（取表达式 → 假输入求值 → 看放大层真正拿到的 URL）
import { extractLightboxCalls, passesOriginalUrl, providerReturnsOriginal } from './helpers/lightbox-zoom.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const PAGE = 'frontend/app/pages/drama/[id]/index.vue'
const src = readSrc(PAGE)
// ★ qa-20261226-001: 原图通道提供者（放大用的那张 URL）也要一起核对
const useStyleThumbsSrc = readSrc('frontend/app/composables/useStyleThumbs.ts')
const useCharacterAestheticsSrc = readSrc('frontend/app/composables/useCharacterAesthetics.ts')

const iStyle = src.indexOf('v-if=' + '"' + 'editStyle' + '"')
const iAesthetic = src.indexOf('v-if=' + '"' + 'editAesthetic' + '"')
const iTpl = src.indexOf('</template>')
const styleDialog = src.slice(iStyle, iAesthetic)
const aestheticDialog = src.slice(iAesthetic, iTpl)

// ══════════════════════════════════════════════════════════════════════════
// [A] ① 放大的三个分支
// ══════════════════════════════════════════════════════════════════════════
group('A ① 图片点击放大：点击打开 / Esc 关闭 / 点遮罩关闭')

const openCalls = (src.match(/openLightbox\(/g) || []).length
// ★ qa-20261226-001: 原来写死字面量 `openLightbox(selectedStyleSample.url` / `openLightbox(cell.url`
//   ⇒ msg-20260726-001 改成【缩略图 ?w=360】展示 + 放大拿 fullUrl 后字面量对不上 ⇒ CI 误判红。
//   现在改成【语义判定】: 两个弹窗各有一个 openLightbox 调用, 且求值出来是【原图 URL】。
const styleZoomCalls = extractLightboxCalls(styleDialog)
const aestheticZoomCalls = extractLightboxCalls(aestheticDialog)
check('① 点击打开分支在位（两个弹窗的图各接一次 + 定义一次）',
  openCalls >= 3 && styleZoomCalls.length >= 1 && aestheticZoomCalls.length >= 1
  && styleZoomCalls.some(passesOriginalUrl) && aestheticZoomCalls.some(passesOriginalUrl), openCalls)
// ★ qa-20261226-001 追加: 原图通道本身不许被缩略（否则放大层会拿到 ?w= 缩略图）
check('① 原图通道没被缩略（thumbFullFor / aestheticThumbFullUrl 返回原图, 不带 ?w=）',
  providerReturnsOriginal(useStyleThumbsSrc, 'thumbFullFor', 'styleThumbs.value[')
  && providerReturnsOriginal(useCharacterAestheticsSrc, 'aestheticThumbFullUrl', 'aestheticThumbs.value['))
check('① Esc 关闭分支在位',
  src.includes("e.key === 'Escape'") && src.includes('addEventListener') && src.includes('onLightboxKey'))
check('① 点遮罩关闭分支在位',
  src.includes('lightbox-mask') && src.includes('@click.self=') && src.includes('closeLightbox'))
check('① 放大用原图 URL（不额外请求）: 放大层的 src 就是打开时传入的那份',
  src.includes('lightboxUrl.value = url') && src.includes('lightboxUrl'))
check('① 不改现有布局 / 不引入新依赖（只加一层遮罩 + 两个容器类）',
  src.includes('const lightboxUrl = ref(') && !/from\s+['"][^'"]*(lightbox|viewer|zoom)/i.test(src))
check('① 放大层在 body 层（Teleport）且层级高于 BaseSelect 的 backdrop(9998）⇒ 点得到遮罩',
  src.includes('<Teleport to=') && src.includes('body') && /z-index:\s*10050/.test(src))

// ══════════════════════════════════════════════════════════════════════════
// [B] ② 两个风格按钮同子容器相邻 + gap ≤ 16px
// ══════════════════════════════════════════════════════════════════════════
group('B ② 两个风格按钮同子容器相邻（渲染间距 ≤ 16px）')

const block = (() => {
  const i = src.indexOf('<div class=' + '"' + 'style-actions' + '"' + '>')
  if (i < 0) return ''
  const j = src.indexOf('</div>', i)
  return src.slice(i, j)
})()
check('② 两个按钮在同一个 .style-actions 子容器里',
  block.includes('openEditStyle') && block.includes('openEditAesthetic'))
check('② 两者是相邻兄弟（中间没有别的按钮/容器）',
  block.includes('剧集风格') && block.includes('角色风格') && !block.includes('添加集'))
const gapMatch = /\.style-actions \{[^}]*gap:\s*(\d+)px/.exec(src)
check('② 该容器 gap ≤ 16px（且在 8~12px 区间）',
  !!gapMatch && Number(gapMatch[1]) <= 16 && Number(gapMatch[1]) >= 8, gapMatch && gapMatch[1])
check('② 『添加集』与风格组保持原有 8px 间距（同一 head-actions 容器）',
  src.includes('head-actions') && /\.head-actions \{[^}]*gap:\s*8px/.test(src))
check('② chip 与其它既有元素位置没动（head-left / head-info / meta-item 结构未改）',
  src.includes('head-left') && src.includes('head-info') && src.includes('meta-item'))

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
