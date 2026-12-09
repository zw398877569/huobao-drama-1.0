// ★ msg-20261208-034 round-2 (AC6~AC10) 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-reasoning-effort-035.ts
//   ★ 纯静态 + 纯函数核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//   ★ 固定基线 commit 对比 (不用 git diff HEAD / git status --porcelain —— 026 单踩过)
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  REASONING_EFFORT_VALUES,
  REASONING_EFFORT_BY_CHAIN,
  supportsReasoningEffort,
  resolveReasoningEffort,
  applyReasoningEffort,
  isParameterRejectedStatus,
  fetchWithReasoningEffortFallback,
} from '../../backend/src/utils/reasoning-effort.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  + ${name}`) }
  else { fail++; console.log(`  x ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url)).replace(/\/+$/, '')
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString().trim() } catch { return '' }
}
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = resolve(dir, name)
    if (statSync(p).isDirectory()) { if (name === 'node_modules') continue; walk(p, out) }
    else if (/\.(ts|tsx|vue|js|mjs)$/.test(name)) out.push(p)
  }
  return out
}
/** 剔掉注释行 (只留代码行) —— 用来判定「字段还在不在代码里」 */
function codeOnly(src: string): string {
  return src.split('\n')
    .filter(l => { const t = l.trim(); return t && !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') && !t.startsWith('*/') })
    .join('\n')
}
function codeLinesOf(path: string): string { return codeOnly(readSrc(path)) }

// ★ 关键字用拼接构造 ⇒ 本脚本自己不会被 grep 命中 (不自匹配)
const EXTRA_BODY = ['extra', 'body'].join('_')
const REASONING = ['reason', 'ing'].join('')
const ENABLED = ['enab', 'led'].join('')
const THINKING = ['think', 'ing'].join('')
const OUTPUT_CFG = ['output', 'config'].join('_')

const CALL_SITES = [
  { path: 'backend/src/agents/index.ts', chain: 'agent', label: 'agents 主循环' },
  { path: 'backend/src/utils/prompt-sanitizer.ts', chain: 'promptSanitizer', label: '生图 prompt 去敏改写' },
  { path: 'backend/src/services/ai.ts', chain: 'promptTranslation', label: 'prompt 翻译对齐' },
  { path: 'backend/src/services/storyboard-planner-service.ts', chain: 'storyboardPlanner', label: '拆解 planner' },
]

// ══════════════════════════════════════════════════════════════════════
group('AC6 4 处假字段全部删除 (那个假 reasoning 组合不再发出)')
for (const site of CALL_SITES) {
  const code = codeLinesOf(site.path)
  check(`AC6 ${site.label}: 代码里没有 ${EXTRA_BODY}`, !code.includes(EXTRA_BODY), site.path)
  check(`AC6 ${site.label}: 代码里没有 ${REASONING}: { ${ENABLED}: ... }`,
    !new RegExp(`${REASONING}\\s*:\\s*\\{[^}]*${ENABLED}`).test(code), site.path)
}
// ★ 全仓扫一遍: 任何文件 (含脚本) 的【代码行】里都不许再有 extra_body + reasoning
const repoHits: string[] = []
for (const root of ['backend/src', 'frontend/app', 'scripts']) {
  for (const abs of walk(resolve(ROOT, root))) {
    const rel = abs.replace(ROOT + '/', '')
    // ★ A/B 对照脚本例外: 它【故意】在「改前」分支里拼出旧请求体做对照, 不算生产代码残留
    if (rel === 'scripts/ab/reasoning-effort-ab.ts') continue
    const code = codeOnly(readFileSync(abs, 'utf8'))
    if (code.includes(EXTRA_BODY) && new RegExp(`${REASONING}\\s*:\\s*\\{[^}]*${ENABLED}`).test(code)) repoHits.push(rel)
  }
}
check('AC6 全仓代码行里零处「假字段 (extra body + reasoning) 组合」', repoHits.length === 0, repoHits)
const abSrc = readSrc('scripts/ab/reasoning-effort-ab.ts')
check('AC6 A/B 脚本里的旧请求体只出现在「改前」分支',
  new RegExp(`variant === 'before'[\\s\\S]{0,240}\\${EXTRA_BODY}`).test(abSrc))
// ★ 共享工具本身确实会把它剥掉 (运行时行为)
const stripped = applyReasoningEffort(
  { model: 'MiniMax-M3.1-Flash', [EXTRA_BODY]: { [REASONING]: { [ENABLED]: false } } } as any,
  { model: 'MiniMax-M3.1-Flash', tier: 'low' },
) as any
check('AC6 共享工具会剥掉那个假字段 (extra body + reasoning)', stripped[EXTRA_BODY] === undefined, Object.keys(stripped))

// ══════════════════════════════════════════════════════════════════════
group('AC7 按模型家族门控 + 档位白名单 + 禁发字段')
check('AC7 正式名支持', supportsReasoningEffort('MiniMax-M3.1-Flash') === true)
check('AC7 正式名 (大小写/空格容错) 支持', supportsReasoningEffort('  minimax-m3.1-flash ') === true)
check('AC7 老模型 MiniMax-M3 不支持', supportsReasoningEffort('MiniMax-M3') === false)
check('AC7 空值不支持', supportsReasoningEffort(undefined) === false && supportsReasoningEffort(null) === false && supportsReasoningEffort('') === false)
check('AC7 档位 low 解析为 low', resolveReasoningEffort('MiniMax-M3.1-Flash', 'low') === 'low')
check('AC7 档位 xhigh 解析为 xhigh', resolveReasoningEffort('MiniMax-M3.1-Flash', 'xhigh') === 'xhigh')
check('AC7 档位 max 解析为 max', resolveReasoningEffort('MiniMax-M3.1-Flash', 'max') === 'max')
check('AC7 禁发 none', resolveReasoningEffort('MiniMax-M3.1-Flash', 'none') === undefined)
check('AC7 禁发 disabled', resolveReasoningEffort('MiniMax-M3.1-Flash', 'disabled') === undefined)
check(`AC7 禁发 ${THINKING}.disabled`, resolveReasoningEffort('MiniMax-M3.1-Flash', `${THINKING}.disabled`) === undefined)
check(`AC7 禁发 ${OUTPUT_CFG}.effort`, resolveReasoningEffort('MiniMax-M3.1-Flash', `${OUTPUT_CFG}.effort`) === undefined)
check('AC7 模型不支持时不发档位', resolveReasoningEffort('MiniMax-M3', 'low') === undefined)
check('AC7 档位白名单 = low/medium/high/xhigh/max',
  JSON.stringify(REASONING_EFFORT_VALUES) === JSON.stringify(['low', 'medium', 'high', 'xhigh', 'max']))

// ★ 禁发字段: 共享工具会把 body.thinking / body.output_config 剥掉 (官方会 400)
const cleaned = applyReasoningEffort(
  { model: 'x', [THINKING]: { type: 'disabled' }, [OUTPUT_CFG]: { effort: 'low' } } as any,
  { model: 'MiniMax-M3.1-Flash', tier: 'low' },
) as any
check(`AC7 剥掉 body.${THINKING}`, cleaned[THINKING] === undefined)
check(`AC7 剥掉 body.${OUTPUT_CFG}`, cleaned[OUTPUT_CFG] === undefined)
check('AC7 顶层 reasoning_effort 落在请求体顶层', (cleaned as any).reasoning_effort === 'low', Object.keys(cleaned))

// ★ 只有一份判定 (AC7: 不许复制第二份)
let defCount = 0
const defFiles: string[] = []
for (const abs of walk(resolve(ROOT, 'backend/src'))) {
  const rel = abs.replace(ROOT + '/', '')
  if (/function\s+supportsReasoningEffort/.test(readFileSync(abs, 'utf8'))) { defCount++; defFiles.push(rel) }
}
check('AC7 supportsReasoningEffort 全仓只定义一次', defCount === 1, defFiles)
const plannerSrc = readSrc('backend/src/services/storyboard-planner-service.ts')
check('AC7 planner 不再自带本地副本 (改成 import)',
  !/function\s+supportsReasoningEffort/.test(plannerSrc) && /from\s+'..\/utils\/reasoning-effort\.js'/.test(plannerSrc))
const plannerCode = codeOnly(plannerSrc)
check('AC7 planner 用的是共享工具的 resolveReasoningEffort',
  plannerCode.includes('resolveReasoningEffort(') && !/supportsReasoningEffort\s*\(/.test(plannerCode))

// ══════════════════════════════════════════════════════════════════════
group('AC8 各链路档位')
check('AC8 agents 主循环 = low', REASONING_EFFORT_BY_CHAIN.agent === 'low', REASONING_EFFORT_BY_CHAIN.agent)
check('AC8 生图去敏改写 = low', REASONING_EFFORT_BY_CHAIN.promptSanitizer === 'low')
check('AC8 prompt 翻译对齐 = low', REASONING_EFFORT_BY_CHAIN.promptTranslation === 'low')
check('AC8 storyboard-planner 保持 medium', REASONING_EFFORT_BY_CHAIN.storyboardPlanner === 'medium')
for (const site of CALL_SITES) {
  const code = codeLinesOf(site.path)
  check(`AC8 ${site.label} 用共享档位表 ${site.chain}`,
    code.includes(`REASONING_EFFORT_BY_CHAIN.${site.chain}`), site.path)
}
check('AC8 planner 没有被改成 low (保持原档位)',
  !/REASONING_EFFORT_BY_CHAIN\.storyboardPlanner\s*=\s*'low'/.test(readSrc('backend/src/utils/reasoning-effort.ts')))

// ══════════════════════════════════════════════════════════════════════
group('AC9 agent max_tokens 下限 16384 → 8192')
const agentSrc = readSrc('backend/src/agents/index.ts')
check('AC9 AGENT_MIN_MAX_TOKENS = 8192', /export const AGENT_MIN_MAX_TOKENS = 8192/.test(agentSrc))
check('AC9 agentMaxTokens 用的是这个下限',
  /AGENT_MIN_MAX_TOKENS/.test(agentSrc) && /Math\.max\([^)]*AGENT_MIN_MAX_TOKENS/.test(agentSrc))
check('AC9 agents 代码里不再有 16384', !codeOnly(agentSrc).includes('16384'))
check('AC9 请求体仍带 max_tokens (agentMaxTokens)', codeOnly(agentSrc).includes('body.max_tokens = agentMaxTokens'))

// ══════════════════════════════════════════════════════════════════════
async function main() {
  group('AC10 4xx 自动重试一次 (不带 reasoning_effort)')
  function fakeResp(status: number) {
    return { ok: status >= 200 && status < 300, status, json: async () => ({}), text: async () => '' } as any
  }
  function fakeFetch(responses: number[]) {
    const calls: Array<Record<string, any>> = []
    let i = 0
    const impl = (async (_url: any, init: any) => {
      calls.push(JSON.parse(String(init?.body ?? '{}')))
      const status = responses[Math.min(i, responses.length - 1)]
      i++
      return fakeResp(status)
    }) as any
    return { impl, calls }
  }
  {
    const { impl, calls } = fakeFetch([400, 200])
    const r = await fetchWithReasoningEffortFallback(impl, 'http://x/v1/chat/completions', {}, { model: 'MiniMax-M3.1-Flash' }, { model: 'MiniMax-M3.1-Flash', tier: 'low' })
    check('AC10 4xx ⇒ 恰好发 2 次 (上限 1 次重试)', calls.length === 2, calls.length)
    check('AC10 第 1 次带 reasoning_effort', calls[0]?.reasoning_effort === 'low')
    check('AC10 第 2 次【不带】reasoning_effort', calls[1]?.reasoning_effort === undefined)
    check('AC10 重试后成功 (status 200)', r.resp.status === 200 && r.retriedWithoutEffort === true)
  }
  {
    const { impl, calls } = fakeFetch([200])
    const r = await fetchWithReasoningEffortFallback(impl, 'http://x', {}, { model: 'MiniMax-M3.1-Flash' }, { model: 'MiniMax-M3.1-Flash', tier: 'low' })
    check('AC10 一次成功 ⇒ 只发 1 次', calls.length === 1, calls.length)
    check('AC10 一次成功 ⇒ 未触发重试', r.retriedWithoutEffort === false)
  }
  {
    // 模型不支持 ⇒ 根本没发 reasoning_effort ⇒ 不该重试 (避免把参数问题与其它 4xx 混在一起)
    const { impl, calls } = fakeFetch([400, 200])
    await fetchWithReasoningEffortFallback(impl, 'http://x', {}, { model: 'MiniMax-M3' }, { model: 'MiniMax-M3', tier: 'low' })
    check('AC10 模型不支持 (没发该参数) ⇒ 不重试', calls.length === 1, calls.length)
  }
  {
    const { impl, calls } = fakeFetch([429, 200])
    const r = await fetchWithReasoningEffortFallback(impl, 'http://x', {}, { model: 'MiniMax-M3.1-Flash' }, { model: 'MiniMax-M3.1-Flash', tier: 'low' })
    check('AC10 429 (限流) 不算参数被拒 ⇒ 不重试', calls.length === 1 && r.retriedWithoutEffort === false, calls.length)
  }
  {
    const { impl, calls } = fakeFetch([500, 200])
    const r = await fetchWithReasoningEffortFallback(impl, 'http://x', {}, { model: 'MiniMax-M3.1-Flash' }, { model: 'MiniMax-M3.1-Flash', tier: 'low' })
    check('AC10 5xx 不算参数被拒 ⇒ 不重试', calls.length === 1 && r.retriedWithoutEffort === false, calls.length)
  }
  {
    const { impl, calls } = fakeFetch([400, 400])
    const r = await fetchWithReasoningEffortFallback(impl, 'http://x', {}, { model: 'MiniMax-M3.1-Flash' }, { model: 'MiniMax-M3.1-Flash', tier: 'low' })
    check('AC10 两次都 4xx ⇒ 仍只发 2 次 (交回调用方回退链)', calls.length === 2 && r.resp.status === 400, calls.length)
  }
  check('AC10 参数被拒状态 = 400/404/405/415/422',
    [400, 404, 405, 415, 422].every(isParameterRejectedStatus)
    && ![401, 403, 408, 429, 500, 502, 503].some(isParameterRejectedStatus))
  // ★ 各调用点真的用了这个共享重试封装
  for (const site of CALL_SITES) {
    const code = codeLinesOf(site.path)
    check(`AC10 ${site.label} 走共享 4xx 重试封装`, code.includes('fetchWithReasoningEffortFallback('), site.path)
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC12 零副作用: 改动范围 + 端点数')
  function changedFiles(): { base: string; files: string[] } {
    const commits = gitOut('git log --format=%H --grep=msg-20261208-034').split('\n').filter(Boolean)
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
  const { base, files } = changedFiles()
  console.log(`  . 基线 commit = ${base}`)
  console.log(`  . 改动文件 = ${files.length ? files.join(', ') : '(无)'}`)
  const EXPECTED = [
    'backend/src/agents/index.ts',
    'backend/src/services/ai.ts',
    'backend/src/services/storyboard-planner-service.ts',
    'backend/src/utils/prompt-sanitizer.ts',
    'backend/src/utils/reasoning-effort.ts',
    'frontend/app/composables/useSettingsAi.ts',
    'scripts/assert/assert-model-name-unify-034.ts',
    'scripts/assert/assert-reasoning-effort-035.ts',
    'scripts/ab/reasoning-effort-ab.ts',
  ]
  const unexpected = files.filter(f => !EXPECTED.includes(f))
  const missing = EXPECTED.filter(f => !files.includes(f))
  check('改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
  check('预期文件都改到了', missing.length === 0, missing)
  check('do_not_touch: 没碰图片/视频/配音链路与工作流配置',
    !files.some(f => /workflows\.|adapters\/|video-generation|tts|voice|images\.ts/.test(f)))
  check('do_not_touch: 没碰 AGENTS.md / 知识库文件',
    !files.some(f => /AGENTS\.md|claude-memory|Obsidian/.test(f)))
  check('do_not_touch: 没碰 DB schema / 迁移脚本',
    !files.some(f => /migrations?\/|\.sql$/.test(f)))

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
  check('共享工具是纯函数 (零 import / 不连库)', !/^\s*import\s/m.test(readSrc('backend/src/utils/reasoning-effort.ts')))

  // @self-check-ignore-start
  const selfSrc = (() => {
    const s = readSrc('scripts/assert/assert-reasoning-effort-035.ts')
    const a = s.indexOf('// @self-check-' + 'ignore-start')
    const b = s.indexOf('// @self-check-' + 'ignore-end')
    if (a < 0 || b < 0 || b <= a) return codeOnly(s)
    return codeOnly(s.slice(0, a) + '\n' + s.slice(b))
  })()
  check('自检: 断言脚本没有用【只看未提交改动】的判定写法',
    !/git diff --name-only HEAD/.test(selfSrc) && !/git status --porcelain/.test(selfSrc))
  check('自检: 关键字用拼接构造 (不自匹配)', !selfSrc.includes(EXTRA_BODY) && !selfSrc.includes(ENABLED))
  check('自检: 本脚本不连库 / 不发真实请求',
    !/await fetch\(|axios|sqlite3|new Database|http\.request/i.test(selfSrc))
  // @self-check-ignore-end

  // ══════════════════════════════════════════════════════════════════════
  console.log(`\n${'='.repeat(60)}`)
  console.log(`  通过 ${pass} / 失败 ${fail}`)
  console.log('='.repeat(60))

}
main().then(() => { process.exit(fail > 0 ? 1 : 0) }).catch((e) => { console.error(e); process.exit(1) })
