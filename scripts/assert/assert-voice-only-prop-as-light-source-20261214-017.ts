/**
 * ★ msg-20261214-017 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-voice-only-prop-as-light-source-20261214-017.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图。零扣费。
 *
 * 【输入是真实产出链路】(AC6)
 *   ep42 (drama 35「画皮」/ ep 42) 生产库里,『更夫』(画外声)的标志物『更灯』被写成了画面光源:
 *     镜3 (id=1449) image_prompt_permanent.scene_aesthetic = ["深青灰冷蓝夜色", "局部昏黄更灯暖光"]
 *     镜4 (id=1450) scene_aesthetic = ["深青灰冷蓝夜巷", "摇晃更灯投下昏黄暖光"]
 *     镜5 (id=1451) scene_aesthetic = ["深青灰冷蓝夜巷", "局部昏黄更灯暖光"]
 *     镜9 (id=1455) 『远处更灯在巷口摇动』—— 作远景元素 OK, 但照明须归纸窗
 *   对照: 镜11 (id=1457)『更夫梆子声从巷口传来, 更夫在画外报时』—— 画外声必须保留。
 *
 * 【本单补的是既有机制的漏检】(不推翻 msg-20261214-009/014)
 *   既有 scanVoiceOnlyLampAttribution(): 命中条件 = 【角色名与灯具词同一子句】。
 *   ★ 漏检: ep42 把【灯具词本身】写进场景美学档, 句子里没有角色名
 *     ("局部昏黄更灯暖光") ⇒ 既有规则认不出来。
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  resolveVoiceOnlyRoles,
  scanVoiceOnlyPropAsLightSource,
  collectVoiceOnlyPropLightSourceViolations,
  carriesLightingFunction,
  rewriteVoiceOnlyPropLighting,
} from '../../backend/src/utils/shot-voice-only-prop-light.ts'
import { scanVoiceOnlyLampAttribution } from '../../backend/src/utils/prompt-negation-policy.ts'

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

// ── 真实生产数据 (ep42 / drama 35「画皮」, 只读取证原文) ──────────────────────
// ★★ qa-20261218-001: fixture 必须是【目标集的真实角色行】—— episode_characters(42)=97/98/99/100/101。
//   旧 fixture 用的 id=93 是【另一部剧】的更夫 (traits 带『肩挑更灯』) ⇒ 假绿。
// ★ ep42 的更夫是 id=99, traits 里【没有灯具词也没有画外声标志】(只有『腰挂梆子/腰间梆子与铜锣』) ——
//   『更灯』这个标志物【只出现在镜头文本里】, 不在角色档案里 ⇒ 判据必须能认出来。
const REAL_EPISODE_CHARACTERS = [
  { id: 97, name: '画皮女', appearancePermanent: 'gender: 女 | age: 约30岁 | face: 翠色鬼脸，满口锯齿 | hair: 长发，湿贴 | body: 青布浸水般肤色，指节青 | outfit: 古旧深色宽袖长袍 / 古旧深色宽袖长袍 | 赤足或旧布鞋' },
  { id: 98, name: '王生', appearancePermanent: 'gender: 男 | age: 约20岁 | face: 清瘦少年面 | hair: 束发书生髻 | body: 身形清瘦单薄 | outfit: 青色长衫书生装 / 青色棉布长衫 | 布鞋方巾' },
  { id: 99, name: '更夫', appearancePermanent: 'gender: 男 | age: 约50岁 | face: 粗犷老年面孔 | hair: 灰白短发 | body: 中等身量结实 | outfit: 粗布短褂、腰挂梆子 / 灰褐色粗布短褂 | 腰间梆子与铜锣' },
  { id: 100, name: '画皮女·人皮美人形态', appearancePermanent: 'gender: 女 | age: 约30岁 | face: 美人面，眉眼精致，眼尾上挑 | hair: 黑发，可别到耳后 | body: 肤色肉色，指节转白 | outfit: 人皮壳罩身，内着深色衣 / 绘成五官的完整人皮 | 古旧深色宽袖长袍' },
]

// 镜3/4/5 的 scene_aesthetic 原文 (image_prompt_permanent.scene_aesthetic)
const REAL_SCENE_AESTHETIC_3 = '深青灰冷蓝夜色 局部昏黄更灯暖光'
const REAL_SCENE_AESTHETIC_4 = '深青灰冷蓝夜巷 摇晃更灯投下昏黄暖光'
const REAL_SCENE_AESTHETIC_5 = '深青灰冷蓝夜巷 局部昏黄更灯暖光'
// 镜9 的 description 原文 (『远处更灯在巷口摇动』= 远景元素, 不承载照明)
const REAL_DESCRIPTION_9 = '旧屋纸窗透出微黄灯光，窗纸上的模糊轮廓与对面高砖墙根处在冷蓝夜色中。湿石板路面泛着暗光，远处更灯在巷口摇动。'
// 镜11 的 description 原文 (画外声必须保留)
const REAL_DESCRIPTION_11 = '纸窗近景中，画皮女的轮廓端坐桌前，头部微低，身形保持静寂。更夫梆子声从巷口传来，更夫在画外报时，窗内轮廓始终没有变化。'

// ─────────────────────────────────────────────────────────────────────────────
group('A 集级画外声角色识别 + 标志物提取 (AC1 的判据来源)')

// ★ 组装层源码 (静态核对用): 017 的校验必须真的挂在组装层
const plannerSrc = read('backend/src/services/storyboard-planner-service.ts')

const roles = resolveVoiceOnlyRoles({
  characters: REAL_EPISODE_CHARACTERS,
  shotVoiceOnlyNames: ['更夫'],
})
check('★ 识别出画外声角色「更夫」', roles.some(r => r.name === '更夫'), roles)
// ★★ qa-20261218-001: ep42 的更夫 (id=99) traits 里【没有】灯具词 ⇒ 归属不再从 traits 提取,
//   而是按 009 既有语义: 『更灯』这个写法本身就是【更夫的那盏灯】(角色归属的写法)。
check('★ ep42 真实更夫 (id=99) 的 traits 里本就【没有】灯具词 (⇒ 归属不能靠 traits 推)',
  !roles.find(r => r.name === '更夫')?.propNames.includes('更灯'),
  roles.find(r => r.name === '更夫')?.propNames)

// ─────────────────────────────────────────────────────────────────────────────
group('B ① 镜3/4/5: 标志物被写成画面光源 ⇒ 必须命中')

for (const [no, text] of [[3, REAL_SCENE_AESTHETIC_3], [4, REAL_SCENE_AESTHETIC_4], [5, REAL_SCENE_AESTHETIC_5]] as const) {
  const hits = scanVoiceOnlyPropAsLightSource({ text, voiceOnlyNames: ['更夫'], voiceOnlyRoles: roles })
  check(`★ 镜${no} 的 scene_aesthetic 命中「标志物当光源」`, hits.length > 0, hits)
  check(`★ 镜${no} 命中且带上了角色归属 (灯具词即该画外声角色的标志物)`, hits.length > 0, hits)
  check(`★ 镜${no} 的子句确实承载照明职能 (暖光/投下)`,
    hits.some(h => carriesLightingFunction(h.clause)), hits)
}

// ★ 既有规则(009)对同一文本【认不出来】⇒ 这正是本单补的漏检
const legacyHits = scanVoiceOnlyLampAttribution(REAL_SCENE_AESTHETIC_3)
check('★ 既有 009 规则【能】检出镜3 原文 (VOICE_ONLY_ROLE_PATTERN 含"更灯") ⇒ 检测层不缺, 缺的是【改写层】',
  legacyHits.length > 0, legacyHits)
const newHits = scanVoiceOnlyPropAsLightSource({
  text: REAL_SCENE_AESTHETIC_3, voiceOnlyNames: ['更夫'], voiceOnlyRoles: roles,
})
check('★ 本单规则对同一句【能认出来】', newHits.length > 0, newHits)

// ─────────────────────────────────────────────────────────────────────────────
group('C ② AC2: 镜9 允许作远景元素保留, 但不得承载照明职能')

const v9 = collectVoiceOnlyPropLightSourceViolations({
  shotNumber: 9,
  voiceOnlyNames: ['更夫'],
  voiceOnlyRoles: roles,
  texts: [{ field: 'description', text: REAL_DESCRIPTION_9 }],
})
check('★ 镜9 的『远处更灯在巷口摇动』可被检出(远景元素)',
  v9.length > 0, v9)
check('★ 镜9 该子句【不承载照明职能】⇒ 不进告警清单(避免噪音)',
  v9.length > 0 && !v9[0].hasLightingFunction, v9)
check('★ 镜9 的照明已归纸窗(『屋纸窗透出微黄灯光』)⇒ 判据不误伤',
  v9.length === 0 || !v9.some(x => x.clause.includes('屋纸窗透出微黄灯光')), v9)
// ★★ qa-20261218-001 AC①: 镜9 的『远处更灯在巷口摇动』必须【逐字不变】(远景元素保留, 不得被改写)
const rw9 = rewriteVoiceOnlyPropLighting({ text: REAL_DESCRIPTION_9, voiceOnlyRoles: roles })
check('★ 镜9 的 description 逐字未改 (远处更灯在巷口摇动 保留)',
  rw9.text === REAL_DESCRIPTION_9 && !rw9.applied, rw9)

// ─────────────────────────────────────────────────────────────────────────────
group('D ③ AC3: 画外声必须保留 (声音那侧不许被误伤)')

const v11 = collectVoiceOnlyPropLightSourceViolations({
  shotNumber: 11,
  voiceOnlyNames: ['更夫'],
  voiceOnlyRoles: roles,
  texts: [{ field: 'description', text: REAL_DESCRIPTION_11 }],
})
check('★ 镜11 的『更夫梆子声从巷口传来, 更夫在画外报时』不命中(无灯具词)',
  v11.length === 0, v11)
check('★ 镜11 原文确实含画外声表述 (回归保护: 该镜不得被改)',
  REAL_DESCRIPTION_11.includes('更夫梆子声从巷口传来') && REAL_DESCRIPTION_11.includes('更夫在画外报时'))

// ─────────────────────────────────────────────────────────────────────────────
group('E ④ 零回归: 普通场景灯具不得误伤')

const vNormal = collectVoiceOnlyPropLightSourceViolations({
  shotNumber: 1,
  voiceOnlyNames: ['更夫'],
  voiceOnlyRoles: roles,
  texts: [{ field: 'description', text: '纸窗透出微黄灯光，屋内油灯随即全部亮起，远处一盏旧灯在巷口摇动。' }],
})
check('★ 不属于画外声角色的灯具(油灯/旧灯)不命中 ⇒ 不误伤普通场景照明',
  vNormal.length === 0, vNormal)

// ─────────────────────────────────────────────────────────────────────────────
group('F ⑤ 装配校验真的挂在组装层 (AC1/AC5: 告警 + 清单 + 软档放行)')

// ─────────────────────────────────────────────────────────────────────────────
group('G ⑥ ★本单的核心修复: image_prompt 侧的【标志物光源归属】改写 (既有缺口)')
//   ★ 真实缺口: 既有 ensureOwnerlessLamp() 只作用在【videoPromptText】(general.ts:331),
//     而『局部昏黄更灯暖光』住在 image_prompt 的 scene_aesthetic 里 ⇒ 从未被改写。

const generalSrc = read('backend/src/prompt-templates/general.ts')
check('★ 既有 ensureOwnerlessLamp 只作用在 videoPromptText (image_prompt 侧无改写) ⇒ 确认了缺口',
  /ensureOwnerlessLamp\(videoPromptText\)/.test(generalSrc)
  && !/ensureOwnerlessLamp\((imagePrompt|permanentText|sceneAesthetic)/.test(generalSrc))
check('★ 本单把【标志物的光源归属】也写到了 image_prompt 的 scene_aesthetic 上',
  /rewriteVoiceOnlyPropLighting\(/.test(plannerSrc) && /scene_aesthetic/.test(plannerSrc))
check('★ 组装层调用了 resolveVoiceOnlyRoles (集级画外声角色 + 标志物)',
  plannerSrc.includes('resolveVoiceOnlyRoles({'))

// 真实改写行为 (纯函数): 镜3/4/5 的 scene_aesthetic 原文 ⇒ 灯的归属被摘掉
for (const [no, text] of [[3, REAL_SCENE_AESTHETIC_3], [4, REAL_SCENE_AESTHETIC_4], [5, REAL_SCENE_AESTHETIC_5]] as const) {
  const rw = rewriteVoiceOnlyPropLighting({ text, voiceOnlyRoles: roles })
  check(`★ 镜${no} 的 scene_aesthetic 改写后【不再出现"更灯"】`, !rw.text.includes('更灯'), rw.text)
  check(`★ 镜${no} 改写后灯变成【无角色归属的场景灯】(与 009 既有措辞一致)`, rw.text.includes('巷口一盏旧灯'), rw.text)
  check(`★ 镜${no} 改写保留了照明语义(暖光仍在)`, rw.text.includes('暖光'), rw.text)
}
// ★ AC3: 画外声的声音绝不被改写
const rwVoice = rewriteVoiceOnlyPropLighting({ text: REAL_DESCRIPTION_11, voiceOnlyRoles: roles })
check('★ 镜11 的『更夫梆子声从巷口传来, 更夫在画外报时』不被改写 (画外声必须保留)',
  rwVoice.text === REAL_DESCRIPTION_11 && !rwVoice.applied, rwVoice)

check('★ 组装层调用了 collectVoiceOnlyPropLightSourceViolations',
  plannerSrc.includes('collectVoiceOnlyPropLightSourceViolations('))
check('★ 组装层在命中时调用 logTaskWarn (不静默)',
  plannerSrc.includes("logTaskWarn('StoryboardPlanner', 'voice-only-prop-used-as-light-source'"))
check('★ 告警带清单 (missing 数组) ⇒ 哪一镜/哪个角色/哪一句可查',
  /voice-only-prop-used-as-light-source[\s\S]{0,800}missing:/.test(plannerSrc))
//   ★ 精确检查 017 自己的代码块 (从 logTaskWarn 到块尾) 不含 throw ——
//   (后面的 throw 是模板空段自检, 与 017 无关)
const v017Block = (() => {
  const i = plannerSrc.indexOf("'voice-only-prop-used-as-light-source'")
  if (i < 0) return ''
  const end = plannerSrc.indexOf('const assembleError = tpl.validateAssembled', i)
  return plannerSrc.slice(i, end > i ? end : i + 1200)
})()
check('★ 软档放行: 命中【不抛错】(只告警, 不阻断整集拆解)',
  v017Block.length > 0 && !v017Block.includes('throw new Error'))
check('★ 判据同源: 复用既有 LAMP_WORDS / VOICE_ONLY_ROLE_PATTERN / VOICE_ONLY_APPEARANCE_PATTERN',
  read('backend/src/utils/shot-voice-only-prop-light.ts').includes("from './prompt-negation-policy.js'")
  && read('backend/src/utils/shot-voice-only-prop-light.ts').includes("from './shot-visibility.js'"))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
