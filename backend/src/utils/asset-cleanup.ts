/**
 * ★ msg-20261219-001 —— 删剧集/删集时【连带清素材】(判定纯函数 + 删除执行)
 *
 * 【口径 (用户 2026-12-19 拍板 ③)】
 *   静态素材不做按时间清 ⇒ 只在【删剧集/删集】时连带清被删对象【实际引用】的素材文件
 *   ⇒ 避免误删还能用的素材, 也避免按时间删掉别的集还在用的文件。
 *
 * 【范围 (AC4)】
 *   DELETE 该 drama ⇒ 清掉该剧【所有集】引用的素材
 *   DELETE 该 episode ⇒ 只清该集引用的素材
 *   ★ 软删口径不变 (deleted_at 照旧打、storyboards 行照旧不删) —— 本模块只多清磁盘文件
 *   ★ 不许误清别的剧集/别的集的素材 ⇒ 路径只从【被删对象自己的行】里取
 *
 * 【覆盖的素材类型】(都来自被删对象自己的 DB 行)
 *   images   ⇒ image_generations.local_path / image_url, storyboards.first_frame_image / last_frame_image / composed_image
 *   videos   ⇒ video_generations.local_path / video_url, storyboards.video_url
 *   merged   ⇒ storyboards.composed_video_url, episodes.video_url
 *   composed ⇒ storyboards.composed_image / composed_video_url
 *   audio    ⇒ storyboards.tts_audio_url / tts_segments, static/audio/refspk_<storyboardId>_*.mp3
 *   subtitles⇒ storyboards.subtitle_url
 */
import fs from 'fs'
import path from 'path'
import { isPathInsideRoot } from './data-retention.js'

export interface AssetRow { [k: string]: unknown }

/** 收集用的输入 (只放【被删对象自己的行】) */
export interface CollectAssetsInput {
  storyboards?: AssetRow[]
  imageGenerations?: AssetRow[]
  videoGenerations?: AssetRow[]
  episode?: AssetRow | null
  /** static/audio 下按 storyboardId 命名的分角色音轨文件名 (refspk_<storyboardId>_*) */
  audioTrackFileNames?: string[]
}

/**
 * ★ 把一个值里的所有 'static/...' 相对路径收出来 (支持 JSON 串 / 数组 / 嵌套对象)
 * ★ msg-20261219-002: 导出给【孤儿素材扫描】复用 ⇒ 孤儿扫描与「删剧集连带清」共用同一套路径解析 (不写两套)
 */
export function collectPathsFrom(value: unknown, out: Set<string>, depth = 0): void {
  if (depth > 6) return
  if (typeof value === 'string') {
    const s = value.trim()
    if (!s) return
    if (s.startsWith('static/')) {
      if (!s.includes('..')) out.add(s)
      return
    }
    // ★ tts_segments 之类是 JSON 串 ⇒ 试着再解一层
    if ((s.startsWith('{') || s.startsWith('[')) && s.length < 200000) {
      try { collectPathsFrom(JSON.parse(s), out, depth + 1) } catch { /* 不是 JSON ⇒ 忽略 */ }
    }
    return
  }
  if (Array.isArray(value)) {
    for (const v of value) collectPathsFrom(v, out, depth + 1)
    return
  }
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) collectPathsFrom(v, out, depth + 1)
  }
}

/** ★ 纯函数: 算出【被删对象引用了哪些静态素材】(相对路径, 去重, 排序) */
export function collectStaticAssetPaths(input: CollectAssetsInput): string[] {
  const out = new Set<string>()
  for (const sb of input.storyboards || []) {
    collectPathsFrom(sb.composedImage, out)
    collectPathsFrom(sb.firstFrameImage, out)
    collectPathsFrom(sb.lastFrameImage, out)
    collectPathsFrom(sb.videoUrl, out)
    collectPathsFrom(sb.subtitleUrl, out)
    collectPathsFrom(sb.composedVideoUrl, out)
    collectPathsFrom(sb.ttsAudioUrl, out)
    collectPathsFrom(sb.ttsSegments, out)
  }
  for (const ig of input.imageGenerations || []) {
    collectPathsFrom(ig.localPath, out)
    collectPathsFrom(ig.imageUrl, out)
  }
  for (const vg of input.videoGenerations || []) {
    collectPathsFrom(vg.localPath, out)
    collectPathsFrom(vg.videoUrl, out)
    collectPathsFrom(vg.imageUrl, out)
    collectPathsFrom(vg.firstFrameUrl, out)
    collectPathsFrom(vg.lastFrameUrl, out)
  }
  collectPathsFrom(input.episode?.videoUrl, out)
  for (const name of input.audioTrackFileNames || []) {
    if (!name || name.includes('/') || name.includes('..')) continue
    out.add(`static/audio/${name}`)
  }
  return [...out].sort()
}

/** static/audio 下属于这些 storyboardId 的分角色音轨文件名 */
export function listAudioTrackFileNames(staticRoot: string, storyboardIds: number[]): string[] {
  const ids = (storyboardIds || []).map(n => Number(n)).filter(n => Number.isFinite(n))
  if (!ids.length) return []
  const dir = path.join(staticRoot, 'audio')
  let names: string[]
  try { names = fs.readdirSync(dir) } catch { return [] }
  const prefixes = ids.map(id => `refspk_${id}_`)
  return names.filter(n => prefixes.some(p => n.startsWith(p)))
}

export interface DeleteAssetsOptions {
  /** 数据目录 (= 静态根的上一级) */
  dataDir: string
  /** 静态素材根目录 */
  staticRoot: string
  /** true = 只报不删 */
  dryRun: boolean
}

export interface DeleteAssetsResult {
  /** 已删 (apply) 或【将会删】的绝对路径 */
  deleted: string[]
  /** 跳过: 不存在 / 越界白名单 */
  skipped: string[]
  /** 字节数 */
  bytes: number
  errors: string[]
}

/**
 * ★ 删除执行: 只删【路径白名单之内 + 确实存在】的文件。
 *   · 白名单 = 必须落在 staticRoot 之下 (越界即拒)
 *   · 不做模糊匹配删除 ⇒ 只按上面收集出来的确切相对路径删
 */
export function deleteStaticAssets(paths: string[], opts: DeleteAssetsOptions): DeleteAssetsResult {
  const result: DeleteAssetsResult = { deleted: [], skipped: [], bytes: 0, errors: [] }
  const seen = new Set<string>()
  for (const rel of paths || []) {
    if (typeof rel !== 'string' || !rel.startsWith('static/')) continue
    if (rel.includes('..')) { result.skipped.push(rel); continue }
    const abs = path.resolve(path.join(opts.dataDir, rel))
    if (!isPathInsideRoot(abs, opts.staticRoot)) { result.skipped.push(abs); continue }
    if (seen.has(abs)) continue
    seen.add(abs)
    let size = 0
    try {
      const st = fs.statSync(abs)
      if (!st.isFile()) { result.skipped.push(abs); continue }
      size = st.size
    } catch {
      result.skipped.push(abs)
      continue
    }
    result.bytes += size
    if (opts.dryRun) { result.deleted.push(abs); continue }
    try {
      fs.unlinkSync(abs)
      result.deleted.push(abs)
    } catch (err: any) {
      result.errors.push(`${abs}: ${err?.message || String(err)}`)
    }
  }
  return result
}
