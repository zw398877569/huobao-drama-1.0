// ★ msg-20261224-006 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-character-aesthetic-token-injection-20261224-006.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】
//   AC1  角色美学 token 真的进最终提示词: 生图侧 (镜头图 prompt) + 生视频侧 (视频 prompt)
//        —— 两种 prompt 形态都覆盖: 老格式 (角色外观 —— 王生(外貌:…)) 与新格式 (subject_definitions 一类)
//        —— 且覆盖 planner (V4) 拆解路径产出的新集 (那一路落库的 prompt 完全不含 token)
//   AC2  生图侧找不到可注入的外貌块 ⇒ 记告警 (不再静默跳过), 告警带剧 / 角色 / 镜头
//   AC3  生视频侧有等价兜底注入 ⇒ 新格式 prompt 形态下 token 也能进 (不能只在老格式生效)
//   AC4  注入命中 / 未命中都有可查日志 (事件名固定, 字段含剧 / 角色 / 镜头)
//   AC5  死文件 shot-aesthetic-injection.ts 已删除 + 业务代码不得再引用它
//   AC6  可机读判定: 纯函数返回值 + 静态接线核对 (不断言台全绿 ⇒ CI 判红)
//   AC7  零副作用: 改动文件里没有 DB 写入 / 生成调用 / 扣费入口
import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  injectAestheticIntoShotPrompt,
  ensureAestheticTokensInShotPrompt,
  type AestheticGateCharacter,
} from '../../backend/src/utils/character-aesthetic-gate.ts'
import {
  injectAestheticIntoVideoPrompt,
  appendAestheticToSubjectDefinitions,
  extractAppearanceBlockOwners,
} from '../../backend/src/utils/character-aesthetic-prompt-injection.ts'
import { getCharacterAestheticTokens } from '../../backend/src/constants/character-aesthetics.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

/** 递归列目录下的 .ts 文件 (守护断言: backend/src 里不得再引用死文件) */
function listFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name)
    if (entry.isDirectory()) out.push(...listFiles(full))
    else if (entry.name.endsWith('.ts')) out.push(full)
  }
  return out
}

// ── fixture ────────────────────────────────────────────────────────────────
const EA = getCharacterAestheticTokens('east-asian')          // 东亚脸正向 token
const WANG: AestheticGateCharacter = { name: '王生', isNonHuman: false }
const HUAPIN: AestheticGateCharacter = { name: '画皮女', isNonHuman: true }

/**
 * 生图侧【最终 prompt】—— 前端 buildShotImagePrompt 拼出来的那一份 (镜头图 prompt 的真身)。
 *   ★ 形态与 planner (V4) 拆解出来的新集一致: 前端拼的段里带『角色：王生』+『王生外貌:…』。
 */
const IMAGE_FINAL_PROMPT =
  '镜头标题：巷口相遇；画面描述：画皮女背对镜头走过石路，王生自墙根探出半个身子；角色：画皮女、王生；画皮女外貌:翠色鬼面，皮肤如浸水青布，满口锯齿；王生外貌:二十岁上下 | 清瘦长脸，浓眉，眼神警觉；地点：城南长巷'

/**
 * 生视频侧【最终 prompt】· 老格式 (general 模板): 角色外观段 —— 王生(外貌:…)
 */
const VIDEO_OLD_FORMAT =
  'integrated_multimodal_description: 暮色归人。角色外观(跨镜头保持一致) —— 王生(外貌:二十二三岁 | 鹅蛋脸, 柳叶眉)；王生坐在旧木椅上，低声说：「这纸上的字，你认得么？」 overall_soundscape: 夜风穿过窗棂。 non_diegetic_music: 留白。'

/**
 * 生视频侧【最终 prompt】· 新格式 (H3 官方四段): subject_definitions 一类。
 *   ★ planner 路径 + H3 模板产出的就是这一形态 —— 拆解期【完全不注入】角色美学 token。
 */
const VIDEO_NEW_FORMAT = [
  'subject_definitions:',
  '<Subject 1> is the young woman in a pale silk robe, her true appearance a green ghostlike face with water-soaked clothlike skin and long loose black hair.',
  '<Subject 2> is the young scholar in plain scholar\'s robes.',
  '',
  'detailed_description:',
  'The shot opens on a night alley; the scholar steps out from the wall and watches the woman pass.',
  '',
  'overall_soundscape:',
  'Night wind through the window lattice.',
  '',
  'non_diegetic_music:',
  'N/A',
].join('\n')

// ══════════════════════════════════════════════════════════════════════════
// [A] AC1 · 生图侧: 最终 prompt 里必须带角色美学 token
// ══════════════════════════════════════════════════════════════════════════
group('A AC1 生图侧: 角色美学 token 进最终镜头图 prompt')

const imgStructured = injectAestheticIntoShotPrompt(IMAGE_FINAL_PROMPT, EA, [HUAPIN, WANG])
check('AC1 真人角色的外貌块被注入了 token (结构化注入)',
  imgStructured.injected && imgStructured.text.includes(EA), imgStructured.reason)
check('AC1 非人角色的外貌块逐字保留 (不注入 token)',
  imgStructured.injectedCharacters.includes('王生')
  && !imgStructured.injectedCharacters.includes('画皮女'), imgStructured.injectedCharacters)

const imgFallback = ensureAestheticTokensInShotPrompt(IMAGE_FINAL_PROMPT, EA, [WANG])
check('AC1 LLM 改写把 token 洗掉后 ⇒ 尾部兜底把 token 补回最终 prompt',
  imgFallback.injected && imgFallback.text.includes(EA), imgFallback.reason)

// ★ planner 路径产出的新集: 落库的 image_prompt 里【没有】角色外貌块
//   ⇒ 结构化注入没得注 ⇒ 必须由尾部兜底把 token 补进最终 prompt (不然就是"设了档位看不到效果")
const PLANNER_IMAGE_PROMPT = '永久段：城南长巷，夜，青石板路。描述段：女子背对镜头走过石路，男子自墙根探出半个身子。'
const plannerStructured = injectAestheticIntoShotPrompt(PLANNER_IMAGE_PROMPT, EA, [WANG])
check('AC1 planner 路径的 image_prompt 没有外貌块 ⇒ 结构化注入不生效 (留痕: no-appearance-block)',
  !plannerStructured.injected && plannerStructured.reason === 'no-appearance-block', plannerStructured.reason)
const plannerFinal = ensureAestheticTokensInShotPrompt(PLANNER_IMAGE_PROMPT, EA, [WANG])
check('AC1 planner 路径的最终 prompt 里仍然带上了 token (尾部兜底)',
  plannerFinal.injected && plannerFinal.text.includes(EA), plannerFinal.reason)

// ══════════════════════════════════════════════════════════════════════════
// [B] AC3 · 生视频侧: 老格式 + 新格式都要带上 token
// ══════════════════════════════════════════════════════════════════════════
group('B AC3 生视频侧: 角色美学 token 进最终视频 prompt')

const vidOld = injectAestheticIntoVideoPrompt(VIDEO_OLD_FORMAT, EA, [WANG])
check('AC3 老格式 (角色外观 —— 王生(外貌:…)) ⇒ token 注进该角色的外貌块',
  vidOld.injected && vidOld.text.includes(EA), vidOld.reason)
check('AC3 老格式注入后, 四段结构与其它文字一字不少',
  vidOld.text.includes('integrated_multimodal_description:')
  && vidOld.text.includes('overall_soundscape:')
  && vidOld.text.includes('non_diegetic_music:')
  && vidOld.text.includes('这纸上的字，你认得么？'), vidOld.text.slice(0, 200))

const vidNew = injectAestheticIntoVideoPrompt(VIDEO_NEW_FORMAT, EA, [WANG])
check('AC3 新格式 (subject_definitions 一类) ⇒ token 也进得了最终 prompt',
  vidNew.injected && vidNew.text.includes(EA), vidNew.reason)
check('AC3 新格式注入后, H3 四段结构逐字保留',
  vidNew.text.includes('subject_definitions:')
  && vidNew.text.includes('detailed_description:')
  && vidNew.text.includes('overall_soundscape:')
  && vidNew.text.includes('non_diegetic_music:'), vidNew.text.slice(0, 200))
check('AC3 新格式注入落在 subject_definitions 段内 (不是甩到段外)',
  vidNew.text.indexOf(EA) > vidNew.text.indexOf('subject_definitions:')
  && vidNew.text.indexOf(EA) < vidNew.text.indexOf('detailed_description:'), vidNew.reason)

// ★ 通用格式 (既没有外貌块, 也没有 subject_definitions 段) ⇒ 尾部兜底
const vidGeneric = injectAestheticIntoVideoPrompt('A young scholar stands in the alley.', EA, [WANG])
check('AC3 没有可定位的段 ⇒ 尾部兜底把 token 补进最终 prompt',
  vidGeneric.injected && vidGeneric.text.includes(EA), vidGeneric.reason)

// ── 闸门口径: 与生图侧同源 (无人镜 / 全非人 ⇒ 一个字节都不改) ──────────────
const vidNoChar = injectAestheticIntoVideoPrompt(VIDEO_NEW_FORMAT, EA, [])
check('AC3 无人镜 ⇒ 视频 prompt 一个字节都不改',
  vidNoChar.text === VIDEO_NEW_FORMAT && !vidNoChar.injected && vidNoChar.reason === 'no-characters-in-shot', vidNoChar.reason)
const vidAllNonHuman = injectAestheticIntoVideoPrompt(VIDEO_NEW_FORMAT, EA, [HUAPIN])
check('AC3 全非人角色 ⇒ 视频 prompt 一个字节都不改 (不凭空塞人脸描述)',
  vidAllNonHuman.text === VIDEO_NEW_FORMAT && !vidAllNonHuman.injected
  && vidAllNonHuman.reason === 'all-characters-non-human', vidAllNonHuman.reason)

const vidIdempotent = injectAestheticIntoVideoPrompt(vidNew.text, EA, [WANG])
check('AC3 幂等: 再注一次不改一个字节',
  vidIdempotent.text === vidNew.text && vidIdempotent.reason === 'already-present', vidIdempotent.reason)

// ══════════════════════════════════════════════════════════════════════════
// [C] AC2 · 生图侧告警 + 外貌块主人反查
// ══════════════════════════════════════════════════════════════════════════
group('C AC2 生图侧: 找不到可注入的外貌块要告警 (不再静默跳过)')

const imgRouteSrc = readSrc('backend/src/routes/images.ts')
check('AC2 生图侧有【未注入】告警事件 (character-aesthetic-not-injected)',
  imgRouteSrc.includes('character-aesthetic-not-injected'))
check('AC2 告警里带剧 / 角色 / 镜头三个字段',
  /character-aesthetic-not-injected'[\s\S]{0,600}?dramaId:/.test(imgRouteSrc)
  && /character-aesthetic-not-injected'[\s\S]{0,600}?characters:/.test(imgRouteSrc)
  && /character-aesthetic-not-injected'[\s\S]{0,600}?storyboardId:/.test(imgRouteSrc))
check('AC2 告警只在【找不到可注入的外貌块】时记 (reason = no-appearance-block)',
  imgRouteSrc.includes("injected.reason === 'no-appearance-block'")
  && imgRouteSrc.includes('logTaskWarn'))
check('AC2 关联表缺行时 ⇒ 按提示词里的『X外貌:』块反查角色 (prompt 说他在画面里)',
  imgRouteSrc.includes('extractAppearanceBlockOwners')
  && imgRouteSrc.includes('resolveCharactersByName')
  && imgRouteSrc.includes('character-aesthetic-characters-by-name'))

check('AC2 外貌块主人反查: 能认出角色名 (容错老格式的左括号)',
  JSON.stringify(extractAppearanceBlockOwners(IMAGE_FINAL_PROMPT)) === JSON.stringify(['画皮女', '王生'])
  && JSON.stringify(extractAppearanceBlockOwners('角色外观 —— 王生(外貌:二十三岁)')) === JSON.stringify(['王生']),
  extractAppearanceBlockOwners(IMAGE_FINAL_PROMPT))

const subjectOnly = appendAestheticToSubjectDefinitions(VIDEO_NEW_FORMAT, EA)
check('AC2 subject_definitions 段注入是【追加】, 不改段结构',
  subjectOnly.changed
  && subjectOnly.text.includes('subject_definitions:')
  && subjectOnly.text.includes('detailed_description:')
  && subjectOnly.text.split('subject_definitions:').length === 2, subjectOnly.reason)

// ══════════════════════════════════════════════════════════════════════════
// [D] AC3 · AC4 · 视频侧的接线 (注入点必须在【请求发出前】) 
// ══════════════════════════════════════════════════════════════════════════
group('D AC3/AC4 生视频侧接线: 注入点在请求发出之前 + 日志可查')

const vidSvcSrc = readSrc('backend/src/services/video-generation.ts')
const injectIdx = vidSvcSrc.indexOf('injectAestheticIntoVideoPrompt(finalPrompt')
const buildIdx = vidSvcSrc.indexOf('const { url, method, headers, body, fallbackReason } = built')
check('AC3 视频侧调了 injectAestheticIntoVideoPrompt', injectIdx > 0)
check('AC3 注入点落在【请求发出前】(在 built 解构之前)',
  injectIdx > 0 && buildIdx > 0 && injectIdx < buildIdx, { injectIdx, buildIdx })
check('AC3 注入后重建 request (adapter 要把 prompt 放进它该放的字段)',
  vidSvcSrc.includes('built = adapter.buildGenerateRequest(config, { ...buildArgs, prompt: finalPrompt })'))
check('AC4 视频侧有命中日志 (character-aesthetic-injected) + 未命中告警 (character-aesthetic-not-injected)',
  vidSvcSrc.includes("'character-aesthetic-injected'") && vidSvcSrc.includes("'character-aesthetic-not-injected'"))
check('AC4 视频侧日志字段含剧 / 角色 / 镜头',
  /character-aesthetic-injected'[\s\S]{0,600}?dramaId:/.test(vidSvcSrc)
  && /character-aesthetic-injected'[\s\S]{0,600}?storyboardId:/.test(vidSvcSrc)
  && /character-aesthetic-injected'[\s\S]{0,600}?injectedCharacters:/.test(vidSvcSrc))
// ★ msg-20261224-007: 视频侧取档位改成【共用注入包】resolveDramaAestheticBundle (v2 → 旧列 → neutral)
check('AC7 视频侧只读不写 (注入用的是只读查询模块)',
  vidSvcSrc.includes('resolveShotAestheticCharacters') && vidSvcSrc.includes('resolveDramaAestheticBundle'))

// ══════════════════════════════════════════════════════════════════════════
// [E] AC5 · 死文件已删除 + 业务代码不得再引用
// ══════════════════════════════════════════════════════════════════════════
group('E AC5 死文件 shot-aesthetic-injection.ts 已删除, 业务代码不得再引用')

const legacyPath = 'backend/src/utils/shot-aesthetic-injection.ts'
check('AC5 死文件已删除', !existsSync(resolve(ROOT, legacyPath)))
check('AC5 业务代码里没有任何地方 import 它',
  !readSrc('backend/src/routes/images.ts').includes('shot-aesthetic-injection')
  && !readSrc('backend/src/routes/characters.ts').includes('shot-aesthetic-injection')
  && !readSrc('backend/src/services/video-generation.ts').includes('shot-aesthetic-injection')
  && !readSrc('backend/src/agents/tools/storyboard-tools.ts').includes('shot-aesthetic-injection'))
const backendRefs = listFiles(resolve(ROOT, 'backend/src'))
  .filter(f => readFileSync(f, 'utf8').includes('shot-aesthetic-injection'))
check('AC5 backend/src 下没有任何文件再引用它 (业务代码 + 工具模块都扫一遍)',
  backendRefs.length === 0, backendRefs.map(f => f.replace(ROOT, '')))

// ══════════════════════════════════════════════════════════════════════════
// [F] AC6/AC7 · 零副作用 + 接线
// ══════════════════════════════════════════════════════════════════════════
group('F AC6/AC7 零副作用与接线')

// ★ 本单新增的两个模块必须零生成/零扣费 (两条路由本来就调生成 —— 那是它们的本职, 不在本单的检查面)
for (const file of [
  'backend/src/utils/character-aesthetic-prompt-injection.ts',
  'backend/src/utils/shot-aesthetic-characters.ts',
] as const) {
  const src = readSrc(file)
  check(`AC7 ${file} 里没有生成调用 (不生图·生视频·配音)`, !/generateImage|generateVideo|generateVoice/.test(src))
}
check('AC7 注入是纯函数 (同样的输入 → 同样的输出, 不碰别的字)',
  injectAestheticIntoVideoPrompt(VIDEO_OLD_FORMAT, EA, [WANG]).text
  === injectAestheticIntoVideoPrompt(VIDEO_OLD_FORMAT, EA, [WANG]).text
  && injectAestheticIntoShotPrompt(IMAGE_FINAL_PROMPT, EA, [WANG]).text
  === injectAestheticIntoShotPrompt(IMAGE_FINAL_PROMPT, EA, [WANG]).text)
check('AC7 角色美学事实源模块只读 (只有 select, 没有 insert/update/delete)',
  !/\.insert\(|\.update\(|\.delete\(/.test(readSrc('backend/src/utils/shot-aesthetic-characters.ts')))
check('AC6 注入闸门模块仍然零 DB / 零网络',
  !/\bdb\.|fetch\(|axios/.test(readSrc('backend/src/utils/character-aesthetic-gate.ts')))
check('AC6 档位表本身一个字没动 (3 档 + token 逐字)',
  getCharacterAestheticTokens('east-asian').startsWith('East Asian facial features, soft jawline')
  && getCharacterAestheticTokens('western').startsWith('Western European facial features')
  && getCharacterAestheticTokens('neutral') === '')

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
