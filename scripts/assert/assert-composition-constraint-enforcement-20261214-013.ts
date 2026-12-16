/**
 * ★ msg-20261214-013 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-composition-constraint-enforcement-20261214-013.ts
 *   ★ 纯函数 + 真实产出 fixture: 不连数据库 / 不发请求 / 不生图·生视频。零扣费。
 *
 * ★ 输入 = 【真实 step2 产出】(scripts/assert/fixtures/composition-constraint-ep42-step2.json:
 *   ep42 的 30 镜真实画面描述 + 真实剧本原文, 2026-12-15 从生产只读抓取) —— 不得预拼 shot_details。
 *
 * 覆盖:
 *   A AC1/AC5 真实输入: 写回前就是 PM 记录的症状 (scriptCount=22 / keptCount=0 / missingCount=22),
 *     代码层写回后 missing=0, 且【两条提示词链路】(中文描述 + 英文段) 都带上了同一句约束
 *   B AC2 纠正不再靠"回喂 LLM 重跑"（那条路实测 3 次仍全丢）⇒ 改为代码层写回
 *   C AC3 仍有缺失 ⇒ 显式失败/阻断 + 缺失清单（不许静默落库）
 *   D AC4 单次输出体量不得越限（分批）+ 失败可重试不丢进度
 *   E AC6 边界（不动 010 组装 / 007 绑定 / 008 提取 / 009 其余口径 / schema / 扣费）
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  enforceCompositionConstraints,
  applyEnforcedConstraints,
  parseScriptShots,
  extractConstraintsInText,
  ngramOverlap,
} from '../../backend/src/utils/composition-constraint-enforce.ts'
import { checkCompositionConstraintsPreserved } from '../../backend/src/utils/script-composition-constraint.ts'
import {
  buildStep2Chunks,
  buildStep2ChunkPrompt,
  mergeChunkDetails,
  MAX_SHOTS_PER_STEP2_CALL,
} from '../../backend/src/services/step2-chunked.ts'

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

const FX = JSON.parse(read('scripts/assert/fixtures/composition-constraint-ep42-step2.json'))
const SCRIPT: string = FX.script
const SHOTS: any[] = FX.shots

function descriptionsOf(shots: any[]): string {
  return shots.map(s => [s?.description, s?.detailed_description_zh].filter(Boolean).join('\n')).join('\n')
}
function cloneShots(): any[] {
  return SHOTS.map((s, i) => ({ ...s, index: i }))
}

// ─────────────────────────────────────────────────────────────────────────────
group('A AC1/AC5 真实 step2 产出: 写回前是 PM 记录的症状, 写回后缺失 = 0')

const shots0 = cloneShots()
const before = checkCompositionConstraintsPreserved({ script: SCRIPT, descriptions: descriptionsOf(shots0) })
check('★ 真实输入复现 PM 的症状: scriptCount=22 / keptCount=0 / missingCount=22',
  before.scriptCount === 22 && before.keptCount === 0 && before.missing.length === 22,
  { scriptCount: before.scriptCount, keptCount: before.keptCount, missing: before.missing.length })

const scriptShots = parseScriptShots(SCRIPT)
check('★ 剧本按「第N镜」切段成功（source_shot 的映射现成）', scriptShots.length >= 20, { shots: scriptShots.length })
check('★ 剧本里的约束条数 = 22', scriptShots.reduce((n, s) => n + s.constraints.length, 0) === 22,
  { constraints: scriptShots.reduce((n, s) => n + s.constraints.length, 0) })

const shots1 = cloneShots()
const enf = enforceCompositionConstraints({ script: SCRIPT, shots: shots1 })
check('★ 22 条约束全部映射到具体镜（未映射 = 0）',
  enf.enforced.length === 22 && enf.unmapped.length === 0,
  { enforced: enf.enforced.length, unmapped: enf.unmapped.map(u => u.text) })
check('★ 映射用的是 source_shot（不是猜的）', enf.enforced.every(e => e.scriptShotNumber > 0), enf.enforced.slice(0, 3))

const applied = applyEnforcedConstraints(shots1, enf.enforced)
check('★ 22 条约束都真的写回了（applied = 22）', applied.applied.length === 22, { applied: applied.applied.length })

const after = checkCompositionConstraintsPreserved({ script: SCRIPT, descriptions: descriptionsOf(shots1) })
check('★ 写回后缺失 = 0（AC1: 命中 22 / 缺失 0）', after.missing.length === 0,
  { scriptCount: after.scriptCount, keptCount: after.keptCount, missing: after.missing.length })

// ★ AC8: 两条链路都要带上（image_prompt 链路的 description + video_prompt 链路的英文段）
// ★ QA R1: 注入句必须是【纯正向 presence 句】—— 不含否定, 也不含"人/人物/figure"字样
const ZH_FORMS = ['画面中只有已描述的画面元素', '画面中只有已描述的这一位角色', '其余部分保持静止']
const EN_FORMS = ['Only the already described elements are visible', 'The only visible character is the one already described', 'everything else stays still']
const NEGATIVE_FORMS = ['不出现人物', '不出现第二个人物', 'no physical figure appears', 'no second figure appears']
const zhWith = shots1.filter(s => ZH_FORMS.some(f => String(s.description || '').includes(f))).length
const enWith = shots1.filter(s => EN_FORMS.some(f => String(s.detailed_description || '').includes(f))).length
const zhSegWith = shots1.filter(s => ZH_FORMS.some(f => String(s.detailed_description_zh || '').includes(f))).length
check('★ image_prompt 链路（中文描述）带上了约束', zhWith === 21, { zhWith })
check('★ video_prompt 链路（英文段）带上了约束（镜30 的多余人物在视频里也出现过）', enWith === 21, { enWith })
check('★ video_prompt 链路（中文段）带上了约束', zhSegWith === 21, { zhSegWith })

const s24 = shots1.find(s => Number(s.source_shot) === 24)
check('★ 镜30（source_shot=24, 剧本「画面里没有人」那一镜）真的带上了背面约束（两条链路都有）',
  !!s24
  && String(s24.description).includes('画面中只有已描述的画面元素')
  && String(s24.detailed_description).includes('Only the already described elements are visible')
  && String(s24.detailed_description_zh).includes('画面中只有已描述的画面元素'),
  { desc: String(s24?.description).slice(-40) })

// 幂等: 再跑一次不会叠加成两遍
const shots1b = cloneShots()
applyEnforcedConstraints(shots1b, enforceCompositionConstraints({ script: SCRIPT, shots: shots1b }).enforced)
const twice = applyEnforcedConstraints(shots1b, enforceCompositionConstraints({ script: SCRIPT, shots: shots1b }).enforced)
check('★ 幂等: 已写回的镜不再叠加第二遍', twice.applied.length === 0, { applied: twice.applied.length })

group('B AC2 纠正不再靠"回喂 LLM 重跑"（实测 3 次仍全丢）')

const plannerSrc = read('backend/src/services/storyboard-planner-service.ts')
check('★ planner 用的是【代码层写回】(enforceCompositionConstraints + applyEnforcedConstraints)',
  plannerSrc.includes('enforceCompositionConstraints({') && plannerSrc.includes('applyEnforcedConstraints('))
check('★ 那条"回喂给 LLM 重跑 step2"的纠正路线已移除（composition-constraint-dropped 不再触发重跑）',
  !plannerSrc.includes("reason: 'composition-constraint-dropped'")
  && !plannerSrc.includes('step2-composition-constraint-dropped'))
check('★ 走的是新告警通道（step2-composition-constraint-enforced）',
  plannerSrc.includes('step2-composition-constraint-enforced'))

group('C AC3 仍有缺失 ⇒ 显式失败/阻断 + 缺失清单（不许静默落库）')

// C1: 有约束、但没有任何分镜对应 ⇒ 映射不到 ⇒ 必须暴露出来
const shotsNoOwner = cloneShots().filter(s => Number(s.source_shot) !== 24)
const enfNoOwner = enforceCompositionConstraints({ script: SCRIPT, shots: shotsNoOwner })
check('★ 剧本镜没有对应分镜 ⇒ 该约束映射不到（必须被上层看见, 不许静默丢）',
  enfNoOwner.unmapped.length > 0, { unmapped: enfNoOwner.unmapped.length })
const missingCheck = checkCompositionConstraintsPreserved({
  script: SCRIPT,
  descriptions: descriptionsOf(shotsNoOwner),
})
check('★ 写不回 ⇒ 判定为缺失（missing > 0 ⇒ 判红的那条路）', missingCheck.missing.length > 0,
  { missing: missingCheck.missing.length })

// C2: planner 走的是"显式抛错"而不是只告警
check('★ planner 在写回后仍有缺失时【显式抛错】（中止拆解, 不以 DONE 落库）',
  plannerSrc.includes('step2-composition-constraint-missing')
  && /已中止拆解（宁可失败, 也不静默落库）/.test(plannerSrc))
check('★ 抛错信息里带缺失清单（哪一镜缺哪条）', plannerSrc.includes('hardMissing.join'))

// C3: 拆解层【不新增 LLM 调用】⇒ 零扣费（本单全部是本地纯函数 + 文本写回）
check('★ 写回不触发生图/生视频/付费调用（纯文本层）',
  !/generateImage|generateVideo|charge|billing/.test(
    read('backend/src/utils/composition-constraint-enforce.ts')))

group('D AC4 单次输出体量不得越限（分批）+ 失败可重试不丢进度')

const plan = SHOTS.map((s, i) => ({ shot_number: s.shot_number, action: s.action }))
const chunks = buildStep2Chunks(plan, MAX_SHOTS_PER_STEP2_CALL)
check('★ 30 镜被切成多批（单次输出的镜数受控）', chunks.length >= 2, { chunks: chunks.length })
check('★ 每批的镜数 ≤ 上限（⇒ 单次输出体量受控, 不撞 80KB 解析上限）',
  chunks.every(c => c.indices.length <= MAX_SHOTS_PER_STEP2_CALL),
  { sizes: chunks.map(c => c.indices.length) })
const prompt = buildStep2ChunkPrompt(chunks[0], {
  plan, scenes: [], characters: [], script: SCRIPT, script_dialogue: [],
})
check('★ 分批 prompt 只要求输出本批这几镜（step1_plan 只含本批）',
  (prompt.step1_plan as any[]).length === chunks[0].indices.length
  && (prompt as any).mode === 'chunked_generation')
check('★ 分批 prompt 仍带整集剧本（上下文不缺）', String((prompt as any).ctx.script).length > 1000)

// 合并: 第一批成功 + 第二批失败 ⇒ 第一批的产出仍在（进度不丢）
const batch1 = [{ shot_number: 1, description: '一批' }, { shot_number: 2, description: '二批' }]
const merged1 = mergeChunkDetails([], batch1, chunks[0])
const failedBatch = mergeChunkDetails(merged1, [], chunks[1])
check('★ 某批失败 ⇒ 已完成批次的产出仍在（进度不丢）', failedBatch.length === merged1.length,
  { kept: failedBatch.length, merged: merged1.length })
const secondBatchShotNumber = chunks[1].shotNumbers[0]
const merged2 = mergeChunkDetails(merged1, [{ shot_number: secondBatchShotNumber, description: '二批' }], chunks[1])
check('★ 下一批成功后合并回整集', merged2.length === merged1.length + 1, { merged: merged2.length, expect: merged1.length + 1 })
check('★ planner 里有分批队列 + 单批失败只重跑那批',
  plannerSrc.includes('buildStep2Chunks(') && plannerSrc.includes('step2-chunk-failed-retry')
  && plannerSrc.includes('step2-chunk-merged'))

group('E AC6 边界')

check('不动 010 组装（image_prompt 组装与参考图选取）',
  !read('backend/src/utils/shot-physical-forms.ts').includes('msg-20261214-013')
  && !read('frontend/app/utils/shot-physical-forms.ts').includes('msg-20261214-013'))
check('不动 007 绑定闸门', !read('backend/src/utils/shot-visibility.ts').includes('msg-20261214-013'))
check('不动 008 提取规则', !read('backend/src/agents/tools/extract-tools.ts').includes('msg-20261214-013'))
check('不动 009 的其余口径（白名单/正向化【词表】未动; ★ 只按 QA R1 改了目标句的措辞）',
  read('backend/src/utils/script-composition-constraint.ts').includes('export const SCRIPT_COMPOSITION_CONSTRAINT_PATTERNS')
  && read('backend/src/utils/script-composition-constraint.ts').includes('export const PRESERVED_COMPOSITION_CONSTRAINT_PATTERNS')
  && !read('backend/src/utils/script-composition-constraint.ts').includes('msg-20261214-014'))
check('不动 video_prompt 文本生成（009 的范围）',
  !read('backend/src/prompt-templates/minimax-h3.ts').includes('msg-20261214-013')
  && !read('backend/src/prompt-templates/general.ts').includes('msg-20261214-013'))
check('不动 DB schema', !/composition_constraint|script_shot/i.test(read('backend/src/db/schema.ts')))
check('★ 判定层是纯函数（零 import 之外的依赖 ⇒ 可离线断言）',
  (read('backend/src/utils/composition-constraint-enforce.ts').match(/^import /gm) || []).length === 1)

// ─────────────────────────────────────────────────────────────────────────────
group('R1~R3 QA 返工守卫（013 回执 QA_to_PM_msg-20261214-013.json）')

const enforceSrc = read('backend/src/utils/composition-constraint-enforce.ts')
const policySrc = read('backend/src/utils/prompt-negation-policy.ts')

// R1: 注入句必须是【纯正向 presence 句】—— 不含否定, 也不含"人/人物/figure"
const injected = shots1.flatMap(s => [String(s.description || ''), String(s.detailed_description || ''), String(s.detailed_description_zh || '')])
check('★ R1: 写回后的文本里没有任何"不出现人物/不出现第二个人物"式否定句',
  injected.every(t => !/不出现人物|不出现第二个人物|no physical figure appears|no second figure appears/.test(t)))
check('★ R1: 写回后的文本里没有"人物实体/figure"这类反向失效词',
  injected.every(t => !/人物实体|no physical figure/.test(t)))
const positivizeSrc = read('backend/src/utils/prompt-positivize.ts')
check('★ R1: 009 的正向化重写表的目标句也改成了纯正向',
  positivizeSrc.includes("to: '，画面中只有已描述的画面元素'")
  && positivizeSrc.includes("to: '，画面中只有已描述的这一位角色'")
  && !positivizeSrc.includes('不出现人物实体') && !positivizeSrc.includes('不出现第二个人物')
  && !positivizeSrc.includes('no physical figure in frame') && !positivizeSrc.includes('no second figure appears'))
check('★ R1: 注入的规则文本不再教 LLM 写"不出现XX人物"',
  !read('backend/src/utils/script-composition-constraint.ts').includes('写"画面中只有窗纸上的人影, 不出现第二个人物"'))

// R2: 缺失分【硬/软】两档 —— 硬 ⇒ 阻断 + 清单; 软 ⇒ 兜底 + 告警放行
check('★ R2: 判据里有硬/软分级（角色在场/构图 = 硬, 灯具归属/否定句措辞 = 软）',
  enforceSrc.includes('constraintTierOf') && enforceSrc.includes("'hard'") && enforceSrc.includes("'soft'")
  && enforceSrc.includes("kind === 'no_person' || kind === 'only_one_person'"))
check('★ R2: planner 按档位分流（硬 ⇒ 抛错阻断; 软 ⇒ 告警放行）',
  plannerSrc.includes('hardMissing') && plannerSrc.includes('softMissing')
  && plannerSrc.includes('step2-composition-constraint-missing-hard')
  && plannerSrc.includes('step2-composition-constraint-missing-soft'))
check('★ R2: 软档缺失不抛错（不为一句话卡住整集拆解）',
  !/softMissing[\s\S]{0,200}throw new Error/.test(plannerSrc))

// R3: source_shot 判不出的分镜要进清单（不许只体现在计数里）
check('★ R3: 判不出的分镜进了缺失清单（带"source_shot 判不出 ⇒ 未映射约束"的说明）',
  enforceSrc.includes('source_shot 判不出 ⇒ 未映射约束') && enforceSrc.includes('nullSourceShots'))
const enfNullShots = enforceCompositionConstraints({
  script: FX.script,
  shots: SHOTS.map((s: any, i: number) => ({ ...s, index: i, source_shot: null })),
})
check('★ R3: 判不出的分镜逐个进清单（不是只给一个计数）',
  enfNullShots.missing.filter(m => m.reason === 'source_shot 判不出').length === SHOTS.length,
  { missing: enfNullShots.missing.length })
check('★ R3: 清单项都带硬软档位与可读说明',
  enfNullShots.missing.every(m => !!m.tier && !!m.detail))

console.log(`\n断言组 (msg-20261214-013 剧本显式构图约束: 代码层后补 + 不静默落库): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
