/**
 * ★ msg-20261219-001 —— 删剧集/删集时【连带清素材】的服务层 (DB 取行 + 落盘删除)
 *
 * 【口径 (用户 2026-12-19 拍板 ③ / PM 单 AC4)】
 *   DELETE drama   ⇒ 清该剧【所有集】引用的素材文件
 *   DELETE episode ⇒ 只清该集引用的素材文件
 *   ★ 软删语义不变 (deleted_at 照旧打、storyboards 行照旧不删) —— 这里只多清磁盘文件
 *   ★ 不许误清别的剧集/别的集的素材 ⇒ 只从【被删对象自己的行】取路径
 *   ★ 本单零扣费零写入: 本模块只在【删除端点被调用时】才动手; 存量清理由用户手动跑脚本
 */
import path from 'path'
import { db, schema } from '../db/index.js'
import { eq, inArray } from 'drizzle-orm'
import { logTaskWarn } from '../utils/task-logger.js'
import {
  collectStaticAssetPaths,
  deleteStaticAssets,
  listAudioTrackFileNames,
  type DeleteAssetsResult,
} from '../utils/asset-cleanup.js'

/** 静态素材根目录 (与 storage.ts 同一份口径) */
function staticRoot(): string {
  const p = process.env.STORAGE_PATH
  if (p) return path.resolve(p)
  // storage.ts 的默认值 = <backend>/../data/static (容器内 /app/data/static)
  return path.resolve(process.cwd(), '../data/static')
}

/** 数据目录 (= 静态根的上一级) */
function dataDir(): string {
  return path.resolve(staticRoot(), '..')
}

export interface AssetCleanupSummary {
  /** 涉及的集 id */
  episodeIds: number[]
  /** 收集到的素材相对路径数 */
  paths: number
  /** 实际删掉的文件数 */
  files: number
  /** 释放的字节数 */
  bytes: number
  /** 跳过的(不存在/越界) */
  skipped: number
  /** 出错的 */
  errors: number
  dryRun: boolean
}

/** 删一集的素材 (只清该集引用的) */
export function cleanupEpisodeAssets(episodeId: number, opts: { dryRun?: boolean } = {}): AssetCleanupSummary {
  return cleanupEpisodesAssets([episodeId], opts)
}

/** 删一个剧的素材 (清该剧所有集引用的) */
export function cleanupDramaAssets(dramaId: number, opts: { dryRun?: boolean } = {}): AssetCleanupSummary {
  const eps = db.select({ id: schema.episodes.id })
    .from(schema.episodes)
    .where(eq(schema.episodes.dramaId, dramaId))
    .all()
  return cleanupEpisodesAssets(eps.map(e => e.id), opts)
}

/** 删若干集的素材 (共用实现) */
export function cleanupEpisodesAssets(episodeIds: number[], opts: { dryRun?: boolean } = {}): AssetCleanupSummary {
  const ids = (episodeIds || []).map(n => Number(n)).filter(n => Number.isFinite(n) && n > 0)
  const dryRun = !!opts.dryRun
  const summary: AssetCleanupSummary = {
    episodeIds: ids, paths: 0, files: 0, bytes: 0, skipped: 0, errors: 0, dryRun,
  }
  if (!ids.length) return summary

  const eps = db.select().from(schema.episodes).where(inArray(schema.episodes.id, ids)).all()
  const sbs = db.select().from(schema.storyboards).where(inArray(schema.storyboards.episodeId, ids)).all()
  const sbIds = sbs.map(s => Number(s.id))
  const imageGens = sbIds.length
    ? db.select().from(schema.imageGenerations).where(inArray(schema.imageGenerations.storyboardId, sbIds)).all()
    : []
  const videoGens = sbIds.length
    ? db.select().from(schema.videoGenerations).where(inArray(schema.videoGenerations.storyboardId, sbIds)).all()
    : []
  const audioTrackFileNames = listAudioTrackFileNames(staticRoot(), sbIds)

  const relPaths = collectStaticAssetPaths({
    storyboards: sbs as any[],
    imageGenerations: imageGens as any[],
    videoGenerations: videoGens as any[],
    episode: (eps[0] as any) || null,
    audioTrackFileNames,
  })
  summary.paths = relPaths.length

  const res: DeleteAssetsResult = deleteStaticAssets(relPaths, { dataDir: dataDir(), staticRoot: staticRoot(), dryRun })
  summary.files = res.deleted.length
  summary.bytes = res.bytes
  summary.skipped = res.skipped.length
  summary.errors = res.errors.length

  if (res.deleted.length || res.errors.length) {
    logTaskWarn('AssetCleanup', dryRun ? 'assets-dry-run' : 'assets-deleted', {
      episodeIds: ids,
      dryRun,
      paths: relPaths.length,
      files: res.deleted.length,
      bytes: res.bytes,
      skipped: res.skipped.length,
      errors: res.errors.slice(0, 5),
      hint: '★ 删剧集/删集连带清素材 (软删语义不变: deleted_at 照打、storyboards 行照留; 只多清磁盘文件)',
    })
  }
  return summary
}
