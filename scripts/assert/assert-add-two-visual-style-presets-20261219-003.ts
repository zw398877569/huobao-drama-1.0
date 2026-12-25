/**
 * ★ msg-20261219-003 离线断言 —— 新增两个剧集画风预设
 *   ① 半写实厚涂 (2.5D 漫改向)   slug = 2_5d_thick_paint
 *   ② 游戏电影CG (爱死机向)       slug = game_movie_cg
 *
 * ★ msg-20261219-004 返工后本文件的期望值已同步（不是静默改）：slug / label / keywords 与 token 措辞
 *   都换了 —— 原因【落库路径自剥 + keywords 互抢】与新旧对照见 docs/visual-style-preset-reference-prompts-20261219.md §⑤。
 *
 *   cd backend && npx tsx ../scripts/assert/assert-add-two-visual-style-presets-20261219-003.ts
 *
 * 【零副作用】零 HTTP / 零 DB / 零 LLM / 不生成任何素材（纯函数 + 源码静态核对）⇒ 零扣费。
 *   ★ 样例图由用户在 app 里点生成（AC7 只保证入口与 slug 解析可用）。
 *
 * 【覆盖】
 *   AC1 两条预设条目齐全 + 追加在末尾（回落仍是写实）
 *   AC2 ★自指不剥：自己的 token 一个字都不能被自己的 conflictWords 剥掉（用真实的剥词函数判）
 *   AC3 ★关键措辞钉死（缺一即失败）
 *   AC4 反向词表两条（与 conflictWords 是两套机制）
 *   AC5 解析唯一 + 既有 20 个预设逐字零回归（与基线 commit 比对）
 *   AC6 已认可的提示词原文留档
 *   AC7 样例图入口（image_type='style_thumbnail' + style=<slug>）可用
 *   AC8 既有断言台的画风计数同步为 22
 *   AC9 知识库同步（slug/label/keywords + 『不绑模型』口径）
 *   AC10 不越界（不碰注入机制 / 不碰既有 20 个预设 / 不绑模型 / 不碰前端）
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { execSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  VISUAL_STYLES,
  resolveVisualStyle,
  composeFinalImagePrompt,
  stripConflictingStyleWords,
  splitStyleTokens,
} from '../../backend/src/utils/visual-style-prompt.ts'
import {
  NEGATIVE_PROMPT_PRESETS,
  getPresetByStyle,
  getPresetById,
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

const THICK = '2_5d_thick_paint'
const GAME = 'game_movie_cg'
const NEW_SLUGS = [THICK, GAME]

/** ★ AC3 钉死的关键措辞（缺一即失败，防以后被"优化"掉） */
const REQUIRED_PHRASES: Record<string, string[]> = {
  [THICK]: [
    '2.5D',
    'semi-real',
    'thick-paint impasto',
    'visible sculpted brush strokes',
    'stylized angular character design',
    'sharp cheekbones and jawline',
    'painted surface texture instead of photo-real skin',
  ],
  [GAME]: [
    '3D CGI',
    'game-movie character render',
    'stylized angular facial proportions',
    'sculpted planes',
    'stylized skin shading with sculpted form instead of photo-real skin pores',
    'volumetric haze',
    '35mm analog grain',
  ],
}

/** ★ 003 当时那版措辞（= 用户已认可的提示词原文里的说法）—— 留档文档里保持的就是这一版 */
const ORIGINAL_PHRASES: Record<string, string[]> = {
  [THICK]: [
    '2.5D',
    'semi-realistic',
    'thick-paint impasto',
    'visible sculpted brush strokes',
    'stylized angular character design',
    'sharp cheekbones and jawline',
    'hand-painted surface texture instead of photographic skin',
  ],
  [GAME]: [
    '3D CGI',
    'game-cinematic character render',
    'stylized angular facial proportions',
    'sculpted planes',
    'stylized skin shading with sculpted form instead of real photographic pores',
    'volumetric haze',
    '35mm film grain',
  ],
}

const byslug = (slug: string) => VISUAL_STYLES.find((s) => s.slug === slug)
const ownTokens = (slug: string): string[] => {
  const d = byslug(slug)!
  return [...splitStyleTokens(d.shotTokens), ...splitStyleTokens(d.characterTokens), ...splitStyleTokens(d.suffix)]
    .map((t) => t.toLowerCase())
}

/** 一条预设的完整身份（用于与基线 commit 逐字比对） */
const identity = (p: any) => JSON.stringify({
  slug: p.slug,
  label: p.label,
  hint: p.hint ?? null,
  keywords: p.keywords,
  shotTokens: p.shotTokens,
  characterTokens: p.characterTokens,
  suffix: p.suffix,
  photorealFamily: p.photorealFamily ?? null,
  conflictWords: p.conflictWords,
})

/** ★ 基线 commit = 本单开工前 master 的 HEAD（msg-20261219-002 交付） */
const BASE_COMMIT = '370eb450'

async function loadBaselineStyles(): Promise<any[] | null> {
  try {
    const src = execSync(`git show ${BASE_COMMIT}:backend/src/utils/visual-style-prompt.ts`, {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 8 * 1024 * 1024,
    })
    const tmp = join(tmpdir(), `vsp-baseline-${Date.now()}.ts`)
    writeFileSync(tmp, src, 'utf8')
    const mod = await import(pathToFileURL(tmp).href)
    return mod.VISUAL_STYLES
  } catch (e: any) {
    console.log(`  (基线 commit ${BASE_COMMIT} 取不到: ${e?.message})`)
    return null
  }
}

async function main() {
  // ══════════════════════════════════════════════════════════════════════
  group('AC1 两条预设条目齐全 (VISUAL_STYLES 追加两条)')
  // ══════════════════════════════════════════════════════════════════════
  // ★ msg-20261225-017 又新增 4 个 ⇒ 共 26 个（既有 20 + 003 新增 2 + 017 新增 4）
  check('画风预设总数 = 26 (既有 20 + 本单 2 + 017 新增 4)', VISUAL_STYLES.length === 26, VISUAL_STYLES.length)
  check('回落预设仍是写实 (VISUAL_STYLES[0] 未被动 —— 新增只能追加在末尾)',
    VISUAL_STYLES[0].slug === 'realistic', VISUAL_STYLES[0].slug)
  for (const slug of NEW_SLUGS) {
    const d = byslug(slug)
    check(`${slug}: 条目存在`, !!d, VISUAL_STYLES.map((s) => s.slug))
    check(`${slug}: slug 全小写下划线`, /^[a-z0-9_]+$/.test(d?.slug || ''), d?.slug)
    check(`${slug}: label/hint/keywords/shotTokens/characterTokens/suffix/conflictWords 齐全`,
      !!d?.label && !!d?.hint && Array.isArray(d?.keywords) && d!.keywords.length > 0
      && !!d?.shotTokens && !!d?.characterTokens && d?.suffix !== undefined
      && Array.isArray(d?.conflictWords) && d!.conflictWords.length > 0, d)
    check(`${slug}: keywords 含 slug 本身 + 至少一个中文说法`,
      (d?.keywords || []).includes(slug) && (d?.keywords || []).some((k: string) => /[一-鿿]/.test(k)), d?.keywords)
    // ★ 本单的两条排在【末尾区】；其后是 017 新增的 4 条（新增永远追加 ⇒ 既有解析顺序不变）
    const LATER = ['korean_webtoon', 'chibi_comedy', 'cyberpunk', 'pixel_art']
    check(`${slug}: 排在末尾（不改变既有解析顺序）`,
      VISUAL_STYLES.slice(-LATER.length).map((s) => s.slug).join(',') === LATER.join(',')
      && VISUAL_STYLES[VISUAL_STYLES.length - LATER.length - 2].slug === THICK
      && VISUAL_STYLES[VISUAL_STYLES.length - LATER.length - 1].slug === GAME,
      VISUAL_STYLES.slice(-6).map((s) => s.slug))
  }
  check('半写实厚涂: photorealFamily 不是写实家族', byslug(THICK)?.photorealFamily !== true, byslug(THICK)?.photorealFamily)
  check('游戏电影CG: photorealFamily 不是写实家族', byslug(GAME)?.photorealFamily !== true, byslug(GAME)?.photorealFamily)
  check('★ 不绑模型（预设里没有 model / provider 字段 —— 用户 2026-12-19 拍板）',
    NEW_SLUGS.every((s) => !/model|provider|gpt-image|minimax|nano-banana/i.test(
      JSON.stringify(byslug(s)).replace(/"keywords":\[[^\]]*\]/, ''))),
    NEW_SLUGS.map((s) => Object.keys(byslug(s) || {})))

  // ══════════════════════════════════════════════════════════════════════
  group('AC2 ★自指不剥（最容易踩：conflictWords 不能整体照抄两族）')
  // ══════════════════════════════════════════════════════════════════════
  for (const slug of NEW_SLUGS) {
    const d = byslug(slug)!
    const shot = stripConflictingStyleWords(d.shotTokens, d.conflictWords)
    const char = stripConflictingStyleWords(d.characterTokens, d.conflictWords)
    const tail = stripConflictingStyleWords(d.suffix, d.conflictWords)
    check(`${slug}: 自己的镜头 token 一个字都没被自己的表剥掉`,
      shot.removed.length === 0 && shot.text === d.shotTokens, shot.removed)
    check(`${slug}: 自己的角色 token 一个字都没被自己的表剥掉`,
      char.removed.length === 0 && char.text === d.characterTokens, char.removed)
    check(`${slug}: 自己的安全尾也没被自己的表剥掉`,
      tail.removed.length === 0 && tail.text === d.suffix, tail.removed)
  }
  check('★ 半写实厚涂: conflictWords 不含自指词 (photographic / anime / 手绘 / 厚涂 / 半写实 / 插画风)',
    !['photographic', 'anime', '手绘', '厚涂', '半写实', '插画风']
      .some((w) => (byslug(THICK)?.conflictWords || []).includes(w)),
    (byslug(THICK)?.conflictWords || []).filter((w: string) => ['photographic', 'anime', '手绘', '厚涂', '半写实', '插画风'].includes(w)))
  check('★ 游戏电影CG: conflictWords 不含自指词 (cinematic / photographic / film grain)',
    !['cinematic', 'photographic', 'film grain']
      .some((w) => (byslug(GAME)?.conflictWords || []).includes(w)),
    (byslug(GAME)?.conflictWords || []).filter((w: string) => ['cinematic', 'photographic', 'film grain'].includes(w)))
  check('★ 两条新预设的相冲表都不是现成两族的整体照抄',
    NEW_SLUGS.every((s) => {
      const mine = [...(byslug(s)?.conflictWords || [])].map((w) => w.toLowerCase()).sort().join('|')
      const family = [...PHOTOREAL_FAMILY, ...ILLUSTRATED_FAMILY].map((w) => w.toLowerCase()).sort().join('|')
      return mine !== family
    }))
  check('★ 两条新预设的相冲表内容互不相同（逐风格独立）',
    [...(byslug(THICK)?.conflictWords || [])].sort().join('|')
    !== [...(byslug(GAME)?.conflictWords || [])].sort().join('|'))
  // 跨预设: 新表的相冲词不得正好是别的画风的 token（否则"选了 A 被剥成 B"）
  for (const slug of NEW_SLUGS) {
    const mine = new Set((byslug(slug)?.conflictWords || []).map((w) => w.toLowerCase()))
    const hits: string[] = []
    for (const other of VISUAL_STYLES) {
      if (other.slug === slug) continue
      for (const t of ownTokens(other.slug)) if (mine.has(t)) hits.push(`${other.slug}:${t}`)
    }
    check(`${slug}: 相冲表不含任何别的画风的 token`, hits.length === 0, hits)
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC3 ★关键措辞钉死（缺一即失败）')
  // ══════════════════════════════════════════════════════════════════════
  for (const slug of NEW_SLUGS) {
    const d = byslug(slug)!
    const missingShot = REQUIRED_PHRASES[slug].filter((p) => !d.shotTokens.includes(p))
    const missingChar = REQUIRED_PHRASES[slug].filter((p) => !d.characterTokens.includes(p))
    check(`${slug}: 镜头 token 含全部关键措辞`, missingShot.length === 0, missingShot)
    check(`${slug}: 角色 token 含全部关键措辞`, missingChar.length === 0, missingChar)
  }
  check('半写实厚涂: 措辞来自用户已认可那版（2.5D + semi-real + 棱角骨相）★ 004 已把含相冲词的措辞换成等义写法',
    /2\.5D animation-influenced semi-real illustration/.test(byslug(THICK)!.shotTokens)
    && /stylized angular character design, strong defined bone structure, sharp cheekbones and jawline/.test(byslug(THICK)!.shotTokens),
    byslug(THICK)!.shotTokens)
  check('游戏电影CG: 措辞来自用户已认可那版（game-movie + 雕塑化面部）★ 004 已把含相冲词的措辞换成等义写法',
    /3D CGI game-movie character render/.test(byslug(GAME)!.shotTokens)
    && /stylized skin shading with sculpted form instead of photo-real skin pores/.test(byslug(GAME)!.shotTokens),
    byslug(GAME)!.shotTokens)

  // ══════════════════════════════════════════════════════════════════════
  group('AC4 反向词表（与 conflictWords 是两套机制）')
  // ══════════════════════════════════════════════════════════════════════
  for (const slug of NEW_SLUGS) {
    const p = getPresetById(slug)
    check(`${slug}: 反向词表有条目 / id 对得上 / keywords 非空 / prompt 非空`,
      !!p && p.id === slug && p.keywords.length > 0 && p.prompt.trim().length > 20, p)
  }
  const thickNeg = getPresetById(THICK)?.prompt || ''
  const gameNeg = getPresetById(GAME)?.prompt || ''
  check('半写实厚涂 反向词含【照片级写实 / 3D 渲染 / 线稿平涂】三类相冲词',
    /photorealistic|photograph/i.test(thickNeg) && /3d render/i.test(thickNeg) && /line art|cel shading/i.test(thickNeg),
    thickNeg)
  check('游戏电影CG 反向词含【照片级写实 / 线稿平涂】（★ 不含 3d render —— 本风格本身就是 3D CGI）',
    /photorealistic|real human photo/i.test(gameNeg) && /line art|cel shading/i.test(gameNeg)
    && !/3d render/i.test(gameNeg), gameNeg)
  check('getPresetByStyle(2.5D 漫改) 命中新条目（不被 realistic 的"写实"抢走）',
    getPresetByStyle('2.5D 漫改').id === THICK, getPresetByStyle('2.5D 漫改').id)
  check('getPresetByStyle(游戏电影CG) 命中新条目（不被 realistic 的"电影"抢走）',
    getPresetByStyle('游戏电影CG').id === GAME, getPresetByStyle('游戏电影CG').id)
  check('getPresetByStyle(slug) 也命中（界面下拉传的是 slug）',
    getPresetByStyle(THICK).id === THICK && getPresetByStyle(GAME).id === GAME)

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 解析唯一 + 既有 20 个预设零回归')
  // ══════════════════════════════════════════════════════════════════════
  for (const slug of NEW_SLUGS) {
    check(`resolveVisualStyle('${slug}') 命中自己`, resolveVisualStyle(slug).slug === slug, resolveVisualStyle(slug).slug)
  }
  check('★ 全部 26 个预设: resolveVisualStyle(slug) 都命中自己（slug 全等优先 ⇒ 新预设不抢既有）',
    VISUAL_STYLES.every((p) => resolveVisualStyle(p.slug).slug === p.slug),
    VISUAL_STYLES.filter((p) => resolveVisualStyle(p.slug).slug !== p.slug).map((p) => p.slug))
  const baseline = await loadBaselineStyles()
  if (baseline) {
    const changed = baseline.filter((b: any) => {
      const now = byslug(b.slug)
      return !now || identity(now) !== identity(b)
    }).map((b: any) => b.slug)
    check(`★ 既有 ${baseline.length} 个预设逐字未改（与基线 commit ${BASE_COMMIT} 比对：label/hint/keywords/tokens/suffix/conflictWords 全量）`,
      changed.length === 0, changed)
    check('★ 基线里没有本单的两个 slug（确实是新增，不是改写）',
      !baseline.some((b: any) => NEW_SLUGS.includes(b.slug)),
      baseline.map((b: any) => b.slug).filter((s: string) => NEW_SLUGS.includes(s)))
  } else {
    check('★ 基线比对（拿不到基线 commit 时不静默放过）', false, 'baseline unavailable')
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC6 已认可的提示词原文留档')
  // ══════════════════════════════════════════════════════════════════════
  const docPath = 'docs/visual-style-preset-reference-prompts-20261219.md'
  const doc = readOpt(docPath)
  check(`${docPath} 存在`, !!doc)
  check('留档含 6 篇原文（q_2d_c / q_2d_d / p_ldr_a / p_ldr_b / q_ldr_c / q_ldr_d）',
    ['q_2d_c', 'q_2d_d', 'p_ldr_a', 'p_ldr_b', 'q_ldr_c', 'q_ldr_d'].every((k) => doc.includes(k)))
  // ★ 留档是【原文】⇒ 里面保持的是 003 当时那版措辞（原文逐字不改）；
  //   预设 token 改成了等义措辞（004）⇒ 两者的对照记在留档 §⑤。
  check('留档含【原文】的关键措辞（003 那版：semi-realistic / game-cinematic / 35mm film grain …）',
    ORIGINAL_PHRASES[THICK].every((p) => doc.includes(p)) && ORIGINAL_PHRASES[GAME].every((p) => doc.includes(p)))
  check('★ 留档 §⑤ 记着 004 的措辞对照（旧→新 + 为什么换）',
    /§⑤/.test(doc) && doc.includes('semi-realistic') && doc.includes('semi-real') && doc.includes('game-cinematic') && doc.includes('game-movie'))
  check('留档写明怎么复现（gpt-image-2.5 直连 + 原文逐字）',
    /gpt-image-2\.5/.test(doc) && /复现/.test(doc))

  // ══════════════════════════════════════════════════════════════════════
  group('AC7 样例图入口可用（★ 图由用户在 app 里点生成，本单零生成）')
  // ══════════════════════════════════════════════════════════════════════
  const imgRoute = read('backend/src/routes/images.ts')
  check('后端支持 image_type=style_thumbnail + style=<slug> 覆盖（入口已存在）',
    /style_thumbnail/.test(imgRoute) && /styleOverride/.test(imgRoute))
  for (const slug of NEW_SLUGS) {
    const out = composeFinalImagePrompt({ style: slug, assetKind: 'shot', subject: '一个女孩站在画廊里' })
    check(`${slug}: 样例图提示词以该画风 token 开头（同一串 token、位置=最前）`,
      out.prompt.startsWith(byslug(slug)!.shotTokens) && out.styleSlug === slug,
      { head: out.prompt.slice(0, 80), styleSlug: out.styleSlug })
    check(`${slug}: 样例图提示词带上该画风自己的安全尾`,
      out.prompt.includes(byslug(slug)!.suffix), out.prompt.slice(-90))
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC8 既有断言台的画风计数同步（20 → 26）')
  // ══════════════════════════════════════════════════════════════════════
  const countFiles = [
    'scripts/assert/assert-visual-style-system-2.0.ts',
    'scripts/assert/assert-aesthetic-dropdown-032.ts',
    'scripts/assert/assert-episode-id-in-url.ts',
    'scripts/assert/assert-folk-horror-style-preset-20261211-007.ts',
    'scripts/assert/assert-style-candidates-unwrap.ts',
    'scripts/assert/assert-style-recommend-truncation-005.ts',
    'scripts/assert/assert-style-thumb-local-first.ts',
  ]
  for (const f of countFiles) {
    const src = readOpt(f)
    check(`${f}: 计数断言已同步为 26`, /\.length === 26/.test(src),
      (src.match(/\.length === \d+/g) || []).slice(0, 4))
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC9 知识库同步 + AC10 不越界')
  // ══════════════════════════════════════════════════════════════════════
  const kb = readOpt('docs/visual-style-presets.md')
  check('项目文档 docs/visual-style-presets.md 提到两条新 slug',
    kb.includes(THICK) && kb.includes(GAME))
  check('项目文档写明『conflictWords 必须精选（自指不剥）』这条口径',
    /精选/.test(kb) && /自指|剥掉/.test(kb))
  const kbVault = join(process.env.HOME || '', 'Obsidian/claude-memory/projects/huobao-drama-visual-style-pipeline.md')
  if (existsSync(kbVault)) {
    const vaultSrc = readFileSync(kbVault, 'utf8')
    check('知识库 huobao-drama-visual-style-pipeline.md 已同步两条 slug',
      vaultSrc.includes(THICK) && vaultSrc.includes(GAME))
    check('知识库写明『不绑模型』口径', /不绑模型|不绑定模型/.test(vaultSrc))
  } else {
    console.log('  (本机没有 vault 知识库文件 ⇒ 跳过该项，仓库内文档已校验)')
  }
  // AC10: 注入机制 / 既有预设 / 模型选择 / 前端 一律没碰
  const styleSrc = read('backend/src/utils/visual-style-prompt.ts')
  check('AC10: 注入机制本身没被改（composeFinalImagePrompt / prepareStyleSlot / stripConflictingStyleWords 逐字在）',
    /export function composeFinalImagePrompt/.test(styleSrc)
    && /export function prepareStyleSlot/.test(styleSrc)
    && /export function stripConflictingStyleWords/.test(styleSrc))
  check('AC10: 前端不用改（画风清单由后端 /style-presets 驱动）',
    !read('frontend/app/pages/index.vue').includes(THICK) && !read('frontend/app/pages/index.vue').includes(GAME))
  const modelFiles = ['backend/src/services/image-generation.ts', 'backend/src/routes/images.ts', 'backend/src/configs/model-list.json']
  check('AC10: 模型选择逻辑没被这两个 slug 牵动',
    modelFiles.every((f) => !readOpt(f).includes(THICK) || f.includes('images.ts')))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

// ── 现成两族词表（只用于『不能整体照抄』的判定） ─────────────────────────
const PHOTOREAL_FAMILY = [
  'photorealistic', 'photorealism', 'photographic', 'photography', 'photorealistic render',
  'realistic', 'realism', 'lifelike', 'hyperrealistic',
  'cinematic', 'cinematography', 'film still', 'movie still', 'film grain', 'anamorphic',
  'dramatic lighting', 'cinematic lighting', 'studio photography', 'candid photography',
  '3d render', '3d-rendered', 'digital art', 'dslr', 'hdr photo', 'octane render',
  '写实', '写实感', '写实风格', '真人', '实拍', '拟真', '真实感', '真实质感',
  '电影感', '电影风格', '电影剧照', '剧照', '摄影感', '实景拍摄', '高清摄影',
]
const ILLUSTRATED_FAMILY = [
  'anime', 'manga', 'cel-shaded', 'cel shading', 'cartoon', 'comic book', 'halftone',
  'watercolor', 'watercolour', 'ink wash', 'traditional chinese painting', 'xieyi',
  'hand-painted illustration', 'hand painted illustration', 'oil painting', 'gouache',
  'line art', 'storyboard art', 'picture book illustration',
  '二次元', '动漫', '卡通', '漫画', '美式漫画', '日漫', '水彩', '水墨', '国画', '写意',
  '手绘', '插画风', '绘本', '工笔画', '油画',
]

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
