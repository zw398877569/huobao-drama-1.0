/**
 * ★ msg-20261204-002: 把「某个角色在本镜的全部台词音频段」拼成一条参考音频 (ref_audio_N 的内容)。
 *
 * 为什么要拼: 平台一路 ref_audio 对应一个说话角色, 而一个角色在一镜里可能有好几句
 *   (tts_segments 里多条 segmentPath) → 必须先拼成一条, 平台才能把这一路当成「这个角色的声音」。
 *
 * ★ 口径:
 *   - 只读 tts_segments 里已有的 segmentPath, 【不重新配音、不改 tts_audio_url / tts_segments 落库】。
 *   - 单段 → 直接 copy (不调 ffmpeg); 多段 → 调注入的 concat (生产传 tts-concat 的 ffmpegConcat)。
 *   - 输出文件名带【内容 hash】→ 同一镜重试/重生成不会反复写新文件 (不涨盘), 已有文件直接复用。
 *   - 某个槽位拼失败 → 记进 failed, 调用方据此降级回今天的单路 (不静默发一条坏 URL)。
 */
import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import type { RefAudioSlot } from './ref-audio-speaker-plan.js'

export interface BuiltSpeakerTrack {
  slot: number
  speaker: string
  /** 'static/audio/xxx.mp3' —— 与 tts_segments.segmentPath / tts_audio_url 同一套相对路径口径 */
  relPath: string
  absPath: string
  segmentCount: number
  /** 盘上已有同名文件 → 直接复用 (没跑 ffmpeg) */
  reused: boolean
}

export interface BuildSpeakerTracksResult {
  tracks: BuiltSpeakerTrack[]
  failed: Array<{ slot: number; speaker: string; error: string }>
}

/** 'static/audio/x.mp3' → <storageRoot>/audio/x.mp3 (storageRoot 已经是 data/static) */
export function resolveStaticAudioAbsPath(storageRoot: string, rel: string): string {
  const raw = String(rel || '').trim()
  if (!raw) return ''
  // ★ '/static/…' 是【静态相对路径】不是文件系统绝对路径 —— 与 normalizeVideoReferenceUrl 同一口径,
  //   所以必须先判前缀再判 isAbsolute (否则 '/static/audio/x.mp3' 会被当成绝对路径直接返回)。
  const stripped = raw.startsWith('/static/')
    ? raw.slice('/static/'.length)
    : (raw.startsWith('static/') ? raw.slice('static/'.length) : raw)
  if (path.isAbsolute(stripped)) return stripped
  return path.join(storageRoot, stripped)
}

/** 输出文件名: refspk_<storyboardId>_<slot>_<内容 hash 前 10 位>.mp3 */
export function speakerTrackFileName(storyboardId: number, slot: number, segmentPaths: string[]): string {
  const hash = crypto
    .createHash('sha1')
    .update(segmentPaths.join('|'))
    .digest('hex')
    .slice(0, 10)
  return `refspk_${storyboardId}_${slot}_${hash}.mp3`
}

export function buildSpeakerTracks(input: {
  storyboardId: number
  slots: RefAudioSlot[]
  /** data/static 的绝对路径 (与 video-generation 的 STORAGE_ROOT 同一个) */
  storageRoot: string
  /** 注入的拼接实现 (生产 = tts-concat 的 ffmpegConcat; 断言可传假实现) */
  concat: (absSegmentPaths: string[], outAbsPath: string) => void
}): BuildSpeakerTracksResult {
  const tracks: BuiltSpeakerTrack[] = []
  const failed: BuildSpeakerTracksResult['failed'] = []
  const outDir = path.join(input.storageRoot, 'audio')

  for (const slot of input.slots || []) {
    const segmentPaths = (slot.segmentPaths || []).filter(Boolean)
    if (!segmentPaths.length) {
      failed.push({ slot: slot.slot, speaker: slot.speaker, error: 'no-segment-path' })
      continue
    }
    try {
      fs.mkdirSync(outDir, { recursive: true })
      const fileName = speakerTrackFileName(input.storyboardId, slot.slot, segmentPaths)
      const outAbs = path.join(outDir, fileName)
      const relPath = `static/audio/${fileName}`

      if (fs.existsSync(outAbs)) {
        tracks.push({ slot: slot.slot, speaker: slot.speaker, relPath, absPath: outAbs, segmentCount: segmentPaths.length, reused: true })
        continue
      }

      const absSegments = segmentPaths.map((p) => resolveStaticAudioAbsPath(input.storageRoot, p))
      const missing = absSegments.filter((p) => !fs.existsSync(p))
      if (missing.length) {
        failed.push({ slot: slot.slot, speaker: slot.speaker, error: `segment-file-missing: ${missing.join(', ')}` })
        continue
      }

      if (absSegments.length === 1) {
        fs.copyFileSync(absSegments[0], outAbs)
      } else {
        input.concat(absSegments, outAbs)
      }
      tracks.push({ slot: slot.slot, speaker: slot.speaker, relPath, absPath: outAbs, segmentCount: segmentPaths.length, reused: false })
    } catch (e: any) {
      failed.push({ slot: slot.slot, speaker: slot.speaker, error: e?.message || String(e) })
    }
  }

  return { tracks, failed }
}
