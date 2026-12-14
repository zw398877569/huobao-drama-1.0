/**
 * ★ msg-20261214-007 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-single-shot-regen-20261214-007.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图。零扣费。
 *
 * 覆盖:
 *   A AC1 作用域闸门（增量模式只允许改被点的那一镜; 全量模式不受影响）
 *   B AC3 单镜重生成后的三条不变量（镜数不变 / 内容一一对应无重复 / 未选中镜字段完全未变）
 *   C AC2 拆解新增镜的身份（无对应剧本镜号 ⇒ 保持身份与位置, 不得被『剧本第 N 镜』顶替）
 *   D AC4 边界（整集 replace_existing 路径 / 拆解口径 / 生图 / 绑定闸门 / 时长 / schema 未动）
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  applySingleShotRegen,
  findDuplicateShotId,
  normalizeShotContent,
  resolveSingleShotIdentity,
  resolveSingleShotUpdateScope,
  type SingleShotRow,
} from '../../backend/src/utils/single-shot-regen.ts'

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

// ★ ep42 形态的 fixture（真实现象的结构）：镜5(id=1419) 是拆解层新增的空镜（无对应剧本镜号），
//   镜 id=1421 讲的是"女子的鞋步落在积灰石板上"（= 剧本第 5 镜那一件事）⇒ 重生成时若照抄它就是重复镜。
const EMPTY_ALLEY = '空无一人的巷道墙根与纸窗相对而置，窗内透出微弱暖光，墙影浓重，王生尚未入画。'
const SHOE_SHOT = '女子的鞋步落在积灰石板上，鞋面依旧洁净，石面浮灰既未被带起，也未留下脚印。'
const EP42_SHOTS: SingleShotRow[] = [
  { id: 1417, storyboardNumber: 1, description: '雨夜长街，灯笼摇晃，行人剪影穿过。', sourceShot: 1, shotOrigin: 'script' },
  { id: 1418, storyboardNumber: 2, description: '旧屋门缝透出微光，尘埃浮动。', sourceShot: 2, shotOrigin: 'script' },
  { id: 1419, storyboardNumber: 3, description: EMPTY_ALLEY, sourceShot: null, shotOrigin: 'derived' },
  { id: 1420, storyboardNumber: 4, description: '女子立于巷口，肩搭褡裢，朝巷子深处。', sourceShot: 3, shotOrigin: 'script' },
  { id: 1421, storyboardNumber: 5, description: SHOE_SHOT, sourceShot: 5, shotOrigin: 'script' },
  { id: 1422, storyboardNumber: 6, description: '窗纸上的低垂轮廓仍在描画。', sourceShot: 6, shotOrigin: 'script' },
  { id: 1423, storyboardNumber: 7, description: '王生贴墙探身，攥紧折扇。', sourceShot: 7, shotOrigin: 'script' },
  { id: 1424, storyboardNumber: 8, description: '铜镜里映出一张美人的脸，眉眼描得极好。', sourceShot: 22, shotOrigin: 'script' },
]
const TARGET_ID = 1419

// ─────────────────────────────────────────────────────────────────────────────
group('A AC1 作用域闸门（增量模式只允许改被点的那一镜）')

check('增量模式 + 请求改【别的镜】⇒ 拒绝',
  resolveSingleShotUpdateScope({ mode: 'incremental', targetStoryboardId: TARGET_ID, requestedStoryboardId: 1421 }).allowed === false)
check('增量模式 + 请求改【目标镜】⇒ 放行',
  resolveSingleShotUpdateScope({ mode: 'incremental', targetStoryboardId: TARGET_ID, requestedStoryboardId: TARGET_ID }).allowed === true)
check('增量模式但没指定目标镜 ⇒ 一律拒绝（不猜）',
  resolveSingleShotUpdateScope({ mode: 'incremental', targetStoryboardId: null, requestedStoryboardId: TARGET_ID }).allowed === false)
check('★ 全量模式不受此闸门约束（整集重跑/replace_existing 语义不变, AC4）',
  resolveSingleShotUpdateScope({ mode: 'full', targetStoryboardId: null, requestedStoryboardId: 1421 }).allowed === true)

// ─────────────────────────────────────────────────────────────────────────────
group('B AC3 单镜重生成后的三条不变量')

// B1: LLM 把别的镜的内容（剧本第 5 镜 = 鞋）写进来 ⇒ 重复内容被拒
const dupAttempt = applySingleShotRegen({
  shots: EP42_SHOTS,
  targetStoryboardId: TARGET_ID,
  requestedStoryboardId: TARGET_ID,
  mode: 'incremental',
  description: SHOE_SHOT,
  duration: 8,
  movement: '固定机位，轻微跟随',
  characterIds: [98],
})
check('重复内容被识别出来（与镜 id=1421 同内容）', dupAttempt.duplicateOfStoryboardId === 1421, dupAttempt)
check('★ 重复内容 ⇒ 描述不写入（该镜保留原描述, 不引入重复镜）',
  dupAttempt.shots.find(s => s.id === TARGET_ID)?.description === EMPTY_ALLEY, dupAttempt.shots.find(s => s.id === TARGET_ID))
check('镜数不变', dupAttempt.shots.length === EP42_SHOTS.length, { before: EP42_SHOTS.length, after: dupAttempt.shots.length })
check('未选中镜的字段完全未变（逐镜比对）',
  dupAttempt.shots.filter(s => s.id !== TARGET_ID).every((s, i) => JSON.stringify(s) === JSON.stringify(EP42_SHOTS.filter(x => x.id !== TARGET_ID)[i])))
check('内容一一对应无重复（归一化后描述互不相同）',
  new Set(dupAttempt.shots.map(s => normalizeShotContent(s.description))).size === dupAttempt.shots.length)
check('只改目标镜（changedIds 只有它）',
  dupAttempt.changedIds.length === 1 && dupAttempt.changedIds[0] === TARGET_ID, dupAttempt.changedIds)
check('其它字段仍按请求更新（时长/运镜/角色属于本镜, 允许改）',
  dupAttempt.shots.find(s => s.id === TARGET_ID)?.duration === 8
  && dupAttempt.shots.find(s => s.id === TARGET_ID)?.movement === '固定机位，轻微跟随')

// B2: 正常重生成（内容是新的, 不重复）⇒ 只改目标镜
const normalAttempt = applySingleShotRegen({
  shots: EP42_SHOTS,
  targetStoryboardId: TARGET_ID,
  requestedStoryboardId: TARGET_ID,
  mode: 'incremental',
  description: '空无一人的巷道墙根，纸窗微光斜切墙面，积水映着冷光。',
  duration: 6,
})
check('正常重生成: 描述写入目标镜', normalAttempt.shots.find(s => s.id === TARGET_ID)?.description?.includes('积水映着冷光') === true)
check('正常重生成: 镜数不变', normalAttempt.shots.length === EP42_SHOTS.length)
check('正常重生成: 未选中镜一个字段都没变',
  normalAttempt.shots.filter(s => s.id !== TARGET_ID).every((s, i) => JSON.stringify(s) === JSON.stringify(EP42_SHOTS.filter(x => x.id !== TARGET_ID)[i])))
check('正常重生成: 内容一一对应无重复',
  new Set(normalAttempt.shots.map(s => normalizeShotContent(s.description))).size === normalAttempt.shots.length)

// B3: 作用域被拒 ⇒ 一个字段都不改
const rejected = applySingleShotRegen({
  shots: EP42_SHOTS,
  targetStoryboardId: TARGET_ID,
  requestedStoryboardId: 1421,
  mode: 'incremental',
  description: '女子在巷口停步回望。',
})
check('★ 改别的镜 ⇒ 整次写入被拒（全集逐字未变）',
  rejected.allowed === false && JSON.stringify(rejected.shots) === JSON.stringify(EP42_SHOTS), rejected.reason)
check('findDuplicateShotId: 命中同内容 ⇒ 给出那个镜 id',
  findDuplicateShotId({ shots: EP42_SHOTS, targetStoryboardId: TARGET_ID, description: SHOE_SHOT }) === 1421)
check('findDuplicateShotId: 目标镜自身不算重复',
  findDuplicateShotId({ shots: EP42_SHOTS, targetStoryboardId: 1421, description: SHOE_SHOT }) === null)

// ─────────────────────────────────────────────────────────────────────────────
group('C AC2 拆解新增镜的身份')

const derivedIdentity = resolveSingleShotIdentity(EP42_SHOTS.find(s => s.id === TARGET_ID))
check('拆解新增的镜（无对应剧本镜号）⇒ 没有剧本对应', derivedIdentity.hasScriptCounterpart === false)
check('拆解新增的镜 ⇒ 判为 derived', derivedIdentity.isDerivedShot === true)
check('拆解新增的镜 ⇒ 重生成依据 = 它现有 description', derivedIdentity.basisDescription === EMPTY_ALLEY, derivedIdentity)
const scriptIdentity = resolveSingleShotIdentity(EP42_SHOTS.find(s => s.id === 1421))
check('剧本镜 ⇒ 有剧本对应 + 镜号', scriptIdentity.hasScriptCounterpart === true && scriptIdentity.scriptShotNumber === 5, scriptIdentity)

// ─────────────────────────────────────────────────────────────────────────────
group('D AC4 边界 + 接线')

const tools = read('backend/src/agents/tools/storyboard-tools.ts')
const route = read('backend/src/routes/agent.ts')
const agentIdx = read('backend/src/agents/index.ts')

check('工具层: 增量单镜模式限定只能改目标镜', tools.includes('singleShotTargetId') && tools.includes('resolveSingleShotUpdateScope('))
check('工具层: 重复内容被拒（不写描述）+ 告警留痕',
  tools.includes('findDuplicateShotId(') && tools.includes("logTaskWarn('StoryboardTool', 'single-shot-duplicate-content'"))
check('工具层: 越界改别的镜 ⇒ 直接报错并告警',
  tools.includes("logTaskWarn('StoryboardTool', 'single-shot-update-out-of-scope'"))
check('路由: 把目标镜 id 传给 agent', route.includes('singleShotStoryboardId: storyboardId'))
check('路由: 提示里带上【镜的身份】与重生成依据', route.includes('resolveSingleShotIdentity(') && route.includes('identityClause'))
check('agent 装配: 目标镜 id 透传给工具', agentIdx.includes('singleShotStoryboardId') && agentIdx.includes('singleShotTargetId'))
check('★ 整集落库路径（save_storyboards / replace_existing 语义）未被本单改动',
  !tools.includes('singleShotTargetId) resetEpisodeStoryboards') && !route.includes('replace_existing'))
check('未改生图链路 / 绑定闸门 / 时长口径 / schema',
  !read('backend/src/routes/images.ts').includes('single-shot-regen')
  && !read('backend/src/utils/storyboard-rules.ts').includes('single-shot-regen')
  && !read('backend/src/services/shot-duration-rules.ts').includes('single-shot-regen')
  && !read('backend/src/db/schema.ts').includes('singleShot'))

console.log(`\n断言组 (msg-20261214-007 单镜重生成不改镜序): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
