// ★ msg-20261208-031 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-character-alias-031.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1 别名列: characters 加 aliases (JSON 数组字符串), 存量行默认空
 *   AC2 可填写: 角色编辑处能填 / 存 / 回显 / 清空多个别名
 *   AC3 匹配顺序: 先角色名精确 → 再别名; 别名命中走【同一条】代码路径 (用该角色的 voice_style)
 *   AC4 不改台词: 别名只用于匹配, 不改写 storyboard.dialogue
 *   AC5 别名不进生成内容: 别名串不拼进任何生图 / 视频 / 配音的 prompt 或请求体
 *   AC6 歧义可处理: 一个别名命中多个角色 ⇒ 可读提示, 不许静默取第一个
 *   AC7 零回归: 没填别名的角色行为与改动前逐字一致 (drama 32 三个角色不受影响)
 *   AC8 零生成零写库: 存量行不回填; 本脚本不连库 / 不发请求
 *   AC9 加列方式: ensureColumn 幂等 + 手动脚本可重复执行; 与 029 的列互不冲突
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  parseAliases,
  serializeAliases,
  findSpeakerCharacterMatch,
  describeAliasAmbiguity,
  MAX_ALIAS_COUNT,
} from '../../backend/src/utils/character-alias.ts'

let pass = 0
let fail = 0
let skip = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  + ${name}`) }
  else { fail++; console.log(`  x ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }
function note(name: string) { skip++; console.log(`  - ${name} (SKIP)`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
/**
 * 自检不自杀: 本段自己声明了那些关键词 => 自检时先把本段剥掉, 不自匹配。
 */
function stripSelfCheckRegion(src: string): string {
  const s = src.indexOf('// @self-check-' + 'ignore-start')
  const e = src.indexOf('// @self-check-' + 'ignore-end')
  if (s < 0 || e < 0 || e <= s) return src
  return src.slice(0, s) + '\n' + src.slice(e)
}
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString().trim() } catch { return '' }
}

const SCHEMA_SRC = readSrc('backend/src/db/schema.ts')
const DB_SRC = readSrc('backend/src/db/index.ts')
const ROUTE_SRC = readSrc('backend/src/routes/characters.ts')
const TTS_SRC = readSrc('backend/src/services/tts-concat.ts')
const PAGE_SRC = readSrc('frontend/app/pages/characters/[id].vue')
const EPISODE_SRC = readSrc('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const MIGRATION = 'backend/src/db/migrations/manual-2026-12-08-character-aliases.sql'
const MIGRATION_SRC = readSrc(MIGRATION)

// drama 32 角色表 (2026-12-08 实测): 3 行, 全都没有别名 (存量行零变化)
const DRAMA32_CHARS = [
  { id: 85, name: '画皮女', aliases: null, voiceStyle: 'longanlingxi', voiceProvider: 'bailian' },
  { id: 86, name: '王生', aliases: null, voiceStyle: 'longanlufeng', voiceProvider: 'bailian' },
  { id: 87, name: '更夫', aliases: null, voiceStyle: 'longanlingxi', voiceProvider: 'bailian' },
]
// 用户给『画皮女』填了别名『鬼;鬼魂』之后
const ALIAS_CHARS = [
  { ...DRAMA32_CHARS[0], aliases: JSON.stringify(['鬼', '鬼魂']) },
  DRAMA32_CHARS[1],
  DRAMA32_CHARS[2],
]

// ══════════════════════════════════════════════════════════════════════
group('AC1 别名列 (存储格式 + 存量行零变化)')

check('schema 里有 aliases 列 (TEXT)',
  /aliases:\s*text\('aliases'\)/.test(SCHEMA_SRC))
check('aliases 列不是 NOT NULL (存量行默认 NULL = 未填别名)',
  !/aliases:\s*text\('aliases'\)\.notNull/.test(SCHEMA_SRC))
check('启动时幂等加列 (ensureColumn)',
  /ensureColumn\('characters',\s*'aliases',\s*'TEXT'\)/.test(DB_SRC))
check('ensureColumn 本身幂等 (PRAGMA table_info + 列在就跳过)',
  /PRAGMA table_info/.test(DB_SRC) && /if \(!columns\.some/.test(DB_SRC))
check('手动迁移脚本存在且写了 ALTER TABLE (可重复执行, 重复报错可忽略)',
  existsSync(resolve(ROOT, MIGRATION))
  && /ALTER TABLE characters ADD COLUMN aliases TEXT/.test(MIGRATION_SRC)
  && /重复执行会报 duplicate column error/.test(MIGRATION_SRC))
check('迁移脚本说明存量行不回填',
  /不批量回填/.test(MIGRATION_SRC))
check('别名串解析: null / undefined / 空串 => []',
  parseAliases(null).length === 0 && parseAliases(undefined).length === 0 && parseAliases('').length === 0)
check('别名串解析: JSON 数组字符串',
  JSON.stringify(parseAliases('["鬼","鬼魂"]')) === JSON.stringify(['鬼', '鬼魂']))
check('别名串解析: 用户手填的分隔文本 (中英文标点)',
  JSON.stringify(parseAliases('鬼；鬼魂')) === JSON.stringify(['鬼', '鬼魂'])
  && JSON.stringify(parseAliases('鬼, 鬼魂')) === JSON.stringify(['鬼', '鬼魂'])
  && JSON.stringify(parseAliases('鬼\n鬼魂')) === JSON.stringify(['鬼', '鬼魂']))
check('别名串解析: 数组输入',
  JSON.stringify(parseAliases(['鬼', '鬼魂'])) === JSON.stringify(['鬼', '鬼魂']))
check('别名串解析: 去重 / 去空串 / 去空白',
  JSON.stringify(parseAliases('鬼 ； 鬼魂 ； 鬼')) === JSON.stringify(['鬼', '鬼魂'])
  && parseAliases('  ；  ').length === 0)
check('别名串解析: 非字符串元素被忽略',
  JSON.stringify(parseAliases([123, null, '鬼'])) === JSON.stringify(['鬼']))
check('别名个数有上限 (防把一整段话塞进来)',
  parseAliases(Array.from({ length: 40 }, (_, i) => `别名${i}`)).length === MAX_ALIAS_COUNT)
check('序列化: 空 => null (列留 NULL = 清空)',
  serializeAliases([]) === null && serializeAliases('') === null && serializeAliases(null) === null)
check('序列化: 归一成 JSON 数组字符串',
  serializeAliases('鬼；鬼魂') === '["鬼","鬼魂"]' && serializeAliases(['鬼', '鬼魂']) === '["鬼","鬼魂"]')
check('往返稳定 (存进去再读出来一模一样)',
  JSON.stringify(parseAliases(serializeAliases('鬼；鬼魂'))) === JSON.stringify(['鬼', '鬼魂']))

// ══════════════════════════════════════════════════════════════════════
group('AC2 可填写 (前端能填/存/回显/清空)')

check('GET /characters/:id 返回别名 (解析后的数组)',
  /aliases:\s*parseAliases\(char\.aliases\)/.test(ROUTE_SRC))
check('PUT /characters/:id 接受 aliases 并归一 (serializeAliases)',
  /'aliases' in body \|\| 'alias' in body/.test(ROUTE_SRC)
  && /serializeAliases\(aliasRaw\)/.test(ROUTE_SRC))
check('前端有别名输入框 (v-model=aliasText)',
  /v-model="aliasText"/.test(PAGE_SRC))
check('前端能保存别名 (saveAliases) 和清空别名 (clearAliases)',
  /const saveAliases = async/.test(PAGE_SRC) && /const clearAliases = async/.test(PAGE_SRC))
check('前端保存走已有的 characterAPI.update (不新增端点)',
  /characterAPI\.update\(characterId,\s*\{\s*aliases:/.test(PAGE_SRC))
check('前端清空 = 传空数组 (后端置 NULL)',
  /characterAPI\.update\(characterId,\s*\{\s*aliases:\s*\[\]\s*\}\)/.test(PAGE_SRC))
check('前端能回显别名 (从 data.aliases 还原成输入框文本)',
  /data\.aliases/.test(PAGE_SRC) && /aliasText\.value =/.test(PAGE_SRC))
check('前端说明了别名的用途与边界 (只用于匹配, 不改台词, 不进提示词)',
  /只用于匹配/.test(PAGE_SRC) && /不会改写台词原文/.test(PAGE_SRC))
check('用户点得到这个输入框: 剧集制作页角色卡上有『档案 / 别名』入口 (指向既有页面, 不新增路由)',
  /char-profile-link/.test(EPISODE_SRC)
  && /:to="`\/characters\/\$\{c\.id\}`"/.test(EPISODE_SRC)
  && /档案 \/ 别名/.test(EPISODE_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC3 匹配顺序 (先角色名 → 再别名) + 同一条代码路径')

const byName = findSpeakerCharacterMatch(DRAMA32_CHARS, '王生')
check('角色名精确命中 => kind=name', byName.kind === 'name')
check('角色名命中拿到的是那一行', byName.character?.id === 86)
check('角色名命中拿到的音色是该角色的 voice_style',
  byName.character?.voiceStyle === 'longanlufeng')

const aliasHit = findSpeakerCharacterMatch(ALIAS_CHARS, '鬼')
check('名字没命中时按别名命中 => kind=alias', aliasHit.kind === 'alias')
check('别名命中拿到的是【拥有该别名的那个角色】', aliasHit.character?.id === 85)
check('别名命中用的音色就是该角色的 voice_style (与名字命中同一条路径)',
  aliasHit.character?.voiceStyle === 'longanlingxi')
check('别名命中记录了命中的别名', aliasHit.matchedAlias === '鬼')
check('别名命中多个字 (幽灵) 也能命中', findSpeakerCharacterMatch(ALIAS_CHARS, '鬼魂').kind === 'alias')

const nameFirst = findSpeakerCharacterMatch([
  { id: 1, name: '鬼', aliases: null },
  { id: 2, name: '画皮女', aliases: JSON.stringify(['鬼']) },
], '鬼')
check('角色名优先于别名 (同名行存在时绝不走别名分支)',
  nameFirst.kind === 'name' && nameFirst.character?.id === 1)

check('取音色的分支只有一处 (别名命中无法另开一条分支)',
  (TTS_SRC.match(/return \{ voiceId: found\.voiceStyle \}/g) || []).length === 1)
check('别名命中与名字命中共用同一个 found (found = match.character)',
  TTS_SRC.includes('const found = match.character')
  && TTS_SRC.includes('if (found?.voiceStyle) {'))
check('别名命中后仍走同一套音色校验 (validateVoiceOrThrow + 平台校验)',
  /validateVoiceOrThrow\(found\.voiceStyle, 'character-voiceStyle'\)/.test(TTS_SRC)
  && /assertVoiceProviderCompatible\(found\.voiceStyle, speaker, effectiveProvider\)/.test(TTS_SRC))
check('别名只在日志与兜底文案里出现, 不参与选音色',
  (TTS_SRC.match(/match\.kind === 'alias'/g) || []).length <= 2)

// ══════════════════════════════════════════════════════════════════════
group('AC4 不改台词 (别名只用于匹配)')

check('tts-concat 不写台词原文 (没有 set({...dialogue})',
  !/\.set\(\{[^}]*dialogue/i.test(TTS_SRC))
check('段落文本没有被改写 (m.text 未被赋值)',
  !/\bm\.text\s*=/.test(TTS_SRC))
check('配音请求体用的还是原文切分结果 (text: finalText)',
  /const finalText = sentences\.join\(' '\)/.test(TTS_SRC) && /text: finalText/.test(TTS_SRC))
check('别名没有进对话解析器 (说话人白名单仍来自剧本, 不含别名)',
  !/alias/i.test(readSrc('backend/src/utils/speaker-whitelist.ts')))

// ══════════════════════════════════════════════════════════════════════
group('AC5 别名不进任何生成内容')

const ttsCallStart = TTS_SRC.indexOf('await generateTTS({')
const ttsCallBlock = TTS_SRC.slice(ttsCallStart, ttsCallStart + 400)
check('配音请求体里没有别名', ttsCallStart > 0 && !/alias/i.test(ttsCallBlock))

const rawStart = ROUTE_SRC.indexOf('const rawPrompt = [')
const rawEnd = ROUTE_SRC.indexOf("].filter(Boolean).join(', ')", rawStart)
const rawBlock = ROUTE_SRC.slice(rawStart, rawEnd > 0 ? rawEnd : rawStart + 4000)
check('角色立绘 prompt 里没有别名', rawStart > 0 && !/alias/i.test(rawBlock))

const backendAliasFiles = gitOut("grep -rli 'alias' backend/src").split('\n').filter(Boolean).sort()
const ALLOWED_BACKEND = [
  'backend/src/db/index.ts',
  'backend/src/db/migrations/manual-2026-12-08-character-aliases.sql',
  'backend/src/db/schema.ts',
  'backend/src/routes/characters.ts',
  // ★ [piweb] msg-20261221-008: 拆解链路有意接入别名（剧本说话人 → 角色匹配；
  //   只用于匹配/规范化送进提示词的说话人标签，不写进任何生图/视频/配音 prompt）
  'backend/src/services/storyboard-planner-service.ts',
  'backend/src/services/tts-concat.ts',
  'backend/src/utils/character-alias.ts',
]
check('backend 里提到别名的文件只有那 7 个 (别名不进任何生成链路)',
  JSON.stringify(backendAliasFiles) === JSON.stringify(ALLOWED_BACKEND), backendAliasFiles)

const feAliasFiles = gitOut("grep -rli --include='*.vue' --include='*.ts' 'alias' frontend/app").split('\n').filter(Boolean)
// ★ [piweb] msg-20261221-008: 剧集页（提取页）也加了「编辑角色（改名+别名）」入口 ⇒ 允许 2 个文件
check('前端只有角色编辑页 + 剧集提取页提到别名',
  feAliasFiles.length === 2
    && feAliasFiles.some(f => f.indexOf('characters/[id].vue') > 0)
    && feAliasFiles.some(f => f.indexOf('episode/[episodeNumber].vue') > 0), feAliasFiles)
check('前端别名没有跟着生成请求走 (生成/试听调用里不含别名)',
  !/(generateImage|voiceSample|generate-voice-sample|batchImages)[\s\S]{0,120}alias/i.test(PAGE_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC6 歧义可处理 (不许静默取第一个)')

const ambiguous = findSpeakerCharacterMatch([
  { id: 85, name: '画皮女', aliases: JSON.stringify(['鬼']) },
  { id: 99, name: '鬼面人', aliases: JSON.stringify(['鬼']) },
], '鬼')
check('一个别名命中多个角色 => kind=ambiguous', ambiguous.kind === 'ambiguous')
check('歧义时不返回任何角色 (不静默取第一个)', ambiguous.character === null)
check('歧义时返回全部命中行 (让用户看到是哪几个)', ambiguous.matches.length === 2)
const ambMsg = describeAliasAmbiguity('鬼', ambiguous.matches)
check('歧义提示里有说话人', ambMsg.includes('鬼'))
check('歧义提示点名了两个角色', ambMsg.includes('画皮女') && ambMsg.includes('鬼面人'))
check('歧义提示说清了怎么修', /别名/.test(ambMsg) && /重新生成配音/.test(ambMsg))
const ambIdx = TTS_SRC.indexOf('speaker-alias-ambiguous')
const foundIdx = TTS_SRC.indexOf('const found = match.character')
check('tts-concat 遇歧义抛错 (抛错点在取角色之前 => 不可能静默取第一个)',
  ambIdx > 0 && foundIdx > 0 && ambIdx < foundIdx)
check('歧义错误带『音色或参数不合法』标记 (前端能分类显示)',
  /markTTSFailureKind\(ambiguityReason, 'voice-or-parameter'\)/.test(TTS_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC7 零回归 (没填别名的角色逐字同旧)')

const noneMatch = findSpeakerCharacterMatch(DRAMA32_CHARS, '鬼')
check('没填别名的角色表: 找不到的说话人仍是 none (与改动前一致)',
  noneMatch.kind === 'none' && noneMatch.character === null)
check('没填别名的角色: 名字命中仍然正常', findSpeakerCharacterMatch(DRAMA32_CHARS, '画皮女').kind === 'name')
const dup = findSpeakerCharacterMatch([
  { id: 1, name: '甲', aliases: null },
  { id: 2, name: '甲', aliases: null },
], '甲')
check('重名时取第一行 (与改动前 chars.find 语义一致)', dup.kind === 'name' && dup.character?.id === 1)
check('名字匹配逐字 (不 trim, 与改动前一致)', findSpeakerCharacterMatch(DRAMA32_CHARS, ' 王生 ').kind === 'none')
const narratorChars = [{ id: 90, name: '旁白', aliases: null, voiceStyle: 'nv' }]
check('旁白按名字命中', findSpeakerCharacterMatch(narratorChars, '旁白', { isNarrator: true, narratorName: '旁白' }).kind === 'name')
check('旁白只按名字找 (别名不参与旁白匹配)',
  findSpeakerCharacterMatch([{ id: 91, name: '解说', aliases: JSON.stringify(['旁白']) }], '旁白', { isNarrator: true, narratorName: '旁白' }).kind === 'none')
check('没配音色的兜底文案 (名字命中时) 与改动前逐字一致',
  TTS_SRC.includes('`角色「${speaker}」没有配音色`'))
check('030 的回落音色逻辑还在 (同平台兜底 + 平台校验没被动)',
  TTS_SRC.includes('getFirstVoiceIdForProvider(effectiveProvider)')
  && TTS_SRC.includes('assertVoiceProviderCompatible'))

// ══════════════════════════════════════════════════════════════════════
group('AC8 零生成零写库 (存量不回填)')

check('没有批量回填既有角色行 (db/index.ts 里没有 UPDATE characters)',
  !/UPDATE\s+characters/i.test(DB_SRC))
check('没有批量回填既有角色行 (迁移脚本里没有 UPDATE)',
  !/UPDATE\s+characters/i.test(MIGRATION_SRC))
check('别名只写 characters.aliases 一列 (没有别的 UPDATE 语句)',
  !/\.set\(\{[^}]*aliases[^}]*\}[^)]*\)\.where\(eq\(schema\.(?!characters)/.test(ROUTE_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC9 加列方式 / 端点数 / 改动范围')

check('与 029 的 is_non_human 列互不冲突 (两列各自 ensureColumn 都在)',
  /ensureColumn\('characters',\s*'is_non_human'/.test(DB_SRC)
  && /ensureColumn\('characters',\s*'aliases'/.test(DB_SRC))
check('schema 里两列都在',
  /is_non_human/.test(SCHEMA_SRC) && /aliases:\s*text\('aliases'\)/.test(SCHEMA_SRC))

// 基线对比: ★ 用【固定基线 commit】比, 不用【只看未提交改动】的写法 (026 单踩过)
const IMPL_FILE = 'backend/src/utils/character-alias.ts'
// ★ qa-20261209-001: 用【新增该锚点文件的 commit】定位本单 commit (--diff-filter=A) ——
//   『最后一次改动』会被后续单子碰一下锚点文件就打乱 (哪怕只是改这个断言脚本本身)。
function implCommit(): string | null {
  const c = gitOut(`git log --diff-filter=A -1 --format=%H -- ${IMPL_FILE}`)
  return c || null
}
function changedFiles(): { base: string; files: string[] } {
  const c = implCommit()
  if (c) {
    const base = gitOut(`git rev-parse ${c}^`)
    const files = gitOut(`git diff --name-only ${base}..${c}`).split('\n').filter(Boolean)
    return { base, files }
  }
  // 实现 commit 还没落地 (开发中) => 以 HEAD 为基线比工作树 (含未跟踪的新文件)
  const base = gitOut('git rev-parse HEAD')
  const tracked = gitOut(`git diff --name-only ${base}`).split('\n').filter(Boolean)
  const untracked = gitOut('git ls-files --others --exclude-standard').split('\n').filter(Boolean)
  return { base, files: [...tracked, ...untracked].sort() }
}
function endpointCount(ref?: string): number {
  const cmd = ref
    ? `git grep -c -E "app\\.(get|post|put|patch|delete)\\(" ${ref} -- backend/src/routes/`
    : `git grep -c -E "app\\.(get|post|put|patch|delete)\\(" -- backend/src/routes/`
  const out = gitOut(cmd)
  let sum = 0
  for (const line of out.split('\n')) {
    const m = line.match(/:(\d+)$/)
    if (m) sum += Number(m[1])
  }
  return sum
}

const { base, files } = changedFiles()
console.log(`  . 基线 commit = ${base}`)
console.log(`  . 改动文件 = ${files.length ? files.join(', ') : '(无)'}`)
const EXPECTED = [
  'backend/src/db/index.ts',
  'backend/src/db/migrations/manual-2026-12-08-character-aliases.sql',
  'backend/src/db/schema.ts',
  'backend/src/routes/characters.ts',
  'backend/src/services/tts-concat.ts',
  'backend/src/utils/character-alias.ts',
  'frontend/app/pages/characters/[id].vue',
  'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue',
  'scripts/assert/assert-character-alias-031.ts',
]
const unexpected = files.filter(f => !EXPECTED.includes(f))
const missing = EXPECTED.filter(f => !files.includes(f))
check('改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
check('预期文件都改到了', missing.length === 0, missing)
check('没有改抽取器 prompt (角色提取口径不动)',
  !files.some(f => f.includes('agents/index.ts')))
check('没有改 030 的音色平台逻辑',
  !files.some(f => f.includes('tts-voice-provider-policy.ts') || f.includes('tts-generation.ts')))
check('没有改 029 的非人标记实现',
  !files.some(f => f.includes('character-aesthetic-gate.ts') || f.includes('age-anchor')))
check('没有改 ai_voices / 画风预设 / 视频链路',
  !files.some(f => f.includes('ai-voice') || f.includes('negative-prompt-presets')
    || f.includes('visual-style') || f.includes('video')))

// ★ 端点数基线只看【本单自己的 commit】: 038 给 prompt 覆盖层加了 3 个端点后,
//   拿【当前 HEAD】去比本单基线会让本单断言被后续单子打红 ⇒ 口径统一成 base ↔ 本单 commit。
const OWN_COMMIT = implCommit() || ''
const baseEp = endpointCount(base)
const ownEp = OWN_COMMIT ? endpointCount(OWN_COMMIT) : 0
check(`端点数与基线一致 (本单 ${ownEp} = 基线 ${baseEp})`, baseEp > 0 && ownEp > 0 && baseEp === ownEp)

// @self-check-ignore-start
const selfSrc = stripSelfCheckRegion(readSrc('scripts/assert/assert-character-alias-031.ts'))
check('自检: 断言脚本没有用『只看未提交改动』的判定写法',
  !/git diff --name-only HEAD/.test(selfSrc) && !/git status --porcelain/.test(selfSrc))
check('自检: 基线用固定 commit 比较', /git rev-parse/.test(selfSrc))
check('自检: 本脚本不连库 / 不发请求', !/fetch\(|axios|sqlite3|new Database|http\.request/i.test(selfSrc))
// @self-check-ignore-end

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${'='.repeat(60)}`)
console.log(`  通过 ${pass} / 失败 ${fail}${skip ? ` / 跳过 ${skip}` : ''}`)
console.log('='.repeat(60))
process.exit(fail > 0 ? 1 : 0)
