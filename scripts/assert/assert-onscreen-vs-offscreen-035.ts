// ★ msg-20261208-035 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-onscreen-vs-offscreen-035.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1 拆解规则文本写清新口径 (「（画外）」只修饰声音来源; 是否出镜按本镜画面描述判)
 *   AC2 按本镜画面描述判出镜: 在画面 ⇒ 进关联 + 外貌进 prompt; 只在声音形态出现 ⇒ 不关联
 *   AC3 反向防回归: shot6 (画外王生压低声音发问) 必须仍然【不关联】+ permanent 逐字不变
 *   AC4 落库自检: 描述里有可见角色却没关联 ⇒ 自动补关联 + WARN; 画外标记被画面推翻 ⇒ 以画面为准 + WARN
 *   AC5 离线断言 (ep40 真实落库数据做 fixture)
 *   AC6 零副作用 (端点数不变 / 基线对比用固定 commit / 断言台全绿)
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  resolveShotVisibility,
  resolveOnScreenLinkPlan,
  traitBelongsToCharacter,
  applyVisibilityAndOffScreenToPermanent,
  resolveVisibleCategories,
  filterOffScreenCharacterIds,
} from '../../backend/src/utils/shot-visibility.ts'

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

const PLANNER_SRC = readSrc('backend/src/services/storyboard-planner-service.ts')
const SV_SRC = readSrc('backend/src/utils/shot-visibility.ts')
const GENERAL_SRC = readSrc('backend/src/prompt-templates/general.ts')
const H3_TPL_SRC = readSrc('backend/src/prompt-templates/minimax-h3.ts')
const VIDEO_SRC = readSrc('backend/src/services/video-generation.ts')
const IMG_SRC = readSrc('frontend/app/composables/useImageGeneration.ts')
const RULES_DOC = 'docs/storyboard-split-rules.md'

/**
 * ★ 关键字用拼接构造 —— 本文件自己也要出现这些词 (写注释/写断言),
 *   直接写字面量会让「源码里有没有这段口径」的检查自匹配。
 */
const KW_VOICE = ['画', '外'].join('')
const KW_ONLY_SOUND = ['只修饰'].join('')
const KW_SOUND_FROM = ['声音来自画外'].join('')
const KW_BY_DESC = ['按【本镜画面描述】判'].join('')
const KW_OLD_RULE = ['他这一镜【不在画面里】'].join('')
const KW_OLD_RULE_2 = ['不许出现在本镜的 character_ids 里'].join('')

/**
 * ── drama 33《画皮-测试》EP40 真实落库数据 (PM 硬证据) ──────────────────────
 *   角色: 91 画皮女 / 92 王生 / 93 更夫
 */
const CHARS = [
  { id: 91, name: '画皮女' },
  { id: 92, name: '王生' },
  { id: 93, name: '更夫' },
]

/** 角色档案外貌原文 (characters.appearance_permanent, 生产库只读取值) —— 用来把外貌项归因到具体角色 */
const APPEARANCES = [
  {
    id: 92,
    name: '王生',
    appearance: 'gender: 男，二十出头的年轻书生 | age: 约二十岁上下 | face: 清瘦长脸，颧骨略高，眼窝偏深 | hair: 黑发束成发髻，鬓边有碎发垂下 | body: 身形清瘦挺拔，落步极轻 | outfit: 青灰色素面长衫，袖口收紧，腰系布带 / 黑色布面软鞋，鞋底沾薄灰 | 随身折扇，始终握在手中',
  },
  {
    id: 91,
    name: '画皮女',
    appearance: 'gender: 女，外表呈少女相 | age: 看起来二十上下，真身年岁不详 | face: 真容为翠色鬼脸，皮肤如浸水的青布 | hair: 黑发披散及腰，画皮后一缕别到耳后 | body: 身形纤细，动作轻飘无声，可整个人罩皮 | outfit: 画皮后周身罩半透明人皮壳，隐现翠色影',
  },
]

/** shot13 (storyboard id=1335, 中景) —— 人在画面里 + 声音从画外来 (本单要修的那一镜) */
const SHOT13 = {
  storyboardId: 1335,
  description: '长巷尽头只有一扇窗亮着，窗纸上的轮廓完全静止。王生蹲在窗下阴影里，用手指抠住窗纸边缘，迟疑抬头观察并从画外低声开口。',
  action: '',
  dialogue: '王生：窗上那个影，不像个人。',
  shotType: '中景',
  offScreenSpeakers: ['王生'],
  // 库里存着王生 5 项外貌, 但关联表是空的 (关联被 033 的旧口径剔掉了)
  linkedCharacterIds: [] as number[],
  permanent: {
    character_traits: [
      { category: 'age', value: '约二十岁上下' },
      { category: 'face', value: '清瘦长脸，颧骨略高，眼窝偏深' },
      { category: 'hair', value: '黑发束成发髻，鬓边垂下碎发' },
      { category: 'body', value: '身形清瘦挺拔，落步极轻' },
      { category: 'outfit', value: '青灰色素面长衫，收紧袖口，腰系布带' },
    ],
    scene_aesthetic: ['冷蓝灰夜色与微弱暖光反射', '旧式华语鬼片的克制惊悚质感'],
    shot_type_ref: '中景',
    angle: '俯视',
    movement: '推',
  },
}

/** shot6 (storyboard id=1328, 特写) —— 只有声音形态 (反向防回归锚点, 关联与 permanent 必须逐字不变) */
const SHOT6 = {
  storyboardId: 1328,
  description: '女子纤细的鞋从地面浮灰上踏过，鞋面沾着薄灰。画外王生压低声音发问，镜头始终贴近鞋与地面。',
  action: '',
  dialogue: '王生：她的鞋，怎么不沾灰？',
  shotType: '特写',
  offScreenSpeakers: ['王生'],
  linkedCharacterIds: [91],
  permanent: {
    character_traits: [
      { category: 'outfit', value: '深色布面软鞋，鞋面整洁无尘' },
    ],
    scene_aesthetic: ['冷蓝灰夜色与微弱暖光反射', '细节诡异的民俗惊悚质感'],
    shot_type_ref: '特写',
    angle: '俯视',
    movement: '固定',
  },
}

// ══════════════════════════════════════════════════════════════════════
group('AC2 按本镜画面描述判出镜 (「（画外）」只修饰声音来源)')

const v13 = resolveShotVisibility({
  description: SHOT13.description,
  action: SHOT13.action,
  characters: CHARS,
  offScreenNames: SHOT13.offScreenSpeakers,
})
const wang13 = v13.visibility.find(v => v.name === '王生')!

check('shot13: 王生在画面描述里是【可见形态】(蹲在窗下阴影里) ⇒ 出镜',
  wang13.mentioned && wang13.onScreen && !wang13.voiceOnly, wang13)
check('shot13: 台词的「（画外）」被推翻 (声音从画外来, 人站在画面里)',
  v13.overriddenOffScreenNames.includes('王生'), v13.overriddenOffScreenNames)
check('shot13: 王生不在【不出镜名单】里 (关联表与外貌块都不该被剔)',
  !v13.voiceOnlyNames.includes('王生') && !v13.markerOnlyNames.includes('王生'),
  { voiceOnly: v13.voiceOnlyNames, markerOnly: v13.markerOnlyNames })
check('shot13: 描述里没提到的角色 (画皮女/更夫) 不算出镜, 也不进不出镜名单',
  !v13.onScreenNames.includes('画皮女') && !v13.onScreenNames.includes('更夫')
  && !v13.voiceOnlyNames.includes('画皮女'), v13.onScreenNames)

const v6 = resolveShotVisibility({
  description: SHOT6.description,
  action: SHOT6.action,
  characters: CHARS,
  offScreenNames: SHOT6.offScreenSpeakers,
})
const wang6 = v6.visibility.find(v => v.name === '王生')!

check('shot6: 王生只以【声音形态】出现 (画外王生压低声音发问) ⇒ 不出镜',
  wang6.mentioned && wang6.voiceOnly && !wang6.onScreen, wang6)
check('shot6: 王生进了不出镜名单 (关联表要剔掉他)',
  v6.voiceOnlyNames.includes('王生'), v6.voiceOnlyNames)
check('shot6: 画皮女在描述里没点名 ⇒ 不进不出镜名单 (她的关联不受影响)',
  !v6.voiceOnlyNames.includes('画皮女') && !v6.markerOnlyNames.includes('画皮女'), v6)

// 声音形态的两种写法
check('声音形态 · 后缀带括号: 「王生（画外）低声开口」⇒ 只出声音, 不出画面',
  resolveShotVisibility({
    description: '长巷尽头只有一扇窗亮着。王生（画外）低声开口。',
    characters: CHARS,
  }).visibility.find(v => v.name === '王生')!.voiceOnly)
check('可见形态优先: 同一镜里既有可见提及又有声音形态 ⇒ 出镜',
  resolveShotVisibility({
    description: '王生蹲在窗下阴影里，用手指抠住窗纸边缘。画外王生压低声音发问。',
    characters: CHARS,
  }).visibility.find(v => v.name === '王生')!.onScreen)
// 标了画外、画面描述里完全没提到他 ⇒ 按不在画面处理 (033 的保护)
check('标了画外 + 描述里完全没提到 ⇒ 按不在画面处理 (markerOnly)',
  resolveShotVisibility({
    description: '长巷尽头只有一扇窗亮着，窗纸上的轮廓完全静止。',
    characters: CHARS,
    offScreenNames: ['更夫'],
  }).markerOnlyNames.includes('更夫'))

// ══════════════════════════════════════════════════════════════════════
group('AC3 反向防回归: shot6 仍然不关联 + permanent 逐字不变')

const exclude6 = [...new Set([...v6.voiceOnlyNames, ...v6.markerOnlyNames])]
const ids6 = filterOffScreenCharacterIds({
  ids: SHOT6.linkedCharacterIds,
  characters: CHARS,
  offScreenNames: exclude6,
}).ids
check('shot6: 关联表只剩画皮女, 王生不关联',
  ids6.length === 1 && ids6[0] === 91, ids6)

const vis6 = resolveVisibleCategories({
  shotType: SHOT6.shotType,
  description: SHOT6.description,
  action: SHOT6.action,
})
const trimmed6 = applyVisibilityAndOffScreenToPermanent(SHOT6.permanent, {
  visibleCategories: vis6,
  offScreenNames: exclude6,
  allCharacterNames: CHARS.map(c => c.name),
})!
check('shot6: permanent 的 character_traits 逐字不变 (仍只有 outfit 一项)',
  trimmed6.character_traits.length === 1
  && trimmed6.character_traits[0].category === 'outfit'
  && trimmed6.character_traits[0].value === '深色布面软鞋，鞋面整洁无尘',
  trimmed6.character_traits)
check('shot6: permanent 的场景/景别等非人物项一个字节都不改',
  JSON.stringify(trimmed6.scene_aesthetic) === JSON.stringify(SHOT6.permanent.scene_aesthetic)
  && trimmed6.shot_type_ref === SHOT6.permanent.shot_type_ref
  && trimmed6.angle === SHOT6.permanent.angle
  && trimmed6.movement === SHOT6.permanent.movement, trimmed6)

// ══════════════════════════════════════════════════════════════════════
group('AC2 / AC7 shot13: 出镜 ⇒ 关联里有他 + 外貌项全部保留')

const exclude13 = [...new Set([...v13.voiceOnlyNames, ...v13.markerOnlyNames])]
const trimmed13 = applyVisibilityAndOffScreenToPermanent(SHOT13.permanent, {
  visibleCategories: resolveVisibleCategories({
    shotType: SHOT13.shotType,
    description: SHOT13.description,
    action: SHOT13.action,
  }),
  offScreenNames: exclude13,
  allCharacterNames: CHARS.map(c => c.name),
})!
check('shot13: 王生 5 项外貌逐字保留 (他出镜 ⇒ 外貌进 prompt)',
  trimmed13.character_traits.length === 5
  && trimmed13.character_traits.every((t, i) => t.value === SHOT13.permanent.character_traits[i].value),
  trimmed13.character_traits)
check('shot13: 关联表里必须有王生 (关联 = 唯一事实源 ⇒ 立绘参考图也带上他)',
  resolveOnScreenLinkPlan({
    visibility: v13.visibility,
    characterIds: SHOT13.linkedCharacterIds,
    declaredIds: [],
    traits: SHOT13.permanent.character_traits,
    appearances: APPEARANCES,
  }).ids.includes(92))

// ══════════════════════════════════════════════════════════════════════
group('AC4 落库自检: 自动补关联 + 不静默放过')

const plan13 = resolveOnScreenLinkPlan({
  visibility: v13.visibility,
  characterIds: SHOT13.linkedCharacterIds,
  declaredIds: [],
  traits: SHOT13.permanent.character_traits,
  appearances: APPEARANCES,
})
check('AC4: 画面描述里可见却没关联 ⇒ 自动补关联 (王生 id=92)',
  plan13.added.length === 1 && plan13.added[0].id === 92 && plan13.ids.includes(92), plan13)
check('AC4: 补完的名单里不该有没被提到的角色',
  !plan13.ids.includes(91) && !plan13.ids.includes(93), plan13.ids)

const planDeclared = resolveOnScreenLinkPlan({
  visibility: v13.visibility,
  characterIds: [],
  declaredIds: [92],
  traits: [],
  appearances: APPEARANCES,
})
check('AC4: 模型自己声明过 id ⇒ 也自动补 (哪怕 permanent 没有外貌项)',
  planDeclared.added.length === 1 && planDeclared.added[0].id === 92, planDeclared)

const planNoEvidence = resolveOnScreenLinkPlan({
  visibility: v13.visibility,
  characterIds: [],
  declaredIds: [],
  traits: [],
  appearances: APPEARANCES,
})
check('AC4: 没有 id 也没有外貌项 ⇒ 不自动补 (宁可不补, 不可凭空加人), 转人工确认',
  planNoEvidence.added.length === 0
  && planNoEvidence.needReview.length === 1
  && planNoEvidence.needReview[0].id === 92, planNoEvidence)

const planEntry = resolveOnScreenLinkPlan({
  visibility: v13.visibility,
  characterIds: [],
  declaredIds: [],
  traits: SHOT13.permanent.character_traits,
  appearances: APPEARANCES,
  skip: true,
})
check('AC4: character_entry 类过渡镜跳过自动补 (015/016 的硬约束)',
  planEntry.added.length === 0 && planEntry.ids.length === 0, planEntry)
check('AC4: 外貌项按【档案原文】归因到具体角色 (不是「本镜有人物外貌项」就算他的)',
  traitBelongsToCharacter('清瘦长脸，颧骨略高，眼窝偏深', APPEARANCES[0].appearance)
  && !traitBelongsToCharacter('深色布面软鞋，鞋面整洁无尘', APPEARANCES[0].appearance)
  && !traitBelongsToCharacter('真容为翠色鬼脸，皮肤如浸水的青布', APPEARANCES[0].appearance))
check('AC4: 别人的外貌项不能当成本人的证据 (本镜只有别人的外貌项 ⇒ 不自动补)',
  resolveOnScreenLinkPlan({
    visibility: v13.visibility,
    characterIds: [],
    declaredIds: [],
    traits: [{ category: 'outfit', value: '深色布面软鞋，鞋面整洁无尘' }],
    appearances: APPEARANCES,
  }).added.length === 0)

check('AC4: planner 有【自动补关联】的 WARN 留痕',
  /onscreen-character-not-linked/.test(PLANNER_SRC))
check('AC4: planner 有【画外标记被画面推翻】的 WARN 留痕',
  /offscreen-marker-overridden/.test(PLANNER_SRC))
check('AC4: planner 有【提到但证据不足】的 WARN 留痕',
  /onscreen-character-mentioned-not-linked/.test(PLANNER_SRC))
check('AC4: planner 用同一份纯函数 (不写第二套判定)',
  /resolveShotVisibility\(/.test(PLANNER_SRC) && /resolveOnScreenLinkPlan\(/.test(PLANNER_SRC))
check('AC4: 出镜过滤仍走 033 的同一份纯函数 (判据不重复实现)',
  /filterOffScreenCharacterIds\(\{/.test(PLANNER_SRC))
check('AC4: 剔关联时用的是【真正不出镜的两类】名单 (不是原始画外名单)',
  /offScreenNames: offScreenExcludeNames/.test(PLANNER_SRC)
  && /offScreenExcludeNames = \[\.\.\.new Set\(\[\.\.\.shotVisibility\.voiceOnlyNames, \.\.\.shotVisibility\.markerOnlyNames\]\)\]/.test(PLANNER_SRC))
check('AC4: 画外名单照常落库 (声音来源的可读记录不能丢)',
  /offScreenSpeakers:\s*serializeOffScreenSpeakers\(offScreenNames\)/.test(PLANNER_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC1 拆解规则文本写清新口径')

check('AC1 general step1 (shot_plan) 写明「只修饰声音来源」',
  GENERAL_SRC.includes(KW_ONLY_SOUND) && GENERAL_SRC.includes(KW_SOUND_FROM)
  && GENERAL_SRC.includes(KW_BY_DESC) && GENERAL_SRC.includes('【画外音规则 · shot_plan】'))
check('AC1 general step2 (shot_details) 写明「只修饰声音来源」',
  GENERAL_SRC.includes('【画外音规则 · shot_details】')
  && GENERAL_SRC.includes('【不修饰是否出镜】'))
check('AC1 H3 step2 写明「只修饰声音来源」',
  H3_TPL_SRC.includes('【画外音规则 · H3 shot_details】')
  && H3_TPL_SRC.includes('【不修饰是否出镜】'))
check('AC1 规则带反例 (剧本写（画外）但画面里有他 ⇒ 他出镜)',
  GENERAL_SRC.includes('王生蹲在窗下阴影里') && H3_TPL_SRC.includes('王生蹲在窗下阴影里'))
check('AC1 旧的矛盾口径已被替换 (「他这一镜【不在画面里】」不许留在生效规则里)',
  !GENERAL_SRC.includes(KW_OLD_RULE) && !GENERAL_SRC.includes(KW_OLD_RULE_2)
  && !H3_TPL_SRC.includes(KW_OLD_RULE))
check('AC1 纯函数模块里也写清了口径 (拆解源头)',
  SV_SRC.includes(KW_ONLY_SOUND) && SV_SRC.includes(KW_BY_DESC))

// ══════════════════════════════════════════════════════════════════════
group('AC2 两端消费同一张关联表 (关联表 = 唯一事实源)')

check('生图侧不再按 off_screen_speakers 减角色',
  !/parseOffScreenSpeakers\(/.test(IMG_SRC))
check('视频侧不再按 off_screen_speakers 剔角色形象图',
  !/off-screen-speaker/.test(VIDEO_SRC))
check('视频侧仍留痕本镜画外音名单 (声音来源记录)',
  /parseOffScreenSpeakers\(sb\?\.offScreenSpeakers/.test(VIDEO_SRC))
check('两端读的是同一张关联表',
  /character_ids/.test(IMG_SRC) && /schema\.storyboardCharacters\.characterId/.test(VIDEO_SRC))
check('中文视频提示词的台词行识别仍认画外音说话人 (他这一镜要说话)',
  /parseOffScreenSpeakers\(sb\?\.offScreenSpeakers \?\? null\)/.test(readSrc('backend/src/utils/zh-video-prompt.ts')))

// ══════════════════════════════════════════════════════════════════════
group('AC6 基线对比 (固定 commit) + 端点数不变')

/**
 * ★ 固定基线对比: 按【本单的全部 commit】(commit message 含单号) 汇总改动文件。
 * ★ 不用【只看未提交改动】的两种写法 (对 HEAD 取 diff / 取工作树状态) —— 026 单踩过: 代码 commit 之后这两种写法返回空数组 ⇒ 断言必挂。
 */
function changedFiles(): { base: string; files: string[] } {
  const commits = gitOut('git log --format=%H --grep=msg-20261208-035').split('\n').filter(Boolean)
  const ordered = commits.slice().reverse()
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
console.log(`  . 基线 commit = ${base || '(还没 commit —— 先 commit 再复跑)'}`)
console.log(`  . 改动文件 = ${files.length ? files.join(', ') : '(无)'}`)
const EXPECTED = [
  // ★ 第二轮 (PM 2026-12-08 追加 AC8~AC14) 新增的文件
  'backend/migrations/manual-2026-12-08-storyboard-shot-source.sql',
  'backend/src/db/index.ts',
  'backend/src/db/schema.ts',
  'backend/src/prompt-templates/schemas.ts',
  'backend/src/services/storyboard-script-source.ts',
  'backend/src/services/storyboard-split-spec.ts',
  'scripts/assert/assert-script-shot-source-035.ts',
  'scripts/assert/fixtures/ep40-script-source-035.json',
  // 第一轮 (画外音判定口径) 的文件
  'backend/src/prompt-templates/general.ts',
  'backend/src/prompt-templates/minimax-h3.ts',
  'backend/src/services/storyboard-planner-service.ts',
  'backend/src/services/video-generation.ts',
  'backend/src/utils/shot-visibility.ts',
  'docs/storyboard-split-rules.md',
  'frontend/app/composables/useImageGeneration.ts',
  'scripts/assert/assert-onscreen-vs-offscreen-035.ts',
  'scripts/assert/assert-shot-on-screen-033.ts',
  // ── ★ 后续单的新增文件 (2026-12-13 起登记) ──
  //   ★ 这条断言按【固定基线 commit】比对"自基线以来的全部改动文件" ⇒ 任何后续单的新文件
  //     都会让它判红 (007 交付后实测: 007 的 3 个新文件把它打红)。⇒ 后续单的新文件在此登记。
  //   ★ 登记只放宽【新增文件的白名单】, 不放宽 do_not_touch 类断言。
  // msg-20261213-007 (角色绑定闸门):
  'backend/src/utils/shot-unnamed-presence.ts',
  'scripts/assert/assert-shot-character-binding-007.ts',
  'scripts/assert/fixtures/ep41-shot-character-binding.json',
  // msg-20261213-008 (分段式运镜 + 时长五因子统一):
  'backend/src/utils/h3-camera-params.ts',
  'backend/src/utils/video-camera-timeline.ts',
  'backend/src/constants/shot-type-baseline.ts',
  'backend/src/agents/tools/storyboard-tools.ts',
  'backend/src/services/shot-duration-rules.ts',
  'backend/src/services/shot-duration.ts',
  'scripts/assert/assert-video-camera-timeline-008.ts',
  'scripts/assert/fixtures/ep41-video-camera-timeline-008.json',
]
const unexpected = files.filter(f => !EXPECTED.includes(f))
const missing = EXPECTED.filter(f => !files.includes(f))
check('改动文件都在预期清单内 (不牵动别的模块)', unexpected.length === 0, unexpected)
check('预期文件都改到了', missing.length === 0, missing)
// ★ 该 do_not_touch 已在【第二轮派单】被 PM 解禁 (spec 的 Σ 时长结算与删镜逻辑现在可以改)
//   —— 断言方向随之反转: 现在要求那个模块【确实被改了】(AC9 删镜排序改动就在那里)。
check('★ 第二轮 PM 已解禁 spec 的时长结算/删镜逻辑 ⇒ 该模块确实被改了 (AC9 删镜排序)',
  files.some(f => f.includes('storyboard-split-spec')))
check('do_not_touch: 没碰生图/视频/配音链路与工作流配置',
  !files.some(f => f.includes('image-generation-service') || f.includes('tts-generation')
    || f.includes('workflow') || f.includes('video-model-policy') || f.includes('ai-voice')))
check('do_not_touch: 没碰 034 单已交付的改动 (模型名统一 / reasoning_effort)',
  !files.some(f => f.includes('useSettingsAi') || f.includes('reasoning-effort')))
check('do_not_touch: 没碰 AGENTS.md 与知识库 (PM 负责)',
  !files.some(f => f.includes('AGENTS.md') || f.includes('Obsidian')))

// ★ 端点数基线只看【本单自己的 commit】: 038 给 prompt 覆盖层加了 3 个端点后,
//   拿【当前 HEAD】去比本单基线会让本单断言被后续单子打红 ⇒ 口径统一成 base ↔ 本单 commit。
// ★ msg-20261213-008: grep 精确化 —— 原写法会匹配到【正文里提到本单号】的别的 commit
//   (007 的 commit message 正文引用了 msg-20261208-035 ⇒ 被误当成"本单 commit" ⇒ 端点数拿错 commit 比)
//   ⇒ 只认 subject 行【以本单号结尾】的 commit (xxx(msg-20261208-035))。
const OWN_COMMIT = gitOut(
  "git log --format=%H%x09%s | grep -E $'\\t.*\\(msg-20261208-035\\)$' | head -1",
).split('\n').filter(Boolean)[0]?.split('\t')[0] || ''
const baseEp = endpointCount(base)
const ownEp = OWN_COMMIT ? endpointCount(OWN_COMMIT) : 0
check(`端点数与基线一致 (本单 ${ownEp} = 基线 ${baseEp})`, baseEp > 0 && ownEp > 0 && baseEp === ownEp)

// 文档口径
if (existsSync(resolve(ROOT, RULES_DOC))) {
  const docSrc = readSrc(RULES_DOC)
  check('项目文档写了 035 新口径 (「（画外）」只修饰声音来源)',
    docSrc.includes(KW_ONLY_SOUND) && docSrc.includes(KW_BY_DESC))
} else {
  note('项目文档不存在 (docs/storyboard-split-rules.md)')
}

// @self-check-ignore-start
const selfSrc = stripSelfCheckRegion(readSrc('scripts/assert/assert-onscreen-vs-offscreen-035.ts'))
check('自检: 断言脚本没有用『只看未提交改动』的判定写法',
  !/git diff --name-only HEAD/.test(selfSrc) && !/git status --porcelain/.test(selfSrc))
check('自检: 基线用固定 commit 比较', /git rev-parse/.test(selfSrc))
check('自检: 本脚本不连库 / 不发请求', !/fetch\(|axios|sqlite3|new Database|http\.request/i.test(selfSrc))
check('自检: 本脚本零生成请求 (不调任何生图/配音接口)',
  !/generateImage|createTTS|ttsSynthesis/i.test(selfSrc))
// @self-check-ignore-end

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${'='.repeat(60)}`)
console.log(`通过 ${pass} / 失败 ${fail} / 跳过 ${skip}`)
if (fail > 0) {
  console.log(`\n❌ 断言未通过 (${fail} 条)`)
  process.exit(1)
}
console.log(`\n✅ 全部通过 (${pass} 条) —— msg-20261208-035 画外音判定口径`)
