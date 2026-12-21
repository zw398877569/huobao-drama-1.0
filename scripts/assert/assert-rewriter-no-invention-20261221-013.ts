// ★ [piweb] msg-20261221-013 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-rewriter-no-invention-20261221-013.ts
//
// 背景（2026-12-21 drama40 / ep47 实测）:
//   原始内容 336 字纯打斗稿（只有 1 句台词「回去。」）→ AI 改写后变成 676 字 / 23 句台词 / 233 字对白，
//   还新编了「师门 / 同门 / 师父的刀 / 三年前死在山门里 / 黑衣人甲·乙」整条前史。
//   根因: 改写提示词「铁律 2【对话驱动】对白占比 ≥ 60%」是硬指标且没有上限/例外 ⇒ 纯动作稿只能靠造对白达标。
// 本脚本守住:
//   A 保留原铁律（≥60% 仍然存在，是"例外"不是"删掉"）
//   B 动作型素材例外（原稿对白 <10% ⇒ 对白 15%~35%，禁止凭空造对白）
//   C 信息点守恒（不许新增人物/门派/前史/地名；无名对手不许拆成多个有名角色）
//   D 台词总量上限（≤ 原稿字数 × 1.2；超了先砍对白，不许砍剧情）
//   E 结尾钩子只许从原稿已有悬念里提炼
import { DEFAULT_PROMPTS } from '../../backend/src/agents/index.ts'

const P = DEFAULT_PROMPTS.script_rewriter?.instructions || ''
let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 原铁律仍在]')
check('对白占比 ≥ 60% 的原规则没被删', /铁律 2【对话驱动】:对白占比 ≥ 60%/.test(P))
check('心理活动/内心独白限制还在', /心理活动\/内心独白禁止超过 1 句\/场景/.test(P))

console.log('\n[B 动作型素材例外]')
check('★ 明确"原稿对白占比 < 10%"的判定条件', /原稿【对白占比 < 10%】/.test(P))
check('★ 该情形下对白占比降到 15%~35%', /对白占比只需 15%~35%/.test(P))
check('★ 禁止为凑 60% 配额凭空造对白', /禁止为了凑 60% 配额【凭空造对白】/.test(P))

console.log('\n[C 信息点守恒]')
check('★ 不许新增原稿没有的人物/门派/前史/地名/道具背景', /原稿没有的人物\/门派\/组织\/前史\/地名\/道具背景, 一个字都不许加/.test(P))
check('★ 不许把无名对手拆成多个有名角色', /不许把原稿的一个无名对手拆成多个有名角色/.test(P))
check('新对白只能说出原稿已有动作/关系', /新对白【只能把原稿已有的动作\/关系说出来】/.test(P))

console.log('\n[D 台词总量上限]')
check('★ 新增台词总字数 ≤ 原稿字数 × 1.2', /新增台词总字数 ≤ 原稿字数 × 1\.2/.test(P))
check('★ 超限时先砍对白、不许砍剧情/动作', /超了先砍对白, 不许砍剧情\/动作/.test(P))
check('信息量不足时宁可延长动作/停顿/空镜', /宁可【延长动作\/停顿\/空镜】/.test(P))

console.log('\n[E 结尾钩子]')
check('★ 钩子只许从原稿已有悬念里提炼', /结尾钩子只许从【原稿已有的悬念】里提炼/.test(P))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
