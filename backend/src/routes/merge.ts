import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import fs from 'fs'
import { Readable } from 'stream'
import { db, schema } from '../db/index.js'
import { success, badRequest } from '../utils/response.js'
import {
  mergeEpisodeVideos, validateTransitionConfig, validateGradeConfig,
  readMergeSettings, writeMergeSettings,
} from '../services/ffmpeg-merge.js'
// ★ Sprint 40 T2: BGM 校验 (纯逻辑模块)
import { validateBgmConfig } from '../services/merge-bgm.js'
// ★ Sprint 40 T3: 音效校验  ★ Sprint 40 T4: 片头配置校验
import { validateSfxConfig } from '../services/merge-sfx.js'
import { validateTitleCardConfig } from '../services/merge-title-card.js'
// ★ Sprint 40 追加单 174: 僵死 merge 记录回收 (进程被杀 → 记录卡 processing → 页面死锁)
import {
  isStaleMerge, recoverStaleMerge, STALE_REASON_TIMEOUT,
} from '../services/merge-stale-recovery.js'
// ★ Sprint 40 T1 (PM msg-20261112-171): 导出素材包 (manifest.json + clips/ + subtitles/ + bgm/)
import { buildMergeExportPack } from '../services/merge-export-pack.js'
import { buildRawPack } from '../services/merge-raw-pack.js'
// ★ 单 msg-20261201-010: 勾选分镜 —— 纯逻辑 + 单镜合成能力 (拼接前把还没合成的镜合成掉)
import {
  resolveMergeSelection,
  type MergeCandidate,
  type MergeSelection,
} from '../services/merge-selection.js'
import { composeStoryboardWithRetry } from '../services/ffmpeg-compose.js'
import { toSnakeCase } from '../utils/transform.js'
import { logTaskError, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'

const app = new Hono()

/**
 * ★ Sprint 38 追加单 166: 取【最新一条】merge (按 id 倒序) ——
 *   重新拼接会新增一条记录 → 页面要显示的是【新的那一条】(成片 url + 下载链接都换新的)。
 */
export function pickLatestMerge<T extends { id: number }>(merges: T[]): T | undefined {
  return (merges || []).slice().sort((a, b) => b.id - a.id)[0]
}

/**
 * ★ Sprint 38 T2-C (PM msg-20261110-165): 本集有没有【处理中】的 merge 可以复用?
 *   (纯函数 → 可离线断言; 处理中 = processing / pending)
 */
export function pickReusableMerge(
  merges: Array<{ id: number; status?: string | null; createdAt?: string | null }>,
): { id: number; status?: string | null; createdAt?: string | null } | null {
  const running = (merges || []).filter(m => m.status === 'processing' || m.status === 'pending')
  return running.length ? running[running.length - 1] : null
}

// POST /episodes/:id/merge — 拼接全集视频
app.post('/episodes/:id/merge', async (c) => {
  const episodeId = Number(c.req.param('id'))
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
  if (!ep) return badRequest(c, 'Episode not found')

  let body: any = {}
  try { body = await c.req.json() } catch { body = {} }

  // ── ★ 单 msg-20261201-010: 勾选分镜 (不传 storyboardIds = 整集老路径, 行为一字不变) ──
  const storyboardRows = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(schema.storyboards.storyboardNumber)
    .all()
  const candidates: MergeCandidate[] = storyboardRows.map((sb: any, i: number) => ({
    id: sb.id,
    listIndex: i,
    storyboardNumber: sb.storyboardNumber,
    videoUrl: sb.videoUrl,
    composedVideoUrl: sb.composedVideoUrl,
    duration: sb.duration,
  }))
  let selection: MergeSelection | null = null
  if (body?.storyboardIds != null) {
    const res = resolveMergeSelection(candidates, body.storyboardIds)
    if (!res.ok) {
      logTaskWarn('MergeAPI', 'episode-merge-invalid-selection', {
        episodeId, dramaId: ep.dramaId, error: res.error,
        hint: '勾选范围不合法 → 已拒绝, 没有新建 merge 记录',
      })
      return badRequest(c, res.error)
    }
    selection = res.selection
    logTaskProgress('MergeAPI', 'episode-merge-selection', {
      episodeId, dramaId: ep.dramaId,
      selected: selection.selected.length,
      total: candidates.length,
      needsCompose: selection.needsCompose.length,
    })
  }

  // ★ Sprint 39 T2 (PM msg-20261111-169): 逐镜缝转场配置校验 ——
  //   非法类型 / 非法时长【在这里就被挡住】(可读提示), 不建 merge 记录 → 不产生 failed 脏数据/半成品成片
  const t = validateTransitionConfig(body?.transitions)
  if (!t.ok) {
    logTaskWarn('MergeAPI', 'episode-merge-invalid-transitions', {
      episodeId, dramaId: ep.dramaId, errors: t.errors,
      hint: '转场配置不合法 → 已拒绝, 没有新建 merge 记录',
    })
    return badRequest(c, `转场配置不合法: ${t.errors.join('; ')}`)
  }

  // ★ Sprint 39 T3 (PM msg-20261111-169): 全片调色参数 —— 校验 + 持久化 (下次再拼同一集仍然生效)
  const currentSettings = readMergeSettings(episodeId)
  let grade = currentSettings.grade
  // ★ Sprint 39 T4: 字幕烧录时机 (compose = 合成阶段烧 (默认) / merge = 拼接阶段烧)
  let subtitleStage = currentSettings.subtitleStage
  if (body?.subtitleStage != null) {
    const st = String(body.subtitleStage)
    if (st !== 'compose' && st !== 'merge' && st !== 'none') {
      logTaskWarn('MergeAPI', 'episode-merge-invalid-subtitle-stage', {
        episodeId, dramaId: ep.dramaId, subtitleStage: st,
        hint: '字幕烧录时机不合法 → 已拒绝, 没有新建 merge 记录',
      })
      return badRequest(c, `字幕烧录时机不合法: ${st} (可选: compose / merge / none)`)
    }
    subtitleStage = st as 'compose' | 'merge' | 'none'
    writeMergeSettings(episodeId, { subtitleStage })
  }
  // ★ Sprint 40 T2 (PM msg-20261112-171): BGM 铺底 + 对白 ducking —— 校验 + 持久化
  //   (不传 bgm → 沿用已保存的; 传了但非法 → 400 且不建 merge 记录)
  let bgm = currentSettings.bgm
  if (body?.bgm != null) {
    const b = validateBgmConfig(body.bgm)
    if (!b.ok) {
      logTaskWarn('MergeAPI', 'episode-merge-invalid-bgm', {
        episodeId, dramaId: ep.dramaId, errors: b.errors,
        hint: 'BGM 配置不合法 → 已拒绝, 没有新建 merge 记录',
      })
      return badRequest(c, `BGM 配置不合法: ${b.errors.join('; ')}`)
    }
    bgm = b.config
    writeMergeSettings(episodeId, { bgm })
  }
  // ★ Sprint 40 T3 (PM msg-20261112-171): 逐镜缝音效 (校验 + 持久化)
  let sfx = currentSettings.sfx
  if (body?.sfx != null) {
    const v = validateSfxConfig(body.sfx)
    if (!v.ok) {
      logTaskWarn('MergeAPI', 'episode-merge-invalid-sfx', {
        episodeId, dramaId: ep.dramaId, errors: v.errors,
        hint: '音效配置不合法 → 已拒绝, 没有新建 merge 记录',
      })
      return badRequest(c, `音效配置不合法: ${v.errors.join('; ')}`)
    }
    sfx = v.config
    writeMergeSettings(episodeId, { sfx })
  }
  // ★ Sprint 40 T4 (PM msg-20261112-171): 片头 / 集数卡 (默认关)
  let titleCard = currentSettings.titleCard
  if (body?.titleCard != null) {
    const v = validateTitleCardConfig(body.titleCard)
    if (!v.ok) {
      logTaskWarn('MergeAPI', 'episode-merge-invalid-title-card', {
        episodeId, dramaId: ep.dramaId, errors: v.errors,
        hint: '片头配置不合法 → 已拒绝, 没有新建 merge 记录',
      })
      return badRequest(c, `片头配置不合法: ${v.errors.join('; ')}`)
    }
    titleCard = v.config
    writeMergeSettings(episodeId, { titleCard })
  }
  if (body?.grade != null) {
    const g = validateGradeConfig(body.grade)
    if (!g.ok) {
      logTaskWarn('MergeAPI', 'episode-merge-invalid-grade', {
        episodeId, dramaId: ep.dramaId, errors: g.errors,
        hint: '调色配置不合法 → 已拒绝, 没有新建 merge 记录',
      })
      return badRequest(c, `调色配置不合法: ${g.errors.join('; ')}`)
    }
    grade = g.config
    writeMergeSettings(episodeId, { grade })
  }

  // ★ Sprint 38 T2-C (PM msg-20261110-165): 本集已有【处理中】的 merge → 直接复用那一条 ——
  //   不新建记录、不再起第二个 ffmpeg (两个 ffmpeg 抢 CPU; 而且用户以为没点上会再点一次)。
  //   以前这个接口无去重 → 连点两次就是两条记录 + 两个 ffmpeg 抢资源。
  const merges = db.select().from(schema.videoMerges)
    .where(eq(schema.videoMerges.episodeId, episodeId)).all()
  const running = pickReusableMerge(merges)
  if (running) {
    // ★ Sprint 40 追加单 174: 先判断这条 processing 是不是已经【僵死】(进程被杀 / 服务重启过)
    //   僵死 → 回收它 (标 failed + 留痕) 再正常起新任务
    //   没僵死 → 保持 165 单 T2 的去重语义 (复用这一条, 不再起第二个 ffmpeg)
    if (isStaleMerge(running)) {
      const recovered = recoverStaleMerge(running.id, STALE_REASON_TIMEOUT)
      const ageSec = Math.round((Date.now() - Date.parse(running.createdAt || '')) / 1000)
      logTaskWarn('MergeAPI', 'episode-merge-stale-recovered', {
        episodeId,
        dramaId: ep.dramaId,
        mergeId: running.id,
        recovered,
        ageSec,
        hint: '僵死的 processing 记录已回收 → 这次正常起新任务 (不再被去重挡住)',
      })
    } else {
      const row = running
      logTaskProgress('MergeAPI', 'episode-merge-reuse', {
        episodeId,
        dramaId: ep.dramaId,
        mergeId: row.id,
        status: row.status,
        hint: '本集已有处理中的拼接 → 复用这一条, 不新建记录也不再起 ffmpeg',
      })
      return success(c, { merge_id: row.id, status: row.status, reused: true })
    }
  }

  try {
    logTaskStart('MergeAPI', 'episode-merge', { episodeId, dramaId: ep.dramaId })
    const mergeId = await mergeEpisodeVideos(episodeId, ep.dramaId, {
      transitions: t.config, grade, subtitleStage, bgm, sfx, titleCard,
      // ★ 单 010: 勾选范围 (不传 = 整集老路径)
      selection: selection,
      // ★ 单 010: 勾到还没合成的镜 → 拼接前先把它合成掉 (失败 → 回报跳过的镜号, 不静默少镜)
      prepareClips: async (cands: MergeCandidate[]) => {
        const out = new Map<number, { ok: boolean; url?: string; reason?: string }>()
        for (const cand of cands) {
          try {
            const url = await composeStoryboardWithRetry(cand.id)
            out.set(cand.id, { ok: true, url })
          } catch (e: any) {
            out.set(cand.id, { ok: false, reason: e?.message || String(e) })
          }
        }
        return out
      },
    })
    logTaskSuccess('MergeAPI', 'episode-merge', { episodeId, mergeId })
    return success(c, { merge_id: mergeId, status: 'processing' })
  } catch (err: any) {
    logTaskError('MergeAPI', 'episode-merge', { episodeId, error: err.message })
    return badRequest(c, err.message)
  }
})

// GET /episodes/:id/merge/export-pack — 导出【素材包】(ZIP)
//   ★ Sprint 40 T1: 给人工精修 (OpenChatCut 之类) 用的输入包。
//     manifest.json 是核心 (通用剪辑器不知道哪一镜是谁在说哪句台词);
//     clips/ 是 compose 产出的 mp4 【直接复制】, 不重编码 (可被 md5 验证)。
//   ★ 本集还有镜没合成完 → 400 + 列出缺哪几镜 (不导半成品包)。
app.get('/episodes/:id/merge/export-pack', async (c) => {
  const episodeId = Number(c.req.param('id'))
  // ★ 单 010: 素材包只包含【选中的镜】 (?storyboardIds=1,2,3; 不传 = 整集 = 与改动前一致)
  const rawIds = c.req.query('storyboardIds')
  let storyboardIds: number[] | null = null
  if (rawIds != null && String(rawIds).trim() !== '') {
    storyboardIds = String(rawIds).split(',').map(x => Number(x.trim())).filter(n => Number.isInteger(n))
  }
  try {
    const pack = await buildMergeExportPack(episodeId, { storyboardIds })
    logTaskSuccess('MergeAPI', 'episode-export-pack', {
      episodeId,
      zip: pack.zipName,
      clipCount: pack.clipCount,
      totalDurationSec: pack.totalDurationSec,
    })
    const stat = fs.statSync(pack.zipPath)
    const stream = Readable.toWeb(fs.createReadStream(pack.zipPath)) as unknown as ReadableStream
    return c.body(stream, 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${pack.zipName}"`,
      'Content-Length': String(stat.size),
    })
  } catch (err: any) {
    logTaskError('MergeAPI', 'episode-export-pack', { episodeId, error: err?.message || String(err) })
    return badRequest(c, err?.message || '导出素材包失败')
  }
})

// GET /episodes/:id/merge/raw-pack — 导出【所有原始素材 (ZIP)】
//   ★ msg-20270101-034: 整集全部镜的【未合成原始素材】——原始视频 + 原始配音 + 原始字幕 + BGM 源文件。
//     与上面的【成片包】export-pack 完全独立（成片包 = compose 产物 + ducked BGM + 规格归一化）：
//       · 本包不依赖合成状态（没 compose 完的镜照样导出）；
//       · 原样直拷（不转码、不归一化）；文件名用真实镜号；
//       · BGM 只放源文件一份（不 ducked —— ducked 是按成片对白压低过的成品，对不上原始素材）。
//     ★ 不接受任何 query（整集，不依赖勾选）。
app.get('/episodes/:id/merge/raw-pack', async (c) => {
  const episodeId = Number(c.req.param('id'))
  try {
    const pack = await buildRawPack(episodeId)
    logTaskSuccess('MergeAPI', 'episode-raw-pack', {
      episodeId,
      zip: pack.zipName,
      clipCount: pack.clipCount,
      totalDurationSec: pack.totalDurationSec,
    })
    const stat = fs.statSync(pack.zipPath)
    const stream = Readable.toWeb(fs.createReadStream(pack.zipPath)) as unknown as ReadableStream
    return c.body(stream, 200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${pack.zipName}"`,
      'Content-Length': String(stat.size),
    })
  } catch (err: any) {
    logTaskError('MergeAPI', 'episode-raw-pack', { episodeId, error: err?.message || String(err) })
    return badRequest(c, err?.message || '导出原始素材包失败')
  }
})

// GET /episodes/:id/merge/settings — 读本集的拼接设置 (★ Sprint 39 T3: 调色参数等, 持久化)
//   前端进页面时拉一次 → 用户改完的调色参数下次再拼同一集仍然生效
app.get('/episodes/:id/merge/settings', async (c) => {
  const episodeId = Number(c.req.param('id'))
  return success(c, readMergeSettings(episodeId))
})

// POST /episodes/:id/merge/settings — 【只保存设置, 不启动拼接】
//   ★ Sprint 40 T2: BGM 选择 + 音量 + duck 参数改完就存 → 刷新页面 / 下次拼接仍然生效
//   (拼接本身会带上 bgm 参数; 这个接口让用户不点拼接也能把设置留住)
app.post('/episodes/:id/merge/settings', async (c) => {
  const episodeId = Number(c.req.param('id'))
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
  if (!ep) return badRequest(c, 'Episode not found')

  let body: any = {}
  try { body = await c.req.json() } catch { body = {} }

  if (body?.bgm != null) {
    const b = validateBgmConfig(body.bgm)
    if (!b.ok) {
      logTaskWarn('MergeAPI', 'merge-settings-invalid-bgm', {
        episodeId, dramaId: ep.dramaId, errors: b.errors,
        hint: 'BGM 配置不合法 → 没有保存',
      })
      return badRequest(c, `BGM 配置不合法: ${b.errors.join('; ')}`)
    }
    writeMergeSettings(episodeId, { bgm: b.config })
  }

  // ★ Sprint 40 T3: 音效设置
  if (body?.sfx != null) {
    const v = validateSfxConfig(body.sfx)
    if (!v.ok) {
      logTaskWarn('MergeAPI', 'merge-settings-invalid-sfx', {
        episodeId, dramaId: ep.dramaId, errors: v.errors,
        hint: '音效配置不合法 → 没有保存',
      })
      return badRequest(c, `音效配置不合法: ${v.errors.join('; ')}`)
    }
    writeMergeSettings(episodeId, { sfx: v.config })
  }

  // ★ Sprint 40 T4: 片头设置
  if (body?.titleCard != null) {
    const v = validateTitleCardConfig(body.titleCard)
    if (!v.ok) {
      logTaskWarn('MergeAPI', 'merge-settings-invalid-title-card', {
        episodeId, dramaId: ep.dramaId, errors: v.errors,
        hint: '片头配置不合法 → 没有保存',
      })
      return badRequest(c, `片头配置不合法: ${v.errors.join('; ')}`)
    }
    writeMergeSettings(episodeId, { titleCard: v.config })
  }

  return success(c, readMergeSettings(episodeId))
})

// GET /episodes/:id/merge — 查询拼接状态
app.get('/episodes/:id/merge', async (c) => {
  const episodeId = Number(c.req.param('id'))
  const merges = db.select().from(schema.videoMerges)
    .where(eq(schema.videoMerges.episodeId, episodeId))
    .all()

  const latest = pickLatestMerge(merges)
  if (!latest) return success(c, null)

  const row = toSnakeCase(latest) as Record<string, any>
  // ★ Sprint 40 追加单 174: 告诉前端这条是不是已经僵死 (超过阈值的 processing)
  //   → 前端别无限期显示『拼接中...』, 让用户能重新发起
  row.stale = isStaleMerge(latest)
  // ★ 单 010: 这次拼了哪几镜 + 被跳过的镜 (JSON 字符串 → 数组, 前端直接显示)
  row.storyboard_ids = parseJsonArray(row.storyboard_ids)
  row.skipped_storyboards = parseJsonArray(row.skipped_storyboards)
  // ★ 单 010: 是不是部分拼接 (入片镜数 < 本集镜数) → 前端据此提示『这次没覆盖整集』
  const sbTotal = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId)).all().length
  row.partial = Array.isArray(row.storyboard_ids)
    ? row.storyboard_ids.length < sbTotal
    : false
  row.episode_storyboard_total = sbTotal
  return success(c, row)
})

export default app

/** JSON 字符串 → 数组 (解析失败就返回 null, 不抛) */
function parseJsonArray(raw: any): any[] | null {
  if (raw == null) return null
  if (Array.isArray(raw)) return raw
  try {
    const v = JSON.parse(String(raw))
    return Array.isArray(v) ? v : null
  } catch { return null }
}
