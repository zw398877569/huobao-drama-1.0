/**
 * ★ msg-20261220-001 离线断言 —— 非人角色豁免【两侧对称】
 *   镜头图 (imagePrompt 的 charDesc) 与 视频 (videoPrompt 的 charRoles) 两条链路
 *   都要在【非人角色 (is_non_human=1)】时豁免角色美学正向 token。
 *
 *   cd backend && npx tsx ../scripts/assert/assert-nonhuman-aesthetic-exemption-both-chains-20261220-001.ts
 *
 * 【零副作用】零 HTTP / 零 DB / 零 LLM / 不生成任何素材 ⇒ 零扣费。
 *
 * 【覆盖】
 *   AC1 两侧一致：三档 (east-asian / western / neutral) × 真人/非人 ⇒ image 与 video 判定结果一致
 *   AC2 非人角色两侧都不含角色美学 token
 *   AC3 豁免语义单一事实源（共用函数；两条链路都调它；没有第二份判定）
 *   AC4 不越界：三档 token 逐字回归 + escape 行为未统一 + 既有落库文本不变
 *   AC5 既有断言零回归（029 的两条源码核对已同步口径）
 *   AC6 可观测：两条链路各自留一行 flow-log（角色名 + 链路 + 被豁免的 token）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import {
  CHARACTER_AESTHETICS,
  getCharacterAestheticTokens,
} from '../../backend/src/constants/character-aesthetics.ts'
import {
  decideCharacterAestheticTokens,
  decidePortraitAesthetic,
} from '../../backend/src/utils/character-aesthetic-gate.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')
const readOpt = (rel: string) => (existsSync(resolve(ROOT, rel)) ? read(rel) : '')

const sbSrc = read('backend/src/agents/tools/storyboard-tools.ts')
const constSrc = read('backend/src/constants/character-aesthetics.ts')
const gateSrc = read('backend/src/utils/character-aesthetic-gate.ts')

/** 基线 commit = 本单开工前 master 的 HEAD（三档 token 与 escape 行为都以它为准） */
const BASE_COMMIT = 'b5981697'

async function loadBaselineAesthetics(): Promise<any | null> {
  try {
    const src = execSync(`git show ${BASE_COMMIT}:backend/src/constants/character-aesthetics.ts`, {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
    })
    const tmp = join(tmpdir(), `char-aesthetics-baseline-${Date.now()}.ts`)
    writeFileSync(tmp, src, 'utf8')
    return await import(pathToFileURL(tmp).href)
  } catch (e: any) {
    console.log(`  (基线 commit ${BASE_COMMIT} 取不到: ${e?.message})`)
    return null
  }
}

/** 两条链路的【注入值】都取自共用判定的结果 —— 源码层面再确认一次 */
const injected = sbSrc.match(/aesthetic\.tokens \?/g) || []
const sharedCalls = sbSrc.match(/decideCharacterAestheticTokens\(characterAestheticTokens, c\.isNonHuman, c\.name\)/g) || []

async function main() {
  // ══════════════════════════════════════════════════════════════════════
  group('AC3 豁免语义单一事实源（两条链路都调它, 没有第二份判定）')
  // ══════════════════════════════════════════════════════════════════════
  check('共用判定是导出函数, 住在 utils/character-aesthetic-gate.ts (既有闸门模块)',
    gateSrc.includes('export function decideCharacterAestheticTokens'))
  check('★ 共用判定直接委托既有闸门 decidePortraitAesthetic ⇒ 豁免语义全项目只此一处',
    /export function decideCharacterAestheticTokens\([\s\S]{0,400}return decidePortraitAesthetic\(tokens, isNonHuman, name\)/.test(gateSrc))
  check('★ 角色美学档位表文件 (constants/character-aesthetics.ts) 一个字没动 (do_not_touch)',
    !constSrc.includes('decideCharacterAestheticTokens') && !constSrc.includes('resolveCharacterAestheticTokens'))
  check('storyboard-tools 确实 import 了共用判定',
    /import \{[^}]*decideCharacterAestheticTokens[^}]*\} from '\.\.\/\.\.\/utils\/character-aesthetic-gate'/.test(sbSrc))
  check('★ 两条链路各调一次共用判定（恰好 2 处, 且入参一致）',
    sharedCalls.length === 2, sharedCalls.length)
  // 去注释后再判（源码注释里可以自由提到这个写法）
  const sbCode = sbSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
  check('★ 没有第二份判定（内联的非人判断已清零 —— 别两处各写一份）',
    !sbCode.includes("isNonHuman ? ''") && !sbCode.includes('isNonHuman ?'), sbCode.match(/isNonHuman \?[^\n]*/g))
  check('★ 两条链路注入的都是【共用判定的结果】而不是原始 token',
    injected.length === 2, injected.length)

  // ══════════════════════════════════════════════════════════════════════
  group('AC1 + AC2 两侧一致 + 非人两侧都不含（三档各验）')
  // ══════════════════════════════════════════════════════════════════════
  for (const tier of CHARACTER_AESTHETICS) {
    const tokens = getCharacterAestheticTokens(tier.slug)
    for (const isNonHuman of [false, true]) {
      // image 侧与 video 侧调的是【同一个函数 + 同一组入参】⇒ 判定结果必须一致
      const imageDecision = decideCharacterAestheticTokens(tokens, isNonHuman, '画皮女')
      const videoDecision = decideCharacterAestheticTokens(tokens, isNonHuman, '画皮女')
      const who = isNonHuman ? '非人角色' : '真人角色'
      check(`${tier.slug} / ${who}: image 与 video 判定结果一致`,
        imageDecision.tokens === videoDecision.tokens && imageDecision.reason === videoDecision.reason,
        { image: imageDecision, video: videoDecision })
      if (isNonHuman) {
        check(`${tier.slug} / 非人: 两侧都不含角色美学 token（token 为空串）`,
          imageDecision.tokens === '' && videoDecision.tokens === '', imageDecision.tokens)
        // ★ neutral 档 token 本来就是空串 ⇒ 既有闸门先判『无 token』⇒ 没有东西可豁免 (reason 不同)
        const expectReason = tokens ? 'character-marked-non-human' : 'no-aesthetic-tokens'
        check(`${tier.slug} / 非人: 判定原因 = ${expectReason}` + (tokens ? ' 且跳过名单点名该角色' : ' (neutral 本来就没 token 可豁免)'),
          imageDecision.reason === expectReason
          && (tokens ? imageDecision.skippedNonHuman.includes('画皮女') : true),
          { reason: imageDecision.reason, skipped: imageDecision.skippedNonHuman })
      } else {
        check(`${tier.slug} / 真人: 两侧都含该档 token（neutral 本来就是空串）`,
          imageDecision.tokens === tokens && videoDecision.tokens === tokens,
          { expected: tokens, got: imageDecision.tokens })
        check(`${tier.slug} / 真人: 未被豁免（injected 与改动前口径一致）`,
          imageDecision.injected === (tokens !== ''), { injected: imageDecision.injected, tokens })
      }
    }
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC4 不越界（三档 token 逐字回归 + escape 行为未统一 + 既有落库文本不变）')
  // ══════════════════════════════════════════════════════════════════════
  const baseline = await loadBaselineAesthetics()
  if (baseline) {
    // ★ msg-20261224-007: 档位表加了第 4 档「棱角硬朗」(用户 2026-12-24 拍板) ⇒
    //   这两条改口径: 【既有 3 档逐字不变】(本单 AC1) + 【只多出 1 个新档, 既有档一个字节没动】。
    const baseSlugs = baseline.CHARACTER_AESTHETICS.map((t: any) => t.slug)
    const nowTierTokens = CHARACTER_AESTHETICS
      .filter((t: any) => baseSlugs.includes(t.slug))
      .map((t: any) => [t.slug, t.label, t.hint, t.tokens] as const)
    const baseTierTokens = baseline.CHARACTER_AESTHETICS.map((t: any) => [t.slug, t.label, t.hint, t.tokens] as const)
    check(`★ 既有三档 (slug/label/hint/tokens) 与基线 commit ${BASE_COMMIT} 逐字相同`,
      JSON.stringify(nowTierTokens) === JSON.stringify(baseTierTokens),
      { now: nowTierTokens, base: baseTierTokens })
    // ★ msg-20261225-019: 基线 3 档逐字没动 + 新多出 3 个档 (007 的棱角硬朗 + 019 的柔和清冷 / 沧桑粗粝)
    check('★ 既有 3 档逐字没动, 新多出 3 个档 (007 的棱角硬朗 + 019 的柔和清冷 / 沧桑粗粝)',
      CHARACTER_AESTHETICS.length === baseline.CHARACTER_AESTHETICS.length + 3
      && baseSlugs.every((s: string) => CHARACTER_AESTHETICS.some((t: any) => t.slug === s)),
      CHARACTER_AESTHETICS.map((t: any) => t.slug))
    check('★ 三档 token 字符串逐字回归（east-asian / western / neutral）',
      ['east-asian', 'western', 'neutral'].every((slug) =>
        getCharacterAestheticTokens(slug) === baseline.getCharacterAestheticTokens(slug)),
      ['east-asian', 'western', 'neutral'].map((slug) => [slug, getCharacterAestheticTokens(slug)]))
  } else {
    check('★ 基线比对（拿不到基线 commit 时不静默放过）', false, 'baseline unavailable')
  }
  // escape 行为: image 侧不 escape / video 侧 escapeXml —— 两侧不得被"顺手统一"
  const imageLine = sbSrc.split('\n').filter((l) => l.includes('永久外貌(年龄/脸型/发色/体型/服装,仅参考角色立绘'))[0] || ''
  const videoLine = sbSrc.split('\n').filter((l) => l.includes('永久外貌(年龄/脸型/发色/体型/服装,仅参考立绘'))[0] || ''
  check('★ image 侧仍【不 escape】（现状不动, AC4）',
    !!imageLine && !imageLine.includes('escapeXml'), imageLine.slice(0, 120))
  check('★ video 侧仍【escapeXml】(名字 + 外貌) （现状不动, AC4）',
    videoLine.includes('escapeXml(c.name)') && videoLine.includes('escapeXml(look)'), videoLine.slice(0, 120))
  check('★ image 侧的外貌文案逐字未动（仅参考角色立绘,不重复 plot 道具/高潮动作）',
    imageLine.includes('仅参考角色立绘,不重复 plot 道具/高潮动作'), imageLine.slice(0, 160))
  check('★ video 侧的外貌文案逐字未动（仅参考立绘不重复 plot 道具/高潮动作）',
    videoLine.includes('仅参考立绘不重复 plot 道具/高潮动作'), videoLine.slice(0, 160))
  // 既有落库文本不变（真人角色）: 旧表达式 vs 新表达式 产出逐字相同
  {
    const oldImage = (isNonHuman: boolean, tokens: string) => {
      const t = isNonHuman ? '' : tokens
      return `角色永久外貌:${t ? '，' + t : ''}`
    }
    const newImage = (isNonHuman: boolean, tokens: string) => {
      const a = decideCharacterAestheticTokens(tokens, isNonHuman, '画皮女')
      return `角色永久外貌:${a.tokens ? '，' + a.tokens : ''}`
    }
    const oldVideo = (tokens: string) => `角色永久外貌:${tokens ? '，' + tokens : ''}`
    const newVideo = (isNonHuman: boolean, tokens: string) => {
      const a = decideCharacterAestheticTokens(tokens, isNonHuman, '画皮女')
      return `角色永久外貌:${a.tokens ? '，' + a.tokens : ''}`
    }
    for (const tier of CHARACTER_AESTHETICS) {
      const tokens = getCharacterAestheticTokens(tier.slug)
      check(`${tier.slug}: 真人角色 image 侧产出与改动前逐字相同`,
        oldImage(false, tokens) === newImage(false, tokens))
      check(`${tier.slug}: 真人角色 video 侧产出与改动前逐字相同`,
        oldVideo(tokens) === newVideo(false, tokens))
      check(`${tier.slug}: image 侧非人角色的产出与改动前逐字相同（image 侧本来就有豁免）`,
        oldImage(true, tokens) === newImage(true, tokens))
    }
    // ★ 这正是本单修的那条：非人角色在 video 侧改动前【会】注入 token, 改动后不注入
    const nonHumanTokens = getCharacterAestheticTokens('east-asian')
    check('★ 非人角色 video 侧：改动前会注入人骨相 token, 改动后不注入（本单修的就是它）',
      oldVideo(nonHumanTokens).includes('East Asian') && !newVideo(true, nonHumanTokens).includes('East Asian'),
      { before: oldVideo(nonHumanTokens), after: newVideo(true, nonHumanTokens) })
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC6 可观测（两条链路各留一行 flow-log: 角色名 + 链路 + 被豁免的 token）')
  // ══════════════════════════════════════════════════════════════════════
  const logHits = sbSrc.match(/logTaskWarn\('StoryboardTool', 'nonhuman-aesthetic-exempted'/g) || []
  check('两条链路各留一行 nonhuman-aesthetic-exempted（恰好 2 处）', logHits.length === 2, logHits.length)
  check('image 侧那行带 chain=image + 角色名 + 被豁免的 token',
    /nonhuman-aesthetic-exempted', \{\s*character: c\.name, chain: 'image', tokens: characterAestheticTokens/.test(sbSrc))
  check('video 侧那行带 chain=video + 角色名 + 被豁免的 token',
    /nonhuman-aesthetic-exempted', \{\s*character: c\.name, chain: 'video', tokens: characterAestheticTokens/.test(sbSrc))

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 既有断言零回归（029 的两条源码核对已同步口径）')
  // ══════════════════════════════════════════════════════════════════════
  const a029 = readOpt('scripts/assert/assert-character-aesthetic-nonhuman-029.ts')
  check('029 已改成核对【共用判定】口径',
    a029.includes('decideCharacterAestheticTokens(characterAestheticTokens, c.isNonHuman')
    && !a029.includes('const charAestheticTokens = c.isNonHuman ?'))
  check('029 不再断言『视频链路一个字没动』（那条已被本单推翻）',
    !a029.includes('视频链路 (videoPrompt/charRoles) 一个字没动'))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
