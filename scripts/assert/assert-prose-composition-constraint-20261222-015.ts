// ★ [piweb] msg-20261222-015 离线断言
//   cd backend && npx tsx ../scripts/assert/assert-prose-composition-constraint-20261222-015.ts
//
// 事故（ep48 step2 400, traceId 4530dd1c）:
//   剧本是散文（无「第N镜」标记）+ 含「画面里只有他一个人」⇒ only_one_person 硬档
//   ⇒ 代码层 enforceCompositionConstraints 靠 source_shot(=剧本镜号) 映射, 散文剧本 source_shot 全 null
//   ⇒ 映射不到 ⇒ 硬档阻断 400（而用户无从下手: 剧本本来就没有镜号）
// 修法:
//   A 散文剧本（parseScriptShots 为空）时, 按"单角色镜/空镜"直接补正向构图句（与 enforce 同一批文案）
//   B 补不上时: 硬档降级为软档（只告警, 不卡整集）+ 提示"加第N镜标记可自动映射"
//   C 编号剧本（有第N镜）行为不变: 硬档仍然阻断
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseScriptShots } from '../../backend/src/utils/composition-constraint-enforce.ts'
import { extractScriptCompositionConstraints } from '../../backend/src/utils/script-composition-constraint.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const PROSE = `## S1 | 外景 · 土墙窄巷 | 黄昏

一个短打装束的男人立在巷子中央，右手一把单刀。画面里只有他一个人。

拦路者（压低）：回去。
`
const NUMBERED = `第1镜 巷口（黄昏）
一个男人立在巷子中央。画面里只有他一个人。
第2镜 巷子另一头
刀客走近。
`

console.log('[A 识别：散文 vs 编号]')
check('★ 散文剧本 parseScriptShots = 0（无第N镜）', parseScriptShots(PROSE).length === 0, parseScriptShots(PROSE).length)
check('编号剧本 parseScriptShots > 0', parseScriptShots(NUMBERED).length === 2, parseScriptShots(NUMBERED).length)
{
  const cs = extractScriptCompositionConstraints(PROSE)
  check('散文里能抽出 only_one_person 约束', cs.some(c => c.kind === 'only_one_person'), cs)
}

console.log('[B 代码兜底与降级已接线]')
{
  const P = read('backend/src/services/storyboard-planner-service.ts')
  check('★ 散文兜底：按单角色镜补正向句', /composition-constraint-prose-fallback/.test(P))
  check('兜底用的正向句与 enforce 同文案', /画面中只有已描述的这一位角色。/.test(P) && /画面中只有已描述的画面元素。/.test(P))
  check('★ 硬档分级加了「有第N镜才硬」的条件', /\.filter\(\(\) => parseScriptShots\(scriptText\)\.length > 0\)/.test(P))
  check('兜底前会判 parseScriptShots 为空', /const proseShots = parseScriptShots\(scriptText\)/.test(P))
  check('only_one_person 落点是单角色镜', /d\?\.character_ids\?\.length \?\? 0\) === 1/.test(P))
  check('no_person 落点是空镜（最多 2 镜）', /\.slice\(0, 2\)/.test(P))
  check('detailed_description_zh 也补（视频链路）', /detailed_description_zh = `\$\{d\.detailed_description_zh\.trim\(\)\} \$\{sentence\}`/.test(P))
}

console.log('[C 编号剧本仍走硬档（零回归）]')
{
  const P = read('backend/src/services/storyboard-planner-service.ts')
  // 硬档仍存在（只是加了散文条件的过滤）
  check('硬档硬失败仍在（unmapped / hardMissing 阻断）', /hardMissing\.length > 0/.test(P) && /已中止拆解/.test(P))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
