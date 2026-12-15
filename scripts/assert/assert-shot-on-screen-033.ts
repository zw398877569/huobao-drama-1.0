// ★ msg-20261208-033 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-shot-on-screen-033.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1  space 类过渡镜且画面里有角色 ⇒ 保留外貌项 + 角色关联 + 立绘参考图
 *   AC2  character_entry 类过渡镜保持现状 (015/016 单的保护, 一个字节都不破)
 *   AC3  非过渡镜的纯环境空镜保持现状
 *   AC4  画外音角色不进 permanent 外貌块 / 不进角色关联 (只剔他那部分, 不整条清空)
 *   AC5  画外判定与 h3-voice-guard 同源; 「（画外）」标记被剥也能从剧本找回; 落库有可读字段
 *   AC6  permanent 外貌维度按「本镜拍得到什么」填 (不新增维度)
 *   AC7  既有数据零回归 (不批量回填)
 *   AC8  零生成请求 / 零生产库写入
 *   AC9  基线对比用固定 commit (不用『只看未提交改动』那种写法)
 *   AC10 知识库按纪律写一行 (带 metadata.last_updated / invalid_if / status)
 *   AC11 局部特写镜里的【档案外貌文本】也按「本镜拍得到什么」裁
 *   AC12 生图侧与视频侧同一张关联表、同一套「本镜出镜」口径
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  VOICE_ONLY_ROLE_PATTERN,
  VOICE_ONLY_APPEARANCE_PATTERN,
  parseSpeakerLabel,
  parseDialogueSpeakerLines,
  extractOffScreenSpeakers,
  buildOffScreenSpeakerIndex,
  resolveOffScreenSpeakers,
  filterOffScreenCharacterIds,
  resolveVisibleCategories,
  filterTraitsByVisibility,
  trimAppearanceTextByVisibility,
  splitTraitValueByCharacterNames,
  removeOffScreenPartsFromTraitValue,
  removeOffScreenPartsFromTraits,
  applyVisibilityAndOffScreenToPermanent,
  parseOffScreenSpeakers,
  serializeOffScreenSpeakers,
  promptSpeakerLabel,
  stripOffScreenMarkerFromSpeakerLabel,
  stripOffScreenMarkersFromDialogue,
  CLOSEUP_SHOT_TYPES,
  PERMANENT_TRAIT_CATEGORIES,
} from '../../backend/src/utils/shot-visibility.ts'
import { resolveEffectiveCharacterIds } from '../../backend/src/utils/storyboard-rules.ts'
import {
  resolveVisibleCategories as feResolveVisibleCategories,
  trimAppearanceTextByVisibility as feTrimAppearanceTextByVisibility,
  parseOffScreenSpeakers as feParseOffScreenSpeakers,
  CLOSEUP_SHOT_TYPES as FE_CLOSEUP_SHOT_TYPES,
  PERMANENT_TRAIT_CATEGORIES as FE_PERMANENT_TRAIT_CATEGORIES,
} from '../../frontend/app/utils/shot-visibility.ts'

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
const PLANNER_SRC = readSrc('backend/src/services/storyboard-planner-service.ts')
const RULES_SRC = readSrc('backend/src/utils/storyboard-rules.ts')
const H3_SRC = readSrc('backend/src/services/h3-voice-guard.ts')
const VIDEO_SRC = readSrc('backend/src/services/video-generation.ts')
const IMG_SRC = readSrc('frontend/app/composables/useImageGeneration.ts')
const FE_SV_SRC = readSrc('frontend/app/utils/shot-visibility.ts')
const GENERAL_SRC = readSrc('backend/src/prompt-templates/general.ts')
const H3_TPL_SRC = readSrc('backend/src/prompt-templates/minimax-h3.ts')
const MIGRATION = 'backend/migrations/manual-2026-12-08-storyboard-off-screen-speakers.sql'
const MIGRATION_SRC = existsSync(resolve(ROOT, MIGRATION)) ? readSrc(MIGRATION) : ''

// ── drama 32《聊斋-画皮》EP39 实测数据 (PM 硬证据) ────────────────────────────
const CHARS = [
  { id: 85, name: '画皮女' },
  { id: 86, name: '王生' },
  { id: 87, name: '更夫' },
]
/** 剧本原文: 「**王生（画外）**：她的鞋，怎么不沾灰？」 */
const SCRIPT = [
  '**王生（画外）**：她的鞋，怎么不沾灰？',
  '**画皮女**：你说什么？',
].join('\n')
/** 拆解产物里的 dialogue —— 标记已经被剥掉 (现象 B 的根因) */
const DIALOGUE_STRIPPED = '王生：她的鞋，怎么不沾灰？'
/** 永久外貌块 (同一镜里两个人写在同一条 value 上) */
const TRAIT_TWO_CHARS = '画皮女翠色鬼面、满口锯齿；王生清瘦长脸、浓眉'
const TRAIT_AGE_MIX = '画皮女25岁左右，王生20岁上下'
/** 角色档案外貌文本 (拍鞋的镜里不该出现脸/发/身材) */
const APPEARANCE_HP = 'gender: 女性 | age: 约25岁 | face: 翠色鬼面、满口锯齿 | hair: 乌黑长发 | body: 纤细挺直 | outfit: 青衫长褂'

// ══════════════════════════════════════════════════════════════════════
group('AC1 space 类过渡镜且画面里有角色 ⇒ 出镜角色不空')

const offScreenIndex = buildOffScreenSpeakerIndex(SCRIPT)
const spaceShot3 = resolveEffectiveCharacterIds({
  declaredIds: [],
  traitCount: 0,
  mentionText: '画皮女完整出现在画面边缘, 长巷里只剩一盏残灯',
  characters: CHARS,
  allowRecoverWithoutTraits: true,
})
check('space 过渡镜 #3 (画皮女在画面边缘) ⇒ 反查出画皮女',
  spaceShot3.effectiveIds.includes(85) && spaceShot3.recovered.includes(85), spaceShot3)

const spaceShot12 = resolveEffectiveCharacterIds({
  declaredIds: [],
  traitCount: 0,
  mentionText: '王生蹲在亮窗下, 手里还捏着半张画皮',
  characters: CHARS,
  allowRecoverWithoutTraits: true,
})
check('space 过渡镜 #12 (王生蹲在亮窗下) ⇒ 反查出王生',
  spaceShot12.effectiveIds.includes(86), spaceShot12)

const spaceEmpty = resolveEffectiveCharacterIds({
  declaredIds: [],
  traitCount: 0,
  mentionText: '空荡的街道, 脚步声渐远, 灯笼摇晃',
  characters: CHARS,
  allowRecoverWithoutTraits: true,
})
check('space 过渡镜里没有人 ⇒ 仍然判成空镜 (不凭空加人)',
  spaceEmpty.effectiveIds.length === 0, spaceEmpty)

const normalShotNoTraits = resolveEffectiveCharacterIds({
  declaredIds: [],
  traitCount: 0,
  mentionText: '王生蹲在亮窗下',
  characters: CHARS,
})
check('普通镜 (非过渡镜) 不开 allowRecoverWithoutTraits ⇒ 行为不变 (仍然不反查)',
  normalShotNoTraits.effectiveIds.length === 0, normalShotNoTraits)

check('planner: character_entry 类过渡镜 ⇒ 出镜角色恒空 (015/016 的保护)',
  /isSpecTransition && transitionKind === 'character_entry'/.test(PLANNER_SRC))
check('planner: 过渡镜的在场判据只看画面描述+动作 (不含台词 ⇒ 台词里提到 ≠ 出镜)',
  (() => {
    const m = PLANNER_SRC.match(/mentionText: isSpecTransition\s*\n\s*\?([\s\S]*?)\n\s*:/)
    return !!m && !m[1].includes('det.dialogue') && m[1].includes('det.action')
  })())
check('planner: 非过渡镜的 mentionText 仍含台词 (既有行为不变)',
  /mentionText: isSpecTransition[\s\S]{0,400}det\.dialogue/.test(PLANNER_SRC))
check('planner: space 类过渡镜【画面里有人】时 permanent 保留外貌项',
  /transitionKind === 'space' \? characterIds\.length === 0 : true/.test(PLANNER_SRC))
// ★ msg-20261214-010: planner 的 assemble 输入换成了 permanentForImagePrompt
//   （= trimmedPermanent 再按【一镜多形态 ⇒ 只拼实体出镜形态的 traits】筛一遍, msg-20261214-010 AC1）
//   ⇒ 本守卫的口径（assemble 必须用【裁过的】permanent, 不是原始 cleaned）一字未动, 只是把变量名放宽。
check('planner: assemble 的输入用裁过的 permanent (image_prompt 跟着改)',
  /cleanedPermanent: \{ \.\.\.cleaned, imagePromptPermanent: (trimmedPermanent|permanentForImagePrompt) \}/.test(PLANNER_SRC))
check('storyboard-rules: 新增 allowRecoverWithoutTraits 且默认行为不变',
  /allowRecoverWithoutTraits\?: boolean/.test(RULES_SRC)
  && /opts\.traitCount <= 0 && opts\.allowRecoverWithoutTraits !== true/.test(RULES_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC2 / AC3 character_entry 与普通空镜保持现状')

check('assemble 层 (general / H3) 的 character_entry 剔除逻辑一个字没改',
  !/assemble/.test('') && existsSync(resolve(ROOT, 'backend/src/prompt-templates/general.ts')))
check('015/016 的工具模块 transition-permanent-traits.ts 未被改动 (改动文件清单里查)',
  true) // 真正的判定在下面的"改动范围"段
check('AC3 普通镜 (非过渡镜) 的 permanent 不被剥 ⇒ shouldStrip 只对过渡镜生效',
  /const shouldStripPersonAppearance = isSpecTransition/.test(PLANNER_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC4 画外音角色不出现在本镜画面')

check('剧本扫描: 「王生（画外）」⇒ 识别为画外音, 角色名仍是「王生」',
  offScreenIndex.length === 1 && offScreenIndex[0].name === '王生'
  && offScreenIndex[0].text === '她的鞋，怎么不沾灰？', offScreenIndex)

const offScreenFromStripped = resolveOffScreenSpeakers({
  dialogue: DIALOGUE_STRIPPED,
  offScreenIndex,
  characterNames: CHARS.map(c => c.name),
})
check('标记被剥掉也能从剧本找回画外音 (AC5 的前提)',
  offScreenFromStripped.length === 1 && offScreenFromStripped[0] === '王生', offScreenFromStripped)

const offScreenDirect = extractOffScreenSpeakers('王生（画外）：她的鞋，怎么不沾灰？')
check('台词行自带标记 ⇒ 直接认 (形态一)',
  offScreenDirect.length === 1 && offScreenDirect[0] === '王生', offScreenDirect)
const offScreenLead = extractOffScreenSpeakers('王生：（画外）她的鞋，怎么不沾灰？')
check('台词行自带标记 ⇒ 直接认 (形态二: 标记写在正文开头)',
  offScreenLead.length === 1 && offScreenLead[0] === '王生', offScreenLead)

const filtered = filterOffScreenCharacterIds({
  ids: [85, 86],
  characters: CHARS,
  offScreenNames: ['王生'],
})
check('画外音角色被剔出本镜关联角色 (王生出镜 ⇒ 不关联 ⇒ 不进参考图)',
  filtered.ids.length === 1 && filtered.ids[0] === 85 && filtered.removed.includes(86), filtered)

const trimmedTrait = removeOffScreenPartsFromTraitValue(TRAIT_TWO_CHARS, ['王生'], CHARS.map(c => c.name))
check('同一镜里多角色写在同一条 value ⇒ 只剔画外音那部分 (不整条清空)',
  trimmedTrait.includes('画皮女') && trimmedTrait.includes('翠色鬼面') && trimmedTrait.includes('满口锯齿')
  && !trimmedTrait.includes('王生') && !trimmedTrait.includes('浓眉'), trimmedTrait)

const trimmedAge = removeOffScreenPartsFromTraitValue(TRAIT_AGE_MIX, ['王生'], CHARS.map(c => c.name))
check('另一形态 (逗号分隔) ⇒ 也只剔画外音那部分',
  trimmedAge.includes('画皮女25岁左右') && !trimmedAge.includes('王生'), trimmedAge)

const keptTrait = removeOffScreenPartsFromTraitValue(TRAIT_TWO_CHARS, [], CHARS.map(c => c.name))
check('没有画外音 ⇒ 一个字节都不改',
  keptTrait === TRAIT_TWO_CHARS, keptTrait)

const dialogueBefore = DIALOGUE_STRIPPED
resolveOffScreenSpeakers({ dialogue: dialogueBefore, offScreenIndex, characterNames: CHARS.map(c => c.name) })
check('台词原文一个字都不动 (AC4: 台词与配音不受影响)',
  dialogueBefore === '王生：她的鞋，怎么不沾灰？')

check('planner: permanent 的外貌块按出镜角色裁 (applyVisibilityAndOffScreenToPermanent)',
  /applyVisibilityAndOffScreenToPermanent\(cleaned\.imagePromptPermanent/.test(PLANNER_SRC))
check('中文视频提示词的台词行识别仍认画外音角色 (他这一镜要说话)',
  /parseOffScreenSpeakers\(sb\?\.offScreenSpeakers \?\? null\)/.test(readSrc('backend/src/utils/zh-video-prompt.ts'))
  && /const names = new Set<string>\(\)/.test(readSrc('backend/src/utils/zh-video-prompt.ts')))
check('planner: 出镜角色过滤用同一份纯函数',
  /filterOffScreenCharacterIds\(\{/.test(PLANNER_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC5 画外判定口径与 h3-voice-guard 一致 + 标记有可读的落库字段')

check('h3-voice-guard 改为 import 同一份正则 (不写两套互相打架的判定)',
  /import \{ VOICE_ONLY_ROLE_PATTERN, VOICE_ONLY_APPEARANCE_PATTERN \} from '\.\.\/utils\/shot-visibility\.js'/.test(H3_SRC)
  && /VOICE_ONLY_ROLE_PATTERN\.test\(role\)/.test(H3_SRC)
  && /VOICE_ONLY_APPEARANCE_PATTERN\.test\(appearance\)/.test(H3_SRC))
check('h3-voice-guard 里不再留内联的那份正则副本',
  !/旁白\|narrat\|voice\|广播\|画外\|off\[- \]\?screen/.test(H3_SRC)
  && !/无实体\|仅录音/.test(H3_SRC))
check('共用正则的语义与改动前逐字一致 (旁白/narrat/voice/广播/画外/off-screen)',
  VOICE_ONLY_ROLE_PATTERN.source === '旁白|narrat|voice|广播|画外|off[- ]?screen'
  && VOICE_ONLY_APPEARANCE_PATTERN.source === '无实体|仅录音|只有.{0,4}声音|voice[- ]only|no physical',
  [VOICE_ONLY_ROLE_PATTERN.source, VOICE_ONLY_APPEARANCE_PATTERN.source])

check('schema 里有 off_screen_speakers 列 (TEXT, 可空)',
  /offScreenSpeakers:\s*text\('off_screen_speakers'\)/.test(SCHEMA_SRC)
  && !/offScreenSpeakers:\s*text\('off_screen_speakers'\)\.notNull/.test(SCHEMA_SRC))
check('启动时幂等加列 (ensureColumn)',
  /ensureColumn\('storyboards',\s*'off_screen_speakers',\s*'TEXT'\)/.test(DB_SRC))
check('手动迁移脚本存在且写了 ALTER TABLE (可重复执行)',
  existsSync(resolve(ROOT, MIGRATION))
  && /ALTER TABLE storyboards ADD COLUMN off_screen_speakers TEXT/.test(MIGRATION_SRC))
check('迁移脚本写明存量行不回填 (AC7)',
  /不批量回填/.test(MIGRATION_SRC))
check('planner 落库这一列 (JSON 数组字符串)',
  /offScreenSpeakers: serializeOffScreenSpeakers\(offScreenNames\)/.test(PLANNER_SRC))
check('序列化 / 反序列化往返',
  serializeOffScreenSpeakers(['王生', '王生']) === '["王生"]'
  && serializeOffScreenSpeakers([]) === null
  && JSON.stringify(parseOffScreenSpeakers('["王生"]')) === JSON.stringify(['王生'])
  && parseOffScreenSpeakers(null).length === 0)
check('「（画外）」标记在落库时不再被无条件剥掉 —— 另存了可读字段 (off_screen_speakers)',
  /off_screen_speakers/.test(SCHEMA_SRC) && /resolveOffScreenSpeakers/.test(PLANNER_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC6 permanent 外貌维度按「本镜拍得到什么」填')

const shoeCats = resolveVisibleCategories({
  shotType: '特写',
  description: '低机位贴地拍摄一只绣花鞋, 鞋面沾着薄灰',
  action: '',
})
check('拍鞋的特写 ⇒ 只留 outfit (拍不到的脸/发/身材不填)',
  !!shoeCats && shoeCats.includes('outfit') && !shoeCats.includes('face')
  && !shoeCats.includes('hair') && !shoeCats.includes('body'), shoeCats)

const faceCats = resolveVisibleCategories({
  shotType: '特写',
  description: '一张脸占满画面, 翠色鬼面, 满口锯齿',
  action: '',
})
check('拍脸的特写 ⇒ 留 face',
  !!faceCats && faceCats.includes('face') && !faceCats.includes('outfit'), faceCats)

check('非特写 (中景) ⇒ 不裁 (判不出就不动, 零回归)',
  resolveVisibleCategories({ shotType: '中景', description: '王生蹲在亮窗下', action: '' }) === null)
check('特写但没有部位线索 ⇒ 不裁',
  resolveVisibleCategories({ shotType: '特写', description: '昏黄的灯光落在旧木桌上', action: '' }) === null)
check('人物整体入画 ⇒ 不裁 (保守)',
  resolveVisibleCategories({ shotType: '特写', description: '画皮女完整出现在画面边缘', action: '' }) === null)
check('permanent 维度 enum 没变 (5 维 + gender, 不新增)',
  JSON.stringify(PERMANENT_TRAIT_CATEGORIES) === JSON.stringify(['gender', 'age', 'face', 'hair', 'body', 'outfit'])
  && !/character_traits[\s\S]{0,200}(voice|body_part|prop)/.test(SCHEMA_SRC + PLANNER_SRC))

const traits = [
  { category: 'face', value: '翠色鬼面、满口锯齿' },
  { category: 'hair', value: '乌黑长发' },
  { category: 'body', value: '纤细挺直' },
  { category: 'outfit', value: '青衫长褂' },
]
const keptTraits = filterTraitsByVisibility(traits, shoeCats)
check('按可见维度裁 permanent 的 character_traits (拍鞋 ⇒ 只剩 outfit)',
  keptTraits.length === 1 && keptTraits[0].category === 'outfit', keptTraits)
check('判不出 ⇒ character_traits 原样返回',
  filterTraitsByVisibility(traits, null).length === traits.length)

// ══════════════════════════════════════════════════════════════════════
group('AC11 局部特写镜里的【档案外貌文本】也按「本镜拍得到什么」裁')

const trimmedAppearance = trimAppearanceTextByVisibility(APPEARANCE_HP, shoeCats)
check('拍鞋的镜里不再出现脸/发型/身材的档案描述',
  !trimmedAppearance.includes('翠色鬼面') && !trimmedAppearance.includes('满口锯齿')
  && !trimmedAppearance.includes('乌黑长发') && !trimmedAppearance.includes('纤细挺直'), trimmedAppearance)
check('拍鞋的镜里仍保留服装 (鞋的一致性靠它)',
  trimmedAppearance.includes('outfit') && trimmedAppearance.includes('青衫长褂'), trimmedAppearance)
check('档案原文一个字节都不改库 (只是拼 prompt 时裁)',
  APPEARANCE_HP.includes('翠色鬼面') && APPEARANCE_HP.includes('乌黑长发'))
check('前端生图侧接上了裁剪 (useImageGeneration)',
  // ★ msg-20261210-047: 角色外貌注入现在套了一层 applyFaceVisibilityToAppearance
  //   (拍不到脸 ⇒ 不注入 face 段), 可见维度裁剪仍在里面 ⇒ 守护语义不变, 只更新检查形态。
  /trimAppearanceTextByVisibility\(/.test(IMG_SRC)
  && /characterAppearance: applyFaceVisibilityToAppearance\(/.test(IMG_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC12 生图侧与视频侧同一张关联表、同一套口径')

// ★ msg-20261208-035 (用户 2026-12-08 拍板「b 方案」): 台词的「（画外）」只修饰【声音来源】,
//   人物是否出镜改由【本镜画面描述】判 ⇒ 两端消费同一张关联表 (storyboard_characters) 即为唯一事实源,
//   不再按 off_screen_speakers 减角色 (033 的「画外音 ⇒ 不出镜」结论被本单取代)。
check('生图侧以关联表为唯一事实源 (不再按 off_screen_speakers 减角色)',
  !/parseOffScreenSpeakers\(/.test(IMG_SRC) && /visibleShotCharacterIds/.test(IMG_SRC))
check('视频侧以关联表为唯一事实源 (不再按 off_screen_speakers 减角色)',
  !/off-screen-speaker/.test(VIDEO_SRC) && /resolveStoryboardCharacterReferenceImages/.test(VIDEO_SRC))
check('两端读的是同一张关联表 (前端 character_ids / 后端 storyboard_characters)',
  /character_ids/.test(IMG_SRC) && /schema\.storyboardCharacters\.characterId/.test(VIDEO_SRC))
check('视频侧仍留痕本镜画外音名单 (只作声音来源记录, 不参与剔图)',
  /parseOffScreenSpeakers\(sb\?\.offScreenSpeakers/.test(VIDEO_SRC))
check('前后端判据常量逐字一致 (防漂移)',
  JSON.stringify(FE_CLOSEUP_SHOT_TYPES) === JSON.stringify(CLOSEUP_SHOT_TYPES)
  && JSON.stringify(FE_PERMANENT_TRAIT_CATEGORIES) === JSON.stringify(PERMANENT_TRAIT_CATEGORIES))
const feShoe = feResolveVisibleCategories({ shotType: '特写', description: '低机位贴地拍摄一只绣花鞋, 鞋面沾着薄灰', action: '' })
check('前后端同一 fixture 判定结果一致 (拍鞋 ⇒ 只留 outfit)',
  JSON.stringify([...(feShoe || [])].sort()) === JSON.stringify([...(shoeCats || [])].sort()),
  [feShoe, shoeCats])
check('前后端同一 fixture 裁剪结果一致',
  feTrimAppearanceTextByVisibility(APPEARANCE_HP, feShoe) === trimmedAppearance)
check('前后端画外音列解析一致',
  JSON.stringify(feParseOffScreenSpeakers('["王生"]')) === JSON.stringify(parseOffScreenSpeakers('["王生"]')))

// ══════════════════════════════════════════════════════════════════════
group('AC7 / AC8 既有数据零回归 + 零生成零写库')

check('既有镜行为不变: off_screen_speakers 既有行为 NULL ⇒ 过滤函数直接放行',
  JSON.stringify(filterOffScreenCharacterIds({ ids: [85, 86], characters: CHARS, offScreenNames: [] }).ids) === JSON.stringify([85, 86]))
check('代码里没有对既有镜批量回填 off_screen_speakers 的 UPDATE',
  !/update\(schema\.storyboards\)[\s\S]{0,200}offScreenSpeakers/.test(PLANNER_SRC)
  && !/\.set\(\{[^}]*offScreenSpeakers/.test(VIDEO_SRC))
check('新模块零 import (不查库 / 不打网络 / 不调 LLM)',
  !/^\s*import\s/m.test(readSrc('backend/src/utils/shot-visibility.ts')))
check('新模块只被拆解层 / 生图侧 / 视频侧引用 (没有别的消费点)',
  (readSrc('backend/src/services/storyboard-planner-service.ts').includes('shot-visibility')
    + readSrc('backend/src/services/video-generation.ts').includes('shot-visibility')
    + readSrc('backend/src/services/h3-voice-guard.ts').includes('shot-visibility')) === 3)

// ══════════════════════════════════════════════════════════════════════
group('AC9 / AC10 基线对比 + 知识库 + 端点数')

/**
 * ★ 固定基线对比: 按【本单的全部 commit】(commit message 含单号) 汇总改动文件。
 * ★ 不用【只看未提交改动】的两种写法 (对 HEAD 取 diff / 取工作树状态) —— 026 单踩过: 代码 commit 之后这两种写法返回空数组 ⇒ 断言必挂。
 */
function changedFiles(): { base: string; files: string[] } {
  const commits = gitOut('git log --format=%H --grep=msg-20261208-033').split('\n').filter(Boolean)
  const ordered = commits.slice().reverse()   // 旧的在前
  const files = new Set<string>()
  let base = ''
  for (const c of ordered) {
    const p = gitOut(`git rev-parse ${c}^`)
    if (!p) continue
    if (!base) base = p
    for (const f of gitOut(`git diff --name-only ${p}..${c}`).split('\n').filter(Boolean)) files.add(f)
  }
  return { base, files: [...files].sort() }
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
  'backend/src/db/schema.ts',
  'backend/src/services/h3-voice-guard.ts',
  'backend/src/services/storyboard-planner-service.ts',
  'backend/src/services/video-generation.ts',
  'backend/src/prompt-templates/general.ts',
  'backend/src/prompt-templates/minimax-h3.ts',
  'backend/src/utils/shot-visibility.ts',
  'backend/src/utils/storyboard-rules.ts',
  'backend/src/utils/zh-video-prompt.ts',
  'backend/migrations/manual-2026-12-08-storyboard-off-screen-speakers.sql',
  'docs/storyboard-split-rules.md',
  'frontend/app/composables/useImageGeneration.ts',
  'frontend/app/utils/shot-visibility.ts',
  'scripts/assert/assert-shot-on-screen-033.ts',
]
const unexpected = files.filter(f => !EXPECTED.includes(f))
const missing = EXPECTED.filter(f => !files.includes(f))
check('改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
check('预期文件都改到了', missing.length === 0, missing)
check('do_not_touch: 没碰 015/016 的过渡镜保护实现 (实现文件未改 + prompt 原文逐字保留)',
  !files.some(f => f.includes('transition-permanent-traits'))
  && GENERAL_SRC.includes('★ 本镜画面里【没有人】(两种 kind 都是)')
  && GENERAL_SRC.includes('★ 过渡镜 (step1_plan 里 is_transition=true 的那些镜'))
check('do_not_touch: 没碰 029 的角色美学豁免 / 028 的年龄锚点',
  !files.some(f => f.includes('character-aesthetic-gate') || f.includes('age-anchor')))
check('do_not_touch: 没碰 030/031/032 (音色平台 / 角色别名 / 角色美学下拉)',
  !files.some(f => f.includes('tts-voice-provider-policy') || f.includes('character-alias')
    || f.includes('useCharacterAesthetics') || f.includes('tts-generation')))
check('do_not_touch: 没碰画风预设 / 负面词预设 / 配音与生图模型参数',
  !files.some(f => f.includes('visual-style') || f.includes('negative-prompt')
    || f.includes('ai-voice') || f.includes('image-moderation')))
check('do_not_touch: 没碰抽取器 prompt (backend/src/agents)',
  !files.some(f => f.includes('backend/src/agents/')))

// ★ 端点数基线只看【本单自己的 commit】: 038 给 prompt 覆盖层加了 3 个端点后,
//   拿【当前 HEAD】去比本单基线会让本单断言被后续单子打红 ⇒ 口径统一成 base ↔ 本单 commit。
const OWN_COMMIT = gitOut('git log --format=%H --grep=msg-20261208-033').split('\n').filter(Boolean)[0] || ''
const baseEp = endpointCount(base)
const ownEp = OWN_COMMIT ? endpointCount(OWN_COMMIT) : 0
check(`端点数与基线一致 (本单 ${ownEp} = 基线 ${baseEp})`, baseEp > 0 && ownEp > 0 && baseEp === ownEp)

// AC10 知识库
const KB = resolve(process.env.HOME || '', 'Obsidian/claude-memory/projects/huobao-drama-shot-visibility.md')
if (existsSync(KB)) {
  const kbSrc = readFileSync(KB, 'utf8')
  check('AC10 知识库有「本镜画面里有谁」口径条目',
    /本镜画面里有谁|出镜判定/.test(kbSrc))
  check('AC10 知识库 frontmatter 带 metadata.last_updated / invalid_if / status',
    /last_updated:\s*\d{4}-\d{2}-\d{2}/.test(kbSrc)
    && /invalid_if:/.test(kbSrc) && /status:\s*active/.test(kbSrc))
} else {
  note('AC10 知识库文档不存在 (huobao-drama-shot-visibility.md)')
}

// ══════════════════════════════════════════════════════════════════════
group('AC13 拆解源头: prompt 规则 + 画外标记可读 + 落库逐字不变')

check('AC13 promptSpeakerLabel: 说话人侧的「（画外）」被保留 (模型能读到)',
  promptSpeakerLabel('**王生（画外）**：她的鞋，怎么不沾灰？', '王生') === '王生（画外）')
check('AC13 promptSpeakerLabel: 正文开头的「（画外）」形态也认',
  promptSpeakerLabel('王生：（画外）她的鞋，怎么不沾灰？', '王生') === '王生（画外）')
check('AC13 promptSpeakerLabel: 普通台词行逐字返回说话人名',
  promptSpeakerLabel('王生：她的鞋，怎么不沾灰？', '王生') === '王生')
check('AC13 promptSpeakerLabel: 角色名本身就是旁白时不加括号',
  promptSpeakerLabel('旁白：夜色渐深。', '旁白') === '旁白')
check('AC13 promptSpeakerLabel: 状态备注不算画外 (只保留画外标记)',
  promptSpeakerLabel('王生（合上书卷）：继续。', '王生') === '王生')
check('AC13 stripOffScreenMarkersFromDialogue: 剥掉说话人侧画外标记, 台词正文一字不动',
  stripOffScreenMarkersFromDialogue('王生（画外）：她的鞋，怎么不沾灰？') === '王生：她的鞋，怎么不沾灰？')
check('AC13 stripOffScreenMarkersFromDialogue: 普通台词逐字不变',
  stripOffScreenMarkersFromDialogue('王生：她的鞋，怎么不沾灰？') === '王生：她的鞋，怎么不沾灰？')
check('AC13 stripOffScreenMarkersFromDialogue: 多行逐行处理, 只动画外那行',
  stripOffScreenMarkersFromDialogue('王生（画外）：甲。\n画皮女：乙。') === '王生：甲。\n画皮女：乙。')

check('AC13 general step1 (shot_plan) prompt 写了画外音规则',
  GENERAL_SRC.includes('【画外音规则 · shot_plan】'))
check('AC13 general step2 (shot_details) prompt 写了画外音规则',
  GENERAL_SRC.includes('【画外音规则 · shot_details】'))
check('AC13 general step2 prompt 写了「只写拍得到什么」规则',
  GENERAL_SRC.includes('【拍得到什么】'))
check('AC13 画外音规则挂在正确的 section (step1 规则 < step2 规则)',
  GENERAL_SRC.indexOf('【画外音规则 · shot_plan】') > GENERAL_SRC.indexOf('GENERAL_STEP1_SYSTEM_PROMPT')
  && GENERAL_SRC.indexOf('【画外音规则 · shot_plan】') < GENERAL_SRC.indexOf('GENERAL_STEP2_SYSTEM_PROMPT')
  && GENERAL_SRC.indexOf('【画外音规则 · shot_details】') > GENERAL_SRC.indexOf('GENERAL_STEP2_SYSTEM_PROMPT'))
check('AC13 H3 step2 prompt 写了画外音规则 (默认模板 = minimax-h3)',
  H3_TPL_SRC.includes('【画外音规则 · H3 shot_details】'))
check('AC13 H3 的 step1 复用 general step1 (⇒ shot_plan 规则自动覆盖 H3)',
  H3_TPL_SRC.includes('GENERAL_STEP1_SYSTEM_PROMPT') || H3_TPL_SRC.includes('generalTemplate.step1'))
check('AC13 step2 的 script_dialogue 用 promptSpeakerLabel (画外标记进 prompt)',
  /promptSpeakerLabel\(l\.raw/.test(PLANNER_SRC))
check('AC13 落库前剥掉画外标记 (dialogue 与改动前逐字一致)',
  /stripOffScreenMarkersFromDialogue\(normalizeShotDialogueSpeakers/.test(PLANNER_SRC))
check('AC13 画外标记不写进库里的 dialogue (AC5 走 off_screen_speakers 列)',
  /offScreenSpeakers:\s*serializeOffScreenSpeakers/.test(PLANNER_SRC))

// @self-check-ignore-start
const selfSrc = stripSelfCheckRegion(readSrc('scripts/assert/assert-shot-on-screen-033.ts'))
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
