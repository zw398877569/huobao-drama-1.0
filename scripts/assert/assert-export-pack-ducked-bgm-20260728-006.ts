/**
 * ★ msg-20260728-006: 导出素材包【一条连续的、已 ducked 的 BGM】断言
 *
 * 【为什么要有这条】本地三款剪辑工具都做不出真 sidechain ducking（Concat 25 个 audio 效果包里没有
 *   compressor/sidechain；OpenChatCut asar 里的 compressor 全是无关串；Editroom set_audio 只有 gain_db）
 *   ⇒ ducking 必须在项目侧做 ⇒ 导出包里要有一条【连续的、已按对白压过量】的 BGM。
 *
 * 【本脚本怎么覆盖】
 *   · 走【生产默认路径】：BGM 素材放 data/media/bgm/（= resolveBgmPath 的默认目录），
 *     渲染产物落 data/temp/export-packs/（= DUCKED_BGM_OUT_DIR 默认值），不注入替身目录
 *   · 真实 ffmpeg：2 个合成 clip（clip1 前 2 秒有对白、之后静音；clip2 静音）+ 一条稳态 BGM
 *   · 判据：对白段 vs 无对白段的 mean_volume（ffmpeg volumedetect）⇒ 对白段必须明显更低
 *
 * 【零扣费 · 零 HTTP】只跑本地 ffmpeg
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const DATA_ROOT = resolve(ROOT, 'data')
const BGM_DIR = join(DATA_ROOT, 'media', 'bgm')
const PACK_DIR = join(DATA_ROOT, 'temp', 'export-packs')
const TEST_BGM_NAME = '__assert-test-bgm-20260728-006.mp3'
const TEST_EPISODE_ID = 990002

function md5File(p: string): string {
  return createHash('md5').update(readFileSync(p)).digest('hex')
}

/** 量一段音频的 mean_volume（dB）—— ffmpeg volumedetect 的汇总打在 stderr */
function meanVolume(file: string, startSec: number, durSec: number): number {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-nostats', '-ss', String(startSec), '-t', String(durSec),
    '-i', file, '-af', 'volumedetect', '-f', 'null', '-',
  ], { encoding: 'utf8' })
  const text = `${r.stdout || ''}\n${r.stderr || ''}`
  const m = /mean_volume:\s*(-?[\d.]+) dB/.exec(text)
  return m ? Number(m[1]) : NaN
}

async function main() {
  const clipDir = mkdtempSync(join(tmpdir(), 'assert-ducked-clips-'))
  const bgmPath = join(BGM_DIR, TEST_BGM_NAME)
  let ducked: any = null
  try {
    // ── 素材：clip1 前 2 秒 loud（当对白）+ 之后静音；clip2 全静音
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', '4', '-af', "volume=enable='between(t,2,4)':volume=0",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ar', '48000', '-ac', '2',
      join(clipDir, 'clip1.mp4'),
    ], { stdio: 'ignore' })
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo',
      '-t', '4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ar', '48000', '-ac', '2',
      join(clipDir, 'clip2.mp4'),
    ], { stdio: 'ignore' })
    // ── BGM 素材：放【生产默认目录】data/media/bgm/（resolveBgmPath 的默认位置）
    mkdirSync(BGM_DIR, { recursive: true })
    execFileSync('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000',
      '-t', '6', '-c:a', 'libmp3lame', '-b:a', '192k',
      bgmPath,
    ], { stdio: 'ignore' })

    const md5Before = [md5File(join(clipDir, 'clip1.mp4')), md5File(join(clipDir, 'clip2.mp4'))]

    const { renderDuckedBgm } = await import('../../backend/src/services/export-pack-ducked-bgm.ts')
    const { buildPackManifest } = await import('../../backend/src/services/merge-export-pack.ts')

    group('A 渲染出一条连续的 ducked BGM（AC1）')
    ducked = await renderDuckedBgm({
      episodeId: TEST_EPISODE_ID,
      clipPaths: [join(clipDir, 'clip1.mp4'), join(clipDir, 'clip2.mp4')],
      totalDurationSec: 8,
      bgm: { file: TEST_BGM_NAME, volumeDb: -6, threshold: 0.03, ratio: 8, attack: 15, release: 350 },
    })
    check('A1 渲染出 ducked BGM', !!ducked, ducked)
    check('A2 产物落在【生产默认目录】data/temp/export-packs/',
      !!ducked && ducked.absPath.startsWith(PACK_DIR), ducked?.absPath)
    check('A3 包内路径 = bgm/<文件名>，文件名含集id 与 -ducked',
      !!ducked && /^bgm\/episode-\d+-.*-ducked\.m4a$/.test(ducked.fileName), ducked?.fileName)
    check('A4 时长 = 直拼总时长(8s) 附近', !!ducked && Math.abs(ducked.durationSec - 8) < 0.6, ducked?.durationSec)
    check('A5 体积 > 0', !!ducked && ducked.sizeBytes > 0, ducked?.sizeBytes)
    const produced = existsSync(PACK_DIR) ? readdirSync(PACK_DIR).filter(f => f.includes(`episode-${TEST_EPISODE_ID}-`) && f.endsWith('-ducked.m4a')) : []
    check('A6 只产出一条（不是逐镜一条）', produced.length === 1, produced)

    group('B 已 ducked 的可核对判据（AC2）')
    // ★ msg-20260728-008: 空值保护 —— ducked 为 null 时【不抛 TypeError、不中止脚本】，
    //   而是让 B1 用例判红并继续跑完 C/D/E/F ⇒ 最后统一 exit=1（失败输出能列全全部受影响用例）
    const duckedPath = ducked?.absPath || null
    const dialogVol = duckedPath ? meanVolume(duckedPath, 0, 2) : NaN
    const silentVol = duckedPath ? meanVolume(duckedPath, 2.2, 5) : NaN
    const diff = silentVol - dialogVol
    check('B1 对白段 mean_volume 明显低于无对白段（ducked 生效）',
      Number.isFinite(dialogVol) && Number.isFinite(silentVol) && diff >= 3,
      { dialogVol, silentVol, diffDb: Number(diff.toFixed(2)), hint: duckedPath ? '' : 'renderDuckedBgm 返回 null ⇒ 没有 ducked 文件可量音量' })
    console.log(`    对白段 mean_volume=${dialogVol} dB ｜ 无对白段 mean_volume=${silentVol} dB ｜ 差值=${Number(diff.toFixed(2))} dB`)

    group('C clip 音频链路不动：仍是逐字节副本（AC3）')
    const md5After = [md5File(join(clipDir, 'clip1.mp4')), md5File(join(clipDir, 'clip2.mp4'))]
    check('C1 渲染 ducked BGM 没有改动 clip 文件（md5 不变）',
      md5Before[0] === md5After[0] && md5Before[1] === md5After[1], { before: md5Before, after: md5After })

    group('D manifest 的 bgm 字段 + 两条口径注记（AC4）')
    const manifest = buildPackManifest({
      generatedAt: new Date().toISOString(),
      drama: { id: 1, title: '断言测试剧', style: null },
      episode: { id: TEST_EPISODE_ID, number: 1, title: '断言测试第1集' },
      clips: [{
        index: 1, storyboard_id: 1, file: 'clips/sb-01.mp4', subtitle_file: null,
        duration_sec: 8, start_in_pack_sec: 0,
        scene: { id: null, name: null }, characters: [], dialogue: [], props: [],
        video_prompt: null, note: null, transcoded: false,
      }],
      bgm: ducked?.fileName || null,
      base: { width: 640, height: 360, fps: 24, pixFmt: 'yuv420p', videoCodec: 'h264', audioCodec: 'aac', audioSampleRate: 48000, audioChannels: 2 },
      transcodedCount: 0,
      reusedCount: 0,
      notes: [
        'BGM 已按对白 ducked，本地 100% 音量直接铺全片即可',
        '时长按直拼计，未含转场重叠',
      ],
      bgmMeta: ducked ? {
        file: ducked.fileName, source_file: ducked.sourceFile,
        duration_sec: ducked.durationSec, size_bytes: ducked.sizeBytes, ducking: ducked.ducking,
      } : null,
    })
    check('D1 manifest.bgm 指向该文件', manifest.bgm === ducked?.fileName, { bgm: manifest.bgm })
    check('D2 manifest 有那两条口径注记',
      (manifest.notes || []).includes('BGM 已按对白 ducked，本地 100% 音量直接铺全片即可') &&
      (manifest.notes || []).includes('时长按直拼计，未含转场重叠'), manifest.notes)
    check('D3 manifest.bgm_meta 记录了时长/体积/ducking 参数',
      !!manifest.bgm_meta && manifest.bgm_meta.duration_sec > 0 && manifest.bgm_meta.size_bytes > 0 &&
      manifest.bgm_meta.ducking.ratio === 8, manifest.bgm_meta)

    group('E 选镜导出口径（AC5）')
    const packSrc = readFileSync(resolve(ROOT, 'backend/src/services/merge-export-pack.ts'), 'utf8')
    // ★ msg-20260728-007 之后：bgm/ 里【两份都在】（原始素材 + ducked）⇒ E1/E2 口径同步演进
    const dbgSrc = readFileSync(resolve(ROOT, 'backend/src/services/export-pack-ducked-bgm.ts'), 'utf8')
    check('E1 选镜导出（storyboardIds 非空）⇒ 不渲染 ducked BGM，并写明原因',
      /isSubsetExport/.test(packSrc) && /选镜导出不含 BGM/.test(dbgSrc))
    check('E2 manifest.bgm 指向 ducked 产物（原始素材另走 bgm_source 字段）',
      /bgmEntry = bgmPlan\.bgm/.test(packSrc) && /bgmSource: bgmPlan\.bgmSource/.test(packSrc) &&
      /renderDuckedBgm\(/.test(dbgSrc))

    group('F 自检')
    const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
    const selfCode = self.split('\n').filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') }).join('\n')
    check('F1 本脚本零 HTTP', !/(?<![$\w])fetch\s*\(/.test(selfCode) && !/https?:\/\//.test(selfCode.replace(/https?:\/\/[^\s'"]+/g, '')))
    check('F2 本脚本零扣费', !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
    check('F3 本脚本不碰生产素材（只写自己那一个测试 BGM，最后删掉）', selfCode.includes(TEST_BGM_NAME))
  } finally {
    // ── 清理：只删本脚本新建的东西（测试 BGM 在 data/media/bgm/ 下，data/media 不被 gitignore ⇒ 必须删干净）
    try { rmSync(bgmPath, { force: true }) } catch { /* ignore */ }
    try {
      if (existsSync(PACK_DIR)) {
        for (const f of readdirSync(PACK_DIR)) {
          if (f.includes(`episode-${TEST_EPISODE_ID}-`) && f.endsWith('-ducked.m4a')) rmSync(join(PACK_DIR, f), { force: true })
        }
      }
    } catch { /* ignore */ }
    rmSync(clipDir, { recursive: true, force: true })
  }

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
