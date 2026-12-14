/**
 * ★ msg-20261214-008 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-character-form-split-real-run-20261214-008.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图。零扣费。
 *
 * 【为什么这组断言的输入是真实提取产出】(AC3)
 *   ep42 用户点【重新提取】后, 库里只有 1 条"画皮女"(description 把三段形态混写在一起, traits 是鬼形态那张脸),
 *   没有出现任何形态条目 ⇒ 006 的 AC4 实机未达成。
 *   ★ 定位结论(证据在回执): 这一条【没有 form_of/form_label 候选】⇒ 是【LLM 没提候选】(不是代码层合并掉的) ——
 *     因为合并路径保留基准条目原样(description 会是基准条目那句), 而库里那句把三段形态揉在一起 ⇒ 它就是 LLM 的基准条目本身。
 *   ⇒ 所以断言要能【分别判出】三种结局: 没提候选 / 提了但被判据合并 / 拆成功 —— 下面 A/B/C 三组就是。
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  buildEffectiveCharacterEntries,
  classifyFormSplitOutcome,
  type CharacterFormCandidate,
} from '../../backend/src/utils/character-form-split.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

function findRepoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, 'frontend/app/pages/drama'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}
const ROOT = findRepoRoot()
function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf-8')
}

// ★ 真实提取产出（ep42 重新提取后的 characters 行, id=97, 只读 API 取的原文）
const REAL_EXTRACTED_HUA_PI_NU: CharacterFormCandidate = {
  name: '画皮女',
  description:
    '城南旧屋中的女鬼，能绘人皮并披在身上化为人。本集先以夜行女子背影现身于巷中，后在旧屋描眉眼、点唇完成人皮，披皮化作美人并引诱窗下偷窥的王生入屋，是全片悬念的制造者。',
  traits: [
    { category: 'gender', value: '女' },
    { category: 'age', value: '约30岁' },
    { category: 'face', value: '翠色鬼脸，满口锯齿' },
    { category: 'hair', value: '长发，湿贴' },
    { category: 'body', value: '青布浸水般肤色，指节青' },
    { category: 'outfit', value: '古旧深色衣袍，袖口宽大' },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
group('A 真实提取产出（LLM 没提形态候选）⇒ 结局 = no-candidates')

const realEffective = buildEffectiveCharacterEntries([REAL_EXTRACTED_HUA_PI_NU] as any)
const realOutcome = classifyFormSplitOutcome(realEffective)
check('★ 真实那条提取产出被判为『没产出形态候选』(no-candidates)', realOutcome === 'no-candidates', realOutcome)
check('★ 没有候选 ⇒ 判定层拆不出形态条目（只落 1 条角色）',
  realEffective.entries.length === 1 && realEffective.merged.length === 0,
  { entries: realEffective.entries.map(e => e.name) })
check('★ 没有形态组（groups 为空）⇒ 形态拆分根本没发生',
  realEffective.groups.length === 0, realEffective.groups)
check('★ 真实链路同样判为 no-candidates 且只落 1 条角色',
  classifyFormSplitOutcome(realEffective) === 'no-candidates' && realEffective.entries.length === 1,
  { entries: realEffective.entries.map(e => e.name) })

// ─────────────────────────────────────────────────────────────────────────────
group('B 提了候选且判据满足 ⇒ 结局 = split（名字由代码层拼）')

const WITH_FORMS: any[] = [
  {
    name: '画皮女',
    description: '夜里行走的女子，背影纤细，面容藏在斗笠阴影里。',
    permanent_traits: [{ category: 'gender', value: '女' }, { category: 'face', value: '面容不显' }],
  },
  {
    name: '画皮女',
    form_of: '画皮女',
    form_label: '鬼形态',
    form_switch_evidence: '第18镜 一张翠色的脸从画面上方压下来，满口锯齿',
    description: '翠色鬼脸，满口锯齿，湿发贴面。',
    permanent_traits: [{ category: 'face', value: '翠色鬼脸，满口锯齿' }],
  },
  {
    name: '画皮女',
    form_of: '画皮女',
    form_label: '人形态',
    form_switch_evidence: '第22镜 铜镜里是一张美人的脸，眉眼描得极好，嘴唇上一点红',
    description: '铜镜里的美人脸，眉眼描得极好，嘴唇上一点红。',
    permanent_traits: [{ category: 'face', value: '美人脸，眉眼描得极好' }],
  },
]
// ★ 用【提取工具真正调用的那个入口】(LLM 形状: form_of / form_label) ⇒ 断言跑的就是真实链路
const splitEffective = buildEffectiveCharacterEntries(WITH_FORMS)
check('★ 结局 = split', classifyFormSplitOutcome(splitEffective) === 'split', splitEffective)
check('★ 拆出 3 条（基准 + 鬼形态 + 人形态）', splitEffective.entries.length === 3, splitEffective.entries.map(e => e.name))
check('★ 最终名字由代码层拼（LLM 填的 name 全部是基准名）',
  JSON.stringify(splitEffective.entries.map(e => e.name)) === JSON.stringify(['画皮女', '画皮女·鬼形态', '画皮女·人形态']),
  splitEffective.entries.map(e => e.name))
check('★ 形态条目的 traits/description 各归自己（不串到基准/别的形态）',
  splitEffective.entries[1].permanent_traits.some(t => t.value.includes('翠色'))
  && splitEffective.entries[2].permanent_traits.some(t => t.value.includes('美人脸'))
  && splitEffective.entries[1].description.includes('翠色')
  && splitEffective.entries[2].description.includes('美人脸'),
  splitEffective.entries.map(e => e.description))

// ─────────────────────────────────────────────────────────────────────────────
group('C 提了候选但判据不满足 ⇒ 结局 = merged-not-qualifying（与 A 可区分）')

const mergedEffective = buildEffectiveCharacterEntries([
  WITH_FORMS[0],
  { ...WITH_FORMS[1], form_switch_evidence: '' },          // (a) 缺形态切换点证据
  WITH_FORMS[2],
])
check('★ 结局 = merged-not-qualifying（与 no-candidates 区分得开）',
  classifyFormSplitOutcome(mergedEffective) === 'merged-not-qualifying', mergedEffective)
check('★ 被合并的形态条目有原因可查',
  mergedEffective.merged.length === 2 && mergedEffective.merged.every(m => /不满足拆分判据/.test(m.reason)),
  mergedEffective.merged)
const sameFaceEffective = buildEffectiveCharacterEntries([
  WITH_FORMS[0],
  { ...WITH_FORMS[1], permanent_traits: [{ category: 'face', value: '黑色长发贴面' }] },
  { ...WITH_FORMS[2], permanent_traits: [{ category: 'face', value: '黑色长发垂落' }] },
])
check('★ 两侧外貌不互斥 ⇒ 也判 merged-not-qualifying',
  classifyFormSplitOutcome(sameFaceEffective) === 'merged-not-qualifying', sameFaceEffective)
check('★ 三种结局互不相同（可机械区分）',
  new Set([realOutcome, classifyFormSplitOutcome(splitEffective), classifyFormSplitOutcome(mergedEffective)]).size === 3)

// ─────────────────────────────────────────────────────────────────────────────
group('D 接线: 提示词消歧 + 结局告警可查')

const agentIdx = read('backend/src/agents/index.ts')
const tools = read('backend/src/agents/tools/extract-tools.ts')
check('★ 提取提示词: name 规则给形态条目开了口子（不再与形态条目冲突）',
  /形态条目例外\(见原则4\)/.test(agentIdx) && /由【代码层】拼/.test(agentIdx))
check('★ 提取提示词: 原则4 有『先扫剧本找形态切换点』的具体指引 + 别把形态揉进一条 description',
  /先扫一遍剧本找形态切换点/.test(agentIdx) && /别把三种形态揉进同一条 description/.test(agentIdx))
check('★ 提取提示词: 明确『只有一种可见形态就不要拆』（保守口径）',
  /全程只有【一种】可见形态 ⇒ 【不要拆】/.test(agentIdx))
check('★ 提取工具: 记录拆分结局（没提候选 / 被判据合并 / 拆成功）⇒ 下次排查直接看日志',
  tools.includes('classifyFormSplitOutcome(') && tools.includes("logTaskWarn('ExtractTool', 'character-form-split-outcome'"))

console.log(`\n断言组 (msg-20261214-008 形态拆分真实跑): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
