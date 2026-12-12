// ★ msg-20261207-023 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-visual-style-layer1.ts
//   ★ 全部是纯函数断言 + 源码静态核对, 不连数据库 / 不调 LLM / 不生成任何图·视频·配音。零扣费。
//
// 【覆盖】
//   AC1  层 0 纯函数: 给定(剧集风格 + 组装产物) → 最终发给图片 provider 的那条提示词; 断言 a~e
//   AC2  固定尾巴【由风格预设自己声明】(加新画风 = 预设里多一条声明, 判定代码不用改), 且旧尾巴不残留
//   AC3  风格 token 前置到主体描述之前
//   AC4  禁模型自写画风词: ①模型环节有约束 ②代码层兜底只作用于风格位 ③与质量清单那套不混
//   AC5  场景图/道具图接同一套风格 token (与镜头图同一取法)
//   AC7  零扣费/零副作用 (静态: 画风层零 import / 零网络 / 零库)
//   AC9  改动范围 (静态: 视频链路未牵动 / 工作流 JSON 未动 / 四个路由都接了画风)
//
// 【数据】
//   fixtures/visual-style-layer1-023.json = drama 31《聊斋》(style=watercolor) 的生产快照 (只读导出)。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  VISUAL_STYLES,
  LEGACY_CINEMATIC_TAIL,
  isPhotorealStyle,
  LEGACY_TAIL_MARKERS,
  composeFinalImagePrompt,
  prepareStyleSlot,
  removeLegacyTail,
  resolveVisualStyle,
  splitStyleTokens,
  stripConflictingStyleWords,
  styleVocabulary,
} from '../../backend/src/utils/visual-style-prompt.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const fx = JSON.parse(readFileSync(`${here}fixtures/visual-style-layer1-023.json`, 'utf8'))
const sb = fx.storyboard
const slotEntries: string[] = sb.image_prompt_permanent.scene_aesthetic

const readSrc = (rel: string) => readFileSync(`${repoRoot}${rel}`, 'utf8')

// ══════════════════════════════════════════════════════════════════════
// [fixture] 生产快照
// ══════════════════════════════════════════════════════════════════════
group('fixture (drama 31 生产快照)')
check('drama 31 = 聊斋 / style=watercolor', fx.drama.style === 'watercolor' && fx.drama.id === 31)
check('风格位 2 条 (scene_aesthetic)', slotEntries.length === 2, slotEntries)
check('风格位含相冲画风词 "写实乡土电影风格"', /写实/.test(slotEntries[1]) && /电影风格/.test(slotEntries[1]), slotEntries[1])
check('旧链路证据: 34/34 行都带那句固定电影感尾巴', fx.production_evidence.drama31_rows_with_legacy_tail === 34)
check('旧链路证据: 场景图/道具图带水彩 token 各 0 张',
  fx.production_evidence.drama31_scene_rows_with_watercolor_token === 0
  && fx.production_evidence.drama31_prop_rows_with_watercolor_token === 0)

// ══════════════════════════════════════════════════════════════════════
// [AC1] 层 0 纯函数 (a~e)
// ══════════════════════════════════════════════════════════════════════
group('AC1 层 0 纯函数 (给定剧集风格 + 组装产物 → 最终提示词)')

const styleSrc = readSrc('backend/src/utils/visual-style-prompt.ts')
check('画风层模块零 import (⇒ 零网络 / 零库 / 零 LLM)',
  !/^\s*import\s/m.test(styleSrc)
  && !/require\(/.test(styleSrc)
  && !/\bfetch\s*\(/.test(styleSrc)
  && !/\baxios\b/.test(styleSrc)
  && !/\bdb\./.test(styleSrc))

const watercolor = resolveVisualStyle(fx.drama.style)
const wcTokens = splitStyleTokens(watercolor.shotTokens)

// ① 代码层兜底: 风格位清洗 (剥相冲画风词) —— 这一步在【喂 LLM 之前】做
const prepared = prepareStyleSlot(sb.assembled_prompt, slotEntries, fx.drama.style)
const slotIn = slotEntries.join(' | ')
const slotOut = prepared.assembled.includes('土黄与灰绿乡土') ? '土黄与灰绿乡土' : '(未命中)'
check('风格位里 "写实" 被剥掉', !/写实/.test(slotOut), slotOut)
check('风格位里 "电影风格" 被剥掉', !/电影风格/.test(slotOut), slotOut)
check('风格位里 "乡土" 等内容描述一字不少', slotOut.includes('土黄与灰绿') && slotOut.includes('乡土'), slotOut)
check('剥的范围只有风格位那一条 —— 主体其它内容一字不动',
  prepared.assembled.replace('土黄与灰绿乡土', '土黄与灰绿写实乡土电影风格') === sb.assembled_prompt
  || prepared.assembled === sb.assembled_prompt,
  { before: sb.assembled_prompt.length, after: prepared.assembled.length })

// ② 最终提示词 = 纯函数算出来的那条
const finalWatercolor = composeFinalImagePrompt({
  style: fx.drama.style,
  assetKind: 'shot',
  subject: sb.subject_after_rewrite,
})
const finalPrompt = finalWatercolor.prompt

// (a) 含该剧集风格的镜头风格 token
check('(a) 最终提示词含该剧集风格的镜头风格 token (4/4)',
  wcTokens.every((t) => finalPrompt.includes(t)), wcTokens.filter((t) => !finalPrompt.includes(t)))

// (b) 风格 token 出现在主体描述之前
const firstSubjectIdx = finalPrompt.indexOf('Shot #2')
const lastTokenIdx = Math.max(...wcTokens.map((t) => finalPrompt.indexOf(t)))
check('(b) 风格 token 全部位于主体描述之前',
  firstSubjectIdx > 0 && wcTokens.every((t) => finalPrompt.indexOf(t) < firstSubjectIdx),
  { firstSubjectIdx, lastTokenIdx })

// (c) 风格位内不出现与所选风格相冲的画风词
const wcDef = resolveVisualStyle('watercolor')
const conflictHits = wcDef.conflictWords.filter((w) => prepared.assembled.includes(w))
check('(c) 风格位内不出现相冲画风词 (realistic/cinematic/film still/photorealistic/dramatic lighting 等)',
  conflictHits.length === 0, conflictHits)

// (d) 最终提示词里的画风 token 集合 == 风格预设定义的集合 (不多不少)
const vocab = styleVocabulary()
const expectedSet = new Set<string>([
  ...splitStyleTokens(watercolor.shotTokens).map((t) => t.toLowerCase()),
  ...splitStyleTokens(watercolor.suffix).map((t) => t.toLowerCase()),
])
const actualSet = new Set<string>()
for (const v of vocab) if (finalPrompt.toLowerCase().includes(v)) actualSet.add(v)
const extraTokens = [...actualSet].filter((t) => !expectedSet.has(t))
const missingTokens = [...expectedSet].filter((t) => !actualSet.has(t))
check('(d) 最终提示词里的画风 token 集合 == 预设定义 (不多不少)',
  extraTokens.length === 0 && missingTokens.length === 0, { extraTokens, missingTokens })

// (e) 非写实/非电影感风格 → 不含那句固定电影感尾巴
check('(e) 水彩风格最终提示词不含那句固定电影感尾巴',
  !LEGACY_TAIL_MARKERS.some((m) => finalPrompt.includes(m))
  && !finalPrompt.includes(LEGACY_CINEMATIC_TAIL))

// ══════════════════════════════════════════════════════════════════════
// [AC2] 固定尾巴按风格走 + 旧尾巴不残留
// ══════════════════════════════════════════════════════════════════════
group('AC2 固定尾巴按风格预设自己声明 (加新画风 = 预设里多一条声明)')

// ★ 2026-12-07 口径修订 (PM msg-20261207-023 AC2): 尾巴的判定必须落在【风格预设自己声明】上
//   (def.suffix) —— 不是按 slug 写死白名单。加一个新画风 (例: 用户提的【邵氏】老港片电影感)
//   = 在 VISUAL_STYLES 里多一条声明, 下面这个循环与判定代码都不用回来改。
for (const def of VISUAL_STYLES) {
  const out = composeFinalImagePrompt({ style: def.slug, assetKind: 'shot', subject: sb.subject_after_rewrite })
  // ★ msg-20261207-024 组 D①: 判定按【实际追加的那条尾巴】(out.suffix) ——
  //   旧的 LEGACY_TAIL_MARKERS 判定只认那句旧电影感尾; 新增的【同风格安全尾】不是它, 用 marker 判会误报。
  const declared = Boolean(def.suffix)
  check(`${def.label}(${def.slug}): 尾巴有无 == 预设自己的声明 (声明=${declared ? '有' : '无'})`,
    out.suffix === def.suffix && Boolean(out.suffix) === declared
    && (!def.suffix || out.prompt.endsWith(def.suffix)),
    { suffix: out.suffix, declared })
}

// 当前 7 个预设的声明快照 (零回归 pin)。
// ★ 这里是【显式点名这 7 个 slug】的快照, 不是"除写实/电影感外都不带"的推断式白名单 ——
//   将来加新风格 (邵氏…) 不会让这两条失败, 因为它们只点名已有的 7 个。
// ★ msg-20261211-007 (AC3): 【固定尾巴不再无条件追加】—— 写实/电影感两个冻结风格的 suffix 置空,
//   画风观感由 shotTokens / characterTokens 承载（这两条 token 逐字未动）。
for (const slug of ['realistic', 'cinematic'] as const) {
  const def = resolveVisualStyle(slug)
  check(`${def.label}(${slug}): ★ 固定尾巴不再无条件追加 (007 AC3 ⇒ suffix 置空, 画风 token 承载观感)`,
    def.suffix === '', def.suffix)
}
// ★ msg-20261207-024 组 D① (OBS-1): 这 5 种插画风各补了一条【同风格】安全尾 (不是那句旧电影感尾) ——
//   非写实画风丢了尾会提高 content_policy_violation 命中率。
//   ★ msg-20261211-007: 新增的【聊斋怪谈】也带自己的同风格安全尾（不是那句旧电影感尾）。
for (const slug of ['anime', 'ink', 'ghibli', 'comic', 'watercolor', 'folk-horror'] as const) {
  const def = resolveVisualStyle(slug)
  check(`${def.label}(${slug}): 有一条【同风格】安全尾 (非空 + 不是那句旧电影感尾)`,
    Boolean(def.suffix) && def.suffix !== LEGACY_CINEMATIC_TAIL
    && !LEGACY_TAIL_MARKERS.some((m) => def.suffix.includes(m)),
    def.suffix)
}

// ★ 关键自证: 临时加一个"未来的电影感风格"(邵氏 老港片) —— 只加一条声明,
//   尾巴判定自动跟着走 (不用改任何判定代码), 且它带的是【它自己的尾】不是那句旧电影感尾巴。
// ★ 探针 slug 不能再叫 'shaw' —— msg-20261207-024 组 A 已把【邵氏】正式加进 VISUAL_STYLES,
//   而 resolveVisualStyle 现在是【slug 全等优先】⇒ 同 slug 的临时定义会被真定义盖掉 (探针失效)。
const shawDef = {
  slug: 'shaw_future_probe',
  label: '未来风格探针',
  hint: '口径修订里点名的未来风格 (探针)',
  keywords: ['shaw_future_probe', '未来风格探针'],
  shotTokens: 'shaw brothers vintage film aesthetic, warm tungsten lighting, 1960s Hong Kong cinema look',
  characterTokens: 'shaw brothers vintage film character portrait, 1960s Hong Kong cinema lighting',
  suffix: 'vintage Hong Kong film still, 1960s studio lighting, gentle film grain',
  photorealFamily: true,
  conflictWords: [],
}
VISUAL_STYLES.push(shawDef as (typeof VISUAL_STYLES)[number])
try {
  const shawOut = composeFinalImagePrompt({ style: 'shaw_future_probe', assetKind: 'shot', subject: sb.subject_after_rewrite })
  check('未来风格(邵氏): 只加一条声明就带上【它自己的】尾巴',
    shawOut.prompt.includes('vintage Hong Kong film still, 1960s studio lighting, gentle film grain'),
    shawOut.prompt.slice(-160))
  check('未来风格(邵氏): 不含那句旧电影感尾巴 (它声明的是自己的尾)',
    !shawOut.prompt.includes(LEGACY_CINEMATIC_TAIL)
    && !LEGACY_TAIL_MARKERS.some((m) => shawOut.prompt.includes(m)),
    shawOut.prompt.slice(-160))
  check('未来风格(邵氏): 画风 token 也跟着前置到主体描述之前',
    shawOut.prompt.indexOf('shaw brothers vintage film aesthetic')
    < shawOut.prompt.indexOf(sb.subject_after_rewrite.slice(0, 40)),
    { head: shawOut.prompt.slice(0, 120) })

  // ★ PM 2026-12-07 补充要求点名的这一条: 『我属不属于写实/电影感家族』也必须由预设自己声明。
  //   邵氏是电影感家族 ⇒ 若它被误判成【非写实】, 给模型的指令会变成"不要往写实/电影感方向带",
  //   正好把邵氏往反方向压 ⇒ 这里把它钉死: 判定看预设声明, 不看 slug。
  check('未来风格(邵氏): 属于写实/电影感家族 (由预设声明, 不是 slug 判断)',
    isPhotorealStyle('shaw_future_probe') === true, { photoreal: isPhotorealStyle('shaw_future_probe') })
} finally {
  VISUAL_STYLES.pop()
}

// 现有 7 个预设的写实家族判定 (零回归 pin): 写实/电影感 = 是; 其余 5 种 = 否。
for (const [slug, expected] of [
  ['realistic', true], ['cinematic', true],
  ['anime', false], ['ink', false], ['ghibli', false], ['comic', false], ['watercolor', false],
] as const) {
  const def = resolveVisualStyle(slug)
  check(`${def.label}(${slug}): 写实家族判定 == 预设声明 (${expected ? '是' : '否'})`,
    isPhotorealStyle(slug) === expected, { photoreal: isPhotorealStyle(slug), expected })
}

// ══════════════════════════════════════════════════════════════════════
// [AC2 补充] 加新画风时的两条回落口径 (QA 2026-12-07 补充 3 提示, DEV 钉成断言)
// ══════════════════════════════════════════════════════════════════════
group('AC2 补充: 加新画风的两条回落口径')

// ① style 值【表里没有】(拼错 / 还没加进 VISUAL_STYLES) ⇒ 回落 VISUAL_STYLES[0] = 写实
//    ⇒ photorealFamily=true ⇒ 模型规则 I 走【保持中性】(安全方向, 不会把没声明的新风格往反方向压)
{
  const 未注册 = resolveVisualStyle('从没注册过的画风')
  check('回落: 表里没有的 style ⇒ 命中 VISUAL_STYLES[0] (写实)',
    未注册.slug === VISUAL_STYLES[0].slug, { slug: 未注册.slug })
  check('回落: 表里没有的 style ⇒ 写实家族判定为 true ⇒ 规则 I 走「保持中性」(安全方向)',
    isPhotorealStyle('从没注册过的画风') === true, { photoreal: isPhotorealStyle('从没注册过的画风') })
}

// ② ★ 反向的坑: 【加进 VISUAL_STYLES 却忘了写 photorealFamily】⇒ 该预设被判成【非写实家族】
//    ⇒ 模型规则 I 变成「不要往写实/电影感方向带」, 正好把电影感新风格 (例: 邵氏) 往反方向压。
//    ⇒ 加预设时【必须】同时写 photorealFamily —— 这条断言把这个坑钉死。
{
  const 漏声明 = {
    slug: 'noflag', label: '漏声明', keywords: ['noflag', '漏声明'],
    shotTokens: 'x', characterTokens: 'y', suffix: '', conflictWords: [],
    // ★ 故意不写 photorealFamily
  }
  VISUAL_STYLES.push(漏声明 as (typeof VISUAL_STYLES)[number])
  try {
    check('★ 加进表却漏写 photorealFamily ⇒ 被判成【非写实家族】(这正是要防的坑)',
      isPhotorealStyle('noflag') === false, { photoreal: isPhotorealStyle('noflag') })
    check('★ 补上 photorealFamily=true 后 ⇒ 同一 slug 判成写实家族 (声明位说了算, 不是 slug)',
      (() => {
        const d = VISUAL_STYLES.find(x => x.slug === 'noflag')!
        d.photorealFamily = true
        return isPhotorealStyle('noflag') === true
      })(), { photoreal: isPhotorealStyle('noflag') })
  } finally {
    VISUAL_STYLES.pop()
  }
}

// ★ 静态核查: 判定代码里不许出现按 slug 写死的白名单 (口径修订的硬要求)
const slugWhitelistHits = styleSrc.match(/slug\s*===\s*['"][a-z]+['"]/g) || []
check('判定代码里没有按 slug 写死的白名单 (加新画风不用回来改判定)',
  slugWhitelistHits.length === 0, { slugWhitelistHits })
check('尾巴判定读的是预设自己的声明 (def.suffix), 不是业务代码里的 slug 判断',
  /def\.suffix/.test(styleSrc) && !/suffix[^\n]*slug\s*===/.test(styleSrc))

// 旧尾巴不残留: ① LLM 自己加了旧尾巴 → 水彩下必须被剥掉; ② 写实下不许出现两条
const withLegacy = composeFinalImagePrompt({
  style: 'watercolor', assetKind: 'shot',
  subject: `${sb.subject_after_rewrite}, ${LEGACY_CINEMATIC_TAIL}`,
})
check('旧尾巴不残留 (水彩): LLM 自带的旧尾巴被剥干净',
  !withLegacy.prompt.includes('cinematic still') && !withLegacy.prompt.includes('dramatic tension')
  && !withLegacy.prompt.includes('artistic composition'),
  withLegacy.prompt.slice(-120))

const photorealTwice = composeFinalImagePrompt({
  style: 'cinematic', assetKind: 'shot',
  subject: `${sb.subject_after_rewrite}, ${LEGACY_CINEMATIC_TAIL}`,
})
const tailCount = LEGACY_TAIL_MARKERS.reduce((n, m) => n + (photorealTwice.prompt.split(m).length - 1), 0)
// ★ msg-20261211-007 (AC3): 固定尾巴不再【无条件追加】⇒ 电影感的最终 prompt 里那句旧电影感尾不该再出现。
check('★ 旧尾巴不残留 (电影感): 最终 prompt 里不再追加那句旧电影感尾 (007 AC3)', tailCount === 0, { tailCount })

const removedOnly = removeLegacyTail(`a, b, ${LEGACY_CINEMATIC_TAIL}`)
check('removeLegacyTail: 整句旧尾巴被剥', removedOnly.text === 'a, b', removedOnly)
const removedPartial = removeLegacyTail('a, cinematic still, b')
check('removeLegacyTail: 只剩单个 marker 的残骸也被剥', !removedPartial.text.includes('cinematic still'), removedPartial)

// ══════════════════════════════════════════════════════════════════════
// [AC3] 风格 token 前置
// ══════════════════════════════════════════════════════════════════════
group('AC3 风格 token 前置到主体描述之前 (7 种风格逐个)')

for (const def of VISUAL_STYLES) {
  const out = composeFinalImagePrompt({ style: def.slug, assetKind: 'shot', subject: sb.subject_after_rewrite })
  const tokens = splitStyleTokens(def.shotTokens)
  const subjectAt = out.prompt.indexOf('Shot #2')
  const allBefore = tokens.every((t) => out.prompt.indexOf(t) < subjectAt)
  check(`${def.label}(${def.slug}): 画风 token 全在主体之前`, allBefore && subjectAt > 0)
  check(`${def.label}(${def.slug}): 提示词开头就是画风 token`,
    out.prompt.startsWith(tokens[0]), out.prompt.slice(0, 60))
}

// ══════════════════════════════════════════════════════════════════════
// [AC4] 禁模型自写画风词
// ══════════════════════════════════════════════════════════════════════
group('AC4 禁模型自写画风词 (①模型环节约束 ②代码层兜底只作用风格位 ③与质量清单不混)')

const sanitizerSrc = readSrc('backend/src/utils/prompt-sanitizer.ts')
// ★ 模型环节规则 I 的措辞分支必须由 isPhotorealStyle(style) 驱动 ——
//   而它读的是【预设自带声明】⇒ 加新画风不用回来改判定代码。
check('模型规则 I 的措辞由 isPhotorealStyle(style) 驱动 (= 预设声明, 非 slug 判断)',
  /isPhotorealStyle\(\s*style\s*\)/.test(sanitizerSrc)
  && !/slug\s*===\s*['"]/.test(sanitizerSrc))
check('① 模型环节有明确约束 (只写内容与动作, 不写画风/风格/质感/影调/写实程度)',
  sanitizerSrc.includes('不要输出任何【画风 / 风格 / 质感 / 影调 / 写实程度】的词'))
check('① 旧的规则 E ("末尾追加 cinematic still...") 已从模型指令里删掉',
  !sanitizerSrc.includes('E. 末尾追加')
  && !/^\s*'E\. 末尾追加/m.test(sanitizerSrc))
check('① 旧的"改写成中性、电影感"整句已从模型指令里删掉',
  !sanitizerSrc.includes('改写成"中性、电影感、更容易被图像 API 接受"的视觉画面'))

// ② 代码层兜底只作用风格位 —— 合法内容描述里的画风词不能被剥
const legit = '写实的老街在黄昏的雾气里, 写实的老街砖缝里透出暖光, 电影感很强'
const legitPrepared = prepareStyleSlot(`风格位: 写实的老街 | 主体: ${legit}`, ['写实的老街'], 'watercolor')
check('② 风格位里的 "写实" 被剥', legitPrepared.assembled.includes('风格位: 的老街'), legitPrepared.assembled)
check('② 主体描述里的 "写实的老街" 一字不动 (不整条剥词)',
  legitPrepared.assembled.includes('主体: 写实的老街在黄昏的雾气里')
  && legitPrepared.assembled.includes('写实的老街砖缝里透出暖光')
  && legitPrepared.assembled.includes('电影感很强'),
  legitPrepared.assembled)

// 只有风格位会被剥 —— 纯函数层面再确认一次
const stripOnly = stripConflictingStyleWords('写实的老街', resolveVisualStyle('watercolor').conflictWords)
check('② stripConflictingStyleWords 单独调用也只作用于传进来的那一段',
  stripOnly.text === '的老街' && stripOnly.removed.includes('写实'), stripOnly)

// ③ 与"质量清单"(prompt-quality.ts) 那套剥词逻辑不混
const qualitySrc = readSrc('backend/src/services/prompt-quality.ts')
check('③ 质量清单那套 (applyQualityChecklist) 没被画风层改动 / 没混进来',
  !qualitySrc.includes('visual-style-prompt') && !qualitySrc.includes('scene_aesthetic')
  && qualitySrc.includes('applyQualityChecklist'))
const storyboardToolsSrc = readSrc('backend/src/agents/tools/storyboard-tools.ts')
check('③ 质量清单仍在【拆解期】调用 (阶段不同, 不叠加在同一段文本上)',
  storyboardToolsSrc.includes('applyQualityChecklist'))

// ══════════════════════════════════════════════════════════════════════
// [AC5] 场景图/道具图接同一套风格 token
// ══════════════════════════════════════════════════════════════════════
group('AC5 场景图 / 道具图接同一套风格 token (与镜头图同一取法)')

const shotOut = composeFinalImagePrompt({ style: fx.drama.style, assetKind: 'shot', subject: 'a subject' })
const sceneOut = composeFinalImagePrompt({ style: fx.drama.style, assetKind: 'scene', subject: 'an empty room' })
const propOut = composeFinalImagePrompt({ style: fx.drama.style, assetKind: 'prop', subject: 'a chipped bowl' })
check('镜头图 / 场景图 / 道具图 用的是同一套 token',
  shotOut.tokens.join('|') === sceneOut.tokens.join('|')
  && sceneOut.tokens.join('|') === propOut.tokens.join('|'),
  { shot: shotOut.tokens, scene: sceneOut.tokens, prop: propOut.tokens })
check('场景图最终提示词含画风 token 且在主体之前',
  sceneOut.prompt.includes(wcTokens[0]) && sceneOut.prompt.indexOf(wcTokens[0]) < sceneOut.prompt.indexOf('an empty room'))
check('道具图最终提示词含画风 token 且在主体之前',
  propOut.prompt.includes(wcTokens[0]) && propOut.prompt.indexOf(wcTokens[0]) < propOut.prompt.indexOf('a chipped bowl'))
check('角色图不前置 (角色 token 由角色模板内嵌, 本单不动角色图)',
  composeFinalImagePrompt({ style: fx.drama.style, assetKind: 'character', subject: 'a woman' }).tokens.length === 0)

// ══════════════════════════════════════════════════════════════════════
// [AC7] 零扣费 / 零副作用 (静态)
// ══════════════════════════════════════════════════════════════════════
group('AC7 零扣费 / 零副作用 (静态核对)')

check('画风层零 import ⇒ 不可能连库 / 发 HTTP / 调 LLM',
  !/^\s*import\s/m.test(styleSrc) && !/\bfetch\s*\(/.test(styleSrc) && !/\bdb\./.test(styleSrc))
const imageGenSrc = readSrc('backend/src/services/image-generation.ts')
// 基线 = 2 处 (下载/轮询各一), 本单不得新增
const httpCalls = (imageGenSrc.match(/await fetch\(/g) || []).length
check('生图链路没新增任何 HTTP 调用 (基线 2 处)',
  httpCalls <= 2, { httpCalls })

// ══════════════════════════════════════════════════════════════════════
// [AC9] 改动范围
// ══════════════════════════════════════════════════════════════════════
group('AC9 改动范围 (静态核对)')

const frontendSrc = readSrc('frontend/app/composables/useImageGeneration.ts')
check('前端不再把画风 token 拼在 prompt 末尾', !frontendSrc.includes("'# 风格: '"))
const videoGenSrc = readSrc('backend/src/services/video-generation.ts')
check('视频提示词链路未被牵动 (没给 sanitizeImagePromptAggressive 传 style)',
  !/sanitizeImagePromptAggressive\([^)]*,\s*\{/.test(videoGenSrc))
for (const [file, marker] of [
  ['backend/src/routes/images.ts', 'style: dramaStyle'],
  ['backend/src/routes/scenes.ts', "style: drama?.style ?? null"],
  ['backend/src/routes/props.ts', "style: drama?.style ?? null"],
  ['backend/src/routes/characters.ts', "style: drama?.style ?? null"],
  ['backend/src/routes/grid.ts', 'style: dramaStyle || null'],
] as const) {
  check(`${file} 接上了剧集画风`, readSrc(file).includes(marker))
}
const workflowsSrc = readSrc('backend/src/services/adapters/autodl-comfyui-workflow.ts')
check('工作流 JSON 未动 (没有引入画风层)', !workflowsSrc.includes('visual-style-prompt'))

// ══════════════════════════════════════════════════════════════════════
// [样例] 水彩 vs 电影感 —— 同一镜头的最终提示词全文
// ══════════════════════════════════════════════════════════════════════
group('样例: 同一镜头 (drama 31 镜 #2) 两种风格的最终提示词全文')
const cinematicOut = composeFinalImagePrompt({ style: 'cinematic', assetKind: 'shot', subject: sb.subject_after_rewrite })
console.log('\n--- 水彩 (watercolor) ---')
console.log(finalPrompt)
console.log('\n--- 电影感 (cinematic) ---')
console.log(cinematicOut.prompt)
console.log('')

console.log(`\n断言组 (msg-20261207-023 剧集画风不生效 · 层 0 + 层 1): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
