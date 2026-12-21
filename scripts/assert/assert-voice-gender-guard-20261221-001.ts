// ★ [piweb] msg-20261221-001 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-voice-gender-guard-20261221-001.ts
//   ★ 纯函数 + 源码静态核对：不连 DB / 不发请求
//
// 背景（2026-12-21 用户实测）: drama37「老陈」档案 gender=男性，却被 voice_assigner 配了
//   「龙安灵心」（库里标注 女声）⇒ 生成的配音是女声。根因: assign_voice 当时只校验白名单，没有性别校验。
// 本脚本守住 A（代码硬闸门）+ B（提示词硬规则）:
//   A1 男角色 + 女声 ⇒ 拒绝；女角色 + 男声 ⇒ 拒绝
//   A2 同性别 ⇒ 放行；中性/非人 ⇒ 放行；判不出 ⇒ 放行但要求留痕(warn)
//   A3 接线: assign_voice 在生成试听样本【之前】就拒绝（不做无用的 TTS 调用）
//   B  运行时的音色 guide 里必须带性别硬规则（DB 自定义 prompt 也能拿到）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  decideVoiceGenderGuard,
  normalizeCharacterGender,
  normalizeVoiceGender,
} from '../../backend/src/utils/voice-gender-guard.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A1 性别不匹配 ⇒ 拒绝（本次事故场景）]')
{
  const r = decideVoiceGenderGuard({ characterGender: '男性', voiceGender: '女声', characterName: '老陈', voiceName: '龙安灵心' })
  check('★ 老陈(男性) × 龙安灵心(女声) ⇒ 拒绝', r.ok === false, r)
  check('拒绝原因写清角色/音色/口径', !!r.reason && r.reason.includes('老陈') && r.reason.includes('龙安灵心') && r.reason.includes('男性'), r.reason)
}
check('女角色 × 男声 ⇒ 拒绝', decideVoiceGenderGuard({ characterGender: '女性', voiceGender: '男声' }).ok === false)

console.log('\n[A2 允许的情况]')
check('男 × 男声 ⇒ 放行', decideVoiceGenderGuard({ characterGender: '男性', voiceGender: '男声' }).ok === true)
check('女 × 女声 ⇒ 放行', decideVoiceGenderGuard({ characterGender: '女性', voiceGender: '女声' }).ok === true)
check('中性角色（豆豆·老年犬）× 女声 ⇒ 放行', decideVoiceGenderGuard({ characterGender: '中性', voiceGender: '女声' }).ok === true)
check('男角色 × 中性音色 ⇒ 放行', decideVoiceGenderGuard({ characterGender: '男性', voiceGender: '中性' }).ok === true)
{
  const r = decideVoiceGenderGuard({ characterGender: null, voiceGender: '女声' })
  check('角色性别判不出 ⇒ 放行但 warn（不阻断整批）', r.ok === true && r.warn === true, r)
}
{
  const r = decideVoiceGenderGuard({ characterGender: '男性', voiceGender: null })
  check('音色性别判不出 ⇒ 放行但 warn', r.ok === true && r.warn === true, r)
}

console.log('\n[A2b 归一化]')
check('角色: 男性/男/male → male', ['男性', '男', 'male'].every(g => normalizeCharacterGender(g) === 'male'))
check('角色: 女性/女/female → female', ['女性', '女', 'female'].every(g => normalizeCharacterGender(g) === 'female'))
check('角色: 中性/非人/宠物 → neutral', ['中性', '非人', '宠物'].every(g => normalizeCharacterGender(g) === 'neutral'))
check('音色: 男声 → male / 女声 → female / 中性 → neutral',
  normalizeVoiceGender('男声') === 'male' && normalizeVoiceGender('女声') === 'female' && normalizeVoiceGender('中性') === 'neutral')

console.log('\n[A3 接线: 闸门在生成试听样本之前]')
{
  const SRC = read('backend/src/agents/tools/voice-tools.ts')
  const iGuard = SRC.indexOf('assign-gender-mismatch-rejected')
  const iTts = SRC.indexOf('await generateTTS(')
  const iUpdate = SRC.indexOf('db.update(schema.characters)')
  check('assign_voice 里有性别闸门', iGuard > 0)
  check('★ 拒绝发生在 generateTTS 之前（不白烧一次 TTS）', iGuard > 0 && iTts > iGuard, { iGuard, iTts })
  check('★ 拒绝发生在写库（voiceStyle）之前', iGuard > 0 && iUpdate > iGuard, { iGuard, iUpdate })
  check('拒绝时返回 ok:false + error（交回 agent 重选）', /return \{ ok: false, error: genderGuard\.reason \}/.test(SRC))
  check('角色性别取 permanent_traits.gender', SRC.includes('extractGenderTrait(charRow?.permanentTraits)'))
}

console.log('\n[B 运行时提示词硬规则]')
{
  const GUIDE = read('backend/src/services/voice-library.ts')
  check('buildVoiceGuide 里带「性别硬规则」', GUIDE.includes('性别硬规则'))
  check('写清 男→男声 / 女→女声', GUIDE.includes('男性角色【只能】选「男声」') && GUIDE.includes('女性角色【只能】选「女声」'))
  check('写清 中性/非人 例外', GUIDE.includes('中性 / 非人'))
  check('★ 明确告诉模型：违反会被 assign_voice 拒绝', GUIDE.includes('会被 assign_voice 直接【拒绝】'))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
