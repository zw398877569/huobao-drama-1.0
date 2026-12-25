// ★ msg-20261225-019 离线断言 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-character-aesthetic-modifiers-override-20261225-019.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】(AC5 六组)
//   ① 2 个新修饰档 (柔和清冷 / 沧桑粗粝) 在 modifiers 列表里、字段齐全、token 逐字满足 008 硬约束
//   ② 既有 3 个族与【棱角硬朗】的 token 逐字未动
//   ③ override 列走 ensureColumn (幂等 / 存量不回填) + 角色卡 UI 有该选择器
//   ④ 实例图 fixture 覆盖 6 档 × 男女 = 12 组
//   ⑤ 非人豁免 image + video 两侧仍对称 (且异化 override 走的是另一条通道)
//   ⑥ 既有 007 / 009 / 011 / 012 / 013 / 015 / 016 / 017 / 032 断言全绿 (由 CI 全量台保证)
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CHARACTER_AESTHETICS,
  CHARACTER_AESTHETIC_FAMILIES,
  CHARACTER_AESTHETIC_MODIFIERS,
  getCharacterAestheticOption,
} from '../../backend/src/constants/character-aesthetics.ts'
import {
  CHARACTER_AESTHETIC_OVERRIDES,
  getCharacterAestheticOverrideOption,
  getCharacterAestheticOverrideTokens,
} from '../../backend/src/constants/character-aesthetic-overrides.ts'
import { buildAestheticThumbnailFixtures } from '../../backend/src/constants/character-aesthetic-thumbnails.ts'
import { styleConflictWordList } from '../../backend/src/utils/character-aesthetic-v2.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

/** 既有 4 档的 token 逐字常量 (007/008 定稿, 一个字不许改) */
const EA = 'East Asian facial features, soft jawline, smooth skin texture, almond-shaped eyes, black or dark brown hair'
const WEST = 'Western European facial features, defined jawline, light skin tone, varied eye colors, varied hair colors'
const ANGULAR = 'Hard-edged, crisp rendering with sharply defined shadow terminators and clean tonal falloff. A dense, matte surface rendering with pronounced rugged texture and heavy tonal weight.'

/** ★ msg-20261224-008 定稿的形状·骨相·结构词黑名单 (新修饰档沿用同一口径) */
const SHAPE_WORDS = [
  'contour', 'outline', 'silhouette', 'relief', 'structure', 'sculptural', 'shape', 'shaped',
  'bone', 'jawline', 'jaw line', 'cheekbone', 'cheek bone', 'angular jaw', 'square jaw',
  'facial features', 'facial bone', 'profile',
]
const NEW_MODIFIERS = ['soft-cool', 'weathered-rough']

/** 维度 → 中文标签 (hint 里要写明它含哪两个维度) */
const DIM_CN: Record<string, string> = { soft: '柔和', clear: '通透', weathered: '沧桑', rugged: '粗粝' }

/** token 的句子切分 (句号分隔) */
function sentencesOf(token: string): string[] {
  return String(token || '').split('.').map(s => s.trim()).filter(Boolean)
}

function main() {
  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ① 2 个新修饰档齐全 + 字段齐全 + token 逐字满足 008 硬约束')
  // ══════════════════════════════════════════════════════════════════════
  check('① 档位表扩到 6 档 (族 3 + 修饰 3)', CHARACTER_AESTHETICS.length === 6,
    CHARACTER_AESTHETICS.map(a => a.slug))
  check('① 修饰集合 = 棱角硬朗 + 柔和清冷 + 沧桑粗粝',
    CHARACTER_AESTHETIC_MODIFIERS.length === 3
    && CHARACTER_AESTHETIC_MODIFIERS.map(m => m.slug).join(',') === 'soft-cool,weathered-rough,angular-sharp',
    CHARACTER_AESTHETIC_MODIFIERS.map(m => m.slug))
  check('① 族集合仍是 3 个 (019 不动族)', CHARACTER_AESTHETIC_FAMILIES.length === 3
    && CHARACTER_AESTHETIC_FAMILIES.map(f => f.slug).join(',') === 'east-asian,western,neutral')

  for (const slug of NEW_MODIFIERS) {
    const opt = getCharacterAestheticOption(slug)
    check(`① ${slug} 在 modifiers 列表里`, !!opt && CHARACTER_AESTHETIC_MODIFIERS.some(m => m.slug === slug))
    if (!opt) continue
    check(`① ${slug} 字段齐全 (slug/label/hint/tokens/keywords/dimensions)`,
      !!opt.slug && !!opt.label && !!opt.hint && !!opt.tokens
      && Array.isArray(opt.keywords) && opt.keywords.length > 0
      && Array.isArray(opt.dimensions) && opt.dimensions.length > 0, opt)
    const T = opt.tokens
    const sents = sentencesOf(T)
    check(`① ${slug} 不写发色/瞳色`,
      !/\b(hair|colou?r|blonde|brunette|brown hair|black hair|eyes? colour?|iris|pupil)\b/i.test(T), T)
    check(`① ${slug} 不写年龄`,
      !/\b(age|aged|years? old|young|elderly|teen|child)\b/i.test(T) && !/\d/.test(T), T)
    const shapeHits = SHAPE_WORDS.filter(w => T.toLowerCase().includes(w))
    check(`① ${slug} 不定义形状·骨相·结构 (一个形状词都不出现)`, shapeHits.length === 0, { shapeHits, T })
    check(`① ${slug} ≤3 句`, sents.length <= 3, sents.length)
    check(`① ${slug} 一句一维 (句数 = 维度数, 维度不重复)`,
      sents.length === opt.dimensions.length
      && new Set(opt.dimensions.map(d => d.dim)).size === sents.length, opt.dimensions.map(d => d.dim))
    check(`① ${slug} 每个维度句都能在 token 里逐字找到 (降权才删得动)`,
      opt.dimensions.every(d => T.includes(d.sentence)), opt.dimensions)
    const styleHits = styleConflictWordList().filter(w => w && T.toLowerCase().includes(String(w).toLowerCase()))
    check(`① ${slug} 不含画风词`, styleHits.length === 0, styleHits)
    check(`① ${slug} 不含情绪/气质词`,
      !/\b(seductive|melancholic|elegant|haunting|cold|stoic|regal|fierce|gentle)\b/i.test(T), T)
    check(`① ${slug} 不含否定句`,
      !/\b(no|not|without|avoid|never)\b/i.test(T), T)
    check(`① ${slug} hint 不承诺骨相/气质`,
      !/(骨相|气质|冷硬|情绪|氛围|性感|冷艳|英气|狠戾)/.test(opt.hint || ''), opt.hint)
    check(`① ${slug} hint 只讲渲染/质感层面`, /(渲染|光影|质感|材质|影调)/.test(opt.hint || ''), opt.hint)
    check(`① ${slug} hint 写明它同时含两个维度`,
      opt.dimensions.every(d => (opt.hint || '').includes(DIM_CN[d.dim] || '§')),
      opt.hint)
    check(`① ${slug} 维度归属写在 AESTHETIC_DIMENSIONS 词表里`,
      opt.dimensions.every(d => ['soft', 'clear', 'weathered', 'rugged'].includes(d.dim)), opt.dimensions.map(d => d.dim))
  }
  check('① 柔和清冷 ⇒ 通透 + 柔和 两维', getCharacterAestheticOption('soft-cool')!.dimensions.map(d => d.dim).join(',') === 'soft,clear',
    getCharacterAestheticOption('soft-cool')!.dimensions.map(d => d.dim))
  check('① 沧桑粗粝 ⇒ 粗粝 + 沧桑 两维', getCharacterAestheticOption('weathered-rough')!.dimensions.map(d => d.dim).join(',') === 'weathered,rugged',
    getCharacterAestheticOption('weathered-rough')!.dimensions.map(d => d.dim))

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ② 既有 3 个族与【棱角硬朗】的 token 逐字未动')
  // ══════════════════════════════════════════════════════════════════════
  check('② east-asian token 逐字未动', getCharacterAestheticOption('east-asian')!.tokens === EA,
    getCharacterAestheticOption('east-asian')!.tokens)
  check('② western token 逐字未动', getCharacterAestheticOption('western')!.tokens === WEST,
    getCharacterAestheticOption('western')!.tokens)
  check('② neutral token 仍是空串', getCharacterAestheticOption('neutral')!.tokens === '')
  check('② 棱角硬朗 token 逐字未动 (008 定稿)', getCharacterAestheticOption('angular-sharp')!.tokens === ANGULAR,
    getCharacterAestheticOption('angular-sharp')!.tokens)
  check('② 既有 4 档的 label 逐字未动',
    ['东亚脸', '欧美脸', '中性', '棱角硬朗'].every(l => CHARACTER_AESTHETICS.some(a => a.label === l)))

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ③ override 列走 ensureColumn + 角色卡 UI 有该选择器')
  // ══════════════════════════════════════════════════════════════════════
  const schemaSrc = readSrc('backend/src/db/schema.ts')
  const dbSrc = readSrc('backend/src/db/index.ts')
  check('③ schema 里有 characters.aesthetic_override (TEXT nullable)', /aestheticOverride:\s*text\('aesthetic_override'\)/.test(schemaSrc))
  check('③ 走既有 ensureColumn 幂等机制 (启动期自动补列)',
    /ensureColumn\('characters',\s*'aesthetic_override',\s*'TEXT'\)/.test(dbSrc))
  const migPath = resolve(ROOT, 'backend/src/db/migrations/manual-2026-12-25-character-aesthetic-override.sql')
  let mig = ''
  try { mig = readFileSync(migPath, 'utf8') } catch { mig = '' }
  check('③ 留了可回滚的迁移脚本 (ADD COLUMN + 回滚段)',
    mig.includes('ALTER TABLE characters ADD COLUMN aesthetic_override TEXT')
    && mig.includes('DROP COLUMN aesthetic_override'))
  check('③ 迁移脚本只加列, 不回填任何存量行',
    !/UPDATE\s+characters/i.test(mig) && !/INSERT\s+INTO\s+characters/i.test(mig))
  const cardSrc = readSrc('frontend/app/pages/characters/[id].vue')
  check('③ 角色卡 UI 有『异化观感』选择器',
    cardSrc.includes('异化观感') && cardSrc.includes('aesthetic_override')
    && cardSrc.includes('<select') && cardSrc.includes('overrideOptions'))
  check('③ 角色卡 UI 的候选项来自后端 (前端不硬编码 slug)',
    cardSrc.includes('characterAestheticsAPI.get') && cardSrc.includes('data?.overrides'))
  check('③ 角色卡 UI 的 :value 只传 slug (显示文案不进提交值)',
    /<option[^>]*:value="o\.slug"/.test(cardSrc) && !/:value="[^"]*label/.test(cardSrc))
  const apiSrc = readSrc('backend/src/routes/character-aesthetics.ts')
  check('③ 选项单一事实源: GET /character-aesthetics 给出 overrides 候选',
    apiSrc.includes('overrides: CHARACTER_AESTHETIC_OVERRIDES.map') && apiSrc.includes('CHARACTER_AESTHETIC_OVERRIDES'))
  check('③ 异化档表本身字段齐全 (slug/label/hint/tokens/keywords)',
    CHARACTER_AESTHETIC_OVERRIDES.length >= 1
    && CHARACTER_AESTHETIC_OVERRIDES.every(o => !!o.slug && !!o.label && !!o.hint && !!o.tokens && o.keywords.length > 0))
  check('③ slug 命名风格与既有 slug 一致 (小写连字符)',
    CHARACTER_AESTHETIC_OVERRIDES.every(o => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(o.slug)),
    CHARACTER_AESTHETIC_OVERRIDES.map(o => o.slug))
  check('③ slug → token 的解析函数认得全部异化档',
    CHARACTER_AESTHETIC_OVERRIDES.every(o => getCharacterAestheticOverrideTokens(o.slug) === o.tokens
      && getCharacterAestheticOverrideOption(o.slug)?.label === o.label))
  check('③ 不认得的 slug ⇒ 不注入 (空串)', getCharacterAestheticOverrideTokens('nope-not-exist') === '')
  const charRouteSrc = readSrc('backend/src/routes/characters.ts')
  check('③ PUT /characters/:id 接受 aesthetic_override (只认档位表里的 slug)',
    charRouteSrc.includes("'aesthetic_override' in body")
    && charRouteSrc.includes('getCharacterAestheticOverrideOption(slug)'))
  check('③ GET /characters/:id 回显 aesthetic_override', charRouteSrc.includes('aesthetic_override: char.aestheticOverride'))

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ④ 实例图 fixture 覆盖 6 档 × 男女 = 12 组')
  // ══════════════════════════════════════════════════════════════════════
  const fixtures = buildAestheticThumbnailFixtures()
  check('④ fixture 共 12 组', fixtures.length === 12, fixtures.length)
  check('④ 6 个档位 (族 3 + 修饰 3) 各 2 组',
    new Set(fixtures.map(f => f.tierSlug)).size === 6
    && [...new Set(fixtures.map(f => f.tierSlug))].every(s => fixtures.filter(f => f.tierSlug === s).length === 2),
    [...new Set(fixtures.map(f => f.tierSlug))])
  check('④ 男女各一套主体', [...new Set(fixtures.map(f => f.subjectKey))].sort().join(',') === 'female,male')
  check('④ 两个新修饰档也在 fixture 里 (自动跟着档位表走)',
    fixtures.some(f => f.tierSlug === 'soft-cool') && fixtures.some(f => f.tierSlug === 'weathered-rough'))
  check('④ 每组 token 逐字取自档位表',
    fixtures.every(f => f.tierTokens === (getCharacterAestheticOption(f.tierSlug)?.tokens || '')))

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ⑤ 非人豁免 image + video 两侧仍对称 (异化走另一条通道)')
  // ══════════════════════════════════════════════════════════════════════
  const imagesSrc = readSrc('backend/src/routes/images.ts')
  const videoSrc = readSrc('backend/src/services/video-generation.ts')
  const gateSrc = readSrc('backend/src/utils/character-aesthetic-gate.ts')
  const videoInjectSrc = readSrc('backend/src/utils/character-aesthetic-prompt-injection.ts')
  check('⑤ 闸门本身一字未动 (decideShotAesthetic 仍在两侧共用)',
    gateSrc.includes('export function decideShotAesthetic')
    && imagesSrc.includes('injectAestheticIntoShotPrompt')
    && videoInjectSrc.includes('injectAestheticIntoVideoPrompt'))
  check('⑤ 非人豁免仍是『角色级标记 ⇒ 不注入剧集级 token』',
    gateSrc.includes('all-characters-non-human') && gateSrc.includes('character-marked-non-human'))
  check('⑤ 生图侧与生视频侧都调了异化 override 的注入 (两侧对称)',
    imagesSrc.includes('injectOverrideIntoAppearanceBlocks') && videoSrc.includes('injectOverrideIntoAppearanceBlocks')
    && imagesSrc.includes('ensureOverrideInPrompt') && videoSrc.includes('ensureOverrideInPrompt'))
  check('⑤ 异化 override 走【角色 traits】通道 (不进剧集级族/修饰)',
    readSrc('backend/src/utils/character-aesthetic-override.ts').includes('APPEARANCE_BLOCK_RE')
    && !readSrc('backend/src/utils/character-aesthetic-override.ts').includes('CHARACTER_AESTHETIC_MODIFIERS'))
  check('⑤ 异化 token 不受 029 非人豁免约束 (非人角色正是目标用户)',
    readSrc('backend/src/utils/character-aesthetic-override.ts').includes('isNonHuman') === false)
  check('⑤ 落库 prompt 口径不变 (只改生成期请求层)',
    imagesSrc.includes('injectOverrideIntoAppearanceBlocks') && videoSrc.includes('injectOverrideIntoAppearanceBlocks'))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main()
