/**
 * ★ msg-20270101-034: 导出【所有原始素材 (ZIP)】—— 整集【未合成】原始画面 + 配音音轨 + 字幕 + BGM 源文件
 *
 * 【为什么要有这个包】现有【导出素材包】(merge-export-pack.ts) 是【成片包】：
 *   ① 后端规定「还有镜没合成完就 400、不导半成品包」；
 *   ② clips/ 里放的是 compose 产物（已配音 + 已烧字幕）⇒ 本地做精修 / 重混时拿不到原始素材。
 *   ⇒ 本包 = 整集全部镜的【原始素材】直拷：原始视频 / 原始配音 / 原始字幕 / BGM 源文件。
 *
 * 【与成片包的关键差别（别混）】
 *   · ★ 不依赖合成状态：本服务【完全不读】composed_video_url ⇒ 没 compose 完的镜照样导出；
 *   · ★ 不转码、不归一化：原样直拷（各镜原始规格可能不一致 —— 这正是「原始素材」的应有之义）；
 *   · 文件名用【真实镜号】(storyboard_number)：不像成片包那样按勾选顺序重排；
 *   · ★ BGM 只放【源文件一份】：不做 ducked（ducked 是按成片对白压低过的成品，对着未合成的原始素材对不上位）。
 *
 * 【零扣费 · 零写入生产】只读 storyboards / scenes / characters / props 与本集拼接设置；
 *   不触发生成 · 配音 · 合成 · 计费；不写 episodes / merge settings / 媒体库。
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
import { probeMedia } from '../utils/ffprobe-helpers.js'
import { resolveBgmPath } from './merge-bgm.js'
import { readMergeSettings } from './ffmpeg-merge.js'
import {
  planRawPack,
  buildRawPackManifest,
  type RawPackClipSpec,
} from './merge-raw-pack-plan.js'

// ★ 纯规划层单独放在 merge-raw-pack-plan.ts（不 import db ⇒ 断言脚本可离线跑）
export {
  planRawPack,
  buildRawPackManifest,
  type RawPackClipSpec,
  type RawPackClip,
  type RawPackManifest,
  type RawPackPlan,
} from './merge-raw-pack-plan.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const DATA_ROOT = path.resolve(__dirname, '../../../data')
const PACK_DIR = path.join(DATA_ROOT, 'temp', 'export-packs')

function toAbsPath(relativePath: string): string {
  if (path.isAbsolute(relativePath)) return relativePath
  if (relativePath.startsWith('static/')) return path.join(DATA_ROOT, relativePath)
  return path.join(DATA_ROOT, 'static', relativePath)
}

/** ★ 素材 URL → 绝对路径；文件不在盘上 ⇒ null（由调用方记进 notes） */
function resolveExisting(url: string | null | undefined): string | null {
  if (!url) return null
  const abs = toAbsPath(url)
  try {
    return fs.existsSync(abs) ? abs : null
  } catch {
    return null
  }
}

export interface RawPackResult {
  zipPath: string
  zipName: string
  clipCount: number
  totalDurationSec: number
}

/**
 * 构建本集的【所有原始素材包】(ZIP)：整集全部镜（★ 不依赖勾选 · 不依赖合成状态）。
 * @throws 本集没有镜头 → 抛错
 */
export async function buildRawPack(episodeId: number): Promise<RawPackResult> {
  const [ep] = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()
  if (!ep) throw new Error(`Episode ${episodeId} not found`)
  const [drama] = db.select().from(schema.dramas).where(eq(schema.dramas.id, ep.dramaId)).all()

  const sbs = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(schema.storyboards.storyboardNumber)
    .all()
  if (!sbs.length) throw new Error('本集没有镜头, 无法导出原始素材包')

  // 场景 / 角色 / 道具 的名字（与成片包同口径）
  const sceneIds = [...new Set(sbs.map(sb => sb.sceneId).filter(Boolean) as number[])]
  const scenes = sceneIds.length
    ? db.select().from(schema.scenes).where(inArray(schema.scenes.id, sceneIds)).all()
    : []
  const sceneName = new Map<number, string>(scenes.map(s => [s.id, s.location || '']))

  const sbIds = sbs.map(sb => sb.id)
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

  // ★ 原始素材：视频 / 配音 / 字幕（★ 不看 composed_video_url ⇒ 未合成完的镜照样导出）
  const probed = await Promise.all(sbs.map(async (sb) => {
    const videoPath = resolveExisting(sb.videoUrl)
    const probe = videoPath ? await probeMedia(videoPath) : null
    return { sb, videoPath, probe }
  }))

  const specs: RawPackClipSpec[] = probed.map(({ sb, videoPath, probe }) => ({
    storyboard_id: sb.id,
    storyboard_number: sb.storyboardNumber,
    video_url: sb.videoUrl ?? null,
    video_path: videoPath,
    audio_url: sb.ttsAudioUrl ?? null,
    audio_path: resolveExisting(sb.ttsAudioUrl),
    subtitle_url: sb.subtitleUrl ?? null,
    subtitle_path: resolveExisting(sb.subtitleUrl),
    duration_sec: probe ? Number((probe.durationSec || 0).toFixed(3)) : null,
    width: probe ? probe.width : null,
    height: probe ? probe.height : null,
    fps: probe ? probe.fps : null,
    dialogue: parseDialogueSegments(sb.dialogue, whitelist).segments.map(sg => ({ speaker: sg.speaker, text: sg.text })),
    characters: (charIdsBySb.get(sb.id) || []).map(id => ({ id, name: charName.get(id) || '' })),
    scene: { id: sb.sceneId ?? null, name: sb.sceneId ? (sceneName.get(sb.sceneId) || null) : null },
    props: (propIdsBySb.get(sb.id) || []).map(id => ({ id, name: propName.get(id) || '' })),
  }))

  // ★ BGM：成片设置里选中的那首（源文件一份）
  const bgmCfg = (readMergeSettings(episodeId) as any).bgm
  const bgmFile: string | null = bgmCfg?.file || null
  const bgmAbs = bgmFile ? resolveBgmPath(bgmFile) : null

  const plan = planRawPack(specs, bgmFile, bgmAbs)
  const manifest = buildRawPackManifest({
    generatedAt: now(),
    drama: { id: ep.dramaId, title: drama?.title || null, style: drama?.style || null },
    episode: { id: ep.id, number: ep.episodeNumber ?? null, title: ep.title || null },
    plan,
  })

  const manifestPath = writeTempFile('raw-manifest.json', JSON.stringify(manifest, null, 2))
  const entries: ZipEntry[] = [...plan.entries, { name: 'manifest.json', filePath: manifestPath }]
  const zipName = `episode-${episodeId}-raw-pack.zip`
  const zipPath = path.join(PACK_DIR, zipName)
  createZipFile(entries, zipPath)

  return {
    zipPath,
    zipName,
    clipCount: plan.clips.length,
    totalDurationSec: plan.total_duration_sec,
  }
}

function writeTempFile(name: string, content: string): string {
  fs.mkdirSync(PACK_DIR, { recursive: true })
  const p = path.join(PACK_DIR, `.tmp-${name}`)
  fs.writeFileSync(p, content, 'utf-8')
  return p
}
