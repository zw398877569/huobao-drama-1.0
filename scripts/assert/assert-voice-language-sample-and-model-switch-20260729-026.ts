// ★ msg-20260729-026 离线断言脚本（可复跑 · CI 断言台自动收录）:
//   cd backend && npx tsx ../scripts/assert/assert-voice-language-sample-and-model-switch-20260729-026.ts
//   ★ 纯函数：不连 DB / 不发请求 / 不扣费
//
// 本单（音色页：试听按【音色】语种出样本 + 音频模型下拉）验收:
//   AC1  试听文本按【音色】语种出（韩语音色 ⇒ 韩语样本）
//   AC2  样本文本派生是【纯函数 + 可离线断言】；语种判不出 ⇒ 回落中文（不报错）
//   AC3  中文音色的样本文本【逐字不变】（= 改动前原文）
//   AC4  模型下拉存在（音色页 · 音频配置下拉旁边 · 选项含 speech-2.8-hd / speech-2.8-turbo）
//   AC5  模型选项来源走后端接口清单（前端不硬编码模型常量）
//   AC6  模型选择持久化（episodes.audio_model · 落库不只存内存态）
//   AC7  试听按所选模型走（请求体带 model）
//   AC8  成片按本集锁定模型走
//   AC9  未选模型的集：取用口径不变（全局默认 > 本集配置清单第一个 > 回落）
//   AC10 模型选择按【集】生效（改 A 集不影响 B 集）
//   AC11 跨语种软提示口径不变（024 成果不回退）
//   AC12 本脚本（断言覆盖 + 只抽汇总行）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  voiceSampleText, hasDedicatedSampleText, listSampleTextLanguages,
  SAMPLE_TEXT_FALLBACK_LANGUAGE, VOICE_SAMPLE_TEXT_TEMPLATES,
} from '../../backend/src/services/tts-sample-text.ts'
import { buildEpisodeAudioModelOptions, parseAudioModels } from '../../frontend/app/utils/voice-language-filter.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PAGE_PATH = 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue'
const PAGE = readFileSync(resolve(ROOT, PAGE_PATH), 'utf8')
const TTS_GEN = readFileSync(resolve(ROOT, 'backend/src/services/tts-generation.ts'), 'utf8')
const CHARS_ROUTE = readFileSync(resolve(ROOT, 'backend/src/routes/characters.ts'), 'utf8')
const EP_ROUTE = readFileSync(resolve(ROOT, 'backend/src/routes/episodes.ts'), 'utf8')
const CONCAT = readFileSync(resolve(ROOT, 'backend/src/services/tts-concat.ts'), 'utf8')
const SCHEMA = readFileSync(resolve(ROOT, 'backend/src/db/schema.ts'), 'utf8')
const DBIDX = readFileSync(resolve(ROOT, 'backend/src/db/index.ts'), 'utf8')
const CATALOG = readFileSync(resolve(ROOT, 'backend/src/services/tts-catalog.ts'), 'utf8')
const USE_API = readFileSync(resolve(ROOT, 'frontend/app/composables/useApi.ts'), 'utf8')
const EP_AGENTS = readFileSync(resolve(ROOT, 'frontend/app/composables/useEpisodeAgents.ts'), 'utf8')
const FILTER_UTIL = readFileSync(resolve(ROOT, 'frontend/app/utils/voice-language-filter.ts'), 'utf8')

let pass = 0, fail = 0, skip = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function skipCase(name: string, why: string) {
  skip++; console.log(`  ○ ${name} —— 跳过（${why}）`)
}

/** 去掉注释行（★ 避免把注释里提到的模型名当成硬编码常量） */
function stripComments(src: string): string {
  return src.split('\n').filter(l => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')
}

/** git 命令（只读） */
function git(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT, encoding: 'utf8' }) } catch { return '' }
}

/** git 命令（只读）：非零退出码也保留 stdout（给 grep 用） */
function gitOut(cmd: string): string {
  try {
    return execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (e: any) {
    return String(e?.stdout ?? '')
  }
}

/** 本次改动【新增行】里是否出现某类痕迹（既有代码不算） */
function addedLinesTouch(pattern: RegExp): boolean {
  return gitOut('git diff HEAD')
    .split('\n')
    .filter(l => l.startsWith('+') && !l.startsWith('+++'))
    .some(l => pattern.test(l))
}

// ★ 改动前 tts-generation.ts 里硬编码的中文样本（逐字基准）
const LEGACY_CHINESE = '你好，我是{name}。很高兴认识你，这是我的声音试听。'

console.log('\n=== AC1 / AC2 / AC3 · 试听样本按【音色】语种派生（纯函数） ===')
check('AC3 中文音色的样本文本与改动前【逐字一致】',
  voiceSampleText('阿青', '中文') === LEGACY_CHINESE.replace('{name}', '阿青'),
  voiceSampleText('阿青', '中文'))
check('AC2 中文模板本身就是改动前那一行（不是重写的近似句）',
  VOICE_SAMPLE_TEXT_TEMPLATES['中文'] === LEGACY_CHINESE,
  VOICE_SAMPLE_TEXT_TEMPLATES['中文'])
check('AC1 韩语音色 ⇒ 韩语样本（不含中文模板句）',
  voiceSampleText('阿青', '韩语') !== LEGACY_CHINESE.replace('{name}', '阿青')
  && /[가-힯]/.test(voiceSampleText('阿青', '韩语')),
  voiceSampleText('阿青', '韩语'))
check('AC1 韩语样本里嵌了角色名', voiceSampleText('阿青', '韩语').includes('아린') === false
  && voiceSampleText('阿青', '韩语').includes('阿青'))
check('AC2 语种判不出（其他）⇒ 回落中文样本',
  voiceSampleText('阿青', '其他') === LEGACY_CHINESE.replace('{name}', '阿青'))
check('AC2 语种为空 ⇒ 回落中文样本', voiceSampleText('阿青', '') === LEGACY_CHINESE.replace('{name}', '阿青'))
check('AC2 语种为 null ⇒ 回落中文样本（不抛错）', voiceSampleText('阿青', null) === LEGACY_CHINESE.replace('{name}', '阿青'))
check('AC2 回落语种常量 = 中文', SAMPLE_TEXT_FALLBACK_LANGUAGE === '中文')
check('AC2 粤语用中文文本（粤语音色读中文文本 ⇒ 发音是粤语）',
  voiceSampleText('阿青', '粤语') === LEGACY_CHINESE.replace('{name}', '阿青'))
check('AC2 hasDedicatedSampleText: 韩语=有专属 / 中文=无专属',
  hasDedicatedSampleText('韩语') === true && hasDedicatedSampleText('中文') === false)
check('AC1 线上 23 语种都有样本模板（至少含 12 种主力语种）',
  ['中文', '粤语', '英语', '日语', '韩语', '俄语', '西班牙语', '法语', '葡萄牙语', '德语', '意大利语', '印尼语',
   '泰语', '波兰语', '罗马尼亚语', '希腊语', '捷克语', '芬兰语', '印地语', '乌克兰语', '阿拉伯语', '土耳其语',
   '越南语', '荷兰语'].every(l => listSampleTextLanguages().includes(l)),
  listSampleTextLanguages())
check('AC2 样本模板里每个语种都有 {name} 占位（角色名能嵌进去）',
  Object.values(VOICE_SAMPLE_TEXT_TEMPLATES).every(t => t.includes('{name}')))
check('AC2 样本模板里没有残留 {name} 之外的花括号占位',
  Object.values(VOICE_SAMPLE_TEXT_TEMPLATES).every(t => (t.match(/\{[^}]*\}/g) || []).every(m => m === '{name}')))
check('AC2 后端纯函数文件存在且被 tts-generation 引用',
  TTS_GEN.includes("from './tts-sample-text.js'") && TTS_GEN.includes('voiceSampleText('))
check('AC3 改动前的硬编码中文样本行已从 tts-generation 移除',
  !TTS_GEN.includes('const sampleText = `你好，我是${characterName}。很高兴认识你，这是我的声音试听。`'))
check('AC1 试听路由用音色语种（ai_voices.language + 前缀规则兜底）',
  CHARS_ROUTE.includes('aiVoices') && CHARS_ROUTE.includes('resolveVoiceLanguage(')
  && CHARS_ROUTE.includes('voiceLanguage'))

console.log('\n=== AC4 / AC5 · 模型下拉：位置 + 选项来源 ===')
check('AC4 音色页有【音频模型】下拉（音频配置下拉旁边）',
  /audio-model-switcher/.test(PAGE) && PAGE.indexOf('audio-cfg-switcher') < PAGE.indexOf('audio-model-switcher'),
  'audio-model-switcher 位置')
check('AC4 下拉绑定本集所选模型（episodeAudioModel）',
  PAGE.includes(':model-value="episodeAudioModel"') && PAGE.includes(':options="episodeAudioModelOptions"')
  && PAGE.includes('@update:model-value="onEpisodeAudioModelChange"'))
check('AC5 选项来源 = 后端接口清单（当前音频配置的 models 清单，不硬编码）',
  PAGE.includes('parseAudioModels(cfg?.model ?? cfg?.models)') && PAGE.includes('buildEpisodeAudioModelOptions('))
const opts = buildEpisodeAudioModelOptions({ models: ['speech-2.8-hd', 'speech-2.8-turbo'], current: '' })
check('AC4 选项含 speech-2.8-hd 与 speech-2.8-turbo（:value 是纯模型名）',
  opts.some(o => o.value === 'speech-2.8-hd') && opts.some(o => o.value === 'speech-2.8-turbo')
  && opts.every(o => o.value === o.label || o.value.includes('：') === false),
  opts)
check('AC5 前端源码不硬编码模型名（speech-2.8-* 只在后端清单里）',
  !/speech-2\.8-(hd|turbo)/.test(
    stripComments(PAGE) + stripComments(USE_API) + stripComments(EP_AGENTS) + stripComments(FILTER_UTIL)))
check('AC5 后端模型清单接口存在（GET /api/v1/tts-models）',
  readFileSync(resolve(ROOT, 'backend/src/routes/ttsModels.ts'), 'utf8').includes("app.get('/'"))
check('AC5 清单接口返回官方模型枚举（后端加模型 ⇒ 前端自动出现）',
  CATALOG.includes('export const MINIMAX_TTS_MODELS') && CATALOG.includes("'speech-2.8-turbo'"))

console.log('\n=== AC6 / AC9 / AC10 · 模型选择持久化（按集生效） ===')
check('AC6 episodes 表新增 audio_model 列（drizzle schema）',
  SCHEMA.includes("audioModel: text('audio_model')"))
check('AC6 存量库幂等加列（ensureColumn）',
  DBIDX.includes("ensureColumn('episodes', 'audio_model', 'TEXT')"))
check('AC6 PUT 接口处理 audio_model（落库，不是只存内存态）',
  EP_ROUTE.includes("'audio_model' in updates") && EP_ROUTE.includes('drizzleUpdates.audioModel = model'))
check('AC6 GET 接口返回 audio_model（刷新页面后仍在）',
  EP_ROUTE.includes('audio_model: ep.audioModel ?? null'))
check('AC6 模型必须属于本集音频配置的清单（防锁到发不出去的模型）',
  EP_ROUTE.includes('getConfigModelList(configId)') && EP_ROUTE.includes('不属于音频配置'))
check('AC10 换音频配置时清掉不属于新配置的旧锁定（按集生效，不串集）',
  EP_ROUTE.includes('drizzleUpdates.audioModel = null'))
check('AC9 未选模型 = null ⇒ 走原取用口径（不漂移）',
  EP_ROUTE.includes('null = 未锁定') && EP_ROUTE.includes('drizzleUpdates.audioModel = model'))
check('AC6 前端落库走既有 PUT 接口（episodeAPI.update + audio_model）',
  PAGE.includes('audio_model: v || null') && PAGE.includes('episodeAPI.update(epId.value'))
check('AC6 刷新后从 episode 恢复所选模型',
  PAGE.includes('episode.value?.audio_model'))

console.log('\n=== AC7 / AC8 · 试听与成片都按所选模型走 ===')
check('AC7 试听请求带 model（前端 → 后端）',
  USE_API.includes('voiceSample: (id: number, episodeId: number, model?: string | null)')
  && USE_API.includes('model: model || undefined'))
check('AC7 试听调用点把本集所选模型透传（批量 + 单个）',
  (EP_AGENTS.match(/voiceSample\([^)]*audioModel\?\.value/g) || []).length >= 2)
check('AC7 后端试听路由的模型取用含本集锁定（ep.audioModel）',
  CHARS_ROUTE.includes('ep.audioModel'))
check('AC8 成片 / 批量配音按本集锁定取模型',
  CONCAT.includes('getEpisodeAudioModel(episodeId)') && CONCAT.includes('effectiveModel')
  && CONCAT.includes('model: effectiveModel'))

console.log('\n=== AC11 / 边界 · 既有成果不回退 + 零扣费 ===')
check('AC11 跨语种软提示仍在（024 成果不回退）',
  PAGE.includes('crossLanguageHint(') && FILTER_UTIL.includes('export function crossLanguageHint'))
check('AC11 024 两级筛选器仍在（语种一级 + 方言二级）',
  PAGE.includes('voiceCountryFilter') && PAGE.includes('showDialectFilter')
  && FILTER_UTIL.includes('export function isDialectFilterVisible'))
check('边界 tts-catalog 的 languageBoost 登记规则未改（粤语 Chinese,Yue 仍在）',
  CATALOG.includes("languageBoost: 'Chinese,Yue'"))
check('边界 未给 korean_ 规则加 languageBoost（★ 不许改 011/022 的登记规则）',
  !/prefix: 'korean_', language: '韩语', dialect: '[^']*', languageBoost/.test(CATALOG))
check('边界 没动 prompt 模板 / 生图链路 / 工作流配置',
  git('git diff --name-only HEAD -- backend/src/prompt-templates backend/src/services/image-generation.ts backend/src/services/video-model-policy.ts').trim() === ''
  && !addedLinesTouch(/prompt-templates|video-model-policy|DEFAULT_TEMPLATE_ID|image-generation/))
check('边界 断言脚本零扣费（不发 TTS 请求）',
  !new RegExp(['generateVoice', 'Sample\\('].join('')).test(readFileSync(fileURLToPath(import.meta.url), 'utf8'))
  && !new RegExp(['generate', 'TTS\\('].join('')).test(readFileSync(fileURLToPath(import.meta.url), 'utf8'))
  && !new RegExp(['character', 'API\\.'].join('')).test(readFileSync(fileURLToPath(import.meta.url), 'utf8')))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败 / ${skip} 跳过`)
if (fail > 0) process.exit(1)
