// ★ msg-20261208-034 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-model-name-unify-034.ts
//   ★ 纯静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1 前端 sanitizer 预设下拉的模型名 = 正式名 MiniMax-M3.1-Flash (旧预览名已停用)
 *   AC2 backend/src + frontend/app + scripts: 旧名【生效取值处】零命中;
 *       注释里若仍有命中, 每命中行必须同行含「历史」二字
 *   AC3 『模型是否支持思考深度控制』的判断行为不变 (宽匹配 m3.1-flash, 正式名与旧名都命中); 只订正注释
 *   AC4 断言脚本自身: 关键字用拼接构造 (不自匹配) + 零 HTTP / 零 DB
 *   AC5 零副作用: 改动范围只在预期清单内 (对固定基线 commit 比较) + 端点数不变
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

// ★ 关键字用拼接构造 ⇒ 本脚本自己不会被 grep 命中 (不自匹配)
const OLD = ['Flash', 'Preview'].join('-')                       // 旧预览名的后缀
const OLD_FULL = ['MiniMax-M3.1', 'Flash', 'Preview'].join('-')  // 旧预览名全名
const NEW_NAME = ['MiniMax-M3.1', 'Flash'].join('-')             // 正式名
const HISTORY = '历史'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  + ${name}`) }
  else { fail++; console.log(`  x ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString().trim() } catch { return '' }
}
/** 递归收集源码文件 (排除 node_modules) */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) { if (name === 'node_modules') continue; walk(p, out) }
    else if (/\.(ts|tsx|vue|js|mjs)$/.test(name)) out.push(p)
  }
  return out
}
/** 只留代码行 (注释行剔掉) —— 用来核对「只改注释」 */
function codeLines(path: string, ref?: string): string {
  const src = ref ? gitOut(`git show ${ref}:${path}`) : readSrc(path)
  return src.split('\n')
    .filter(l => { const t = l.trim(); return t && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') && !t.startsWith('*/') })
    .join('\n')
}

// ══════════════════════════════════════════════════════════════════════
group('AC1 前端 sanitizer 预设模型名')
const settings = readSrc('frontend/app/composables/useSettingsAi.ts')
// ★ 定位【sanitizer 专用预设】那一个块 (文件里另有 label 映射表也叫 sanitizer)
const sanStart = (() => {
  let from = 0
  for (;;) {
    const k = settings.indexOf('sanitizer: {', from)
    if (k < 0) return -1
    const seg = settings.slice(k, k + 600)
    if (seg.includes('deepseek-chat') && seg.includes('api.minimaxi.com')) return k
    from = k + 1
  }
})()
const sanEnd = settings.indexOf('\n    },', sanStart)
const sanBlock = sanStart >= 0 ? settings.slice(sanStart, sanEnd > 0 ? sanEnd : sanStart + 2000) : ''
// ★ 只看 MiniMax 那一条 (同块里还有 deepseek / chatfire 两家, 与本单无关)
const miniLine = sanBlock.split('\n').find(l => l.includes('api.minimaxi.com')) || ''
const sanModels = [...miniLine.matchAll(/models:\s*\[([^\]]*)\]/g)]
  .flatMap(m => m[1].split(',').map(x => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean))
check('AC1 找到前端 sanitizer 预设块', sanStart >= 0 && sanBlock.length > 0)
check('AC1 sanitizer 预设的 MiniMax 条目找到了', miniLine.length > 0)
check('AC1 sanitizer 预设的模型名 = 正式名 MiniMax-M3.1-Flash', sanModels.includes(NEW_NAME), sanModels)
check('AC1 sanitizer 预设不含旧名 (MiniMax-M3 / 旧预览名)',
  !sanModels.some(m => m === 'MiniMax-M3' || m.includes(OLD)), sanModels)
check('AC1 sanitizer 预设的 baseUrl 没动 (api.minimaxi.com)', sanBlock.includes('https://api.minimaxi.com'))
check('AC1 sanitizer 预设的其它两家 (deepseek / chatfire) 没被动',
  sanBlock.includes('deepseek-chat') && sanBlock.includes('chatfire'))

// ══════════════════════════════════════════════════════════════════════
group('AC2 全仓 grep 旧名: 生效取值零命中 + 命中行同行标「历史」')
const hits: Array<{ file: string; line: number; text: string; isComment: boolean }> = []
for (const root of ['backend/src', 'frontend/app', 'scripts']) {
  for (const abs of walk(resolve(ROOT, root))) {
    const rel = abs.replace(ROOT + '/', '')
    readFileSync(abs, 'utf8').split('\n').forEach((text, i) => {
      if (!text.includes(OLD)) return
      const t = text.trim()
      const isComment = t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || t.startsWith('*/')
      hits.push({ file: rel, line: i + 1, text, isComment })
    })
  }
}
const effective = hits.filter(h => !h.isComment)
check('AC2 生效取值处零命中 (旧名只允许出现在注释里)', effective.length === 0,
  effective.map(h => `${h.file}:${h.line}`))
const noHistory = hits.filter(h => !h.text.includes(HISTORY))
check('AC2 每处命中行同行含「历史」二字', noHistory.length === 0,
  noHistory.map(h => `${h.file}:${h.line}: ${h.text.trim().slice(0, 90)}`))
console.log(`  . 全仓命中行共 ${hits.length} 处 (注释 ${hits.length - effective.length} 处 / 代码 ${effective.length} 处)`)

// ══════════════════════════════════════════════════════════════════════
group('AC3 思考深度控制判断: 行为不变, 只订正注释')
// ★ msg-20261208-034 round-2 (AC7): 该判定已抽成共享工具 backend/src/utils/reasoning-effort.ts
//   (判定实现逐字搬过去, 拆解层改成 import, 不许复制第二份) ⇒ 这里改查共享工具 + 确认 planner 没有第二份。
const planner = readSrc('backend/src/services/storyboard-planner-service.ts')
const utilSrc = readSrc('backend/src/utils/reasoning-effort.ts')
const fn = utilSrc.match(/function supportsReasoningEffort[\s\S]*?\n\}/)?.[0] || ''
check('AC3 supportsReasoningEffort 函数体逐字未改 (宽匹配 m3.1-flash)',
  fn.includes("return m.includes('m3.1-flash')"), fn.slice(0, 160))
check('AC3 正式名命中该宽匹配', NEW_NAME.toLowerCase().includes('m3.1-flash'))
check('AC3 历史旧名同样命中 (行为不变)', OLD_FULL.toLowerCase().includes('m3.1-flash'))
check('AC3 注释不再说「仅 <旧名> 支持」', !utilSrc.includes(`仅 ${OLD_FULL} 支持`))
check('AC3 注释已写明正式名', utilSrc.includes(NEW_NAME))
check('AC3 注释标注旧名是历史配置名', utilSrc.includes('历史配置名'))
check('AC3 planner 不再自带第二份判定 (改成 import 共享工具)',
  !/function\s+supportsReasoningEffort/.test(planner)
  && /from\s+'\.\.\/utils\/reasoning-effort\.js'/.test(planner))

// ══════════════════════════════════════════════════════════════════════
group('AC5 零副作用: 改动范围 + 代码行未动 + 端点数')
/**
 * ★ 固定基线对比: 按【本单的全部 commit】(commit message 含单号) 汇总改动文件。
 * ★ 不用【只看未提交改动】的两种写法 (对 HEAD 取 diff / 取工作树状态) —— 026 单踩过。
 */
const COMMITS = gitOut('git log --format=%H --grep=msg-20261208-034').split('\n').filter(Boolean)
function changedFiles(): { base: string; files: string[] } {
  const ordered = COMMITS.slice().reverse()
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
const { base, files } = changedFiles()
console.log(`  . 基线 commit = ${base}`)
console.log(`  . 改动文件 = ${files.length ? files.join(', ') : '(无)'}`)
const EXPECTED = [
  // ★ round-1 (模型名统一)
  'backend/src/services/ai.ts',
  'backend/src/services/storyboard-planner-service.ts',
  'backend/src/utils/prompt-sanitizer.ts',
  'frontend/app/composables/useSettingsAi.ts',
  'scripts/assert/assert-model-name-unify-034.ts',
  // ★ round-2 (AC6~AC12 思考深度控制)
  'backend/src/agents/index.ts',
  'backend/src/utils/reasoning-effort.ts',
  'scripts/assert/assert-reasoning-effort-035.ts',
  'scripts/ab/reasoning-effort-ab.ts',
]
const unexpected = files.filter(f => !EXPECTED.includes(f))
const missing = EXPECTED.filter(f => !files.includes(f))
check('改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
check('预期文件都改到了', missing.length === 0, missing)
// ★ round-2 (AC6~AC10) 改了 ai.ts / prompt-sanitizer.ts / planner 的【代码行】(思考深度控制),
//   所以「round-1 只订正注释」这条结论改成【按 round-1 那次 commit 对比它的父提交】来验 —— 结论永久可复跑。
const round1 = COMMITS.slice().reverse().find(c => gitOut(`git show --stat --name-only ${c}`).includes('useSettingsAi.ts')) || ''
console.log(`  . round-1 commit = ${round1 || '(未找到)'}`)
check('do_not_touch: round-1 的 ai.ts 代码行逐字未改 (只订正注释)',
  !!round1 && codeLines('backend/src/services/ai.ts', round1) === codeLines('backend/src/services/ai.ts', `${round1}^`))
check('do_not_touch: round-1 的 prompt-sanitizer.ts 代码行逐字未改 (只订正注释)',
  !!round1 && codeLines('backend/src/utils/prompt-sanitizer.ts', round1) === codeLines('backend/src/utils/prompt-sanitizer.ts', `${round1}^`))
check('do_not_touch: round-1 的 storyboard-planner-service.ts 代码行逐字未改 (只订正注释)',
  !!round1 && codeLines('backend/src/services/storyboard-planner-service.ts', round1) === codeLines('backend/src/services/storyboard-planner-service.ts', `${round1}^`))
check('do_not_touch: 没碰图片/视频/配音链路与工作流配置',
  !files.some(f => /workflows\.|adapters\/|video-generation|tts|voice|images\.ts/.test(f)))
check('do_not_touch: 没碰 AGENTS.md / 知识库文件',
  !files.some(f => /AGENTS\.md|claude-memory|Obsidian/.test(f)))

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
// ★ 端点数基线只看【本单自己的 commit】: 038 给 prompt 覆盖层加了 3 个端点后,
//   拿【当前 HEAD】去比本单基线会让本单断言被后续单子打红 ⇒ 口径统一成 base ↔ 本单 commit。
const OWN_COMMIT = gitOut('git log --format=%H --grep=msg-20261208-034').split('\n').filter(Boolean)[0] || ''
const baseEp = endpointCount(base)
const ownEp = OWN_COMMIT ? endpointCount(OWN_COMMIT) : 0
check(`端点数与基线一致 (本单 ${ownEp} = 基线 ${baseEp})`, baseEp > 0 && ownEp > 0 && baseEp === ownEp)

// @self-check-ignore-start
const selfSrc = (() => {
  const s = readSrc('scripts/assert/assert-model-name-unify-034.ts')
  const a = s.indexOf('// @self-check-' + 'ignore-start')
  const b = s.indexOf('// @self-check-' + 'ignore-end')
  if (a < 0 || b < 0 || b <= a) return s
  return s.slice(0, a) + '\n' + s.slice(b)
})()
check('自检: 断言脚本没有用【只看未提交改动】的判定写法',
  !/git diff --name-only HEAD/.test(selfSrc) && !/git status --porcelain/.test(selfSrc))
check('自检: 关键字用拼接构造 (不自匹配)', !selfSrc.includes(OLD) && !selfSrc.includes(OLD_FULL))
check('自检: 本脚本不连库 / 不发请求', !/fetch\(|axios|sqlite3|new Database|http\.request/i.test(selfSrc))
// @self-check-ignore-end

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${'='.repeat(60)}`)
console.log(`  通过 ${pass} / 失败 ${fail}`)
console.log('='.repeat(60))
process.exit(fail > 0 ? 1 : 0)
