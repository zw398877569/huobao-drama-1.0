/**
 * ★ msg-20261214-005 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-prompt-positivize-20261214-005.ts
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
  scanNarrativeIntent,
  NARRATIVE_INTENT_PATTERNS,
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
// ★ msg-20261214-009 (AC9): 白名单第③类 = 剧本显式构图约束（允许保留但须正向化）——
//   ⇒ 这两类【不再删掉】（删掉 = 约束丢失 ⇒ 生图会把被约束的元素画出来 ⇒ 实机出现过"首帧两个画皮女"）
//   ⇒ 改成【正向化后保留】。其余 005 的断言逐字未动。
const p2 = positivizeVideoText(EP42_SHOT5_DETAIL)
check('AC9: 句尾 "with no one present" 不再被删（正向化后保留 ⇒ 约束不丢）',
  p2.text.startsWith('The camera remains fixed at the base of a wall in a deep alley')
  && !p2.text.includes('no one present')
  && p2.text.includes('with only the already described elements in frame')
  && !p2.text.includes('no physical figure')
  && p2.positivized.includes('with no one present'), p2)
const p3 = positivizeVideoText('镜头固定在深巷墙根，空无一人。')
check('AC9: 中文"空无一人"不再被删（正向化后保留 ⇒ 约束不丢）',
  p3.text === '镜头固定在深巷墙根，画面中只有已描述的画面元素。'
  && p3.positivized.includes('空无一人') && !p3.removed.includes('空无一人'), p3)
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


// ─────────────────────────────────────────────────────────────────────────────
group('G PM追加证据: ep42 七个「预留空间」空镜的真实原文（拆解层有意生成的稳定模式）')

// ★ PM 追加证据（2026-12-14）: 用户已拍板『保留空镜、把叙事意图挪出画面提示词』⇒
//   这类叙事意图写进 intent_function / dramatic_function（叙事字段）, 不进 description / video_prompt;
//   空镜本身保留（不删镜、不改节奏）。★ 下面 7 条是 ep42 的真实 description 原文。
const EP42_RESERVED_SHOTS: Array<{ no: number; desc: string; expectHit: boolean }> = [
  {
    no: 5,
    desc: '空无一人的巷墙根部，浓重阴影贴着湿石板，远处更灯的冷光缓慢扫过砖缝与青苔。画面先无人物，王生尚未入画；镜头保持稳定，为其随后从墙后探出预留空间。',
    expectHit: true,
  },
  {
    no: 10,
    desc: '空无一人的巷道墙根与纸窗相对而置，窗内透出微弱暖光，墙影浓重，王生尚未入画。镜头固定，保留供其随后贴墙等候的空间。',
    expectHit: true,
  },
  {
    no: 13,
    desc: '长巷尽头的纸窗成为画面唯一亮点，窗上低垂轮廓仍在描画。镜头从较远位置缓慢推进至窗下区域，王生尚未入画，湿石板与冷暗墙面保持连续。',
    expectHit: true,
  },
  {
    no: 15,
    desc: '王生完整站在纸窗外侧，身体贴近窗框并俯身朝抠开的缝隙靠近，准备从裂口向屋内窥视。昏黄灯光从窗纸另一侧透出，镜头连续靠近缝隙，完成由巷道至旧屋视点的转换。',
    // ★ 这一镜人物本人已在画面里做物理动作（不是"为后续人物预留空间"式叙事意图）⇒ 不判红是符合预期的
    expectHit: false,
  },
  {
    no: 17,
    desc: '昏黄灯光下空无一人的旧屋上半空间，斑驳土墙、灯焰与升起的暗影占据画面。翠色鬼脸尚未入画，镜头固定向上等待，为其从上方压近预留空间。',
    expectHit: true,
  },
  {
    no: 22,
    desc: '旧屋床侧空处只有昏黄灯光、浮尘与散落断笔，画皮女尚未入画。镜头轻微横移，交代她即将站回的位置和床上的作品，为随后的退步端详作铺垫。',
    expectHit: true,
  },
  {
    no: 26,
    desc: '床前空地只有昏黄灯光与悬垂人皮的阴影，画皮女尚未入画。镜头保持中景，保留人皮落向头顶前所需的空间，地面浮尘与断笔维持原位。',
    expectHit: true,
  },
]
for (const shot of EP42_RESERVED_SHOTS) {
  const hits = [...scanAbsenceNegations(shot.desc), ...scanNarrativeIntent(shot.desc)]
  check(`ep42 镜${shot.no}: ${shot.expectHit ? '叙事意图/缺席式表述被识别' : '本人已在画面里做物理动作 ⇒ 不判红（符合预期）'}`,
    shot.expectHit ? hits.length > 0 : hits.length === 0, { hits })
}
check('NARRATIVE_INTENT_PATTERNS 非空（叙事意图有独立模式族）', NARRATIVE_INTENT_PATTERNS.length >= 5)
check('叙事意图模式覆盖『尚未入画 / 为其…预留空间 / 保留供其…空间 / 交代…即将…的位置 / 保留…所需的空间』',
  NARRATIVE_INTENT_PATTERNS.some(r => /尚未入画/.test(r.source))
  && NARRATIVE_INTENT_PATTERNS.some(r => /预留/.test(r.source))
  && NARRATIVE_INTENT_PATTERNS.some(r => /交代/.test(r.source)))

// ★ 根指令: 两个拆解模板原本【要求】LLM 在 description 里写『人物尚未入画 / 本镜无人物 / 空无一人』⇒
//   那就是 32/32 命中与这 7 镜稳定模式的源头 ⇒ 必须改掉（用户拍板: 空镜保留, 叙事意图挪出画面提示词）。
const generalTpl = read('backend/src/prompt-templates/general.ts')
const h3Tpl = read('backend/src/prompt-templates/minimax-h3.ts')
for (const [label, src] of [['general', generalTpl], ['h3', h3Tpl]] as Array<[string, string]>) {
  check(`${label} 模板: 不再要求在 description 里写『人物尚未入画 / 本镜无人物 / 空无一人』`,
    !/并明确写"人物尚未入画 \/ 本镜无人物 \/ 空无一人"/.test(src), src.slice(0, 0))
  check(`${label} 模板: 改成『只写画面里已经存在的东西』+ 叙事意图写进 intent_function + 空镜本身保留`,
    /不要.{0,4}写"人物尚未入画/.test(src)
    && /intent_function/.test(src)
    && /空镜本身保留/.test(src))
}

console.log(`\n断言组 (msg-20261214-005 提示词正向化): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
