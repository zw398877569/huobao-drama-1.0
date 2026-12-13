#!/usr/bin/env node
/**
 * ★ 断言台 runner（msg-20261213-001）
 *   定位: agent 本地只跑【受影响的 1~3 个】断言脚本；全量交给 CI。
 *   用法:
 *     scripts/assert/run-selected.sh assert-aspect-ratio assert-canonical-refs-and-labels-20261211-005
 *     scripts/assert/run-selected.sh --all            # 全量（CI 用）
 *     scripts/assert/run-selected.sh --all --verbose  # 全量 + 失败脚本全文
 *     scripts/assert/run-selected.sh --list           # 列出全部断言脚本名
 *     （任何位置可加 --out <file> 把 JSON 汇总写到文件）
 *   输出:
 *     · 失败脚本 → 折叠诊断（只给失败用例名 + 期望 vs 实际 + 第一个堆栈，其余折叠）
 *     · 最后一行 → 一行 JSON 汇总（每个脚本 passed / failed / total）
 *   ★ 不带参数 = 只打用法并退出（绝不默认跑全量）
 *   ★ 只【编排】不改任何断言判定（69 个 .ts 脚本逐字不动）
 */
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(HERE, '../..')
const BACKEND = resolve(ROOT, 'backend')
const EXEMPT_FILE = resolve(HERE, 'ci-env-exemptions.json')
const MAX_CASES = 30
const MAX_STACK_LINES = 10

function usage() {
  console.error(
    [
      '用法:',
      '  scripts/assert/run-selected.sh <断言脚本名...>   # 只跑指定脚本（可带或不带 .ts）',
      '  scripts/assert/run-selected.sh --all              # 全量（CI 用）',
      '  scripts/assert/run-selected.sh --all --verbose    # 全量 + 失败脚本全文',
      '  scripts/assert/run-selected.sh --list             # 列出全部断言脚本名',
      '  scripts/assert/run-selected.sh --all --strict     # 严格模式：不做任何豁免（缺依赖 ⇒ 判失败）',
      '  可选: --out <file>   把 JSON 汇总写到文件（路径相对当前工作目录）',
    ].join('\n'),
  )
}

function parseArgs(argv) {
  const out = { names: [], all: false, verbose: false, list: false, strict: false, out: null }
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]
    if (t === '--all') out.all = true
    else if (t === '--verbose' || t === '-v') out.verbose = true
    else if (t === '--list') out.list = true
    else if (t === '--strict') out.strict = true
    else if (t === '--out') out.out = argv[++i]
    else if (t === '--help' || t === '-h') { usage(); process.exit(0) }
    else out.names.push(t)
  }
  return out
}

/** CI 环境豁免清单（编排层）：提供原因与兜底；★ 真正的『本机专用』事实以脚本自身标记为准 */
function loadExemptions() {
  if (!existsSync(EXEMPT_FILE)) return []
  try {
    const d = JSON.parse(readFileSync(EXEMPT_FILE, 'utf-8'))
    return Array.isArray(d.cases) ? d.cases : []
  } catch {
    return []
  }
}

/** ★ 读脚本自身的『本机专用断言』标记（源）—— 判定逻辑不变，只是把这条用例的本机依赖写在脚本里 */
function readLocalOnlyMarkers(scriptPath) {
  if (!existsSync(scriptPath)) return []
  const out = []
  for (const line of readFileSync(scriptPath, 'utf-8').split('\n')) {
    const m = line.match(/^\s*\/\/\s*★\s*本机专用断言[:：]\s*(.+?)\s*\|\s*依赖路径[:：]\s*(.+?)\s*\|\s*原因[:：]\s*(.+?)\s*$/)
    if (m) {
      out.push({
        case: m[1],
        paths: m[2].split(',').map((x) => x.trim()).filter(Boolean),
        reason: m[3],
      })
    }
  }
  return out
}

/** 依赖路径展开（$HOME / ~） */
function resolveDepPath(p) {
  const expanded = p.replace(/^\$HOME(?=\/|$)/, homedir()).replace(/^~(?=\/|$)/, homedir())
  return resolve(expanded)
}

/** ★ 条件豁免的判据：依赖路径【全部不存在】才可豁免；路径还在 ⇒ 这条用例的失败是真回归，照常判红 */
function depState(paths) {
  const list = (paths || []).map(resolveDepPath)
  return { allMissing: list.length > 0 && list.every((x) => !existsSync(x)), paths: list }
}

/** 名字 → 脚本绝对路径（可带/不带 .ts，可给相对仓库根的路径）；找不到返回 null */
function resolveScript(name) {
  const cands = [
    resolve(HERE, name),
    resolve(HERE, `${name}.ts`),
    resolve(ROOT, name),
    resolve(ROOT, `${name}.ts`),
  ]
  for (const c of cands) if (existsSync(c) && c.endsWith('.ts')) return c
  return null
}

function listScripts() {
  return readdirSync(HERE)
    .filter((f) => f.endsWith('.ts'))
    .sort()
}

function runScript(path) {
  return new Promise((res) => {
    const tsxBin = resolve(BACKEND, 'node_modules/.bin/tsx')
    const [cmd, args] = existsSync(tsxBin) ? [tsxBin, [path]] : ['npx', ['tsx', path]]
    const t0 = Date.now()
    let stdout = ''
    let stderr = ''
    let done = false
    const finish = (code) => {
      if (done) return
      done = true
      res({ code, stdout, stderr, ms: Date.now() - t0 })
    }
    const p = spawn(cmd, args, { cwd: BACKEND, env: process.env })
    p.stdout?.on('data', (d) => { stdout += d })
    p.stderr?.on('data', (d) => { stderr += d })
    p.on('error', (e) => { stderr += `\n[runner] 无法启动 ${cmd}: ${e.message}`; finish(-1) })
    p.on('close', (code) => finish(code === null ? -1 : code))
  })
}

/** 解析断言脚本的汇总行（样式不统一：有"结果: N 通过 / M 失败"、有"通过 / M 失败"）→ 取最后一次匹配 */
function parseCounts(text) {
  const re = /(\d+)\s*通过\s*[/／]\s*(\d+)\s*失败/g
  let m
  let last = null
  while ((m = re.exec(text)) !== null) last = m
  if (last) return { passed: Number(last[1]), failed: Number(last[2]) }
  // ★ msg-20261213-008 (QA 反馈③): 兼容【『通过 N / 失败 M』】这种顺序 (与上一条正则相反)。
  //   起因: 035 / 007 / 008 等脚本的汇总行是 '通过 101 / 失败 0 / 跳过 0',
  //   上一条正则要的是 '101 通过 / 0 失败' ⇒ 匹配不上 ⇒ 计数全漏 (cases 记 0),
  //   CI 的用例总数被低估 (3292 未含 007 的 101 与 008 的 64)。
  const re2 = /通过\s*(\d+)\s*[/／]\s*失败\s*(\d+)/g
  while ((m = re2.exec(text)) !== null) last = m
  if (last) return { passed: Number(last[1]), failed: Number(last[2]) }
  const passed = (text.match(/^\s*✓/gm) || []).length
  const failed = (text.match(/^\s*✗/gm) || []).length
  if (passed + failed > 0) return { passed, failed }
  return null
}

/** 失败用例拆成【用例名】+【期望 vs 实际】：check() 的 extra 是 JSON.stringify(extra)，能解析就拆开显示 */
function splitCase(rest) {
  const raw = rest.trim()
  const m = raw.match(/^(.*?)(\{[\s\S]*\}|\[[\s\S]*\])\s*$/)
  if (m && m[1].trim()) {
    try {
      const o = JSON.parse(m[2])
      if (o && typeof o === 'object' && ('expected' in o || 'actual' in o)) {
        return { name: m[1].trim(), detail: `期望 ${JSON.stringify(o.expected)} / 实际 ${JSON.stringify(o.actual)}` }
      }
      return { name: m[1].trim(), detail: m[2] }
    } catch { /* 不是合法 JSON 就原样给 */ }
  }
  return { name: raw, detail: '' }
}

/** 第一个错误堆栈（第一个 "at ..." 帧 + 其上一行错误标题） */
function findFirstStack(text) {
  const lines = text.split('\n')
  const i = lines.findIndex((l) => /^\s*at\s+\S/.test(l))
  if (i < 0) return []
  const out = []
  if (i > 0 && /(Error|错误|异常|失败)/.test(lines[i - 1])) out.push(lines[i - 1].trim())
  for (let k = i; k < lines.length && out.length < MAX_STACK_LINES; k++) {
    if (!/^\s*at\s+\S/.test(lines[k])) break
    out.push(lines[k].trim())
  }
  return out
}

/** 折叠版失败诊断：只给失败用例名 + 期望 vs 实际 + 第一个堆栈 */
function foldFailures(stdout, stderr, exempt = new Set()) {
  const out = []
  const caseLines = stdout.split('\n').filter((l) => /^\s*✗/.test(l))
  for (const l of caseLines.slice(0, MAX_CASES)) {
    const { name, detail } = splitCase(l.replace(/^\s*✗\s*/, ''))
    const tag = exempt.has(name) ? '  [本机专用断言·CI 豁免]' : ''
    out.push(`   ✗ ${name}${detail ? `  — ${detail}` : ''}${tag}`)
  }
  if (caseLines.length > MAX_CASES) {
    out.push(`   … 另有 ${caseLines.length - MAX_CASES} 条失败用例已折叠（--verbose 看全文）`)
  }
  const stack = findFirstStack(`${stderr}\n${stdout}`)
  if (stack.length) {
    out.push('   首个堆栈:')
    for (const l of stack) out.push(`     ${l}`)
  }
  return out
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const exemptions = loadExemptions()

  if (args.list) {
    for (const f of listScripts()) console.log(f)
    return 0
  }
  if (!args.all && args.names.length === 0) {
    usage()
    return 2
  }

  const targets = []
  const missing = []
  if (args.all) {
    for (const f of listScripts()) targets.push({ name: f, path: resolve(HERE, f) })
  } else {
    for (const n of args.names) {
      const p = resolveScript(n)
      if (p) targets.push({ name: basename(p), path: p })
      else missing.push(n)
    }
  }
  if (targets.length === 0) {
    console.error(`[runner] 没有匹配到任何断言脚本${missing.length ? `: ${missing.join(', ')}` : ''}`)
    return 2
  }

  const results = []
  let casePassed = 0
  let caseFailed = 0

  for (const t of targets) {
    const r = await runScript(t.path)
    const counts = parseCounts(`${r.stdout}\n${r.stderr}`)
    const failed = r.code !== 0
    const passed = counts ? counts.passed : 0
    const failedCases = counts ? counts.failed : failed ? 1 : 0
    // 失败用例名 → 命中【CI 环境豁免】的（依赖本机资源、CI 上必然失败）
    const caseNames = r.stdout
      .split('\n')
      .filter((l) => /^\s*✗/.test(l))
      .map((l) => splitCase(l.replace(/^\s*✗\s*/, '')).name)
    // ★ 条件豁免（msg-20261213-002 AC1/AC2）：豁免只认【脚本自身的标记 + 依赖路径全部不存在】；
    //   路径还在 ⇒ 这条用例照常判红/判绿（不掩盖真回归）；--strict ⇒ 一律不豁免（缺依赖 ⇒ 直接判失败）
    const localOnly = readLocalOnlyMarkers(t.path)
    const markerFor = (cn) => localOnly.find((m) => cn === m.case || cn.startsWith(m.case))
    const registryCases = exemptions.filter((e) => e.script === t.name)
    const exemptNames = new Set()
    const exemptInfo = new Map()
    if (!args.strict) {
      for (const cn of caseNames) {
        const mk = markerFor(cn)
        if (!mk) continue
        const dep = depState(mk.paths)
        if (!dep.allMissing) continue
        exemptNames.add(cn)
        exemptInfo.set(cn, { path: dep.paths.join(', '), reason: mk.reason })
      }
    }
    const exemptReasons = exemptInfo
    const drift = [
      ...localOnly
        .filter((m) => {
          const r = registryCases.find((e) => e.case === m.case)
          if (!r) return true
          const rp = (r.paths || []).map((x) => x.trim()).sort().join(',')
          return rp !== m.paths.map((x) => x.trim()).sort().join(',')
        })
        .map((m) => `脚本标记与编排层清单不一致: ${m.case}`),
      ...registryCases.filter((e) => !localOnly.some((m) => m.case === e.case)).map((e) => `编排层清单登记但脚本没标记(以脚本为准): ${e.case}`),
    ]
    const realFailures = Math.max(0, failedCases - exemptNames.size)
    const status = !failed ? 'passed' : realFailures > 0 ? 'failed' : 'env_skipped'
    casePassed += passed
    caseFailed += realFailures
    results.push({
      name: t.name,
      status,
      passed,
      failed: realFailures,
      env_skipped: exemptNames.size,
      env_skipped_cases: [...exemptNames].map((c) => ({
        case: c,
        path: exemptInfo.get(c)?.path || '',
        reason: exemptInfo.get(c)?.reason || '',
      })),
      env_exemption_drift: drift,
      total: passed + failedCases,
      exit_code: r.code,
      duration_ms: r.ms,
    })

    if (failed) {
      console.log(`\n✗ ${t.name}  exit=${r.code}  失败用例 ${failedCases}${exemptNames.size ? `（其中 ${exemptNames.size} 条 CI 环境豁免）` : ''}`)
      for (const l of foldFailures(r.stdout, r.stderr, exemptNames)) console.log(l)
      if (args.verbose) {
        console.log('   --- 全文 ---')
        console.log(r.stdout + r.stderr)
      }
    } else if (args.verbose) {
      console.log(r.stdout)
    }
  }

  if (missing.length) {
    console.log(`\n[runner] 找不到的脚本名: ${missing.join(', ')}`)
  }

  const envSkippedScripts = results.filter((r) => r.status === 'env_skipped')
  const failedScripts = results.filter((r) => r.status === 'failed').length
  const summary = {
    kind: 'assert-suite',
    mode: args.all ? 'all' : 'selected',
    total: results.length,
    passed: results.length - failedScripts - envSkippedScripts.length,
    failed: failedScripts,
    env_skipped: envSkippedScripts.length,
    cases: { passed: casePassed, failed: caseFailed, total: casePassed + caseFailed },
    strict: args.strict,
    env_skipped_cases: envSkippedScripts.flatMap((r) =>
      r.env_skipped_cases.map((c) => ({ script: r.name, case: c.case, path: c.path, reason: c.reason })),
    ),
    env_exemption_drift: results.flatMap((r) => (r.env_exemption_drift || []).map((d) => `${r.name}: ${d}`)),
    scripts: results.map((r) => ({
      name: r.name,
      status: r.status,
      passed: r.passed,
      failed: r.failed,
      env_skipped: r.env_skipped,
      total: r.total,
      duration_ms: r.duration_ms,
    })),
  }
  const line = JSON.stringify(summary)
  if (args.out) {
    const outPath = resolve(process.cwd(), args.out)
    writeFileSync(outPath, `${line}\n`)
  }
  if (args.strict) console.log('⚠️ --strict 模式：不做任何 CI 环境豁免（依赖路径缺失 ⇒ 直接判失败）')
  if (summary.env_skipped) {
    console.log(`⚠️ ${summary.env_skipped} 个脚本的失败用例属【本机专用断言】（CI 豁免，见脚本头部标记 + ci-env-exemptions.json）`)
  }
  if (summary.env_exemption_drift.length) {
    console.log(`⚠️ 豁免清单与脚本标记不一致 ${summary.env_exemption_drift.length} 处：`)
    for (const d of summary.env_exemption_drift) console.log(`   · ${d}`)
  }
  console.log(line)
  return failedScripts > 0 || missing.length > 0 ? 1 : 0
}

main().then((code) => { process.exit(code) })
