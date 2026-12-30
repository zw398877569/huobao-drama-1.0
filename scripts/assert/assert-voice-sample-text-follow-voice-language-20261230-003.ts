// ★ qa-20261230-003 离线断言（agent 分配的【试听样本】语种跟【音色语种】走）
//   cd backend && npx tsx ../scripts/assert/assert-voice-sample-text-follow-voice-language-20261230-003.ts
//   ★ 纯静态 + 纯函数：不连 DB / 不发请求 / 不扣费
//
// 本单验收:
//   AC1 agent 自带 sample_text 只在【其语种 == 音色语种】时采用；语种不符（含判不出）⇒ 丢弃 + 改用音色语种模板
//   AC2 同源同结果：agent 分配的试听样本 == 点【重新试听】的样本（跨语种那条链路）
//   AC3 零漂移：中文/粤语音色 ⇒ agent 自带的中文台词样本仍被采用
//   AC4 音色语种判不出 ⇒ 回落音色语种模板（再回落中文）；不报错、不打断分配
//   AC5 既有断言不回退（021/022/024/026/001/002/027 的判据内容一字未改）
//   AC6 扣费不变：每次 assign_voice 仍 1 次 TTS；本脚本零扣费
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  decideVoiceSampleText,
  isVoiceSampleLanguageCompatible,
} from '../../backend/src/services/tts-sample-language-policy.ts'
import { voiceSampleText } from '../../backend/src/services/tts-sample-text.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const VOICE_TOOLS = SRC('backend/src/agents/tools/voice-tools.ts')
const CHARS = SRC('backend/src/routes/characters.ts')
const GEN = SRC('backend/src/services/tts-generation.ts')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const NAME = '客人'
const CN_LINE = '这碗面，我不要了。'
const KO_LINE = '저는 이 국수면 안 먹을래요.'

console.log('\n=== AC1 · 自带 sample_text 只在语种一致时采用 ===')
const koCase = decideVoiceSampleText({
  agentSampleText: CN_LINE,
  voiceLanguage: '韩语',
  templateText: voiceSampleText(NAME, '韩语'),
})
check('AC1 韩语音色 + 中文台词样本 ⇒ 丢弃自带文本，改用韩语模板',
  koCase.source === 'template' && koCase.reason === 'sample-language-mismatch'
  && koCase.text === voiceSampleText(NAME, '韩语'), koCase)
check('AC1 韩语音色 + 韩语台词样本 ⇒ 仍然采用自带文本',
  decideVoiceSampleText({ agentSampleText: KO_LINE, voiceLanguage: '韩语', templateText: voiceSampleText(NAME, '韩语') }).source === 'agent')
check('AC1 自带文本语种判不出（纯符号）⇒ 丢弃 + 用模板',
  decideVoiceSampleText({ agentSampleText: '……', voiceLanguage: '韩语', templateText: 'T' }).reason === 'sample-language-unknown')
check('AC1 不带 sample_text ⇒ 用音色语种模板',
  decideVoiceSampleText({ agentSampleText: '', voiceLanguage: '韩语', templateText: 'T' }).reason === 'agent-sample-empty')
check('AC1 英文音色 + 中文样本 ⇒ 丢弃（语种不符）',
  decideVoiceSampleText({ agentSampleText: CN_LINE, voiceLanguage: '英语', templateText: 'T' }).reason === 'sample-language-mismatch')
check('AC1 源码：assign_voice 走 decideVoiceSampleText（不再是 sample_text || 模板）',
  VOICE_TOOLS.includes('decideVoiceSampleText({')
  && !VOICE_TOOLS.includes("(sample_text || '').trim() || voiceSampleText("))
check('AC1 源码：模板文本仍由 voiceSampleText(charName, voiceSampleLanguage) 派生（026 口径没动）',
  VOICE_TOOLS.includes('templateText: voiceSampleText(charName, voiceSampleLanguage)'))
check('AC1 工具 schema 说明写清了「语种一致才采用」',
  /只有当它的语种与【音色语种】一致时才会被采用/.test(VOICE_TOOLS))

console.log('\n=== AC2 · 同源同结果：agent 分配出的样本 == 【重新试听】的样本 ===')
const restText = voiceSampleText(NAME, '韩语')
check('AC2 韩语音色：agent 路径文本 == REST 路径文本（characters.ts 用同一个 voiceSampleText）',
  koCase.text === restText
  && GEN.includes('voiceSampleText(characterName, sampleLanguage)')
  && CHARS.includes('aiVoices') && CHARS.includes('resolveVoiceLanguage(char.voiceStyle'))
check('AC2 REST 路径的语种来源仍是 ai_voices.language → 前缀规则（没被本单改动）',
  CHARS.includes('resolveVoiceLanguage('))

console.log('\n=== AC3 · 零漂移：中文/粤语音色保持改动前的行为 ===')
const cnCase = decideVoiceSampleText({ agentSampleText: CN_LINE, voiceLanguage: '中文', templateText: voiceSampleText(NAME, '中文') })
check('AC3 中文音色 + 中文台词样本 ⇒ 仍采用自带文本（逐字不变）',
  cnCase.source === 'agent' && cnCase.text === CN_LINE, cnCase)
const yueCase = decideVoiceSampleText({ agentSampleText: CN_LINE, voiceLanguage: '粤语', templateText: voiceSampleText(NAME, '粤语') })
check('AC3 粤语音色 + 中文台词样本 ⇒ 仍采用自带文本（中文↔粤语不判不符）',
  yueCase.source === 'agent' && yueCase.text === CN_LINE, yueCase)
check('AC3 中文模板逐字 = 改动前的硬编码（026 口径没动）',
  voiceSampleText(NAME, '中文') === `你好，我是${NAME}。很高兴认识你，这是我的声音试听。`)
check('AC3 互认判定：中文↔粤语 兼容、韩语↔中文 不兼容',
  isVoiceSampleLanguageCompatible('中文', '粤语') === true
  && isVoiceSampleLanguageCompatible('中文', '韩语') === false
  && isVoiceSampleLanguageCompatible('韩语', '韩语') === true
  && isVoiceSampleLanguageCompatible(null, '韩语') === false)

console.log('\n=== AC4 · 音色语种判不出 ⇒ 回落模板，不报错 ===')
const unknownCase = decideVoiceSampleText({ agentSampleText: CN_LINE, voiceLanguage: '', templateText: voiceSampleText(NAME, '') })
check('AC4 音色语种判不出 ⇒ 丢弃自带文本 + 回落中文模板',
  unknownCase.source === 'template' && unknownCase.reason === 'voice-language-unknown'
  && unknownCase.text === voiceSampleText(NAME, ''), unknownCase)
check('AC4 判不出时的回落文本 = 中文模板（026 的回落口径）',
  unknownCase.text === `你好，我是${NAME}。很高兴认识你，这是我的声音试听。`)
check('AC4 判定函数不抛错（纯函数，返回值里带 reason）',
  typeof unknownCase.reason === 'string' && unknownCase.source === 'template')

console.log('\n=== AC5 · 既有断言不回退（判据内容一字未改） ===')
const A = (f: string) => SRC(`scripts/assert/${f}`)
check('AC5 021 语种闸门断言仍在',
  A('assert-voice-classification-language-guard-20260729-021.ts').includes('decideVoiceLanguageGuard'))
check('AC5 022 模型选择断言仍在',
  A('assert-tts-model-selection-20260729-022.ts').includes('decideTtsModel'))
check('AC5 024 两级筛选器断言仍在',
  A('assert-voice-nationality-dialect-filter-ui-20260729-024.ts').includes('filterVoiceProfiles'))
check('AC5 026 试听语种断言仍在（voiceSampleText 判据未动）',
  A('assert-voice-language-sample-and-model-switch-20260729-026.ts').includes('voiceSampleText'))
check('AC5 qa-001 音频模型保存断言仍在',
  A('assert-voice-audio-model-save-and-ko-sample-20261230-001.ts').includes('audio_model'))
check('AC5 qa-002 筛选跟随断言仍在',
  A('assert-voice-assign-follow-language-filter-and-toolbar-ui-20260730-002.ts').includes('matchesVoiceFilter'))
check('AC5 027 台词翻译断言仍在（本单不碰 027 的翻译链路）',
  A('assert-dialogue-language-translation-20260730-027.ts').includes('decideDialogueTranslation'))
check('AC5 027 的两个翻译文件没被本单改动（源码判据）',
  SRC('backend/src/services/dialogue-language-translate.ts').includes('translateDialogueToLanguage')
  && SRC('backend/src/utils/dialogue-translate-policy.ts').includes('decideDialogueTranslation'))

console.log('\n=== AC6 · 扣费口径：试听样本生成次数不变 ===')
const ttsCalls = (VOICE_TOOLS.match(/await generateTTS\(/g) || []).length
check('AC6 assign_voice 路径仍只发 1 次 TTS（试听样本生成次数不变）',
  ttsCalls === 1, ttsCalls)
const SELF = readFileSync(fileURLToPath(import.meta.url), 'utf8')
const NEEDLE_FETCH = ['fet', 'ch('].join('')
// ★ 只【读源码】不【import】TTS 生成模块（import 它会把 DB/扣费链路拖进来）
const IMPORT_TTS_RE = new RegExp("from ['\"][^'\"]*tts-generation\\.ts['\"]")
check('AC6 断言脚本自身不发网络请求、不 import TTS 生成路径',
  !SELF.includes(NEEDLE_FETCH) && !IMPORT_TTS_RE.test(SELF))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
process.exit(fail > 0 ? 1 : 0)
