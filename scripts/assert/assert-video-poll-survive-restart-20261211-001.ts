/**
 * ★ msg-20261211-001 断言 —— 视频轮询必须扛住部署重启
 *   (重启接管 + 周期性兜底对账 + 手动重查 + 轮询上限放宽)
 *
 *   cd backend && npx tsx ../scripts/assert/assert-video-poll-survive-restart-20261211-001.ts
 *
 * 【现象】用户 2026-12-11 10:2x 实机: 『我早上生成了 23 和 27 的视频，在三方平台看已经成功生成了，
 *   怎么我项目里还没有显示成功？项目我也刷新了』。
 *   ★ 根因: 视频轮询是【进程内 in-process 循环】(services/video-generation.ts 的 pollVideoTask,
 *     由 generateVideo 拉起) ⇒ 09:36:33 CI 重建容器把 09:33 提交的两个任务的轮询杀掉
 *     ⇒ provider 侧 09:45/09:49 成功, 项目这边再没人去查; GET /videos/:id 只读本地库 ⇒ 刷新无用。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求 (纯函数 + 源码级断言)。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  selectRecoverableVideoRows,
  selectHistoricalZombieRows,
  isVideoRowInFlight,
  videoRowTimestampMs,
  videoRowAgeMs,
  claimVideoTask,
  releaseVideoTask,
  isVideoTaskClaimed,
  DEFAULT_STALE_VIDEO_MS,
  DEFAULT_VIDEO_BUDGET_MS,
} from '../../backend/src/services/video-poll-recovery.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const recSrc = read('backend/src/services/video-poll-recovery.ts')
const vgSrc = read('backend/src/services/video-generation.ts')
const routeSrc = read('backend/src/routes/videos.ts')
const indexSrc = read('backend/src/index.ts')
const apiSrc = read('frontend/app/composables/useApi.ts')
const fgSrc = read('frontend/app/composables/useVideoGeneration.ts')
const epSrc = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const specSrc = read('docs/video-task-status.md')

/* ── 生产库真实在飞行 (PM 单硬证据, 逐字) ─────────────────────────────── */
const ROW_363 = {
  id: 363,
  status: 'processing',
  taskId: '149b899b-fecc-4ab7-94a1-609a8bd25c4e',
  provider: 'autodl-comfyui',
  createdAt: '2026-12-11T01:32:59.000Z',
  updatedAt: '2026-12-11T01:33:04.000Z',
}
const ROW_364 = {
  id: 364,
  status: 'processing',
  taskId: '441679ad-ee97-493f-88a5-e35170e2b6c3',
  provider: 'autodl-comfyui',
  createdAt: '2026-12-11T01:33:01.000Z',
  updatedAt: '2026-12-11T01:33:06.000Z',
}
/* 历史僵尸行 (库里有 15 条长期 processing, 最老的到 2026-07-11) */
const ROW_ZOMBIE = {
  id: 1,
  status: 'processing',
  taskId: 'zombie-task-2026-07-11',
  provider: 'autodl-comfyui',
  createdAt: '2026-07-11T03:00:00.000Z',
  updatedAt: '2026-07-11T03:00:00.000Z',
}
const ROW_DONE = { id: 2, status: 'completed', taskId: 'done-task', updatedAt: '2026-12-11T01:40:00.000Z' }
const ROW_FAILED = { id: 3, status: 'failed', taskId: 'failed-task', updatedAt: '2026-12-11T01:40:00.000Z' }
const ROW_NO_TASK = { id: 4, status: 'processing', taskId: null, updatedAt: '2026-12-11T01:40:00.000Z' }
const ROW_FRESH = { id: 5, status: 'processing', taskId: 'fresh-task', updatedAt: '2026-12-11T01:39:30.000Z' }

/** 容器重建之后 (09:36:33 本地 = 01:36:33Z) 的一个观察时刻 */
const NOW = Date.parse('2026-12-11T01:40:00.000Z')

async function main() {
  // ── A 纯函数判定 (AC1) ────────────────────────────────────────────────
  group('A 接管判定是纯函数 (AC1)')

  check('A1 判定模块零 import (可离线断言)',
    !/^\s*import\s/m.test(recSrc), recSrc.slice(0, 200))
  check('A2 processing + 有 task_id ⇒ 在飞',
    isVideoRowInFlight(ROW_363) === true)
  check('A3 completed / failed ⇒ 不在飞',
    isVideoRowInFlight(ROW_DONE) === false && isVideoRowInFlight(ROW_FAILED) === false)
  check('A4 没有 task_id ⇒ 不在飞',
    isVideoRowInFlight(ROW_NO_TASK) === false)

  check('A5 updatedAt (ISO 文本) 能解析成毫秒',
    videoRowTimestampMs(ROW_363) === Date.parse('2026-12-11T01:33:04.000Z'))
  check('A6 年龄按 now - updatedAt 算',
    videoRowAgeMs(ROW_363, NOW) === NOW - Date.parse('2026-12-11T01:33:04.000Z'))

  const recoverable = selectRecoverableVideoRows(
    [ROW_363, ROW_364, ROW_ZOMBIE, ROW_DONE, ROW_FAILED, ROW_NO_TASK, ROW_FRESH],
    { now: NOW },
  )
  const recoverableIds = recoverable.map((r: any) => r.id)
  check('A7 被杀掉的 363/364 两条 ⇒ 入接管集合 (重启即接管)',
    recoverableIds.includes(363) && recoverableIds.includes(364), recoverableIds)
  check('A8 completed / failed / 无 task_id ⇒ 不入集合',
    !recoverableIds.includes(2) && !recoverableIds.includes(3) && !recoverableIds.includes(4),
    recoverableIds)
  check('A9 刚更新的行 (进程内轮询还活着) ⇒ 不入集合 (不抢活)',
    !recoverableIds.includes(5), recoverableIds)
  check('A10 历史僵尸行 (2026-07-11) ⇒ 不入自动处理集合 (AC6 未获用户点头)',
    !recoverableIds.includes(1), recoverableIds)

  const zombies = selectHistoricalZombieRows([ROW_ZOMBIE, ROW_363], { now: NOW })
  check('A11 历史僵尸行可单独识别 (只报数, 不自动写)',
    zombies.length === 1 && zombies[0].id === 1, zombies.map((z: any) => z.id))

  check('A12 陈旧阈值 = 3 分钟 (PM 单口径)',
    DEFAULT_STALE_VIDEO_MS === 3 * 60 * 1000, DEFAULT_STALE_VIDEO_MS)
  check('A13 任务总预算 = 2 小时 (覆盖 provider 排队 8m26s + 推理 4m)',
    DEFAULT_VIDEO_BUDGET_MS === 120 * 60 * 1000, DEFAULT_VIDEO_BUDGET_MS)

  // 幂等: 同一 task_id 只能有一个轮询者
  const claimKey = 'assert-task-exclusive'
  const c1 = claimVideoTask(claimKey)
  const c2 = claimVideoTask(claimKey)
  check('A14 同一 task_id 只能被认领一次 (不重复轮询同一任务)',
    c1 === true && c2 === false && isVideoTaskClaimed(claimKey) === true, { c1, c2 })
  releaseVideoTask(claimKey)
  check('A15 释放后可被重新认领 (轮询结束 → 下一轮对账能接管)',
    claimVideoTask(claimKey) === true)
  releaseVideoTask(claimKey)
  check('A16 空 task_id 认领不到',
    claimVideoTask('') === false && claimVideoTask(null) === false)

  // ── B 重启即接管 (AC2) ────────────────────────────────────────────────
  group('B 重启即接管 (AC2)')
  check('B1 后端启动时调用 startVideoPollRecovery()',
    /startVideoPollRecovery\(\)/.test(indexSrc))
  check('B2 接管钩子是 fire-and-forget (不阻塞 serve)',
    /startVideoPollRecovery\(\)\s*\n/.test(indexSrc)
    && !/await\s+startVideoPollRecovery\(/.test(indexSrc))
  check('B3 startVideoPollRecovery 导出且启动时【立刻扫一次】',
    /export function startVideoPollRecovery/.test(vgSrc) && /runOnce\('startup'\)/.test(vgSrc))
  check('B4 之后按周期扫 (setInterval)',
    /setInterval\(\(\) => runOnce\('interval'\)/.test(vgSrc))
  check('B5 兜底对账扫的是 video_generations 里 status=processing 的行',
    /select\(\)\.from\(schema\.videoGenerations\)[\s\S]{0,200}status, 'processing'/.test(vgSrc))
  check('B6 进程内轮询与兜底对账互斥 (认领表)',
    /claimVideoTask\(taskId\)/.test(vgSrc) && /releaseVideoTask\(taskId\)/.test(vgSrc))

  // ── C 周期性兜底对账 (AC3) ───────────────────────────────────────────
  group('C 兜底对账 (AC3)')
  check('C1 对账周期 ≤ 2 分钟',
    /VIDEO_POLL_RECOVER_INTERVAL_MS = 2 \* 60 \* 1000/.test(vgSrc))
  check('C2 扫描条件 = 陈旧超 N 分钟 (默认 3 分钟) + 有 task_id + 还在 processing',
    /selectRecoverableVideoRows\(rows, \{ now: nowMs, staleMs, budgetMs \}\)/.test(vgSrc)
    && /staleMs = opts\?\.staleMs \?\? VIDEO_POLL_RECOVER_STALE_MS/.test(vgSrc))
  check('C3 对账到 completed ⇒ 走既有成功路径 handleVideoComplete (落 video_url + completed_at + 写回 storyboard)',
    /probe\.outcome === 'completed'[\s\S]{0,200}handleVideoComplete\(row\.id, probe\.videoUrl, null, row\.storyboardId\)/.test(vgSrc))
  check('C4 handleVideoComplete 落 videoUrl / localPath / status / completedAt',
    /set\(\{ videoUrl, localPath, status: 'completed', completedAt: now\(\), updatedAt: now\(\) \}\)/.test(vgSrc))
  check('C5 对账到 failed ⇒ 落 failed + error_msg',
    /probe\.outcome === 'failed'[\s\S]{0,200}status: 'failed', errorMsg: probe\.errorMsg/.test(vgSrc))
  check('C6 ★ provider 查询出错时【不写终态】(可能是配置/端点不对, 写 failed 会误伤用户数据)',
    /provider 返回 HTTP/.test(vgSrc) && /outcome: 'skip'/.test(vgSrc))
  check('C7 对账全程只查状态, 不调用生成入口',
    !/reconcileStaleVideoTasks[\s\S]{0,6000}?adapter\.parseGenerateResponse/.test(vgSrc)
    && !/reconcileStaleVideoTasks[\s\S]{0,6000}?generateVideo\(/.test(vgSrc))

  // ── D 轮询上限放宽 (AC4) ─────────────────────────────────────────────
  group('D 轮询上限 (AC4)')
  check('D1 硬上限 ≥ 2 小时 (原 30 分钟不够覆盖 provider 排队+推理)',
    /VIDEO_POLL_MAX_DURATION_MS = 120 \* 60 \* 1000/.test(vgSrc))
  check('D2 轮询次数上限同步放宽 (720)',
    /VIDEO_POLL_MAX_ATTEMPTS = 720/.test(vgSrc))
  check('D3 轮询循环用的是放宽后的常量',
    /const MAX_POLL_DURATION_MS = VIDEO_POLL_MAX_DURATION_MS/.test(vgSrc)
    && /const MAX_POLLS = VIDEO_POLL_MAX_ATTEMPTS/.test(vgSrc))
  check('D4 超时落库是终态 failed',
    /status: 'failed',[\s\S]{0,200}轮询超时/.test(vgSrc))
  check('D5 超时 error_msg 写明超时分钟数',
    /errorMsg: `轮询超时: 超过 \$\{Math\.round\(MAX_POLL_DURATION_MS \/ 60000\)\} 分钟仍未拿到结果/.test(vgSrc))
  check('D6 次数用尽也是同一条写明时长的终态',
    /const failMsg = `轮询超时: 超过 \$\{Math\.round\(MAX_POLL_DURATION_MS \/ 60000\)\} 分钟仍未拿到结果/.test(vgSrc))

  // ── E 手动重新查状态 (AC5) ───────────────────────────────────────────
  group('E 手动重查 (AC5)')
  check('E1 后端有 POST /videos/:id/recheck 端点',
    /app\.post\('\/:id\/recheck'/.test(routeSrc))
  check('E2 端点调用 recheckVideoTaskById',
    /recheckVideoTaskById\(id\)/.test(routeSrc))
  check('E3 ★ 只查状态: recheck 路由里绝不出现生成入口',
    (() => {
      const i = routeSrc.indexOf("app.post('/:id/recheck'")
      const j = routeSrc.indexOf('})', routeSrc.indexOf('badRequest', i))
      const block = routeSrc.slice(i, j > i ? j + 2 : i + 900)
      return !/generateVideo\(|parseGenerateResponse|adapter\.buildGenerateRequest/.test(block)
    })())
  check('E4 两种提示文案可区分 (结果已更新 / 对方平台还没有结果)',
    /已重新查询: 结果已更新/.test(vgSrc) && /已重新查询: 对方平台还没有结果/.test(vgSrc))
  check('E5 前端 API 有 recheck',
    /recheck: \(id: number\) => api\.post\(`\/videos\/\$\{id\}\/recheck`\)/.test(apiSrc))
  check('E6 前端有『重新查状态』入口',
    /重新查状态/.test(epSrc) && /recheckVideoStatus\(sb\.id\)/.test(epSrc))
  check('E7 前端能识别『库里还在飞』的行 (刷新后 pending 丢失也能看见)',
    /isVideoTaskProcessing/.test(fgSrc) && /isVideoTaskProcessing/.test(epSrc))
  check('E8 手动重查入口不挂在扣费路径上 (只有查状态, 没有 generate 调用)',
    !/recheckVideoStatus[\s\S]{0,700}?videoAPI\.generate\(/.test(fgSrc))

  // ── F 历史僵尸行 (AC6) ───────────────────────────────────────────────
  group('F 历史僵尸行不自动写 (AC6)')
  check('F1 兜底对账只把历史僵尸行【报数】, 不进处理集合',
    /historicalZombies = selectHistoricalZombieRows/.test(vgSrc)
    && /selectRecoverableVideoRows\(rows/.test(vgSrc))
  check('F2 代码里没有对 video_generations 的批量写 (无批量 UPDATE/DELETE)',
    !/update\(schema\.videoGenerations\)[\s\S]{0,120}?(delete|set\(\{[^}]*status: 'failed'[^}]*\}\)\s*\.where\(!)/.test(vgSrc)
    && !/delete\(schema\.videoGenerations\)/.test(vgSrc))
  check('F3 僵尸行的处理路径 = 单条用户主动触发 (手动重查), 不是自动批量',
    /export async function recheckVideoTaskById/.test(vgSrc))

  // ── G 不回归 + 零副作用 (AC7) ────────────────────────────────────────
  group('G 不回归 (AC7)')
  check('G1 未新增 DB 列 (video_generations 表零改动)',
    !/videoGenerations = sqliteTable[\s\S]{0,3000}?faceImageUrl|taskVideoId|recheckedAt/.test(read('backend/src/db/schema.ts')))
  check('G2 正常的视频生成链路仍在 (generateVideo → pollVideoTask)',
    /export async function generateVideo/.test(vgSrc)
    && /pollVideoTask\(id, config, videoIdFromAdapter \|\| taskId!/.test(vgSrc))
  check('G3 兜底对账不改动扣费入口 / 批量入口 / prompt 模板',
    !/reconcileStaleVideoTasks[\s\S]{0,8000}?prompt-templates/.test(vgSrc))

  // ── H spec 同步 (AC8) ────────────────────────────────────────────────
  group('H spec 同步 (AC8)')
  check('H1 有视频任务状态文档', specSrc.length > 400)
  check('H2 文档写明三层 (重启接管 / 周期性对账 / 手动重查)',
    /重启接管/.test(specSrc) && /兜底对账/.test(specSrc) && /手动/.test(specSrc))
  check('H3 文档写明轮询上限与超时终态',
    /2 小时|120 分钟/.test(specSrc) && /终态/.test(specSrc))
  check('H4 文档写明历史僵尸行待用户确认 (AC6 未执行)',
    /用户点头|用户确认/.test(specSrc))

  // ── I 基线对比 (固定 commit, 不用工作树状态) ─────────────────────────
  group('I 基线对比')
  const thisCommit = execSync(
    'git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-video-poll-survive-restart-20261211-001.ts',
    { cwd: ROOT },
  ).toString().trim()
  if (!thisCommit) {
    console.log('  · (未提交 ⇒ 基线对比段跳过; 提交后重跑本脚本即可看到该段结果)')
  } else {
    const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
    const gitAt = (rev: string, path: string) => execSync(`git show ${rev}:${path}`, { cwd: ROOT }).toString()
    const filesBetween = (path: string) =>
      execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
    const routeFilesAt = (rev: string) =>
      execSync(`git ls-tree -r --name-only ${rev} -- backend/src/routes/`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
    const countEndpoints = (src: string) => (src.match(/app\.(get|post|put|patch|delete)\(/g) || []).length
    console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)

    const epBase = routeFilesAt(baseCommit).reduce((n, f) => n + countEndpoints(gitAt(baseCommit, f)), 0)
    const epAfter = routeFilesAt(thisCommit).reduce((n, f) => n + countEndpoints(gitAt(thisCommit, f)), 0)
    check(`I1 端点数 = 基线 + 1 (只有新增的 POST /videos/:id/recheck)`, epAfter === epBase + 1, { epBase, epAfter })
    const addedRoutes = execSync(
      `git diff --unified=0 ${baseCommit}..${thisCommit} -- backend/src/routes/ | grep -E '^\\+.*app\\.(get|post|put|patch|delete)\\(' || true`,
      { cwd: ROOT },
    ).toString().trim()
    check('I2 新增的端点只有 POST /:id/recheck',
      addedRoutes.split('\n').filter(Boolean).length === 1 && addedRoutes.includes("/:id/recheck"), addedRoutes)
    check('I3 DB schema / prompt 模板 / 工作流 JSON 零改动',
      filesBetween('backend/src/db/schema.ts').length === 0
      && filesBetween('backend/src/prompt-templates/').length === 0
      && filesBetween('backend/src/workflows/').length === 0)
    check('I4 provider adapter 的 buildPollRequest / parsePollResponse 零改动',
      filesBetween('backend/src/services/adapters/').length === 0)
    check('I5 本单改动文件清单 = 预期',
      (() => {
        const changed = execSync(`git diff --name-only ${baseCommit}..${thisCommit}`, { cwd: ROOT })
          .toString().trim().split('\n').filter(Boolean)
        const allowed = [
          'backend/src/services/video-poll-recovery.ts',
          'backend/src/services/video-generation.ts',
          'backend/src/routes/videos.ts',
          'backend/src/index.ts',
          'frontend/app/composables/useApi.ts',
          'frontend/app/composables/useVideoGeneration.ts',
          'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue',
          'docs/video-task-status.md',
          'scripts/assert/assert-video-poll-survive-restart-20261211-001.ts',
        ]
        return changed.every((f: string) => allowed.includes(f))
      })())
  }

  // ── J 自检 ────────────────────────────────────────────────────────────
  group('J 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── J 自检')[0]
  check('本脚本零 HTTP (无 fetch/axios/ofetch)', !/\bfetch\(|axios|ofetch/.test(selfBody))
  check('本脚本零扣费 (无生图/生视频/配音调用)',
    !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfBody))
  check('本脚本零 DB (不 import db / schema)', !/from '.*db\/(index|schema)/.test(selfBody))
  const selfCode = selfBody.split('\n')
    .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
    .join('\n')
  check('★ 断言脚本不依赖【工作树状态】(只用固定基线 commit 对比)',
    !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
