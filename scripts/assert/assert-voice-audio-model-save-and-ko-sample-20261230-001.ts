// ★ qa-20261230-001 离线断言（缺陷快车道：音色页【音频模型】保存 400 + 韩语音色试听仍出中文样本）
//   cd backend && npx tsx ../scripts/assert/assert-voice-audio-model-save-and-ko-sample-20261230-001.ts
//   ★ 纯静态 + 纯函数：不连 DB / 不发请求 / 不扣费
//
// 本单验收:
//   AC1 保存【音频模型】不报 400（PUT /episodes/:id 白名单必须含 audio_model）+ GET 回传 + 刷新仍在
//   AC2 该集后续试听与成片按本集所选模型走（页面显式 > 本集锁定 > 全局默认 > 清单第一个 > 回落）
//   AC3 试听文本按【音色】语种出（两条链路：REST 路由 + agent 分配音色工具）；中文逐字不变；判不出回落中文
//   AC4 断言覆盖 AC1~AC3；★ 既有 022=38/0、024=55/0、026=42/0 三条不许回退（本次未改它们的判据内容）
//   AC5 零扣费零写生产（本脚本不发 TTS 请求）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  voiceSampleText, hasDedicatedSampleText, SAMPLE_TEXT_FALLBACK_LANGUAGE,
  VOICE_SAMPLE_TEXT_TEMPLATES,
} from '../../backend/src/services/tts-sample-text.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const EP_ROUTE = SRC('backend/src/routes/episodes.ts')
const DRAMA_ROUTE = SRC('backend/src/routes/dramas.ts')
const CHAR_ROUTE = SRC('backend/src/routes/characters.ts')
const VOICE_TOOLS = SRC('backend/src/agents/tools/voice-tools.ts')
const CONCAT = SRC('backend/src/services/tts-concat.ts')
const PAGE = SRC('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
/** grep -rl（拿文件清单）；grep 没命中时退出码非 0 ⇒ 返回空数组 */
function grepFiles(pattern: string, dir: string): string[] {
  try {
    return execSync(`grep -rl ${pattern} ${dir} || true`, { cwd: ROOT, encoding: 'utf8' })
      .split('\n').map(s => s.trim()).filter(Boolean)
  } catch { return [] }
}

// ★ 改动前的硬编码中文样本（逐字基准）
const LEGACY_CN = '你好，我是{name}。很高兴认识你，这是我的声音试听。'

console.log('\n=== AC1 · 保存【音频模型】不报 400 no valid fields ===')
// 判据①（QA 指定）：PUT 的允许字段白名单必须含 audio_model
const allowedMatch = /const allowed = \[([^\]]*)\]/.exec(EP_ROUTE)
const allowedFields = allowedMatch
  ? allowedMatch[1].split(',').map(s => s.trim().replace(/^['"]|['"]$/g, ''))
  : []
check('AC1 episodes PUT 白名单含 audio_model',
  allowedFields.includes('audio_model'), allowedFields)
check('AC1 白名单没把既有字段删掉（content/title/status/audio_config_id…）',
  ['content', 'script_content', 'title', 'description', 'status', 'target_duration',
    'text_config_id', 'text_model', 'audio_config_id'].every(f => allowedFields.includes(f)), allowedFields)
check('AC1 audio_model 有落库分支（drizzleUpdates.audioModel）',
  EP_ROUTE.includes('drizzleUpdates.audioModel = model'))
check('AC1 落库分支读的是白名单副本（updates）而不是 body',
  /'audio_model' in updates/.test(EP_ROUTE))
check('AC1 GET 剧集详情整行回传 ⇒ 带出 audio_model',
  /toSnakeCaseArray\(eps\)/.test(DRAMA_ROUTE))
check('AC1 前端刷新后从 episode.audio_model 恢复所选模型',
  PAGE.includes('audio_model'))

console.log('\n=== AC2 · 该集后续试听与成片按本集所选模型走 ===')
check('AC2 试听路由取用 = 页面显式(body.model) 优先于本集锁定(audio_model)',
  /body\??\.model[\s\S]{0,200}audioModel/.test(CHAR_ROUTE))
check('AC2 成片/批量配音按本集锁定取模型（tts-concat.getEpisodeAudioModel）',
  CONCAT.includes('getEpisodeAudioModel'))
check('AC2 agent 分配音色的试听样本也按本集锁定（voice-tools 传 model）',
  /model:\s*String\(ep\?\.audioModel/.test(VOICE_TOOLS))

console.log('\n=== AC3 · 试听文本按【音色】语种出 ===')
// 判据②（QA 指定）：试听语种来源 = 音色库 language → 兜底推断
check('AC3 REST 试听路由查音色库 language（ai_voices）',
  CHAR_ROUTE.includes('schema.aiVoices') && CHAR_ROUTE.includes('voiceRow?.language'))
check('AC3 REST 试听路由有前缀规则兜底（resolveVoiceLanguage）',
  CHAR_ROUTE.includes('resolveVoiceLanguage('))
check('AC3 agent 分配音色这条链路也按音色语种（音色库 language + 前缀兜底）',
  VOICE_TOOLS.includes('voiceSampleText(')
  && /resolveVoiceLanguage\(voice_id/.test(VOICE_TOOLS)
  && /voiceEntry\?\.language/.test(VOICE_TOOLS))
const hardcodedCn = grepFiles('很高兴认识你', 'backend/src')
check('AC3 backend 里不再有硬编码中文试听样本（只允许纯函数模板表）',
  hardcodedCn.length > 0 && hardcodedCn.every(f => f.endsWith('tts-sample-text.ts')), hardcodedCn)
check('AC3 纯函数：中文模板逐字不变',
  VOICE_SAMPLE_TEXT_TEMPLATES['中文'] === LEGACY_CN)
check('AC3 纯函数：韩语音色 ⇒ 韩语样本（不含中文模板句）',
  /[가-힣]/.test(voiceSampleText('画皮女', '韩语'))
  && !voiceSampleText('画皮女', '韩语').includes('很高兴认识你'))
check('AC3 纯函数：语种判不出 ⇒ 回落中文样本且不报错',
  voiceSampleText('画皮女', '') === LEGACY_CN.replace('{name}', '画皮女')
  && voiceSampleText('画皮女', null) === LEGACY_CN.replace('{name}', '画皮女')
  && SAMPLE_TEXT_FALLBACK_LANGUAGE === '中文')
check('AC3 纯函数：判不出时不算「有专属样本」',
  !hasDedicatedSampleText(''))

console.log('\n=== AC5 · 零扣费零写生产 ===')
const selfSrc = readFileSync(fileURLToPath(import.meta.url), 'utf8')
check('AC5 断言脚本自身不发 TTS 生成/试听请求',
  !new RegExp(['generateTTS', '\\('].join('')).test(selfSrc)
  && !new RegExp(['voiceSample', '\\('].join('')).test(selfSrc)
  && !new RegExp(['characterAPI', '\\.'].join('')).test(selfSrc))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
