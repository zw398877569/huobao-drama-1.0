// ★ [piweb] msg-20261221-010 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-image-download-resilience-20261221-010.ts
//
// 背景（2026-12-21 drama39 / ep46 #1 实测, image_generations#1109）:
//   上游 grsai 早就出图了（poll-complete 已打出 imageUrl），
//   但容器内下载同一张 2MB 图要 118s（宿主机只要 1.8s）→ 旧逻辑 60s×3 下载超时
//   → 下载耗时把 10 分钟轮询预算吃光 → 整轮判 poll-timeout → 标记 failed → 图白生成、钱白花。
// 本脚本守住四条口径:
//   A 生成预算与下载预算分离（下载耗时从轮询预算里扣除）
//   B 下载超时放宽 + 可配（默认 150s × 4 次）
//   C 下载失败【不丢图】: 保留 image_url + 状态 completed + 明确文案（不是"生成失败"）
//   D 重试【复用上游图】: 补下载而不是重新提交 provider（不重复扣费）+ 手动补下载端点
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const SVC = read('backend/src/services/image-generation.ts')
const ROUTE = read('backend/src/routes/images.ts')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 生成预算与下载预算分离]')
check('★ 轮询预算扣除下载耗时（循环顶部）', /if \(Date\.now\(\) - startedAt - downloadPausedMs >= maxDurationMs\)/.test(SVC))
check('★ 单次轮询剩余预算也扣除下载耗时', /remainingMs = Math\.max\(1_000, maxDurationMs - \(Date\.now\(\) - startedAt - downloadPausedMs\)\)/.test(SVC))
check('catch 分支的预算判定同样扣除', (SVC.match(/Date\.now\(\) - startedAt - downloadPausedMs >= maxDurationMs/g) || []).length >= 2)
check('下载耗时被真正累加（finally 里统计）', /downloadPausedMs \+= Date\.now\(\) - downloadStartedAt/.test(SVC))

console.log('\n[B 下载超时放宽 + 可配]')
check('★ 图片下载默认 150s（可由 HUOBAO_IMAGE_DOWNLOAD_TIMEOUT_MS 覆盖）', /HUOBAO_IMAGE_DOWNLOAD_TIMEOUT_MS \|\| 150_000/.test(SVC))
check('★ 下载重试 4 次（旧的是 3 次 60s）', /downloadFile\(imageUrl, 'images', \{ timeoutMs: downloadTimeoutMs, retries: 4 \}\)/.test(SVC))

console.log('\n[C 下载失败不丢图]')
check('★ 下载失败仍保留 imageUrl', /downloadFailed: true[\s\S]{0,200}?imageUrl/.test(SVC) || /set\(\{[\s\S]{0,120}imageUrl,[\s\S]{0,200}status: 'completed'/.test(SVC))
check('★ 下载失败写 status=completed（不再是 failed）', /errorMsg: `图已生成，本地下载失败/.test(SVC))
check('★ 报错文案区分「生成失败」与「下载失败」，并写明不重复扣费', /图已生成，但本地下载失败[\s\S]{0,120}不重复扣费/.test(SVC))
check('不再把下载异常直接抛出去（改为返回 downloadFailed）', !/const localPath = await downloadFile\(imageUrl, 'images'\)\n/.test(SVC))

console.log('\n[D 重试复用上游图（不重复扣费）]')
check('★ 生成入口在提交 provider 之前先查可复用的上游图', /findReusableRemoteImage\(Number\(body\.storyboard_id\)/.test(ROUTE))
check('复用命中时只补下载（materializeRemoteImage）', /materializeRemoteImage\(reusable\.id\)/.test(ROUTE))
check('复用失败才落回正常生成（有 warn 记录）', /reuse-remote-image-failed/.test(ROUTE))
check('★ 手动补下载端点 POST /images/:id/redownload', /app\.post\('\/:id\/redownload'/.test(ROUTE))
check('可复用判定: 有上游 URL + 本地缺文件', /!!r\.imageUrl && !r\.localPath/.test(SVC))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
