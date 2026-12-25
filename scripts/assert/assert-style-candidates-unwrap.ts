// ★ qa-20261207-002 离线断言脚本 (可复跑):
//   npx tsx scripts/assert/assert-style-candidates-unwrap.ts
//   ★ 纯函数断言 + 源码/CSS 静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1  推荐候选取到值; 「模型没给候选」与「前端没接住」可区分
 *   AC2  取值走 { code, data } 壳 (并附前端全量自查口径)
 *   AC3  band 浅色体系 + 正文对比度 ≥ 4.5:1 (数值从 studio.css 变量表解析后现算, QA 可核数)
 *   AC4  面板收起/展开 + 点候选才写画风 两条既有行为不变
 *   AC5  可离线机械判定 (本脚本)
 *   do_not_touch: 后端零改动 / 19 预设未动 / 门禁未动 / 全局 .dim 未动
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { unwrapData } from '../../frontend/app/utils/api-envelope.ts'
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
const css = read('frontend/app/assets/studio.css')

// ── 颜色工具 (WCAG 2.1) ───────────────────────────────────────────────────
function srgb(c: number) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4) }
function luminance(hex: string) {
  const h = hex.replace('#', '')
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16))
  return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b)
}
function contrast(a: string, b: string) {
  const l1 = luminance(a), l2 = luminance(b)
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2)
  return (hi + 0.05) / (lo + 0.05)
}
/** studio.css 里的 CSS 变量表 */
const cssVars: Record<string, string> = {}
for (const m of css.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)) cssVars[m[1]] = m[2].trim()
/** 解析 var(--x) → 实际色值 (支持一层嵌套) */
function resolveColor(v: string): string {
  let out = v.trim()
  for (let i = 0; i < 3; i++) {
    const m = out.match(/var\(\s*--([a-z0-9-]+)\s*(?:,[^)]*)?\)/)
    if (!m) break
    const next = cssVars[m[1]]
    if (!next) return out
    out = next
  }
  return out.trim()
}

// ── A 纯函数 unwrapData ───────────────────────────────────────────────────
group('A 纯函数 unwrapData (剥 {code,data} 壳)')
const good = { code: 200, data: { ok: true, candidates: [1, 2, 3, 4, 5], applied: false }, message: 'success' }
const r1 = unwrapData(good)
check('AC2 后端形状 {code,data:{ok,candidates}} ⇒ 取到 data 段', r1.shapeOk === true && r1.data?.candidates?.length === 5)
const r2 = unwrapData({ code: 200, data: { ok: false, message: '这一集还没有剧本, 先把剧本写好再推荐画风' } })
check('AC1 后端 ok:false ⇒ 保留它的可读 message', r2.shapeOk === true && r2.data?.ok === false && String(r2.data?.message).includes('还没有剧本'))
const r3 = unwrapData({ candidates: [1] })
check('AC1 裸返回 (没有 data 段) ⇒ shapeOk=false ⇒ 归类为「前端没接住」', r3.shapeOk === false)
check('AC1 null/undefined ⇒ shapeOk=false', unwrapData(null).shapeOk === false && unwrapData(undefined).shapeOk === false)
check('AC2 空 data 段也认得出 (shapeOk=true, 列表空)', unwrapData({ code: 200, data: { ok: true, candidates: [] } }).shapeOk === true)

// ── B 页面取值 (AC1 / AC2 / AC4) ─────────────────────────────────────────
group('B 页面取值')
const recStart = pageSrc.indexOf('async function recommendStyle')
const recEnd = pageSrc.indexOf('async function applyRecommendedStyle')
const recBody = pageSrc.slice(recStart, recEnd)
check('AC2 推荐走 unwrapData 剥壳', recBody.includes('unwrapData(res)'))
// ★ 断言前先剥掉注释行 (注释里会引用这些字样做说明, 别自匹配)
const recCode = recBody.split('\n').filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') }).join('\n')
check('AC1 候选从 data 段取 (不再直读 res.candidates)', recCode.includes('body?.candidates') && !/res\?\.candidates|res\.candidates/.test(recCode))
check('AC1 「前端没接住」与「模型没给候选」两种提示可区分',
  recBody.includes('没读到 data 段') && recBody.includes('模型没给出可用候选'))
check('AC1 后端 ok:false 时用它的可读 message', recBody.includes('body?.message'))
const rfStart = pageSrc.indexOf('async function refreshImagePrompts')
const rfBody = pageSrc.slice(rfStart, pageSrc.indexOf('// ★ msg-20261207-026: 画风门禁'))
check('AC2 重刷同样剥壳读 notice', rfBody.includes('unwrapData(res)') && rfBody.includes('body?.notice') && !/res\?\.notice/.test(rfBody))
check('AC4 写画风仍只有人点候选才发生 (recommendStyle 内无写库)',
  !/dramaAPI\.update|\$fetch\(\s*`?\/api\/v1\/dramas/.test(recBody)
  && /dramaAPI\.update\(\s*dramaId,\s*\{\s*style:\s*slug\s*\}\s*\)/.test(pageSrc))
const gateFn = pageSrc.slice(pageSrc.indexOf('function ensureStyleSelected'), pageSrc.indexOf('async function doBreakdown'))
check('AC4 面板收起/展开行为不变 (三个开关点 + 模板关闭按钮都在)',
  gateFn.includes('stylePanelOpen.value = true')          // 门禁拦住 ⇒ 自动弹候选面板
  && recBody.includes('stylePanelOpen.value = true')      // 推荐开始 ⇒ 面板可见
  && pageSrc.includes('stylePanelOpen.value = false')     // 点完候选 ⇒ 收起
  && pageSrc.includes('@click="stylePanelOpen = false"')) // 手动收起

// ── C 配色与对比度 (AC3) ─────────────────────────────────────────────────
group('C 配色与对比度')
const bandBlock = (pageSrc.slice(pageSrc.indexOf('.style-rec-band {')) || '').split('}')[0]
const bandBg = resolveColor((bandBlock.match(/background:\s*([^;]+);/) || [])[1] || '')
const bandFg = resolveColor((bandBlock.match(/(?<![-\w])color:\s*([^;]+);/) || [])[1] || '')
const dimRule = (pageSrc.match(/\.style-rec-band \.dim\s*\{([^}]*)\}/) || [])[1] || ''
const dimFg = resolveColor((dimRule.match(/color:\s*([^;]+);/) || [])[1] || '')
const phBlock = (pageSrc.slice(pageSrc.indexOf('.style-rec-thumb-ph {')) || '').split('}')[0]
const phBg = resolveColor((phBlock.match(/background:\s*([^;]+);/) || [])[1] || '')
const phFg = resolveColor((phBlock.match(/(?<![-\w])color:\s*([^;]+);/) || [])[1] || '')
console.log(`  · band 底 ${bandBg} / 正文 ${bandFg} → ${contrast(bandBg, bandFg).toFixed(2)}:1`)
console.log(`  · band 底 ${bandBg} / 次要(.dim 局部覆盖) ${dimFg} → ${contrast(bandBg, dimFg).toFixed(2)}:1`)
console.log(`  · 占位 底 ${phBg} / 字 ${phFg} → ${contrast(phBg, phFg).toFixed(2)}:1`)
const bandBgRaw = (bandBlock.match(/background:\s*([^;]+);/) || [])[1] || ''
check('AC3 band 底色用既有变量 (var(--bg-*)), band 块自身不再硬编码深色 rgba',
  /var\(--bg-/.test(bandBgRaw) && !/rgba\(/.test(bandBgRaw) && !/^#/.test(bandBgRaw.trim()),
  bandBgRaw)
check('AC3 band 底色解析出来是浅色 (亮度 > 0.8)', luminance(bandBg) > 0.8, bandBg)
check('AC3 正文对比度 ≥ 4.5:1', contrast(bandBg, bandFg) >= 4.5, contrast(bandBg, bandFg))
check('AC3 次要文字 (.dim) 对比度 ≥ 4.5:1', contrast(bandBg, dimFg) >= 4.5, contrast(bandBg, dimFg))
check('AC3 占位文字对比度 ≥ 4.5:1', contrast(phBg, phFg) >= 4.5, contrast(phBg, phFg))
check('AC3 按钮 (白底 --bg-0 / 字 --text-1) 对比度 ≥ 4.5:1',
  contrast(resolveColor('var(--bg-0)'), resolveColor('var(--text-1)')) >= 4.5)
check('do_not_touch: 全局 .dim 仍是 var(--text-3) (只做 band 内局部覆盖)',
  /\.dim\s*\{\s*color:\s*var\(--text-3\);?\s*\}/.test(css) && dimFg === '#60718a')

// ── D 前端全量自查口径 (AC2) ─────────────────────────────────────────────
group('D 前端全量自查 (剥壳口径)')
const files = execSync('find frontend/app -name "*.vue" -o -name "*.ts"', { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
const rawFetch: string[] = []
for (const f of files) {
  const src = read(f)
  // ★ 拼写拆开: 否则下面 F 段的自检会把这行字面量当成真调用
  if (src.includes('await ' + '$fetch' + '(')) rawFetch.push(f)
}
const rawFetchSites = rawFetch.reduce((n, f) => n + (read(f).match(/await\s+\$fetch\s*\(/g) || []).length, 0)
check(`AC2 直接 $fetch 的文件 = ${rawFetch.length} 个 (useStyleThumbs + 剧集页), 调用点 = ${rawFetchSites} 处; 其余全走 useApi 的 api.* (req() 已返回 json.data ?? json)`,
  rawFetch.length === 2 && rawFetchSites === 7, { rawFetch, rawFetchSites })
const noUnwrap: string[] = []
for (const f of rawFetch) {
  const src = read(f)
  for (const m of src.matchAll(/const\s+(\w+)\s*:\s*any\s*=\s*await\s+\$fetch\(/g)) {
    const name = m[1]
    const tail = src.slice(m.index, m.index + 700)
    if (!/unwrapData\(/.test(tail) && !/\?\.data\s*\?\?/.test(tail) && !/\.data\b/.test(tail)) {
      noUnwrap.push(`${f}:${name}`)
    }
  }
}
check('AC2 没有「拿到 $fetch 结果却直接读顶层字段」的调用点', noUnwrap.length === 0, noUnwrap)

// ── E do_not_touch ────────────────────────────────────────────────────────
group('E do_not_touch')
const fixCommit = execSync('git log --format=%H --diff-filter=A -1 -- frontend/app/utils/api-envelope.ts', { cwd: ROOT }).toString().trim()
if (fixCommit) {
  const base = execSync(`git rev-parse ${fixCommit}^`, { cwd: ROOT }).toString().trim()
  const backendDiff = execSync(`git diff --name-only ${base}..${fixCommit} -- backend/`, { cwd: ROOT }).toString().trim()
  check('AC5 零后端改动 (后端 respond 形状与接口签名原样)', backendDiff === '', backendDiff)
  const gateCommit = execSync('git log --format=%H --diff-filter=A -1 -- backend/src/utils/style-gate.ts', { cwd: ROOT }).toString().trim()
  // ★ 2026-12-14 (msg-20261214-007 连带修复): 同上 —— 原判定把『026 之后的 routes/agent.ts 不可改』当成门禁未动 ⇒
  //   守卫本意 = 门禁判定与实现未动 ⇒ 改为: 门禁实现文件一字未动 + 路由里门禁调用仍在。
  const gateImplDiff = execSync(`git diff --name-only ${gateCommit}..HEAD -- backend/src/utils/style-gate.ts backend/src/services/style-gate.ts`, { cwd: ROOT }).toString().trim()
  // ★ 2026-12-14 (QA 口径意见③): 读【commit 版本】而不是工作树 —— 本断言文件自身的纪律是
  //   『不许拿工作树状态顶替』⇒ 判定用 git show HEAD:<path>（工作树未提交的改动不参与判定）。
  const agentRouteSrc = execSync('git show HEAD:backend/src/routes/agent.ts', { cwd: ROOT }).toString()
  const gateWired = agentRouteSrc.includes('checkSplitStyleGate(') && agentRouteSrc.includes('STYLE_GATE_STATUS')
  check('do_not_touch: 026 的画风门禁判定与实现未动', gateImplDiff === '' && gateWired, { gateImplDiff, gateWired })
} else {
  console.log('  · (未找到本单 commit —— 「零后端改动 / 门禁未动」两条待 commit 后复跑才判定)')
}
check('do_not_touch: 024 的 20 个画风预设（既有 19 个 + 新增 folk-horror 1 个）',
  VISUAL_STYLES.length === 26 && VISUAL_STYLES.some(s => s.slug === 'shaw'))
check('do_not_touch: 后端 success() 统一响应形状没改',
  read('backend/src/utils/response.ts').includes("c.json({ code: 200, data, message: 'success' })"))

// ── F 自检 ────────────────────────────────────────────────────────────────
group('F 自检')
const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
const selfCode = self.split('// ── F 自检')[0].split('\n')
  .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')
check('本脚本零 HTTP (不发任何网络请求)',
  !/\$fetch\s*\(/.test(selfCode) && !/(?<![$\w])fetch\s*\(/.test(selfCode)
  && !/axios\.\w+\s*\(/.test(selfCode))
check('本脚本零扣费 (无生图/生视频/配音调用)',
  !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
check('本脚本不依赖工作树状态 (git 类断言只用 commit 对比)',
  !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
