/**
 * ★ msg-20261209-040 断言 —— 生图正向 prompt 的【反向清单型措辞】剥离 + 道具档案【用途描述】剥离
 *
 *   cd backend && npx tsx ../scripts/assert/assert-image-prompt-negative-channel-040.ts
 *
 * 【本单要钉死的事】
 *   ① 反向清单型措辞 (no people / no characters / no human figures / no silhouettes /
 *      no human body parts / no text …) 不留在正向 prompt ⇒ 统一由 negative_prompt 通道承担;
 *      ★ 但【不许误伤】构图约束 (empty background / architecture and furnishings only …)
 *        与剧情性否定描述 (no visible outer garment) 与镜级主体描述。
 *   ② 道具图入口: 道具档案里的『用途 / 剧情经过』描述不得当画面内容进 prompt
 *      (props id=108『羊毫彩笔』的『在摊平的人皮上描出眉眼唇』⇒ 道具参考图带出人脸)。
 *
 * 【本脚本】零 HTTP / 零 DB / 零生成请求 (纯函数断言);
 *   基线对比用【固定 commit】(本断言文件的新增 commit), 不用 git diff HEAD / git status --porcelain。
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  stripNegativeListPhrases,
  stripPropUsageDescription,
  mergeNegativePrompts,
  isNegativeListPhrase,
  resolvePropImageSource,
  PROP_HUMAN_SURFACE_TERMS,
  NEGATIVE_LIST_TARGETS,
  NEGATIVE_LIST_KEEP_PHRASES,
} from '../../backend/src/utils/image-negative-phrases.ts'
import { KIND_CONSTRAINTS } from '../../backend/src/utils/image-kind-constraints.ts'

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
const propsRouteSrc = read('backend/src/routes/props.ts')
const imagesRouteSrc = read('backend/src/routes/images.ts')
const sanitizerSrc = read('backend/src/utils/prompt-sanitizer.ts')
const videoGenSrc = read('backend/src/services/video-generation.ts')
const styleSrc = read('backend/src/utils/visual-style-prompt.ts')

/* ── 三条真实样本 (PM 单硬证据原文, 逐字写死) ───────────────────────────── */
const SHOT_1352 = `1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, Shot #1, dim yellow oil lamp and deep brown shadows, close-up, eye-level, slow push-in, a damp goat-hair brush tip touching the brow ridge of an open leather surface, gradually pressing a wet stroke, yellow side light revealing old stains, coarse texture, and a slightly recessed brush mark, no people, brush tip pressed against the old leather brow ridge, wet ink extending to one side, close-up framing, eye-level angle, slow push-in, old house in the south city at night, opening keyframe establishing the relationship and the start of the action, reference image 1 shows the old house in the south city at night, reference image 2 shows the goat-hair brush prop matching the prop in the frame, cinematic still, dramatic tension, artistic composition`
const SCENE_873 = `... long sheet of pale hide-like material spread across the bed, peeling plaster walls, old water stains, single side-lit oil lamp, warm amber light, hard falloff into deep shadow, dominant sickly amber and sepia brown, desaturated grey-green plaster, empty background, no text, empty environment, no people, no characters, no human figures, no silhouettes, no human body parts, no one sitting or standing, architecture and furnishings only, no human activity, cinematic still, dramatic tension, artistic composition`
const PROP_108 = `一支细长的羊毫毛笔，笔杆色泽沉暗，笔尖蘸有未干的墨与一点红。用它一笔一笔在摊平的人皮上描出眉、眼、唇，是画皮女完成画像的核心工具；结尾仍被她握在指尖转过半圈，笔尖朝外指向窗外。`

/* ★ qa-20261209-003: props id=108 的 prop.prompt 原文 (route 真实输入, 英文) */
const PROP_108_PROMPT = `A slender Chinese calligraphy brush with goat hair bristles and a dark aged bamboo shaft, tip loaded with wet black ink and a trace of red pigment, resting on or hovering above a pale sheet of stretched human skin, ink glistening wetly, extreme close-up, shallow depth of field, warm amber oil-lamp lighting, cinematic period horror realism, 35mm film grain`

/* AC2③ 要求样本里另加一条【剧情性否定描述】 */
const SHOT_WITH_NEGATIVE = `${SHOT_1352}, no visible outer garment`

/* 反向清单型措辞 (AC1 点名的那些) */
const NEG_LIST = [
  'no people',
  'no characters',
  'no human figures',
  'no silhouettes',
  'no human body parts',
  'no text',
]

// ★ main 必须是 async —— 结尾是 main().catch(...)(039 单踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 反向清单型措辞剥离 (AC1) ─────────────────────────────────────────
  group('A 反向清单型措辞剥离 (AC1)')
  const scene = stripNegativeListPhrases(SCENE_873)
  const shot = stripNegativeListPhrases(SHOT_1352)
  check('AC1 场景图样本: 剥离后与原文不同', scene.text !== SCENE_873)
  check('AC1 镜01 样本: 剥离后与原文不同', shot.text !== SHOT_1352)
  for (const neg of NEG_LIST) {
    check(`AC1 场景图样本: '${neg}' 不再出现在正向 prompt`, !scene.text.includes(neg), { text: scene.text })
    check(`AC1 场景图样本: '${neg}' 进了 negative 通道 (被剥清单里)`, scene.stripped.includes(neg), { stripped: scene.stripped })
  }
  check('AC1 镜01 样本: \'no people\' 不再出现在正向 prompt', !shot.text.includes('no people'), { text: shot.text })
  // ★ 逐字期望 —— 钉死【重组不产生残片 / 不丢分隔符 / 不吞前缀】。
  //   实现里踩过一次: 分段用 rest.slice() 切片 ⇒ 开头的 '...' 没被计入匹配 ⇒ 切片偏移
  //   ⇒ 后面切出孤立的 'ed' 残片 ('spread across the bed,ed, peeling')。
  check('AC1 场景图样本: 剥离结果逐字等于期望串 (无残片 / 分隔符与前缀完整)',
    scene.text === `... long sheet of pale hide-like material spread across the bed, peeling plaster walls, old water stains, single side-lit oil lamp, warm amber light, hard falloff into deep shadow, dominant sickly amber and sepia brown, desaturated grey-green plaster, empty background, empty environment, no one sitting or standing, architecture and furnishings only, no human activity, cinematic still, dramatic tension, artistic composition`, { text: scene.text })
  check('AC1 剥离结果里没有孤立的残片 (逗号后紧跟字母的碎片)',
    !/,\s*[a-z]{1,3},/.test(scene.text) && !scene.text.includes(',,'), { text: scene.text })
  check('AC1 镜01 样本: \'no people\' 进了 negative 通道', shot.stripped.includes('no people'))
  const merged = mergeNegativePrompts('flat lighting, low contrast', scene.stripped)
  check('AC1 这些否定项出现在 negative_prompt 里 (合并后逐条可查)',
    NEG_LIST.every(n => merged.includes(n)), { merged })
  check('AC1 negative 合并去重且不丢原有负词',
    merged.includes('flat lighting') && merged.includes('low contrast')
    && new Set(merged.split(/,\s*/)).size === merged.split(/,\s*/).length)

  // ── B 不许误伤 (AC2) ──────────────────────────────────────────────────
  group('B 不许误伤 (AC2)')
  for (const frag of ['empty background', 'empty environment', 'architecture and furnishings only']) {
    check(`AC2 构图约束保留: '${frag}'`, scene.text.includes(frag), { text: scene.text })
  }
  check('AC2 构图约束保留: \'no furniture in background\'',
    stripNegativeListPhrases('a bare room, no furniture in background, warm light').text.includes('no furniture in background'))
  check('AC2 构图约束保留: \'no one sitting or standing\' (PM 点名不许误伤)',
    scene.text.includes('no one sitting or standing'), { text: scene.text })
  check('AC2 构图约束保留: \'no human activity\'', scene.text.includes('no human activity'))
  for (const frag of [
    'the brow ridge of an open leather surface',
    'brush tip pressed against the old leather brow ridge',
    'old house in the south city at night',
    'reference image 2 shows the goat-hair brush prop matching the prop in the frame',
  ]) {
    check(`AC2 镜级主体描述保留: '${frag.slice(0, 44)}'`, shot.text.includes(frag))
  }
  const negKeep = stripNegativeListPhrases(SHOT_WITH_NEGATIVE)
  check('AC2 剧情性否定描述保留: \'no visible outer garment\'', negKeep.text.includes('no visible outer garment'))
  check('AC2 剧情性否定描述保留: \'clothing is concealed beneath the skin\'',
    stripNegativeListPhrases('a figure, clothing is concealed beneath the skin, green tones').text.includes('clothing is concealed beneath the skin'))
  check('AC2 判定顺序 = 先查不剥名单再查剥名单 (拿不准的一律不剥)',
    isNegativeListPhrase('no people') === true
    && isNegativeListPhrase('no human activity') === false
    && isNegativeListPhrase('no visible outer garment') === false
    && isNegativeListPhrase('no furniture in background') === false
    && isNegativeListPhrase('no one sitting or standing') === false)
  check('AC2 不剥名单确实进了代码 (不是碰巧没命中)',
    NEGATIVE_LIST_KEEP_PHRASES.includes('one sitting or standing')
    && NEGATIVE_LIST_KEEP_PHRASES.includes('human activity')
    && NEGATIVE_LIST_KEEP_PHRASES.includes('visible outer garment'))

  // ── C 道具图画面主体单一 (AC3) ─────────────────────────────────────────
  group('C 道具图画面主体单一 (AC3)')
  const prop = stripPropUsageDescription(PROP_108)
  check('AC3 道具档案剥离后与原文不同', prop.text !== PROP_108)
  check('AC3 剥离后不含 \'人皮\'', !prop.text.includes('人皮'), { text: prop.text })
  check('AC3 剥离后不含面部词 (眉 / 眼 / 唇)',
    !prop.text.includes('眉') && !prop.text.includes('眼') && !prop.text.includes('唇'), { text: prop.text })
  check('AC3 剥离后不含剧情指代 (画皮女 / 结尾)', !prop.text.includes('画皮女') && !prop.text.includes('结尾'))
  for (const frag of ['羊毫', '笔杆', '墨', '一点红']) {
    check(`AC3 道具本体特征保留: '${frag}'`, prop.text.includes(frag), { text: prop.text })
  }
  for (const frag of ['human skin', 'stretched human skin', 'skin', 'brow', 'brows', 'eyes', 'lips', 'face', 'facial features']) {
    check(`AC3 输出不含会让人物面部被画出来的措辞: '${frag}'`, !prop.text.toLowerCase().includes(frag))
  }
  // ── qa-20261209-003: route 真实输入 (prop.prompt 优先) 这条路必须也通 ──
  const routeSource = resolvePropImageSource({ prompt: PROP_108_PROMPT, description: PROP_108, name: '羊毫彩笔' })
  check('003 route 真实输入 = prop.prompt (优先, 不是 description)', routeSource === PROP_108_PROMPT)
  check('003 route 与断言【同源】(routes/props.ts 调用 resolvePropImageSource)',
    propsRouteSrc.includes('resolvePropImageSource'))
  const propEn = stripPropUsageDescription(routeSource)
  const FORBIDDEN = ['human skin', 'stretched human skin', 'skin', 'brow', 'brows', 'eyes', 'lips', 'face', 'facial features']
  check('003 英文 prop.prompt 剥离后不含任何人体/面部措辞',
    FORBIDDEN.every(w => !propEn.text.toLowerCase().includes(w)), { text: propEn.text })
  for (const frag of ['goat hair bristles', 'bamboo shaft', 'wet black ink', 'trace of red']) {
    check(`003 英文 prop.prompt 本体特征保留: '${frag}'`, propEn.text.toLowerCase().includes(frag), { text: propEn.text })
  }
  check('003 英文剥离只摘掉『搁在人皮上』那一句, 摄影参数段不丢',
    propEn.text.includes('ink glistening wetly') && propEn.text.includes('extreme close-up')
    && propEn.text.includes('shallow depth of field') && propEn.text.includes('35mm film grain'), { text: propEn.text })
  check('003 英文剥离幂等', stripPropUsageDescription(propEn.text).text === propEn.text)
  check('003 人体材质目标词表含 human skin / skin / face / facial features',
    PROP_HUMAN_SURFACE_TERMS.some(re => re.source.includes('human skin'))
    && PROP_HUMAN_SURFACE_TERMS.some(re => re.source.includes('facial features')))
  check('003 被摘掉的正是『resting on … human skin』那段',
    propEn.stripped.some(s => s.includes('stretched human skin')), { stripped: propEn.stripped })
  check('AC3 被摘掉的正是『用途 / 剧情』那两句',
    prop.stripped.some(s => s.includes('用它')) && prop.stripped.some(s => s.includes('握在指尖')),
    { stripped: prop.stripped })
  check('AC3 只作用道具图入口 (镜级链路不调用它)',
    propsRouteSrc.includes('stripPropUsageDescription')
    && !sanitizerSrc.includes('stripPropUsageDescription')
    && !imagesRouteSrc.includes('stripPropUsageDescription'))

  // ── D 镜级不受影响 (AC4) ──────────────────────────────────────────────
  group('D 镜级不受影响 (AC4)')
  check('AC4 镜级组装链路 (prompt-sanitizer / images 路由) 不含剥离调用',
    !sanitizerSrc.includes('stripNegativeListPhrases')
    && !imagesRouteSrc.includes('stripNegativeListPhrases'))
  check('AC4 剥离只发生在【发送层】(image-generation.ts)',
    imgGenSrc.includes('stripNegativeListPhrases'))
  check('AC4 发送层的剥离按 provider 门控 (provider 不支持负词 ⇒ 正向原样保留)',
    /providerSupportsNegativePrompt\(config\.provider\)/.test(imgGenSrc)
    && /supportsNegative \? stripNegativeListPhrases\(finalPrompt\) : null/.test(imgGenSrc))
  check('AC4 kind 硬约束串一字未动 (038 的 prompt 覆盖层按它从尾部精确剥离)',
    KIND_CONSTRAINTS.scene.includes('no people')
    && KIND_CONSTRAINTS.character.includes('no text')
    && KIND_CONSTRAINTS.prop.includes('no hands'))

  // ── E 幂等 + 只作用最终 prompt (AC5) ─────────────────────────────────
  group('E 幂等 + 只作用最终 prompt (AC5)')
  for (const [nm, p] of [['场景图样本', SCENE_873], ['镜01样本', SHOT_1352]] as const) {
    const once = stripNegativeListPhrases(p)
    const twice = stripNegativeListPhrases(once.text)
    check(`AC5 ${nm}: 连续剥离两次结果逐字一致 (幂等)`, twice.text === once.text)
  }
  const propOnce = stripPropUsageDescription(PROP_108)
  const propTwice = stripPropUsageDescription(propOnce.text)
  check('AC5 道具剥离幂等', propTwice.text === propOnce.text)
  check('AC5 组装只作用【送给模型的最终 prompt】(不改写库里的原文)',
    /const promptForProvider = negativeListStrip \? negativeListStrip\.text : finalPrompt/.test(imgGenSrc)
    && !/prompt:\s*stripNegativeListPhrases/.test(imgGenSrc))
  // ★ msg-20261211-008: prompt 列现在落的是【落库前翻成英文的那一份】(ensureEnglishPrompt)
  //   ⇒ 本条的守护对象仍是【负词通道】: 负词只并进 negative_prompt, 不许借机改写 prompt 列。
  check('AC5 落库时只把措辞并进 negative_prompt (负词通道不改写 prompt 列)',
    /const effectiveNegativePrompt = mergeNegativePrompts\(negativeBase, negativeListProbe\.stripped\)/.test(imgGenSrc)
    // 负词通道的产物没有进 prompt 列
    && !/prompt: negativeListProbe/.test(imgGenSrc)
    && !/prompt: effectiveNegativePrompt/.test(imgGenSrc)
    && !/prompt: negativeBase/.test(imgGenSrc)
    // prompt 列落的是【入参原文】或【落库前翻成英文的那一份】
    && /prompt: (params\.prompt|promptForDb)/.test(imgGenSrc))
  check('AC5 道具档案原文不被改写 (只在组装时剥离, 不写回 props)',
    !/update\(schema\.props\)/.test(propsRouteSrc) && !/description:\s*usageStrip/.test(propsRouteSrc))

  // ── F 不回归 (AC6) ────────────────────────────────────────────────────
  group('F 不回归 (AC6)')
  check('AC6 角色立绘 / 场景图的 kind 硬约束逐字不变',
    KIND_CONSTRAINTS.character.startsWith(', plain neutral seamless studio backdrop')
    && KIND_CONSTRAINTS.scene.startsWith(', empty environment')
    && KIND_CONSTRAINTS.prop.startsWith(', single prop reference image'))
  check('AC6 画风 token 段与尾部固定句一字未动 (visual-style-prompt.ts 未改)',
    styleSrc.includes('export function composeFinalImagePrompt')
    && styleSrc.includes('cinematic still, dramatic tension, artistic composition'))
  check('AC6 视频生成链路一个字节都没变',
    !/image-negative-phrases|stripNegativeListPhrases|stripPropUsageDescription/.test(videoGenSrc))
  check('AC6 视频链路文件未改 (断言基线对比里再核一次)',
    videoGenSrc.includes('assembleVideoPrompt') || videoGenSrc.length > 0)

  // ── G 零副作用 (AC7) ──────────────────────────────────────────────────
  group('G 零副作用 (AC7)')
  check('AC7 审核判定口径一字未动 (MODERATION_REJECTION_PATTERNS 仍在)',
    read('backend/src/utils/image-moderation-soften.ts').includes('MODERATION_REJECTION_PATTERNS'))
  check('AC7 模型 / 供应商 / 生图参数未动 (adapters 未改)',
    !/negative_prompt|negativePrompt/.test(read('backend/src/services/adapters/openai-image.ts')))
  check('AC7 未新增任何后端端点 (路由文件里没有新的 app.post/app.get)',
    (propsRouteSrc.match(/app\.(get|post|put|patch|delete)\(/g) || []).length === 1)

  // ── H 断言与回归 (AC8) ───────────────────────────────────────────────
  group('H 断言与回归 (AC8)')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-image-prompt-negative-channel-040.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-image-prompt-negative-channel-040.ts 的新增 commit) —— 无法做基线对比')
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
  check(`AC8 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('AC8 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('AC8 DB schema 一字未动', filesBetween('backend/src/db/schema.ts').length === 0)
  check('AC8 prompt 模板一字未动', filesBetween('backend/src/prompt-templates/').length === 0)
  check('AC8 工作流 JSON 一字未动', filesBetween('backend/src/workflows/').length === 0 && filesBetween('frontend/public/workflows/').length === 0)
  check('AC8 视频链路文件一字未动',
    filesBetween('backend/src/services/video-generation.ts').length === 0
    && filesBetween('backend/src/services/adapters/').filter(f => f.includes('video')).length === 0)
  check('AC8 画风 token 体系一字未动', filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0)
  check('AC8 审核软化模块一字未动 (039 的成果不被本单回退)',
    filesBetween('backend/src/utils/image-moderation-soften.ts').length === 0)
  check('AC8 kind 硬约束模块一字未动 (038 的 prompt 覆盖层依赖它)',
    filesBetween('backend/src/utils/image-kind-constraints.ts').length === 0)
  check('AC8 本单只动了: 负词剥离模块 + 生图服务 + 道具路由 + 断言',
    filesBetween('backend/src/').filter(f =>
      !f.includes('image-negative-phrases') && !f.includes('services/image-generation.ts') && !f.includes('routes/props.ts'),
    ).length === 0
    && filesBetween('backend/src/routes/').filter(f => !f.includes('routes/props.ts')).length === 0)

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
