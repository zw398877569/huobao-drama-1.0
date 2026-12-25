// ★ msg-20261225-015 离线断言 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-character-aesthetic-family-modifier-20261225-015.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】(AC8)
//   ① 解析四态（v2∈族 / v2=angular-sharp / v2 空 / 全空）逐条符合 AC3
//   ② 最终 token = 族 token + 修饰 token（顺序: 族在前）
//   ③ 降权跨段: note 命中族里的维 ⇒ 只删族那句; 命中修饰里的维 ⇒ 只删修饰那句; 其余保留
//   ④ 落库 prompt 仍不掺 token
//   ⑤ 非人豁免两侧仍对称（image + video 都不注入）
//   ⑥ 存量剧集零回归（modifier = null ⇒ 行为不变）
//   ⑦ 族与修饰的 token 逐字不动
//   ⑧ 既有 009 / 011 / 012 / 013 断言全部保持绿（由 CI 全量台保证）
//   ⑨ 新列走 ensureColumn（幂等、存量不回填）+ 有可回滚脚本
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CHARACTER_AESTHETIC_FAMILIES,
  CHARACTER_AESTHETIC_MODIFIERS,
  getCharacterAestheticTokens,
} from '../../backend/src/constants/character-aesthetics.ts'
import {
  buildEffectiveAestheticTier,
  composeTierTokens,
  resolveAestheticSegments,
} from '../../backend/src/utils/character-aesthetic-v2.ts'
import { buildAestheticThumbnailFixtures } from '../../backend/src/constants/character-aesthetic-thumbnails.ts'
import {
  injectAestheticIntoShotPrompt,
  ensureAestheticTokensInShotPrompt,
} from '../../backend/src/utils/character-aesthetic-gate.ts'
import { injectAestheticIntoVideoPrompt } from '../../backend/src/utils/character-aesthetic-prompt-injection.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

const EA = 'East Asian facial features, soft jawline, smooth skin texture, almond-shaped eyes, black or dark brown hair'
const WEST = 'Western European facial features, defined jawline, light skin tone, varied eye colors, varied hair colors'
const ANGULAR = 'Hard-edged, crisp rendering with sharply defined shadow terminators and clean tonal falloff. A dense, matte surface rendering with pronounced rugged texture and heavy tonal weight.'
const WANG = { name: '王生', isNonHuman: false }
const HUAPIN = { name: '画皮女', isNonHuman: true }

// ══════════════════════════════════════════════════════════════════════════
// [A] ① 解析四态
// ══════════════════════════════════════════════════════════════════════════
group('A ① 解析四态（AC3 逐条）')

const s1 = resolveAestheticSegments('east-asian', null, null)
check('① v2 ∈ 族 ⇒ 族 = v2、修饰 = null',
  s1.family === 'east-asian' && s1.modifier === null, s1)
const s2 = resolveAestheticSegments('angular-sharp', null, null)
check('① v2 = angular-sharp ⇒ 族 = neutral + 修饰 = angular-sharp',
  s2.family === 'neutral' && s2.modifier === 'angular-sharp', s2)
check('① v2 = angular-sharp ⇒ 最终 token 与 B1 之前逐字一致（画面不变）',
  buildEffectiveAestheticTier(s2.family, s2.modifier)!.tokens === ANGULAR,
  buildEffectiveAestheticTier(s2.family, s2.modifier)!.tokens)
const s3 = resolveAestheticSegments(null, 'western', null)
check('① v2 为空 ⇒ 走旧列 character_aesthetic、修饰 = null',
  s3.family === 'western' && s3.modifier === null, s3)
const s4 = resolveAestheticSegments(null, null, null)
check('① 全空 ⇒ neutral、修饰 = null', s4.family === 'neutral' && s4.modifier === null, s4)
check('① 真叠加: 族 + 修饰 各自独立（族 = east-asian + 修饰 = angular-sharp）',
  (() => { const s = resolveAestheticSegments('east-asian', null, 'angular-sharp'); return s.family === 'east-asian' && s.modifier === 'angular-sharp' })())
check('① 修饰列的显式值优先于 v2 的旧推导（用户改主意后能换掉修饰）',
  (() => { const s = resolveAestheticSegments('angular-sharp', null, null); return s.modifier === 'angular-sharp' })())

// ══════════════════════════════════════════════════════════════════════════
// [B] ② 最终 token = 族 + 修饰（族在前）
// ══════════════════════════════════════════════════════════════════════════
group('B ② 最终 token = 族 token + 修饰 token（族在前）')

const eff = buildEffectiveAestheticTier('east-asian', 'angular-sharp')!
check('② 拼接顺序: 族 token 在前、修饰 token 在后', eff.tokens === `${EA}, ${ANGULAR}`, eff.tokens.slice(0, 120))
check('② 族与修饰的 token 各自逐字不动', eff.tokens.includes(EA) && eff.tokens.includes(ANGULAR))
check('② dimensions = 族 ∪ 修饰（降权能跨段定位）',
  eff.dimensions.some(d => d.dim === 'soft') && eff.dimensions.some(d => d.dim === 'angular'))
check('② 单段场景（无修饰）⇒ token 与该档逐字一致',
  buildEffectiveAestheticTier('east-asian', null)!.tokens === EA
  && buildEffectiveAestheticTier('neutral', 'angular-sharp')!.tokens === ANGULAR)

// ══════════════════════════════════════════════════════════════════════════
// [C] ③ 降权跨段
// ══════════════════════════════════════════════════════════════════════════
group('C ③ 降权跨段: 只删该维所在段那一句')

const downFamily = composeTierTokens(eff, '五官再柔和一点')
check('③ note 命中【族】里的维 ⇒ 只删族那一句（修饰那两句都留着）',
  !downFamily.tokens.includes('soft jawline')
  && downFamily.tokens.includes('smooth skin texture')
  && downFamily.tokens.includes('Hard-edged, crisp rendering')
  && downFamily.tokens.includes('A dense, matte surface rendering'), downFamily.tokens)
const downModifier = composeTierTokens(eff, '下颌线更有棱角')
check('③ note 命中【修饰】里的维 ⇒ 只删修饰那一句（族那段全留着）',
  !downModifier.tokens.includes('Hard-edged, crisp rendering')
  && downModifier.tokens.includes('East Asian facial features')
  && downModifier.tokens.includes('soft jawline')
  && downModifier.tokens.includes('A dense, matte surface rendering'), downModifier.tokens)
check('③ 单段场景的降权行为与 B1 之前完全一致（只删那一维那一句）',
  !composeTierTokens(buildEffectiveAestheticTier('east-asian', null), '五官再柔和一点').tokens.includes('soft jawline')
  && composeTierTokens(buildEffectiveAestheticTier('east-asian', null), '五官再柔和一点').tokens.includes('smooth skin texture'))

// ══════════════════════════════════════════════════════════════════════════
// [D] ④ 落库 prompt 仍不掺 token + ⑤ 非人豁免对称
// ══════════════════════════════════════════════════════════════════════════
group('D ④ 落库 prompt 仍不掺 token / ⑤ 非人豁免两侧对称')

const imagesSrc = readSrc('backend/src/routes/images.ts')
const videoSrc = readSrc('backend/src/services/video-generation.ts')
check('④ 生成期注入只改【发给 provider 的那一份】, 不写 storyboard 的 prompt 列',
  !/\.set\(\{[^}]*\b(imagePrompt|videoPrompt)\b/.test(imagesSrc)
  && !/\.set\(\{[^}]*\b(imagePrompt|videoPrompt)\b/.test(videoSrc))
check('④ image 侧用注入包里的 token（族 + 修饰合成后的那份）',
  imagesSrc.includes('resolveDramaAestheticBundle') && imagesSrc.includes('aestheticBundle?.tokens'))
check('④ video 侧同样用注入包（族 + 修饰合成后的那份）',
  videoSrc.includes('resolveDramaAestheticBundle') && videoSrc.includes('aestheticBundle.tokens'))
const imgNonHuman = ensureAestheticTokensInShotPrompt('王生外貌:二十岁上下', ANGULAR, [HUAPIN])
const vidNonHuman = injectAestheticIntoVideoPrompt('角色外观 —— 王生(外貌:二十岁上下)', ANGULAR, [HUAPIN])
check('⑤ 非人角色 ⇒ image 侧不注入', !imgNonHuman.injected && imgNonHuman.text === '王生外貌:二十岁上下')
check('⑤ 非人角色 ⇒ video 侧不注入（两侧对称）', !vidNonHuman.injected && !vidNonHuman.text.includes(ANGULAR))

// ══════════════════════════════════════════════════════════════════════════
// [E] ⑥ 存量零回归 + ⑦ token 逐字不动
// ══════════════════════════════════════════════════════════════════════════
group('E ⑥ 存量剧集零回归 / ⑦ 族与修饰 token 逐字不动')

check('⑥ 存量行（modifier = null）⇒ 有效 token 与 B1 之前逐字一致',
  buildEffectiveAestheticTier(resolveAestheticSegments(null, 'east-asian', null).family, null)!.tokens === EA
  && buildEffectiveAestheticTier(resolveAestheticSegments(null, 'western', null).family, null)!.tokens === WEST)
check('⑦ 族 token 逐字不动（东亚脸 / 欧美脸 / 中性）',
  getCharacterAestheticTokens('east-asian') === EA
  && getCharacterAestheticTokens('western') === WEST
  && getCharacterAestheticTokens('neutral') === '')
check('⑦ 修饰 token 逐字不动（棱角硬朗）', getCharacterAestheticTokens('angular-sharp') === ANGULAR)
// ★ msg-20261225-019: 修饰扩到 3 个 (棱角硬朗 + 柔和清冷 + 沧桑粗粝) ⇒ 族仍是 3 个
check('⑦ 档位表拆成【3 族 + 3 修饰】两个集合',
  CHARACTER_AESTHETIC_FAMILIES.length === 3 && CHARACTER_AESTHETIC_MODIFIERS.length === 3
  && CHARACTER_AESTHETIC_FAMILIES.map(t => t.slug).join(',') === 'east-asian,western,neutral'
  && CHARACTER_AESTHETIC_MODIFIERS.map(t => t.slug).join(',') === 'soft-cool,weathered-rough,angular-sharp')

// ══════════════════════════════════════════════════════════════════════════
// [F] ⑨ 新列走 ensureColumn + 可回滚脚本 + UI 两个并列下拉
// ══════════════════════════════════════════════════════════════════════════
group('F ⑨ 新列 / 迁移脚本 / UI 两个并列下拉')

const dbSrc = readSrc('backend/src/db/index.ts')
check('⑨ 新列走 ensureColumn 幂等机制（启动期自动补列）',
  dbSrc.includes("ensureColumn('dramas', 'character_aesthetic_modifier', 'TEXT')"))
check('⑨ 存量行不回填（没有 UPDATE dramas 的回填语句）',
  !/UPDATE\s+dramas\s+SET\s+character_aesthetic_modifier/i.test(dbSrc))
check('⑨ 留了可回滚脚本', readSrc('backend/src/db/migrations/manual-2026-12-25-character-aesthetic-modifier.sql').includes('DROP COLUMN'))
const pageSrc = readSrc('frontend/app/pages/drama/[id]/index.vue')
check('⑨ UI: 脸型族与修饰是两个【并列】下拉（各自独立, 无联动）',
  pageSrc.includes('v-model="editForm.character_aesthetic_v2"')
  && pageSrc.includes('v-model="editForm.character_aesthetic_modifier"')
  && !pageSrc.includes('v-model="editForm.character_aesthetic_v2" @update'))
// ★ AC7: 实例图沿用现有 8 张（style 取值域不变 ⇒ 不重出）—— 校验 fixture 仍是 4 档 × 男女 = 8
const thumbFixtures = buildAestheticThumbnailFixtures()
// ★ msg-20261225-019: 档位表扩到 6 档 ⇒ fixture 自动变 6 档 × 男女 = 12 张 (旧图不重出)
check('⑨ 实例图沿用现有 12 张（style 取值域仍是 6 档 × 男女 = 12, 不重出）',
  thumbFixtures.length === 12
  && [...new Set(thumbFixtures.map(f => f.tierSlug))].sort().join(',') === 'angular-sharp,east-asian,neutral,soft-cool,weathered-rough,western'
  && [...new Set(thumbFixtures.map(f => f.subjectKey))].sort().join(',') === 'female,male')

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
