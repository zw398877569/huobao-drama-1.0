/**
 * ★ msg-20261219-004 离线断言 —— 003 返工：两个新画风预设的两个实现偏差
 *   ① 落库路径「自己剥自己」：token 里带全局相冲词 ⇒ 落库那步 (applyQualityChecklist / 全局词表)
 *      会削掉它 ⇒ 落库文本与实际发给 provider 的 token 不一致
 *   ② 中文名被既有预设抢：resolveVisualStyle('半写实厚涂') → realistic
 *
 *   cd backend && npx tsx ../scripts/assert/assert-fix-visual-style-preset-selfstrip-and-keyword-collision-20261219-004.ts
 *
 * 【零副作用】零 HTTP / 零 DB / 零 LLM / 不生成任何素材 ⇒ 零扣费。
 *
 * 【覆盖】
 *   AC1 落库路径（真实函数 applyQualityChecklist）自指不剥 + token 不含任何全局相冲词（子串判定）
 *   AC2 落库路径也有自指断言（两个预设 × 镜头 token / 角色 token / 安全尾 三段全跑）
 *   AC3 keywords 互不抢（新预设的每个 keyword 与任何别的预设的 keyword 互不包含 —— 两个方向都查）
 *   AC4 中文名可解析（★ 每个 keyword 都能解析回自己 —— 比只测一个中文名更强）
 *   AC5 全量 22 条 keywords 两两互含体检（输出全部命中组合；既有冲突只报告不改）
 *   AC6 既有断言零回归（003 断言已同步到新 slug；画风总数仍是 22）
 *   AC7 两套剥词口径的事实已写进项目文档（落库 vs 生成期）
 *   AC8 知识库同步（slug / label / keywords + 『不绑模型』口径 + last_updated）
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { existsSync } from 'node:fs'
import {
  VISUAL_STYLES,
  resolveVisualStyle,
  composeFinalImagePrompt,
  styleWordLexicon,
} from '../../backend/src/utils/visual-style-prompt.ts'
import { applyQualityChecklist, getSlopRules } from '../../backend/src/services/prompt-quality.ts'
import {
  NEGATIVE_PROMPT_PRESETS,
  getPresetById,
  getPresetByStyle,
} from '../../backend/src/services/negative-prompt-presets.ts'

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

const THICK = '2_5d_thick_paint'   // 半写实厚涂（2.5D 漫改向）—— 004 改名（原 semi_realistic_2_5d 含 'realistic'）
const GAME = 'game_movie_cg'      // 游戏电影CG —— 004 改名（原 game_cinematic_cg 含 'cinematic'）
const NEW_SLUGS = [THICK, GAME]

const byslug = (slug: string) => VISUAL_STYLES.find((s) => s.slug === slug)
const lower = (s: string) => String(s || '').toLowerCase()

/**
 * ★ 全局相冲词表 = styleWordLexicon() —— 它是【代码里真正用的那张全局表】
 *   (所有预设的 keywords + 所有预设的 conflictWords + 旧尾巴 marker)。
 *   ⇒ PHOTOREAL / ILLUSTRATED 两个家族词全在里面（realistic / cinematic / anime / photographic /
 *   film grain / oil painting / hand-painted …）⇒ 用它判一次就覆盖 AC1 的家族要求 + 其它预设的 keyword。
 */
const LEXICON = styleWordLexicon().map(lower).filter(Boolean)
/** 提示词质量清单（落库那步真正跑的那张表）里的词 */
const SLOP_WORDS = getSlopRules().map((r) => lower(r.slop)).filter(Boolean)

/** token 里命中了哪些全局相冲词（子串判定，忽略大小写） */
function lexiconHits(text: string): string[] {
  const t = lower(text)
  return LEXICON.filter((w) => t.includes(w))
}
/** token 里命中了哪些 SLOP 词 */
function slopHits(text: string): string[] {
  const t = lower(text)
  return SLOP_WORDS.filter((w) => t.includes(w))
}

async function main() {
  // ══════════════════════════════════════════════════════════════════════
  group('AC1 + AC2 落库路径自指不剥（003 只验了生成期那一半 ⇒ 这里补上）')
  // ══════════════════════════════════════════════════════════════════════
  for (const slug of NEW_SLUGS) {
    const d = byslug(slug)
    check(`${slug}: 预设存在`, !!d, VISUAL_STYLES.map((s) => s.slug))
    if (!d) continue
    const parts: Array<[string, string]> = [
      ['镜头 token', d.shotTokens],
      ['角色 token', d.characterTokens],
      ['安全尾', d.suffix],
    ]
    for (const [label, text] of parts) {
      // ★ 落库那步的真实函数：applyQualityChecklist（storyboard-tools.ts:373/526 落库时跑它）
      const q = applyQualityChecklist(text, 'image')
      check(`${slug} ${label}: 落库那步 applyQualityChecklist 一个字都没改（removed = [] 且文本逐字不变）`,
        q.fired.length === 0 && q.cleaned === text, q.fired.map((f) => f.rule.slop))
      // ★ 不含任何全局相冲词（子串判定）—— 含 SLOP 词 + 含全局词表里的词
      const lex = lexiconHits(text)
      check(`${slug} ${label}: 不含任何全局相冲词（styleWordLexicon 全表, 子串判定）`, lex.length === 0, lex)
      const slop = slopHits(text)
      check(`${slug} ${label}: 不含提示词质量清单（SLOP）里的任何词`, slop.length === 0, slop)
    }
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC3 keywords 互不抢（新预设 vs 既有 20 条，两个方向都查）')
  // ══════════════════════════════════════════════════════════════════════
  for (const slug of NEW_SLUGS) {
    const d = byslug(slug)!
    const hits: string[] = []
    for (const kw of d.keywords) {
      for (const other of VISUAL_STYLES) {
        if (other.slug === slug) continue
        for (const okw of other.keywords) {
          const a = lower(kw)
          const b = lower(okw)
          if (a.includes(b)) hits.push(`${slug}:'${kw}' ⊃ ${other.slug}:'${okw}'`)
          if (b.includes(a)) hits.push(`${slug}:'${kw}' ⊂ ${other.slug}:'${okw}'`)
        }
      }
    }
    check(`${slug}: 每个 keyword 与任何既有预设的 keyword 互不包含`, hits.length === 0, hits)
  }
  check('★ slug 本身也不含既有 keyword（AC3 点名的坑：slug 全等优先能兜住 slug 查询，keywords 路径会撞）',
    NEW_SLUGS.every((slug) => {
      const mine = lower(slug)
      return !VISUAL_STYLES.some((o) => o.slug !== slug && o.keywords.some((k) => mine.includes(lower(k)) || lower(k).includes(mine)))
    }),
    NEW_SLUGS.map((slug) => {
      const mine = lower(slug)
      return VISUAL_STYLES.filter((o) => o.slug !== slug && o.keywords.some((k) => mine.includes(lower(k)) || lower(k).includes(mine)))
        .map((o) => o.slug)
    }))

  // ══════════════════════════════════════════════════════════════════════
  group('AC4 中文名 / 每个 keyword 都能解析回自己')
  // ══════════════════════════════════════════════════════════════════════
  for (const slug of NEW_SLUGS) {
    const d = byslug(slug)!
    for (const kw of d.keywords) {
      check(`${slug}: resolveVisualStyle('${kw}') === 自己`, resolveVisualStyle(kw).slug === slug, resolveVisualStyle(kw).slug)
    }
    check(`${slug}: resolveVisualStyle(slug) === 自己`, resolveVisualStyle(slug).slug === slug, resolveVisualStyle(slug).slug)
  }
  check('resolveVisualStyle(2.5D 漫改) === 半写实厚涂（003 时是 realistic ⇒ 004 已修）',
    resolveVisualStyle('2.5D 漫改').slug === THICK, resolveVisualStyle('2.5D 漫改').slug)
  check('resolveVisualStyle(游戏电影CG) === 游戏电影CG',
    resolveVisualStyle('游戏电影CG').slug === GAME, resolveVisualStyle('游戏电影CG').slug)
  check('★ 既有 20 个预设的解析结果零回归（每个既有 slug 仍解析回自己）',
    VISUAL_STYLES.filter((p) => !NEW_SLUGS.includes(p.slug)).every((p) => resolveVisualStyle(p.slug).slug === p.slug),
    VISUAL_STYLES.filter((p) => !NEW_SLUGS.includes(p.slug) && resolveVisualStyle(p.slug).slug !== p.slug).map((p) => p.slug))

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 全量 26 条 keywords 两两互含体检（既有冲突只报告、不改）')
  // ══════════════════════════════════════════════════════════════════════
  const hitsAll: string[] = []
  for (let i = 0; i < VISUAL_STYLES.length; i++) {
    for (let j = 0; j < VISUAL_STYLES.length; j++) {
      if (i === j) continue
      const A = VISUAL_STYLES[i]
      const B = VISUAL_STYLES[j]
      for (const ka of A.keywords) {
        for (const kb of B.keywords) {
          if (lower(ka).includes(lower(kb))) hitsAll.push(`${A.slug}:'${ka}' ⊃ ${B.slug}:'${kb}'`)
        }
      }
    }
  }
  const hitsNew = hitsAll.filter((h) => NEW_SLUGS.some((s) => h.includes(`${s}:`)))
  const hitsOld = hitsAll.filter((h) => !NEW_SLUGS.some((s) => h.includes(`${s}:`)))
  console.log(`    ▸ 互含命中总数 = ${hitsAll.length}（其中涉及新预设 = ${hitsNew.length}）`)
  if (hitsOld.length) {
    console.log(`    ▸ ★既有互含（只报告、不改既有预设；AC5 要求）:`)
    for (const h of hitsOld.slice(0, 20)) console.log(`      - ${h}`)
  }
  check('★ 涉及【新预设】的互含命中 = 0', hitsNew.length === 0, hitsNew)
  check('体检跑到了全量（26 条 × 全部 keywords）',
    hitsAll.length === hitsNew.length + hitsOld.length && VISUAL_STYLES.length === 26, VISUAL_STYLES.length)

  // ══════════════════════════════════════════════════════════════════════
  group('AC6 既有断言零回归 + 反向词表跟着改名')
  // ══════════════════════════════════════════════════════════════════════
  check('画风预设总数 = 26（既有 22 逐字不动 + msg-20261225-017 新增 4）', VISUAL_STYLES.length === 26, VISUAL_STYLES.length)
  check('回落预设仍是写实（VISUAL_STYLES[0] 未被动）', VISUAL_STYLES[0].slug === 'realistic', VISUAL_STYLES[0].slug)
  const assert003 = readOpt('scripts/assert/assert-add-two-visual-style-presets-20261219-003.ts')
  check('003 的断言已同步到新 slug（不是静默改期望值）',
    assert003.includes(THICK) && assert003.includes(GAME)
    && !assert003.includes('semi_realistic_2_5d') && !assert003.includes('game_cinematic_cg'),
    { hasNew: assert003.includes(THICK) && assert003.includes(GAME) })
  check('★ 003 断言里记着【原文措辞】那一版（留档是原文，不是新措辞）',
    assert003.includes('ORIGINAL_PHRASES') && assert003.includes('semi-realistic') && assert003.includes('game-cinematic'))
  for (const slug of NEW_SLUGS) {
    const neg = getPresetById(slug)
    check(`${slug}: 反向词表条目跟着改名（id 对得上 / keywords 非空 / prompt 非空）`,
      !!neg && neg.id === slug && neg.keywords.length > 0 && neg.prompt.trim().length > 20, neg)
    const label = byslug(slug)!.label
    check(`${slug}: getPresetByStyle('${label}') 命中反向词条目`,
      getPresetByStyle(label).id === slug, getPresetByStyle(label).id)
  }
  check('反向词表条目数没变（8 旧 + 2 新 = 10）', NEGATIVE_PROMPT_PRESETS.length === 10, NEGATIVE_PROMPT_PRESETS.length)

  // ══════════════════════════════════════════════════════════════════════
  group('AC7 两套剥词口径的事实已记录（落库 vs 生成期）')
  // ══════════════════════════════════════════════════════════════════════
  const doc = readOpt('docs/visual-style-presets.md')
  check('项目文档写明：落库那步走 applyQualityChecklist / 质量清单',
    /applyQualityChecklist/.test(doc) && /落库/.test(doc))
  check('项目文档写明：生成期走各预设自己的 conflictWords（两套不同源）',
    /conflictWords/.test(doc) && /(两套|不同源)/.test(doc))
  const ref = readOpt('docs/visual-style-preset-reference-prompts-20261219.md')
  check('留档 §⑤ 记着 004 的旧→新措辞对照',
    /§⑤/.test(ref) && ref.includes('semi-realistic') && ref.includes('semi-real')
    && ref.includes('game-cinematic') && ref.includes('game-movie')
    && ref.includes('35mm film grain') && ref.includes('35mm analog grain'))
  check('留档里记着两个改名（slug / 中文名）与原因',
    ref.includes('semi_realistic_2_5d') && ref.includes('game_cinematic_cg')
    && ref.includes('2_5d_thick_paint') && ref.includes('game_movie_cg'))

  // ══════════════════════════════════════════════════════════════════════
  group('AC8 知识库同步')
  // ══════════════════════════════════════════════════════════════════════
  const kbPath = resolve(process.env.HOME || '', 'Obsidian/claude-memory/projects/huobao-drama-visual-style-pipeline.md')
  if (existsSync(kbPath)) {
    const kb = readFileSync(kbPath, 'utf8')
    check('知识库已同步两个新 slug', kb.includes(THICK) && kb.includes(GAME))
    check('知识库写明『不绑模型』口径', /不绑模型|不绑定模型/.test(kb))
    check('知识库 frontmatter last_updated 已更新', /last_updated:\s*2026-12-(19|20)/.test(kb),
      (kb.match(/last_updated:.*/) || [])[0])
  } else {
    console.log('  (本机没有 vault 知识库文件 ⇒ 跳过该项)')
  }

  // ══════════════════════════════════════════════════════════════════════
  group('附: 生成期链路仍拿到完整 token（落库与 provider 实收一致）')
  // ══════════════════════════════════════════════════════════════════════
  for (const slug of NEW_SLUGS) {
    const d = byslug(slug)!
    const out = composeFinalImagePrompt({ style: slug, assetKind: 'shot', subject: '一个角色站在废弃工厂里' })
    check(`${slug}: 最终提示词以【完整】画风 token 开头（没被任何一层削短）`,
      out.prompt.startsWith(d.shotTokens) && out.styleSlug === slug,
      { head: out.prompt.slice(0, 90) })
  }

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
