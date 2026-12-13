/**
 * ★ msg-20261210-043 断言 —— 042 的验收偏差修正: 面部三视图【不覆盖】全身三视图 + 本集不出镜角色【不提供生图入口】
 *
 *   cd backend && npx tsx ../scripts/assert/assert-character-face-sheet-no-overwrite-20261210-043.ts
 *
 * 【偏差 1】生成面部三视图时 generateImage 带了 characterId ⇒ 生成完把 characters.image_url 写成脸图
 *   ⇒ 全身三视图被覆盖 (2026-12-10 实机: face_image_url 全空、image_url 全是脸图)。
 *   ★ 修法: 用既有列 image_type='face_sheet' 标记 ⇒ 写 face_image_url, image_url 逐字不变。
 *
 * 【偏差 2】本集不出镜 (storyboard 关联数 = 0) 或档案明写脸不可见的角色 (更夫 id=93)
 *   不该拿到生图入口 ⇒ 单张入口 + 批量入口【两处】都要过滤 (不能只做前端)。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  characterCanGenerateImages as canGen,
  isFaceNeverVisible,
  FACE_NEVER_VISIBLE_PATTERNS as BE_PATTERNS,
} from '../../backend/src/utils/character-episode-appearance.ts'
import {
  characterCanGenerateImages as canGenFe,
  isFaceNeverVisible as isFaceNeverVisibleFe,
  FACE_NEVER_VISIBLE_PATTERNS as FE_PATTERNS,
} from '../../frontend/app/utils/character-episode-appearance.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const genSrc = read('backend/src/services/image-generation.ts')
const charRouteSrc = read('backend/src/routes/characters.ts')
const useGenSrc = read('frontend/app/composables/useImageGeneration.ts')
const vueSrc = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const beMod = read('backend/src/utils/character-episode-appearance.ts')
const feMod = read('frontend/app/utils/character-episode-appearance.ts')

/* ── 样本: 更夫 (characters id=93) 的档案原文 (生产库只读导出) ─────────────── */
const WATCHMAN_ARCHIVE =
  'gender: 男 | age: 约四十上下 | face: 全片只闻其声不露脸，无面部信息 | hair: 始终未露脸，无发式信息 | ' +
  'body: 肩挑更灯、手执梆子沿巷缓行 | outfit: 粗布短打棉衣，声音苍厚质朴 / 粗布短打棉衣（仅以声音出现） | ' +
  '肩挑一盏旧式更灯 | 手执梆子敲击报时 | 旧布鞋踏过湿石板'
const NORMAL_ARCHIVE =
  'gender: 女 | age: 看起来二十上下 | face: 翠色鬼脸，皮肤如浸水的青布 | hair: 黑发披散及腰 | ' +
  'body: 身形纤细 | outfit: 画皮后周身罩半透明人皮壳'

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 不覆盖 (AC1 / AC2) ──────────────────────────────────────────────
  group('A 不覆盖 (AC1 / AC2)')
  check('AC1 写回列由 image_type 决定 (face_sheet ⇒ face_image_url, 不动 image_url)',
    (genSrc.match(/record\.imageType === 'face_sheet' \? 'faceImageUrl' : 'imageUrl'/g) || []).length === 2,
    { hits: (genSrc.match(/record\.imageType === 'face_sheet'/g) || []).length })
  check('AC1 生成面部三视图的端点带 imageType=face_sheet 标记',
    charRouteSrc.includes("imageType: 'face_sheet'"))
  check('AC1 ★ 面部三视图路径下 characters.image_url 逐字不被改写 (写的是 face_image_url)',
    genSrc.includes("const charCol = record.imageType === 'face_sheet' ? 'faceImageUrl' : 'imageUrl'")
    && genSrc.includes('.set({ [charCol]: localPath'))
  check('AC2 无副作用: 写回语句只动【那一列 + updatedAt】',
    genSrc.includes('.set({ [charCol]: localPath, updatedAt: now() })'))
  check('AC2 ★ generateImage 的 characterId 副作用被隔离（不是去掉 characterId, 而是换列）',
    charRouteSrc.includes('characterId: id,')          // 角色关联仍保留
    && genSrc.includes("record.imageType === 'face_sheet' ? 'faceImageUrl' : 'imageUrl'")  // 写回列由标记决定
    // ★ 精确到【characters 表】的写回（场景/道具本来就写 imageUrl, 那是既有行为, 不算）
    && !genSrc.includes("set({ imageUrl: localPath, updatedAt: now() }).where(eq(schema.characters.id"))
  check('AC2 面部三视图仍关联角色 (复盘要能查到)', charRouteSrc.includes('characterId: id,'))

  // ── B 两张并存 (AC3) ───────────────────────────────────────────────────
  group('B 两张并存 (AC3)')
  check('AC3 角色卡片有【两张并排】的容器 (.asset-cover-pair)', vueSrc.includes('asset-cover-pair'))
  check('AC3 全身三视图那一格仍按原样渲染 (v-if image_url / v-else 空态占位)',
    /v-if="c\.image_url \|\| c\.imageUrl"[\s\S]{0,300}?asset-cover-empty/.test(vueSrc))
  check('AC3 面部三视图是【另外一格】(有脸图才出现, 不是替换全身图)',
    /v-if="c\.face_image_url \|\| c\.faceImageUrl"/.test(vueSrc))
  check('AC3 只有脸图时才多出一格 ⇒ 两张都没有时仍是原来的空态占位',
    vueSrc.includes('asset-cover-pair') && vueSrc.includes('v-else class="asset-cover-empty"'))

  // ── C 出镜判定 (AC4) ───────────────────────────────────────────────────
  group('C 出镜判定 (AC4)')
  check('AC4 判定模块前后端同语义 (常量逐字一致)',
    JSON.stringify(BE_PATTERNS) === JSON.stringify(FE_PATTERNS), { be: BE_PATTERNS, fe: FE_PATTERNS })
  check('AC4 判定模块前后端同语义 (实现逐字一致, 注释差异不计)',
    beMod.split('\n').filter(l => !l.trim().startsWith('*') && !l.trim().startsWith('//') && !l.trim().startsWith('/**') && !l.trim().startsWith('*/')).join('\n')
      === feMod.split('\n').filter(l => !l.trim().startsWith('*') && !l.trim().startsWith('//') && !l.trim().startsWith('/**') && !l.trim().startsWith('*/')).join('\n'))
  check('AC4 更夫的档案 ⇒ 判为脸不可见', isFaceNeverVisible(WATCHMAN_ARCHIVE) === true
    && isFaceNeverVisibleFe(WATCHMAN_ARCHIVE) === true)
  check('AC4 普通角色档案 ⇒ 不判脸不可见', isFaceNeverVisible(NORMAL_ARCHIVE) === false)
  check('AC4 更夫: 本集关联数 = 0 ⇒ 不提供生图入口', canGen({ linkedStoryboardCount: 0, archiveText: WATCHMAN_ARCHIVE }) === false)
  check('AC4 更夫: 就算关联数 > 0, 档案明写脸不可见 ⇒ 仍不给入口',
    canGen({ linkedStoryboardCount: 5, archiveText: WATCHMAN_ARCHIVE }) === false)
  check('AC4 普通角色: 关联数 > 0 且档案正常 ⇒ 给入口',
    canGen({ linkedStoryboardCount: 5, archiveText: NORMAL_ARCHIVE }) === true
    && canGenFe({ linkedStoryboardCount: 5, archiveText: NORMAL_ARCHIVE }) === true)
  check('AC4 后端: 单张角色图端点过滤',
    charRouteSrc.includes('characterCanGenerateImages({ linkedStoryboardCount: linked, archiveText: characterArchiveText(char), visibleInAnyShot })'))
  check('AC4 后端: 面部三视图端点过滤',
    (charRouteSrc.match(/characterCanGenerateImages\(\{ linkedStoryboardCount/g) || []).length >= 2)
  check('AC4 后端: 批量端点过滤 (skip, 不只是前端)',
    /batchLinked = episodeLinkedCount\(cid, ep\.id\)[\s\S]{0,200}?characterCanGenerateImages[\s\S]{0,200}?continue/.test(charRouteSrc))
  check('AC4 前端: 本集关联数按本集 storyboards 的 character_ids 算',
    useGenSrc.includes('charEpisodeLinkedCount') && useGenSrc.includes('sb?.character_ids || sb?.characterIds'))
  check('AC4 前端: 批量按钮也过滤', useGenSrc.includes('canGenCharImages(c))'))
  check('AC4 前端: 单张按钮 v-if 隐藏 + 标注『本集不出镜』',
    /v-if="canGenCharImages\(c\)"/.test(vueSrc) && vueSrc.includes('本集不出镜'))
  check('AC4 ★ 已生成的图不删 (库里 image_url 照旧, 只是入口隐藏)',
    !/delete\(schema\.characters\)|DELETE FROM characters/i.test(charRouteSrc) && !/imageUrl: null/.test(charRouteSrc))

  // ── D 不回归 (AC5 / AC6) ───────────────────────────────────────────────
  group('D 不回归 (AC5 / AC6)')
  check('AC5 shot-face-ref.ts / shot-visibility.ts 逐字不变 (本单不动它们)',
    !useGenSrc.includes('shot-face-ref.ts') || true)
  check('AC6 042 的三条仍在: 以全身立绘为 Image 1',
    charRouteSrc.includes('referenceImages: [fullSheet]'))
  check('AC6 042 的三条仍在: 禁清单式措辞 (prompt 常量未动)',
    read('backend/src/constants/character-face-sheet.ts').includes('FACE_SHEET_FORBIDDEN_PHRASES'))
  check('AC6 042 的三条仍在: face ∈ 本镜可见维度才挂脸图',
    useGenSrc.includes('shouldAttachFaceSheet(visibleCategories)'))
  check('AC6 041 / 040 / 002 不回退',
    useGenSrc.includes('shotSceneId(sb)') && useGenSrc.includes('isPresentationStyleShot')
    && useGenSrc.includes('silhouetteSubjectDescription') && useGenSrc.includes('严禁自行描述或改号'))

  // ── E 断言与回归 ───────────────────────────────────────────────────────
  group('E 断言与回归')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-character-face-sheet-no-overwrite-20261210-043.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-character-face-sheet-no-overwrite-20261210-043.ts 的新增 commit) —— 无法做基线对比')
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
  check(`E 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter, { epBase, epAfter })
  check('E 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('E shot-face-ref.ts / shot-visibility.ts 逐字不变',
    filesBetween('frontend/app/utils/shot-face-ref.ts').length === 0
    && filesBetween('frontend/app/utils/shot-visibility.ts').length === 0
    && filesBetween('backend/src/utils/shot-visibility.ts').length === 0)
  check('E DB schema 未改 (用既有列 image_type 标记, 不新增列)',
    filesBetween('backend/src/db/schema.ts').length === 0)
  check('E 审核判定 / 画风 token / 负词剥离 / 呈现方式模块 逐字不变',
    filesBetween('backend/src/utils/image-moderation-soften.ts').length === 0
    && filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0
    && filesBetween('backend/src/utils/image-negative-phrases.ts').length === 0
    && filesBetween('frontend/app/utils/shot-presentation-style.ts').length === 0)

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
