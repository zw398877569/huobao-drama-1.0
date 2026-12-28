/**
 * ★ msg-20260728-005: 导出素材包的【两段式归一化】
 *
 * 【为什么必须有】导出素材包 clips 里的 mp4 原本是 compose 的逐镜产物 —— 【规格不统一】
 *   （实测样本集 19 镜 = 17 镜 1344x768 + 2 镜 1920x1056）⇒ 本地剪辑工具混排就出问题：
 *   Concat 会把低清等比放大、OpenChatCut 完全不适配 ⇒ 本单要求【同集内规格统一】。
 *
 * 【两段式（PM 拍定, 照做）】
 *   ① 优先复用【归一化产物】（NORMALIZE_DIR = data/static/temp/merge-normalized/）
 *      —— 该集已有【未过期且规格达标】的归一化产物 ⇒ 直接复制（零转码）。
 *      ★ merge 自己跑完会把它的中间产物删掉（ffmpeg-merge.ts 末尾的清理）⇒
 *        导出包把【自己产出的】归一化产物留在同一目录并用【确定性文件名】命名 ⇒
 *        同一集第二次导出就零转码；TTL 过期自动清（cleanupOldPackNormalizedArtifacts）。
 *   ② 兜底：只对【规格与基准不同的少数 clip】转码 —— 复用 ffmpeg-merge 的 normalizeClips
 *      （同一套 scale/fps/pix_fmt/aac 参数 + 缺音轨补 anullsrc + 转码后回检 fail-fast）。
 *
 * 【基准口径】沿用项目既有口径（merge 的 rankSpecsByFrequency）：取【本次被处理的这一批】里
 *   最常见的规格（宽高取偶数、帧率探测不到按 30）⇒ 整集导出时即【该集最常见规格】。
 *   ★ 统一后的目标规格固定为 h264 / yuv420p / aac 48kHz 立体声（= merge 的 TARGET_* 口径）
 *     ⇒ 复制来的镜与转码来的镜【逐项一致】⇒ 包内规格必然统一。
 */
import fs from 'node:fs'
import path from 'node:path'
import { probeMedia, type MediaProbe } from '../utils/ffprobe-helpers.js'
import {
  TARGET_AUDIO_CHANNELS,
  TARGET_AUDIO_CODEC,
  TARGET_AUDIO_SAMPLE_RATE,
  TARGET_PIX_FMT,
} from './merge-codec-spec.js'
import {
  NORMALIZE_DIR,
  normalizeClips,
  rankSpecsByFrequency,
  resolveMergeEncodeParams,
  type MergeEncodeParams,
} from './ffmpeg-merge.js'

/** 导出包归一化产物的存活时长（1 小时，与导出包 ZIP 的 TTL 一致） */
export const PACK_NORMALIZE_TTL_MS = 60 * 60 * 1000
/** 导出包归一化产物的文件名前缀（★ 只有本前缀的文件才归本模块清理） */
export const PACK_NORMALIZE_PREFIX = 'export-pack-'
/** 统一后的目标视频编码（与 merge 的 libx264 一致） */
export const PACK_TARGET_VIDEO_CODEC = 'h264'

export interface PackClipSpec {
  width: number
  height: number
  fps: number
  pixFmt: string
  videoCodec: string
  audioCodec: string
  audioSampleRate: number
  audioChannels: number
}

export interface PackClipInput {
  storyboardId: number
  /** compose 产物的绝对路径 */
  path: string
}

export interface PackClipPlan {
  storyboardId: number
  /** compose 原件路径 */
  sourcePath: string
  /** 【实际打进包里的那个文件】的绝对路径（原件或归一化产物） */
  exportPath: string
  /** 包内文件是否不是 compose 原件的逐字节副本（转码或复用归一化产物 ⇒ true） */
  transcoded: boolean
  /** 是否复用了已有的归一化产物（零转码） */
  reused: boolean
  /** 实际导出文件的规格（ffprobe 实测） */
  spec: PackClipSpec
  /** 实际导出文件的时长（ffprobe 实测 ⇒ manifest 的 duration_sec 用它） */
  durationSec: number
}

export interface PackNormalizationResult {
  base: PackClipSpec
  plans: PackClipPlan[]
  transcodedCount: number
  reusedCount: number
}

export function specOfProbe(p: MediaProbe): PackClipSpec {
  return {
    width: Number(p.width || 0),
    height: Number(p.height || 0),
    fps: Number(p.fps || 0),
    pixFmt: String(p.pixFmt || '').toLowerCase(),
    videoCodec: String(p.videoCodec || '').toLowerCase(),
    audioCodec: String(p.audioCodec || '').toLowerCase(),
    audioSampleRate: Number(p.audioSampleRate || 0),
    audioChannels: Number(p.audioChannels || 0),
  }
}

/** 规格标识（用于文件名 / 分组） */
export function specKey(s: PackClipSpec): string {
  return `${s.width}x${s.height}@${s.fps}`
}

/** 逐项比较两个规格（任何一项不同都算不同） */
export function isSameSpec(a: PackClipSpec, b: PackClipSpec): boolean {
  return (
    a.width === b.width &&
    a.height === b.height &&
    Math.abs(a.fps - b.fps) <= 0.5 &&
    a.pixFmt === b.pixFmt &&
    a.videoCodec === b.videoCodec &&
    a.audioCodec === b.audioCodec &&
    a.audioSampleRate === b.audioSampleRate &&
    a.audioChannels === b.audioChannels
  )
}

/** 统一后的目标规格（固定 h264 / yuv420p / aac 48k / 立体声 + 基准宽高帧率） */
export function canonicalSpec(base: { width: number; height: number; fps: number }): PackClipSpec {
  return {
    width: base.width,
    height: base.height,
    fps: base.fps,
    pixFmt: TARGET_PIX_FMT,
    videoCodec: PACK_TARGET_VIDEO_CODEC,
    audioCodec: TARGET_AUDIO_CODEC,
    audioSampleRate: TARGET_AUDIO_SAMPLE_RATE,
    audioChannels: TARGET_AUDIO_CHANNELS,
  }
}

/**
 * 基准规格 = 本批里最常见的【宽高帧率】（沿用 merge 的 rankSpecsByFrequency 口径）
 *   → 再补上固定的编码/像素格式/音轨口径 ⇒ 复制来的镜与转码来的镜必然一致。
 */
export function chooseBaseSpec(probes: MediaProbe[]): PackClipSpec {
  const ranked = rankSpecsByFrequency(probes)
  const top = ranked[0]?.spec
  if (!top) throw new Error('export-pack-normalize: 无法探测任何 clip 的分辨率, 归一化终止')
  return canonicalSpec(top)
}

/** 归一化产物的确定性路径（同集同镜同规格 ⇒ 同一个文件 ⇒ 可复用） */
export function normalizedArtifactPath(
  episodeId: number,
  storyboardId: number,
  spec: PackClipSpec,
  dir?: string,
): string {
  const d = dir || NORMALIZE_DIR
  return path.join(d, `${PACK_NORMALIZE_PREFIX}${episodeId}-${storyboardId}-${specKey(spec)}.mp4`)
}

/** 清理过期（本模块产出的）归一化产物 */
export function cleanupOldPackNormalizedArtifacts(dir?: string, ttlMs: number = PACK_NORMALIZE_TTL_MS): number {
  const d = dir || NORMALIZE_DIR
  let removed = 0
  try {
    for (const f of fs.readdirSync(d)) {
      if (!f.startsWith(PACK_NORMALIZE_PREFIX)) continue
      const p = path.join(d, f)
      try {
        const st = fs.statSync(p)
        if (Date.now() - st.mtimeMs > ttlMs) {
          fs.unlinkSync(p)
          removed++
        }
      } catch { /* ignore */ }
    }
  } catch { /* 目录不存在 */ }
  return removed
}

/** 复用判定：文件在、未过期、规格达标 ⇒ 可零转码复用 */
async function canReuse(candidate: string, base: PackClipSpec, ttlMs: number): Promise<boolean> {
  try {
    const st = fs.statSync(candidate)
    if (Date.now() - st.mtimeMs > ttlMs) return false
    const probe = await probeMedia(candidate)
    return isSameSpec(specOfProbe(probe), base)
  } catch {
    return false
  }
}

/**
 * 导出包的两段式归一化
 * @param episodeId 集 id（归一化产物按集+镜命名 ⇒ 可跨次复用）
 * @param clips 本次要导出的镜（compose 原件的绝对路径）
 */
export async function normalizePackClips(
  episodeId: number,
  clips: PackClipInput[],
  opts?: {
    /** 显式基准（不传 = 按本批自己算最常见规格） */
    baseSpec?: PackClipSpec
    /** 编码参数（不传 = merge 的默认口径 crf18/medium） */
    encode?: MergeEncodeParams
    /** 归一化产物目录（不传 = 生产默认 NORMALIZE_DIR） */
    normalizeDir?: string
    /** 复用产物的存活时长 */
    reuseTtlMs?: number
    /** ★ 强制全部转码（只给反向验证用：把归一化关掉 ⇒ 包内规格重新变得不统一） */
    forceAllTranscode?: boolean
  },
): Promise<PackNormalizationResult> {
  const dir = opts?.normalizeDir || NORMALIZE_DIR
  const ttl = opts?.reuseTtlMs ?? PACK_NORMALIZE_TTL_MS

  const probes: MediaProbe[] = []
  for (const c of clips) probes.push(await probeMedia(c.path))
  const base = opts?.baseSpec || chooseBaseSpec(probes)

  const plans: PackClipPlan[] = new Array(clips.length)
  const toTranscode: number[] = []

  for (let i = 0; i < clips.length; i++) {
    const spec = specOfProbe(probes[i])
    // 与基准【逐项一致】⇒ 直接复制（零转码、逐字节一致）
    if (!opts?.forceAllTranscode && isSameSpec(spec, base)) {
      plans[i] = {
        storyboardId: clips[i].storyboardId,
        sourcePath: clips[i].path,
        exportPath: clips[i].path,
        transcoded: false,
        reused: false,
        spec,
        durationSec: probes[i].durationSec,
      }
      continue
    }
    // ① 复用：已有未过期且规格达标的归一化产物 ⇒ 零转码
    const candidate = normalizedArtifactPath(episodeId, clips[i].storyboardId, base, dir)
    if (await canReuse(candidate, base, ttl)) {
      const p = await probeMedia(candidate)
      plans[i] = {
        storyboardId: clips[i].storyboardId,
        sourcePath: clips[i].path,
        exportPath: candidate,
        transcoded: true,
        reused: true,
        spec: specOfProbe(p),
        durationSec: p.durationSec,
      }
      continue
    }
    // ② 兜底：交给 normalizeClips 转码（只转规格与基准不同的少数镜）
    toTranscode.push(i)
  }

  if (toTranscode.length > 0) {
    const encode = opts?.encode || resolveMergeEncodeParams()
    const { files } = await normalizeClips(
      toTranscode.map(i => clips[i].path),
      encode,
      { target: { width: base.width, height: base.height, fps: base.fps }, forceTranscode: true },
    )
    for (let k = 0; k < toTranscode.length; k++) {
      const i = toTranscode[k]
      const produced = files[k]
      const target = normalizedArtifactPath(episodeId, clips[i].storyboardId, base, dir)
      let exportPath = produced
      try {
        // 改名成确定性名字 ⇒ 下次导出同一集可以零转码复用
        fs.mkdirSync(dir, { recursive: true })
        fs.renameSync(produced, target)
        exportPath = target
      } catch { /* 改名失败就保持原名（本次仍可用, 只是下次不能复用） */ }
      const p = await probeMedia(exportPath)
      plans[i] = {
        storyboardId: clips[i].storyboardId,
        sourcePath: clips[i].path,
        exportPath,
        transcoded: true,
        reused: false,
        spec: specOfProbe(p),
        durationSec: p.durationSec,
      }
    }
  }

  return {
    base,
    plans,
    transcodedCount: plans.filter(p => p?.transcoded).length,
    reusedCount: plans.filter(p => p?.reused).length,
  }
}
