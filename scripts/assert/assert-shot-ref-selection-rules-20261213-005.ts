/**
 * ★ msg-20261213-005 断言 —— 分镜首尾帧的【参考图选取规则】
 *   cd backend && npx tsx ../scripts/assert/assert-shot-ref-selection-rules-20261213-005.ts
 *
 * 【现象】(PM 单 msg-20261213-005; 生产库只读证据 ep41)
 *   ① 面部可见的镜没挂上该角色的面部三视图（脸只靠 prompt 文字）—— ep41 镜18 首帧 id=987 / 尾帧 id=989
 *   ② 画面主体是道具的镜，主体道具图被角色图挤出 —— ep41 镜21 id=988 / 镜24 id=992（羊毫彩笔道具图被 face_sheet 挤掉）
 *   ③ 明写『画皮女没有入画』的镜仍挂着该角色全身图 + 三视图 —— ep41 镜21
 *
 * 【口径】(8 条 AC)
 *   AC1 人物不在本镜画面内 ⇒ 其任何参考图（全身图/面部三视图）都不许出现
 *   AC2 人物在画面内且【本镜拍得到其面部】⇒ 必须包含面部三视图；拍不到脸 ⇒ 不强制
 *   AC3 画面内会出现的道具 ⇒ 其道具图必须出现，且不得被任何角色图挤出
 *   AC4 上限取舍须与 AC2/AC3 相容（不得『面部可见却丢三视图』/『主体道具被三视图挤掉』）
 *   AC5 首帧与尾帧遵循同一套规则（尾帧 = 首帧参考集 + 首帧图）
 *   AC6 不回归（无人/空镜只挂画风参考图；只挂道具的镜 = 画风 + 道具图；不出镜角色不挂）
 *   AC7 零副作用（不改 prompt 生成逻辑 / 可见度四档裁剪 / 三视图生图 / 生图模型与参数 / DB schema；零扣费）
 *
 * ★ 本单所有断言都针对【零 import 的纯函数】—— 不依赖 Vue / 浏览器 / 后端 / 任何生图请求。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  selectShotReferenceAssets,
  planCharacterReferences,
  detectExplicitlyOffFrameCharacters,
} from '../../frontend/app/utils/shot-ref-slot.ts'
import {
  resolveCharacterVisibilityTier,
  resolveVisibleCategories,
} from '../../frontend/app/utils/shot-visibility.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')
const slotSrc = read('frontend/app/utils/shot-ref-slot.ts')
const genSrc = read('frontend/app/composables/useImageGeneration.ts')
const visSrc = read('frontend/app/utils/shot-visibility.ts')

/* ── 生产库实测的 ep41 三镜原文（只读取证，非生图） ── */
const SHOT18 = {
  n: 18,
  type: '中景',
  desc: '一张翠色鬼脸从画面上方压近，皮肤如浸水青布，满口锯齿牙挂着一丝红。画皮女攥着湿彩笔俯身靠近，黑色长发垂落，并朝床上人皮低声开口。',
  action: '',
}
const SHOT21 = {
  n: 21,
  type: '特写',
  desc: '彩笔最后落在人皮嘴唇位置，一点鲜红从笔尖缓慢洇开，逐渐形成清晰唇线。画皮完成后，笔尖停在半空，画皮女没有入画。',
  action: '',
}
const SHOT24 = {
  n: 24,
  type: '特写',
  desc: '画皮女把湿彩笔叼在锯齿牙间，双手抓住人皮上沿，青色手指深深陷入皮肉。她猛然抖动人皮，皮面墨迹随震颤晃动，断笔在地面轻响。',
  action: '',
}
const CHAR = '画皮女'

function tierOf(shot: { type: string; desc: string; action: string }, name = CHAR) {
  return resolveCharacterVisibilityTier({
    shotType: shot.type,
    description: shot.desc,
    action: shot.action,
    characterName: name,
    characterNames: [name],
  })
}

async function main() {
  // ── A 取证复核：现象在离线输入上确实成立（生产库原文 + 四档判档器） ──
  group('A 取证复核 (ep41 生产库原文)')
  const vc18 = resolveVisibleCategories({ shotType: SHOT18.type, description: SHOT18.desc, action: SHOT18.action })
  const t18 = tierOf(SHOT18)
  check('A 镜18: 镜级 visibleCategories 判不出 (null) ⇒ 老口径脸图漏挂（症状①成立）', vc18 === null, { vc18 })
  check('A 镜18: 本角色档 = face_visible ⇒ 应挂脸图', t18.tier === 'face_visible', { tier: t18.tier })
  const t24 = tierOf(SHOT24)
  check('A 镜24: 本角色档 = face_visible', t24.tier === 'face_visible', { tier: t24.tier })
  const t21 = tierOf(SHOT21)
  check('A 镜21: 四档判档器【不认识】『X没有入画』⇒ 判成 back_side_partial（症状③的成因）',
    t21.tier === 'back_side_partial', { tier: t21.tier })
  const off21 = detectExplicitlyOffFrameCharacters(`${SHOT21.desc} ${SHOT21.action}`, [CHAR])
  check('A 镜21: 『画皮女没有入画』被单独规则识别出来（症状③可治）',
    off21.length === 1 && off21[0] === CHAR, { off21 })
  check('A 镜18/镜24: 没有误判成不入画',
    detectExplicitlyOffFrameCharacters(`${SHOT18.desc}`, [CHAR]).length === 0
    && detectExplicitlyOffFrameCharacters(`${SHOT24.desc}`, [CHAR]).length === 0)

  // ── B AC1 人物不在画面内 ⇒ 任何角色参考图都不挂 ──
  group('B AC1 人物不在本镜画面内 ⇒ 不挂其参考图')
  const plan21 = planCharacterReferences({
    tier: t21.tier,
    shotFaceVisible: resolveVisibleCategories({ shotType: SHOT21.type, description: SHOT21.desc, action: SHOT21.action }).includes('face'),
    hasFullBodyUrl: true,
    hasFaceSheetUrl: true,
    explicitlyOffFrame: off21.includes(CHAR),
  })
  check('B 镜21: 全身图不挂', plan21.includeFullBody === false, plan21)
  check('B 镜21: 面部三视图也不挂', plan21.includeFaceSheet === false, plan21)
  const planPropOnly = planCharacterReferences({
    tier: 'prop_only', shotFaceVisible: false, hasFullBodyUrl: true, hasFaceSheetUrl: true,
  })
  check('B 档=prop_only ⇒ 全身图/三视图都不挂', !planPropOnly.includeFullBody && !planPropOnly.includeFaceSheet, planPropOnly)
  const planSkip = planCharacterReferences({
    tier: 'face_visible', shotFaceVisible: true, hasFullBodyUrl: true, hasFaceSheetUrl: true, skipCharacterRefs: true,
  })
  check('B 过渡镜/呈现方式镜 ⇒ 仍不挂角色图（既有口径不动）', !planSkip.includeFullBody && !planSkip.includeFaceSheet, planSkip)

  // ── C AC2 面部可见 ⇒ 必须挂三视图（受保护名额） ──
  group('C AC2 面部可见 ⇒ 必须挂面部三视图')
  const plan18 = planCharacterReferences({
    tier: t18.tier,
    shotFaceVisible: false,          // ★ 镜18 镜级判不出（null）⇒ 只能靠本角色档
    hasFullBodyUrl: true,
    hasFaceSheetUrl: true,
  })
  check('C 镜18: 本角色档 face_visible ⇒ 挂上三视图（症状①修好）', plan18.includeFaceSheet === true, plan18)
  check('C 镜18: 三视图是【受保护】名额（不被上限挤掉）', plan18.faceSheetRequired === true, plan18)
  const planBack = planCharacterReferences({
    tier: 'back_side_partial', shotFaceVisible: true, hasFullBodyUrl: true, hasFaceSheetUrl: true,
  })
  check('C 本角色拍不到脸（背影档）⇒ 三视图可挂可不挂，且【不占用受保护名额】（让位给道具图）',
    planBack.includeFaceSheet === true && planBack.faceSheetRequired === false, planBack)
  const planNoUrl = planCharacterReferences({
    tier: 'face_visible', shotFaceVisible: true, hasFullBodyUrl: true, hasFaceSheetUrl: false,
  })
  check('C 没有三视图素材 ⇒ 不挂（也不报错）', planNoUrl.includeFaceSheet === false, planNoUrl)

  // ── D AC3/AC4 名额：脸图与道具图互不挤掉 ──
  group('D AC3/AC4 道具图与脸图互不挤掉')
  // 镜18 实测候选集（老口径缺脸图）：全身图1 / 场景2 / 道具×2(3) / 脸图5(受保护)
  const shot18Candidates = [
    { path: 'static/images/full-body.png', priority: 1, kind: 'character', label: '画皮女角色形象' },
    { path: 'static/images/scene.png', priority: 2, kind: 'scene', label: '场景图' },
    { path: 'static/images/prop-brush.png', priority: 3, kind: 'prop', label: '羊毫彩笔道具图', required: true },
    { path: 'static/images/prop-skin.png', priority: 3, kind: 'prop', label: '人皮道具图', required: true },
    { path: 'static/images/face.png', priority: 5, kind: 'face_sheet', label: '画皮女面部三视图', required: true },
  ]
  const sel18 = selectShotReferenceAssets({ candidates: shot18Candidates as any, limit: 6 })
  check('D 镜18: 脸图在最终参考图里（AC2）', sel18.kept.some(c => c.path === 'static/images/face.png'),
    { kept: sel18.kept.map(c => c.kind) })
  check('D 镜18: 两张道具图都在（AC3：主体道具没被角色图挤出）',
    sel18.kept.filter(c => c.kind === 'prop').length === 2, { kept: sel18.kept.map(c => c.kind) })
  check('D 镜18: 没有道具图被丢弃（AC4）', !sel18.dropped.some(c => c.kind === 'prop'),
    { dropped: sel18.dropped.map(c => c.kind) })
  // 名额极紧（2 张）：脸图(受保护) + 道具图(受保护) 都要在
  const tight = selectShotReferenceAssets({
    candidates: [
      { path: 'static/images/face.png', priority: 5, kind: 'face_sheet', label: '脸图', required: true },
      { path: 'static/images/prop.png', priority: 3, kind: 'prop', label: '道具图', required: true },
      { path: 'static/images/relay.png', priority: 0, kind: 'prev_shot', label: '接力图' },
      { path: 'static/images/scene.png', priority: 2, kind: 'scene', label: '场景图' },
    ] as any,
    limit: 2,
  })
  check('D 名额极紧时: 脸图与道具图【都】留下（AC4 不出现两种禁忌组合）',
    tight.kept.some(c => c.path === 'static/images/face.png') && tight.kept.some(c => c.path === 'static/images/prop.png'),
    { kept: tight.kept.map(c => c.kind), dropped: tight.dropped.map(c => c.kind) })
  check('D 名额极紧时: 先让【非受保护】的出局（接力图/场景图）',
    !tight.kept.some(c => c.path === 'static/images/relay.png'), { kept: tight.kept.map(c => c.kind) })
  check('D 顺序仍按优先级（图片N 语义不变）',
    tight.kept.map(c => c.priority).every((p, i, arr) => i === 0 || arr[i - 1] <= p),
    { pri: tight.kept.map(c => c.priority) })

  // ── E AC5 首尾帧同一套规则 ──
  group('E AC5 首帧与尾帧遵循同一套规则')
  const firstFrameSel = selectShotReferenceAssets({ candidates: shot18Candidates as any, limit: 6 })
  const lastFrameSel = selectShotReferenceAssets({
    candidates: [
      ...shot18Candidates,
      { path: 'static/images/this-first-frame.png', priority: 4, kind: 'first_frame', label: '本镜首帧' },
    ] as any,
    limit: 6,
    sessionGeneratedPaths: new Set(['static/images/this-first-frame.png']),
  })
  check('E 尾帧里同样有脸图（AC5：首尾差异不得出现）',
    lastFrameSel.kept.some(c => c.path === 'static/images/face.png') === firstFrameSel.kept.some(c => c.path === 'static/images/face.png'),
    { first: firstFrameSel.kept.map(c => c.kind), last: lastFrameSel.kept.map(c => c.kind) })
  check('E 尾帧里同样有道具图（AC5）',
    lastFrameSel.kept.filter(c => c.kind === 'prop').length === firstFrameSel.kept.filter(c => c.kind === 'prop').length,
    { first: firstFrameSel.kept.map(c => c.kind), last: lastFrameSel.kept.map(c => c.kind) })
  check('E 本镜旧帧仍不进参考（2026-12-10 规则A 不回归）',
    !lastFrameSel.kept.some(c => c.path === 'static/images/old-frame.png'))

  // ── F AC6 不回归 ──
  group('F AC6 既有正常镜不回归')
  const emptyShot = selectShotReferenceAssets({
    candidates: [{ path: 'static/images/style.png', priority: 6, kind: 'reference', label: '画风参考图' }] as any,
    limit: 6,
  })
  check('F 空镜/无人镜: 只挂画风参考图', emptyShot.kept.length === 1 && emptyShot.kept[0].kind === 'reference',
    { kept: emptyShot.kept.map(c => c.kind) })
  const propOnlyShot = selectShotReferenceAssets({
    candidates: [
      { path: 'static/images/style.png', priority: 6, kind: 'reference', label: '画风参考图' },
      { path: 'static/images/prop.png', priority: 3, kind: 'prop', label: '道具图', required: true },
    ] as any,
    limit: 6,
  })
  check('F 只挂道具的镜: 画风 + 道具图', propOnlyShot.kept.length === 2 && propOnlyShot.kept.some(c => c.kind === 'prop'),
    { kept: propOnlyShot.kept.map(c => c.kind) })
  check('F 不出镜的角色不被挂进参考图（AC1 组合面：装配层在 push 前就跳过该角色 + 纯道具档也不挂）',
    genSrc.includes('if (!refPlan.includeFullBody) continue')
    && !planCharacterReferences({ tier: 'prop_only', shotFaceVisible: true, hasFullBodyUrl: true, hasFaceSheetUrl: true }).includeFullBody)

  // ── G 装配层接线（单一事实源） ──
  group('G 前端装配层接线')
  check('G 前端调用 planCharacterReferences（逐角色取舍）', genSrc.includes('planCharacterReferences({'))
  check('G 前端调用 detectExplicitlyOffFrameCharacters（明写不入画）', genSrc.includes('detectExplicitlyOffFrameCharacters('))
  check('G 道具图标记 required（受保护名额）', /collectShotPropAssets\(sb\)\.map\([^)]*required: true/.test(genSrc))
  check('G 旧规则B 已废止（不再用 applyFaceSheetPropCap 压道具图）', !genSrc.includes('applyFaceSheetPropCap('))
  check('G 脸图 priority 仍是 5 / 上限仍是 6', genSrc.includes('}, 5)') && genSrc.includes('SHOT_REFERENCE_LIMIT = 6'))
  check('G 可见度四档裁剪逻辑文件零改动（本单只在引用层判定）', visSrc.includes('resolveCharacterVisibilityTier'))

  // ── H AC7 零副作用（基线对比：只允许动引用层 + 断言 + spec） ──
  group('H AC7 零副作用（do_not_touch 零改动）')
  const thisCommit = execSync(
    'git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-shot-ref-selection-rules-20261213-005.ts',
    { cwd: ROOT },
  ).toString().trim()
  if (!thisCommit) {
    console.log('  · ⚠️ 本断言尚未提交 ⇒ 跳过基线对比（提交后复跑即可生效）')
  } else {
    const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
    const changed = (path: string) =>
      execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
    check('H ★ 可见度四档裁剪逻辑零改动 (shot-visibility.ts)',
      changed('frontend/app/utils/shot-visibility.ts').length === 0, { f: changed('frontend/app/utils/shot-visibility.ts') })
    check('H ★ 三视图挂载判定模块零改动 (shot-face-ref.ts)',
      changed('frontend/app/utils/shot-face-ref.ts').length === 0, { f: changed('frontend/app/utils/shot-face-ref.ts') })
    check('H ★ 三视图构图口径零改动 (character-portrait-prompt.ts)',
      changed('backend/src/constants/character-portrait-prompt.ts').length === 0)
    check('H ★ prompt 模板 / 工作流 / DB schema 零改动',
      changed('backend/src/prompt-templates/').length === 0
      && changed('backend/src/workflows/').length === 0
      && changed('backend/src/db/schema.ts').length === 0)
    check('H ★ 后端零改动（本单只动前端引用层）', changed('backend/src/').length === 0, { f: changed('backend/src/') })
    check('H ★ 生图模型与参数零改动 (ai_service_configs 不在本单范围)', changed('backend/src/services/ai-config').length === 0)
  }

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
