/**
 * ★ msg-20261214-003 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-character-portrait-onscreen-20260714-003.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图。零扣费。
 *
 * 覆盖:
 *   A AC1/AC2/AC5 本集『是否出镜』判定（纯函数 · 以 ep41 / ep42 两集真实数据做断言）
 *   B 数据源修复（角色在 storyboard_characters 关联表；storyboards 行上没有 characterIds 列）
 *   C AC2 前端：本集不出镜且无图的占位卡不显示；计数与生图入口同源
 *   D 零回归：006 / 043 的既有口径断言仍成立
 *   E 边界：未改生图模型与参数 / 扣费入口 / DB schema / 角色档案 / 拆解切镜与角色绑定
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { buildEpisodeOnScreenMap } from '../../backend/src/utils/episode-character-onscreen.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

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
function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf-8')
}
/** 只看代码 (去掉注释) —— 注释里提到旧写法不算违规 */
function codeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
group('A AC1/AC2 本集是否出镜（纯函数 · ep41/ep42 真实数据）')

// ★ ep42（drama 35《画皮》）：画皮女(97) 16 镜 / 王生(98) 5 镜 / 更夫(99) 0 镜
const EP42_CHARS = [{ id: 97, name: '画皮女' }, { id: 98, name: '王生' }, { id: 99, name: '更夫' }]
const EP42_SHOTS = [
  {
    characterIds: [97],
    description: '空间由旧屋切至深巷。女子完整立于巷口湿石板路边缘，肩搭褡裢，身形朝向巷子深处；更灯冷光从远处扫过，她短暂停步后准备继续前行。镜头一次连贯推移完成空间转换。',
    action: '',
  },
  {
    characterIds: [98, 97],
    description: '王生从墙根阴影中探出半个身子，清瘦少年面与束发书生髻显现。他攥紧折扇，盯住远处女子的背影，等她走远后压低脚步跟上去。镜头从近景缓慢推近他的紧绷侧脸与警觉眼神。',
    action: '',
  },
  { characterIds: [], description: '空景：老屋窗缝透出微光。', action: '' },
]
const ep42Map = buildEpisodeOnScreenMap({ shots: EP42_SHOTS, characters: EP42_CHARS })
check('ep42 画皮女(97) 出镜（16 镜绑定 ⇒ 计入『需生成形象角色』）', ep42Map.get(97) === true, [...ep42Map.entries()])
check('ep42 王生(98) 出镜（5 镜绑定 ⇒ 计入）', ep42Map.get(98) === true, [...ep42Map.entries()])
check('ep42 更夫(99) 本集不出镜（0 镜绑定）', ep42Map.get(99) === false, [...ep42Map.entries()])

// ★ ep41（drama 34）：画皮女(94) 14 镜 / 王生(95) 6 镜 / 更夫(96) 1 镜（镜4 只有画外声）
const EP41_CHARS = [{ id: 94, name: '画皮女' }, { id: 95, name: '王生' }, { id: 96, name: '更夫' }]
const EP41_SHOTS = [
  {
    characterIds: [94, 96],
    description: '画皮女沿狭长湿巷缓慢前行，肩上的褡裢随步伐轻晃。更灯从巷子深处晃过并扫亮地面；更夫只以远处画外声出现，巷中除画皮女外没有可见人物。',
    action: '',
  },
  {
    characterIds: [95],
    description: '王生从灰砖墙根探出半个身子，清瘦长脸、束起黑发与青色长衫隐在暗处。他攥紧折扇，盯住前方背影，随后轻步跟入巷道并低声开口。',
    action: '',
  },
  {
    characterIds: [94, 95],
    description: '画皮女的素色布鞋从地面浮灰上缓缓踏过，却没有扬起灰尘，也没有留下足迹，鞋面仍然洁净。全镜只见鞋、浮灰与湿石地面；王生只从画外疑惑发问。',
    action: '',
  },
]
const ep41Map = buildEpisodeOnScreenMap({ shots: EP41_SHOTS, characters: EP41_CHARS })
check('ep41 画皮女(94) 出镜', ep41Map.get(94) === true, [...ep41Map.entries()])
check('ep41 王生(95) 出镜（保守口径: 任一镜在画面 ⇒ 本集出镜）', ep41Map.get(95) === true, [...ep41Map.entries()])
check('ep41 更夫(96) 本集不出镜（唯一一镜只有画外声 ⇒ 006 口径）', ep41Map.get(96) === false, [...ep41Map.entries()])

// 任意 episode：判定只依赖该集的 (绑定 + 文本) ⇒ 换一个集就换一份结论
const otherMap = buildEpisodeOnScreenMap({ shots: EP42_SHOTS, characters: [{ id: 1, name: '路人' }] })
check('判定是『按集』的：换一个集的角色得到自己的结论（路人未绑定 ⇒ 不出镜）',
  otherMap.get(1) === false && otherMap.get(97) === undefined, [...otherMap.entries()])

// ─────────────────────────────────────────────────────────────────────────────
group('B 数据源修复（角色在 storyboard_characters 关联表）')

const svc = read('backend/src/services/episode-character-visibility.ts')
const pure = read('backend/src/utils/episode-character-onscreen.ts')
check('服务层从 storyboard_characters 关联表取每镜的角色',
  svc.includes('schema.storyboardCharacters') && svc.includes('inArray(schema.storyboardCharacters.storyboardId'))
check('★ 不再读 storyboards 行上的 characterIds（那一列不存在 ⇒ 恒空 ⇒ 全员误判不出镜）',
  !codeOnly(svc).includes('sb.characterIds') && !codeOnly(svc).includes('(sb.characterIds || [])'))
check('服务层改用纯函数判定（同源, 006 口径）',
  svc.includes('buildEpisodeOnScreenMap') && pure.includes('resolveShotVisibility')
  && pure.includes('characterVoiceOnlyInShot') && pure.includes('characterVisibleInAnyShot'))
check('纯函数模块: 一镜都没绑定 ⇒ 本集不出镜（关联数 = 0）',
  pure.includes('out.set(Number(c.id), false)'))
check('纯函数模块无 DB / 网络副作用（零 import 级别: 只 import 项目内纯函数）',
  !/drizzle|db\/index|fetch\(|axios/i.test(pure))

// ─────────────────────────────────────────────────────────────────────────────
group('C AC2 前端: 本集不出镜且无图的占位卡不显示')

const page = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
check('页面用 portraitChars 渲染角色卡（过滤掉不出镜且无图的占位）',
  page.includes('v-for="c in portraitChars"') && page.includes('const portraitChars = computed('))
check('过滤口径与生图入口同源 (canGenCharImages) + 已生成过图的角色仍显示',
  /portraitChars = computed\([\s\S]{0,300}canGenCharImages\(c\)/.test(page)
  && /portraitChars = computed\([\s\S]{0,300}image_url/.test(page))
check('页头计数仍与生图入口同源（出镜角色计入, 不出镜不计入）',
  page.includes(".filter((c: any) => canGenCharImages(c)).length"))
check('角色卡 v-for 不再直接用 visualChars（那会把不出镜角色也渲染出来）',
  !page.includes('v-for="c in visualChars"'))

const gen = read('frontend/app/composables/useImageGeneration.ts')
check('前端判定仍吃后端给的 visible_in_any_shot（006 同源, 不另起一套）',
  gen.includes('visible_in_any_shot') && gen.includes('characterCanGenerateImages'))

const beApp = read('backend/src/utils/character-episode-appearance.ts')
const feApp = read('frontend/app/utils/character-episode-appearance.ts')
check('前后端判定 util 仍逐字一致（043/006 的同源要求）',
  beApp.includes("if (opts?.visibleInAnyShot === false) return false")
  && feApp.includes("if (opts?.visibleInAnyShot === false) return false"))

// ─────────────────────────────────────────────────────────────────────────────
group('D 零回归: 既有口径仍在（006 / 043 的断言仍成立）')
check('006 的判定本体未动（关联数 = 0 ⇒ 不可生成；任一镜可见 ⇒ 可生成）',
  beApp.includes('if (!(n > 0)) return false') && beApp.includes('if (opts?.visibleInAnyShot === false) return false'))
check('006 的聚合纯函数仍被复用（未另起一套口径）',
  read('backend/src/utils/character-episode-visibility.ts').includes('export function characterVisibleInAnyShot'))

// ─────────────────────────────────────────────────────────────────────────────
group('E 边界: 未碰生图模型与参数 / 扣费入口 / schema / 角色档案 / 拆解绑定')

const charsRoute = read('backend/src/routes/characters.ts')
check('生图入口的拒绝分支仍在（不出镜 ⇒ 仍不提供入口; 已生成的图不删）',
  charsRoute.includes('characterCanGenerateImages') && !/characterCanGenerateImages\([^)]*\)[^;]*delete/i.test(charsRoute))
check('未改 schema（本次不新增表/列）',
  !read('backend/src/db/schema.ts').includes('episodeCharacterOnScreen'))
check('未改角色档案内容与面部三视图生图逻辑（characters 路由只读判定）',
  !charsRoute.includes('appearancePermanent =') && !charsRoute.includes('imageUrl ='))

console.log(`\n断言组 (msg-20261214-003 本集是否出镜判定): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
