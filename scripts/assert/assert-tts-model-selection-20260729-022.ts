// ★ msg-20260729-022 离线断言脚本（可复跑 · CI 断言台自动收录）:
//   cd backend && npx tsx ../scripts/assert/assert-tts-model-selection-20260729-022.ts
//   ★ 纯函数 + 读源码：不连 DB / 不发请求 / 不扣费
//
// 背景（2026-12-29 用户拍板 D3）: 音色库里 310 条音色归好了、可筛了，但合成时【永远只用清单第一个】
//   (speech-2.8-hd) ⇒ 官方 8 个模型里 turbo 等形同摆设，没有任何入口能切；
//   旧系列模型 (speech-01*/speech-02*) 不支持 Persian/Filipino/Tamil，现状只等平台报错。
// 本脚本守住:
//   A 三级优先级（页面显式 > 全局默认 > 本集配置清单第一个）
//   B 没配全局默认时旧行为不变（解析结果 = 改动前请求体里的模型）
//   C 旧系列 + 三语种被拦（请求前）
//   D 其它模型 + 该语种不被误拦；前端可用的兼容性口径
//   E 路由/透传/不落库（全局默认 audio 放开、请求级 model 透传到请求体、绝不写库）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  checkTtsModelLanguageSupport,
  decideTtsModel,
  isLegacyTtsModel,
  listTtsModelsForLanguageBoost,
  unsupportedLanguageBoostsByModel,
} from '../../backend/src/services/tts-model-policy.ts'
import { MINIMAX_DEFAULT_MODEL } from '../../backend/src/services/tts-catalog.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const GEN_SRC = SRC('backend/src/services/tts-generation.ts')
const CONCAT_SRC = SRC('backend/src/services/tts-concat.ts')
const PREVIEW_SRC = SRC('backend/src/services/tts-preview.ts')
const AI_CFG_SRC = SRC('backend/src/routes/aiConfigs.ts')
const TTS_MODELS_SRC = SRC('backend/src/routes/ttsModels.ts')
const SB_SRC = SRC('backend/src/routes/storyboards.ts')
const CHAR_SRC = SRC('backend/src/routes/characters.ts')

/**
 * ★ msg-20260729-026 起：请求级 model 的传递写法从字面量透传改成【先算 effectiveModel 再透传】
 *   ⇒ 这里改成【括号配平取实参】再判 model 有没有真的传进去（判据仍是 022 单的口径，不放松）
 */
function callArgs(src: string, fn: string): string {
  const i = src.indexOf(fn + '(')
  if (i < 0) return ''
  let depth = 1, start = i + fn.length + 1, j = start
  while (j < src.length && depth > 0) {
    const c = src[j]
    if (c === '(') depth++
    else if (c === ')') depth--
    j++
  }
  return src.slice(start, j - 1)
}

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 三级优先级]')
const explicit = decideTtsModel({
  explicitModel: 'speech-2.8-turbo',
  globalDefaultModel: 'speech-2.6-hd',
  configModels: ['speech-2.8-hd'],
})
check('① 页面显式传参最高（盖过全局默认）',
  explicit.model === 'speech-2.8-turbo' && explicit.source === 'request', explicit)
const globalDefault = decideTtsModel({
  globalDefaultModel: 'speech-2.8-turbo',
  configModels: ['speech-2.8-hd'],
})
check('② 全局默认盖过本集配置清单第一个',
  globalDefault.model === 'speech-2.8-turbo' && globalDefault.source === 'global_default', globalDefault)
const configFirst = decideTtsModel({ configModels: ['speech-2.8-hd', 'speech-2.8-turbo'] })
check('③ 都没有 ⇒ 本集配置清单第一个',
  configFirst.model === 'speech-2.8-hd' && configFirst.source === 'config_first', configFirst)
const fallback = decideTtsModel({})
check('④ 全空 ⇒ 回落常量（= 改动前的请求体模型）',
  fallback.model === MINIMAX_DEFAULT_MODEL && fallback.source === 'fallback_default', fallback)
const blank = decideTtsModel({ explicitModel: '   ', configModels: ['speech-2.8-hd'] })
check('★ 空白串当作没传（不劫持回落）',
  blank.model === 'speech-2.8-hd' && blank.source === 'config_first', blank)

console.log('\n[B 没配全局默认时旧行为不变]')
const prodConfig = decideTtsModel({ configModels: ['speech-2.8-hd'] })
check('★ 生产音频配置的清单第一个 = 回落常量（请求体逐字不变）',
  prodConfig.model === MINIMAX_DEFAULT_MODEL, prodConfig)
check('★ 解析结果透传到 provider 请求体（requestParams）',
  GEN_SRC.includes('requestParams') && GEN_SRC.includes('buildGenerateRequest(config, requestParams)'))
check('★ 解析结果记进日志（modelSource 可回溯）',
  GEN_SRC.includes('modelSource: modelDecision.source'))

console.log('\n[C 旧系列 + 三语种被拦]')
for (const m of ['speech-01-hd', 'speech-01-turbo', 'speech-02-hd', 'speech-02-turbo']) {
  for (const lang of ['Persian', 'Filipino', 'Tamil']) {
    const r = checkTtsModelLanguageSupport({ model: m, languageBoost: lang })
    check(`${m} + ${lang} ⇒ 拦`, r.ok === false && !!r.reason, r)
  }
}
check('★ 拦截发生在请求之前（校验在 fetch 之前）',
  GEN_SRC.indexOf('checkTtsModelLanguageSupport') < GEN_SRC.indexOf('await fetch('))
check('★ 旧系列识别（speech-01*/speech-02*）',
  isLegacyTtsModel('speech-02-hd') && isLegacyTtsModel('speech-01-turbo')
  && !isLegacyTtsModel('speech-2.8-hd') && !isLegacyTtsModel('speech-2.6-turbo'))

console.log('\n[D 不误拦 + 前端口径]')
check('speech-2.8-hd + Persian ⇒ 放行',
  checkTtsModelLanguageSupport({ model: 'speech-2.8-hd', languageBoost: 'Persian' }).ok === true)
check('speech-2.6-hd + Filipino ⇒ 放行',
  checkTtsModelLanguageSupport({ model: 'speech-2.6-hd', languageBoost: 'Filipino' }).ok === true)
check('speech-02-hd + Chinese（其它语种）⇒ 放行',
  checkTtsModelLanguageSupport({ model: 'speech-02-hd', languageBoost: 'Chinese' }).ok === true)
check('没传 language_boost ⇒ 放行',
  checkTtsModelLanguageSupport({ model: 'speech-02-hd' }).ok === true)
const persianModels = listTtsModelsForLanguageBoost('Persian')
check('★ Persian 下可选模型不含旧系列、含 2.8',
  !persianModels.some((m) => isLegacyTtsModel(m.id)) && persianModels.some((m) => m.id === 'speech-2.8-hd'),
  persianModels.map((m) => m.id))
const byModel = unsupportedLanguageBoostsByModel()
check('★ 每个旧系列模型都标了三语种',
  ['speech-01-hd', 'speech-02-hd'].every((m) => (byModel[m] || []).length === 3), byModel)
check('★ 新系列模型没有禁用语种',
  !byModel['speech-2.8-hd'] && !byModel['speech-2.6-turbo'], byModel)

console.log('\n[E 路由 / 透传 / 不落库]')
check('★ 全局默认接口放开 audio（PUT 白名单）',
  AI_CFG_SRC.includes("serviceType !== 'audio'"))
check('★ 全局默认接口暴露 audio（GET 返回）',
  AI_CFG_SRC.includes("audio: getGlobalDefaultModel('audio')"))
check('★ 模型清单接口暴露 language_boost 兼容性（给 023 单过滤）',
  TTS_MODELS_SRC.includes('unsupportedLanguageBoostsByModel'))
check('★ 单镜配音接受请求级 model',
  SB_SRC.includes('generateTTSForDialogue(id, sb.episodeId, sb.dialogue, sb.atmosphere, body?.model)'))
check('★ 角色音色样本接受请求级 model',
  /body\??\.model/.test(CHAR_SRC)
  && /model\s*[:,=]|Model\b/.test(callArgs(CHAR_SRC, 'generateVoiceSample')))
check('★ 拼接链路把 model 透传给 generateTTS',
  /model\s*[:,=]|Model\b/.test(callArgs(CONCAT_SRC, 'generateTTS')))
check('★ 试听链路把 model 透传给 generateTTS',
  PREVIEW_SRC.includes('configId, model'))
check('★ 全程不写库（音频生成服务里没有 insert/update）',
  !/\.insert\(|\.update\(|db\.delete/.test(GEN_SRC))
check('★ 没改 ai_voices / 音色分类（021 那套没动）',
  !GEN_SRC.includes('resolveVoiceClassification') && !CONCAT_SRC.includes('resolveVoiceClassification'))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
