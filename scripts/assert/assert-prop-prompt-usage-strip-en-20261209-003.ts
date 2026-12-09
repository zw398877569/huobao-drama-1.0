/**
 * ★ qa-20261209-003 断言 —— 道具图『用途描述』剥离必须打在【route 真实输入】上 (prop.prompt 优先)
 *
 *   cd backend && npx tsx ../scripts/assert/assert-prop-prompt-usage-strip-en-20261209-003.ts
 *
 * 【为什么单独一张断言】
 *   040 单的断言用的是 props.description (中文) 做样本, 而 route 的优先级是
 *   prompt 优先 (现网 113/113 条 props 的 prompt 都非空 ⇒ 全部走 prompt)
 *   ⇒ 断言绿、线上没修 (假绿)。本单把『route 真实输入』抽成共享纯函数
 *   resolvePropImageSource(), route 与断言共用 ⇒ 结构上杜绝再犯。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求 (纯函数断言)。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  stripPropUsageDescription,
  stripHumanSurfaceFromEnglish,
  resolvePropImageSource,
  PROP_HUMAN_SURFACE_TERMS,
} from '../../backend/src/utils/image-negative-phrases.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const propsRouteSrc = read('backend/src/routes/props.ts')
const imagesRouteSrc = read('backend/src/routes/images.ts')
const videoGenSrc = read('backend/src/services/video-generation.ts')
const softenSrc = read('backend/src/utils/image-moderation-soften.ts')

/* ── props id=108 的 prop.prompt 原文 (route 真实输入, 英文) ─────────────── */
const PROP_108_PROMPT = `A slender Chinese calligraphy brush with goat hair bristles and a dark aged bamboo shaft, tip loaded with wet black ink and a trace of red pigment, resting on or hovering above a pale sheet of stretched human skin, ink glistening wetly, extreme close-up, shallow depth of field, warm amber oil-lamp lighting, cinematic period horror realism, 35mm film grain`

/* ── props id=108 的 description 原文 (兜底路径) ───────────────────────── */
const PROP_108_DESC = `一支细长的羊毫毛笔，笔杆色泽沉暗，笔尖蘸有未干的墨与一点红。用它一笔一笔在摊平的人皮上描出眉、眼、唇，是画皮女完成画像的核心工具；结尾仍被她握在指尖转过半圈，笔尖朝外指向窗外。`

/* 正常道具 (没有用途描述) —— 逐字不变的对照 */
const NORMAL_PROP = 'a slender brass key with a toothed bit, worn patina, lying on a wooden table, warm side light, shallow depth of field, cinematic still'

const FORBIDDEN = ['human skin', 'stretched human skin', 'skin', 'brow', 'brows', 'eyes', 'lips', 'face', 'facial features']

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A route 真实输入 (AC3 的核心) ─────────────────────────────────────
  group('A route 真实输入 (AC3)')
  const src = resolvePropImageSource({ prompt: PROP_108_PROMPT, description: PROP_108_DESC, name: '羊毫彩笔' })
  check('A route 真实输入 = prop.prompt (优先, 不是 description)', src === PROP_108_PROMPT, { src: src.slice(0, 60) })
  const fallback = resolvePropImageSource({ prompt: null, description: PROP_108_DESC, name: '羊毫彩笔' })
  check('A prop.prompt 为空时兜底走 description', fallback === PROP_108_DESC)
  check('A 两个字段都空时兜底走 name', resolvePropImageSource({ prompt: null, description: null, name: '铜镜' }) === '铜镜, product shot, high quality')
  check('A route 与断言【同源】(routes/props.ts 用 resolvePropImageSource, 不是自己再写一遍优先级)',
    propsRouteSrc.includes('resolvePropImageSource')
    && !/prop\.prompt\s*\|\|\s*prop\.description/.test(propsRouteSrc))
  check('A 优先级与改动前逐字一致 (prompt > description > name)',
    resolvePropImageSource({ prompt: ' P1 ', description: 'D1', name: 'N1' }) === 'P1'
    && resolvePropImageSource({ prompt: '   ', description: 'D1', name: 'N1' }) === 'D1')

  // ── B 英文 prop.prompt 的剥离结果 (AC1 / AC2) ─────────────────────────
  group('B 英文 prop.prompt 的剥离结果 (AC1 / AC2)')
  const en = stripPropUsageDescription(src)
  check('B 剥离后与原文不同', en.text !== src)
  for (const w of FORBIDDEN) {
    check(`B 输出不含 '${w}'`, !en.text.toLowerCase().includes(w), { text: en.text })
  }
  for (const frag of ['goat hair bristles', 'bamboo shaft', 'wet black ink', 'trace of red', 'ink glistening wetly', 'extreme close-up', 'shallow depth of field', 'warm amber oil-lamp lighting', 'cinematic period horror realism', '35mm film grain']) {
    check(`B 本体特征 / 摄影参数保留: '${frag}'`, en.text.toLowerCase().includes(frag.toLowerCase()), { text: en.text })
  }
  check('B 被剥掉的正是『搁在人皮上』那一句',
    en.stripped.length === 1 && en.stripped[0].includes('stretched human skin'), { stripped: en.stripped })
  check('B 剥离幂等', stripPropUsageDescription(en.text).text === en.text)
  check('B 英文本体与『搁在人皮上』在同一短语时, 只剥后半段 (本体特征不丢)',
    stripHumanSurfaceFromEnglish('a brush with goat hair bristles resting on a pale sheet of human skin').remainder.includes('goat hair bristles'),
    { r: stripHumanSurfaceFromEnglish('a brush with goat hair bristles resting on a pale sheet of human skin') })
  check('B 目标词表用词边界 ⇒ surface 不被 face 命中 / skinned 不被 skin 命中',
    !PROP_HUMAN_SURFACE_TERMS.some(re => re.test('a smooth surface'))
    && !PROP_HUMAN_SURFACE_TERMS.some(re => re.test('a skinned hide')))

  // ── C description 兜底路径 (040 的成果不丢) ───────────────────────────
  group('C description 兜底路径 (040 成果不丢)')
  const cn = stripPropUsageDescription(fallback)
  check('C description 路径: 剥离后与原文不同', cn.text !== fallback)
  check('C description 路径: 不含 人皮 / 眉 / 眼 / 唇',
    !cn.text.includes('人皮') && !cn.text.includes('眉') && !cn.text.includes('眼') && !cn.text.includes('唇'), { text: cn.text })
  check('C description 路径: 本体特征保留 (羊毫 / 笔杆 / 墨 / 一点红)',
    cn.text.includes('羊毫') && cn.text.includes('笔杆') && cn.text.includes('墨') && cn.text.includes('一点红'), { text: cn.text })

  // ── D 只作用道具图入口 (AC4) ─────────────────────────────────────────
  group('D 只作用道具图入口 (AC4)')
  check('D 镜级链路 (routes/images.ts) 不含道具剥离调用',
    !imagesRouteSrc.includes('stripPropUsageDescription') && !imagesRouteSrc.includes('resolvePropImageSource'))
  check('D 其它 props (没有用途描述的) 组装结果逐字不变',
    stripPropUsageDescription(NORMAL_PROP).text === NORMAL_PROP, { text: stripPropUsageDescription(NORMAL_PROP).text })
  check('D 正常道具的英文短语也不被误剥',
    stripHumanSurfaceFromEnglish('a slender brass key with a toothed bit').changed === false)
  check('D 库里 props.prompt / props.description 原文零改写 (props 路由里没有写回)',
    !/update\(schema\.props\)/.test(propsRouteSrc) && !/description:\s*usageStrip/.test(propsRouteSrc))
  check('D 审核软化与受保护词一字未动 (037/039 不回退)',
    softenSrc.includes('HARD_PROTECTED_PROMPT_TERMS') && softenSrc.includes("'human skin'"))
  check('D 视频链路不含本单任何东西',
    !/image-negative-phrases|stripPropUsageDescription|resolvePropImageSource/.test(videoGenSrc))

  // ── E 回归 (AC5) ─────────────────────────────────────────────────────
  group('E 回归 (AC5)')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-prop-prompt-usage-strip-en-20261209-003.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-prop-prompt-usage-strip-en-20261209-003.ts 的新增 commit) —— 无法做基线对比')
    console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
    process.exit(1)
  }
  const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
  const gitAt = (rev: string, path: string) => execSync(`git show ${rev}:${path}`, { cwd: ROOT }).toString()
  const filesBetween = (path: string) =>
    execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
  const routeFilesAt = (rev: string) =>
    execSync(`git ls-tree -r --name-only ${rev} -- backend/src/routes/`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
  const countEndpoints = (src: string) => (src.match(/app\.(get|post|put|patch|delete)\(/g) || []).length
  console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)

  const epBase = routeFilesAt(baseCommit).reduce((n, f) => n + countEndpoints(gitAt(baseCommit, f)), 0)
  const epAfter = routeFilesAt(thisCommit).reduce((n, f) => n + countEndpoints(gitAt(thisCommit, f)), 0)
  check(`E 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('E 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('E 镜级路由一字未改 (routes/images.ts)', filesBetween('backend/src/routes/images.ts').length === 0)
  check('E 审核软化模块一字未改', filesBetween('backend/src/utils/image-moderation-soften.ts').length === 0)
  check('E 画风 token 体系一字未改', filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0)
  check('E prompt 模板 / 工作流 JSON / DB schema 一字未改',
    filesBetween('backend/src/prompt-templates/').length === 0
    && filesBetween('backend/src/workflows/').length === 0
    && filesBetween('backend/src/db/schema.ts').length === 0)
  check('E 视频链路文件一字未改',
    filesBetween('backend/src/services/video-generation.ts').length === 0
    && filesBetween('backend/src/services/adapters/').filter(f => f.includes('video')).length === 0)
  check('E 本单只动了: 负词/用途剥离模块 + 道具路由 + 断言',
    filesBetween('backend/src/').filter(f => !f.includes('image-negative-phrases') && !f.includes('routes/props.ts')).length === 0
    && filesBetween('backend/src/routes/').filter(f => !f.includes('routes/props.ts')).length === 0)

  // ── F 自检 ────────────────────────────────────────────────────────────
  group('F 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── F 自检')[0]
  check('本脚本零 HTTP (无 fetch/axios/ofetch)', !/\bfetch\(|axios|ofetch/.test(selfBody))
  check('本脚本零扣费 (无生图/生视频/配音调用)',
    !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfBody))
  check('本脚本零 DB (不 import db / schema)', !/from '.*db\/(index|schema)/.test(selfBody))
  const selfCode = selfBody.split('\n')
    .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
    .join('\n')
  check('★ 断言脚本不依赖【工作树状态】(只用固定基线 commit 对比)',
    !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
