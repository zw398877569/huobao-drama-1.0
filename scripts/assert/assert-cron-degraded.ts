// ★ msg-20261201-007 T2 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-cron-degraded.ts
//   ★ 纯函数 + 源码断言, 不连数据库/不发请求
/**
 * ★ msg-20261201-007 T2 离线断言组: cron_runs 记录【本次跑是否残缺】
 *   A 取值归一: true/false → 1/0, 缺省 → null (★ 绝不当 false)   → T2-AC1/AC3
 *   B 读出: 1/0/NULL → true/false/null (存量行 = null = 没标记过) → T2-AC4
 *   C 字段有没有传 (区分"没传"与"传了 null")                     → T2-AC7
 *   D 加列走 ensureColumn 且【不回填存量行】                       → do_not_touch
 *   E 接口两处都认这个字段 (POST + PATCH)                         → T2-AC2/AC7
 *   F 前端能区分残缺的跑与正常的跑                                → T2-AC5
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  degradedForRead,
  hasDegradedField,
  normalizeDegradedFlag,
} from '../../backend/src/services/cron-degraded.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

function findRepoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, 'frontend/app/pages/drama'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}

// ── A 取值归一 ───────────────────────────────────────────────
group('A 取值归一 (缺省不当 false)')
{
  check('A1 true → 1', normalizeDegradedFlag(true) === 1)
  check('A2 false → 0', normalizeDegradedFlag(false) === 0)
  check('A3 undefined → null', normalizeDegradedFlag(undefined) === null)
  check('A4 null → null', normalizeDegradedFlag(null) === null)
  check('A5 数字 1 → 1', normalizeDegradedFlag(1) === 1)
  check('A6 数字 0 → 0', normalizeDegradedFlag(0) === 0)
  check('A7 乱值 → null', normalizeDegradedFlag('yes') === null)
}

// ── B 读出 ───────────────────────────────────────────────────
group('B 读出 (存量行 = null)')
{
  check('B1 1 → true', degradedForRead(1) === true)
  check('B2 0 → false', degradedForRead(0) === false)
  check('B3 null → null', degradedForRead(null) === null)
  check('B4 undefined → null', degradedForRead(undefined) === null)
}

// ── C 字段有没有传 ───────────────────────────────────────────
group('C 有没有传这个字段')
{
  check('C1 传了 → true', hasDegradedField({ degraded: true }))
  check('C2 传了 null → true', hasDegradedField({ degraded: null }))
  check('C3 没传 → false', hasDegradedField({ status: 'success' }) === false)
  check('C4 空 body → false', hasDegradedField({}) === false)
}

// ── D 加列 ───────────────────────────────────────────────────
group('D 加列走 ensureColumn (存量行不回填)')
{
  const root = findRepoRoot()
  const db = readFileSync(resolve(root, 'backend/src/db/index.ts'), 'utf-8')
  const schema = readFileSync(resolve(root, 'backend/src/db/schema.ts'), 'utf-8')
  check('D1 db/index.ts 用 ensureColumn 加列', db.includes("ensureColumn('cron_runs', 'degraded', 'INTEGER')"))
  check('D2 列定义没有 DEFAULT (存量行保持 NULL)', !/ensureColumn\('cron_runs', 'degraded', '[^']*DEFAULT/.test(db))
  check('D3 schema 里有 degraded 列', schema.includes("degraded: integer('degraded')"))
}

// ── E 接口两处都认 ───────────────────────────────────────────
group('E POST / PATCH / GET 都认这个字段')
{
  const route = readFileSync(resolve(findRepoRoot(), 'backend/src/routes/cron.ts'), 'utf-8')
  check('E1 POST 解构 body.degraded', route.includes('normalizeDegradedFlag(body.degraded)'))
  check('E2 POST 落库 degraded', /insert\(schema\.cronRuns\)[\s\S]{0,400}degraded,/.test(route))
  check('E3 PATCH 判断有没有传', route.includes('hasDegradedField(body)'))
  check('E4 PATCH 把它写进 set()', route.includes('...degradedPatch,'))
  check('E5 PATCH 回读库里真实值', route.includes('degraded: degradedForRead(after?.degraded)'))
  check('E6 GET 列表透出', route.includes('degraded: degradedForRead(r.degraded)'))
  check('E7 GET 详情透出', route.includes('degraded: degradedForRead(row.degraded)'))
  check('E8 stats 里统计残缺次数', route.includes('stats.degraded = '))
}

// ── F 前端 ───────────────────────────────────────────────────
group('F 前端能区分残缺的跑')
{
  const page = readFileSync(resolve(findRepoRoot(), 'frontend/app/pages/tasks.vue'), 'utf-8')
  check('F1 行里有残缺徽标', page.includes('r.degraded === true') && page.includes('tag-degraded'))
  check('F2 有残缺汇总提示', page.includes('degradedRunCount'))
  check('F3 null 不当成残缺', page.includes('r?.degraded === true'))
}

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail > 0) process.exit(1)
