/**
 * ★ msg-20260729-017: 压缩阈值（auto_compact_token_limit）校准断言
 *
 * 【为什么需要】
 *   config.toml 的 model_catalog_json 指向的是 **relay catalog**（relay-*.json），
 *   那份里的阈值 = 0.9 × context_window（Codex++ 生成、会被回写）⇒ 12-26 写进主 catalog 的
 *   300k 运行时根本不读。⇒ 必须同时盯：relay catalog 的 per-model 值 + config.toml 的顶层
 *   model_auto_compact_token_limit（运行时真正认的治本口径）。
 *
 * 【口径】
 *   - 目标模型：MiniMax-M3.1-Flash / MiniMax-M3 / MiniMax-M4 / DeepSeek-Flash（relay 侧大窗模型）
 *   - 判据：auto_compact_token_limit ≤ 300000；缺失（= 被算成 0.9×窗口）也判红
 *   - 本机专用：依赖 ~/.codex 下的本机配置 ⇒ CI 容器里没有这些路径 ⇒ 走编排层机机豁免
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const HOME = homedir()
const CONFIG = join(HOME, '.codex', 'config.toml')
const RELAY_DIR = join(HOME, '.codex', 'model-catalogs')
const MAIN_CATALOG = join(HOME, '.codex', 'cc-switch-model-catalog.json')
const LIMIT = 300000
const TARGETS = ['MiniMax-M3.1-Flash', 'MiniMax-M3', 'MiniMax-M4', 'DeepSeek-Flash']
/** 名单（大小写不敏感）或窗口 ≥1M 的大窗模型都要压住 —— 后半条是防漏网扩展 */
function isTarget(m: any): boolean {
  const slug = String(m?.slug ?? '').toLowerCase()
  if (TARGETS.some((t) => t.toLowerCase() === slug)) return true
  return typeof m?.context_window === 'number' && m.context_window >= 1000000
}

function relayFiles(): string[] {
  if (!existsSync(RELAY_DIR)) return []
  return readdirSync(RELAY_DIR).filter((f) => /^relay-.*\.json$/.test(f)).sort().map((f) => join(RELAY_DIR, f))
}

function readModels(file: string): any[] {
  const d = JSON.parse(readFileSync(file, 'utf8'))
  return Array.isArray(d) ? d : (d.models || [])
}

function main() {
  // ★ 本机专用断言: A1 relay catalog 的目标模型阈值已校准到 ≤300000 | 依赖路径: $HOME/.codex/model-catalogs | 原因: 压缩阈值是本机 Codex 配置（CI 容器内无 ~/.codex，且 relay catalog 由本机 Codex++ 生成）
  // ★ 本机专用断言: A2 config.toml 顶层 model_auto_compact_token_limit 已设且 ≤300000 | 依赖路径: $HOME/.codex/config.toml | 原因: 压缩阈值治本口径是本机 Codex 运行时配置（CI 容器内无 ~/.codex）
  // ★ 本机专用断言: A3 config.toml 的 model_catalog_json 仍指向 relay catalog（不许改指向） | 依赖路径: $HOME/.codex/config.toml | 原因: 本机 Codex 运行时配置（CI 容器内无 ~/.codex）
  // ★ 本机专用断言: A4 主 catalog 的 M3.1-Flash 阈值仍是 300000（12-26 那轮别退回去） | 依赖路径: $HOME/.codex/cc-switch-model-catalog.json | 原因: 本机 Codex 模型目录（CI 容器内无 ~/.codex）

  const relays = relayFiles()
  if (!existsSync(RELAY_DIR) || !existsSync(CONFIG)) {
    console.log('  ⊘ 本机无 ~/.codex 配置（CI 环境）⇒ 跳过本组断言')
    console.log(`结果: ${pass} 通过 / ${fail} 失败`)
    process.exit(0)
  }

  group('A 压缩阈值校准（AC3）')
  const offenders: any[] = []
  for (const f of relays) {
    for (const m of readModels(f)) {
      if (!isTarget(m)) continue
      const v = m.auto_compact_token_limit
      if (typeof v !== 'number' || v > LIMIT) {
        offenders.push({ 文件: f.replace(HOME, '~'), 模型: m.slug, 当前值: v ?? '缺失（= 被算成 0.9×窗口）', 期望: `≤ ${LIMIT}` })
      }
    }
  }
  check('A1 relay catalog 的目标模型阈值已校准到 ≤300000', offenders.length === 0, offenders)

  const cfg = readFileSync(CONFIG, 'utf8')
  const m = cfg.match(/^\s*model_auto_compact_token_limit\s*=\s*(\d+)/m)
  const topVal = m ? Number(m[1]) : null
  check('A2 config.toml 顶层 model_auto_compact_token_limit 已设且 ≤300000', topVal !== null && topVal <= LIMIT,
    { 当前值: topVal ?? '缺失', 期望: `≤ ${LIMIT}` })

  const mm = cfg.match(/^\s*model_catalog_json\s*=\s*"([^"]+)"/m)
  const pointed = mm ? mm[1] : ''
  check('A3 config.toml 的 model_catalog_json 仍指向 relay catalog（不许改指向）', /model-catalogs\/relay-.*\.json$/.test(pointed),
    { 当前指向: pointed, 期望: '~/.codex/model-catalogs/relay-*.json' })

  if (existsSync(MAIN_CATALOG)) {
    const main = readModels(MAIN_CATALOG).find((m) => m?.slug === 'MiniMax-M3.1-Flash')
    const v = main?.auto_compact_token_limit
    check('A4 主 catalog 的 M3.1-Flash 阈值仍是 300000（12-26 那轮别退回去）', v === LIMIT, { 当前值: v ?? '缺失', 期望: LIMIT })
  } else {
    check('A4 主 catalog 的 M3.1-Flash 阈值仍是 300000（12-26 那轮别退回去）', false, { 当前值: '主 catalog 不存在', 期望: LIMIT })
  }

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  process.exit(fail > 0 ? 1 : 0)
}

main()
