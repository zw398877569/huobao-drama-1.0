// ★ msg-20261218-022 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-multiform-shot-name-in-description-20261218-022.ts
//   ★ 纯函数 + 静态源码核对: 不连数据库 / 不调 LLM / 不发任何请求。零扣费。
//
// 【覆盖】
//   AC1 描述可指名 —— 多形态角色的镜, 写回后的中文描述能指名该形态 (ep42 镜28 真实样本)
//   AC2 形态不被丢 —— 用【真实归属判定】(010 的 selectPhysicalForms + decideTraitPlan) 实跑:
//        该形态不再出现在『被丢弃的形态』清单里, 且 traits 里带该形态的专属外貌
//   AC3 判定可机械断言 —— resolveFormJudgeability 算出【应可判定的形态集合】, 并显式识别【缺指名 ⇒ 判不出】
//   AC4 不误伤 —— ① 单形态角色的镜 ② 空镜/道具镜 ③ 两个形态都在场的镜 ⇒ 都不动
//   AC5 既有实现未动 —— 010/016 的判定文件未被本单引用; planner 里写回发生在归属判定【之前】
//
// 【数据】
//   fixtures/multiform-form-naming-022-ep42-mirror28.json = 生产只读快照
//   (ep42 镜28 id=1536 的描述/动作/traits + 三个绑定角色的档案外貌)
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  resolveFormJudgeability,
  nameFormsInDescription,
} from '../../backend/src/utils/shot-form-naming.ts'
import {
  selectPhysicalForms,
  decideTraitPlan,
  isFormMentionedInText,
  type PhysicalFormCharacter,
  type PhysicalFormTrait,
} from '../../backend/src/utils/shot-physical-forms.ts'
import { checkFormIdentityVisible } from '../../backend/src/utils/shot-form-identity-check.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const fx = JSON.parse(readFileSync(`${here}fixtures/multiform-form-naming-022-ep42-mirror28.json`, 'utf8'))
const readSrc = (rel: string) => readFileSync(`${repoRoot}${rel}`, 'utf8')

const characters = fx.characters as PhysicalFormCharacter[]
const traits = fx.shot.permanent_character_traits as PhysicalFormTrait[]
const description = fx.shot.description as string
const action = fx.shot.action as string
const BEAUTY = '画皮女·人皮美人形态'

// ══════════════════════════════════════════════════════════════════════
group('AC1 描述可指名 (ep42 镜28 真实样本)')
const naming = nameFormsInDescription({ characters, traits, description, action })
check('★ 判定出该镜属于哪个形态 (traits 指向)', !!naming.named.length, naming)
check('★ 指名的是【人皮美人形态】', naming.named[0]?.name === BEAUTY, naming.named)
check('★ 写回了描述', naming.applied === true)
check('★ 写回后的描述能指名该形态', isFormMentionedInText(naming.description, BEAUTY))
check('★ 原描述本来没点名该形态 (缺指名)', !isFormMentionedInText(description, BEAUTY))
const LABEL = '人皮美人形态'
check('★ 写回用的是【形态标签】(全名会把基准名也留下 ⇒ 基准条目仍被判成被点名)',
  naming.description.includes(LABEL) && !naming.description.includes(BEAUTY), naming.description)
check('★ 描述的其余部分逐字保留 (只把基准名换成形态标签)',
  naming.description.replace(new RegExp(LABEL, 'g'), '画皮女') === description, naming.description)
check('★ 归属证据来自该形态独有的档案片段 (美人面 / 肤色肉色)',
  (naming.named[0]?.evidence || []).some(e => e.includes('美人面')) && (naming.named[0]?.evidence || []).some(e => e.includes('肤色肉色')),
  naming.named[0]?.evidence)

// ══════════════════════════════════════════════════════════════════════
group('AC2 形态不被丢 (用真实归属判定实跑)')
const selBefore = selectPhysicalForms({ characters, description, action, shotType: '近景' })
check('★ 改写前: 人皮美人形态被丢弃 (归属不可判定)',
  selBefore.dropped.some(d => d.name === BEAUTY && d.reason === '归属不可判定'), selBefore)
const selAfter = selectPhysicalForms({ characters, description: naming.description, action, shotType: '近景' })
check('★ 改写后: 人皮美人形态不再被丢弃',
  !selAfter.dropped.some(d => d.name === BEAUTY), selAfter)
check('★ 改写后: 保留的就是人皮美人形态', selAfter.keptIds.includes(100), selAfter)
const planAfter = decideTraitPlan({ characters, traits, selection: selAfter })
const keptTraitValues = planAfter.rebuiltTraits
  ? planAfter.rebuiltTraits.map(t => t.value)
  : traits.filter((_, i) => planAfter.keepIndexes.includes(i)).map(t => t.value)
check('★ 提示词的 trait 段带该形态的专属外貌 (美人面 / 肤色肉色)',
  keptTraitValues.some(v => v.includes('美人面')) && keptTraitValues.some(v => v.includes('肤色肉色')), keptTraitValues)

// ══════════════════════════════════════════════════════════════════════
group('AC3 判定可机械断言 (缺指名 ⇒ 判不出)')
const jBefore = resolveFormJudgeability({ characters, traits, description, action })
check('★ 改写前: 识别出【缺指名 ⇒ 判不出】', jBefore.hasUnresolved === true, jBefore.groups)
check('★ 改写前: 推断出的形态就是人皮美人形态', jBefore.groups[0]?.inferred?.name === BEAUTY)
check('★ 改写前: 该组点名的形态与推断出的形态不一致',
  jBefore.groups[0]?.unresolved === true && jBefore.groups[0]?.named.every(n => n.id !== 100))
const jAfter = resolveFormJudgeability({ characters, traits, description: naming.description, action })
check('★ 改写后: 该组【可判定】(描述点名的形态 == traits 指向的形态)', jAfter.hasUnresolved === false, jAfter.groups)
check('★ 改写后: 应可判定的形态集合 = 人皮美人形态',
  jAfter.groups[0]?.named.some(n => n.name === BEAUTY) && jAfter.groups[0]?.inferred?.name === BEAUTY)

// ══════════════════════════════════════════════════════════════════════
group('AC4 不误伤')
const singleOnly: PhysicalFormCharacter[] = characters.filter(c => c.id === 98)
const singleNaming = nameFormsInDescription({ characters: singleOnly, traits, description, action })
check('① 单形态角色的镜 ⇒ 不指名', singleNaming.applied === false && singleNaming.description === description, singleNaming)
const emptyNaming = nameFormsInDescription({ characters: [], traits: [], description: '空镜：雨打屋檐。', action: '' })
check('② 空镜/道具镜 (没有形态绑定) ⇒ 不指名', emptyNaming.applied === false && emptyNaming.description === '空镜：雨打屋檐。')
const bothNamed = '画皮女在镜前抬手，画皮女·人皮美人形态的脸映在铜镜里。'
const bothNaming = nameFormsInDescription({ characters, traits, description: bothNamed, action: '' })
check('③ 两个形态都已点名 ⇒ 不写 (幂等)', bothNaming.applied === false && bothNaming.description === bothNamed, bothNaming)
// ★ 016 的校验 (未动): 两个形态的身份都能认出来 ⇒ 不报『形态身份认不出来』
const bothCheck = checkFormIdentityVisible({ characters, description: bothNamed, action: '' })
check('③ 两个形态都在场 ⇒ 016 的校验不报『形态身份认不出来』(两个都被认出来)',
  bothCheck.missing.length === 0, bothCheck.missing)
// ★ 010 的兜底① (两个形态都判为实体出镜 ⇒ 只留一套) 是既有口径, 本单不动 ⇒ 这里只记录它的行为
const bothSel = selectPhysicalForms({ characters, description: bothNamed, action: '', shotType: '中景' })
check('③ 010 的既有兜底行为未变 (两个都被点名 ⇒ 仍只留一套 traits)',
  bothSel.keptIds.length >= 1 && bothSel.keptIds.length < characters.length, bothSel)
// ★ 幂等: 写回后再写一次 ⇒ 不变
const again = nameFormsInDescription({ characters, traits, description: naming.description, action })
check('★ 幂等: 已指名的描述再写回 ⇒ 不变', again.applied === false && again.description === naming.description)

// ══════════════════════════════════════════════════════════════════════
group('AC5 既有实现未动')
check('010/016 的判定文件没引用本单的新模块',
  !readSrc('backend/src/utils/shot-physical-forms.ts').includes('shot-form-naming')
  && !readSrc('backend/src/utils/shot-form-identity-check.ts').includes('shot-form-naming'))
const plannerSrc = readSrc('backend/src/services/storyboard-planner-service.ts')
const iNaming = plannerSrc.indexOf('nameFormsInDescription({')
const iSelect = plannerSrc.indexOf('selectPhysicalForms({')
check('★ planner 里写回发生在归属判定【之前】(判定读到的是已指名的描述)', iNaming > 0 && iSelect > 0 && iNaming < iSelect, { iNaming, iSelect })
check('本单模块零 DB / 零 HTTP / 零 LLM',
  !/\b(fetch\(|axios|drizzle|db\.|openai)\b/.test(readSrc('backend/src/utils/shot-form-naming.ts')))

console.log(`\n断言组 (msg-20261218-022 多形态镜的画面描述必须能指名形态): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
