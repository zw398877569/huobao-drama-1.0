// ★ msg-20261213-008 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-video-camera-timeline-008.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1 分段式运镜: 每镜 video_prompt 的详细描述段按时间轴分段 (<n>起-止秒s</n>, 标签闭合),
 *       每段自带该段运镜状态与画面变化, 末段交代运镜终点; 运镜以本镜 movement 字段为准
 *   AC2 一致性: prompt 里的运镜与 movement 字段一致 (镜18『movement=推 却写 looks upward』判不合规) ⇒ 可机械判定
 *   AC3 措辞禁令: 遮挡关系放大措辞 / 强制持续动作的音效措辞; 静物镜须写明道具不与主体接触
 *   AC4 时长口径统一: 批量产出与单镜重生成两条路径按同一套五因子模型算; 偏差 >30% 以代码值为准并留告警
 *   AC5 现行 H3 规范要求的标记齐全: <location> 与时间戳分段在产物里存在 (现状: 整集 31 镜全缺)
 *   AC6 零扣费 / 不改拆解切镜 / 不改生图链路与模型参数 / 不改角色道具绑定 / 不改 DB schema
 *   AC7 交付: commit + push + 回执 + 投 QA (回执自检, 不在本脚本内)
 *   AC8 不碰事件密度: 事件密度的等级判定与标签保持现状
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  buildCameraTimeline,
  renderCameraTimeline,
  splitDescriptionIntoSegments,
  validateCameraTimeline,
  scanForbiddenPhrasing,
  requiresPropNonContact,
  resolveMovementFamily,
  detectMovementWords,
} from '../../backend/src/utils/video-camera-timeline.ts'
import { resolveMovementEn, H3_SHOT_TYPE_MAP } from '../../backend/src/utils/h3-camera-params.ts'
import {
  resolveShotDurationSec,
  evaluateDurationDeviation,
} from '../../backend/src/services/shot-duration-rules.ts'
import { roundUpToSegment } from '../../backend/src/constants/shot-type-baseline.ts'
import { SPEC_MIN_DURATION } from '../../backend/src/services/storyboard-split-spec.ts'
import { getBaselineFor, getMoveScale, getDensityScale } from '../../backend/src/constants/shot-type-baseline.ts'
import { settleSpecDurations } from '../../backend/src/services/storyboard-split-spec.ts'

let pass = 0
let fail = 0
let skip = 0
function check(name: string, cond: boolean, extra?: unknown) {
  //   ★ 失败/成功前缀用 ✓/✗ (与断言台其它脚本一致) ⇒ runner 的 parseCounts fallback 与
  //     foldFailures 都能正确识别 (此前用 +/x ⇒ CI 日志里看不到失败用例名, 只看到一个计数)。
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }
function note(name: string) { skip++; console.log(`  - ${name} (SKIP)`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString().trim() } catch { return '' }
}

const FIXTURE = 'scripts/assert/fixtures/ep41-video-camera-timeline-008.json'
const TIMELINE_SRC = 'backend/src/utils/video-camera-timeline.ts'
const PARAMS_SRC = 'backend/src/utils/h3-camera-params.ts'
const BASELINE_SRC = 'backend/src/constants/shot-type-baseline.ts'
const RULES_SRC = 'backend/src/services/shot-duration-rules.ts'
const SPEC_SRC = 'backend/src/services/storyboard-split-spec.ts'
const H3_SRC = 'backend/src/prompt-templates/minimax-h3.ts'
const PLANNER_SRC = 'backend/src/services/storyboard-planner-service.ts'

const fx = JSON.parse(readSrc(FIXTURE))
const shots = fx.shots.map((s: any) => ({
  shotNumber: Number(s.n),
  shotType: String(s.shot_type || ''),
  movement: String(s.movement || ''),
  angle: String(s.angle || ''),
  location: String(s.location || ''),
  time: String(s.time || ''),
  duration: Number(s.duration || 0),
  description: String(s.description || ''),
  action: String(s.action || ''),
  plotState: String(s.plot_state || ''),
}))
const shotByNo = new Map(shots.map((s) => [s.shotNumber, s]))

/**
 * ★ msg-20261213-008 (PM 拍板②): 动态算五因子【区间】—— 不写死任何秒数。
 *   下沿 = baseline.min × 密度 × 运镜速度, 上沿 = baseline.max × 密度 × 运镜速度
 *   (PM 单里『镜13 全景+固定+low 约 8.4-10.8s』就是这个区间的描述 —— 区间, 不是单点值)
 */
function fiveFactorBand(shotType: string, movement: string, densityScale: number) {
  const b = getBaselineFor(shotType)
  const m = getMoveScale(movement)
  return { lower: b.min * densityScale * m, upper: b.max * densityScale * m, baseline: b }
}


// ══════════════════════════════════════════════════════════════════════
group('AC1 分段式运镜 (时间轴分段 + 每段运镜状态 + 运镜终点)')

{
  const s5 = shotByNo.get(2)!
  const tl = buildCameraTimeline({
    durationSec: s5.duration, movement: s5.movement, angle: s5.angle,
    shotType: s5.shotType, location: s5.location, time: s5.time,
  })
  check('镜2 (9s) 切成 3 段 (每段 3 秒)', tl.segments.length === 3, tl.segments.length)
  check('分段标签是闭合形式 <n>起-止秒s</n>',
    tl.segments.map((s) => s.tag).join(',') === '<n>0-3s</n>,<n>3-6s</n>,<n>6-9s</n>',
    tl.segments.map((s) => s.tag))
  check('每段都带该段运镜状态 (来自 movement 字段)',
    tl.segments.every((s) => s.movementEn === 'slow dolly in'), tl.segments.map((s) => s.movementEn))
  check('运镜以 movement 字段为准 (缓慢推镜 ⇒ slow dolly in, 不是 static)',
    resolveMovementEn('缓慢推镜') === 'slow dolly in', resolveMovementEn('缓慢推镜'))
  const contents = splitDescriptionIntoSegments(s5.description, tl.segments.length)
  check('描述按句切分后逐段挂上去 (每段有画面内容)', contents.length === 3 && contents.every((c) => c.trim().length > 0), contents)
  const rendered = renderCameraTimeline({
    durationSec: s5.duration, movement: s5.movement, angle: s5.angle,
    shotType: s5.shotType, location: s5.location, time: s5.time, segmentContents: contents,
  })
  check('渲染出的块每段都带时间戳标签', (rendered.match(/<n>\d+-\d+s<\/n>/g) || []).length === 3, rendered.slice(0, 120))
  check('末段交代运镜终点', /decelerates|settles|holds|comes to rest/i.test(rendered), rendered.slice(-120))
  check('每段都重复了五维里的运镜 (该段运镜状态)',
    (rendered.match(/slow dolly in/g) || []).length >= 3, (rendered.match(/slow dolly in/g) || []).length)
}
{
  // 整集: 每镜都能生成时间轴 (不依赖人眼)
  const missing = shots.filter((s) => buildCameraTimeline({
    durationSec: s.duration, movement: s.movement, angle: s.angle, shotType: s.shotType, location: s.location,
  }).segments.length === 0)
  check('ep41 全部 32 镜都能生成时间轴分段', missing.length === 0, missing.map((s) => s.shotNumber))
}

// ══════════════════════════════════════════════════════════════════════
group('AC2 运镜与 movement 字段一致 (可机械判定)')

{
  // 实测现场: 镜18 movement=推 却写 'The camera looks upward' ⇒ 判不合规
  const bad = "<n>0-3s</n><location>x</location>, MS 50mm, eye-level, slow dolly in, standard f/4. The camera looks upward at the eaves."
  const r = validateCameraTimeline({ prompt: bad, movement: '推' })
  check('镜18 同类 (movement=推 却写 looks upward) 被判不合规', !r.ok, r.issues)
  check('不合规原因写明是 movement-mismatch', r.issues.some((i) => i.kind === 'movement-mismatch'), r.issues)
  const good = "<n>0-3s</n><location>x</location>, MS 50mm, eye-level, slow dolly in, standard f/4. The camera slowly pushes in."
  check('一致时判合规', validateCameraTimeline({ prompt: good, movement: '推' }).ok)
  // 镜29 movement=跟 ⇒ tracking 族 (既有映射表漏了『跟』)
  check('镜29 movement=跟 ⇒ tracking 族 (不是 static)', resolveMovementFamily('跟') === 'tracking', resolveMovementFamily('跟'))
  check('镜29 的 tracking 文本被认可', validateCameraTimeline({
    prompt: "<n>0-3s</n><location>x</location>, MS 50mm, eye-level, tracks, standard f/4. The camera tracks his movement.",
    movement: '跟',
  }).ok)
  check('跟的英文映射不再退化成 static', resolveMovementEn('跟') === 'tracks', resolveMovementEn('跟'))
  check('带速度前缀的写法能归族 (缓慢推镜 ⇒ push)', resolveMovementFamily('缓慢推镜') === 'push')
  check('景深的 standard f/4 不被误判成 static 运镜', !detectMovementWords('standard f/4').some((w) => w.family === 'static'),
    detectMovementWords('standard f/4'))
}

// ══════════════════════════════════════════════════════════════════════
group('AC3 措辞禁令 + 静物镜道具不接触')

{
  const occ = scanForbiddenPhrasing('王生离开墙根后跟上去，跟在那女子身后。')
  check('遮挡关系放大措辞被抓住', occ.some((v) => v.kind === 'occlusion-amplify'), occ)
  const occ2 = scanForbiddenPhrasing('He leaves the wall corner and follows her down the lane.')
  check('英文遮挡放大措辞也被抓住', occ2.some((v) => v.kind === 'occlusion-amplify'), occ2)
  const forced = scanForbiddenPhrasing('The rustle of the robe continues throughout the shot.')
  check('强制持续动作的音效措辞被抓住', forced.some((v) => v.kind === 'forced-continuous'), forced)
  check('正常文本不误报', scanForbiddenPhrasing('He walks into the lane and stops.').length === 0,
    scanForbiddenPhrasing('He walks into the lane and stops.'))
  // 静物镜: 画面里没有人 ⇒ 须写明道具不与主体接触
  check('静物镜判定成立 (无角色 + 有道具描述)',
    requiresPropNonContact({ characterIds: [], prompt: '桌上那张旧皮面摊开着，边缘微微卷起。' }))
  check('有人物的镜不算静物镜',
    !requiresPropNonContact({ characterIds: [94], prompt: '画皮女走近桌上的旧皮面。' }))
}

// ══════════════════════════════════════════════════════════════════════
group('AC4 时长口径统一 (两条路径同一把尺子)')

{
  // ① 景别 baseline 取值域 (★ 修前: 生产值『全景』查不到表 ⇒ 长期走 MS fallback)
  check('getBaselineFor(全景) = WS_全景 的 7-9 (修前是 4-5 fallback)',
    getBaselineFor('全景').min === 7 && getBaselineFor('全景').max === 9, getBaselineFor('全景'))
  check('getBaselineFor(特写) = CU_特写 的 3-4', getBaselineFor('特写').min === 3, getBaselineFor('特写'))
  check('getBaselineFor(远景) = WS_远景 的 8-10', getBaselineFor('远景').min === 8, getBaselineFor('远景'))
  check('表外景别仍走 fallback (归不到就不猜)', getBaselineFor('鸟瞰').min === 4, getBaselineFor('鸟瞰'))
  // ② 运镜速度取值域 (★ 修前: 『缓慢推镜』查不到 ⇒ 落 fallback 1.0)
  check('getMoveScale(缓慢推镜) = 1.3 (修前是 1.0)', getMoveScale('缓慢推镜') === 1.3, getMoveScale('缓慢推镜'))
  check('getMoveScale(快速推进) = 0.7', getMoveScale('快速推进') === 0.7, getMoveScale('快速推进'))
  check('getMoveScale(固定) = 1.0', getMoveScale('固定') === 1.0)
  // ③ 五因子统一入口
  const s13 = shotByNo.get(13)!
  const d13 = resolveShotDurationSec({
    shot_type: s13.shotType, movement: s13.movement, dialogue: '', intent_function: '铺垫',
  })
  //   ★ 口径说明 (QA 反馈① 后的自我修正 —— 原断言把 8s 与『PM 单预期 8.4-10.8』并列, 自相矛盾):
  //     · 五因子模型的实现口径 (既有 computeShotDuration): baseline【区间下界】× 密度 × 运镜速度
  //       ⇒ 镜13 = WS_全景.min(7) × low(1.2) × 固定(1.0) = 8.4 ⇒ Math.round ⇒ 8s
  //     · PM 单给的『8.4-10.8』是把 baseline【区间】(7-9) 整段乘了密度的区间描述, 不是单点值;
  //       实现只取区间下界 ⇒ 8.4, 取整后 8s ⇒ 与 PM 区间下界差 0.4s (纯取整差, 不是模型差)。
  //     · ★ 断言按【模型口径】写 (自洽), 不硬写一个与区间不自洽的数。
  //     ★ 『要不要改成 ceil / 用区间中值』属【全站时长口径】变更 ⇒ 已列入回执, 待 PM 拍板 (本单不改)。
  //   ★ msg-20261213-008 (PM 拍板②: 『改断言口径, 不改实现』):
  //     PM 单 AC4 原文是『偏差 >30% 时以代码值为准』⇒ 8s vs 区间下沿 8.4s 的偏差 4.8% ⇒ 合规。
  //     ⇒ 断言改成【动态算五因子区间 + 容差判】, 不把任何具体秒数硬钉死:
  //       区间 = [baseline.min × 密度 × 运镜, baseline.max × 密度 × 运镜]
  //       通过条件 = 代码值落在 [下沿 × 0.7, 上沿 × 1.3] 内 (容差口径与 AC4 的 30% 偏差门一致)
  const band13 = fiveFactorBand(s13.shotType, s13.movement, d13.densityScale)
  const eightFloor13 = getBaselineFor(s13.shotType).min * d13.densityScale * getMoveScale(s13.movement)
  check('镜13 (全景/固定/low) 五因子落在动态算出的区间 + 容差内 (不硬钉具体秒数)',
    d13.seconds >= band13.lower * 0.7 && d13.seconds <= band13.upper * 1.3,
    { seconds: d13.seconds, band13, tolerance: [band13.lower * 0.7, band13.upper * 1.3] })
  check('镜13 的 baseline 取的是 WS_全景 的区间下界 7 (不是 MS fallback 的 4)',
    getBaselineFor('全景').min === 7, getBaselineFor('全景'))
  const s2 = shotByNo.get(2)!
  const d2 = resolveShotDurationSec({
    shot_type: s2.shotType, movement: s2.movement, dialogue: '', intent_function: '铺垫',
  })
  const band2 = fiveFactorBand(s2.shotType, s2.movement, d2.densityScale)
  check('镜2 (特写/缓慢推镜/low) 五因子落在动态算出的区间 + 容差内 (不硬钉具体秒数)',
    d2.seconds >= band2.lower * 0.7 && d2.seconds <= band2.upper * 1.3,
    { seconds: d2.seconds, band2, tolerance: [band2.lower * 0.7, band2.upper * 1.3] })
  check('两条路径密度同源 (densitySource 来自 intent_function 的 durationCoefficient)',
    d13.densitySource === '铺垫.durationCoefficient' && d13.densityScale === getDensityScale('low'),
    [d13.densitySource, d13.densityScale])
  check('密度取值只有一处 (DENSITY_SCALE 与 intent_template 同步, 不各写一份)',
    getDensityScale('low') === 1.2 && getDensityScale('high') === 0.6)
  // ④ spec §5 单镜下限抬到五因子值 (修 ep41 镜13 = 2s 这类集体偏短)
  const specShot = {
    index: 0, shotNumber: 13, dialogue: '', chars: 0, duration: 2,
    isTransition: false, isEmotionalTurn: false, durationFloor: 8,
  }
  const settled = settleSpecDurations([specShot], 20, { lastShotIsCliffhanger: false })
  //   ★ msg-20261213-010 (AC3): 断言按【同一公式动态算】(含 ceil 到 3s), 不再硬钉任何秒数 ——
  //     结算口径 (spec §5) 本身不变 (仍取 max(台词floor, 五因子floor)),
  //     『向上取整到 3 秒』发生在【落库前的最后一步】⇒ 最终值 = roundUpToSegment(结算值)。
  check('spec §5 结算后、落库前的最终时长 = 向上取整到 3s 的倍数 (动态算, 不硬钉秒数)',
    roundUpToSegment(settled.shots[0].duration) % 3 === 0
    && roundUpToSegment(settled.shots[0].duration) === roundUpToSegment(Math.max(SPEC_MIN_DURATION, eightFloor13)),
    { settled: settled.shots[0].duration, final: roundUpToSegment(settled.shots[0].duration), eightFloor13 })
  const noFloor = settleSpecDurations(
    [{ index: 0, shotNumber: 1, dialogue: '', chars: 0, duration: 2, isTransition: false, isEmotionalTurn: false }],
    20, { lastShotIsCliffhanger: false })
  check('没传 durationFloor ⇒ 最终时长 = 平台下限向上取整到 3s (动态算, 不硬钉秒数)',
    roundUpToSegment(noFloor.shots[0].duration) === roundUpToSegment(SPEC_MIN_DURATION)
    && roundUpToSegment(noFloor.shots[0].duration) % 3 === 0,
    { settled: noFloor.shots[0].duration, final: roundUpToSegment(noFloor.shots[0].duration) })
  // ⑤ 偏差 >30% ⇒ 以代码值为准 + 可查告警
  const dev = evaluateDurationDeviation({ modelSeconds: 9, codeSeconds: 5 })
  check('模型值 9s vs 代码值 5s ⇒ 偏差 >30% 判要覆盖', dev.shouldOverride && dev.deviationRatio > 0.3, dev)
  const smallDev = evaluateDurationDeviation({ modelSeconds: 5.5, codeSeconds: 5 })
  check('偏差 <30% 不覆盖', !smallDev.shouldOverride, smallDev)
  check('统一入口 clamp ≤15s', resolveShotDurationSec({
    shot_type: '远景', movement: '缓慢', dialogue: '一'.repeat(200), intent_function: '高潮',
  }).seconds <= 15)
}

// ══════════════════════════════════════════════════════════════════════
group('AC5 标记齐全 (<location> + 时间戳分段)')

{
  const tl = buildCameraTimeline({
    durationSec: 6, movement: '推', angle: '平视', shotType: '中景', location: '深蓝灰砖巷道',
  })
  check('时间轴带 <location>地点</location>', tl.locationMarker === '<location>深蓝灰砖巷道</location>', tl.locationMarker)
  const rendered = renderCameraTimeline({
    durationSec: 6, movement: '推', angle: '平视', shotType: '中景', location: '深蓝灰砖巷道',
  })
  check('渲染块含 <location> 与闭合时间戳标签',
    rendered.includes('<location>') && /<n>0-3s<\/n>/.test(rendered), rendered.slice(0, 120))
  check('五维齐全 (景别/焦距/运镜/景深/视角)',
    /MS 50mm/.test(rendered) && /eye-level/.test(rendered) && /slow dolly in/.test(rendered) && /standard f\/4/.test(rendered),
    tl.cameraLine)
  check('景别映射表覆盖生产值 (中景 ⇒ MS)', H3_SHOT_TYPE_MAP['中景'] === 'MS', H3_SHOT_TYPE_MAP['中景'])
}

// ══════════════════════════════════════════════════════════════════════
group('AC6 零扣费 / 不改 step1 / 不改生图链路 / 不改绑定 / 不改 schema')

{
  const src = readSrc(TIMELINE_SRC)
  //   ★ 该模块只 import【自己项目内的纯数据模块】(h3-camera-params) —— 仍可离线跑 (零外部依赖 / 零 DB / 零网络)
  const imports = src.match(/^import\s+.*from\s+['\"]([^'\"]+)['\"]/gm) || []
  check('时间轴模块只依赖项目内纯模块 (无外部依赖 ⇒ 可离线跑)',
    imports.every((l) => /from\s+['\"]\.\//.test(l)), imports)
  check('时间轴模块不碰 DB / 不发请求', !/\bdb\.|sqlite|Database\(|fetch\(|axios|http\.request/i.test(src))
  check('时间轴模块不触发生图 / 生视频 / 配音', !/generateImage|createTTS|ttsSynthesis|generateVideo/i.test(src))
  const rules = readSrc(RULES_SRC)
  check('统一时长入口是纯函数 (不查 DB)', !/\bdb\./.test(rules.slice(rules.indexOf('resolveShotDurationSec'), rules.indexOf('resolveShotDurationSec') + 2000)))
  // 固定基线 diff 核对 (不用"未提交改动")
  //   ★ 2026-12-14: 区间【右端锚到 008 自己的交付 tip (6f344488)】, 不用 HEAD ——
  //     否则【之后的独立单】只要改了生图链路 (msg-20261213-009 改了 useImageGeneration.ts)
  //     就会被这条『008 未改生图链路』的守卫误判成红; 008 自己那段区间里根本没碰生图链路。
  //     仓库里其它同类守卫都是 base..本单 commit 的写法 (见 assert-age-anchor-skin-texture-028.ts)。
  const BASE = '7394d144'
  const BASE_END = '6f344488'   // 008 交付 tip (impl 58f6113d + 断言返工 9efed6a5 / 6f344488)
  const files = gitOut(`git diff --name-only ${BASE} ${BASE_END}`).split('\n').map((s) => s.trim()).filter(Boolean)
  check('基线 commit 可解析', files.length > 0)
  check('零 DB schema 变更 (未改 backend/src/db/**)', !files.some((f) => f.startsWith('backend/src/db/')))
  //   ★ step1 切镜 = storyboard-split-spec.ts 的【切镜规则】段; 本单只在同一文件里加了 durationFloor 字段
  //     (结算下限), 没动切镜规则 ⇒ 用源码核对: 切镜相关函数名仍在且没被本单删改。
  const specSrc = readSrc(SPEC_SRC)
  check('未改 step1 切镜逻辑 (切镜规则函数仍在: planSpecShotDeletions / planSpecFillerShots / planSpecTransitions)',
    /planSpecShotDeletions/.test(specSrc) && /planSpecFillerShots/.test(specSrc) && /planSpecTransitions/.test(specSrc))
  check('未改生图链路 (未改 image-generation / useImageGeneration / images 路由)',
    !files.some((f) => f.includes('image-generation') || f.includes('useImageGeneration') || f.includes('routes/images')))
  check('未改扣费 / 批量生成入口', !files.some((f) => /backend\/src\/routes\/(videos|batch)/.test(f)))
  check('未改角色档案 (未改 routes/characters)', !files.some((f) => f.includes('routes/characters')))
}

// ══════════════════════════════════════════════════════════════════════
group('AC8 不碰事件密度')

{
  const pv = readSrc('backend/src/services/prompt-validation.ts')
  check('事件密度判定未改 (阈值 1-2 low / 3-4 medium / 5+ high)',
    /1-2 events\s+→\s+low/.test(pv) && /3-4 events\s+→\s+medium/.test(pv) && /5\+\s+events\s+→\s+high/.test(pv))
  const rules = readSrc(RULES_SRC)
  check('五因子里的密度口径没被改 (DENSITY_SCALE 仍是 low 1.2 / high 0.6)',
    /low:\s*1\.2/.test(readSrc(BASELINE_SRC)) && /high:\s*0\.6/.test(readSrc(BASELINE_SRC)))
  check('事件密度函数没被本单引用 (本单不接入 event_list)', !rules.includes('validateEventDensity'))
}

// ══════════════════════════════════════════════════════════════════════
group('接线核对 (planner / H3 模板真的用了新口径)')

{
  const h3 = readSrc(H3_SRC)
  const planner = readSrc(PLANNER_SRC)
  check('H3 模板 assemble 里注入了时间轴', h3.includes('buildCameraTimeline') && h3.includes('detailedDescriptionWithTimeline'))
  check('H3 模板里时间轴写进 detailed_description 段', /`detailed_description:\\n\$\{detailedDescriptionWithTimeline\}`/.test(h3))
  check('planner 落库前跑了机械校验', planner.includes('validateShotCameraTimeline'))
  check('planner 用了统一时长入口', planner.includes('resolveShotDurationSec'))
  check('planner 记了模型自报 duration (偏差判定用)', planner.includes('__specModelDuration'))
  check('偏差告警留痕可查', planner.includes("'duration-model-deviation'"))
  check('agent 路径也走统一时长入口 (两条路径同源)',
    readSrc('backend/src/agents/tools/storyboard-tools.ts').includes('resolveShotDurationSec'))
  check('五维映射表只有一份 (agent 路径不再自带副本)',
    readSrc('backend/src/agents/tools/storyboard-tools.ts').includes("from '../../utils/h3-camera-params.js'"))
}

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${'='.repeat(60)}`)
// ★ 汇总行格式与断言台其它脚本一致 (runner 的 parseCounts 能解析 ⇒ 计入 CI 的 cases 总数)
console.log(`结果: ${pass} 通过 / ${fail} 失败 / ${skip} 跳过`)
console.log(`通过 ${pass} / 失败 ${fail} / 跳过 ${skip}`)
if (fail > 0) {
  console.log(`\n❌ 断言未通过 (${fail} 条)`)
  process.exit(1)
}
console.log(`\n✅ 全部通过 (${pass} 条) —— msg-20261213-008 分段式运镜 + 时长五因子统一`)
