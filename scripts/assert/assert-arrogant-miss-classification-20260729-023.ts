// ★ msg-20260729-023 离线断言脚本（可复跑 · CI 断言台自动收录）:
//   cd backend && npx tsx ../scripts/assert/assert-arrogant-miss-classification-20260729-023.ts
//   ★ 纯函数：不连 DB / 不发请求 / 不扣费
//
// 背景（用户 2026-12-29 拍定）: 官方描述里声明普通话的音色，判定优先级【高于】voice_id 前缀形态
//   ⇒ Arrogant_Miss（嚣张小姐 / 官方描述写「标准普通话」）从「英语 / 彩蛋」改归「中文 / 角色音」。
// 本脚本守住:
//   A Arrogant_Miss 归中文角色音（且证明是描述触发的：去掉描述就退回彩蛋）
//   B 其余 10 条彩蛋不动 / 原 18 条中文角色音不动 / 24 条发音人不动
//   C 全库 310 条端到端计数：彩蛋 10 / 角色音 19 / 标准音色 257 / 发音人 24 /「其他」= 0
//   D 判定优先级没写反：语种前缀仍压描述（21 条 Chinese (Mandarin)_* 仍标准音色）
//   E 三处调用点（GET / sync 落库 / agent 读路径）都把官方描述喂进了同一个分类入口
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  resolveVoiceClassification, resolveVoiceKind, normalizeVoiceDescription, voiceDescriptionDeclaresChinese,
} from '../../backend/src/services/tts-catalog.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const AI_VOICES_SRC = readFileSync(resolve(ROOT, 'backend/src/routes/aiVoices.ts'), 'utf8')
const LIB_SRC = readFileSync(resolve(ROOT, 'backend/src/services/voice-library.ts'), 'utf8')
const FIXTURE = JSON.parse(
  readFileSync(resolve(ROOT, 'scripts/assert/fixtures/minimax-voice-list-20260729-023.json'), 'utf8'),
)
const VOICES: Array<{ voice_id: string; voice_name: string; description: string[] }> = FIXTURE.voices

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const ARROGANT_MISS = 'Arrogant_Miss'
/** 官方描述原文（快照里的原文，不手抄） */
const amRow = VOICES.find(v => v.voice_id === ARROGANT_MISS)!
/** 其余 10 条英文彩蛋（★ 独立写死的清单 ⇒ 不靠被测函数反推集合） */
const EGG_VOICES = [
  'Santa_Claus', 'Grinch', 'Rudolph', 'Arnold', 'Charming_Santa', 'Charming_Lady',
  'Sweet_Girl', 'Cute_Elf', 'Attractive_Girl', 'Serene_Woman',
]
/** 原 18 条中文角色音（★ 独立写死的清单） */
const ROLE_VOICE_IDS = [
  'male-qn-qingse', 'male-qn-jingying', 'male-qn-badao', 'male-qn-daxuesheng',
  'female-shaonv', 'female-yujie', 'female-chengshu', 'female-tianmei',
  'bingjiao_didi', 'junlang_nanyou', 'chunzhen_xuedi', 'lengdan_xiongzhang',
  'badao_shaoye', 'tianxin_xiaoling', 'qiaopi_mengmei', 'wumei_yujie',
  'diadia_xuemei', 'danya_xuejie',
]
function rowOf(voiceId: string) {
  const row = VOICES.find(v => v.voice_id === voiceId)
  if (!row) throw new Error(`快照里没有 ${voiceId}`)
  return row
}

console.log('\n[A Arrogant_Miss 归中文角色音]')
const am = resolveVoiceClassification({
  voiceId: ARROGANT_MISS,
  voiceName: amRow.voice_name,
  description: amRow.description,
})
check('★ Arrogant_Miss（带官方描述）→ language=中文 / voiceKind=角色音 / dialect 空',
  am.language === '中文' && am.voiceKind === '角色音' && am.dialect === '', am)
check('★ 官方描述原文确实声明普通话',
  amRow.description.some(d => /普通话|中文/.test(d)), amRow.description)
const amNoDesc = resolveVoiceClassification({ voiceId: ARROGANT_MISS, voiceName: amRow.voice_name })
check('★ 去掉描述时退回彩蛋（证明确实是描述触发的规则，不是硬编码名单）',
  amNoDesc.voiceKind === '彩蛋', amNoDesc)
check('★ 判定优先级：描述声明的语言 > voice_id 形态（resolveVoiceKind 同口径）',
  resolveVoiceKind(ARROGANT_MISS, amRow.voice_name, amRow.description) === '角色音')

console.log('\n[B 其余音色归属不变]')
const eggWrong = EGG_VOICES.filter((id) => {
  const row = rowOf(id)
  const c = resolveVoiceClassification({ voiceId: id, voiceName: row.voice_name, description: row.description })
  return c.voiceKind !== '彩蛋' || c.language !== '英语' || c.dialect !== ''
})
check('★ 其余 10 条彩蛋仍 彩蛋 / 英语 / dialect 空',
  eggWrong.length === 0 && EGG_VOICES.length === 10, { eggWrong, n: EGG_VOICES.length })

const roleWrong = ROLE_VOICE_IDS.filter(id => {
  const row = rowOf(id)
  const c = resolveVoiceClassification({ voiceId: row.voice_id, voiceName: row.voice_name, description: row.description })
  return c.voiceKind !== '角色音' || c.language !== '中文' || c.dialect !== ''
})
check('★ 原 18 条中文角色音仍 角色音 / 中文 / dialect 空（数量不变）',
  roleWrong.length === 0 && ROLE_VOICE_IDS.length === 18, { roleWrong, n: ROLE_VOICE_IDS.length })

const narratorRows = VOICES.filter(v => /^[a-z]+_(?:male|female)_\d+[a-z]?_(?:sample\d+|v\d+)$/.test(v.voice_id.toLowerCase()))
const narratorWrong = narratorRows.filter(row => {
  const c = resolveVoiceClassification({ voiceId: row.voice_id, voiceName: row.voice_name, description: row.description })
  return c.voiceKind !== '发音人' || c.language === '其他' || c.dialect !== ''
})
check('★ 24 条小语种发音人仍 发音人 / 各自语种 / dialect 空',
  narratorWrong.length === 0 && narratorRows.length === 24, { narratorWrong, n: narratorRows.length })

console.log('\n[C 全库 310 条端到端计数]')
const counts = { 标准音色: 0, 角色音: 0, 彩蛋: 0, 发音人: 0, 其他: 0 }
const otherRows: string[] = []
for (const row of VOICES) {
  const c = resolveVoiceClassification({ voiceId: row.voice_id, voiceName: row.voice_name, description: row.description })
  counts[c.voiceKind] = (counts[c.voiceKind] ?? 0) + 1
  if (c.language === '其他') otherRows.push(row.voice_id)
}
check('★ 彩蛋 10 / 角色音 19 / 标准音色 257 / 发音人 24',
  counts.彩蛋 === 10 && counts.角色音 === 19 && counts.标准音色 === 257 && counts.发音人 === 24, counts)
check('★ 全库「其他」= 0（按国籍筛不漏）', otherRows.length === 0, otherRows)
check('★ 快照条数仍是 310', VOICES.length === 310 && FIXTURE.count === 310, { n: VOICES.length })

console.log('\n[D 判定优先级没写反]')
const mandarinRows = VOICES.filter(v => v.voice_id.toLowerCase().startsWith('chinese'))
const mandarinWrong = mandarinRows.filter(row => {
  const c = resolveVoiceClassification({ voiceId: row.voice_id, voiceName: row.voice_name, description: row.description })
  return c.voiceKind !== '标准音色' || c.language !== '中文'
})
const mandarinCnRows = mandarinRows.filter(row => row.description.some(d => /普通话|中文/.test(d)))
check('★ 22 条 Chinese (Mandarin)_* 仍是 标准音色 / 中文（语种前缀压描述）',
  mandarinWrong.length === 0 && mandarinRows.length === 22, { mandarinWrong, n: mandarinRows.length })
check('★ 其中 21 条描述写着「普通话」也没被改成角色音（防口径写反）',
  mandarinCnRows.length === 21
  && mandarinCnRows.every(row => resolveVoiceClassification({
    voiceId: row.voice_id, voiceName: row.voice_name, description: row.description,
  }).voiceKind === '标准音色'), mandarinCnRows.length)

console.log('\n[E 口径同源 / 描述归一化]')
check('★ GET /ai-voices 把官方描述喂进分类入口',
  AI_VOICES_SRC.includes('description: r.description'))
check('★ sync 落库把官方描述喂进分类入口',
  AI_VOICES_SRC.includes('description: v.description'))
check('★ agent 读路径（parseVoiceRows）把官方描述喂进分类入口',
  LIB_SRC.includes('description: desc'))
check('★ 描述归一化三种形态都收（数组 / JSON 字符串 / 纯文本）',
  normalizeVoiceDescription(['标准普通话']).join(' ') === '标准普通话'
  && normalizeVoiceDescription(JSON.stringify(['标准普通话'])).join(' ') === '标准普通话'
  && normalizeVoiceDescription('标准普通话').join(' ') === '标准普通话'
  && normalizeVoiceDescription(null).length === 0
  && normalizeVoiceDescription('不是 JSON 的纯文本').length === 1)
check('★ 描述声明中文的判定（普通话 / 中文 认，其余不认）',
  voiceDescriptionDeclaresChinese(['标准普通话']) === true
  && voiceDescriptionDeclaresChinese(['一位英文男声']) === false
  && voiceDescriptionDeclaresChinese([]) === false)

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
