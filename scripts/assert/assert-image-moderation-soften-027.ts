// ★ msg-20261207-027 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-image-moderation-soften-027.ts
//   ★ 全部是纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
// ★ ★ 本机专用断言（CI 豁免）—— 下面这条用例依赖本机资源，CI runner 上必然失败：
//   ★ 判定逻辑一字未改；CI 编排层按本标记豁免（scripts/assert/runner.mjs），见 scripts/assert/ci-env-exemptions.json
// ★ 本机专用断言: AC15 知识库 huobao-drama-visual-style-pipeline.md 已同步 | 依赖路径: $HOME/Obsidian/claude-memory/projects/huobao-drama-visual-style-pipeline.md | 原因: 个人 Obsidian 知识库（★ 路径存在时照常判红/判绿；路径全部不存在 ⇒ 记 env_skipped）
//
/**
 * 【覆盖】
 *   AC1  负面词通道: 路由传得下去 + 落库 non 空 + 按画风取 preset (+ 灵异/猎奇追加词)
 *   AC2  provider 兼容: 不支持负面词的 provider 静默忽略, 照常出图
 *   AC3  替换表生效: id=847 的 prompt 过管线 → scars 消失 / 物件语义逐字保留
 *   AC4  兜底词表生效: horror / ghost / demon / zombie / crawling / attacking 被换成美术语境词
 *   AC5  只作用最终英文 prompt: 不改写库里任何原文字段
 *   AC6  视频链路零影响
 *   AC7  软化重试上限 = 1 (两次被拒 ⇒ 实际请求数 = 2)
 *   AC8  第 2 次送出的 prompt = 原 prompt 过替换表后的结果
 *   AC9  moderation_blocked 可查 + 前端明确提示
 *   AC10 非审核错误 (网络/扣费/参数) 不触发软化重试
 *   AC11 替换表集中可维护
 *   AC12 本脚本零扣费零副作用 (自检)
 *   AC13 端点数不变 (对比固定基线 commit —— 代码已 commit 之后复跑结果一致)
 *   AC14 回归: 视频链路 / 19 个画风预设 / schema 一字未动
 *   AC15 口径留痕 (项目 spec + 知识库)
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  softenImagePrompt,
  isModerationRejection,
  runImageGenerationAttempts,
  MAX_MODERATION_RETRIES,
  MODERATION_BLOCKED_STATUS,
  MODERATION_BLOCKED_MESSAGE,
  DAMAGE_TRAIL_SOFTEN_RULES,
  HORROR_CONCEPT_SOFTEN_RULES,
  PROTECTED_PROMPT_TERMS,
} from '../../backend/src/utils/image-moderation-soften.ts'
import {
  buildNegativePrompt,
  HORROR_GUARD_NEGATIVE_TERMS,
} from '../../backend/src/services/negative-prompt-presets.ts'
import {
  providerSupportsNegativePrompt,
} from '../../backend/src/services/adapters/negative-prompt-support.ts'
import {
  isImageGenerationFailedStatus,
  isModerationBlockedStatus,
  imageGenerationErrorMessage,
  MODERATION_BLOCKED_STATUS as FE_MODERATION_BLOCKED_STATUS,
  MODERATION_BLOCKED_MESSAGE as FE_MODERATION_BLOCKED_MESSAGE,
} from '../../frontend/app/utils/image-generation-status.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const imgGenSrc = read('backend/src/services/image-generation.ts')
const imagesRouteSrc = read('backend/src/routes/images.ts')
const videoGenSrc = read('backend/src/services/video-generation.ts')
const aliSrc = read('backend/src/services/adapters/ali-image.ts')
const feImgGenSrc = read('frontend/app/composables/useImageGeneration.ts')

/**
 * ★ id=847 的原始 prompt (2026-12-07 生产库只读导出, drama 32 / prop 103 『人皮』)。
 *   用户手改后的 id=853 通过 ⇒ 触发审核的是【伤疤类痕迹词】('faint old scars' → 'faint old marks')。
 */
const FIXTURE_847 =
  '1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, A single full human skin laid flat and spread open like an old garment, arranged as a still life, limbs stretched out symmetrically, uneven discolored surface with faint old scars, bold black painted eyebrows and eyes, red painted lip line, pale waxy translucent texture, dim amber oil-lamp lighting from one side, blurred dark room background, no people, cinematic still, dramatic tension, artistic composition'

/** 上游实测原文 (grsai / aitohumanize) */
const GRSAI_MODERATION_MSG =
  'We are so sorry, but the prompt may violate our content policies. If you think we got it wrong, please retry or edit your prompt.'

/**
 * ★ 顶层 await 不被 tsx 的 CJS 输出支持 ⇒ 全部断言包在 async main() 里跑。
 */
async function main() {
  // ── A 软化替换表 (AC3 / AC4 / AC5 / AC11) ──────────────────────────────────
  group('A 软化替换表')
  const r847 = softenImagePrompt(FIXTURE_847)
  check('AC3 id=847: scars 消失', !/\bscars?\b/i.test(r847.text), r847.text.slice(0, 120))
  check('AC3 id=847: human skin 逐字保留', r847.text.includes('human skin'))
  check('AC3 id=847: limbs stretched out symmetrically 逐字保留', r847.text.includes('limbs stretched out symmetrically'))
  check('AC3 id=847: bold black painted eyebrows and eyes 逐字保留', r847.text.includes('bold black painted eyebrows and eyes'))
  check('AC3 id=847: 只有 scars 一处被换', r847.applied.length === 1 && r847.applied[0].ruleId === 'scars', r847.applied)
  check('AC3 id=847: 替换结果 = 原 prompt 过替换表 (逐字可复现)',
    r847.text === FIXTURE_847.replace('faint old scars', 'faint old marks, discoloration'))
  check('AC3 id=847: 画风 token 逐字保留 (没被当敏感词换掉)',
    r847.text.includes('1960s Shaw Brothers Hong Kong studio film still') && r847.text.includes('cinematography'))
  check('AC3 id=847: 其它剧情描述逐字保留 (arranged as a still life / red painted lip line)',
    r847.text.includes('arranged as a still life') && r847.text.includes('red painted lip line'))
  check('AC5 入参不被改 (纯函数)', FIXTURE_847.includes('faint old scars') && FIXTURE_847.includes('human skin'))
  check('AC5 skin 出现次数不变 (人皮这个物件没被动)', (r847.text.match(/skin/gi) || []).length === (FIXTURE_847.match(/skin/gi) || []).length)

  const horrorPrompt = 'a ghost and a demon and a monster and a zombie, crawling and attacking, in a scary terrifying horror scene'
  const rHorror = softenImagePrompt(horrorPrompt)
  check('AC4 ghost 被替换', !/\bghost\b/i.test(rHorror.text))
  check('AC4 demon / monster 被替换', !/\bdemon\b/i.test(rHorror.text) && !/\bmonster\b/i.test(rHorror.text))
  check('AC4 zombie 被替换', !/\bzombie\b/i.test(rHorror.text))
  check('AC4 horror / terrifying / scary 被替换', !/\b(horror|terrifying|scary)\b/i.test(rHorror.text))
  check('AC4 crawling / attacking 被替换', !/\b(crawling|attacking)\b/i.test(rHorror.text))
  check('AC4 换成了对应的美术语境词',
    rHorror.text.includes('a lone translucent figure in old clothes, wrapped in cold mist')
    && rHorror.text.includes('a shadowy indistinct figure, silhouette in the dark')
    && rHorror.text.includes('a pale still figure, motionless')
    && rHorror.text.includes('eerie stillness, somber, quiet dread')
    && rHorror.text.includes('drifting slowly in the distance'), rHorror.text)

  const guardPrompt = 'an emerald-green ghost mask prop'
  check('★ 语义限定: ghost mask (物件名的一部分, id=852 实测能过审) 不被替换',
    softenImagePrompt(guardPrompt).text === guardPrompt)

  check('AC11 主表 = 伤害痕迹类 (>=8 条, 可增删数组)',
    Array.isArray(DAMAGE_TRAIL_SOFTEN_RULES) && DAMAGE_TRAIL_SOFTEN_RULES.length >= 8)
  check('AC11 兜底表 = 恐怖概念类 (>=5 条, 可增删数组)',
    Array.isArray(HORROR_CONCEPT_SOFTEN_RULES) && HORROR_CONCEPT_SOFTEN_RULES.length >= 5)
  check('AC11 保护词表独立存在 (human skin / skin)', PROTECTED_PROMPT_TERMS.includes('human skin') && PROTECTED_PROMPT_TERMS.includes('skin'))
  check('AC11 替换表没有散落成 if-else (服务端里没有词表字面量)',
    !/marks, discoloration/.test(imgGenSrc) && !/\bscars\b/.test(imgGenSrc))
  check('AC11 单遍替换 (替换结果不会再被扫一遍: blood → ... no fresh gore 里的 gore 不被二次替换)',
    softenImagePrompt('fresh blood').text === 'fresh faded crimson ink, dried traces, no fresh gore'
    && !softenImagePrompt('fresh blood').text.includes('not shown, suggested by shadow'))
  check('AC11 词边界匹配 (scratches 不命中 scars / bloody 走自己的规则)',
    softenImagePrompt('film scratches').text === 'film scratches'
    && softenImagePrompt('a bloody wound').text === 'a faded crimson ink, dried traces, no fresh gore surface marks')

  // ── B 审核拒绝判定 + 软化重试 (AC2 / AC7 / AC8 / AC10) ─────────────────────
  group('B 审核判定 + 软化重试')
  check('AC10 审核错误能识别 (grsai 实测原文)', isModerationRejection({ text: GRSAI_MODERATION_MSG }))
  check('AC10 审核错误能识别 (content_policy_violation)', isModerationRejection({ status: 400, text: '{"error":{"code":"content_policy_violation"}}' }))
  check('AC10 审核错误能识别 (safety_violation)', isModerationRejection({ text: 'safety_violation' }))
  check('AC10 网络错误不误判',
    !isModerationRejection({ text: 'fetch failed' })
    && !isModerationRejection({ text: 'ECONNRESET' })
    && !isModerationRejection({ text: 'The operation was aborted due to timeout' })
    && !isModerationRejection({ text: 'socket hang up' }))
  check('AC10 扣费错误不误判',
    !isModerationRejection({ text: 'insufficient balance' })
    && !isModerationRejection({ text: 'quota exceeded' })
    && !isModerationRejection({ text: 'account has no available credit' }))
  check('AC10 参数错误不误判',
    !isModerationRejection({ text: 'invalid parameter: model' })
    && !isModerationRejection({ text: 'bad request' })
    && !isModerationRejection({ text: 'prompt is required' }))

  let calls = 0
  const rejected = await runImageGenerationAttempts(async () => {
    calls++
    return { moderationRejected: true, error: GRSAI_MODERATION_MSG }
  })
  check('AC7 两次都被拒 ⇒ 实际请求次数 = 2 (首次 + 1 次软化重试)', rejected.requestCount === 2 && calls === 2, { requestCount: rejected.requestCount, calls })
  check('AC7 软化重试正好用掉 1 次', rejected.moderationRetries === 1)
  check('AC7 重试上限写死 1 (常量)', MAX_MODERATION_RETRIES === 1)
  check('AC7 仍被拒 ⇒ 结果标记为 moderation 拒绝 (落库 moderation_blocked)',
    rejected.outcome.moderationRejected === true)

  const prompts: string[] = []
  const softenedOnce = await runImageGenerationAttempts(async ({ moderationRetry }) => {
    prompts.push(moderationRetry ? softenImagePrompt(FIXTURE_847).text : FIXTURE_847)
    return { moderationRejected: true, error: GRSAI_MODERATION_MSG }
  })
  check('AC8 第 1 次送出的 prompt = 原始 prompt', prompts[0] === FIXTURE_847)
  check('AC8 第 2 次送出的 prompt = 原 prompt 过替换表后的结果',
    prompts[1] === softenImagePrompt(FIXTURE_847).text && prompts[1] !== prompts[0])

  let netCalls = 0
  const netErr = await runImageGenerationAttempts(async () => {
    netCalls++
    return { moderationRejected: false, error: 'fetch failed' }
  })
  check('AC10 非审核错误 ⇒ 只发 1 次请求 (不触发软化重试)', netErr.requestCount === 1 && netCalls === 1)

  let okCalls = 0
  const okRes = await runImageGenerationAttempts(async () => {
    okCalls++
    return { moderationRejected: false, ok: true }
  })
  check('AC7 一次就过 ⇒ 只发 1 次请求', okRes.requestCount === 1 && okCalls === 1)

  // ── C 服务端接线 (AC1 / AC2 / AC5 / AC6 / AC8 / AC9 / AC11) ───────────────
  group('C 服务端接线')
  check('AC1 路由侧把负面词传给 generateImage', imagesRouteSrc.includes('negativePrompt: buildNegativePrompt(dramaStyle)'))
  check('AC1 落库写进 image_generations.negative_prompt 列', imgGenSrc.includes('negativePrompt: effectiveNegativePrompt'))
  check('AC1 没传时按剧集画风兜底算一份 (所有图片入口都非空)',
    imgGenSrc.includes("buildNegativePrompt(getDramaStyle(resolvedDramaId))"))
  check('AC2 只有支持的 provider 才把负面词塞进请求体 (其它静默忽略)',
    imgGenSrc.includes('providerSupportsNegativePrompt(config.provider)')
    && imgGenSrc.includes("? (genRecord.negativePrompt || null)\n        : null"))
  check('AC2 ali (dashscope) adapter 真的把负面词写进请求体', aliSrc.includes('negative_prompt: record.negativePrompt'))
  check('AC2 dashscope 认负面词, 其它 provider 不认',
    providerSupportsNegativePrompt('ali')
    && !providerSupportsNegativePrompt('grsai')
    && !providerSupportsNegativePrompt('nano-banana')
    && !providerSupportsNegativePrompt('openai')
    && !providerSupportsNegativePrompt(undefined))
  // ★ msg-20261218-005: 软化调用现在带 opts（protectedPhrases 保护角色名/形态名）⇒ 允许第二个参数
  check('AC8 服务端按 moderationRetry 标志改用软化后的 prompt',
    imgGenSrc.includes('ctx.moderationRetry') && /softenImagePrompt\(finalPrompt(?:,\s*\{[^}]*\})?\)/.test(imgGenSrc))
  check('AC8 服务端用的是同一个状态机 (不是另写一份)', imgGenSrc.includes('runImageGenerationAttempts'))
  check('★ 软化重试不重复调文本模型 (翻译结果缓存复用 ⇒ 零额外 LLM 调用)',
    imgGenSrc.includes('promptCache.english') && imgGenSrc.includes('promptCache: { english: string | null }'))
  check('AC5 不改写库里任何原文字段 (没有任何 .set({ prompt: ... } 写回)',
    !/\.set\(\s*\{[^}]*\bprompt:/.test(imgGenSrc))
  check('AC5 软化只发生在送给模型之前 (在 stripScreenTextTags 之后)',
    (() => {
      const m = /softenImagePrompt\(finalPrompt(?:,\s*\{[^}]*\})?\)/.exec(imgGenSrc)
      return !!m && m.index > imgGenSrc.indexOf('stripScreenTextTags(finalPrompt)')
    })())
  check('AC9 仍被拒 ⇒ 落库 moderation_blocked', imgGenSrc.includes('MODERATION_BLOCKED_STATUS') && imgGenSrc.includes('status: failureStatus'))
  check('AC9 错误文案明确 (不是一句『生成失败』)', MODERATION_BLOCKED_MESSAGE.includes('触发内容审核，需人工调整'))
  check('AC9 被拒的 prompt + 所属对象记进日志 (便于复盘)',
    imgGenSrc.includes("logTaskWarn('ImageTask', 'moderation-rejected'")
    && imgGenSrc.includes('dramaId: genRecord.dramaId')
    && imgGenSrc.includes('propId: genRecord.propId')
    && imgGenSrc.includes('storyboardId: genRecord.storyboardId'))
  check('AC9 前端把它当失败终态 (退出轮询)',
    isImageGenerationFailedStatus(FE_MODERATION_BLOCKED_STATUS)
    && isImageGenerationFailedStatus('failed')
    && !isImageGenerationFailedStatus('processing')
    && !isImageGenerationFailedStatus('completed'))
  check('AC9 前端提示文案明确', FE_MODERATION_BLOCKED_MESSAGE.includes('触发内容审核，需人工调整'))
  check('AC9 前后端状态值/文案逐字一致',
    FE_MODERATION_BLOCKED_STATUS === MODERATION_BLOCKED_STATUS
    && FE_MODERATION_BLOCKED_MESSAGE === MODERATION_BLOCKED_MESSAGE)
  check('AC9 前端确实用上了这个判定 (不是只定义了没用)',
    feImgGenSrc.includes('isImageGenerationFailedStatus') && feImgGenSrc.includes('imageGenerationErrorMessage'))
  check('AC9 前端文案取值走 helper', imageGenerationErrorMessage({ status: 'moderation_blocked' }) === FE_MODERATION_BLOCKED_MESSAGE)
  check('AC6 视频链路没被牵动 (video-generation.ts 不含本单任何东西)',
    !/image-moderation-soften|softenImagePrompt|moderation_blocked|buildNegativePrompt/.test(videoGenSrc))

  // ── D 负面词组装 (AC1) ─────────────────────────────────────────────────────
  group('D 负面词组装')
  const negWatercolor = buildNegativePrompt('watercolor')
  check('AC1 负面词非空', negWatercolor.trim().length > 0)
  check('AC1 按画风取 preset (水彩) + 灵异/猎奇追加拦截词',
    negWatercolor.includes('watermark') && HORROR_GUARD_NEGATIVE_TERMS.every(t => negWatercolor.includes(t)))
  check('AC1 无画风 ⇒ 走 generic 兜底 preset', buildNegativePrompt(null).includes('jpeg artifacts'))
  check('AC1 画风匹配: film → 电影感 preset (按画风取对应 preset)',
    buildNegativePrompt('film').includes('flat lighting'))
  check('AC1 画风匹配: ghibli → 吉卜力 preset',
    buildNegativePrompt('ghibli').includes('harsh lighting'))
  check('AC1 去重 (同一个词不出现两次)',
    new Set(negWatercolor.split(',').map(x => x.trim().toLowerCase())).size
    === negWatercolor.split(',').map(x => x.trim().toLowerCase()).length)

  // ── E 端点数 / 回归 (AC13 / AC14) ─────────────────────────────────────────
  group('E 端点数 / 回归')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- backend/src/utils/image-moderation-soften.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (backend/src/utils/image-moderation-soften.ts 的新增 commit) —— 无法做基线对比')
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
  check(`AC13 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('AC13 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('AC14 视频链路文件一字未动 (video-generation / video adapters)',
    filesBetween('backend/src/services/adapters/').filter(f => f.includes('video')).length === 0
    && filesBetween('backend/src/services/video-generation.ts').length === 0)
  check('AC14 DB schema 一字未动',
    filesBetween('backend/src/db/schema.ts').length === 0)
  check('AC14 19 个画风预设一字未动 (utils/visual-style-prompt.ts)',
    filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0)
  check('AC14 视频提示词链路零影响 (assembleVideoPrompt 等)',
    filesBetween('backend/src/utils/').filter(f => f.includes('video')).length === 0)

  // ── F 口径留痕 (AC15) ─────────────────────────────────────────────────────
  group('F 口径留痕')
  const specPath = 'docs/image-prompt-moderation.md'
  check('AC15 项目 spec 已写 (docs/image-prompt-moderation.md)', existsSync(resolve(ROOT, specPath)))
  if (existsSync(resolve(ROOT, specPath))) {
    const spec = read(specPath)
    check('AC15 spec 写明审核拒绝的判定口径', spec.includes('isModerationRejection') || spec.includes('判定口径'))
    check('AC15 spec 写明软化重试上限 = 1', spec.includes('重试上限') && spec.includes('1'))
    check('AC15 spec 写明替换表在哪 + 怎么加词', spec.includes('image-moderation-soften.ts') && spec.includes('加词'))
    check('AC15 spec 写明 moderation_blocked 落在哪一列', spec.includes('moderation_blocked') && spec.includes('image_generations'))
  }
  const kbPath = resolve(process.env.HOME, 'Obsidian/claude-memory/projects/huobao-drama-visual-style-pipeline.md')
  check('AC15 知识库 huobao-drama-visual-style-pipeline.md 已同步',
    existsSync(kbPath) && readFileSync(kbPath, 'utf8').includes('moderation_blocked'))

  // ── G 断言台自检 (本脚本自身零副作用) ─────────────────────────────────────
  group('G 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── G 断言台自检')[0]
  check('本脚本零 HTTP (无 fetch/axios/ofetch)', !/\bfetch\(|axios|ofetch/.test(selfBody))
  check('本脚本零扣费 (无生图/生视频/配音调用)',
    !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfBody))
  check('本脚本零 DB (不 import db / schema)',
    !/from '.*db\/(index|schema)/.test(selfBody))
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
