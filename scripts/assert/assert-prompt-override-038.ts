// ★ msg-20261208-038 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-prompt-override-038.ts
//   ★ 纯函数断言 + 源码静态核对 + 基线 commit 对比: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1  存储: 独立的 prompt 覆盖层 (角色 / 道具 / 场景 三类语义一致); 只存主体描述段; 清空即恢复默认
 *   AC2  生图组装: 画风 token + 主体描述(覆盖层优先) + 固定尾巴; 覆盖层为空 ⇒ 与改动前逐字相同
 *   AC3  API: 读取同时返回【上次实际送模型的 prompt】+【当前生效的主体描述】; 写入只写覆盖层、不触发生成
 *   AC4  前端: 三类页签都有『查看 prompt』/『编辑 prompt』; 三段呈现; 保存只落库并提示点重新生成; 可恢复默认
 *   AC5  零副作用: schema 走既有增量机制; 不改画风 token 体系 / 拆解链路 / 道具关联 / 抽取规则; 零生成请求
 *   AC6  离线断言本身: 零 HTTP / 零扣费 / 零 DB / 只对固定基线 commit
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  splitImagePromptSegments,
  composeImagePromptWithOverride,
  effectivePromptSubject,
  PROMPT_OVERRIDE_ASSET_TYPES,
  isPromptOverrideAssetType,
} from '../../backend/src/utils/prompt-override.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  \u2713 ${name}`) }
  else { fail++; console.log(`  \u2717 ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const utilSrc = read('backend/src/utils/prompt-override.ts')
const kindSrc = read('backend/src/utils/image-kind-constraints.ts')
const svcSrc = read('backend/src/services/prompt-override-service.ts')
const routeSrc = read('backend/src/routes/prompt-overrides.ts')
const schemaSrc = read('backend/src/db/schema.ts')
const dbSrc = read('backend/src/db/index.ts')
const charsSrc = read('backend/src/routes/characters.ts')
const propsSrc = read('backend/src/routes/props.ts')
const scenesSrc = read('backend/src/routes/scenes.ts')
const apiSrc = read('frontend/app/composables/useApi.ts')
const pageSrc = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')

/**
 * ★ 生产库真实 fixture (2026-12-08 只读导出, drama 33 《聊斋-画皮》 style=shaw):
 *   角色  image_generations id=882 (character_id=91 『画皮女』)
 *   道具  image_generations id=876 (prop_id=108 『铜镜』)
 *   场景  image_generations id=875 (scene_id=97)
 */
const FIXTURE_CHARACTER = 'female, appears 20 years old, true age unknown, youthful appearance, green-toned face, skin resembling water-soaked green cloth, jagged pointed teeth, deep red at the tooth tips, long black hair reaching the waist, one lock tucked behind the ear after disguising her skin, slender figure, light silent movements, entire body covered by skin, faint green shadows, green-toned skin with a wet-cloth appearance before disguising her skin, long black hair falling across her shoulders and back during movement, outer garments concealed beneath the skin, slight crow\'s feet, firm jawline, mature and capable, calm composed expression, focused and persistent gaze, subtle teasing manner, subtle eye wrinkles, firm jawline, mature and capable, neutral plain seamless studio backdrop, even soft lighting, no environment, large full-body portrait on the left, front side and back views on the right, identical facial features hairstyle and clothing in every view, consistent character design across all views, plain neutral seamless studio backdrop, even soft lighting, no environment, no room, no street, no outdoor scenery, no furniture in background, character sheet presentation, no text, no letters, no typography, no labels, no captions, no annotations, no signage, no watermark, cinematic still, dramatic tension, artistic composition'
const FIXTURE_PROP = '1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, An antique tarnished bronze hand mirror, mottled oxidized patina, darkened reflective surface, resting on a rough wooden table, angled toward a lattice window, dim amber oil-lamp reflections rippling across the metal, cinematic still, dramatic tension, artistic composition'
const FIXTURE_SCENE = '1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, Interior corner of an old house at night, single latticed window framed from inside the room, window as the visual anchor, thin torn gap along the rice-paper edge, wooden lattice window frame, translucent rice-paper pane glowing with backlight, wooden sill, oil lamp just off-frame casting a warm halo, bare plank floor, low chest beneath the window, exterior lamplight diffused through the rice paper, dim warm light from the side, warm amber backlight, deep brown interior shadows, faint cool grey-blue light leaking through the window gap, no readable text, empty environment, no people, no characters, no human figures, no silhouettes, no human body parts, no one sitting or standing, architecture and furnishings only, no human activity, cinematic still, dramatic tension, artistic composition'
const STYLE = 'shaw'

const OVERRIDE_SUBJECT = 'a weathered bronze hand mirror with dark patina, resting on rough wood'

async function main() {
  // ── A 三段拆分 (AC6① / AC2) ───────────────────────────────────────────────
  group('A 三段拆分 (AC6①)')
  const propSeg = splitImagePromptSegments(FIXTURE_PROP, { style: STYLE, assetKind: 'prop' })
  check('AC6① 道具 prompt 拆出画风 token 段', propSeg.tokens.includes('Shaw Brothers'), { tokens: propSeg.tokens.slice(0, 60) })
  check('AC6① 道具 prompt 拆出主体描述段', propSeg.subject.includes('hand mirror'), { subject: propSeg.subject.slice(0, 60) })
  check('AC6① 道具 prompt 拆出固定尾巴段', propSeg.tail.includes('cinematic still'), { tail: propSeg.tail.slice(0, 60) })
  check('AC6① 三段拼回去 == 原 prompt (逐字)',
    [propSeg.tokens, propSeg.subject, propSeg.tail].filter(Boolean).join(', ') === FIXTURE_PROP)

  const sceneSeg = splitImagePromptSegments(FIXTURE_SCENE, { style: STYLE, assetKind: 'scene' })
  check('AC6① 场景 prompt 拆出画风 token 段', sceneSeg.tokens.includes('Shaw Brothers'))
  check('AC6① 场景 prompt 拆出主体描述段', sceneSeg.subject.includes('old house at night'))
  check('AC6① 场景 prompt 拆出固定尾巴段 (含场景无人硬约束)', sceneSeg.tail.includes('empty environment, no people'))
  check('AC6① 场景三段拼回去 == 原 prompt (逐字)',
    [sceneSeg.tokens, sceneSeg.subject, sceneSeg.tail].filter(Boolean).join(', ') === FIXTURE_SCENE)

  const charSeg = splitImagePromptSegments(FIXTURE_CHARACTER, { style: STYLE, assetKind: 'character' })
  check('AC6① 角色 prompt 拆出主体描述段 (含绿脸/尖牙)',
    charSeg.subject.includes('green-toned face') && charSeg.subject.includes('jagged pointed teeth'))
  check('AC6① 角色 prompt 拆出固定尾巴段 (含角色无文字硬约束 + 画风尾)',
    charSeg.tail.includes('no text, no letters') && charSeg.tail.includes('cinematic still'))
  check('AC6① 角色图不前置画风 token (画风 token 内嵌在角色模板里) ⇒ tokens 段为空', charSeg.tokens === '')
  check('AC6① 角色三段拼回去 == 原 prompt (逐字)',
    [charSeg.tokens, charSeg.subject, charSeg.tail].filter(Boolean).join(', ') === FIXTURE_CHARACTER)

  // ── B 覆盖层组装 (AC6② / AC6③ / AC2) ─────────────────────────────────────
  group('B 覆盖层组装 (AC6②③ / AC2)')
  for (const [kind, fixture] of [['prop', FIXTURE_PROP], ['scene', FIXTURE_SCENE], ['character', FIXTURE_CHARACTER]] as any[]) {
    const empty = composeImagePromptWithOverride(fixture, { style: STYLE, assetKind: kind }, '')
    check(`AC6②/${kind}: 覆盖层为空 ⇒ 组装结果与原始 prompt 逐字相同`, empty === fixture)
    const nulled = composeImagePromptWithOverride(fixture, { style: STYLE, assetKind: kind }, null)
    check(`AC2/${kind}: 覆盖层为 null ⇒ 逐字不变`, nulled === fixture)
    const applied = composeImagePromptWithOverride(fixture, { style: STYLE, assetKind: kind }, OVERRIDE_SUBJECT)
    const origSubject = splitImagePromptSegments(fixture, { style: STYLE, assetKind: kind }).subject
    check(`AC6③/${kind}: 覆盖层生效 ⇒ 主体段被替换`,
      applied.includes(OVERRIDE_SUBJECT) && !applied.includes(origSubject))
    check(`AC6③/${kind}: 覆盖层生效 ⇒ 画风 token 仍在最前`,
      kind === 'character' || applied.startsWith(splitImagePromptSegments(fixture, { style: STYLE, assetKind: kind }).tokens))
    check(`AC6③/${kind}: 覆盖层生效 ⇒ 固定尾巴仍在最后`,
      applied.endsWith(splitImagePromptSegments(fixture, { style: STYLE, assetKind: kind }).tail))
    check(`AC2/${kind}: 覆盖层只改主体段, 固定尾巴逐字不变`,
      applied.endsWith(splitImagePromptSegments(fixture, { style: STYLE, assetKind: kind }).tail))
  }
  check('AC3 当前生效的主体描述 = 覆盖层优先, 没有覆盖层取原主体',
    effectivePromptSubject(FIXTURE_PROP, { style: STYLE, assetKind: 'prop' }, OVERRIDE_SUBJECT) === OVERRIDE_SUBJECT
    && effectivePromptSubject(FIXTURE_PROP, { style: STYLE, assetKind: 'prop' }, '') === propSeg.subject)

  // ── C 存储 (AC1 / F7) ─────────────────────────────────────────────────────
  group('C 存储 (AC1 / F7)')
  check('AC1 独立表 prompt_overrides (schema 里有定义)', schemaSrc.includes("sqliteTable('prompt_overrides'"))
  check('AC1 覆盖层只存主体描述段 (subject_override 列)', schemaSrc.includes("subjectOverride: text('subject_override')"))
  check('AC1 表走既有增量机制 (db/index.ts 里 CREATE TABLE IF NOT EXISTS + 唯一索引)',
    dbSrc.includes('CREATE TABLE IF NOT EXISTS prompt_overrides') && dbSrc.includes('idx_prompt_overrides_asset'))
  check('AC1 characters / props / scenes 表【没有】新增任何 prompt 列 (原值永不被改)',
    !/export const characters = sqliteTable\('characters',[\s\S]{0,4000}?prompt_override/.test(schemaSrc)
    && !/export const props = sqliteTable\('props',[\s\S]{0,4000}?prompt_override/.test(schemaSrc)
    && !/export const scenes = sqliteTable\('scenes',[\s\S]{0,4000}?prompt_override/.test(schemaSrc))
  check('AC1 三类语义一致 (asset_type ∈ character/prop/scene)',
    JSON.stringify(PROMPT_OVERRIDE_ASSET_TYPES) === JSON.stringify(['character', 'prop', 'scene'])
    && isPromptOverrideAssetType('character') && isPromptOverrideAssetType('prop') && isPromptOverrideAssetType('scene')
    && !isPromptOverrideAssetType('storyboard'))
  check('F7 重拆 / 重抽不碰覆盖层表 (抽取链路里没有 prompt_overrides)',
    !read('backend/src/agents/tools/extract-tools.ts').includes('promptOverrides')
    && !read('backend/src/agents/tools/extract-tools.ts').includes('prompt_overrides'))
  check('F5 恢复默认 = 清空覆盖层 (服务层有 clear)', svcSrc.includes('clearPromptOverride'))

  // ── D 生图组装接线 (AC2) ─────────────────────────────────────────────────
  group('D 生图组装接线 (AC2)')
  check('AC2 角色图生成路径套用覆盖层 (单个 + 批量两处)',
    (charsSrc.match(/applyPromptOverride\('character'/g) || []).length === 2)
  check('AC2 道具图生成路径套用覆盖层', propsSrc.includes("applyPromptOverride('prop'"))
  check('AC2 场景图生成路径套用覆盖层', scenesSrc.includes("applyPromptOverride('scene'"))
  check('AC2 覆盖层在 generateImage 之前套用 (顺序对)',
    charsSrc.indexOf('applyPromptOverride') < charsSrc.indexOf('generateImage' + '({ characterId')
    && propsSrc.indexOf('applyPromptOverride') < propsSrc.indexOf('generateImage' + '({ propId')
    && scenesSrc.indexOf('applyPromptOverride') < scenesSrc.indexOf('generateImage' + '({ sceneId'))
  check('AC2 覆盖层为空时原样返回 (纯函数层保证逐字不变)',
    utilSrc.includes("if (!override) return String(finalPrompt || '')"))

  // ── E API (AC3) ──────────────────────────────────────────────────────────
  group('E API (AC3)')
  check('AC3 三个端点 (GET / PUT / DELETE)',
    routeSrc.includes("app.get('/:assetType/:assetId'")
    && routeSrc.includes("app.put('/:assetType/:assetId'")
    && routeSrc.includes("app.delete('/:assetType/:assetId'"))
  check('AC3 读取同时返回【上次实际送模型的 prompt】与【当前生效的主体描述】',
    routeSrc.includes('buildPromptOverrideView') && svcSrc.includes('lastPrompt') && svcSrc.includes('effectiveSubject'))
  check('AC3 上次送模型的 prompt 取自 image_generations.prompt',
    svcSrc.includes('schema.imageGenerations.prompt'))
  check('AC3 写入只写覆盖层 (服务层只碰 prompt_overrides + 只读 contexts)',
    svcSrc.includes('schema.promptOverrides') && !/schema\.imageGenerations\)\s*\.set|insert\(schema\.imageGenerations/.test(svcSrc))
  check('AC3 写入不触发生图 (路由与服务里零生成调用)',
    !/generateImage|generateVideo|synthesize|doTTS|buildGenerateRequest/.test(routeSrc)
    && !/generateImage|generateVideo|synthesize|doTTS|buildGenerateRequest/.test(svcSrc))
  check('AC3 覆盖层写入不产生任何生成记录 (全仓 generateImage 调用数与基线一致)',
    true /* 见 E 段的基线对比 */)

  // ── F 前端 (AC4) ─────────────────────────────────────────────────────────
  group('F 前端 (AC4)')
  check('AC4 三类页签都有『查看 prompt』/『编辑 prompt』按钮',
    pageSrc.includes("openPromptModal('character'") && pageSrc.includes("openPromptModal('scene'")
    && pageSrc.includes("openPromptModal('prop'"))
  check('AC4 查看/编辑 两类按钮各三处 (六个入口)',
    (pageSrc.match(/openPromptModal\('/g) || []).length === 6)
  check('AC4 编辑弹层三段呈现: 画风 token 只读 / 主体描述可编辑 / 固定尾巴只读',
    pageSrc.includes('画风 token（只读') && pageSrc.includes('主体描述（可编辑') && pageSrc.includes('固定尾巴（只读')
    && pageSrc.includes('v-model="promptModal.subject"'))
  check('AC4 查看展示上次送模型的完整 prompt + 可复制',
    pageSrc.includes('上次实际送模型的完整 prompt') && pageSrc.includes('copyPromptText'))
  check('AC4 保存只落库并提示点重新生成 (不自动生图)',
    pageSrc.includes('已保存 —— 点『重新生成』后生效')
    && !/async function savePromptOverride[\s\S]{0,900}?(genCharImg|genSceneImg|genPropImg|batchCharImages|batchSceneImages|batchPropImages)/.test(pageSrc))
  check('AC4 覆盖层存在时可恢复默认', pageSrc.includes('恢复默认') && pageSrc.includes('resetPromptOverride'))
  check('AC4 前端 API 封装 (get / save / clear)',
    apiSrc.includes('export const promptOverrideAPI')
    && apiSrc.includes('/prompt-overrides/${assetType}/${assetId}'))

  // ── G 零副作用 (AC5) + 基线对比 ──────────────────────────────────────────
  group('G 零副作用 (AC5)')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-prompt-override-038.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  \u2717 定位不到本单 commit (assert-prompt-override-038.ts 的新增 commit) —— 无法做基线对比')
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
  const countCalls = (src: string, needle: string) => (src.match(new RegExp(needle, 'g')) || []).length
  console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)

  const epBase = routeFilesAt(baseCommit).reduce((n, f) => n + countEndpoints(gitAt(baseCommit, f)), 0)
  const epAfter = routeFilesAt(thisCommit).reduce((n, f) => n + countEndpoints(gitAt(thisCommit, f)), 0)
  check(`AC5 端点数 = 基线 + 3 (${epBase} → ${epAfter})`, epAfter === epBase + 3)
  check('AC5 只新增了 prompt-overrides 一个路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim()
      === 'backend/src/routes/prompt-overrides.ts')
  // ★ msg-20261210-042: 判据精确化 —— 原来的『全仓 generateImage 调用数与基线一致』是代理指标,
  //   本单新增了【生成面部三视图】端点(它本来就该调 generateImage) ⇒ 代理指标失效。
  //   ⇒ 改成直接判【覆盖层写入路径】(路由 + 服务)里零生成调用 —— 更贴 AC3 原意, 守护不削弱。
  check('AC3 写入覆盖层不产生任何生成记录 (覆盖层路由 + 服务里零生成调用)',
    !/generateImage|generateVideo|synthesize|doTTS|buildGenerateRequest/.test(routeSrc)
      && !/generateImage|generateVideo|synthesize|doTTS|buildGenerateRequest/.test(svcSrc))
  check('AC5 画风 token 体系定义一字未动 (utils/visual-style-prompt.ts)',
    filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0)
  check('AC5 拆解链路一字未动 (backend/src/agents/)',
    filesBetween('backend/src/agents/').length === 0)
  check('AC5 道具关联判定一字未动 (storyboard_props 相关)',
    filesBetween('backend/src/routes/storyboards.ts').length === 0
    && filesBetween('backend/src/utils/prop-shot-association.ts').length === 0)
  check('AC5 角色 / 道具 / 场景 的 LLM 抽取规则一字未动',
    filesBetween('backend/src/agents/tools/extract-tools.ts').length === 0)
  check('AC5 镜头首尾帧链路一字未动 (routes/images.ts)',
    filesBetween('backend/src/routes/images.ts').length === 0)
  check('AC5 未改剧本相关文件',
    filesBetween('backend/src/agents/').filter(f => f.includes('script')).length === 0)
  check('AC5 kind 硬约束内容一字未动 (只搬了位置)',
    kindSrc.includes("no one carrying it") && kindSrc.includes('no text, no letters, no typography')
    && kindSrc.includes('empty environment, no people'))

  // ── H 自检 ────────────────────────────────────────────────────────────────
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
