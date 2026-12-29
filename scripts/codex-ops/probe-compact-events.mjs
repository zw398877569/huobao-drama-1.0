#!/usr/bin/env node
/**
 * probe-compact-events.mjs —— 只读探测：每个线程的真压缩事件数 + 当前 ctx 峰值
 *
 * ★ 口径（2026-12-29 实测修正，msg-20260729-017 AC2）：
 *   - 真压缩事件 = JSON 里顶层 "type":"compacted" 的事件。
 *     ★ 不许用字符串 grep "compacted" 计数 —— 会把 AGENTS.md 等正文里的同名字样数进去（实测误报）。
 *   - ctx 峰值 = 所有 token_usage_record 里 last_token_usage.total_tokens 的最大值。
 *     ★ 不许用 total_token_usage.total_tokens —— 那是累计值，会误判成百万级。
 *
 * 用法：
 *   node scripts/codex-ops/probe-compact-events.mjs              # 扫最近 3 天
 *   node scripts/codex-ops/probe-compact-events.mjs --days 7
 *   node scripts/codex-ops/probe-compact-events.mjs --dir ~/.codex/sessions/2026/12/29
 *   node scripts/codex-ops/probe-compact-events.mjs --json
 */
import { readdirSync, statSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

const HOME = homedir()
const SESSIONS = join(HOME, '.codex', 'sessions')
const args = process.argv.slice(2)
const asJson = args.includes('--json')
const days = args.includes('--days') ? Number(args[args.indexOf('--days') + 1]) : 3
const dirArg = args.includes('--dir') ? args[args.indexOf('--dir') + 1].replace(/^~(?=\/)/, HOME) : null

function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    let st
    try { st = statSync(p) } catch { continue }
    if (st.isDirectory()) walk(p, out)
    else if (name.endsWith('.jsonl')) out.push(p)
  }
  return out
}

function scan(file) {
  let compacted = 0
  let peak = 0
  let cum = 0
  let ctxWindows = new Set()
  let lines = 0
  const text = readFileSync(file, 'utf8')
  for (const line of text.split('\n')) {
    if (!line.trim()) continue
    lines++
    let d
    try { d = JSON.parse(line) } catch { continue }
    if (d?.type === 'compacted') compacted++
    const walkNode = (o) => {
      if (!o || typeof o !== 'object') return
      if (Array.isArray(o)) { for (const v of o) walkNode(v); return }
      const t = o?.last_token_usage?.total_tokens
      if (typeof t === 'number' && t > peak) peak = t
      const c = o?.total_token_usage?.total_tokens
      if (typeof c === 'number' && c > cum) cum = c
      const w = o?.model_context_window
      if (typeof w === 'number') ctxWindows.add(String(w))
      for (const v of Object.values(o)) walkNode(v)
    }
    walkNode(d)
  }
  const id = (file.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/) || [])[1] || '?'
  return { id, file: file.replace(HOME, '~'), lines, compacted, peak, cum, ctxWindows: [...ctxWindows] }
}

function main() {
  const dirs = dirArg ? [dirArg] : []
  if (!dirArg) {
    const y = new Date(Date.now() - days * 86400_000)
    const ym = `${y.getFullYear()}/${String(y.getMonth() + 1).padStart(2, '0')}`
    dirs.push(join(SESSIONS, ym))
  }
  let files = []
  for (const d of dirs) files = files.concat(walk(d))
  files = files.filter((f) => !f.includes('.bak-'))
  files.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
  const rows = files.map(scan)
  if (asJson) { console.log(JSON.stringify(rows, null, 1)); return }
  console.log(`扫描目录：${dirs.join(', ')}｜线程数：${rows.length}`)
  console.log('线程id                                   真压缩次数  ctx峰值     累计用量    窗口')
  for (const r of rows) {
    console.log(`${r.id.padEnd(38)} ${String(r.compacted).padStart(6)}   ${String(r.peak).padStart(8)}  ${String(r.cum).padStart(11)}    ${r.ctxWindows.join('/') || '-'}`)
  }
  const withC = rows.filter((r) => r.compacted > 0).length
  const over = rows.filter((r) => r.peak > 300000 && r.compacted === 0).length
  console.log(`汇总: 线程 ${rows.length} 个｜有压缩 ${withC} 个｜★ctx 峰值 >300K 且 0 压缩（漏网）${over} 个`)
}

main()
