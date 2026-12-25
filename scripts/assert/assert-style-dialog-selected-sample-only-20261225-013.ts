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

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
