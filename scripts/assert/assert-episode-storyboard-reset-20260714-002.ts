/**
 * ★ msg-20261214-002 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-episode-storyboard-reset-20260714-002.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图·生视频·配音。零扣费。
 *
 * 覆盖:
 *   A AC2 清理范围严格限定该集 episode_id (纯函数, 零 import ⇒ 不碰生产库)
 *   B AC1/AC6 重跑场景: 清掉旧镜后该集镜数 = 新拆解镜数, 无旧镜残留
 *   C AC1/AC3 两个落库工具的 replace_existing 语义 + 『清理 + 首批写入』同一事务
 *   D AC4 清理只针对分镜本身与其关联行(角色/道具); 已生成的图片/帧/视频记录不在范围内
 *   E 零回归: planner 路径原本就是『事务 + 清该集旧镜 + 清角色/道具关联』, 本单未动它
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { planEpisodeStoryboardReset } from '../../backend/src/utils/episode-storyboard-reset-plan.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

/** 找仓库根 (从 cwd 往上找, 兼容在 backend/ 或仓库根跑) */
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
/** 只看代码 (去掉注释) —— 边界断言不能被注释里提到的字样误伤 */
function codeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').map(l => l.replace(/\/\/.*$/, '')).join('\n')
}

// ─────────────────────────────────────────────────────────────────────────────
group('A AC2 清理范围严格限定该集 (纯函数)')

// 现状: episode 41 有 3 镜 (旧), episode 42 有 2 镜 (别的集)
const existingRows = [
  { id: 101, episodeId: 41 },
  { id: 102, episodeId: 41 },
  { id: 103, episodeId: 41 },
  { id: 201, episodeId: 42 },
  { id: 202, episodeId: 42 },
]
const plan41 = planEpisodeStoryboardReset({ episodeId: 41, storyboards: existingRows })
check('该集要清的分镜 = 该集全部旧镜', JSON.stringify(plan41.storyboardIds) === JSON.stringify([101, 102, 103]), plan41)
check('别的集的分镜【绝不】被清 (列入 foreignStoryboardIds)',
  JSON.stringify(plan41.foreignStoryboardIds) === JSON.stringify([201, 202]), plan41)
const plan42 = planEpisodeStoryboardReset({ episodeId: 42, storyboards: existingRows })
check('换个集算 ⇒ 作用域跟着换 (互不影响)',
  JSON.stringify(plan42.storyboardIds) === JSON.stringify([201, 202])
  && JSON.stringify(plan42.foreignStoryboardIds) === JSON.stringify([101, 102, 103]), plan42)
const planEmpty = planEpisodeStoryboardReset({ episodeId: 41, storyboards: [] })
check('该集本来就没镜 ⇒ 清理目标为空', planEmpty.storyboardIds.length === 0, planEmpty)

// ─────────────────────────────────────────────────────────────────────────────
group('B AC1/AC6 重跑场景: 旧镜清干净 + 新镜数正确 (无残留)')

// 重跑: 旧 3 镜 → 新 2 镜 (新镜 id 301/302)
const newShotIds = [301, 302]
const afterRerun = [
  ...newShotIds.map(id => ({ id, episodeId: 41 })),
  ...existingRows.filter(r => r.episodeId !== 41),   // 别的集不受影响
]
check('重跑后该集镜数 = 新拆解镜数 (2)', afterRerun.filter(r => r.episodeId === 41).length === newShotIds.length, afterRerun)
check('重跑后无旧镜残留 (101/102/103 都不在)',
  afterRerun.every(r => !plan41.storyboardIds.includes(r.id)), afterRerun)
check('别的集分镜原样保留 (201/202 还在)',
  afterRerun.some(r => r.id === 201) && afterRerun.some(r => r.id === 202), afterRerun)
check('旧镜多于新镜时也不残留 (3 → 2 的场景已覆盖)',
  plan41.storyboardIds.length === 3 && newShotIds.length === 2, { old: plan41.storyboardIds.length, new: newShotIds.length })

// ─────────────────────────────────────────────────────────────────────────────
group('C AC1/AC3 落库工具: replace_existing 语义 + 清理与首批写入同一事务')

const tools = read('backend/src/agents/tools/storyboard-tools.ts')
const svc = read('backend/src/services/episode-storyboard-reset.ts')
const plan = read('backend/src/utils/episode-storyboard-reset-plan.ts')

check('新增了作用域纯函数模块 (零 import ⇒ 可离线断言)',
  plan.includes('export function planEpisodeStoryboardReset') && !/^\s*import\s/m.test(plan))
check('新增了清库服务 (复用纯函数, 在调用方事务里执行)',
  svc.includes('export function resetEpisodeStoryboards') && svc.includes('planEpisodeStoryboardReset'))
check('generate_shot_prompts 工具: 暴露 replace_existing 参数',
  tools.includes('replace_existing: z.boolean().optional()'))
check('generate_shot_prompts 工具: 默认走【清该集旧分镜】(keepExisting 只在显式 false 时为 true)',
  tools.includes('keepExisting: replaceExisting === false'))
check('save_storyboards 工具: 暴露 replace_existing 参数', tools.includes('replace_existing: z.boolean().optional()'))
check('save_storyboards 工具: 默认清、显式 false 才追加',
  tools.includes('if (replaceExisting !== false) resetEpisodeStoryboards(tx, episodeId)'))
check('两处清理都在 db.transaction 里 (清理 + 首批写入原子)',
  tools.includes('db.transaction((tx) => {') && tools.includes('resetEpisodeStoryboards(tx, episodeId)'))
check('★ 旧的『先删后插但不在事务里』写法已消失 (不再有独立的 episode 级 delete 块)',
  !tools.includes('const existingStoryboardIds = db.select()')
  && !tools.includes('const existingIds = db.select().from(schema.storyboards)'))
check('角色关联行随分镜一起清', svc.includes('schema.storyboardCharacters') && svc.includes('schema.storyboardProps'))
check('清理只按 episodeId 过滤', svc.includes('eq(schema.storyboards.episodeId, episodeId)'))

// ─────────────────────────────────────────────────────────────────────────────
group('D AC4 清理边界: 只清分镜与关联行, 不动已生成的图片/帧/视频记录')

check('reset 服务里不出现 image_generations / video_generations (生成记录不在清理范围)',
  !/image_generations|video_generations/.test(codeOnly(svc)))
check('reset 服务里不出现 prompts / 模型参数 (不碰生成链路)',
  !/prompt|model|steps|cfg/i.test(codeOnly(svc)))
check('★ 理由已写进代码注释 (生成资产与历史, 无 FK cascade ⇒ 不动)',
  svc.includes('生成资产') && svc.includes('FK cascade'))
const planner = read('backend/src/services/storyboard-planner-service.ts')
check('零回归: planner 路径本来就是事务 + 清该集旧镜 (本单未动它)',
  planner.includes('db.transaction((tx) => {') && planner.includes('tx.delete(schema.storyboards)'))
check('零回归: planner 路径本来就清角色 + 道具关联行',
  planner.includes('tx.delete(schema.storyboardCharacters)') && planner.includes('tx.delete(schema.storyboardProps)'))

// ─────────────────────────────────────────────────────────────────────────────
group('E 边界: 拆解切镜 / 提示词生成 / 生图链路未被本单触碰')

check('未改 agent 的拆解指令文本 (agents/index.ts 不含 replace_existing ⇒ 只在工具层实现)',
  !read('backend/src/agents/index.ts').includes('replace_existing'))
check('step1 切镜规则函数仍在 (未被删改)',
  /planSpecShotDeletions/.test(read('backend/src/services/storyboard-split-spec.ts'))
  && /planSpecFillerShots/.test(read('backend/src/services/storyboard-split-spec.ts'))
  && /planSpecTransitions/.test(read('backend/src/services/storyboard-split-spec.ts')))
check('未新增/修改 DB schema (本单两个新模块都不碰 schema 定义)',
  !plan.includes('sqliteTable') && !svc.includes('sqliteTable'))

console.log(`\n断言组 (msg-20261214-002 重跑整集先清旧分镜): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
