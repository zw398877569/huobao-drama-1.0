/**
 * ★ msg-20261214-009 (AC8) 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-prompt-back-facing-constraint-20261214-009.ts
 *   ★ 纯函数 + 真实产出 fixture + 真实 assemble 端到端: 不连数据库 / 不发请求 / 不生图·生视频。零扣费。
 *
 * 覆盖:
 *   A 可见度档（007 同源）—— 真实 ep42 镜逐镜判档
 *   B AC8 判定（逐角色可见度档 ⇒ 是否需要背面朝向约束）
 *   C 端到端：H3 / general 两个模板的 assemble 真实跑一遍（真实 ep42 产物当输入）
 *   D AC8 的机械核对式: 提示词含背面约束词 or 该角色该镜可见度档=face_visible（/ 不适用档）
 *   E 注入到位（提示词 3 处 + 两个模板的 assemble 兜底 + 落库前 WARN）
 *   F 边界（未碰生图 / 角色立绘 / 绑定闸门 / 时长 / schema / 扣费）
 *
 * ★ fixture 全部取自 ep42 重新拆解后的【真实产出】（30 镜 id 1447~1476）。
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  resolveBackFacingRequirement,
  hasBackFacingConstraint,
  hasBackFacingClause,
  ensureBackFacingConstraint,
  buildBackFacingConstraintZh,
  buildBackFacingConstraintEn,
  BACK_FACING_TIERS,
} from '../../backend/src/utils/prompt-orientation-policy.ts'
import { resolveCharacterVisibilityTier } from '../../backend/src/utils/shot-visibility.ts'
import { minimaxH3Template } from '../../backend/src/prompt-templates/minimax-h3.ts'
import { generalTemplate } from '../../backend/src/prompt-templates/general.ts'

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

// ─────────────────────────────────────────────────────────────────────────────
// ★ 真实 ep42 产出（只读 API 取的原文）
// ─────────────────────────────────────────────────────────────────────────────
interface RealShot {
  id: number
  shotType: string
  description: string
  characters: string[]
  detailedDescriptionEn?: string
  detailedDescriptionZh?: string
}

const SHOT_1449: RealShot = {
  id: 1449,
  shotType: '全景',
  description: '狭长旧城巷口敞开在冷蓝夜色中，湿石板泛着反光，更灯从远处摇来。画皮女从巷口边缘完整走入巷道，肩上搭着褡裢，深色宽袖长袍和湿贴长发在昏黄掠光中显现。',
  characters: ['画皮女'],
}

const SHOT_1450: RealShot = {
  id: 1450,
  shotType: '全景',
  description: '画皮女沿幽深巷子缓慢前行，肩上褡裢随步伐轻晃。更灯在远处摇动，暖光扫过湿石板与她的深色衣袍；更夫的声音从画外远处传来。',
  characters: ['画皮女'],
  detailedDescriptionEn: 'The shot continues in a cold blue-cyan-gray, dimly lit alley, where a distant swaying watchman’s lantern occasionally casts bands of dim yellow light across the wet flagstones. The camera steadily follows the Painted-Skin Woman from behind as she walks slowly, the satchel on her shoulder swaying gently with each step; her dark, wide-sleeved garments and wet, clinging long hair remain clearly visible. The woman moves from a patch of warm light into deeper darkness, her footsteps remaining light and even. Only her back is visible throughout.',
  detailedDescriptionZh: '镜头延续冷蓝青灰的幽深夜巷，远处摇晃更灯不时以昏黄光带扫过湿石板。摄影机从后方平稳跟随画皮女，她保持缓慢步伐，肩上的褡裢随行进轻晃，深色宽袖衣摆和湿贴长发清晰可见。女子从一片暖光走入更深的暗处，脚步始终轻而均匀。始终只见背影',
}

const SHOT_1451: RealShot = {
  id: 1451,
  shotType: '中景',
  description: '王生从巷侧墙根探出清瘦身形，青色书生长衫与束发书生髻在阴影中可见，手里攥紧折扇，盯住前方女子的背影。他随后压低身子，远远跟在女子后方。',
  characters: ['画皮女', '王生'],
}

const SHOT_1452: RealShot = {
  id: 1452,
  shotType: '特写',
  description: '特写画皮女穿着干净旧布鞋的脚步依次落在潮湿石板上，鞋底接触地面，石面浮灰保持完整。她走过之后，地面仍未出现鞋印；王生的疑问从巷中画外传来。',
  characters: ['画皮女'],
  detailedDescriptionEn: '<n>0-3s</n><location>城南巷子</location>，ECU 85mm(肖像), high angle, static, shallow f/1.8。Cold night light falls across dark, slightly wet flagstones in a fixed overhead close-up, revealing a thin veil of pale dust caught along the seams between stones. The camera opens on Subject 1’s old cloth shoes as one clean sole descends into view and settles on the dusty surface.',
  detailedDescriptionZh: '固定俯视特写呈现冷色湿石板与砖缝中的浅灰浮尘。画皮女的干净旧布鞋依次落入画面，鞋底接触地面后又抬起，衣摆下缘偶尔掠过边缘。鞋子表面不带泥土，落下时也未扰动石面薄尘，周围砖缝和纹路保持完整。',
}

const REAL_SHOTS = [SHOT_1449, SHOT_1450, SHOT_1451, SHOT_1452]

function tierOf(shot: RealShot, name: string): string {
  return resolveCharacterVisibilityTier({
    shotType: shot.shotType,
    description: shot.description,
    action: '',
    characterName: name,
    characterNames: shot.characters,
  }).tier
}

function requirementOf(shot: RealShot) {
  return resolveBackFacingRequirement({
    shotType: shot.shotType,
    description: shot.description,
    action: '',
    characterNames: shot.characters,
  })
}

// ─────────────────────────────────────────────────────────────────────────────
group('A 可见度档（007 同源, 本单不新增机制）')

check('镜1449 画皮女 = face_visible（完整走入巷道）', tierOf(SHOT_1449, '画皮女') === 'face_visible')
check('镜1450 画皮女 = face_visible（中文描述里没写"背影"）', tierOf(SHOT_1450, '画皮女') === 'face_visible')
check('镜1451 画皮女 = face_visible（"背影"在王生那一句里, 不是她的）', tierOf(SHOT_1451, '画皮女') === 'face_visible')
check('镜1451 王生 = face_visible', tierOf(SHOT_1451, '王生') === 'face_visible')
check('镜1452 画皮女 = back_side_partial（特写局部, 不露脸）', tierOf(SHOT_1452, '画皮女') === 'back_side_partial')
check('"背影句" ⇒ back_side_partial（与 007 同口径）',
  tierOf({ ...SHOT_1449, description: '画皮女背对镜头沿巷子前行，只见背影轮廓。' }, '画皮女') === 'back_side_partial')
check('"剪影句" ⇒ silhouette',
  tierOf({ ...SHOT_1449, description: '纸窗上映出画皮女的剪影轮廓。' }, '画皮女') === 'silhouette')
check('"画面无人" ⇒ prop_only（角色不在画面 ⇒ 不适用）',
  tierOf({ ...SHOT_1449, description: '旧屋屋内空无一人，窗纸透出微黄灯光。' }, '画皮女') === 'prop_only')

group('B AC8 判定（逐角色可见度档 ⇒ 要不要背面朝向约束）')

for (const shot of [SHOT_1449, SHOT_1450, SHOT_1451]) {
  const r = requirementOf(shot)
  check(`镜${shot.id} 露脸档 ⇒ 不要求背面约束`, r.required === false, r)
}
const r1452 = requirementOf(SHOT_1452)
check('镜1452 不露脸档 ⇒ 要求背面约束', r1452.required === true, r1452)
check('镜1452 命中的角色 = 画皮女', r1452.backFacingNames.join(',') === '画皮女', r1452)
check('镜1452 是局部特写（描述里没有背影句）⇒ 用只约束【脸】的弱措辞', r1452.strong === false, r1452)
const rBack = requirementOf({ ...SHOT_1449, description: '画皮女背对镜头沿巷子前行，只见背影轮廓。' })
check('真背影镜 ⇒ 强措辞（strong=true）', rBack.required === true && rBack.strong === true, rBack)
check('不露脸档只有两个（back_side_partial / silhouette）',
  BACK_FACING_TIERS.join(',') === 'back_side_partial,silhouette')

group('C 端到端（真实 assemble: H3 / general）')

function h3Input(shot: RealShot) {
  return {
    shot: {
      shot_number: 6,
      character_ids: [97],
      shot_type: shot.shotType,
      angle: 'high angle',
      movement: '固定',
      location: '城南巷子',
      time: '夜',
      duration: 8,
      action: '',
      dialogue: '',
      description: shot.description,
      result: '',
      atmosphere: '',
      intent_function: '',
      sound_effect: '',
      bgm_prompt: '',
      image_prompt_permanent: null,
      image_prompt_plot_state: '',
      video_prompt_permanent: '',
      video_prompt_plot_state: '',
      subject_definitions: 'Subject 1 is a woman in her thirties with wet, clinging long hair and a faded dark wide-sleeved robe with old cloth shoes.',
      detailed_description: shot.detailedDescriptionEn || 'Cold night light falls across wet flagstones.',
      detailed_description_zh: shot.detailedDescriptionZh || '冷色湿石板在夜色里泛着微光。',
      overall_soundscape: 'A low alley wind continues throughout the shot.',
      non_diegetic_music: 'N/A',
      overall_soundscape_zh: '巷风低低地响。',
      non_diegetic_music_zh: 'N/A',
    },
    prevShot: null,
    dialogue: '',
    characters: [{ id: 97, name: '画皮女', appearance: '', personality: '', role: '' }],
    cleanedPermanent: { imagePromptPermanent: null, plotState: '' },
    characterIds: [97],
  } as any
}

const h3Out1452 = minimaxH3Template.assemble(h3Input(SHOT_1452))
check('H3 assemble（镜1452 不露脸）⇒ video_prompt 带背面/不露正脸约束',
  hasBackFacingConstraint(h3Out1452.videoPrompt), { tail: h3Out1452.videoPrompt.slice(-160) })
check('H3 assemble（镜1452）⇒ 中文段也带约束',
  hasBackFacingConstraint(h3Out1452.videoPromptZh || ''), { zh: h3Out1452.videoPromptZh })
check('H3 assemble（镜1452）⇒ 约束落在 detailed_description 段（不是音效段）',
  /detailed_description:[\s\S]*?(不露正脸|frontal face never appears)[\s\S]*?overall_soundscape/.test(h3Out1452.videoPrompt),
  { tail: h3Out1452.videoPrompt.slice(-260) })

const h3Out1450 = minimaxH3Template.assemble(h3Input(SHOT_1450))
check('H3 assemble（镜1450 露脸档）⇒ 代码不注入背面约束（露脸镜不限构图）',
  !/全程不露正脸|frontal face never appears/.test(h3Out1450.videoPrompt), { tail: h3Out1450.videoPrompt.slice(-200) })
check('镜1450 的提示词里 LLM 自己写的背影句仍在（用户手加的那句不被覆盖）',
  /Only her back is visible throughout/.test(h3Out1450.videoPrompt), { tail: h3Out1450.videoPrompt.slice(-200) })

const generalOut1452 = generalTemplate.assemble({
  shot: {
    shot_number: 6,
    character_ids: [97],
    shot_type: SHOT_1452.shotType,
    description: SHOT_1452.description,
    action: '',
    dialogue: '',
    video_prompt_permanent: '',
    video_prompt_plot_state: '',
    image_prompt_permanent: null,
    image_prompt_plot_state: '',
  },
  prevShot: null,
  dialogue: '',
  characters: [{ id: 97, name: '画皮女', appearance: '', personality: '', role: '' }],
  cleanedPermanent: { imagePromptPermanent: null, plotState: '' },
  characterIds: [97],
} as any)
check('general assemble（镜1452 不露脸）⇒ video_prompt 带背面/不露正脸约束',
  hasBackFacingConstraint(generalOut1452.videoPrompt), { tail: generalOut1452.videoPrompt.slice(-200) })

group('D AC8 的机械核对式: 提示词含背面约束词 or 该角色该镜可见度档=face_visible（/ 不适用档）')

for (const shot of REAL_SHOTS) {
  const r = requirementOf(shot)
  const out = minimaxH3Template.assemble(h3Input(shot))
  const promptHas = hasBackFacingConstraint(out.videoPrompt)
  const allFaceVisible = r.characters.every(c => c.tier === 'face_visible' || c.tier === 'prop_only' || c.tier === 'unknown')
  check(`镜${shot.id} 判定式成立`, promptHas || allFaceVisible, { required: r.required, promptHas, tiers: r.characters })
}

group('E 注入到位（提示词 3 处 + 两个模板兜底 + 落库前 WARN）')

const general = read('backend/src/prompt-templates/general.ts')
const h3 = read('backend/src/prompt-templates/minimax-h3.ts')
const agents = read('backend/src/agents/index.ts')

check('general 模板 step2 注入了朝向规则（中文）', general.includes('ORIENTATION_RULES_ZH'))
check('H3 模板 step2 注入了朝向规则（英文）', h3.includes('ORIENTATION_RULES_EN'))
check('拆解 agent 指令注入了朝向规则（中文）', agents.includes('ORIENTATION_RULES_ZH'))
check('general 的 assemble 有背面约束兜底', general.includes('resolveBackFacingRequirement') && general.includes('buildBackFacingConstraintZh'))
check('H3 的 assemble 有背面约束兜底（英文段 + 中文段）',
  h3.includes('ensureBackFacingConstraint(timelineText') && h3.includes('ensureBackFacingConstraint(detailedDescriptionZhBase'))
check('落库前自检挂了 back-facing-constraint-missing 告警（只 WARN 不拦落库）',
  h3.includes('back-facing-constraint-missing'))

group('F 边界: 未碰生图 / 角色立绘 / 绑定闸门 / 时长 / schema / 扣费')

const policy = read('backend/src/utils/prompt-orientation-policy.ts')
check('判据模块零 import 之外的依赖（只 import 007 的可见度档）',
  (policy.match(/^import /gm) || []).length === 1 && policy.includes("from './shot-visibility.js'"))
check('判据不碰生图链路与模型参数', !/generateImage|nano-banana|model:|steps:|cfg/i.test(policy))
check('判据不碰扣费入口', !/charge|credit|payment|billing/i.test(policy))
check('DB schema 未被本单触碰', !read('backend/src/db/schema.ts').includes('prompt-orientation-policy'))
check('007 的可见度档模块未被本单改动（不新增机制）',
  !read('backend/src/utils/shot-visibility.ts').includes('msg-20261214-009'))
check('静镜判据与时长口径未被本单触碰',
  !read('backend/src/utils/static-shot-policy.ts').includes('msg-20261214-009')
  && !/roundUpToSegment|shot-duration-rules/i.test(policy))
check('角色绑定闸门未被本单触碰', !/storyboard_characters|binding|bind/i.test(policy))

console.log(`\n断言组 (msg-20261214-009 AC8 不露脸的镜自动带背面朝向约束): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
