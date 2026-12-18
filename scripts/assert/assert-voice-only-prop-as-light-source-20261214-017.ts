/**
 * ★ msg-20261214-017 / qa-20261218-001 (R2) 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-voice-only-prop-as-light-source-20261214-017.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图。零扣费。
 *
 * 【输入是真实产出链路】(ep42 / drama 35「画皮」, 生产库只读取证原文)
 *   镜3 (id=1449) storyboard_characters={97}          off_screen_speakers=NULL
 *       scene_aesthetic = ["深青灰冷蓝夜色","局部昏黄更灯暖光"]
 *       description    = 『…更灯从远处摇来。画皮女从巷口边缘完整走入巷道…』
 *       plot_state     = 『画皮女刚从巷口完整走入幽深石板巷，肩搭褡裢，远处更灯的暖光掠过她的身影。』
 *   镜4 (id=1450) storyboard_characters={97}          off_screen_speakers=["更夫"]
 *       scene_aesthetic = ["深青灰冷蓝夜巷","摇晃更灯投下昏黄暖光"]
 *   镜5 (id=1451) storyboard_characters={97,98}       off_screen_speakers=NULL
 *       scene_aesthetic = ["深青灰冷蓝夜巷","局部昏黄更灯暖光"]
 *   镜9 (id=1455) storyboard_characters={}            off_screen_speakers=NULL
 *       description = 『…远处更灯在巷口摇动。』—— 远景元素, 逐字保留
 *   镜11(id=1457) storyboard_characters={97}          off_screen_speakers=["更夫"]
 *       description = 『…更夫梆子声从巷口传来，更夫在画外报时…』—— 画外声必须保留
 *
 * ★★ R2 (qa-20261218-001) 的三条修正, 本脚本逐条可机械判定:
 *   ① 组装层的『roles.length>0』那道门必须去掉 ⇒ 镜3/镜5 (roles=0) 也要改写;
 *   ② fixture 必须用【逐镜真实的 off_screen_speakers】, 不得统一注入 '更夫' (旧 fixture 用的是别的剧的更夫 id=93 ⇒ 假绿);
 *   ③ PM 边界: 改写对【任何镜】生效, 但【归属角色本人实体在场】(绑定 + 可见度档) 的镜不得误伤。
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
// ★ 用 namespace 导入 (不用具名导入): 老版本没有 resolveOnScreenRoleNames 时脚本仍能跑完,
//   从而【先红】取证时能给出标准的『结果: N 通过 / M 失败』汇总行, 而不是直接崩在 import 上。
import * as lampUtil from '../../backend/src/utils/shot-voice-only-prop-light.ts'
const {
  resolveVoiceOnlyRoles,
  resolveOnScreenRoleNames,
  scanVoiceOnlyPropAsLightSource,
  collectVoiceOnlyPropLightSourceViolations,
  carriesLightingFunction,
  rewriteVoiceOnlyPropLighting,
} = lampUtil as any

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
  { id: 101, name: '画皮女·人形态（手测）', appearancePermanent: 'face: 美人面/眉眼精致/眼尾上挑 | hair: 黑发可别到耳后 | 五彩古装服饰' },
]

interface RealShot {
  no: number
  sbId: number
  /** 真实 off_screen_speakers (NULL = 该列为空) */
  offScreenSpeakers: string[] | null
  /** 真实 storyboard_characters 绑定的 character_id */
  boundCharacterIds: number[]
  shotType: string
  sceneAesthetic: string
  description: string
  plotState: string
}

// ★★ R2②: 逐镜真实的 off_screen_speakers + 真实的 storyboard_characters 绑定
const REAL_SHOTS: RealShot[] = [
  {
    no: 3, sbId: 1449, offScreenSpeakers: null, boundCharacterIds: [97], shotType: '全景',
    sceneAesthetic: '深青灰冷蓝夜色 局部昏黄更灯暖光',
    description: '狭长旧城巷口敞开在冷蓝夜色中，湿石板泛着反光，更灯从远处摇来。画皮女从巷口边缘完整走入巷道，肩上搭着褡裢，深色宽袖长袍和湿贴长发在昏黄掠光中显现。',
    plotState: '画皮女刚从巷口完整走入幽深石板巷，肩搭褡裢，远处更灯的暖光掠过她的身影。',
  },
  {
    no: 4, sbId: 1450, offScreenSpeakers: ['更夫'], boundCharacterIds: [97], shotType: '全景',
    sceneAesthetic: '深青灰冷蓝夜巷 摇晃更灯投下昏黄暖光',
    description: '画皮女沿幽深巷子缓慢前行，肩上褡裢随步伐轻晃。更灯在远处摇动，暖光扫过湿石板与她的深色衣袍；更夫的声音从画外远处传来。',
    plotState: '画皮女在幽深湿巷中缓慢前行，更灯暖光扫过她的深色衣袍和褡裢。',
  },
  {
    no: 5, sbId: 1451, offScreenSpeakers: null, boundCharacterIds: [97, 98], shotType: '中景',
    sceneAesthetic: '深青灰冷蓝夜巷 局部昏黄更灯暖光',
    description: '王生从巷侧墙根探出清瘦身形，青色书生长衫与束发书生髻在阴影中可见，手里攥紧折扇，盯住前方女子的背影。他随后压低身子，远远跟在女子后方。',
    plotState: '王生攥着折扇从墙根探出并压低身形跟踪，画皮女走在前方巷道深处。',
  },
  {
    no: 9, sbId: 1455, offScreenSpeakers: null, boundCharacterIds: [], shotType: '中景',
    sceneAesthetic: '',
    description: '旧屋纸窗透出微黄灯光，窗纸上的模糊轮廓与对面高砖墙根处在冷蓝夜色中。湿石板路面泛着暗光，远处更灯在巷口摇动。',
    plotState: '',
  },
  {
    no: 11, sbId: 1457, offScreenSpeakers: ['更夫'], boundCharacterIds: [97], shotType: '特写',
    sceneAesthetic: '深青灰冷蓝夜巷 纸窗后朦胧暖黄灯光',
    description: '纸窗近景中，画皮女的轮廓端坐桌前，头部微低，身形保持静寂。更夫梆子声从巷口传来，更夫在画外报时，窗内轮廓始终没有变化。',
    plotState: '',
  },
]

const SHOT_BY_NO = (n: number) => REAL_SHOTS.find(s => s.no === n)!

/** ★ 本镜【实体在场】的角色名 —— 老版本(无该函数)⇒ 空数组 ⇒ 相关断言会红(先红取证) */
function resolveOnScreenRoleNamesSafe(args: any): string[] {
  if (typeof resolveOnScreenRoleNames !== 'function') return []
  try { return resolveOnScreenRoleNames(args) || [] } catch { return [] }
}

/** 该镜真实的画外声角色名 (off_screen_speakers = NULL ⇒ 空数组; ★ 不许统一注入) */
function realShotVoiceOnlyNames(shot: RealShot): string[] {
  return shot.offScreenSpeakers || []
}
/** 该镜按【逐镜真实输入】解析出来的画外声角色 (镜3/镜5 ⇒ roles=0) */
function realShotVoiceOnlyRoles(shot: RealShot) {
  return resolveVoiceOnlyRoles({
    characters: REAL_EPISODE_CHARACTERS,
    shotVoiceOnlyNames: realShotVoiceOnlyNames(shot),
  })
}
/** 该镜【实体在场】的角色名 (绑定 storyboard_characters + 可见度档) */
function realShotOnScreenNames(shot: RealShot): string[] {
  return resolveOnScreenRoleNamesSafe({
    characterIds: shot.boundCharacterIds,
    characters: REAL_EPISODE_CHARACTERS,
    shotType: shot.shotType,
    description: shot.description,
    action: '',
  })
}

// ─────────────────────────────────────────────────────────────────────────────
group('A 集级画外声角色识别 + 逐镜真实 off_screen_speakers (R2②: 不许统一注入)')

const plannerSrc = read('backend/src/services/storyboard-planner-service.ts')

const shot3 = SHOT_BY_NO(3)
const shot4 = SHOT_BY_NO(4)
const roles3 = realShotVoiceOnlyRoles(shot3)
const roles4 = realShotVoiceOnlyRoles(shot4)
check('★ 镜3 的 off_screen_speakers 真的是 NULL ⇒ 本镜解析出的画外声角色数 = 0 (roles=0 那一支)',
  shot3.offScreenSpeakers === null && roles3.length === 0, roles3)
check('★ 镜4 的 off_screen_speakers 真的是 ["更夫"] ⇒ 本镜解析出画外声角色「更夫」',
  roles4.some(r => r.name === '更夫'), roles4)
const rolesAll = resolveVoiceOnlyRoles({
  characters: REAL_EPISODE_CHARACTERS,
  shotVoiceOnlyNames: ['更夫'],
})
check('★ 识别出画外声角色「更夫」(镜4/镜11 的真实 off_screen_speakers)', rolesAll.some(r => r.name === '更夫'), rolesAll)
// ★ ep42 的更夫 (id=99) traits 里【没有】灯具词 ⇒ 归属不再从 traits 提取, 而是按 009 既有语义:
//   『更灯』这个写法本身就是【更夫的那盏灯】(角色归属的写法)。
check('★ ep42 真实更夫 (id=99) 的 traits 里本就【没有】灯具词 (⇒ 归属不能靠 traits 推)',
  !rolesAll.find(r => r.name === '更夫')?.propNames.includes('更灯'),
  rolesAll.find(r => r.name === '更夫')?.propNames)
check('★ fixture 用的是 ep42 真实角色行 (含更夫 id=99 的真实 appearance_permanent)',
  REAL_EPISODE_CHARACTERS.some(c => c.id === 99 && c.appearancePermanent.includes('腰间梆子与铜锣'))
  && !REAL_EPISODE_CHARACTERS.some(c => c.id === 93))

// ─────────────────────────────────────────────────────────────────────────────
group('B R2① 镜3/4/5: 本镜 roles=0 也能改写 (组装层的门必须去掉)')

for (const no of [3, 4, 5] as const) {
  const shot = SHOT_BY_NO(no)
  const roles = realShotVoiceOnlyRoles(shot)
  const onScreen = realShotOnScreenNames(shot)
  const hits = scanVoiceOnlyPropAsLightSource({
    text: shot.sceneAesthetic,
    voiceOnlyNames: realShotVoiceOnlyNames(shot),
    voiceOnlyRoles: roles,
    onScreenRoleNames: onScreen,
  })
  check(`★ 镜${no} 的 scene_aesthetic 命中「标志物当光源」(真实文本)`, hits.length > 0, hits)
  check(`★ 镜${no} 命中子句承载照明职能(暖光/昏黄/投下)`,
    hits.some(h => carriesLightingFunction(h.clause)), hits)
  const rw = rewriteVoiceOnlyPropLighting({
    text: shot.sceneAesthetic,
    voiceOnlyRoles: roles,
    onScreenRoleNames: onScreen,
  })
  check(`★ 镜${no} 改写后【不再出现"更灯"】`, !rw.text.includes('更灯'), rw.text)
  check(`★ 镜${no} 改写后灯变成【无角色归属的场景灯】(与 009 既有措辞一致)`, rw.text.includes('巷口一盏旧灯'), rw.text)
  check(`★ 镜${no} 改写保留了照明语义(暖光/昏黄仍在)`, /暖光|昏黄/.test(rw.text), rw.text)
}
check('★ 镜3 在 roles=0 的情况下依然改写了 (旧口径 roles.length>0 会让它永远进不去)',
  rewriteVoiceOnlyPropLighting({
    text: shot3.sceneAesthetic,
    voiceOnlyRoles: roles3,
    onScreenRoleNames: realShotOnScreenNames(shot3),
  }).applied === true)

// ─────────────────────────────────────────────────────────────────────────────
group('C R2③ PM 边界: 归属角色本人实体在场 ⇒ 不得误伤 (提灯出镜的镜)')

// 构造一镜: 更夫实体在场 (绑定 id=99 + 描述里他可见) —— 同一段【镜3 真实原文】
const ONSCREEN_SHOT = {
  characterIds: [99],
  shotType: '中景',
  description: '更夫从巷口走来，面目清晰可见，梆子挂在腰间。',
}
const onScreenNames = resolveOnScreenRoleNamesSafe({
  characterIds: ONSCREEN_SHOT.characterIds,
  characters: REAL_EPISODE_CHARACTERS,
  shotType: ONSCREEN_SHOT.shotType,
  description: ONSCREEN_SHOT.description,
  action: '',
})
check('★ 更夫绑定 + 可见度档 face_visible ⇒ 判定为【实体在场】', onScreenNames.includes('更夫'), onScreenNames)
const rwOnScreen = rewriteVoiceOnlyPropLighting({
  text: shot3.sceneAesthetic,
  voiceOnlyRoles: rolesAll,
  onScreenRoleNames: onScreenNames,
})
check('★ 【实体角色提灯出镜】的镜: 镜3 原文逐字保留 (不得被当成画外声标志物改写)',
  rwOnScreen.text === shot3.sceneAesthetic && !rwOnScreen.applied, rwOnScreen)
// 对照组: 同一段文本, 更夫【不在场】⇒ 必须被改写 (证明豁免是条件触发, 不是无差别不改)
const rwControl = rewriteVoiceOnlyPropLighting({
  text: shot3.sceneAesthetic,
  voiceOnlyRoles: rolesAll,
  onScreenRoleNames: realShotOnScreenNames(shot3),
})
check('★ 对照组: 同一段文本在更夫【不在场】时必须被改写 (豁免是条件触发)',
  rwControl.applied && !rwControl.text.includes('更灯'), rwControl)
check('★ 实体在场的判定【不用 off_screen_speakers】: 更夫 off_screen_speakers=NULL 但他实体在场 ⇒ 仍豁免',
  ONSCREEN_SHOT.characterIds.includes(99)
  && resolveOnScreenRoleNamesSafe({
    characterIds: ONSCREEN_SHOT.characterIds,
    characters: REAL_EPISODE_CHARACTERS,
    shotType: ONSCREEN_SHOT.shotType,
    description: ONSCREEN_SHOT.description,
    action: '',
  }).includes('更夫'))
check('★ 反向: 更夫被标成画外声(off_screen_speakers=["更夫"])但本镜没绑定他 ⇒ 不算实体在场 (照改)',
  !realShotOnScreenNames(shot4).includes('更夫') && shot4.boundCharacterIds.length === 1, realShotOnScreenNames(shot4))
const vOnScreen = collectVoiceOnlyPropLightSourceViolations({
  shotNumber: 99,
  voiceOnlyNames: ['更夫'],
  voiceOnlyRoles: rolesAll,
  onScreenRoleNames: onScreenNames,
  texts: [{ field: 'scene_aesthetic', text: shot3.sceneAesthetic }],
})
check('★ 实体角色提灯出镜 ⇒ 不进违规清单 (不得告警误伤)',
  vOnScreen.length === 0, vOnScreen)

// ─────────────────────────────────────────────────────────────────────────────
group('D AC② 镜9: 允许作远景元素保留, 但不得承载照明职能')

const shot9 = SHOT_BY_NO(9)
const v9 = collectVoiceOnlyPropLightSourceViolations({
  shotNumber: 9,
  voiceOnlyNames: realShotVoiceOnlyNames(shot9),
  voiceOnlyRoles: realShotVoiceOnlyRoles(shot9),
  onScreenRoleNames: realShotOnScreenNames(shot9),
  texts: [{ field: 'description', text: shot9.description }],
})
check('★ 镜9 的『远处更灯在巷口摇动』可被检出(远景元素)', v9.length > 0, v9)
check('★ 镜9 该子句【不承载照明职能】⇒ 不进告警清单(避免噪音)',
  v9.length > 0 && !v9[0].hasLightingFunction, v9)
check('★ 镜9 的照明已归纸窗(『屋纸窗透出微黄灯光』)⇒ 判据不误伤',
  v9.length === 0 || !v9.some(x => x.clause.includes('屋纸窗透出微黄灯光')), v9)
const rw9 = rewriteVoiceOnlyPropLighting({
  text: shot9.description,
  voiceOnlyRoles: realShotVoiceOnlyRoles(shot9),
  onScreenRoleNames: realShotOnScreenNames(shot9),
})
check('★ 镜9 的 description 逐字未改 (远处更灯在巷口摇动 保留)',
  rw9.text === shot9.description && !rw9.applied, rw9)

// ─────────────────────────────────────────────────────────────────────────────
group('E AC③ 镜11: 画外声必须保留 (声音那侧不许被误伤)')

const shot11 = SHOT_BY_NO(11)
const v11 = collectVoiceOnlyPropLightSourceViolations({
  shotNumber: 11,
  voiceOnlyNames: realShotVoiceOnlyNames(shot11),
  voiceOnlyRoles: realShotVoiceOnlyRoles(shot11),
  onScreenRoleNames: realShotOnScreenNames(shot11),
  texts: [{ field: 'description', text: shot11.description }],
})
check('★ 镜11 的『更夫梆子声从巷口传来, 更夫在画外报时』不命中(无灯具词)', v11.length === 0, v11)
check('★ 镜11 原文确实含画外声表述 (回归保护: 该镜不得被改)',
  shot11.description.includes('更夫梆子声从巷口传来') && shot11.description.includes('更夫在画外报时'))
const rwVoice = rewriteVoiceOnlyPropLighting({
  text: shot11.description,
  voiceOnlyRoles: realShotVoiceOnlyRoles(shot11),
  onScreenRoleNames: realShotOnScreenNames(shot11),
})
check('★ 镜11 的『更夫梆子声从巷口传来, 更夫在画外报时』不被改写 (画外声必须保留)',
  rwVoice.text === shot11.description && !rwVoice.applied, rwVoice)

// ─────────────────────────────────────────────────────────────────────────────
group('F AC④ 零回归: 普通场景灯具不得误伤')

const vNormal = collectVoiceOnlyPropLightSourceViolations({
  shotNumber: 1,
  voiceOnlyNames: ['更夫'],
  voiceOnlyRoles: rolesAll,
  texts: [{ field: 'description', text: '纸窗透出微黄灯光，屋内油灯随即全部亮起，远处一盏旧灯在巷口摇动。' }],
})
check('★ 不属于画外声角色的灯具(油灯/旧灯)不命中 ⇒ 不误伤普通场景照明', vNormal.length === 0, vNormal)
const rwNormal = rewriteVoiceOnlyPropLighting({
  text: '纸窗透出微黄灯光，屋内油灯随即全部亮起，远处一盏旧灯在巷口摇动。',
  voiceOnlyRoles: rolesAll,
})
check('★ 普通场景灯具改写后逐字未动', rwNormal.text === '纸窗透出微黄灯光，屋内油灯随即全部亮起，远处一盏旧灯在巷口摇动。', rwNormal.text)

// ─────────────────────────────────────────────────────────────────────────────
group('G AC⑤ 画面提示词三段都走同一套改写 (氛围档 / 画面描述 / 瞬时动作)')

// ★ 真实缺陷实例: 镜3 的瞬时动作『远处更灯的暖光掠过她的身影』—— 光归在画外声角色的灯上
const rwPlot3 = rewriteVoiceOnlyPropLighting({
  text: shot3.plotState,
  voiceOnlyRoles: realShotVoiceOnlyRoles(shot3),
  onScreenRoleNames: realShotOnScreenNames(shot3),
})
check('★ 镜3 的瞬时动作里『远处更灯的暖光掠过她的身影』必须被摘掉归属 (承载照明职能 ⇒ 必改)',
  rwPlot3.applied && !rwPlot3.text.includes('更灯') && rwPlot3.text.includes('暖光'), rwPlot3)
const rwPlot4 = rewriteVoiceOnlyPropLighting({
  text: shot4.plotState,
  voiceOnlyRoles: realShotVoiceOnlyRoles(shot4),
  onScreenRoleNames: realShotOnScreenNames(shot4),
})
check('★ 镜4 的瞬时动作里『更灯暖光扫过她的深色衣袍』必须被摘掉归属',
  rwPlot4.applied && !rwPlot4.text.includes('更灯'), rwPlot4)
// ★ 远景元素子句 (不承载照明职能) 即使在同一段里也不动
const rwMixed = rewriteVoiceOnlyPropLighting({
  text: '更灯在远处摇动，暖光扫过湿石板。',
  voiceOnlyRoles: rolesAll,
})
check('★ 同一段里: 远景元素子句逐字保留, 只有承载照明职能的子句被改',
  rwMixed.text.includes('更灯在远处摇动') && !rwMixed.text.includes('更灯暖光'), rwMixed.text)

// ─────────────────────────────────────────────────────────────────────────────
group('H AC⑥ 校验真的挂在组装层 (告警 + 清单 + 软档放行)')

const generalSrc = read('backend/src/prompt-templates/general.ts')
check('★ 既有 ensureOwnerlessLamp 只作用在 videoPromptText (image_prompt 侧无改写) ⇒ 确认了缺口',
  /ensureOwnerlessLamp\(videoPromptText\)/.test(generalSrc)
  && !/ensureOwnerlessLamp\((imagePrompt|permanentText|sceneAesthetic)/.test(generalSrc))
check('★ 组装层调用了 resolveVoiceOnlyRoles (集级画外声角色 + 标志物)',
  plannerSrc.includes('resolveVoiceOnlyRoles({'))
check('★ 组装层调用了 resolveOnScreenRoleNames (实体在场 = 绑定 + 可见度档)',
  plannerSrc.includes('resolveOnScreenRoleNames({'))
check('★ 组装层把【实体在场名单】传给了改写与清单 (两个调用点)',
  (plannerSrc.match(/onScreenRoleNames: onScreenRoleNamesForShot/g) || []).length >= 2,
  (plannerSrc.match(/onScreenRoleNames: onScreenRoleNamesForShot/g) || []).length)
// ★★ R2①: 旧的门 = 『本镜识别出画外声角色才改写』⇒ 镜3/镜5 (roles=0) 永远进不去
check('★ R2① 组装层【不再】用『roles.length>0』当改写前提 (镜3/镜5 才能进)',
  !/voiceOnlyRolesForShot\.length\s*>\s*0/.test(plannerSrc))
check('★ R2① 改写对【任何镜】生效 (scene_aesthetic 段无条件走改写)',
  /sceneAesthetic\.map\(\s*\(item\)\s*=>\s*rewriteImagePromptText\(item\)\s*\)/.test(plannerSrc))
check('★ 组装层把画面提示词的 description / plot_state 也交给同一套改写',
  plannerSrc.includes('const imagePromptDescription = rewriteImagePromptText(det.description)')
  && plannerSrc.includes('rewriteImagePromptText(det.image_prompt_plot_state)'))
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
