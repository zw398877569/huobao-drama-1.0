// ★ qa-20261209-001 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-episode-step-persist-qa-20261209-001.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1  『刷新不改变当前步骤』这条不变量 (源码级: 刷新路径里不得再无条件改写当前步骤)
 *   AC2  『首次加载按进度定位』的行为不变 (5 档定位逐条验死)
 *   AC3  『拆解完成后落到分镜』保留
 *   AC4  本单只改前端 (基线 commit 对比: backend/ 零改动 + 端点数不变)
 *   AC5  断言脚本自身不用『只看未提交改动』的判定写法 (基线用固定 commit 比较); 不连库 / 不发请求
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  locateEpisodeStepByProgress,
  EPISODE_STEP_RAW,
  EPISODE_STEP_REWRITE,
  EPISODE_STEP_EXTRACT,
  EPISODE_STEP_VOICE,
  EPISODE_STEP_STORYBOARD,
} from '../../frontend/app/utils/episode-step-locate.ts'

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
  try { return execSync(cmd, { cwd: ROOT, maxBuffer: 8 * 1024 * 1024 }).toString().trim() } catch { return '' }
}

const PAGE = 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue'
const AGENTS = 'frontend/app/composables/useEpisodeAgents.ts'
const UTIL = 'frontend/app/utils/episode-step-locate.ts'
const PAGE_SRC = readSrc(PAGE)
const AGENTS_SRC = readSrc(AGENTS)

/** 取一段函数体 (花括号配对) —— 不用正则硬啃嵌套 */
function funcBody(src: string, header: string): string {
  const i = src.indexOf(header)
  if (i < 0) return ''
  // ★ 先跳过参数列表 —— 形参里可能有 { locate?: boolean } 这种带花括号的类型字面量
  let k = src.indexOf('(', i)
  if (k < 0) return ''
  let pdepth = 0
  for (; k < src.length; k++) {
    if (src[k] === '(') pdepth++
    else if (src[k] === ')') { pdepth--; if (pdepth === 0) { k++; break } }
  }
  const open = src.indexOf('{', k)
  if (open < 0) return ''
  let depth = 0
  for (let m = open; m < src.length; m++) {
    if (src[m] === '{') depth++
    else if (src[m] === '}') { depth--; if (depth === 0) return src.slice(open + 1, m) }
  }
  return ''
}

/** 自检不自杀: 本段自己声明了那些关键词 ⇒ 自检时先把本段剥掉, 不自匹配。 */
function stripSelfCheckRegion(src: string): string {
  const s = src.indexOf('// @self-check-' + 'ignore-start')
  const e = src.indexOf('// @self-check-' + 'ignore-end')
  if (s < 0 || e < 0 || e <= s) return src
  return src.slice(0, s) + '\n' + src.slice(e)
}

// ══════════════════════════════════════════════════════════════════════
group('AC2 首次加载按进度定位 (5 档口径与改动前逐字一致)')
// ══════════════════════════════════════════════════════════════════════
check('有分镜 ⇒ 落到分镜步骤',
  locateEpisodeStepByProgress({ hasContent: true, hasScript: true, hasChars: true, hasVoicedChar: true, hasStoryboards: true }) === EPISODE_STEP_STORYBOARD)
check('有剧本 + 有角色配了音色 ⇒ 落到音色步骤',
  locateEpisodeStepByProgress({ hasContent: true, hasScript: true, hasChars: true, hasVoicedChar: true, hasStoryboards: false }) === EPISODE_STEP_VOICE)
check('有剧本 + 有角色但没音色 ⇒ 落到提取步骤',
  locateEpisodeStepByProgress({ hasContent: true, hasScript: true, hasChars: true, hasVoicedChar: false, hasStoryboards: false }) === EPISODE_STEP_EXTRACT)
check('有剧本但还没角色 ⇒ 落到 AI 改写步骤',
  locateEpisodeStepByProgress({ hasContent: true, hasScript: true, hasChars: false, hasVoicedChar: false, hasStoryboards: false }) === EPISODE_STEP_REWRITE)
check('只有原始内容 ⇒ 落到 AI 改写步骤',
  locateEpisodeStepByProgress({ hasContent: true, hasScript: false, hasChars: false, hasVoicedChar: false, hasStoryboards: false }) === EPISODE_STEP_REWRITE)
check('什么都没有 ⇒ 落到原始内容步骤',
  locateEpisodeStepByProgress({ hasContent: false, hasScript: false, hasChars: false, hasVoicedChar: false, hasStoryboards: false }) === EPISODE_STEP_RAW)
check('有分镜时忽略其它信号 (分镜永远优先)',
  locateEpisodeStepByProgress({ hasContent: false, hasScript: false, hasChars: false, hasVoicedChar: false, hasStoryboards: true }) === EPISODE_STEP_STORYBOARD)
check('有分镜但没有剧本/角色 (数据不一致) ⇒ 仍然落分镜',
  locateEpisodeStepByProgress({ hasContent: false, hasScript: false, hasChars: false, hasVoicedChar: false, hasStoryboards: true }) === EPISODE_STEP_STORYBOARD)
check('步骤常量 0~4 逐个没变',
  EPISODE_STEP_RAW === 0 && EPISODE_STEP_REWRITE === 1 && EPISODE_STEP_EXTRACT === 2
  && EPISODE_STEP_VOICE === 3 && EPISODE_STEP_STORYBOARD === 4)

// ══════════════════════════════════════════════════════════════════════
group('AC1 刷新不改变当前步骤 (不变量)')
// ══════════════════════════════════════════════════════════════════════
const refreshBody = funcBody(PAGE_SRC, 'async function refresh(')
check('页面里存在 refresh 函数', refreshBody.length > 0)
check('refresh 的签名带 locate 开关', /async function refresh\(opts\?: \{ locate\?: boolean \}\)/.test(PAGE_SRC))

// ① refresh 函数体里不得出现任何【直接赋值】当前步骤的语句
const directAssign = refreshBody.match(/scriptStep\.value\s*=/g) || []
check('refresh 函数体内没有任何 scriptStep 直接赋值', directAssign.length === 0, directAssign)

// ② refresh 里改步骤的唯一入口 = locateStepByProgress(), 且被 locate 开关守卫
check('refresh 里定位步骤的唯一入口是 locateStepByProgress()',
  /if \(opts\?\.locate === true\) locateStepByProgress\(\)/.test(refreshBody),
  refreshBody.match(/.*locateStepByProgress.*/g))
check('locateStepByProgress 只被这一处调用 (页面内)', (PAGE_SRC.match(/locateStepByProgress\(\)/g) || []).length === 2,
  PAGE_SRC.match(/.*locateStepByProgress.*/g))

// ③ 守卫表达式本身: 不传 locate (顶栏刷新 / 轮询) ⇒ 绝不定位
//    ★ 从源码里把守卫表达式抠出来实跑, 而不是把判断写死在断言里
const guardMatch = refreshBody.match(/if \((opts\?\.locate === true)\)/)
check('能从源码里抠出 locate 守卫表达式', !!guardMatch, guardMatch?.[1])
if (guardMatch) {
  const guardExpr = guardMatch[1]
  const evaluate = (opts: any) => new Function('opts', `return ${guardExpr}`)(opts)
  check('不传 locate (普通刷新 / 批量生图轮询) ⇒ 守卫为假 ⇒ 不定位',
    evaluate(undefined) === false)
  check('传了 MouseEvent (模板写成 @click="refresh" 的老写法) ⇒ 守卫为假 ⇒ 不定位',
    evaluate({ type: 'click', target: {} }) === false)
  check('只有显式 locate: true 才定位 (首次加载)',
    evaluate({ locate: true }) === true)
}

// ④ 顶栏两个刷新按钮不许把事件对象当参数传进来
check('顶栏『刷新』按钮写成 @click="refresh()"',
  PAGE_SRC.includes('<button class="btn" @click="refresh()">'))
check('侧栏『刷新数据』按钮写成 @click="refresh()"',
  PAGE_SRC.includes('<button class="refresh-btn" @click="refresh()">'))
check('页面里不再有裸的 @click="refresh" 绑定',
  !/@click="refresh"/.test(PAGE_SRC))

// ⑤ 除首次加载外, 所有 refresh 调用点都不带参数
const locateCallSites = (PAGE_SRC.match(/refresh\(\s*\{[^)]*locate[^)]*\}\s*\)/g) || [])
check('全页面只有 1 处 refresh 传了 locate (首次加载)', locateCallSites.length === 1, locateCallSites)
check('那一处就是 onMounted 里的 refresh({ locate: true })',
  /onMounted\(\(\) => \{ refresh\(\{ locate: true \}\); loadAutodlResolutionTiers\(\) \}\)/.test(PAGE_SRC))

// ⑥ 其它 composable 里的 refresh 回调调用不许带参数
const shotTtsSrc = readSrc('frontend/app/composables/useShotTTS.ts')
check('useShotTTS 里的 refresh 回调是无参调用',
  !/refresh\([^)]/.test(shotTtsSrc.replace(/refresh: \(\) => Promise<void>,/g, '')))
check('useEpisodeAgents 里的 refresh 回调是无参调用',
  !/refresh\([^)]/.test(AGENTS_SRC.replace(/refresh: \(\) => Promise<void>,/g, '')))

// ⑦ 自动刷新路径确实都走同一个 refresh (顶栏刷新 / 批量生成轮询)
check('批量生成轮询走的是同一个 refresh()',
  /await refresh\(\)/.test(PAGE_SRC) && PAGE_SRC.includes('watchAsyncResult'))

// ══════════════════════════════════════════════════════════════════════
group('AC3 拆解完成后落到分镜 (既有体验保留)')
// ══════════════════════════════════════════════════════════════════════
check('wizard 拆解完成 (step3 落库) ⇒ 落到分镜步骤',
  /onComplete: \(\) => \{ refresh\(\); scriptStep\.value = EPISODE_STEP_STORYBOARD; closeWizard\(\) \}/.test(PAGE_SRC))
check('一次性拆解 (doBreakdown) 完成 ⇒ 落到分镜步骤',
  /ctx\.scriptStep\.value = EPISODE_STEP_STORYBOARD/.test(AGENTS_SRC))
check('拆解完成的两处都紧跟在 refresh() 之后 (数据先落地, 再切步骤)',
  /refresh\(\)\s*\n\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*ctx\.scriptStep\.value = EPISODE_STEP_STORYBOARD/.test(AGENTS_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC4 只改前端 (基线 commit 对比, 不用 git diff HEAD)')
// ══════════════════════════════════════════════════════════════════════
const thisCommit = gitOut('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-episode-step-persist-qa-20261209-001.ts')
check('能定位到本单的 commit', !!thisCommit, thisCommit)
if (thisCommit) {
  const baseCommit = gitOut(`git rev-parse ${thisCommit}^`)
  console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)
  const changed = gitOut(`git diff --name-only ${baseCommit}..${thisCommit}`).split('\n').filter(Boolean)
  const backendChanged = changed.filter(f => f.startsWith('backend/'))
  check('★ 本单没有改任何后端文件 (只改前端 + 断言脚本)', backendChanged.length === 0, backendChanged)
  const productChanged = changed.filter(f => !f.startsWith('scripts/'))
  const EXPECTED = [PAGE, AGENTS, UTIL]
  const unexpected = productChanged.filter(f => !EXPECTED.includes(f))
  check('产品代码改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
  const missing = EXPECTED.filter(f => !productChanged.includes(f))
  check('预期改到的文件都改到了', missing.length === 0, missing)

  // 端点数不变 (★ 计数口径与项目其它断言脚本一致 = git grep -c 数【行】, 与知识库 01-api-inventory 的数字同源)
  const epCount = (rev: string) => {
    const out = gitOut(`git grep -c -E "app\\.(get|post|put|patch|delete)\\(" ${rev} -- backend/src/routes/`)
    let sum = 0
    for (const line of out.split('\n')) {
      const m = line.match(/:(\d+)$/)
      if (m) sum += Number(m[1])
    }
    return sum
  }
  const epBase = epCount(baseCommit)
  const epAfter = epCount(thisCommit)
  check(`端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase > 0 && epBase === epAfter)
}

// ══════════════════════════════════════════════════════════════════════
group('AC5 断言脚本自检')
// ══════════════════════════════════════════════════════════════════════
// @self-check-ignore-start
const selfSrc = readSrc('scripts/assert/assert-episode-step-persist-qa-20261209-001.ts')
const selfBody = stripSelfCheckRegion(selfSrc)
check('自检: 断言脚本没有用『只看未提交改动』的判定写法',
  !/git diff --name-only HEAD/.test(selfBody) && !/git status --porcelain/.test(selfBody))
check('自检: 基线用固定 commit 比较', /git rev-parse/.test(selfBody))
check('自检: 本脚本不连库 / 不发请求', !/fetch\(|axios|sqlite3|new Database|http\.request|\$fetch/i.test(selfBody))
check('自检: 本脚本不生成任何内容', !/generateImage|api\.post|api\.put|api\.del/i.test(selfBody))
// @self-check-ignore-end

console.log('\n' + '='.repeat(60))
console.log(`通过 ${pass} / 失败 ${fail}`)
console.log('='.repeat(60))
if (fail > 0) { console.log('❌ 断言未通过'); process.exit(1) }
console.log('✅ 全部通过 —— qa-20261209-001 剧集制作页步骤不被自动刷新拽走')
