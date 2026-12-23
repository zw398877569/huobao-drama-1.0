// ★ [piweb] msg-20261222-016 离线断言
//   cd backend && npx tsx ../scripts/assert/assert-composition-constraint-text-locate-20261222-016.ts
//
// 用户指出（正确）: 镜数是 step1 定的，不该要求用户回剧本补「第N镜」。
//   ⇒ 构图约束不能只靠 source_shot 映射, 要能【按文本定位】到分镜。
// 本脚本守:
//   A 段落切分 + bigram 重合度口径
//   B ep48 真实样本: 「画面里只有他一个人」→ 落到"拦路者独立巷中"那一镜, 不落到特写/对话镜
//   C 认不出时不瞎配（hits 为空, 交给上层降级）
//   D 接线: planner 用文本定位 + 仍保留散文降级
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  splitScriptParagraphs, textUnits, sharedUnitCount, locateConstraintShots,
} from '../../backend/src/utils/composition-constraint-locate.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 段落切分 + bigram]')
{
  const ps = splitScriptParagraphs('## S1 | 外景 · 巷 | 黄昏\n\n一个男人立在巷中央。画面里只有他一个人。\n\n拦路者（压低）：回去。\n')
  check('按空行切段（3 段）', ps.length === 3, ps.length)
  const u = textUnits('棍子上的红漆')
  check('中文 bigram: 含 棍子/子上/上的', u.has('棍子') && u.has('子上') && u.has('上的'), [...u].slice(0, 6))
  check('英文按词', textUnits('Only one person').has('only'))
  check('重合计数', sharedUnitCount(textUnits('一刀劈下'), textUnits('他一刀劈下去')) >= 2)
}

// ep48 真实结构（精简版）
const SCRIPT = `## S1 | 外景 · 土墙窄巷 | 黄昏

一个短打装束的男人立在巷子中央，右手一把单刀，刀尖朝下，垂在小腿旁边。风把衣角掀起一角，土墙上的碎草屑往下掉。画面里只有他一个人。

拦路者（压低）：回去。

巷子另一头，另一个刀客一步步走近，走到三步远停下，脚底一块碎石被踩得响了一声。
`
const SHOTS = [
  { description: '短打装束的拦路者立在巷子中央，右手单刀刀尖朝下垂在小腿旁。风掀起衣角，土墙上碎草屑簌簌掉落。' },
  { description: '拦路者嘴唇微动，压低声音开口说话。' },
  { description: '巷子另一头，刀客一步步走近，走到三步远停下，脚底踩碎石发出一声响。' },
]

console.log('\n[B ep48 真实样本定位]')
{
  const r = locateConstraintShots({ script: SCRIPT, constraintText: '画面里只有他一个人', shots: SHOTS })
  check('★ 命中了分镜（不是空）', r.hits.length >= 1, r.hits)
  check('★ 第 1 镜（拦路者独立巷中）得分最高', r.hits[0]?.index === 0, r.hits)
  check('不会落到对话特写镜（#2）', !r.hits.some(h => h.index === 1), r.hits)
  check('命中的剧本段落对（含"画面里只有他一个人"）', (r.paragraph || '').includes('画面里只有他一个人'))
}

console.log('\n[C 认不出时不瞎配]')
{
  const r = locateConstraintShots({ script: SCRIPT, constraintText: '画面里只有一只猫', shots: SHOTS, minShared: 3 })
  check('约束句与剧本/分镜都无关 ⇒ 无命中（交给上层降级）', r.hits.length === 0, r.hits)
}

console.log('\n[D 接线]')
{
  const P = read('backend/src/services/storyboard-planner-service.ts')
  check('★ planner 用 locateConstraintShots（文本定位）', /locateConstraintShots\(\{/.test(P))
  check('有 flow-log composition-constraint-located-by-text', /composition-constraint-located-by-text/.test(P))
  check('只对 no_person / only_one_person 两类补句', /c\.kind === 'no_person' \|\| c\.kind === 'only_one_person'/.test(P))
  check('description + detailed_description_zh 两条链路都补', /d\.description = `\$\{base\}/.test(P) && /detailed_description_zh/.test(P))
  check('散文剧本仍保留软档降级（补不上不卡整集）', /\.filter\(\(\) => parseScriptShots\(scriptText\)\.length > 0\)/.test(P))
  // 只查【可执行代码】里没有 source_shot —— 注释里提它是解释背景, 不算依赖
  const LOCATE_CODE = read('backend/src/utils/composition-constraint-locate.ts')
    .split('\n').filter(l => !l.trim().startsWith('*') && !l.trim().startsWith('//')).join('\n')
  check('不再依赖 source_shot 做映射（代码段里没有 source_shot）', !/source_shot/.test(LOCATE_CODE))
  // ★ 原 assert-015 的两条守卫并入（015 已被本脚本取代）
  check('编号剧本（有第N镜）仍走硬档：只对 parseScriptShots>0 的剧本硬失败', /\.filter\(\(\) => parseScriptShots\(scriptText\)\.length > 0\)/.test(P))
  check('硬档硬失败仍在（已中止拆解）', /hardMissing\.length > 0/.test(P) && /已中止拆解/.test(P))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
