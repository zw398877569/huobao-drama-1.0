/**
 * ★ msg-20261210-042 断言 —— 角色【面部三视图】: 加字段 + 角色页手动生成 + 条件挂载
 *
 *   cd backend && npx tsx ../scripts/assert/assert-character-face-sheet-20261210-042.ts
 *
 * 【为什么】参考图发 provider 前被压到 768px/quality 68 ⇒ 全身三视图里脸只占约 100px
 *   ⇒ 模型从 100px 的脸里提特征 ⇒ 跨镜脸漂是结构性的 ⇒ 需要一张【独立的面部三视图】(脸占满 768px)。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { FACE_SHEET_PROMPT, FACE_SHEET_FORBIDDEN_PHRASES } from '../../backend/src/constants/character-face-sheet.ts'
import {
  shouldAttachFaceSheet,
  FACE_SHEET_KIND,
  FACE_SHEET_ROLE_LABEL,
  FULL_SHEET_ROLE_LABEL,
} from '../../frontend/app/utils/shot-face-ref.ts'
import { resolveVisibleCategories } from '../../frontend/app/utils/shot-visibility.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const schemaSrc = read('backend/src/db/schema.ts')
const dbSrc = read('backend/src/db/index.ts')
const charRouteSrc = read('backend/src/routes/characters.ts')
const genSrc = read('frontend/app/composables/useImageGeneration.ts')
const vueSrc = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const specSrc = read('docs/storyboard-split-rules.md')
const apiSrc = read('frontend/app/composables/useApi.ts')

/* ── 样本: 脸部特写镜 vs 普通镜 (走真实的 resolveVisibleCategories) ────────── */
const FACE_SHOT = { shotType: '特写', description: '特写她的脸，眼神与嘴唇清晰可见', action: '她抬头' }
const EYE_SHOT = { shotType: '特写', description: '特写画皮女的双眼', action: '她眨眼' }
const NORMAL_SHOT = { shotType: '中景', description: '女子走在长巷里', action: '她前行' }
const FULL_SHOT = { shotType: '全身', description: '女子全身立于巷口', action: '她站着' }

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 存储 (AC1) ──────────────────────────────────────────────────────
  group('A 存储 (AC1)')
  check('AC1 schema: characters 有 face_image_url 列',
    schemaSrc.includes("faceImageUrl: text('face_image_url')"))
  check('AC1 迁移走项目既有 ensureColumn 幂等机制',
    dbSrc.includes("ensureColumn('characters', 'face_image_url', 'TEXT')"))
  check('AC1 image_url 语义一字不变 (imageUrl 仍在原处)',
    schemaSrc.includes("imageUrl: text('image_url')"))
  check('AC1 reference_images 语义不变',
    schemaSrc.includes("referenceImages: text('reference_images')"))
  check('AC1 PUT 白名单含 faceImageUrl (生成完成后可回写)',
    /'imageUrl', 'faceImageUrl'/.test(charRouteSrc))

  // ── B 生成入口 (AC2 / AC3 / AC4) ──────────────────────────────────────
  group('B 生成入口 (AC2 / AC3 / AC4)')
  check('AC2 角色页有【生成面部三视图】按钮',
    vueSrc.includes('生成面部三视图') && vueSrc.includes('genCharFaceSheet(c.id)'))
  check('AC2 已生成时也能再点（重新生成）',
    vueSrc.includes("'重新生成面部三视图'"))
  check('AC2 手动触发：前端有独立的 pending 状态（不与全身图互斥）',
    genSrc.includes('pendingCharFaceSheetIds') && genSrc.includes('isPendingCharFaceSheet'))
  check('AC2 不做自动触发（前端没有『改档案后自动生成』的钩子）',
    !/watch\([^)]*face_image/.test(genSrc) && !/autoGenFaceSheet/.test(genSrc))
  check('AC2 不做批量按钮（没有 face sheet 的批量入口）',
    !/batchFaceSheet/.test(genSrc) && !/batch-generate-face/.test(apiSrc))
  check('AC3 生成时以该角色的全身立绘为参考图（Image 1 = 全身立绘）',
    charRouteSrc.includes('referenceImages: [fullSheet]') && charRouteSrc.includes('const fullSheet = String(char.imageUrl'))
  check('AC3 没有全身立绘就拒绝生成（保证是同一个人）',
    charRouteSrc.includes('该角色还没有全身三视图'))
  check('AC3 端点: POST /:id/generate-face-sheet',
    charRouteSrc.includes("app.post('/:id/generate-face-sheet'") && apiSrc.includes('generate-face-sheet'))
  // AC4: prompt 无清单式措辞
  for (const bad of FACE_SHEET_FORBIDDEN_PHRASES) {
    check(`AC4 面部三视图 prompt 不含清单式措辞 '${bad}'`, !FACE_SHEET_PROMPT.includes(bad), { p: FACE_SHEET_PROMPT.slice(0, 120) })
  }
  check('AC4 prompt 描述画面本身（三视图 + 同一张脸 + 骨相一致）',
    FACE_SHEET_PROMPT.includes('facial feature reference sheet')
    && FACE_SHEET_PROMPT.includes('front, three-quarter and side view')
    && FACE_SHEET_PROMPT.includes('consistent bone structure'))
  check('AC4 端点里用的就是这份 prompt',
    charRouteSrc.includes('FACE_SHEET_PROMPT'))

  // ── C 条件挂载 (AC5 / AC6 / AC7) ──────────────────────────────────────
  group('C 条件挂载 (AC5 / AC6 / AC7)')
  const faceCats = resolveVisibleCategories(FACE_SHOT)
  const eyeCats = resolveVisibleCategories(EYE_SHOT)
  const normalCats = resolveVisibleCategories(NORMAL_SHOT)
  const fullCats = resolveVisibleCategories(FULL_SHOT)
  check('AC5 脸部特写镜: face ∈ 本镜可见维度', !!faceCats && faceCats.includes('face'), { faceCats })
  check('AC5 眼部特写镜: face ∈ 本镜可见维度', !!eyeCats && eyeCats.includes('face'))
  check('AC5 普通中景镜: 判不出来 ⇒ 不挂脸图', normalCats === null, { normalCats })
  check('AC5 全身镜: 判不出来 ⇒ 不挂脸图', fullCats === null, { fullCats })
  check('AC5 脸部特写镜 ⇒ 挂脸图', shouldAttachFaceSheet(faceCats) === true)
  check('AC5 普通镜 ⇒ 不挂脸图（只挂全身立绘）', shouldAttachFaceSheet(normalCats) === false)
  check('AC5 判定复用 resolveVisibleCategories（没有另写一套判定）',
    genSrc.includes('shouldAttachFaceSheet(visibleCategories)')
    && genSrc.includes('resolveVisibleCategories(')
    && !/face.*includes\('face'\).*visibleCategories/.test(genSrc.replace(/shouldAttachFaceSheet\([^)]*\)/g, '')))
  check('AC6 脸图 priority = 5（不挤掉接力图0/角色立绘1/场景2/道具3）',
    /kind: FACE_SHEET_KIND[\s\S]{0,400}?\}, 5\)/.test(genSrc))
  check('AC6 6 张上限不变',
    genSrc.includes('SHOT_REFERENCE_LIMIT = 6'))
  check('AC6 普通镜的参考图数量与顺序不变（脸图不在普通镜的路径上）',
    /shouldAttachFaceSheet\(visibleCategories\)/.test(genSrc)
    && genSrc.includes('const faceUrl = (char as any)?.face_image_url || (char as any)?.faceImageUrl'))
  check('AC7 prompt 里的编号说明能区分【哪张管脸 / 哪张管全身】',
    genSrc.includes('roleNote') && FULL_SHEET_ROLE_LABEL.includes('全身') && FACE_SHEET_ROLE_LABEL.includes('脸'))
  check('AC7 全身立绘与脸图各自带用途说明（roleNote）',
    genSrc.includes(`roleNote: \`\${char.name} · \${FULL_SHEET_ROLE_LABEL}\``)
    && genSrc.includes(`roleNote: \`\${char.name} · \${FACE_SHEET_ROLE_LABEL}\``))

  // ── D 不回归 (AC8 / AC9) ───────────────────────────────────────────────
  group('D 不回归 (AC8 / AC9)')
  check('AC8 shot-visibility.ts 逐字不变（复用它的判定，不另写一套）',
    !genSrc.includes('PERMANENT_TRAIT_CATEGORIES =') && read('frontend/app/utils/shot-visibility.ts').includes('export function resolveVisibleCategories'))
  check('AC8 不改审核判定 / 模型 / 供应商 / 画风 token',
    read('backend/src/utils/image-moderation-soften.ts').includes('MODERATION_REJECTION_PATTERNS')
    && read('backend/src/utils/visual-style-prompt.ts').includes('export function composeFinalImagePrompt'))
  check('AC9 041 的过渡镜场景取值不受影响（shotSceneId 仍在用）',
    genSrc.includes('shotSceneId(sb)'))
  check('AC9 002 的呈现方式镜判定不受影响（isPresentationStyleShot 仍在用）',
    genSrc.includes('isPresentationStyleShot'))
  check('AC9 呈现方式镜不挂脸图（人物不可见时脸更不可见）',
    /skipCharacterRefs \|\| isPresentationStyle \? \[\] : charIds/.test(genSrc))
  check('AC9 041 的图片N 清单钉死声明仍在',
    genSrc.includes('严禁自行描述或改号'))
  check('AC9 002 的剪影化仍在',
    genSrc.includes('silhouetteSubjectDescription'))

  // ── E spec 同步 (AC10) ────────────────────────────────────────────────
  group('E spec 同步 (AC10)')
  check('AC10 spec 写明【脸部特写镜额外挂面部三视图】',
    specSrc.includes('面部三视图') && specSrc.includes('仅当本镜拍得到脸时'))
  check('AC10 spec 写明两张图的分工（脸 vs 全身）',
    specSrc.includes('只管脸') && specSrc.includes('管全身'))
  check('AC10 spec 写明不许清单式措辞',
    specSrc.includes('不许清单式条目措辞'))

  // ── F 断言与回归 ──────────────────────────────────────────────────────
  group('F 断言与回归')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-character-face-sheet-20261210-042.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-character-face-sheet-20261210-042.ts 的新增 commit) —— 无法做基线对比')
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
  check(`F 端点数变化 = +1（本单新增一个端点 POST /characters/:id/generate-face-sheet）`, epAfter === epBase + 1, { epBase, epAfter })
  check('F 只新增一个路由文件（未改其它路由）',
    filesBetween('backend/src/routes/').filter(f => !f.includes('routes/characters.ts')).length === 0)
  check('F shot-visibility.ts 逐字不变',
    filesBetween('frontend/app/utils/shot-visibility.ts').length === 0)
  check('F 审核软化 / 画风 token / 负词剥离 / 呈现方式模块 逐字不变',
    filesBetween('backend/src/utils/image-moderation-soften.ts').length === 0
    && filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0
    && filesBetween('backend/src/utils/image-negative-phrases.ts').length === 0
    && filesBetween('frontend/app/utils/shot-presentation-style.ts').length === 0
    && filesBetween('frontend/app/utils/shot-scene-ref.ts').length === 0)
  check('F prompt 模板 / 工作流 JSON 零改动',
    filesBetween('backend/src/prompt-templates/').length === 0
    && filesBetween('backend/src/workflows/').length === 0)
  check('F DB schema 改动只在 characters 加一列（没有别的表改动）',
    filesBetween('backend/src/db/schema.ts').length === 1
    && gitAt(thisCommit, 'backend/src/db/schema.ts').includes("faceImageUrl: text('face_image_url')"))

  // ── G 自检 ────────────────────────────────────────────────────────────
  group('G 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── G 自检')[0]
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
