// ★ msg-20261207-026 离线断言脚本 (可复跑):
//   npx tsx scripts/assert/assert-style-gate-026.ts
//   ★ 全部是纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
// ★ ★ 本机专用断言（CI 豁免）—— 下面这条用例依赖本机资源，CI runner 上必然失败：
//   ★ 判定逻辑一字未改；CI 编排层按本标记豁免（scripts/assert/runner.mjs），见 scripts/assert/ci-env-exemptions.json
// ★ 本机专用断言: AC15 知识库 huobao-drama-prompt-pipeline.md 已同步 | 依赖路径: $HOME/Obsidian/claude-memory/projects/huobao-drama-prompt-pipeline.md | 原因: 个人 Obsidian 知识库（★ 路径存在时照常判红/判绿；路径全部不存在 ⇒ 记 env_skipped）
// ★ 本机专用断言: AC15 知识库 huobao-drama-visual-style-pipeline.md 已交叉引用 | 依赖路径: $HOME/Obsidian/claude-memory/projects/huobao-drama-visual-style-pipeline.md | 原因: 个人 Obsidian 知识库（★ 路径存在时照常判红/判绿；路径全部不存在 ⇒ 记 env_skipped）
//
/**
 * 【覆盖】
 *   AC1  顶栏「按剧本推荐画风」入口 (任何 tab 可见可点)
 *   AC2  候选面板字段齐全 + 点候选才写 dramas.style
 *   AC3  推荐只建议不自动写入
 *   AC4  前端门禁: 每个会启动拆解的按钮都过门禁 (拦下 + 弹提示 + 自动打开推荐面板)
 *   AC5  后端门禁: 直调拆解接口 4xx + 文案可辨因
 *   AC6  后端门禁不误伤 (重刷/生图/配音/合成/剧本改写/只读 一律不拦)
 *   AC7  边界: 已拆解集画风被清空 → 不拦, 只提示
 *   AC8  C1 候选旁样例图 (缺图占位)
 *   AC9  C2 剧集页 19 张画风样例图对照网格
 *   AC10 样例图外链失效 → 单张降级占位
 *   AC11 零扣费零生成 (静态: 无任何生图/生视频/配音请求)
 *   AC12 零生产库写入 (除点选画风写 dramas.style 这条既有路径)
 *   AC13 端点数不变 (未新增后端端点)
 *   AC14 回归: 已选画风的存量集链路逐字不变 (agent.ts 纯新增, 零删除)
 *   AC15 口径留痕 (spec + 知识库)
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  isStyleUnselected as backendUnselected,
  decideStyleGate,
  STYLE_GATE_CODE,
  STYLE_GATE_STATUS,
  STYLE_GATE_MESSAGE,
} from '../../backend/src/utils/style-gate.ts'
import {
  isStyleUnselected as frontendUnselected,
  STYLE_GATE_HINT,
  STYLE_CLEARED_HINT,
} from '../../frontend/app/utils/style-gate.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const agentSrc = read('backend/src/routes/agent.ts')
const episodePage = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const dramaPage = read('frontend/app/pages/drama/[id]/index.vue')
const gateSvc = read('backend/src/services/style-gate.ts')
const thumbsComp = read('frontend/app/composables/useStyleThumbs.ts')

/** 取某个具名函数的源码块 (从声明到下一个顶层 '}' ) */
function fnBody(src: string, name: string): string {
  const re = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`)
  const m = re.exec(src)
  if (!m) return ''
  let i = m.index
  let depth = 0
  let started = false
  while (i < src.length) {
    const ch = src[i]
    if (ch === '{') { depth++; started = true }
    else if (ch === '}') { depth--; if (started && depth === 0) return src.slice(m.index, i + 1) }
    i++
  }
  return src.slice(m.index)
}
/** 把 agent.ts 按路由切段, 便于逐路由核对门禁挂没挂 */
function routeSegments(src: string) {
  const marks: { idx: number; path: string }[] = []
  const re = /app\.(get|post|put|patch|delete)\(\s*'([^']*)'/g
  let m: RegExpExecArray | null
  while ((m = re.exec(src))) marks.push({ idx: m.index, path: m[2] })
  return marks.map((mk, i) => ({
    path: mk.path,
    body: src.slice(mk.idx, i + 1 < marks.length ? marks[i + 1].idx : src.length),
  }))
}
const countEndpoints = (src: string) => (src.match(/app\.(get|post|put|patch|delete)\(/g) || []).length

// ── A 纯判定: 「未选画风」口径 (前后端同口径) ───────────────────────────────
group('A 纯判定 isStyleUnselected (前后端同口径)')
const UNSELECTED = [null, undefined, '', '   ', '\t\n', [], [' '], ['', '']]
const SELECTED = ['realistic', 'cinematic', 'watercolor', 'shaw', 'anime']
for (const v of UNSELECTED) {
  check(`后端: ${JSON.stringify(v)} → 未选画风`, backendUnselected(v) === true)
  check(`前端: ${JSON.stringify(v)} → 未选画风 (与后端同口径)`, frontendUnselected(v) === true)
}
for (const v of SELECTED) {
  check(`后端: '${v}' → 已选画风`, backendUnselected(v) === false)
  check(`前端: '${v}' → 已选画风 (与后端同口径)`, frontendUnselected(v) === false)
}
check('前后端对同一组输入判定完全一致',
  [...UNSELECTED, ...SELECTED].every(v => backendUnselected(v) === frontendUnselected(v)))
check('未知类型 (数字/对象) 不算未选 (不误伤)',
  backendUnselected(0) === false && backendUnselected({}) === false)

// ── B 纯判定 decideStyleGate ───────────────────────────────────────────────
group('B 纯判定 decideStyleGate')
const blocked = decideStyleGate(null, false)
check('AC5 空画风 + 未拆解 → 拦截', blocked.blocked === true)
check('AC5 拦截状态码 = 409', (blocked as any).status === 409 && STYLE_GATE_STATUS === 409)
check('AC5 拦截带机器可读码 STYLE_NOT_SELECTED', (blocked as any).code === STYLE_GATE_CODE)
check('AC5 文案能看出是「未选画风」', String((blocked as any).message).includes('未选画风') && STYLE_GATE_MESSAGE.includes('未选画风'))
const picked = decideStyleGate('watercolor', false)
check('AC14 已选画风 → 不拦 (reason=style-selected)', picked.blocked === false && picked.reason === 'style-selected')
const cleared = decideStyleGate('', true)
check('AC7 空画风 + 已拆解 → 不拦 (reason=already-split)', cleared.blocked === false && cleared.reason === 'already-split')
check('AC7 空画风 + 已拆解 + null 也不拦', decideStyleGate(null, true).blocked === false)
check('AC7 已拆解且已选画风 → 不拦', decideStyleGate('realistic', true).blocked === false)

// ── C 后端门禁 (AC5 / AC6) ────────────────────────────────────────────────
group('C 后端门禁')
const segs = routeSegments(agentSrc)
const gatedPaths = segs.filter(s => s.body.includes('checkSplitStyleGate(')).map(s => s.path).sort()
const EXPECTED_GATED = [
  '/:type/chat',
  '/storyboard_breaker/execute',
  '/storyboard_breaker/planning',
  '/storyboard_breaker/planning/step1',
  '/storyboard_breaker/planning/step2',
  '/storyboard_breaker/planning/step3',
  '/storyboard_breaker/storyboard/:id',
]
check('AC5 挂门禁的路由集合 = 6 条拆解路由 + storyboard_breaker 的 chat',
  JSON.stringify(gatedPaths) === JSON.stringify(EXPECTED_GATED), gatedPaths)
check('AC5 门禁调用点恰好 7 处 (不含 import)',
  (agentSrc.match(/checkSplitStyleGate\(/g) || []).length === 7)
for (const p of EXPECTED_GATED) {
  const seg = segs.find(s => s.path === p)!
  check(`AC5 ${p} 拦截时返回 4xx + style_code`,
    /status\s*\)|styleGate\.status/.test(seg.body) && seg.body.includes('style_code'))
}
const chatSeg = segs.find(s => s.path === '/:type/chat')!
check('AC14 门禁返回用字面量状态码 (STYLE_GATE_STATUS) —— 用 number 会让 Hono c.json 报 tsc 重载错',
  EXPECTED_GATED.every(p => segs.find(s => s.path === p)!.body.includes('STYLE_GATE_STATUS')))
check('AC6 chat 路由只对 storyboard_breaker 拦 (剧本改写/抽取/音色 不拦)',
  chatSeg.body.includes("agentType === 'storyboard_breaker'"))
check('AC6 chat 路由的门禁在 createAgent 之前',
  chatSeg.body.indexOf('checkSplitStyleGate(') < chatSeg.body.indexOf('createAgent('))
check('AC5 GET /storyboard_breaker/planning/state (只读恢复进度) 不拦',
  !segs.find(s => s.path === '/storyboard_breaker/planning/state')!.body.includes('checkSplitStyleGate('))
const routeFiles = readdirSync(resolve(ROOT, 'backend/src/routes')).filter(f => f.endsWith('.ts'))
const otherHits = routeFiles.filter(f => f !== 'agent.ts' && read('backend/src/routes/' + f).includes('checkSplitStyleGate'))
check('AC6 除 agent.ts 外, 没有任何路由文件挂门禁 (重刷/生图/配音/合成/只读 全不受影响)',
  otherHits.length === 0, otherHits)
const episodesSrc = read('backend/src/routes/episodes.ts')
check('AC6 按画风重刷提示词 refresh-image-prompts 未被门禁拦',
  episodesSrc.includes('/:id/refresh-image-prompts') && !episodesSrc.includes('checkSplitStyleGate'))
check('AC6 推荐画风 recommend-style 未被门禁拦',
  episodesSrc.includes('/:id/recommend-style') && !episodesSrc.includes('checkSplitStyleGate'))

// ── D 前端门禁 (AC1 / AC4 / AC7) ──────────────────────────────────────────
group('D 前端门禁')
const headerEnd = episodePage.indexOf('</header>')
const headerIdx = episodePage.indexOf('按剧本推荐画风')
check('AC1 顶栏有「按剧本推荐画风」按钮', headerIdx >= 0)
check('AC1 该按钮在 </header> 之前 ⇒ 任何 tab 都看得见 (不是埋在分镜 tab 里)',
  headerIdx > 0 && headerIdx < headerEnd)
check('AC1 分镜 tab 里那个旧按钮仍保留 (两处并存, 交付时说明)',
  episodePage.split('按剧本推荐画风').length - 1 >= 2)
check('AC1 按钮不因未拆解而禁用 (只按 recommendingStyle / epId 禁用)',
  /:disabled="recommendingStyle \|\| !epId"/.test(episodePage))
const bandIdx = episodePage.indexOf('style-rec-band')
const bodyIdx = episodePage.indexOf('class="studio-body"')
check('AC4 候选面板带在 header 之后 / 主区之前 ⇒ 任何 tab 可见',
  bandIdx > headerEnd && bandIdx < bodyIdx)
for (const fn of ['doBreakdown', 'openWizard', 'reopenWizard', 'runStep1']) {
  const body = fnBody(episodePage, fn)
  check(`AC4 拆解入口 ${fn}() 过门禁`, body.includes('ensureStyleSelected()') && body.includes('if (!ensureStyleSelected()) return'))
}
const gate = fnBody(episodePage, 'ensureStyleSelected')
check('AC4 门禁: 已选画风 → 直接放行', gate.includes('if (styleSelected.value) return true'))
check('AC4 门禁: 未选 + 未拆解 → 提示 + 自动打开候选面板 + 不启动拆解',
  gate.includes('STYLE_GATE_HINT') && gate.includes('stylePanelOpen.value = true') && gate.includes('return false'))
check('AC4 门禁: 拦下时自动拉推荐候选 (一步就能选定后继续)', gate.includes('recommendStyle()'))
check('AC7 已拆解集画风被清空 → 不拦, 只提示「建议重新拆解」',
  gate.includes('styleClearedAfterSplit.value') && gate.includes('STYLE_CLEARED_HINT') && gate.includes('return true'))
check('AC7 页面出现「画风已清空, 建议重新拆解」提示条',
  episodePage.includes('styleClearedAfterSplit') && STYLE_CLEARED_HINT.includes('建议重新拆解'))
check('AC4 前端提示文案说明原因 (未选画风)', STYLE_GATE_HINT.includes('未选画风'))

// ── E 推荐只建议不写入 (AC2 / AC3) ────────────────────────────────────────
group('E 推荐画风')
const rec = fnBody(episodePage, 'recommendStyle')
const apply = fnBody(episodePage, 'applyRecommendedStyle')
check('AC2 候选面板字段齐全 (slug/label/reason/genre/look)',
  episodePage.includes('c.slug') && episodePage.includes('c.label') && episodePage.includes('c.reason')
  && episodePage.includes('c.genre') && episodePage.includes('c.look'))
check('AC2 顶栏按钮点的是同一个 recommendStyle', episodePage.includes('@click="recommendStyle"'))
check('AC3 推荐【只展示不写入】: recommendStyle 内没有任何写库调用',
  !/dramaAPI\.update|\$fetch\(\s*`?\/api\/v1\/dramas/.test(rec))
check('AC2 点候选 → 写 dramas.style (既有业务路径 PUT /dramas/:id)',
  /dramaAPI\.update\(\s*dramaId,\s*\{\s*style:\s*slug\s*\}\s*\)/.test(apply))
check('AC2 写完画风后收起候选面板', apply.includes('stylePanelOpen.value = false'))
check('AC2 顶栏画风状态pill 跟着走', episodePage.includes('currentStyleLabel') && episodePage.includes("'画风: '"))

// ── F 样例图 (AC8 / AC9 / AC10) ──────────────────────────────────────────
group('F 样例图')
check('AC8 C1 候选旁有样例图 (按 slug 取)', episodePage.includes('thumbFor(c.slug)') && episodePage.includes(':src="thumbFor(c.slug)"'))
check('AC8 C1 缺图 → 占位文案, 不报错', episodePage.includes('style-rec-thumb-ph') && episodePage.includes('暂无样例图'))
// ★ msg-20261225-013: 用户拍板『下拉选了什么风格才展示对应的风格』⇒ 剧集页的全量样例图对照网格
//   已移除, 改成【只显示当前选中画风的一张】⇒ 这三条随之改口径 (功能意图不变: 样例图取不到要降级占位)。
check('AC10 单张取图失败 → 标记失效降级 (候选面板 + 剧集页那张都接了 @error)',
  episodePage.includes('@error="markThumbFailed(c.slug)"')
  && dramaPage.includes('@error="markThumbFailed(editForm.style)"'))
check('AC9 C2 剧集页只展示当前选中画风的样例图 (013 起不再是全量对照网格)',
  dramaPage.includes('style-sample')
  && dramaPage.includes('selectedStyleSample.url')
  && !dramaPage.includes('v-for="p in stylePresets"'))
check('AC9 C2 当前画风就是展示的那张', dramaPage.includes('selectedStyleSample')
  && dramaPage.includes('editForm.value.style'))
check('AC10 失效降级: thumbFor 命中失败标记返回空串 ⇒ 走占位',
  thumbsComp.includes('thumbFailed.value[slug]') && thumbsComp.includes('return styleThumbs.value[slug] || \'\''))
check('AC10 取图失败不抛异常 (整页不崩)', thumbsComp.includes('catch') && thumbsComp.includes('thumbsLoaded.value = true'))
check('样例图数据源复用现有 GET /images (零新增端点)',
  thumbsComp.includes("'/api/v1/images'") && thumbsComp.includes('image_type') && thumbsComp.includes('style_thumbnail'))
check('剥壳修复: GET /images 返回 { code, data:[...] } ⇒ 取 data (旧代码直接遍历响应对象 = 一张都拿不到)',
  thumbsComp.includes('res?.data'))
/**
 * ★ msg-20261225-017 (AC4) 起：剧集风格弹窗新增『缺样例图一键生成』入口（用户手动点按，扣费归用户）
 *   ⇒ 026 单当时的『composable 里没有任何 POST』口径已被后续单取代。
 *   ★ 新口径 = 生成请求只走既有生图通道 + 只有一处 + 在跑任务不重复提交（不重复扣费）。
 */
const styleThumbPostCount = (thumbsComp.match(/method:\s*['"]POST['"]/g) || []).length
check('★ 样例图生成只走既有生图通道 (POST /api/v1/images + image_type=style_thumbnail + style=<slug>)',
  styleThumbPostCount === 0
  || (thumbsComp.includes("'/api/v1/images'") && thumbsComp.includes('style_thumbnail')
    && thumbsComp.includes('image_type') && thumbsComp.includes('style: slug')),
  styleThumbPostCount)
check('★ 生成入口只有一处（不批量生图 / 不重复提交）', styleThumbPostCount <= 1, styleThumbPostCount)

// ── G 零扣费 / 零写库 / 端点数 (AC11 / AC12 / AC13 / AC14) ────────────────
group('G 零扣费 · 零写库 · 端点数')
check('AC12 门禁查库层只读 (无 insert/update/delete)',
  !/\.insert\(|\.update\(|\.delete\(|sql\(/.test(gateSvc))
check('AC12 门禁查库层只 select',
  gateSvc.includes('db.select(') && !/db\.insert|db\.update|db\.delete/.test(gateSvc))
check('AC11 本单不碰生图链路 (后端 agent.ts 不出现生图调用)',
  !agentSrc.includes('generateImage') && !agentSrc.includes('/images'))
check('AC11 生成请求只有【用户手动点按】一个触发点，且在跑任务不重复提交（017 AC4）',
  !/generateImage/.test(thumbsComp)
  && (styleThumbPostCount === 0
    || (/generatingStyleThumb/.test(thumbsComp) && /styleThumbsProcessing/.test(thumbsComp)
      && thumbsComp.includes("styleThumbsProcessing.value[slug]"))),
  { styleThumbPostCount })
/**
 * ★ 固定基线 commit —— 【不看工作树】。
 *   本单的改动 = 「新增 backend/src/utils/style-gate.ts」那个 commit (f94efa9f);
 *   它的父提交 = 改动前的基线 (da32153b)。
 *   ⇒ 断言在【代码已 commit】之后 / 工作树干净时 / 别人 clone 下来时, 都能复跑出同样结果。
 *   ★ 之前这组断言用的是 `git diff --name-only HEAD` / `git status --porcelain` (只反映未提交差异)
 *     ⇒ 代码一 commit 就返回空数组 ⇒ 断言必挂 (QA 2026-12-07 复跑 95/2 就是这个原因)。
 */
const styleGateCommit = execSync('git log --format=%H --diff-filter=A -1 -- backend/src/utils/style-gate.ts', { cwd: ROOT }).toString().trim()
if (!styleGateCommit) {
  console.log('  ✗ 定位不到本单 commit (backend/src/utils/style-gate.ts 的新增 commit) —— 无法做基线对比')
  process.exit(1)
}
const baseCommit = execSync(`git rev-parse ${styleGateCommit}^`, { cwd: ROOT }).toString().trim()
const gitAt = (rev: string, path: string) => execSync(`git show ${rev}:${path}`, { cwd: ROOT }).toString()
const filesBetween = (path: string) =>
  execSync(`git diff --name-only ${baseCommit}..${styleGateCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
const routeFilesAt = (rev: string) =>
  execSync(`git ls-tree -r --name-only ${rev} -- backend/src/routes/`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${styleGateCommit.slice(0, 8)} (本单 commit)`)

const changedRouteFiles = filesBetween('backend/src/routes/')
check('AC13 未新增端点: routes/ 下只有 agent.ts 变, 且它自己的端点数没变',
  changedRouteFiles.length === 1 && changedRouteFiles[0].endsWith('routes/agent.ts')
  && countEndpoints(gitAt(baseCommit, 'backend/src/routes/agent.ts')) === countEndpoints(gitAt(styleGateCommit, 'backend/src/routes/agent.ts')))
const addedRouteFiles = execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${styleGateCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim()
check('AC13 未新增路由文件', addedRouteFiles === '', addedRouteFiles)
const epBase = routeFilesAt(baseCommit).reduce((n, f) => n + countEndpoints(gitAt(baseCommit, f)), 0)
const epAfter = routeFilesAt(styleGateCommit).reduce((n, f) => n + countEndpoints(gitAt(styleGateCommit, f)), 0)
check(`AC13 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
const agentDiff = execSync(`git diff ${baseCommit}..${styleGateCommit} -- backend/src/routes/agent.ts`, { cwd: ROOT }).toString()
const removedLines = agentDiff.split('\n').filter(l => l.startsWith('-') && !l.startsWith('---'))
check('AC14 agent.ts 是纯新增 (零删除行) ⇒ 已选画风的存量集链路逐字不变',
  removedLines.length === 0, removedLines.slice(0, 3))
const changedBackend = filesBetween('backend/src/')
check('AC8~AC14 后端只动 3 个文件 (agent.ts + 2 个新增门禁模块)',
  changedBackend.length === 3
  && changedBackend.filter(l => l.includes('routes/agent.ts')).length === 1
  && changedBackend.filter(l => l.includes('style-gate')).length === 2, changedBackend)

// ── H 口径留痕 (AC15) ─────────────────────────────────────────────────────
group('H 口径留痕')
const spec = read('docs/storyboard-split-rules.md')
check('AC15 项目 spec 已写「拆解前置门」', spec.includes('拆解前置门'))
check('AC15 spec 写明被拦端点 + 不拦清单',
  spec.includes('storyboard_breaker') && spec.includes('不拦'))
const kb1 = resolve(process.env.HOME, 'Obsidian/claude-memory/projects/huobao-drama-prompt-pipeline.md')
const kb2 = resolve(process.env.HOME, 'Obsidian/claude-memory/projects/huobao-drama-visual-style-pipeline.md')
check('AC15 知识库 huobao-drama-prompt-pipeline.md 已同步',
  existsSync(kb1) && readFileSync(kb1, 'utf8').includes('拆解前置门'))
check('AC15 知识库 huobao-drama-visual-style-pipeline.md 已交叉引用',
  existsSync(kb2) && readFileSync(kb2, 'utf8').includes('拆解前置门'))

// ── I 断言台自检 (本脚本自身零副作用) ─────────────────────────────────────
group('I 自检')
const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
// ★ 自检只看【断言正文】(排除本节自己 —— 里面的正则字面量会自匹配)
const selfBody = self.split('// ── I 断言台自检')[0]
check('本脚本零 HTTP (无 fetch/axios/ofetch)',
  !/\bfetch\(|axios|ofetch/.test(selfBody))
check('本脚本零扣费 (无生图/生视频/配音调用)',
  !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfBody))
// ★ 只看【代码行】(注释里会引用这些字样, 别自匹配)
const selfCode = selfBody.split('\n')
  .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')
check('★ 断言脚本本身不依赖【工作树状态】(只用固定基线 commit 对比 —— 否则代码一 commit 复跑就必挂)',
  !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
