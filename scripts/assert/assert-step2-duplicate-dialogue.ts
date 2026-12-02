// ★ msg-20261203-002 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-step2-duplicate-dialogue.ts
//   ★ 全部是纯函数断言 (不连数据库 / 不调 LLM / 不烧额度)
//
//   验什么 (PM msg-20261203-002 的 AC1~AC7):
//     A 纯能力基本行为 (AC1): 输入=剧本台词行集合+产物逐镜 dialogue → 输出=违规列表 (四项齐全)
//     B 合法重复不误伤   (AC2): 剧本里同一句 2 次 / 产物落 2 镜 → 0 条违规
//     C ep31 生产真实产物 (AC6): 必须报出「阿芬：拿好。别数。」多 1 次 + 镜 #18/#19
//     D 报错文案          (AC4): 含 哪句/几次/几次/哪几个镜号; 不含误导性老文案
//     E 其它口径零改动    (AC5): 逐字校验 0 硬违规 (证明这条是新覆盖) + 阈值/上限/出处判定不变
//     F 产品侧接线        (AC3): step2 终止闸 + step3 落库前闸 (静态接线断言)
import {
  detectDuplicateDialogueAssignments,
  formatDuplicateDialogueError,
} from '../../backend/src/services/dialogue-duplication.ts'
import {
  checkDialogueVerbatim, parseScriptDialogue, findUnassignedScriptLines,
  DIALOGUE_COVERAGE_MIN, DIALOGUE_RETENTION_MIN,
} from '../../backend/src/services/dialogue-preservation.ts'
import { findDescriptionLeaks, parseRealScriptDialogue } from '../../backend/src/services/dialogue-provenance.ts'
import { VIDEO_MAX_DURATION } from '../../backend/src/constants/shot-type-baseline.ts'
import { H3_STEP2_SYSTEM_PROMPT } from '../../backend/src/prompt-templates/minimax-h3.ts'
import { GENERAL_STEP2_SYSTEM_PROMPT } from '../../backend/src/prompt-templates/general.ts'

const fsMod = require('fs')
const pathMod = require('path')
function loadFixture(rel: string): any {
  const cands = [
    pathMod.join(typeof __dirname !== 'undefined' ? __dirname : process.cwd(), rel),
    pathMod.join(process.cwd(), 'scripts/assert', rel),
    pathMod.join(process.cwd(), '../scripts/assert', rel),
  ]
  for (const c of cands) if (fsMod.existsSync(c)) return JSON.parse(fsMod.readFileSync(c, 'utf-8'))
  throw new Error('fixture 找不到: ' + cands.join(' | '))
}

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

// ── 样本 ────────────────────────────────────────────────────────────────
// ★ ep31 的真剧本 + 角色 (与 step2-dialogue-scripts.json / assert-step2-dialogue-empty-rule.ts 同源)
const REAL = loadFixture('fixtures/step2-dialogue-scripts.json')
const EP31_SCRIPT: string = REAL.ep31.script
const EP31_CHARS: string[] = REAL.ep31.characters
// ★ ep31 的【生产落库产物】(Intel storyboards id 1114~1138, 台词行数 15 vs 剧本 14)
const PROD_FIX = loadFixture('fixtures/step2-ep31-production-product.json')
const PROD = PROD_FIX.product as any[]
const REAL_LINES = parseRealScriptDialogue(EP31_SCRIPT, EP31_CHARS)
const toShots = (list: any[]) => list.map((s, i) => ({ index: i, shotNumber: Number(s.shot_number), dialogue: s.dialogue }))

// ── A 纯能力基本行为 (AC1) ──────────────────────────────────────────────
group('A 纯能力: 输出结构 (台词原文 / 剧本内次数 / 产物内次数 / 镜号列表)')
{
  const viol = detectDuplicateDialogueAssignments({
    scriptLines: REAL_LINES,
    shots: toShots(PROD),
  })
  check('能算出违规 (生产样本至少 1 条)', viol.length >= 1, viol.length)
  const v = viol[0]
  check('★ 四项齐全: 台词原文', typeof v.line === 'string' && v.line.length > 0, v.line)
  check('★ 四项齐全: 剧本内次数 (数字)', typeof v.scriptCount === 'number', v.scriptCount)
  check('★ 四项齐全: 产物内次数 (数字)', typeof v.productCount === 'number', v.productCount)
  check('★ 四项齐全: 镜号列表 (数组)', Array.isArray(v.shotNumbers) && v.shotNumbers.length > 0, v.shotNumbers)
  check('产物内次数 > 剧本内次数 (违规成立)', v.productCount > v.scriptCount, v)
}

// ── B 合法重复不误伤 (AC2) ──────────────────────────────────────────────
group('B 合法重复: 剧本里同一句 2 次 / 产物落 2 镜 → 不报违规')
{
  // 真实样本: ep31 的「医院广播：夜班补贴按四十二张床结算。」在剧本第 10 块与第 13 块各写一遍
  const script = '第1镜 A\n**广播**：开始。\n\n第2镜 B\n**广播**：结束。'
  const lines = parseRealScriptDialogue(script, ['广播'])
  const viol = detectDuplicateDialogueAssignments({
    scriptLines: lines,
    shots: [{ index: 0, shotNumber: 1, dialogue: '广播：开始。' }, { index: 1, shotNumber: 2, dialogue: '广播：结束。' }],
  })
  check('两句不同的台词 → 0 条违规', viol.length === 0, viol)

  // ★ 同一句在剧本里写两遍 (合法) → 产物也落两镜 → 不报
  const scriptDup = '第1镜 A\n**广播**：同一句。\n\n第2镜 B\n**广播**：同一句。'
  const linesDup = parseRealScriptDialogue(scriptDup, ['广播'])
  check('★ 剧本里确实有 2 句一样的', linesDup.length === 2, linesDup.length)
  const violDup = detectDuplicateDialogueAssignments({
    scriptLines: linesDup,
    shots: [{ index: 0, shotNumber: 1, dialogue: '广播：同一句。' }, { index: 1, shotNumber: 2, dialogue: '广播：同一句。' }],
  })
  check('★ 合法重复 (剧本 2 次 / 产物 2 次) → 0 条违规 (不误伤)', violDup.length === 0, violDup)

  // ★ 反例: 剧本 1 次 / 产物 2 次 → 必报
  const violBad = detectDuplicateDialogueAssignments({
    scriptLines: linesDup.slice(0, 1),
    shots: [{ index: 0, shotNumber: 1, dialogue: '广播：同一句。' }, { index: 1, shotNumber: 2, dialogue: '广播：同一句。' }],
  })
  check('★ 剧本 1 次 / 产物 2 次 → 报 1 条违规', violBad.length === 1, violBad)
  check('★ 报出的镜号是 [1, 2]', JSON.stringify(violBad[0]?.shotNumbers) === '[1,2]', violBad[0]?.shotNumbers)
}

// ── C ep31 生产真实产物 (AC6) ───────────────────────────────────────────
group('C ep31 生产真实产物 (15 行 vs 剧本 14 行): 必须报出具体重复行')
{
  const viol = detectDuplicateDialogueAssignments({ scriptLines: REAL_LINES, shots: toShots(PROD) })
  check('★ 只报 1 条违规 (不是别的)', viol.length === 1, viol.map((v) => v.line))
  const v = viol[0]
  check('★ 就是那句「阿芬：拿好。别数。」', v && v.line.includes('拿好。别数。') && v.line.includes('阿芬'), v?.line)
  check('★ 剧本里 1 次', v && v.scriptCount === 1, v?.scriptCount)
  check('★ 产物里 2 次', v && v.productCount === 2, v?.productCount)
  check('★ 镜号是 #18 与 #19', JSON.stringify(v?.shotNumbers) === '[18,19]', v?.shotNumbers)
  check('★ 合法重复那句「夜班补贴按四十二张床结算。」不报 (剧本 2 次 / 产物 2 次)',
    !viol.some((x) => x.line.includes('夜班补贴')), viol.map((x) => x.line))
  console.log(`  → 违规原文: ${JSON.stringify(v)}`)

  // ★ 台词行总数等式 (15 vs 14) 的判负口径: 多出来的行必须能【具体报出】
  const prodLines = PROD.reduce((s: number, x: any) =>
    s + String(x.dialogue || '').split('\n').filter((l: string) => l.trim()).length, 0)
  check('★ 台词行总数确实 15 vs 剧本 14 (等式判负)', prodLines === 15 && REAL_LINES.length === 14,
    { prodLines, scriptLines: REAL_LINES.length })
  check('★ 判负时能报出【哪句/多了几次/哪几个镜号】(不是无名整轮判负)',
    viol.length === 1 && viol[0].productCount - viol[0].scriptCount === 1 && viol[0].shotNumbers.length === 2,
    viol.map((x) => `${x.line} 多${x.productCount - x.scriptCount}次 镜${x.shotNumbers.join('/')}`))
}

// ── D 报错文案 (AC4) ─────────────────────────────────────────────────────
group('D 终止报错文案 (含四项 / 不含误导性老文案)')
{
  const viol = detectDuplicateDialogueAssignments({ scriptLines: REAL_LINES, shots: toShots(PROD) })
  const msg = formatDuplicateDialogueError(viol)
  console.log(`  → 实际消息: ${msg}`)
  check('含 哪句台词', msg.includes('拿好。别数。'), msg)
  check('含 剧本里几次 (1 次)', /剧本里 1 次/.test(msg), msg)
  check('含 产物里几次 (2 次)', /产物里 2 次/.test(msg), msg)
  check('含 哪几个镜号 (#18/#19)', msg.includes('#18') && msg.includes('#19'), msg)
  check('★ 不含"台词太长"', !msg.includes('台词太长'), msg)
  check('★ 不含"装不进单镜上限"', !msg.includes('装不进单镜上限'), msg)
  check('★ 不含"需要改剧本"', !msg.includes('需要改剧本'), msg)
  check('★ 不含"台词不够" / "时长"', !msg.includes('台词不够') && !msg.includes('时长'), msg)
  check('说清是"重复分配到多个镜"', msg.includes('重复分配到多个镜'), msg)
  check('说清"已终止"', msg.includes('已终止'), msg)
}

// ── E 其它口径零改动 (AC5) ──────────────────────────────────────────────
group('E 逐字校验 / 阈值 / 出处判定 / prompt 模板 (零改动)')
{
  check('DIALOGUE_COVERAGE_MIN 仍是 0.8', DIALOGUE_COVERAGE_MIN === 0.8, DIALOGUE_COVERAGE_MIN)
  check('DIALOGUE_RETENTION_MIN 仍是 0.85', DIALOGUE_RETENTION_MIN === 0.85, DIALOGUE_RETENTION_MIN)
  check('单镜上限仍是 15s', VIDEO_MAX_DURATION === 15, VIDEO_MAX_DURATION)

  // ★ 关键证据: 逐字校验对同一份生产产物是【0 硬违规 / 保留率 100%】→
  //   说明"同一句被分配两镜"确实【不是】逐字校验能抓的 (这条检查是新覆盖, 不是重复劳动)
  const verbatim = checkDialogueVerbatim(EP31_SCRIPT, PROD as any, REAL_LINES)
  check('★ 逐字校验对生产产物 0 硬违规 (所以必须另立一条检查)', verbatim.hardCount === 0, verbatim.hardCount)
  check('★ 逐字校验保留率 100% (照旧放行)', verbatim.keepRate === 1, verbatim.keepRate)
  check('★ 逐字校验覆盖率 100% (照旧放行)', verbatim.coverage === 1, verbatim.coverage)
  check('★ 未分配台词行为空 (照旧放行)', findUnassignedScriptLines(EP31_SCRIPT, PROD as any, REAL_LINES).length === 0,
    findUnassignedScriptLines(EP31_SCRIPT, PROD as any, REAL_LINES))

  // 008 的出处判定: 对生产产物仍然 0 泄漏 (没被这次改动带偏)
  const leaks = findDescriptionLeaks({
    script: EP31_SCRIPT, characterNames: EP31_CHARS,
    shots: toShots(PROD), minChars: Math.round((VIDEO_MAX_DURATION - 1) * 4.5),
  })
  check('★ 008 出处判定仍 0 泄漏', leaks.length === 0, leaks.map((l) => l.got?.slice(0, 30)))

  // 两个 prompt 模板: 009 的 R1~R4 还在 (本单一个字都没改)
  for (const [name, p] of [['minimax-h3', H3_STEP2_SYSTEM_PROMPT], ['general', GENERAL_STEP2_SYSTEM_PROMPT]] as const) {
    check(`★ ${name} 模板的 009 规则块还在`, p.includes('msg-20261202-009') && p.includes('填空字符串'), name)
  }

  // 纯能力必须零 I/O (不引 db / 不引网络)
  const src = fsMod.readFileSync(
    pathMod.join(process.cwd(), 'src/services/dialogue-duplication.ts'), 'utf-8')
  check('★ 纯能力零 I/O (不引 db / drizzle / fetch / http)',
    !/from '\.\.\/db|drizzle|fetch\(|require\('node:http|undici/.test(src), src.slice(0, 200))
}

// ── F 产品侧接线 (AC3) ───────────────────────────────────────────────────
group('F 产品侧接线: step2 终止闸 + step3 落库前闸')
{
  const svc = fsMod.readFileSync(
    pathMod.join(process.cwd(), 'src/services/storyboard-planner-service.ts'), 'utf-8')
  check('★ service 引入了新检查', svc.includes("from './dialogue-duplication.js'"), svc.match(/dialogue-duplication[^\n]*/)?.[0])
  check('★ step2 有终止事件 (step2-dialogue-duplicate-assignment)',
    svc.includes('step2-dialogue-duplicate-assignment'))
  check('★ step3 有落库前终止事件 (step3-dialogue-duplicate-assignment)',
    svc.includes('step3-dialogue-duplicate-assignment'))
  check('★ 命中即抛错 (formatDuplicateDialogueError)', svc.includes('formatDuplicateDialogueError('))
  check('★ 终止点排在 savePlanningData 之前 (step2_details 不落库)',
    svc.indexOf('step2-dialogue-duplicate-assignment') < svc.indexOf('await savePlanningData(episodeId, {\n    step2_done_at'),
    { dup: svc.indexOf('step2-dialogue-duplicate-assignment'), save: svc.indexOf('await savePlanningData(episodeId, {\n    step2_done_at') })
  check('★ 终止点排在 step3 的 DB 事务之前',
    svc.indexOf('step3-dialogue-duplicate-assignment') < svc.indexOf('db.transaction'), {
      dup: svc.indexOf('step3-dialogue-duplicate-assignment'),
      tx: svc.indexOf('db.transaction'),
    })
}

console.log(`\n断言组 (msg-20261203-002 同一句台词多镜分配): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
