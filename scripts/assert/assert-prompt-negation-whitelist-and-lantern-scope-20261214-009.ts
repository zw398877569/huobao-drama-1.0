/**
 * ★ msg-20261214-009 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-prompt-negation-whitelist-and-lantern-scope-20261214-009.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图·生视频。零扣费。
 *
 * 覆盖:
 *   A AC1 否定人物行为/反应 ⇒ 判定命中; 改正向写法 ⇒ 零命中
 *   B AC2 否定物理现象 ⇒ 判定命中; 改正向写法 ⇒ 零命中
 *   C AC3 白名单两类（①运镜稳定性 ②画外声角色声明）⇒ 零命中
 *   D AC4 画外声角色的灯 ⇒ 命中; 无角色归属的灯 / 画外声 ⇒ 零命中
 *   E AC5 判定粒度（子句级: 白名单子句不掩盖同句里的白名单外子句）
 *   F AC6 边界（规则注入到位 / 未碰生图·绑定·时长·schema·扣费）
 *
 * ★ fixture 全部取自 ep42 重拆后【真实产出】的句子（30 镜 id 1447~1476）——
 *   不喂"理想写法", 只喂真实坏例 + 对应的改正向写法。
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  scanDisallowedNegations,
  scanVoiceOnlyLampAttribution,
  isWhitelistedNegation,
  splitClauses,
  WHITELIST_CAMERA_NEGATION,
  WHITELIST_VOICE_ONLY_NEGATION,
} from '../../backend/src/utils/prompt-negation-policy.ts'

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
// ★ ep42 真实产出（30 镜 id 1447~1476）—— 白名单外的否定句
// ─────────────────────────────────────────────────────────────────────────────
const REAL_PERSON_NEGATIONS: Array<{ id: number; text: string }> = [
  { id: 1457, text: 'Subject 1 does not react: her bowed head, shoulders, and seated outline remain unchanged while the call continues.' },
  { id: 1456, text: 'His words finish without him stepping away;' },
  { id: 1449, text: '旧布鞋踩过潮湿石面却不扬灰，长发与布袋随步子轻微晃动。' },
]

const REAL_PHYSICAL_NEGATIONS: Array<{ id: number; text: string }> = [
  { id: 1449, text: "Her old shoes contact the pavement without raising dust, while her long wet hair and the bag's fabric shift subtly with each step." },
  { id: 1450, text: 'her old cloth shoes meet the slick pavement without raising visible dust.' },
  { id: 1452, text: 'The shoe carries no visible soil or damp grit.' },
  { id: 1452, text: 'It presses down with almost no disturbance, then lifts and advances so that the second shoe repeats the motion farther across the stone.' },
  { id: 1452, text: 'The loose dust stays smooth and level, the neighboring stone seams retain their original contours, and the shoes pass through without leaving depressions or tracks.' },
]

/** ★ 白名单内（PM 拍定: 只有运镜稳定性 + 画外声角色声明两类可保留） */
const WHITELIST_OK: Array<{ id: number; text: string }> = [
  { id: 1452, text: 'The camera does not pan or reframe;' },
  { id: 1457, text: 'The camera never cuts or shifts, allowing the motionless shadow and the distant human routine to coexist in the same sustained composition.' },
  { id: 1473, text: 'The camera remains still throughout, documenting each stage of the physical change without interrupting the action.' },
  { id: 1475, text: 'Subject 3 is a voice-only subject with no physical presence in this shot, heard over a fixed off-screen source, matching the provided audio reference.' },
]

/** ★ 改正向后的写法（同一镜的正解）⇒ 判定必须零命中 */
const CORRECTED_NEGATIONS: Array<{ id: number; text: string }> = [
  { id: 1457, text: 'Subject 1 holds the bowed posture; her bowed head, shoulders, and seated outline keep the same shape while the call continues.' },
  { id: 1456, text: 'His words finish, and he stays where he stands.' },
  { id: 1449, text: "Her old shoes contact the pavement, the surface dust staying smooth as her long wet hair and the bag's fabric shift subtly with each step." },
  { id: 1450, text: 'her old cloth shoes meet the slick pavement, the dust lying undisturbed.' },
  { id: 1452, text: 'The shoe stays clean, its surface free of soil and damp grit.' },
  { id: 1452, text: 'It presses down gently, then lifts and advances so that the second shoe repeats the motion farther across the stone.' },
  { id: 1452, text: 'The loose dust stays smooth and level, the neighboring stone seams keep their edges crisp and clean, and the shoes pass over the stone, the layer of dust unbroken.' },
  { id: 1449, text: '旧布鞋踩过潮湿石面，石面浮灰依旧平滑，长发与布袋随步子轻微晃动。' },
]

/** ★ 画外声角色的灯（真实产出）⇒ 必须命中 */
const REAL_LAMPS: Array<{ id: number; text: string }> = [
  { id: 1449, text: '更灯从远处摇来' },
  { id: 1449, text: '更灯光带从她身上掠过。' },
  { id: 1450, text: '远处摇晃更灯不时以昏黄光带扫过湿石板。' },
  { id: 1455, text: '远处更灯轻摇，在潮湿路面投下小片暖光。' },
  { id: 1450, text: "the watchman's lantern swings at the far end of the lane" },
]

/** ★ 改正向（灯无角色归属 / 角色只有声音）⇒ 必须零命中 */
const CORRECTED_LAMPS: Array<{ id: number; text: string }> = [
  { id: 1449, text: '巷口一盏旧灯带来局部暖黄反光。' },
  { id: 1450, text: '远处的旧灯在潮湿路面投下小片暖光。' },
  { id: 1450, text: '更夫的梆子声自画外传来。' },
  { id: 1450, text: 'the clapper sound of the watchman carries from off-screen' },
  { id: 1449, text: 'an old lamp at the alley mouth warms the wet stone' },
]

// ─────────────────────────────────────────────────────────────────────────────
group('A AC1 否定人物行为/反应 ⇒ 判定命中')

for (const c of REAL_PERSON_NEGATIONS) {
  const hits = scanDisallowedNegations(c.text)
  check(`[${c.id}] 命中白名单外否定: ${c.text.slice(0, 48)}…`, hits.length >= 1, { hits })
}
check('中文源里的否定（不扬灰）同样命中（中文是源, 英文是译文）',
  scanDisallowedNegations('旧布鞋踩过潮湿石面却不扬灰。').length >= 1)

group('B AC2 否定物理现象 ⇒ 判定命中')

for (const c of REAL_PHYSICAL_NEGATIONS) {
  const hits = scanDisallowedNegations(c.text)
  check(`[${c.id}] 命中白名单外否定: ${c.text.slice(0, 48)}…`, hits.length >= 1, { hits })
}

group('B2 改正向写法 ⇒ 零命中（判定口径: 白名单外否定句数 = 0）')

for (const c of CORRECTED_NEGATIONS) {
  const hits = scanDisallowedNegations(c.text)
  check(`[${c.id}] 改正向后零命中: ${c.text.slice(0, 48)}…`, hits.length === 0, { hits })
}
const allCorrected = CORRECTED_NEGATIONS.map(c => c.text).join('\n')
check('整组改正向写法合起来 ⇒ 白名单外否定句数 = 0', scanDisallowedNegations(allCorrected).length === 0)

group('C AC3 白名单两类（运镜稳定性 / 画外声角色声明）⇒ 零命中')

for (const c of WHITELIST_OK) {
  const hits = scanDisallowedNegations(c.text)
  check(`[${c.id}] 白名单内零命中: ${c.text.slice(0, 48)}…`, hits.length === 0, { hits })
}
check('白名单①覆盖 camera does not pan', isWhitelistedNegation('The camera does not pan or reframe'))
check('白名单①覆盖 camera never cuts', isWhitelistedNegation('The camera never cuts or shifts'))
check('白名单①覆盖 camera remains still', isWhitelistedNegation('The camera remains still throughout'))
check('白名单②覆盖 voice-only subject … no physical presence',
  isWhitelistedNegation('Subject 3 is a voice-only subject with no physical presence in this shot'))
check('白名单外的东西不会被误当成白名单（does not react 不豁免）',
  !isWhitelistedNegation('Subject 1 does not react: her bowed head stays lowered'))
check('白名单两类的词表非空', WHITELIST_CAMERA_NEGATION.length > 0 && WHITELIST_VOICE_ONLY_NEGATION.length > 0)

group('D AC4 画外声角色的灯 ⇒ 命中; 无角色归属 ⇒ 零命中')

for (const c of REAL_LAMPS) {
  const hits = scanVoiceOnlyLampAttribution(c.text)
  check(`[${c.id}] 命中画外声角色的灯: ${c.text.slice(0, 40)}…`, hits.length >= 1, { hits })
}
for (const c of CORRECTED_LAMPS) {
  const hits = scanVoiceOnlyLampAttribution(c.text)
  check(`[${c.id}] 改正向后零命中: ${c.text.slice(0, 40)}…`, hits.length === 0, { hits })
}
check('灯具可作场景光源（无角色归属）不判红',
  scanVoiceOnlyLampAttribution('an old lamp at the alley mouth warms the wet stone').length === 0)
check('画外声角色的声音仍可写（不因出现角色名就判红）',
  scanVoiceOnlyLampAttribution('更夫的梆子声自画外传来。').length === 0)

group('E AC5 判定粒度（子句级: 白名单子句不掩盖同句的白名单外子句）')

const mixed = 'The camera remains still, and her shoes touch the ground without raising dust.'
const mixedHits = scanDisallowedNegations(mixed)
check('白名单子句 + 白名单外子句同现 ⇒ 仍然命中白名单外那半句', mixedHits.length === 1, { mixedHits })
check('命中的是不含运镜白名单的那半句', mixedHits[0]?.clause.includes('without raising dust') === true, { mixedHits })
check('切分是子句级（逗号也切）', splitClauses(mixed).length >= 2, { clauses: splitClauses(mixed) })

group('R1~R3 漏检补齐（QA 遗留观察项② · PM 2026-12-15 追加返工）')

// ── R1: 英文 never + 人物行为动词 ──
check('R1 命中: "She never looks back."（本剧镜4 的真实病句）',
  scanDisallowedNegations('She never looks back.').length >= 1,
  { hits: scanDisallowedNegations('She never looks back.') })
check('R1 不误伤: never + 非人物动词（The dust never settles…）',
  scanDisallowedNegations('The dust never settles on the stones.').length === 0)
check('R1 不误伤: 运镜稳定性类仍在白名单（The camera never cuts or shifts…）',
  scanDisallowedNegations('The camera never cuts or shifts, allowing the motionless shadow to stay.').length === 0)

// ── R2: 英文 keep ... original outline 一类"保持原样"变体 ──
check('R2 命中: "the neighboring stone seams keep their original outline"',
  scanDisallowedNegations('the neighboring stone seams keep their original outline').length >= 1,
  { hits: scanDisallowedNegations('the neighboring stone seams keep their original outline') })
check('R2 命中: "the shoe keeps its original contours"',
  scanDisallowedNegations('the shoe keeps its original contours').length >= 1)
check('R2 不误伤: 运镜的 "holds its fixed position"（没有 original）',
  scanDisallowedNegations('The camera holds its fixed position throughout.').length === 0)

// ── R3: 灯具归属 watchman + light（无 lantern）──
check('R3 命中: "the watchman\'s light sweeps across the wet flagstones"',
  scanVoiceOnlyLampAttribution("the watchman's light sweeps across the wet flagstones").length >= 1,
  { hits: scanVoiceOnlyLampAttribution("the watchman's light sweeps across the wet flagstones") })
check('R3 命中: "the watchman\'s lamp swings at the far end of the lane"',
  scanVoiceOnlyLampAttribution("the watchman's lamp swings at the far end of the lane").length >= 1)
check('R3 不误伤: 灯与画外声角色不在同一子句（灯是场景灯, 不是角色的）',
  scanVoiceOnlyLampAttribution('the watchman speaks off-screen; a lamp glows at the alley mouth').length === 0)
check('★ 白名单未扩（仍只有运镜稳定性 + 画外声声明两类；R1/R2/R3 只进 DISALLOWED / LAMP 表）',
  WHITELIST_CAMERA_NEGATION.every(re => /camera|without|no camera/i.test(re.source))
  && WHITELIST_VOICE_ONLY_NEGATION.every(re => /voice|reaction/i.test(re.source)))

group('F AC6 边界: 规则注入到位 / 未碰生图·绑定·时长·schema·扣费')

const general = read('backend/src/prompt-templates/general.ts')
const h3 = read('backend/src/prompt-templates/minimax-h3.ts')
const agents = read('backend/src/agents/index.ts')
const policy = read('backend/src/utils/prompt-negation-policy.ts')

check('general 模板 step2 注入了否定句白名单规则（中文）', general.includes('NEGATION_RULES_ZH'))
check('H3 模板 step2 注入了否定句白名单规则（英文）', h3.includes('NEGATION_RULES_EN'))
check('拆解 agent 指令注入了否定句白名单规则（中文）', agents.includes('NEGATION_RULES_ZH'))
check('H3 落库前自检里挂了白名单外否定的告警（只 WARN 不拦落库）',
  h3.includes('negation-outside-whitelist') && h3.includes('scanDisallowedNegations(prompt)'))
check('H3 落库前自检里挂了画外声角色灯具归属的告警',
  h3.includes('voice-only-lamp-attribution') && h3.includes('scanVoiceOnlyLampAttribution(prompt)'))
check('判据是纯函数（零 import ⇒ 零 I/O / 零 DB / 零网络）', !/^\s*import\s/m.test(policy))
check('判据不碰生图链路与模型参数',
  !/generateImage|nano-banana|model:|steps:|cfg/i.test(policy))
check('判据不碰扣费入口', !/charge|credit|payment|billing/i.test(policy))
check('DB schema 未被本单触碰（不新增表/列）',
  !read('backend/src/db/schema.ts').includes('prompt-negation-policy'))
check('静镜判据模块未被本单改动（009 的范围）',
  !read('backend/src/utils/static-shot-policy.ts').includes('msg-20261214-009'))
// ★ msg-20261214-009 (AC9): 005 的正向化模块在本单里【被有意改动】—— 剧本显式构图约束不许再被删掉
//   ⇒ 守卫改成【005 的核心口径仍在】(缺席式否定的扫描词表 / 空镜整句删除 / 将来动作词表逐字未动),
//     AC9 只新增了 COMPOSITION_CONSTRAINT_REWRITES 这一块。
const positivizeSrc = read('backend/src/utils/prompt-positivize.ts')
check('005 的正向化核心口径仍在（缺席式否定词表 / 空镜整句删除 / 将来动作词表）',
  positivizeSrc.includes('export const ABSENCE_NEGATION_PATTERNS')
  && positivizeSrc.includes("label: 'No character subject appears in this shot'")
  && positivizeSrc.includes('export const FUTURE_ACTION_PATTERNS')
  && positivizeSrc.includes('export const NARRATIVE_INTENT_PATTERNS'))
//   ↓ 只看 005 的【删除规则表】那一段（COMPOSITION_CONSTRAINT_REWRITES 之前）⇒ 那两类不该还留在里面
const droppableSection = positivizeSrc.slice(
  positivizeSrc.indexOf('const DROPPABLE_CLAUSES'),
  positivizeSrc.indexOf('export const COMPOSITION_CONSTRAINT_REWRITES'),
)
check('AC9 只新增【构图约束正向化重写】这一块（005 的删除规则表里不再有那两类）',
  positivizeSrc.includes('export const COMPOSITION_CONSTRAINT_REWRITES')
  && droppableSection.length > 0
  && !droppableSection.includes("label: '空无一人'")
  && !droppableSection.includes("label: 'with no one present'")
  && !droppableSection.includes("label: '画面中没有人'"))
check('时长模型与取整口径未被本单触碰',
  !/roundUpToSegment|shot-duration-rules/i.test(policy))
check('角色绑定闸门未被本单触碰',
  !/storyboard_characters|character-guard|binding/i.test(policy))

console.log(`\n断言组 (msg-20261214-009 否定句白名单 + 画外声角色的灯): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
