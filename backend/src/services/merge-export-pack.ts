/**
 * ★ Sprint 40 T1 (PM msg-20261112-171): 导出【素材包】(ZIP) —— 人工精修的输入。
 *
 * 【为什么】OpenChatCut 之类通用剪辑器不知道「哪一镜是谁在说哪句台词」→ 光给它一堆 mp4
 *   它只能按顺序拼, 台词/角色/道具全丢了 → 所以这个包的核心是 manifest.json
 *   (剧/集/每镜的时长·起点·场景·角色·台词·道具·提示词), clips/ 与 subtitles/ 是素材。
 *
 * 【不重编码】clips/ 里是 compose 产出的 mp4 【直接复制】→ 文件与源逐字节一致
 *   (可被 md5/ffprobe 验证)。本项目不引 zip 依赖 → 手写了一个 STORE 方式的最小 ZIP 写入器
 *   (backend/src/utils/zip.ts): mp4/srt 本身已是压缩格式, 再 deflate 几乎不省空间。
 *
 * 【不导出半成品】本集还有镜没合成完 → 直接报错并列出缺哪几镜 (不导一个缺镜的包)。
 */
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { now } from '../utils/response.js'
import { parseDialogueSegments } from '../utils/dialogue-parser.js'
import { getEpisodeSpeakerWhitelist } from '../utils/speaker-whitelist.js'
import { createZipFile, type ZipEntry } from '../utils/zip.js'
import {
  cleanupOldPackNormalizedArtifacts,
  normalizePackClips,
  type PackClipInput,
  type PackClipSpec,
} from './export-pack-normalize.js'
import { renderDuckedBgm } from './export-pack-ducked-bgm.js'
import { readMergeSettings } from './ffmpeg-merge.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_ROOT = path.resolve(__dirname, '../../../data')
const PACK_DIR = path.join(DATA_ROOT, 'temp', 'export-packs')
/** 导出包在临时目录的保留时长 (1 小时) —— 过期自动清, 不长期占磁盘 */
const PACK_TTL_MS = 60 * 60 * 1000

function toAbsPath(relativePath: string): string {
  if (path.isAbsolute(relativePath)) return relativePath
  if (relativePath.startsWith('static/')) return path.join(DATA_ROOT, relativePath)
  return path.join(DATA_ROOT, 'static', relativePath)
}

function pad2(n: number) { return String(n).padStart(2, '0') }

/** 清掉过期的导出包 */
export function cleanupOldExportPacks(nowMs = Date.now()): number {
  let removed = 0
  try {
    for (const f of fs.readdirSync(PACK_DIR)) {
      const p = path.join(PACK_DIR, f)
      try {
        const st = fs.statSync(p)
        if (nowMs - st.mtimeMs > PACK_TTL_MS) { fs.unlinkSync(p); removed++ }
      } catch { /* ignore */ }
    }
  } catch { /* 目录不存在 → 没有可清的 */ }
  return removed
}

export interface MergePackClip {
  index: number
  storyboard_id: number
  file: string
  subtitle_file: string | null
  duration_sec: number
  start_in_pack_sec: number
  scene: { id: number | null; name: string | null }
  characters: Array<{ id: number; name: string }>
  dialogue: Array<{ speaker: string; text: string }>
  props: Array<{ id: number; name: string }>
  video_prompt: string | null
  note: string | null
  /**
   * ★ msg-20260728-005: 该镜在包内是否【不是 compose 原件的逐字节副本】
   *   （true = 被转码到统一规格，或复用了已归一化的产物）
   *   ⇒ 既有 12 个字段语义不变，只是多一个标记（只增不减）
   */
  transcoded?: boolean
}

export interface MergePackManifest {
  generated_at: string
  drama: { id: number; title: string | null; style: string | null }
  episode: { id: number; number: number | null; title: string | null }
  total_duration_sec: number
  clip_count: number
  bgm: string | null
  clips: MergePackClip[]
  /** ★ msg-20260728-005: 本包的归一化说明（新增项；既有 7 项语义不变） */
  normalization?: {
    base_spec: {
      width: number
      height: number
      fps: number
      pix_fmt: string
      video_codec: string
      audio_codec: string
      audio_sample_rate: number
      audio_channels: number
    }
    transcoded_count: number
    reused_count: number
    note: string
  }
  /** ★ msg-20260728-006: bgm/ 里那条【已 ducked 的 BGM】的说明（新增项） */
  bgm_meta?: {
    /** 包内路径（bgm/<文件名>） */
    file: string
    /** 原始 BGM 素材文件名（data/media/bgm/ 下的纯文件名） */
    source_file: string
    duration_sec: number
    size_bytes: number
    ducking: { volumeDb: number; threshold: number; ratio: number; attack: number; release: number }
  } | null
  /** ★ msg-20260728-006: 口径注记（新增项；既有项语义不变） */
  notes?: string[]
}

export interface MergePackResult {
  zipPath: string
  zipName: string
  clipCount: number
  totalDurationSec: number
}

/**
 * 组装导出包的 manifest（纯函数 · 不碰 DB/文件 ⇒ 可离线断言）
 *   ★ msg-20260728-005: total_duration_sec 由 clips 的 duration_sec 逐镜累加得出
 *     ⇒ 与包内文件的实测时长天然自洽（末镜起点 + 时长 == total_duration_sec）
 */
export function buildPackManifest(params: {
  generatedAt: string
  drama: { id: number; title: string | null; style: string | null }
  episode: { id: number; number: number | null; title: string | null }
  clips: MergePackClip[]
  bgm: string | null
  base: PackClipSpec
  transcodedCount: number
  reusedCount: number
  notes?: string[]
  bgmMeta?: MergePackManifest['bgm_meta']
}): MergePackManifest {
  const total = params.clips.reduce((acc, c) => acc + (c.duration_sec || 0), 0)
  return {
    generated_at: params.generatedAt,
    drama: params.drama,
    episode: params.episode,
    total_duration_sec: Number(total.toFixed(3)),
    clip_count: params.clips.length,
    bgm: params.bgm,
    clips: params.clips,
    notes: params.notes || [],
    bgm_meta: params.bgmMeta ?? null,
    normalization: {
      base_spec: {
        width: params.base.width,
        height: params.base.height,
        fps: params.base.fps,
        pix_fmt: params.base.pixFmt,
        video_codec: params.base.videoCodec,
        audio_codec: params.base.audioCodec,
        audio_sample_rate: params.base.audioSampleRate,
        audio_channels: params.base.audioChannels,
      },
      transcoded_count: params.transcodedCount,
      reused_count: params.reusedCount,
      note: 'clips[].transcoded=true ⇒ 该镜在包内不是 compose 原件的逐字节副本（转码或复用归一化产物）；duration_sec / start_in_pack_sec 按包内实际文件 ffprobe 实测',
    },
  }
}

/**
 * 构建本集的素材包 (ZIP)。
 * @param opts.storyboardIds ★ 单 msg-20261201-010: 只导出【选中的镜】(不传 = 整集 = 与改动前一致)
 * @throws 本集还有镜没合成完 → 抛错 (message 里列出缺哪几镜)
 */
export async function buildMergeExportPack(
  episodeId: number,
  opts?: { storyboardIds?: number[] | null },
): Promise<MergePackResult> {
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
  if (!ep) throw new Error(`Episode ${episodeId} not found`)
  const [drama] = db.select().from(schema.dramas).where(eq(schema.dramas.id, ep.dramaId)).all()

  const sbs = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(schema.storyboards.storyboardNumber)
    .all()
  if (!sbs.length) throw new Error('本集没有镜头, 无法导出素材包')

  // ★ 单 010: 只导出【选中的镜】(勾选范围; 不传 = 整集 = 与改动前逐字一致)
  let targetSbs = sbs
  if (opts?.storyboardIds) {
    const wanted = new Set(opts.storyboardIds.map(Number).filter(n => Number.isInteger(n)))
    const notInEpisode = [...wanted].filter(id => !sbs.some(sb => sb.id === id))
    if (notInEpisode.length) {
      throw new Error(`分镜 ${notInEpisode.join('、')} 不属于本集, 无法导出素材包`)
    }
    targetSbs = sbs.filter(sb => wanted.has(sb.id))
    if (!targetSbs.length) throw new Error('至少选择一个分镜才能导出素材包')
  }

  // ★ 没合成完的镜 → 明确报错并列出缺哪几镜 (不导半成品包)
  const missing = targetSbs.filter(sb => !sb.composedVideoUrl)
  if (missing.length) {
    throw new Error(
      `还有 ${missing.length} 个镜头没合成完, 不能导出素材包: `
      + missing.map(sb => `#${sb.storyboardNumber}`).join('、')
    )
  }

  // 场景 / 角色 / 道具 的名字
  const sceneIds = [...new Set(targetSbs.map(sb => sb.sceneId).filter(Boolean) as number[])]
  const scenes = sceneIds.length
    ? db.select().from(schema.scenes).where(inArray(schema.scenes.id, sceneIds)).all()
    : []
  const sceneName = new Map<number, string>(scenes.map(s => [s.id, s.location || '']))

  // ★ 角色/道具 都在【关联表】里 (storyboards 表上没有这两个列):
  //   角色 = storyboardCharacters, 道具 = storyboardProps
  //   ★ 踩过一次坑: 一开始去读 sb.character_ids (那列根本不存在) → manifest 里 characters[] 全是空的
  const sbIds = targetSbs.map(sb => sb.id)
  const charLinks = db.select().from(schema.storyboardCharacters)
    .where(inArray(schema.storyboardCharacters.storyboardId, sbIds)).all()
  const charIdsBySb = new Map<number, number[]>()
  for (const l of charLinks) {
    const arr = charIdsBySb.get(l.storyboardId) || []
    arr.push(l.characterId)
    charIdsBySb.set(l.storyboardId, arr)
  }
  const allCharIds = [...new Set([...charIdsBySb.values()].flat())]
  const chars = allCharIds.length
    ? db.select().from(schema.characters).where(inArray(schema.characters.id, allCharIds)).all()
    : []
  const charName = new Map<number, string>(chars.map(c => [c.id, c.name]))

  const propLinks = db.select().from(schema.storyboardProps)
    .where(inArray(schema.storyboardProps.storyboardId, sbIds)).all()
  const propIdsBySb = new Map<number, number[]>()
  for (const l of propLinks) {
    const arr = propIdsBySb.get(l.storyboardId) || []
    arr.push(l.propId)
    propIdsBySb.set(l.storyboardId, arr)
  }
  const allPropIds = [...new Set([...propIdsBySb.values()].flat())]
  const props = allPropIds.length
    ? db.select().from(schema.props).where(inArray(schema.props.id, allPropIds)).all()
    : []
  const propName = new Map<number, string>(props.map(p => [p.id, p.name]))

  const whitelist = getEpisodeSpeakerWhitelist(episodeId)

  // ★ msg-20260728-005: 两段式归一化 —— 包内 clips 必须【规格统一】
  //   ① 复用 NORMALIZE_DIR 里已有的归一化产物（未过期且规格达标 ⇒ 零转码）
  //   ② 兜底：只对【规格与基准不同的少数镜】转码（复用 merge 的 normalizeClips）
  //   ★ duration_sec / start_in_pack_sec 一律用【实际导出文件】ffprobe 实测值（不沿用转码前的旧值）
  const packClipInputs: PackClipInput[] = []
  for (const sb of targetSbs) {
    const abs = toAbsPath(sb.composedVideoUrl as string)
    if (!fs.existsSync(abs)) {
      throw new Error(`镜#${sb.storyboardNumber} 的合成视频不在了 (${sb.composedVideoUrl}), 不能导出素材包`)
    }
    packClipInputs.push({ storyboardId: sb.id, path: abs })
  }
  const norm = await normalizePackClips(episodeId, packClipInputs)

  const entries: ZipEntry[] = []
  const clips: MergePackClip[] = []
  let start = 0
  for (let i = 0; i < targetSbs.length; i++) {
    const sb = targetSbs[i]
    const base = `sb-${pad2(i + 1)}`
    const plan = norm.plans[i]
    const duration = Number((plan.durationSec || 0).toFixed(3))
    const fileName = `${base}.mp4`
    entries.push({ name: `clips/${fileName}`, filePath: plan.exportPath })

    // SRT: 有才放 (没造空文件); manifest 里对应字段写 null
    let subtitleFile: string | null = null
    if (sb.subtitleUrl) {
      const srtAbs = toAbsPath(sb.subtitleUrl)
      if (fs.existsSync(srtAbs)) {
        subtitleFile = `subtitles/${base}.srt`
        entries.push({ name: subtitleFile, filePath: srtAbs })
      }
    }

    const parsed = parseDialogueSegments(sb.dialogue, whitelist)
    clips.push({
      index: i + 1,
      storyboard_id: sb.id,
      file: `clips/${fileName}`,
      subtitle_file: subtitleFile,
      duration_sec: duration,
      start_in_pack_sec: Number(start.toFixed(3)),
      scene: { id: sb.sceneId ?? null, name: sb.sceneId ? (sceneName.get(sb.sceneId) || null) : null },
      characters: (charIdsBySb.get(sb.id) || []).map(id => ({ id, name: charName.get(id) || '' })),
      // ★ 台词原文: 不改写 / 不翻译 / 不合并说话人
      dialogue: parsed.segments.map(sg => ({ speaker: sg.speaker, text: sg.text })),
      props: (propIdsBySb.get(sb.id) || []).map(id => ({ id, name: propName.get(id) || '' })),
      video_prompt: sb.videoPrompt || null,
      note: sb.description || sb.title || null,
      transcoded: plan.transcoded,
    })
    start += duration
  }

  let bgmEntry: string | null = null
  let bgmMeta: MergePackManifest['bgm_meta'] = null
  const notes: string[] = []
  // ★ msg-20260728-006: bgm/ 里放【一条连续的、已按对白 ducked 的 BGM】
  //   （不是原始素材直拷 —— 本地做不出真 sidechain ducking；也不是逐镜烘焙进 clip）
  const bgmCfg = (readMergeSettings(episodeId) as any).bgm
  const bgmFileName = bgmCfg?.file || ''
  const isSubsetExport = !!(opts?.storyboardIds && opts.storyboardIds.length > 0)
  if (bgmFileName && isSubsetExport) {
    // ★ 选镜导出不做 ducked BGM（ducking 必须与同一集的对白对齐）—— PM 拍板：整集限定
    notes.push('选镜导出不含 ducked BGM（ducking 必须与同一集的对白对齐）⇒ 需要 BGM 请整集导出')
  } else if (bgmFileName) {
    const totalDur = clips.reduce((acc, c) => acc + (c.duration_sec || 0), 0)
    const ducked = await renderDuckedBgm({
      episodeId,
      clipPaths: norm.plans.map(p => p.exportPath),
      totalDurationSec: totalDur,
      bgm: bgmCfg,
    })
    if (ducked) {
      bgmEntry = ducked.fileName
      bgmMeta = {
        file: ducked.fileName,
        source_file: ducked.sourceFile,
        duration_sec: ducked.durationSec,
        size_bytes: ducked.sizeBytes,
        ducking: ducked.ducking,
      }
      entries.push({ name: bgmEntry, filePath: ducked.absPath })
      notes.push('BGM 已按对白 ducked，本地 100% 音量直接铺全片即可')
      notes.push('时长按直拼计，未含转场重叠')
    }
  }

  const manifest = buildPackManifest({
    generatedAt: now(),
    drama: { id: ep.dramaId, title: drama?.title || null, style: drama?.style || null },
    episode: { id: ep.id, number: ep.episodeNumber ?? null, title: ep.title || null },
    clips,
    bgm: bgmEntry,
    base: norm.base,
    transcodedCount: norm.transcodedCount,
    reusedCount: norm.reusedCount,
    notes,
    bgmMeta,
  })
  entries.push({ name: 'manifest.json', filePath: writeTempFile('manifest.json', JSON.stringify(manifest, null, 2)) })

  cleanupOldExportPacks()
  cleanupOldPackNormalizedArtifacts()
  const zipName = `episode-${episodeId}-export-pack.zip`
  const zipPath = path.join(PACK_DIR, zipName)
  createZipFile(entries, zipPath)
  return { zipPath, zipName, clipCount: clips.length, totalDurationSec: Number(start.toFixed(3)) }
}

function writeTempFile(name: string, content: string): string {
  fs.mkdirSync(PACK_DIR, { recursive: true })
  const p = path.join(PACK_DIR, `.tmp-${name}`)
  fs.writeFileSync(p, content, 'utf-8')
  return p
}
