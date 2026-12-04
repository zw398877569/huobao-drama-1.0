// ★ msg-20261204-002 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-ref-audio-per-speaker.ts
//   ★ 全程不连生产库、不发任何请求、不烧额度、不调 ffmpeg ——
//     拼轨那几组用【临时目录 + 注入的假 concat】, 判定/声明那几组是纯函数。
/**
 * ★ msg-20261204-002 断言组: 一个镜头里多个角色各自的声音分别送到视频侧 (ref_audio_0~2)
 *   A 3 角色镜 → 3 路, speaker ↔ 音频段一一对应, 不串音                      → AC1
 *   B 2 角色镜 → 2 路                                                        → AC1 / AC2
 *   C 单角色镜 → 仍走今天的单路整镜混音 (不拆, 零回归)                        → AC2
 *   D 没台词 / 分段为空 / 音频段缺文件 → 不拆, 不生成空音频                   → AC3
 *   E 平台吃不下多路 (不发 ref_audio / 只收 1 路) → 降级单路, 不报错          → AC4
 *   F 超过平台 3 路 → 降级单路 + droppedSpeakers (不静默丢角色)               → 边界
 *   G prompt 的 <Audio k> 声明与【实际发出的槽位】逐一对齐; LLM 自撰行被摘    → AC1 / AC4
 *   H 角色 ↔ 音频段按 speaker 字段对应 (同角色多句合成一路; 不靠出现顺序猜)   → T1.2
 *   I 有分段没 speaker → 不拆                                                → T1.2
 *   J 拼轨: 单段 copy / 多段 concat / 同内容复用 / 缺文件记 failed           → T1.1
 *   K 源码断言: adapter 仍只在音驱动工作流发 ref_audio; 声明只在分角色路径写   → 不回归
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import {
  planRefAudioSlots,
  readSentRefAudioSlots,
  decideRefAudioDegrade,
  applyRefAudioDeclarations,
  REF_AUDIO_MAX_SLOTS,
} from '../../backend/src/services/ref-audio-speaker-plan.ts'
import {
  buildSpeakerTracks,
  resolveStaticAudioAbsPath,
  speakerTrackFileName,
} from '../../backend/src/services/ref-audio-speaker-tracks.ts'
import {
  normalizeH3SpeakerName,
  resolveH3SubjectIndex,
} from '../../backend/src/prompt-templates/minimax-h3.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

function findRepoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, 'backend/src/services/video-generation.ts'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}
const ROOT = findRepoRoot()

const seg = (speaker: string, path: string, text = '台词', isNarrator = false) => ({
  speaker, segmentPath: path, text, isNarrator,
})
const allFilesExist = () => true

const CHARACTERS = [
  { id: 1, name: '小宁' },
  { id: 2, name: '周主任' },
  { id: 3, name: '医院广播' },
]
const subjectIndexOf = (name: string) => resolveH3SubjectIndex(CHARACTERS, name)

// ───────────────────────── A: 3 角色镜 → 3 路 ─────────────────────────
group('A 3 角色镜 → 3 路, speaker ↔ 音频段一一对应 (AC1)')
{
  const plan = planRefAudioSlots({
    segments: [
      seg('小宁', 'static/audio/a1.mp3', '……温的。'),
      seg('周主任', 'static/audio/b1.mp3', '四十二张床。'),
      seg('小宁', 'static/audio/a2.mp3', '我知道了。'),
      seg('医院广播', 'static/audio/c1.mp3', '夜班补贴按四十二张床结算。'),
    ],
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: allFilesExist,
  })
  check('intent = per-speaker', plan.intent === 'per-speaker', plan)
  check('★ 3 路 (等于平台上限)', plan.slots.length === 3 && REF_AUDIO_MAX_SLOTS === 3, plan.slots.length)
  check('★ slot 0 = 小宁 (首次发声顺序)', plan.slots[0].speaker === '小宁' && plan.slots[0].slot === 0, plan.slots[0])
  check('★ slot 1 = 周主任', plan.slots[1].speaker === '周主任' && plan.slots[1].slot === 1, plan.slots[1])
  check('★ slot 2 = 医院广播', plan.slots[2].speaker === '医院广播' && plan.slots[2].slot === 2, plan.slots[2])
  check('★ 小宁那一路带齐他自己的两段 (不串音)', plan.slots[0].segmentPaths.join(',') === 'static/audio/a1.mp3,static/audio/a2.mp3', plan.slots[0].segmentPaths)
  check('★ 周主任那一路只有他自己那段', plan.slots[1].segmentPaths.join(',') === 'static/audio/b1.mp3', plan.slots[1].segmentPaths)
  check('★ 医院广播那一路只有他自己那段', plan.slots[2].segmentPaths.join(',') === 'static/audio/c1.mp3', plan.slots[2].segmentPaths)
  check('没有任何一路混入别人的音频段', plan.slots.every((s) => s.segmentPaths.every((p) => {
    const owner = p.startsWith('static/audio/a') ? '小宁' : (p.startsWith('static/audio/b') ? '周主任' : '医院广播')
    return owner === s.speaker
  })))
  check('无 droppedSpeakers', plan.droppedSpeakers.length === 0, plan.droppedSpeakers)
  check('reason = multi-speaker', plan.reason === 'multi-speaker', plan.reason)
}

// ───────────────────────── B: 2 角色镜 → 2 路 ─────────────────────────
group('B 2 角色镜 → 2 路 (AC1 / AC2)')
{
  const plan = planRefAudioSlots({
    segments: [seg('小宁', 'static/audio/a1.mp3'), seg('周主任', 'static/audio/b1.mp3')],
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: allFilesExist,
  })
  check('intent = per-speaker', plan.intent === 'per-speaker', plan.intent)
  check('★ 2 路', plan.slots.length === 2, plan.slots.length)
  check('slot 0/1 顺序 = 首次发声顺序', plan.slots[0].speaker === '小宁' && plan.slots[1].speaker === '周主任')
}

// ───────────────────────── C: 单角色镜 → 不拆 (零回归) ─────────────────────────
group('C 单角色镜 → 仍是今天的单路整镜混音 (AC2 不得回归)')
{
  const one = planRefAudioSlots({
    segments: [seg('小宁', 'static/audio/a1.mp3'), seg('小宁', 'static/audio/a2.mp3')],
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: allFilesExist,
  })
  check('★ intent = single-mix (不拆)', one.intent === 'single-mix', one.intent)
  check('★ 没有任何 per-speaker 槽位', one.slots.length === 0, one.slots)
  check('reason = single-speaker', one.reason === 'single-speaker', one.reason)
  check('speakers 仍记下来 (日志能看)', one.speakers.join(',') === '小宁', one.speakers)
}

// ───────────────────────── D: 没台词 / 空分段 / 缺文件 ─────────────────────────
group('D 没台词 / 分段为空 / 音频段缺文件 → 不拆, 不生成空音频 (AC3)')
{
  const none = planRefAudioSlots({ segments: [], speakerKeyOf: normalizeH3SpeakerName })
  check('★ 空分段 → intent = none', none.intent === 'none', none.intent)
  check('★ 空分段 → 没有槽位 (不会去拼一条空音频)', none.slots.length === 0)
  check('空分段 reason = no-segments', none.reason === 'no-segments', none.reason)

  const nullSeg = planRefAudioSlots({ segments: null })
  check('segments = null → intent = none', nullSeg.intent === 'none', nullSeg.intent)

  const noPath = planRefAudioSlots({
    segments: [seg('小宁', ''), seg('周主任', '')],
    speakerKeyOf: normalizeH3SpeakerName,
  })
  check('分段都没有 segmentPath → intent = none', noPath.intent === 'none', noPath.intent)
  check('diagnostics.noPath = 2', noPath.diagnostics.noPath === 2, noPath.diagnostics)

  const missingFile = planRefAudioSlots({
    segments: [seg('小宁', 'static/audio/a1.mp3'), seg('周主任', 'static/audio/b1.mp3')],
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: (p) => p === 'static/audio/a1.mp3',   // 周主任那段盘上没有
  })
  check('★ 有人的音频段缺文件 → 只剩 1 个可用 speaker → 不拆', missingFile.intent === 'single-mix', missingFile.intent)
  check('★ 不发坏 URL (没有槽位)', missingFile.slots.length === 0)
  check('diagnostics.fileMissing = 1', missingFile.diagnostics.fileMissing === 1, missingFile.diagnostics)

  const allMissing = planRefAudioSlots({
    segments: [seg('小宁', 'static/audio/a1.mp3'), seg('周主任', 'static/audio/b1.mp3')],
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: () => false,
  })
  check('全部缺文件 → intent = none', allMissing.intent === 'none', allMissing.intent)
}

// ───────────────────────── E: 平台吃不下 → 降级 ─────────────────────────
group('E 平台吃不下多路 → 降级回单路且不报错 (AC4)')
{
  check('请求体没有 ref_audio → 读到 0 个槽位', readSentRefAudioSlots({ prompt: 'x', ref_image_0: 'u' }).length === 0)
  check('请求体有 ref_audio_0/1/2 → 读到 3 个槽位', readSentRefAudioSlots({ ref_audio_0: 'a', ref_audio_1: 'b', ref_audio_2: 'c' }).join(',') === '0,1,2')
  check('空串不算发出去', readSentRefAudioSlots({ ref_audio_0: '  ', ref_audio_1: 'b' }).join(',') === '1')
  check('非对象 body 不炸', readSentRefAudioSlots(null).length === 0 && readSentRefAudioSlots('x').length === 0)

  const keep = decideRefAudioDegrade({ intent: 'per-speaker', plannedSlotCount: 3, sentSlotIndexes: [0, 1, 2] })
  check('★ 3 路全被收下 → 不降级', keep.degrade === false && keep.reason === 'all-slots-sent', keep)

  const noneSent = decideRefAudioDegrade({ intent: 'per-speaker', plannedSlotCount: 3, sentSlotIndexes: [] })
  check('★ 工作流不收音频 (0 路) → 降级', noneSent.degrade === true && noneSent.reason === 'platform-took-no-audio', noneSent)

  const fewer = decideRefAudioDegrade({ intent: 'per-speaker', plannedSlotCount: 3, sentSlotIndexes: [0] })
  check('★ 只收下 1 路 → 降级', fewer.degrade === true && fewer.reason === 'platform-took-fewer-slots', fewer)

  const flacFiltered = decideRefAudioDegrade({ intent: 'per-speaker', plannedSlotCount: 3, sentSlotIndexes: [0, 2] })
  check('★ 中间一路被过滤 (flac) → 也降级 (不静默发错)', flacFiltered.degrade === true, flacFiltered)

  const single = decideRefAudioDegrade({ intent: 'single-mix', plannedSlotCount: 0, sentSlotIndexes: [] })
  check('★ 单角色镜永远不降级 (今天行为不动)', single.degrade === false && single.reason === 'not-per-speaker', single)
  const noneIntent = decideRefAudioDegrade({ intent: 'none', plannedSlotCount: 0, sentSlotIndexes: [0] })
  check('没台词的镜永远不降级', noneIntent.degrade === false, noneIntent)
}

// ───────────────────────── F: 超过 3 路 ─────────────────────────
group('F 超过平台 3 路 → 降级单路 + droppedSpeakers (边界, 不静默丢角色)')
{
  const plan = planRefAudioSlots({
    segments: [
      seg('小宁', 'static/audio/a1.mp3'), seg('周主任', 'static/audio/b1.mp3'),
      seg('医院广播', 'static/audio/c1.mp3'), seg('护士长', 'static/audio/d1.mp3'),
    ],
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: allFilesExist,
  })
  check('★ 4 个角色 > 3 路 → 不拆', plan.intent === 'single-mix', plan.intent)
  check('★ reason = speakers-exceed-max-slots', plan.reason === 'speakers-exceed-max-slots', plan.reason)
  check('★ droppedSpeakers 记下第 4 个 (不静默丢)', plan.droppedSpeakers.join(',') === '护士长', plan.droppedSpeakers)
  check('没有半吊子槽位', plan.slots.length === 0)
}

// ───────────────────────── G: prompt 声明对齐 ─────────────────────────
group('G prompt 的 <Audio k> 声明与实际发出的槽位逐一对齐 (AC1 / AC4)')
{
  const prompt = [
    'subject_definitions:',
    '  <Subject 1> is a young nurse, derived from the opening frame.',
    '  <Audio 1> provides a hospital broadcast voice with faint electrical noise.',
    '  <Subject 2> is the middle-aged director.',
    '',
    'detailed_description:',
    '[Shot 1] A dim corridor. <Subject 1> (S1) says, <d>[Chinese]……温的。</d>',
  ].join('\n')

  const slots = planRefAudioSlots({
    segments: [seg('小宁', 'static/audio/a1.mp3'), seg('周主任', 'static/audio/b1.mp3'), seg('医院广播', 'static/audio/c1.mp3')],
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: allFilesExist,
  }).slots

  const r = applyRefAudioDeclarations({ prompt, slots, sentSlotIndexes: [0, 1, 2], subjectIndexOf })
  check('★ LLM 自撰的 <Audio 1> 行被摘掉', r.removedAudioLines === 1 && !/<Audio 1> provides a hospital broadcast/.test(r.prompt), r.prompt)
  check('★ 写了 3 条声明', r.declarations.length === 3, r.declarations)
  check('★ <Audio 1> → <Subject 1> (S1) [小宁]', r.declarations[0] === '<Audio 1> is the voice-timbre reference for <Subject 1> (S1).', r.declarations[0])
  check('★ <Audio 2> → <Subject 2> (S2) [周主任]', r.declarations[1] === '<Audio 2> is the voice-timbre reference for <Subject 2> (S2).', r.declarations[1])
  check('★ <Audio 3> → <Subject 3> (S3) [医院广播]', r.declarations[2] === '<Audio 3> is the voice-timbre reference for <Subject 3> (S3).', r.declarations[2])
  check('声明插进了 subject_definitions 段', r.insertedInto === 'subject_definitions', r.insertedInto)
  check('人物定义行没被误删', /<Subject 1> is a young nurse/.test(r.prompt) && /<Subject 2> is the middle-aged director/.test(r.prompt))
  check('对白块没被动', /<d>\[Chinese\]……温的。<\/d>/.test(r.prompt))
  check('prompt 里 <Audio k> 出现次数 = 实际发出的路数', (r.prompt.match(/<Audio \d+>/g) || []).length === 3, r.prompt)

  const zero = applyRefAudioDeclarations({ prompt, slots, sentSlotIndexes: [], subjectIndexOf })
  check('★ 一个槽位都没发出去 → 只摘不加 (平台不会因「引用了 <Audio k> 但没发音频」报参数错)',
    zero.declarations.length === 0 && zero.removedAudioLines === 1 && !/<Audio/.test(zero.prompt), zero.prompt)

  const one = applyRefAudioDeclarations({ prompt, slots, sentSlotIndexes: [0], subjectIndexOf })
  check('只发 1 路 → 只写 <Audio 1> 一条', one.declarations.length === 1 && /<Audio 1>/.test(one.prompt) && !/<Audio 2>/.test(one.prompt))

  const inline = applyRefAudioDeclarations({
    prompt: 'subject_definitions:\n  <Subject 1> is a nurse whose voice comes from <Audio 1>.\n\ndetailed_description:\n[Shot 1] x',
    slots, sentSlotIndexes: [0], subjectIndexOf,
  })
  check('★ 同一行还挂着别的引用标签 → 只摘 <Audio k> 标记, 不删整行',
    inline.removedAudioLines === 0 && inline.strippedInlineTokens === 1 && /<Subject 1> is a nurse whose voice comes from/.test(inline.prompt), inline.prompt)

  const unmapped = applyRefAudioDeclarations({
    prompt: 'subject_definitions:\n  <Subject 1> is a nurse.\n\ndetailed_description:\n[Shot 1] x',
    slots: [{ slot: 0, speaker: '路人甲', speakerKey: '路人甲', segmentPaths: ['static/audio/x.mp3'], isNarrator: false }],
    sentSlotIndexes: [0],
    subjectIndexOf,
  })
  check('★ 匹配不到 <Subject N> 的说话人 → 按名字声明 + 记进 unmappedSpeakers (不静默丢)',
    unmapped.unmappedSpeakers.join(',') === '路人甲' && /the voice of "路人甲"/.test(unmapped.prompt), unmapped)

  const noSection = applyRefAudioDeclarations({
    prompt: 'detailed_description:\n[Shot 1] x',
    slots, sentSlotIndexes: [0], subjectIndexOf,
  })
  check('没有 subject_definitions 段 → 追加到末尾并如实记录', noSection.insertedInto === 'prompt-end', noSection.insertedInto)

  const unknown = applyRefAudioDeclarations({ prompt, slots, sentSlotIndexes: [5], subjectIndexOf })
  check('发出去了但计划里没这个槽位 → 记 unknownSlots 且仍写一条声明 (prompt 与实际发出保持一致)',
    unknown.unknownSlots.join(',') === '5' && unknown.declarations.length === 1, unknown)
}

// ───────────────────────── H: 按 speaker 对应, 不靠出现顺序 ─────────────────────────
group('H 角色 ↔ 音频段按 speaker 字段对应 (T1.2)')
{
  const plan = planRefAudioSlots({
    segments: [
      seg('周主任', 'static/audio/b1.mp3'),      // 首次发声的是周主任
      seg('小宁', 'static/audio/a1.mp3'),
      seg('周主任', 'static/audio/b2.mp3'),
    ],
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: allFilesExist,
  })
  check('★ 槽位顺序跟【发声顺序】走, 不跟 characters 表顺序走', plan.slots[0].speaker === '周主任' && plan.slots[1].speaker === '小宁', plan.slots.map((s) => s.speaker))
  check('★ 同一角色多句 → 合成一路 (不拆成两路)', plan.slots.length === 2 && plan.slots[0].segmentPaths.length === 2, plan.slots)
  check('★ 括号备注名归一到同一路 (与 <Subject N> 匹配同一套规范化)',
    planRefAudioSlots({
      segments: [seg('小宁', 'static/audio/a1.mp3'), seg('小宁（画外音）', 'static/audio/a2.mp3'), seg('周主任', 'static/audio/b1.mp3')],
      speakerKeyOf: normalizeH3SpeakerName,
      segmentFileExists: allFilesExist,
    }).slots.length === 2)
  check('★ 规范化后的 key 与模板层一致 (不两处各写一份)', normalizeH3SpeakerName('小宁（画外音）') === normalizeH3SpeakerName('小宁'))
  check('★ <Subject N> 编号与对白块同一套 (小宁=1 / 周主任=2 / 医院广播=3)',
    subjectIndexOf('小宁') === 1 && subjectIndexOf('周主任') === 2 && subjectIndexOf('医院广播') === 3 && subjectIndexOf('路人甲') === 0)
}

// ───────────────────────── I: 有分段没 speaker ─────────────────────────
group('I 有分段没 speaker → 不拆 (T1.2: 不靠出现顺序猜)')
{
  const plan = planRefAudioSlots({
    segments: [seg('小宁', 'static/audio/a1.mp3'), { speaker: '', segmentPath: 'static/audio/x.mp3', text: '……' }],
    speakerKeyOf: normalizeH3SpeakerName,
    segmentFileExists: allFilesExist,
  })
  check('★ intent = single-mix', plan.intent === 'single-mix', plan.intent)
  check('★ reason = segment-without-speaker', plan.reason === 'segment-without-speaker', plan.reason)
  check('diagnostics.noSpeaker = 1', plan.diagnostics.noSpeaker === 1, plan.diagnostics)
}

// ───────────────────────── J: 拼轨 ─────────────────────────
group('J 拼轨: 单段 copy / 多段 concat / 同内容复用 / 缺文件记 failed (T1.1)')
{
  const root = mkdtempSync(join(tmpdir(), 'ref-audio-tracks-'))
  mkdirSync(join(root, 'audio'), { recursive: true })
  writeFileSync(join(root, 'audio', 'a1.mp3'), 'AAA')
  writeFileSync(join(root, 'audio', 'a2.mp3'), 'BBB')
  writeFileSync(join(root, 'audio', 'b1.mp3'), 'CCC')

  check('static/audio/x.mp3 → <root>/audio/x.mp3', resolveStaticAudioAbsPath(root, 'static/audio/x.mp3') === join(root, 'audio', 'x.mp3'))
  check('/static/audio/x.mp3 同样处理', resolveStaticAudioAbsPath(root, '/static/audio/x.mp3') === join(root, 'audio', 'x.mp3'))
  check('绝对路径原样返回', resolveStaticAudioAbsPath(root, '/tmp/abs.mp3') === '/tmp/abs.mp3')

  const calls: string[][] = []
  const fakeConcat = (paths: string[], out: string) => {
    calls.push(paths)
    writeFileSync(out, paths.map((p) => readFileSync(p, 'utf8')).join('+'))
  }

  const slots = [
    { slot: 0, speaker: '小宁', speakerKey: '小宁', segmentPaths: ['static/audio/a1.mp3', 'static/audio/a2.mp3'], isNarrator: false },
    { slot: 1, speaker: '周主任', speakerKey: '周主任', segmentPaths: ['static/audio/b1.mp3'], isNarrator: false },
  ]
  const built = buildSpeakerTracks({ storyboardId: 77, slots, storageRoot: root, concat: fakeConcat })
  check('两路都拼出来', built.tracks.length === 2 && built.failed.length === 0, built)
  check('★ 多段那一路走了 concat (且拿到的是绝对路径)', calls.length === 1 && calls[0].length === 2 && calls[0][0].startsWith(root), calls)
  check('★ 单段那一路没调 ffmpeg (直接 copy)', calls[0].every((p) => !p.endsWith('b1.mp3')), calls)
  check('★ 拼出来的内容 = 该角色自己的那几段', readFileSync(built.tracks[0].absPath, 'utf8') === 'AAA+BBB')
  check('★ 单段那一路内容原样', readFileSync(built.tracks[1].absPath, 'utf8') === 'CCC')
  check('relPath 口径与 tts_segments 一致 (static/audio/…)', built.tracks[0].relPath.startsWith('static/audio/refspk_77_0_'), built.tracks[0].relPath)

  const again = buildSpeakerTracks({ storyboardId: 77, slots, storageRoot: root, concat: fakeConcat })
  check('★ 同内容重跑 → 复用盘上文件 (不重复写盘, 不再调 ffmpeg)', again.tracks.every((t) => t.reused) && calls.length === 1, calls.length)

  const changed = buildSpeakerTracks({
    storyboardId: 77,
    slots: [{ slot: 0, speaker: '小宁', speakerKey: '小宁', segmentPaths: ['static/audio/a2.mp3'], isNarrator: false }],
    storageRoot: root,
    concat: fakeConcat,
  })
  check('分段组合变了 → 文件名 hash 跟着变', changed.tracks[0].relPath !== built.tracks[0].relPath, changed.tracks[0].relPath)
  check('文件名可预测 (纯函数)', speakerTrackFileName(77, 0, ['static/audio/a1.mp3', 'static/audio/a2.mp3']) === built.tracks[0].relPath.split('/').pop())

  const missing = buildSpeakerTracks({
    storyboardId: 78,
    slots: [{ slot: 0, speaker: '小宁', speakerKey: '小宁', segmentPaths: ['static/audio/nope.mp3'], isNarrator: false }],
    storageRoot: root,
    concat: fakeConcat,
  })
  check('★ 音频段缺文件 → 记 failed, 不产出坏文件', missing.tracks.length === 0 && missing.failed.length === 1 && /segment-file-missing/.test(missing.failed[0].error), missing.failed)

  const boom = buildSpeakerTracks({
    storyboardId: 79,
    slots: [{ slot: 0, speaker: '小宁', speakerKey: '小宁', segmentPaths: ['static/audio/a1.mp3', 'static/audio/a2.mp3'], isNarrator: false }],
    storageRoot: root,
    concat: () => { throw new Error('ffmpeg 炸了') },
  })
  check('★ concat 抛错 → 记 failed (调用方据此整镜降级回单路)', boom.tracks.length === 0 && boom.failed[0].error.includes('ffmpeg 炸了'), boom.failed)
}

// ───────────────────────── K: 源码断言 ─────────────────────────
group('K 源码断言: 不回归 (adapter 侧口径 / 单角色镜不动 prompt)')
{
  const planSrc = readFileSync(resolve(ROOT, 'backend/src/services/ref-audio-speaker-plan.ts'), 'utf8')
  check('★ 判定模块零 import (可离线断言)', !/^import /m.test(planSrc))

  const adapterSrc = readFileSync(resolve(ROOT, 'backend/src/services/adapters/autodl-comfyui-workflow.ts'), 'utf8')
  check('adapter 仍只在音驱动工作流发 ref_audio', /if \(this\.isAudioWorkflow\(workflowId\)\)/.test(adapterSrc))
  check('adapter 仍按平台上限截断', /slice\(0, AutoDLComfyUIWorkflowAdapter\.REF2V_MAX_AUDIO\)/.test(adapterSrc))

  const vgSrc = readFileSync(resolve(ROOT, 'backend/src/services/video-generation.ts'), 'utf8')
  check('★ 旧函数已整体替换 (没有残留调用)', !/resolveStoryboardAudioUrls\(/.test(vgSrc))
  check('★ <Audio k> 声明只在分角色路径写 (单角色镜 prompt 一个字节不动)',
    (vgSrc.match(/if \(refAudio\.intent === 'per-speaker'\)/g) || []).length === 2, (vgSrc.match(/if \(refAudio\.intent === 'per-speaker'\)/g) || []).length)
  check('★ 降级走的是今天的单路 (整镜混音)', /resolvedAudioUrls = refAudio\.mixUrl \? \[refAudio\.mixUrl\] : \[\]/.test(vgSrc))
  check('★ 拼轨复用 TTS 侧同一套 ffmpeg 拼接', /import \{ ffmpegConcat \} from '\.\/tts-concat\.js'/.test(vgSrc))
  check('★ 非 H3 模板不拆 (没有 <Subject N>/(Sx) 体系 → 拆了也绑不上)', /allowPerSpeaker: tpl\.id === 'minimax-h3'/.test(vgSrc))
  check('★ 模板在音频解析【之前】解析 (门禁能生效)', vgSrc.indexOf('const tpl = getEpisodeTemplate') < vgSrc.indexOf('resolveStoryboardRefAudio(vRecord.id'))

  const ttsSrc = readFileSync(resolve(ROOT, 'backend/src/services/tts-concat.ts'), 'utf8')
  check('tts-concat 只加了 export, 函数体没动', /export function ffmpegConcat\(segmentPaths: string\[\], outputPath: string\): void \{/.test(ttsSrc))
}

console.log(`\n断言组 (msg-20261204-002 分角色参考音频): ${pass} 通过 / ${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
