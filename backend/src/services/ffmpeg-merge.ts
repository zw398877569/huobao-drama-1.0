/**
 * FFmpeg 多镜头拼接 — 将所有合成后的镜头视频拼接为一集
 *
 * Sprint 11 Task B + F (PM msg-20261016-001):
 *
 *   B (P0, 最严重) — 拼接丢全部音频:
 *     修前: concat demuxer 遇到流结构不一致的输入 (部分 clip 有 aac 音轨、部分没有)
 *           会【静默降级为纯视频输出, rc=0 不报错】。实测三个成片全是纯视频单流
 *           (merged/f691d993 97s / 2f875e7a 221s / db4a12b1 108s)。
 *     根因: episode 12 的 19 个 composed 片段只有 3 个带音轨 (其余 16 个 compose 时
 *           走了 -an, 由 Task C 修复), 混合流 concat 后音频全丢。
 *     修后: doMerge 前置【音频归一化】— 遍历所有 clip, ffprobe 检测音轨, 缺失的用
 *           ffmpeg -f lavfi -i anullsrc 补一条等长静音轨, 统一 h264+aac+分辨率+帧率
 *           (xfade 硬性要求规格一致)。归一化失败的 clip fail-fast 抛错, 不静默跳过。
 *
 *   F (P2, 依赖 A + B) — 拼接转场:
 *     修后: 相邻 clip 加 200ms xfade 交叉淡化 + 音频 acrossfade。可开关
 *           (MERGE_XFADE=0 关闭), xfade 失败时 fallback 到硬切 concat 而非整个
 *           merge 失败 (质量提升不能以"导出不了"为代价)。
 *
 *   用户 2026-10-16 拍板 D3: sound_effect / bgm_prompt 转真实音频文件本期【不做】
 *   (需新增音频生成能力)。Task A 修好后这两列会进 video_prompt 由 H3 生成。
 */
import ffmpeg from 'fluent-ffmpeg'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { v4 as uuid } from 'uuid'
import { db, schema } from '../db/index.js'
import { eq } from 'drizzle-orm'
import { now } from '../utils/response.js'
import { logTaskError, logTaskProgress, logTaskStart, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
// Sprint 11 Task B/F (PM msg-20261016-001): 归一化前 ffprobe 探测音轨/分辨率/帧率
import { probeMedia, type MediaProbe } from '../utils/ffprobe-helpers.js'
// ★ Sprint 40 T2 (PM msg-20261112-171): BGM 铺底 + 对白 ducking —— 纯逻辑在独立模块 (好解耦 + 可离线断言)
import {
  DEFAULT_MERGE_BGM, BGM_DIR, resolveBgmPath, validateBgmConfig, buildBgmMixChain,
  type MergeBgmConfig, type BgmMixChain,
} from './merge-bgm.js'
// ★ Sprint 40 T3: 逐镜缝音效 (纯逻辑模块) + ★ Sprint 40 T4: 片头/集数卡
import {
  DEFAULT_MERGE_SFX, SFX_DIR, resolveSfxPath, validateSfxConfig, buildSfxMixChain,
  type MergeSfxConfig, type SfxPlacement,
} from './merge-sfx.js'
import {
  DEFAULT_MERGE_TITLE_CARD, validateTitleCardConfig, generateTitleCard,
  type MergeTitleCardConfig,
} from './merge-title-card.js'
// ★ Sprint 41 单 179: 拼接产物的像素格式 + 免重编码判据 (纯逻辑模块)
import {
  TARGET_PIX_FMT, canCopyClipWithoutTranscode,
} from './merge-codec-spec.js'
// ★ 单 msg-20261201-010: 拼接导出支持【勾选分镜】—— 纯逻辑 (选哪些 / 顺序 / 镜缝重映射)
import {
  remapGapsBySelection,
  type MergeCandidate,
  type MergeSelection,
} from './merge-selection.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STORAGE_ROOT = process.env.STORAGE_PATH || path.resolve(__dirname, '../../../data/static')
const DATA_ROOT = path.resolve(__dirname, '../../../data')

// Task F: xfade 转场时长 (秒) — 用户 2026-10-16 拍板 D2 锁定 200ms
//   (>500ms 观感会明显"镜头交叠", 不擅自调大)
// ★ Sprint 38 T1-F (PM msg-20261110-165): PM 2026-11-10 拍板改成 400ms ——
//   24fps + 模型运动幅度小 + 0.2s 的短叠化 (观感接近硬切) 把镜间跳变凸显出来了;
//   0.4s 仍在『>500ms 会镜头交叠』的顾虑之内, 先试一版。
//   可用环境变量 MERGE_XFADE_MS 调 (100~800), 方便 PM 再试 0.3 / 0.5 而不用改代码。
//   ★ 视频 xfade 与音频 acrossfade 用的是同一个 D (音画总时长必须一致, 见下面的 acrossfade)。
const XFADE_DURATION = (() => {
  const raw = Number(process.env.MERGE_XFADE_MS)
  if (Number.isFinite(raw) && raw >= 100 && raw <= 800) return raw / 1000
  return 0.4
})()
// Task F: 转场开关 (env MERGE_XFADE=0 可关, 便于 QA 做 A/B 对照)
const XFADE_ENABLED = process.env.MERGE_XFADE !== '0'
// Task B: 归一化输出目录
// ★ msg-20260728-005: 导出素材包的归一化产物也放这里 (导出包服务 import 这个常量)
export const NORMALIZE_DIR = path.join(STORAGE_ROOT, 'temp', 'merge-normalized')

function toAbsPath(relativePath: string): string {
  if (path.isAbsolute(relativePath)) return relativePath
  if (relativePath.startsWith('static/')) return path.join(DATA_ROOT, relativePath)
  return path.join(STORAGE_ROOT, relativePath)
}

/**
 * 拼接一集的所有合成镜头视频
 */
export async function mergeEpisodeVideos(
  episodeId: number,
  dramaId: number,
  options?: {
    transitions?: MergeTransitionConfig
    grade?: MergeGradeConfig
    subtitleStage?: MergeSubtitleStage
    /** ★ Sprint 40 T2: BGM 铺底 + 对白 ducking (不传 = 不加 BGM = 与改动前逐样本一致) */
    bgm?: MergeBgmConfig | null
    /** ★ Sprint 40 T3: 逐镜缝音效 (不传 = 不加音效) */
    sfx?: MergeSfxConfig | null
    /** ★ Sprint 40 T4: 片头 / 集数卡 (不传或 enabled=false = 不加片头) */
    titleCard?: MergeTitleCardConfig | null
    /**
     * ★ 单 msg-20261201-010: 勾选模式的选择结果 (不传 / mode='all' = 整集 = 与改动前逐字一致)
     */
    selection?: MergeSelection | null
    /**
     * ★ 单 msg-20261201-010: 勾到【还没合成】的镜时, 由调用方注入"先把它合成掉"的能力
     *   (路由层注入 → 避免 ffmpeg-merge ↔ ffmpeg-compose 的循环依赖)
     */
    prepareClips?: (
      candidates: MergeCandidate[],
    ) => Promise<Map<number, { ok: boolean; url?: string; reason?: string }>>
  },
): Promise<number> {
  const storyboards = db.select().from(schema.storyboards)
    .where(eq(schema.storyboards.episodeId, episodeId))
    .orderBy(schema.storyboards.storyboardNumber)
    .all()

  const selection = options?.selection || null
  const explicitMode = selection?.mode === 'explicit'

  // ── 整集模式 (老路径): 行为必须与改动前逐字一致 ──
  const composedStoryboards = storyboards.filter(sb => !!sb.composedVideoUrl)
  if (!explicitMode && composedStoryboards.length !== storyboards.length) {
    throw new Error(`Only composed storyboards can be merged (${composedStoryboards.length}/${storyboards.length} ready)`)
  }
  // ★ 单 010 勾选模式: 只算【选中的且已合成】的那些 (未选中的已合成片不进这次拼接)
  const videos = explicitMode
    ? (selection?.ready || []).map(c => c.composedVideoUrl).filter(Boolean) as string[]
    : (composedStoryboards.map(sb => sb.composedVideoUrl).filter(Boolean) as string[])

  if (!explicitMode && videos.length === 0) throw new Error('No videos to merge')

  // ★ 单 010: 勾选模式 → 这批镜是【用户勾的】(按镜号升序), 不是全量
  const selectedCandidates = explicitMode ? (selection?.selected || []) : []
  if (explicitMode && selectedCandidates.length === 0) {
    throw new Error('至少选择一个分镜才能拼接')
  }

  logTaskStart('MergeTask', 'episode-merge', {
    episodeId, dramaId,
    clips: explicitMode ? selectedCandidates.length : videos.length,
    mode: explicitMode ? 'partial-selection' : 'full-episode',
  })

  // 创建 merge 记录
  const ts = now()
  const res = db.insert(schema.videoMerges).values({
    episodeId,
    dramaId,
    title: `Episode ${episodeId} Merge`,
    provider: 'ffmpeg',
    model: 'ffmpeg-concat-h264-aac',
    status: 'processing',
    scenes: JSON.stringify(videos),
    // ★ 单 010: 记下这次拼了哪几镜 (partial 时用户要看得到)
    storyboardIds: explicitMode ? JSON.stringify(selectedCandidates.map(c => c.id)) : null,
    createdAt: ts,
  }).run()
  const mergeId = Number(res.lastInsertRowid)

  // 异步执行 (★ Sprint 39 T2: 逐镜缝转场配置透传给拼接执行)
  const runMerge = async () => {
    if (!explicitMode) {
      // ★ 整集: 老流程一字不改
      await doMerge(
        mergeId, episodeId, videos, options?.transitions, options?.grade, options?.subtitleStage,
        composedStoryboards, options?.bgm, options?.sfx, options?.titleCard,
      )
      return
    }

    // ★ 单 010 勾选模式: 选中的镜里, 还没合成的先合成掉 (不许静默少镜)
    const sbById = new Map(storyboards.map(sb => [sb.id, sb]))
    const listIndexById = new Map(storyboards.map((sb, i) => [sb.id, i]))
    const composeResults = selection?.needsCompose?.length && options?.prepareClips
      ? await options.prepareClips(selection.needsCompose)
      : new Map<number, { ok: boolean; url?: string; reason?: string }>()

    const finalClips: Array<{ sb: any; url: string }> = []
    const skipped: Array<{ id: number; storyboard_number: number; reason: string }> = []
    for (const c of selectedCandidates) {
      const sb = sbById.get(c.id)
      if (!sb) continue
      if (c.composedVideoUrl) {
        finalClips.push({ sb, url: c.composedVideoUrl })
        continue
      }
      const r = composeResults.get(c.id)
      if (r?.ok && r.url) {
        finalClips.push({ sb, url: r.url })
      } else {
        skipped.push({
          id: c.id,
          storyboard_number: c.storyboardNumber,
          reason: r?.reason || '合成失败 (未返回错误信息)',
        })
      }
    }

    // 把最终入片的镜与被跳过的镜落进 merge 记录 (用户能查到这次拼了什么)
    db.update(schema.videoMerges)
      .set({
        scenes: JSON.stringify(finalClips.map(c => c.url)),
        skippedStoryboards: JSON.stringify(skipped),
      })
      .where(eq(schema.videoMerges.id, mergeId)).run()

    if (skipped.length) {
      logTaskWarn('MergeTask', 'merge-selection-skipped', {
        mergeId, episodeId,
        skipped: skipped.map(s => ({ id: s.id, shot: s.storyboard_number, reason: s.reason })),
        hint: '选中的镜里有几个没合成成功 → 已跳过并在结果里回报 (其余照常拼)',
      })
    }
    if (!finalClips.length) {
      throw new Error(`选中的 ${selectedCandidates.length} 个分镜一个都没合成成功, 无法拼接`)
    }

    // ★ 镜缝按【选中集合里的相邻关系】重映射 (原来标给某镜的转场, 只在前一个镜也被选中时生效)
    const listPositions = finalClips.map(c => listIndexById.get(c.sb.id) ?? 0)
    // ★ 部分拼接不许覆盖整集成片字段 (episodes.videoUrl = 整集成片)
    const writeBack = finalClips.length === storyboards.length
    await doMerge(
      mergeId, episodeId, finalClips.map(c => c.url),
      options?.transitions, options?.grade, options?.subtitleStage,
      finalClips.map(c => c.sb), options?.bgm, options?.sfx, options?.titleCard,
      { listPositions, writeBack },
    )
  }

  runMerge().catch(err => {
    logTaskError('MergeTask', 'episode-merge', { mergeId, episodeId, error: err.message })
    console.error(`[Merge] Failed:`, err)
    db.update(schema.videoMerges)
      .set({ status: 'failed', errorMsg: err.message })
      .where(eq(schema.videoMerges.id, mergeId)).run()
  })

  return mergeId
}

/**
 * ★ Sprint 38 T1-B (PM msg-20261110-165): 从各 clip 的探测结果里挑【最常见】的规格当归一化基准。
 *
 * 【为什么】原来取【第一个 clip】当基准 → 混分辨率时, 多数派片段全被上采样放大
 *   (放大不增细节, 成片整体发软), 而且每个不符的片段都要转一遍码 (实测 19 段转了 18 段)。
 *   取最常见的那档 → 多数派不用转码, 少数派才转。
 *
 * 【口径】数量多的优先; 数量相同时按【首次出现顺序】(Map 保序 + sort 稳定) → 与旧行为最接近。
 *   宽高取偶数 (h264 要求), 帧率探测不到按 30 算。
 *
 * 导出成纯函数 → 可以离线断言 (不用跑 ffmpeg)。
 */
export function rankSpecsByFrequency(
  probes: Array<{ width?: number; height?: number; fps?: number }>,
): Array<{ key: string; count: number; spec: { width: number; height: number; fps: number } }> {
  const counts = new Map<string, { width: number; height: number; fps: number; count: number }>()
  for (const p of probes || []) {
    const pw = Number(p?.width || 0), ph = Number(p?.height || 0), pf = Number(p?.fps || 0)
    if (!(pw > 0 && ph > 0)) continue
    const w = pw % 2 === 0 ? pw : pw - 1
    const h = ph % 2 === 0 ? ph : ph - 1
    const f = pf > 0 ? pf : 30
    const key = `${w}x${h}@${f}`
    const cur = counts.get(key)
    if (cur) cur.count++
    else counts.set(key, { width: w, height: h, fps: f, count: 1 })
  }
  return [...counts.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .map(([key, v]) => ({ key, count: v.count, spec: { width: v.width, height: v.height, fps: v.fps } }))
}

/**
 * ★ Sprint 39 T1 (PM msg-20261111-169): 成片编码参数 —— 可配, 且默认值【比改动前更好】。
 *
 * 【为什么】改动前: crf 23 + preset medium → 成片细节偏软 (文件也偏小)。
 * 【原则】D1 质量优先: 禁止用【降低画质】换速度 → preset 不允许被降级;
 *   crf 默认从 23 提到 18 (画质档位更高 → 码率/体积/细节保留都明显更好), 编码变慢是预期代价。
 * 【可配】环境变量 MERGE_CRF (10~40, 默认 18) / MERGE_PRESET (默认 medium)。
 *   ★ preset 传了比 medium 更快的档 (fast/faster/veryfast/superfast/ultrafast) → 忽略并回落 medium
 *     (防止有人为了提速悄悄把画质调差) —— 回落时会记一条 flow-log。
 */
const DEFAULT_MERGE_CRF = 18
const DEFAULT_MERGE_PRESET = 'medium'
/** 比 medium 更快 = 画质更差的 preset 名单 (AC: 不允许用它们换速度) */
const FASTER_THAN_MEDIUM_PRESETS = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast']

export interface MergeEncodeParams {
  crf: number
  preset: string
  /** 传了但被挡下来的 preset (null = 没传或没被挡) */
  rejectedPreset?: string | null
}

/** 解析成片编码参数 (env 可配; preset 不可被降级) */
export function resolveMergeEncodeParams(env: Record<string, string | undefined> = process.env): MergeEncodeParams {
  const rawCrf = Number(env.MERGE_CRF)
  const crf = Number.isFinite(rawCrf) && rawCrf >= 10 && rawCrf <= 40 ? rawCrf : DEFAULT_MERGE_CRF
  const rawPreset = String(env.MERGE_PRESET || '').trim().toLowerCase()
  if (!rawPreset) return { crf, preset: DEFAULT_MERGE_PRESET, rejectedPreset: null }
  if (FASTER_THAN_MEDIUM_PRESETS.includes(rawPreset)) {
    return { crf, preset: DEFAULT_MERGE_PRESET, rejectedPreset: rawPreset }
  }
  return { crf, preset: rawPreset, rejectedPreset: null }
}

/**
 * ★ Sprint 39 T3 (PM msg-20261111-169): 全片统一调色 (可选, 默认关) —— 消除各镜之间的色调/亮度漂移。
 *
 * 【默认 = 改动前】enabled=false → 完全不加滤镜 → 成片逐帧一致。
 * 【用 ffmpeg 自带的 eq 滤镜】不引入任何外部素材 (不下载 LUT, 不往仓库加二进制资源)。
 * 【持久化】按集存一份 JSON (data/merge-settings/episode-<id>.json) → 用户下次再拼同一集, 参数仍然生效。
 */
export interface MergeGradeConfig {
  enabled: boolean
  /** 亮度 -1 ~ 1 (0 = 不动) */
  brightness: number
  /** 对比度 0.5 ~ 2 (1 = 不动) */
  contrast: number
  /** 饱和度 0 ~ 3 (1 = 不动) */
  saturation: number
}
export const DEFAULT_MERGE_GRADE: MergeGradeConfig = { enabled: false, brightness: 0, contrast: 1, saturation: 1 }
// ★ 单 001 T2: compose = 合成阶段烧 (默认) / merge = 拼接阶段烧 / none = 不要字幕
export type MergeSubtitleStage = 'compose' | 'merge' | 'none'

export interface MergeSettings {
  grade: MergeGradeConfig
  /** ★ Sprint 39 T4: 字幕烧录时机 —— compose = 合成阶段烧 (默认, 改动前的行为); merge = 拼接阶段烧 (字幕只过 一次有损编码) */
  subtitleStage: MergeSubtitleStage
  /** ★ Sprint 40 T2: BGM 铺底 + 对白 ducking (默认 file='' = 不加 BGM) */
  bgm: MergeBgmConfig
  /** ★ Sprint 40 T3: 逐镜缝音效 (默认 = 不加音效) */
  sfx: MergeSfxConfig
  /** ★ Sprint 40 T4: 片头 / 集数卡 (默认关闭) */
  titleCard: MergeTitleCardConfig
}
const MERGE_SETTINGS_DIR = path.join(DATA_ROOT, 'merge-settings')
/** ★ Sprint 39 T4: 拼接阶段烧字幕时用的字体目录与样式 (与 compose 阶段逐字一致 → 字幕看起来一样) */
const SUBTITLE_FONTS_DIR = '/usr/share/fonts/opentype/noto'
const SUBTITLE_FORCE_STYLE = 'FontSize=32\\,PrimaryColour=&HFFFFFF&\\,OutlineColour=&H000000&\\,Outline=2'

/** 校验调色参数 (非法值挡住 → 不影响拼接) */
export function validateGradeConfig(input: any): { ok: boolean; config: MergeGradeConfig; errors: string[] } {
  const config: MergeGradeConfig = { ...DEFAULT_MERGE_GRADE }
  const errors: string[] = []
  if (input == null) return { ok: true, config, errors }
  if (typeof input !== 'object') return { ok: false, config, errors: ['调色配置格式不对 (需要是一个对象)'] }
  config.enabled = !!input.enabled
  const ranges: Array<[keyof MergeGradeConfig, number, number]> = [
    ['brightness', -1, 1], ['contrast', 0.5, 2], ['saturation', 0, 3],
  ]
  for (const [k, min, max] of ranges) {
    // 没传这一项 → 保持默认值 (只校验传了的)
    if (input[k] == null) continue
    const v = Number(input[k])
    if (!Number.isFinite(v)) { errors.push(`${k} 不是数字`); continue }
    if (v < min || v > max) { errors.push(`${k} 超出范围 (${min}~${max})`); continue }
    (config as any)[k] = v
  }
  return { ok: errors.length === 0, config, errors }
}

function mergeSettingsPath(episodeId: number) {
  return path.join(MERGE_SETTINGS_DIR, `episode-${episodeId}.json`)
}

/** 读本集的拼接设置 (读不到 → 默认值: 调色关闭) */
export function readMergeSettings(episodeId: number): MergeSettings {
  try {
    const raw = fs.readFileSync(mergeSettingsPath(episodeId), 'utf-8')
    const parsed = JSON.parse(raw)
    const v = validateGradeConfig(parsed?.grade)
    // ★ Sprint 40 T2: BGM —— 素材被删了 → 静默降级成"不加 BGM"(但保留用户配的音量/duck 参数)
    const b = validateBgmConfig(parsed?.bgm, BGM_DIR, false)
    const bgm: MergeBgmConfig = b.ok ? { ...b.config } : { ...DEFAULT_MERGE_BGM }
    if (bgm.file && !resolveBgmPath(bgm.file)) bgm.file = ''
    // ★ Sprint 40 T3: 音效 (素材被删 → 静默降级成"不加音效", 但保留音量设置)
    const sf = validateSfxConfig(parsed?.sfx, SFX_DIR, false)
    const sfx: MergeSfxConfig = sf.ok
      ? { volumeDb: sf.config.volumeDb, gaps: sf.config.gaps.filter(g => resolveSfxPath(g.file)) }
      : { ...DEFAULT_MERGE_SFX, gaps: [] }
    // ★ Sprint 40 T4: 片头 (默认关)
    const tc = validateTitleCardConfig(parsed?.titleCard)
    const titleCard: MergeTitleCardConfig = tc.ok ? { ...tc.config } : { ...DEFAULT_MERGE_TITLE_CARD }
    return {
      grade: v.ok ? v.config : { ...DEFAULT_MERGE_GRADE },
      subtitleStage: parsed?.subtitleStage === 'merge'
        ? 'merge'
        : parsed?.subtitleStage === 'none' ? 'none' : 'compose',
      bgm,
      sfx,
      titleCard,
    }
  } catch {
    return {
      grade: { ...DEFAULT_MERGE_GRADE },
      subtitleStage: 'compose',
      bgm: { ...DEFAULT_MERGE_BGM },
      sfx: { ...DEFAULT_MERGE_SFX, gaps: [] },
      titleCard: { ...DEFAULT_MERGE_TITLE_CARD },
    }
  }
}

/** 写本集的拼接设置 (调色参数持久化 → 下次再拼同一集仍然生效) */
export function writeMergeSettings(episodeId: number, patch: Partial<MergeSettings>): MergeSettings {
  const current = readMergeSettings(episodeId)
  const next: MergeSettings = {
    grade: patch.grade ?? current.grade,
    subtitleStage: patch.subtitleStage ?? current.subtitleStage,
    // ★ Sprint 40 T2: BGM 选择 + 参数一起持久化 (刷新页面后仍在)
    bgm: patch.bgm ?? current.bgm,
    // ★ Sprint 40 T3: 音效选择 + 音量
    sfx: patch.sfx ?? current.sfx,
    // ★ Sprint 40 T4: 片头配置
    titleCard: patch.titleCard ?? current.titleCard,
  }
  try {
    fs.mkdirSync(MERGE_SETTINGS_DIR, { recursive: true })
    fs.writeFileSync(mergeSettingsPath(episodeId), JSON.stringify({ ...next, updatedAt: now() }, null, 2), 'utf-8')
  } catch (err: any) {
    logTaskWarn('MergeTask', 'merge-settings-persist-failed', { episodeId, error: err?.message })
  }
  return next
}

/**
 * ★ Sprint 39 T4 (PM msg-20261111-169): 字幕烧录时机 —— 合成阶段烧 (默认) / 拼接阶段烧。
 *
 * 【为什么】现在字幕在【合成】阶段就烧进画面, 拼接时整片又被重编码一次 → 字幕被压了两遍
 *   (小字糊掉)。改成在【拼接】阶段烧 → 字幕只过【一次】有损编码。
 *
 * 【做法】各镜的 SRT 是按本镜时间轴生成的 (compose 阶段写好了) → 拼接时按每镜在成片里的
 *   起点把时间轴整体平移 → 拼成一份整片 SRT → 在拼接的 filter 里一次性烧上去。
 *   ★ 字幕内容/时间轴/样式/位置与现状一致 (同一份 SRT, 只是整体平移)。
 */

/** 把一段 SRT 的所有时间戳整体平移 offsetSec 秒 */
export function shiftSrtTimestamps(content: string, offsetSec: number): string {
  return String(content || '').replace(
    /(\d{2}):(\d{2}):(\d{2}),(\d{3})/g,
    (_m, h: string, mi: string, sec: string, ms: string) => {
      const total = Number(h) * 3600 + Number(mi) * 60 + Number(sec) + Number(ms) / 1000 + offsetSec
      const tt = Math.max(0, total)
      const hh = String(Math.floor(tt / 3600)).padStart(2, '0')
      const mm = String(Math.floor((tt % 3600) / 60)).padStart(2, '0')
      const ss = String(Math.floor(tt % 60)).padStart(2, '0')
      const mmm = String(Math.round((tt - Math.floor(tt)) * 1000)).padStart(3, '0')
      return `${hh}:${mm}:${ss},${mmm}`
    },
  )
}

/** 把多段 (已平移的) SRT 拼成一份整片 SRT 并重新编号 (cue 号必须连续) */
export function mergeSrtBlocks(blocks: string[]): string {
  const cues: string[] = []
  for (const b of blocks || []) {
    for (const raw of String(b || '').split(/\n\s*\n/)) {
      const cue = raw.trim()
      if (!cue) continue
      cues.push(cue.replace(/^\d+\n/, ''))
    }
  }
  return cues.map((c, i) => `${i + 1}\n${c}`).join('\n\n')
}

/**
 * ★ Sprint 39 T2 (PM msg-20261111-169): 逐镜缝转场 —— 类型 + 时长都可单独配 (不是全片一刀切)。
 *
 * 【默认 = 改动前的行为】不传配置 → 全部镜缝用 fade + XFADE_DURATION(400ms) → 与改动前逐字一致。
 * 【音频跟随视频】同一镜缝的 acrossfade 时长 = 该镜缝的 xfade 时长 → 音画总时长一致。
 */
export interface MergeTransitionGap {
  /** 镜缝索引: 0 = 第 1 镜与第 2 镜之间 */
  index: number
  type: string
  durationSec: number
}
export interface MergeTransitionConfig {
  defaultType?: string
  defaultDurationSec?: number
  /** 逐镜缝覆盖 (只写要改的) */
  gaps?: MergeTransitionGap[]
}

/** xfade 支持的转场类型 (取 ffmpeg 4.3+ 一直有的那批, 避开版本差异大的新类型) */
export const XFADE_TRANSITION_TYPES: readonly string[] = [
  'fade', 'fadeblack', 'fadewhite',
  'wipeleft', 'wiperight', 'wipup', 'wipedown',
  'slideleft', 'slideright', 'slideup', 'slidedown',
  'smoothleft', 'smoothright', 'smoothup', 'smoothdown',
  'circlecrop', 'rectcrop', 'circleopen', 'circleclose',
  'vertopen', 'vertclose', 'horzopen', 'horzclose',
  'dissolve', 'pixelize', 'radial', 'distance',
]
export const XFADE_MIN_DURATION = 0.1
export const XFADE_MAX_DURATION = 2.0

/**
 * 校验逐镜缝转场配置 → { ok, config, errors }
 *   ★ 非法值【在这里就被挡住】(返回可读提示), 不让整次拼接失败、也不产生半成品成片。
 */
export function validateTransitionConfig(input: any): { ok: boolean; config: MergeTransitionConfig; errors: string[] } {
  const errors: string[] = []
  const config: MergeTransitionConfig = {}
  if (input == null) return { ok: true, config, errors }
  if (typeof input !== 'object') {
    return { ok: false, config, errors: ['转场配置格式不对 (需要是一个对象)'] }
  }
  const rawDefaultType = input.defaultType != null ? String(input.defaultType) : undefined
  if (rawDefaultType != null && rawDefaultType !== '') {
    if (!XFADE_TRANSITION_TYPES.includes(rawDefaultType)) {
      errors.push(`不支持的转场类型 "${rawDefaultType}" (可选: ${XFADE_TRANSITION_TYPES.join(' / ')})`)
    } else {
      config.defaultType = rawDefaultType
    }
  }
  const rawDefaultDur = input.defaultDurationSec != null ? Number(input.defaultDurationSec) : undefined
  if (rawDefaultDur != null && !Number.isNaN(rawDefaultDur)) {
    if (rawDefaultDur < XFADE_MIN_DURATION || rawDefaultDur > XFADE_MAX_DURATION) {
      errors.push(`默认转场时长 ${rawDefaultDur}s 超出范围 (${XFADE_MIN_DURATION}~${XFADE_MAX_DURATION}s)`)
    } else {
      config.defaultDurationSec = rawDefaultDur
    }
  }
  const gaps: MergeTransitionGap[] = []
  const rawGaps = Array.isArray(input.gaps) ? input.gaps : []
  for (const g of rawGaps) {
    const idx = Number(g?.index)
    if (!Number.isInteger(idx) || idx < 0) {
      errors.push(`镜缝索引不合法: ${JSON.stringify(g?.index)} (应为 0 起的整数)`)
      continue
    }
    const type = String(g?.type || config.defaultType || 'fade')
    if (!XFADE_TRANSITION_TYPES.includes(type)) {
      errors.push(`第 ${idx + 1} 个镜缝: 不支持的转场类型 "${type}" (可选: ${XFADE_TRANSITION_TYPES.join(' / ')})`)
      continue
    }
    const dur = Number(g?.durationSec)
    if (!Number.isFinite(dur) || dur < XFADE_MIN_DURATION || dur > XFADE_MAX_DURATION) {
      errors.push(`第 ${idx + 1} 个镜缝: 转场时长 ${g?.durationSec}s 不合法 (${XFADE_MIN_DURATION}~${XFADE_MAX_DURATION}s)`)
      continue
    }
    gaps.push({ index: idx, type, durationSec: dur })
  }
  config.gaps = gaps
  return { ok: errors.length === 0, config, errors }
}

/**
 * 生成【逐镜缝】的转场列表 (长度 = 镜缝数)。
 *   默认 = fade + XFADE_DURATION (与改动前一致); 逐镜缝覆盖优先。
 */
export function buildTransitionList(
  config: MergeTransitionConfig | null | undefined,
  gapCount: number,
): Array<{ type: string; durationSec: number }> {
  const defaultType = config?.defaultType || 'fade'
  const defaultDur = config?.defaultDurationSec != null ? config.defaultDurationSec : XFADE_DURATION
  const overrides = new Map<number, MergeTransitionGap>()
  for (const g of config?.gaps || []) overrides.set(g.index, g)
  const out: Array<{ type: string; durationSec: number }> = []
  for (let i = 0; i < Math.max(0, gapCount); i++) {
    const g = overrides.get(i)
    out.push({
      type: g?.type || defaultType,
      durationSec: g?.durationSec != null ? g.durationSec : defaultDur,
    })
  }
  return out
}

/**
 * Task B: 音频 + 规格归一化 (拼接前置)
 *
 * concat demuxer 遇到流结构不一致的输入会【静默降级为纯视频输出, rc=0 不报错】,
 * 所以必须在 doMerge 前把所有 clip 统一成同一规格:
 *   - 缺音轨 → 用 -f lavfi -i anullsrc 补一条等长静音轨
 *   - 分辨率/帧率 → 统一到第一个 clip 的规格 (xfade 硬性要求一致, 否则失败)
 *   - 编码 → 统一 h264 + aac 48000
 *
 * 任一 clip 归一化失败 → fail-fast 抛错 (静默跳过 = 又一次无声成片)。
 * 注意: 用户明确说速度不是优化目标, 正确性优先, 所以这里逐个转码 (19 clip 会慢)。
 *
 * @returns 归一化后的绝对路径列表 (可直接喂给 concat / xfade)
 */
export async function normalizeClips(
  videos: string[],
  encode: MergeEncodeParams,
  opts?: {
    /** ★ msg-20260728-005: 显式指定基准规格 (不传 = 按传入片段自己算【最常见规格】= merge 的既有行为) */
    target?: { width: number; height: number; fps: number }
    /** ★ msg-20260728-005: true = 一律转码 (导出素材包只把【规格与基准不同】的少数镜交进来, 且必须真的转) */
    forceTranscode?: boolean
  },
): Promise<{ files: string[]; spec: { width: number; height: number; fps: number } }> {
  fs.mkdirSync(NORMALIZE_DIR, { recursive: true })

  const absPaths = videos.map(toAbsPath)
  const probes: MediaProbe[] = []
  for (const p of absPaths) {
    probes.push(await probeMedia(p))
  }

  // ★ Sprint 38 T1-B (PM msg-20261110-165): 基准取【最常见的规格】, 不是第一个 clip ——
  //   混分辨率时用第一个 clip 当基准 → 【多数派】片段全被上采样放大 (放大不增细节, 成片整体发软;
  //   实测 19 个片段里 17 个是 1344x768, 基准却是镜#1 的 1920x1056 → 18 个片段全被放大 + 全转一遍码),
  //   而且每个不符的片段都要走一遍 libx264 转码 (归一化阶段 2.5 分钟)。
  //   取最常见的那档 → 多数派不用转码, 少数派才转 (混分辨率时才有转码)。
  //   帧率同理 (原来也取第一个 clip 的 fps)。
  const ranked = rankSpecsByFrequency(probes)
  const base = opts?.target || ranked[0]?.spec
  if (!base) {
    throw new Error('normalize-failed: 无法探测任何 clip 的分辨率, 归一化终止')
  }
  const targetW = base.width
  const targetH = base.height
  const targetFps = base.fps

  const missingAudio = probes.filter(p => !p.hasAudio).length
  const specMismatch = probes.filter(p =>
    p.width !== targetW || p.height !== targetH || (p.fps > 0 && Math.abs(p.fps - targetFps) > 0.5),
  ).length
  logTaskProgress('MergeTask', 'normalize-plan', {
    clips: videos.length,
    missingAudio,
    specMismatch,
    target: { width: targetW, height: targetH, fps: targetFps },
    // ★ T1-B: 基准选择理由 + 各规格的 clip 数 (便于以后排查『为什么转了这么多段』)
    targetReason: 'most-common-spec',
    specCounts: ranked.map(r => ({ spec: r.key, count: r.count })),
  })

  const normalized: string[] = []
  let copiedCount = 0
  // ★ Sprint 41 单 179: 转码原因分布 (给 flow-log 看"为什么这个片段没能直接复制")
  const transcodeReasons: Record<string, number> = {}
  for (let i = 0; i < absPaths.length; i++) {
    const src = absPaths[i]
    const probe = probes[i]
    // ★ Sprint 41 单 179: 判准要全 (分辨率/帧率/像素格式/音轨规格) —— 差一个像素格式就不能 copy
    const copyCheck = opts?.forceTranscode
      ? { ok: false, reason: 'force-transcode' }
      : canCopyClipWithoutTranscode(probe, { width: targetW, height: targetH, fps: targetFps })
    if (copyCheck.ok) {
      copiedCount++
      normalized.push(src)
      continue
    }
    transcodeReasons[copyCheck.reason] = (transcodeReasons[copyCheck.reason] || 0) + 1

    const outPath = path.join(NORMALIZE_DIR, `${i}-${uuid()}.mp4`)
    await new Promise<void>((resolve, reject) => {
      const cmd = ffmpeg(src)
      if (!probe.hasAudio) {
        // 补一条等长静音轨 (anullsrc), 用 -shortest 截到视频长度
        // ★ 必须是【独立的一路输入】: 以前把 '-f lavfi ... -i anullsrc=...' 塞进 inputOptions,
        //   fluent-ffmpeg 会把它排在 src 前面 → 输入序号错位 (0 变成 anullsrc),
        //   而下面的 map 仍按 0:v / 1:a 写 → 实测报 "Stream map '0:v' matches no streams"。
        //   现在 anullsrc 是第 2 路输入 (0=src, 1=anullsrc) → 与下面的 map 一致。
        cmd.input('anullsrc=r=48000:cl=stereo')
          .inputFormat('lavfi')
          .inputOptions(['-t', String(probe.durationSec || 1)])
      }
      cmd
        .outputOptions([
          '-map', '0:v',
          '-map', probe.hasAudio ? '0:a' : '1:a',
          '-c:v', 'libx264',
          // ★ Sprint 39 T1: 中间产物也要保住细节 (它会被最终编码再压一次) → 用同一套质量参数
          '-preset', encode.preset,
          '-crf', String(encode.crf),
          // ★ Sprint 41 单 179: 中间产物也统一 yuv420p (否则中间格式不一致 + 最终成片会退化)
          '-pix_fmt', TARGET_PIX_FMT,
          '-vf', `scale=${targetW}:${targetH},fps=${targetFps}`,
          '-c:a', 'aac',
          '-ar', '48000',
          '-ac', '2',
          '-shortest',
        ])
        .output(outPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .run()
    }).catch((err) => {
      throw new Error(`normalize-failed: clip[${i}] ${videos[i]} 转码失败: ${err.message}`)
    })

    // 转码后回检: 确认真的产出且有音轨 (fail-fast, 不静默跳过)
    const after = await probeMedia(outPath)
    if (!after.hasAudio || after.durationSec <= 0) {
      throw new Error(
        `normalize-failed: clip[${i}] ${videos[i]} 归一化后仍无音轨或零时长 ` +
        `(hasAudio=${after.hasAudio}, duration=${after.durationSec})`
      )
    }
    normalized.push(outPath)
  }

  // 归一化后再全量回检一遍, 确保 concat 输入流结构真的一致 (Task B fail-fast 要求)
  const postProbes: MediaProbe[] = []
  for (const p of normalized) postProbes.push(await probeMedia(p))
  const badOnes = postProbes.filter(p => !p.hasAudio || p.width !== targetW || p.height !== targetH)
  if (badOnes.length > 0) {
    throw new Error(
      `normalize-failed: ${badOnes.length}/${normalized.length} clip 归一化后规格仍不一致, 拼接终止`
    )
  }

  logTaskSuccess('MergeTask', 'normalize-done', {
    clips: normalized.length,
    transcoded: normalized.filter((p, i) => p !== absPaths[i]).length,
    // ★ Sprint 41 单 179: 直接复制 vs 转码, 看得清"有多少片段省掉了有损编码"
    copied: copiedCount,
    transcodeReasons,
    target: { width: targetW, height: targetH, fps: targetFps, pixFmt: TARGET_PIX_FMT },
  })
  return { files: normalized, spec: { width: targetW, height: targetH, fps: targetFps } }
}

/**
 * Task F: 用 xfade + acrossfade 做交叉淡化拼接
 *
 * xfade filter_chain 逐段叠加 (offset 是相对该段起点的秒数):
 *   [0:v][1:v]xfade=transition=fade:duration=D:offset=O1[v1]
 *   [1:v][2:v]xfade=transition=fade:duration=D:offset=O2[v2] ...
 *
 * ⚠️ xfade 会【吃掉总时长】: N 个 clip → 总时长 - (N-1)×D。
 * ⚠️ offset 必须逐段递增, 且每段 offset 要减去已消耗的转场时长。
 *
 * @param clips 已归一化的绝对路径 (Task B 产出, 规格一致)
 * @param durationSec 每个 clip 的时长 (与 clips 同序)
 */
async function mergeWithXfade(
  clips: string[],
  durationSec: number[],
  outputPath: string,
  encode: MergeEncodeParams,
  transitions: Array<{ type: string; durationSec: number }>,
  grade?: MergeGradeConfig,
  mergedSrtPath?: string | null,
  /** ★ Sprint 40 T2: BGM 素材 (null = 不铺 BGM → filter 链与改动前逐字一致) */
  bgm?: { path: string; config: MergeBgmConfig } | null,
  /** ★ Sprint 40 T3: 逐镜缝音效配置 (null / 空 = 不加音效 → filter 链与改动前逐字一致) */
  sfx?: MergeSfxConfig | null,
  /** ★ Sprint 40 T4: 片头卡 (作为第 0 个片段进链; null = 不加 → 与改动前逐字一致) */
  card?: { path: string; durationSec: number; clipDurationSec: number } | null,
): Promise<{ sfxPlacements: Array<{ gapIndex: number; file: string; startSec: number }>; audioTotalSec: number }> {
  // ★ Sprint 39 T2: 逐镜缝的转场 (默认全是 fade + XFADE_DURATION → 与改动前逐字一致)
  const D = XFADE_DURATION
  const fmtDur = (d: number) => String(Number(Number(d).toFixed(3)))
  const gap = (i: number) => transitions[i - 1] || { type: 'fade', durationSec: D }

  // ★ Sprint 40 T4: 片头作为【第 0 个片段】参与链 → 片段数 +1, 镜缝数 +1 (镜缝编号整体后移)
  const chainClips = card ? [card.path, ...clips] : clips
  const chainDur = card ? [card.clipDurationSec, ...durationSec] : durationSec

  // 单个 clip 不需要转场, 直接转封装
  if (chainClips.length === 1) {
    // ★ Sprint 40 T2: 加了 BGM 就不能纯 copy (音频要混) → 视频仍 copy, 音频走 filter
    if (bgm) {
      const chain = buildBgmMixChain('0:a', bgm.config, 1, chainDur[0])
      await new Promise<void>((resolve, reject) => {
        const cmd = ffmpeg()
        cmd.input(chainClips[0])
        cmd.input(bgm.path).inputOptions(['-stream_loop', '-1'])
        cmd
          .complexFilter(chain.filters.join(';'))
          .outputOptions([
            '-map', '0:v',
            '-map', `[${chain.audioOutLabel}]`,
            '-c:v', 'copy',
            '-c:a', 'aac',
            '-ar', '48000',
            '-b:a', '192k',
            '-movflags', '+faststart',
          ])
          .output(outputPath)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run()
      })
      return { sfxPlacements: [], audioTotalSec: chainDur[0] }
    }
    await new Promise<void>((resolve, reject) => {
      ffmpeg(chainClips[0])
        .outputOptions(['-c', 'copy'])
        .output(outputPath)
        .on('end', () => resolve())
        .on('error', (err) => reject(err))
        .run()
    })
    return { sfxPlacements: [], audioTotalSec: chainDur[0] }
  }

  // 构建 filter_complex
  const filters: string[] = []
  // ★ 每个镜缝在成片时间轴上的起点 (音效要叠在切点上 → 需要这个)
  const gapOffsets: number[] = []
  let accDur = chainDur[0] - gap(1).durationSec
  for (let i = 1; i < chainClips.length; i++) {
    const g = gap(i)
    const offset = accDur.toFixed(3)
    gapOffsets.push(accDur)                       // 镜缝序号 = i - 1
    const isLast = i === chainClips.length - 1
    const outLabel = isLast ? 'vout' : `v${i}`
    filters.push(`[${i === 1 ? '0:v' : `v${i - 1}`}][${i}:v]xfade=transition=${g.type}:duration=${fmtDur(g.durationSec)}:offset=${offset}[${outLabel}]`)
    accDur += chainDur[i] - g.durationSec
  }
  // 音频: acrossfade 逐段交叉淡化 (xfade 只管视频)
  //
  // ⚠️ 这里不能用 concat: xfade 会吃掉 (N-1)×D 的总时长, 但音频 concat 不重叠,
  //    会导致 audio 比 video 长 (实测 3×2s clip: video 5.6s / audio 6.0s),
  //    输出末尾出现"只有声音没有画面"的尾巴。
  //    acrossfade 每段同样消耗 D 秒, 音画总时长一致 (实测 audio 5.616 vs video 5.600,
  //    16ms 差是 AAC 帧对齐误差, 听感/观感无影响)。
  // ★ 音频的交叉淡化时长【跟随该镜缝的视频转场时长】→ 音画总时长一致 (AC)
  let accDurAudio = chainDur[0] - gap(1).durationSec
  for (let i = 1; i < chainClips.length; i++) {
    const g = gap(i)
    const isLast = i === chainClips.length - 1
    const outLabel = isLast ? 'aout' : `a${i}`
    const inLabel = i === 1 ? '0:a' : `a${i - 1}`
    filters.push(`[${inLabel}][${i}:a]acrossfade=d=${fmtDur(g.durationSec)}:c1=tri:c2=tri[${outLabel}]`)
    accDurAudio += chainDur[i] - g.durationSec
  }

  // ── 音频混音层 (按顺序叠): 对白 → (BGM) → (音效) ──
  //   每个附加输入都排在所有片段之后 → 输入序号 = chainClips.length 往后数
  let audioOut = 'aout'
  let nextInputIndex = chainClips.length

  // ★ Sprint 40 T2: BGM 铺底 + 对白 ducking (没配 BGM → 一条滤镜都不加 → 与改动前逐样本一致)
  if (bgm) {
    const chain = buildBgmMixChain('aout', bgm.config, nextInputIndex, accDurAudio)
    filters.push(...chain.filters)
    audioOut = chain.audioOutLabel
    nextInputIndex++
  }

  // ★ Sprint 40 T3: 逐镜缝音效 —— 叠在【切点】(交叉淡化的中点), 超长截断, 不循环
  const sfxInputFiles: Array<{ path: string; gapIndex: number; startSec: number }> = []
  const sfxPlacements: SfxPlacement[] = []
  if (sfx?.gaps?.length) {
    for (const g of sfx.gaps) {
      const offset = gapOffsets[g.index]
      if (offset == null) {
        logTaskWarn('MergeTask', 'sfx-gap-out-of-range', {
          gapIndex: g.index, file: g.file, gapCount: gapOffsets.length,
          hint: '音效的镜缝序号超出范围 → 跳过',
        })
        continue
      }
      const abs = resolveSfxPath(g.file)
      if (!abs) {
        logTaskWarn('MergeTask', 'sfx-missing', {
          file: g.file,
          hint: '音效素材不在 data/media/sfx/ 里 → 跳过这个音效 (不阻断拼接)',
        })
        continue
      }
      // 切点 = 交叉淡化的中点 (音效叠在两个镜头的交界处, 不是镜头中间)
      const cut = offset + (transitions[g.index]?.durationSec ?? D) / 2
      const remaining = Math.max(0.05, accDurAudio - cut)
      sfxPlacements.push({ gapIndex: g.index, file: g.file, startSec: cut, remainingSec: remaining })
      sfxInputFiles.push({ path: abs, gapIndex: g.index, startSec: cut })
    }
  }
  if (sfxPlacements.length) {
    const chain = buildSfxMixChain(audioOut, sfx!, sfxPlacements, nextInputIndex)
    filters.push(...chain.filters)
    audioOut = chain.audioOutLabel
    nextInputIndex += sfxPlacements.length
  }

  // ★ Sprint 39 T3: 全片统一调色 —— 套在【所有转场之后】(一次性作用于整片, 不是只作用在某几段)
  let videoOut = 'vout'
  if (grade?.enabled) {
    filters.push(`[vout]eq=brightness=${grade.brightness}:contrast=${grade.contrast}:saturation=${grade.saturation}[vgraded]`)
    videoOut = 'vgraded'
  }
  // ★ Sprint 39 T4: 拼接阶段烧字幕 (在转场与调色之后, 一次性套整片)
  if (mergedSrtPath) {
    const esc = mergedSrtPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")
    filters.push(`[${videoOut}]subtitles=filename='${esc}':fontsdir='${SUBTITLE_FONTS_DIR}':force_style='${SUBTITLE_FORCE_STYLE}'[vsub]`)
    videoOut = 'vsub'
  }

  await new Promise<void>((resolve, reject) => {
    const cmd = ffmpeg()
    for (const clip of chainClips) cmd.input(clip)
    // ★ Sprint 40 T2: BGM 作为最后一路输入 (-stream_loop -1 = 循环铺满整片)
    if (bgm) cmd.input(bgm.path).inputOptions(['-stream_loop', '-1'])
    // ★ Sprint 40 T3: 音效输入 (每个音效一路, 按放置顺序)
    for (const s of sfxInputFiles) cmd.input(s.path)
    cmd
      .complexFilter(filters.join(';'))
      .outputOptions([
        '-map', `[${videoOut}]`,
        '-map', `[${audioOut}]`,
        '-c:v', 'libx264',
        // ★ Sprint 39 T1: crf/preset 可配 (env), 默认 crf 18 + preset medium (比改动前好)
        '-preset', encode.preset,
        '-crf', String(encode.crf),
        // ★ Sprint 41 单 179: 显式 yuv420p → Chrome 能硬件解码 → 网页里播成片不卡
        //   (libx264 不写 -pix_fmt 时默认 yuv444p → 没有硬件解码器 → 软件解码 → 卡顿)
        '-pix_fmt', TARGET_PIX_FMT,
        '-c:a', 'aac',
        '-ar', '48000',
        '-b:a', '192k',
        '-movflags', '+faststart',
      ])
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (err) => reject(err))
      .run()
  })

  return {
    sfxPlacements: sfxPlacements.map(p => ({ gapIndex: p.gapIndex, file: p.file, startSec: p.startSec })),
    audioTotalSec: accDurAudio,
  }
}

async function doMerge(
  mergeId: number,
  episodeId: number,
  videos: string[],
  transitionConfig?: MergeTransitionConfig,
  gradeConfig?: MergeGradeConfig,
  subtitleStage?: MergeSubtitleStage,
  storyboards?: Array<{ subtitleUrl?: string | null }>,
  /** ★ Sprint 40 T2: BGM 配置 (文件不在目录里 → 当作没配 + 记警告, 不阻断拼接) */
  bgmConfig?: MergeBgmConfig | null,
  /** ★ Sprint 40 T3: 逐镜缝音效配置 */
  sfxConfig?: MergeSfxConfig | null,
  /** ★ Sprint 40 T4: 片头 / 集数卡配置 (默认关) */
  titleCardConfig?: MergeTitleCardConfig | null,
  /**
   * ★ 单 msg-20261201-010 勾选模式: 这次入片的镜在【原分镜列表】里的位置 + 要不要写回整集成片字段
   *   (不传 = 整集老路径 → 镜缝不重映射, 照旧写回 episodes.videoUrl)
   */
  clipMeta?: { listPositions: number[]; writeBack: boolean },
) {
  // 输出文件 (先定路径, 归一化与两种拼接方式都写到这里)
  const outputDir = path.join(STORAGE_ROOT, 'merged')
  fs.mkdirSync(outputDir, { recursive: true })
  const outputFilename = `${uuid()}.mp4`
  const outputPath = path.join(outputDir, outputFilename)

  // ★ Sprint 39 T1: 解析编码参数 (env 可配); preset 被降级时留痕
  const encode = resolveMergeEncodeParams()
  // ★ Sprint 39 T2: 逐镜缝转场列表 (默认 = fade + 400ms; 逐镜缝覆盖优先) → 日志里要能查
  //   ★ Sprint 40 T4: 开了片头 → 链里多一个片段 → 镜缝数 +1 (用户配置的镜缝序号整体 +1, 前端已处理)
  const cardEnabled = !!titleCardConfig?.enabled
  const chainClipCount = (cardEnabled ? 1 : 0) + videos.length
  // ★ 单 010 勾选模式: 镜缝按【选中集合里的相邻关系】重映射 ——
  //   原配置里标给某镜的转场, 只有当它在选中集合里的前一个镜也被选中才生效
  //   (例: 勾 #1 与 #3 → 新链 1→3 用【原 #1 后面】的转场; 原 #2 后面那个不生效)
  let transitionConfigForChain = transitionConfig
  let sfxConfigForChain = sfxConfig
  if (clipMeta?.listPositions?.length) {
    const cardOffset = cardEnabled ? 1 : 0
    const remappedTransitions = remapGapsBySelection(transitionConfig?.gaps, {
      cardOffset, clipListPositions: clipMeta.listPositions,
    })
    transitionConfigForChain = { ...(transitionConfig || {}), gaps: remappedTransitions }
    const sfxGaps = sfxConfig?.gaps || []
    if (sfxGaps.length) {
      const remappedSfx = remapGapsBySelection(sfxGaps, {
        cardOffset, clipListPositions: clipMeta.listPositions,
      })
      sfxConfigForChain = {
        volumeDb: sfxConfig?.volumeDb ?? DEFAULT_MERGE_SFX.volumeDb,
        gaps: remappedSfx,
      }
    }
  }
  const transitions = buildTransitionList(transitionConfigForChain, Math.max(0, chainClipCount - 1))
  if (encode.rejectedPreset) {
    logTaskWarn('MergeTask', 'merge-preset-rejected', {
      mergeId, episodeId,
      requested: encode.rejectedPreset,
      used: encode.preset,
      hint: '比 medium 更快的 preset 会降低画质 → 已忽略 (AC: 禁止用降 preset 换速度)',
    })
  }

  // ── ★ Sprint 40 T2: BGM 素材解析 ──
  //   文件不在 data/media/bgm/ 里 → 当作没配 (记警告), 不让整次拼接失败
  let bgmSource: { path: string; config: MergeBgmConfig } | null = null
  if (bgmConfig?.file) {
    const abs = resolveBgmPath(bgmConfig.file)
    if (abs) {
      // 探一下: 文件里没有音轨 (例: 误放了一个纯视频 mp4) → 当作没配, 不让整次拼接失败
      const probe = await probeMedia(abs)
      if (probe.hasAudio) {
        bgmSource = { path: abs, config: bgmConfig }
      } else {
        logTaskWarn('MergeTask', 'bgm-no-audio', {
          mergeId, episodeId, file: bgmConfig.file,
          hint: 'BGM 文件里没有音轨 → 这次不铺 BGM (不阻断拼接)',
        })
      }
    } else {
      logTaskWarn('MergeTask', 'bgm-missing', {
        mergeId, episodeId, file: bgmConfig.file,
        hint: 'BGM 素材不在 data/media/bgm/ 里 → 这次不铺 BGM (不阻断拼接)',
      })
    }
  }

  // ── Task B 前置: 音频 + 规格归一化 ──
  //   concat demuxer 遇流结构不一致会静默输出纯视频 (rc=0), 所以必须先统一。
  //   任一 clip 归一化失败 → throw (fail-fast, 不静默跳过)
  const { files: normalized, spec: mergeSpec } = await normalizeClips(videos, encode)
  const normalizedProbes: MediaProbe[] = []
  for (const p of normalized) normalizedProbes.push(await probeMedia(p))
  const anyInputHasAudio = normalizedProbes.some(p => p.hasAudio)

  // ── ★ Sprint 40 T4: 片头 / 集数卡 (默认关) ──
  //   需要归一化后的分辨率/帧率 (片头必须与其它片段同规格才能进 xfade 链) → 放在归一化之后生成
  let card: { path: string; durationSec: number; clipDurationSec: number } | null = null
  /** 回退路径可能再生成一个短片头 → 一起记下来最后清理 */
  const cardTempFiles: string[] = []
  let cardRender: {
    title: string; subtitle: string; episodeBadge: string; durationSec: number; background: string;
    textColor: string; fontSize: number;
  } | null = null
  if (cardEnabled && titleCardConfig) {
    const gapDurSec = transitions[0]?.durationSec ?? XFADE_DURATION
    const epRow = db.select().from(schema.episodes).where(eq(schema.episodes.id, episodeId)).all()[0]
    // 剧名从 episode → dramaId 查 (doMerge 拿不到 dramaId)
    const dramaRow = epRow?.dramaId != null
      ? db.select().from(schema.dramas).where(eq(schema.dramas.id, epRow.dramaId)).all()[0]
      : undefined
    const cardTitle = titleCardConfig.title || dramaRow?.title || ''
    // ★ Sprint 40 追加单 173: 副标题 = 用户填的 (可为空); 集数 = 自动取的, 两者【都要显示】
    const cardSubtitle = titleCardConfig.subtitle
    // 集数的数据源与原来自动填副标题时【完全一致】(本集的集号, 不是镜号)
    const cardEpisodeBadge = epRow?.episodeNumber != null ? `第 ${epRow.episodeNumber} 集` : ''
    const cardPath = path.join(STORAGE_ROOT, 'temp', `title-card-${uuid()}.mp4`)
    fs.mkdirSync(path.dirname(cardPath), { recursive: true })
    cardRender = {
      title: cardTitle,
      subtitle: cardSubtitle,
      episodeBadge: cardEpisodeBadge,
      durationSec: titleCardConfig.durationSec,
      background: titleCardConfig.background,
      textColor: titleCardConfig.textColor,
      fontSize: titleCardConfig.fontSize,
    }
    try {
      await generateTitleCard({
        title: cardRender.title,
        subtitle: cardRender.subtitle,
        episodeBadge: cardRender.episodeBadge,
        durationSec: cardRender.durationSec,
        background: cardRender.background,
        textColor: cardRender.textColor,
        fontSize: cardRender.fontSize,
        width: mergeSpec.width,
        height: mergeSpec.height,
        fps: mergeSpec.fps > 0 ? mergeSpec.fps : 24,
        transitionDurSec: gapDurSec,
        crf: encode.crf,
        preset: encode.preset,
        outputPath: cardPath,
      })
    } catch (err: any) {
      const detail = err?.message || String(err)
      logTaskError('MergeTask', 'title-card-failed', {
        mergeId, episodeId, error: detail,
        hint: '片头生成失败 —— 容器里的 ffmpeg 缺 drawtext 滤镜? 或找不到 Noto CJK 中文字体?',
      })
      throw new Error(`片头生成失败: ${detail}`)
    }
    // ★ 片段长度 = 卡片时长 + 交给第 1 个镜头的转场时长:
    //   xfade 会把两个片段重叠 D 秒 → 成片总时长 = 片段总长 - 重叠 = 原时长 + 卡片时长 (正好 +2s)
    card = {
      path: cardPath,
      durationSec: titleCardConfig.durationSec,
      clipDurationSec: titleCardConfig.durationSec + gapDurSec,
    }
    logTaskSuccess('MergeTask', 'title-card-done', {
      mergeId, episodeId,
      title: cardTitle,
      subtitle: cardSubtitle,
      episodeBadge: cardEpisodeBadge,
      durationSec: titleCardConfig.durationSec,
      clipDurationSec: card.clipDurationSec,
      gapDurSec,
      size: `${mergeSpec.width}x${mergeSpec.height}@${mergeSpec.fps}`,
    })
  }

  // ── ★ Sprint 39 T4: 字幕烧录时机 ──
  //   'compose' (默认) = 合成阶段已经烧进画面了 → 拼接阶段【不】再烧 (否则叠两层字幕)
  //   'merge' = 合成阶段没烧 → 拼接阶段把各镜 SRT 平移后拼成整片 SRT, 一次性烧上去 (只过一次有损编码)
  // ★ 单 001 T2: none = 不要字幕 (不构建全片 SRT / 不烧); merge = 拼接阶段烧; compose = 合成阶段已烧
  const stage: MergeSubtitleStage = subtitleStage === 'merge'
    ? 'merge'
    : subtitleStage === 'none' ? 'none' : 'compose'
  let mergedSrtPath: string | null = null
  if (stage === 'merge' && storyboards && storyboards.length) {
    // ★ 片头开启 → 所有镜头字幕整体后移一个卡片时长; 镜缝转场用【镜头之间】的那部分
    const clipTransitions = card ? transitions.slice(1) : transitions
    mergedSrtPath = buildFilmSrt(
      storyboards,
      normalizedProbes.map(p => p.durationSec),
      clipTransitions,
      card?.durationSec ?? 0,
    )
    if (mergedSrtPath) {
      logTaskProgress('MergeTask', 'film-srt-built', {
        mergeId, episodeId, path: mergedSrtPath,
        clips: storyboards.length,
        hint: '字幕改在拼接阶段烧 → 只过一次有损编码',
      })
    }
  }

  // ── Task F: 优先 xfade 转场, 失败 fallback 硬切 concat ──
  let usedXfade = false
  let xfadeFallbackReason: string | null = null

  if (XFADE_ENABLED && normalized.length > 1) {
    try {
      const xfadeResult = await mergeWithXfade(
        normalized,
        normalizedProbes.map(p => p.durationSec),
        outputPath,
        encode,
        transitions,
        gradeConfig,
        mergedSrtPath,
        bgmSource,
        // ★ Sprint 40 T3: 逐镜缝音效 (★ 单 010: 勾选模式下用重映射后的那份)
        sfxConfigForChain,
        // ★ Sprint 40 T4: 片头 (第 0 个片段)
        card,
      )
      usedXfade = true
      // ★ Sprint 40 T3: 音效落位记录 (flow-log 能查到哪个镜缝放了哪个音效)
      if (xfadeResult.sfxPlacements.length) {
        logTaskSuccess('MergeTask', 'sfx-mix-done', {
          mergeId,
          episodeId,
          count: xfadeResult.sfxPlacements.length,
          volumeDb: sfxConfig?.volumeDb ?? DEFAULT_MERGE_SFX.volumeDb,
          gaps: xfadeResult.sfxPlacements.map(p => ({
            gapIndex: p.gapIndex, file: p.file, startSec: Number(p.startSec.toFixed(3)),
          })),
          hint: '音效叠在镜缝切点 (交叉淡化的中点); 超长自动截断, 不循环',
        })
      }
      logTaskSuccess('MergeTask', 'xfade-merge-done', {
        mergeId,
        clips: normalized.length,
        transitionMs: XFADE_DURATION * 1000,
      })
    } catch (err: any) {
      // xfade 失败不阻断导出 (质量提升不能以"导不出"为代价) → fallback 硬切
      usedXfade = false
      xfadeFallbackReason = err?.message || String(err)
      logTaskWarn('MergeTask', 'xfade-fallback-to-concat', {
        mergeId,
        error: xfadeFallbackReason,
        hint: 'xfade 失败, 回退硬切 concat (分辨率/帧率可能不一致)',
      })
      // 清掉可能写坏的部分输出
      try { if (fs.existsSync(outputPath)) fs.unlinkSync(outputPath) } catch { /* ignore */ }
    }
  } else if (!XFADE_ENABLED) {
    xfadeFallbackReason = 'xfade-disabled-by-env'
    logTaskProgress('MergeTask', 'xfade-disabled', { mergeId, hint: 'MERGE_XFADE=0, 用硬切 concat' })
  }

  if (!usedXfade) {
    // ── 硬切 concat (归一化后的输入, 流结构已一致, 音频不再丢) ──
    const listDir = path.join(STORAGE_ROOT, 'temp')
    fs.mkdirSync(listDir, { recursive: true })
    const listPath = path.join(listDir, `${uuid()}.txt`)
    // ★ Sprint 40 T4: 片头也进回退路径 (硬切 → 片头不用多留转场时长, 用卡片时长即可)
    let fallbackCardPath: string | null = null
    if (card && cardRender) {
      fallbackCardPath = path.join(STORAGE_ROOT, 'temp', `title-card-short-${uuid()}.mp4`)
      await generateTitleCard({
        title: cardRender.title,
        subtitle: cardRender.subtitle,
        episodeBadge: cardRender.episodeBadge,
        durationSec: cardRender.durationSec,
        background: cardRender.background,
        textColor: cardRender.textColor,
        fontSize: cardRender.fontSize,
        width: mergeSpec.width,
        height: mergeSpec.height,
        fps: mergeSpec.fps > 0 ? mergeSpec.fps : 24,
        transitionDurSec: 0,
        crf: encode.crf,
        preset: encode.preset,
        outputPath: fallbackCardPath,
      })
    }
    if (fallbackCardPath) cardTempFiles.push(fallbackCardPath)
    const concatFiles = fallbackCardPath ? [fallbackCardPath, ...normalized] : normalized
    fs.writeFileSync(listPath, concatFiles.map(v => `file '${v}'`).join('\n'), 'utf-8')

    try {
      await new Promise<void>((resolve, reject) => {
        const cmd = ffmpeg()
        cmd.input(listPath).inputOptions(['-f', 'concat', '-safe', '0'])
        const outOpts: string[] = [
            '-fflags', '+genpts',
            '-c:v', 'libx264',
            // ★ Sprint 39 T1: 同上 (硬切回退路径也要用同一套质量参数)
            '-preset', encode.preset,
            '-crf', String(encode.crf),
            // ★ Sprint 41 单 179: 回退路径也要 yuv420p (不然回退出来的成片一样卡)
            '-pix_fmt', TARGET_PIX_FMT,
            // ★ Sprint 39 T3: 硬切回退路径也要套全片调色 (与 xfade 路径一致)
            ...(gradeConfig?.enabled
              ? ['-vf', `eq=brightness=${gradeConfig.brightness}:contrast=${gradeConfig.contrast}:saturation=${gradeConfig.saturation}`]
              : []),
            // ★ Sprint 39 T4: 回退路径也要烧字幕 (与 xfade 路径一致)
            ...(mergedSrtPath
              ? ['-vf', `subtitles=filename='${mergedSrtPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'")}':fontsdir='${SUBTITLE_FONTS_DIR}':force_style='${SUBTITLE_FORCE_STYLE}'`]
              : []),
            '-c:a', 'aac',
            '-ar', '48000',
            '-b:a', '192k',
            '-movflags', '+faststart',
        ]
        // ── 音频混音层 (BGM / 音效) —— 回退路径也要有, 否则 xfade 失败时它们会静默消失 ──
        const totalDur = (fallbackCardPath ? (cardRender?.durationSec ?? 0) : 0)
          + normalizedProbes.reduce((acc, p) => acc + (p.durationSec || 0), 0)
        const audioFilters: string[] = []
        let audioLabel = '0:a'
        let nextInput = 1                       // 输入 0 = concat 列表
        if (bgmSource) {
          const chain = buildBgmMixChain('0:a', bgmSource.config, nextInput, totalDur)
          audioFilters.push(...chain.filters)
          audioLabel = chain.audioOutLabel
          nextInput++
        }
        // ★ Sprint 40 T3: 音效 (硬切路径的切点 = 前面各镜的累计时长)
        const sfxFiles: Array<{ path: string; gapIndex: number; startSec: number }> = []
        if (sfxConfigForChain?.gaps?.length) {
          const gapStarts: number[] = []
          let acc = fallbackCardPath ? (cardRender?.durationSec ?? 0) : 0
          for (let i = 0; i < normalized.length - 1; i++) {
            gapStarts.push(acc)
            acc += normalizedProbes[i]?.durationSec || 0
          }
          const placements: SfxPlacement[] = []
          for (const g of sfxConfigForChain.gaps) {
            const start = gapStarts[g.index]
            if (start == null) continue
            const abs = resolveSfxPath(g.file)
            if (!abs) continue
            placements.push({
              gapIndex: g.index, file: g.file, startSec: start,
              remainingSec: Math.max(0.05, totalDur - start),
            })
            sfxFiles.push({ path: abs, gapIndex: g.index, startSec: start })
          }
          if (placements.length) {
            const chain = buildSfxMixChain(audioLabel, sfxConfigForChain, placements, nextInput)
            audioFilters.push(...chain.filters)
            audioLabel = chain.audioOutLabel
            nextInput += placements.length
          }
        }
        // ★ 输入顺序必须与输入序号一致: 0=concat, 1=BGM, 2..=音效
        if (bgmSource) cmd.input(bgmSource.path).inputOptions(['-stream_loop', '-1'])
        for (const sf of sfxFiles) cmd.input(sf.path)
        if (audioFilters.length) {
          cmd.complexFilter(audioFilters.join(';'))
          outOpts.push('-map', '0:v', '-map', `[${audioLabel}]`)
        }
        cmd
          .outputOptions(outOpts)
          .output(outputPath)
          .on('end', () => resolve())
          .on('error', (err) => reject(err))
          .run()
      })
    } finally {
      try { fs.unlinkSync(listPath) } catch { /* ignore */ }
    }
    logTaskSuccess('MergeTask', 'concat-merge-done', { mergeId, clips: normalized.length })
  }

  // ── ★ Sprint 40 T2: BGM 落盘记录 (flow-log 能查到用了哪个文件/音量/四个 duck 参数/是否走了 ducking) ──
  if (bgmSource) {
    logTaskSuccess('MergeTask', 'bgm-mix-done', {
      mergeId,
      episodeId,
      file: bgmSource.config.file,
      volumeDb: bgmSource.config.volumeDb,
      threshold: bgmSource.config.threshold,
      ratio: bgmSource.config.ratio,
      attack: bgmSource.config.attack,
      release: bgmSource.config.release,
      ducking: 'sidechaincompress',
      ducked: true,
      hint: 'BGM 已铺底; 用对白轨当 sidechain key 动态压低 (不是固定压低)',
    })
  }

  // ── Task B 后置校验: 输入有有声流但输出无声流 → 记 ERROR 便于追溯 ──
  //   (归一化已 fail-fast, 这里是最后一道兜底, 防止未来改动重新引入静默丢音)
  const outputProbe = await probeMedia(outputPath)
  if (anyInputHasAudio && !outputProbe.hasAudio) {
    logTaskError('MergeTask', 'post-merge-silent', {
      mergeId,
      episodeId,
      output: outputFilename,
      inputHasAudio: true,
      outputHasAudio: false,
      clips: normalized.length,
      hint: '输入有音轨但输出无音轨 — 归一化被绕过或 ffmpeg 行为变化, 需排查',
    })
  }

  // 清理归一化临时文件 (xfade/concat 都完成后)
  for (const p of normalized) {
    if (p.startsWith(NORMALIZE_DIR)) {
      try { fs.unlinkSync(p) } catch { /* ignore */ }
    }
  }
  // 清理片头临时文件 (mp4 + drawtext 用的两个文本文件)
  if (card) {
    for (const p of [card.path, `${card.path}.title.txt`, `${card.path}.subtitle.txt`]) {
      try { if (fs.existsSync(p)) fs.unlinkSync(p) } catch { /* ignore */ }
    }
  }
  for (const p of cardTempFiles) {
    try { if (fs.existsSync(p)) fs.unlinkSync(p) } catch { /* ignore */ }
  }

  // 获取时长
  const duration = await getVideoDuration(outputPath)

  const mergedRelative = `static/merged/${outputFilename}`

  // 更新 merge 记录
  db.update(schema.videoMerges)
    .set({ status: 'completed', mergedUrl: mergedRelative, duration, completedAt: now() })
    .where(eq(schema.videoMerges.id, mergeId)).run()

  // 更新 episode
  //   ★ 单 010: 部分拼接【不覆盖】整集成片字段 (episodes.videoUrl 代表整集成片)
  //     → 只在这次拼的是全集时才写回 (partial 时用户看 video_merges 记录里的那条)
  if (clipMeta?.writeBack !== false) {
    db.update(schema.episodes)
      .set({ videoUrl: mergedRelative, updatedAt: now() })
      .where(eq(schema.episodes.id, episodeId)).run()
  } else {
    logTaskProgress('MergeTask', 'merge-partial-no-episode-writeback', {
      mergeId, episodeId,
      hint: '部分拼接 → 不覆盖 episodes.videoUrl (那个字段代表整集成片); 这次的成片在 merge 记录里',
    })
  }

  // ── ★ Sprint 39 T5 (PM msg-20261111-169): 拼接流程日志补全 ──
  //   ★ 没有配置时也记录默认值 (不然事后分不清『没配』还是『没记』)
  //   ★ 逐镜缝的转场记成【一条结构化记录】里的列表, 不是一行一镜 (19 镜就 19 行 → 日志体积异常膨胀)
  let outputSizeBytes = 0
  try { outputSizeBytes = fs.statSync(outputPath).size } catch { /* 忽略 */ }
  const avgBitrateKbps = duration > 0 ? Math.round((outputSizeBytes * 8) / duration / 1000) : 0

  logTaskSuccess('MergeTask', 'episode-merge', {
    mergeId,
    episodeId,
    output: mergedRelative,
    duration,
    clips: videos.length,
    usedXfade,
    xfadeFallbackReason,
    outputHasAudio: outputProbe.hasAudio,
    anyInputHasAudio,
    // 逐镜缝转场 (一条记录里装下整个列表)
    transitions: transitions.map((t, i) => ({
      gap: i + 1,                       // 第 1 个镜缝 = 第1镜与第2镜之间 (★ 开了片头时 = 片头↔第1镜)
      type: t.type,
      durationMs: Math.round(t.durationSec * 1000),
      ...(card && i === 0 ? { note: 'title-card→clip1' } : {}),
    })),
    transitionCount: transitions.length,
    // ★ Sprint 40 T4: 片头 (默认关 → 也要记; 开了就记标题与时长)
    titleCard: card
      ? {
          enabled: true,
          title: cardRender?.title || '',
          subtitle: cardRender?.subtitle || '',
          episodeBadge: cardRender?.episodeBadge || '',
          durationSec: card.durationSec,
          clipDurationSec: card.clipDurationSec,
        }
      : { enabled: false },
    // ★ Sprint 40 T3: 音效 (逐镜缝; 详细落位见 MergeTask/sfx-mix-done)
    sfx: {
      enabled: !!(sfxConfigForChain?.gaps?.length),
      volumeDb: sfxConfig?.volumeDb ?? DEFAULT_MERGE_SFX.volumeDb,
      count: sfxConfigForChain?.gaps?.length ?? 0,
    },
    // 链内片段数 (★ 开了片头 = 镜头数 + 1)
    fragments: chainClipCount,
    // 全片调色 (默认关闭也要记)
    grade: {
      enabled: !!gradeConfig?.enabled,
      brightness: gradeConfig?.brightness ?? DEFAULT_MERGE_GRADE.brightness,
      contrast: gradeConfig?.contrast ?? DEFAULT_MERGE_GRADE.contrast,
      saturation: gradeConfig?.saturation ?? DEFAULT_MERGE_GRADE.saturation,
    },
    // 字幕烧录时机 (T4: compose = 合成阶段烧 (默认) / merge = 拼接阶段烧)
    subtitleStage: stage,
    // 最终成片的编码参数
    encode: {
      codec: 'h264',
      preset: encode.preset,
      crf: encode.crf,
      width: outputProbe.width,
      height: outputProbe.height,
      fps: outputProbe.fps,
      audio: 'aac/48000/192k',
      avgBitrateKbps,
      sizeBytes: outputSizeBytes,
    },
    // 是否走了兜底路径 (转场失败 → 硬切 concat)
    usedFallbackPath: !usedXfade,
  })
}

/**
 * ★ Sprint 39 T4: 把各镜的 SRT 按【在成片里的起点】平移后拼成一份整片 SRT。
 *   起点 = 前面的镜的时长之和 - 被转场吃掉的时长 (与 xfade 的 offset 同一套算法)。
 */
function buildFilmSrt(
  storyboards: Array<{ subtitleUrl?: string | null }>,
  durations: number[],
  transitions: Array<{ type: string; durationSec: number }>,
  /** ★ Sprint 40 T4: 片头占用的时长 (所有镜头字幕整体后移这么多) */
  startOffsetSec: number = 0,
): string | null {
  const blocks: string[] = []
  let start = startOffsetSec
  for (let i = 0; i < storyboards.length; i++) {
    if (i > 0) start += (durations[i - 1] || 0) - (transitions[i - 1]?.durationSec || 0)
    const rel = storyboards[i]?.subtitleUrl
    if (!rel) continue
    try {
      const p = toAbsPath(rel)
      if (!fs.existsSync(p)) continue
      const shifted = shiftSrtTimestamps(fs.readFileSync(p, 'utf-8'), start)
      if (shifted.trim()) blocks.push(shifted)
    } catch { /* 单镜 SRT 读不到就跳过, 不阻断整片 */ }
  }
  if (!blocks.length) return null
  const merged = mergeSrtBlocks(blocks)
  if (!merged.trim()) return null
  const dir = path.join(STORAGE_ROOT, 'temp')
  fs.mkdirSync(dir, { recursive: true })
  const outPath = path.join(dir, `${uuid()}-film.srt`)
  fs.writeFileSync(outPath, merged + '\n', 'utf-8')
  return outPath
}

function getVideoDuration(filePath: string): Promise<number> {
  return new Promise((resolve) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) { resolve(0); return }
      resolve(Math.round(metadata.format.duration || 0))
    })
  })
}
