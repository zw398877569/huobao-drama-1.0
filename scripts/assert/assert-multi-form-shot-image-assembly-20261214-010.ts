/**
 * ★ msg-20261214-010 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-multi-form-shot-image-assembly-20261214-010.ts
 *   ★ 纯函数 + 真实产出 fixture: 不连数据库 / 不发请求 / 不生图·生视频。零扣费。
 *
 * 覆盖:
 *   A 一镜两形态 + 非实体形态（真实 ep42 镜30）⇒ 只拼【实体出镜】那一套 traits
 *   B 同绑定的另一镜（真实 ep42 镜28）⇒ 同样只留一套（兜底分支）
 *   C 判不准 ⇒ 兜底只给一套 + 每次丢弃都带 reason（AC7 不许静默丢弃）
 *   D 单形态镜零回归
 *   E 前后端两份实现【同语义】（007 的两份副本约定 ⇒ 断言逐条比对, 防漂移）
 *   F 边界（只改首/尾帧 image_prompt 组装与参考图选取 / 不动 schema·时长·扣费·生图参数）
 *
 * ★ fixture 全部取 ep42 重拆后的【真实产出】（30 镜 id 1447~1476）+ 角色档案原文。
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  selectPhysicalForms,
  decideTraitPlan,
  detectConflictingTraitSets,
  rebuildFromAppearance,
  baseEntityName,
  isFormMentionedInText,
} from '../../backend/src/utils/shot-physical-forms.ts'
import { selectPhysicalForms as selectPhysicalFormsFrontend } from '../../frontend/app/utils/shot-physical-forms.ts'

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
// ★ 真实 fixture（只读 API 取的原文）
// ─────────────────────────────────────────────────────────────────────────────
const APPEARANCE_97 = 'gender: 女 | age: 约30岁 | face: 翠色鬼脸，满口锯齿 | hair: 长发，湿贴 | body: 青布浸水般肤色，指节青 | outfit: 古旧深色宽袖长袍 / 古旧深色宽袖长袍 | 赤足或旧布鞋'
const APPEARANCE_100 = 'gender: 女 | age: 约30岁 | face: 美人面，眉眼精致，眼尾上挑 | hair: 黑发，可别到耳后 | body: 肤色肉色，指节转白 | outfit: 人皮壳罩身，内着深色衣 / 绘成五官的完整人皮 | 古旧深色宽袖长袍'

const FORMS = [
  { id: 97, name: '画皮女', appearance: APPEARANCE_97 },
  { id: 100, name: '画皮女·人皮美人形态', appearance: APPEARANCE_100 },
]

/** 镜30 (id=1476) 的真实 description —— 鬼形态只以"翠色鬼脸"出现, 没被点名 */
const DESC_1476 = '旧屋纸窗从内侧被推开，人皮美人站在窗后，指尖转动彩笔，笔尖朝向巷外。窗户合拢前，窗纸上掠过翠色鬼脸与一口锯齿，她以美人的声音向窗外招呼。'
/** 镜28 (id=1474) 的真实 description —— 点名了"画皮女", 但落在人形态那句上 */
const DESC_1474 = '铜镜映出画皮女的人皮美人形态，精致眉眼、鲜红嘴唇和上挑眼尾清晰可见。她从垂眸状态缓缓睁眼，瞳仁中缺少活人神采，屋内油灯随即全部亮起。'

/** 镜30 的真实 image_prompt 开头（= LLM 产出的两套并列 traits） */
const REAL_TRAITS = [
  { category: 'age', value: '约30岁' },
  { category: 'face', value: '翠色鬼脸，满口锯齿' },
  { category: 'hair', value: '长发，湿贴' },
  { category: 'body', value: '青布浸水般肤色，指节青' },
  { category: 'outfit', value: '古旧深色宽袖长袍，赤足或旧布鞋' },
  { category: 'age', value: '约30岁' },
  { category: 'face', value: '美人面，眉眼精致，眼尾上挑' },
  { category: 'hair', value: '黑发，可别到耳后' },
  { category: 'body', value: '肤色肉色，指节转白' },
  { category: 'outfit', value: '绘成五毒的完整人皮壳罩身，内着古旧深色宽袖长袍' },
]

// ─────────────────────────────────────────────────────────────────────────────
group('A 一镜两形态 + 非实体形态（真实 ep42 镜30）⇒ 只拼实体出镜那一套')

const sel1476 = selectPhysicalForms({
  characters: FORMS, description: DESC_1476, action: '', shotType: '中景',
})
check('镜30 只留一个形态（宁可少给, 不得双给）', sel1476.keptIds.length === 1, { sel: sel1476 })
check('镜30 留的是实体出镜的人形态（id=100）', sel1476.keptIds[0] === 100, { sel: sel1476 })
check('镜30 丢掉的是没被点名的鬼形态（id=97）',
  sel1476.dropped.length === 1 && sel1476.dropped[0].id === 97, { dropped: sel1476.dropped })
check('★ 每次丢弃都带判定原因（AC7 不许静默丢弃）',
  sel1476.dropped.every(d => !!d.reason && !!d.detail), { dropped: sel1476.dropped })

const plan1476 = decideTraitPlan({ characters: FORMS, traits: REAL_TRAITS, selection: sel1476 })
const keptValues1476 = plan1476.rebuiltTraits
  ? plan1476.rebuiltTraits.map(t => t.value)
  : plan1476.keepIndexes.map(i => REAL_TRAITS[i].value)
check('★ 镜30 的 traits 里不再有鬼形态那套（翠色鬼脸/长发湿贴/青肤）',
  !keptValues1476.some(v => /翠色鬼脸|长发，湿贴|青布浸水般肤色/.test(v)), { keptValues1476 })
check('★ 镜30 的 traits 里只剩人形态那套（美人面等）',
  keptValues1476.some(v => /美人面，眉眼精致，眼尾上挑/.test(v)), { keptValues1476 })
check('★ 同一维度不出现两套互斥取值（face 只剩一个值）',
  !detectConflictingTraitSets(
    plan1476.rebuiltTraits
      ? plan1476.rebuiltTraits.map((t, i) => ({ category: t.category, value: t.value }))
      : REAL_TRAITS.filter((_, i) => plan1476.keepIndexes.includes(i)),
    plan1476.rebuiltTraits ? plan1476.rebuiltTraits.map((_, i) => i) : plan1476.keepIndexes,
  ), { keptValues1476 })

group('B 同绑定的另一镜（真实 ep42 镜28）⇒ 同样只留一套（兜底分支）')

const sel1474 = selectPhysicalForms({
  characters: FORMS, description: DESC_1474, action: '', shotType: '特写',
})
check('镜28 只留一个形态', sel1474.keptIds.length === 1, { sel: sel1474 })
check('镜28 留的是 face_visible 的人形态（id=100）', sel1474.keptIds[0] === 100, { sel: sel1474 })
check('镜28 走的是兜底分支（两形态都判得出 ⇒ 判不准）', sel1474.mode === 'fallback', { mode: sel1474.mode })
check('镜28 丢掉的那套带原因', sel1474.dropped.length === 1 && !!sel1474.dropped[0].reason, { dropped: sel1474.dropped })
const plan1474 = decideTraitPlan({ characters: FORMS, traits: REAL_TRAITS, selection: sel1474 })
const keptValues1474 = plan1474.rebuiltTraits
  ? plan1474.rebuiltTraits.map(t => t.value)
  : plan1474.keepIndexes.map(i => REAL_TRAITS[i].value)
check('★ 镜28 的 traits 里也不再有鬼形态那套', !keptValues1474.some(v => /翠色鬼脸/.test(v)), { keptValues1474 })

group('C 判不准 ⇒ 兜底只给一套 + 不许静默丢弃')

const selUnknown = selectPhysicalForms({
  characters: FORMS, description: '巷子深处传来一阵脚步声，灯笼晃了晃。', action: '', shotType: '中景',
})
check('描述没点名任何形态 ⇒ 仍然只留一套', selUnknown.keptIds.length === 1, { sel: selUnknown })
check('描述没点名任何形态 ⇒ 走兜底分支', selUnknown.mode === 'fallback', { mode: selUnknown.mode })
check('★ 兜底丢弃的那套带 reason=归属不可判定',
  selUnknown.dropped.length === 1 && selUnknown.dropped[0].reason === '归属不可判定', { dropped: selUnknown.dropped })
check('★ 任何丢弃都必须有 reason（结构上不可能静默丢弃）',
  [...sel1476.dropped, ...sel1474.dropped, ...selUnknown.dropped].every(d => !!d.reason && !!d.detail))

const selSilhouette = selectPhysicalForms({
  characters: FORMS, description: '纸窗上映出画皮女的人皮美人形态轮廓，屋里空无一人。', action: '', shotType: '中景',
})
check('剪影档 ⇒ reason=非实体呈现',
  selSilhouette.dropped.some(d => d.reason === '非实体呈现'), { dropped: selSilhouette.dropped })

group('D 单形态镜零回归')

const single = selectPhysicalForms({
  characters: [{ id: 98, name: '王生', appearance: 'gender: 男 | age: 约二十岁上下 | face: 清瘦长脸' }],
  description: '王生从巷侧墙根探出清瘦身形', action: '', shotType: '中景',
})
check('单一形态 ⇒ 原样保留（kept=[98], 无丢弃）',
  single.keptIds.length === 1 && single.keptIds[0] === 98 && single.dropped.length === 0, { single })
check('单一形态 ⇒ mode=single（没走任何新逻辑）', single.mode === 'single', { mode: single.mode })
const singleTraits = [{ category: 'face', value: '清瘦长脸' }, { category: 'outfit', value: '青色书生长衫' }]
const singlePlan = decideTraitPlan({ characters: [{ id: 98, name: '王生', appearance: 'gender: 男 | age: 约二十岁上下 | face: 清瘦长脸 | outfit: 青色书生长衫' }], traits: singleTraits, selection: single })
check('单一形态 ⇒ traits 一个都不丢（零回归）',
  singlePlan.keepIndexes.length === singleTraits.length && !singlePlan.rebuiltTraits, { singlePlan })

group('E 前后端两份实现【同语义】（防漂移）')

for (const [label, desc, shotType] of [['镜30', DESC_1476, '中景'], ['镜28', DESC_1474, '特写'], ['未点名', '巷子深处传来一阵脚步声，灯笼晃了晃。', '中景']] as const) {
  const be = selectPhysicalForms({ characters: FORMS, description: desc, action: '', shotType })
  const fe = selectPhysicalFormsFrontend({
    characters: FORMS.map(f => ({ id: f.id, name: f.name })),
    description: desc, action: '', shotType,
  })
  check(`${label}: 前后端 keptIds 一致`, JSON.stringify(be.keptIds) === JSON.stringify(fe.keptIds), { be: be.keptIds, fe: fe.keptIds })
  check(`${label}: 前后端 dropped 一致（id + reason）`,
    JSON.stringify(be.dropped.map(d => [d.id, d.reason])) === JSON.stringify(fe.dropped.map(d => [d.id, d.reason])),
    { be: be.dropped.map(d => [d.id, d.reason]), fe: fe.dropped.map(d => [d.id, d.reason]) })
}
check('baseEntityName: 形态名取基准实体名', baseEntityName('画皮女·人皮美人形态') === '画皮女')
check('isFormMentionedInText: 形态标签的简称也算点名', isFormMentionedInText(DESC_1476, '画皮女·人皮美人形态'))
check('isFormMentionedInText: 没点名就是 false', !isFormMentionedInText(DESC_1476, '画皮女'))
check('rebuildFromAppearance: 能从档案文本重建一套 traits',
  rebuildFromAppearance([FORMS[1]]).some(t => t.category === 'face' && /美人面/.test(t.value)))

group('F 边界: 只改首/尾帧 image_prompt 组装与参考图选取')

const planner = read('backend/src/services/storyboard-planner-service.ts')
const frontendGen = read('frontend/app/composables/useImageGeneration.ts')
const backendMod = read('backend/src/utils/shot-physical-forms.ts')

check('planner 组装前做了形态筛选（selectPhysicalForms + decideTraitPlan）',
  planner.includes('selectPhysicalForms({') && planner.includes('decideTraitPlan({'))
check('★ 组装用的是筛选后的 permanent（permanentForImagePrompt）',
  planner.includes('imagePromptPermanent: permanentForImagePrompt'))
check('★ AC7: 丢弃有留痕（image-prompt-traits-dropped + dropped 明细）',
  planner.includes("'image-prompt-traits-dropped'") && planner.includes('dropped: physicalFormSelection.dropped'))
check('前端参考图挂载处按形态筛选（跳过被丢的形态）',
  frontendGen.includes('selectPhysicalForms({') && frontendGen.includes('droppedRefCharacterIds.has(charId)'))
check('★ 后端模块只依赖 007 的可见度档（不改 007 本身）',
  backendMod.includes("from './shot-visibility.js'")
  && !read('backend/src/utils/shot-visibility.ts').includes('msg-20261214-010'))
check('★ 007 口径未扩（可见度档只看中文 description + action, 英文 detailed_description 不参与）',
  backendMod.includes('只依据中文 description + action')
  && read('frontend/app/utils/shot-physical-forms.ts').includes('只依据中文 description + action'))
check('DB schema 未被本单触碰', !read('backend/src/db/schema.ts').includes('shot-physical-forms'))
check('不动生图模型参数与扣费入口',
  !/nano-banana|generateImage|charge|credit|billing/i.test(backendMod))
check('不动时长口径与静镜判据',
  !/roundUpToSegment|shot-duration-rules/i.test(backendMod)
  && !read('backend/src/utils/static-shot-policy.ts').includes('msg-20261214-010'))
check('不动 video_prompt 文本生成（009 的范围）',
  !read('backend/src/prompt-templates/minimax-h3.ts').includes('msg-20261214-010')
  && !read('backend/src/prompt-templates/general.ts').includes('msg-20261214-010'))

console.log(`\n断言组 (msg-20261214-010 一镜多形态的生图组装: 实体出镜 vs 非实体呈现): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
