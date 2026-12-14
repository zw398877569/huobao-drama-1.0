/**
 * ★ msg-20261214-004 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-video-prompt-location-and-wording-20260714-004.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图·生视频。零扣费。
 *
 * 覆盖:
 *   A AC1 <location> 标记齐全（地点取本镜 location，空则兜底本镜所在场景的 location）
 *   B AC2 措辞禁令收窄（音效段的 continue throughout the shot 豁免；人物动作描述段仍判红）
 *   C AC3 不放宽其它已生效的约束（遮挡放大措辞仍全文判；009 的『固定不动』口径未被改动）
 *   D AC5 边界（未碰时长模型与取整口径 / 静镜判据 / 生图链路 / DB schema）
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  resolveShotLocation,
  extractNonSoundSections,
  scanForbiddenPhrasing,
  buildCameraTimeline,
} from '../../backend/src/utils/video-camera-timeline.ts'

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
    if (existsSync(resolve(dir, 'frontend/app/pages/drama'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}
const ROOT = findRepoRoot()
function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf-8')
}

// ─────────────────────────────────────────────────────────────────────────────
group('A AC1 <location> 标记齐全（地点兜底）')

check('本镜 location 优先', resolveShotLocation('城南 · 旧屋', '别处') === '城南 · 旧屋', resolveShotLocation('城南 · 旧屋', '别处'))
check('本镜 location 为空 ⇒ 兜底本镜所在场景的 location',
  resolveShotLocation('', '城南 · 旧屋') === '城南 · 旧屋', resolveShotLocation('', '城南 · 旧屋'))
check('本镜 location 只有空白 ⇒ 同样兜底场景',
  resolveShotLocation('   ', '城南 · 旧屋') === '城南 · 旧屋', resolveShotLocation('   ', '城南 · 旧屋'))
check('两处都没有 ⇒ 空（不硬编一个地点）',
  resolveShotLocation('', '') === '' && resolveShotLocation(null, null) === '')

const tl = buildCameraTimeline({ durationSec: 9, movement: '缓慢推镜', angle: '平视', shotType: '特写', location: '城南 · 旧屋', time: '夜' })
check('有地点 ⇒ 时间轴首段带 <location>标记', tl.locationMarker === '<location>城南 · 旧屋</location>', tl.locationMarker)
check('时间轴分段与 <location> 共存（AC1: 与 <n>0-3s</n> 并存）',
  tl.segments[0].tag === '<n>0-3s</n>' && tl.locationMarker !== null, { tag: tl.segments[0].tag, marker: tl.locationMarker })
const tlNoLoc = buildCameraTimeline({ durationSec: 9, movement: '缓慢推镜', angle: '平视', shotType: '特写', location: '', time: '夜' })
check('没地点 ⇒ 不产 <location>标记（不谎称地点）', tlNoLoc.locationMarker === null, tlNoLoc.locationMarker)

const planner = read('backend/src/services/storyboard-planner-service.ts')
check('planner 路径用 resolveShotLocation 兜底（assemble + 落库列同源）',
  planner.includes('resolveShotLocation(det.location, sceneLocation)')
  && planner.includes('shot: effectiveLocation === String(det.location')
  && planner.includes('location: effectiveLocation,'))
check('agent 落库路径本来就有场景地点兜底（同一口径）',
  read('backend/src/agents/tools/storyboard-tools.ts').includes('location: scene.location'))

// ─────────────────────────────────────────────────────────────────────────────
group('B AC2 措辞禁令收窄（音效段豁免 / 动作段仍判红）')

// ★ ep42 镜4 的真实音效段（生产库只读原文）
const EP42_SHOT4_SOUNDSCAPE = `overall_soundscape:
An off-screen watchman's wooden clappers and distant hollow street ambience continue throughout the shot, with occasional light footfalls on wet stone.`
const soundScan = scanForbiddenPhrasing(EP42_SHOT4_SOUNDSCAPE)
check('★ 音效段的 continue throughout the shot【不判红】（AC2 更正口径）',
  !soundScan.some((v) => v.kind === 'forced-continuous'), soundScan)
check('音效段文本被排除在非音效段之外',
  !extractNonSoundSections(EP42_SHOT4_SOUNDSCAPE).includes('continue throughout the shot'),
  extractNonSoundSections(EP42_SHOT4_SOUNDSCAPE))

const actionScan = scanForbiddenPhrasing(`detailed_description:
She lowers her raised hand and follows him down the lane; the rustle of the robe continues throughout the shot.`)
check('★ 人物动作描述段的持续性措辞【仍判红】（禁令只收窄范围, 不放松）',
  actionScan.some((v) => v.kind === 'forced-continuous'), actionScan)

const noHeader = scanForbiddenPhrasing('The rustle of the robe continues throughout the shot.')
check('没有段头（中文 general 的整段式提示词）⇒ 仍判红（判定不放松）',
  noHeader.some((v) => v.kind === 'forced-continuous'), noHeader)

const chineseSound = scanForbiddenPhrasing(`整体音效：远处更夫的梆子声与空巷回音持续贯穿全镜。`)
check('中文音效段（整体音效）同样豁免',
  !chineseSound.some((v) => v.kind === 'forced-continuous'), chineseSound)
const chineseAction = scanForbiddenPhrasing(`画面描述：她压低脚步一路跟着走，动作全程持续出现。`)
check('中文动作段的持续性措辞仍判红',
  chineseAction.some((v) => v.kind === 'forced-continuous'), chineseAction)

// ─────────────────────────────────────────────────────────────────────────────
group('C AC3 不放宽其它已生效的约束')

check('遮挡关系放大的措辞仍判红（中文）',
  scanForbiddenPhrasing('王生离开墙根后跟上去，跟在那女子身后。').some((v) => v.kind === 'occlusion-amplify'))
check('遮挡关系放大的措辞仍判红（英文）',
  scanForbiddenPhrasing('He leaves the wall corner and follows her down the lane.').some((v) => v.kind === 'occlusion-amplify'))
check('遮挡放大措辞是全文判（即便写在音效段也照判）',
  scanForbiddenPhrasing(`overall_soundscape:
A voice leaves the shadow and follows the alley noise throughout the shot.`).some((v) => v.kind === 'occlusion-amplify'))
const policy = read('backend/src/utils/static-shot-policy.ts')
check('009 的『固定不动』口径未被本单改动（固定类才写固定终点 / 判不了不写终点）',
  policy.includes("static: '镜头固定不动, 全程保持同一机位与同一构图'")
  && policy.includes('CAMERA_UNKNOWN_FALLBACK_ZH'))

// ─────────────────────────────────────────────────────────────────────────────
group('D AC5 边界: 未碰时长模型与取整 / 静镜判据 / 生图链路 / schema')

const timeline = read('backend/src/utils/video-camera-timeline.ts')
check('时间轴工具不引入取整/时长结算模块（010 的范围未动）',
  !/roundUpToSegment|shot-duration-rules|storyboard-split-spec|shot-type-baseline/.test(timeline))
check('时间轴工具不碰生图链路与模型参数',
  !/generateImage|model:|steps:|cfg/.test(timeline))
check('DB schema 未被本单触碰（不新增表/列）',
  !read('backend/src/db/schema.ts').includes('resolveShotLocation'))
check('静镜判据模块未被本单改动（009 的范围）',
  !policy.includes('msg-20261214-004'))

console.log(`\n断言组 (msg-20261214-004 视频提示词收尾): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
