#!/usr/bin/env node
/**
 * fix-compact-threshold.mjs —— 把 Codex 的压缩阈值压到目标值（治本 + 兜底两路一起做）
 *
 * ★ 机制真相（2026-12-29 实测；详见知识库 claude-use/agent-ops-scripts.md）：
 *   ① 运行时（codex 0.180.0）认 config.toml 的【顶层键】model_auto_compact_token_limit
 *      实测：`codex -c auto_compact_token_limit=1 login status` → unknown configuration field；
 *            `codex -c model_auto_compact_token_limit=1 login status` → 被接受。
 *      ★ 不认没有 model_ 前缀的 auto_compact_token_limit（12-26 那轮就栽在这个键名上）。
 *   ② config.toml 的 model_catalog_json 指向的是 **relay catalog**
 *      （~/.codex/model-catalogs/relay-*.json），那份文件里每个模型的
 *      auto_compact_token_limit = 0.9 × context_window（Codex++ 生成、会被回写）
 *      ⇒ 只改主 catalog（~/.codex/cc-switch-model-catalog.json）是改了运行时【不读】的文件。
 *   ③ Codex++ 还会按每线程 override 注入 model_context_window / model_auto_compact_token_limit，
 *      其阈值 = floor(override × (catalog 值 ÷ catalog 窗口)) ⇒ catalog 的值也必须一起压。
 *
 * 【本脚本做两件事，缺一不可】
 *   A 治本：~/.codex/config.toml 顶层加/校准 model_auto_compact_token_limit = <limit>
 *   B 兜底：~/.codex/model-catalogs/relay-*.json 与主 catalog 里目标模型的
 *            auto_compact_token_limit 校准到 <limit>
 *            ★ B 会被 Codex++ 回写 ⇒ 必须配排程自愈（launchd com.aicg.codex.compact-threshold）
 *
 * 【绝不碰】config.toml 的 model_catalog_json 指向、任何 [section] 里的键、其它模型字段。
 *
 * 用法：
 *   node scripts/codex-ops/fix-compact-threshold.mjs            # 改（默认 300000）
 *   node scripts/codex-ops/fix-compact-threshold.mjs --check     # 只查不改（退出码 1 = 有偏离）
 *   node scripts/codex-ops/fix-compact-threshold.mjs --limit 400000
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, copyFileSync, renameSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'

const HOME = homedir()
const CONFIG = join(HOME, '.codex', 'config.toml')
const RELAY_DIR = join(HOME, '.codex', 'model-catalogs')
const MAIN_CATALOG = join(HOME, '.codex', 'cc-switch-model-catalog.json')
const DEFAULT_LIMIT = 300000
/** ★ AC3 的目标模型清单：relay catalog 里的大窗模型（阈值必须 ≤ limit） */
const TARGETS = ['MiniMax-M3.1-Flash', 'MiniMax-M3', 'MiniMax-M4', 'DeepSeek-Flash']
/** 判定：名单命中（大小写不敏感，DeepSeek-Flash / deepseek-flash 两种拼法都算）或窗口 ≥1M 的大窗模型
 *  ★ 后半条是【防漏网扩展】：relay-mr4gjbhn.json 里 deepseek-v4-flash/pro 的窗口也是 1048576，
 *    一旦那份文件被启用，同样会按 0.9×窗口 算出 ~943K 阈值 ⇒ 一并压住。 */
function isTarget(m) {
  const slug = String(m?.slug ?? '').toLowerCase()
  if (TARGETS.some((t) => t.toLowerCase() === slug)) return true
  return typeof m?.context_window === 'number' && m.context_window >= 1000000
}

const args = process.argv.slice(2)
const check = args.includes('--check')
const limit = args.includes('--limit') ? Number(args[args.indexOf('--limit') + 1]) : DEFAULT_LIMIT
if (!Number.isFinite(limit) || limit <= 0) {
  console.error('✗ --limit 必须是正整数'); process.exit(2)
}

const stamp = () => new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
const backup = (p) => {
  const b = `${p}.bak-${stamp()}`
  copyFileSync(p, b)
  return b
}

/** 保留原文件的 JSON 缩进风格（relay catalog 是 2 空格） */
function detectIndent(text) {
  const m = text.match(/\n( +)"/)
  return m ? m[1].length : 2
}

function readCatalog(file) {
  const raw = readFileSync(file, 'utf8')
  return { data: JSON.parse(raw), indent: detectIndent(raw) }
}

/** 改一个 catalog 文件里的目标模型阈值 */
function fixCatalog(file, label) {
  if (!existsSync(file)) return { file, label, skipped: '文件不存在', changed: [], kept: [], offenders: [] }
  const { data, indent } = readCatalog(file)
  const models = Array.isArray(data) ? data : (data.models || [])
  const changed = []
  const kept = []
  const offenders = []
  let dirty = false
  for (const m of models) {
    const slug = m?.slug
    if (!isTarget(m)) continue
    const cur = m.auto_compact_token_limit
    if (typeof cur !== 'number' || cur > limit) {
      offenders.push(`${slug}(${cur ?? '缺失'})`)
      if (!check) { m.auto_compact_token_limit = limit; changed.push(`${slug}: ${cur ?? '缺失'} → ${limit}`); dirty = true }
    } else {
      kept.push(`${slug}=${cur}`)
    }
  }
  if (dirty && !check) {
    const bak = backup(file)
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, indent) + '\n', 'utf8')
    renameSync(tmp, file)
    return { file, label, changed, kept, offenders, backup: bak }
  }
  return { file, label, changed, kept, offenders, backup: null }
}

/** 改 config.toml 顶层 model_auto_compact_token_limit（只动顶层键，不动任何 [section]） */
function fixConfig() {
  if (!existsSync(CONFIG)) return { skipped: 'config.toml 不存在', changed: null, current: null }
  const raw = readFileSync(CONFIG, 'utf8')
  const lines = raw.split('\n')
  const KEY = 'model_auto_compact_token_limit'
  const keyRe = new RegExp(`^${KEY}\\s*=`)
  let idx = lines.findIndex((l) => keyRe.test(l))
  let current = null
  if (idx >= 0) {
    const m = lines[idx].match(/=\s*(\d+)/)
    current = m ? Number(m[1]) : null
  }
  const ok = current !== null && current <= limit
  if (ok || check) return { changed: null, current, ok }
  // 顶层键必须落在任何 [section] 之前
  const sectionAt = lines.findIndex((l) => /^\s*\[/.test(l))
  const at = idx >= 0 ? idx : (sectionAt >= 0 ? sectionAt : lines.length)
  const bak = backup(CONFIG)
  if (idx >= 0) lines[idx] = `${KEY} = ${limit}`
  else lines.splice(at, 0, `${KEY} = ${limit}`)
  const tmp = `${CONFIG}.tmp`
  writeFileSync(tmp, lines.join('\n'), 'utf8')
  renameSync(tmp, CONFIG)
  return { changed: `${current ?? '缺失'} → ${limit}`, current, ok: false, backup: bak }
}

function main() {
  console.log(`【压缩阈值校准】limit=${limit} 模式=${check ? '只查' : '改'}  目标模型=${TARGETS.join(', ')}`)
  const results = []
  results.push(fixCatalog(MAIN_CATALOG, '主 catalog'))
  if (existsSync(RELAY_DIR)) {
    for (const f of readdirSync(RELAY_DIR).filter((x) => /^relay-.*\.json$/.test(x)).sort()) {
      results.push(fixCatalog(join(RELAY_DIR, f), 'relay catalog'))
    }
  } else {
    results.push({ file: RELAY_DIR, label: 'relay catalog 目录', skipped: '目录不存在', changed: [], kept: [], offenders: [] })
  }
  const cfg = fixConfig()

  let pending = 0
  for (const r of results) {
    const name = r.file.replace(HOME, '~')
    if (r.skipped) { console.log(`  · ${r.label} ${name}：${r.skipped}`); continue }
    const bad = r.offenders?.length ?? 0
    if (bad) pending++
    console.log(`  ${bad ? '✗' : '✓'} ${r.label} ${name}` +
      (r.kept?.length ? `｜已达标：${r.kept.join(', ')}` : '') +
      (bad ? `｜偏离：${r.offenders.join(', ')}` : '') +
      (r.changed?.length ? `｜已改：${r.changed.join('; ')}` : '') +
      (r.backup ? `｜备份 ${r.backup.split('/').pop()}` : ''))
  }
  if (cfg.skipped) console.log(`  · config.toml：${cfg.skipped}`)
  else console.log(`  ${cfg.ok ? '✓' : '✗'} config.toml 顶层 model_auto_compact_token_limit = ${cfg.current ?? '缺失'}（目标 ≤ ${limit}）` +
    (cfg.changed ? `｜已改 ${cfg.changed}｜备份 ${cfg.backup.split('/').pop()}` : ''))
  if (!cfg.ok) pending++

  console.log(`小结: 待修 ${pending} 项｜${check ? '只查未改' : '已按上表校准'}`)
  process.exit(pending > 0 && check ? 1 : 0)
}

main()
