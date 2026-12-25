// ★ msg-20261207-024 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-visual-style-system-2.0.ts
//   ★ 全部是纯函数断言 + 源码静态核对, 不连数据库 / 不调 LLM / 不生成任何图·视频·配音。零扣费。
//
// 【覆盖】
//   AC1  组 A 结构: 19 种画风, 每种自带镜头 token/角色 token/相冲词表/安全尾/hint/关键词; 前端下拉数据驱动
//   AC2  组 A 相冲词: 逐风格独立 + 新增 12 种不剥掉任何别的画风的 token (两两 + vs 现有 7 种)
//   AC3  组 A 安全尾: 非写实画风有同风格尾; 写实/电影感/邵氏逐字保留旧尾; 写实/电影感最终提示词字节级不变
//   AC4  组 A 逐风格: token 注入 / token 前置 / 尾巴按风格 / 相冲词命中且不误伤
//   AC5  组 B 重刷: 纯函数只重组 image_prompt (不改其它字段 / 不调 LLM / 不生图)
//   AC6  组 B 边界: 本单不新增扣费入口
//   AC7  组 C 建集可留空 (前端不拦 + 后端落 NULL + 全链路兜底)
//   AC8  组 C 推荐: 纯函数 (提示词/解析) + 3~5 候选 + 排序 + 理由/题材/长相 + 只展示不写入
//   AC9  组 C 边界: 只调文本模型 + 失败不阻断
//   AC10 组 D② OBS-3: 拆解期宫格/H3 hint 不再硬编码写实词, 且宫格仍带画风 token
//   AC11 组 D③ 1.5: 镜头图角色外貌块吃 characterAesthetic; 角色立绘/character 行为不变
//   AC12 零扣费 / 零副作用 (静态)
//   AC14 改动范围 (视频链路未牵动 / 工作流 JSON 未动)
//   AC15 分组交付 (每组可独立验证 —— 本脚本按组分节)
//   AC16 组 E 风格样例图: image_type/style 两列打通 (零 schema 变更) + 样例图走本地组词 (零 LLM)
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  VISUAL_STYLES,
  LEGACY_CINEMATIC_TAIL,
  LEGACY_TAIL_MARKERS,
  composeFinalImagePrompt,
  isPhotorealStyle,
  prepareStyleSlot,
  resolveVisualStyle,
  splitStyleTokens,
  stripConflictingStyleWords,
} from '../../backend/src/utils/visual-style-prompt.ts'
import {
  refreshShotImagePrompt,
  parsePermanentBlock,
  permanentBlockToText,
} from '../../backend/src/services/image-prompt-refresh.ts'
import {
  buildRecommendPrompt,
  parseStyleCandidates,
  listStyleOptionsForPrompt,
} from '../../backend/src/services/style-recommendation.ts'
// ★ msg-20261224-006 (AC5): 死文件 utils/shot-aesthetic-injection.ts 已删除 ——
//   本组断言改测【活模块】utils/character-aesthetic-gate.ts (镜头图注入的生产实现),
//   断言意图 (镜头图的角色外貌块吃 dramas.characterAesthetic) 一字未改。
import {
  injectAestheticIntoShotPrompt,
  ensureAestheticTokensInShotPrompt,
} from '../../backend/src/utils/character-aesthetic-gate.ts'
import { CHARACTER_AESTHETICS, getCharacterAestheticTokens } from '../../backend/src/constants/character-aesthetics.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (rel: string) => readFileSync(`${repoRoot}${rel}`, 'utf8')
const fx = JSON.parse(readFileSync(`${here}fixtures/visual-style-layer1-023.json`, 'utf8'))
const sb = fx.storyboard
const SUBJECT = sb.subject_after_rewrite as string

const OLD7 = ['realistic', 'cinematic', 'anime', 'ink', 'ghibli', 'comic', 'watercolor'] as const
const NEW12 = [
  'shaw', 'republic_bw', 'neon_hk', 'noir', 'dunhuang', 'paper_cut',
  'oil_impasto', 'animation_3d', 'guoman', 'cel_flat', 'film_retro', 'woodcut',
] as const
const ALL_SLUGS = [...OLD7, ...NEW12]

const byslug = (slug: string) => VISUAL_STYLES.find((s) => s.slug === slug)!
/** 某画风自己的全部 token (镜头 + 角色 + 尾) */
const ownTokens = (slug: string): string[] => {
  const d = byslug(slug)
  return [...splitStyleTokens(d.shotTokens), ...splitStyleTokens(d.characterTokens), ...splitStyleTokens(d.suffix)]
    .map((t) => t.toLowerCase())
}

// ══════════════════════════════════════════════════════════════════════
// [AC1] 组 A · 结构
// ══════════════════════════════════════════════════════════════════════
group('AC1 组 A: 19 种画风 + 每种自带完整一套')

  check('风格预设共 26 种 (现有 7 + 新增 12 + 聊斋怪谈 1 + 半写实厚涂 1 + 游戏电影CG 1 + 017 新增 4) ★ msg-20261219-003 / msg-20261225-017', VISUAL_STYLES.length === 26, { count: VISUAL_STYLES.length })
check('现有 7 种的 slug 一个不少', OLD7.every((s) => VISUAL_STYLES.some((x) => x.slug === s)))
check('新增 12 种的 slug 一个不少', NEW12.every((s) => VISUAL_STYLES.some((x) => x.slug === s)), {
  missing: NEW12.filter((s) => !VISUAL_STYLES.some((x) => x.slug === s)),
})
for (const def of VISUAL_STYLES) {
  const fields = {
    label: !!def.label, hint: !!def.hint, shotTokens: !!def.shotTokens,
    characterTokens: !!def.characterTokens, suffix: def.suffix !== undefined,
    conflictWords: Array.isArray(def.conflictWords) && def.conflictWords.length > 0,
    keywords: Array.isArray(def.keywords) && def.keywords.length > 0,
  }
  check(`${def.label}(${def.slug}): 镜头token/角色token/相冲词表/安全尾/hint/关键词 齐全`,
    Object.values(fields).every(Boolean), fields)
}
// 前端下拉数据驱动 (不硬编码) ⇒ 扩库自动出现
const homeSrc = readSrc('frontend/app/pages/index.vue')
check('前端建集页的画风下拉来自后端 /style-presets (数据驱动, 扩库自动出现)',
  homeSrc.includes('useStylePresets') && homeSrc.includes('stylePresets.value.map')
  && !/styleOptions\s*=\s*\[/.test(homeSrc))
const styleRouteSrc = readSrc('backend/src/routes/stylePresets.ts')
check('后端 /style-presets 直接吐 VISUAL_STYLES 派生的 STYLE_PRESETS (无第二份表)',
  styleRouteSrc.includes('STYLE_PRESETS') && readSrc('backend/src/services/negative-prompt-presets.ts')
    .includes('VISUAL_STYLES.map'))

// ══════════════════════════════════════════════════════════════════════
// [AC2] 组 A · 相冲词表逐风格独立 + 不误伤
// ══════════════════════════════════════════════════════════════════════
group('AC2 组 A: 相冲词表逐风格独立 + 不剥掉别的画风的 token')

// ① 新增 12 种的表里不许出现任何别的画风自己的 token (精确 token 比对)
for (const x of NEW12) {
  const def = byslug(x)
  const mine = new Set(def.conflictWords.map((w) => w.toLowerCase()))
  const hits: string[] = []
  for (const y of ALL_SLUGS) {
    if (y === x) continue
    for (const t of ownTokens(y)) if (mine.has(t)) hits.push(`${y}:${t}`)
  }
  check(`${def.label}(${x}): 相冲表不含任何别的画风的 token (新增12两两 + vs 现有7)`, hits.length === 0, hits)
}
// ② 自证: 选了自己 ⇒ 自己的 token 不被自己的表剥掉
for (const x of NEW12) {
  const def = byslug(x)
  const stripped = stripConflictingStyleWords(def.shotTokens, def.conflictWords)
  check(`${def.label}(${x}): 选了自己, 自己的镜头 token 一个字都没被剥 (选了 A 不被剥成 B)`,
    stripped.removed.length === 0 && stripped.text === def.shotTokens, stripped.removed)
}
// ③ 每张表内容互不相同 (逐风格独立)
const tableSig = (s: string) => [...byslug(s).conflictWords].map((w) => w.toLowerCase()).sort().join('|')
const dupes: string[] = []
for (let i = 0; i < VISUAL_STYLES.length; i++) {
  for (let j = i + 1; j < VISUAL_STYLES.length; j++) {
    if (tableSig(VISUAL_STYLES[i].slug) === tableSig(VISUAL_STYLES[j].slug)) {
      dupes.push(`${VISUAL_STYLES[i].slug} == ${VISUAL_STYLES[j].slug}`)
    }
  }
}
//   写实/电影感 是【冻结的既有事实】(见下一条断言) ⇒ 这里排除这一对再判『互不相同』
const dupesExFrozen = dupes.filter((d) => d !== 'realistic == cinematic')
check('各画风的相冲词表内容互不相同 (不是共用一张全局表; 写实/电影感那一对是冻结的既有事实)',
  dupesExFrozen.length === 0, dupesExFrozen)
// ④ 写实/电影感两张表 (改动前就是同一张插画相冲表, 且被『逐字不变』硬线冻结) —— 明确记为已知历史事实
check('写实/电影感共用同一张插画相冲表 (改动前既有事实, 写实/电影感被冻结 ⇒ 不动)',
  byslug('realistic').conflictWords === byslug('cinematic').conflictWords
  && byslug('realistic').conflictWords.length === 34,
  { len: byslug('realistic').conflictWords.length })
// ⑤ 修掉的历史交叉: 水彩自己的 token 不再出现在别的表里
check("水彩自己的 token 'hand-painted illustration' 不再出现在 anime/comic 的表里 (选了 A 不被剥成 B)",
  !byslug('anime').conflictWords.map((w) => w.toLowerCase()).includes('hand-painted illustration')
  && !byslug('comic').conflictWords.map((w) => w.toLowerCase()).includes('hand-painted illustration'))

// ══════════════════════════════════════════════════════════════════════
// [AC3] 组 A · 安全尾 (OBS-1) + 写实/电影感字节级零回归
// ══════════════════════════════════════════════════════════════════════
group('AC3 组 A: 每种非写实画风有同风格安全尾; ★ 固定尾巴不再无条件追加 (007 AC3)')

for (const def of VISUAL_STYLES) {
  const isPhotoreal = def.photorealFamily === true
  if (isPhotoreal) continue
  check(`${def.label}(${def.slug}): 非写实画风有【同风格】安全尾 (非空 + 不是那句旧电影感尾)`,
    Boolean(def.suffix) && def.suffix !== LEGACY_CINEMATIC_TAIL
    && !LEGACY_TAIL_MARKERS.some((m) => def.suffix.includes(m)), def.suffix)
}
// ★ msg-20261211-007 (AC3): 固定尾巴不再【无条件追加】⇒ 写实/电影感/邵氏的 suffix 置空;
//   画风观感由 shotTokens / characterTokens 承载（token 逐字未动）。
for (const slug of ['realistic', 'cinematic', 'shaw'] as const) {
  check(`${byslug(slug).label}(${slug}): ★ 固定尾巴不再无条件追加 (007 AC3 ⇒ suffix 置空)`,
    byslug(slug).suffix === '', byslug(slug).suffix)
}
// ★ 写实/电影感的最终提示词 —— 字节级基线 (内容来自 fixture 的主体描述, 画风 token 与尾巴逐字写死)
const realisticOut = composeFinalImagePrompt({ style: 'realistic', assetKind: 'shot', subject: SUBJECT })
const realisticExpected = `photorealistic cinematography, natural lighting, realistic film still, ${SUBJECT}`
check('写实: 最终提示词逐字不变 (字节级基线)', realisticOut.prompt === realisticExpected, {
  head: realisticOut.prompt.slice(0, 120), tail: realisticOut.prompt.slice(-80),
})
const cinematicOut = composeFinalImagePrompt({ style: 'cinematic', assetKind: 'shot', subject: SUBJECT })
const cinematicExpected = `film still aesthetic, anamorphic lens, shallow DOF, film grain, teal-orange color grade, ${SUBJECT}`
check('电影感: 最终提示词逐字不变 (字节级基线)', cinematicOut.prompt === cinematicExpected, {
  head: cinematicOut.prompt.slice(0, 120), tail: cinematicOut.prompt.slice(-80),
})
// 写实家族判定仍由预设声明 (不是 slug 判断) —— 加新画风不用回来改判定
check('邵氏属写实/电影感家族 (由预设声明 photorealFamily, 不是 slug 判断)',
  isPhotorealStyle('shaw') === true, { photoreal: isPhotorealStyle('shaw') })

// ══════════════════════════════════════════════════════════════════════
// [AC4] 组 A · 逐个新画风: token 注入 / 前置 / 尾巴 / 相冲词命中且不误伤
// ══════════════════════════════════════════════════════════════════════
group('AC4 组 A: 12 种新画风逐个断言 (注入/前置/尾巴/相冲词)')

for (const slug of NEW12) {
  const def = byslug(slug)
  const out = composeFinalImagePrompt({ style: slug, assetKind: 'shot', subject: SUBJECT })
  const tokens = splitStyleTokens(def.shotTokens)
  check(`${def.label}(${slug}): 镜头 token 全部注入了`, tokens.every((t) => out.prompt.includes(t)),
    tokens.filter((t) => !out.prompt.includes(t)))
  check(`${def.label}(${slug}): 画风 token 在主体描述之前`, out.prompt.indexOf(tokens[0]) < out.prompt.indexOf('Shot #2'))
  check(`${def.label}(${slug}): 尾巴按风格走 (追加的是它自己声明的那条)`,
    out.suffix === def.suffix && out.prompt.endsWith(def.suffix), { suffix: out.suffix })
  if (def.photorealFamily === true) {
    // 写实家族 (写实/电影感/邵氏/…) = 保留旧电影感尾 ⇒ 不该拿『不含旧尾』去卡它
    check(`${def.label}(${slug}): 写实家族 ⇒ 尾巴就是它自己声明的那条 (没被换成别的)`,
      out.suffix === def.suffix && out.prompt.endsWith(def.suffix), { suffix: out.suffix })
  } else {
    check(`${def.label}(${slug}): 不含那句旧电影感尾`,
      !LEGACY_TAIL_MARKERS.some((m) => out.prompt.includes(m)))
  }
  // 相冲词命中: 风格位里的相冲词被剥掉 (走【生产函数】prepareStyleSlot, 不是断言自建判定)
  //   ★ 『水彩』是 12 种新增画风【全部】都声明的相冲词 ⇒ 用它当跨风格公共探针
  const slot = ['水彩风格']
  const prepared = prepareStyleSlot(`风格位：${slot[0]}；主体：女人回头`, slot, slug)
  check(`${def.label}(${slug}): 风格位里与它相冲的画风词被剥掉`,
    prepared.removed.length > 0 && !prepared.assembled.includes('水彩'), prepared.removed)
  // 不误伤: 别的画风的 token 在风格位里不动 (挑一个【确实不被本风格相冲】的别家 token)
  const benign = ALL_SLUGS
    .filter((s) => s !== slug)
    .map((s) => ({ s, t: splitStyleTokens(byslug(s).shotTokens)[0] }))
    .find((x) => stripConflictingStyleWords(x.t, def.conflictWords).removed.length === 0)
  if (benign) {
    const prepared2 = prepareStyleSlot(`风格位：${benign.t}；主体：女人回头`, [benign.t], slug)
    check(`${def.label}(${slug}): 别的画风的 token 不被误伤 (${benign.s})`,
      prepared2.removed.length === 0 && prepared2.assembled.includes(benign.t), prepared2.removed)
  } else {
    check(`${def.label}(${slug}): 找不到可用的『别家 token 不被误伤』探针`, false)
  }
}

// ══════════════════════════════════════════════════════════════════════
// [AC5] 组 B · 重刷本集 image_prompt (纯函数)
// ══════════════════════════════════════════════════════════════════════
group('AC5 组 B: 重刷只重组 image_prompt (纯函数, 零 LLM/零生图)')

const permanentObj = sb.image_prompt_permanent
const oldPrompt = sb.image_prompt as string
const refreshed = refreshShotImagePrompt({
  imagePrompt: oldPrompt,
  permanent: permanentObj,
  description: '女子保持侧身警戒的姿势，回头越过肩头望向柳树后方',
  plotState: '神情平静而警觉',
  style: 'shaw',
})
check('重刷后含新画风 (邵氏) 的镜头 token', refreshed.prompt.includes(splitStyleTokens(byslug('shaw').shotTokens)[0]))
check('重刷后不含旧画风 (水彩) 的镜头 token',
  !refreshed.prompt.includes('watercolor painting style') && !refreshed.prompt.includes('hand-painted illustration'))
check('重刷后不含旧电影感尾', !LEGACY_TAIL_MARKERS.some((m) => refreshed.prompt.includes(m)))
check('重刷后主体描述一字不少 (角色外貌/场景/氛围都还在)',
  refreshed.prompt.includes('鹅蛋脸') && refreshed.prompt.includes('土黄与灰绿')
  && refreshed.prompt.includes('女子保持侧身警戒的姿势'), refreshed.prompt.slice(0, 160))
check('重刷后风格位里的【旧画风痕迹】被剥 (写实/电影风格 两词都走, 颜色与光线描述一字不少)',
  !refreshed.prompt.includes('写实') && !refreshed.prompt.includes('电影风格')
  && refreshed.prompt.includes('土黄与灰绿') && refreshed.prompt.includes('黄昏暖金逆侧光与薄雾'),
  { removed: refreshed.removedStyleWords, head: refreshed.prompt.slice(0, 120) })
check('重刷后新画风 token 前置到主体描述之前 (与 composeFinalImagePrompt 同形状)',
  refreshed.prompt.indexOf(splitStyleTokens(byslug('shaw').shotTokens)[0]) === 0
  && refreshed.prompt.indexOf('二十二三岁') > refreshed.prompt.indexOf(splitStyleTokens(byslug('shaw').shotTokens)[0]),
  refreshed.prompt.slice(0, 80))
// 换到【不相冲】的画风 (水彩) 也一样把旧画风痕迹清干净 —— 不靠相冲词表兜
const refreshedToWatercolor = refreshShotImagePrompt({
  imagePrompt: oldPrompt,
  permanent: permanentObj,
  description: '女子保持侧身警戒的姿势，回头越过肩头望向柳树后方',
  plotState: '神情平静而警觉',
  style: 'watercolor',
})
check('重刷到【与旧画风不冲突】的水彩: 旧画风词同样清干净 (否则新图里两套画风混着)',
  !refreshedToWatercolor.prompt.includes('写实') && !refreshedToWatercolor.prompt.includes('电影风格')
  && refreshedToWatercolor.prompt.includes('土黄与灰绿')
  && refreshedToWatercolor.prompt.includes(splitStyleTokens(byslug('watercolor').shotTokens)[0]),
  refreshedToWatercolor.prompt.slice(0, 120))
check('重刷返回里只有提示词 (没有任何其它字段被改)',
  Object.keys(refreshed).sort().join(',') === 'changed,prompt,removedStyleTokens,removedStyleWords,styleLabel,styleSlug,styleTokens',
  Object.keys(refreshed))
// 幂等: 再刷一次结果不变
const again = refreshShotImagePrompt({
  imagePrompt: refreshed.prompt,
  permanent: permanentObj,
  description: '女子保持侧身警戒的姿势，回头越过肩头望向柳树后方',
  plotState: '神情平静而警觉',
  style: 'shaw',
})
check('重刷是幂等的 (再刷一次提示词不变)', again.prompt === refreshed.prompt, {
  a: refreshed.prompt.slice(-80), b: again.prompt.slice(-80),
})
// permanent 解析: 两种历史形态都能读
const blockObj = parsePermanentBlock(permanentObj)!
const blockStr = parsePermanentBlock(JSON.stringify(permanentObj))!
check('permanent 解析: 对象与 JSON 字符串两种形态结果一致',
  JSON.stringify(blockObj) === JSON.stringify(blockStr))
check('permanent → 文本 与拆解期口径一致 (外貌 | 场景氛围 | 摄影参数)',
  permanentBlockToText(blockObj).startsWith('二十二三岁 | 鹅蛋脸') && permanentBlockToText(blockObj).includes('土黄与灰绿写实乡土电影风格'),
  permanentBlockToText(blockObj))
// 路由层: 只写 image_prompt 一列 + 提示文案
const episodesSrc = readSrc('backend/src/routes/episodes.ts')
const refreshBlock = episodesSrc.slice(episodesSrc.indexOf("app.post('/:id/refresh-image-prompts'"), episodesSrc.indexOf("app.post('/:id/recommend-style'"))
check('重刷路由只写 image_prompt + updatedAt (时长/台词/角色/道具关联一律不动)',
  /\.set\(\{ imagePrompt: [^}]*\}\)/.test(refreshBlock) && !/duration|dialogue|characterIds|propId/.test(refreshBlock))
check('重刷路由含零扣费提示 (只更新 N 镜的提示词 / 重新生图才扣费)',
  refreshBlock.includes('不扣费') && refreshBlock.includes('重新生图'))
check('重刷路由不发起任何生成请求 (无 generateImage / 生图接口 / fetch)',
  !/generateImage|imageAPI|\/images|fetch\(/.test(refreshBlock))
check('重刷只作用本集 (按 episodeId 过滤)', refreshBlock.includes('eq(schema.storyboards.episodeId, id)'))
const refreshModuleSrc = readSrc('backend/src/services/image-prompt-refresh.ts')
check('重刷模块是纯函数 (无 DB / 无 fetch / 无 LLM)',
  !/\bdb\./.test(refreshModuleSrc) && !/fetch\(/.test(refreshModuleSrc))

// ══════════════════════════════════════════════════════════════════════
// [AC6] 组 B · 边界: 本单不新增扣费入口
// ══════════════════════════════════════════════════════════════════════
group('AC6 组 B: 本单不新增任何扣费入口')
const imageGenSrc = readSrc('backend/src/services/image-generation.ts')
check('生图链路没新增 HTTP 调用 (基线 2 处)', (imageGenSrc.match(/await fetch\(/g) || []).length <= 2)
check('重刷/推荐两个路由里都没有生图·生视频·配音调用',
  !/generateImage|generateVideo|generateTTS|createTts/.test(refreshBlock)
  && !/generateImage|generateVideo|generateTTS/.test(episodesSrc.slice(episodesSrc.indexOf("app.post('/:id/recommend-style'"))))

// ══════════════════════════════════════════════════════════════════════
// [AC7] 组 C · 建集时画风可留空
// ══════════════════════════════════════════════════════════════════════
group('AC7 组 C: 建集时画风不再必填 (留空不报错, 全链路兜底)')

check('建集页的画风下拉 placeholder 改成『可稍后再选』', homeSrc.includes('可稍后再选'))
check('建集页没有把画风设成必填 (无 required 校验)', !/form\.style[^\n]*required/.test(homeSrc))
const dramasSrc = readSrc('backend/src/routes/dramas.ts')
check('后端建集允许空画风 (落 NULL 而不是空串)',
  dramasSrc.includes('style: body.style ? String(body.style) : null'))
check('空画风兜底: resolveVisualStyle(null/空串) → 写实 (VISUAL_STYLES[0])',
  resolveVisualStyle(null).slug === 'realistic' && resolveVisualStyle('').slug === 'realistic'
  && resolveVisualStyle(undefined).slug === 'realistic')
check('未注册画风回落写实 (安全方向)', resolveVisualStyle('从没注册过的画风').slug === 'realistic')

// ══════════════════════════════════════════════════════════════════════
// [AC8] 组 C · 按剧本推荐画风 (纯函数 + 只展示不写入)
// ══════════════════════════════════════════════════════════════════════
group('AC8 组 C: 推荐画风 (3~5 候选 + 排序 + 理由/题材/长相; ★ 只展示不写入)')

const opts = listStyleOptionsForPrompt()
  check('候选清单来自风格预设表 (26 种, 单一事实源)', opts.length === 26, { len: opts.length })
const rp = buildRecommendPrompt('第1集\n客服：您好')
check('推荐提示词含剧本内容', rp.includes('客服：您好'))
check('推荐提示词列出全部可选 slug (模型不许自造风格)',
  ALL_SLUGS.every((s) => rp.includes(s)))
check('推荐提示词要求 3~5 个候选 + JSON 格式', rp.includes('3~5') && rp.includes('JSON'))
const parsed = parseStyleCandidates(JSON.stringify({
  candidates: [
    { slug: 'shaw', reason: '老港片质感', genre: '民国', look: '暖调钨丝灯的年代戏' },
    { slug: 'noir', reason: '低照度更抓人', genre: '悬疑', look: '雾里的一盏冷灯' },
    { slug: 'unknown_style', reason: 'x', genre: 'y', look: 'z' },
    { slug: 'watercolor', reason: '文艺', genre: '日常', look: '淡彩' },
    { slug: 'cel_flat', reason: '青春', genre: '校园', look: '平涂色块' },
    { slug: 'woodcut', reason: '强对比', genre: '纪实', look: '刀刻线条' },
  ],
}))
check('推荐解析: 未知 slug 被丢掉, 只保留表里的', parsed.every((c) => ALL_SLUGS.includes(c.slug as any)), parsed.map((c) => c.slug))
check('推荐解析: 最多 5 个候选', parsed.length === 5, parsed.length)
check('推荐解析: rank 按顺序排 (1 起)', parsed.map((c) => c.rank).join(',') === '1,2,3,4,5', parsed.map((c) => c.rank))
check('推荐解析: 每项带 理由/题材/长相',
  parsed.every((c) => c.reason && c.genre && c.look && c.label))
check('推荐解析: markdown 围栏也能解析',
  parseStyleCandidates('```json\n{"candidates":[{"slug":"noir","reason":"a","genre":"b","look":"c"}]}\n```').length === 1)
check('推荐解析: 坏 JSON → 空数组 (不抛异常, 不阻断)',
  parseStyleCandidates('完全不是 JSON').length === 0 && parseStyleCandidates('').length === 0)
const recBlock = episodesSrc.slice(episodesSrc.indexOf("app.post('/:id/recommend-style'"))
check('推荐路由绝不写 dramas.style (★ 只展示不写入)',
  !/db\.update\(schema\.dramas/.test(recBlock) && !/updates\.style|\.set\(\{[^}]*style/.test(recBlock))
check('推荐路由只调文本模型 (无生图/生视频/配音)',
  !/generateImage|generateVideo|\/images/.test(recBlock) && recBlock.includes('recommendStylesForScript'))
check('推荐失败不阻断 (返回 ok:false 而不是 5xx)', recBlock.includes('ok: false'))

// ══════════════════════════════════════════════════════════════════════
// [AC10] 组 D② · OBS-3 拆解期写实词
// ══════════════════════════════════════════════════════════════════════
group('AC10 组 D②: 拆解期宫格拼装与 H3 hint 不再硬编码写实词')

const sbToolsSrc = readSrc('backend/src/agents/tools/storyboard-tools.ts')
check("storyboard-tools.ts 里没有『专业摄影』", !sbToolsSrc.includes('专业摄影'))
check("storyboard-tools.ts 里没有『电影级高质量首帧』", !sbToolsSrc.includes('电影级高质量首帧'))
check("storyboard-tools.ts 里没有『电影级画面』", !sbToolsSrc.includes('电影级画面'))
check("storyboard-tools.ts 里没有『半写实电影感』", !sbToolsSrc.includes('半写实电影感'))
const imgGenFrontSrc = readSrc('frontend/app/composables/useImageGeneration.ts')
check("前端 H3 hint 里没有『半写实电影感』", !imgGenFrontSrc.includes('半写实电影感'))
check('宫格拼装能力没被删掉 (宫格统一风格/参考图仍在)',
  sbToolsSrc.includes('宫格风格统一') && sbToolsSrc.includes('宫格统一风格参考图'))
check('宫格三种模式都带上画风 token (first_frame 原来一个画风 token 都没有 ⇒ 补上)',
  (sbToolsSrc.match(/stylePreset\.positiveShotTokens/g) || []).length >= 6,
  (sbToolsSrc.match(/stylePreset\.positiveShotTokens/g) || []).length)

// ══════════════════════════════════════════════════════════════════════
// [AC11] 组 D③ · 1.5 东亚脸进镜头图
// ══════════════════════════════════════════════════════════════════════
group('AC11 组 D③: 镜头图的角色外貌块吃 dramas.characterAesthetic (只【补】不砍)')

const eaTokens = getCharacterAestheticTokens('east-asian')
const shotPrompt = '镜头标题：暮色归人；画面描述：女子转头；景别：中景；角色：客服；客服外貌:二十二三岁 | 鹅蛋脸，柳叶眉；地点：老街'
const KEAI = [{ name: '客服', isNonHuman: false }]
const injected = injectAestheticIntoShotPrompt(shotPrompt, eaTokens, KEAI)
check('镜头图的角色外貌块被注入了角色美学 token',
  injected.injected && injected.text.includes(eaTokens), injected.text.slice(-160))
check('注入后原有外貌内容一字不少',
  injected.text.includes('二十二三岁 | 鹅蛋脸，柳叶眉'))
check('中性脸不注入 (角色美学维度本身一个字不改)',
  injectAestheticIntoShotPrompt(shotPrompt, getCharacterAestheticTokens('neutral'), KEAI).injected === false
  && injectAestheticIntoShotPrompt(shotPrompt, '', KEAI).injected === false)
check('注入是幂等的 (拆解期那条链路本来就注入过 ⇒ 不重复注入)',
  injectAestheticIntoShotPrompt(injected.text, eaTokens, KEAI).injected === false)
// ★ msg-20261224-006: 口径变了 —— msg-20261208-029 起【禁止】追加独立的『角色外貌:』描述块
//   (无人镜不许凭空塞人脸描述) ⇒ 没有外貌块时结构化注入不生效, 由尾部兜底把 token 补进最终提示词。
//   断言意图 (token 仍然进最终提示词) 不变, 只是改测活模块的真实行为。
check('没有外貌块时也能补 (老数据只有角色名 ⇒ 尾部兜底)',
  injectAestheticIntoShotPrompt('角色：客服；地点：老街', eaTokens, KEAI).injected === false
  && ensureAestheticTokensInShotPrompt('角色：客服；地点：老街', eaTokens, KEAI).text.includes(eaTokens))
const ensured = ensureAestheticTokensInShotPrompt('a rewritten english prompt without the tokens', eaTokens, KEAI)
check('兜底: LLM 改写把 token 丢了 ⇒ 补回最终提示词',
  ensured.injected && ensured.text.includes(eaTokens))
check('兜底: token 还在时一个字节都不动',
  ensureAestheticTokensInShotPrompt(injected.text, eaTokens, KEAI).injected === false)
const imagesRouteSrc = readSrc('backend/src/routes/images.ts')
check('生图路由接上了角色美学注入 (只对镜头图)',
  imagesRouteSrc.includes('resolveDramaCharacterAesthetic') && imagesRouteSrc.includes('isShotFrame ? resolveDramaCharacterAesthetic(body) : null'))
check('角色立绘链路没被牵动 (characters.ts 仍按老口径注入角色美学)',
  readSrc('backend/src/routes/characters.ts').includes('getCharacterAestheticTokens'))
// ★ msg-20261224-007: 档位表加了第 4 档「棱角硬朗」(用户 2026-12-24 拍板) ⇒
//   这条改成【既有 3 档的 token 逐字没动 + 新档存在】(既有档一个字节都不许改 = 本单 AC1)
// ★ msg-20261225-019: 档位表 4 → 6 档 (019 新增 2 个修饰档; 既有 4 档 token 逐字不动)
check('角色美学维度本身没改 (既有 3 个选项的 token 逐字 + 007/019 的新档)',
  CHARACTER_AESTHETICS.length === 6
  && getCharacterAestheticTokens('east-asian').startsWith('East Asian facial features, soft jawline')
  && getCharacterAestheticTokens('western').startsWith('Western European facial features')
  && getCharacterAestheticTokens('neutral') === ''
  && !!CHARACTER_AESTHETICS.find(a => a.slug === 'angular-sharp'))

// ══════════════════════════════════════════════════════════════════════
// [AC12] 零扣费 / 零副作用 (静态)
// ══════════════════════════════════════════════════════════════════════
group('AC12 零扣费 / 零副作用 (静态核对)')

for (const [file, forbidden] of [
  ['backend/src/services/image-prompt-refresh.ts', /fetch\(|generateImage|db\./],
  ['backend/src/utils/visual-style-prompt.ts', /^\s*import\s/m],
] as const) {
  check(`${file} 里没有生成/网络/数据库调用`, !forbidden.test(readSrc(file)))
}
check('本单新增的两个路由都不含批量生图入口 (只认真的生图调用, 不认文案里的『生图』二字)',
  !/generateImage|generateBatch|batchGenerateImages|imagesAPI|generateVideo|generateTTS/.test(refreshBlock + recBlock))

// ══════════════════════════════════════════════════════════════════════
// [AC14] 改动范围
// ══════════════════════════════════════════════════════════════════════
group('AC14 改动范围 (静态核对)')

const videoGenSrc = readSrc('backend/src/services/video-generation.ts')
check('视频提示词链路未被牵动 (没给 sanitizeImagePromptAggressive 传 style)',
  !/sanitizeImagePromptAggressive\([^)]*,\s*\{/.test(videoGenSrc))
check('工作流 JSON 未动 (没引入画风层)',
  !readSrc('backend/src/services/adapters/autodl-comfyui-workflow.ts').includes('visual-style-prompt'))
check('DB schema 未改 (没加表/列)', !readSrc('backend/src/db/schema.ts').includes('style_thumbnail'))
check('角色美学常量文件没被改 (只读引用)',
  readSrc('backend/src/constants/character-aesthetics.ts').includes("slug: 'east-asian'"))

// ══════════════════════════════════════════════════════════════════════
// [AC16] 组 E · 风格样例图 (image_type / style 两列打通, 零 schema 变更)
// ══════════════════════════════════════════════════════════════════════
group('AC16 组 E: 画风样例图 (image_type/style 两列 + 本地组词零 LLM + 前端能显示)')

const genImgSrc = readSrc('backend/src/services/image-generation.ts')
check('generateImage 的入参支持 imageType / style (两列本来就存在 ⇒ 零 schema 变更)',
  /imageType\?:\s*string\s*\|\s*null/.test(genImgSrc) && /style\?:\s*string\s*\|\s*null/.test(genImgSrc))
check('生图记录会写进 image_type / style 两列',
  /imageType:\s*params\.imageType/.test(genImgSrc) && /style:\s*params\.style/.test(genImgSrc))
check('DB schema 没有新增列 (image_generations 原本就有 image_type / style 两列)',
  readSrc('backend/src/db/schema.ts').includes("imageType: text('image_type')")
  && !readSrc('backend/src/db/schema.ts').includes('style_thumbnail'))
check('POST /images 接受 image_type / style 并透传给 generateImage',
  imagesRouteSrc.includes("body?.image_type") && imagesRouteSrc.includes('imageType: isStyleThumbnail')
  && imagesRouteSrc.includes('style: styleOverride'))
const thumbBranch = imagesRouteSrc.slice(
  imagesRouteSrc.indexOf('if (isStyleThumbnail) {'),
  imagesRouteSrc.indexOf('} else if (isShotFrame) {'),
)
check('样例图走【本地组词】(composeFinalImagePrompt) ⇒ 零 LLM 调用',
  thumbBranch.includes('composeFinalImagePrompt')
  && !thumbBranch.includes('sanitizeImagePrompt') && !thumbBranch.includes('await '),
  thumbBranch.slice(0, 200))
check('GET /images 支持按 style / image_type 过滤 (生成记录要能按风格 slug 查到)',
  imagesRouteSrc.includes("c.req.query('style')") && imagesRouteSrc.includes("c.req.query('image_type')")
  && imagesRouteSrc.includes('r.style === styleSlug') && imagesRouteSrc.includes('r.imageType === imageType'))
const dramaPageSrc = readSrc('frontend/app/pages/drama/[id]/index.vue')
check('前端画风选择处能显示样例图 (按 style 取 image_type=style_thumbnail 的记录)',
  dramaPageSrc.includes('style_thumbnail') && dramaPageSrc.includes('styleThumbUrl') && dramaPageSrc.includes('style-thumb'))
check('样例图只是【展示】, 前端没有新增任何生图入口',
  !/imageAPI\.generate/.test(dramaPageSrc))

// ══════════════════════════════════════════════════════════════════════
// [样例] 12 种新画风一览表 (回执用)
// ══════════════════════════════════════════════════════════════════════
group('样例: 12 种新画风一览表 (镜头 token / 角色 token / 安全尾 / 相冲词表)')
for (const slug of NEW12) {
  const d = byslug(slug)
  console.log(`\n◆ ${d.label} (${d.slug}) —— ${d.hint || ''}`)
  console.log(`  镜头 token : ${d.shotTokens}`)
  console.log(`  角色 token : ${d.characterTokens}`)
  console.log(`  安全尾     : ${d.suffix}`)
  console.log(`  相冲词表   : ${d.conflictWords.join(' / ')}`)
}
console.log('\n--- 同一镜头 (drama 31 镜 #2) · 水彩 / 电影感 / 邵氏 三种风格的最终提示词全文 ---')
for (const slug of ['watercolor', 'cinematic', 'shaw']) {
  const out = composeFinalImagePrompt({ style: slug, assetKind: 'shot', subject: SUBJECT })
  console.log(`\n--- ${byslug(slug).label} (${slug}) ---\n${out.prompt}`)
}

console.log(`\n断言组 (msg-20261207-024 画风体系 2.0): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
