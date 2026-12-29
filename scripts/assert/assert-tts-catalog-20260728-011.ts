/**
 * ★ msg-20260728-011: 语音模型 / 音色 / 方言 / 语种 清单 + 调用前校验 断言
 *
 * 【覆盖】
 *   A 官方模型清单（MiniMax 文档 speech-t2a-http 的 model 枚举，逐字对齐）
 *   B 官方 language_boost 语种清单（含粤语 Chinese,Yue）
 *   C 音色 → 语言/方言判定（官方 voice id 前缀口径）+ 同步不再按语种过滤
 *   D 调用前校验（参数拼装 → 落到配置 → 调用前校验）
 *   E 既有两条语音链路不回归（MiniMax 同步/异步 + 百炼）
 *   F 前端不硬编码方言/语种枚举（清单来自后端 /tts-models）
 *
 * 【零扣费 · 零 HTTP】只跑纯函数与本地断言
 */
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

async function main() {
  const cat = await import('../../backend/src/services/tts-catalog.ts')
  const { buildMinimaxTtsBody } = await import('../../backend/src/services/adapters/minimax-tts.ts')

  group('A 官方模型清单（AC1/AC2）')
  const ids = cat.MINIMAX_TTS_MODELS.map((m: any) => m.id)
  const official = ['speech-2.8-hd', 'speech-2.8-turbo', 'speech-2.6-hd', 'speech-2.6-turbo',
    'speech-02-hd', 'speech-02-turbo', 'speech-01-hd', 'speech-01-turbo']
  check('A1 模型清单与官方 model 枚举逐字一致（8 个）', JSON.stringify(ids) === JSON.stringify(official), ids)
  check('A2 默认模型仍是 speech-2.8-hd（不改用户现有默认）', cat.MINIMAX_DEFAULT_MODEL === 'speech-2.8-hd', cat.MINIMAX_DEFAULT_MODEL)
  check('A3 旧系列不支持的三个语种有注记', JSON.stringify(cat.MINIMAX_LEGACY_MODEL_UNSUPPORTED_LANGUAGES) === JSON.stringify(['Persian', 'Filipino', 'Tamil']))

  group('B 官方语种/方言清单（AC3）')
  const langs = cat.MINIMAX_LANGUAGE_BOOST_OPTIONS.map((l: any) => l.id)
  check('B1 language_boost 含粤语项 Chinese,Yue', langs.includes('Chinese,Yue'))
  check('B2 language_boost 含 auto', langs.includes('auto'))
  check('B3 language_boost 项数 = 官方枚举 41 项（40 语种标签 + auto）', langs.length === 41, { count: langs.length })
  check('B4 多语种覆盖（含英/日/韩/粤/俄/阿/西/法/德/泰/越/印）',
    ['English', 'Japanese', 'Korean', 'Chinese,Yue', 'Russian', 'Arabic', 'Spanish', 'French', 'German', 'Turkish', 'Vietnamese', 'Indonesian'].every(x => langs.includes(x)))

  group('C 音色 → 语言/方言 + 同步不再按语种过滤（AC3）')
  check('C1 Cantonese_* ⇒ 粤语 + languageBoost=Chinese,Yue',
    cat.resolveVoiceLanguage('Cantonese_GentleLady', '粤语女声').language === '粤语' &&
    cat.resolveVoiceLanguage('Cantonese_GentleLady', '').languageBoost === 'Chinese,Yue')
  check('C2 English_* ⇒ 英语', cat.resolveVoiceLanguage('English_Graceful_Lady', '').language === '英语')
  check('C3 Japanese_* ⇒ 日语', cat.resolveVoiceLanguage('Japanese_Whisper_Belle', '').language === '日语')
  check('C4 Chinese_* ⇒ 中文', cat.resolveVoiceLanguage('Chinese_Lyrical_Voice', '').language === '中文')
  check('C5 认不出的克隆音色 ⇒ 其他（不硬编语言）', cat.resolveVoiceLanguage('moss_audio_abc-123', '').language === '其他')
  check('C6 同步保留【非中文】音色（官方有的都留）',
    cat.shouldKeepMiniMaxVoice({ voice_id: 'English_Graceful_Lady', voice_name: 'x' }) === true &&
    cat.shouldKeepMiniMaxVoice({ voice_id: 'Japanese_Whisper_Belle', voice_name: 'x' }) === true &&
    cat.shouldKeepMiniMaxVoice({ voice_id: 'Cantonese_GentleLady', voice_name: 'x' }) === true)
  check('C7 同步仍过滤与语种无关的垃圾音色',
    cat.shouldKeepMiniMaxVoice({ voice_id: 'voice-jingpin-1', voice_name: 'x' }) === false &&
    cat.shouldKeepMiniMaxVoice({ voice_id: 'voice-beta-1', voice_name: 'x' }) === false)

  group('D 调用前校验（AC5）')
  const okSel = cat.validateTtsSelection({ provider: 'minimax', model: 'speech-2.8-hd', voice: 'English_Graceful_Lady', speed: 1, vol: 1, pitch: 0, languageBoost: 'English' })
  check('D1 合法选择 ⇒ ok', okSel.ok, okSel)
  check('D2 空 voice ⇒ 报错', !cat.validateTtsSelection({ provider: 'minimax', voice: '' }).ok)
  check('D3 speed 越界 ⇒ 报错', !cat.validateTtsSelection({ provider: 'minimax', voice: 'v', speed: 3 }).ok)
  check('D4 pitch 越界 ⇒ 报错', !cat.validateTtsSelection({ provider: 'minimax', voice: 'v', pitch: 20 }).ok)
  check('D5 vol 越界 ⇒ 报错', !cat.validateTtsSelection({ provider: 'minimax', voice: 'v', vol: 99 }).ok)
  check('D6 language_boost 不在官方枚举 ⇒ 报错',
    !cat.validateTtsSelection({ provider: 'minimax', voice: 'v', languageBoost: 'Klingon' }).ok)
  const unknown = cat.validateTtsSelection({ provider: 'minimax', model: 'speech-9.9-ultra', voice: 'v' })
  check('D7 未知模型 ⇒ 只告警不拦（不挡新模型）', unknown.ok && unknown.warnings.length > 0, unknown)
  const badEmotion = cat.validateTtsSelection({ provider: 'minimax', voice: 'v', emotion: 'whisper' })
  check('D8 不支持的 emotion ⇒ 只告警（既有降级 neutral 的行为不变）', badEmotion.ok && badEmotion.warnings.length > 0, badEmotion)

  group('E 参数拼装（AC5）+ 既有链路不回归（AC5）')
  const body0 = buildMinimaxTtsBody({ text: '你好', voice: 'Chinese_Lyrical_Voice' })
  check('E1 默认请求体逐字含既有字段（model/text/stream/voice_setting/audio_setting/subtitle_enable）',
    body0.model === 'speech-2.8-hd' && body0.text === '你好' && body0.stream === false &&
    body0.voice_setting.voice_id === 'Chinese_Lyrical_Voice' && body0.voice_setting.speed === 1 &&
    body0.voice_setting.vol === 1 && body0.voice_setting.pitch === 0 &&
    body0.voice_setting.emotion === 'neutral' && body0.audio_setting.sample_rate === 32000 &&
    body0.audio_setting.format === 'mp3' && body0.subtitle_enable === false, body0)
  check('E2 不传新参数 ⇒ 不出现 language_boost / pronunciation_dict（与改动前逐字一致）',
    !('language_boost' in body0) && !('pronunciation_dict' in body0))
  const bodyYue = buildMinimaxTtsBody({ text: '唔该', voice: 'Cantonese_GentleLady', languageBoost: 'Chinese,Yue', pronunciationDictTone: [' sung3 '] })
  check('E3 传 language_boost ⇒ 请求体带上（粤语/方言生效的关键）', bodyYue.language_boost === 'Chinese,Yue')
  check('E4 传发音词典 ⇒ pronunciation_dict.tone 带上', bodyYue.pronunciation_dict?.tone?.length === 1)
  const bodyYueAuto = buildMinimaxTtsBody({ text: '唔该', voice: 'Cantonese_GentleLady' })
  check('E8 粤语音色（官方要求 Chinese,Yue）⇒ 请求体自动带 language_boost=Chinese,Yue',
    bodyYueAuto.language_boost === 'Chinese,Yue', bodyYueAuto.language_boost)
  check('E9 非粤语音色 ⇒ 不自动加 language_boost（请求体与改动前逐字一致）',
    !('language_boost' in buildMinimaxTtsBody({ text: '你好', voice: 'English_Graceful_Lady' })))
  const asyncMod = await import('../../backend/src/services/adapters/minimax-tts-async.ts')
  const asyncAdapter = new asyncMod.MiniMaxTTSAsyncAdapter()
  const asyncReq = asyncAdapter.buildCreateRequest({ baseUrl: 'https://api.example.com', apiKey: 'k' },
    { text: '你好', voiceId: 'Cantonese_GentleLady', languageBoost: 'Chinese,Yue' } as any)
  check('E5 异步链路仍带 language_boost（既有能力，不回归）', asyncReq.body.language_boost === 'Chinese,Yue', asyncReq.body.language_boost)
  check('E6 异步链路默认模型仍是 speech-2.8-hd', asyncReq.body.model === 'speech-2.8-hd', asyncReq.body.model)
  const bailian = await import('../../backend/src/services/adapters/bailian-tts.ts')
  const bailianReq = new bailian.BailianTTSAdapter().buildGenerateRequest({ baseUrl: 'https://x', apiKey: 'k' }, { text: '你好' } as any)
  check('E7 百炼链路默认模型/音色不变（既有链路不回归）',
    bailianReq.body.model === 'qwen-audio-3.0-tts-plus' && bailianReq.body.input?.voice === 'longanhuan_v3.6', bailianReq.body)

  group('F 前端不硬编码方言/语种枚举（AC3）')
  const settingsAi = read('frontend/app/composables/useSettingsAi.ts')
  const useApi = read('frontend/app/composables/useApi.ts')
  check('F1 前端源码里没有 language_boost / 粤语 / 语种枚举',
    !settingsAi.includes('language_boost') && !settingsAi.includes('Chinese,Yue') && !settingsAi.includes('粤语'))
  check('F2 前端从后端 /tts-models 取清单', useApi.includes("'/tts-models'") && settingsAi.includes('ttsModelsAPI'))
  check('F3 前端拿到的模型清单覆盖后端给的全部官方模型（不在前端裁剪）',
    settingsAi.includes('p.models = fromApi') || settingsAi.includes('models = fromApi'))

  group('G 百炼侧结论明确（AC4）')
  const cap = cat.BAILIAN_CAPABILITY
  check('G1 百炼：官方音色 597 个，语种分布 中文 589 / 英文 8',
    cap.voiceTotal === 597 && cap.byLanguage['中文'] === 589 && cap.byLanguage['英文'] === 8, cap)
  check('G2 百炼：无方言音色（差距写清）', cap.dialects === '无' && cap.note.includes('没有方言音色'))
  const catalog = cat.listTtsCatalog() as any
  check('G3 清单接口同时给出两套 provider 的模型与能力结论',
    Array.isArray(catalog.minimax.models) && Array.isArray(catalog.bailian.models) &&
    catalog.minimax.languages.length === 41 && catalog.bailian.capability.dialects === '无')

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch(e => { console.error('FATAL', e); process.exit(1) })
