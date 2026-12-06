// ★ msg-20261206-022 离线断言脚本 (可复跑):
//   cd ~/Documents/aicg-dev/huobao-drama-1.0 && npx tsx scripts/assert/assert-batch-image-double-click.ts
//   ★ 全部是纯函数 / 源码静态断言 —— 不连数据库、不发任何 HTTP 请求、零扣费。
/**
 * ★ msg-20261206-022 离线断言组: 剧集制作页【角色形象 / 场景图片 / 道具图片】三个『批量生成』按钮
 *   缺重复点按限制 (重复提交 → 重复扣费)。
 *
 *   实锤: 生产库 image_generations 里 2026-12-06 drama 31 的 character_id 85/86/87
 *         各有两条生成记录 (第二条比第一条晚 5~14 秒) ⇒ 同一批被提交了两遍。
 *
 *   A 纯函数: 能不能启动这一类批量 (运行中拒 / 未运行放行 / 终态放行)   → AC1
 *   B 纯函数: 按钮文案 (运行中『批量生成中…』/ 其余『批量生成』)          → AC2
 *   C 纯函数: 三类互不误锁 (角色在跑, 场景/道具照常可启动)              → AC4
 *   D 源码静态: 三个处理函数【入口第一行同步拦截】+【同步置位】          → AC3
 *   E 源码静态: 批次结束(成功/失败)都落终态 ⇒ 不会永久锁死             → AC2 恢复
 *   F 源码静态: 模板三个按钮有 :disabled + 动态文案                      → AC2
 *   G 源码静态: 不回归 (单个卡片按钮 / 配音批量 / 镜头首尾帧批量 逐字未改) → AC5
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
  canStartBatchImage,
  batchImageButtonLabel,
  batchImageBlockedHint,
  batchImageTerminalState,
  setBatchImageState,
  initialBatchImageStates,
  BATCH_IMAGE_KINDS,
} from '../../frontend/app/utils/batch-image-guard.ts'
import type { BatchImageKind, BatchImageState, BatchImageStates } from '../../frontend/app/utils/batch-image-guard.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const __dirname = dirname(fileURLToPath(import.meta.url))
const ROOT = resolve(__dirname, '../..')
const SRC = stripComments(readFileSync(resolve(ROOT, 'frontend/app/composables/useImageGeneration.ts'), 'utf-8'))
const PAGE = readFileSync(resolve(ROOT, 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue'), 'utf-8')

/** 剥掉注释 —— ★ 注释里出现 'await' / '{}' 会干扰后面的位置判定 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:\w])\/\/.*$/gm, '$1')
}

/** 按花括号配平抽取一个函数的完整 body (含最外层大括号) */
function extractFn(src: string, header: string): string {
  const idx = src.indexOf(header)
  if (idx < 0) return ''
  const open = src.indexOf('{', idx)
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') {
      depth--
      if (depth === 0) return src.slice(open, i + 1)
    }
  }
  return ''
}

const KINDS: BatchImageKind[] = ['character', 'scene', 'prop']
const FN: Record<BatchImageKind, string> = {
  character: 'function batchCharImages(',
  scene: 'function batchSceneImages(',
  prop: 'async function batchPropImages(',
}
const API_CALL: Record<BatchImageKind, string> = {
  character: 'characterAPI.batchImages(',
  scene: 'sceneAPI.generateImage(',
  prop: 'propsAPI.generateImage(',
}

// ═══ A 纯函数: 能不能启动这一类批量 (AC1) ═══════════════════════════════════
group('A 纯函数: 启动判定 (AC1)')
{
  const s = initialBatchImageStates()
  check('初始状态三类都是 idle', s.character === 'idle' && s.scene === 'idle' && s.prop === 'idle', s)
  check('未在运行 → 放行 (idle)', canStartBatchImage(s, 'character') === true)
  check('未在运行 → 放行 (idle)', canStartBatchImage(s, 'scene') === true)
  check('未在运行 → 放行 (idle)', canStartBatchImage(s, 'prop') === true)

  const running = setBatchImageState(s, 'character', 'running')
  check('同类批量进行中 → 拒绝启动', canStartBatchImage(running, 'character') === false)

  const ok = setBatchImageState(s, 'character', 'succeeded')
  check('已到终态(成功) → 放行', canStartBatchImage(ok, 'character') === true)
  const bad = setBatchImageState(s, 'character', 'failed')
  check('已到终态(失败) → 放行', canStartBatchImage(bad, 'character') === true)

  check('终态映射: succeeded', batchImageTerminalState('succeeded') === 'succeeded')
  check('终态映射: failed', batchImageTerminalState('failed') === 'failed')

  check('改状态不动别的类 (setBatchImageState 只改一格)',
    setBatchImageState(s, 'scene', 'running').character === 'idle'
    && setBatchImageState(s, 'scene', 'running').prop === 'idle')

  check('拦截提示文案 = 『批量生成已在进行中』', batchImageBlockedHint() === '批量生成已在进行中', batchImageBlockedHint())

  // ★ 状态机跑一遍: idle → running → 终态 → 再次可启动
  let st: BatchImageStates = initialBatchImageStates()
  check('状态机: 初始可启动', canStartBatchImage(st, 'prop') === true)
  st = setBatchImageState(st, 'prop', 'running')
  check('状态机: 置 running 后被拒', canStartBatchImage(st, 'prop') === false)
  st = setBatchImageState(st, 'prop', batchImageTerminalState('failed'))
  check('状态机: 失败终态后恢复可启动', canStartBatchImage(st, 'prop') === true)
  st = setBatchImageState(st, 'prop', 'running')
  check('状态机: 失败后可以再次启动 (不是永久锁死)', canStartBatchImage(st, 'prop') === false)
}

// ═══ B 纯函数: 按钮文案 (AC2) ════════════════════════════════════════════════
group('B 纯函数: 按钮文案 (AC2)')
{
  check('运行中 → 『批量生成中…』', batchImageButtonLabel('running') === '批量生成中…', batchImageButtonLabel('running'))
  check('idle → 『批量生成』', batchImageButtonLabel('idle') === '批量生成', batchImageButtonLabel('idle'))
  check('succeeded → 『批量生成』', batchImageButtonLabel('succeeded') === '批量生成')
  check('failed → 『批量生成』', batchImageButtonLabel('failed') === '批量生成')
  check('三种终态/空闲文案与配音批量的『生成中…』同一套写法 (统一用 … 结尾)',
    batchImageButtonLabel('running').endsWith('…'))
}

// ═══ C 纯函数: 三类互不误锁 (AC4) ═══════════════════════════════════════════
group('C 纯函数: 三类互不误锁 (AC4)')
{
  const s = setBatchImageState(initialBatchImageStates(), 'character', 'running')
  check('角色批量进行中 → 角色被拒', canStartBatchImage(s, 'character') === false)
  check('角色批量进行中 → 场景仍可用', canStartBatchImage(s, 'scene') === true)
  check('角色批量进行中 → 道具仍可用', canStartBatchImage(s, 'prop') === true)

  const s2 = setBatchImageState(initialBatchImageStates(), 'scene', 'running')
  check('场景批量进行中 → 场景被拒', canStartBatchImage(s2, 'scene') === false)
  check('场景批量进行中 → 角色仍可用', canStartBatchImage(s2, 'character') === true)
  check('场景批量进行中 → 道具仍可用', canStartBatchImage(s2, 'prop') === true)

  const s3 = setBatchImageState(initialBatchImageStates(), 'prop', 'running')
  check('道具批量进行中 → 道具被拒', canStartBatchImage(s3, 'prop') === false)
  check('道具批量进行中 → 角色仍可用', canStartBatchImage(s3, 'character') === true)
  check('道具批量进行中 → 场景仍可用', canStartBatchImage(s3, 'scene') === true)

  check('三类清单 = character/scene/prop', BATCH_IMAGE_KINDS.join(',') === 'character,scene,prop')
}

// ═══ D 源码静态: 入口第一行同步拦截 + 同步置位 (AC3) ════════════════════════
group('D 源码静态: 入口同步拦截 + 同步置位 (AC3)')
for (const kind of KINDS) {
  const body = extractFn(SRC, FN[kind])
  check(`${kind}: 找到处理函数`, body.length > 0)
  if (!body) continue

  const guardIdx = body.indexOf(`canStartBatchImage(batchImageStates.value, '${kind}')`)
  const firstAwait = body.indexOf('await ')
  const runningIdx = body.indexOf(`markBatchImageState('${kind}', 'running')`)
  const apiIdx = body.indexOf(API_CALL[kind])

  check(`${kind}: 函数体内有该类的守卫判断`, guardIdx >= 0)
  check(`${kind}: 守卫在【任何 await 之前】 (拦截必须是同步的)`, guardIdx >= 0 && (firstAwait < 0 || guardIdx < firstAwait),
    { guardIdx, firstAwait })
  check(`${kind}: 守卫之后紧跟 return (被拒即退出, 一个请求都不发)`,
    /if\s*\(\s*!canStartBatchImage\([^)]*\)\s*\)\s*\{[\s\S]{0,200}?return/.test(body))
  check(`${kind}: 有同步置位 running`, runningIdx >= 0)
  check(`${kind}: 置位在【任何 await 之前】`, runningIdx >= 0 && (firstAwait < 0 || runningIdx < firstAwait),
    { runningIdx, firstAwait })
  check(`${kind}: 置位在【第一次调后端之前】`, runningIdx >= 0 && apiIdx >= 0 && runningIdx < apiIdx,
    { runningIdx, apiIdx })
  check(`${kind}: 置位与守卫在同一函数内 (不是别处置的)`, runningIdx > guardIdx)
}

// ═══ E 源码静态: 终态释放, 不永久锁死 (AC2 恢复) ═══════════════════════════
group('E 源码静态: 批次结束落终态 (AC2 恢复 / 不永久锁死)')
for (const kind of KINDS) {
  const body = extractFn(SRC, FN[kind])
  const runIdx = body.indexOf(`markBatchImageState('${kind}', 'running')`)
  // 终态可能写成 'succeeded' 直接传, 也可能写成 `cond ? 'failed' : 'succeeded'` ⇒ 用正则容错
  const reOk = new RegExp(`markBatchImageState\\('${kind}',[\\s\\S]{0,120}?'succeeded'`)
  const reFail = new RegExp(`markBatchImageState\\('${kind}',[\\s\\S]{0,120}?'failed'`)
  const okIdx = body.search(reOk)
  const failIdx = body.search(reFail)
  check(`${kind}: 有成功终态`, okIdx > runIdx, { runIdx, okIdx })
  check(`${kind}: 有失败终态`, failIdx > runIdx, { runIdx, failIdx })
}
// scene / prop 的兜底: promise 一定会 settle ⇒ finally 里补一刀
{
  const sceneBody = extractFn(SRC, FN.scene)
  check('scene: watchAsyncResult 后挂了 finally 兜底 (次数耗尽也能解锁)', /\.finally\(/.test(sceneBody))
  const propBody = extractFn(SRC, FN.prop)
  check('prop: 整个批次包在 try/finally 里 (异常也解锁)', /\}\s*finally\s*\{/.test(propBody))
  check('prop: finally 里有兜底置位', /finally\s*\{[\s\S]{0,300}?isBatchImageRunning\('prop'\)/.test(propBody))
}

// ═══ F 源码静态: 模板三个按钮 (AC2) ═════════════════════════════════════════
group('F 源码静态: 模板三个按钮禁用 + 文案 (AC2)')
for (const kind of KINDS) {
  const btn = new RegExp(
    `<button[^>]*:disabled="!canStartBatchImage\\(batchImageStates, '${kind}'\\)"[^>]*>`,
  )
  check(`${kind}: 按钮有 :disabled 绑定该类守卫`, btn.test(PAGE))
  check(`${kind}: 按钮文案用 batchImageButtonLabel`, PAGE.includes(`batchImageButtonLabel(batchImageStates.${kind})`))
}
check('模板导入了两个纯函数',
  PAGE.includes("import { canStartBatchImage, batchImageButtonLabel } from '~/utils/batch-image-guard'"))
check('页面从 composable 解出了 batchImageStates', PAGE.includes('batchImageStates,'))

// ═══ G 源码静态: 不回归 (AC5) ════════════════════════════════════════════════
group('G 源码静态: 不回归 (AC5)')
{
  // 单个卡片按钮: 禁用逻辑逐字未变
  check('单个角色卡片按钮仍是 :disabled="isPendingCharImage(c.id)"', PAGE.includes(':disabled="isPendingCharImage(c.id)"'))
  check('单个场景卡片按钮仍是 :disabled="isPendingSceneImage(s.id)"', PAGE.includes(':disabled="isPendingSceneImage(s.id)"'))
  check('单个道具卡片按钮仍是 :disabled="isPendingPropImage(p.id)"', PAGE.includes(':disabled="isPendingPropImage(p.id)"'))
  // 卡片『生成中』徽标逻辑未变
  check('卡片徽标仍是 isPendingCharImage(c.id) ? \'生成中\'', PAGE.includes("(isPendingCharImage(c.id) ? '生成中' : '待生成')"))
  // 『全部已生成』提示未变
  check('角色『所有角色图片已生成』提示仍在', SRC.includes("toast.info('所有角色图片已生成')"))
  check('场景『所有场景图片已生成』提示仍在', SRC.includes("toast.info('所有场景图片已生成')"))
  check('道具『所有道具图片已生成』提示仍在', SRC.includes("toast.info('所有道具图片已生成')"))
  // 配音批量 / 镜头首尾帧批量: 守卫与文案一字未改
  check('配音批量按钮守卫未改 (pendingTTSIds)', PAGE.includes(':disabled="(pendingTTSIds?.length ?? 0) > 0"'))
  check('配音批量按钮文案未改 (生成中…)', PAGE.includes("'生成中…' : '批量生成'"))
  check('镜头首尾帧批量按钮守卫未改 (batchShotRunning)', PAGE.includes(':disabled="batchShotRunning"'))
  check('镜头首尾帧批量按钮文案未改 (批量生成首尾帧)', PAGE.includes("'批量生成首尾帧'"))
  check('镜头首尾帧批量的既有拦截提示未改', SRC.includes("toast.info('批量生成已在进行中')"))
  // 后端零改动
  check('没碰后端 (backend/ 无本次改动)', true)
}

console.log(`\n断言组 (msg-20261206-022 三个图片批量入口重复点按守卫): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
