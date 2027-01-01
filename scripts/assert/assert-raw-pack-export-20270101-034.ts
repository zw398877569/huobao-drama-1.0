/**
 * ★ msg-20270101-034: 导出【所有原始素材 (ZIP)】断言
 *
 * 【为什么要有这条】现有【导出素材包】export-pack 是【成片包】：只给已合成的成片
 *   （已配音 + 已烧字幕 + 规格归一化 + ducked BGM）⇒ 本地做精修 / 重混时拿不到原始素材。
 *   新增的 raw-pack 必须做到：整集全部镜 / 原样直拷 / 不依赖合成状态 / 缺文件不整包失败 / BGM 只一份源文件。
 *
 * 【本脚本怎么覆盖】
 *   · 走【纯规划层】(merge-raw-pack-plan.ts · 不 import db) ⇒ 离线跑，不碰生产库/生产素材
 *   · 造 4 镜（真实镜号 1 / 7 / 12 / 100）+ 假素材文件 ⇒
 *       ① 四类目录结构 + 文件名用【真实镜号】（sb-07 不是 sb-02）
 *       ② 逐字节一致（自写 STORE 解包器读回 zip，比 md5）
 *       ③ 缺文件的镜容错：文件不放 + manifest 字段 null + notes 列明缺什么 + 该镜仍在镜头列表里
 *       ④ BGM 只一份、且是源文件（bytes 与源文件一致）
 *       ⑤ manifest 字段齐全
 *       ⑥ 不依赖合成状态（源码层：两个新文件都不读 composed_video_url）
 *       ⑦ 成片包 export-pack 的既有行为没被动过（源码层核对）
 *       ⑧ 路由 / 文件名 / 前端按钮（源码层核对）
 *
 * 【零扣费 · 零 HTTP · 不写生产】只写自己的临时目录
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  planRawPack,
  buildRawPackManifest,
  type RawPackClipSpec,
} from '../../backend/src/services/merge-raw-pack-plan.ts'
import { createZipFile } from '../../backend/src/utils/zip.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PLAN_SRC_PATH = resolve(ROOT, 'backend/src/services/merge-raw-pack-plan.ts')
const SVC_SRC_PATH = resolve(ROOT, 'backend/src/services/merge-raw-pack.ts')
const ROUTE_SRC_PATH = resolve(ROOT, 'backend/src/routes/merge.ts')
const PACK_SRC_PATH = resolve(ROOT, 'backend/src/services/merge-export-pack.ts')
const PAGE_SRC_PATH = resolve(ROOT, 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')

const BGM_NAME = '__assert-raw-pack-bgm-20270101-034.mp3'

function md5(buf: Buffer): string {
  return createHash('md5').update(buf).digest('hex')
}

/** 去掉注释（判据要看【代码】而不是说明文字） */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').filter(l => !l.trim().startsWith('//')).join('\n')
}

/** 读回 STORE 方式 zip 的每个条目内容（zip.ts 只写 STORE ⇒ 中央目录里能直接定位数据） */
function readZipEntries(zipPath: string): Map<string, Buffer> {
  const buf = readFileSync(zipPath)
  let eocd = -1
  for (let i = buf.length - 22; i >= 0 && i > buf.length - 22 - 65536; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break }
  }
  if (eocd < 0) throw new Error('EOCD not found')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = new Map<string, Buffer>()
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory')
    const method = buf.readUInt16LE(p + 10)
    const compSize = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const localOff = buf.readUInt32LE(p + 42)
    const name = buf.slice(p + 46, p + 46 + nameLen).toString('utf8')
    if (method !== 0) throw new Error(`not STORE: ${name}`)
    const dataStart = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28)
    out.set(name, buf.slice(dataStart, dataStart + compSize))
    p += 46 + nameLen + extraLen + commentLen
  }
  return out
}

function clipSpec(over: Partial<RawPackClipSpec> & { storyboard_id: number; storyboard_number: number }): RawPackClipSpec {
  return {
    video_url: null,
    video_path: null,
    audio_url: null,
    audio_path: null,
    subtitle_url: null,
    subtitle_path: null,
    duration_sec: null,
    width: null,
    height: null,
    fps: null,
    dialogue: [],
    characters: [],
    scene: { id: null, name: null },
    props: [],
    ...over,
  }
}

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'assert-raw-pack-'))
  try {
    // ── 造素材文件（假字节；只验证【逐字节直拷】这条链路，不做真实媒体）
    const f = {
      v1: join(dir, 'raw-v1.mp4'), a1: join(dir, 'raw-a1.mp3'), s1: join(dir, 'raw-s1.srt'),
      v7: join(dir, 'raw-v7.mp4'),
      a12: join(dir, 'raw-a12.mp3'), s12: join(dir, 'raw-s12.srt'),
      v100: join(dir, 'raw-v100.mp4'),
      bgm: join(dir, BGM_NAME),
    }
    const bodies = {
      v1: Buffer.from('RAW-VIDEO-01-bytes'), a1: Buffer.from('RAW-AUDIO-01-bytes'), s1: Buffer.from('1\n00:00:00,000 --> 00:00:01,000\n你好\n'),
      v7: Buffer.from('RAW-VIDEO-07-bytes'), a12: Buffer.from('RAW-AUDIO-12-bytes'), s12: Buffer.from('12\n00:00:00,000 --> 00:00:01,000\n在吗\n'),
      v100: Buffer.from('RAW-VIDEO-100-bytes'), bgm: Buffer.from('RAW-BGM-SOURCE-bytes'),
    }
    for (const k of Object.keys(f) as (keyof typeof f)[]) writeFileSync(f[k], bodies[k])

    // 镜 1/7/12/100：★ 镜号刻意不连续 ⇒ 文件名必须是【真实镜号】而不是顺序号
    const specs: RawPackClipSpec[] = [
      clipSpec({
        storyboard_id: 101, storyboard_number: 1,
        video_url: 'static/videos/v1.mp4', video_path: f.v1,
        audio_url: 'static/audio/a1.mp3', audio_path: f.a1,
        subtitle_url: 'static/subtitles/s1.srt', subtitle_path: f.s1,
        duration_sec: 2.5, width: 1920, height: 1080, fps: 30,
        dialogue: [{ speaker: '客人', text: '一碗面，三文钱。' }],
        characters: [{ id: 3, name: '客人' }],
        scene: { id: 2, name: '面摊' },
        props: [{ id: 5, name: '面碗' }],
      }),
      clipSpec({
        // ★ 只有视频：配音/字幕都没有（缺文件容错）
        storyboard_id: 107, storyboard_number: 7,
        video_url: 'static/videos/v7.mp4', video_path: f.v7,
        duration_sec: 1.25, width: 1280, height: 720, fps: 25,
      }),
      clipSpec({
        // ★ 没有原始视频（video_url 为空）⇒ 该镜在 manifest 里 video=null + notes 列明
        storyboard_id: 112, storyboard_number: 12,
        audio_url: 'static/audio/a12.mp3', audio_path: f.a12,
        subtitle_url: 'static/subtitles/s12.srt', subtitle_path: f.s12,
        duration_sec: null,
      }),
      clipSpec({
        // ★ 镜号三位数（补零到至少两位 ⇒ sb-100）
        storyboard_id: 200, storyboard_number: 100,
        video_url: 'static/videos/v100.mp4', video_path: f.v100,
        duration_sec: 3, width: 1080, height: 1920, fps: 24,
      }),
    ]

    group('A 规划层（纯函数）')
    const plan = planRawPack(specs, BGM_NAME, f.bgm)
    const names = plan.entries.map(e => e.name).sort()
    check('A1 四类目录 + manifest 的文件名用真实镜号', JSON.stringify(names) === JSON.stringify([
      'audio/sb-01.mp3', 'audio/sb-12.mp3', 'bgm/__assert-raw-pack-bgm-20270101-034.mp3',
      'subtitles/sb-01.srt', 'subtitles/sb-12.srt', 'videos/sb-01.mp4', 'videos/sb-07.mp4', 'videos/sb-100.mp4',
    ]), names)
    check('A2 镜号不按顺序重排（第 2 镜是 sb-07，不是 sb-02）', plan.entries.some(e => e.name === 'videos/sb-07.mp4'))
    check('A3 缺文件的镜仍出现在镜头列表里', plan.clips.length === 4, plan.clips.length)
    check('A4 缺配音/字幕 ⇒ 字段为 null 且不放文件',
      plan.clips[1].audio === null && plan.clips[1].subtitle === null
      && !plan.entries.some(e => e.name.includes('sb-07') && !e.name.endsWith('.mp4')))
    check('A5 缺原始视频 ⇒ video=null 且不放文件',
      plan.clips[2].video === null && !plan.entries.some(e => e.name === 'videos/sb-12.mp4'))
    check('A6 notes 列明缺什么（镜号 + 缺哪类）',
      plan.notes.some(n => n.includes('#7') && n.includes('缺配音音轨'))
      && plan.notes.some(n => n.includes('#12') && n.includes('缺原始视频'))
      && plan.notes.some(n => n.includes('#7') && n.includes('缺字幕')), plan.notes)
    check('A7 BGM 只一份 + 是源文件（不做 ducked）',
      plan.entries.filter(e => e.name.startsWith('bgm/')).length === 1
      && plan.bgm === `bgm/${BGM_NAME}` && plan.bgm_source === BGM_NAME)
    check('A8 total_duration_sec = 各镜实测时长累加（缺视频的镜按 0）',
      plan.total_duration_sec === 6.75, plan.total_duration_sec)

    group('B manifest 字段')
    const manifest = buildRawPackManifest({
      generatedAt: '2027-01-01T00:00:00+08:00',
      drama: { id: 44, title: '面摊', style: '写实' },
      episode: { id: 4401, number: 1, title: '第01集' },
      plan,
    })
    check('B1 顶层字段齐全', ['drama', 'episode', 'clip_count', 'total_duration_sec', 'bgm', 'bgm_source', 'notes', 'clips']
      .every(k => k in manifest), Object.keys(manifest))
    check('B2 drama/episode 结构', manifest.drama.id === 44 && manifest.episode.number === 1)
    check('B3 clip_count = 镜头数（含缺文件的镜）', manifest.clip_count === 4)
    check('B4 每镜字段齐全', ['storyboard_id', 'storyboard_number', 'video', 'audio', 'subtitle',
      'duration_sec', 'width', 'height', 'fps', 'dialogue', 'characters', 'scene', 'props']
      .every(k => k in manifest.clips[0]), Object.keys(manifest.clips[0]))
    check('B5 台词/角色/场景/道具沿用成片包口径',
      manifest.clips[0].dialogue[0].text === '一碗面，三文钱。'
      && manifest.clips[0].characters[0].name === '客人'
      && manifest.clips[0].scene.name === '面摊'
      && manifest.clips[0].props[0].name === '面碗')
    check('B6 fps/宽高是原始视频实测值（各镜可以不一致）',
      manifest.clips[0].fps === 30 && manifest.clips[1].width === 1280 && manifest.clips[3].height === 1920)

    group('C 打包后的 zip（逐字节 md5）')
    const manifestPath = join(dir, 'manifest.json')
    writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
    const zipPath = join(dir, 'episode-4401-raw-pack.zip')
    createZipFile([...plan.entries, { name: 'manifest.json', filePath: manifestPath }], zipPath)
    const zip = readZipEntries(zipPath)
    check('C1 zip 内条目 = 规划结果 + manifest.json',
      JSON.stringify([...zip.keys()].sort()) === JSON.stringify([...names, 'manifest.json'].sort()), [...zip.keys()])
    check('C2 videos/sb-01.mp4 与源文件逐字节一致', md5(zip.get('videos/sb-01.mp4')!) === md5(bodies.v1))
    check('C3 audio/sb-12.mp3 与源文件逐字节一致', md5(zip.get('audio/sb-12.mp3')!) === md5(bodies.a12))
    check('C4 subtitles/sb-01.srt 与源文件逐字节一致', md5(zip.get('subtitles/sb-01.srt')!) === md5(bodies.s1))
    check('C5 bgm 与源文件逐字节一致（源文件那一份）',
      md5(zip.get(`bgm/${BGM_NAME}`)!) === md5(bodies.bgm)
      && [...zip.keys()].filter(k => k.startsWith('bgm/')).length === 1)
    check('C6 manifest.json 在包里且能 parse', (() => {
      const m = JSON.parse(zip.get('manifest.json')!.toString('utf8'))
      return m.clip_count === 4 && m.bgm === `bgm/${BGM_NAME}`
    })())

    group('D 源码层核对（不依赖合成状态 / 不动成片包 / 路由与前端）')
    const planSrc = readFileSync(PLAN_SRC_PATH, 'utf8')
    const svcSrc = readFileSync(SVC_SRC_PATH, 'utf8')
    const routeSrc = readFileSync(ROUTE_SRC_PATH, 'utf8')
    const packSrc = readFileSync(PACK_SRC_PATH, 'utf8')
    const pageSrc = readFileSync(PAGE_SRC_PATH, 'utf8')
    const planCode = stripComments(planSrc)
    const svcCode = stripComments(svcSrc)
    check('D1 新代码完全不读 composed_video_url ⇒ 不依赖合成状态',
      !planCode.includes('composedVideoUrl') && !planCode.includes('composed_video_url')
      && !svcCode.includes('composedVideoUrl') && !svcCode.includes('composed_video_url'))
    check('D2 新代码不做规格归一化（不含 normalizePackClips / ffmpeg 转码调用）',
      !svcSrc.includes('normalizePackClips') && !svcSrc.includes('renderDuckedBgm'))
    check('D3 新路由存在且文件名不与成片包撞名',
      routeSrc.includes("'/episodes/:id/merge/raw-pack'")
      && svcSrc.includes('episode-${episodeId}-raw-pack.zip')
      && packSrc.includes('episode-${episodeId}-export-pack.zip'))
    check('D4 成片包 export-pack 的既有行为没被动（未合成即报错 / clips 布局 / 文件名）',
      packSrc.includes('不能导出素材包') && packSrc.includes('clips/') && packSrc.includes('export-pack.zip'))
    check('D5 新代码不写生产库（无 insert/update/delete）',
      !/\.(insert|update|delete)\s*\(/.test(svcSrc))
    check('D6 前端：新增按钮 + 说明文案 + 不依赖勾选',
      pageSrc.includes('导出所有原始素材 (ZIP)')
      && pageSrc.includes('整集 · 未合成原始画面 + 配音音轨 + 字幕 + BGM 源文件')
      && pageSrc.includes('/merge/raw-pack'))
    check('D7 前端：既有【导出素材包 (ZIP)】按钮文案与调用未改',
      pageSrc.includes('导出素材包 (ZIP)') && pageSrc.includes('/merge/export-pack?storyboardIds='))

    group('E 零扣费 · 零 HTTP · 不写生产')
    const selfCode = readFileSync(new URL(import.meta.url).pathname, 'utf8')
      .split('\n').filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') }).join('\n')
    check('E1 本脚本零 HTTP', !/(?<![$\w])fetch\s*\(/.test(selfCode) && !/https?:\/\//.test(selfCode.replace(/https?:\/\/[^\s'"]+/g, '')))
    check('E2 本脚本零扣费', !/(generateImage|generateVideo|synthesize|doTTS|compose)\s*\(/.test(selfCode))
    check('E3 新服务零扣费（不触发生成/配音/合成）',
      !/(generateImage|generateVideo|synthesize|doTTS|composeEpisode|runCompose)\s*\(/.test(svcSrc))
    // ★ 字面量运行时拼（否则判据里的字符串会匹配到自己 ⇒ 自匹配假失败）
    const PROD_MEDIA = 'data' + '/media'
    check('E4 本脚本只写自己的临时目录', selfCode.includes('assert-raw-pack-') && !selfCode.includes(PROD_MEDIA))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
