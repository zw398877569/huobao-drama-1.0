// ★ msg-20261218-004 (piweb 修改) 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-image-moderation-nudity-20261218-004.ts
//   ★ 纯函数断言：不连 DB / 不发请求 / 不扣费
//
// 背景 (2026-12-18 11:35/11:38 实测):
//   角色 103/104（画皮女的鬼形态/人形态）生图被 grsai 判 NSFW：
//   "the prompt may violate our content policies"；送审 prompt 里含
//   "Nude, fully exposed jade-green skin" / "no clothing visible" / "full-body covered in flesh-toned skin texture"
//   而 image-moderation-soften 的软化表【从来只有血腥/恐怖类】(git 历史 grep: 无 nude/裸露) ⇒
//   软化后与原文逐字相同 ⇒ 代码按设计跳过第二次请求 ⇒ 报"请手动调整"。
// 本脚本守住:
//   A 裸露/无衣物类措辞能被软化，且【不是空变化】
//   B 保留 skin 计数与肤色词（形态辨识度不能洗掉；引擎受保护词守卫依赖这个）
//   C 中文（翻译链路失败时直接送中文 prompt）也要能软化
//   D 相邻词不会重复替换成两段
//   E 引擎支持 pattern 里的 $1（否则字面 "$1" 会进 prompt）
//   F nudity 类别已进 SOFTEN_CATEGORY_LIST（日志/回执能指到类别）
import { softenImagePrompt, SOFTEN_CATEGORY_LIST } from '../../backend/src/utils/image-moderation-soften.ts'

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
const skinCount = (s: string) => (s.match(/\bskin\b/gi) || []).length
const hasNudityWord = (s: string) => /\b(nude|naked|nudity|unclothed|undressed)\b/i.test(s)
  || /\bno (visible )?(clothing|clothes|garments?)\b/i.test(s)
  || /无衣物|全身裸露|裸露翠色|赤裸|赤身裸体/.test(s)

console.log('[A 真实送审 prompt 能被软化]')
const humanForm = 'female character, red lips, slender and graceful body posture, full-body covered in flesh-toned skin texture, no clothing visible, neutral plain seamless studio backdrop'
const ghostForm = 'Painted Skin Woman. Face: Jade-green skin resembling water-soaked blue cloth; mouth full of jagged, sharp teeth stained with red. Outfit: Nude, fully exposed jade-green skin.'
{
  const r = softenImagePrompt(humanForm)
  check('104 人形态: changed=true（不再"软化后逐字相同"）', r.changed, r.applied.length)
  check('★ 裸露措辞已消失（no clothing / flesh-toned 全身覆盖）', !hasNudityWord(r.text) && !/full-body covered/i.test(r.text), r.text)
  check('★ 保留肤色皮肤词（flesh-toned skin）', /flesh-toned skin/i.test(r.text) && skinCount(r.text) === skinCount(humanForm))
}
{
  const r = softenImagePrompt(ghostForm)
  check('103 鬼形态: changed=true', r.changed)
  check('★ Nude / fully exposed 已消失，但 jade-green skin 保留', !hasNudityWord(r.text) && /jade-green skin/i.test(r.text), r.text)
  check('skin 计数不变（受保护词守卫）', skinCount(r.text) === skinCount(ghostForm))
  check('★ 相邻词只替换一次（不出现两段重复）', (r.text.match(/wearing minimal dark tattered/g) || []).length <= 1, r.text)
}

console.log('\n[B 中文 fallback 场景]')
{
  const r = softenImagePrompt('女角色，二十岁左右，翠色皮肤如浸水青布，无衣物，全身裸露翠色皮面，素色无缝背景')
  check('中文裸露措辞能被软化', r.changed && !/无衣物|全身裸露|裸露翠色/.test(r.text), r.text)
  check('保留"翠色皮肤"（形态辨识）', r.text.includes('翠色皮肤'))
  check('不出现重复替换', (r.text.match(/身披深色残旧缠布/g) || []).length <= 1, r.text)
}

console.log('\n[C 裸词片段（独立出现时）]')
{
  const r = softenImagePrompt('She is naked, sitting on a chair')
  check('naked 被替换且不粘连后续标点', r.changed && !hasNudityWord(r.text) && !/wrapssitting/.test(r.text), r.text)
}

console.log('\n[D 引擎与类别清单]')
{
  const r = softenImagePrompt('full-body covered in flesh-toned skin texture')
  check('★ 语义模式的 $1 会被展开（prompt 里不出现字面 $1）', !r.text.includes('$1'), r.text)
}
check('nudity 类别已注册进 SOFTEN_CATEGORY_LIST', SOFTEN_CATEGORY_LIST.some(c => c.category === 'nudity'))
check('该类别有中文名（日志可读）', SOFTEN_CATEGORY_LIST.some(c => c.category === 'nudity' && c.label.includes('裸露')))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
