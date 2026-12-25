// ★ msg-20261225-017 离线断言 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-style-presets-grouping-20261225-017.ts
//   ★ 纯函数断言 + 源码静态核对 + git 基线比对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】(AC5)
//   ① 4 个新预设齐全且所有必填字段非空
//   ② 既有 22 个预设的 slug / label / shotTokens / characterTokens 逐字不动（对照 git 基线 commit）
//   ③ 新预设的 shotTokens / characterTokens 与既有预设不撞车（段级机械比对）
//   ④ 预设表有 group 字段、26 个预设全部有组、组名合法
//   ⑤ 下拉渲染出组标题且每项落在正确组（源文本核对）
//   ⑥ 既有 032 / 011 / 012 / 013 断言全部保持绿（由 CI 全量台保证）
import { readFileSync, writeFileSync } from 'node:fs'
import { execSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { VISUAL_STYLES } from '../../backend/src/utils/visual-style-prompt.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

/** ★ 基线 commit = 本单改动之前的最后一版预设表（既有 22 条逐字不动 ⇒ 对照它比） */
const BASE_COMMIT = 'a0c010cd'
const NEW_SLUGS = ['korean_webtoon', 'chibi_comedy', 'cyberpunk', 'pixel_art']
/** ★ 每个新预设各自的特征词（该风格的专属描述必须出现在它自己的 token 里） */
const FEATURE_PATTERNS: Record<string, RegExp> = {
  pixel_art: /pixel|dither|low resolution|aliased/i,
  cyberpunk: /neon|cyberpunk|holographic|chrome/i,
  korean_webtoon: /webtoon|manhwa|korean/i,
  chibi_comedy: /chibi|oversized round head|rubbery/i,
}
const GROUP_NAMES = ['二维动画', '三维与仿真', '艺术与特殊']

async function loadBaselineStyles(): Promise<any | null> {
  try {
    const src = execSync(`git show ${BASE_COMMIT}:backend/src/utils/visual-style-prompt.ts`, {
      cwd: ROOT, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024,
    })
    const tmp = join(tmpdir(), `visual-style-baseline-${Date.now()}.ts`)
    writeFileSync(tmp, src, 'utf8')
    return await import(pathToFileURL(tmp).href)
  } catch (e: any) {
    console.log(`  (基线 commit ${BASE_COMMIT} 取不到: ${e?.message})`)
    return null
  }
}

/** token 的逗号分段（做段级撞车比对） */
function segments(token: string): string[] {
  return String(token || '').split(',').map(s => s.trim().toLowerCase()).filter(s => s.length >= 4)
}

async function main() {
  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ① 4 个新预设齐全 + 必填字段非空')
  // ══════════════════════════════════════════════════════════════════════
  for (const slug of NEW_SLUGS) {
    const p = VISUAL_STYLES.find(x => x.slug === slug)
    check(`① 新预设 ${slug} 存在`, !!p)
    if (!p) continue
    check(`① ${slug} 必填字段齐全且非空（label/hint/keywords/shotTokens/characterTokens/suffix/conflictWords/group）`,
      !!p.label && !!p.hint && Array.isArray(p.keywords) && p.keywords.length > 0
      && !!p.shotTokens && !!p.characterTokens && typeof p.suffix === 'string'
      && Array.isArray(p.conflictWords) && p.conflictWords.length > 0 && !!p.group)
    check(`① ${slug} 的 token 自带该风格特征（不是通用词堆砌）`,
      FEATURE_PATTERNS[slug].test(p.shotTokens + ' ' + p.characterTokens))
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ② 既有 22 个预设逐字不动（对照 git 基线）')
  // ══════════════════════════════════════════════════════════════════════
  const baseline = await loadBaselineStyles()
  if (baseline) {
    const baseList = baseline.VISUAL_STYLES as any[]
    const baseSlugs = baseList.map(t => t.slug)
    check('② 基线取到既有预设', baseList.length >= 20, baseList.length)
    const nowBySlug = new Map(VISUAL_STYLES.map(t => [t.slug, t] as const))
    let drift: string[] = []
    for (const b of baseList) {
      const n = nowBySlug.get(b.slug)
      if (!n) { drift.push(`缺失:${b.slug}`); continue }
      if (n.label !== b.label) drift.push(`label:${b.slug}`)
      if (n.shotTokens !== b.shotTokens) drift.push(`shotTokens:${b.slug}`)
      if (n.characterTokens !== b.characterTokens) drift.push(`characterTokens:${b.slug}`)
      if (n.suffix !== b.suffix) drift.push(`suffix:${b.slug}`)
      if (JSON.stringify(n.conflictWords) !== JSON.stringify(b.conflictWords)) drift.push(`conflictWords:${b.slug}`)
    }
    check('② 既有预设的 slug/label/shotTokens/characterTokens/suffix/conflictWords 逐字不动', drift.length === 0, drift)
    check('② 既有预设一个没少（slug 全在）', baseSlugs.every(s => nowBySlug.has(s)))
  } else {
    check('② 基线比对（拿不到基线 commit 时不静默放过）', false, 'baseline unavailable')
  }

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ③ 新预设的 token 与既有预设不撞车（段级机械比对）')
  // ══════════════════════════════════════════════════════════════════════
  const existing = VISUAL_STYLES.filter(t => !NEW_SLUGS.includes(t.slug))
  const existingSegs = new Map<string, string>()
  for (const t of existing) {
    for (const s of [...segments(t.shotTokens), ...segments(t.characterTokens)]) {
      if (!existingSegs.has(s)) existingSegs.set(s, t.slug)
    }
  }
  const collisions: string[] = []
  for (const slug of NEW_SLUGS) {
    const p = VISUAL_STYLES.find(x => x.slug === slug)!
    for (const s of [...segments(p.shotTokens), ...segments(p.characterTokens)]) {
      if (existingSegs.has(s)) collisions.push(`${slug}:『${s}』与既有『${existingSegs.get(s)}』重复`)
    }
  }
  check('③ 新预设的 token 分段与既有 22 条零重复（不撞车）', collisions.length === 0, collisions)
  check('③ 新预设的 token 字符串本身与任何既有预设都不同',
    NEW_SLUGS.every(slug => {
      const p = VISUAL_STYLES.find(x => x.slug === slug)!
      return existing.every(e => e.shotTokens !== p.shotTokens && e.characterTokens !== p.characterTokens)
    }))

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ④ group 字段：全部预设有组 + 组名合法')
  // ══════════════════════════════════════════════════════════════════════
  check('④ 预设表全部有 group', VISUAL_STYLES.every(t => !!t.group),
    VISUAL_STYLES.filter(t => !t.group).map(t => t.slug))
  check('④ 组名都在合法集合内', VISUAL_STYLES.every(t => GROUP_NAMES.includes(t.group || '')),
    [...new Set(VISUAL_STYLES.map(t => t.group))])
  check('④ 三个组都有预设（不出现空组）', GROUP_NAMES.every(g => VISUAL_STYLES.some(t => t.group === g)))
  check('④ 分组总数 = 既有 22 + 新增 4 = 26', VISUAL_STYLES.length === 26, VISUAL_STYLES.length)

  // ══════════════════════════════════════════════════════════════════════
  group('AC5 ⑤ 下拉按组分段（组标题 + 每项落在正确组）')
  // ══════════════════════════════════════════════════════════════════════
  const pageSrc = readSrc('frontend/app/pages/drama/[id]/index.vue')
  check('⑤ 页面里定义了三个组名（顺序固定）',
    pageSrc.includes("'二维动画'") && pageSrc.includes("'三维与仿真'") && pageSrc.includes("'艺术与特殊'"))
  check('⑤ 下拉按 group 字段分组（组内保持预设表原顺序）',
    pageSrc.includes('p.group') && pageSrc.includes('groups.get(g)'))
  check('⑤ BaseSelect 支持组标题渲染（组件已支持 group 形态）',
    readSrc('frontend/app/components/BaseSelect.vue').includes('base-select-group-label'))
  check('⑤ 缺样例图时给『生成该风格样例图（会扣费）』入口',
    pageSrc.includes('生成该风格样例图（会扣费）') && pageSrc.includes('onGenerateStyleThumb'))
  const thumbsSrc = readSrc('frontend/app/composables/useStyleThumbs.ts')
  check('⑤ 生成走既有通道（POST /images + image_type=style_thumbnail + style=<slug>）',
    thumbsSrc.includes("image_type: 'style_thumbnail'") && thumbsSrc.includes('style: slug'))
  check('⑤ 同 slug 在跑任务时不重复提交（不重复扣费）',
    thumbsSrc.includes('styleThumbsProcessing') && thumbsSrc.includes('if (styleThumbsProcessing.value[slug])'))
  check('⑤ API 把 group 透传给前端（stylePresets 里带 group）',
    readSrc('backend/src/services/negative-prompt-presets.ts').includes('group: s.group'))
  check('⑤ 15 分钟复用窗口常量在（AC4: 同 slug 15 分钟内不重复扣费）',
    thumbsSrc.includes('STYLE_THUMB_REUSE_WINDOW = 15 * 60 * 1000'), thumbsSrc.slice(0, 60))
  check('⑤ 复用分支在 POST 之前（recent ⇒ 复用不出钱）',
    thumbsSrc.indexOf('STYLE_THUMB_REUSE_WINDOW) {') > 0
    && thumbsSrc.indexOf('STYLE_THUMB_REUSE_WINDOW) {') < thumbsSrc.indexOf("method: 'POST'"))
  check('⑤ 复用时给用户一句明示（没重复扣费）',
    thumbsSrc.includes('15 分钟内刚生成过') && pageSrc.includes('styleThumbNotice'))
  check('⑤ 复用窗口的判据是最近一次任务时间戳（updatedAt/createdAt）',
    thumbsSrc.includes('styleThumbUpdatedAt') && /updatedAt\s*\|\|\s*r\?\.createdAt/.test(thumbsSrc))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main()
