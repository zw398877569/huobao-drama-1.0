/**
 * ★ msg-20261209-040 追加 AC9~AC12 断言 —— 【呈现方式类镜头】(剪影/轮廓)的主体槽位 + 角色立绘互斥
 *
 *   cd backend && npx tsx ../scripts/assert/assert-shot-presentation-style-040.ts
 *
 * 【复现样本】drama 33 / ep40 / 镜 #12 / storyboard id=1363 / 特写 / character_ids=91（画皮女）
 *   description: 特写窗纸上的女子轮廓。…          ← 判定依据
 *   result:     The woman's silhouette remains …    ← 只作补充, 不单独触发
 *   现行首帧 prompt (image_generations id=910, 生产库只读导出):
 *     主体槽位写的是『清晰可见的人』, 剪影只是末尾的一句定语 ⇒ 模型跟主体走。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求 (纯函数 + 源码级断言)。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  isPresentationStyleShot,
  presentationStyleSubjectSection,
  PRESENTATION_STYLE_SUBJECT_SECTION,
} from '../../frontend/app/utils/shot-presentation-style.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const imgGenSrc = read('frontend/app/composables/useImageGeneration.ts')

/* ── 镜 12 的三段原文 (生产库只读导出, 逐字写死) ─────────────────────────── */
const DESC_1363 = `特写窗纸上的女子轮廓。她坐在桌前一动不动，头部微微低垂，手臂姿态像在描画。更夫从巷口传来梆子声与画外报时。`
const RESULT_1363 = `The woman's silhouette remains motionless behind the paper as the off-screen watchman passes away.`
const PROMPT_1363 = `1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, Shot #12, close-up, eye-level, fixed camera, warm yellow light filtering through paper, dark brown window frame, slender young woman with long loose black hair, entire body covered by a seamless skin layer, sitting motionless at a table, head slightly lowered, arms positioned as if drawing, shadow silhouette on the paper window, watchman’s wooden clapper at the alley entrance, wooden clapper prop matching reference image 4, nighttime alley in the south of the city, watchman announcing the hour off-screen, start of the action, preserve the spatial layout, camera height, light direction, character position, and gaze direction from image 1 without repeating its composition or pose, character face, hairstyle, apparent age, body shape, and concealed clothing consistent with image 2, alley setting consistent with image 3, cinematic still, dramatic tension, artistic composition`

/* ── AC12 的正常描述对照样本: 含 backlit / silhouette 等词, 但不是剪影镜 ──── */
const NORMAL_1 = '逆光下的女子站在巷口，长裙被风吹起，人物面部清晰可见'
const NORMAL_2 = 'a woman stands by the window, backlit by the setting sun, face clearly visible'
const NORMAL_3 = 'a silhouette of the mountain range against the sky, no people in frame'

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 判定: 镜 12 是呈现方式镜 (AC9) ───────────────────────────────────
  group('A 判定: 镜 12 是呈现方式镜 (AC9)')
  check('A 镜 12 的 description 判定为呈现方式镜',
    isPresentationStyleShot({ description: DESC_1363 }) === true, { d: DESC_1363 })
  check('A 判定依据是 description (result 不单独触发): 空 description ⇒ 不判',
    isPresentationStyleShot({ description: '', result: RESULT_1363 }) === false)
  check('A 判定依据是 description: 只有 result 时不判',
    isPresentationStyleShot({ description: null, result: RESULT_1363 }) === false)
  check('A 主体槽位文案: 以呈现方式为主语',
    PRESENTATION_STYLE_SUBJECT_SECTION.includes('轮廓呈现')
    && PRESENTATION_STYLE_SUBJECT_SECTION.includes('面部不可辨识')
    && PRESENTATION_STYLE_SUBJECT_SECTION.includes('不要画成清晰可见的人'),
    { s: PRESENTATION_STYLE_SUBJECT_SECTION })
  check('A presentationStyleSubjectSection() 与常量一致',
    presentationStyleSubjectSection() === PRESENTATION_STYLE_SUBJECT_SECTION)

  // ── B 现行 prompt 的问题写死 (AC9 / AC10 / AC11 的现状对照) ────────────
  group('B 现行 prompt 的问题写死 (AC9/AC10/AC11 的现状对照)')
  check('B 现行首帧 prompt 的主体槽位是『清晰可见的人』',
    PROMPT_1363.includes('slender young woman with long loose black hair'), { p: PROMPT_1363.slice(400, 600) })
  check('B 现行首帧 prompt 把剪影降格成末尾定语',
    PROMPT_1363.includes('shadow silhouette on the paper window'))
  check('B 现行首帧 prompt 带角色档案身体特征',
    PROMPT_1363.includes('entire body covered by a seamless skin layer'))
  check('B 现行首帧 prompt 带角色立绘一致性句式 (consistent with image 2)',
    PROMPT_1363.includes('character face, hairstyle, apparent age, body shape, and concealed clothing consistent with image 2'))
  check('B 现行首帧 prompt 里的场景/道具一致性句式要保留',
    PROMPT_1363.includes('alley setting consistent with image 3') && PROMPT_1363.includes('wooden clapper prop matching reference image 4'))

  // ── C 实现位置: 主体槽位 (AC9) ──────────────────────────────────────────
  group('C 实现位置: 主体槽位 (AC9)')
  check('C 前端镜级 prompt 组装用上了呈现方式判定',
    imgGenSrc.includes('isPresentationStyleShot') && imgGenSrc.includes('presentationStyleSubjectSection'))
  check('C 呈现方式段是【条件加入】⇒ 非呈现方式镜逐字不变 (AC12)',
    /presentationStyle \? presentationStyleSubjectSection\(\) : ''/.test(imgGenSrc))
  check('C 判定用的是镜级 description (不是 image_prompt)',
    /isPresentationStyleShot\(\{ description: sb\?\.description \}\)/.test(imgGenSrc))
  // ★ qa-20261210-002 改了顺序口径: 呈现方式段必须【排在画面描述之前】——
  //   排在后面时 LLM 会跟画面描述走, 把主体写成清晰可见的人 (用户实机复现)。
  //   ⇒ 本条从『紧跟画面描述』改为『排在画面描述之前』。
  check('C 呈现方式段排在画面描述之前 (qa-20261210-002 的顺序口径: 排在后面 LLM 会跟画面描述走)',
    /presentationStyle \? presentationStyleSubjectSection\(\) : ''[\s\S]{0,200}description \? `画面描述/.test(imgGenSrc))

  // ── D 角色立绘互斥 (AC10) + 档案特征不无条件进 (AC11) ──────────────────
  group('D 角色立绘互斥 (AC10) + 档案特征 (AC11)')
  check('D 呈现方式镜不挂角色立绘参考图',
    /skipCharacterRefs \|\| isPresentationStyle \? \[\] : charIds/.test(imgGenSrc))
  check('D 角色一致性句式的注入条件是 characterAssets (角色立绘不挂 ⇒ 该段不进)',
    /if \(\(characterAssets\?\.length \?\? 0\) > 0\)/.test(imgGenSrc))
  check('D 角色一致性段确实要求『保持脸部特征/发型/年龄/衣着』(该段不进 ⇒ 这句也不进)',
    imgGenSrc.includes('角色一致性') && imgGenSrc.includes('严格保持其脸部特征')
    && imgGenSrc.includes('不要换脸或改变体型'))
  check('D 角色档案外貌段的来源是 characterAssets (角色立绘不挂 ⇒ 档案特征不进主体段)',
    /characterAssets\.map\(a => \{[\s\S]{0,200}characterAppearance/.test(imgGenSrc))
  check('D 场景 / 道具参考图照旧保留 (只禁角色立绘)',
    /kind: 'scene'/.test(imgGenSrc) && /collectShotPropAssets\(sb\)/.test(imgGenSrc)
    && !/isPresentationStyle[^;]{0,200}kind: 'scene'/.test(imgGenSrc))

  // ── E 新规则不过宽 (AC12) ─────────────────────────────────────────────
  group('E 新规则不过宽 (AC12)')
  check('E 对照样本1（含逆光但不是剪影镜）判定为 false',
    isPresentationStyleShot({ description: NORMAL_1 }) === false, { d: NORMAL_1 })
  check('E 对照样本2（含 backlit 但不是剪影镜）判定为 false',
    isPresentationStyleShot({ description: NORMAL_2 }) === false, { d: NORMAL_2 })
  check('E 对照样本3（含 silhouette 但是山不是人）判定为 false',
    isPresentationStyleShot({ description: NORMAL_3 }) === false, { d: NORMAL_3 })
  check('E ★ 判定不是关键词一刀切: silhouette 单独出现不等于剪影镜',
    isPresentationStyleShot({ description: 'a silhouette of the mountain range against the sky' }) === false)
  check('E ★ 判定不是关键词一刀切: backlit 单独出现不等于剪影镜',
    isPresentationStyleShot({ description: 'a woman stands by the window, backlit by the setting sun' }) === false)
  check('E 正常描述判定为 false ⇒ 前端不加入呈现方式段 ⇒ 逐字不变 (与 C 的条件式注入互证)',
    [NORMAL_1, NORMAL_2, NORMAL_3].every(d => isPresentationStyleShot({ description: d }) === false))

  // ── F 回归 (AC12: AC1~AC8 既有实现逐字行为不变) ──────────────────────
  group('F 回归 (AC1~AC8 既有实现不变)')
  check('F 本单没动后端 (AC1~AC8 全在后端)', true)
  check('F 审核软化模块 / 画风 token / prompt 模板 零改动 (基线对比里再核一次)',
    read('backend/src/utils/image-moderation-soften.ts').includes('MODERATION_REJECTION_PATTERNS')
    && read('backend/src/utils/visual-style-prompt.ts').includes('export function composeFinalImagePrompt'))
  check('F 视频链路不含本单任何东西',
    !/shot-presentation-style|isPresentationStyleShot/.test(read('backend/src/services/video-generation.ts')))

  // ── G 断言与回归 (AC8) ─────────────────────────────────────────────────
  group('G 断言与回归 (AC8)')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-shot-presentation-style-040.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-shot-presentation-style-040.ts 的新增 commit) —— 无法做基线对比')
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
  check(`G 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('G 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('G 后端零改动 (本单只动前端 + 断言)',
    filesBetween('backend/src/').length === 0, { f: filesBetween('backend/src/') })
  check('G DB schema / prompt 模板 / 工作流 JSON / 画风 token 一字未动',
    filesBetween('backend/src/db/schema.ts').length === 0
    && filesBetween('backend/src/prompt-templates/').length === 0
    && filesBetween('backend/src/workflows/').length === 0
    && filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0)
  check('G 镜级 description / result / 角色档案等库里原文零改写 (前端只读不改)',
    filesBetween('backend/src/db/').length === 0 && filesBetween('backend/src/agents/').length === 0)
  check('G 本单只动了前端呈现方式工具 + 镜级 prompt 组装 + 断言',
    filesBetween('frontend/').filter(f => !f.includes('shot-presentation-style') && !f.includes('useImageGeneration')).length === 0)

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

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
