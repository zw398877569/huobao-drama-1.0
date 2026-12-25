// ★ msg-20261224-007 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-character-aesthetic-v2-20261224-007.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】(AC12 —— 机械可判定, 至少 7 条)
//   ① 既有 3 档 token 逐字回归 + 新增第 4 档
//   ② 新档 token 文案满足 C6 五条硬约束 (不写发色/瞳色·不写年龄数字·不与 face 维同义·≤3 句一句一维·无画风/情绪/否定词)
//   ③ video prompt 含当前档 token (走 A0 注入链路)
//   ④ 非人角色在 image + video 两侧都不含档 token (豁免一字不动)
//   ⑤ 存量零回归 (无 v2 的剧集走旧列, 解析结果与改动前逐字一致)
//   ⑥ note 只拼一次 + 降权只删命中维那一句
//   ⑦ 冲突词只警告不自动剥词 (用户原文不被后端改写)
//   ⑧ 立绘链路兜底生效 (AC11)
//   ⑨ note 指纹: 原文改了旧译文自动失效 (AC6)
//   ⑩ 选项单一事实源 (后端接口 + 前端不硬编码档位表) (AC3)
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  AESTHETIC_DIMENSIONS,
  CHARACTER_AESTHETICS,
  CHARACTER_AESTHETIC_MAP,
  getCharacterAestheticOption,
  getCharacterAestheticTokens,
} from '../../backend/src/constants/character-aesthetics.ts'
import {
  buildComposition,
  buildNoteClause,
  composeTierTokens,
  decodeNoteTranslation,
  detectConflictWords,
  detectDimensionHits,
  dropSentences,
  encodeNoteTranslation,
  noteFingerprint,
  resolveAestheticTierSlug,
  styleConflictWordList,
} from '../../backend/src/utils/character-aesthetic-v2.ts'
import {
  injectAestheticIntoShotPrompt,
  ensureAestheticTokensInShotPrompt,
  ensurePortraitAestheticTokens,
} from '../../backend/src/utils/character-aesthetic-gate.ts'
import {
  injectAestheticIntoVideoPrompt,
  ensureAestheticNoteInPrompt,
} from '../../backend/src/utils/character-aesthetic-prompt-injection.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

const EA = 'East Asian facial features, soft jawline, smooth skin texture, almond-shaped eyes, black or dark brown hair'
const WEST = 'Western European facial features, defined jawline, light skin tone, varied eye colors, varied hair colors'
const ANGULAR = getCharacterAestheticTokens('angular-sharp')
const WANG = { name: '王生', isNonHuman: false }
const HUAPIN = { name: '画皮女', isNonHuman: true }

// ══════════════════════════════════════════════════════════════════════════
// [A] AC1 · 档位表: 既有 3 档逐字不变 + 第 4 档
// ══════════════════════════════════════════════════════════════════════════
group('A AC1 档位表: 既有 3 档逐字不变 + 新增「棱角硬朗」')

check('AC1 既有 east-asian 的 slug / label / token 逐字不变',
  CHARACTER_AESTHETIC_MAP['east-asian'].label === '东亚脸' && getCharacterAestheticTokens('east-asian') === EA,
  getCharacterAestheticTokens('east-asian'))
check('AC1 既有 western 的 slug / label / token 逐字不变',
  CHARACTER_AESTHETIC_MAP['western'].label === '欧美脸' && getCharacterAestheticTokens('western') === WEST)
check('AC1 既有 neutral 的 token 仍是空串 (不注入)',
  getCharacterAestheticTokens('neutral') === '' && CHARACTER_AESTHETIC_MAP['neutral'].label === '中性')
// ★ msg-20261225-019: 档位表 4 → 6 档 (019 新增 2 个修饰档; 既有 4 档 token 逐字不动)
check('AC1 档位表扩到 6 档', CHARACTER_AESTHETICS.length === 6)
check('AC1 新增第 4 档「棱角硬朗」(新 slug, token 非空)',
  !!getCharacterAestheticOption('angular-sharp')
  && getCharacterAestheticOption('angular-sharp')!.label === '棱角硬朗'
  && ANGULAR.length > 0)
check('AC1 每档都带 label / hint / tokens / keywords / conflictWords / dimensions 六个字段',
  CHARACTER_AESTHETICS.every(t => typeof t.label === 'string' && typeof t.hint === 'string'
    && typeof t.tokens === 'string' && Array.isArray(t.keywords)
    && Array.isArray(t.conflictWords) && Array.isArray(t.dimensions)))
check('AC1 维度词表 ≤6 维 (棱角/柔和/粗粝/通透/异化/沧桑)',
  AESTHETIC_DIMENSIONS.length === 6
  && AESTHETIC_DIMENSIONS.map(d => d.label).sort().join(',') === '通透,异化,沧桑,粗粝,柔和,棱角'.split(',').sort().join(','),
  AESTHETIC_DIMENSIONS.map(d => d.label))

// ══════════════════════════════════════════════════════════════════════════
// [B] AC2 · 新档 token 文案满足 C6 五条硬约束
// ══════════════════════════════════════════════════════════════════════════
group('B AC2 新档 token 文案: C6 五条硬约束')

const sentences = ANGULAR.split(/\.\s+/).map(s => s.trim()).filter(Boolean)
check('AC2 ① 不写发色 / 瞳色',
  !/\b(hair|colou?r|blonde|brunette|brown hair|black hair|eyes? colour?|iris|pupil)\b/i.test(ANGULAR), ANGULAR)
check('AC2 ② 不写年龄数字',
  !/\b(age|aged|years? old|young|elderly|teen|child)\b/i.test(ANGULAR) && !/\d/.test(ANGULAR), ANGULAR)
// ★ msg-20261224-008 (AC4): 形状·结构词黑名单【加固】—— 007 的版本只拦了 bone structure /
//   cheekbone / face shape / jawline 一类, 把 contours / outline / silhouette / relief / structure
//   漏过去了 ⇒ 第 1 句的 contours / sculptural relief 混过机械校验。
//   ⇒ 这里把【定义形状·骨相·结构】的同类词全列上, 并加一条【hint 不许承诺骨相/气质】的断言。
const SHAPE_WORDS = [
  'contour', 'outline', 'silhouette', 'relief', 'structure', 'sculptural', 'shape', 'shaped',
  'bone', 'jawline', 'jaw line', 'cheekbone', 'cheek bone', 'angular jaw', 'square jaw',
  'facial features', 'facial bone', 'profile',
]
const shapeHits = SHAPE_WORDS.filter(w => ANGULAR.toLowerCase().includes(w))
check('AC2 ③ 不与 face 维同义 (一个形状/骨相/结构词都不出现)',
  shapeHits.length === 0, { shapeHits, ANGULAR })
check('AC2 ④ ≤3 句', sentences.length <= 3, sentences.length)
check('AC2 ④ 一句一维 (每句都对应一个维度, 且维度不重复)',
  sentences.length === getCharacterAestheticOption('angular-sharp')!.dimensions.length
  && new Set(getCharacterAestheticOption('angular-sharp')!.dimensions.map(d => d.dim)).size === sentences.length)
check('AC2 ⑤ 不含画风词',
  !styleConflictWordList().some(w => w && ANGULAR.toLowerCase().includes(String(w).toLowerCase())))
check('AC2 ⑤ 不含情绪 / 气质词',
  !/\b(seductive|melancholic|elegant|haunting|cold|stoic|regal|fierce|gentle)\b/i.test(ANGULAR), ANGULAR)
check('AC2 ⑤ 不含否定句',
  !/\b(no|not|without|avoid|never)\b/i.test(ANGULAR), ANGULAR)
check('AC2 新档每个维度句都能在 token 里逐字找到 (降权才删得动)',
  getCharacterAestheticOption('angular-sharp')!.dimensions.every(d => ANGULAR.includes(d.sentence)))

// ★ msg-20261224-008 (AC2/AC3): hint 口径 —— 不承诺骨相 / 不含气质情绪词 / 写明两个维度
const ANGULAR_HINT = getCharacterAestheticOption('angular-sharp')!.hint || ''
check('AC2 hint 不承诺骨相、也不含气质/情绪词 (C6⑤ + 008 裁决)',
  !/(骨相|气质|冷硬|情绪|氛围|性感|冷艳|英气|狠戾)/.test(ANGULAR_HINT), ANGULAR_HINT)
check('AC3 hint 写明该档同时含【棱角】与【粗粝质感】两个维度',
  ANGULAR_HINT.includes('棱角') && ANGULAR_HINT.includes('粗粝'), ANGULAR_HINT)
check('AC2 hint 只讲渲染/质感层面 (有渲染或质感类措辞)',
  /(渲染|光影|质感|材质|影调)/.test(ANGULAR_HINT), ANGULAR_HINT)
check('AC3 label 保持『棱角硬朗』+ 维度映射仍是 棱角→句1 / 粗粝→句2',
  getCharacterAestheticOption('angular-sharp')!.label === '棱角硬朗'
  && getCharacterAestheticOption('angular-sharp')!.dimensions.map(d => d.dim).join(',') === 'angular,rugged')
check('AC3 第 1 句只讲渲染与光影 (不定义形状) —— 后端不再出现 contours / relief 这类词',
  !/(contour|outline|silhouette|relief|structure|sculptural)/i.test(ANGULAR))

// ══════════════════════════════════════════════════════════════════════════
// [C] AC5 · 解析顺序: v2 → 旧列 → neutral (存量零回归)
// ══════════════════════════════════════════════════════════════════════════
group('C AC5 解析顺序 + 存量零回归')

check('AC5 有 v2 ⇒ 用 v2', resolveAestheticTierSlug('angular-sharp', 'east-asian') === 'angular-sharp')
check('AC5 没 v2 ⇒ 走旧列 (存量剧集逐字一致)',
  resolveAestheticTierSlug(null, 'east-asian') === 'east-asian'
  && resolveAestheticTierSlug('', 'western') === 'western')
check('AC5 v2 与旧列都没有 ⇒ neutral',
  resolveAestheticTierSlug(null, null) === 'neutral' && resolveAestheticTierSlug('bogus', null) === 'neutral')
check('AC5 旧列的解析结果与改动前逐字一致 (老口径 token 一个字没变)',
  getCharacterAestheticTokens(resolveAestheticTierSlug(null, 'east-asian')) === EA)

// ══════════════════════════════════════════════════════════════════════════
// [D] AC3 · video prompt 含当前档 token (走 A0 注入链路)
// ══════════════════════════════════════════════════════════════════════════
group('D AC3 注入链路: image / video 两侧都带当前档 token')

const VIDEO_NEW_FORMAT = [
  'subject_definitions:',
  '<Subject 1> is the young woman in a pale silk robe.',
  '',
  'detailed_description:',
  'The shot opens on a night alley.',
  '',
  'overall_soundscape:',
  'Night wind.',
  '',
  'non_diegetic_music:',
  'N/A',
].join('\n')

const vidAngular = injectAestheticIntoVideoPrompt(VIDEO_NEW_FORMAT, ANGULAR, [WANG])
check('AC3 video prompt 含当前档 token (H3 新格式)',
  vidAngular.injected && vidAngular.text.includes(ANGULAR), vidAngular.reason)
check('AC3 H3 四段结构逐字保留',
  ['subject_definitions:', 'detailed_description:', 'overall_soundscape:', 'non_diegetic_music:']
    .every(h => vidAngular.text.includes(h)))
const vidOld = injectAestheticIntoVideoPrompt('角色外观 —— 王生(外貌:二十二三岁 | 鹅蛋脸)', ANGULAR, [WANG])
check('AC3 video prompt 含当前档 token (老格式)', vidOld.injected && vidOld.text.includes(ANGULAR), vidOld.reason)
const imgAngular = ensureAestheticTokensInShotPrompt('镜头标题：夜巷；画面描述：女子走过；角色：王生；王生外貌:二十二三岁 | 鹅蛋脸', ANGULAR, [WANG])
check('AC3 image prompt 含当前档 token', imgAngular.injected && imgAngular.text.includes(ANGULAR), imgAngular.reason)

// ══════════════════════════════════════════════════════════════════════════
// [E] AC3(续) · 非人豁免: image + video 两侧都不含档 token (一字不动)
// ══════════════════════════════════════════════════════════════════════════
group('E 非人豁免: image + video 两侧都不含档 token')

const vidNonHuman = injectAestheticIntoVideoPrompt(VIDEO_NEW_FORMAT, ANGULAR, [HUAPIN])
check('非人角色 ⇒ video prompt 一个字节都不改',
  vidNonHuman.text === VIDEO_NEW_FORMAT && !vidNonHuman.injected
  && vidNonHuman.reason === 'all-characters-non-human', vidNonHuman.reason)
const imgNonHuman = ensureAestheticTokensInShotPrompt('镜头标题：夜巷；角色：画皮女；画皮女外貌:翠色鬼面', ANGULAR, [HUAPIN])
check('非人角色 ⇒ image prompt 一个字节都不改',
  imgNonHuman.text === '镜头标题：夜巷；角色：画皮女；画皮女外貌:翠色鬼面' && !imgNonHuman.injected)
const mixed = injectAestheticIntoVideoPrompt('角色外观 —— 画皮女(外貌:翠色鬼面)；画皮女背对镜头', ANGULAR, [HUAPIN])
check('混合镜 ⇒ 非人那一段逐字保留 (不注 token)', !mixed.text.includes(ANGULAR), mixed.reason)

// ══════════════════════════════════════════════════════════════════════════
// [F] AC8 · 轻量降权: note 命中某维 ⇒ 只删那一维那一句
// ══════════════════════════════════════════════════════════════════════════
group('F AC8 轻量降权: 只删命中维那一句, 其余保留')

const eastAsian = getCharacterAestheticOption('east-asian')!
const hitSoft = detectDimensionHits('五官再柔和一点', eastAsian)
check('AC8 note 命中『柔和』维', hitSoft.includes('soft'), hitSoft)
check('AC8 note 命中『通透』维', detectDimensionHits('皮肤要通透干净', eastAsian).includes('clear'))
check('AC8 note 没命中任何维 ⇒ 不降权', detectDimensionHits('眼神有点疲惫', eastAsian).length === 0)

const downweighted = composeTierTokens(eastAsian, '五官再柔和一点')
check('AC8 降权后只少了『柔和』那一句 (soft jawline)',
  !downweighted.tokens.includes('soft jawline')
  && downweighted.tokens.includes('East Asian facial features')
  && downweighted.tokens.includes('smooth skin texture')
  && downweighted.tokens.includes('almond-shaped eyes')
  && downweighted.tokens.includes('black or dark brown hair'), downweighted.tokens)
check('AC8 降权后 token 仍是完整的正向描述 (没有留下悬空逗号)',
  !/,,\s/.test(downweighted.tokens) && !/,\s*$/.test(downweighted.tokens), downweighted.tokens)
const downweighted2 = composeTierTokens(eastAsian, '皮肤要通透干净')
check('AC8 命中『通透』⇒ 只删 smooth skin texture',
  !downweighted2.tokens.includes('smooth skin texture')
  && downweighted2.tokens.includes('soft jawline')
  && downweighted2.tokens.includes('almond-shaped eyes'), downweighted2.tokens)
check('AC8 显式替代 (AC9 的按钮) 也只删那一句',
  composeTierTokens(eastAsian, '随便写点什么', ['soft']).tokens === downweighted.tokens)
check('AC8 删句工具: 删中间那句不留悬空分隔符',
  dropSentences('a, b, c', ['b']).tokens === 'a, c', dropSentences('a, b, c', ['b']).tokens)
check('AC8 删句工具: 删最后一句也不留悬空逗号',
  dropSentences('a, b, c', ['c']).tokens === 'a, b', dropSentences('a, b, c', ['c']).tokens)

// ══════════════════════════════════════════════════════════════════════════
// [G] AC7 · note 是剧级 ⇒ 整条 prompt 只拼一次 (M2)
// ══════════════════════════════════════════════════════════════════════════
group('G AC7/M2 note 拼接口径: 整条 prompt 只拼一次, 且在档位 token 之后')

const NOTE_EN = 'a colder gaze and a harder jawline'
const withNote = ensureAestheticTokensInShotPrompt('镜头标题：夜巷；角色：王生；王生外貌:二十三岁', EAST_ASIAN_TOKENS(), [WANG], NOTE_EN)
function EAST_ASIAN_TOKENS() { return EA }
check('AC7 note 在最终 prompt 里只出现一次',
  (withNote.text.match(/character note: /g) || []).length === 1, withNote.text)
check('AC7 note 拼在档位 token 之后',
  withNote.text.indexOf('character appearance:') < withNote.text.indexOf('character note:'))
check('AC7 档位 token 与 note 都在最终 prompt 里',
  withNote.text.includes(EA) && withNote.text.includes(NOTE_EN))
const vidNote = injectAestheticIntoVideoPrompt(VIDEO_NEW_FORMAT, EA, [WANG], NOTE_EN)
check('AC7 video 侧 note 也只拼一次',
  (vidNote.text.match(/Character note:/g) || []).length === 1, vidNote.text)
check('AC7 中性档 (无档位 token) + 只有 note ⇒ note 仍然生效',
  ensureAestheticNoteInPrompt('镜头标题：夜巷；角色：王生', [WANG], NOTE_EN).text.includes(NOTE_EN))
check('AC7 无人镜 ⇒ note 不拼 (不凭空塞人物描述)',
  ensureAestheticNoteInPrompt('镜头标题：空屋；画面中没有人物', [], NOTE_EN).text === '镜头标题：空屋；画面中没有人物')

// ══════════════════════════════════════════════════════════════════════════
// [H] AC9 · 冲突词只警告, 不自动剥词 (用户原文不被后端改写)
// ══════════════════════════════════════════════════════════════════════════
group('H AC9 冲突词: 只警告, 绝不自动剥词')

const USER_TEXT = '二次元风格，眼神很冷'
check('AC9 命中画风冲突词会被列出来', detectConflictWords(USER_TEXT, styleConflictWordList()).length > 0)
check('AC9 冲突词检测【不改】用户原文 (纯检测)',
  detectConflictWords(USER_TEXT, styleConflictWordList()).length > 0 && USER_TEXT === '二次元风格，眼神很冷')
check('AC9 冲突词集合来自画风 conflictWords 全集 (只读复用)',
  styleConflictWordList().includes('二次元') && styleConflictWordList().length > 10)
const compWithConflict = buildComposition({
  tierSlug: 'east-asian', note: USER_TEXT, noteEnglish: NOTE_EN, noteStatus: 'ok',
  blacklist: styleConflictWordList(),
})
check('AC9 拼接结果里的冲突词只出现在警告字段里 (不删用户的话)',
  compWithConflict.conflictHits.length > 0
  && compWithConflict.finalComposition.includes(NOTE_EN), compWithConflict)

// ══════════════════════════════════════════════════════════════════════════
// [I] AC6 · note 指纹: 原文改了 ⇒ 旧译文自动失效 (绝不塞中文)
// ══════════════════════════════════════════════════════════════════════════
group('I AC6 note 指纹: 存时翻一次 + 原文改了旧译文失效')

const NOTE_CN = '眼神再冷一点'
const stored = encodeNoteTranslation(NOTE_CN, NOTE_EN)
check('AC6 译文带原文指纹头', stored.startsWith('fp:') && stored.includes('fp:' + noteFingerprint(NOTE_CN)))
check('AC6 指纹一致 ⇒ 译文生效', decodeNoteTranslation(stored, NOTE_CN).status === 'ok'
  && decodeNoteTranslation(stored, NOTE_CN).english === NOTE_EN)
check('AC6 原文改了 ⇒ 旧译文失效 (整条 note 不生效)',
  decodeNoteTranslation(stored, NOTE_CN + '，下颌更硬').status === 'stale'
  && decodeNoteTranslation(stored, NOTE_CN + '，下颌更硬').english === null)
check('AC6 还没翻出来 / 翻译失败 ⇒ note 不生效 (不塞中文)',
  decodeNoteTranslation(null, NOTE_CN).status === 'pending'
  && decodeNoteTranslation(null, NOTE_CN).english === null)
check('AC6 没写 note ⇒ 无需翻译', decodeNoteTranslation(null, null).status === 'none')
check('AC6 note 的拼句式是英文 (绝不塞中文原文)',
  buildNoteClause(NOTE_EN) === ', character note: ' + NOTE_EN
  && !buildNoteClause(NOTE_EN).includes(NOTE_CN))

// ══════════════════════════════════════════════════════════════════════════
// [J] AC11 · 立绘链路兜底 (A0 只覆盖镜头图 + 视频两条, 立绘是第三条)
// ══════════════════════════════════════════════════════════════════════════
group('J AC11 立绘链路: 尾部兜底注入')

const washedPortrait = 'A young woman in a pale silk robe, neutral studio backdrop, full body'
const ensuredPortrait = ensurePortraitAestheticTokens(washedPortrait, EA, false, '王生')
check('AC11 立绘 prompt 被 LLM 洗掉 token ⇒ 兜底补回',
  ensuredPortrait.injected && ensuredPortrait.text.includes(EA), ensuredPortrait.reason)
check('AC11 立绘兜底补的是【最后一句】(在尾部)',
  ensuredPortrait.text.indexOf('character appearance:') > washedPortrait.length - 5)
check('AC11 立绘 token 还在 ⇒ 不重复注入',
  ensurePortraitAestheticTokens(`${washedPortrait}, ${EA}`, EA, false, '王生').injected === false)
check('AC11 非人角色 ⇒ 立绘不注入 (豁免一字不动)',
  ensurePortraitAestheticTokens(washedPortrait, EA, true, '画皮女').injected === false
  && ensurePortraitAestheticTokens(washedPortrait, EA, true, '画皮女').text === washedPortrait)
const portraitSrc = readSrc('backend/src/routes/characters.ts')
check('AC11 立绘链路接上了兜底 (在送给 provider 之前)',
  portraitSrc.includes('ensurePortraitAestheticTokens') && portraitSrc.includes('character-aesthetic-token-appended'))

// ══════════════════════════════════════════════════════════════════════════
// [K] AC3 · 选项单一事实源 + 加列 + 落库口径
// ══════════════════════════════════════════════════════════════════════════
group('K AC3/AC4 选项单一事实源 + 三列 + 落库口径')

check('AC3 有 GET /api/v1/character-aesthetics 路由',
  existsSync(resolve(ROOT, 'backend/src/routes/character-aesthetics.ts'))
  && readSrc('backend/src/routes/character-aesthetics.ts').includes("app.get('/'")
  && readSrc('backend/src/index.ts').includes("api.route('/character-aesthetics', characterAesthetics)"))
check('AC3 前端不再硬编码档位表',
  !readSrc('frontend/app/composables/useCharacterAesthetics.ts').includes('east-asian')
  && !readSrc('frontend/app/composables/useCharacterAesthetics.ts').includes("'东亚脸'"))
const schemaSrc = readSrc('backend/src/db/schema.ts')
check('AC4 三列已加进 schema',
  schemaSrc.includes("character_aesthetic_v2") && schemaSrc.includes("character_aesthetic_note")
  && schemaSrc.includes("character_aesthetic_note_en"))
const dbSrc = readSrc('backend/src/db/index.ts')
check('AC4 走既有 ensureColumn 幂等机制 (启动期补列, 存量行不回填)',
  dbSrc.includes("ensureColumn('dramas', 'character_aesthetic_v2', 'TEXT')")
  && dbSrc.includes("ensureColumn('dramas', 'character_aesthetic_note', 'TEXT')")
  && dbSrc.includes("ensureColumn('dramas', 'character_aesthetic_note_en', 'TEXT')"))
check('AC4 留了可回滚脚本',
  existsSync(resolve(ROOT, 'backend/src/db/migrations/manual-2026-12-24-character-aesthetic-v2.sql'))
  && readSrc('backend/src/db/migrations/manual-2026-12-24-character-aesthetic-v2.sql').includes('DROP COLUMN'))
const dramaSrc = readSrc('backend/src/routes/dramas.ts')
check('AC6 保存时翻一次 (异步: 保存立即回, 后台翻完回填)',
  dramaSrc.includes('translateAestheticNote') && dramaSrc.includes('aesthetic-note-translated'))
check('AC6 翻译失败 ⇒ note 整条不生效 + 明示可重试',
  dramaSrc.includes('aesthetic-note-translate-failed') && dramaSrc.includes('绝不塞中文原文'))
const imagesSrc = readSrc('backend/src/routes/images.ts')
const videoSrc = readSrc('backend/src/services/video-generation.ts')
check('AC7 image 侧走生成期注入 (落库 prompt 不掺 token)',
  imagesSrc.includes('resolveDramaAestheticBundle') && imagesSrc.includes('ensureAestheticTokensInShotPrompt'))
check('AC7 video 侧走生成期注入 (落在请求发出前)',
  videoSrc.includes('resolveDramaAestheticBundle') && videoSrc.includes('injectAestheticIntoVideoPrompt')
  && videoSrc.indexOf('injectAestheticIntoVideoPrompt') < videoSrc.indexOf('const { url, method, headers, body, fallbackReason } = built'))
check('AC7 落库的 prompt 一个字不动 (只改生成期: 两个文件都不写 prompt 列)',
  !/\.set\(\{[^}]*\b(imagePrompt|videoPrompt)\b/.test(imagesSrc)
  && !/\.set\(\{[^}]*\b(imagePrompt|videoPrompt)\b/.test(videoSrc))

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
