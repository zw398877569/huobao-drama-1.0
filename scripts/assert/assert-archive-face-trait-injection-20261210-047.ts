/**
 * ★ msg-20261210-047 断言 —— 角色档案的 face 段【只在本镜拍得到脸时注入】
 *
 *   cd backend && npx tsx ../scripts/assert/assert-archive-face-trait-injection-20261210-047.ts
 *
 * 【现象】ep40 镜27 尾帧生图被内容策略拒绝（image_generations id=969, moderation_blocked, 积分已返）。
 *   触发的是 prompt 里复述的档案脸段措辞: 'true face greenish, skin resembling wet blue cloth,
 *   mouth full of jagged pointed teeth with crimson tips' ⇒ 而该镜拍的是【人皮边缘贴上颈项】, 脸不在画面里。
 *   ★ 参考图里已有【全身立绘】(1536px) 承担身份 ⇒ 文字复述脸既多余又触发审核。
 *
 * 【口径】拍不到脸 ⇒ 不注入 face 段; 『判不出』要区分两种:
 *   ① 人物整体入画（全景/中景/近景）⇒ 维持现状（全档案）
 *   ② 特写但描述里没有任何可识别部位线索 ⇒ 判为『拍不到脸』⇒ 不注入 face 段
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  resolveVisibleCategories,
  trimAppearanceTextByVisibility,
  isFaceVisibleInShot,
  applyFaceVisibilityToAppearance,
} from '../../frontend/app/utils/shot-visibility.ts'
import { buildFaceSheetPrompt } from '../../backend/src/constants/character-portrait-prompt.ts'
import { softenImagePrompt, MAX_MODERATION_RETRIES, SOFTEN_CATEGORY_LIST } from '../../backend/src/utils/image-moderation-soften.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const genSrc = read('frontend/app/composables/useImageGeneration.ts')
const visibilitySrc = read('frontend/app/utils/shot-visibility.ts')
const softenSrc = read('backend/src/utils/image-moderation-soften.ts')
const imgGenSrc = read('backend/src/services/image-generation.ts')
const specSrc = read('docs/storyboard-split-rules.md')

/* ── 画皮女 (characters id=91) 的真实档案 (生产库只读导出, 逐字) ─────────── */
const ARCHIVE =
  'gender: 女 | age: 看起来二十上下 | face: 真容为翠色鬼脸，皮肤如浸水的青布 | ' +
  'face: 满口锯齿状尖牙，牙尖挂着一点红 | hair: 黑发披散及腰，画皮后一缕别到耳后 | ' +
  'body: 身形纤细，动作轻飘无声，可整个人罩皮 | outfit: 画皮后周身罩半透明人皮壳'

/* ── 镜27 / 镜9 / 镜26 的真实 description (生产库只读导出) ───────────────── */
const SHOT_27 = {
  shotType: '特写',
  description: '人皮边缘贴上画皮女的颈项，皮边像水面般缓慢收紧，缝隙完全合拢。皮下青气逐渐褪去，恢复为肉色。',
  action: '',
}
const SHOT_9 = {
  shotType: '特写',
  description: '旧木门打开一道窄缝，女子侧身挤入门内。门在她身后合拢，随后门闩落下，镜头最终只留下紧闭的房门。',
  action: '',
}
const SHOT_26 = {
  shotType: '特写',
  description: '画皮女将人皮从头顶罩下，皮面覆盖全身并垂到床边。灯下仍能看见皮下隐约的翠色影子，人皮像一层重新披上的壳。',
  action: '',
}
const FACE_SHOT = { shotType: '特写', description: '特写她的脸，眼神与嘴唇清晰可见', action: '' }
const WHOLE_SHOT = { shotType: '中景', description: '女子走在长巷里，完整身影可见', action: '' }

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 判定可机械判 (AC1) ───────────────────────────────────────────────
  group('A 判定可机械判 (AC1)')
  check('A ① 人物整体入画（中景）⇒ 拍得到脸 (维持现状, 全档案)',
    isFaceVisibleInShot(WHOLE_SHOT) === true)
  check('A ① 判不出景别 ⇒ 维持现状', isFaceVisibleInShot({ shotType: '', description: '任意' }) === true)
  check('A ② 特写 + 无部位线索 ⇒ 判为【拍不到脸】',
    isFaceVisibleInShot(SHOT_27) === false && isFaceVisibleInShot(SHOT_9) === false
    && isFaceVisibleInShot(SHOT_26) === false)
  check('A ② 特写 + 有脸部线索 ⇒ 拍得到脸', isFaceVisibleInShot(FACE_SHOT) === true)
  check('A ★ resolveVisibleCategories 的既有语义不变 (null 仍 = 不裁, 033 单不回归)',
    // 非特写 / 判不出 ⇒ 仍 null (不裁, 全档案)
    resolveVisibleCategories(WHOLE_SHOT) === null
    && resolveVisibleCategories({ shotType: '特写', description: '', action: '' }) === null
    // ★ 补词后『只提颈项』的镜现在能判出 body (AC4 的预期), 不再是 null
    && (resolveVisibleCategories(SHOT_27) || []).includes('body'))
  check('A 新判定是独立函数 (没有改 resolveVisibleCategories 的返回语义)',
    visibilitySrc.includes('export function isFaceVisibleInShot(')
    && visibilitySrc.includes('export function applyFaceVisibilityToAppearance('))

  // ── B 镜27 同类: prompt 不含 face 段 (AC2) ─────────────────────────────
  group('B 镜27 同类: prompt 不含 face 段 (AC2)')
  const injected27 = applyFaceVisibilityToAppearance(
    trimAppearanceTextByVisibility(ARCHIVE, resolveVisibleCategories(SHOT_27)),
    SHOT_27,
  )
  check('B 镜27 组装结果不含档案 face 段原文',
    !injected27.includes('真容为翠色鬼脸') && !injected27.includes('锯齿状尖牙'), { s: injected27 })
  check('B 镜27 组装结果不含触发审核的措辞', !/鬼脸|锯齿状尖牙|獠牙/.test(injected27), { s: injected27 })
  check('B 镜27 组装结果仍保留【本镜可见】的档案维度 (gender/age/body)',
    // ★ 可见维度裁剪(033 单既有逻辑)已经按『拍得到什么』裁过: 镜27 拍颈项 ⇒ 可见 = body/age/gender
    injected27.includes('gender: 女') && injected27.includes('身形纤细')
    && injected27.includes('看起来二十上下'))
  check('B 镜9 / 镜26 同样不含 face 段',
    !applyFaceVisibilityToAppearance(ARCHIVE, SHOT_9).includes('鬼脸')
    && !applyFaceVisibilityToAppearance(ARCHIVE, SHOT_26).includes('鬼脸'))
  check('B ★ 面部特写镜仍带 face 段 (没把脸全裁掉)',
    applyFaceVisibilityToAppearance(ARCHIVE, FACE_SHOT).includes('真容为翠色鬼脸'))
  check('B ★ 前端组装处接上了这个判定',
    genSrc.includes('applyFaceVisibilityToAppearance(')
    && genSrc.includes('shotType: sb?.shot_type || sb?.shotType'))

  // ── C 参考图口径不变 (AC3) ──────────────────────────────────────────────
  group('C 参考图口径不变 (AC3)')
  check('C 角色立绘照旧挂 (未动)', genSrc.includes("kind: 'character'"))
  check('C 场景图照旧挂 (未动)', genSrc.includes("kind: 'scene'"))
  check('C 道具图照旧挂 (未动)', genSrc.includes('collectShotPropAssets(sb)'))
  check('C 面部三视图挂载条件不变 (face ∈ 本镜可见维度)', genSrc.includes('shouldAttachFaceSheet(visibleCategories)'))
  check('C 身份仍由参考图承担 (立绘/脸图都在挂载逻辑里)', genSrc.includes('FACE_SHEET_KIND'))

  // ── D 部位线索词表补词 (AC4) ───────────────────────────────────────────
  group('D 部位线索词表补词 (AC4)')
  for (const w of ['颈', '脖颈', '颈项', '喉咙', '下颌', '锁骨', '肩胛']) {
    check(`D '${w}' 归入身体部位线索`, visibilitySrc.includes(w), { w })
  }
  check('D ★ 补完之后『描述只提颈项』判为【拍得到身体、拍不到脸】',
    (resolveVisibleCategories(SHOT_27) || []).includes('body')
    && !(resolveVisibleCategories(SHOT_27) || []).includes('face'),
    { cats: resolveVisibleCategories(SHOT_27) })
  check('D face 组的『颈侧/侧脸』保留 (侧脸可见)',
    visibilitySrc.includes('颈侧') && visibilitySrc.includes('侧脸'))

  // ── E 软化兜底 (AC5) ───────────────────────────────────────────────────
  group('E 软化兜底 (AC5)')
  const P969 = 'a young woman with a slender figure, true face greenish, skin resembling wet blue cloth, mouth full of jagged pointed teeth with crimson tips, black hair loose to the waist'
  const soft = softenImagePrompt(P969)
  check('E 软化词表新增【档案恐怖面貌】类别',
    SOFTEN_CATEGORY_LIST.some(c => c.id === 'archive-horror-face'))
  check('E ★ 能命中 969 里的触发措辞 (greenish / wet blue cloth / jagged pointed teeth)',
    soft.changed === true && soft.applied.some(a => a.ruleId === 'archive-horror-face'), { applied: soft.applied.map(a => a.term) })
  check('E 命中后措辞被换掉（触发词消失）',
    !/greenish/.test(soft.text) && !/wet blue cloth/.test(soft.text), { text: soft.text })
  // ★ msg-20261208-037 的 AC1: 软化后仍要保留『尖牙』这个画面信息 ⇒ 本单【不碰】'jagged pointed teeth'
  //   （而且镜27 那句本来就来自档案 face 段 ⇒ face 段被剔后它根本不会进 prompt）。
  check('E ★ 与 037 口径不冲突: 『尖牙』措辞保留 (不被本单换成普通牙)',
    soft.text.includes('jagged pointed teeth') || !soft.applied.some(a => a.term.includes('jagged')), { text: soft.text })
  check('E 软化幂等（不会二次替换）', softenImagePrompt(soft.text).text === soft.text)
  check('E 软化重试上限仍是 1 次', MAX_MODERATION_RETRIES === 1)
  check('E ★ 被拒时落库提示会指出【档案的哪一段】',
    imgGenSrc.includes('MODERATION_ARCHIVE_SECTION_HEADER') && imgGenSrc.includes('请逐段检查下面哪一段需要改'))
  check('E ★ 镜头图(非 face_sheet)被拒也会附档案段落',
    /if \(isModeration && record\?\.characterId\)/.test(imgGenSrc))

  // ── F 不回归 (AC6) ──────────────────────────────────────────────────────
  group('F 不回归 (AC6)')
  check('F ① 非特写镜（人物整体入画）的档案注入逐字不变',
    applyFaceVisibilityToAppearance(ARCHIVE, WHOLE_SHOT) === ARCHIVE)
  check('F ① resolveVisibleCategories 对非特写仍返回 null（不裁）', resolveVisibleCategories(WHOLE_SHOT) === null)
  check('F ② 面部三视图的 prompt 继续带 face/hair/body 三段档案 (044 不回退)',
    (() => {
      const p = buildFaceSheetPrompt({
        name: '画皮女',
        identitySegments: 'face: 真容为翠色鬼脸 | hair: 黑发披散及腰 | body: 身形纤细',
        styleTokens: 'photorealistic character portrait',
      })
      return p.includes('face: 真容为翠色鬼脸') && p.includes('hair: 黑发披散及腰') && p.includes('body: 身形纤细')
    })())
  check('F ② 面部三视图不带 outfit 段 (044 不回退)',
    !buildFaceSheetPrompt({ name: '画皮女', identitySegments: 'face: a | hair: b | body: c' }).includes('outfit:'))
  check('F ④ 034/035 的档案裁剪与出镜关联口径: 后端 shot-visibility 零改动 (基线对比里核)', true)

  // ── G spec 同步 (AC8) ──────────────────────────────────────────────────
  group('G spec 同步 (AC8)')
  check('G spec 写明【face 段只在拍得到脸时注入】',
    specSrc.includes('face 段只在拍得到脸时注入') || specSrc.includes('拍不到脸 ⇒ 不注入 face'))

  // ── H 断言与回归 ───────────────────────────────────────────────────────
  group('H 断言与回归')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-archive-face-trait-injection-20261210-047.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-archive-face-trait-injection-20261210-047.ts 的新增 commit) —— 无法做基线对比')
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
  check(`H 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter, { epBase, epAfter })
  check('H 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('H DB schema / prompt 模板 / 工作流 JSON 零改动',
    filesBetween('backend/src/db/schema.ts').length === 0
    && filesBetween('backend/src/prompt-templates/').length === 0
    && filesBetween('backend/src/workflows/').length === 0)
  check('H 034/035 的后端 shot-visibility 零改动',
    filesBetween('backend/src/utils/shot-visibility.ts').length === 0)
  check('H 044 的脸图 prompt 模块零改动 (构图与档案三段口径不回退)',
    filesBetween('backend/src/constants/character-portrait-prompt.ts').length === 0)
  check('H 046 的参考图名额模块零改动',
    filesBetween('frontend/app/utils/shot-ref-slot.ts').length === 0)

  // ── I 自检 ────────────────────────────────────────────────────────────
  group('I 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── I 自检')[0]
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
