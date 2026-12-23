// ★ [piweb] msg-20261222-018 离线断言
//   cd backend && npx tsx ../scripts/assert/assert-image-inflight-idempotent-20261222-018.ts
//
// 事故（2026-12-23 ep48 帧图批量）:
//   provider 出图慢（实测 #3 首帧 5分12秒）⇒ 前端只等 4 分钟(120×2s) ⇒ 判"等待超时"
//   ⇒ 用户点重试 ⇒ 同一帧生成两次（1174 processing + 1175 completed）⇒ 重复扣费。
//   UI 又把「依赖没就绪」的 9 张算进"失败" ⇒ 显示"0 成功 10 失败", 误导。
// 修法:
//   A 后端幂等: 同 storyboard+frame_type 有 processing(≤15min) ⇒ 直接返回那条记录, 不再提交 provider
//   B 前端等待窗口 4min → 10min（与后端 poll 上限一致）
//   C UI 分开显示：真失败 / 因依赖跳过
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 后端幂等（防重复扣费）]')
{
  const R = read('backend/src/routes/images.ts')
  check('★ 生成前查同帧 processing', /eq\(schema\.imageGenerations\.frameType, String\(body\.frame_type\)\),\s*\n\s*eq\(schema\.imageGenerations\.status, 'processing'\)/.test(R))
  check('★ 命中则直接返回旧记录（未调 provider）', /generate-idempotent-reuse/.test(R) && /return created\(c, inflight\)/.test(R))
  check('窗口 15 分钟（僵尸任务由 reconcile 30 分钟兜底）', /15 \* 60 \* 1000/.test(R))
  check('drizzle 依赖已导入 and/desc', /import \{[^}]*\band\b[^}]*\} from 'drizzle-orm'/.test(R) && /import \{[^}]*\bdesc\b[^}]*\} from 'drizzle-orm'/.test(R))
}

console.log('\n[B 前端等待窗口 10 分钟]')
{
  const FE = read('frontend/app/composables/useImageGeneration.ts')
  check('★ genShotFrame 轮询传 300 次（×2s = 10min）', /\}, 300\)\n\s*\/\/ ★ Sprint 38/.test(FE))
  check('有注释说明与后端 600s 对齐', /与后端 poll 上限 600s 一致/.test(FE))
}

console.log('\n[C UI 分开「失败」与「依赖跳过」]')
{
  const COMP = read('frontend/app/composables/useImageGeneration.ts')
  check('★ 派生 batchShotRealFailures（reason≠依赖没就绪）', /batchShotRealFailures = computed\(\(\) => batchShotFailures\.value\.filter\(f => f\.reason !== '依赖没就绪'\)\)/.test(COMP))
  check('★ 派生 batchShotSkipped（reason=依赖没就绪）', /batchShotSkipped = computed\(\(\) => batchShotFailures\.value\.filter\(f => f\.reason === '依赖没就绪'\)\)/.test(COMP))
  check('两个计数都导出', /batchShotRealFailures, batchShotSkipped/.test(COMP))
  const VUE = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
  check('★ 页面解构并使用', /batchShotRealFailures, batchShotSkipped/.test(VUE) && /张因依赖跳过/.test(VUE))
  check('不再用 batchShotFailed 单一口径显示', !/\{\{ batchShotFailed \}\} 张失败/.test(VUE))
  check('重试按钮文案改为「重试未完成的」', /重试未完成的 \{\{ batchShotFailures\.length \}\}/.test(VUE))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
