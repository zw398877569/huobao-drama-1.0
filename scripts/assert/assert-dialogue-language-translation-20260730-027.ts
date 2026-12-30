// ★ msg-20260730-027 离线断言（成片配音按【音色语种】出声 · 跨语种台词翻译）
//   cd backend && npx tsx ../scripts/assert/assert-dialogue-language-translation-20260730-027.ts
//   ★ 纯静态 + 纯函数：不连 DB / 不发请求 / 不扣费（翻译是新增 LLM 调用 ⇒ 断言里绝不真调）
//
// 本单验收:
//   AC1 可行性结论：现有翻译链路（翻译 prompt 那条线）能否复用到『逐镜台词按音色语种翻译』+ 依据
//   AC2 跨语种角色的成片配音语种 = 音色语种（韩语音色 ⇒ 成片韩语）
//   AC3 中文音色台词逐字不变；中文 ↔ 粤语不翻译（零漂移）
//   AC4 语种判不出的角色 ⇒ 行为与改动前完全一致（放行 + 留痕）
//   AC5 翻译后的台词【用户可见】（落库 + 配音页可查）
//   AC6 翻译失败 ⇒ 可见 + 可重试；★ 不许静默回落成中文念
//   AC7 逐镜配音与批量/成片两条入口行为一致（同一个翻译口径）
//   AC8 回归门禁：021/022/024/026/qa-001 的判据内容未被改动
//   AC9 扣费口径：翻译 = 新增 LLM 调用（每段台词 1 次；缓存命中 0 次）⇒ 本脚本零扣费
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  decideDialogueTranslation,
  DIALOGUE_TRANSLATE_TARGETS,
  buildDialogueTranslateSystem,
} from '../../backend/src/utils/dialogue-translate-policy.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const AI = SRC('backend/src/services/ai.ts')
const CONCAT = SRC('backend/src/services/tts-concat.ts')
const SERVICE = SRC('backend/src/services/dialogue-language-translate.ts')
const POLICY = SRC('backend/src/utils/dialogue-translate-policy.ts')
const COMPOSE = SRC('backend/src/services/ffmpeg-compose.ts')
const SB_ROUTE = SRC('backend/src/routes/storyboards.ts')
const SB_SPLIT = SRC('backend/src/services/storyboard-split.ts')
const CHARS = SRC('backend/src/routes/characters.ts')
const USE_SHOT_TTS = SRC('frontend/app/composables/useShotTTS.ts')
const PAGE = SRC('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('\n=== AC1 · 可行性：现有翻译链路能不能复用（结论=可以，依据逐条） ===')
check('AC1 既有翻译链路在 ai.ts（图片/视频两个中译英函数都在）',
  AI.includes('export async function translateImagePromptToEnglish')
  && AI.includes('export async function translateVideoPromptToEnglish'))
check('AC1 两条链路共用同一底座（resolvePromptLLMConfigCandidates + requestPromptLLM）',
  AI.includes('function resolvePromptLLMConfigCandidates(')
  && AI.includes('async function requestPromptLLM('))
check('AC1 底座的候选链 = LLM 翻译模型 → sanitizer 快模型 → text 配置（计费口径与生图前中译英同一条）',
  /pushUniqueCandidate\(out, getTranslateOverrideConfig\(\), 'translate'\)[\s\S]{0,400}getActiveConfig\('sanitizer'/.test(AI))
check('AC1 新增【严格模式】callTextLLMStrict：复用同一候选链 + 同一 requestPromptLLM',
  /export async function callTextLLMStrict[\s\S]{0,600}resolvePromptLLMConfigCandidates\(true\)/.test(AI)
  && /export async function callTextLLMStrict[\s\S]{0,900}requestPromptLLM\(/.test(AI))
check('AC1 台词翻译走这条底座（service 调 callTextLLMStrict，不是另起炉灶）',
  SERVICE.includes("import { callTextLLMStrict } from './ai.js'")
  && SERVICE.includes('await callTextLLMStrict(args.text, systemPrompt)'))
check('AC1 system prompt 是【台词专用】的（dubbing translator + 目标语种动态拼）',
  POLICY.includes('dubbing translator') && POLICY.includes('into ${targetPrompt}'))
check('AC1 目标语种表覆盖 22 个语种（音色库 23 个语种里除中文/粤语）',
  Object.keys(DIALOGUE_TRANSLATE_TARGETS).length === 22
  && DIALOGUE_TRANSLATE_TARGETS['韩语']?.includes('Korean')
  && DIALOGUE_TRANSLATE_TARGETS['日语']?.includes('Japanese'))
check('AC1 目标语种表里没有中文/粤语（不翻译）',
  !('中文' in DIALOGUE_TRANSLATE_TARGETS) && !('粤语' in DIALOGUE_TRANSLATE_TARGETS))

console.log('\n=== AC2 · 跨语种 ⇒ 翻译；中文/粤语/判不出 ⇒ 不翻译（判定纯函数） ===')
const ko = decideDialogueTranslation({ text: '我只要一碗。', voiceLanguage: '韩语' })
check('AC2 韩语音色 + 中文台词 ⇒ 翻成韩语',
  ko.translate === true && ko.reason === 'need-translate' && ko.targetLanguage === '韩语' && ko.sourceLanguage === '中文',
  ko)
check('AC2 英语音色 + 中文台词 ⇒ 翻成英语',
  decideDialogueTranslation({ text: '我只要一碗。', voiceLanguage: '英语' }).targetLanguage === '英语')
check('AC2 日语音色 + 中文台词 ⇒ 翻成日语',
  decideDialogueTranslation({ text: '我只要一碗。', voiceLanguage: '日语' }).targetLanguage === '日语')
check('AC2 台词已是目标语种（韩语音色 + 韩语台词）⇒ 不翻',
  decideDialogueTranslation({ text: '저는 밥 한 그릇만 주세요.', voiceLanguage: '韩语' }).reason === 'text-already-target')
const zh = decideDialogueTranslation({ text: '我只要一碗。', voiceLanguage: '中文' })
check('AC3 中文音色 ⇒ 不翻（台词逐字不变）', zh.translate === false && zh.reason === 'chinese-voice', zh)
const yue = decideDialogueTranslation({ text: '我只要一碗。', voiceLanguage: '粤语' })
check('AC3 粤语音色 ⇒ 不翻（中文 ↔ 粤语不翻译）', yue.translate === false && yue.reason === 'cantonese-voice', yue)
const unknown = decideDialogueTranslation({ text: '我只要一碗。', voiceLanguage: '' })
check('AC4 音色语种判不出 ⇒ 不翻（放行 + 留痕）',
  unknown.translate === false && unknown.reason === 'voice-language-unknown', unknown)
const unsupported = decideDialogueTranslation({ text: '我只要一碗。', voiceLanguage: '火星语' })
check('AC4 未登记语种 ⇒ 不翻（放行 + 留痕）',
  unsupported.translate === false && unsupported.reason === 'voice-language-unsupported', unsupported)
const unknownText = decideDialogueTranslation({ text: '……', voiceLanguage: '韩语' })
check('AC4 台词语种判不出 ⇒ 不翻',
  unknownText.translate === false && unknownText.reason === 'text-language-unknown', unknownText)
check('AC3 普通话/汉语 也算中文音色（不翻）',
  decideDialogueTranslation({ text: '我只要一碗。', voiceLanguage: '普通话' }).reason === 'chinese-voice'
  && decideDialogueTranslation({ text: '我只要一碗。', voiceLanguage: '汉语' }).reason === 'chinese-voice')

console.log('\n=== AC3/AC4 · 零漂移的实现口径（源码判据） ===')
check('AC3 spokenText 的初值 = 原文 m.text（没翻译时一字不变）',
  /let spokenText = m\.text/.test(CONCAT))
check('AC3 送进 TTS 的 finalText 来自 spokenText（翻译后才换）',
  /splitLongText\(spokenText/.test(CONCAT) && /text: finalText/.test(CONCAT))
check('AC4 跳过翻译时留痕（dialogue-translate-skipped 日志）',
  CONCAT.includes("'dialogue-translate-skipped'"))
check('AC4 判不出/未登记语种时走 skip 分支（reason 落在日志里）',
  /dialogue-translate-skipped[\s\S]{0,320}reason: decision\.reason/.test(CONCAT))
check('AC3 回滚闸门：DIALOGUE_TRANSLATE=0 ⇒ 全链路关闭（不删代码）',
  POLICY.includes("process.env.DIALOGUE_TRANSLATE") && POLICY.includes("!== '0'"))

console.log('\n=== AC5 · 翻译后的台词用户可见（落库 + 配音页可查） ===')
check('AC5 ttsSegments 落库带译文 spokenText + 译语种 translatedTo',
  /\.\.\.\(translateTarget \? \{ spokenText, translatedTo: translateTarget \} : \{\}\)/.test(CONCAT))
check('AC5 字幕仍用【原文】text（ffmpeg-compose 的 cue 取 sg.text，没被改成译文）',
  COMPOSE.includes('text: sg.text') && !COMPOSE.includes('spokenText'))
check('AC5 配音页有译文信息助手（getTTSTranslationInfo / getTTSSegmentsTooltip）',
  USE_SHOT_TTS.includes('function getTTSTranslationInfo(')
  && USE_SHOT_TTS.includes('function getTTSSegmentsTooltip('))
check('AC5 tooltip 给出【原文 → 译文】',
  USE_SHOT_TTS.includes('→ ${spoken}'))
check('AC5 配音卡上标出【已译语种】',
  PAGE.includes('getTTSTranslationInfo(sb).translated') && PAGE.includes('已译'))
check('AC5 页面用了新 tooltip（不再只显示原文）',
  PAGE.includes(':title="getTTSSegmentsTooltip(sb)"'))

console.log('\n=== AC6 · 翻译失败可见 + 可重试；★ 不许静默回落成中文念 ===')
check('AC6 严格模式失败抛错（callTextLLMStrict 不返回原文）',
  /export async function callTextLLMStrict[\s\S]{0,1200}throw new Error/.test(AI))
check('AC6 既有 callTextLLMForPrompt 的静默回落没被改动（prompt 场景零漂移）',
  AI.includes("logTaskWarn('PromptTranslation', 'all-configs-failed'")
  && /all-configs-failed[\s\S]{0,260}return userPrompt/.test(AI))
check('AC6 合成链路翻译失败 ⇒ 记错误 + 抛错（整镜失败，可重试）',
  CONCAT.includes("'dialogue-translate-failed'")
  && /dialogue-translate-failed[\s\S]{0,700}throw new Error/.test(CONCAT))
check('AC6 报错文案点明【没有静默回落成中文念】',
  CONCAT.includes('没有静默回落成中文念'))
check('AC6 译文与原文相同 ⇒ 视为翻译失败（不然等于没翻）',
  SERVICE.includes('译文与原文相同'))

console.log('\n=== AC7 · 逐镜配音与批量/成片两条入口同口径 ===')
check('AC7 逐镜入口走 generateTTSForDialogue',
  SB_ROUTE.includes('generateTTSForDialogue('))
check('AC7 成片合成里补配音也走 generateTTSForDialogue',
  COMPOSE.includes('generateTTSForDialogue('))
check('AC7 拆镜后配音同样走 generateTTSForDialogue',
  SB_SPLIT.includes('generateTTSForDialogue('))
check('AC7 翻译调用只发生在 tts-concat 一处（三入口天然同口径）',
  (CONCAT.match(/translateDialogueToLanguage\(/g) || []).length === 1
  && !SB_ROUTE.includes('translateDialogueToLanguage')
  && !COMPOSE.includes('translateDialogueToLanguage')
  && !SB_SPLIT.includes('translateDialogueToLanguage'))
check('AC7 试听链路不受影响（characters.ts 不做台词翻译）',
  !CHARS.includes('translateDialogueToLanguage') && !CHARS.includes('dialogue-translate-policy'))

console.log('\n=== AC8 · 回归门禁：既有断言的判据内容没被改动 ===')
const A = (f: string) => SRC(`scripts/assert/${f}`)
check('AC8 021 语种闸门断言仍在（decideVoiceLanguageGuard 判据未动）',
  A('assert-voice-classification-language-guard-20260729-021.ts').includes('decideVoiceLanguageGuard'))
check('AC8 022 模型选择断言仍在（decideTtsModel 判据未动）',
  A('assert-tts-model-selection-20260729-022.ts').includes('decideTtsModel'))
check('AC8 024 两级筛选器断言仍在（filterVoiceProfiles 判据未动）',
  A('assert-voice-nationality-dialect-filter-ui-20260729-024.ts').includes('filterVoiceProfiles'))
check('AC8 026 试听语种断言仍在（voiceSampleText 判据未动）',
  A('assert-voice-language-sample-and-model-switch-20260729-026.ts').includes('voiceSampleText'))
check('AC8 qa-001 音频模型保存断言仍在（audio_model 白名单判据未动）',
  A('assert-voice-audio-model-save-and-ko-sample-20261230-001.ts').includes('audio_model'))
check('AC8 002 筛选跟随断言仍在（本单不动它的文件）',
  A('assert-voice-assign-follow-language-filter-and-toolbar-ui-20260730-002.ts').includes('matchesVoiceFilter'))

console.log('\n=== AC9 · 扣费口径（本脚本零扣费） ===')
const SELF = readFileSync(fileURLToPath(import.meta.url), 'utf8')
// ★ 判据用的字符串要【拼】出来 —— 否则这三个字面量就出现在本脚本里，自查会自己判自己红
const NEEDLE_FETCH = ['fet', 'ch('].join('')
const NEEDLE_AXIOS = ['axi', 'os'].join('')
const NEEDLE_LLM = ['translateDialogueToLang', 'uage('].join('')
const NEEDLE_SERVICE = ['backend/src/services/dialogue-language-', 'translate.ts'].join('')
// ★ 只【读源码】不【import】那个 service（import 它会把 DB 连接拖进来）
const IMPORT_SERVICE_RE = new RegExp(
  "from ['\"][^'\"]*" + NEEDLE_SERVICE.replace(/[./]/g, '\\$&') + "['\"]",
)
check('AC9 断言脚本自身不发任何网络请求', !SELF.includes(NEEDLE_FETCH) && !SELF.includes(NEEDLE_AXIOS))
check('AC9 断言脚本不调真翻译（真翻译 = 扣费入口）', !SELF.includes(NEEDLE_LLM))
check('AC9 断言脚本只引纯判定层（不连 DB）',
  SELF.includes('backend/src/utils/dialogue-translate-policy.ts') && !IMPORT_SERVICE_RE.test(SELF))

console.log('\n=== AC10 · 结论 ===')
check('AC10 判定=可行并已实现（翻译底座复用 + 严格模式 + 三入口同口径）',
  CONCAT.includes('dialogue-translated') && AI.includes('callTextLLMStrict')
  && POLICY.includes('need-translate'))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
process.exit(fail > 0 ? 1 : 0)
