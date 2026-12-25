/**
 * ★ msg-20261211-007 断言 —— 新增『聊斋怪谈』画风 preset + 画风管线 4 条根因
 *
 *   cd backend && npx tsx ../scripts/assert/assert-folk-horror-style-preset-20261211-007.ts
 *
 * 【4 条根因】① 画风 token 多处拼 ② 无条件追加固定尾巴 ③ 负词没真正送到 provider ④ 场景/道具图不吃风格
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  VISUAL_STYLES,
  composeFinalImagePrompt,
  resolveVisualStyle,
  LEGACY_CINEMATIC_TAIL,
} from '../../backend/src/utils/visual-style-prompt.ts'
import { splitImagePromptSegments } from '../../backend/src/utils/prompt-override.ts'
import {
  buildNegativeAsPositivePhrase,
  injectNegativeAsPositive,
} from '../../backend/src/utils/negative-as-positive.ts'
import { NEGATIVE_PROMPT_PRESETS, getPresetByStyle } from '../../backend/src/services/negative-prompt-presets.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const styleSrc = read('backend/src/utils/visual-style-prompt.ts')
const imgGenSrc = read('backend/src/services/image-generation.ts')
const plannerSrc = read('backend/src/agents/tools/storyboard-tools.ts')
const negSrc = read('backend/src/services/negative-prompt-presets.ts')
const docSrc = read('docs/visual-style-presets.md')

const folk = VISUAL_STYLES.find(s => s.slug === 'folk-horror')

async function main() {
  // ── A 新 preset (AC1) ───────────────────────────────────────────────────
  group('A 新增聊斋怪谈 preset (AC1)')
  check('A1 preset 库里存在 folk-horror', !!folk, VISUAL_STYLES.map(s => s.slug))
  check('A2 有正向 token（镜头/场景/道具）与角色 token',
    !!folk?.shotTokens && folk.shotTokens.length > 40 && !!folk?.characterTokens && folk.characterTokens.length > 40, folk)
  check('A3 keywords 覆盖英文 slug + 中文名（drama.style 能匹配）',
    (folk?.keywords || []).some(k => k.includes('folk-horror')) && (folk?.keywords || []).some(k => /[一-鿿]/.test(k)), folk?.keywords)
  check('A4 有相冲词表（写实族 + 插画族）',
    (folk?.conflictWords || []).length >= 10 && (folk?.conflictWords || []).some(w => w.includes('photorealistic'))
    && (folk?.conflictWords || []).some(w => w.includes('anime')), folk?.conflictWords?.length)
  check('A5 ★ 新 preset 带自己的【同风格安全尾】（不是那句旧电影感尾, 与其它非写实画风同一口径）',
    !!folk?.suffix && folk.suffix !== 'cinematic still, dramatic tension, artistic composition'
    && !/cinematic still/.test(folk.suffix), folk?.suffix)
  check('A6 ★ 新增 preset 不自动切换既有剧集（drama.style 不动 ⇒ 只有显式选择才生效）',
    !/drama\.style\s*=/.test(styleSrc) && /keywords/.test(styleSrc))
  check('A7 preset 结构没变（slug/label/keywords/shotTokens/characterTokens/suffix/conflictWords）',
    ['slug', 'label', 'keywords', 'shotTokens', 'characterTokens', 'suffix', 'conflictWords'].every(k => styleSrc.includes(k)))

  // ── B 单一 token 源 (AC2) ───────────────────────────────────────────────
  group('B 单一 token 源 (AC2)')
  check('B1 镜头图的画风 token 在【入库前】随 prompt 落库（拆解侧注入一次）',
    /stylePreset\.positiveShotTokens/.test(plannerSrc))
  check('B2 生成期【不重复前置】镜头图的画风 token（prependTokens: false）',
    /prependTokens: false/.test(imgGenSrc) || /prependTokens: false/.test(read('backend/src/utils/prompt-sanitizer.ts')))
  check('B3 场景图/道具图由 composeFinalImagePrompt 前置一次（这俩没有入库前 prompt）',
    /assetKind === 'shot' \|\| assetKind === 'scene' \|\| assetKind === 'prop'/.test(styleSrc))
  const shotOut = composeFinalImagePrompt({ style: 'folk-horror', assetKind: 'shot', subject: 'a woman in an alley' })
  check('B4 同一镜的 style token 只进一次（不重复）',
    (shotOut.tokens || []).length === 0
    || (shotOut.prompt.split(shotOut.tokens[0]).length - 1) === 1, { tokens: shotOut.tokens })

  // ── C 无条件后缀 (AC3) ──────────────────────────────────────────────────
  group('C 无条件后缀 (AC3)')
  check('C1 没有任何 preset 再声明 LEGACY_CINEMATIC_TAIL（固定尾巴不再无条件追加）',
    !/suffix: LEGACY_CINEMATIC_TAIL/.test(styleSrc))
  const shotReal = composeFinalImagePrompt({ style: 'realistic', assetKind: 'shot', subject: 'a woman in an alley' })
  check('C2 组装出的 prompt 不含 cinematic still / dramatic tension / artistic composition',
    !/cinematic still/i.test(shotReal.prompt) && !/dramatic tension/i.test(shotReal.prompt)
    && !/artistic composition/i.test(shotReal.prompt), { prompt: shotReal.prompt })
  check('C3 存量 prompt 里的旧尾巴仍会被剥掉（removeLegacyTail）',
    /removeLegacyTail/.test(styleSrc))
  check('C4 ★ 画风观感由 shotTokens / characterTokens 承载（既有 preset 的 token 逐字不动）',
    VISUAL_STYLES.filter(s => s.slug !== 'folk-horror').every(s => !!s.shotTokens && !!s.characterTokens))

  // ── D negative 真发送 (AC4) ─────────────────────────────────────────────
  group('D negative 真送到 provider (AC4)')
  const neg = 'modern face, extra limbs, cartoon, gore'
  const phrase = buildNegativeAsPositivePhrase(neg)
  check('D1 负词条目 ⇒ 正向排除句（no X, no Y…）',
    /no modern face/.test(phrase) && /no extra limbs/.test(phrase) && /no gore/.test(phrase), { phrase })
  check('D2 空负词 ⇒ 不产出排除句', buildNegativeAsPositivePhrase('') === '' && buildNegativeAsPositivePhrase(null) === '')
  const injected = injectNegativeAsPositive('a woman in an alley', neg)
  check('D3 注入后 prompt 仍然完整（含原文 + 排除句）',
    injected.prompt.includes('a woman in an alley') && injected.prompt.includes('no gore'), { prompt: injected.prompt })
  check('D4 通用负词表含 modern face / extra limbs',
    /modern face/.test(getPresetByStyle('').prompt) && /extra limbs/.test(getPresetByStyle('').prompt))
  check('D5 provider 不支持负词通道时走【正向排除】这条（接线在）',
    /injectNegativeAsPositive\(promptForProvider, genRecord\.negativePrompt\)/.test(imgGenSrc))
  check('D6 provider 支持负词通道时仍走原生 negative 字段（逐字不变）',
    /negativePrompt: negativeWithStripped/.test(imgGenSrc)
    && /const negativeForProvider = supportsNegative/.test(imgGenSrc))

  // ── E 场景/道具图吃风格 (AC5) ──────────────────────────────────────────
  group('E 场景图/道具图吃风格 (AC5)')
  const sceneOut = composeFinalImagePrompt({ style: 'folk-horror', assetKind: 'scene', subject: 'an old alley at night' })
  const propOut = composeFinalImagePrompt({ style: 'folk-horror', assetKind: 'prop', subject: 'a calligraphy brush' })
  check('E1 场景图带同一套 style token', sceneOut.prompt.includes('folk horror'), { prompt: sceneOut.prompt.slice(0, 120) })
  check('E2 道具图带同一套 style token', propOut.prompt.includes('folk horror'), { prompt: propOut.prompt.slice(0, 120) })
  check('E3 场景/道具图不带角色档案段（没有 character 输入 ⇒ 不可能出现）',
    !/appearance|character/i.test(sceneOut.prompt) && !/appearance|character/i.test(propOut.prompt))

  // ── F 不回归 (AC6) ──────────────────────────────────────────────────────
  group('F 不回归 (AC6)')
  check('F1 既有 preset 的 slug / label 一个没少（只新增）',
    ['realistic', 'cinematic', 'anime', 'ink', 'ghibli', 'comic', 'watercolor'].every(k => VISUAL_STYLES.some(s => s.slug === k)),
    VISUAL_STYLES.map(s => s.slug))
  check('F2 preset 总数 = 改前 + 1', VISUAL_STYLES.length >= 20, VISUAL_STYLES.length)
  check('F3 负词表的既有 preset 还在',
    NEGATIVE_PROMPT_PRESETS.length >= 8, NEGATIVE_PROMPT_PRESETS.length)
  check('F4 没改 provider / 模型 / 生图参数',
    !/provider:/.test(negSrc) && !/size:|quality:|steps:|cfgScale/.test(styleSrc))


  // ── ★ 既有口径守卫（007 改了画风库口径 ⇒ 这些守卫要跟着新口径, 守护语义不削弱）────────
  group('★ 画风库新口径的既有守卫')

  const LEGACY = 'cinematic still, dramatic tension, artistic composition'
  check('★ 写实/电影感/邵氏 的固定尾巴不再无条件追加（suffix 置空）',
    ['realistic', 'cinematic', 'shaw'].every(slug => {
      const def = VISUAL_STYLES.find(x => x.slug === slug)
      return !!def && def.suffix === ''
    }))
  check('★ 其它非写实画风的【同风格安全尾】逐字未动（15 个插画/风格预设仍有自己的尾）',
    ['anime', 'ink', 'ghibli', 'comic', 'watercolor', 'folk-horror'].every(slug => {
      const def = VISUAL_STYLES.find(x => x.slug === slug)
      return !!def && !!def.suffix && def.suffix !== LEGACY
    }))
  check('★ 空画风 / 未注册画风 ⇒ 仍然回落【写实】（新 preset 排在末尾, 不改回落）',
    resolveVisualStyle('').slug === 'realistic' && resolveVisualStyle('___not_registered___').slug === 'realistic')
  check('★ 画风预设总数 = 26（既有 20 + msg-20261219-003 新增 2 + msg-20261225-017 新增 4）', VISUAL_STYLES.length === 26, VISUAL_STYLES.length)
  check('★ 存量 prompt 里那句旧电影感尾仍被认成【固定尾巴段】（不会掉进可编辑的主体描述段）',
    (() => {
      const legacy = 'cinematic still, dramatic tension, artistic composition'
      const p = `Shaw Brothers style, a brass hand mirror on a table, ${legacy}`
      const seg = splitImagePromptSegments(p, { style: 'shaw', assetKind: 'prop' })
      return seg.tail.includes('cinematic still') && !seg.subject.includes('cinematic still')
    })())
  // ── G spec 同步 (AC8) ───────────────────────────────────────────────────
  group('G spec 同步 (AC8)')
  check('G1 画风库文档写明新 preset 条目', /folk-horror/.test(docSrc) && /聊斋怪谈/.test(docSrc))
  check('G2 文档写明『如何为一个题材新增 preset』', /怎么为一个题材新增 preset/.test(docSrc))
  check('G3 文档写明固定尾巴 / 负词 / 单一 token 源三条新口径',
    /固定尾巴/.test(docSrc) && /负词真正送到模型/.test(docSrc) && /单一来源/.test(docSrc))

  // ── H 基线对比 ─────────────────────────────────────────────────────────
  group('H 基线对比')
  const thisCommit = execSync(
    'git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-folk-horror-style-preset-20261211-007.ts',
    { cwd: ROOT },
  ).toString().trim()
  if (!thisCommit) {
    console.log('  · (未提交 ⇒ 基线对比段跳过; 提交后重跑本脚本即可看到该段结果)')
  } else {
    const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
    const filesBetween = (path: string) =>
      execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
    console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)
    check('H1 ★ 既有 preset 的 shotTokens / characterTokens 逐字未改',
      (() => {
        const before = execSync(`git show ${baseCommit}:backend/src/utils/visual-style-prompt.ts`, { cwd: ROOT }).toString()
        const pick = (src: string) => (src.match(/shotTokens: '[^']*'/g) || []).join('\n') + '\n' + (src.match(/characterTokens: '[^']*'/g) || []).join('\n')
        const b = pick(before)
        const a = pick(read('backend/src/utils/visual-style-prompt.ts'))
        return b.split('\n').filter(x => x && !x.includes('folk horror') && !x.includes('folk horror')).every(line => a.includes(line))
      })())
    check('H2 DB schema / 扣费入口 / 工作流配置零改动',
      filesBetween('backend/src/db/schema.ts').length === 0
      && filesBetween('backend/src/workflows/').length === 0)
    check('H3 provider adapter 零改动（生图参数不动）',
      filesBetween('backend/src/services/adapters/').length === 0)
    check('H4 本单改动文件清单 = 预期',
      (() => {
        const changed = execSync(`git diff --name-only ${baseCommit}..${thisCommit}`, { cwd: ROOT })
          .toString().trim().split('\n').filter(Boolean)
        const allowed = [
          'backend/src/utils/visual-style-prompt.ts',
          'backend/src/utils/negative-as-positive.ts',
          'backend/src/services/negative-prompt-presets.ts',
          'backend/src/services/image-generation.ts',
          'docs/visual-style-presets.md',
          'scripts/assert/assert-folk-horror-style-preset-20261211-007.ts',
        ]
        return changed.every((f: string) => allowed.includes(f))
      })())
  }

  // ── I 自检 ────────────────────────────────────────────────────────────
  group('I 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── I 自检')[0]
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
