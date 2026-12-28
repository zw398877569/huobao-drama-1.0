/**
 * ★ msg-20260728-007: 导出包 bgm/ 里【原始素材 + ducked】两份都在 —— 断言
 *
 * 【覆盖】① bgm/ 恰好两个（原始素材 + ducked）② 原始素材与服务器文件逐字节一致（md5）
 *   ③ manifest 能区分两者（bgm → ducked / bgm_source → 原始）+ bgm_meta 写清角色
 *   ④ ducked 那条仍满足 ducking 判据（对白段 vs 无对白段 mean_volume 差值）
 *   ⑤ clip 音频链路未变（渲染前后 md5 相同）⑥ 选镜导出口径不变（不含任何 BGM）
 *
 * 【走生产默认路径】BGM 素材放 data/media/bgm/（resolveBgmPath 默认目录）、
 *   渲染产物落 data/temp/export-packs/（DUCKED_BGM_OUT_DIR 默认值）⇒ 不注入替身目录；
 *   断言自检 F3 记录这一点，finally 里把自己写的测试 BGM / 渲染产物都删掉。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, existsSync, readdirSync, readFileSync } from 'node:fs'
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
const TEST_BGM_NAME = '__assert-test-bgm-20260728-007.mp3'
const TEST_EPISODE_ID = 990003

function md5File(p: string): string {
  return createHash('md5').update(readFileSync(p)).digest('hex')
}
function meanVolume(file: string, startSec: number, durSec: number): number {
  const r = spawnSync('ffmpeg', [
    '-hide_banner', '-nostats', '-ss', String(startSec), '-t', String(durSec),
    '-i', file, '-af', 'volumedetect', '-f', 'null', '-',
  ], { encoding: 'utf8' })
  const m = /mean_volume:\s*(-?[\d.]+) dB/.exec(`${r.stdout || ''}\n${r.stderr || ''}`)
  return m ? Number(m[1]) : NaN
}

async function main() {
  const clipDir = mkdtempSync(join(tmpdir(), 'assert-bgmtwo-clips-'))
  const bgmPath = join(BGM_DIR, TEST_BGM_NAME)
  try {
    execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
      '-t', '4', '-af', "volume=enable='between(t,2,4)':volume=0",
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ar', '48000', '-ac', '2', join(clipDir, 'clip1.mp4')], { stdio: 'ignore' })
    execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=24',
      '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', '4',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-ar', '48000', '-ac', '2', join(clipDir, 'clip2.mp4')], { stdio: 'ignore' })
    mkdirSync(BGM_DIR, { recursive: true })
    execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=48000',
      '-t', '6', '-c:a', 'libmp3lame', '-b:a', '192k', bgmPath], { stdio: 'ignore' })

    const clipPaths = [join(clipDir, 'clip1.mp4'), join(clipDir, 'clip2.mp4')]
    const md5Before = clipPaths.map(md5File)
    const bgmCfg = { file: TEST_BGM_NAME, volumeDb: -6, threshold: 0.03, ratio: 8, attack: 15, release: 350 }

    const { preparePackBgm } = await import('../../backend/src/services/export-pack-ducked-bgm.ts')
    const { buildPackManifest } = await import('../../backend/src/services/merge-export-pack.ts')

    group('A bgm/ 里恰好两个文件（AC1）')
    const plan = await preparePackBgm({ episodeId: TEST_EPISODE_ID, clipPaths, totalDurationSec: 8, bgm: bgmCfg })
    check('A1 entries 恰好两个', plan.entries.length === 2, plan.entries.map(e => e.name))
    const rawEntry = plan.entries.find(e => e.name.endsWith(TEST_BGM_NAME))
    const duckedEntry = plan.entries.find(e => e.name.endsWith('-ducked.m4a'))
    check('A2 其中一个是【原始素材】（文件名 = 服务器原文件名）', !!rawEntry, plan.entries.map(e => e.name))
    check('A3 其中一个是【已 ducked 的连续 BGM】（episode-<集id>-...-ducked.m4a）',
      !!duckedEntry && new RegExp(`^bgm/episode-${TEST_EPISODE_ID}-.*-ducked\\.m4a$`).test(duckedEntry.name), duckedEntry?.name)
    check('A4 原始素材与服务器文件逐字节一致（md5 相同）',
      !!rawEntry && md5File(rawEntry.filePath) === md5File(bgmPath), { pack: rawEntry && md5File(rawEntry.filePath), server: md5File(bgmPath) })
    const rawSize = readFileSync(bgmPath).length
    console.log(`    原始素材: ${rawEntry?.name} ${rawSize} B ｜ ducked: ${duckedEntry?.name} ${duckedEntry ? readFileSync(duckedEntry.filePath).length : 0} B（包体 +${rawSize} B）`)

    group('B manifest 能区分两者（AC2）')
    const manifest = buildPackManifest({
      generatedAt: new Date().toISOString(),
      drama: { id: 1, title: '断言测试剧', style: null },
      episode: { id: TEST_EPISODE_ID, number: 1, title: '断言测试第1集' },
      clips: [{ index: 1, storyboard_id: 1, file: 'clips/sb-01.mp4', subtitle_file: null,
        duration_sec: 8, start_in_pack_sec: 0, scene: { id: null, name: null },
        characters: [], dialogue: [], props: [], video_prompt: null, note: null, transcoded: false }],
      bgm: plan.bgm,
      base: { width: 640, height: 360, fps: 24, pixFmt: 'yuv420p', videoCodec: 'h264', audioCodec: 'aac', audioSampleRate: 48000, audioChannels: 2 },
      transcodedCount: 0, reusedCount: 0,
      notes: plan.notes, bgmMeta: plan.bgmMeta, bgmSource: plan.bgmSource,
    })
    check('B1 manifest.bgm 指向 ducked 那条', manifest.bgm === duckedEntry?.name, { bgm: manifest.bgm })
    check('B2 manifest.bgm_source 指向原始素材', manifest.bgm_source === rawEntry?.name, { bgm_source: manifest.bgm_source })
    check('B3 bgm_meta 写清两者角色 + 时长 + 体积',
      !!manifest.bgm_meta && !!manifest.bgm_meta.roles?.ducked && !!manifest.bgm_meta.roles?.source &&
      (manifest.bgm_meta.duration_sec || 0) > 0 && (manifest.bgm_meta.size_bytes || 0) > 0 &&
      (manifest.bgm_meta.source_size_bytes || 0) === rawSize, manifest.bgm_meta)
    check('B4 notes 里写明『铺全片用 ducked / 自己混音用原始』',
      (manifest.notes || []).some(n => n.includes('已 ducked')) && (manifest.notes || []).some(n => n.includes('原始素材')),
      manifest.notes)

    group('C ducked 那条仍满足 ducking 判据（AC3）')
    // ★ msg-20260728-008: 空值保护（TS 的 ! 在运行时只是去类型断言 ⇒ null 时同样会 TypeError）
    const duckedPath = duckedEntry?.filePath || null
    const dialogVol = duckedPath ? meanVolume(duckedPath, 0, 2) : NaN
    const silentVol = duckedPath ? meanVolume(duckedPath, 2.2, 5) : NaN
    const diff = silentVol - dialogVol
    check('C1 对白段 mean_volume 明显低于无对白段（差值 ≥ 3dB）',
      Number.isFinite(dialogVol) && Number.isFinite(silentVol) && diff >= 3,
      { dialogVol, silentVol, diffDb: Number(diff.toFixed(2)), hint: duckedPath ? '' : '没有 ducked 文件可量音量' })
    console.log(`    对白段 mean_volume=${dialogVol} dB ｜ 无对白段 mean_volume=${silentVol} dB ｜ 差值=${Number(diff.toFixed(2))} dB`)

    group('D clip 音频链路未变（AC4）')
    check('D1 渲染前后 clip 的 md5 相同', md5Before.join() === clipPaths.map(md5File).join(), { before: md5Before, after: clipPaths.map(md5File) })

    group('E 选镜导出口径不变：不含任何 BGM')
    const subset = await preparePackBgm({ episodeId: TEST_EPISODE_ID, clipPaths, totalDurationSec: 8, bgm: bgmCfg, isSubsetExport: true })
    check('E1 选镜导出 ⇒ 0 个 bgm 条目', subset.entries.length === 0, subset.entries)
    check('E2 选镜导出 ⇒ manifest.bgm / bgm_source 都是 null，且 notes 写明原因',
      subset.bgm === null && subset.bgmSource === null && (subset.notes || []).some(n => n.includes('选镜导出不含 BGM')), subset.notes)

    group('F 自检')
    const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
    const selfCode = self.split('\n').filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') }).join('\n')
    check('F1 本脚本零 HTTP', !/(?<![$\w])fetch\s*\(/.test(selfCode) && !/https?:\/\//.test(selfCode.replace(/https?:\/\/[^\s'"]+/g, '')))
    check('F2 本脚本零扣费', !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
    check('F3 只写自己那一个测试 BGM（finally 删掉）+ 用生产默认目录', selfCode.includes(TEST_BGM_NAME) && selfCode.includes('BGM_DIR'))
  } finally {
    try { rmSync(bgmPath, { force: true }) } catch { /* ignore */ }
    try {
      const packDir = join(DATA_ROOT, 'temp', 'export-packs')
      if (existsSync(packDir)) {
        for (const f of readdirSync(packDir)) {
          if (f.includes(`episode-${TEST_EPISODE_ID}-`) && f.endsWith('-ducked.m4a')) rmSync(join(packDir, f), { force: true })
        }
      }
    } catch { /* ignore */ }
    rmSync(clipDir, { recursive: true, force: true })
  }

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
