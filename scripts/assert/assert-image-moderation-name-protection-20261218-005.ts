// ★ msg-20261218-005 (piweb 修改) 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-image-moderation-name-protection-20261218-005.ts
//   ★ 纯函数 + 源码静态核对：不连 DB / 不发请求
//
// 覆盖（用户 2026-12-18 拍板的 A/B/D 三条）:
//   A 提取提示词加了「outfit 禁止裸露措辞」口径（从源头不再写"无衣物"）
//   B 生图组装层【预防性】只治裸露（省一次被拒的请求），恐怖词仍只在被拒后软化
//   D 软化时保护【角色名 / 形态名】：'Ghost Form' 这类形态名不被替换成 "translucent figure"
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { softenImagePrompt, softenNudityPrompt } from '../../backend/src/utils/image-moderation-soften.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 提取提示词：outfit 禁止裸露口径]')
{
  const AGENTS = read('backend/src/agents/index.ts')
  check('提示词含「outfit / 裸露口径」铁律', AGENTS.includes('维3 补充铁律') && AGENTS.includes('裸露口径'))
  check('明确禁止 无衣物/全裸/全身裸露 等措辞', /禁止.*无衣物/.test(AGENTS) || AGENTS.includes('无衣物 / 全裸'))
  check('给了正反例（画皮女 鬼形态/人形态）', AGENTS.includes('躯干覆暗色残旧缠布') && AGENTS.includes('颈侧露出人皮质感'))
  check('血色措辞也要改成形状描述（挂红 → 锯齿状牙）', AGENTS.includes('满口锯齿牙尖挂红') && AGENTS.includes('满口锯齿状牙'))
}

console.log('\n[B 组装层：只治裸露的预防性软化]')
{
  const src = 'She is naked, with blood on her hands'
  const nudityOnly = softenNudityPrompt(src)
  check('裸露被改写', !/naked/i.test(nudityOnly.text), nudityOnly.text)
  check('★ 血腥词【不动】（恐怖类留给被拒后软化，避免过度洗画面）', /blood/i.test(nudityOnly.text), nudityOnly.text)

  const GEN = read('backend/src/services/image-generation.ts')
  check('生图链路有 nudity-preemptive-soften 日志（送审前就治）', GEN.includes('nudity-preemptive-soften'))
  check('★ 预防性软化发生在【送模型之前】（不是只在 moderationRetry 分支）',
    GEN.indexOf('softenNudityPrompt(') < GEN.indexOf('if (ctx.moderationRetry && finalPrompt)'))
  check('被拒后的全量软化仍保留', /if \(ctx\.moderationRetry && finalPrompt\)[\s\S]{0,200}softenImagePrompt\(finalPrompt/.test(GEN))
}

console.log('\n[D 角色名 / 形态名保护]')
{
  // 形态名 "Ghost Form" 不该被替换（nonFearSuffixes 加了 form）
  const r1 = softenImagePrompt('Painted Skin Woman, Ghost Form, standing in the alley')
  check("★ 形态名 'Ghost Form' 不被替换", /Ghost Form/i.test(r1.text), r1.text)

  // 角色名里含软化词时：传 protectedPhrases 就不替换
  const r2 = softenImagePrompt('Ghost Girl stands under the light', { protectedPhrases: ['Ghost Girl'] })
  check('★ protectedPhrases 里的角色名不被替换', /Ghost Girl/.test(r2.text), r2.text)

  const r3 = softenImagePrompt('Ghost Girl stands under the light')
  check('（对照）不传保护词时会被替换', !/Ghost Girl/.test(r3.text), r3.text)

  const GEN = read('backend/src/services/image-generation.ts')
  check('生图链路会加载角色名/形态标签作为保护词', GEN.includes('loadProtectedNamePhrases'))
  check('两处软化调用都传了 protectedPhrases',
    (GEN.match(/protectedPhrases: loadProtectedNamePhrases\(id\)/g) || []).length >= 2)
  check('名字按 "·" 拆成基准名 + 形态标签都保护', /split\(\/\[·・\]\//.test(GEN))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
