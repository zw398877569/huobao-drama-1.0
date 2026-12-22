// ★ [piweb] msg-20261221-015 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-storyboard-failure-status-cleared-20261221-015.ts
//
// 背景（2026-12-22 drama40 / ep47 第 12 镜实测）:
//   昨天首帧下载失败 → 后端把 storyboards.status 写成 'failed'（failed-backfill-storyboard）。
//   今天重生成: 图【成功落盘、帧字段也回填】，但 status 仍是 'failed' →
//   前端轮询条件 isImageGenerationFailedStatus(target.status) 一上来就是 true
//   ⇒ 立刻判「生成失败」并退出轮询 ⇒ 用户看到"失败了"，库里图却是好的。
// 本脚本守住:
//   A 成功后清掉失败残留（只清 failed / moderation_blocked，别的状态不动）
//   B 两处回填路径都清（远程下载 + base64）
//   C 必须读【storyboard 自己】的 status（不能拿 image_generations 的 status 顶替）
//   D 清理有日志可查（storyboard-failure-status-cleared）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SVC = readFileSync(resolve(ROOT, 'backend/src/services/image-generation.ts'), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 只清失败残留]')
check('★ 失败状态集合含 failed', /STALE_FAILURE_STATUSES = new Set\(\['failed'/.test(SVC))
check('★ 含 moderation_blocked（两种拼写都覆盖）', /'moderation_blocked', 'moderation-blocked'/.test(SVC))
check('不在集合里 → 直接 return false（不动其它状态）', /if \(!STALE_FAILURE_STATUSES\.has\(cur\)\) return false/.test(SVC))
check('清理后落 pending（新建分镜的常态值）', /set\(\{ status: 'pending', updatedAt: now\(\) \}\)/.test(SVC))

console.log('\n[B 两条回填路径都清]')
check('★ 远程下载路径调用（handleImageComplete）', (SVC.match(/clearStaleStoryboardFailure\(record\.storyboardId\)/g) || []).length >= 2)

console.log('\n[C 读 storyboard 自己的 status]')
check('★ 函数内重新 select storyboards.status', /db\.select\(\{ id: schema\.storyboards\.id, status: schema\.storyboards\.status \}\)/.test(SVC))
check('不再信任调用方传入的 status 参数', !/clearStaleStoryboardFailure\(record\.storyboardId, \(record as any\)\.status\)/.test(SVC))

console.log('\n[D 可观测]')
check('清理动作进 flow-log', /storyboard-failure-status-cleared/.test(SVC))
check('日志带 previousStatus（复盘能看出清的是什么）', /previousStatus: cur/.test(SVC))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
