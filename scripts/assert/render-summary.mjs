#!/usr/bin/env node
/**
 * ★ 把 runner / tsc 的 JSON 汇总渲染成 markdown（CI 用，输出到 stdout）
 *   用法: node scripts/assert/render-summary.mjs <assert-summary.json> [tsc-summary.json]
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const [assertPath, tscPath] = process.argv.slice(2)

function readJson(p) {
  if (!p || !existsSync(resolve(p))) return null
  try { return JSON.parse(readFileSync(resolve(p), 'utf-8')) } catch { return null }
}

const a = readJson(assertPath)
const t = readJson(tscPath)

console.log('### 断言台（scripts/assert/*.ts）')
if (!a) {
  console.log('\n> 没拿到断言汇总文件')
} else {
  console.log(`\n**豁免模式**：${a.strict ? 'strict（不做任何豁免）' : 'default（条件豁免：依赖路径全部不存在才豁免）'}`)
  console.log('\n| 脚本 | 结果 | 通过 | 失败 | 豁免 | 耗时 |')
  console.log('|---|---|---|---|---|---|')
  for (const s of a.scripts || []) {
    const mark = s.status === 'passed' ? '✅' : s.status === 'env_skipped' ? '⚠️' : '❌'
    console.log(
      `| ${s.name} | ${mark} ${s.status} | ${s.passed} | ${s.failed} | ${s.env_skipped || 0} | ${(s.duration_ms / 1000).toFixed(1)}s |`,
    )
  }
  console.log(
    `\n**合计**：${a.total} 个脚本 / ${a.passed} 通过 / ${a.failed} 失败 / ${a.env_skipped || 0} 环境豁免；用例 ${a.cases?.passed ?? 0} 通过 / ${a.cases?.failed ?? 0} 失败`,
  )
  const failed = (a.scripts || []).filter((s) => s.status !== 'passed')
  if (failed.length) {
    console.log('\n**失败脚本**：' + failed.map((s) => `\`${s.name}\``).join('、'))
  }
  if ((a.env_skipped_cases || []).length) {
    console.log('\n**CI 环境豁免用例**（依赖本机资源、CI 上必失败 ⇒ 不判红，但逐条列出）：')
    for (const c of a.env_skipped_cases) {
      console.log(`- \`${c.script}\` → ${c.case}`)
      if (c.path) console.log(`  - 依赖路径: ${c.path}`)
      if (c.reason) console.log(`  - 原因: ${c.reason}`)
    }
  }
}

if (t) {
  console.log('\n### backend tsc --noEmit')
  console.log(`\n错误数 **${t.total}**（基线 ${t.baseline_total}${t.strict ? '，严格模式' : ''}）`)
  if ((t.regressions || []).length) {
    console.log('\n| 文件 | 当前 | 基线 | 增量 |')
    console.log('|---|---|---|---|')
    for (const rg of t.regressions) console.log(`| ${rg.file} | ${rg.count} | ${rg.baseline} | +${rg.delta} |`)
  } else {
    console.log('\n✅ 无基线外的新错误')
  }
}
