// ★ msg-20261130-003 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-step2-split.ts
//   ★ 全部是纯函数断言, 不连数据库/不调 LLM
/**
 * ★ msg-20261130-003 离线断言组 A: 逐字校验的【跨镜拆行豁免】(T2)
 *   A1 拆行豁免: 一行台词拆到相邻 2 镜 → keepRate 100% / 无硬违规 / 不报未分配
 *   A2 反向不放宽: 截短 / 改写 / 合并 / 漏字 → 仍判硬违规 (AC2)
 *   A3 非相邻两镜的同形态 → 不豁免 (仍硬违规)
 *   A4 拆行豁免不影响正常整行引用
 */
import {
  checkDialogueVerbatim,
  findUnassignedScriptLines,
  findCrossShotSplits,
} from '../../backend/src/services/dialogue-preservation.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const SCRIPT = [
  '陈守义：你说这话是什么意思？',
  '林晚：这三日原样还我，少一页我把你的字帖贴满墙。',
  '陈守义：好。',
].join('\n')

// 场景 A1: 第 2 行 (18 字) 拆到相邻两镜, 两镜都带完整「角色：」前缀
const splitShots = [
  { index: 0, shotNumber: 1, dialogue: '陈守义：你说这话是什么意思？' },
  { index: 1, shotNumber: 2, dialogue: '林晚：这三日原样还我，' },
  { index: 2, shotNumber: 3, dialogue: '林晚：少一页我把你的字帖贴满墙。' },
  { index: 3, shotNumber: 4, dialogue: '陈守义：好。' },
]
group('A1 拆行豁免')
{
  const v = checkDialogueVerbatim(SCRIPT, splitShots)
  check('拆行 → 无硬违规', v.hardCount === 0, { hardCount: v.hardCount, violations: v.violations })
  check('拆行 → keepRate 100%', v.keepRate === 1, { keepRate: v.keepRate, keptChars: v.keptChars, totalChars: v.totalChars })
  check('拆行 → 不报未分配', findUnassignedScriptLines(SCRIPT, splitShots).length === 0,
    findUnassignedScriptLines(SCRIPT, splitShots))
  check('拆行 → 识别出 1 处跨镜拆分', findCrossShotSplits(SCRIPT, splitShots).length === 1)
  check('拆行 → 整集覆盖率闸门不触发', v.episodeViolations.reasons.length === 0, v.episodeViolations.reasons)
}

// 场景 A2 (反向): 截短 —— 丢掉剧本这一行的后半段, 相邻镜没有对应片段
group('A2 反向不放宽')
{
  const truncated = [
    { index: 0, shotNumber: 1, dialogue: '陈守义：你说这话是什么意思？' },
    { index: 1, shotNumber: 2, dialogue: '林晚：这三日原样还我，' },   // 后半段被丢掉
    { index: 2, shotNumber: 3, dialogue: '陈守义：好。' },
  ]
  const v = checkDialogueVerbatim(SCRIPT, truncated)
  check('截短 → 判硬违规', v.hardCount >= 1, { hardCount: v.hardCount })
  check('截短 → 保留率掉下来 (不放宽)', v.keepRate < 1, { keepRate: v.keepRate })
}
{
  // 改写
  const rewritten = [
    { index: 0, shotNumber: 1, dialogue: '陈守义：你说这话是什么意思？' },
    { index: 1, shotNumber: 2, dialogue: '林晚：三日之内原样奉还！' },
    { index: 2, shotNumber: 3, dialogue: '陈守义：好。' },
  ]
  const v = checkDialogueVerbatim(SCRIPT, rewritten)
  check('改写 → 判硬违规', v.hardCount >= 1, { hardCount: v.hardCount, violations: v.violations })
}
{
  // 合并 (两句并成一句)
  const merged = [
    { index: 0, shotNumber: 1, dialogue: '陈守义：你说这话是什么意思？林晚：这三日原样还我，少一页我把你的字帖贴满墙。' },
    { index: 1, shotNumber: 2, dialogue: '陈守义：好。' },
  ]
  const v = checkDialogueVerbatim(SCRIPT, merged)
  check('合并 → 判硬违规', v.hardCount >= 1, { hardCount: v.hardCount, violations: v.violations })
}
{
  // 漏字 (片段拼不回整行 —— 中间少了一段)
  const missingChar = [
    { index: 0, shotNumber: 1, dialogue: '陈守义：你说这话是什么意思？' },
    { index: 1, shotNumber: 2, dialogue: '林晚：这三日原样还我' },
    { index: 2, shotNumber: 3, dialogue: '林晚：把你的字帖贴满墙。' },
    { index: 3, shotNumber: 4, dialogue: '陈守义：好。' },
  ]
  const v = checkDialogueVerbatim(SCRIPT, missingChar)
  check('漏字 → 判硬违规', v.hardCount >= 1, { hardCount: v.hardCount, violations: v.violations })
}

// 场景 A3: 同形态但两镜【不相邻】→ 不豁免
group('A3 非相邻不豁免')
{
  const notAdjacent = [
    { index: 0, shotNumber: 1, dialogue: '陈守义：你说这话是什么意思？' },
    { index: 1, shotNumber: 2, dialogue: '林晚：这三日原样还我，' },
    { index: 2, shotNumber: 3, dialogue: '陈守义：好。' },
    { index: 3, shotNumber: 4, dialogue: '林晚：少一页我把你的字帖贴满墙。' },
  ]
  const v = checkDialogueVerbatim(SCRIPT, notAdjacent)
  check('不相邻 → 判硬违规', v.hardCount >= 1, { hardCount: v.hardCount })
}

// 场景 A4: 拆行豁免不影响正常整行引用 (老行为不变)
group('A4 正常整行引用')
{
  const normal = [
    { index: 0, shotNumber: 1, dialogue: '陈守义：你说这话是什么意思？' },
    { index: 1, shotNumber: 2, dialogue: '林晚：这三日原样还我，少一页我把你的字帖贴满墙。' },
    { index: 2, shotNumber: 3, dialogue: '陈守义：好。' },
  ]
  const v = checkDialogueVerbatim(SCRIPT, normal)
  check('整行引用 → 无硬违规', v.hardCount === 0, { hardCount: v.hardCount })
  check('整行引用 → keepRate 100%', v.keepRate === 1, { keepRate: v.keepRate })
  check('整行引用 → 不报未分配', findUnassignedScriptLines(SCRIPT, normal).length === 0)
}

console.log(`\n断言组 A (T2 拆行豁免): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
