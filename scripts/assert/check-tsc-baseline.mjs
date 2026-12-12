#!/usr/bin/env node
/**
 * ★ backend `tsc --noEmit` 的基线对比（msg-20261213-001 · CI 用）
 *   规则: 基线内的历史遗留错误不判红；出现【新文件】或【某文件错误数超过基线】⇒ 判红（退出码 1）。
 *   基线文件: scripts/assert/tsc-baseline.json  ★ 错误清零后删掉它 ⇒ 自动变成严格闸门。
 *   用法: node scripts/assert/check-tsc-baseline.mjs [--out <file>]
 */
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const BACKEND = resolve(ROOT, 'backend')
const BASELINE_FILE = resolve(HERE, 'tsc-baseline.json')

const argv = process.argv.slice(2)
let outPath = null
for (let i = 0; i < argv.length; i++) if (argv[i] === '--out') outPath = argv[++i]

const r = spawnSync('npx', ['tsc', '--noEmit', '--pretty', 'false'], {
  cwd: BACKEND,
  encoding: 'utf-8',
  maxBuffer: 32 * 1024 * 1024,
})
const text = `${r.stdout || ''}${r.stderr || ''}`

/** "src/foo.ts(12,5): error TS2345: ..." → 每文件错误数 */
const files = {}
for (const line of text.split('\n')) {
  const m = line.match(/^([^(]+)\(\d+,\d+\): error TS\d+/)
  if (m) files[m[1]] = (files[m[1]] || 0) + 1
}
const total = Object.values(files).reduce((a, b) => a + b, 0)

const strict = !existsSync(BASELINE_FILE)
const baseline = strict ? { total: 0, files: {} } : JSON.parse(readFileSync(BASELINE_FILE, 'utf-8'))

const regressions = []
for (const [file, count] of Object.entries(files)) {
  const allowed = baseline.files?.[file] ?? 0
  if (count > allowed) regressions.push({ file, count, baseline: allowed, delta: count - allowed })
}

const summary = {
  kind: 'tsc-baseline',
  strict,
  total,
  baseline_total: baseline.total ?? 0,
  files,
  regressions,
  new_files: Object.keys(files).filter((f) => !(f in (baseline.files || {}))),
}
const line = JSON.stringify(summary)
if (outPath) writeFileSync(resolve(process.cwd(), outPath), `${line}\n`)

console.log(`[tsc] 错误数 ${total}（基线 ${baseline.total ?? 0}${strict ? '，无基线 ⇒ 严格模式' : ''}）`)
for (const rg of regressions) {
  console.log(`  ✗ ${rg.file}: ${rg.count}（基线 ${rg.baseline}，+${rg.delta}）`)
}
if (!regressions.length) console.log('  ✓ 无基线外的新错误')
console.log(line)
process.exit(regressions.length ? 1 : 0)
