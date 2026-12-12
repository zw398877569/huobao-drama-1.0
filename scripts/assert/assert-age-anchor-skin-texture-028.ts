// ★ msg-20261207-028 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-age-anchor-skin-texture-028.ts
//   ★ 全部是纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
// ★ ★ 本机专用断言（CI 豁免）—— 下面这条用例依赖本机资源，CI runner 上必然失败：
//   ★ 判定逻辑一字未改；CI 编排层按本标记豁免（scripts/assert/runner.mjs），见 scripts/assert/ci-env-exemptions.json
// ★ 本机专用断言: AC11 知识库已同步 (image-prompt-elements.md / huobao-drama-prompt-pipeline.md) | 依赖路径: $HOME/Obsidian/claude-memory/reference/image-prompt-elements.md,$HOME/Obsidian/claude-memory/projects/huobao-drama-prompt-pipeline.md | 原因: 个人 Obsidian 知识库（★ 路径存在时照常判红/判绿；路径全部不存在 ⇒ 记 env_skipped）
//
/**
 * 【覆盖】
 *   AC1  皮肤质感 6 个词全局不再注入 (断言跑全量 age range)
 *   AC2  年龄信号词逐档仍在 (保留清单 11 个词一个不少)
 *   AC3  ★ 四档最终锚点两两不等 (防年龄感塌成一档)
 *   AC4  非人角色 (画皮女 characters.id=88): 无『紧致/饱满/无皱纹/年轻有活力』, 自身设定逐字保留且顺序不变
 *   AC5  真人角色仍带该档年龄信号词 (不是全空)
 *   AC6  只影响年龄锚点 (角色美学 / 画风 / 角色原文 / 库字段 一律不碰)
 *   AC7  不动存量数据 (不自动重生成角色图 / 不写库)
 *   AC8  零扣费零副作用 / 不新增端点 / 不改 schema
 *   AC9  断言可离线复跑 (本脚本)
 *   AC10 回归 (端点数不变 / 视频链路未动 / 既有断言全绿)
 *   AC11 口径留痕 (项目 spec + 知识库)
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  AGE_RANGES,
  DEFAULT_AGE,
  SKIN_TEXTURE_ANCHOR_ENABLED,
  composeAgeAnchorTokens,
  getAgeAnchorTokens,
  getAgeRangeForAge,
  parseAgeFromAppearance,
} from '../../backend/src/constants/age-anchor.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

/** ★ PM 单 msg-20261207-028 的【去掉清单】(6 个皮肤质感/健康度词) —— 断言里独立抄一份, 不从生产代码 import */
const SKIN_TEXTURE_PHRASES = [
  '紧致肌肤',
  '饱满面部脂肪',
  '无明显皱纹',
  '年轻有活力',
  '皮肤饱满微失弹性',
  '皮肤微松弛',
]

/** ★ PM 单的【保留清单】(11 个年龄信号词) —— 断言里独立抄一份 */
const AGE_SIGNAL_PHRASES = [
  '清晰轮廓',
  '下颌线紧致',
  '轻微眼角纹',
  '明显法令纹',
  '眼角纹加深',
  '深刻皱纹',
  '发际线稳定',
  '花白或灰白发丝',
  '眼神深邃',
  '沉稳气质',
  '成熟干练',
]

/** 四档 (断言跑全量) */
const AGES = [25, 35, 45, 55]

/** ★ 画皮女 characters.id=88 (2026-12-07 生产库只读导出, drama 32《聊斋-画皮》) */
const HUA_PI_NU = '画皮女'
const HUA_PI_NU_APPEARANCE =
  'gender: 女 | age: 25岁左右 | face: 翠色鬼面，皮肤如浸水青布，满口锯齿 | hair: 乌黑长发，描画后垂至腰际 | body: 身形纤细，肩背挺直，手腕纤细 | outfit: 素色广袖长衣，肩披褡裢，素面布鞋 / 素色广袖长袍 | 肩披褡裢布袋 | 素面布鞋'

/** ★ 真人角色 (普通成年男性, 40 岁档) —— AC5 用 */
const HUMAN_APPEARANCE =
  'gender: 男 | age: 42岁 | face: 普通成年男性面容, 眉眼平和 | hair: 短发 | body: 中等身材 | outfit: 深色夹克'

async function main() {
  // ── A 皮肤质感维度默认关 (AC1 / AC8) ──────────────────────────────────
  group('A 皮肤质感维度默认关')
  check('AC1 皮肤质感开关默认 = 关', SKIN_TEXTURE_ANCHOR_ENABLED === false)
  const anchors = AGES.map(a => ({ age: a, text: getAgeAnchorTokens(`约 ${a} 岁`) }))
  for (const { age, text } of anchors) {
    const hit = SKIN_TEXTURE_PHRASES.filter(p => text.includes(p))
    check(`AC1 age ${age} 档: 6 个皮肤质感词一个都不出现`, hit.length === 0, hit)
  }
  const allRangeTexts = AGE_RANGES.map(r => r.ageSignalTokens)
  check('AC1 四档的 ageSignalTokens 里也没有皮肤质感词',
    allRangeTexts.every(t => SKIN_TEXTURE_PHRASES.every(p => !t.includes(p))))
  check('AC1 开关打开时逐字还原老锚点 (留后路, 不出半新半旧文本)',
    composeAgeAnchorTokens(getAgeRangeForAge(25), { skinTexture: true })
      === '清晰轮廓, 紧致肌肤, 饱满面部脂肪, 无明显皱纹, 年轻有活力')

  // ── B 年龄信号逐档仍在 (AC2 / AC3) ────────────────────────────────────
  group('B 年龄信号逐档')
  const expectByAge: Record<number, string[]> = {
    25: ['清晰轮廓', '下颌线紧致'],
    35: ['轻微眼角纹', '下颌线紧致', '成熟干练'],
    45: ['明显法令纹', '眼角纹加深', '发际线稳定', '沉稳气质'],
    55: ['深刻皱纹', '花白或灰白发丝', '眼神深邃', '长者气质'],
  }
  for (const { age, text } of anchors) {
    const need = expectByAge[age]
    check(`AC2 age ${age} 档: 年龄信号词仍在 (${need.join('/')})`, need.every(p => text.includes(p)), text)
  }
  const union = anchors.map(a => a.text).join(' | ')
  const missing = AGE_SIGNAL_PHRASES.filter(p => !union.includes(p))
  check('AC2 ★ 保留清单 11 个词一个不少 (跨四档)', missing.length === 0, missing)
  check('AC3 ★ 四档最终锚点两两不等 (防年龄感塌成一档)',
    new Set(anchors.map(a => a.text)).size === anchors.length, anchors.map(a => a.text))
  check('AC3 四档年龄区间标识仍在 (20-29/30-39/40-49/50-59)',
    AGE_RANGES.map(r => r.ageRange).join(',') === '20-29,30-39,40-49,50-59')

  // ── C 非人角色 (画皮女) (AC4) ─────────────────────────────────────────
  group('C 非人角色 立绘 prompt')
  const huapiAnchor = getAgeAnchorTokens(HUA_PI_NU_APPEARANCE)
  check('AC4 画皮女 (age 25) 走 20-29 档', huapiAnchor === getAgeAnchorTokens('约 25 岁'))
  const hitSkin = SKIN_TEXTURE_PHRASES.filter(p => huapiAnchor.includes(p))
  check('AC4 立绘 prompt 的年龄锚点里没有『紧致/饱满/无皱纹/年轻有活力』', hitSkin.length === 0, hitSkin)
  // 模拟 characters.ts 的 prompt 拼装顺序 (name → detail → 背景 → personality → 画风 → 角色美学 → 年龄锚点)
  const portraitPrompt = [
    HUA_PI_NU,
    HUA_PI_NU_APPEARANCE,
    'neutral plain seamless studio backdrop, even soft lighting, no environment',
    'personality: 凶, 冷',
    'style tokens here',
    'East Asian facial features, almond-shaped eyes',
    huapiAnchor,
  ].join(', ')
  check('AC4 组装结果里没有皮肤质感词', SKIN_TEXTURE_PHRASES.every(p => !portraitPrompt.includes(p)))
  const own = ['翠色鬼面', '皮肤如浸水青布', '满口锯齿']
  check('AC4 自身设定逐字保留', own.every(p => portraitPrompt.includes(p)))
  const idx = own.map(p => portraitPrompt.indexOf(p))
  check('AC4 自身设定顺序不变', idx.every((v, i) => v >= 0 && (i === 0 || v > idx[i - 1])), idx)
  check('AC4 角色美学那串 token 仍在 (本单不碰它)', portraitPrompt.includes('East Asian facial features, almond-shaped eyes'))

  // ── D 真人角色 (AC5) ─────────────────────────────────────────────────
  group('D 真人角色')
  const humanAnchor = getAgeAnchorTokens(HUMAN_APPEARANCE)
  check('AC5 真人角色 (42 岁) 走 40-49 档', humanAnchor === getAgeAnchorTokens('约 42 岁'))
  check('AC5 真人角色的锚点不是全空', humanAnchor.trim().length > 0, humanAnchor)
  check('AC5 真人角色仍带该档年龄信号词',
    ['明显法令纹', '眼角纹加深', '发际线稳定', '沉稳气质'].every(p => humanAnchor.includes(p)), humanAnchor)
  check('AC5 默认年龄 fallback (读不出年龄 → 35) 仍给年龄信号',
    getAgeAnchorTokens('没有写年龄的描述').length > 0)

  // ── E 只影响年龄锚点 / 不动存量 (AC6 / AC7 / AC10) ────────────────────
  group('E 只影响年龄锚点')
  const charactersSrc = read('backend/src/routes/characters.ts')
  check('AC6 characters.ts 仍按原样注入 ageAnchorTokens (调用侧零改动)',
    charactersSrc.includes('const ageAnchorTokens = getAgeAnchorTokens(char.appearancePermanent || char.description)')
    && charactersSrc.includes('ageAnchorTokens,'))
  check('AC6 角色美学注入未动 (aestheticTokens 原样)',
    charactersSrc.includes('aestheticTokens,') && charactersSrc.includes('ensureAestheticTokensInPrompt') === false)
  check('AC6 画风 token 块未动 (stylePreset.positiveCharacterTokens 原样)',
    charactersSrc.includes('stylePreset.positiveCharacterTokens,'))

  const ageAnchorSrc = read('backend/src/constants/age-anchor.ts')
  check('AC7 年龄锚点模块零 DB 写入 (纯常量 + 纯函数)',
    !/\.insert\(|\.update\(|db\./.test(ageAnchorSrc))
  check('AC7 不自动重生成任何角色图 (模块里没有任何生成调用)',
    !/generateImage|generateVideo|synthesize/.test(ageAnchorSrc))
  check('AC10 年龄解析逻辑未改 (parseAgeFromAppearance / DEFAULT_AGE 原样)',
    ageAnchorSrc.includes('export const DEFAULT_AGE = 35')
    && ageAnchorSrc.includes('export function parseAgeFromAppearance')
    && ageAnchorSrc.includes('?? DEFAULT_AGE'))

  // ── F 端点数 / 改动范围 (AC8 / AC10) ─────────────────────────────────
  group('F 端点数 / 改动范围')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-age-anchor-skin-texture-028.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-age-anchor-skin-texture-028.ts 的新增 commit) —— 无法做基线对比')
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
  check(`AC8 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('AC8 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('AC8 DB schema 一字未动', filesBetween('backend/src/db/schema.ts').length === 0)
  check('AC6 ★ characters.ts 一字未动 (调用侧零改动 ⇒ 角色美学/画风/原文全不碰)',
    filesBetween('backend/src/routes/characters.ts').length === 0)
  check('AC6 视频链路未动 (video-generation.ts + video adapters)',
    filesBetween('backend/src/services/video-generation.ts').length === 0
    && filesBetween('backend/src/services/adapters/').filter(f => f.includes('video')).length === 0)
  check('AC6 画风预设一字未动 (utils/visual-style-prompt.ts)',
    filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0)

  // ── G 口径留痕 (AC11) ────────────────────────────────────────────────
  group('G 口径留痕')
  const specPath = 'docs/character-prompt-age-anchor.md'
  check('AC11 项目 spec 已写 (docs/character-prompt-age-anchor.md)', existsSync(resolve(ROOT, specPath)))
  if (existsSync(resolve(ROOT, specPath))) {
    const spec = read(specPath)
    check('AC11 spec 写明两个维度 + 默认只注入年龄信号',
      spec.includes('年龄信号') && spec.includes('皮肤质感') && spec.includes('默认'))
    check('AC11 spec 写明四档分别是什么', spec.includes('20-29') && spec.includes('30-39') && spec.includes('40-49') && spec.includes('50-59'))
    check('AC11 spec 写明开关在哪 (集中定义, 默认关)', spec.includes('SKIN_TEXTURE_ANCHOR_ENABLED'))
  }
  const kbCandidates = [
    'Obsidian/claude-memory/reference/image-prompt-elements.md',
    'Obsidian/claude-memory/projects/huobao-drama-prompt-pipeline.md',
  ].map(p => resolve(process.env.HOME!, p))
  check('AC11 知识库已同步 (image-prompt-elements.md / huobao-drama-prompt-pipeline.md)',
    kbCandidates.some(p => existsSync(p) && readFileSync(p, 'utf8').includes('皮肤质感')))

  // ── H 自检 ───────────────────────────────────────────────────────────
  group('H 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── H 自检')[0]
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
