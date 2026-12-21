// ★ [piweb] msg-20261221-004 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-voice-catalog-20261221-004.ts
//   ★ 只读源码 + 目录 JSON：不连 DB / 不发请求
//
// 背景（2026-12-21）: 官方「qwen-audio-3.0-tts-plus 基础音色」597 个（男178/女418），
//   voice 参数格式 = `qwen-audio-3.0-tts-plus-<音色名>`（裸名 400/411）。
//   全塞进 agent 提示词会膨胀 ~40KB ⇒ 目录全量入库（前端手工挑），agent 只看精选子集。
// 本脚本守住:
//   A 目录 JSON 存在且结构完整（597 条、voice_id 全带模型前缀、性别齐全）
//   B curated 列表 ⊆ 目录（精选的每个 id 都在目录里，防止写错名字）；数量适中（<= 40，防提示词膨胀）
//   C 接线：list_voices / 提示词 guide 走 filterCuratedVoices；assign_voice 白名单仍用【全量库】
//   D 导入脚本存在（以后换 Excel 可重跑）
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { CURATED_AGENT_VOICE_IDS, filterCuratedVoices } from '../../backend/src/services/voice-catalog-curated.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const exists = (p: string) => existsSync(resolve(ROOT, p))

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const PREFIX = 'qwen-audio-3.0-tts-plus-'
const catalogPath = 'data/voice-catalog/qwen-audio-3.0-tts-plus.json'

console.log('[A 官方音色目录]')
check('目录 JSON 存在', exists(catalogPath))
const catalog: any = exists(catalogPath) ? JSON.parse(read(catalogPath)) : { voices: [] }
const voices: any[] = catalog.voices || []
check('目录条数 >= 500（官方基础音色全量）', voices.length >= 500, voices.length)
check('★ 所有 voiceId 都带模型前缀（裸名会 400/411）', voices.every(v => String(v.voiceId).startsWith(PREFIX)))
check('性别标注齐全（男/女/中性）', voices.every(v => ['男', '女', '中性'].includes(v.gender)))
check('原始 xlsx 也留在仓库（防本地误删）', exists('data/voice-catalog/qwen-audio-3.0-tts-plus.xlsx'))

console.log('\n[B 精选子集（agent 可见）]')
check('精选数量在 10~40 之间（太少不够用 / 太多撑爆提示词）',
  CURATED_AGENT_VOICE_IDS.length >= 10 && CURATED_AGENT_VOICE_IDS.length <= 40, CURATED_AGENT_VOICE_IDS.length)
const ids = new Set(voices.map(v => v.voiceId))
const missing = CURATED_AGENT_VOICE_IDS.filter(id => id.startsWith(PREFIX) && !ids.has(id))
check('★ 精选的前缀音色都能在目录里找到（防止手写错名字）', missing.length === 0, missing)
check('保留了老的 5 个裸名系统音色（longanlufeng 等，历史数据仍在用）',
  ['longanlufeng', 'longanzhi', 'longanlingxi', 'longanlingxin', 'longanhuan_v3.6'].every(id => CURATED_AGENT_VOICE_IDS.includes(id)))
{
  const fake = [{ id: 'unknown-x' }]
  check('filterCuratedVoices: 没命中任何精选时退回全量（避免 agent 无音色可选）',
    filterCuratedVoices(fake as any).length === 1)
  const mixed = [{ id: CURATED_AGENT_VOICE_IDS[0] }, { id: 'not-curated' }]
  check('filterCuratedVoices: 命中时只留精选', filterCuratedVoices(mixed as any).length === 1)
}

console.log('\n[C 接线]')
{
  const TOOLS = read('backend/src/agents/tools/voice-tools.ts')
  check('list_voices 走 filterCuratedVoices', /filterCuratedVoices\(library\)/.test(TOOLS))
  check('★ assign_voice 的白名单校验仍用【全量库】（前端手工挑的音色能过）',
    /assertVoiceInLibrary\(voice_id, library\)/.test(TOOLS) && !/assertVoiceInLibrary\(voice_id, filterCuratedVoices/.test(TOOLS))
  const LIBDB = read('backend/src/services/voice-library-db.ts')
  check('提示词 guide 只注入精选音色', /filterCuratedVoices\(loadVoiceLibrary\(provider\)\)/.test(LIBDB))
}

console.log('\n[D 导入工具（换 Excel 可重跑）]')
check('导入脚本存在', exists('scripts/import-voice-catalog.mjs'))
check('脚本支持 --dry-run（先看差异再写库）', /--dry-run/.test(read('scripts/import-voice-catalog.mjs')))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
