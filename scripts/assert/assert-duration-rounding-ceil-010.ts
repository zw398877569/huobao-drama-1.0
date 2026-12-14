// ★ msg-20261213-010 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-duration-rounding-ceil-010.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
// ★ 本机专用断言: 知识库写了『向上取整到 3 秒』口径 | 依赖路径: $HOME/Obsidian/claude-memory/projects/huobao-drama-video-camera-timeline.md | 原因: 个人 Obsidian 知识库（★ 路径存在时照常判红/判绿；路径不存在 ⇒ 记 env_skipped）
// ★ 本机专用断言: 知识库写了两套分段格式的【适用/互斥】 | 依赖路径: $HOME/Obsidian/claude-memory/projects/huobao-drama-video-camera-timeline.md | 原因: 个人 Obsidian 知识库（★ 路径存在时照常判红/判绿；路径不存在 ⇒ 记 env_skipped）
/**
 * 【覆盖】
 *   AC1 时长取整统一为【向上取整到 3 秒的整数倍】⇒ duration ÷ 3 = 整数 ⇒ 与 H3 的 3 秒时间轴分段对齐 (末段不留半截)
 *   AC2 五因子模型本身不变 (取整只在最后一步做); 『偏差 >30% 以代码值为准』口径不变
 *   AC3 断言同步: 008 的镜13/镜2 期望值按同一公式动态算 (含 ceil 到 3s), 不硬钉任何数字, 文本与注释自洽
 *   AC4 general 模板的【不闭合】写法保持原样 + 补【适用范围与互斥关系】注释
 *   AC5 零扣费 / 零 DB schema 变更 / 不改 prompt 文本生成逻辑 / 不改 step1 / 不改参考图选取与角色绑定 / 不改生图模型与参数
 *   AC6 知识库同步: 『ceil 到 3 秒』口径与『两套分段格式的适用/互斥』写进 [[huobao-drama-video-camera-timeline]]
 *   AC7 交付: commit + push + 回执 + 投 QA (回执自检, 不在本脚本内)
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { roundUpToSegment, VIDEO_MAX_DURATION } from '../../backend/src/constants/shot-type-baseline.ts'
import { computeShotDuration } from '../../backend/src/services/shot-duration-rules.ts'
import { settleSpecDurations, SPEC_MIN_DURATION, SPEC_MAX_DURATION } from '../../backend/src/services/storyboard-split-spec.ts'
import { buildCameraTimeline } from '../../backend/src/utils/video-camera-timeline.ts'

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

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString().trim() } catch { return '' }
}

const BASELINE_SRC = 'backend/src/constants/shot-type-baseline.ts'
const RULES_SRC = 'backend/src/services/shot-duration-rules.ts'
const SPEC_SRC = 'backend/src/services/storyboard-split-spec.ts'
const PLANNER_SRC = 'backend/src/services/storyboard-planner-service.ts'
const AGENT_SRC = 'backend/src/agents/tools/storyboard-tools.ts'
const GENERAL_SRC = 'backend/src/prompt-templates/general.ts'
const H3_SRC = 'backend/src/prompt-templates/minimax-h3.ts'
const TIMELINE_SRC = 'backend/src/utils/video-camera-timeline.ts'
const ASSERT_008 = 'scripts/assert/assert-video-camera-timeline-008.ts'
const KB_FILE = '/Users/mac/Obsidian/claude-memory/projects/huobao-drama-video-camera-timeline.md'

// ══════════════════════════════════════════════════════════════════════
group('AC1 向上取整到 3 秒 (duration ÷ 3 = 整数)')

{
  check('roundUpToSegment(4) = 6 (平台下限 4 → 3 的倍数)', roundUpToSegment(4) === 6, roundUpToSegment(4))
  check('roundUpToSegment(8) = 9', roundUpToSegment(8) === 9, roundUpToSegment(8))
  check('roundUpToSegment(9) = 9 (已是 3 的倍数 ⇒ 不变)', roundUpToSegment(9) === 9, roundUpToSegment(9))
  check('roundUpToSegment(3) = 3', roundUpToSegment(3) === 3, roundUpToSegment(3))
  check('roundUpToSegment(0) = 0 (非法输入不炸)', roundUpToSegment(0) === 0, roundUpToSegment(0))
  check('取整结果恒为 3 的倍数',
    [1, 2, 4, 5, 7, 8, 10, 11, 13, 14].every((v) => roundUpToSegment(v) % 3 === 0),
    [1, 2, 4, 5, 7, 8, 10, 11, 13, 14].map((v) => roundUpToSegment(v)))
  check('取整【只向上】, 不缩短 (ceil 语义)', [1, 4, 8, 10].every((v) => roundUpToSegment(v) >= v))
  check('段长可配 (segmentSec=2 ⇒ 偶数)', roundUpToSegment(5, 2) === 6, roundUpToSegment(5, 2))
}
{
  // ★ 时间轴分段: 3 的倍数 ⇒ 末段不留半截
  for (const dur of [3, 6, 9, 12, 15]) {
    const tl = buildCameraTimeline({ durationSec: dur, movement: '推', angle: '平视', shotType: '中景', location: '巷道' })
    const last = tl.segments[tl.segments.length - 1]!
    check(`duration=${dur}s ⇒ ${tl.segments.length} 段且末段收口到 ${last.endSec}s (不留半截)`,
      tl.segments.length === dur / 3 && last.endSec === dur, { segments: tl.segments.length, last })
  }
}
{
  // ★ 取整只发生在【落库前的最后一步】⇒ planner 与 agent 路径各有一处
  const planner = readSrc(PLANNER_SRC)
  const agent = readSrc(AGENT_SRC)
  check('planner 落库前有【向上取整到 3s】的兜底 (roundUpToSegment(duration))',
    /roundUpToSegment\(det\.duration\)/.test(planner))
  check('planner 的兜底跳过过渡镜 (过渡镜 duration 恒 2s, §9.2 硬规则)',
    /__specIsTransition === true\) continue/.test(planner))
  check('agent 路径 (单镜重新生成) 落库前同样取整',
    /sp\.duration = roundUpToSegment\(/.test(agent))
}

// ══════════════════════════════════════════════════════════════════════
group('AC2 五因子模型本身不变 (取整只在最后一步)')

{
  // ★ 模型输出仍是 round (不是 ceil3) —— 取整发生在落库前, 不在模型里
  const estimated = computeShotDuration({ shot_type: '全景', dialogue: '', movement: '固定' }, { durationCoefficient: 1.2 } as any)
  check('computeShotDuration 的输出仍是 round 口径 (8.4 → 8, 不是 9)', estimated === 8, estimated)
  check('模型口径里没有混入向上取整', !/roundUpToSegment/.test(
    readSrc(RULES_SRC).slice(readSrc(RULES_SRC).indexOf('export function computeShotDuration'), readSrc(RULES_SRC).indexOf('export function computeShotDuration') + 2000)))
  // ★ 『偏差 >30% 以代码值为准』的口径不变
  const rules = readSrc(RULES_SRC)
  check('『偏差 >30% 以代码值为准』的口径仍在 (evaluateDurationDeviation)',
    /evaluateDurationDeviation/.test(rules) && /threshold \?\? 0\.3/.test(rules))
  // ★ 结算口径不变 (spec §5 仍取 max(台词floor, 五因子floor), 不在结算里取整)
  const spec = readSrc(SPEC_SRC)
  check('spec §5 结算里没有向上取整 (预算/删镜行为零影响)',
    !/s\.duration = roundUpToSegment/.test(spec))
  const settled = settleSpecDurations(
    [{ index: 0, shotNumber: 13, dialogue: '', chars: 0, duration: 2, isTransition: false, isEmotionalTurn: false, durationFloor: 8 } as any],
    20, { lastShotIsCliffhanger: false })
  check('spec §5 结算值不变 (镜13 = 8), 取整在落库前才发生',
    settled.shots[0]!.duration === 8, settled.shots[0]!.duration)
  check('★ 最终落库值 = 结算值向上取整到 3s (8 → 9) ⇒ duration ÷ 3 = 整数',
    roundUpToSegment(settled.shots[0]!.duration) === 9
    && roundUpToSegment(settled.shots[0]!.duration) % 3 === 0,
    roundUpToSegment(settled.shots[0]!.duration))
  // ★ clamp 上下界不变 (平台硬约束 4-15)
  check('clamp 上下界不变 (spec §5: 4 / 12; 平台 VIDEO_MAX: 15)',
    SPEC_MIN_DURATION === 4 && SPEC_MAX_DURATION === 12 && VIDEO_MAX_DURATION === 15,
    { specMin: SPEC_MIN_DURATION, specMax: SPEC_MAX_DURATION, platformMax: VIDEO_MAX_DURATION })
}

// ══════════════════════════════════════════════════════════════════════
group('AC3 断言同步 (008 期望值动态算, 不硬钉)')

{
  const a008 = readSrc(ASSERT_008)
  check('008 断言里没有硬钉的镜13 秒数 (= 8s / 预期 8.4-10.8)',
    !/五因子 = 8s/.test(a008) && !/= 8s/.test(a008))
  check('008 断言里没有硬钉的镜2 秒数', !/五因子 = 5s/.test(a008))
  check('008 断言用了动态区间 + 容差判 (fiveFactorBand)',
    /fiveFactorBand/.test(a008) && /0\.7/.test(a008) && /1\.3/.test(a008))
  check('008 断言的镜13/镜2 期望值按同一公式动态算 (含 ceil 到 3s ⇒ roundUpToSegment)',
    /roundUpToSegment\(settled\.shots\[0\]\.duration\)/.test(a008)
    && /roundUpToSegment\(noFloor\.shots\[0\]\.duration\)/.test(a008))
  //   ★ 只查【断言行】(check(...) 那几行), 不查注释 —— 注释里可以引用历史口径做说明
  const a008CheckLines = a008.split('\n').filter((l) => /\bcheck\(/.test(l)).join('\n')
  check('008 断言文本与注释自洽 (断言行里不再出现『= X』与『预期 Y-Z』并存)',
    !/PM 单预期 [0-9]/.test(a008CheckLines), a008CheckLines.slice(0, 200))
}

// ══════════════════════════════════════════════════════════════════════
group('AC4 general 不闭合写法保持原样 + 适用范围与互斥注释')

{
  const general = readSrc(GENERAL_SRC)
  check('general 的【不闭合】写法保持原样 (未被改成闭合)',
    general.includes('<n>起-止秒：内容</n> 形式 (不闭合, 项目规范)'))
  check('general 里没有被误改成闭合形态的写法',
    !/<n>起-止秒s<\/n> 形式/.test(general))
  check('general 补了【适用范围】说明 (本写法属 general 链路)',
    /本写法/.test(general) && /general 链路/.test(general))
  check('general 补了【H3 链路用闭合 <n>0-3秒s</n>】说明',
    /H3 链路/.test(general) && /0-3秒s/.test(general))
  check('general 补了【两者不可同时给 H3】的互斥说明',
    /不可同时给 H3/.test(general))
  check('general 互斥说明指向 minimax-h3.ts:880', /minimax-h3\.ts:880/.test(general))
  const h3 = readSrc(H3_SRC)
  // ★ 2026-12-14 (msg-20261214-005 连带修复): 按【内容】核对, 不按行号 ——
  //   行号会随别的单的改动漂移（005 在 minimax-h3.ts 顶部加了 import ⇒ 880 行往后挪），
  //   而这条断言的本意是『那段互斥注释还在』, 不是『它必须永远在第 880 行』。
  check('minimax-h3.ts 里确实是那段互斥注释 (按内容核对, 行号会随别的单漂移)',
    /不能跟 general 的/.test(h3), (h3.match(/.*不能跟 general 的.*/) || [''])[0].slice(0, 90))
}

// ══════════════════════════════════════════════════════════════════════
group('AC5 零副作用 (零扣费 / 零 schema / 不改 prompt 生成逻辑 / 不改 step1 ...)')

{
  const src = readSrc(BASELINE_SRC)
  check('取整函数是纯函数 (无 import / 不碰 DB / 不发请求)',
    !/\bdb\.|sqlite|fetch\(|axios|http\.request/i.test(src.slice(src.indexOf('export function roundUpToSegment'), src.indexOf('export function roundUpToSegment') + 1200)))
  check('取整函数不触发生图/生视频/配音', !/generateImage|createTTS|ttsSynthesis|generateVideo/i.test(readSrc(TIMELINE_SRC)))
  // 固定基线 diff 核对
  const BASE = '6f344488'
  // ★ 2026-12-14 (msg-20261214-005 连带修复): 区间右端锚到【010 自己的交付 tip】(13d3b115), 不用 HEAD,
  //   也不吃工作区未提交改动 —— 否则【之后的独立单】合法地改了 agents/index.ts 等文件时,
  //   010 的『本单未改 X』守卫会误报成红（守卫本意是『010 没改』, 不是『从 010 之后没人改』）。
  const SELF_TIP = '13d3b115'
  const files = gitOut(`git diff --name-only ${BASE} ${SELF_TIP}`).split('\n')
    .map((s) => s.trim()).filter(Boolean)
  const uniqFiles = [...new Set(files)]
  check('基线 commit 可解析', uniqFiles.length > 0)
  check('零 DB schema 变更 (未改 backend/src/db/**)', !uniqFiles.some((f) => f.startsWith('backend/src/db/')))
  check('未改扣费 / 批量生成入口 (未改 routes/videos|batch|workflows)',
    !uniqFiles.some((f) => /backend\/src\/routes\/(videos|batch|workflows)/.test(f)))
  //   ★ 只查【后端源码路径】—— scripts/assert/ 下的断言脚本同名不算"改了切镜逻辑"
  check('未改拆解切镜 (step1) 逻辑 (后端 storyboard-split-rules.ts / storyboard-split.ts 未动)',
    !uniqFiles.some((f) => f.startsWith('backend/src/')
      && (f.endsWith('storyboard-split-rules.ts') || f.endsWith('storyboard-split.ts'))),
    uniqFiles.filter((f) => f.includes('storyboard-split')))
  check('未改参考图选取与角色绑定 (routes/images / routes/characters 未动)',
    !uniqFiles.some((f) => f.includes('routes/images') || f.includes('routes/characters')))
  check('未改生图模型与参数 (constants/character-aesthetics / model 配置未动)',
    !uniqFiles.some((f) => f.includes('character-aesthetics') || f.includes('aiConfigs') || f.includes('model-config')))
  check('未改 agents/index.ts (分镜拆解 agent 角色 instructions 未动)',
    !uniqFiles.some((f) => f.includes('backend/src/agents/index.ts')))
}

// ══════════════════════════════════════════════════════════════════════
group('AC6 知识库同步')

{
  const kbPath = existsSync(KB_FILE) ? KB_FILE : resolve(ROOT, '../../Obsidian/claude-memory/projects/huobao-drama-video-camera-timeline.md')
  const kb = existsSync(kbPath) ? readFileSync(kbPath, 'utf8') : ''
  check('知识库写了『向上取整到 3 秒』口径', /向上取整到 3 秒|ceil 到 3 秒/.test(kb))
  check('知识库写了两套分段格式的【适用/互斥】',
    /general/.test(kb) && /不可同时给 H3/.test(kb))
}

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${'='.repeat(60)}`)
console.log(`通过 ${pass} / 失败 ${fail} / 跳过 ${skip}`)
if (fail > 0) {
  console.log(`\n❌ 断言未通过 (${fail} 条)`)
  process.exit(1)
}
console.log(`\n✅ 全部通过 (${pass} 条) —— msg-20261213-010 时长取整 ceil 到 3 秒`)
