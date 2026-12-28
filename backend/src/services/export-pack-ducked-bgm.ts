/**
 * ★ msg-20260728-006: 导出素材包里的【一条连续的、已 ducked 的 BGM】
 *
 * 【为什么在项目侧做 ducking】本地三款剪辑工具都做不出真 sidechain ducking
 *   （Concat 的 25 个 audio 效果包里没有 compressor/sidechain；OpenChatCut asar 里的 compressor 全是无关串；
 *     Editroom 的 set_audio 只有 gain_db）⇒ 本地只能静态压低一个固定音量差，对白段音乐仍然偏响。
 *
 * 【形态（PM 拍定）】导出【一条连续的、已 ducked 的 BGM】，而不是每镜 clip 自带 BGM
 *   —— 逐镜烘焙会让本地拼接时 BGM 在每个镜界重新起音/换段，一截一截比「音乐压住对白」更明显。
 *
 * 【做法】复用 merge 阶段的 sidechaincompress（对白轨当 sidechain key，整集时间线跑）
 *   · 对白 key 轨 = 包内各镜的音频【直拼】（与用户听到的对白完全一致 ⇒ ducking 对得上）
 *   · BGM 侧：aformat(48k/立体声) → volume(用户配的 dB) → atrim(直拼时长) → sidechaincompress → atrim
 *   · BGM 输入带 `-stream_loop -1`（循环铺满；与 merge 阶段行为一致）
 *
 * ★ 不逐镜烘焙 BGM 进 clip（PM 边界）—— clip 的音频链路不动，仍是 compose 产物的逐字节副本。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ffmpeg from 'fluent-ffmpeg'
import { buildDuckedBgmChain, resolveBgmPath, type MergeBgmConfig } from './merge-bgm.js'
import { probeMedia } from '../utils/ffprobe-helpers.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
/** 渲染产物目录（生产默认：data/temp/export-packs/ —— 与导出包 ZIP 同目录，1 小时 TTL 自动清） */
export const DUCKED_BGM_OUT_DIR = path.resolve(__dirname, '../../../data/temp/export-packs')

export interface DuckedBgmResult {
  /** 包内路径（bgm/<文件名>） */
  fileName: string
  /** 渲染产物绝对路径 */
  absPath: string
  durationSec: number
  sizeBytes: number
  /** 原始 BGM 素材文件名（data/media/bgm/ 下的纯文件名） */
  sourceFile: string
  ducking: {
    volumeDb: number
    threshold: number
    ratio: number
    attack: number
    release: number
  }
}

/**
 * 渲染一条连续的、已按对白 ducked 的 BGM。
 * @returns 没配 BGM / 素材不在 / 有镜没音轨 ⇒ null（不渲染，导出包里就没有 bgm/）
 */
export async function renderDuckedBgm(opts: {
  episodeId: number
  /** 包内 clips 的【实际文件】顺序（= 直拼时间线） */
  clipPaths: string[]
  /** 直拼总时长（不含转场重叠） */
  totalDurationSec: number
  bgm: MergeBgmConfig
  /** 渲染产物目录（不传 = 生产默认 DUCKED_BGM_OUT_DIR） */
  outDir?: string
}): Promise<DuckedBgmResult | null> {
  const bgmAbs = resolveBgmPath(opts.bgm?.file || '')
  if (!bgmAbs) return null
  if (!opts.clipPaths?.length) return null
  const total = Number(opts.totalDurationSec || 0)
  if (!(total > 0)) return null

  // ★ 有镜没音轨 ⇒ 不渲染（避免造出与对白对不齐的 BGM）
  for (const p of opts.clipPaths) {
    const probe = await probeMedia(p)
    if (!probe.hasAudio) return null
  }

  const outDir = opts.outDir || DUCKED_BGM_OUT_DIR
  fs.mkdirSync(outDir, { recursive: true })
  const baseName = path.basename(bgmAbs).replace(/\.[^.]+$/, '')
  const outFile = `episode-${opts.episodeId}-${baseName}-ducked.m4a`
  const outPath = path.join(outDir, outFile)

  // ── filter 链：对白 key 轨（各镜音频直拼）→ BGM ducking
  const filters: string[] = []
  if (opts.clipPaths.length === 1) {
    filters.push('[0:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=N/SR/TB[dlgmix]')
  } else {
    for (let i = 0; i < opts.clipPaths.length; i++) {
      filters.push(`[${i}:a]aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetpts=N/SR/TB[a${i}]`)
    }
    const labels = opts.clipPaths.map((_, i) => `[a${i}]`).join('')
    filters.push(`${labels}concat=n=${opts.clipPaths.length}:v=0:a=1[dlgmix]`)
  }
  const chain = buildDuckedBgmChain('dlgmix', opts.bgm, opts.clipPaths.length, total)
  filters.push(...chain.filters)

  await new Promise<void>((resolve, reject) => {
    const cmd = ffmpeg()
    for (const p of opts.clipPaths) cmd.input(p)
    cmd.input(bgmAbs).inputOptions(['-stream_loop', '-1'])
    cmd
      .complexFilter(filters.join(';'))
      .outputOptions([
        '-map', `[${chain.outputLabel}]`,
        '-c:a', 'aac',
        '-b:a', '192k',
        '-ar', '48000',
        '-ac', '2',
      ])
      .output(outPath)
      .on('end', () => resolve())
      .on('error', (err) => reject(err))
      .run()
  }).catch((err) => {
    throw new Error(`ducked-bgm-render-failed: ${err.message}`)
  })

  const probe = await probeMedia(outPath)
  const sizeBytes = fs.statSync(outPath).size
  return {
    fileName: `bgm/${outFile}`,
    absPath: outPath,
    durationSec: Number((probe.durationSec || 0).toFixed(3)),
    sizeBytes,
    sourceFile: path.basename(bgmAbs),
    ducking: {
      volumeDb: Number(opts.bgm.volumeDb),
      threshold: Number(opts.bgm.threshold),
      ratio: Number(opts.bgm.ratio),
      attack: Number(opts.bgm.attack),
      release: Number(opts.bgm.release),
    },
  }
}
