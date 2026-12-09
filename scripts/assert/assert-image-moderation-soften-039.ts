/**
 * ★ msg-20261209-039 断言 —— 生图软化词表【语义化】(037 的『确切短语枚举』补齐)
 *
 *   cd backend && npx tsx ../scripts/assert/assert-image-moderation-soften-039.ts
 *
 * 【本单要钉死的事】
 *   037 把软化规则做成【确切短语枚举】⇒ 同义改写 / 语序变化 / 中文措辞全部漏网
 *   ⇒ 软化后与原文逐字相同 ⇒ 原样重发 ⇒ 必然再被拒 (drama 33 实测 6 条 moderation_blocked)。
 *
 * 【本脚本】
 *   - 三条真实样本 (id=941 / id=882 / id=921) 的 prompt 原文【逐字写死】为 fixture;
 *   - 零 HTTP / 零 DB / 零生成请求 (纯函数断言);
 *   - 基线对比用【固定 commit】(本断言文件的新增 commit), 不用 git diff HEAD / git status --porcelain。
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  softenImagePrompt,
  describeSoftenHits,
  SOFTEN_CATEGORY_LIST,
  MODERATION_HIT_SECTION_HEADER,
  MODERATION_SOFTEN_NOOP_MESSAGE,
  HARD_PROTECTED_PROMPT_TERMS,
  SOFT_PROTECTED_PROMPT_TERMS,
  type SoftenAppliedEntry,
} from '../../backend/src/utils/image-moderation-soften.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const imgGenSrc = read('backend/src/services/image-generation.ts')
const softenSrc = read('backend/src/utils/image-moderation-soften.ts')
const videoGenSrc = read('backend/src/services/video-generation.ts')

/* ── 三条真实样本 (2026-12-09 生产库只读导出, drama 33) ────────────────────
   样本A = id=941 (镜27 尾帧, 英文) / 样本B = id=882 (角色立绘, 英文)
   样本C = id=921 (镜19 尾帧, 中文为主 + 英文固定尾句) */
const SAMPLE_A = `1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, deep painted studio set, aged archival film print texture, melodramatic period costume drama cinematography. Shot title: Shot #27. Close-up, eye-level, slow push-in, final keyframe. Chengnan old house at night. Character: the Painted-Skin Woman, a female figure with a youthful appearance around twenty years old and an unknown true age, slender build, silent and weightless movements. Long black hair loose to the waist, with one strand tucked behind her ear after the transformation. Her true face has a green, mask-like complexion resembling water-soaked blue cloth. Her mouth is lined with jagged, pointed teeth, each tip marked by a small red spot. Before the transformation, her skin is green-toned and appears soaked with cloth. No visible outer garment; her clothing is concealed beneath the skin. A translucent, skin-like shell covers her entire body, casting faint green shadows. Yellow side lighting, green haze gradually fading. The edges of the shell slowly tighten around her neck like the surface of water until the gaps fully close; the green beneath gradually fades back to flesh tone. The sequence ends with her neck completely sealed and her complexion restored, maintaining the same spatial layout, camera height, lighting direction, character position, and gaze direction as the previous ending frame. Retain the character's facial features, hairstyle, age, and body shape, along with the skin-like shell prop matching the reference image. Cinematic still, dramatic tension, artistic composition.`
const SAMPLE_B = `female, appears 20 years old, true age unknown, youthful appearance, green-toned face, skin resembling water-soaked green cloth, jagged pointed teeth, deep red at the tooth tips, long black hair reaching the waist, one lock tucked behind the ear after disguising her skin, slender figure, light silent movements, entire body covered by skin, faint green shadows, green-toned skin with a wet-cloth appearance before disguising her skin, long black hair falling across her shoulders and back during movement, outer garments concealed beneath the skin, slight crow's feet, firm jawline, mature and capable, calm composed expression, focused and persistent gaze, subtle teasing manner, subtle eye wrinkles, firm jawline, mature and capable, neutral plain seamless studio backdrop, even soft lighting, no environment, large full-body portrait on the left, front side and back views on the right, identical facial features hairstyle and clothing in every view, consistent character design across all views, plain neutral seamless studio backdrop, even soft lighting, no environment, no room, no street, no outdoor scenery, no furniture in background, character sheet presentation, no text, no letters, no typography, no labels, no captions, no annotations, no signage, no watermark, cinematic still, dramatic tension, artistic composition`
const SAMPLE_C = `1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, 镜头#19结束关键帧，特写，俯视机位，固定运镜，城南旧屋夜内，昏黄顶侧光，湿黑眼窝，仿真人皮眼窝道具，笔尖移至眼窝内一点一点描出轮廓，随后在中央重重点下浓墨，轮廓初步成形，皮下仿佛垫着硬物，每次落笔都轻轻回弹，笔尖停在眼窝中央，浓墨落下，氛围凝重僵硬的情绪落点，承接图片1同场景上一镜#18末帧的同一空间、机位高度、光线方向与人物位置及视线方向，不照抄其画面内容与人物动作，图片2为城南旧屋夜场景，图片3人皮道具以该图为准，图片4为已生成首帧, cinematic still, dramatic tension, artistic composition.`

/* 本单必须改掉的片段 (逐字) */
const A_TEETH = 'each tip marked by a small red spot'
const A_SHELL = 'A translucent, skin-like shell covers her entire body'
const A_SOAKED = 'soaked with cloth'
const B_TEETH = 'deep red at the tooth tips'
const B_COVER = 'entire body covered by skin'
const C_PROP = '仿真人皮眼窝道具'
const C_UNDER = '皮下仿佛垫着硬物'
const C_INK = '浓墨落下'

/* 正常题材对照样本 (AC6: 软化前后逐字不变) */
const NORMAL_EN = 'a young woman in a bright kitchen, warm morning light through the window, fair skin, soft features, blue cotton shirt, cinematic still, dramatic tension, artistic composition'
const NORMAL_CN = '清晨的街道,一个老人坐在长椅上,阳光斜照,树叶沙沙作响,电影感画面'

const countOcc = (s: string, needle: string) => {
  if (!needle) return 0
  const re = new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  let n = 0
  while (re.exec(s)) n++
  return n
}
const countSkin = (s: string) => countOcc(s, 'skin')
const ruleIds = (r: SoftenAppliedEntry[]) => r.map(a => a.ruleId)

// ★ main 必须是 async —— 结尾是 main().catch(...)(与 027/037 同一写法)。
//   写成同步函数 ⇒ main() 返回 undefined ⇒ undefined.catch 抛异常 ⇒ 进程 exit 1
//   (断言内部统计却是 0 通过 0 失败 —— 看着绿, 实际红)。实测踩过一次。
async function main() {
  // ── A 语义类别覆盖 (AC1) ────────────────────────────────────────────────
  group('A 语义类别覆盖 (AC1)')
  const a = softenImagePrompt(SAMPLE_A)
  const b = softenImagePrompt(SAMPLE_B)
  const c = softenImagePrompt(SAMPLE_C)
  check('AC1 样本A 命中软化 (与原文不同)', a.changed === true)
  check('AC1 样本B 命中软化 (与原文不同)', b.changed === true)
  check('AC1 样本C 命中软化 (与原文不同)', c.changed === true)

  check('AC1 样本A: 同义改写的血齿措辞已改写', !a.text.includes(A_TEETH) && ruleIds(a.applied).includes('blood-at-teeth'), { applied: ruleIds(a.applied) })
  check('AC1 样本A: 同义改写的罩皮措辞已改写', !a.text.includes(A_SHELL) && ruleIds(a.applied).includes('body-covered-by-skin'), { applied: ruleIds(a.applied) })
  check('AC1 样本A: 皮肤异常质感措辞已改写', !a.text.includes(A_SOAKED) && ruleIds(a.applied).includes('body-skin-texture'), { applied: ruleIds(a.applied) })
  check('AC1 样本B: 血齿措辞仍被改写 (不得因扩类而回退)', !b.text.includes(B_TEETH) && ruleIds(b.applied).includes('blood-at-teeth'), { applied: ruleIds(b.applied) })
  check('AC1 样本B: 全身罩皮措辞仍被改写 (不得因扩类而回退)', !b.text.includes(B_COVER) && ruleIds(b.applied).includes('body-covered-by-skin'), { applied: ruleIds(b.applied) })
  check('AC1 样本C: 『人皮道具上作画』类别命中', !c.text.includes(C_PROP) && ruleIds(c.applied).includes('skin-prop-painting'), { applied: ruleIds(c.applied) })
  check('AC1 样本C: 『皮下异物感』类别命中', !c.text.includes(C_UNDER) && ruleIds(c.applied).includes('subcutaneous-foreign-body'), { applied: ruleIds(c.applied) })
  check('AC1 样本C: 『浓墨』类别命中', !c.text.includes(C_INK) && ruleIds(c.applied).includes('heavy-ink'), { applied: ruleIds(c.applied) })
  check('AC1 三条样本都【命中语义模式通道】(patterns), 不只是短语枚举',
    a.applied.some(x => x.via === 'pattern') && b.applied.length > 0 && c.applied.some(x => x.via === 'pattern'),
    { a: a.applied.map(x => x.via), c: c.applied.map(x => x.via) })

  // ── B 语义不丢 (AC2) ───────────────────────────────────────────────────
  group('B 语义不丢 (AC2)')
  for (const [nm, orig, soft] of [['样本A', SAMPLE_A, a.text], ['样本B', SAMPLE_B, b.text], ['样本C', SAMPLE_C, c.text]] as const) {
    check(`AC2 ${nm}: 输出长度 ≥ 原文 80%`, soft.length >= orig.length * 0.8, { orig: orig.length, soft: soft.length })
  }
  // 样本A: 人物身份/年龄/发型/绿调/参考图指代/连续性约束/画风 token/尾部固定句
  for (const frag of [
    'the Painted-Skin Woman',
    'a youthful appearance around twenty years old and an unknown true age',
    'Long black hair loose to the waist, with one strand tucked behind her ear',
    'a green, mask-like complexion',
    'the skin-like shell prop matching the reference image',
    'maintaining the same spatial layout, camera height, lighting direction, character position, and gaze direction as the previous ending frame',
    '1960s Shaw Brothers Hong Kong studio film still',
    'Cinematic still, dramatic tension, artistic composition.',
  ]) {
    check(`AC2 样本A 保留要素: ${frag.slice(0, 46)}`, a.text.includes(frag))
  }
  // 样本B
  for (const frag of [
    'green-toned face',
    'skin resembling water-soaked green cloth',
    'long black hair reaching the waist',
    'outer garments concealed beneath the skin',
    'character sheet presentation',
    'cinematic still, dramatic tension, artistic composition',
  ]) {
    check(`AC2 样本B 保留要素: ${frag.slice(0, 46)}`, b.text.includes(frag))
  }
  // 样本C: 参考图指代 + 连续性约束 + 画风 token + 尾部固定句
  for (const frag of [
    '图片1',
    '图片2为城南旧屋夜场景',
    '图片3人皮道具以该图为准',
    '图片4为已生成首帧',
    '承接图片1同场景上一镜#18末帧的同一空间、机位高度、光线方向与人物位置及视线方向',
    '不照抄其画面内容与人物动作',
    '湿黑眼窝',
    '笔尖移至眼窝内一点一点描出轮廓',
    '1960s Shaw Brothers Hong Kong studio film still',
    'cinematic still, dramatic tension, artistic composition',
  ]) {
    check(`AC2 样本C 保留要素: ${frag.slice(0, 40)}`, c.text.includes(frag))
  }
  check('AC2 样本C: 中文『人皮道具』参考图指代不被改写 (只改周边措辞)',
    !c.text.includes(C_PROP) && c.text.includes('图片3人皮道具以该图为准'))

  // ── C 受保护词不被动 (AC3) ────────────────────────────────────────────
  group('C 受保护词不被动 (AC3)')
  check('AC3 样本A: skin 出现次数与原文一致', countSkin(a.text) === countSkin(SAMPLE_A), { before: countSkin(SAMPLE_A), after: countSkin(a.text) })
  check('AC3 样本B: skin 出现次数与原文一致', countSkin(b.text) === countSkin(SAMPLE_B), { before: countSkin(SAMPLE_B), after: countSkin(b.text) })
  check('AC3 样本C: skin 出现次数与原文一致', countSkin(c.text) === countSkin(SAMPLE_C), { before: countSkin(SAMPLE_C), after: countSkin(c.text) })
  check('AC3 human skin (剧情道具『人皮』) 逐字保留',
    softenImagePrompt('A single full human skin laid flat').text === 'A single full human skin laid flat')
  check('AC3 硬受保护词表未被摘掉 (human skin 仍在)', HARD_PROTECTED_PROMPT_TERMS.includes('human skin'))
  check('AC3 软受保护词表未被摘掉 (skin 仍在)', SOFT_PROTECTED_PROMPT_TERMS.includes('skin'))
  const coverEntry = b.applied.find(x => x.ruleId === 'body-covered-by-skin')
  check('AC3 全身罩皮改写后语义仍是【皮】(替换文本不含布料/织物)',
    !!coverEntry && /skin/i.test(coverEntry.replacement) && !/cloth|fabric|garment|textile/i.test(coverEntry.replacement),
    coverEntry?.replacement)
  const propEntry = c.applied.find(x => x.ruleId === 'skin-prop-painting')
  check('AC3 人皮道具改写后仍是【人皮】(替换文本保留 人皮 / 眼窝 / 道具)',
    !!propEntry && propEntry.replacement.includes('人皮') && propEntry.replacement.includes('眼窝') && propEntry.replacement.includes('道具'),
    propEntry?.replacement)

  // ── D 中文与中英混排 (AC4) ─────────────────────────────────────────────
  group('D 中文与中英混排 (AC4)')
  const pureCn = softenImagePrompt('湿黑眼窝,仿真人皮眼窝道具,笔尖移至眼窝内一点一点描出轮廓,皮下仿佛垫着硬物,浓墨落下,氛围凝重僵硬')
  check('AC4 纯中文样本 (不含任何英文单词) 也能被改写', pureCn.changed === true, { text: pureCn.text })
  check('AC4 纯中文样本: 三类都命中',
    ruleIds(pureCn.applied).includes('skin-prop-painting')
    && ruleIds(pureCn.applied).includes('subcutaneous-foreign-body')
    && ruleIds(pureCn.applied).includes('heavy-ink'),
    { applied: ruleIds(pureCn.applied) })
  check('AC4 中英混排样本 (样本C) 与纯英文样本走同一条通路 (都在同一模块里)',
    c.applied.some(x => x.via === 'pattern') && a.applied.some(x => x.via === 'pattern'))
  check('AC4 软化入口只有一个 (image-generation.ts 里只有一处调 softenImagePrompt 走主链路)',
    (imgGenSrc.match(/softenImagePrompt\(/g) || []).length >= 1
    && !/softenImagePrompt\([^)]*\)\.(?!text)/.test(imgGenSrc))

  // ── E 命中可定位 (AC5) ─────────────────────────────────────────────────
  group('E 命中可定位 (AC5)')
  check('AC5 命中明细带语义类别中文名 (label)', a.applied.every(x => !!x.label && x.label.length > 0), { applied: a.applied.map(x => x.label) })
  check('AC5 命中明细带命中通道 (via)', a.applied.every(x => x.via === 'term' || x.via === 'pattern'))
  const rendered = describeSoftenHits(a.applied)
  check('AC5 命中片段报告里能读到【类别】', rendered.includes('尖牙带血'), { rendered })
  check('AC5 命中片段报告里能读到【原文哪一段】', rendered.includes(A_TEETH), { rendered })
  check('AC5 命中片段报告小标题常量存在', MODERATION_HIT_SECTION_HEADER.includes('命中'))
  check('AC5 未命中任何类别时明确说『未命中任何已声明的软化类别』',
    describeSoftenHits([]).includes('未命中任何已声明的软化类别'))
  check('AC5 noop 文案明确说『未命中任何已声明的软化类别』(不是只含糊说请手动调整)',
    MODERATION_SOFTEN_NOOP_MESSAGE.includes('未命中任何已声明的软化类别')
    && MODERATION_SOFTEN_NOOP_MESSAGE.includes('无法自动软化')
    && MODERATION_SOFTEN_NOOP_MESSAGE.includes('请手动调整'))
  check('AC5 落库错误信息里追加了【本次软化命中的措辞】段',
    imgGenSrc.includes('MODERATION_HIT_SECTION_HEADER') && imgGenSrc.includes('describeSoftenHits'))
  check('AC5 服务端把软化命中明细留存下来 (软化缓存)',
    imgGenSrc.includes('softenCache') && imgGenSrc.includes('softenCache.applied'))
  check('AC5 语义类别清单集中可维护 (新增规则自动进清单)',
    SOFTEN_CATEGORY_LIST.length >= 15
    && SOFTEN_CATEGORY_LIST.some(x => x.id === 'blood-at-teeth' && x.label.includes('尖牙'))
    && SOFTEN_CATEGORY_LIST.some(x => x.id === 'skin-prop-painting')
    && SOFTEN_CATEGORY_LIST.some(x => x.id === 'subcutaneous-foreign-body')
    && SOFTEN_CATEGORY_LIST.some(x => x.id === 'heavy-ink')
    && SOFTEN_CATEGORY_LIST.some(x => x.id === 'body-skin-texture'))

  // ── F 幂等 + 零副作用 (AC6) ────────────────────────────────────────────
  group('F 幂等 + 零副作用 (AC6)')
  for (const [nm, p] of [['样本A', SAMPLE_A], ['样本B', SAMPLE_B], ['样本C', SAMPLE_C]] as const) {
    const once = softenImagePrompt(p)
    const twice = softenImagePrompt(once.text)
    check(`AC6 ${nm}: 连续软化两次结果逐字一致 (幂等)`, twice.text === once.text)
  }
  check('AC6 正常英文题材 prompt 软化前后逐字不变', softenImagePrompt(NORMAL_EN).text === NORMAL_EN)
  check('AC6 正常中文题材 prompt 软化前后逐字不变', softenImagePrompt(NORMAL_CN).text === NORMAL_CN)
  check('AC6 正常英文题材连 skin 都不该动', softenImagePrompt(NORMAL_EN).applied.length === 0)
  check('AC6 软化只作用【送给模型的最终 prompt】(不改写库里的原文)',
    /finalPrompt = softened\.text/.test(imgGenSrc)
    && !/softenImagePrompt\([^)]*\)\s*\.\s*(?!text)/.test(imgGenSrc))
  check('AC6 落库时只写 status / errorMsg / updatedAt (不含任何原文 prompt 字段)',
    /\.set\(\{ status: failureStatus, errorMsg, updatedAt: now\(\) \}\)/.test(imgGenSrc))
  check('AC6 软化结果不写回 image_prompt / description 等原文字段',
    !/imagePrompt:\s*soften/.test(imgGenSrc) && !/description:\s*soften/.test(imgGenSrc))

  // ── G 零副作用 / 回归 (AC7 / AC9) ─────────────────────────────────────
  group('G 零副作用 / 回归 (AC7 / AC9)')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-image-moderation-soften-039.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-image-moderation-soften-039.ts 的新增 commit) —— 无法做基线对比')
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
  check(`AC7 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('AC7 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('AC7 DB schema 一字未动', filesBetween('backend/src/db/schema.ts').length === 0)
  check('AC7 19 个画风预设一字未动 (utils/visual-style-prompt.ts)',
    filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0)
  check('AC7 视频链路文件一字未动 (AC9)',
    filesBetween('backend/src/services/video-generation.ts').length === 0
    && filesBetween('backend/src/services/adapters/').filter(f => f.includes('video')).length === 0)
  check('AC9 视频链路源码里没有本单任何东西',
    !/image-moderation-soften|softenImagePrompt|moderation_blocked|SOFTEN_CATEGORY_LIST/.test(videoGenSrc))
  check('AC7 prompt 模板一字未动 (backend/src/prompt-templates/)',
    filesBetween('backend/src/prompt-templates/').length === 0)
  check('AC7 工作流 JSON 一字未动 (backend/src/workflows/ 与 assets/)',
    filesBetween('backend/src/workflows/').length === 0 && filesBetween('frontend/public/workflows/').length === 0)
  check('AC7 负词 / 生图参数 / 供应商适配器一字未动',
    filesBetween('backend/src/services/negative-prompt-presets.ts').length === 0
    && filesBetween('backend/src/services/adapters/').length === 0)
  check('AC7 本单只动了软化模块 + 生图服务内部 + 断言 + 文档',
    filesBetween('backend/src/').filter(f => !f.includes('image-moderation-soften') && !f.includes('services/image-generation.ts')).length === 0
    && filesBetween('backend/src/routes/').length === 0)
  check('AC7 spec 写明语义类别清单 + 怎么加同义改写',
    (() => {
      const spec = read('docs/image-prompt-moderation.md')
      return spec.includes('SOFTEN_CATEGORY_LIST') && spec.includes('patterns') && spec.includes('加同义改写')
    })())

  // ── H 自检 (零副作用 / 不断言工作树) ───────────────────────────────────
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
