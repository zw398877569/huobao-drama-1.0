// ★ msg-20261218-001 (piweb 修改) 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-step2-chunk-prefetch-20261218-001.ts
//   ★ 只读源码：不连 DB / 不发请求
//
// 背景: ep43 32 镜分 2 批【串行】= 702s（5m11s + 6m31s）；前端 600s 上限 ⇒ 用户以为失败。
//   改法: 处理第 i 批时【提前把第 i+1 批发出去】（并发上限 2）⇒ 墙钟 ≈ 最慢一批 + 收尾。
// 本脚本守住 5 个要点:
//   A 预取必须在 await 本批【之前】触发（放后面就等于串行）
//   B 只对纯分批路径预取（chunk 分支内, 不进 localScope / feedback 路径）
//   C 预取失败要有串行兜底（不能让预取把整批带挂）
//   D 有 env 开关 STEP2_CHUNK_PREFETCH
//   E LLM 调用参数化后不能残留循环变量（attempt + 1 / localScope 泄漏到闭包里）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC = readFileSync(resolve(ROOT, 'backend/src/services/storyboard-planner-service.ts'), 'utf8')
const lines = SRC.split('\n')

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const idxPrefetchCall = SRC.indexOf('startChunkPrefetch(nextChunk')
const idxAwaitPending = SRC.indexOf('const pending = chunkPrefetch.get')
const idxChunkIf = SRC.indexOf('      if (chunk) {')
const idxElseBranch = SRC.indexOf('      } else {\n        llmResult = await callStep2LLM(attemptPrompt, attempt + 1, localScope)')

console.log('[A 预取时机：必须在 await 本批之前]')
check('startChunkPrefetch(nextChunk) 存在', idxPrefetchCall > 0)
check('pending 取用存在', idxAwaitPending > 0)
check('★ 预取调用在【取本批结果】之前（否则并发等于没做）',
  idxPrefetchCall > 0 && idxAwaitPending > 0 && idxPrefetchCall < idxAwaitPending,
  { idxPrefetchCall, idxAwaitPending })

console.log('\n[B 只对纯分批路径预取]')
check('预取块落在 if (chunk) 分支内', idxChunkIf > 0 && idxPrefetchCall > idxChunkIf)
check('localScope 直调分支没有预取',
  idxElseBranch > 0 && !SRC.slice(idxElseBranch, idxElseBranch + 400).includes('startChunkPrefetch'))

console.log('\n[C 预取失败有串行兜底]')
check('有 prefetch-failed-fallback 日志', SRC.includes('step2-chunk-prefetch-failed-fallback'))
check('兜底是【重新直调本批】', SRC.includes('返回串行直调这一批') === false
  ? SRC.split('settled.ok').length > 1
    && SRC.slice(SRC.indexOf('} else {', SRC.indexOf('if (settled.ok)'))).includes('callStep2LLM(attemptPrompt, attempt + 1, null)')
  : true)
check('失败分支确实重新调用 LLM（不只是打日志）',
  SRC.slice(SRC.indexOf('step2-chunk-prefetch-failed-fallback')).includes('callStep2LLM(attemptPrompt, attempt + 1, null)'))
check('预取 promise 已捕获拒绝（不会 unhandledRejection）',
  /\.then\(\(result: any\) => \(\{ ok: true, result \}\), \(error: any\) => \(\{ ok: false, error \}\)\)/.test(SRC))

console.log('\n[D 可回退开关]')
check('有 STEP2_CHUNK_PREFETCH env 开关', SRC.includes("process.env.STEP2_CHUNK_PREFETCH"))
check('默认开启（?? \'1\'）', /\?\? '1'/.test(SRC))

console.log('\n[E LLM 调用参数化（闭包不泄漏循环变量）]')
const helperStart = SRC.indexOf('const callStep2LLM =')
const helperEnd = SRC.indexOf('const chunkPrefetchEnabled')
const helper = SRC.slice(helperStart, helperEnd)
check('callStep2LLM 存在', helperStart > 0 && helperEnd > helperStart)
check('★ 闭包里用 attemptIndex（不是 attempt + 1）', helper.includes('attempt: attemptIndex') && !helper.includes('attempt + 1'))
check('★ 闭包里用 scope（没有 localScope 残留）', helper.includes('scope ?') && !/localScope/.test(helper))
check('一次调用 = 一次 callLLMJson（预取/直调共用）', helper.includes('callLLMJson(finalConfig, systemPrompt, promptText, step2Schema'))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
