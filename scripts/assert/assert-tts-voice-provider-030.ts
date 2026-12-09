// ★ msg-20261208-030 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-tts-voice-provider-030.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1 平台匹配: 回落音色必须与【当前生效的 TTS 配置 provider】一致; 对不上就不发请求
 *   AC2 失败原因可读: 说话人没角色行/没音色 ⇒ 有可读原因 (日志 + 界面), 不只剩『尚未生成语音文件』
 *   AC3 两类失败可区分: 音色/参数不合法 vs 内容审核拒绝
 *   AC4 零回归: 已成功的镜 (角色配了音色) 走原来的路径, 老段结构逐字不变
 *   AC5 不产生 0 字节音频 / 不写坏库: 原有护栏保留, 失败路径不写库
 *   AC7 范围边界: 不做『说话人→角色』别名表 / 不改 schema / 不动 minimax 适配器
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  pickFallbackVoiceForProvider,
  checkVoiceProviderMatch,
  describeTTSVoiceProblem,
  classifyTTSFailureKind,
  markTTSFailureKind,
  TTS_FAILURE_KIND_MARKERS,
  TTS_FAILURE_KIND_LABELS,
} from '../../backend/src/services/tts-voice-provider-policy.ts'
import {
  parseTTSFailure,
  parseTTSVoiceFallback,
  TTS_FAILURE_KIND_MARKERS as FE_MARKERS,
  TTS_FAILURE_KIND_LABELS as FE_LABELS,
} from '../../frontend/app/utils/tts-failure-kind.ts'

let pass = 0
let fail = 0
let skip = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }
function note(name: string) { skip++; console.log(`  – ${name} (SKIP)`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
/**
 * ★ 自检不自杀: 本段自己声明了那些关键词 ⇒ 自检时先把本段剥掉, 不自匹配。
 *   (026 单踩过这个坑: 断言里写 git diff HEAD → commit 后必挂; 这里用【固定基线 commit】比较)
 */
function stripSelfCheckRegion(src: string): string {
  // ★ 标记串在这里【拆成两段拼】—— 否则本函数自己的源码里就出现了完整标记, indexOf 会命中它自己。
  const s = src.indexOf('// @self-check-' + 'ignore-start')
  const e = src.indexOf('// @self-check-' + 'ignore-end')
  if (s < 0 || e < 0 || e <= s) return src
  return src.slice(0, s) + '\n' + src.slice(e)
}
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString().trim() } catch { return '' }
}

// ── 生产库口径 fixture (2026-12-08 实测) ────────────────────────────────
// ai_voices: 28 条 minimax + 4 条 bailian (bailian 由 /ai-voices 惰性补种, 顺序即下面这个顺序)
const MINIMAX_ROWS = [
  { voiceId: 'Chinese (Mandarin)_Reliable_Executive', provider: 'minimax' },
  { voiceId: 'Chinese (Mandarin)_Warm_Bestie', provider: 'minimax' },
]
const BAILIAN_ROWS = [
  { voiceId: 'longanlingxin', provider: 'bailian' },
  { voiceId: 'longanlufeng', provider: 'bailian' },
  { voiceId: 'longanlingxi', provider: 'bailian' },
  { voiceId: 'longanhuan_v3.6', provider: 'bailian' },
]
const ALL_ROWS = [...MINIMAX_ROWS, ...BAILIAN_ROWS]
// drama 32 三角色 (voice_provider=bailian) + 第 12 镜说话人「鬼」(无角色行)
const CHAR_VOICE = { voiceId: 'longanlingxi', provider: 'bailian' }
const EFFECTIVE_PROVIDER = 'bailian'

// ══════════════════════════════════════════════════════════════════════
group('AC1 平台匹配 (回落音色必须与当前生效 provider 一致)')

check('回落音色只从同 provider 的行里挑 (bailian 集不会再拿到 minimax 音色)',
  pickFallbackVoiceForProvider(ALL_ROWS, 'bailian')?.voiceId === 'longanlingxin')
check('回落音色在 minimax 集里仍取 minimax 第一行 (老行为逐字不变)',
  pickFallbackVoiceForProvider(MINIMAX_ROWS, 'minimax')?.voiceId === 'Chinese (Mandarin)_Reliable_Executive')
check('同平台挑不到 → null (调用方据此不发请求)',
  pickFallbackVoiceForProvider(MINIMAX_ROWS, 'bailian') === null)
check('provider 大小写/空格不敏感',
  pickFallbackVoiceForProvider(ALL_ROWS, ' Bailian ')?.voiceId === 'longanlingxin')
check('provider 为空 → null (不猜)',
  pickFallbackVoiceForProvider(ALL_ROWS, '') === null)

check('平台错配判不通过 (minimax 音色 → bailian 引擎)',
  checkVoiceProviderMatch('minimax', 'bailian').ok === false)
check('平台错配的 code = provider-mismatch',
  checkVoiceProviderMatch('minimax', 'bailian').code === 'provider-mismatch')
check('平台一致判通过',
  checkVoiceProviderMatch('bailian', 'bailian').ok === true)
check('查不到音色属于哪个平台 → 判不通过 (不许猜)',
  checkVoiceProviderMatch(null, 'bailian').ok === false)
check('当前生效平台未知 → 判不通过',
  checkVoiceProviderMatch('bailian', '').ok === false)

// ── 源码静态核对: 旧写法必须消失, 新写法必须接上 ──────────────────────
const concatSrc = readSrc('backend/src/services/tts-concat.ts')
check('tts-concat.ts 里旧的 getFirstMinimaxVoiceId 已删掉',
  !concatSrc.includes('getFirstMinimaxVoiceId'))
check('tts-concat.ts 里不再硬写 minimax 回落 (eq(...provider, \'minimax\') 已删)',
  !concatSrc.includes("eq(schema.aiVoices.provider, 'minimax')"))
check('tts-concat.ts 走 pickFallbackVoiceForProvider 挑回落音色',
  concatSrc.includes('pickFallbackVoiceForProvider('))
check('tts-concat.ts 送出前做平台校验 (assertVoiceProviderCompatible)',
  concatSrc.includes('assertVoiceProviderCompatible('))
check('平台校验发生在发请求之前 (取音色 → 校验 → 才 generateTTS)',
  concatSrc.indexOf('getVoiceForSpeaker(episodeId, m.speaker, m.isNarrator, effectiveProvider)')
  < concatSrc.indexOf('await generateTTS({'))
check('平台错配时抛错而不是继续 (provider-mismatch 走 describeTTSVoiceProblem)',
  concatSrc.includes("kind: 'provider-mismatch'"))
check('同平台没有音色时拒绝合成 (不发请求)',
  concatSrc.includes("kind: 'no-fallback-voice'"))
check('当前生效平台跟 generateTTS 同一把尺子 (getAudioConfigById)',
  concatSrc.includes('getAudioConfigById(configId ?? undefined).provider'))

// ══════════════════════════════════════════════════════════════════════
group('AC2 失败原因可读 (说话人没角色行 / 没音色)')

const msgSpeakerNotFound = describeTTSVoiceProblem({
  kind: 'speaker-not-found', speaker: '鬼', effectiveProvider: 'bailian', fallbackVoiceId: 'longanlingxin',
})
check('说话人没有角色行 → 原因里有『说话人「鬼」未配置音色』',
  msgSpeakerNotFound.includes('说话人「鬼」未配置音色'), msgSpeakerNotFound)
check('兜底原因里写清了用了哪个平台 + 哪个音色',
  msgSpeakerNotFound.includes('bailian') && msgSpeakerNotFound.includes('longanlingxin'))

const msgNoFallback = describeTTSVoiceProblem({
  kind: 'no-fallback-voice', speaker: '鬼', effectiveProvider: 'bailian',
  detail: '角色表里没有名为「鬼」的角色行',
})
check('同平台没有音色 → 原因里有『说话人「鬼」未配置音色』',
  msgNoFallback.includes('说话人「鬼」未配置音色'), msgNoFallback)
check('同平台没有音色 → 明说拒绝合成 (不发请求)',
  msgNoFallback.includes('拒绝合成'))

const msgMismatch = describeTTSVoiceProblem({
  kind: 'provider-mismatch', speaker: '鬼', effectiveProvider: 'bailian',
  voiceId: 'Chinese (Mandarin)_Reliable_Executive', voiceProvider: 'minimax',
})
check('平台错配 → 原因里有『说话人「鬼」未配置』',
  msgMismatch.includes('说话人「鬼」未配置'), msgMismatch)
check('平台错配 → 原因里点出两个平台 + 音色 id',
  msgMismatch.includes('minimax') && msgMismatch.includes('bailian')
  && msgMismatch.includes('Chinese (Mandarin)_Reliable_Executive'))

const msgVoiceNotFound = describeTTSVoiceProblem({
  kind: 'voice-not-found', speaker: '鬼', effectiveProvider: 'bailian', voiceId: 'xxx',
})
check('音色不在库里 → 也有可读原因',
  msgVoiceNotFound.includes('说话人「鬼」未配置音色') && msgVoiceNotFound.includes('拒绝合成'))

// 前端: 失败原因要留在卡片上
const shotTtsSrc = readSrc('frontend/app/composables/useShotTTS.ts')
const pageSrc = readSrc('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
check('前端记录单镜失败原因 (getShotTTSFailure)',
  shotTtsSrc.includes('getShotTTSFailure') && shotTtsSrc.includes('shotTTSFailures'))
check('前端失败时写进失败清单 (parseTTSFailure)',
  shotTtsSrc.includes('parseTTSFailure(e?.message'))
check('页面上不再只剩『尚未生成语音文件』 (有失败原因分支)',
  pageSrc.includes('getShotTTSFailure(sb.id)') && pageSrc.includes('dub-fail-reason'))
check('页面显示兜底音色提示',
  pageSrc.includes('hasTTSVoiceFallback(sb)') && pageSrc.includes('兜底音色'))
check('后端把兜底原因写进 segments (voiceFallbackReason)',
  concatSrc.includes('voiceFallbackReason'))

const feParse = parseTTSFailure(msgNoFallback)
check('前端能解析后端的可读原因',
  feParse.kind === 'other' && feParse.reason.includes('说话人「鬼」未配置音色'), feParse)
const fbInfo = parseTTSVoiceFallback([{ speaker: '鬼', voice: 'longanlingxin', voiceFallback: true, voiceFallbackReason: '说话人「鬼」未配置音色: 已用同平台兜底音色' }])
check('前端能从 segments 读出兜底音色',
  fbInfo.used === true && String(fbInfo.reason).includes('说话人「鬼」'))
check('没有兜底音色的段 → used=false (老段不受影响)',
  parseTTSVoiceFallback([{ speaker: '王生', voice: 'longanlingxi' }]).used === false)

// ══════════════════════════════════════════════════════════════════════
group('AC3 两类失败可区分 (音色/参数不合法 vs 内容审核拒绝)')

check('引擎 411 (cosyvoice) → 音色/参数不合法',
  classifyTTSFailureKind('[cosyvoice:]Engine error [411]: TTS speak operation failed', 400) === 'voice-or-parameter')
check('InvalidParameter → 音色/参数不合法',
  classifyTTSFailureKind('InvalidParameter: voice not supported', 400) === 'voice-or-parameter')
check('content_policy → 内容审核拒绝',
  classifyTTSFailureKind('{"code":"content_policy"}', 400) === 'content-policy')
check('敏感内容 → 内容审核拒绝',
  classifyTTSFailureKind('内容涉嫌违规, 已拒绝', 400) === 'content-policy')
check('限流/网络类 → other (不加标记, 文本逐字不变)',
  classifyTTSFailureKind('rate limit exceeded (RPM)', 429) === 'other')
check('400 且无特征词 → 音色/参数不合法 (状态码兜底)',
  classifyTTSFailureKind('weird', 400) === 'voice-or-parameter')

const marked = markTTSFailureKind('TTS API error 400: boom', 'voice-or-parameter')
check('打标记后前缀是『[音色或参数不合法]』',
  marked.startsWith('[音色或参数不合法]'), marked)
check('other 类型不打标记 (文本逐字不变)',
  markTTSFailureKind('TTS API error 429: boom', 'other') === 'TTS API error 429: boom')
check('内容审核标记正确',
  markTTSFailureKind('x', 'content-policy').startsWith('[内容审核拒绝]'))
check('已打过标记的不重复打',
  markTTSFailureKind('[内容审核拒绝] x', 'voice-or-parameter').startsWith('[内容审核拒绝]'))

const genSrc = readSrc('backend/src/services/tts-generation.ts')
check('tts-generation 把 failureKind 写进日志 (可机读)',
  genSrc.includes('failureKind') && genSrc.includes('classifyTTSFailureKind(errText'))
check('tts-generation 用标记包装错误文本 (界面能分开显示)',
  genSrc.includes('markTTSFailureKind(rawMsg, failureKind)'))
check('后端标记与前端标记逐字一致 (防漂移)',
  JSON.stringify(TTS_FAILURE_KIND_MARKERS) === JSON.stringify(FE_MARKERS),
  { backend: TTS_FAILURE_KIND_MARKERS, frontend: FE_MARKERS })
check('后端标签与前端标签逐字一致 (防漂移)',
  JSON.stringify(TTS_FAILURE_KIND_LABELS) === JSON.stringify(FE_LABELS))

const feKind = parseTTSFailure('[音色或参数不合法] TTS API error 400: boom')
check('前端按标记分出『音色/参数不合法』',
  feKind.kind === 'voice-or-parameter' && feKind.label === '音色/参数不合法', feKind)
const fePolicy = parseTTSFailure('[内容审核拒绝] 内容涉嫌违规')
check('前端按标记分出『内容审核拒绝』',
  fePolicy.kind === 'content-policy' && fePolicy.label === '内容审核拒绝', fePolicy)
check('前端把标记剥掉, 给用户看的是原因本身',
  fePolicy.reason === '内容涉嫌违规', fePolicy)

// ══════════════════════════════════════════════════════════════════════
group('AC4 零回归 (已成功的镜走原路径 / 老段结构不变)')

check('角色配了音色 → 仍走 validateVoiceOrThrow 白名单校验',
  concatSrc.includes("validateVoiceOrThrow(found.voiceStyle, 'character-voiceStyle')"))
check('角色配了音色 → 落库结构没变 (voiceFallback 只在用了兜底音色时才加)',
  concatSrc.includes('...(resolvedVoice.fallbackReason')
  && concatSrc.includes('{ voiceFallback: true, voiceFallbackReason: resolvedVoice.fallbackReason }'))
check('minimax 集的回落音色仍取 minimax 第一行 (老行为不变)',
  pickFallbackVoiceForProvider(MINIMAX_ROWS, 'minimax')?.voiceId === 'Chinese (Mandarin)_Reliable_Executive')
check('角色自己的音色 (bailian) 在 bailian 集里判通过',
  checkVoiceProviderMatch(CHAR_VOICE.provider, EFFECTIVE_PROVIDER).ok === true)

// ══════════════════════════════════════════════════════════════════════
group('AC5 不产生 0 字节音频 / 不写坏库')

check('『拒绝合成避免 0 字节音频』护栏保留',
  concatSrc.includes('拒绝合成避免 0 字节音频'))
const sbRouteSrc = readSrc('backend/src/routes/storyboards.ts')
const catchIdx = sbRouteSrc.indexOf("logTaskError('StoryboardAPI', 'generate-tts'")
check('generate-tts 失败分支不写库 (catch 里没有 db.update)',
  catchIdx > 0 && !/db\.update\(schema\.storyboards\)[\s\S]{0,400}catch \(err: any\)/.test(sbRouteSrc))

// ══════════════════════════════════════════════════════════════════════
group('AC7 范围边界 (不动 minimax 适配器 / 不改 schema / 不做别名表)')

// 基线对比: ★ 用【固定基线 commit】比, 不用【只看未提交改动】的写法 (026 单踩过)
const IMPL_FILE = 'backend/src/services/tts-voice-provider-policy.ts'
// ★ qa-20261209-001: 用【新增该锚点文件的 commit】定位本单 commit (--diff-filter=A) ——
//   『最后一次改动』会被后续单子碰一下锚点文件就打乱 (哪怕只是改这个断言脚本本身)。
function implCommit(): string | null {
  const c = gitOut(`git log --diff-filter=A -1 --format=%H -- ${IMPL_FILE}`)
  return c || null
}
function changedFiles(): { base: string; files: string[] } {
  const c = implCommit()
  if (c) {
    const base = gitOut(`git rev-parse ${c}^`)
    const files = gitOut(`git diff --name-only ${base}..${c}`).split('\n').filter(Boolean)
    return { base, files }
  }
  // 实现 commit 还没落地 (开发中) → 以【当前 HEAD 的 sha】比工作树
  const base = gitOut('git rev-parse HEAD')
  const files = gitOut(`git diff --name-only ${base}`).split('\n').filter(Boolean)
  return { base, files }
}
function endpointCount(ref?: string): number {
  const cmd = ref
    ? `git grep -c -E "app\\.(get|post|put|patch|delete)\\(" ${ref} -- backend/src/routes/`
    : `git grep -c -E "app\\.(get|post|put|patch|delete)\\(" -- backend/src/routes/`
  const out = gitOut(cmd)
  let sum = 0
  for (const line of out.split('\n')) {
    const m = line.match(/:(\d+)$/)
    if (m) sum += Number(m[1])
  }
  return sum
}

const { base, files } = changedFiles()
console.log(`  · 基线 commit = ${base}`)
console.log(`  · 改动文件 = ${files.length ? files.join(', ') : '(无)'}`)
const EXPECTED = [
  'backend/src/services/tts-concat.ts',
  'backend/src/services/tts-generation.ts',
  'backend/src/services/tts-voice-provider-policy.ts',
  'frontend/app/composables/useShotTTS.ts',
  'frontend/app/utils/tts-failure-kind.ts',
  'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue',
  'scripts/assert/assert-tts-voice-provider-030.ts',
]
const unexpected = files.filter(f => !EXPECTED.includes(f))
check('改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
check('没有改 minimax TTS 适配器',
  !files.some(f => f.includes('adapters/minimax-tts')))
check('没有改后端路由 (端点数不变)',
  !files.some(f => f.startsWith('backend/src/routes/')))
check('没有改 DB schema',
  !files.some(f => f.includes('db/schema')))
check('没有做『说话人→角色』别名表 (新模块里没有 speakerMap/alias 之类的东西)',
  !/speakerMap|speakerAlias|aliasMap/i.test(readSrc(IMPL_FILE)))

// ★ 端点数基线只看【本单自己的 commit】: 038 给 prompt 覆盖层加了 3 个端点后,
//   拿【当前 HEAD】去比本单基线会让本单断言被后续单子打红 ⇒ 口径统一成 base ↔ 本单 commit。
const OWN_COMMIT = implCommit() || ''
const baseEp = endpointCount(base)
const ownEp = OWN_COMMIT ? endpointCount(OWN_COMMIT) : 0
check(`端点数与基线一致 (本单 ${ownEp} = 基线 ${baseEp})`, baseEp > 0 && ownEp > 0 && baseEp === ownEp)

// @self-check-ignore-start
const selfSrc = stripSelfCheckRegion(readSrc('scripts/assert/assert-tts-voice-provider-030.ts'))
check('自检: 断言脚本没有用『只看未提交改动』的判定写法',
  !/git diff --name-only HEAD/.test(selfSrc) && !/git status --porcelain/.test(selfSrc))
check('自检: 基线用固定 commit 比较', /git rev-parse/.test(selfSrc))
// @self-check-ignore-end

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${'='.repeat(60)}`)
console.log(`  通过 ${pass} / 失败 ${fail}${skip ? ` / 跳过 ${skip}` : ''}`)
console.log('='.repeat(60))
process.exit(fail > 0 ? 1 : 0)
