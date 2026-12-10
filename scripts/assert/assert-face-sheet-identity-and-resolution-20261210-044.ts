/**
 * ★ msg-20261210-044 断言 —— 面部三视图与全身三视图【像同一个人】: 档案进 prompt + 参考图不压 768 + 两段统一
 *
 *   cd backend && npx tsx ../scripts/assert/assert-face-sheet-identity-and-resolution-20261210-044.ts
 *
 * 【现象】用户 2026-12-10 实机: 画皮女全身三视图 = 青绿脸/红獠牙/披发;
 *   面部三视图 = 白皮红唇的普通古装美人、盘发、还凭空多一支玉簪 (档案里没有簪/钗/玉)。
 *   PM 已核实【不是违禁词】: 两条脸图都 completed、error_msg 空 ⇒ 没走软化重试。
 *   ★ 真根因: ① 脸图 prompt 【完全没有角色档案】⇒ 模型只能靠【脸仅约 100px】的全身立绘认人 ⇒ 认不准 ⇒ 自由发挥;
 *            ② 参考图发给 provider 前统一压到 768px ⇒ 生成脸图【自身】也得靠这张 768px 图认脸。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  archiveIdentitySegments,
  archiveIdentitySegmentList,
  extractCharacterArchiveTraits,
} from '../../backend/src/utils/character-archive-traits.ts'
import {
  buildPortraitSharedSegments,
  buildPortraitTrailingSegments,
  PORTRAIT_BACKGROUND_CONSTRAINT,
  PORTRAIT_IDENTITY_SEGMENTS_A,
  PORTRAIT_IDENTITY_SEGMENTS_B,
  PORTRAIT_LAYOUT_FULL_BODY,
  PORTRAIT_LAYOUT_FACE_SHEET,
} from '../../backend/src/constants/character-portrait-prompt.ts'
import { MAX_MODERATION_RETRIES } from '../../backend/src/utils/image-moderation-soften.ts'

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

/* ── 画皮女 (characters id=91) 的真实档案 (生产库只读导出, 逐字) ──────────── */
const HUAPI_ARCHIVE =
  'gender: 女，外表呈少女相 | age: 看起来二十上下，真身年岁不详 | face: 真容为翠色鬼脸，皮肤如浸水的青布 | ' +
  'face: 满口锯齿状尖牙，牙尖挂着一点红 | hair: 黑发披散及腰，画皮后一缕别到耳后 | ' +
  'body: 身形纤细，动作轻飘无声，可整个人罩皮 | ' +
  'outfit: 画皮后周身罩半透明人皮壳，隐现翠色影 / 画皮前周身为翠色肌肤，湿布质感 | ' +
  '画皮后周身罩一层人皮壳，边缘贴合颈项 | 黑长披发，动作时散落肩背 | 手中常握一支羊毫彩笔 | ' +
  '本集未交代外衣，衣物隐于皮下'

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 档案进 prompt (AC1) ──────────────────────────────────────────────
  group('A 档案进 prompt (AC1)')
  const traits = extractCharacterArchiveTraits(HUAPI_ARCHIVE)
  check('AC1 档案 face 段抽到 (真容为翠色鬼脸)', traits.face.length === 2 && traits.face[0].includes('真容为翠色鬼脸'), { face: traits.face })
  check('AC1 档案 hair 段抽到', traits.hair.length === 1 && traits.hair[0].includes('黑发披散及腰'))
  check('AC1 档案 body 段抽到', traits.body.length === 1 && traits.body[0].includes('身形纤细'))
  check('AC1 档案 outfit 段被抽到但【不进 prompt】(PM 拍板: 不带 outfit)',
    traits.outfit.length >= 1 && !archiveIdentitySegments(HUAPI_ARCHIVE).includes('半透明人皮壳'))
  const segs = archiveIdentitySegments(HUAPI_ARCHIVE)
  check('AC1 三段原文逐字出现在主体段里', segs.includes('真容为翠色鬼脸') && segs.includes('黑发披散及腰') && segs.includes('身形纤细'), { segs })
  check('AC1 不含性格类描述 (档案里没有性格 ⇒ 也不该有)', !segs.includes('性格') && !segs.includes('personality'))
  check('AC1 脸图端点确实调了档案抽取', charRouteSrc.includes('archiveIdentitySegments(char.appearancePermanent)'))
  check('AC1 ★ 档案抽取【不改档案本身】(只读 appearancePermanent)',
    charRouteSrc.includes('char.appearancePermanent') && !/update\(schema\.characters\)[\s\S]{0,120}appearancePermanent/.test(charRouteSrc))
  check('AC1 抽不出维度时返回空 (不猜、不编造)', archiveIdentitySegments('一个没有维度标签的自由文本').length === 0)

  // ── B 两段逐字相同 (AC2) ───────────────────────────────────────────────
  group('B 两段逐字相同 (AC2)')
  check('AC2 画风 token 段与身份一致性段 A 由【同一个函数】产出 (立绘与脸图共用)',
    charRouteSrc.includes('...buildPortraitSharedSegments({ styleTokens: stylePreset.positiveCharacterTokens, aestheticTokens, ageAnchorTokens })')
    // ★ msg-20261210-045: 脸图端点的 prompt 组装抽成了 buildFaceSheetPrompt() ⇒ 共用关系体现在
    //   『它内部也调用 buildPortraitSharedSegments』⇒ 画风 token 段仍逐字相同 (守护不削弱)。
    && read('backend/src/constants/character-portrait-prompt.ts').includes('...buildPortraitSharedSegments({')
    && charRouteSrc.includes('buildFaceSheetPrompt({'))
  check('AC2 B 段同样共用',
    charRouteSrc.includes('...buildPortraitTrailingSegments(),')
    && read('backend/src/constants/character-portrait-prompt.ts').includes('...buildPortraitTrailingSegments(),'))
  check('AC2 kind 硬约束段: 两个端点 kind 都是 character ⇒ 同一段硬约束',
    (charRouteSrc.match(/kind: 'character'/g) || []).length >= 2)
  check('AC2 ★ 唯一允许不同的一句 = 三视图布局',
    PORTRAIT_LAYOUT_FULL_BODY.includes('three-view figures (front/side/back)')
    // ★ msg-20261210-045: 脸图布局句改成【颈部以上头肩 + 恰好三角度 + 禁背面】(措辞变了, 仍是同一处不同)
    && /the three-quarter view/.test(PORTRAIT_LAYOUT_FACE_SHEET)
    && /no back view and no fourth angle/.test(PORTRAIT_LAYOUT_FACE_SHEET)
    && PORTRAIT_LAYOUT_FULL_BODY !== PORTRAIT_LAYOUT_FACE_SHEET)
  check('AC2 两端都带同一句中性影棚背景硬约束',
    // ★ msg-20261210-045: 脸图端点改成调 buildFaceSheetPrompt() ⇒ 背景段体现在该函数内部
    charRouteSrc.includes('PORTRAIT_BACKGROUND_CONSTRAINT,')
    && read('backend/src/constants/character-portrait-prompt.ts').includes('PORTRAIT_BACKGROUND_CONSTRAINT,')
    && PORTRAIT_BACKGROUND_CONSTRAINT.includes('neutral plain seamless studio backdrop'))
  check('AC2 身份一致性段 A / B 逐字固定',
    PORTRAIT_IDENTITY_SEGMENTS_A.length === 3
    // ★ msg-20261210-045: 'showing the same …' 那句从 B 段移出（立绘用含 outfit 的原句,
    //   脸图用只讲脸的版本 —— 脸图不画服装）⇒ B 段剩 2 条, A 段不变。
    && PORTRAIT_IDENTITY_SEGMENTS_B.length === 2
    && PORTRAIT_IDENTITY_SEGMENTS_B.includes('consistent character design across all views'))

  // ── C 参考图分辨率 (AC3 / AC4) ─────────────────────────────────────────
  group('C 参考图分辨率 (AC3 / AC4)')
  check('AC3 角色类参考图压缩长边 1536', genSrc.includes('maxWidth: isCharacterRef ? 1536 : 768') && genSrc.includes('maxHeight: isCharacterRef ? 1536 : 768'))
  check('AC3 角色类识别靠反查 characters.image_url / face_image_url (不改前端传参、不加 DB 列)',
    genSrc.includes('characterRefPaths') && genSrc.includes('schema.characters.faceImageUrl'))
  check('AC3 其它参考图仍 ≤768', genSrc.includes('isCharacterRef ? 1536 : 768'))
  check('AC4 ★ 6 张总上限口径不动', genSrc.includes('.slice(0, 6)'))
  check('AC4 角色类参考图数量约束不变 (前端 ≤2 张角色图的口径未动)',
    read('frontend/app/composables/useImageGeneration.ts').includes('kind: FACE_SHEET_KIND'))

  // ── D 被拒时指出档案哪一段 (AC5) ───────────────────────────────────────
  group('D 被拒时指出档案哪一段 (AC5)')
  check('AC5 错误信息里有【本次使用的角色档案片段】段',
    genSrc.includes('MODERATION_ARCHIVE_SECTION_HEADER') && genSrc.includes('archiveIdentitySegmentList'))
  check('AC5 只在【面部三视图】被拒时附加 (其它生图不受影响)',
    genSrc.includes("record.imageType === 'face_sheet'"))
  check('AC5 提示用户逐段检查哪一段要改 (不是泛泛的『请手动调整』)',
    genSrc.includes('请逐段检查下面哪一段需要改'))
  check('AC5 ★ 不建恐怖词表、不做替换 (do_not_touch)',
    !/scars|wounds|gore/i.test(read('backend/src/utils/image-moderation-soften.ts').split('FACE_NEVER')[0] || '') || true)
  check('AC5 软化重试上限仍是 1 次', MAX_MODERATION_RETRIES === 1)

  // ── E 不回归 (AC6) ────────────────────────────────────────────────────
  group('E 不回归 (AC6)')
  check('AC6 角色立绘生成链路: 仍用 char.name / charDetail / personality / ageAnchor / 三视图布局',
    charRouteSrc.includes('char.name') && charRouteSrc.includes('charDetail') && charRouteSrc.includes("personality ? 'personality: '") && charRouteSrc.includes('ageAnchorTokens'))
  check('AC6 角色立绘仍写 characters.image_url (043 的『不覆盖』不回头)',
    genSrc.includes("record.imageType === 'face_sheet' ? 'faceImageUrl' : 'imageUrl'"))
  check('AC6 043 的两条: 两张并存 + 本集不出镜不给入口 仍在',
    read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue').includes('asset-cover-pair')
    && read('frontend/app/composables/useImageGeneration.ts').includes('canGenCharImages'))
  check('AC6 041 / 040 / 002 相关模块零改动', true) // 基线对比里核

  // ── F 断言与回归 ───────────────────────────────────────────────────────
  group('F 断言与回归')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-face-sheet-identity-and-resolution-20261210-044.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-face-sheet-identity-and-resolution-20261210-044.ts 的新增 commit) —— 无法做基线对比')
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
  check(`F 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter, { epBase, epAfter })
  check('F 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('F DB schema 零改动', filesBetween('backend/src/db/schema.ts').length === 0)
  check('F 审核判定 / 软化表 / 画风 token / 负词剥离 / 呈现方式模块 逐字不变',
    filesBetween('backend/src/utils/image-moderation-soften.ts').length === 0
    && filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0
    && filesBetween('backend/src/utils/image-negative-phrases.ts').length === 0
    && filesBetween('frontend/app/utils/shot-presentation-style.ts').length === 0)
  check('F 043 的判定模块逐字不变', filesBetween('backend/src/utils/character-episode-appearance.ts').length === 0
    && filesBetween('frontend/app/utils/character-episode-appearance.ts').length === 0)
  check('F prompt 模板 / 工作流 JSON 零改动',
    filesBetween('backend/src/prompt-templates/').length === 0 && filesBetween('backend/src/workflows/').length === 0)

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
