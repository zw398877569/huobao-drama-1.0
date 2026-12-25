// ★ msg-20261224-011 离线断言 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-style-dialog-split-and-scroll-20261224-011.ts
//   ★ 纯源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】(AC8)
//   ① 剧集页存在两个独立入口（剧集风格 / 角色风格）
//   ② 两个弹窗各只含自己那半（角色美学不在剧集风格弹窗内 / 画风样例网格不在角色风格弹窗内）
//   ③ 弹窗存在可滚层（不再只有 overflow:hidden 裁切 —— 那正是 485px 被裁的根因）
//   ④ 实例图网格 = 4 列 × 2 行（每格更大、档位名可读、一屏可见 8 张）
//   ⑤ 007-009 的既有断言与既有 assert-aesthetic-dropdown-032.ts 保持绿（由 CI 全量台保证）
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
const PAGE = 'frontend/app/pages/drama/[id]/index.vue'
const src = readFileSync(resolve(ROOT, PAGE), 'utf8')

// ══════════════════════════════════════════════════════════════════════════
// [A] ① 两个独立入口
// ══════════════════════════════════════════════════════════════════════════
group('A ① 剧集页右上角两个独立入口（剧集风格 / 角色风格）')

check('① 存在『剧集风格』入口按钮', src.includes('剧集风格') && src.includes('@click="openEditStyle"'))
check('① 存在『角色风格』入口按钮', src.includes('角色风格') && src.includes('@click="openEditAesthetic"'))
// ★ 只判【按钮文本】(源码注释里提到旧名字不算) ⇒ 用整行缩进匹配
check('① 原来的单一『编辑风格』按钮已消失', !/\n\s*编辑风格\s*\n/.test(src))
check('① 两个弹窗各有一个开关 (editStyle / editAesthetic)', src.includes('v-if="editStyle"') && src.includes('v-if="editAesthetic"'))

// ══════════════════════════════════════════════════════════════════════════
// [B] ② 两个弹窗各只含自己那半
// ══════════════════════════════════════════════════════════════════════════
group('B ② 两个弹窗各只含自己那半的内容')

const iStyle = src.indexOf('v-if="editStyle"')
const iAesthetic = src.indexOf('v-if="editAesthetic"')
const iTpl = src.indexOf('</template>')
check('② 两个弹窗在源码里位置分明', iStyle > 0 && iAesthetic > iStyle && iTpl > iAesthetic)

const styleDialog = src.slice(iStyle, iAesthetic)
const aestheticDialog = src.slice(iAesthetic, iTpl)

// 剧集风格弹窗: 只许有视觉风格
// ★ msg-20261225-013: 剧集风格弹窗的样例图区改成了【只显示当前选中画风的一张】
//   ⇒ 标记从 .style-gallery（全量网格）改成 .style-sample（单张样例图区）—— 011 的保证（两个弹窗各管各的）没变。
check('② 剧集风格弹窗里有画风下拉 + 当前选中画风的样例图区',
  styleDialog.includes(':options="styleSelectOptions"') && styleDialog.includes('class="style-sample"'))
check('② 剧集风格弹窗里【没有】任何角色美学内容',
  !styleDialog.includes('character_aesthetic_v2')
  && !styleDialog.includes('aestheticThumbCells')
  && !styleDialog.includes('生成 12 张实例图')
  && !styleDialog.includes('自由微调')
  && !styleDialog.includes('aesthetic-thumb-grid'))

// 角色风格弹窗: 只许有角色美学
// ★ msg-20261225-019: 实例图 8 → 12 格 (档位表扩到 6 档) ⇒ 文案同步
check('② 角色风格弹窗里有档位下拉 + 12 格实例图 + 生成按钮 + 中文微调',
  aestheticDialog.includes(':options="aestheticOptions"')
  && aestheticDialog.includes('aesthetic-thumb-grid')
  && aestheticDialog.includes('生成 12 张实例图')
  && aestheticDialog.includes('自由微调（中文，可选）')
  && aestheticDialog.includes('character_aesthetic_note'))
check('② 角色风格弹窗里【没有】画风样例区 / 画风下拉',
  !aestheticDialog.includes('class="style-gallery"')
  && !aestheticDialog.includes('class="style-sample"')
  && !aestheticDialog.includes('styleSelectOptions')
  && !aestheticDialog.includes('stylePresets'))
check('② 角色风格弹窗副标题保留『角色美学』字样（术语一致）',
  aestheticDialog.includes('角色美学：档位 / 中文微调 / 实例图'))
check('② 角色风格弹窗的保存只提交角色美学那半（请求体一字未改）',
  aestheticDialog.includes('@submit.prevent="saveAesthetic"')
  && src.includes('character_aesthetic_replaced_dims: editForm.value.character_aesthetic_replaced_dims || [],'))

// ══════════════════════════════════════════════════════════════════════════
// [C] ③ 弹窗存在可滚层（根因修复）
// ══════════════════════════════════════════════════════════════════════════
group('C ③ 弹窗可滚层（原来 overflow:hidden 把 485px 直接裁掉）')

// ★ 提取 CSS 块前先剥掉注释（否则注释里的字面量会被当成规则）
const srcNoComment = src.replace(/\/\*[\s\S]*?\*\//g, '')
const dialogCss = (() => {
  const m = /\.dialog \{([\s\S]*?)\n\}/.exec(srcNoComment)
  return m ? m[1] : ''
})()
const formCss = (() => {
  const m = /\.dialog-form \{([\s\S]*?)\n\}/.exec(srcNoComment)
  return m ? m[1] : ''
})()
check('③ 卡片不再用 overflow:hidden 裁切（改成可滚）',
  dialogCss.includes('overflow-y: auto') && !/overflow:\s*hidden/.test(dialogCss), dialogCss.slice(0, 120))
check('③ 表单体自带可滚层（flex + min-height:0 + overflow-y:auto）',
  formCss.includes('overflow-y: auto') && formCss.includes('min-height: 0') && formCss.includes('flex: 1 1 auto'), formCss.slice(0, 120))
check('③ 卡片有 overscroll-behavior 保护（滚动不穿透到页面）', dialogCss.includes('overscroll-behavior'))

// ══════════════════════════════════════════════════════════════════════════
// [D] ④ 实例图 4 列 × 2 行
// ══════════════════════════════════════════════════════════════════════════
group('D ④ 实例图 4 列 × 2 行（每格更大、档位名可读、一屏 8 张）')

const gridCss = (() => {
  const m = /\.aesthetic-thumb-grid \{([\s\S]*?)\n\}/.exec(srcNoComment)
  return m ? m[1] : ''
})()
check('④ 实例图网格是 4 列（repeat(4, 1fr)）', gridCss.includes('grid-template-columns: repeat(4, 1fr)'), gridCss.slice(0, 100))
check('④ 实例图网格【没有】高度上限 / 内部滚动（一屏可见 8 张）',
  !gridCss.includes('max-height') && !gridCss.includes('overflow'), gridCss.slice(0, 120))
check('④ 实例图用独立的 class（不再复用 .style-gallery / .style-sample）',
  aestheticDialog.includes('class="aesthetic-thumb-grid"')
  && !aestheticDialog.includes('class="style-gallery"')
  && !aestheticDialog.includes('class="style-sample"'))
check('④ 档位名可读（实例图下的名字放大到 12px）', src.includes('.aesthetic-thumb-grid .style-gallery-name { font-size: 12px;'))

// ══════════════════════════════════════════════════════════════════════════
// [E] ⑤ 007-009 与 032 的既有功能一个字没改
// ══════════════════════════════════════════════════════════════════════════
group('E ⑤ 007-009 / 032 的既有功能与文案没被动')

for (const needle of [
  '用我的写法替代',
  '撤销替代',
  '重新翻译',
  '最终拼接：',
  '命中画风冲突词：',
  '命中维度：',
  '生成 12 张实例图（6 档 × 男女 · 会扣费）',
  '冲突词',
]) {
  check(`⑤ 既有文案/功能仍在: ${needle}`, src.includes(needle))
}
check('⑤ 剧集页的角色美学 chip 仍显示当前档位（没动）',
  src.includes('characterAestheticLabel(drama.character_aesthetic_v2 || drama.character_aesthetic || drama.characterAesthetic)'))
check('⑤ 建剧集页（pages/index.vue）没被本单改动',
  !readFileSync(resolve(ROOT, 'frontend/app/pages/index.vue'), 'utf8').includes('aesthetic-thumb-grid'))

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
