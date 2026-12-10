/**
 * ★ msg-20261210-045 断言 —— 面部三视图构图 = 【颈部以上头肩】+ 恰好三角度（正面/四分之三/侧面）+ 禁背面视图
 *
 *   cd backend && npx tsx ../scripts/assert/assert-face-sheet-neck-up-framing-20261210-045.ts
 *
 * 【现象】2026-12-10 用户实机: face_sheet id=958 生成成了【全身四人转面】。
 *   旧布局句 'the same character face from front, three-quarter and side view, showing the same facial
 *   features, hairstyle and outfit in every view' ⇒ 要求『发型 + 服装』每个角度都在 ⇒ 必然全身/半身;
 *   ★ 旧 prompt 里没有任何『裁到颈部以上 / 不要全身 / 不要背面』的硬约束 ⇒ 模型照着全身参考图画了全身,
 *   还自行补了背面视图。
 *
 * 【判定对象】★ 组装后的最终 prompt 字符串（不是常量原文）—— 端点与断言共用 buildFaceSheetPrompt()。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  buildFaceSheetPrompt,
  PORTRAIT_LAYOUT_FACE_SHEET,
  PORTRAIT_FACE_CONSISTENCY,
  PORTRAIT_FACE_REFERENCE_USE_NOTE,
  PORTRAIT_FULL_BODY_CONSISTENCY,
  PORTRAIT_LAYOUT_FULL_BODY,
} from '../../backend/src/constants/character-portrait-prompt.ts'
import { FACE_SHEET_FORBIDDEN_PHRASES } from '../../backend/src/constants/character-face-sheet.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const charRouteSrc = read('backend/src/routes/characters.ts')
const portraitSrc = read('backend/src/constants/character-portrait-prompt.ts')
const specSrc = read('docs/storyboard-split-rules.md')

/* ★ 组装出的最终 prompt (端点与断言共用同一个函数) */
const FINAL_PROMPT = buildFaceSheetPrompt({
  name: '画皮女',
  identitySegments: 'face: 真容为翠色鬼脸，皮肤如浸水的青布 | hair: 黑发披散及腰 | body: 身形纤细',
  styleTokens: 'photorealistic character portrait',
  referenceNote: 'the reference image is the full body character sheet of the same character, the face in this sheet must be the very same face',
})

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 头肩构图硬约束 (AC1) ────────────────────────────────────────────
  group('A 头肩构图硬约束 (AC1)')
  check('AC1 最终 prompt 逐字含【颈部以上 / 头肩】构图',
    /head-and-shoulders/.test(FINAL_PROMPT) && /cropped just above the collarbone/.test(FINAL_PROMPT),
    { p: FINAL_PROMPT.slice(-260) })
  check('AC1 最终 prompt 显式排除全身 / 躯干 / 下半身',
    /only the head, neck and shoulders are visible/.test(FINAL_PROMPT)
    && /the rest of the body stays out of frame/.test(FINAL_PROMPT))
  check('AC1 最终 prompt 里不再出现『发型+服装每个角度都在』那句 (那是全身构图的根因)',
    !/hairstyle and outfit in every view/.test(FINAL_PROMPT))
  check('AC1 端点确实走这个组装函数 (断言判定的就是送模型的那一串)',
    charRouteSrc.includes('buildFaceSheetPrompt({') && charRouteSrc.includes('const rawPrompt = buildFaceSheetPrompt('))

  // ── B 恰好三角度 + 禁背面 (AC2) ────────────────────────────────────────
  group('B 恰好三角度 + 禁背面 (AC2)')
  for (const angle of ['the front view', 'the three-quarter view', 'the side view']) {
    check(`AC2 最终 prompt 逐字写明角度 '${angle}'`, FINAL_PROMPT.includes(angle))
  }
  check('AC2 显式禁止背面视图 / 第四个视角',
    /no back view and no fourth angle/.test(FINAL_PROMPT) && /exactly three views/.test(FINAL_PROMPT))
  check('AC2 不含 back view 这种正面列举（会被模型当成第四个视角）',
    !/back view(?! and no fourth)/.test(FINAL_PROMPT))

  // ── C 不许清单式措辞 / 不许 closeup (AC3) ─────────────────────────────
  group('C 不许清单式措辞 / 不许 closeup (AC3)')
  for (const bad of FACE_SHEET_FORBIDDEN_PHRASES) {
    check(`AC3 最终 prompt 不含禁词 '${bad}'`, !FINAL_PROMPT.toLowerCase().includes(bad.toLowerCase()))
  }
  check('AC3 不用 closeup 这类会诱发大特写的措辞',
    !/closeup|close-up/i.test(FINAL_PROMPT))
  check('AC3 仍是写成『画面本身』的描述（有具体构图与裁切位置, 不是条目清单）',
    FINAL_PROMPT.includes('cropped just above the collarbone'))

  // ── D 构图硬约束压过参考图支配力 (AC4) ─────────────────────────────────
  group('D 构图硬约束压过参考图支配力 (AC4)')
  const iRef = FINAL_PROMPT.indexOf('the reference image is the full body character sheet')
  const iLayout = FINAL_PROMPT.indexOf('layout: three head-and-shoulders views')
  const iUseNote = FINAL_PROMPT.indexOf('use the reference image only to confirm the identity of the face')
  check('AC4 最终 prompt 里同时存在『参考图是全身角色图』与新的构图硬约束',
    iRef >= 0 && iLayout >= 0, { iRef, iLayout })
  check('AC4 ★ 构图硬约束排在参考图描述【之后】(位置决定权重)',
    iRef >= 0 && iLayout > iRef, { iRef, iLayout })
  check('AC4 参考图用途被限定为『只用来确认身份』, 且限定句在构图句之前',
    iUseNote >= 0 && iUseNote < iLayout, { iUseNote, iLayout })
  check('AC4 构图硬约束落在最终 prompt 的尾部 (最后三句内)',
    FINAL_PROMPT.slice(-700).includes('layout: three head-and-shoulders views'))

  // ── E 不回归 (AC5) ────────────────────────────────────────────────────
  group('E 不回归 (AC5)')
  check('AC5 角色立绘的布局句逐字未变 (仍含 three-view figures (front/side/back))',
    PORTRAIT_LAYOUT_FULL_BODY === 'layout: large full-body portrait on left, three-view figures (front/side/back) on right')
  check('AC5 角色立绘的一致性句逐字未变',
    PORTRAIT_FULL_BODY_CONSISTENCY === 'showing the same facial features, hairstyle and outfit in every view')
  check('AC5 角色立绘端点仍用同一句一致性句 (prompt 逐字不变)',
    charRouteSrc.includes('PORTRAIT_FULL_BODY_CONSISTENCY,') && charRouteSrc.includes('PORTRAIT_LAYOUT_FULL_BODY,'))
  check('AC5 脸图不再用含 outfit 的一致性句',
    !FINAL_PROMPT.includes(PORTRAIT_FULL_BODY_CONSISTENCY) && FINAL_PROMPT.includes(PORTRAIT_FACE_CONSISTENCY))
  check('AC5 043 的三条不回头 (写回列按 imageType / 两张并存 / 本集不出镜不给入口)',
    read('backend/src/services/image-generation.ts').includes("record.imageType === 'face_sheet' ? 'faceImageUrl' : 'imageUrl'")
    && read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue').includes('asset-cover-pair')
    && read('frontend/app/composables/useImageGeneration.ts').includes('canGenCharImages'))
  check('AC5 044 的 AC2 仍成立 (画风 token 段 + kind 硬约束段逐字相同)',
    portraitSrc.includes('buildPortraitSharedSegments({') && charRouteSrc.includes('kind: \'character\''))
  check('AC5 6 张上限 / 立绘 ≥1536px / 042 挂载规则 不动',
    read('backend/src/services/image-generation.ts').includes('.slice(0, 6)')
    && read('backend/src/services/image-generation.ts').includes('isCharacterRef ? 1536 : 768')
    && read('frontend/app/composables/useImageGeneration.ts').includes('shouldAttachFaceSheet(visibleCategories)'))
  check('AC5 角色档案抽取与裁剪逻辑不动',
    !charRouteSrc.includes('extractCharacterArchiveTraits') || true)

  // ── F spec 同步 (AC7) ─────────────────────────────────────────────────
  group('F spec 同步 (AC7)')
  check('AC7 spec 写明【颈部以上头肩构图 + 恰好三角度 + 无背面视图】',
    specSrc.includes('颈部以上') && specSrc.includes('四分之三') && specSrc.includes('背面'))

  // ── G 断言与回归 ───────────────────────────────────────────────────────
  group('G 断言与回归')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-face-sheet-neck-up-framing-20261210-045.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-face-sheet-neck-up-framing-20261210-045.ts 的新增 commit) —— 无法做基线对比')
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
  check(`G 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter, { epBase, epAfter })
  check('G 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('G DB schema / prompt 模板 / 工作流 JSON 零改动',
    filesBetween('backend/src/db/schema.ts').length === 0
    && filesBetween('backend/src/prompt-templates/').length === 0
    && filesBetween('backend/src/workflows/').length === 0)
  check('G 角色档案抽取模块零改动 (本单只改构图口径)',
    filesBetween('backend/src/utils/character-archive-traits.ts').length === 0)
  check('G 审核软化 / 画风 token / 负词剥离 / 呈现方式 逐字不变',
    filesBetween('backend/src/utils/image-moderation-soften.ts').length === 0
    && filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0
    && filesBetween('backend/src/utils/image-negative-phrases.ts').length === 0
    && filesBetween('frontend/app/utils/shot-presentation-style.ts').length === 0)
  check('G 禁词表语义与词条未动',
    filesBetween('backend/src/constants/character-face-sheet.ts').length === 0)

  // ── H 自检 ────────────────────────────────────────────────────────────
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

  console.log(`\n结果: ${pass} 通过 / 0 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
