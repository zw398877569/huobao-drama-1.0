/**
 * ★ msg-20270101-034: 导出【所有原始素材 (ZIP)】的【纯规划层】
 *
 * 【为什么单独一个文件】DB / ffprobe / 真实盘上的文件都在 merge-raw-pack.ts 里；
   本文件只做「给定每镜的素材路径 ⇒ 规划包内文件与 manifest 镜头条目」，
   ★ 不 import db / 不写盘 ⇒ 断言脚本可离线跑（零 HTTP · 零扣费 · 不碰生产库）。
 *
 * 【包内容口径（与成片包 export-pack 的关键差别）】
 *   · 不依赖合成状态：规划层【完全不读】composed_video_url ⇒ 没 compose 完的镜照样导出；
 *   · 不转码、不归一化：原样直拷（各镜原始规格可能不一致 —— 这是「原始素材」的应有之义）；
 *   · 文件名用【真实镜号】(storyboard_number)：不像成片包那样按勾选顺序重排；
 *   · BGM 只放【源文件一份】：不做 ducked（ducked 是按成片对白压低过的成品，对不上原始素材）。
 */
import path from 'path'
import type { ZipEntry } from '../utils/zip.js'

/** 镜号补零到至少两位（成片包同口径；但这里用的是【真实镜号】而不是勾选顺序） */
function pad2(n: number) { return String(n).padStart(2, '0') }

/** 一镜的原始素材（纯数据） */
export interface RawPackClipSpec {
  storyboard_id: number
  storyboard_number: number
  /** 库里存的原始素材 URL（用于 notes 里说明缺什么） */
  video_url: string | null
  /** 原始视频绝对路径（文件不存在 ⇒ null） */
  video_path: string | null
  audio_url: string | null
  audio_path: string | null
  subtitle_url: string | null
  subtitle_path: string | null
  /** 原始视频的 ffprobe 实测值（本地工具据此判断各镜规格是否一致） */
  duration_sec: number | null
  width: number | null
  height: number | null
  fps: number | null
  dialogue: Array<{ speaker: string; text: string }>
  characters: Array<{ id: number; name: string }>
  scene: { id: number | null; name: string | null }
  props: Array<{ id: number; name: string }>
}

/** manifest 里的一镜 */
export interface RawPackClip {
  storyboard_id: number
  storyboard_number: number
  video: string | null
  audio: string | null
  subtitle: string | null
  duration_sec: number | null
  width: number | null
  height: number | null
  fps: number | null
  dialogue: Array<{ speaker: string; text: string }>
  characters: Array<{ id: number; name: string }>
  scene: { id: number | null; name: string | null }
  props: Array<{ id: number; name: string }>
}

export interface RawPackManifest {
  generated_at: string
  drama: { id: number; title: string | null; style: string | null }
  episode: { id: number; number: number | null; title: string | null }
  clip_count: number
  total_duration_sec: number
  /** 包内 BGM 路径（本包只有源文件这一份） */
  bgm: string | null
  /** BGM 源文件名（服务器 data/media/bgm/ 下的纯文件名） */
  bgm_source: string | null
  notes: string[]
  clips: RawPackClip[]
}

export interface RawPackPlan {
  /** zip 内路径 → 源文件绝对路径 */
  entries: ZipEntry[]
  clips: RawPackClip[]
  notes: string[]
  bgm: string | null
  bgm_source: string | null
  total_duration_sec: number
}

/**
 * 规划包内容（纯函数 · 不碰 DB / 不写盘 ⇒ 可离线断言）
 *   · videos/ audio/ subtitles/ 各镜「有才放」；缺文件的镜【仍然出现在 manifest 的镜头列表里】
 *   · BGM 只放源文件一份（★ 不 ducked）
 */
export function planRawPack(
  clips: RawPackClipSpec[],
  bgmFile: string | null,
  bgmAbsPath: string | null,
): RawPackPlan {
  const entries: ZipEntry[] = []
  const out: RawPackClip[] = []
  const notes: string[] = []
  let total = 0

  for (const c of clips) {
    const no = c.storyboard_number
    const base = `sb-${pad2(no)}`
    let video: string | null = null
    let audio: string | null = null
    let subtitle: string | null = null

    if (c.video_path) {
      video = `videos/${base}.mp4`
      entries.push({ name: video, filePath: c.video_path })
    } else {
      notes.push(c.video_url
        ? `镜#${no}（storyboard_id=${c.storyboard_id}）缺原始视频：video_url 指向的文件不在盘上（${c.video_url}）`
        : `镜#${no}（storyboard_id=${c.storyboard_id}）缺原始视频：video_url 为空`)
    }

    if (c.audio_path) {
      audio = `audio/${base}.mp3`
      entries.push({ name: audio, filePath: c.audio_path })
    } else {
      notes.push(c.audio_url
        ? `镜#${no}（storyboard_id=${c.storyboard_id}）缺配音音轨：tts_audio_url 指向的文件不在盘上（${c.audio_url}）`
        : `镜#${no}（storyboard_id=${c.storyboard_id}）缺配音音轨：tts_audio_url 为空`)
    }

    if (c.subtitle_path) {
      subtitle = `subtitles/${base}.srt`
      entries.push({ name: subtitle, filePath: c.subtitle_path })
    } else {
      notes.push(c.subtitle_url
        ? `镜#${no}（storyboard_id=${c.storyboard_id}）缺字幕：subtitle_url 指向的文件不在盘上（${c.subtitle_url}）`
        : `镜#${no}（storyboard_id=${c.storyboard_id}）缺字幕：subtitle_url 为空`)
    }

    out.push({
      storyboard_id: c.storyboard_id,
      storyboard_number: no,
      video,
      audio,
      subtitle,
      duration_sec: c.duration_sec,
      width: c.width,
      height: c.height,
      fps: c.fps,
      dialogue: c.dialogue,
      characters: c.characters,
      scene: c.scene,
      props: c.props,
    })
    total += c.duration_sec || 0
  }

  // ★ BGM：只放源文件一份（★ 不做 ducked —— ducked 是按成片对白压低过的成品）
  let bgm: string | null = null
  let bgmSource: string | null = null
  if (bgmFile) {
    if (bgmAbsPath) {
      bgmSource = path.basename(bgmAbsPath)
      bgm = `bgm/${bgmSource}`
      entries.push({ name: bgm, filePath: bgmAbsPath })
    } else {
      notes.push(`BGM 源文件不在盘上：${bgmFile} ⇒ 本包不含 bgm/ 目录`)
    }
  }

  return {
    entries,
    clips: out,
    notes,
    bgm,
    bgm_source: bgmSource,
    total_duration_sec: Number(total.toFixed(3)),
  }
}

/** 组装 manifest（纯函数 ⇒ 可离线断言） */
export function buildRawPackManifest(params: {
  generatedAt: string
  drama: { id: number; title: string | null; style: string | null }
  episode: { id: number; number: number | null; title: string | null }
  plan: RawPackPlan
}): RawPackManifest {
  return {
    generated_at: params.generatedAt,
    drama: params.drama,
    episode: params.episode,
    clip_count: params.plan.clips.length,
    total_duration_sec: params.plan.total_duration_sec,
    bgm: params.plan.bgm,
    bgm_source: params.plan.bgm_source,
    notes: params.plan.notes,
    clips: params.plan.clips,
  }
}
