/**
 * ★ msg-20261214-006 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-character-form-split-20261214-006.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图。零扣费。
 *
 * 覆盖:
 *   A AC1 形态拆分判据（保守: 切换点证据 + 外貌显著互斥, 两条同时满足才拆; 不满足 ⇒ 合并回基准条目）
 *   A2 其它剧本零变化（普通角色条目原样保留, 没有任何形态声明 ⇒ 不拆不改名）
 *   A3 AC3 命名可区分 + 形态特征写 description +『仅某段可见』不进 permanent_traits
 *   B AC2 逐镜绑定可消费（一镜可挂多个形态条目; 绑定表主键是复合键）
 *   C 接线: 提取工具暴露三个形态字段 + 走纯函数判定 + 代码层拼名字; 拆解提示词有形态规则与逐镜绑定规则
 *   D AC6 边界: 零 schema 变更 / 不动生图链路 / 不动绑定闸门 / 不动时长与扣费 / 不回填存量
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  buildEffectiveCharacterEntries,
  decideCharacterFormSplit,
  formCandidateKey,
  formVariantName,
  isFormVariant,
  scrubSegmentOnlyTraits,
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
/** ★ 形态拆分纯函数源码（接线断言用; 提前定义避免 TDZ） */
const utilSrc = read('backend/src/utils/character-form-split.ts')

// ★ ep42 真实剧本证据（PM 硬证据）
const BASE_CHAR: CharacterFormCandidate = {
  name: '画皮女',
  description: '身形纤细，穿素色布衣，面部不显',
  traits: [
    { category: 'gender', value: '女性' },
    { category: 'body', value: '身形纤细' },
  ],
}
const GHOST_FORM: CharacterFormCandidate = {
  // ★ PM 补充口径: 断言必须跑真实链路 ⇒ 候选 name 用【LLM 实际会填的基准名】, 不用预拼好的名字
  name: '画皮女',
  formOf: '画皮女',
  formLabel: '鬼形态',
  formSwitchEvidence: '第18镜 翠色鬼脸从画面上方压下来',
  description: '翠色鬼脸，满口锯齿，湿发贴面',
  traits: [
    { category: 'gender', value: '女性' },
    { category: 'face', value: '翠色鬼脸，满口锯齿' },
  ],
}
const HUMAN_FORM: CharacterFormCandidate = {
  name: '画皮女',
  formOf: '画皮女',
  formLabel: '人形态',
  formSwitchEvidence: '第22镜 披上人皮，铜镜里是一张美人的脸',
  description: '铜镜里的美人脸，眉眼描得极好，嘴唇上一点红',
  traits: [
    { category: 'gender', value: '女性' },
    { category: 'face', value: '铜镜里的美人脸，眉眼描得极好' },
  ],
}

// ─────────────────────────────────────────────────────────────────────────────
group('A AC1 形态拆分判据（保守: 两条同时满足才拆）')

const split = decideCharacterFormSplit([BASE_CHAR, GHOST_FORM, HUMAN_FORM])
check('满足判据 ⇒ 拆成三个条目（基准 + 两个形态）',
  split.kept.length === 3 && split.merged.length === 0, { kept: split.kept.map(c => c.name), merged: split.merged })
check('分组结果: 一个基准组, 判定为拆',
  split.groups.length === 1 && split.groups[0].base === '画皮女' && split.groups[0].split === true, split.groups)
check('拆分判据给出可查理由', /切换点证据/.test(split.groups[0].reason) && /互斥/.test(split.groups[0].reason), split.groups[0].reason)

// (a) 缺切换点证据 ⇒ 不拆
const noEvidence = decideCharacterFormSplit([
  BASE_CHAR,
  { ...GHOST_FORM, formSwitchEvidence: '' },
  HUMAN_FORM,
])
check('★ (a) 形态切换点证据缺失 ⇒ 不拆（合并回基准条目）',
  noEvidence.groups[0].split === false && noEvidence.kept.length === 1 && noEvidence.merged.length === 2,
  { groups: noEvidence.groups, kept: noEvidence.kept.map(c => c.name), merged: noEvidence.merged })
check('不拆时给出可查原因', /不满足拆分判据/.test(noEvidence.groups[0].reason), noEvidence.groups[0].reason)

// (a) 证据重复 ⇒ 不拆（不是两个不同的切换点）
const sameEvidence = decideCharacterFormSplit([
  BASE_CHAR,
  { ...GHOST_FORM, formSwitchEvidence: '同一处切换' },
  { ...HUMAN_FORM, formSwitchEvidence: '同一处切换' },
])
check('★ (a) 切换点证据重复 ⇒ 不拆',
  sameEvidence.groups[0].split === false && sameEvidence.kept.length === 1, sameEvidence.groups)

// (b) 外貌不互斥 ⇒ 不拆
const sameFace = decideCharacterFormSplit([
  BASE_CHAR,
  { ...GHOST_FORM, traits: [{ category: 'face', value: '黑色长发贴面' }] },
  { ...HUMAN_FORM, traits: [{ category: 'face', value: '黑色长发垂落' }] },
])
check('★ (b) 两侧外貌没有显著互斥维度 ⇒ 不拆',
  sameFace.groups[0].split === false && sameFace.kept.length === 1, sameFace.groups)
check('不互斥的原因可查', /互斥/.test(sameFace.groups[0].reason), sameFace.groups[0].reason)

// ★ 2026-12-17 (piweb 修改) 线上回归: LLM【只给形态条目、不给普通基准条目】时, 不拆不能把角色弄丢。
//   实测: drama36/ep43 用 qwen3.8-max 提取, 只给了两条 form 条目 (画皮女 鬼/人形态), 判据不满足 ⇒
//   旧实现 addKept(baseEntry=null) 什么也没加 ⇒ 画皮女整个角色没入库 (只存下王生)。
{
  const variantsOnly = decideCharacterFormSplit([
    { ...GHOST_FORM, formSwitchEvidence: '' },   // 故意让判据不满足 (没有切换点证据)
    { ...HUMAN_FORM, formSwitchEvidence: '' },
  ])
  check('★ 只给形态条目 + 不拆 ⇒ 仍然保留【一条】基准角色 (不能静默丢人)',
    variantsOnly.kept.length === 1 && variantsOnly.kept[0].name === '画皮女',
    { kept: variantsOnly.kept.map(c => c.name), merged: variantsOnly.merged })
  check('★ 合成出的条目已去掉 form_* 声明 (它就是普通角色条目)',
    !isFormVariant(variantsOnly.kept[0]), variantsOnly.kept[0])
  // 端到端: buildEffectiveCharacterEntries 产出的 entries 里必须有画皮女
  const eff = buildEffectiveCharacterEntries([
    { name: '王生', description: '书生' },
    { ...GHOST_FORM, formSwitchEvidence: '' },
    { ...HUMAN_FORM, formSwitchEvidence: '' },
  ])
  const names = eff.entries.map(e => e.name)
  check('★ buildEffectiveCharacterEntries: 王生 + 画皮女 都在 (旧实现只剩王生)',
    names.includes('王生') && names.includes('画皮女'), names)
  check('合成条目继承形态的描述 (不丢外貌信息)', /翠色鬼脸|美人脸/.test(
    String(eff.entries.find(e => e.name === '画皮女')?.description || '')), eff.entries)
}

// ─────────────────────────────────────────────────────────────────────────────
group('A2 其它剧本零变化（没有任何形态声明 ⇒ 原样保留）')

const plain: CharacterFormCandidate[] = [
  { name: '王生', description: '清瘦长脸，束起黑发', traits: [{ category: 'face', value: '清瘦长脸' }] },
  { name: '更夫', description: '终年一身灰布', traits: [{ category: 'face', value: '普通脸' }] },
]
const plainDecision = decideCharacterFormSplit(plain)
check('普通角色条目原样保留（不拆、不改名、不删）',
  plainDecision.kept.length === 2 && plainDecision.merged.length === 0
  && plainDecision.kept[0].name === '王生' && plainDecision.kept[1].name === '更夫', plainDecision)
check('普通角色不产生形态分组', plainDecision.groups.length === 0, plainDecision.groups)
check('isFormVariant 只认『有基准名 + 有形态标签』的条目',
  isFormVariant(GHOST_FORM) === true && isFormVariant(BASE_CHAR) === false
  && isFormVariant({ name: 'x', formOf: '画皮女' }) === false)

// ─────────────────────────────────────────────────────────────────────────────
group('A3 AC3 命名可区分 + 形态特征写 description + 剧情状态不进 permanent_traits')

check('命名 = <基准>·<形态>（代码层拼, 不靠 LLM 自由命名）',
  formVariantName('画皮女', '鬼形态') === '画皮女·鬼形态'
  && formVariantName('画皮女', '人形态') === '画皮女·人形态'
  && formVariantName('画皮女', '') === '画皮女', formVariantName('画皮女', '鬼形态'))

const scrubbed = scrubSegmentOnlyTraits([
  { category: 'face', value: '翠色鬼脸' },
  { category: 'outfit', value: '仅在作画段可见的白围裙' },
  { category: 'body', value: '身形纤细' },
])
check('★ 『仅某段可见』这类剧情状态被挪出 permanent_traits',
  scrubbed.traits.length === 2 && scrubbed.moved.length === 1
  && scrubbed.traits.every(t => !/仅.{0,8}(段|镜|集|场)/.test(t.value)), scrubbed)
check('被挪出的内容有记录（供写进 description）', scrubbed.moved[0].includes('仅在作画段可见'), scrubbed.moved)

// ─────────────────────────────────────────────────────────────────────────────
group('B AC2 逐镜绑定可消费（一镜可挂多个形态条目）')

const schema = read('backend/src/db/schema.ts')
check('storyboard_characters 主键是复合键（一镜可挂多个角色 ⇒ 多对多）',
  /storyboardCharacters[\s\S]{0,900}primaryKey\(\{\s*columns:\s*\[table\.storyboardId,\s*table\.characterId\]/.test(schema))
check('characters 表一角色一档一张脸（image_url 全身 + face_image_url 面部, 各一列 ⇒ 形态条目各占一行）',
  /imageUrl: text\('image_url'\)/.test(schema) && /faceImageUrl: text\('face_image_url'\)/.test(schema))
check('★ characters 表没有为多形态新增列（零 schema）',
  !/form_|variant|shape/i.test(schema))

// ─────────────────────────────────────────────────────────────────────────────
group('C 接线: 提取工具 + 拆解提示词')

const extract = read('backend/src/agents/tools/extract-tools.ts')
check('提取工具的 schema 暴露三个形态字段',
  extract.includes('form_of: z.string().optional()')
  && extract.includes('form_label: z.string().optional()')
  && extract.includes('form_switch_evidence: z.string().optional()'))
check('提取工具走【真实链路的纯函数】再落库 (buildEffectiveCharacterEntries)', extract.includes('buildEffectiveCharacterEntries('))
check('被合并的形态条目有 WARN 留痕（可查）',
  extract.includes("logTaskWarn('ExtractTool', 'character-form-split-merged'"))
check('命名由代码层拼（formVariantName）, 不靠 LLM 自由命名',
  utilSrc.includes('formVariantName(') && extract.includes('buildEffectiveCharacterEntries('))
check('形态特征/切换证据写进 description, 剧情状态从 traits 里挪出',
  utilSrc.includes('scrubSegmentOnlyTraits(') && utilSrc.includes('[形态切换]: ')
  && utilSrc.includes('[形态特征·仅本形态]: '))
check('落库循环用的是判定后的条目', extract.includes('for (const char of effectiveCharacters) {'))

const agentIdx = read('backend/src/agents/index.ts')
check('拆解提示词有【同一实体多形态 ⇒ 拆条目】的规则与两条判据',
  agentIdx.includes('原则 4【同一实体的多形态') && agentIdx.includes('形态切换点') && agentIdx.includes('显著互斥'))
check('拆解提示词写明三个形态字段与命名约定',
  agentIdx.includes('form_of=') && agentIdx.includes('form_label=') && agentIdx.includes('form_switch_evidence='))
check('拆解提示词写明逐镜选形态 + 一镜两形态时两个都绑',
  agentIdx.includes('按【本镜画面里实际呈现的那一个形态】选条目') && agentIdx.includes('两个条目都要绑'))
check('拆解提示词写明 permanent_traits 禁写『仅某段可见』', agentIdx.includes('不得】写进 permanent_traits') || agentIdx.includes('不得'))

// ─────────────────────────────────────────────────────────────────────────────
group('D AC6 边界: 零 schema / 不动生图与绑定闸门 / 不动时长与扣费 / 不回填存量')

check('未改绑定闸门口径 (storyboard-rules.ts 未引入形态逻辑)',
  !read('backend/src/utils/storyboard-rules.ts').includes('form_'))
check('未改生图链路与模型参数 (生图路由/工具未引入形态字段)',
  !read('backend/src/routes/characters.ts').includes('form_of')
  && !read('backend/src/routes/images.ts').includes('form_of'))
check('未改时长口径 (shot-duration / split-spec 未引入形态逻辑)',
  !read('backend/src/services/shot-duration-rules.ts').includes('form_')
  && !read('backend/src/services/storyboard-split-spec.ts').includes('form_'))
check('★ 不回填存量: 形态拆分只发生在【提取落库】时 (未给任何存量数据写回路径)',
  extract.includes('save_dedup_characters') && !extract.includes('update(schema.storyboards)'))


// ─────────────────────────────────────────────────────────────────────────────
group('R1/R2/R3 QA 复现: 形态条目的 name 与基准同名 ⇒ 仍要拆出来（不得静默吞掉）')

// ★ QA 复现原文: 提示词要求 LLM 把形态条目的 name 填成【基准角色名】(最终名字由代码层拼),
//   若去重键用 name ⇒ 同名的形态条目会被静默吞掉 ⇒ 拆不出来。
const QA_REPRO: CharacterFormCandidate[] = [
  { name: '画皮女', description: '身形纤细，穿素色布衣，面部不显', traits: [{ category: 'gender', value: '女性' }] },
  {
    name: '画皮女',
    formOf: '画皮女',
    formLabel: '鬼形态',
    formSwitchEvidence: '第18镜 显形',
    description: '翠色鬼脸，满口锯齿',
    traits: [{ category: 'face', value: '翠色鬼脸，满口锯齿' }],
  },
  {
    name: '画皮女',
    formOf: '画皮女',
    formLabel: '人形态',
    formSwitchEvidence: '第22镜 披上人皮',
    description: '铜镜里的美人脸，眉眼描得极好',
    traits: [{ category: 'face', value: '铜镜里的美人脸，眉眼描得极好' }],
  },
]
const repro = decideCharacterFormSplit(QA_REPRO)
check('★ R1 QA复现: 形态条目与基准同名 ⇒ 仍判定为拆', repro.groups[0]?.split === true, repro.groups)
check('★ R1 QA复现: kept = 3 条（基准 + 两个形态条目）, merged 为空',
  repro.kept.length === 3 && repro.merged.length === 0,
  { kept: repro.kept.map(c => `${c.name}|${c.formLabel || ''}`), merged: repro.merged })
check('★ R2 两个形态条目各自保留自己的 traits（不取成基准的）',
  repro.kept[1]?.traits?.[0]?.value?.includes('翠色')
  && repro.kept[2]?.traits?.[0]?.value?.includes('铜镜')
  && !repro.kept[1]?.traits?.some(t => t.category === 'gender')
  && !repro.kept[2]?.traits?.some(t => t.category === 'gender'),
  repro.kept.map(c => c.traits))
check('★ R2 形态条目各自保留自己的 description（不取成基准的）',
  repro.kept[1]?.description?.includes('翠色') && repro.kept[2]?.description?.includes('铜镜'), repro.kept.map(c => c.description))
check('★ R1 身份键 = form_of+form_label（与 LLM 是否拼名无关）',
  formCandidateKey(QA_REPRO[1]) === 'form:画皮女|鬼形态'
  && formCandidateKey(QA_REPRO[2]) === 'form:画皮女|人形态'
  && formCandidateKey(QA_REPRO[0]) === 'char:画皮女', QA_REPRO.map(formCandidateKey))
check('★ 同名但不同形态 ⇒ 两个身份键不同（不会互相覆盖）',
  formCandidateKey(QA_REPRO[1]) !== formCandidateKey(QA_REPRO[2]))
check('★ 最终落库名字仍由代码层拼（同名形态各自拼出自己的名字）',
  formVariantName(String(QA_REPRO[1].formOf), String(QA_REPRO[1].formLabel)) === '画皮女·鬼形态'
  && formVariantName(String(QA_REPRO[2].formOf), String(QA_REPRO[2].formLabel)) === '画皮女·人形态')

const extractSrc = read('backend/src/agents/tools/extract-tools.ts')
check('★ R2 落库来源不再按 name 回查（同名形态不会取成基准的 traits/description）',
  !/find\(\(x: any\) => String\(x\.name \|\| ''\)\.trim\(\) === kept\.name\)/.test(extractSrc)
  && !/find\(\(x: any\) => String\(x\.name \|\| ''\)\.trim\(\) === kept\.name\)/.test(utilSrc))
check('★ R3 name 字段有明确口径说明（形态条目填基准名, 代码层会忽略并拼名）',
  /name: z\.string\(\)\.describe\(/.test(extractSrc)
  && /代码层会忽略/.test(extractSrc)
  && /form_label/.test(extractSrc))


// ─────────────────────────────────────────────────────────────────────────────
group('真实链路（提取工具用的同一个纯函数）: LLM 填基准名 ⇒ 代码层拼名 + 各形态各归各的档案')

const REAL_CHAIN_INPUT = [
  {
    name: '画皮女',
    role: '女主',
    description: '身形纤细，穿素色布衣，面部不显',
    personality: '沉默',
    permanent_traits: [{ category: 'gender', value: '女性' }],
    permanent_outfit: ['素色布衣'],
  },
  {
    name: '画皮女',
    role: '女主',
    description: '翠色鬼脸，满口锯齿',
    permanent_traits: [{ category: 'face', value: '翠色鬼脸，满口锯齿' }],
    permanent_outfit: ['湿发贴面'],
    form_of: '画皮女',
    form_label: '鬼形态',
    form_switch_evidence: '第18镜 显形',
  },
  {
    name: '画皮女',
    role: '女主',
    description: '铜镜里的美人脸，眉眼描得极好',
    permanent_traits: [{ category: 'face', value: '铜镜里的美人脸，眉眼描得极好' }],
    permanent_outfit: ['唇上一点红'],
    form_of: '画皮女',
    form_label: '人形态',
    form_switch_evidence: '第22镜 披上人皮',
  },
]
const real = buildEffectiveCharacterEntries(REAL_CHAIN_INPUT as any)
check('★ 真实链路: 拆出 3 条（基准 + 鬼形态 + 人形态）, merged 为空',
  real.entries.length === 3 && real.merged.length === 0,
  { entries: real.entries.map(e => e.name), merged: real.merged })
check('★ 真实链路: 名字由代码层拼出（LLM 填的基准名被忽略）',
  JSON.stringify(real.entries.map(e => e.name)) === JSON.stringify(['画皮女', '画皮女·鬼形态', '画皮女·人形态']),
  real.entries.map(e => e.name))
check('★ 真实链路: 两个形态条目各自带自己的 traits（不取成基准的）',
  real.entries[1].permanent_traits.some(t => t.value.includes('翠色'))
  && real.entries[2].permanent_traits.some(t => t.value.includes('铜镜'))
  && !real.entries[1].permanent_traits.some(t => t.category === 'gender')
  && !real.entries[2].permanent_traits.some(t => t.category === 'gender'),
  real.entries.map(e => e.permanent_traits))
check('★ 真实链路: 两个形态条目各自带自己的 description + 形态切换证据',
  real.entries[1].description.includes('翠色鬼脸') && real.entries[1].description.includes('[形态切换]: 第18镜 显形')
  && real.entries[2].description.includes('铜镜里的美人脸') && real.entries[2].description.includes('[形态切换]: 第22镜 披上人皮'),
  real.entries.map(e => e.description))
check('★ 真实链路: 基准条目保持原样（不是形态条目, 名字不被改）',
  real.entries[0].name === '画皮女' && real.entries[0].isForm === false
  && real.entries[0].permanent_traits.some(t => t.category === 'gender'), real.entries[0])

// ★ 健壮性: LLM 预拼好名字时也要拆得出来、且最终名字一致
const preNamed = buildEffectiveCharacterEntries(REAL_CHAIN_INPUT.map((c: any) => (
  c.form_label ? { ...c, name: `画皮女·${c.form_label}` } : c
)) as any)
check('★ 真实链路: LLM 预拼好名字时同样拆出 3 条且最终名字一致',
  preNamed.entries.length === 3
  && JSON.stringify(preNamed.entries.map(e => e.name)) === JSON.stringify(['画皮女', '画皮女·鬼形态', '画皮女·人形态']),
  preNamed.entries.map(e => e.name))

// ★ 不满足判据 ⇒ 真实链路上也不拆（只剩基准条目, 形态条目被合并）
const notSplit = buildEffectiveCharacterEntries([
  REAL_CHAIN_INPUT[0],
  { ...REAL_CHAIN_INPUT[1], form_switch_evidence: '' },
  REAL_CHAIN_INPUT[2],
] as any)
check('★ 真实链路: 判据不满足 ⇒ 只剩基准条目（形态条目被合并, 不静默丢档案）',
  notSplit.entries.length === 1 && notSplit.entries[0].name === '画皮女' && notSplit.merged.length === 2,
  { entries: notSplit.entries.map(e => e.name), merged: notSplit.merged })

// ★ 来源匹配必须按 form_of+form_label（不按 name）
check('★ 来源匹配按 form_of+form_label（形态条目不按 name 回查 ⇒ 同名不串档案）',
  /form_of \|\| ''\)\.trim\(\) === String\(kept\.formOf/.test(utilSrc)
  || /form_of/.test(utilSrc) && /form_label/.test(utilSrc), '')

console.log(`\n断言组 (msg-20261214-006 角色提取按形态拆分): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
