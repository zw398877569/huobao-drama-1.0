// ★ msg-20261130-006 T1 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-schedule-resolution.ts
//   ★ 全部是纯函数断言, 不连数据库/不发请求
/**
 * ★ msg-20261130-006 T1 离线断言组: 定时计划的【分辨率档位】
 *   A 档位选项来源: 选了工作流 → 只给该工作流的档位            → AC2
 *   B 档位选项来源: 没选工作流 → 所有工作流档位的并集 (去重排序) → AC2
 *   C 显示文案不进提交值 (选项是纯档位 / 后端拒绝显示文案)      → AC3
 *   D 计划里分辨率为空 → 执行时不传该参数 (存量计划行为不变)    → AC5 + AC7
 *   E 落库值 = 纯档位 (带显示文案的提交值一律 4xx)              → AC3 + AC4
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { resolveScheduleResolution } from '../../backend/src/services/schedule-resolution.ts'
import { resolveScheduleResolutionOptions } from '../../frontend/app/utils/schedule-resolution.ts'
import { resolutionTierLabel } from '../../frontend/app/utils/resolution-tier-label.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

/** 找仓库根 (从 cwd 往上找, 兼容在 backend/ 或仓库根跑) */
function findRepoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, 'frontend/app/components/VideoSchedulePlan.vue'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}

// 后端档位表的样子 (取自 GET /videos/autodl-comfyui/resolutions)
const TIERS = {
  minimax_h3_803: { tiers: ['1088p', '1440p', '768p'], defaultTier: '1088p', aspects: ['16:9', '9:16'] },
  minimax_h3_lightx2v: { tiers: ['768p'], defaultTier: '768p', aspects: ['16:9', '9:16'] },
  minimax_h3_zm_nono: { tiers: ['480p', '768p', '960p'], defaultTier: '768p', aspects: ['16:9', '9:16'] },
}

// ── A 档位选项来源: 选了工作流 (AC2) ────────────────────────────────────
group('A 档位选项来源 (选了工作流 → 只给该工作流的档位)')
{
  const opts = resolveScheduleResolutionOptions({ tiersByWorkflow: TIERS, workflowId: 'minimax_h3_803' })
  check('只含该工作流的档位', JSON.stringify(opts) === JSON.stringify(['768p', '1088p', '1440p']), opts)
  check('不含别的工作流的档位 (960p 是 zm_nono 的)', !opts.includes('960p'), opts)

  const opts2 = resolveScheduleResolutionOptions({ tiersByWorkflow: TIERS, workflowId: 'minimax_h3_zm_nono' })
  check('换工作流 → 档位跟着换', JSON.stringify(opts2) === JSON.stringify(['480p', '768p', '960p']), opts2)
}

// ── B 档位选项来源: 没选工作流 (AC2) ────────────────────────────────────
group('B 档位选项来源 (没选工作流 → 全部工作流档位的并集)')
{
  const opts = resolveScheduleResolutionOptions({ tiersByWorkflow: TIERS, workflowId: '' })
  check('并集 = 全部档位', JSON.stringify(opts) === JSON.stringify(['480p', '768p', '960p', '1088p', '1440p']), opts)
  check('并集去重 (768p 只出现一次)', opts.filter(t => t === '768p').length === 1, opts)
  check('空档位表 → 空数组', resolveScheduleResolutionOptions({ tiersByWorkflow: {}, workflowId: '' }).length === 0)
  check('档位表为 null → 空数组 (不炸)', resolveScheduleResolutionOptions({ tiersByWorkflow: null, workflowId: 'x' }).length === 0)
}

// ── C 显示文案不进提交值 (AC3) ──────────────────────────────────────────
group('C 显示文案不进提交值')
{
  const opts = resolveScheduleResolutionOptions({ tiersByWorkflow: TIERS, workflowId: 'minimax_h3_803' })
  check('选项值全是纯档位 (不含括号/说明文字)', opts.every(t => /^\d{3,4}p$/.test(t)), opts)

  // 803 的 768p 有「只支持竖屏」备注 —— 显示文案绝不能被当成提交值接受
  const label = resolutionTierLabel('768p', 'minimax_h3_803')
  check('显示文案确实带备注 (说明这条断言有意义)', label !== '768p' && label.includes('只支持竖屏'), label)
  const rejected = resolveScheduleResolution(label)
  check('后端拒绝带显示文案的提交值', !!rejected.error && rejected.value === null, rejected)
  check('后端拒绝竖屏字面量 (768p竖)', !!resolveScheduleResolution('768p竖').error)

  // 源码级: 下拉项的 :value 必须是纯档位变量, 不能是显示文案函数
  const vue = readFileSync(
    resolve(findRepoRoot(), 'frontend/app/components/VideoSchedulePlan.vue'),
    'utf-8',
  )
  check('模板里没有 `:value="resolutionTierLabel(...)` (显示文案不许进 :value)',
    !/:value\s*=\s*"resolutionTierLabel/.test(vue))
  check('分辨率下拉的 option 用的是 :value="t" (纯档位)',
    /:value="t"/.test(vue))
  check('分辨率下拉的显示文案走 resolutionTierLabel',
    /\{\{\s*resolutionTierLabel\(/.test(vue))
}

// ── D 空值 → 不传该参数 (AC5 / AC7) ─────────────────────────────────────
group('D 计划里分辨率为空 → 执行时不传该参数')
{
  for (const raw of [undefined, null, '', '   ']) {
    const r = resolveScheduleResolution(raw)
    check(`空值 ${JSON.stringify(raw)} → 落库 null`, r.value === null, r)
    check(`空值 ${JSON.stringify(raw)} → 不传该参数 (param 为 undefined)`, r.param === undefined, r)
    check(`空值 ${JSON.stringify(raw)} → 不是非法值`, !r.error, r)
  }
}

// ── E 落库值 = 纯档位 (AC4) ─────────────────────────────────────────────
group('E 落库值 = 纯档位')
{
  const r = resolveScheduleResolution('768p')
  check('合法档位 → 落库 768p', r.value === '768p', r)
  check('合法档位 → 传给视频生成 768p', r.param === '768p', r)
  check('前后空格被 trim', resolveScheduleResolution('  960p  ').value === '960p')
  check('非法档位 → 报错 (不落库)', !!resolveScheduleResolution('abc').error)
  check('非字符串 → 报错', !!resolveScheduleResolution(768).error)
}

console.log(`\n断言组 (T1 定时计划分辨率): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
