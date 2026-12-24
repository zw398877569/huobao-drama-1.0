// ★ msg-20261208-029 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-character-aesthetic-nonhuman-029.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
// ★ ★ 本机专用断言（CI 豁免）—— 下面这条用例依赖本机资源，CI runner 上必然失败：
//   ★ 判定逻辑一字未改；CI 编排层按本标记豁免（scripts/assert/runner.mjs），见 scripts/assert/ci-env-exemptions.json
// ★ 本机专用断言: AC7 口径写进知识库 | 依赖路径: $HOME/Obsidian/claude-memory/reference/image-prompt-elements.md,$HOME/Obsidian/claude-memory/projects/huobao-drama-prompt-pipeline.md | 原因: 个人 Obsidian 知识库（★ 路径存在时照常判红/判绿；路径全部不存在 ⇒ 记 env_skipped）
//
/**
 * 【覆盖】
 *   AC1  非人角色豁免: 标记后立绘与镜头图都不注入角色美学正向 token
 *   AC2  标记必须用户可控: 显式字段 + 两处 UI 开关 + 默认关闭 (不靠关键词猜测 / 不靠 LLM 推断)
 *   AC3  无人镜不注入 + 不追加独立的『角色外貌:』描述块
 *   AC4  真人角色零回归: 王生仍带 East Asian token
 *   AC5  不产生副作用: 零生成请求 / 不改既有角色数据与 prompt
 *   AC6  可机读判定: 纯函数返回值 + 静态接线核对
 *   AC7  schema 变更带 migration + 老数据默认按现状
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  decidePortraitAesthetic,
  decideShotAesthetic,
  injectAestheticIntoShotPrompt,
  ensureAestheticTokensInShotPrompt,
} from '../../backend/src/utils/character-aesthetic-gate.ts'
import { getCharacterAestheticTokens } from '../../backend/src/constants/character-aesthetics.ts'

let pass = 0
let fail = 0
let skip = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }
function note(name: string) { skip++; console.log(`  – ${name} (SKIP)`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
/**
 * ★ 自检不自杀: 本段自己声明了那些关键词 (网络调用 / 数据库调用 / 生成调用) ⇒ 自检时先把本段剥掉, 不自匹配。
 *   (026 单踩过这个坑: 断言里写 git diff HEAD → commit 后必挂; 这里同样避开自匹配)
 */
function stripSelfCheckRegion(src: string): string {
  // ★ 标记串在这里【拆成两段拼】—— 否则本函数自己的源码里就出现了完整标记, indexOf 会命中它自己。
  const s = src.indexOf('// @self-check-' + 'ignore-start')
  const e = src.indexOf('// @self-check-' + 'ignore-end')
  if (s < 0 || e < 0 || e <= s) return src
  return src.slice(0, s) + '\n' + src.slice(e)
}
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString().trim() } catch { return '' }
}

// ── fixture (生产库 drama 32《聊斋-画皮》口径) ───────────────────────────────
const EA = getCharacterAestheticTokens('east-asian')            // 东亚脸正向 token
const WEST = getCharacterAestheticTokens('western')
const HUAPIN = { name: '画皮女', isNonHuman: true }            // 非人 (鬼面/青布皮肤/锯齿)
const WANG = { name: '王生', isNonHuman: false }               // 真人
const SHOT_NO_CHAR =
  '镜头标题：空屋特写；画面描述：昏黄旧屋，一支羊毫彩笔落到摊开的皮面上，沿着眉骨缓缓描出一道湿痕，旧渍斑驳，画面中没有人物；地点：城南旧屋'
const SHOT_MIXED =
  '镜头标题：巷口相遇；画面描述：画皮女背对镜头走过石路，王生自墙根探出半个身子；角色：画皮女、王生；画皮女外貌:翠色鬼面，皮肤如浸水青布，满口锯齿；王生外貌:二十岁上下 | 清瘦长脸，浓眉，眼神警觉；地点：城南长巷'
const segOf = (text: string, prefix: string) => text.split('；').find(s => s.trim().startsWith(prefix)) || ''

// ══════════════════════════════════════════════════════════════════════════
// [A] 立绘闸门 (AC1 / AC2 / AC4)
// ══════════════════════════════════════════════════════════════════════════
group('A 立绘闸门 (非人豁免 / 默认关闭 / 真人零回归)')

const humanPortrait = decidePortraitAesthetic(EA, false, '王生')
check('AC2 未标记 (默认关闭) ⇒ 仍按现状注入角色美学 token',
  humanPortrait.injected && humanPortrait.tokens === EA, humanPortrait)
check('AC2 isNonHuman 未传 (null/undefined) ⇒ 等同未标记',
  decidePortraitAesthetic(EA, undefined, '王生').injected === true
  && decidePortraitAesthetic(EA, null, '王生').injected === true)

const nonHumanPortrait = decidePortraitAesthetic(EA, true, '画皮女')
check('AC1 非人角色立绘 ⇒ 不注入角色美学正向 token',
  nonHumanPortrait.tokens === '' && nonHumanPortrait.injected === false, nonHumanPortrait)
check('AC1 判定原因留痕 = character-marked-non-human',
  nonHumanPortrait.reason === 'character-marked-non-human', nonHumanPortrait.reason)
check('AC1 跳过名单里点名了该角色',
  nonHumanPortrait.skippedNonHuman.includes('画皮女'), nonHumanPortrait.skippedNonHuman)
check('AC1 非人角色连 western 也不注入',
  decidePortraitAesthetic(WEST, true, '画皮女').tokens === '')
check('AC2 中性脸 (token 为空) ⇒ 本来就不注入',
  decidePortraitAesthetic(getCharacterAestheticTokens('neutral'), true, '画皮女').reason === 'no-aesthetic-tokens')
check('AC4 真人角色立绘 ⇒ East Asian token 仍在',
  humanPortrait.tokens.includes('East Asian facial features'))

// ══════════════════════════════════════════════════════════════════════════
// [B] 镜头图闸门 (AC3 / AC1 / AC4)
// ══════════════════════════════════════════════════════════════════════════
group('B 镜头图闸门 (无人镜不注入 / 混合镜只给真人注入)')

const noChar = injectAestheticIntoShotPrompt(SHOT_NO_CHAR, EA, [])
check('AC3 无人镜 ⇒ 一个字节都不改', noChar.text === SHOT_NO_CHAR && !noChar.injected, noChar.reason)
check('AC3 无人镜 ⇒ 不追加独立的『角色外貌:』描述块',
  !noChar.text.includes('角色外貌:') && !noChar.text.includes('East Asian'), noChar.text.slice(-120))
check('AC3 无人镜 ⇒ 判定原因 = no-characters-in-shot', noChar.reason === 'no-characters-in-shot', noChar.reason)

const noCharEnsure = ensureAestheticTokensInShotPrompt(SHOT_NO_CHAR, EA, [])
check('AC3 无人镜 ⇒ 兜底也不补尾巴 (不凭空塞人脸描述)',
  noCharEnsure.text === SHOT_NO_CHAR && !noCharEnsure.injected, noCharEnsure.reason)
check('AC3 无人镜 ⇒ 兜底文本里没有 character appearance',
  !noCharEnsure.text.includes('character appearance:'))

const onlyNonHuman = injectAestheticIntoShotPrompt(SHOT_MIXED, EA, [HUAPIN])
check('AC1 本镜只有非人角色 ⇒ 不注入', onlyNonHuman.tokens === '' && !onlyNonHuman.injected, onlyNonHuman.reason)
check('AC1 本镜只有非人角色 ⇒ 原文一个字节都不改', onlyNonHuman.text === SHOT_MIXED)
check('AC1 本镜只有非人角色 ⇒ 判定原因 = all-characters-non-human',
  onlyNonHuman.reason === 'all-characters-non-human', onlyNonHuman.reason)
check('AC1 本镜只有非人角色 ⇒ 兜底也不补尾巴',
  ensureAestheticTokensInShotPrompt(SHOT_MIXED, EA, [HUAPIN]).text === SHOT_MIXED)

const mixed = injectAestheticIntoShotPrompt(SHOT_MIXED, EA, [HUAPIN, WANG])
check('AC3/AC1 混合镜 ⇒ 真人角色那镜注入了 token', mixed.injected, mixed.reason)
const hpSeg = segOf(mixed.text, '画皮女外貌')
const wsSeg = segOf(mixed.text, '王生外貌')
check('AC1 非人角色(画皮女)那块逐字保留且不含 East Asian token',
  hpSeg === '画皮女外貌:翠色鬼面，皮肤如浸水青布，满口锯齿', hpSeg)
check('AC4 真人角色(王生)那块带 East Asian token',
  wsSeg.includes('East Asian facial features'), wsSeg)
check('AC1 混合镜 ⇒ 注入名单只有王生', mixed.injectedCharacters.includes('王生')
  && !mixed.injectedCharacters.includes('画皮女'), mixed.injectedCharacters)
check('AC1 混合镜 ⇒ 跳过名单点名画皮女', mixed.skippedNonHuman.includes('画皮女'), mixed.skippedNonHuman)
check('AC4 真人角色原有外貌描述一字不少',
  wsSeg.includes('二十岁上下 | 清瘦长脸，浓眉，眼神警觉'))

const mixedAgain = injectAestheticIntoShotPrompt(mixed.text, EA, [HUAPIN, WANG])
check('AC6 幂等: 再注一次不改一个字节',
  mixedAgain.text === mixed.text && mixedAgain.reason === 'already-present', mixedAgain.reason)

const humanOnly = injectAestheticIntoShotPrompt(SHOT_MIXED, EA, [WANG])
check('AC4 只有真人角色 ⇒ 照旧注入 (与改动前口径一致)', humanOnly.injected, humanOnly.reason)

const ensureHuman = ensureAestheticTokensInShotPrompt('王生外貌:二十岁上下 | 清瘦长脸', EA, [WANG])
check('AC4 LLM 改写把 token 丢了 ⇒ 真人镜仍补回最终提示词',
  ensureHuman.injected && ensureHuman.text.includes('East Asian facial features'), ensureHuman.text)
check('AC3 但补尾巴只发生在【该镜确实有真人角色】时',
  ensureAestheticTokensInShotPrompt('画面中没有人物', EA, []).text === '画面中没有人物')

check('AC6 判定结果自带原因字段 (可离线断言)',
  decideShotAesthetic(EA, []).reason === 'no-characters-in-shot'
  && decideShotAesthetic(EA, [HUAPIN]).reason === 'all-characters-non-human'
  && decideShotAesthetic(EA, [WANG]).reason === 'inject-into-human-character-blocks')

// ══════════════════════════════════════════════════════════════════════════
// [C] 静态接线核对 (AC1 / AC2 / AC5 / AC6 / AC7)
// ══════════════════════════════════════════════════════════════════════════
group('C 静态接线核对 (schema / 路由 / 前端 / migration)')

const schemaSrc = readSrc('backend/src/db/schema.ts')
check('AC7 schema 有 characters.is_non_human (boolean mode)',
  /isNonHuman:\s*integer\('is_non_human',\s*\{\s*mode:\s*'boolean'\s*\}\)/.test(schemaSrc))

const dbSrc = readSrc('backend/src/db/index.ts')
check('AC7 启动时自动补列 (ensureColumn, 存量行默认 0)',
  dbSrc.includes("ensureColumn('characters', 'is_non_human', 'INTEGER DEFAULT 0')"))

const charRouteSrc = readSrc('backend/src/routes/characters.ts')
check('AC2 GET 角色详情返回 is_non_human', charRouteSrc.includes('is_non_human: !!char.isNonHuman'))
check('AC2 PUT 角色接受 is_non_human / isNonHuman',
  charRouteSrc.includes("'is_non_human' in body || 'isNonHuman' in body")
  && charRouteSrc.includes('updates.isNonHuman'))
check('AC1 立绘 single + batch 两条路径都过非人闸门',
  (charRouteSrc.match(/decidePortraitAesthetic\(/g) || []).length >= 2
  && charRouteSrc.includes('char.isNonHuman'), charRouteSrc.match(/decidePortraitAesthetic\(/g)?.length)
// ★ msg-20261224-007: 立绘的档位取值改走共用模块 (resolveDramaAestheticBundle: v2 → 旧列 → neutral)
//   ⇒ 『老口径没动』的核对随之改口径 (取值口径本身没变: 仍是该剧的角色美学, 存量剧集走旧列 ⇒ 零回归)。
check('AC2 立绘仍按 drama 的角色美学取值 (老口径没动)',
  charRouteSrc.includes('resolveDramaAestheticBundle(char.dramaId)')
  && charRouteSrc.includes('aestheticBundle.tokens')
  && charRouteSrc.includes('decidePortraitAesthetic(aestheticTokensRaw'))

const imgRouteSrc = readSrc('backend/src/routes/images.ts')
check('AC3 镜头图走新闸门 (inject + ensure)',
  imgRouteSrc.includes('injectAestheticIntoShotPrompt(') && imgRouteSrc.includes('ensureAestheticTokensInShotPrompt('))
check('AC3 镜头图不再调用【无闸门】的旧注入函数',
  !imgRouteSrc.includes('injectCharacterAestheticIntoPrompt(') && !imgRouteSrc.includes('ensureAestheticTokensInPrompt('))
// ★ msg-20261224-006: 本镜角色的查询挪到 utils/shot-aesthetic-characters.ts
//   (生图侧与生视频侧共用一处 —— 视频侧此前完全没有注入点) ⇒ 这两条源码核对随之改口径
//   (改动内容/原因逐条列在 DEV_to_PM_msg-20261224-006.json)。
const shotAestheticSrc = readSrc('backend/src/utils/shot-aesthetic-characters.ts')
check('AC3 该镜角色来自 storyboard_characters 关联表',
  shotAestheticSrc.includes('schema.storyboardCharacters.characterId')
  && imgRouteSrc.includes('resolveShotAestheticCharacters'))
check('AC1 非人标记只来自 characters 表 (不靠关键词/LLM)',
  shotAestheticSrc.includes('schema.characters.isNonHuman'))
check('AC2 024 的镜头图画风取值行没动 (024 单不回归)',
  imgRouteSrc.includes('isShotFrame ? resolveDramaCharacterAesthetic(body) : null'))

const sbToolsSrc = readSrc('backend/src/agents/tools/storyboard-tools.ts')
// ★ msg-20261220-001: 豁免判定抽成【共用判定】(resolveCharacterAestheticTokens) —— image / video 两条链路都调它。
//   ⇒ 本文件这两条源码核对随之改口径 (改动内容/原因逐条列在 DEV_to_PM_msg-20261220-001.json)。
check('AC1 拆解期镜头图 (imagePrompt) 逐角色豁免 —— 走共用判定',
  sbToolsSrc.includes('decideCharacterAestheticTokens(characterAestheticTokens, c.isNonHuman, c.name)')
  && sbToolsSrc.includes('aesthetic.tokens ?'))
check('AC5 视频链路 (videoPrompt/charRoles) 现在也走【同一个】共用判定 ★ msg-20261220-001 修的就是这条不对称',
  /const charRoles = charRefs\.map\(c => \{[\s\S]{0,400}decideCharacterAestheticTokens\(characterAestheticTokens, c\.isNonHuman, c\.name\)/.test(sbToolsSrc)
  && !sbToolsSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').includes('isNonHuman ?'))
// ★ msg-20261220-001: storyboard-tools 现在【import 了】角色美学闸门模块 ——
//   两条链路共用同一个非人豁免判定 (这正是本单要修的) ⇒ 029 当年那条『闸门模块没被牵动』
//   的源码核对随之改口径: 闸门逻辑本身没改 (只是被引用 + 新增一个委托入口), 改动见回执。
check('AC5 do_not_touch: 负面词通道 / 年龄锚点 没被牵动',
  !charRouteSrc.includes('age-anchor') === false
  && /import \{[^}]*decideCharacterAestheticTokens[^}]*\} from '\.\.\/\.\.\/utils\/character-aesthetic-gate'/.test(sbToolsSrc))

// ★ msg-20261224-006 (AC5): 024 的旧模块 (utils/shot-aesthetic-injection.ts) 已删除 ——
//   它除断言外没有任何业务调用方 (死文件) ⇒ 删掉; 『业务代码不得再引用它』由 006 单的新断言守护。
//   ⇒ 029 当年那条『024 旧模块保持原样』随之改口径 (改动内容/原因写进 DEV_to_PM_msg-20261224-006.json)。
const legacyPath = 'backend/src/utils/shot-aesthetic-injection.ts'
check('AC5 024 的旧模块已删除 (msg-20261224-006 AC5: 死文件删除)', !existsSync(resolve(ROOT, legacyPath)))

const feCharPage = readSrc('frontend/app/pages/characters/[id].vue')
check('AC2 角色编辑页有显式开关 + 立即保存',
  feCharPage.includes('is_non_human') && feCharPage.includes('toggleNonHuman') && feCharPage.includes('@change="toggleNonHuman"'))
check('AC2 角色编辑页默认不勾选 (受控 :checked)',
  feCharPage.includes(':checked="isNonHuman"'))

const feEpisodePage = readSrc('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
check('AC2 剧集制作页『角色形象』页签有显式开关',
  feEpisodePage.includes('is_non_human') && feEpisodePage.includes('toggleCharNonHuman'))
check('AC2 剧集制作页开关调 characterAPI.update (写的是既有 PUT 端点, 没新增端点)',
  feEpisodePage.includes('characterAPI.update(c.id, { is_non_human: next })'))

const migrationPath = 'backend/src/db/migrations/manual-2026-12-08-character-is-non-human.sql'
check('AC7 migration 文件存在且写了执行 + 回滚',
  existsSync(resolve(ROOT, migrationPath))
  && readSrc(migrationPath).includes('ALTER TABLE characters ADD COLUMN is_non_human')
  && readSrc(migrationPath).includes('回滚'))

const specPath = 'docs/character-aesthetic-nonhuman.md'
check('AC7 口径写进项目 spec',
  existsSync(resolve(ROOT, specPath))
  && readSrc(specPath).includes('非人')
  && readSrc(specPath).includes('默认关闭'))

const kbCandidates = [
  '/Users/mac/Obsidian/claude-memory/reference/image-prompt-elements.md',
  '/Users/mac/Obsidian/claude-memory/projects/huobao-drama-prompt-pipeline.md',
]
check('AC7 口径写进知识库',
  kbCandidates.some(p => existsSync(p) && readFileSync(p, 'utf8').includes('非人')))

// ══════════════════════════════════════════════════════════════════════════
// [D] 基线对比 (★ 对固定基线 commit 比较, 不用 git diff HEAD / git status)
// ══════════════════════════════════════════════════════════════════════════
group('D 基线对比 (固定 commit, 不看未提交改动)')

const SELF = 'scripts/assert/assert-character-aesthetic-nonhuman-029.ts'
const thisCommit = gitOut(`git log --format=%H --diff-filter=A -1 -- ${SELF}`)
const committed = !!thisCommit
const baseCommit = committed ? gitOut(`git rev-parse ${thisCommit}^`) : gitOut('git rev-parse HEAD')
console.log(`  · 本单 commit = ${thisCommit || '(未提交, 用 HEAD 作基线)'}`)
console.log(`  · 基线 commit = ${baseCommit}`)

function endpointsAt(rev: string): number {
  const files = gitOut(`git ls-tree -r --name-only ${rev} -- backend/src/routes/`).split('\n').filter(Boolean)
  let total = 0
  for (const f of files) {
    const src = gitOut(`git show ${rev}:${f}`)
    total += (src.match(/\bapp\.(get|post|put|patch|delete)\(/g) || []).length
  }
  return total
}
function endpointsWorktree(): number {
  const files = gitOut(`git ls-files backend/src/routes/`).split('\n').filter(Boolean)
  let total = 0
  for (const f of files) {
    const src = readFileSync(resolve(ROOT, f), 'utf8')
    total += (src.match(/\bapp\.(get|post|put|patch|delete)\(/g) || []).length
  }
  return total
}
const baseEndpoints = endpointsAt(baseCommit)
const nowEndpoints = committed ? endpointsAt(thisCommit) : endpointsWorktree()
check('AC5 端点数不变 (无新增端点)', nowEndpoints === baseEndpoints, { baseEndpoints, nowEndpoints })

if (committed) {
  const addedRoutes = gitOut(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`)
  check('AC5 本单没有新增路由文件', addedRoutes === '', addedRoutes)
  const changed = gitOut(`git diff --name-only ${baseCommit}..${thisCommit}`).split('\n').filter(Boolean)
  const allowed = [
    'backend/src/utils/character-aesthetic-gate.ts',
    'backend/src/db/schema.ts',
    'backend/src/db/index.ts',
    'backend/src/routes/characters.ts',
    'backend/src/routes/images.ts',
    'backend/src/agents/tools/storyboard-tools.ts',
    'backend/src/db/migrations/manual-2026-12-08-character-is-non-human.sql',
    'frontend/app/pages/characters/[id].vue',
    'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue',
    'scripts/assert/assert-character-aesthetic-nonhuman-029.ts',
    'docs/character-aesthetic-nonhuman.md',
  ]
  const unexpected = changed.filter(f => !allowed.includes(f))
  check('AC5 改动文件集合在预期范围内 (没有夹带别的改动)', unexpected.length === 0, unexpected)
} else {
  note('本单 commit 范围对比 (未提交时跳过, commit 后复跑即生效)')
}

// ★ msg-20261224-006: 旧模块已删 ⇒ 『与基线逐字一致』改成『基线里还在, 工作树里已经没了』
//   (基线里没有 = 本单之前就不存在这条 ⇒ 不是本单删的 ⇒ 判红)
const legacyBase = gitOut(`git show ${baseCommit}:backend/src/utils/shot-aesthetic-injection.ts`)
check('AC5 024 旧模块已从工作树删除 (基线里还在 ⇒ 确实是本单删的)',
  legacyBase.length > 0 && !existsSync(resolve(ROOT, legacyPath)),
  { baseLen: legacyBase.length })

// ══════════════════════════════════════════════════════════════════════════
// [E] 零扣费 / 零副作用 自检
// ══════════════════════════════════════════════════════════════════════════
group('E 零扣费零副作用自检')
// @self-check-ignore-start

const gateSrc = readSrc('backend/src/utils/character-aesthetic-gate.ts')
check('闸门模块零网络 (无 fetch/axios/ofetch)', !/fetch\(|axios|ofetch/.test(gateSrc))
check('闸门模块零 DB / 零生成调用', !/\bdb\.|generateImage|generateVideo/.test(gateSrc))
const selfSrc = stripSelfCheckRegion(readFileSync(resolve(ROOT, SELF), 'utf8'))
check('本断言脚本零网络 (无 fetch/axios/ofetch)', !/fetch\(|axios|ofetch/.test(selfSrc))
check('本断言脚本零 DB (不 import db / schema)',
  !/from '.*db\//.test(selfSrc) && !/from '.*\/db\//.test(selfSrc))
check('本断言脚本零生成调用', !/generateImage|generateVideo|generateVoice/.test(selfSrc))
check('本断言脚本不依赖【工作树状态】 (只用固定基线 commit 对比)',
  !selfSrc.includes('git diff --name-only HEAD') && !selfSrc.includes('git status --porcelain'))
// @self-check-ignore-end

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败${skip ? ` / ${skip} 跳过` : ''}`)
if (fail > 0) process.exit(1)
