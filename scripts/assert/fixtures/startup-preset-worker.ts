/**
 * ★ msg-20261204-001 断言用 worker: 在一个【全新的临时 DB】上真跑 applyHuobaoPreset。
 *
 * 为什么要有 worker: backend/src/db/index.ts 在 import 的那一刻就把 DB_PATH 绑死了
 *   → 一个进程只能验一个 DB 状态。主脚本每个 case 起一个子进程 (各自一个临时 DB), 互不污染。
 *
 * 用法 (由 assert-startup-preset-user-disabled.ts 调):
 *   DB_PATH=/tmp/xxx.db npx tsx scripts/assert/fixtures/startup-preset-worker.ts <spec.json> <out.json>
 *
 * ★ 本文件不直接 require('better-sqlite3') —— 它 import 的是 backend/src/** 里的模块,
 *   那些模块的 node_modules 解析从 backend/ 起, 够得到 backend/node_modules。
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { db, schema } from '../../../backend/src/db/index.js'
import { applyHuobaoPreset } from '../../../backend/src/routes/aiConfigs.js'

const specPath = process.argv[2]
const outPath = process.argv[3]
if (!specPath || !outPath) {
  console.error('用法: DB_PATH=<临时库> npx tsx startup-preset-worker.ts <spec.json> <out.json>')
  process.exit(2)
}
const spec = JSON.parse(readFileSync(specPath, 'utf-8'))

// 捕获启动日志 (task-logger 走 console.log)
const logs: string[] = []
const origLog = console.log
console.log = (...args: unknown[]) => {
  logs.push(args.map(a => (typeof a === 'string' ? a : String(a))).join(' '))
}

function snapshot() {
  return db.select().from(schema.aiServiceConfigs).all().map(r => ({
    id: r.id,
    serviceType: r.serviceType,
    provider: r.provider,
    name: r.name,
    baseUrl: r.baseUrl,
    apiKey: r.apiKey,
    model: r.model,
    priority: r.priority,
    isActive: r.isActive,
    settings: r.settings,
    updatedAt: r.updatedAt,
  }))
}

for (const row of spec.seed || []) {
  db.insert(schema.aiServiceConfigs).values({
    serviceType: row.serviceType,
    provider: row.provider,
    name: row.name,
    baseUrl: row.baseUrl,
    apiKey: row.apiKey,
    model: row.model,
    priority: row.priority ?? 0,
    // ★ null 也要能塞进去 (验 is_active 为 NULL 的边界)
    isActive: row.isActive,
    settings: row.settings ?? null,
    createdAt: row.updatedAt || '2026-01-01T00:00:00.000Z',
    updatedAt: row.updatedAt || '2026-01-01T00:00:00.000Z',
  }).run()
}

const before = snapshot()
const results: unknown[] = []
for (const call of spec.calls || [{}]) {
  logs.length = 0
  const result = applyHuobaoPreset(call.apiKey, { overwriteExisting: !!call.overwriteExisting })
  results.push({ call, result, logs: [...logs], after: snapshot() })
}

console.log = origLog
writeFileSync(outPath, JSON.stringify({ spec: { name: spec.name }, before, results }, null, 2))
origLog('worker done:', spec.name)
