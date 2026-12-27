// ★ msg-20261227-001 离线断言脚本 (可复跑):
//   npx tsx scripts/assert/assert-vue-template-attr-name-20261227-001.ts
//   ★ 纯静态判定 + 纯函数自测: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】msg-20261227-001 —— 剧集页【角色风格】弹窗在 Safari 里弹不出来（Chrome 正常）
 *   AC1 触发链路：模板里【孤立的 `"` 被当成属性名】⇒ Vue patchAttr 调 el.setAttribute('"', v)
 *        ⇒ WebKit 抛 InvalidCharacterError ⇒ 弹窗子树挂不上 ⇒ 弹窗不弹
 *   AC2 本断言覆盖【全前端所有 .vue 模板】的非法属性名（不只这一行 ⇒ 同类笔误以后也拦得住）
 *   AC3 剧集风格弹窗 / 角色风格弹窗【都还在】，且【生成 12 张实例图】按钮没被"删掉绕过"
 *   AC4 可机械判红：构造触发条件（把 `"` 塞回去）⇒ 本脚本判红；恢复 ⇒ 判绿
 *   do_not_touch: 不动后端 / 不动 /static?w= / 不动数据落库 / 不动 013·016 断言口径
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findInvalidAttrNames, extractTemplateBlock, isValidAttrName } from './helpers/vue-template-attrs.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const PAGE_DRAMA = 'frontend/app/pages/drama/[id]/index.vue'
const FRONTEND_DIRS = ['frontend/app', 'frontend/components']

/** 递归收集 .vue 文件 */
function collectVue(dir: string, acc: string[] = []): string[] {
  const abs = resolve(ROOT, dir)
  let st: any
  try { st = statSync(abs) } catch { return acc }
  if (!st.isDirectory()) return acc
  for (const name of readdirSync(abs)) {
    if (name === 'node_modules' || name.startsWith('.')) continue
    const p = join(abs, name)
    const s = statSync(p)
    if (s.isDirectory()) collectVue(join(dir, name), acc)
    else if (name.endsWith('.vue')) acc.push(join(dir, name))
  }
  return acc
}

group('A 纯函数自测（检测器本身对不对）')
const BAD = '<button\n  @click="go"\n  ">{{ x }}</button>'
check('A1 孤立双引号作属性名 ⇒ 被判非法',
  findInvalidAttrNames(BAD).length === 1 && findInvalidAttrNames(BAD)[0].name === '"')
check('A2 正常模板 ⇒ 无非法属性名',
  findInvalidAttrNames('<button type="button" class="btn" :disabled="busy" @click="go">{{ x }}</button>').length === 0)
check('A3 Vue 指令语法（:prop / @evt / #slot / :[动态]）不判红',
  findInvalidAttrNames('<Comp :prop="a" @evt="b" #slot-name="c" :[dyn]="d" v-if="e" />').length === 0)
check('A4 属性值里的 > 与引号不误判',
  findInvalidAttrNames(`<div :title="'a > b'" data-x='say "hi"'></div>`).length === 0)
check('A5 注释 / 文本里的 < 不误判',
  findInvalidAttrNames('<!-- <button "=x> --><p>1 < 2</p>').length === 0)
check('A6 空属性名判非法', isValidAttrName('') === false && isValidAttrName('ok') === true && isValidAttrName('"') === false)

group('B 全前端模板扫描（AC1/AC2：同类笔误一律拦）')
const vueFiles = FRONTEND_DIRS.flatMap(d => collectVue(d))
check(`B1 扫到 .vue 文件数 > 0（本次 ${vueFiles.length}）`, vueFiles.length > 0)
const offenders: { file: string; name: string; tag: string; context: string }[] = []
for (const f of vueFiles) {
  const tpl = extractTemplateBlock(read(f))
  for (const hit of findInvalidAttrNames(tpl)) {
    offenders.push({ file: f, name: hit.name, tag: hit.tag, context: hit.context })
  }
}
check(`B2 全前端 .vue 模板无【非法属性名】（含引号/空名）—— 0 处（当前 ${offenders.length} 处）`,
  offenders.length === 0, offenders.slice(0, 5))

group('C 本单现场（角色风格弹窗那个按钮）')
const drama = read(PAGE_DRAMA)
check('C1 剧集页不再含孤立的 `"` 属性名（本单真凶行）', !/^\s*"\s*>/m.test(drama))
check('C2 【生成 12 张实例图】按钮还在（不是删按钮绕过）',
  drama.includes('生成 12 张实例图（6 档 × 男女 · 会扣费）'))
check('C3 该按钮仍绑定 @click="onGenerateAestheticThumbs"', /@click="onGenerateAestheticThumbs"/.test(drama))
check('C4 该按钮仍保留 :disabled="aestheticThumbsBusy"', /:disabled="aestheticThumbsBusy"/.test(drama))
check('C5 【角色风格】弹窗仍在（v-if="editAesthetic"）', /v-if="editAesthetic"/.test(drama))
check('C6 【剧集风格】弹窗仍在（v-if="editStyle"）', /v-if="editStyle"/.test(drama))
check('C7 点开放大仍走原图口径（cell.fullUrl || cell.url）', drama.includes('openLightbox(cell.fullUrl || cell.url'))

group('D 自检（零 HTTP / 零扣费 / 不依赖 git 状态）')
const self = read('scripts/assert/assert-vue-template-attr-name-20261227-001.ts')
// ★ 自检只扫【D 自检段之前】的代码（否则会扫到自检段自己写的关键字）
const selfCode = self.split("group('D 自检")[0].split('\n')
  .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')
check('D1 本脚本零 HTTP', !/\$fetch\s*\(/.test(selfCode) && !/(?<![$\w])fetch\s*\(/.test(selfCode) && !/axios\.\w+\s*\(/.test(selfCode))
check('D2 本脚本零扣费（无生图/生视频/配音调用）',
  !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
check('D3 本脚本不依赖工作树 git 状态',
  !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
