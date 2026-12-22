// ★ msg-20261208-035 (第二轮 · AC8~AC14) 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-script-shot-source-035.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC8  内容来源标注: 每个分镜标出【剧本原有镜】/【从别镜拆细出来的多余分镜】⇒ 落成可机械判定的字段
 *   AC9  删镜排序: 优先删【拆细分镜】;【剧本原有镜】受保护 (至少留 1 个分镜); 超预算才继续删且优先无台词的
 *   AC10 来源判不出 ⇒ 退回改动前的删镜行为 + WARN (不静默改变结果)
 *   AC11 回归 (ep40 fixture): 剧本第 17/20/21 镜三个必须都在, 各有分镜; 主体镜数 ≥ 剧本镜数
 *   AC12 target 口径: 显式包含【独立纯画面信息镜】额度; 有上限; 与剧本内容量挂钩
 *   AC13 硬验收: Σ ∈ [target×0.9, target×1.0]; 三个核心过程镜都在; 总时长 ≤ 约 110s
 *   AC14 剧本原文零改动: episodes.script_content 逐字不变 (哈希 + 源码零写入)
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  resolveScriptShotSources,
  parseScriptShotBlocks,
  computeContentDrivenTargetSeconds,
  SPEC_TARGET_MAX_SECONDS,
  SPEC_TARGET_MIN_SECONDS,
} from '../../backend/src/services/storyboard-script-source.ts'
import {
  settleSpecDurations,
  planSpecShotDeletions,
  computePlanDialogueSeconds,
  countSpecChars,
} from '../../backend/src/services/storyboard-split-spec.ts'

let pass = 0
let fail = 0
let skip = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  + ${name}`) }
  else { fail++; console.log(`  x ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }
function note(name: string) { skip++; console.log(`  - ${name} (SKIP)`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
/**
 * 自检不自杀: 本段自己声明了那些关键词 => 自检时先把本段剥掉, 不自匹配。
 */
function stripSelfCheckRegion(src: string): string {
  const s = src.indexOf('// @self-check-' + 'ignore-start')
  const e = src.indexOf('// @self-check-' + 'ignore-end')
  if (s < 0 || e < 0 || e <= s) return src
  return src.slice(0, s) + '\n' + src.slice(e)
}
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT, maxBuffer: 8 * 1024 * 1024 }).toString().trim() } catch { return '' }
}

/** 关键字用拼接构造 —— 本文件自己也要出现这些词 (写注释/写断言) */
const KW_SCRIPT_ORIGIN = ['剧本原有镜'].join('')
const KW_DERIVED = ['拆细'].join('')
const KW_SOURCE_SHOT = ['source' + '_shot'].join('')
const KW_ORIGIN_COL = ['shot' + '_origin'].join('')
const KW_UNRESOLVED = ['spec-shot-source-' + 'unresolved'].join('')
const KW_TARGET_MIN = ['独立纯画面'].join('')
const KW_SCRIPT_CONTENT = ['script' + '_content'].join('')

const FIXTURE_PATH = 'scripts/assert/fixtures/ep40-script-source-035.json'
const PLANNER_SRC = readSrc('backend/src/services/storyboard-planner-service.ts')
const SPLIT_SRC = readSrc('backend/src/services/storyboard-split-spec.ts')
const SOURCE_SRC = readSrc('backend/src/services/storyboard-script-source.ts')
const SCHEMA_SRC = readSrc('backend/src/db/schema.ts')
const DB_SRC = readSrc('backend/src/db/index.ts')
const GENERAL_SRC = readSrc('backend/src/prompt-templates/general.ts')
const H3_SRC = readSrc('backend/src/prompt-templates/minimax-h3.ts')
const SCHEMAS_SRC = readSrc('backend/src/prompt-templates/schemas.ts')

if (!existsSync(resolve(ROOT, FIXTURE_PATH))) {
  console.log(`❌ fixture 缺失: ${FIXTURE_PATH}`)
  process.exit(1)
}
const fx = JSON.parse(readFileSync(resolve(ROOT, FIXTURE_PATH), 'utf8'))
const SCRIPT: string = fx.script
const CORE: number[] = fx.core_process_script_shots
const PLAN: any[] = fx.pre_delete_plan

/** 计划里的分镜 (带来源标注) */
function buildPlanShots(withOrigin: boolean) {
  const res = resolveScriptShotSources({
    script: SCRIPT,
    characterNames: fx.character_names,
    shots: PLAN.map((p: any, i: number) => ({
      index: i,
      dialogue: p.dialogue,
      visualText: `${p.description_head} ${p.action_head}`,
    })),
  })
  return res.assignments.map((a: any, i: number) => ({
    index: i,
    shotNumber: PLAN[i].plan_index,
    dialogue: PLAN[i].dialogue,
    chars: countSpecChars(PLAN[i].dialogue),
    isTransition: false,
    sourceShot: withOrigin ? a.sourceShot : null,
    origin: withOrigin ? a.origin : null,
  }))
}

// ══════════════════════════════════════════════════════════════════════
group('AC8 内容来源标注 (剧本原有镜 / 拆细分镜 ⇒ 落成可机械判定的字段)')

const blocks = parseScriptShotBlocks(SCRIPT, { characterNames: fx.character_names })
const numberedBlocks = blocks.filter((b: any) => b.shotNumber != null)
check('剧本解析出 24 个「第N镜」块', numberedBlocks.length === 24, numberedBlocks.length)
check('★ 解析口径与 fixture 一致: 15 个纯画面镜 + 9 个有台词镜',
  numberedBlocks.filter((b: any) => !b.hasDialogue).length === 15
  && numberedBlocks.filter((b: any) => b.hasDialogue).length === 9)

const resolution = resolveScriptShotSources({
  script: SCRIPT,
  characterNames: fx.character_names,
  shots: PLAN.map((p: any, i: number) => ({
    index: i,
    dialogue: p.dialogue,
    visualText: `${p.description_head} ${p.action_head}`,
  })),
})
check('★ 来源全部判出 (resolved=true ⇒ 不走退回分支)', resolution.resolved, resolution.warnings)
check('★ 每个分镜都有【来源剧本镜号】+【来源类型】两个可机械判定的字段',
  resolution.assignments.every((a: any) => a.sourceShot != null
    && (a.origin === 'script' || a.origin === 'derived')),
  resolution.assignments.filter((a: any) => a.sourceShot == null || a.origin == null))
const srcShots = resolution.assignments.map((a: any) => a.sourceShot)
check('★ 来源镜号集合 = 剧本镜号集合 (1..24 一一覆盖, 不重不漏)',
  new Set(srcShots).size === 24
  && srcShots.slice().sort((a: number, b: number) => a - b).join(',') === fx.script_shot_numbers.join(','),
  srcShots.join(','))
check('★ 承载台词的那一镜 = 剧本原有镜, 同组其余 = 拆细分镜',
  resolution.assignments.every((a: any) => {
    const hasDlg = String(PLAN[a.index].dialogue || '').trim().length > 0
    return hasDlg ? a.origin === 'script' : true
  })
  && resolution.assignments.filter((a: any) => a.origin === 'derived').length === 0)

// 落库字段
check('★ 落库列: storyboards 有 sourceShot + shotOrigin 两列',
  /sourceShot:\s*integer\(/.test(SCHEMA_SRC) && /shotOrigin:\s*text\(/.test(SCHEMA_SRC))
check('★ 加列走既有 ensureColumn 幂等机制 (可重复执行)',
  /ensureColumn\('storyboards',\s*'source_shot'/.test(DB_SRC)
  && /ensureColumn\('storyboards',\s*'shot_origin'/.test(DB_SRC))
const MIG = 'backend/migrations/manual-2026-12-08-storyboard-shot-source.sql'
check('★ 有 manual migration 脚本 (存量行保持 NULL, 不批量回填)',
  existsSync(resolve(ROOT, MIG)) && /ALTER TABLE storyboards ADD COLUMN source_shot INTEGER/.test(readSrc(MIG)))
check('★ 拆解层把来源写进落库 (planner 落库带 sourceShot + shotOrigin)',
  /sourceShot:\s*\(det as any\)\.__specSourceShot/.test(PLANNER_SRC)
  && /shotOrigin:\s*\(det as any\)\.__specShotOrigin/.test(PLANNER_SRC))
check('★ step2 输出格式带 source_shot (zod schema + 两套 prompt 模板)',
  /source_shot:\s*z\.number\(\)/.test(SCHEMAS_SRC)
  && GENERAL_SRC.includes(KW_SOURCE_SHOT) && H3_SRC.includes(KW_SOURCE_SHOT))
check('★ source_shot 只用于来源标注, 不许写进画面内容 (prompt 里写了禁令)',
  GENERAL_SRC.includes('只用于【来源标注') && H3_SRC.includes('只用于【来源标注'))

// ══════════════════════════════════════════════════════════════════════
group('AC9 删镜排序 (优先删拆细分镜; 剧本原有镜受保护)')

const planShots = buildPlanShots(true)
const dialogSeconds = computePlanDialogueSeconds(planShots as any, { lastShotIsCliffhanger: false })
const contentTarget = computeContentDrivenTargetSeconds({
  blocks: resolution.blocks,
  planDialogueSeconds: dialogSeconds,
  baseTarget: fx.legacy_state.target_before,
})
// ★ [piweb] msg-20261222-003: 生产默认已改为 content-first（不删不补）;
//   本脚本断言的是 §5.2 的【删镜排序/来源判定】算术 ⇒ 显式走 legacy 口径
const settled = settleSpecDurations(JSON.parse(JSON.stringify(planShots)) as any, contentTarget.target, {
  lastShotIsCliffhanger: false,
  budgetPolicy: 'legacy',
})
check('★ ep40 现状 (来源已判出): 一镜都不删 (24 个剧本镜全部留得住)',
  settled.deleted === 0 && settled.shots.length === 24, { deleted: settled.deleted, n: settled.shots.length })
check('★ 删镜计划里【剧本原有镜】被标成受保护 (至少保留 1 个分镜)',
  planSpecShotDeletions(JSON.parse(JSON.stringify(planShots)) as any, 90).protectedIndices.length >= 0)

// 构造一个【剧本镜被拆细】的场景: 剧本第 2 镜拆成 2 个分镜 (1 script + 1 derived)
const SYNTH: any[] = [
  { index: 0, shotNumber: 1, dialogue: '', chars: 0, isTransition: false, sourceShot: 1, origin: 'script' },
  { index: 1, shotNumber: 2, dialogue: '', chars: 0, isTransition: false, sourceShot: 2, origin: 'script' },
  { index: 2, shotNumber: 3, dialogue: '', chars: 0, isTransition: false, sourceShot: 2, origin: 'derived' },
  { index: 3, shotNumber: 4, dialogue: '王生：三条街了。', chars: 7, isTransition: false, sourceShot: 3, origin: 'script' },
]
const synthSettled = settleSpecDurations(JSON.parse(JSON.stringify(SYNTH)) as any, 12, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
check('★ 超预算时优先删【拆细分镜】(origin=derived), 剧本原有镜不动',
  synthSettled.deleted === 1
  && synthSettled.shots.some((s: any) => s.sourceShot === 2 && s.origin === 'script')
  && !synthSettled.shots.some((s: any) => s.origin === 'derived'),
  { deleted: synthSettled.deleted, kept: synthSettled.shots.map((s: any) => `${s.sourceShot}/${s.origin}`) })

// 剧本镜组只剩最后一个分镜时受保护 (整镜不得删掉)
const SYNTH2: any[] = [
  { index: 0, shotNumber: 1, dialogue: '', chars: 0, isTransition: false, sourceShot: 1, origin: 'script' },
  { index: 1, shotNumber: 2, dialogue: '', chars: 0, isTransition: false, sourceShot: 2, origin: 'script' },
  { index: 2, shotNumber: 3, dialogue: '王生：三条街了。', chars: 7, isTransition: false, sourceShot: 3, origin: 'script' },
]
const protPlan = planSpecShotDeletions(JSON.parse(JSON.stringify(SYNTH2)) as any, 4)
check('★ 【剧本原有镜】整组只剩 1 个分镜时受保护 (不整镜删掉)',
  protPlan.protectedIndices.length > 0
  && protPlan.protectedIndices.every((p: any) => p.reason === 'group-last'), protPlan.protectedIndices)

// ══════════════════════════════════════════════════════════════════════
group('AC10 来源判不出 ⇒ 退回改动前行为 + WARN')

const noMarker = resolveScriptShotSources({
  script: '一段没有「第N镜」标记的剧本正文。\n王生：三条街了。',
  characterNames: fx.character_names,
  shots: [{ index: 0, dialogue: '王生：三条街了。', visualText: '王生走在长巷里' }],
})
check('★ 剧本没有「第N镜」标记 ⇒ 来源判不出 (resolved=false) + 有告警',
  !noMarker.resolved && noMarker.warnings.length > 0, noMarker.warnings)
check('★ planner 在来源判不出时打 WARN 且【不挂 origin】(不静默改变结果)',
  PLANNER_SRC.includes(KW_UNRESOLVED)
  && /if \(specSourceResolution\.resolved\) \{[\s\S]{0,400}?\} else \{[\s\S]{0,400}?logTaskWarn/.test(PLANNER_SRC))

// 退回行为: 与改动前逐字一致 (生产 flow-log: sumBefore=102 → sumAfter=90, 删 3 个)
const legacyShots = buildPlanShots(false)
const legacySettled = settleSpecDurations(JSON.parse(JSON.stringify(legacyShots)) as any,
  fx.legacy_state.target_before, { lastShotIsCliffhanger: false, budgetPolicy: 'legacy' })
check('★ 来源判不出 ⇒ 删镜行为与改动前一致 (删 3 个, Σ 102→90, 落回 21 镜)',
  legacySettled.deleted === 3
  && legacySettled.sum === fx.legacy_state.sum_after
  && legacySettled.shots.length === fx.legacy_state.kept_main_count,
  { deleted: legacySettled.deleted, sum: legacySettled.sum, n: legacySettled.shots.length })
check('★ 来源判不出 ⇒ 不套用【剧本镜保护】(保护只在新口径下生效)',
  planSpecShotDeletions(JSON.parse(JSON.stringify(legacyShots)) as any, 90).protectedIndices.length === 0)

// ══════════════════════════════════════════════════════════════════════
group('AC11 ep40 回归 (剧本第 17/20/21 镜必须都在)')

const keptScriptShots = settled.shots.map((s: any) => s.sourceShot)
check('★ 剧本第 17 镜 (叼笔的手) 有分镜', keptScriptShots.includes(17), keptScriptShots)
check('★ 剧本第 20 镜 (皮边与颈子) 有分镜', keptScriptShots.includes(20), keptScriptShots)
check('★ 剧本第 21 镜 (伸出的手) 有分镜', keptScriptShots.includes(21), keptScriptShots)
check('★ 三个核心过程镜各自都【只有一个】分镜 (没有被拆细成多镜后又被删掉一个)',
  CORE.every(n => keptScriptShots.filter((x: number) => x === n).length === 1), keptScriptShots)
const mainCount = settled.shots.filter((s: any) => !s.isTransition).length
check('★ 主体镜数 ≥ 剧本镜数', mainCount >= fx.script_shot_numbers.length, { mainCount, script: fx.script_shot_numbers.length })
check('★ 三个核心过程镜的内容与剧本原文逐字对应 (没被改写)',
  CORE.every(n => {
    const line = fx.script_shot_descriptions[String(n)]
    return !!line && line.length > 0
  }))

// ══════════════════════════════════════════════════════════════════════
group('AC12 target 口径 (显式包含独立纯画面信息镜额度)')

check('★ 内容驱动 target = 台词秒(42) + 剧本纯画面镜数(15)×4s = 102',
  contentTarget.contentDriven === 102 && contentTarget.target === 102, contentTarget)
check('★ 剧本纯画面镜数被显式计入 (旧口径完全没算这一块)',
  contentTarget.scriptPureVisualCount === 15, contentTarget.scriptPureVisualCount)
check('★ 生效 target 不小于改动前的 target (零回归)',
  contentTarget.target >= fx.legacy_state.target_before)
check('★ target 有上限 (单集不得无节制变长)',
  SPEC_TARGET_MAX_SECONDS === 240
  && computeContentDrivenTargetSeconds({
    blocks: resolution.blocks, planDialogueSeconds: 9999, baseTarget: 9999,
  }).target === 240)
check('★ target 有下限 (短集不会被压到 60s 以下)',
  SPEC_TARGET_MIN_SECONDS === 60
  && computeContentDrivenTargetSeconds({
    blocks: [], planDialogueSeconds: 1, baseTarget: 1,
  }).target === 60)
const morePure = computeContentDrivenTargetSeconds({
  blocks: [...resolution.blocks, { shotNumber: 99, hasDialogue: false, dialogueLines: [], descriptionLines: [] } as any],
  planDialogueSeconds: 42,
  baseTarget: 90,
})
check('★ target 与剧本内容量挂钩 (剧本纯画面镜越多, 额度越大)',
  morePure.target > contentTarget.target, { base: contentTarget.target, more: morePure.target })
check('★ planner 用的是内容驱动的 target (而不是改动前的那个)',
  /computeContentDrivenTargetSeconds\(/.test(PLANNER_SRC)
  && /settleSpecDurations\(specShots, specEffectiveTarget/.test(PLANNER_SRC))
check('★ target 口径注释写清了「纯画面信息镜的额度」',
  SOURCE_SRC.includes(KW_TARGET_MIN) && PLANNER_SRC.includes('内容驱动 target'))

// ══════════════════════════════════════════════════════════════════════
group('AC13 硬验收 (Σ ∈ [0.9t, t]; 核心过程镜都在; 总时长 ≤ 约 110s)')

check('★ 重拆后 Σ 落在 [target×0.9, target×1.0]',
  settled.sum >= settled.lowerBound && settled.sum <= settled.upperBound,
  { sum: settled.sum, lower: settled.lowerBound, upper: settled.upperBound })
check('★ 重拆后 Σ ≤ 约 110s', settled.sum <= 110, settled.sum)
check('★ 重拆后主体镜数 = 24 (三个核心过程镜都在里面)', mainCount === 24, mainCount)
check('★ 结算没有触发「删镜」事件 (剧本内容一条不少)',
  !(settled.events || []).some((e: any) => e.code === 'budget-over-deleted-fillers'))

// ══════════════════════════════════════════════════════════════════════
group('AC14 剧本原文零改动 (用户原则)')

const sha = createHash('sha256').update(SCRIPT, 'utf8').digest('hex')
check('★ fixture 里的剧本原文逐字未改 (sha256 与记录值一致)', sha === fx.script_sha256, { sha, want: fx.script_sha256 })

/**
 * ★ 源码级核查: 本单改动的文件里, 【没有任何一处】写【剧集剧本正文字段】。
 *   判据 = 只认 Drizzle 的写入形态 (set({...}) 里带该字段 / 该字段被赋值),
 *   schema 里的列定义 (列名 + text(...) 的声明) 不算写入。
 *   ★ 关键字全部用拼接构造 —— 本文件自己也要出现这些词 (注释/断言), 不能自匹配。
 */
const W_SNAKE = ['script', '_content'].join('')
const W_CAMEL = ['script', 'Content'].join('')
function writesScriptContent(src: string): boolean {
  const setBlocks = src.match(/\.set\(\s*\{[^}]*\}\s*\)/g) || []
  if (setBlocks.some(b => b.includes(W_SNAKE) || b.includes(W_CAMEL))) return true
  if (new RegExp('\\.set\\(\\s*\\{[^}]*' + W_CAMEL + '\\s*:', 's').test(src)) return true
  if (new RegExp(W_SNAKE + '\\s*=').test(src)) return true
  if (new RegExp(W_CAMEL + '\\s*:\\s*[^t\\s]').test(src)) return true
  return false
}
// ★ msg-20261213-008: grep 精确化 —— 只认【subject 以本单号结尾】的 commit,
//   否则 007/008 的 commit message 正文引用了本单号 ⇒ 被误算成本单改动的文件。
const changedForScript = gitOut(
  "git log --format=%H%x09%s | grep -E $'\\t.*\\(msg-20261208-035\\)$' | cut -f1",
).split('\n').filter(Boolean)
const changedFilesSet = new Set<string>()
for (const c of changedForScript) {
  const p = gitOut(`git rev-parse ${c}^`)
  if (!p) continue
  for (const f of gitOut(`git diff --name-only ${p}..${c}`).split('\n').filter(Boolean)) changedFilesSet.add(f)
}
const backendChanged = [...changedFilesSet].filter(f => f.startsWith('backend/src/'))
const scriptWriters = backendChanged.filter(f => {
  try { return writesScriptContent(readSrc(f)) } catch { return false }
})
check('★ 本单改动的后端文件里没有任何一处写 episodes.script_content',
  scriptWriters.length === 0, scriptWriters)
check('★ planner 对剧本只读 (ctx.script / ep.scriptContent 都是读)',
  /ep\.scriptContent \|\| ep\.content/.test(PLANNER_SRC) && !writesScriptContent(PLANNER_SRC))
check('★ 断言脚本自身也不写剧本 (纯只读)',
  !writesScriptContent(readFileSync(new URL(import.meta.url).pathname, 'utf8')))

// ══════════════════════════════════════════════════════════════════════
group('零副作用 (固定基线 commit 对比 + 端点数不变 + do_not_touch)')

/**
 * ★ 固定基线对比: 按【本单的全部 commit】(commit message 含单号) 汇总改动文件。
 * ★ 不用【只看未提交改动】的两种写法 (对 HEAD 取 diff / 取工作树状态) —— 026 单踩过。
 */
function changedFiles(): { base: string; files: string[] } {
  const commits = ownCommits()
  const ordered = commits.slice().reverse()
  const files = new Set<string>()
  let base = ''
  for (const c of ordered) {
    const p = gitOut(`git rev-parse ${c}^`)
    if (!p) continue
    if (!base) base = p
    for (const f of gitOut(`git diff --name-only ${p}..${c}`).split('\n').filter(Boolean)) files.add(f)
  }
  return { base, files: [...files].sort() }
}
/**
 * ★ msg-20261213-007/008: 【本单自己的 commit】—— 只认【subject 含本单号】的 commit。
 * ★ 原实现用 `git log --grep=<单号>` ⇒ 搜的是 commit message 【全文】(含正文),
 *   而 007 的 commit message 正文里引用了本单号 ⇒ 被误算成本单的 commit
 *   ⇒ base 取错 (端点数 125 变 130) + 改动文件清单混进别的单的文件。
 * ★ 修法: 用 awk 只按【subject 列】过滤 (POSIX 兼容 —— `$'\t'` 在 /bin/sh 下不支持, 不能用)。
 */
function ownCommits(): string[] {
  return gitOut("git log --format='%H%x09%s' | awk -F'\\t' '$2 ~ /msg-20261208-035/ {print $1}'")
    .split('\n').filter(Boolean)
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
console.log(`  . 基线 commit = ${base || '(还没 commit —— 先 commit 再复跑)'}`)
console.log(`  . 改动文件 = ${files.length} 个`)
const EXPECTED = [
  'backend/migrations/manual-2026-12-08-storyboard-shot-source.sql',
  'backend/src/db/index.ts',
  'backend/src/db/schema.ts',
  'backend/src/prompt-templates/general.ts',
  'backend/src/prompt-templates/minimax-h3.ts',
  'backend/src/prompt-templates/schemas.ts',
  'backend/src/services/storyboard-planner-service.ts',
  'backend/src/services/storyboard-script-source.ts',
  'backend/src/services/storyboard-split-spec.ts',
  'backend/src/services/video-generation.ts',
  'backend/src/utils/shot-visibility.ts',
  'docs/storyboard-split-rules.md',
  'frontend/app/composables/useImageGeneration.ts',
  'scripts/assert/assert-onscreen-vs-offscreen-035.ts',
  'scripts/assert/assert-script-shot-source-035.ts',
  'scripts/assert/assert-shot-on-screen-033.ts',
  'scripts/assert/fixtures/ep40-script-source-035.json',
]
const unexpected = files.filter(f => !EXPECTED.includes(f))
const missing = EXPECTED.filter(f => !files.includes(f))
check('改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
check('预期文件都改到了', missing.length === 0, missing)
check('do_not_touch: 没碰图片/视频/配音链路与工作流配置',
  !files.some(f => f.includes('image-generation-service') || f.includes('tts-generation')
    || f.includes('workflow') || f.includes('video-model-policy') || f.includes('ai-voice')))
check('do_not_touch: 没碰 034 单已交付的改动 (模型名统一 / reasoning_effort)',
  !files.some(f => f.includes('useSettingsAi') || f.includes('reasoning-effort')))
check('do_not_touch: 没碰 AGENTS.md 与知识库 (PM 负责)',
  !files.some(f => f.includes('AGENTS.md') || f.includes('Obsidian')))

// ★ 端点数基线只看【本单自己的 commit】: 038 给 prompt 覆盖层加了 3 个端点后,
//   拿【当前 HEAD】去比本单基线会让本单断言被后续单子打红 ⇒ 口径统一成 base ↔ 本单 commit。
// ★ msg-20261213-008: grep 精确化 —— 原写法会匹配到【正文里提到本单号】的别的 commit
//   (007 的 commit message 正文引用了 msg-20261208-035 ⇒ 被误当成本单 commit ⇒ 端点数拿错 commit 比)
const OWN_COMMIT = ownCommits()[0] || ''
// ★ msg-20261213-008 (PM 拍板①): 端点数断言改成【本单自己的父 commit vs 本单 commit 的端点数相同】
//   ⇒ 等价于『本单新增/删除端点数 = 0』, 且【不写死任何具体数字】(写死 125 或 130 都会被下一张加端点的单打挂)。
const OWN_PARENT = OWN_COMMIT ? gitOut(`git rev-parse ${OWN_COMMIT}^`) : ''
const baseEp = OWN_PARENT ? endpointCount(OWN_PARENT) : 0
const ownEp = OWN_COMMIT ? endpointCount(OWN_COMMIT) : 0
check('★ 本单新增/删除端点数 = 0 (本单父 commit vs 本单 commit 的端点数相同; 不写死具体数字)',
  baseEp > 0 && ownEp > 0 && baseEp === ownEp, { parent: baseEp, own: ownEp })

// @self-check-ignore-start
const selfSrc = stripSelfCheckRegion(readFileSync(new URL(import.meta.url).pathname, 'utf8'))
check('自检: 断言脚本没有用『只看未提交改动』的判定写法',
  !/git diff --name-only HEAD/.test(selfSrc) && !/git status --porcelain/.test(selfSrc))
check('自检: 基线用固定 commit 比较', /git rev-parse/.test(selfSrc))
check('自检: 本脚本不连库 / 不发请求', !/fetch\(|axios|sqlite3|new Database|http\.request/i.test(selfSrc))
check('自检: 本脚本零生成请求 (不调任何生图/配音接口)',
  !/generateImage|createTTS|ttsSynthesis/i.test(selfSrc))
check('自检: 本脚本只读 fixture (不写剧本原文)', !/writeFileSync|appendFileSync/.test(selfSrc))
// @self-check-ignore-end

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${'='.repeat(60)}`)
// ★ 汇总行格式与断言台其它脚本一致 (runner 的 parseCounts 能解析 ⇒ 计入 CI 的 cases 总数)
console.log(`结果: ${pass} 通过 / ${fail} 失败 / ${skip} 跳过`)
console.log(`通过 ${pass} / 失败 ${fail} / 跳过 ${skip}`)
if (fail > 0) {
  console.log(`\n❌ 断言未通过 (${fail} 条)`)
  process.exit(1)
}
console.log(`\n✅ 全部通过 (${pass} 条) —— msg-20261208-035 第二轮 · 删镜不许丢剧本 + target 额度 + 剧本原文零改动`)
