#!/usr/bin/env node
/**
 * ★ msg-20261225-001 (Task A) —— 前端 SFC 语法守卫（方案 1）
 *
 * 【为什么要有这条】
 *   2026-12-24 22:38 起, msg-20261224-007/008/009/010 的前端改动里混进了 TS-only 语法
 *   （写在没有 lang="ts" 的 <script setup> 里）⇒ GitHub 的 Build and Publish Image 连续红 4 次
 *   ⇒ 镜像一次没推上 GHCR ⇒ 线上 buildId 停在 7ba9da7e ⇒ 用户手动验收会验到旧代码。
 *   同期断言台【全绿】—— 因为断言脚本对 .vue 只做源码字符串核对, 【从不解析 SFC】⇒ 这类错在断言台结构上就看不见。
 *   ⇒ 本脚本专门补这个洞: 秒级体检, 任何 .vue 的 script 块语法错都当场报出来。
 *
 * 【判定规则（★ 关键口径）】
 *   ★ 按【每个文件自己的 lang】判定:
 *     · <script setup lang="ts"> / <script lang="ts"> ⇒ 按 TS 解析 ⇒ 合法的 TS 语法【不许误报】
 *     · 没有 lang 的块 ⇒ 按 JavaScript 解析 ⇒ 块里的 TS-only 语法（类型标注 / as 断言 /
 *       泛型 / 非空断言 / interface / type / enum …）= 违规
 *   ★ 已知坑: 体检脚本若不看 lang 就一律按 JS 解析, 会把现存 17 个 lang="ts" 的 .vue 全误报。
 *
 * 【解析工具（★ 必须能按 js 规则解析 script 内容）】
 *   用 esbuild 的 loader=js —— vite 用的就是它 ⇒ 判定与 vite 一致。
 *   ★ 【不要用 @vue/compiler-sfc】: 它只做 SFC 结构解析, 不会报 script 块内部的 JS 语法错 ⇒ 体检会【假绿】。
 *   esbuild 优先从 backend/node_modules 取（CI 的断言台 job 会装 backend 依赖）; 取不到就明确失败, 不静默放过。
 *
 * 【用法】
 *   node scripts/assert/check-vue-sfc-syntax.mjs            # 人跑
 *   node scripts/assert/check-vue-sfc-syntax.mjs --json     # 只打最后一行 JSON
 *   ★ 退出码: 0 = 无违规; 非 0 = 有违规
 */
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { resolve, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const require_ = createRequire(import.meta.url)

/** ★ esbuild (vite 同款解析器) —— 取不到就明确失败, 绝不静默放过 */
function loadEsbuild() {
  const candidates = [
    resolve(ROOT, 'backend/node_modules/esbuild'),
    resolve(ROOT, 'frontend/node_modules/esbuild'),
  ]
  for (const c of candidates) {
    if (!existsSync(c)) continue
    try { return require_(c) } catch { /* 试下一个 */ }
  }
  console.error('❌ 找不到 esbuild（backend/node_modules 或 frontend/node_modules）')
  console.error('   ★ 体检必须用能按 js 规则解析 script 内容的工具（esbuild / Babel / TS 的 JS 模式）;')
  console.error('     @vue/compiler-sfc 只解析 SFC 结构 ⇒ 用了它会假绿。')
  console.error('   ⇒ 修法: cd backend && npm ci   （CI 的断言台 job 本来就会装 backend 依赖）')
  process.exit(2)
}
const esbuild = loadEsbuild()

/** 递归列 .vue 文件 */
function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === '.nuxt' || name === '.output' || name === 'dist') continue
    const p = resolve(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name.endsWith('.vue')) out.push(p)
  }
  return out
}

/**
 * 取出文件里的每个 script 块。
 *   ★ 判定关键: 块自己的 lang 属性 ⇒ lang 以 ts 开头 ⇒ 按 TS 解析（合法, 不许误报）。
 * @returns Array<{ lang: string|null; content: string; startLine: number }>  startLine = 块首行在源文件里的行号(1-based)
 */
function extractScriptBlocks(src) {
  const lines = src.split('\n')
  const blocks = []
  const re = /<script\b([^>]*)>/gi
  for (let i = 0; i < lines.length; i++) {
    const m = re.exec(lines[i])
    if (!m) continue
    const attrs = m[1] || ''
    const langMatch = /\blang\s*=\s*["']([^"']+)["']/i.exec(attrs)
    const lang = langMatch ? langMatch[1] : null
    const startLine = i + 1                       // 内容第一行 = 开标签行的下一行
    const body = []
    let j = i + 1
    for (; j < lines.length; j++) {
      if (/<\/script\s*>/i.test(lines[j])) break
      body.push(lines[j])
    }
    blocks.push({ lang, content: body.join('\n'), startLine: startLine })
    i = j
  }
  return blocks
}

/** 判定"这是不是 TS-only 语法"（用于给违规分类, 便于人一眼看懂） */
function classify(message) {
  const m = String(message || '')
  // esbuild 的报错有两种形态: "Unexpected token" 与 "Expected X but found Y" ⇒ 取"找到的那个 token"来判
  const found = /but found\s+"?([^"\s]+)"?/.exec(m)?.[1] || /Unexpected\s+token\s+"?([^"\s]+)"?/.exec(m)?.[1] || ''
  if (found === ':') return 'TS 类型标注'
  if (found === 'as') return 'TS 断言（as）'
  if (found === '<' || found === '!') return 'TS 泛型 / 非空断言'
  if (/Unexpected\s+"?[a-zA-Z_]\w*"?/.test(m)) return 'TS 声明（interface / type / enum / 泛型参数）'
  return 'JS 语法错（多半是 TS-only 语法）'
}

const violations = []
const files = walk(resolve(ROOT, 'frontend/app'))
let checkedBlocks = 0
let tsBlocks = 0
let jsBlocks = 0

for (const file of files) {
  const src = readFileSync(file, 'utf8')
  const rel = relative(ROOT, file)
  for (const block of extractScriptBlocks(src)) {
    if (!block.content.trim()) continue
    checkedBlocks++
    const isTs = !!block.lang && /^tsx?$/i.test(block.lang)
    if (isTs) { tsBlocks++; continue }              // ★ TS 块合法 ⇒ 不许误报
    jsBlocks++
    try {
      // ★ loader=js ⇒ 与 vite 的判定一致（TS-only 语法会在这里报出来）
      esbuild.transformSync(block.content, { loader: 'js', format: 'esm', sourcefile: rel })
    } catch (err) {
      const msg = (err && (err.errors?.[0]?.text || err.message)) || String(err)
      const loc = err && err.errors?.[0]?.location
      // esbuild 的行号是【块内】的行号 ⇒ 换算成源文件行号
      const srcLine = loc ? (block.startLine + loc.line) : block.startLine
      const srcText = (src.split('\n')[srcLine - 1] || '').trim()
      violations.push({
        file: rel,
        line: srcLine,
        column: loc ? loc.column + 1 : 1,
        type: classify(msg),
        text: srcText,
        message: String(msg).split('\n')[0],
      })
    }
  }
}

// ── 输出 ────────────────────────────────────────────────────────────────────
console.log(`[vue-sfc-syntax] 扫了 ${files.length} 个 .vue / ${checkedBlocks} 个 script 块（TS ${tsBlocks} · JS ${jsBlocks}）`)
if (violations.length) {
  console.log(`\n❌ 发现 ${violations.length} 处 JS script 块里的语法违规（多半是 TS-only 语法写进了没有 lang="ts" 的块）:`)
  for (const v of violations) {
    console.log(`  · ${v.file}:${v.line}:${v.column}  [${v.type}]  ${v.text}`)
    console.log(`      ⇒ ${v.message}`)
  }
} else {
  console.log('✅ 无违规')
}
const passed = violations.length === 0 ? 1 : 0
const failed = violations.length === 0 ? 0 : 1
const summary = {
  kind: 'assert-suite',
  mode: 'selected',
  total: 1,
  passed,
  failed,
  env_skipped: 0,
  cases: { passed: passed ? checkedBlocks : 0, failed: violations.length, total: checkedBlocks },
  scripts: [{
    name: 'check-vue-sfc-syntax.mjs',
    status: passed ? 'passed' : 'failed',
    passed: passed ? checkedBlocks : 0,
    failed: violations.length,
    total: checkedBlocks,
    duration_ms: 0,
  }],
  violations,
}
console.log(JSON.stringify(summary))
process.exit(violations.length === 0 ? 0 : 1)
