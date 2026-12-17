// ★ msg-20261217-010 (piweb 修改) 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-step2-timeouts-20261217-010.ts
//   ★ 只读源码：不连 DB / 不发请求
//
// 背景 (2026-12-17 ep43 实测): step2 后端总耗时 702s (32 镜分 2 批串行, qwen3.8-max),
//   而前端单次请求超时是 600s ⇒ 前端先报失败, 后端 60 秒后成功 200 ⇒ 用户以为拆解挂了, 数据其实已落库。
//   chunk2 单批 391s, 离后端 420s 的 abort 只差 29s 余量。
// 本脚本守住两条下限, 防止以后又被改小:
//   A 前端三个 step 的请求超时 >= 1800s
//   B 后端单次 LLM 调用超时 >= 900s
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const FE = read('frontend/app/composables/useStoryboardPlanner.ts')
const BE = read('backend/src/services/storyboard-planner-service.ts')

console.log('[A 前端 step1/2/3 请求超时]')
const feTimeouts = [...FE.matchAll(/timeout:\s*([\d_]+)/g)].map(m => Number(m[1].replace(/_/g, '')))
check('三个 step 都有显式超时', feTimeouts.length === 3, feTimeouts)
check('★ 每个都 >= 1800s (30min)', feTimeouts.length === 3 && feTimeouts.every(t => t >= 1_800_000), feTimeouts)
check('不再有 600_000 的旧值', !feTimeouts.includes(600_000), feTimeouts)

console.log('\n[B 后端单次 LLM 调用超时]')
const beTimeouts = [...BE.matchAll(/AbortSignal\.timeout\(([\d_]+)\)/g)].map(m => Number(m[1].replace(/_/g, '')))
check('有 AbortSignal 超时设置', beTimeouts.length > 0, beTimeouts)
check('★ 每个都 >= 900s (15min)', beTimeouts.every(t => t >= 900_000), beTimeouts)
check('后端超时不小于前端（否则前端等到的只会是网络错误）', beTimeouts.every(t => t <= Math.max(...feTimeouts)), { beTimeouts, feTimeouts })

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
