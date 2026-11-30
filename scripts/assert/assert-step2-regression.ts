// ★ msg-20261130-003 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-step2-regression.ts
//   ★ 全部是纯函数断言, 不连数据库/不调 LLM
/**
 * ★ msg-20261130-003 离线断言组 C: 回归 —— qa-20261130-002 已交付的【逐字局部重试】行为不许变
 *   C1 逐字硬违规 → 仍然走局部重试 (只重生成不合规的那几镜)
 *   C2 逐字硬违规 → 仍然判成硬违规 (拆行豁免没把真违规放过去)
 *   C3 覆盖率先行 → 仍然按原来的规则判 (缺口覆盖不到 → 整包重试)
 *   C4 拆行豁免不改变【通用局部范围】的算法 (只认硬违规的镜)
 */
import {
  checkDialogueVerbatim,
  findUnassignedScriptLines,
} from '../../backend/src/services/dialogue-preservation.ts'
import {
  decideStep2Retry,
  planStep2LocalRetry,
} from '../../backend/src/services/step2-local-retry.ts'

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

// 首轮: 镜#2 截短 (硬违规), 其余合规
const shots = [
  { index: 0, shotNumber: 1, dialogue: '陈守义：你说这话是什么意思？' },
  { index: 1, shotNumber: 2, dialogue: '林晚：少一页我把你的字帖贴满墙。' },
  { index: 2, shotNumber: 3, dialogue: '陈守义：好。' },
]

group('C1/C2 逐字硬违规仍然成立')
{
  const v = checkDialogueVerbatim(SCRIPT, shots)
  check('截短 → 判硬违规', v.hardCount === 1, { hardCount: v.hardCount, violations: v.violations })
  check('保留率掉下来', v.keepRate < 1, { keepRate: v.keepRate })

  const decision = decideStep2Retry({
    script: SCRIPT,
    shots,
    violations: v.violations as any[],
    unassignedLines: findUnassignedScriptLines(SCRIPT, shots),
    coverageFailed: false,
  })
  check('仍然走局部重试 (不是整包)', decision.kind === 'local', decision)
  if (decision.kind === 'local') {
    check('局部范围 = 只有不合规的那 1 镜', decision.scope.targetIndices.length === 1 && decision.scope.targetIndices[0] === 1,
      decision.scope.targetIndices)
    check('局部范围带上该镜的台词行', decision.scope.scriptLineRaws.length >= 1, decision.scope.scriptLineRaws)
  }
}

group('C3 覆盖率先行 (缺口覆盖不到 → 整包)')
{
  const v = checkDialogueVerbatim(SCRIPT, shots)
  const decision = decideStep2Retry({
    script: SCRIPT,
    shots,
    violations: v.violations as any[],
    unassignedLines: findUnassignedScriptLines(SCRIPT, shots),
    coverageFailed: true,
  })
  // 缺口那一行 (林晚) 在问题镜的台词窗口里 → 局部能覆盖 → 仍然局部
  check('缺口在窗口内 → 仍然局部', decision.kind === 'local', decision)
}

group('C4 通用局部范围只认硬违规的镜')
{
  const scope = planStep2LocalRetry({
    script: SCRIPT,
    shots,
    violations: [{
      index: 1, shotNumber: 2,
      got: '林晚：少一页我把你的字帖贴满墙。',
      expected: '(剧本原句的前半段被丢掉)', kind: 'hard',
    }],
  })!
  check('目标镜 = 违规那镜', scope.targetIndices.length === 1 && scope.targetIndices[0] === 1, scope.targetIndices)
  check('带的是被丢原文的那一行', scope.scriptLineRaws.some((r) => r.includes('林晚')), scope.scriptLineRaws)
}

console.log(`\n断言组 C (逐字局部重试回归): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
