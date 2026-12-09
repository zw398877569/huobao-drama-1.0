// ★ msg-20261208-036 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-prop-image-no-people-036.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1 提取层口径: 道具 description / prompt 只写道具本体 (不写持有者 / 使用动作 / 人体部位)
 *   AC2 生图层硬约束: 送模型的道具 prompt 带『单个道具 / 无人 / 无手 / 纯色中性背景 / 道具参考图』,
 *                    且【剧集画风 token 必须保留】
 *   AC3 存量可救: 存量带人物的道具 prompt 重跑一次装配 ⇒ 必带无人无手硬约束 (重出图即生效)
 *   AC4 零副作用: 不改 schema / 不改镜级道具关联 / 不改角色·场景·镜头图装配 / 端点数不变
 *   AC5 离线断言 (drama 33 ep40 真实 props.prompt + 真实送模型 prompt 做 fixture)
 *   AC6 零回归自测 (断言台全绿 / tsc 基线一致 / workflow-sync)
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { applyKindConstraint } from '../../backend/src/utils/prompt-sanitizer.ts'
import { composeFinalImagePrompt } from '../../backend/src/utils/visual-style-prompt.ts'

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
const KW_PROP_ONLY = ['只写道具本体'].join('')
const KW_NO_HOLDER = ['不写持有者'].join('')
const KW_HOLDER_NAME = ['持有者角色名'].join('')
const KW_USAGE_VERB = ['使用动作'].join('')
const KW_BODY_PART = ['人体部位'].join('')
const KW_NO_PEOPLE = ['no people'].join('')
const KW_NO_HANDS = ['no hands'].join('')
const KW_NO_PERSON = ['no person'].join('')
const KW_BACKDROP = ['studio backdrop'].join('')
const KW_SINGLE_PROP = ['single prop reference image'].join('')
const KW_EN_HELD = ['hel' + 'd'].join('')
const KW_EN_GRIPPED = ['grip' + 'ped'].join('')
const KW_EN_HAND = ['h' + 'and'].join('')
const KW_EN_SHOULDER = ['should' + 'er'].join('')
const KW_EN_STRUCK = ['str' + 'uck'].join('')
const KW_EN_CARRIED = ['carr' + 'ied'].join('')
const KW_OWNER_FIELD = ['owner_chara' + 'cter'].join('')

const FIXTURE_PATH = 'scripts/assert/fixtures/prop-image-no-people-036.json'
const AGENTS_SRC = readSrc('backend/src/agents/index.ts')
const EXTRACT_SRC = readSrc('backend/src/agents/tools/extract-tools.ts')
const SANITIZER_SRC = readSrc('backend/src/utils/prompt-sanitizer.ts')
// ★ msg-20261208-038 把 kind 硬约束表抽成了独立纯模块 (prompt-sanitizer 仍 import + re-export,
//   产品链路一字未改) ⇒ 约束表的字面量核对改在真正持有它的模块上做。
const KIND_SRC = readSrc('backend/src/utils/image-kind-constraints.ts')
const STYLE_SRC = readSrc('backend/src/utils/visual-style-prompt.ts')

if (!existsSync(resolve(ROOT, FIXTURE_PATH))) {
  console.log(`❌ fixture 缺失: ${FIXTURE_PATH}`)
  process.exit(1)
}
const fx = JSON.parse(readFileSync(resolve(ROOT, FIXTURE_PATH), 'utf8'))
const PROPS: any[] = fx.props
const GEN_PROMPTS: any[] = fx.generated_prompts

/**
 * 持有人 / 人体部位类词
 * ★ 不含 'worn' —— 它同时指『磨损的』和『穿着的』, 误报。
 * ★ 扫描前先剔掉 'hand mirror' (手镜) —— 'mirror' 是道具本身, 'hand' 只是英文习惯说法。
 */
const HOLDER_WORDS = [
  KW_EN_HELD, KW_EN_GRIPPED, KW_EN_HAND, KW_EN_SHOULDER, KW_EN_STRUCK, KW_EN_CARRIED,
  'fingers', 'arms', 'grasped', 'carries', 'wearing',
]

// ══════════════════════════════════════════════════════════════════════
group('AC1 提取层口径 (只写道具本体, 不写持有者)')

check('★ 道具 8 维框架写明【只写道具本体 / 不写持有者】',
  AGENTS_SRC.includes(KW_PROP_ONLY) && AGENTS_SRC.includes(KW_NO_HOLDER))
check('★ 三类禁止项都写进了提取口径 (持有者角色名 / 使用动作 / 人体部位)',
  AGENTS_SRC.includes(KW_HOLDER_NAME) && AGENTS_SRC.includes(KW_USAGE_VERB) && AGENTS_SRC.includes(KW_BODY_PART))
check('★ 提取自检清单有对应的一条 (逐条可核对)',
  /9\).*只写道具本体|9\).*持有者/s.test(AGENTS_SRC))
check('★ 硬性约束区有禁止行 (违反 = 提取作废)',
  /禁止在道具的 description \/ prompt 里写持有者/.test(AGENTS_SRC))
check('★ 工具 schema 的 description / prompt 字段注释带了同样口径',
  EXTRACT_SRC.includes(KW_PROP_ONLY) && EXTRACT_SRC.includes(KW_NO_HOLDER))
check('★ 工具 description 里写明 THE PROP OBJECT ONLY',
  EXTRACT_SRC.includes('THE PROP OBJECT ONLY'))
check('★ 零回归: owner_character 归属字段照旧必填 (这条新规则不许把道具变成无主道具)',
  /原则 3【owner_character 必填】/.test(AGENTS_SRC)
  && EXTRACT_SRC.includes('must declare an owner_character')
  && AGENTS_SRC.includes('owner_character 字段照旧按原则 3 填'))

// 现象复现: 存量的 props.prompt 里确实带持有人 / 人体部位 (否则下面的断言是空跑)
/** 扫描用文本: 剔掉已知假阳性 ('hand mirror' = 手镜) */
function scanText(s: string): string {
  return String(s || '').toLowerCase().replace(/hand[ -]mirror/g, 'mirror')
}
const withHolder = PROPS.filter(p => HOLDER_WORDS.some(w => scanText(p.prompt).includes(w)))
check('★ 现象复现: 存量道具 prompt 里确实带持有人 / 人体部位词 (fixture 非空)',
  withHolder.length >= 3, withHolder.map(p => p.id))
check('★ 现象复现: 6 个道具里【有带人的也有不带人的】(与生产对照一致)',
  withHolder.length > 0 && withHolder.length < PROPS.length,
  { 带人: withHolder.map(p => p.id), 不带人: PROPS.filter(p => !withHolder.includes(p)).map(p => p.id) })

// ══════════════════════════════════════════════════════════════════════
group('AC2 生图层硬约束 (单个道具 / 无人 / 无手 / 纯色中性背景 / 道具参考图)')

check('★ kind 硬约束表里的 prop 有硬约束 (不再是空串)',
  /prop:\s*',/.test(KIND_SRC) && !/prop:\s*''/.test(KIND_SRC))
check('★ 产品链路未分叉: prompt-sanitizer 仍从 kind-constraints 模块 import + re-export 同一函数',
  /import \{[^}]*applyKindConstraint[^}]*\} from '\.\/image-kind-constraints\.js'/.test(SANITIZER_SRC)
  && /export \{[^}]*applyKindConstraint[^}]*\} from '\.\/image-kind-constraints\.js'/.test(SANITIZER_SRC))
check('★ prop kind 的 LLM 分支规则也写了 (改写阶段就剥掉持有人)',
  /prop:\s*\[/.test(SANITIZER_SRC))

// 对真实送模型 prompt 逐条跑一次装配
let allConstrained = true
let allStyleKept = true
const detail: any[] = []
for (const g of GEN_PROMPTS) {
  const constrained = applyKindConstraint(g.prompt, 'prop')
  const hasConstraint = constrained.includes(KW_SINGLE_PROP)
    && constrained.includes(KW_NO_PEOPLE)
    && constrained.includes(KW_NO_HANDS)
    && constrained.includes(KW_NO_PERSON)
    && constrained.includes(KW_BACKDROP)
  const composed = composeFinalImagePrompt({
    style: fx.drama_style,
    assetKind: 'prop',
    subject: constrained,
  })
  const styleKept = composed.tokens.length > 0 && composed.prompt.includes(composed.tokens[0])
  if (!hasConstraint) allConstrained = false
  if (!styleKept) allStyleKept = false
  detail.push({ id: g.id, prop: g.prop_name, hasConstraint, styleKept })
}
check('★ AC5①: 6 条真实送模型 prompt 逐条加约束后【必带无人无手硬约束】',
  allConstrained, detail)
check('★ AC2③/AC4: 道具 prompt 仍带剧集画风 token (加约束后画风不被挤掉)',
  allStyleKept, detail)
check('★ 画风 token 是【前置】的 (在道具主体之前)',
  (() => {
    const c = composeFinalImagePrompt({
      style: fx.drama_style, assetKind: 'prop',
      subject: applyKindConstraint(GEN_PROMPTS[0].prompt, 'prop'),
    })
    return c.tokens.length > 0 && c.prompt.indexOf(c.tokens[0]) < c.prompt.indexOf('single prop reference image')
  })())
check('★ 幂等: 约束不会被重复追加 (applyKindConstraint 再跑一次结果不变)',
  applyKindConstraint(applyKindConstraint(GEN_PROMPTS[0].prompt, 'prop'), 'prop')
    === applyKindConstraint(GEN_PROMPTS[0].prompt, 'prop'))

// ══════════════════════════════════════════════════════════════════════
group('AC3 存量可救 (重出图即生效, 本单不自动重出)')

const recovered = PROPS.map(p => {
  const final = applyKindConstraint(p.prompt || p.description || p.name, 'prop')
  return {
    id: p.id,
    name: p.name,
    hadHolder: HOLDER_WORDS.some(w => scanText(p.prompt).includes(w)),
    hasConstraint: final.includes(KW_NO_PEOPLE) && final.includes(KW_NO_HANDS),
  }
})
check('★ 存量 6 个道具重出图时都会带上无人无手硬约束 (不用改库里的旧 prompt)',
  recovered.every(r => r.hasConstraint), recovered)
check('★ 其中带人的那几个 (111 折扇 / 112 更灯 / 113 梆子) 确实原先带人、现在被约束住',
  recovered.filter(r => r.hadHolder).length === 3
  && recovered.filter(r => r.hadHolder).every(r => r.hasConstraint), recovered.filter(r => r.hadHolder))

// ══════════════════════════════════════════════════════════════════════
group('AC4 零副作用 (不改 schema / 不改关联 / 不改角色·场景·镜头装配)')

/**
 * ★ 固定基线对比: 按【本单的全部 commit】(commit message 含单号) 汇总改动文件。
 * ★ 不用【只看未提交改动】的两种写法 (对 HEAD 取 diff / 取工作树状态) —— 026 单踩过。
 */
function changedFiles(): { base: string; files: string[] } {
  const commits = gitOut('git log --format=%H --grep=msg-20261208-036').split('\n').filter(Boolean)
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
console.log(`  . 改动文件 = ${files.length ? files.join(', ') : '(无)'}`)
const EXPECTED = [
  'backend/src/agents/index.ts',
  'backend/src/agents/tools/extract-tools.ts',
  'backend/src/utils/prompt-sanitizer.ts',
  'scripts/assert/assert-prop-image-no-people-036.ts',
  'scripts/assert/fixtures/prop-image-no-people-036.json',
]
const unexpected = files.filter(f => !EXPECTED.includes(f))
const missing = EXPECTED.filter(f => !files.includes(f))
check('改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
check('预期文件都改到了', missing.length === 0, missing)
check('do_not_touch: 没改 DB schema / 加列',
  !files.some(f => f.includes('db/schema') || f.includes('db/index') || f.includes('migrations')))
check('do_not_touch: 没碰镜级道具关联判定 (storyboard_props)',
  !files.some(f => f.includes('storyboard-prop-association')))
check('do_not_touch: 没碰角色图 / 场景图 / 镜头首尾帧图的 prompt 装配链路',
  !files.some(f => f.includes('routes/characters') || f.includes('routes/scenes') || f.includes('routes/images')
    || f.includes('useImageGeneration') || f.includes('video-generation')))
check('do_not_touch: 没碰画风 token 体系 (VISUAL_STYLES / styleWordLexicon / 画风缩略图)',
  !files.some(f => f.includes('visual-style-prompt') || f.includes('style-presets') || f.includes('stylePresets')))
// ★ 只看代码文件 (scripts/ 下的断言与 fixture 不算产品代码)
const codeFiles = files.filter(f => !f.startsWith('scripts/'))
check('do_not_touch: 没碰拆解链路 (step1/step2/step3) 与剧本',
  !codeFiles.some(f => f.includes('storyboard-planner') || f.includes('storyboard-split-spec')
    || f.includes('storyboard-script-source') || f.includes('script')))
check('do_not_touch: 没碰 035 单已交付的改动 (删镜保护 / 来源标注)',
  !files.some(f => f.includes('storyboard-split-spec') || f.includes('storyboard-script-source')))

// ★ 端点数基线只看【本单自己的 commit】: 038 给 prompt 覆盖层加了 3 个端点后,
//   拿【当前 HEAD】去比本单基线会让本单断言被后续单子打红 ⇒ 口径统一成 base ↔ 本单 commit。
const OWN_COMMIT = gitOut('git log --format=%H --grep=msg-20261208-036').split('\n').filter(Boolean)[0] || ''
const baseEp = endpointCount(base)
const ownEp = OWN_COMMIT ? endpointCount(OWN_COMMIT) : 0
check(`端点数与基线一致 (本单 ${ownEp} = 基线 ${baseEp})`, baseEp > 0 && ownEp > 0 && baseEp === ownEp)

// 角色 / 场景 / 镜头 的 kind 约束逐字未动 (只升级 prop)
check('★ 零回归: character / scene 的 kind 硬约束仍在, shot / grid 仍未加 (本单只动 prop)',
  /character:\s*', plain neutral seamless studio backdrop/.test(KIND_SRC)
  && /scene:\s*', empty environment/.test(KIND_SRC)
  && /shot:\s*''/.test(KIND_SRC)
  && /grid:\s*''/.test(KIND_SRC))
check('★ 零回归: 画风层 composeFinalImagePrompt 未被改',
  !files.some(f => f.includes('visual-style-prompt')) && STYLE_SRC.includes('assetKind === \'prop\''))

// @self-check-ignore-start
const selfSrc = stripSelfCheckRegion(readFileSync(new URL(import.meta.url).pathname, 'utf8'))
check('自检: 断言脚本没有用『只看未提交改动』的判定写法',
  !/git diff --name-only HEAD/.test(selfSrc) && !/git status --porcelain/.test(selfSrc))
check('自检: 基线用固定 commit 比较', /git rev-parse/.test(selfSrc))
check('自检: 本脚本不连库 / 不发请求', !/fetch\(|axios|sqlite3|new Database|http\.request/i.test(selfSrc))
check('自检: 本脚本零生成请求 (不调任何生图/配音接口)',
  !/generateImage\(|createTTS|ttsSynthesis/.test(selfSrc))
check('自检: 本脚本只读 fixture (不改任何数据)', !/writeFileSync|appendFileSync/.test(selfSrc))
// @self-check-ignore-end

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${'='.repeat(60)}`)
console.log(`通过 ${pass} / 失败 ${fail} / 跳过 ${skip}`)
if (fail > 0) {
  console.log(`\n❌ 断言未通过 (${fail} 条)`)
  process.exit(1)
}
console.log(`\n✅ 全部通过 (${pass} 条) —— msg-20261208-036 道具参考图不带出人物`)
