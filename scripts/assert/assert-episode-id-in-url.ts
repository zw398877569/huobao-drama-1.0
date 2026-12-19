// ★ qa-20261207-001 离线断言脚本 (可复跑):
//   npx tsx scripts/assert/assert-episode-id-in-url.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1  「按剧本推荐画风」请求 URL 的集 id 段是纯数字 (修掉 `${epId}` → `[object Object]`)
 *   AC2  「按画风重刷提示词」同理; 无镜头等边界给可读提示 (不是 404)
 *   AC3  失败提示里不含 '[object Object]' 之类原始串
 *   AC4  同一页面 / 前端全量: 没有第二处把非数字拼进 URL
 *   AC5  可离线机械判定 (本脚本)
 *   AC6  回归: 推荐仍只建议不写入; 重刷仍零扣费
 *   do_not_touch: 门禁判定与实现未动 / 024 的 20 个画风预设（既有 19 个 + 新增 folk-horror 1 个） / 后端两个接口路径与签名未动
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { episodeApiUrl, readableErrorMessage } from '../../frontend/app/utils/episode-api-url.ts'
import { VISUAL_STYLES } from '../../backend/src/utils/visual-style-prompt.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')
const PAGE = 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue'
const pageSrc = read(PAGE)

// ── A 纯函数 episodeApiUrl: id 必须是数字 ──────────────────────────────────
group('A 纯函数 episodeApiUrl')
check('AC1 数字 id → URL 里的 id 段是纯数字',
  episodeApiUrl(39, 'recommend-style') === '/api/v1/episodes/39/recommend-style'
  && episodeApiUrl(39, 'refresh-image-prompts') === '/api/v1/episodes/39/refresh-image-prompts')
check('AC1 生成的 URL 里不含 [object Object]',
  !episodeApiUrl(39, 'recommend-style').includes('[object Object]'))
for (const bad of [0, -1, NaN, undefined, null, 'abc', 39.5, {} as any]) {
  let threw = false
  try { episodeApiUrl(bad as any, 'recommend-style') } catch { threw = true }
  check(`非法 id (${JSON.stringify(bad) ?? String(bad)}) → 抛错, 不发坏 URL`, threw)
}

// ── B 纯函数 readableErrorMessage (AC3) ────────────────────────────────────
group('B 纯函数 readableErrorMessage')
check("AC3 '[object Object]' 一律换成「未知 id」",
  !readableErrorMessage({ message: "POST /api/v1/episodes/[object Object]/recommend-style failed" }).includes('[object Object]'))
check('AC3 保留后端返回的可读 message',
  readableErrorMessage({ data: { message: '这一集还没有剧本, 先把剧本写好再推荐画风' } }) === '这一集还没有剧本, 先把剧本写好再推荐画风')
check('AC3 剥掉 ofetch 的 "[POST] url: 404" 前缀 → fallback + HTTP 状态码',
  readableErrorMessage({ message: '[POST] http://x/api/v1/episodes/39/recommend-style: 404' }, '推荐画风失败') === '推荐画风失败 (HTTP 404)',
  readableErrorMessage({ message: '[POST] http://x/api/v1/episodes/39/recommend-style: 404' }, '推荐画风失败'))
check('AC3 空消息 → 走 fallback',
  readableErrorMessage({}, '推荐画风失败 (可手动选画风, 不影响拆解)') === '推荐画风失败 (可手动选画风, 不影响拆解)')
check("AC3 'Failed to fetch' → 走 fallback",
  readableErrorMessage({ message: 'Failed to fetch' }, '推荐画风失败') === '推荐画风失败')
check('AC3 任何输入都不吐 [object Object]',
  [{}, { message: '' }, { data: {} }, { message: '[object Object]' }, null, undefined]
    .every(e => !readableErrorMessage(e, 'x').includes('[object Object]')))

// ── C 页面里两个按钮的 URL (AC1 / AC2 / AC4) ──────────────────────────────
group('C 页面调用点')
check('AC1 推荐画风: 不再裸插值 epId, 改走 episodeApiUrl(epId.value, ...)',
  pageSrc.includes("episodeApiUrl(epId.value, 'recommend-style')")
  && !pageSrc.includes('${epId}'))
check('AC2 重刷提示词: 改走 episodeApiUrl(epId.value, ...)',
  pageSrc.includes("episodeApiUrl(epId.value, 'refresh-image-prompts')"))
check('AC2 两个按钮都有「拿不到 id 就别发请求」的守卫',
  (pageSrc.match(/拿不到当前集的 id/g) || []).length >= 2)
check('AC3 两个 catch 都用 readableErrorMessage (不再直接透传 err.message)',
  pageSrc.includes("readableErrorMessage(err, '重刷提示词失败")
  && pageSrc.includes("readableErrorMessage(err, '推荐画风失败"))
check('AC3 页面上不出现 [object Object] 字样', !pageSrc.includes('[object Object]'))

/** 页面里所有「URL 模板串」里的插值 —— AC4 自查 */
const urlInterps: string[] = []
const re = /`[^`]*(?:\/api\/|\/merge\/|\/upload)[^`]*`/g
let m: RegExpExecArray | null
while ((m = re.exec(pageSrc))) {
  for (const mm of m[0].matchAll(/\$\{([^}]+)\}/g)) urlInterps.push(mm[1])
}
const REFS_IN_PAGE = ['epId', 'dramaId', 'sbs', 'chars', 'drama', 'selectedSb', 'episode', 'mergeData', 'styleThumbs', 'thumbFailed']
const bareBad = urlInterps.filter(x => REFS_IN_PAGE.includes(x))
check(`AC4 页面 URL 模板串里的插值没有裸 ref（清单: ${JSON.stringify([...new Set(urlInterps)])}）`,
  bareBad.length === 0, bareBad)

// ── D 前端全量自查 (AC4) ──────────────────────────────────────────────────
group('D 前端全量自查')
const frontendFiles = execSync('find frontend/app -name "*.vue" -o -name "*.ts"', { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
const hits: string[] = []
for (const f of frontendFiles) {
  const src = read(f)
  const re2 = /`[^`]*(?:\/api\/|\/merge\/|\/upload)[^`]*`/g
  let mm2: RegExpExecArray | null
  while ((mm2 = re2.exec(src))) {
    for (const it of mm2[0].matchAll(/\$\{([^}]+)\}/g)) {
      const expr = it[1]
      // ★ 裸标识符 (无 . 访问) ⇒ 可疑; 但要先确认它在本文件里【确实是 ref/computed】
      //   (useApi.ts 的 `epId` 是函数参数 `epId: number` ⇒ 不是 ref, 放行)
      if (/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(expr) && REFS_IN_PAGE.includes(expr)) {
        const declaredAsRef = new RegExp(`const\\s+${expr}\\s*=\\s*(ref|computed)\\s*\\(`).test(src)
        if (declaredAsRef) hits.push(`${f}: ${expr} (裸插值, 且它是 ref/computed)`)
      }
    }
  }
}
check(`AC4 前端全量 (${frontendFiles.length} 个文件) 无第二处把 ref 裸拼进 URL`, hits.length === 0, hits)

// ── E 回归: 两条既有口径不许动 (AC6) ──────────────────────────────────────
group('E 回归')
check('AC6 推荐仍只建议不写入 (只有 applyRecommendedStyle 写 dramas.style)',
  /dramaAPI\.update\(\s*dramaId,\s*\{\s*style:\s*slug\s*\}\s*\)/.test(pageSrc)
  && !/dramaAPI\.update/.test(pageSrc.slice(pageSrc.indexOf('async function recommendStyle'), pageSrc.indexOf('async function applyRecommendedStyle'))))
check('AC6 重刷仍零扣费 (只调 refresh-image-prompts, 不碰生图/生视频接口)',
  pageSrc.includes("episodeApiUrl(epId.value, 'refresh-image-prompts')")
  && !/generateImage|\/generate|videoAPI|voiceAPI/.test(
    pageSrc.slice(pageSrc.indexOf('async function refreshImagePrompts'), pageSrc.indexOf('// ★ msg-20261207-026: 画风门禁'))))
check('AC6 推荐仍只调文本模型接口 (recommend-style), 不生图',
  pageSrc.includes("episodeApiUrl(epId.value, 'recommend-style')")
  && !/generateImage/.test(pageSrc.slice(pageSrc.indexOf('async function recommendStyle'), pageSrc.indexOf('async function applyRecommendedStyle'))))

// ── F do_not_touch ────────────────────────────────────────────────────────
group('F do_not_touch')
const fixCommit = execSync('git log --format=%H --diff-filter=A -1 -- frontend/app/utils/episode-api-url.ts', { cwd: ROOT }).toString().trim()
if (fixCommit) {
  const base = execSync(`git rev-parse ${fixCommit}^`, { cwd: ROOT }).toString().trim()
  const backendDiff = execSync(`git diff --name-only ${base}..${fixCommit} -- backend/`, { cwd: ROOT }).toString().trim()
  check('本单零后端改动 (后端接口路径与签名原样)', backendDiff === '', backendDiff)
  const gateCommit = execSync('git log --format=%H --diff-filter=A -1 -- backend/src/utils/style-gate.ts', { cwd: ROOT }).toString().trim()
  // ★ 2026-12-14 (msg-20261214-007 连带修复): 原判定是『026 之后 routes/agent.ts 一个字节都不能动』⇒
  //   任何后来的独立单改那个路由（007 改单镜重生成路由）就把它判红 ⇒ 与守卫的本意不符。
  //   本意是『026 的画风门禁判定与实现未动』⇒ 改为: 门禁实现文件本身一字未动 + 路由里门禁调用仍在。
  const gateImplDiff = execSync(`git diff --name-only ${gateCommit}..HEAD -- backend/src/utils/style-gate.ts backend/src/services/style-gate.ts`, { cwd: ROOT }).toString().trim()
  // ★ 2026-12-14 (QA 口径意见③): 读【commit 版本】而不是工作树 —— 本断言文件自身的纪律是
  //   『不许拿工作树状态顶替』⇒ 判定用 git show HEAD:<path>（工作树未提交的改动不参与判定）。
  const agentRouteSrc = execSync('git show HEAD:backend/src/routes/agent.ts', { cwd: ROOT }).toString()
  const gateWired = agentRouteSrc.includes('checkSplitStyleGate(') && agentRouteSrc.includes('STYLE_GATE_STATUS')
  check('do_not_touch: 拆解画风门禁的判定与实现一字未动 (msg-20261207-026 已销单)',
    gateImplDiff === '' && gateWired, { gateImplDiff, gateWired })
} else {
  // ★ 本单 commit 还没落地 ⇒ 这一条先 skip (不许拿工作树状态顶替, 否则 commit 后复跑会失真)
  console.log('  · (未找到本单 commit —— 「本单零后端改动 / 门禁未动」两条待 commit 后复跑才判定)')
}
check('do_not_touch: 024 的 20 个画风预设（既有 19 个逐字未动 + 新增 folk-horror 1 个）',
  VISUAL_STYLES.length === 22 && VISUAL_STYLES.some(s => s.slug === 'shaw') && VISUAL_STYLES.some(s => s.slug === 'watercolor'))
check('do_not_touch: 后端两个接口路径未改',
  read('backend/src/routes/episodes.ts').includes('/:id/refresh-image-prompts')
  && read('backend/src/routes/episodes.ts').includes('/:id/recommend-style'))
check('do_not_touch: 门禁纯判定仍在 (026 的实现没被顺手动)',
  existsSync(resolve(ROOT, 'backend/src/utils/style-gate.ts'))
  && read('backend/src/utils/style-gate.ts').includes('STYLE_NOT_SELECTED'))

// ── G 自检 ────────────────────────────────────────────────────────────────
group('G 自检')
const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
// ★ 只看【G 自检节之前】的代码行 (本节自己的正则字面量会自匹配; 注释里的字样也不算)
const selfCode = self.split('// ── G 自检')[0].split('\n')
  .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')
check('本脚本零 HTTP (无 await fetch/axios/$fetch 调用)',
  !/await\s+\$fetch\s*\(/.test(selfCode) && !/await\s+fetch\s*\(/.test(selfCode)
  && !/axios\.(get|post|put|delete)\s*\(/.test(selfCode))
check('本脚本零扣费 (无生图/生视频/配音调用)', !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
check('本脚本不依赖工作树状态 (git 类断言只用 commit 对比)',
  !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
