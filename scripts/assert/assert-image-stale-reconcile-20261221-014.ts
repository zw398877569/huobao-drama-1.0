// ★ [piweb] msg-20261221-014 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-image-stale-reconcile-20261221-014.ts
//
// 背景（2026-12-22 实测）: 服务重启/请求中断会留下 status='processing' 的生图行,
//   它们再也不会推进 → 前端永远显示"生成中"（线上曾有 2026-11-16 / 12-15 两条僵尸）。
// 本脚本守住:
//   A 判定口径: 只有 processing/pending 且超 30 分钟才判僵尸; 刚刚开始/已完成/时间戳坏掉都不动
//   B 函数存在且是纯的（传入 nowMs 可断言）
//   C 路由惰性对账: GET /images 里调用（无定时器/无额外进程）+ 有 warn 日志
//   D 文案: 明确"任务中断/可重试"，不会诱导用户重复扣费
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  isStaleProcessing, STALE_PROCESSING_MS, STALE_PROCESSING_MESSAGE,
} from '../../backend/src/services/image-task-reconcile.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const NOW = Date.parse('2026-12-22T09:00:00.000Z')
const iso = (msAgo: number) => new Date(NOW - msAgo).toISOString()
const MIN = 60_000

console.log('[A 僵尸判定口径]')
check('阈值 = 30 分钟', STALE_PROCESSING_MS === 30 * MIN)
check('★ 31 分钟前的 processing → 僵尸', isStaleProcessing({ status: 'processing', updatedAt: iso(31 * MIN) }, NOW))
check('★ 29 分钟前的 processing → 不是（可能真的还在跑）', !isStaleProcessing({ status: 'processing', updatedAt: iso(29 * MIN) }, NOW))
check('pending 同样适用', isStaleProcessing({ status: 'pending', updatedAt: iso(60 * MIN) }, NOW))
check('completed 永不判僵尸', !isStaleProcessing({ status: 'completed', updatedAt: iso(600 * MIN) }, NOW))
check('failed 永不判僵尸', !isStaleProcessing({ status: 'failed', updatedAt: iso(600 * MIN) }, NOW))
check('没有时间戳 → 不判（宁可放过）', !isStaleProcessing({ status: 'processing' }, NOW))
check('时间戳坏掉 → 不判', !isStaleProcessing({ status: 'processing', updatedAt: 'not-a-date' }, NOW))
check('updatedAt 缺失时退回 createdAt', isStaleProcessing({ status: 'processing', createdAt: iso(45 * MIN) }, NOW))
check('Date 对象也支持', isStaleProcessing({ status: 'processing', updatedAt: new Date(NOW - 40 * MIN) }, NOW))

console.log('\n[B 文案]')
check('★ 文案说"任务中断/可重试"，不说"生成失败"', /任务中断/.test(STALE_PROCESSING_MESSAGE) && /可点重试|可重试/.test(STALE_PROCESSING_MESSAGE))
check('不诱导重复扣费（注明不一定已扣费）', /不一定已扣费/.test(STALE_PROCESSING_MESSAGE))

console.log('\n[C 路由惰性对账]')
{
  const ROUTE = read('backend/src/routes/images.ts')
  check('★ GET /images 列表里调用对账', /app\.get\('\/'[\s\S]{0,400}reconcileStaleImageTasks\(/.test(ROUTE))
  check('支持按 episode/drama 过滤', /episodeId: c\.req\.query\('episode_id'\)/.test(ROUTE) && /dramaId: c\.req\.query\('drama_id'\)/.test(ROUTE))
  check('对账结果进 warn 日志', /stale-task-reconciled/.test(ROUTE))
  const SVC = read('backend/src/services/image-task-reconcile.ts')
  check('★ 对账失败不影响列表请求（try/catch 返回 0）', /catch[\s\S]{0,200}return 0/.test(SVC))
  check('只改这几类状态，不动别的', /status !== 'processing' && status !== 'pending'/.test(SVC))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
