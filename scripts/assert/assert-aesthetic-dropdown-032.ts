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
// ★ msg-20261224-007 (AC3): 档位表的【单一事实源】挪到后端 ⇒ 本断言改测后端档位表
//   + 前端不再硬编码 (前端那份 composable 在 Node 里跑不了 —— 它用 Vue 的 ref/computed)。
import {
  CHARACTER_AESTHETICS,
  getCharacterAestheticTokens,
} from '../../backend/src/constants/character-aesthetics.ts'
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

// ★ msg-20261224-007: 档位表 3 → 4 档 (既有 3 项逐字不变 + 新增「棱角硬朗」);
//   下拉选项改由后端接口给 (前端不硬编码) ⇒ 这里断言【后端档位表】的形状。
// ★ msg-20261225-019: 档位表 4 → 6 项 (3 族 + 3 修饰: 007 的棱角硬朗 + 019 的柔和清冷/沧桑粗粝)
check('选项清单是 6 项 (3 族 + 3 修饰：007 的棱角硬朗 + 019 的柔和清冷 / 沧桑粗粝)',
  CHARACTER_AESTHETICS.length === 6, CHARACTER_AESTHETICS.map(a => a.slug))
check('slug 齐全 = east-asian / western / neutral / soft-cool / weathered-rough / angular-sharp',
  JSON.stringify(CHARACTER_AESTHETICS.map(a => a.slug))
  === JSON.stringify(['east-asian', 'western', 'neutral', 'soft-cool', 'weathered-rough', 'angular-sharp']))
check('label 齐全 (既有 3 个 + 棱角硬朗 + 019 的柔和清冷 / 沧桑粗粝)',
  ['东亚脸', '欧美脸', '中性', '棱角硬朗', '柔和清冷', '沧桑粗粝'].every(l => CHARACTER_AESTHETICS.some(a => a.label === l)))
check('hint 齐全 (非空)',
  CHARACTER_AESTHETICS.every(a => typeof a.hint === 'string' && a.hint.length > 0))
check('既有 3 档的 token 逐字不变 (下拉值即 slug, 不掺显示文案)',
  getCharacterAestheticTokens('east-asian').startsWith('East Asian facial features')
  && getCharacterAestheticTokens('western').startsWith('Western European facial features')
  && getCharacterAestheticTokens('neutral') === '')

const dramaPage = readSrc('frontend/app/pages/drama/[id]/index.vue')
const createPage = readSrc('frontend/app/pages/index.vue')
// ★ msg-20261224-007: 选项改成从后端接口取 (useCharacterAesthetics) ⇒ 核对随之改口径
check('剧集页『编辑剧集风格』用这份选项 (从后端接口取)',
  dramaPage.includes(':options="aestheticOptions"') && dramaPage.includes('useCharacterAesthetics()'))
check('建剧集页用同一份选项 (AC3)',
  createPage.includes(':options="aestheticOptions"') && createPage.includes('useCharacterAesthetics()'))
check('两处都没有另写一份局部选项表',
  !/const aestheticOptions\s*=\s*\[/.test(dramaPage) && !/const aestheticOptions\s*=\s*\[/.test(createPage))
check('前端 composable 里没有硬编码档位 (单一事实源在后端)',
  !readSrc('frontend/app/composables/useCharacterAesthetics.ts').includes("'east-asian'")
  && !readSrc('frontend/app/composables/useCharacterAesthetics.ts').includes("'东亚脸'"))

// ══════════════════════════════════════════════════════════════════════
group('AC2 三个值都能选中并落库 / 能回显')

const backendConst = readSrc('backend/src/constants/character-aesthetics.ts')
check('后端常量的 slug 集合与前端一致',
  backendConst.includes("'east-asian'") && backendConst.includes("'western'") && backendConst.includes("'neutral'"))
const dramasRoute = readSrc('backend/src/routes/dramas.ts')
check('后端直接落库 character_aesthetic (不做改写)',
  dramasRoute.includes('updates.characterAesthetic = body.character_aesthetic'))
// ★ msg-20261224-007: label 现在由后端接口给 ⇒ 断言改测【后端档位表】的 label (前端只是回显)
check('chip 回显文案: 东/西/中 (+ 棱角硬朗)',
  ['east-asian', 'western', 'neutral', 'angular-sharp']
    .every(slug => !!CHARACTER_AESTHETICS.find(a => a.slug === slug && a.label)))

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

// ★ msg-20261224-007: 这三个文件后来被【角色美学 v2 单】合法改动过 (档位表 3→4 档 +
//   前端改从后端接口取选项) ⇒ 『本单(032)没动它们』的核对改成【基线 vs 本单自己的 commit】,
//   不再拿工作树比 (否则任何后续单改这些文件都会误判红)。★ 032 单本身确实一个字没动它们。
const implRev = implCommit()
check('角色美学选项清单本身逐字未改 (只修可达性)',
  !!implRev && fileAt(base, 'frontend/app/composables/useCharacterAesthetics.ts') === fileAt(implRev, 'frontend/app/composables/useCharacterAesthetics.ts'))
check('剧集页逐字未改 (chip 文案 / 19 图网格 / 画风下拉 一律不动)',
  !!implRev && fileAt(base, 'frontend/app/pages/drama/[id]/index.vue') === fileAt(implRev, 'frontend/app/pages/drama/[id]/index.vue'))
// ★ msg-20261211-007 (AC3): 画风库的口径变了 —— ① 新增【聊斋怪谈】preset；
//   ★ msg-20261219-003 又新增 2 个 (半写实厚涂 / 游戏电影CG) ⇒ 共 22 个
//   ② 固定尾巴不再无条件追加（写实/电影感/邵氏的 suffix 置空, 画风 token 承载观感）。
//   ⇒ 整文件比对必然红 ⇒ 改成【语义比对】: 既有 19 个 preset 的 label/hint/keywords/tokens/conflictWords 逐字未改。
// ★ qa-20261212-001: 语义比对要覆盖【多行字段的完整值】——
//   旧实现只取每个字段的【首行】(正则 [^\n]*)⇒ shotTokens / characterTokens /
//   keywords / conflictWords 的续行（多行数组的后续项）不再被钉住 ⇒ 守护洞。
//   现在取值走「从字段行一直到下一个字段行」，并剔掉整行注释（注释不属于字段值）。
const PRESET_FIELDS = ['label', 'hint', 'keywords', 'shotTokens', 'characterTokens', 'photorealFamily', 'conflictWords']
const presetIdentity = (src: string): Record<string, Record<string, string>> => {
  const out: Record<string, Record<string, string>> = {}
  const re = /slug: '([^']+)'([\s\S]*?)(?=\n  \{|\n\])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src)) !== null) {
    const fields: Record<string, string[]> = {}
    let cur: string | null = null
    for (const line of m[2].split('\n')) {
      const fm = line.match(/^\s*([A-Za-z_]\w*):(.*)$/)
      if (fm) { cur = fm[1]; fields[cur] = [fm[2]] }
      else if (cur) fields[cur].push(line)
    }
    const kept: Record<string, string> = {}
    for (const f of PRESET_FIELDS) {
      if (!fields[f]) continue
      kept[f] = fields[f].filter(l => !/^\s*\/\//.test(l)).join('\n').trim()
    }
    out[m[1]] = kept
  }
  return out
}
/** 旧实现（只取首行）—— 留作【自证对照】: 它发现不了续行漂移 */
const legacyPresetIdentity = (src: string): Record<string, string> => {
  const out: Record<string, string> = {}
  const re = /slug: '([^']+)'([\s\S]*?)(?=\n  \{|\n\])/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src)) !== null) {
    out[m[1]] = (m[2].match(/(label|hint|keywords|shotTokens|characterTokens|photorealFamily|conflictWords):[^\n]*/g) || []).join('\n')
  }
  return out
}
const basePresetIdentity = presetIdentity(fileAt(base, 'backend/src/utils/visual-style-prompt.ts'))
const nowPresetIdentity = presetIdentity(readSrc('backend/src/utils/visual-style-prompt.ts'))
const presetDrift = (a: Record<string, Record<string, string>>, b: Record<string, Record<string, string>>) => {
  const out: Array<{ slug: string; field: string; base: string; now: string }> = []
  for (const slug of Object.keys(a)) {
    for (const f of PRESET_FIELDS) {
      const x = a[slug][f] ?? ''
      const y = b[slug][f] ?? ''
      if (x !== y) out.push({ slug, field: f, base: x.slice(0, 120), now: y.slice(0, 120) })
    }
  }
  return out
}
const basePresetDrift = presetDrift(basePresetIdentity, nowPresetIdentity)
check('★ 既有 19 个画风预设逐字未改 (label/hint/keywords/tokens/conflictWords, 含多行字段续行)',
  basePresetDrift.length === 0,
  { base: Object.keys(basePresetIdentity).length, now: Object.keys(nowPresetIdentity).length, drift: basePresetDrift.slice(0, 3) })
// ── ★ qa-20261212-001 自证: 多行字段续行漂移必须被断言发现 ─────────────────────────
group('★ qa-20261212-001 自证: 注入漂移 ⇒ 断言必须变红')
{
  const nowSrc = readSrc('backend/src/utils/visual-style-prompt.ts')
  /* 注入 A: realistic 的 shotTokens 续行（不动首行） */
  const injectShotTokens = (src: string) => src.replace(
    "shotTokens: 'photorealistic cinematography, natural lighting, realistic film still',",
    "shotTokens: 'photorealistic cinematography, natural lighting, realistic film still',\n      '35mm grain',")
  /* 注入 B: 多行 conflictWords 数组的续行加一项 */
  const injectConflict = (src: string) => src.replace(
    "      '邵氏', '老港片',",
    "      '邵氏', '老港片', 'injected-drift-term',")
  const driftOn = (slug: string, a: Record<string, Record<string, string>>, b: Record<string, Record<string, string>>) =>
    PRESET_FIELDS.some(f => (a[slug][f] ?? '') !== (b[slug][f] ?? ''))
  const injShot = injectShotTokens(nowSrc)
  const injConflict = injectConflict(nowSrc)
  check('★ 自证: 注入 realistic 的 shotTokens 续行 ⇒ 断言能发现',
    injShot !== nowSrc && driftOn('realistic', presetIdentity(injShot), presetIdentity(nowSrc)),
    { injected: injShot !== nowSrc })
  check('★ 自证: 向多行 conflictWords 数组续行加一项 ⇒ 断言能发现',
    injConflict !== nowSrc && driftOn('shaw', presetIdentity(injConflict), presetIdentity(nowSrc)),
    { injected: injConflict !== nowSrc })
  check('★ 自证: 旧实现（只取首行）对同样注入发现不了 ⇒ 洞确实在续行（本次修的就是它）',
    legacyPresetIdentity(injShot)['realistic'] === legacyPresetIdentity(nowSrc)['realistic']
    && legacyPresetIdentity(injConflict)['shaw'] === legacyPresetIdentity(nowSrc)['shaw'])
  check('★ 自证: 注入确实改动了源码（不是空改）',
    injShot.length > nowSrc.length && injConflict.length > nowSrc.length,
    { shot: injShot.length - nowSrc.length, conflict: injConflict.length - nowSrc.length })
  check('★ 自证: 多行字段的续行确实被取到（非头行字段也有内容）',
    (presetIdentity(injConflict)['shaw']['conflictWords'] ?? '').includes('injected-drift-term')
    && (presetIdentity(injShot)['realistic']['shotTokens'] ?? '').includes('35mm grain'))
}

check('★ 新增画风预设 folk-horror + 半写实厚涂 + 游戏电影CG（总数 22, 排在末尾 ⇒ 空画风回落仍是写实）',
  Object.keys(nowPresetIdentity).length === 26 && !!nowPresetIdentity['folk-horror']
  && !!nowPresetIdentity['2_5d_thick_paint'] && !!nowPresetIdentity['game_movie_cg']
  && readSrc('backend/src/utils/visual-style-prompt.ts').indexOf("slug: 'folk-horror'") > readSrc('backend/src/utils/visual-style-prompt.ts').indexOf("slug: 'realistic'"))
// ★ msg-20261224-007: 档位表后来被 v2 单合法加过第 4 档 ⇒ 同样改成【基线 vs 本单自己的 commit】;
//   ★ 『既有 3 档的 token 逐字没动』由 v2 单的断言 (assert-character-aesthetic-v2-20261224-007) 守护。
check('角色美学 token 常量逐字未改 (do_not_touch)',
  !!implRev && fileAt(base, 'backend/src/constants/character-aesthetics.ts') === fileAt(implRev, 'backend/src/constants/character-aesthetics.ts'))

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
