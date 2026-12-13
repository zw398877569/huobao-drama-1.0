/**
 * ★ msg-20261213-009 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-shot-frame-keyframe-composition-20261213-009.ts
 *   ★ 全部是纯函数 + 源码断言, 不连数据库/不发请求/不烧额度 (AC5 零扣费)
 *
 * 覆盖:
 *   A AC2 静镜判据 (三条同时满足才算静镜; 判据纯函数、可离线判定、前后端两份判据一致)
 *   B AC1 静镜不走首尾帧驱动 (后端 decideShotVideoFrames + 前端单镜视频路径)
 *   C AC3 尾帧提示 = 本镜 result + 运镜终点 + 与首帧的可见差异 (且首帧仍作参考图)
 *   D AC4 差异要求可机械判定 (差异句恒在; 缺 result/movement 要能查, 不许静默)
 *   E AC5 边界 (新模块零 import / 零 schema / 不动生图模型与参数)
 *   F 零回归 (过渡镜桥接行为逐字不变)
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  decideStaticShot as decideStaticShotBE,
  buildTailFrameComposition as buildTailFrameCompositionBE,
  resolveCameraFamily as resolveCameraFamilyBE,
  detectMotionSignals as detectMotionSignalsBE,
  CAMERA_ENDPOINT_ZH as ENDPOINT_BE,
  CAMERA_UNKNOWN_FALLBACK_ZH as UNKNOWN_FALLBACK_BE,
  FRAME_DIFFERENCE_SENTENCE as DIFF_SENTENCE_BE,
} from '../../backend/src/utils/static-shot-policy.ts'
import {
  decideStaticShot as decideStaticShotFE,
  buildTailFrameComposition as buildTailFrameCompositionFE,
  resolveCameraFamily as resolveCameraFamilyFE,
  detectMotionSignals as detectMotionSignalsFE,
  CAMERA_ENDPOINT_ZH as ENDPOINT_FE,
  CAMERA_UNKNOWN_FALLBACK_ZH as UNKNOWN_FALLBACK_FE,
  FRAME_DIFFERENCE_SENTENCE as DIFF_SENTENCE_FE,
} from '../../frontend/app/utils/static-shot-policy.ts'
import { decideShotVideoFrames } from '../../backend/src/services/transition-tail-frame.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

/** 找仓库根 (从 cwd 往上找, 兼容在 backend/ 或仓库根跑) */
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

/**
 * ep41 生产库只读快照 (2026-12-13 现场核对; 字段: movement/dialogue/character_ids/result/action/description)
 * ★ 原文照抄 ⇒ 判据的机械判定结果可复现 (不依赖线上库)。
 */
const EP41 = {
  shot2: {
    movement: '缓慢推镜',
    dialogue: '',
    characterIds: [] as number[],
    result: '推镜停在人皮胸口那片颜色最深的旧渍上，暖黄灯光在皮面上微微晃动，屋里没有第二个人出现，安静得只剩灯焰轻响。',
    action: '延续上一镜扫过旧屋的末帧位置，镜头落到老木床的床面。一张完整人皮四仰摊平在床上，头端朝画面右侧，四肢摊开如一件旧衣；皮面颜色不匀，左肩与腹部留着几处洗不掉的旧渍，边缘微微卷起。床头灯从画面左侧低角度照来，在皮面上拖出一层暖黄的油光，凹陷处泛出青灰。镜头极缓慢地向前推近，推到胸口那片颜色最深的旧痕时停住。画面中始终没有人影，只有一张摊开的人皮与摇晃的灯光。',
    description: '第2镜：城南旧屋夜。全画幅无人——只有床上整张摊开的人皮，四肢摊平、皮面颜色不匀、留着旧痕，床头灯照得发黄，屋里没有别的动静。承接上一镜的空间铺垫，把观众视线从整间屋子收到最不该出现的物件上，用极缓的推镜制造"越看越不对"的压迫感。',
  },
  shot5: {
    movement: '跟',
    dialogue: '王生：（低声）……别出声。',
    characterIds: [3],
    result: 'Wang follows from the wall and continues toward the room.',
    action: '',
    description: '王生贴着墙根起身，跟住前面的人影往屋内走。',
  },
  shot7: {
    movement: '固定',
    dialogue: '',
    characterIds: [] as number[],
    result: 'The empty alley remains still as the next character approaches.',
    action: '',
    description: '夜巷门前的过渡空镜：灰砖墙、紧闭木门与环形门把手被微弱暖光勾出，门下积着潮气，本镜无人物，人物尚未入画。',
  },
  shot12: {
    movement: '固定',
    dialogue: '（画外）梆子声由远及近，又渐行渐远。',
    characterIds: [] as number[],
    result: 'The motionless female silhouette remains behind the glowing window paper.',
    action: '',
    description: '纸窗占据画面，一名女子的坐姿轮廓映在窗纸后，头部微微低垂，长时间保持不动。',
  },
  shot21: {
    movement: '固定',
    dialogue: '',
    characterIds: [2],
    result: 'The red lip line is completed and the brush tip remains suspended.',
    action: '',
    description: '彩笔最后落在人皮嘴唇位置，一点鲜红从笔尖缓慢洇开，逐渐形成清晰唇线。画皮完成后，笔尖停在半空，画皮女没有入画。',
  },
  shot25: {
    movement: '拉',
    dialogue: '',
    characterIds: [] as number[],
    result: 'The empty human-shaped hide hangs fully extended in the lamplight.',
    action: '',
    description: '人皮被从旧床上提起，在半空中抖展成完整人形，四肢自然垂落。背后昏黄灯光穿透薄皮，显出半透明质感，床铺与暗角留在下方。',
  },
}

// ─────────────────────────────────────────────────────────────────────────────
group('A AC2 静镜判据 (三条同时满足; 纯函数; 前后端一致)')

const d2 = decideStaticShotBE(EP41.shot2)
check('镜2 (缓慢推镜/无角色/无对白/无人动) = 静镜', d2.isStatic === true, d2)
check('镜2: ① 无可见运动 = true', d2.noVisibleMotion === true, d2)
check('镜2: ② 无对白 = true', d2.noDialogue === true, d2)
check('镜2: ③ 无出镜角色或固定类 = true', d2.noCharacterOrLockedCamera === true, d2)
check('镜2: 判据里没有『有角色 ⇒ 判有运动』这种写法 (镜2 无角色仍判静镜)', d2.noCharacterOrLockedCamera === true, d2)

const d5 = decideStaticShotBE(EP41.shot5)
check('镜5 (跟镜+有角色+有对白) = 非静镜 ★ 不许只看有无角色', d5.isStatic === false, d5)
check('镜5: ② 无对白 = false (有台词)', d5.noDialogue === false, d5)
check('镜5: ③ 无出镜角色或固定类 = false (有角色 + 跟镜)', d5.noCharacterOrLockedCamera === false, d5)

const d7 = decideStaticShotBE(EP41.shot7)
check('镜7 (固定/无角色/无对白/真空镜) = 静镜', d7.isStatic === true, d7)
const d12 = decideStaticShotBE(EP41.shot12)
check('镜12 (固定但有对白) = 非静镜', d12.isStatic === false, d12)
check('镜12: ② 无对白 = false', d12.noDialogue === false, d12)
const d21 = decideStaticShotBE(EP41.shot21)
check('镜21 (固定机位但画面在变) = 非静镜 ★ 动作线索判据生效', d21.isStatic === false, d21)
check('镜21: 命中了动作线索', d21.motionSignals.length > 0, d21.motionSignals)
const d25 = decideStaticShotBE(EP41.shot25)
check('镜25 (拉镜 + 人皮被提起抖展) = 非静镜', d25.isStatic === false, d25)

// 字段缺了 ⇒ 判不了 ⇒ 按非静镜 (零回归)
const dMissing = decideStaticShotBE({ movement: undefined, dialogue: undefined })
check('字段没给 ⇒ 判不了 ⇒ 非静镜', dMissing.isStatic === false, dMissing)
check('字段没给 ⇒ missing 里点名 movement/dialogue',
  dMissing.missing.includes('movement') && dMissing.missing.includes('dialogue'), dMissing.missing)
// ★ qa-20261214-002 (PM 2026-12-14 追加口径 · R3): movement 为 null / 空串 / 【未登记运镜】(如 '摇')
//   ⇒ 一律【判不了 ⇒ 非静镜】(不按『固定类』参与判定) 且 missing[] 记 movement。
//   ★ 独立成一条 (不并入上面两条 —— 合并会掩盖『null 未覆盖』) ⇒ 009 计数 64 → 65 (QA 已确认计数上升属预期)。
const dNullMv = decideStaticShotBE({ movement: null, dialogue: '' })
const dEmptyMv = decideStaticShotBE({ movement: '', dialogue: '' })
const dUnknownMv = decideStaticShotBE({ movement: '摇', dialogue: '' })
check('movement 为 null / 空串 / 未登记运镜 ⇒ 判不了 ⇒ 非静镜 + missing 记 movement',
  dNullMv.isStatic === false && dEmptyMv.isStatic === false && dUnknownMv.isStatic === false
  && dNullMv.missing.includes('movement') && dEmptyMv.missing.includes('movement')
  && dUnknownMv.missing.includes('movement'),
  { dNullMv, dEmptyMv, dUnknownMv })
const dNoMovement = decideStaticShotBE({ movement: '固定', dialogue: '' })
check('movement=固定 + 无对白 + 无角色 ⇒ 静镜 (固定类走 ③ 的分支)',
  dNoMovement.isStatic === true, dNoMovement)

// 前后端两份判据逐条一致 (防漂移)
const fixtures = [EP41.shot2, EP41.shot5, EP41.shot7, EP41.shot12, EP41.shot21, EP41.shot25,
  { movement: '推', dialogue: '', characterIds: [1], result: 'x', action: '', description: '' },
  { movement: '拉', dialogue: '台词', characterIds: [], result: '', action: '', description: '' },
  // ★ qa-20261214-002: 前后端对拍也要覆盖 null / 空串 / 无法识别的运镜
  { movement: null, dialogue: '', characterIds: [], result: '', action: '', description: '' },
  { movement: '', dialogue: '', characterIds: [], result: '', action: '', description: '' },
  { movement: '摇', dialogue: '', characterIds: [], result: '', action: '', description: '' }]
let parityOk = true
for (const f of fixtures) {
  const a = decideStaticShotBE(f)
  const b = decideStaticShotFE(f)
  if (JSON.stringify(a) !== JSON.stringify(b)) { parityOk = false }
}
check('前后端两份判据 (后端 util vs 前端副本) 判定结果一致', parityOk)

const beBody = read('backend/src/utils/static-shot-policy.ts').split('\n */\n')[1] ?? ''
const feBody = read('frontend/app/utils/static-shot-policy.ts').split('\n */\n')[1] ?? ''
check('前后端两份模块的正文逐字一致 (防漂移)', beBody === feBody && beBody.length > 0)

// ─────────────────────────────────────────────────────────────────────────────
group('B AC1 静镜不许走首尾帧驱动 (后端 decideShotVideoFrames + 前端单镜视频路径)')

const staticShot = {
  id: 7, storyboardNumber: 7, firstFrameImage: 'f7.jpg', lastFrameImage: 'l7.jpg',
  movement: '固定', dialogue: '', characterIds: [], result: EP41.shot7.result, action: '', description: EP41.shot7.description,
}
// ★ PM 现象① 的口径: 『无人物无动作』的镜 = 静镜 (镜头自己的推拉摇算不算『可见运动』?
//   本单按 PM 的写法取【画面里没有东西在动】⇒ 镜2 (缓慢推镜/无人物/无动作) 判静镜 ⇒ 只给首帧)。
const shot2Static = {
  id: 2, storyboardNumber: 2, firstFrameImage: 'f2.jpg', lastFrameImage: 'l2.jpg',
  movement: '缓慢推镜', dialogue: '', characterIds: [], result: EP41.shot2.result, action: EP41.shot2.action, description: EP41.shot2.description,
}
// 有运镜 + 有角色 ⇒ 画面里有人能动 ⇒ 非静镜 (走首尾帧 + AC3 尾帧提示)
const movingShot = {
  id: 3, storyboardNumber: 3, firstFrameImage: 'f3.jpg', lastFrameImage: 'l3.jpg',
  movement: '跟', dialogue: '', characterIds: [2], result: 'The woman takes one step into the room.',
  action: '女人迈步走进屋内。', description: '女人跨进旧屋。',
}
const dStatic = decideShotVideoFrames(staticShot, [staticShot])
check('静镜 ⇒ 不走首尾帧驱动 (reference_mode = single)', dStatic.referenceMode === 'single', dStatic)
check('静镜 ⇒ 只给首帧 (image_url = 首帧)', dStatic.imageUrl === 'f7.jpg', dStatic)
check('静镜 ⇒ 没有尾帧参数', !dStatic.lastFrameUrl, dStatic)
check('静镜 ⇒ 判据结果可查 (staticShot + staticDecision)',
  dStatic.staticShot === true && !!dStatic.staticDecision, dStatic)

const dShot2 = decideShotVideoFrames(shot2Static, [shot2Static])
check('★ 镜2 (缓慢推镜/无人物/无动作) = 静镜 ⇒ 只给首帧 (现象① 的实机镜)',
  dShot2.referenceMode === 'single' && dShot2.staticShot === true, dShot2)

const dMoving = decideShotVideoFrames(movingShot, [movingShot])
check('非静镜 ⇒ 仍是首尾帧驱动 (first_last)', dMoving.referenceMode === 'first_last', dMoving)
check('非静镜 ⇒ 首帧/尾帧参数照旧', dMoving.firstFrameUrl === 'f3.jpg' && dMoving.lastFrameUrl === 'l3.jpg', dMoving)

// 前后端对同一镜的判定要对拍 (同口径 ⇒ 同 referenceMode)
const beDecision = decideShotVideoFrames(staticShot, [staticShot])
const feDecision = decideStaticShotFE(staticShot)
check('前后端对拍: 同一镜的静镜结论一致', (beDecision.staticShot === true) === (feDecision.isStatic === true))

const videoGen = read('frontend/app/composables/useVideoGeneration.ts')
check('前端单镜视频路径: 引入了静镜判据', videoGen.includes("from '~/utils/static-shot-policy'"))
check('前端单镜视频路径: 用了 decideStaticShot', videoGen.includes('decideStaticShot({'))
check('前端单镜视频路径: 静镜 ⇒ 只给首帧 (reference_mode: single)',
  videoGen.includes('staticDecision?.isStatic && first') && videoGen.includes("reference_mode: 'single', image_url: first"))
check('前端单镜视频路径: 非静镜 ⇒ 仍是 first_last',
  videoGen.includes("!staticDecision?.isStatic") && videoGen.includes("reference_mode: 'first_last'"))
check('前端单镜视频路径: 过渡镜不走静镜分支 (尾帧=后一镜首帧, 接缝连续性优先)',
  videoGen.includes('isTransition ? null : decideStaticShot('))

const scheduler = read('backend/src/services/batch-video-scheduler.ts')
check('定时/批量路径: 把静镜判据要用的字段喂给 decideShotVideoFrames',
  scheduler.includes('decideShotVideoFrames(sbWithChars')
  && scheduler.includes('characterIds: shotCharacterIds'))
check('定时/批量路径: 出镜角色取 storyboard_characters 关联表',
  scheduler.includes('schema.storyboardCharacters.characterId'))
check('定时/批量路径: 静镜有可查日志', scheduler.includes('static-shot-single-mode'))

// ─────────────────────────────────────────────────────────────────────────────
group('C AC3 尾帧提示 = 本镜 result + 运镜终点 + 与首帧的可见差异')

const comp = buildTailFrameCompositionBE({
  movement: '缓慢推镜', result: EP41.shot2.result, action: EP41.shot2.action, description: EP41.shot2.description,
})
check('尾帧提示带上了本镜 result', comp.hasResult === true && comp.hint.includes(EP41.shot2.result), comp.hint)
check('尾帧提示带上了运镜终点', comp.hasEndpoint === true && comp.hint.includes('运镜终点'), comp.hint)

// ★ msg-20261214-001 (AC4): movement=null / 空串 / 未登记运镜 ⇒ 尾帧提示不含固定类措辞; 只有固定类才写固定终点
const unknownMovementCases = [null, '', '摇']
const unknownHints = unknownMovementCases.map(mv => buildTailFrameCompositionBE({ movement: mv as any, result: 'x' }))
check('尾帧提示: movement 为 null / 空串 / 未登记运镜 ⇒ 不含固定类措辞 + missing 记 movement',
  unknownHints.every(c => !c.hint.includes('固定不动') && !c.hint.includes('固定机位')
    && c.hint.includes(UNKNOWN_FALLBACK_BE) && c.missing.includes('movement') && c.hasEndpoint === false),
  unknownHints.map(c => c.hint))
const compFixedMovement = buildTailFrameCompositionBE({ movement: '固定', result: 'x', action: '', description: '' })
check('尾帧提示: movement=固定 ⇒ 含固定机位终点',
  compFixedMovement.hint.includes(ENDPOINT_BE.static) && compFixedMovement.hasEndpoint === true
  && !compFixedMovement.missing.includes('movement'),
  compFixedMovement.hint)
check('尾帧提示带上了与首帧的差异句', comp.hint.includes(DIFF_SENTENCE_BE), comp.hint)
check('差异句是逐字固定文案 (可机械判定)', DIFF_SENTENCE_BE.includes('构图必须与首帧有可见差异'), DIFF_SENTENCE_BE)
check('镜2 的运镜族 = push', comp.cameraFamily === 'push', comp.cameraFamily)
check('push 的终点文案讲清了『镜头走到哪儿了』', ENDPOINT_BE.push.includes('停住'), ENDPOINT_BE.push)

const compFixed = buildTailFrameCompositionBE({ movement: '固定', result: '空屋', action: '', description: '' })
check('固定机位的终点文案 = 镜头不动', compFixed.endpoint.includes('镜头固定不动'), compFixed.endpoint)
const compNoMovement = buildTailFrameCompositionBE({ movement: undefined, result: 'x', action: '', description: '' })
// ★ msg-20261214-001 (AC1/AC3): movement 判不了 ⇒ 不写运镜终点、也不谎称『固定机位』——
//   改写中性句 (CAMERA_UNKNOWN_FALLBACK_ZH) + missing 记 movement; 判定与静镜判据同源。
check('运镜缺了 ⇒ 不写固定类终点（改写中性句『本镜未指定运镜』）+ missing 记 movement',
  !compNoMovement.hint.includes('固定不动') && !compNoMovement.hint.includes('固定机位')
  && compNoMovement.hint.includes(UNKNOWN_FALLBACK_BE)
  && compNoMovement.missing.includes('movement') && compNoMovement.hasEndpoint === false,
  compNoMovement)

const famCases: Array<[string, string]> = [
  ['固定', 'static'], ['静止', 'static'], ['定机', 'static'],
  ['推', 'push'], ['推镜', 'push'], ['缓慢推镜', 'push'], ['推进', 'push'],
  ['拉', 'pull'], ['拉镜', 'pull'], ['后拉', 'pull'],
  ['左摇', 'pan_left'], ['右移', 'pan_right'], ['上摇', 'tilt_up'], ['下摇', 'tilt_down'],
  ['手持', 'handheld'], ['跟', 'tracking'], ['跟拍', 'tracking'], ['跟随', 'tracking'],
]
let famOk = true
for (const [zh, fam] of famCases) {
  if (resolveCameraFamilyBE(zh) !== fam || resolveCameraFamilyFE(zh) !== fam) { famOk = false }
}
check('运镜 → 族 的映射 (前后端一致, 含速度前缀)', famOk)

const imgGen = read('frontend/app/composables/useImageGeneration.ts')
check('前端尾帧提示: 用 buildTailFrameComposition 组 frameHint',
  imgGen.includes('buildTailFrameComposition({') && imgGen.includes("frameType === 'first_frame'"))
check('前端尾帧提示: 引入了尾帧组装纯函数', imgGen.includes("from '~/utils/static-shot-policy'"))
check('AC3: 尾帧仍保留本镜首帧作参考图 (连续性优先)',
  imgGen.includes('buildShotReferenceAssets(sb, frameType === \'first_frame\', undefined, true)')
  && imgGen.includes('last_frame 引用 first_frame 仍合法'))

// ─────────────────────────────────────────────────────────────────────────────
group('D AC4 差异要求可机械判定 (差异句恒在; 缺东西不静默)')

const compNoResult = buildTailFrameCompositionBE({ movement: '固定', result: '', action: '', description: '' })
check('缺 result ⇒ missing 里点名 (不静默)', compNoResult.missing.includes('result'), compNoResult.missing)
check('缺 result ⇒ 也有兜底的结束状态句', compNoResult.hint.includes('结束状态'), compNoResult.hint)
check('差异句恒存在 (兜底)', compNoResult.hasDifferenceSentence === true && compNoResult.hint.includes(DIFF_SENTENCE_BE))
check('前后端尾帧组装结果一致', JSON.stringify(buildTailFrameCompositionFE({
  movement: '固定', result: '', action: '', description: '',
})) === JSON.stringify(compNoResult))
check('前端: 缺东西时必须告警 (可查)', imgGen.includes('console.warn(') && imgGen.includes('tailComposition.missing'))

const motionProbe = detectMotionSignalsBE([EP41.shot21.description])
check('动作线索检测: 镜21 的描述能看出画面在变', motionProbe.length > 0, motionProbe)
// ★ qa-20261214-002: 英文动作线索的【回显】必须是完整命中词 (match 带 g ⇒ 元素本身就是命中词;
//   按 match 对象取 m[0] 会只剩首字母 'reaches' → 'r') —— ★ 守卫并入本条, 不新增计数
//   (本单 AC 要求 009 断言仍 64 通过 / 0 失败; 若要独立成一条 ⇒ 计数变 65, 需 QA 点头)
const enMotionProbe = ['the wet brush tip reaches the brow area']
const enHitBE = detectMotionSignalsBE(enMotionProbe)
const enHitFE = detectMotionSignalsFE(enMotionProbe)
check('动作线索检测: 前后端一致 + 英文回显完整词 (reaches 不是 r)',
  JSON.stringify(detectMotionSignalsFE([EP41.shot21.description])) === JSON.stringify(motionProbe)
  && enHitBE.includes('reaches') && !enHitBE.includes('r')
  && JSON.stringify(enHitFE) === JSON.stringify(enHitBE),
  { motionProbe, enHitBE, enHitFE })
check('动作线索检测: 真空镜不误报 (镜7)',
  detectMotionSignalsBE([EP41.shot7.description, EP41.shot7.result]).length === 0,
  detectMotionSignalsBE([EP41.shot7.description, EP41.shot7.result]))

// ─────────────────────────────────────────────────────────────────────────────
group('E AC5 边界 (零扣费 / 零 schema / 不动生图模型与参数)')

const beSrc = read('backend/src/utils/static-shot-policy.ts')
const feSrc = read('frontend/app/utils/static-shot-policy.ts')
check('新模块零 import (纯函数 ⇒ 可离线断言)', !/^\s*import\s/m.test(beSrc) && !/^\s*import\s/m.test(feSrc))
check('新模块不碰生图模型/尺寸/参数', !/(model|steps|cfg|width|height|resolution|size)\s*[:=]/i.test(beSrc))
check('新模块不碰 DB / schema', !/drizzle|schema\.|sqlite/i.test(beSrc))
check('新模块只读现成字段 (movement/dialogue/result/action/description/characterIds)',
  ['movement', 'dialogue', 'result', 'action', 'description', 'characterIds'].every(k => beSrc.includes(k)))
check('不改生图请求体 (useImageGeneration 只改了尾帧提示段)',
  imgGen.includes('frame_type: frameType') && imgGen.includes('reference_images:'))
check('不新增 DB 字段 (schema.ts 未被本单触碰)',
  !read('backend/src/db/schema.ts').includes('staticShot') && !read('backend/src/db/schema.ts').includes('static_shot'))

// ─────────────────────────────────────────────────────────────────────────────
group('F 零回归 (过渡镜尾帧桥接行为逐字不变)')

const transitionShots = [
  { id: 2, storyboardNumber: 2, isTransition: true, firstFrameImage: 'f2.jpg' },
  { id: 3, storyboardNumber: 3, firstFrameImage: 'f3.jpg' },
]
const dBridge = decideShotVideoFrames(transitionShots[0], transitionShots)
check('过渡镜桥接上 ⇒ 仍是双图模式 (first_last)', dBridge.referenceMode === 'first_last' && dBridge.lastFrameUrl === 'f3.jpg', dBridge)
const noTail = [
  { id: 2, storyboardNumber: 2, isTransition: true, firstFrameImage: 'f2.jpg' },
  { id: 3, storyboardNumber: 3 },
]
const dNoTail = decideShotVideoFrames(noTail[0], noTail)
check('过渡镜桥接不上 ⇒ 保持单图 + 说明', dNoTail.referenceMode === 'single' && !!dNoTail.bridgeNote, dNoTail)
const plain = { id: 9, storyboardNumber: 9, firstFrameImage: 'f9.jpg', lastFrameImage: 'l9.jpg' }
const dPlain = decideShotVideoFrames(plain, [plain])
check('字段没给的普通镜 ⇒ 行为与改动前逐字一致 (first_last)',
  dPlain.referenceMode === 'first_last' && dPlain.lastFrameUrl === 'l9.jpg', dPlain)

console.log(`\n断言组 (msg-20261213-009 静镜判据 + 尾帧构图): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
