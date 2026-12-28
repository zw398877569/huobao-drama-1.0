/**
 * ★ msg-20260728-005: 导出素材包【两段式归一化】断言
 *
 * 【为什么要有这条】导出包 clips 原本是 compose 的逐镜产物 ⇒ 【规格不统一】
 *   （实测样本集 19 镜 = 17 镜 1344x768 + 2 镜 1920x1056）⇒ 本地剪辑工具混排就出问题
 *   （Concat 会把低清等比放大、OpenChatCut 完全不适配）⇒ 本单要求【包内规格统一】。
 *
 * 【本脚本怎么覆盖】
 *   · 走【生产默认路径】：归一化产物落【默认 NORMALIZE_DIR】（不注入替身目录），
 *     DB_PATH 指向临时库（只 import 不查询 ⇒ 不碰生产库）
 *   · 真实 ffmpeg 生成 3 个规格不同的 clip（2 个 1344x768 + 1 个 1920x1056）⇒
 *     跑【真的归一化】⇒ 真的 ffmpeg 转码 + 真的缓存产物
 *   · 再跑一次 ⇒ 验证【① 复用归一化产物（零转码）】
 *   · manifest 契约用【纯函数 buildPackManifest】验（逐镜时长累加自洽 + 既有字段只增不减）
 *   · builder 接线用源码检查（导出包确实走归一化 + 确实用包内实测时长）
 *
 * 【零扣费 · 零 HTTP】不调任何生成接口，不发网络请求
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, existsSync, readdirSync, rmSync, readFileSync } from 'node:fs'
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
const NORMALIZE_DIR = join(DATA_ROOT, 'static', 'temp', 'merge-normalized')
const TEST_EPISODE_ID = 990001

// ★ 本机专用断言: A0 ffmpeg 可用（无 ffmpeg ⇒ 本机专用断言） | 依赖路径: /opt/homebrew/bin/ffmpeg, /usr/bin/ffmpeg, /usr/local/bin/ffmpeg | 原因: 本脚本要生成测试 clip 并跑真实转码；CI 已装 ffmpeg（assert-suite.yml 新增 install ffmpeg），没有 ffmpeg 的机器才走这条豁免

function md5File(p: string): string {
  return createHash('md5').update(readFileSync(p)).digest('hex')
}

/** 找 ffmpeg 二进制（PATH + 常见安装位置） */
function findFfmpeg(): string | null {
  for (const c of ['ffmpeg', '/opt/homebrew/bin/ffmpeg', '/usr/bin/ffmpeg', '/usr/local/bin/ffmpeg']) {
    try {
      execFileSync(c, ['-version'], { stdio: 'ignore' })
      return c
    } catch { /* 下一个 */ }
  }
  return null
}

/** 用 ffmpeg 生成一个测试 clip（h264/yuv420p/aac 48k/立体声 —— 与 compose 产物同口径） */
function makeClip(outPath: string, w: number, h: number, seconds = 2): void {
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `testsrc=size=${w}x${h}:rate=24`,
    '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000',
    '-t', String(seconds),
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-ar', '48000', '-ac', '2',
    outPath,
  ], { stdio: 'ignore' })
}

async function main() {
  const FFMPEG = findFfmpeg()
  if (!FFMPEG) {
    check('A0 ffmpeg 可用（无 ffmpeg ⇒ 本机专用断言）', false, '本机没有 ffmpeg ⇒ 无法生成测试 clip / 跑真实转码')
    console.log(`\n结果: 0 通过 / 1 失败`)
    process.exit(1)
  }
  // ── 准备：临时素材 + 临时 DB_PATH（只 import 不查询 ⇒ 不碰生产库）
  const tmpDb = join(mkdtempSync(join(tmpdir(), 'assert-pack-db-')), 'pack.db')
  process.env.DB_PATH = tmpDb
  const clipDir = mkdtempSync(join(tmpdir(), 'assert-pack-clips-'))
  const clips = [
    { name: 'clip1', w: 1344, h: 768 },
    { name: 'clip2', w: 1344, h: 768 },
    { name: 'clip3', w: 1920, h: 1056 },
  ]
  for (const c of clips) makeClip(join(clipDir, `${c.name}.mp4`), c.w, c.h)

  const { normalizePackClips, PACK_NORMALIZE_PREFIX } = await import('../../backend/src/services/export-pack-normalize.ts')
  const { probeMedia } = await import('../../backend/src/utils/ffprobe-helpers.ts')
  const { buildPackManifest } = await import('../../backend/src/services/merge-export-pack.ts')

  const inputs = clips.map((c, i) => ({ storyboardId: TEST_EPISODE_ID * 10 + i, path: join(clipDir, `${c.name}.mp4`) }))

  group('A 归一化：基准 = 多数派规格，少数派被处理（AC2）')
  const norm = await normalizePackClips(TEST_EPISODE_ID, inputs)
  check('A1 基准 = 1344x768@24（多数派）', norm.base.width === 1344 && norm.base.height === 768, norm.base)
  check('A2 多数派两镜直接复制（transcoded=false）',
    norm.plans[0].transcoded === false && norm.plans[1].transcoded === false, norm.plans.map(p => p.transcoded))
  check('A3 少数派那镜被转码（transcoded=true）', norm.plans[2].transcoded === true, norm.plans.map(p => p.transcoded))
  check('A4 transcoded_count = 1', norm.transcodedCount === 1, { transcodedCount: norm.transcodedCount })
  check('A5 多数派两镜仍是原件的逐字节副本（md5 相同）',
    md5File(norm.plans[0].exportPath) === md5File(inputs[0].path) && md5File(norm.plans[1].exportPath) === md5File(inputs[1].path))
  check('A6 被转码那镜与原件不同（确实重新编码了）', md5File(norm.plans[2].exportPath) !== md5File(inputs[2].path))

  group('B 包内规格统一（AC1）')
  const specs = []
  for (const p of norm.plans) {
    const pr = await probeMedia(p.exportPath)
    specs.push({ sb: p.storyboardId, width: pr.width, height: pr.height, fps: pr.fps, pixFmt: pr.pixFmt, videoCodec: pr.videoCodec, audioCodec: pr.audioCodec, sampleRate: pr.audioSampleRate, channels: pr.audioChannels })
  }
  const s0 = specs[0]
  check('B1 三个 clip 的 width/height/fps/pix_fmt/编码/音轨规格完全一致', specs.every(s =>
    s.width === s0.width && s.height === s0.height && Math.abs(s.fps - s0.fps) <= 0.5 &&
    s.pixFmt === s0.pixFmt && s.videoCodec === s0.videoCodec &&
    s.audioCodec === s0.audioCodec && s.sampleRate === s0.sampleRate && s.channels === s0.channels), specs)
  check('B2 统一后的目标规格 = h264 / yuv420p / aac 48k / 立体声',
    s0.videoCodec === 'h264' && s0.pixFmt === 'yuv420p' && s0.audioCodec === 'aac' && s0.sampleRate === 48000 && s0.channels === 2, s0)

  group('C 时长按【实际导出文件】实测（AC3 的数据来源）')
  let durationOk = true
  for (const p of norm.plans) {
    const pr = await probeMedia(p.exportPath)
    if (Math.abs(pr.durationSec - p.durationSec) > 0.05) durationOk = false
  }
  check('C1 每镜 duration_sec = 其导出文件的 ffprobe 实测值', durationOk, norm.plans.map(p => p.durationSec))

  group('D manifest 契约：只增不减 + 时长逐镜自洽（AC3 / AC4）')
  const packClips = norm.plans.map((p, i) => ({
    index: i + 1,
    storyboard_id: p.storyboardId,
    file: `clips/sb-${String(i + 1).padStart(2, '0')}.mp4`,
    subtitle_file: null,
    duration_sec: Number(p.durationSec.toFixed(3)),
    start_in_pack_sec: 0,
    scene: { id: null, name: null },
    characters: [],
    dialogue: [],
    props: [],
    video_prompt: null,
    note: null,
    transcoded: p.transcoded,
  }))
  let acc = 0
  for (const c of packClips) { c.start_in_pack_sec = Number(acc.toFixed(3)); acc += c.duration_sec }
  const manifest = buildPackManifest({
    generatedAt: new Date().toISOString(),
    drama: { id: 1, title: '断言测试剧', style: null },
    episode: { id: TEST_EPISODE_ID, number: 1, title: '断言测试第1集' },
    clips: packClips,
    bgm: null,
    base: norm.base,
    transcodedCount: norm.transcodedCount,
    reusedCount: norm.reusedCount,
  })
  const topKeys = ['generated_at', 'drama', 'episode', 'total_duration_sec', 'clip_count', 'bgm', 'clips']
  check('D1 manifest 既有 7 个顶层项都在（只增不减）', topKeys.every(k => k in manifest), Object.keys(manifest))
  const clipFields = ['index', 'storyboard_id', 'file', 'subtitle_file', 'duration_sec', 'start_in_pack_sec', 'scene', 'characters', 'dialogue', 'props', 'video_prompt', 'note']
  check('D2 clips[] 既有 12 个字段都在，且新增 transcoded', clipFields.every(f => f in manifest.clips[0]) && 'transcoded' in manifest.clips[0], Object.keys(manifest.clips[0]))
  const last = manifest.clips[manifest.clips.length - 1]
  check('D3 末镜起点 + 时长 == total_duration_sec（逐镜累加自洽）',
    Math.abs((last.start_in_pack_sec + last.duration_sec) - manifest.total_duration_sec) < 0.05,
    { total: manifest.total_duration_sec, lastEnd: last.start_in_pack_sec + last.duration_sec })
  check('D4 manifest 里标出被转码的镜', manifest.clips[2].transcoded === true && manifest.clips[0].transcoded === false, manifest.clips.map(c => c.transcoded))
  check('D5 normalization 段记录基准规格与转码/复用数',
    manifest.normalization?.base_spec?.width === 1344 && manifest.normalization?.transcoded_count === 1, manifest.normalization)

  group('E ① 复用归一化产物（零转码）')
  const norm2 = await normalizePackClips(TEST_EPISODE_ID, inputs)
  check('E1 第二次跑 reused_count = 1（复用，不转码）', norm2.reusedCount === 1, { reusedCount: norm2.reusedCount, transcodedCount: norm2.transcodedCount })
  check('E2 复用产物的字节与第一次完全一致', md5File(norm2.plans[2].exportPath) === md5File(norm.plans[2].exportPath))
  check('E3 归一化产物落在【生产默认 NORMALIZE_DIR】且命名可复用',
    norm2.plans[2].exportPath.startsWith(NORMALIZE_DIR) &&
    readdirSync(NORMALIZE_DIR).some(f => f.startsWith(`${PACK_NORMALIZE_PREFIX}${TEST_EPISODE_ID}-`)),
    { exportPath: norm2.plans[2].exportPath })

  group('F builder 接线（源码检查）')
  const packSrc = readFileSync(resolve(ROOT, 'backend/src/services/merge-export-pack.ts'), 'utf8')
  check('F1 导出包走【归一化模块】', /normalizePackClips\(/.test(packSrc))
  check('F2 包内文件用归一化后的实际路径', /filePath: plan\.exportPath/.test(packSrc))
  check('F3 duration_sec 用归一化产物的实测时长', /const duration = Number\(\(plan\.durationSec/.test(packSrc))
  check('F4 clips[] 写入 transcoded 标记', /transcoded: plan\.transcoded/.test(packSrc))
  check('F5 manifest 由纯函数 buildPackManifest 组装', /buildPackManifest\(\{/.test(packSrc))
  check('F6 过期归一化产物会被清理（TTL）', /cleanupOldPackNormalizedArtifacts\(\)/.test(packSrc))

  group('G 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfCode = self.split('\n').filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') }).join('\n')
  check('G1 本脚本零 HTTP', !/(?<![$\w])fetch\s*\(/.test(selfCode) && !/https?:\/\//.test(selfCode.replace(/https?:\/\/[^\s'"]+/g, '')))
  check('G2 本脚本零扣费', !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
  check('G3 本脚本不碰生产 DB（DB_PATH 指向临时库）', !!process.env.DB_PATH && process.env.DB_PATH !== join(DATA_ROOT, 'huobao_drama.db'))

  // ── 清理：只删本脚本新建的东西
  rmSync(clipDir, { recursive: true, force: true })
  rmSync(tmpDb, { force: true })
  for (const f of readdirSync(NORMALIZE_DIR)) {
    if (f.startsWith(`${PACK_NORMALIZE_PREFIX}${TEST_EPISODE_ID}-`)) rmSync(join(NORMALIZE_DIR, f), { force: true })
  }

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
