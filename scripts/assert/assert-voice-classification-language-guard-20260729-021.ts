// ★ msg-20260729-021 离线断言脚本（可复跑 · CI 断言台自动收录）:
//   cd backend && npx tsx ../scripts/assert/assert-voice-classification-language-guard-20260729-021.ts
//   ★ 纯函数：不连 DB / 不发请求 / 不扣费
//
// 背景（2026-12-29 用户拍板）: 音色库 310 条里只有 language 一个标签 ⇒ 用户要按「国籍 → 方言」两级筛，
//   但 46 条被归成「其他」（18 中文角色音 + 11 英文彩蛋 + 17 小语种发音人）⇒ 筛出来看不懂是什么。
// ★ msg-20260729-023 起：Arrogant_Miss（嚣张小姐）官方描述写着「标准普通话」⇒ 改归中文角色音
//   ⇒ 本脚本的英文彩蛋清单由 11 条变 10 条（归属见 assert-arrogant-miss-classification-20260729-023.ts）。
// 本脚本守住:
//   A 派生字段齐全（language / dialect / voiceKind，★ dialect 只有粤语非空）
//   B 那 46 条归位结果（18 角色音 + 11 彩蛋 + 17 发音人，★ 用真实生产 voice_id）
//   C agent 语种闸门会拦（跨语种硬拦 / 粤语互认 / 判不出放行留痕）
//   D 旧字段不回归（GET 原有字段仍在 / ai_voices 表结构未变 / 落库与 agent 读路径同源）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  resolveVoiceClassification, resolveVoiceKind, MINIMAX_VOICE_LANGUAGE_RULES, VOICE_KINDS,
} from '../../backend/src/services/tts-catalog.ts'
import {
  decideVoiceLanguageGuard, detectTextLanguage, normalizeVoiceLanguage, extractLanguageTrait,
} from '../../backend/src/utils/voice-language-guard.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const AI_VOICES_SRC = readFileSync(resolve(ROOT, 'backend/src/routes/aiVoices.ts'), 'utf8')
const SCHEMA_SRC = readFileSync(resolve(ROOT, 'backend/src/db/schema.ts'), 'utf8')
const LIB_SRC = readFileSync(resolve(ROOT, 'backend/src/services/voice-library.ts'), 'utf8')
const TOOLS_SRC = readFileSync(resolve(ROOT, 'backend/src/agents/tools/voice-tools.ts'), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

// ── 生产实测样本（2026-12-29 GET /api/v1/ai-voices 310 条）────────────────
/** 18 条中文角色音（voice_id 全小写拼音 + voice_name 中文） */
const ROLE_VOICES: Array<[string, string]> = [
  ['male-qn-qingse', '青涩青年音色'], ['male-qn-jingying', '精英青年音色'],
  ['male-qn-badao', '霸道青年音色'], ['male-qn-daxuesheng', '青年大学生音色'],
  ['female-shaonv', '少女音色'], ['female-yujie', '御姐音色'],
  ['female-chengshu', '成熟女性音色'], ['female-tianmei', '甜美女性音色'],
  ['bingjiao_didi', '病娇弟弟'], ['junlang_nanyou', '俊朗男友'],
  ['chunzhen_xuedi', '纯真学弟'], ['lengdan_xiongzhang', '冷淡学长'],
  ['badao_shaoye', '霸道少爷'], ['tianxin_xiaoling', '甜心小玲'],
  ['qiaopi_mengmei', '俏皮萌妹'], ['wumei_yujie', '妩媚御姐'],
  ['diadia_xuemei', '嗲嗲学妹'], ['danya_xuejie', '淡雅学姐'],
]
/** 10 条英文彩蛋（voice_id 英文单词式）★ msg-20260729-023：Arrogant_Miss 已改归中文角色音 */
const EGG_VOICES = [
  'Santa_Claus', 'Grinch', 'Rudolph', 'Arnold', 'Charming_Santa', 'Charming_Lady',
  'Sweet_Girl', 'Cute_Elf', 'Attractive_Girl', 'Serene_Woman',
]
/** 17 条小语种发音人（voice_id 形态 <语种>_<性别>_<序号>_<版本>） */
const NARRATOR_VOICES: Array<[string, string]> = [
  ['Polish_male_1_sample4', '波兰语'], ['Polish_male_2_sample3', '波兰语'],
  ['Polish_female_1_sample1', '波兰语'], ['Polish_female_2_sample3', '波兰语'],
  ['Romanian_male_1_sample2', '罗马尼亚语'], ['Romanian_male_2_sample1', '罗马尼亚语'],
  ['Romanian_female_1_sample4', '罗马尼亚语'], ['Romanian_female_2_sample1', '罗马尼亚语'],
  ['greek_male_1a_v1', '希腊语'], ['Greek_female_1_sample1', '希腊语'],
  ['Greek_female_2_sample3', '希腊语'],
  ['czech_male_1_v1', '捷克语'], ['czech_female_5_v7', '捷克语'], ['czech_female_2_v2', '捷克语'],
  ['finnish_male_3_v1', '芬兰语'], ['finnish_male_1_v2', '芬兰语'], ['finnish_female_4_v1', '芬兰语'],
]
/** 标准音色样本（每个语种取一条真实 id） */
const STANDARD_VOICES: Array<[string, string, string]> = [
  ['Chinese (Mandarin)_Reliable_Executive', '沉稳高管', '中文'],
  ['English_Trustworthy_Man', 'Trustworthy Man', '英语'],
  ['Japanese_IntellectualSenior', 'Intellectual Senior', '日语'],
  ['Korean_SweetGirl', 'Sweet Girl', '韩语'],
  ['Spanish_SereneWoman', 'Serene Woman', '西班牙语'],
  ['Portuguese_SentimentalLady', 'Sentimental Lady', '葡萄牙语'],
  ['French_Male_Speech_New', 'Level-Headed Man', '法语'],
  ['German_FriendlyMan', 'Friendly Man', '德语'],
  ['Russian_HandsomeChildhoodFriend', 'Handsome Childhood Friend', '俄语'],
  ['Italian_BraveHeroine', 'Brave Heroine', '意大利语'],
  ['Arabic_CalmWoman', 'Calm Woman', '阿拉伯语'],
  ['Turkish_CalmWoman', 'Calm Woman', '土耳其语'],
  ['Ukrainian_CalmWoman', 'Calm Woman', '乌克兰语'],
  ['Dutch_kindhearted_girl', 'Kind-hearted girl', '荷兰语'],
  ['Vietnamese_kindhearted_girl', 'Kind-hearted girl', '越南语'],
  ['Indonesian_SweetGirl', 'Sweet Girl', '印尼语'],
]

console.log('[A 派生字段齐全]')
const mandarin = resolveVoiceClassification({ voiceId: 'Chinese (Mandarin)_Reliable_Executive', voiceName: '沉稳高管' })
check('普通音色有 language / dialect / voiceKind 三个字段',
  !!mandarin.language && typeof mandarin.dialect === 'string' && !!mandarin.voiceKind, mandarin)
check('★ dialect 只有粤语非空（普通话为空串）', mandarin.dialect === '', mandarin)
const cantonese = resolveVoiceClassification({ voiceId: 'Cantonese_ProfessionalHost（F）', voiceName: '专业女主持' })
check('粤语 → language=粤语 且 dialect=粤语', cantonese.language === '粤语' && cantonese.dialect === '粤语', cantonese)
check('粤语带官方 language_boost=Chinese,Yue', cantonese.languageBoost === 'Chinese,Yue', cantonese)
check('voiceKind 取值只有四类', VOICE_KINDS.length === 4 && VOICE_KINDS.includes(mandarin.voiceKind), VOICE_KINDS)
const bailian = resolveVoiceClassification({
  voiceId: 'longanlingxin', voiceName: '龙安灵心', provider: 'bailian', storedLanguage: '中文',
})
check('百炼音色 → 标准音色 / 无方言 / 用落库语言',
  bailian.voiceKind === '标准音色' && bailian.dialect === '' && bailian.language === '中文', bailian)
check('★ 规则表补了 5 条小语种前缀',
  ['polish_', 'romanian_', 'greek_', 'czech_', 'finnish_'].every(p => MINIMAX_VOICE_LANGUAGE_RULES.some(r => r.prefix === p)),
  MINIMAX_VOICE_LANGUAGE_RULES.map(r => r.prefix))

console.log('\n[B 那 46 条归位结果]')
const roleWrong = ROLE_VOICES.filter(([id, name]) => {
  const c = resolveVoiceClassification({ voiceId: id, voiceName: name })
  return c.voiceKind !== '角色音' || c.language !== '中文' || c.dialect !== ''
})
check('★ 18 条中文角色音 → voiceKind=角色音 / language=中文 / dialect 空',
  roleWrong.length === 0 && ROLE_VOICES.length === 18, roleWrong)
const eggWrong = EGG_VOICES.filter(id => {
  const c = resolveVoiceClassification({ voiceId: id, voiceName: id })
  return c.voiceKind !== '彩蛋' || c.language !== '英语' || c.dialect !== ''
})
check('★ 10 条英文彩蛋 → voiceKind=彩蛋 / language=英语（★ 023 起 Arrogant_Miss 归中文角色音）',
  eggWrong.length === 0 && EGG_VOICES.length === 10, eggWrong)
const narratorWrong = NARRATOR_VOICES.filter(([id, lang]) => {
  const c = resolveVoiceClassification({ voiceId: id, voiceName: 'Sample' })
  return c.voiceKind !== '发音人' || c.language !== lang || c.dialect !== ''
})
check('★ 17 条小语种发音人 → voiceKind=发音人 / 各自语种',
  narratorWrong.length === 0 && NARRATOR_VOICES.length === 17, narratorWrong)
const standardWrong = STANDARD_VOICES.filter(([id, name, lang]) => {
  const c = resolveVoiceClassification({ voiceId: id, voiceName: name })
  return c.voiceKind !== '标准音色' || c.language !== lang || c.dialect !== ''
})
check('16 条标准音色样本仍是 标准音色 / 原语种',
  standardWrong.length === 0 && STANDARD_VOICES.length === 16, standardWrong)
check('★ 官方多语种朗读样例形态统一归「发音人」（Thai/Hindi 同形态 ⇒ 跟波兰语一样）',
  resolveVoiceKind('Thai_male_1_sample8', 'Serene Man') === '发音人'
  && resolveVoiceKind('hindi_male_1_v2', 'Trustworthy Advisor') === '发音人')

console.log('\n[C agent 语种闸门]')
const cross = decideVoiceLanguageGuard({
  characterLanguage: '中文', voiceLanguage: '葡萄牙语', characterName: '老陈', voiceName: 'Sentimental Lady',
})
check('★ 跨语种被拒绝（中文角色 × 葡萄牙语音色）', cross.ok === false && !!cross.reason, cross)
check('拒绝原因可读（含角色名 / 音色名 / 怎么改）',
  !!cross.reason && cross.reason.includes('老陈') && cross.reason.includes('Sentimental Lady') && cross.reason.includes('list_voices'), cross.reason)
const yue = decideVoiceLanguageGuard({
  characterLanguage: '中文', voiceLanguage: '粤语', characterName: '老陈', voiceName: '温柔女声',
})
check('中文 ↔ 粤语 互认（放行 + 留痕）', yue.ok === true && yue.warn === true, yue)
const same = decideVoiceLanguageGuard({
  characterLanguage: '中文', voiceLanguage: '中文', characterName: '老陈', voiceName: '沉稳高管',
})
check('同语种放行且不留痕', same.ok === true && !same.warn, same)
const unknown = decideVoiceLanguageGuard({
  characterLanguage: null, voiceLanguage: '中文', characterName: '老陈', voiceName: '沉稳高管',
})
check('★ 角色语种判不出 ⇒ 放行 + 留痕（不卡住整批分配）', unknown.ok === true && unknown.warn === true, unknown)
const unknownVoice = decideVoiceLanguageGuard({
  characterLanguage: '中文', voiceLanguage: '其他', characterName: '老陈', voiceName: '某音色',
})
check('★ 音色语种判不出 ⇒ 放行 + 留痕', unknownVoice.ok === true && unknownVoice.warn === true, unknownVoice)
check('语种标签归一（英文名 / 官方 id / 中文别名都认）',
  normalizeVoiceLanguage('English') === '英语'
  && normalizeVoiceLanguage('chinese,yue') === '粤语'
  && normalizeVoiceLanguage('普通话') === '中文'
  && normalizeVoiceLanguage('Other') === null)
check('剧本语种粗判（中文 / 英语 / 日文）',
  detectTextLanguage('你好，我是老陈') === '中文'
  && detectTextLanguage('Hello, I am Chen') === '英语'
  && detectTextLanguage('こんにちは') === '日语'
  && detectTextLanguage('') === null)
check('角色档案 language 维度可取（形态照 extractGenderTrait）',
  extractLanguageTrait(JSON.stringify([{ category: 'language', value: '英语' }])) === '英语'
  && extractLanguageTrait(JSON.stringify([{ category: 'gender', value: '男性' }])) === null
  && extractLanguageTrait('坏 JSON') === null)

console.log('\n[D 旧字段不回归 / 口径同源]')
check('GET 响应原有字段仍在',
  ['voice_id:', 'voice_name:', 'description:', 'language:', 'provider:'].every(k => AI_VOICES_SRC.includes(k)))
check('★ GET 补了 dialect 与 voiceKind',
  AI_VOICES_SRC.includes('dialect: cls.dialect') && AI_VOICES_SRC.includes('voiceKind: cls.voiceKind'))
check('★ GET 的 language 不再直出库里旧值（改走唯一分类口径）',
  !/language: r\.language,/.test(AI_VOICES_SRC))
check('★ sync 落库与 GET 派生用同一个分类入口',
  (AI_VOICES_SRC.match(/resolveVoiceClassification\(/g) || []).length >= 2)
check('★ agent 读路径（parseVoiceRows）复用同一分类入口',
  LIB_SRC.includes('resolveVoiceClassification') && LIB_SRC.includes('voiceKind: cls.voiceKind'))
check('★ agent 分配接了语种闸门（硬拦）',
  TOOLS_SRC.includes('decideVoiceLanguageGuard') && TOOLS_SRC.includes('assign-language-mismatch-rejected'))
check('★ ai_voices 表结构未变（零 schema 改动 / 零迁移）',
  !/export const aiVoices[\s\S]{0,600}dialect/.test(SCHEMA_SRC)
  && !/export const aiVoices[\s\S]{0,600}voiceKind/.test(SCHEMA_SRC))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
