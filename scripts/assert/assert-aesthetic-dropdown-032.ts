// ★ msg-20261208-032 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-aesthetic-dropdown-032.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1 角色美学下拉必须完整显示 3 项 (东亚脸 / 欧美脸 / 中性), label + hint 都在
 *   AC2 三个值都能选中并落库 (east-asian / western / neutral), 重新打开能回显
 *   AC3 建剧集页用同一份选项
 *   AC4 零回归: chip 文案 / 19 个画风预设 / 样例图网格一律不动
 *   AC5 根因: 下拉框定位 (永远向下展开 ⇒ 靠近视口底部被裁成一条缝) —— 修完可机读判定
 *   AC6 零生成零写库 (本单不动后端)
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  CHARACTER_AESTHETICS,
  CHARACTER_AESTHETIC_OPTIONS,
  characterAestheticLabel,
} from '../../frontend/app/composables/useCharacterAesthetics.ts'
import {
  computeDropdownPosition,
  computeOptionsMaxHeight,
  DROPDOWN_SEARCH_HEIGHT,
} from '../../frontend/app/utils/select-dropdown-position.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
/**
 * ★ 自检不自杀: 本段自己声明了那些关键词 ⇒ 自检时先把本段剥掉, 不自匹配。
 */
function stripSelfCheckRegion(src: string): string {
  const s = src.indexOf('// @self-check-' + 'ignore-start')
  const e = src.indexOf('// @self-check-' + 'ignore-end')
  if (s < 0 || e < 0 || e <= s) return src
  return src.slice(0, s) + '\n' + src.slice(e)
}
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString() } catch { return '' }
}

// ══════════════════════════════════════════════════════════════════════
group('AC1 下拉完整显示 3 项 (东亚脸 / 欧美脸 / 中性)')

check('选项清单正好 3 项', CHARACTER_AESTHETICS.length === 3, CHARACTER_AESTHETICS.map(a => a.slug))
check('三项的 slug = east-asian / western / neutral',
  JSON.stringify(CHARACTER_AESTHETICS.map(a => a.slug)) === JSON.stringify(['east-asian', 'western', 'neutral']))
check('三项的 label 齐全',
  ['东亚脸', '欧美脸', '中性'].every(l => CHARACTER_AESTHETICS.some(a => a.label === l)))
check('三项的 hint 齐全 (非空)',
  CHARACTER_AESTHETICS.every(a => typeof a.hint === 'string' && a.hint.length > 0))
check('下拉用的 options 也是 3 条, value 就是 slug (提交值不含显示文案)',
  CHARACTER_AESTHETIC_OPTIONS.length === 3
  && CHARACTER_AESTHETIC_OPTIONS.every(o => ['east-asian', 'western', 'neutral'].includes(o.value)))
check('选项 label = 标签 + 提示 (用户能看懂)',
  CHARACTER_AESTHETIC_OPTIONS.every(o => o.label.includes('—')))

const dramaPage = readSrc('frontend/app/pages/drama/[id]/index.vue')
const createPage = readSrc('frontend/app/pages/index.vue')
check('剧集页『编辑剧集风格』用这份选项',
  dramaPage.includes(':options="aestheticOptions"') && dramaPage.includes('const aestheticOptions = CHARACTER_AESTHETIC_OPTIONS'))
check('建剧集页用同一份选项 (AC3)',
  createPage.includes(':options="aestheticOptions"') && createPage.includes('const aestheticOptions = CHARACTER_AESTHETIC_OPTIONS'))
check('两处都没有另写一份局部选项表',
  !/const aestheticOptions\s*=\s*\[/.test(dramaPage) && !/const aestheticOptions\s*=\s*\[/.test(createPage))

// ══════════════════════════════════════════════════════════════════════
group('AC2 三个值都能选中并落库 / 能回显')

const backendConst = readSrc('backend/src/constants/character-aesthetics.ts')
check('后端常量的 slug 集合与前端一致',
  backendConst.includes("'east-asian'") && backendConst.includes("'western'") && backendConst.includes("'neutral'"))
const dramasRoute = readSrc('backend/src/routes/dramas.ts')
check('后端直接落库 character_aesthetic (不做改写)',
  dramasRoute.includes('updates.characterAesthetic = body.character_aesthetic'))
check('chip 回显文案: 东/西/中',
  characterAestheticLabel('east-asian') === '东亚脸'
  && characterAestheticLabel('western') === '欧美脸'
  && characterAestheticLabel('neutral') === '中性')
check('未识别的值原样回显 (不吞)',
  characterAestheticLabel('weird') === 'weird')

// ══════════════════════════════════════════════════════════════════════
group('AC5 根因与修复: 下拉框定位 (永远向下展开 ⇒ 被视口裁掉)')

const baseSelect = readSrc('frontend/app/components/BaseSelect.vue')
check('BaseSelect 改走定位纯函数', baseSelect.includes('computeDropdownPosition('))
check('BaseSelect 的选项区高度跟着下拉总高走 (滚动条不被裁掉)',
  baseSelect.includes('computeOptionsMaxHeight(') && baseSelect.includes('optionsMaxHeight'))
check('旧写法『永远向下展开』已删 (trigger.bottom + 4 / innerHeight - top - 16)',
  !baseSelect.includes('const top = rect.bottom + 4') && !baseSelect.includes('window.innerHeight - top - 16'))

// 场景 ①: 下方空间充足 → 仍然向下展开 (老行为不变)
const roomy = computeDropdownPosition({
  anchor: { top: 200, bottom: 230, left: 100, width: 200 },
  viewport: { width: 1440, height: 900 },
  contentHeight: 141,
})
check('下方空间够 → 向下展开', roomy.placement === 'down' && roomy.top === 234)
check('下方空间够 → 高度 = 内容高度 (选项全展开)',
  roomy.maxHeight === 141, roomy)

// ★ 场景 ②: 实机症状 —— 高弹窗最后一个字段, 下方只剩几十像素
const tight = computeDropdownPosition({
  anchor: { top: 800, bottom: 830, left: 100, width: 200 },
  viewport: { width: 1440, height: 900 },
  contentHeight: 141,
})
const oldWayMaxHeight = 900 - 830 - 4 - 16   // 旧算法 = 50px ⇒ 只够 1.7 行, 后面的选项看不见
check('实机场景: 旧算法只剩 ~50px (只看得见第一条选项)', oldWayMaxHeight === 50, oldWayMaxHeight)
check('实机场景: 现在向上展开', tight.placement === 'up' && tight.top < 800, tight)
check('实机场景: 高度够放下 3 项 + 搜索框', tight.maxHeight >= 141, tight)
check('实机场景: 3 个选项都露得出来 (选项区 ≥ 3 行)', computeOptionsMaxHeight(tight.maxHeight, true) >= 95,
  computeOptionsMaxHeight(tight.maxHeight, true))

// 场景 ②b: 上面空间更多 (但也不够放全部内容) → 仍然向上展开, 高度 = 上方可用空间
const aboveOnly = computeDropdownPosition({
  anchor: { top: 120, bottom: 150, left: 10, width: 100 },
  viewport: { width: 800, height: 260 },
  contentHeight: 141,
})
check('上面空间更多 → 向上展开', aboveOnly.placement === 'up', aboveOnly)
check('向上展开时高度 = 上方可用空间 (放得下多少放多少)',
  aboveOnly.maxHeight === 120 - 4 - 16, aboveOnly)

// 场景 ③: 上下都不够 (视口很矮) → 至少留一个能看见选项的高度
const tiny = computeDropdownPosition({
  anchor: { top: 100, bottom: 130, left: 10, width: 100 },
  viewport: { width: 800, height: 240 },
  contentHeight: 141,
})
check('两边都不够 → 至少给最小可用高度 (不会只剩一条缝)', tiny.maxHeight >= 132, tiny)
check('两边都不够 → 取空间大的一边',
  tiny.placement === ((100 - 4 - 16) >= (240 - 130 - 4 - 16) ? 'up' : 'down'), tiny)

// 选项区高度计算
check('选项区高度 = 下拉总高 - 搜索框 (不溢出)',
  computeOptionsMaxHeight(141, true) === 141 - DROPDOWN_SEARCH_HEIGHT)
check('选项区高度有下限 (不会压成 0)',
  computeOptionsMaxHeight(30, true) >= 60)
check('选项区高度有上限 (不会超过 260)',
  computeOptionsMaxHeight(999, true) <= 260)

// ══════════════════════════════════════════════════════════════════════
group('AC4 零回归 (chip / 19 个画风预设 / 样例图网格 一律不动)')

// 基线对比: ★ 用【固定基线 commit】比, 不用【只看未提交改动】的写法 (026 单踩过)
const IMPL_FILE = 'frontend/app/utils/select-dropdown-position.ts'
function implCommit(): string | null {
  const c = gitOut(`git log -1 --format=%H -- ${IMPL_FILE}`).trim()
  return c || null
}
function changedFiles(): { base: string; files: string[] } {
  const c = implCommit()
  if (c) {
    const base = gitOut(`git rev-parse ${c}^`).trim()
    return { base, files: gitOut(`git diff --name-only ${base}..${c}`).trim().split('\n').filter(Boolean) }
  }
  const base = gitOut('git rev-parse HEAD').trim()
  return { base, files: gitOut(`git diff --name-only ${base}`).trim().split('\n').filter(Boolean) }
}
function fileAt(ref: string, path: string): string {
  return gitOut(`git show ${ref}:${path}`)
}

const { base, files } = changedFiles()
console.log(`  · 基线 commit = ${base}`)
console.log(`  · 改动文件 = ${files.length ? files.join(', ') : '(无)'}`)
const EXPECTED = [
  'frontend/app/utils/select-dropdown-position.ts',
  'frontend/app/components/BaseSelect.vue',
  'scripts/assert/assert-aesthetic-dropdown-032.ts',
]
const unexpected = files.filter(f => !EXPECTED.includes(f))
check('改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
check('本单没动后端 (AC6)', !files.some(f => f.startsWith('backend/')))

check('角色美学选项清单本身逐字未改 (只修可达性)',
  fileAt(base, 'frontend/app/composables/useCharacterAesthetics.ts') === readSrc('frontend/app/composables/useCharacterAesthetics.ts'))
check('剧集页逐字未改 (chip 文案 / 19 图网格 / 画风下拉 一律不动)',
  fileAt(base, 'frontend/app/pages/drama/[id]/index.vue') === readSrc('frontend/app/pages/drama/[id]/index.vue'))
// ★ msg-20261211-007 (AC3): 画风库的口径变了 —— ① 新增【聊斋怪谈】preset (共 20 个)
//   ② 固定尾巴不再无条件追加（写实/电影感/邵氏的 suffix 置空, 画风 token 承载观感）。
//   ⇒ 整文件比对必然红 ⇒ 改成【语义比对】: 既有 19 个 preset 的 label/hint/keywords/tokens/conflictWords 逐字未改。
const presetIdentity = (src: string) => {
  const out: Record<string, string> = {}
  const re = /slug: '([^']+)'([\s\S]*?)(?=\n  \{|\n\])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src)) !== null) {
    const keep = (m[2].match(/(label|hint|keywords|shotTokens|characterTokens|photorealFamily|conflictWords):[^\n]*/g) || []).join('\n')
    out[m[1]] = keep
  }
  return out
}
const basePresetIdentity = presetIdentity(fileAt(base, 'backend/src/utils/visual-style-prompt.ts'))
const nowPresetIdentity = presetIdentity(readSrc('backend/src/utils/visual-style-prompt.ts'))
check('★ 既有 19 个画风预设逐字未改 (label/hint/keywords/tokens/conflictWords)',
  Object.keys(basePresetIdentity).every(slug => nowPresetIdentity[slug] === basePresetIdentity[slug]),
  { base: Object.keys(basePresetIdentity).length, now: Object.keys(nowPresetIdentity).length })
check('★ 新增 1 个画风预设 folk-horror（总数 20, 排在末尾 ⇒ 空画风回落仍是写实）',
  Object.keys(nowPresetIdentity).length === 20 && !!nowPresetIdentity['folk-horror']
  && readSrc('backend/src/utils/visual-style-prompt.ts').indexOf("slug: 'folk-horror'") > readSrc('backend/src/utils/visual-style-prompt.ts').indexOf("slug: 'realistic'"))
check('角色美学 token 常量逐字未改 (do_not_touch)',
  fileAt(base, 'backend/src/constants/character-aesthetics.ts') === readSrc('backend/src/constants/character-aesthetics.ts'))

// @self-check-ignore-start
const selfSrc = stripSelfCheckRegion(readSrc('scripts/assert/assert-aesthetic-dropdown-032.ts'))
check('自检: 断言脚本没有用『只看未提交改动』的判定写法',
  !/git diff --name-only HEAD/.test(selfSrc) && !/git status --porcelain/.test(selfSrc))
check('自检: 基线用固定 commit 比较', /git rev-parse/.test(selfSrc))
// @self-check-ignore-end

console.log(`\n${'='.repeat(60)}`)
console.log(`  通过 ${pass} / 失败 ${fail}`)
console.log('='.repeat(60))
process.exit(fail > 0 ? 1 : 0)
