/**
 * ★ msg-20261214-009 (AC9) 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-script-composition-constraint-20261214-009.ts
 *   ★ 纯函数 + 真实产出 fixture: 不连数据库 / 不发请求 / 不生图·生视频。零扣费。
 *
 * 覆盖:
 *   A 剧本侧: 作者显式给出的构图/出场约束句能被检出
 *   B 产出侧: 约束有没有活下来（真实 ep42 镜30 的 description = 丢了的那次 ⇒ 判据必须能判出"丢了"）
 *   C 机械正向化: 这类句【不许整条删掉】⇒ 正向化后保留（005 的两条断言随之改口径）
 *   D 注入到位（提示词 3 处 + step2 闸门）+ AC3 白名单第③类
 *   E 边界（未碰生图 / 角色立绘 / 绑定闸门 / 时长 / schema / 扣费）
 *
 * ★ fixture 取 ep42 剧本第24镜原文（PM 单给的逐字引用）+ 镜30 (id=1476) 的真实 description。
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  extractScriptCompositionConstraints,
  extractPreservedConstraints,
  hasCompositionConstraint,
  checkCompositionConstraintsPreserved,
  splitClauses,
  SCRIPT_COMPOSITION_CONSTRAINT_PATTERNS,
} from '../../backend/src/utils/script-composition-constraint.ts'
import { positivizeVideoText } from '../../backend/src/utils/prompt-positivize.ts'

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
// ★ 真实 fixture
// ─────────────────────────────────────────────────────────────────────────────
/** ep42 剧本第24镜原文（PM 单 msg-20261214-009 AC9 给的逐字引用） */
const SCRIPT_SHOT_24 = '窗从里面被推开，窗缝里漏出屋内的灯光。窗合上的一瞬，窗纸上落下一个人影，那张脸是翠色的，一口锯齿。屋里传出来的声音，还是那个美人的。★画面里没有人。'

/** ep42 镜30 (id=1476) 的真实 description（只读 API 取的原文）—— 约束丢了的那次 */
const REAL_DESC_1476 = '旧屋纸窗从内侧被推开，人皮美人站在窗后，指尖转动彩笔，笔尖朝向巷外。窗户合拢前，窗纸上掠过翠色鬼脸与一口锯齿，她以美人的声音向窗外招呼。'

/** 改正向后的写法（PM 给的正例形态） */
const FIXED_DESC_1476 = '旧屋纸窗从内侧被推开，屋里只有那个美人的声音传出。窗合拢前，窗纸上落下一个人影，那张脸是翠色的，一口锯齿。画面中只有窗纸上的人影，不出现第二个人物。'

// ─────────────────────────────────────────────────────────────────────────────
group('A 剧本侧: 作者显式给出的构图/出场约束句能被检出')

const scriptConstraints = extractScriptCompositionConstraints(SCRIPT_SHOT_24)
check('剧本第24镜的「画面里没有人」被检出（1 条）', scriptConstraints.length === 1, { scriptConstraints })
check('检出的是 no_person 类', scriptConstraints[0]?.kind === 'no_person', { scriptConstraints })
check('命中片段 = 画面里没有人', /画面里没有人/.test(scriptConstraints[0]?.text || ''), { scriptConstraints })

check('「画面中只有她一个人」⇒ only_one_person',
  extractScriptCompositionConstraints('他独自站在廊下，画面中只有她一个人。')[0]?.kind === 'only_one_person')
check('「没有别的动静」⇒ no_other_motion',
  extractScriptCompositionConstraints('巷子里静得没有别的动静。')[0]?.kind === 'no_other_motion')
check('「只出现一个人」⇒ only_one_person',
  extractScriptCompositionConstraints('屋里只出现一个人。')[0]?.kind === 'only_one_person')
check('英文 "with no one present" 也能检出',
  extractScriptCompositionConstraints('The window closes, with no one present in the room.').length === 1)
check('普通叙述不会被误判成构图约束',
  extractScriptCompositionConstraints('她推开门，巷子里湿石板泛着反光。').length === 0)
check('子句切分：中英标点都切', splitClauses('a, b。c；d').length >= 3, { clauses: splitClauses('a, b。c；d') })
check('词表非空', SCRIPT_COMPOSITION_CONSTRAINT_PATTERNS.length > 0)

group('B 产出侧: 约束有没有活下来（真实 ep42 镜30）')

const realCheck = checkCompositionConstraintsPreserved({
  script: SCRIPT_SHOT_24,
  descriptions: REAL_DESC_1476,
})
check('★ 真实镜30 的 description 里【没有】保留住这条约束（实机症状被机械判出来）',
  realCheck.keptCount === 0 && realCheck.missing.length === 1, { realCheck })
check('★ 判定式: 剧本 1 条约束 vs 产出 0 条 ⇒ 判为"丢了"', realCheck.scriptCount === 1 && realCheck.keptCount === 0, { realCheck })
check('★ 真实 description 里确实没有构图约束句', hasCompositionConstraint(REAL_DESC_1476) === false)

const fixedCheck = checkCompositionConstraintsPreserved({
  script: SCRIPT_SHOT_24,
  descriptions: FIXED_DESC_1476,
})
check('改正向的写法 ⇒ 判为"保留住了"（零缺失）',
  fixedCheck.missing.length === 0 && fixedCheck.keptCount >= 1, { fixedCheck })
check('改正向的写法里能检出构图约束句', hasCompositionConstraint(FIXED_DESC_1476) === true)
check('★ 改正向形态 = 纯正向（只写画面里有什么; ★ QA R1: 不补"不出现XX人物"这类否定句）',
  /画面中只有[^。；;]{0,14}人影/.test(FIXED_DESC_1476) && /不出现第[二两]个人?物?/.test(FIXED_DESC_1476))
check('正向形态也能被 extractPreservedConstraints 认出',
  extractPreservedConstraints(FIXED_DESC_1476).length >= 1)

group('C 机械正向化: 这类句【不许整条删掉】⇒ 正向化后保留')

const p3 = positivizeVideoText('镜头固定在深巷墙根，空无一人。')
check('★ 中文"空无一人"不再被删（约束不丢; ★ QA R1: 目标句纯正向）', p3.text.includes('空无一人') === false && p3.text.includes('画面中只有已描述的画面元素'), p3)
check('★ 中文"空无一人"记进了 positivized（不是 removed）',
  p3.positivized.includes('空无一人') && !p3.removed.includes('空无一人'), p3)
check('★ 删不掉的句子仍然完整（句号保留）', p3.text === '镜头固定在深巷墙根，画面中只有已描述的画面元素。', p3)

const p2 = positivizeVideoText('The camera remains fixed at the base of a wall in a deep alley, with no one present. Heavy shadows cover the wet flagstones.')
check('★ 英文 "with no one present" 不再被删（正向化后保留）',
  !p2.text.includes('no one present') && p2.text.includes('with only the already described elements in frame')
  && !p2.text.includes('no physical figure'), p2)
check('★ 英文的记进 positivized', p2.positivized.includes('with no one present'), p2)

const p1 = positivizeVideoText('No character subject appears in this shot; the opening frame defines an empty shadowed section of the old-city alley.')
check('零回归: 005 的空镜 subject_definitions 整句仍被删（留下正向的环境描述）',
  p1.text === 'the opening frame defines an empty shadowed section of the old-city alley.', p1)
const p4 = positivizeVideoText('The frame contains only shadows, wet flagstones, and brick walls.')
check('零回归: 没有否定句的文本【一个字都不改】',
  p4.text === 'The frame contains only shadows, wet flagstones, and brick walls.' && p4.removed.length === 0 && p4.positivized.length === 0, p4)

group('D 注入到位（提示词 3 处 + step2 闸门）+ AC3 白名单第③类')

const general = read('backend/src/prompt-templates/general.ts')
const h3 = read('backend/src/prompt-templates/minimax-h3.ts')
const agents = read('backend/src/agents/index.ts')
const planner = read('backend/src/services/storyboard-planner-service.ts')
const positivize = read('backend/src/utils/prompt-positivize.ts')
const comp = read('backend/src/utils/script-composition-constraint.ts')

check('general 模板 step2 注入了构图约束规则（中文）', general.includes('COMPOSITION_RULES_ZH'))
check('H3 模板 step2 注入了构图约束规则（英文）', h3.includes('COMPOSITION_RULES_EN'))
check('拆解 agent 指令注入了构图约束规则（中文）', agents.includes('COMPOSITION_RULES_ZH'))
// ★ msg-20261214-013 (PM 方向收紧): 纠正机制从【回喂 LLM 重跑】改成【代码层写回】（实测 3 次重跑仍全丢）
//   ⇒ 009 的【口径】不变（约束必须保留并正向化），变的是【怎么让它真的生效】。
check('step2 闸门在位（丢约束 ⇒ WARN + 【代码层写回】+ 仍有缺失则阻断）',
  planner.includes('enforceCompositionConstraints(') && planner.includes('applyEnforcedConstraints(')
  && planner.includes('step2-composition-constraint-enforced')
  && planner.includes('checkCompositionConstraintsPreserved'))
// ★ msg-20261214-013 (AC3): PM 立场 —— 『宁可拆解失败/阻断, 也不许看起来成功、实际约束全丢』⇒ 闸门改成显式阻断。
check('★ step2 闸门按 013 的口径【显式阻断】（约束写不回 ⇒ 中止拆解, 不以 DONE 静默落库）',
  planner.includes('step2-composition-constraint-missing')
  && /已中止拆解（宁可失败, 也不静默落库）/.test(planner)
  && !planner.includes("reason: 'composition-constraint-dropped'"))
check('正向化规则在【正向化器】里（不许删这类句）',
  positivize.includes('COMPOSITION_CONSTRAINT_REWRITES') && positivize.includes('positivized'))
check('★ 白名单第③类 = 剧本显式构图约束（允许保留但须正向化）已写进提示词规则',
  comp.includes('白名单第③类') && comp.includes('whitelist category 3')
  && general.includes('COMPOSITION_RULES_ZH') && h3.includes('COMPOSITION_RULES_EN'))

group('E 边界: 未碰生图 / 角色立绘 / 绑定闸门 / 时长 / schema / 扣费')

check('判据模块零 import（纯函数 ⇒ 可离线断言）', !/^\s*import\s/m.test(comp))
check('判据不碰生图链路与模型参数', !/generateImage|nano-banana|model:|steps:|cfg/i.test(comp))
check('判据不碰扣费入口', !/charge|credit|payment|billing/i.test(comp))
check('DB schema 未被本单触碰', !read('backend/src/db/schema.ts').includes('script-composition-constraint'))
check('007 的可见度档模块未被本单改动', !read('backend/src/utils/shot-visibility.ts').includes('msg-20261214-009'))
check('静镜判据与时长口径未被本单触碰',
  !read('backend/src/utils/static-shot-policy.ts').includes('msg-20261214-009')
  && !/roundUpToSegment|shot-duration-rules/i.test(comp))
check('角色绑定闸门未被本单触碰', !/storyboard_characters|binding|bind/i.test(comp))

console.log(`\n断言组 (msg-20261214-009 AC9 剧本显式构图约束必须保留并正向化): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
