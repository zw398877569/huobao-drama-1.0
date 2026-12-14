/**
 * ★ msg-20261214-005 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-prompt-positivize-20260714-005.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图·生视频。零扣费。
 *
 * 覆盖:
 *   A AC1 缺席式否定：产出文本命中即失败（正例/反例各一组）
 *   B AC1/AC2 机械正向化：删得掉的否定小句被删掉；删不掉的不硬删（不产残句）
 *   C AC3 画外声角色的灯具/光源/手持道具不得入画
 *   D AC4 静态镜/空镜不得含将来动作表述
 *   E 接线：三条产出路径都正向化 + 提示词规则注入 + 校验层告警
 *   F AC6 边界：不动生图链路 / 参考图选取 / 角色绑定 / 时长口径 / DB schema；不回填存量
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  ABSENCE_NEGATION_PATTERNS,
  FUTURE_ACTION_PATTERNS,
  CAMERA_NEGATION_EXCEPTIONS,
  positivizeVideoText,
  scanAbsenceNegations,
  scanVoiceOnlyProps,
  voiceOnlyPropPatterns,
} from '../../backend/src/utils/prompt-positivize.ts'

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

// ★ ep42 生产库只读原文（镜5 的 subject_definitions / detailed_description）
const EP42_SHOT5_SUBJECT = 'No character subject appears in this shot; the opening frame defines an empty shadowed section of the old-city alley.'
const EP42_SHOT5_DETAIL = 'The camera remains fixed at the base of a wall in a deep alley, with no one present. Heavy shadows cover the wet flagstones, moss grows in the brick joints, and the faint light from an old lamp deep in the alley slowly sweeps across the wall. The frame contains only shadows, wet flagstones, and brick walls.'

// ─────────────────────────────────────────────────────────────────────────────
group('A AC1 缺席式否定：命中即失败（反例 = ep42 真实文本 + 同族）')

const negCases: Array<[string, string]> = [
  ['ep42 镜5 subject_definitions（否定式人物存在）', EP42_SHOT5_SUBJECT],
  ['ep42 镜5 detailed_description（with no one present）', EP42_SHOT5_DETAIL],
  ['"nothing enters"', 'The alley holds still; nothing enters.'],
  ['"no identifiable figure forms"', 'Behind the door, no identifiable figure forms in the light.'],
  ['"no footprint is impressed"', 'She steps across the wet stone, no footprint is impressed.'],
  ['"no object moves"', 'In the hall, no object moves.'],
  ['"No face, hand, or artist enters"', 'No face, hand, or artist enters the frame.'],
  ['中文"空无一人"', '镜头固定在深巷墙根，空无一人。'],
  ['中文"没有人出现"', '巷口没有人出现，只有风。'],
]
for (const [label, text] of negCases) {
  check(`反例命中: ${label}`, scanAbsenceNegations(text).length > 0, { text, hits: scanAbsenceNegations(text) })
}

const posCases: Array<[string, string]> = [
  ['正向画面描述', 'The frame contains only shadows, wet flagstones, and brick walls.'],
  ['中文正向画面描述', '画面里只有阴影、湿石板与砖墙。'],
  ['镜头自身的否定（AC1 例外）', 'The camera holds a fixed position, with no abrupt camera motion.'],
  ['镜头自身的否定（AC1 例外·无剪辑）', 'A continuous take; no camera cut.'],
  ['音效段的合法持续写法（不是缺席式否定）', 'An off-screen watchman\'s wooden clappers continue throughout the shot.'],
  ['普通的持续动作描述', 'She lowers her raised hand and follows him down the lane.'],
]
for (const [label, text] of posCases) {
  check(`正例不命中: ${label}`, scanAbsenceNegations(text).length === 0, { text, hits: scanAbsenceNegations(text) })
}
check('镜头否定例外清单非空（AC1 例外被显式登记）', CAMERA_NEGATION_EXCEPTIONS.length >= 4)

// ─────────────────────────────────────────────────────────────────────────────
group('B AC1/AC2 机械正向化（删得掉的删掉, 删不掉的留原样 ⇒ 不产残句）')

const p1 = positivizeVideoText(EP42_SHOT5_SUBJECT)
check('AC2: 空镜 subject_definitions 的否定整句被删（留下正向的环境描述）',
  p1.text === 'the opening frame defines an empty shadowed section of the old-city alley.', p1)
const p2 = positivizeVideoText(EP42_SHOT5_DETAIL)
check('AC1: 句尾 "with no one present" 被删（句子仍完整）',
  p2.text.startsWith('The camera remains fixed at the base of a wall in a deep alley.') && !p2.text.includes('no one present'), p2)
const p3 = positivizeVideoText('镜头固定在深巷墙根，空无一人。')
check('AC1: 中文"空无一人"被删（句号保留）', p3.text === '镜头固定在深巷墙根。', p3)
const p4 = positivizeVideoText('The frame contains only shadows, wet flagstones, and brick walls.')
check('零回归: 没有否定句的文本【一个字都不改】', p4.text === 'The frame contains only shadows, wet flagstones, and brick walls.' && p4.removed.length === 0, p4)
const p5 = positivizeVideoText('the dim yellowish light of the watchman\'s lantern sweeps across the wet flagstones')
check('★ 删不掉的【画外声角色道具入画】不硬删（避免残句）⇒ 交给提示词层修',
  p5.text.includes("watchman's lantern"), p5)

// ─────────────────────────────────────────────────────────────────────────────
group('C AC3 画外声角色的灯具/光源/手持道具不得入画')

const lantern = "the dim yellowish light of the watchman's lantern sweeps across the wet flagstones"
check('反例命中: 画外声角色的提灯入画（英文）', scanVoiceOnlyProps(lantern, ['watchman']).length > 0,
  { hits: scanVoiceOnlyProps(lantern, ['watchman']) })
check('反例命中: 画外声角色的提灯入画（中文）', scanVoiceOnlyProps('更夫的提灯昏黄光扫过湿石板。', ['更夫']).length > 0,
  { hits: scanVoiceOnlyProps('更夫的提灯昏黄光扫过湿石板。', ['更夫']) })
check('正例不命中: 画面里没有该角色的道具', scanVoiceOnlyProps('the old lamp deep in the alley sweeps across the wall.', ['watchman']).length === 0)
check('正例不命中: 声音可以画外出现（音效段合法写法不算入画）',
  scanVoiceOnlyProps("An off-screen watchman's wooden clappers echo in the alley.", ['watchman']).length === 0)
check('voiceOnlyPropPatterns 只对给定的画外声角色生效', voiceOnlyPropPatterns(['watchman']).length === 1 && voiceOnlyPropPatterns([]).length === 0)

// ─────────────────────────────────────────────────────────────────────────────
group('D AC4 静态镜/空镜不得含将来动作表述')

check('反例命中: "establishing the exact space for the woman\'s next movement"',
  scanAbsenceNegations("The alley is bare, establishing the exact space for the woman's next movement.").length > 0)
check('反例命中: "allowing the covering process to unfold"',
  scanAbsenceNegations('The hide lies still, allowing the covering process to unfold.').length > 0)
check('反例命中: 中文"为后续人物预留"', scanAbsenceNegations('空荡的巷口，为后续人物预留出入口。').length > 0)
check('正例不命中: 静态镜的正常描述', scanAbsenceNegations('The camera holds on an empty stretch of wet stone under a low lamp.').length === 0)
check('FUTURE_ACTION_PATTERNS 非空（AC4 有独立模式表）', FUTURE_ACTION_PATTERNS.length >= 3)
check('ABSENCE_NEGATION_PATTERNS 非空（AC1 有独立模式表）', ABSENCE_NEGATION_PATTERNS.length >= 5)

// ─────────────────────────────────────────────────────────────────────────────
group('E 接线：三条产出路径正向化 + 提示词规则注入 + 校验层告警')

const h3 = read('backend/src/prompt-templates/minimax-h3.ts')
const general = read('backend/src/prompt-templates/general.ts')
const agentTools = read('backend/src/agents/tools/storyboard-tools.ts')
const agentIndex = read('backend/src/agents/index.ts')

check('H3 模板: 空镜 subject_definitions 正向化（AC2）',
  h3.includes('positivizeVideoText(subjectDefinitionsRaw)') && h3.includes('EMPTY_SHOT_SUBJECT_DEFINITION_FALLBACK'))
check('H3 模板: 详细描述段（英/中）正向化（AC1/AC3/AC4）',
  h3.includes('positivizeVideoText(\n    stripNarrativeRestatement(shot.detailed_description')
  && h3.includes('shot.detailed_description_zh'))
check('H3 模板: step2 提示词注入正向化规则（主修法）',
  h3.includes('POSITIVIZE_PROMPT_RULES_EN'))
check('general 模板: 视频提示词来源段正向化（image_prompt 不动）',
  general.includes('positivizeVideoText(shot.video_prompt_permanent')
  && general.includes('positivizeVideoText(shot.description')
  && general.includes('POSITIVIZE_PROMPT_RULES_ZH'))
check('agent 落库路径: 整段提示词正向化 + 单镜重生成路径正向化',
  agentTools.includes('positivizeVideoText(`延续上一镜末帧构图.')
  && agentTools.includes('embedDialogueInline(positivizeVideoText(cleanedVideo).text'))
check('agent 指令: 注入正向化规则（主修法）', agentIndex.includes('POSITIVIZE_PROMPT_RULES_ZH'))
check('校验层: 缺席式否定 / 将来动作 / 画外声道具入画 都只告警不拦落库',
  h3.includes('scanAbsenceNegations(prompt)') && h3.includes('scanVoiceOnlyProps(prompt, voiceOnlyNames)')
  && h3.includes('[absence-negation]'))

// ─────────────────────────────────────────────────────────────────────────────
group('F AC6 边界: 不动生图链路 / 参考图选取 / 角色绑定 / 时长口径 / schema; 不回填存量')

const timeline = read('backend/src/utils/video-camera-timeline.ts')
const util = read('backend/src/utils/prompt-positivize.ts')
check('新工具是纯函数（零 I/O / 零 DB / 零网络）', !/drizzle|db\/index|fetch\(|axios/i.test(util))
check('新工具不引入取整/时长结算模块', !/roundUpToSegment|shot-duration-rules|storyboard-split-spec/.test(util))
check('未改生图链路（image prompt 的组装未被正向化）',
  !h3.includes('positivizeVideoText(shot.description') && !general.includes('positivizeVideoText(shot.image_prompt'))
check('未改参考图选取 / 角色绑定 / 绑定口径模块',
  !read('backend/src/utils/storyboard-rules.ts').includes('positivizeVideoText')
  && !read('backend/src/utils/shot-visibility.ts').includes('positivizeVideoText'))
check('未改 DB schema', !read('backend/src/db/schema.ts').includes('positivizeVideoText'))
check('★ 只在生成期正向化 ⇒ 存量分镜不会被自动改写（校验层只告警, 不写库）',
  h3.includes('issues.push') && !h3.includes('db.update(schema.storyboards)'))

console.log(`\n断言组 (msg-20261214-005 提示词正向化): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
