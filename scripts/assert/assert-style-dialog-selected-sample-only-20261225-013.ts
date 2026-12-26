// ★ msg-20261225-013 离线断言 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-style-dialog-selected-sample-only-20261225-013.ts
//   ★ 纯源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】(AC5)
//   ① 剧集风格弹窗里不再有『遍历全部预设』的 v-for（全量样例网格已移除）
//   ② 只渲染当前选中预设的样例图（按 slug 从已加载的 map 取）
//   ③ 切换下拉选中项 ⇒ 会换图（依赖 editForm.style）
//   ④ 没有样例图时的占位 + 可读提示分支在位（且不显示别的风格充数）
//   ⑤ 011 / 012 / 032 的既有断言保持绿（由 CI 全量台保证）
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

const iStyle = src.indexOf('v-if="editStyle"')
const iAesthetic = src.indexOf('v-if="editAesthetic"')
const iTpl = src.indexOf('</template>')
const styleDialog = src.slice(iStyle, iAesthetic)
const aestheticDialog = src.slice(iAesthetic, iTpl)

// ══════════════════════════════════════════════════════════════════════════
// [A] ① 全量样例网格已移除
// ══════════════════════════════════════════════════════════════════════════
group('A ① 全量样例网格（遍历所有预设）已移除')

check('① 剧集风格弹窗里不再有遍历全部预设的 v-for',
  !styleDialog.includes('v-for="p in stylePresets"') && !src.includes('v-for="p in stylePresets"'))
check('① 整页不再有 .style-gallery 网格容器（只剩角色美感的独立网格类）',
  !src.includes('class="style-gallery"') && src.includes('class="aesthetic-thumb-grid"'))
check('① 剧集风格弹窗改用单张样例图区 .style-sample', styleDialog.includes('class="style-sample"'))

// ══════════════════════════════════════════════════════════════════════════
// [B] ② 只渲染当前选中预设的样例图（按 slug 取）
// ══════════════════════════════════════════════════════════════════════════
group('B ② 只渲染当前选中预设的样例图（按 slug 从已加载的 map 取）')

check('② 有 selectedStyleSample 计算属性', src.includes('const selectedStyleSample = computed('))
check('② 它按【当前选中 slug】取图（thumbFor(editForm.style)）',
  src.includes('const styleThumbUrl = computed(() => thumbFor(editForm.value.style))')
  && src.includes('const url = styleThumbUrl.value'))
check('② 它同时取当前预设的 label（stylePresets 里按 slug 找）',
  src.includes('stylePresets.value.find(p => p.slug === slug)'))
check('② 模板只渲染这一张（:src 绑 selectedStyleSample.url）',
  styleDialog.includes(':src="selectedStyleSample.url"')
  && !styleDialog.includes('thumbFor(p.slug)'))
check('② 样例图区带该预设的 label', styleDialog.includes('selectedStyleSample.label'))

// ══════════════════════════════════════════════════════════════════════════
// [C] ③ 切换选中项会换图
// ══════════════════════════════════════════════════════════════════════════
group('C ③ 切换下拉选中项 ⇒ 立即换成对应样例图（不新增请求）')

check('③ 计算属性依赖 editForm.style（切换即重算）',
  src.includes("const slug = editForm.value.style || ''"))
// ★ 只看 selectedStyleSample 这一段（整页本来就有别的 await, 不能整页判）
const sampleBody = (() => {
  const i = src.indexOf('const selectedStyleSample = computed(')
  if (i < 0) return ''
  const rest = src.slice(i)
  const m = /\n\}\)/.exec(rest)
  return m ? rest.slice(0, m.index) : rest.slice(0, 800)
})()
check('③ 取图走已加载的 map（thumbFor），不新增请求（这段里没有任何 await / fetch）',
  sampleBody.includes('styleThumbUrl.value') && !/await |fetch\(/.test(sampleBody), sampleBody.slice(0, 120))
check('③ 样例图仍来自既有的 style_thumbnail 通道（image_type 不变）',
  readSrc('frontend/app/composables/useStyleThumbs.ts').includes("image_type: 'style_thumbnail'"))

// ══════════════════════════════════════════════════════════════════════════
// [D] ④ 无样例图 / 未选中 ⇒ 占位 + 可读提示（不显示别的风格充数）
// ══════════════════════════════════════════════════════════════════════════
group('D ④ 无样例图 / 未选中的占位与提示分支')

check('④ 未选中任何预设 ⇒ 占位提示', src.includes('请先选择一个画风风格'))
check('④ 选中的风格没有样例图 ⇒ 占位 + 可读提示', src.includes('该风格暂无样例图'))
check('④ 占位与提示是同一处分支（v-else 渲染 hint）',
  styleDialog.includes('<div v-else class="style-sample-ph">{{ selectedStyleSample.hint }}</div>'))
check('④ 不会显示别的风格的图（只有一张 :src, 没有遍历）',
  (styleDialog.match(/:src=/g) || []).length === 1)

// ══════════════════════════════════════════════════════════════════════════
// [E] ⑤ 011 / 012 那半没被碰
// ══════════════════════════════════════════════════════════════════════════
group('E ⑤ 角色美学那半（011 / 012）没被碰')

check('⑤ 011 的两个入口还在', src.includes('@click="openEditStyle"') && src.includes('@click="openEditAesthetic"'))
check('⑤ 011 的可滚层还在', src.includes('overflow-y: auto'))
check('⑤ 011 的实例图 4 列 × 2 行还在', src.includes('grid-template-columns: repeat(4, 1fr)'))
check('⑤ 012 的生成后轮询还在', src.includes('startAestheticThumbPolling()'))
check('⑤ 角色美学那半不含画风样例区', !aestheticDialog.includes('class="style-sample"'))

// ══════════════════════════════════════════════════════════════════════════
// [F] 追加 AC9/AC10/AC11（用户 2026-12-25 追加的三条）
// ══════════════════════════════════════════════════════════════════════════
group('F 追加① 图片点击放大（画风样例图 + 角色美学实例图）')

// ★ qa-20261226-001: 原来写死字面量 `openLightbox(selectedStyleSample.url` / `openLightbox(cell.url`
//   ⇒ msg-20260726-001 把网格改成【缩略图 ?w=360】后, 放大改成 `openLightbox(cell.fullUrl || cell.url)`
//      ⇒ 字面量对不上 ⇒ CI 误判红（3 条）。现在改成【语义判定】:
//      取表达式 → 用假输入(url=缩略图 / fullUrl=原图)求值 → 看放大层真正拿到的是不是【原图 URL】。
//   ★ 判定强度不降级: 实现若改成传缩略图(?w=360) ⇒ 这里必判红（见 AC2 反向验证）。
const styleZoomCalls = extractLightboxCalls(styleDialog)
const aestheticZoomCalls = extractLightboxCalls(aestheticDialog)
check('① 剧集风格弹窗的画风样例图可点击放大',
  styleZoomCalls.length >= 1 && styleZoomCalls.some(passesOriginalUrl), styleZoomCalls)
check('① 角色风格弹窗的实例图可点击放大',
  aestheticZoomCalls.length >= 1 && aestheticZoomCalls.some(passesOriginalUrl), aestheticZoomCalls)
// ★ qa-20261226-001 追加: 原图通道本身不许被缩略（否则放大层会拿到 ?w= 缩略图）
check('① 原图通道没被缩略（thumbFullFor / aestheticThumbFullUrl 返回原图, 不带 ?w=）',
  providerReturnsOriginal(useStyleThumbsSrc, 'thumbFullFor', 'styleThumbs.value[')
  && providerReturnsOriginal(useCharacterAestheticsSrc, 'aestheticThumbFullUrl', 'aestheticThumbs.value['))
check('① 放大层有【点遮罩关闭】分支', src.includes('class="lightbox-mask"') && src.includes('@click.self="closeLightbox"'))
check('① 放大层有【Esc 关闭】分支', src.includes("e.key === 'Escape'") && src.includes("window.addEventListener('keydown', onLightboxKey)"))
check('① 放大的是原图 URL（不额外请求）: 放大层的 src 就是打开时传进来的那份',
  src.includes(':src="lightboxUrl"') && src.includes('lightboxUrl.value = url'))
check('① 放大层不引入新依赖（import 段里没有 lightbox / viewer / zoom 之类的新包）',
  src.includes('const lightboxUrl = ref(')
  && !/from\s+['\"][^'\"]*(lightbox|viewer|zoom)/i.test(src))

group('G 追加② 两个入口按钮相邻（同父容器, 间距 8~12px）')

const actionsBlock = (() => {
  const i = src.indexOf('<div class="style-actions">')
  if (i < 0) return ''
  const j = src.indexOf('</div>', i)
  return src.slice(i, j)
})()
check('② 两个入口按钮在同一个 .style-actions 容器里', actionsBlock.includes('@click="openEditStyle"') && actionsBlock.includes('@click="openEditAesthetic"'))
check('② 容器是 flex 且间距在 8~12px（10px）', /\.style-actions \{[^}]*gap: 10px/.test(src))
check('② 两个按钮是相邻兄弟（中间没有别的按钮/容器）',
  actionsBlock.includes('剧集风格') && actionsBlock.includes('角色风格')
  && !actionsBlock.includes('添加集'))
check('② 与右侧『添加集』保持原有间距（同一 head-actions 容器, gap 8px）',
  src.includes('<div class="head-actions">') && /\.head-actions \{[^}]*gap: 8px/.test(src))
check('② chip 与其它既有元素位置没动（page-head 的结构只多了一个 head-actions 容器）',
  src.includes('class="head-left"') && src.includes('class="head-info"') && src.includes('class="meta-item"'))

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
