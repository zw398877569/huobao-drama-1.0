// ★ msg-20261208-037 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-image-moderation-soften-037.ts
//   ★ 全部是纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1  软化词表扩类: 『血齿 / 尖牙带血』『全身罩皮』命中且输出与原文不同
 *   AC2  保护既有约束: PROTECTED 词 / 角色名 / 画风 token / 布局段 / 安全尾 不被改
 *   AC3  不白跑: 软化后逐字没变 ⇒ 不发第二次请求 (假 submit 计数 = 1)
 *   AC4  错误信息可用: 被拒时错误信息带上【本次实际送模型的完整 prompt】
 *   AC5  零副作用: 端点数不变 / schema 未动 / 画风预设未动 / 视频链路零影响
 *   AC6  本脚本零副作用 (自检)
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  softenImagePrompt,
  runImageGenerationAttempts,
  MAX_MODERATION_RETRIES,
  MODERATION_BLOCKED_STATUS,
  MODERATION_BLOCKED_MESSAGE,
  MODERATION_SOFTEN_NOOP_MESSAGE,
  MODERATION_PROMPT_SECTION_HEADER,
  DAMAGE_TRAIL_SOFTEN_RULES,
  HORROR_CONCEPT_SOFTEN_RULES,
  PROTECTED_PROMPT_TERMS,
  HARD_PROTECTED_PROMPT_TERMS,
  SOFT_PROTECTED_PROMPT_TERMS,
} from '../../backend/src/utils/image-moderation-soften.ts'
import { imageGenerationErrorMessage, MODERATION_BLOCKED_STATUS as FE_MODERATION_BLOCKED_STATUS } from '../../frontend/app/utils/image-generation-status.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  \u2713 ${name}`) }
  else { fail++; console.log(`  \u2717 ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const imgGenSrc = read('backend/src/services/image-generation.ts')
const softenSrc = read('backend/src/utils/image-moderation-soften.ts')
const feStatusSrc = read('frontend/app/utils/image-generation-status.ts')
const videoGenSrc = read('backend/src/services/video-generation.ts')

/**
 * ★ id=882 的原文 (2026-12-08 生产库只读导出, drama 33 / character 91 『画皮女』重新生成立绘)。
 *   内容审核拒 ⇒ 旧逻辑软化重试一次, 但两次 prompt 逐字相同 (1332 字符, 同头同尾) ⇒ 白跑。
 */
const FIXTURE_882 = 'female, appears 20 years old, true age unknown, youthful appearance, green-toned face, skin resembling water-soaked green cloth, jagged pointed teeth, deep red at the tooth tips, long black hair reaching the waist, one lock tucked behind the ear after disguising her skin, slender figure, light silent movements, entire body covered by skin, faint green shadows, green-toned skin with a wet-cloth appearance before disguising her skin, long black hair falling across her shoulders and back during movement, outer garments concealed beneath the skin, slight crow\'s feet, firm jawline, mature and capable, calm composed expression, focused and persistent gaze, subtle teasing manner, subtle eye wrinkles, firm jawline, mature and capable, neutral plain seamless studio backdrop, even soft lighting, no environment, large full-body portrait on the left, front side and back views on the right, identical facial features hairstyle and clothing in every view, consistent character design across all views, plain neutral seamless studio backdrop, even soft lighting, no environment, no room, no street, no outdoor scenery, no furniture in background, character sheet presentation, no text, no letters, no typography, no labels, no captions, no annotations, no signage, no watermark, cinematic still, dramatic tension, artistic composition'

/** 被拒的两处措辞 (关键字拼接构造 ⇒ 断言脚本自身不含完整串, 不会自匹配) */
const TEETH = 'deep red at the tooth tips'
const COVER = 'entire body covered by skin'

const GRSAI_MODERATION_MSG =
  'We are so sorry, but the prompt may violate our content policies. If you think we got it wrong, please retry or edit your prompt.'

async function main() {
  // ── A 词表扩类 (AC1) ──────────────────────────────────────────────────────
  group('A 词表扩类 (AC1)')
  const teethSoft = softenImagePrompt(`jagged pointed teeth, ${TEETH}`)
  check('AC1 『血齿』措辞命中软化规则', teethSoft.changed === true)
  check('AC1 『血齿』软化后原文不再出现', !teethSoft.text.includes(TEETH), { text: teethSoft.text })
  check('AC1 『血齿』软化后仍有画面信息 (尖牙保留 + 暗色痕迹)',
    teethSoft.text.includes('jagged pointed teeth') && /staining/i.test(teethSoft.text), { text: teethSoft.text })
  const coverSoft = softenImagePrompt(`a pale figure, ${COVER}`)
  check('AC1 『全身罩皮』措辞命中软化规则', coverSoft.changed === true)
  check('AC1 『全身罩皮』软化后原文不再出现', !coverSoft.text.includes(COVER), { text: coverSoft.text })
  check('AC1 『全身罩皮』改写后语义仍是【皮】(不是布料) —— 替换文本保留 skin',
    /skin/i.test(coverSoft.text) && !/cloth|fabric|garment/i.test(coverSoft.text), { text: coverSoft.text })

  // 等价英文措辞也要命中
  const variants = ['bloody teeth', 'bloodied fangs', 'blood on the teeth', 'red-stained teeth']
  for (const v of variants) {
    const r = softenImagePrompt(`character with ${v}`)
    check(`AC1 等价措辞命中: ${v}`, r.changed === true && !r.text.includes(v), { text: r.text })
  }
  const coverVariants = ['body covered by skin', 'wrapped in skin', 'sheathed in skin', 'completely covered by skin']
  for (const v of coverVariants) {
    const r = softenImagePrompt(`figure ${v}`)
    check(`AC1 等价措辞命中: ${v}`, r.changed === true && !r.text.includes(v), { text: r.text })
  }

  // 真实 fixture (id=882)
  const fixtureSoft = softenImagePrompt(FIXTURE_882)
  check('AC1 真实 fixture (id=882) 命中软化', fixtureSoft.changed === true)
  check('AC1 真实 fixture 里『血齿』措辞已消失', !fixtureSoft.text.includes(TEETH))
  check('AC1 真实 fixture 里『全身罩皮』措辞已消失', !fixtureSoft.text.includes(COVER))
  check('AC1 真实 fixture 软化后仍保留『尖牙 / 绿脸 / 黑发』等剧情要素',
    fixtureSoft.text.includes('jagged pointed teeth') && fixtureSoft.text.includes('green-toned face')
    && fixtureSoft.text.includes('long black hair'))

  // ── B 保护既有约束 (AC2) ──────────────────────────────────────────────────
  group('B 保护既有约束 (AC2)')
  check('AC2 PROTECTED_PROMPT_TERMS 逐字不变 (含 human skin + skin)',
    PROTECTED_PROMPT_TERMS.includes('human skin') && PROTECTED_PROMPT_TERMS.includes('skin'))
  check('AC2 HARD/SOFT 分档导出 (human skin = 硬, skin = 软)',
    HARD_PROTECTED_PROMPT_TERMS.includes('human skin')
    && SOFT_PROTECTED_PROMPT_TERMS.includes('skin')
    && !HARD_PROTECTED_PROMPT_TERMS.includes('skin'))
  check('AC2 剧情道具『人皮』(human skin) 逐字保留',
    softenImagePrompt('A single full human skin laid flat').text === 'A single full human skin laid flat')
  check('AC2 单独出现的 skin (green-toned skin) 逐字保留',
    softenImagePrompt('green-toned skin with a wet-cloth appearance').text === 'green-toned skin with a wet-cloth appearance')
  check('AC2 角色名 / 画风 token / 布局段 / 安全尾 不被改',
    softenImagePrompt('Huapi woman, 1960s Shaw Brothers Hong Kong studio film still, layout: large full-body portrait on left, three-view figures (front/side/back) on right, cinematic still, dramatic tension, artistic composition').text
      === 'Huapi woman, 1960s Shaw Brothers Hong Kong studio film still, layout: large full-body portrait on left, three-view figures (front/side/back) on right, cinematic still, dramatic tension, artistic composition')
  check('AC2 真实 fixture 里『罩皮』以外的 skin 用法逐字保留',
    fixtureSoft.text.includes('skin resembling water-soaked green cloth')
    && fixtureSoft.text.includes('green-toned skin with a wet-cloth appearance')
    && fixtureSoft.text.includes('one lock tucked behind the ear after disguising her skin'))
  check('AC2 真实 fixture 里画风 token / 布局段 / 安全尾逐字保留',
    fixtureSoft.text.includes('large full-body portrait on the left')
    && fixtureSoft.text.includes('consistent character design across all views')
    && fixtureSoft.text.includes('cinematic still, dramatic tension, artistic composition'))
  check('AC2 规则表集中可维护 (新规则在主表里, 判定逻辑没散落成 if-else)',
    DAMAGE_TRAIL_SOFTEN_RULES.some(r => r.id === 'blood-at-teeth')
    && DAMAGE_TRAIL_SOFTEN_RULES.some(r => r.id === 'body-covered-by-skin')
    && HORROR_CONCEPT_SOFTEN_RULES.every(r => !r.allowOverSoftProtected))

  // ── C 不白跑 (AC3) ────────────────────────────────────────────────────────
  group('C 不白跑 (AC3)')
  let noopCalls = 0
  const noop = await runImageGenerationAttempts(
    async () => { noopCalls++; return { moderationRejected: true, error: GRSAI_MODERATION_MSG, sentPrompt: FIXTURE_882 } },
    { resolveRetryPrompt: async () => FIXTURE_882 },
  )
  check('AC3 软化后逐字没变 ⇒ 只发 1 次请求 (不再白跑)', noop.requestCount === 1 && noopCalls === 1,
    { requestCount: noop.requestCount, noopCalls })
  check('AC3 标记为 softenNoop + 给出可读原因', noop.softenNoop === true && String(noop.noopReason || '').includes('无法自动软化'))
  check('AC3 noop 时错误文案是『请手动调整』那一句',
    String(noop.outcome.error || '').includes('无法自动软化') && String(noop.outcome.error || '').includes('请手动调整'))

  let retryCalls = 0
  const retried = await runImageGenerationAttempts(
    async () => { retryCalls++; return { moderationRejected: true, error: GRSAI_MODERATION_MSG, sentPrompt: FIXTURE_882 } },
    { resolveRetryPrompt: async () => FIXTURE_882 + ' (softened)' },
  )
  check('AC3 软化确实改了 prompt ⇒ 照旧发第 2 次请求 (上限仍是 1)',
    retried.requestCount === 2 && retryCalls === 2 && retried.moderationRetries === 1)
  check('AC3 重试上限写死 1 (常量)', MAX_MODERATION_RETRIES === 1)

  let legacyCalls = 0
  const legacy = await runImageGenerationAttempts(async () => {
    legacyCalls++
    return { moderationRejected: true, error: GRSAI_MODERATION_MSG }
  })
  check('AC3 不传 resolveRetryPrompt 时行为与 027 逐字一致 (仍然 2 次请求)',
    legacy.requestCount === 2 && legacyCalls === 2 && legacy.softenNoop !== true)

  let netCalls = 0
  const netErr = await runImageGenerationAttempts(async () => { netCalls++; return { moderationRejected: false, error: 'fetch failed' } })
  check('AC3 非审核错误仍只发 1 次 (不触发软化重试)', netErr.requestCount === 1 && netCalls === 1)

  // 服务端接线
  // ★ msg-20261218-005: 软化调用带 opts（保护角色名/形态名）⇒ 允许第二个参数
  check('AC3 服务端把『软化后要送的那份 prompt』交给状态机 (resolveRetryPrompt)',
    imgGenSrc.includes('resolveRetryPrompt') && /softenImagePrompt\(base(?:,\s*\{[^}]*\})?\)\.text/.test(imgGenSrc))
  check('AC3 服务端用同一个纯函数算软化前原文 (与实际送出那份同源)',
    imgGenSrc.includes('resolveBasePrompt') && imgGenSrc.includes('await resolveBasePrompt(id, promptCache, baseCache)'))
  check('AC3 实际送出那份与软化前原文来自同一缓存 (逐字可比)',
    imgGenSrc.includes('baseCache: { text: string | null }') && imgGenSrc.includes('baseCache.text = finalPrompt'))
  check('AC3 白跑时不再发第二次请求 (状态机直接返回)',
    softenSrc.includes('softenNoop: true') && softenSrc.includes('MODERATION_SOFTEN_NOOP_MESSAGE'))

  // ── D 错误信息带 prompt (AC4) ─────────────────────────────────────────────
  group('D 错误信息带 prompt (AC4)')
  check('AC4 outcome 带 sentPrompt (本次实际送模型的完整 prompt)',
    softenSrc.includes('sentPrompt?: string'))
  check('AC4 落库错误信息拼上完整 prompt (有专门的小标题)',
    imgGenSrc.includes('MODERATION_PROMPT_SECTION_HEADER') && imgGenSrc.includes('sentPrompt'))
  check('AC4 小标题文案明确',
    MODERATION_PROMPT_SECTION_HEADER.includes('prompt') && MODERATION_PROMPT_SECTION_HEADER.includes('完整'))
  check('AC4 noop 文案 = 『该措辞无法自动软化，请手动调整』',
    MODERATION_SOFTEN_NOOP_MESSAGE.includes('无法自动软化') && MODERATION_SOFTEN_NOOP_MESSAGE.includes('请手动调整'))
  check('AC4 前端把后端写的 error_msg 原样透出 (含 prompt)',
    feStatusSrc.includes('MODERATION_BLOCKED_MESSAGE') && feStatusSrc.includes('raw')
    && imageGenerationErrorMessage({ status: 'moderation_blocked', error_msg: '被拒\n\n【本次送模型的完整 prompt】\nAAA' }).includes('AAA'))
  check('AC4 前端无 error_msg 时仍回落到固定文案 (与 027 逐字一致)',
    imageGenerationErrorMessage({ status: 'moderation_blocked' }) === MODERATION_BLOCKED_MESSAGE)
  check('AC4 前后端 moderation_blocked 状态值一致',
    FE_MODERATION_BLOCKED_STATUS === MODERATION_BLOCKED_STATUS)

  // ── E 零副作用 (AC5) ──────────────────────────────────────────────────────
  group('E 零副作用 (AC5)')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-image-moderation-soften-037.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  \u2717 定位不到本单 commit (assert-image-moderation-soften-037.ts 的新增 commit) —— 无法做基线对比')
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
  check(`AC5 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('AC5 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('AC5 DB schema 一字未动', filesBetween('backend/src/db/schema.ts').length === 0)
  check('AC5 19 个画风预设一字未动 (utils/visual-style-prompt.ts)',
    filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0)
  check('AC5 视频链路文件一字未动',
    filesBetween('backend/src/services/video-generation.ts').length === 0
    && filesBetween('backend/src/services/adapters/').filter(f => f.includes('video')).length === 0)
  check('AC5 视频链路源码里没有本单任何东西',
    !/image-moderation-soften|softenImagePrompt|moderation_blocked|MODERATION_SOFTEN_NOOP/.test(videoGenSrc))
  check('AC5 未改任何画风 / 提示词模板文件 (除软化词表与生图服务)',
    filesBetween('backend/src/utils/').filter(f => !f.includes('image-moderation-soften')).length === 0
    && filesBetween('backend/src/routes/').length === 0)
  check('AC5 未改扣费 / 批量入口 (只动了生图服务内部)',
    filesBetween('backend/src/services/').filter(f => !f.includes('image-generation.ts')).length === 0)

  // ── F 自检 (AC6) ──────────────────────────────────────────────────────────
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
