/**
 * ★ msg-20261214-011 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-character-create-entry-20261214-011.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图·生视频。零扣费。
 *
 * 覆盖:
 *   A AC1 落库字段: 名称必填 / role / is_non_human / description / permanent_traits(6 维枚举) /
 *     permanent_outfit / personality / voice_style ⇒ 归一后的字段逐项对齐（traits/description 真的写进去了）
 *   B AC1 绑定本集: 路由写 characters 行 + episode_characters 绑定
 *   C AC4 同名冲突: 明确拦截, 不静默覆盖/合并
 *   D AC2/AC3 前端: 按钮 + 表单 + 保存 + 刷新; 新条目计入【需生成形象角色】与批量清单（人工条目标记）
 *   E AC5 边界: 不动提取规则(006/008) / 绑定闸门(007) / video_prompt(009) / image_prompt 组装(010) /
 *     生图模型参数 / DB schema / 扣费入口
 *   F 前后端两份实现同语义（人工条目标记）
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { decideCharacterCreate, findNameConflict } from '../../backend/src/utils/character-create-policy.ts'
import {
  MANUAL_CHARACTER_SORT_ORDER,
  isManuallyCreatedCharacter,
} from '../../backend/src/utils/manual-character-flag.ts'
import {
  MANUAL_CHARACTER_SORT_ORDER as MANUAL_CHARACTER_SORT_ORDER_FE,
  isManuallyCreatedCharacter as isManuallyCreatedCharacterFe,
} from '../../frontend/app/utils/manual-character-flag.ts'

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

const EXISTING = [
  { id: 97, name: '画皮女' },
  { id: 100, name: '画皮女·人皮美人形态' },
]

// ─────────────────────────────────────────────────────────────────────────────
group('A AC1 落库字段（归一后逐项对齐）')

const ok = decideCharacterCreate({
  dramaId: 35,
  existing: EXISTING,
  input: {
    name: '  画皮女·人形态  ',
    role: ' 反派 ',
    description: '眉眼精致, 唇上一点红, 眼尾上挑',
    personality: '举止端庄含笑',
    voiceStyle: 'lonanlingxin',
    isNonHuman: false,
    traits: [
      { category: 'age', value: '约30岁' },
      { category: 'face', value: '美人面，眉眼精致，眼尾上挑' },
      { category: 'hair', value: '黑发，可别到耳后' },
    ],
    outfit: ['绘成五官的完整人皮壳', '古旧深色宽袖长袍'],
  },
})
check('合法输入 ⇒ 判定通过', ok.ok === true, ok)
check('名称去空格后落库', ok.fields.name === '画皮女·人形态', ok.fields)
check('role 落库（去空格）', ok.fields.role === '反派', ok.fields)
check('description 落库（用户原文）', ok.fields.description === '眉眼精致, 唇上一点红, 眼尾上挑', ok.fields)
check('personality 落库', ok.fields.personality === '举止端庄含笑', ok.fields)
check('voice_style 落库', ok.fields.voiceStyle === 'lonanlingxin', ok.fields)
check('is_non_human = 0（默认）', ok.fields.isNonHuman === 0, ok.fields)
check('permanent_traits 落库（6 维枚举内的维度原样保留）',
  ok.fields.traits.length === 3 && ok.fields.traits[1].category === 'face', ok.fields.traits)
check('permanent_outfit 落库（逐项）', ok.fields.outfit.length === 2 && ok.fields.outfit[0] === '绘成五毒的完整人皮壳'.replace('毒', '官'), ok.fields.outfit)
check('appearancePermanent 文本列按提取链路的同款格式拼（trait | outfit）',
  ok.fields.appearancePermanent.includes('face: 美人面，眉眼精致，眼尾上挑') && ok.fields.appearancePermanent.includes('绘成五官的完整人皮壳'), ok.fields.appearancePermanent)

const nonHuman = decideCharacterCreate({
  dramaId: 35,
  existing: EXISTING,
  input: { name: '纸人', isNonHuman: true, traits: [] },
})
check('是否非人角色开关 ⇒ isNonHuman = 1', nonHuman.fields.isNonHuman === 1, nonHuman.fields)

const illegalTrait = decideCharacterCreate({
  dramaId: 35,
  existing: EXISTING,
  input: { name: '新角色X', description: '原始描述', traits: [{ category: 'not_a_dimension', value: '乱写的维度' }] },
})
check('非法维度 ⇒ 被挪进 description（不丢, 也不写进 traits）',
  illegalTrait.fields.traits.length === 0 && illegalTrait.fields.description.includes('not_a_dimension'), illegalTrait.fields)

group('B AC1 绑定本集（路由写角色行 + episode_characters）')

const routeSrc = read('backend/src/routes/characters.ts')
const policySrc = read('backend/src/utils/character-create-policy.ts')
check('路由有 POST /（创建入口）', /app\.post\('\/'/.test(routeSrc))
check('★ 落库字段齐（name/role/description/permanentTraits/permanentOutfit/appearancePermanent/personality/voiceStyle/isNonHuman）',
  ['name: f.name', 'role: f.role', 'description: f.description', 'permanentTraits:', 'permanentOutfit:',
    'appearancePermanent: f.appearancePermanent', 'personality: f.personality', 'voiceStyle: f.voiceStyle', 'isNonHuman:']
    .every(k => routeSrc.includes(k)))
check('★ 绑本集: episode_characters 插入（episodeId + characterId）',
  routeSrc.includes('db.insert(schema.episodeCharacters)') && routeSrc.includes('episodeId, characterId, createdAt'))
check('★ traits / outfit 走提取链路同一套清洗（salvagePermanentTraits / salvagePermanentOutfit）',
  policySrc.includes('salvagePermanentTraits(') && policySrc.includes('salvagePermanentOutfit('))
check('★ 人工新建的标记落库（sort_order = -1; 不改 DB schema）',
  routeSrc.includes('sortOrder: MANUAL_CHARACTER_SORT_ORDER'))
check('创建端点按 episode_id 反查 drama_id（前端不必传 drama_id）',
  routeSrc.includes('schema.episodes.dramaId'))

group('C AC4 同名冲突: 明确拦截, 不静默覆盖/合并')

const noName = decideCharacterCreate({ dramaId: 35, existing: EXISTING, input: { name: '   ' } })
check('名称为空 ⇒ 拦截（name_required）', noName.ok === false && noName.code === 'name_required', noName)
check('空名的报错文案明确', /名称必填/.test(noName.message), noName.message)

const conflict = decideCharacterCreate({ dramaId: 35, existing: EXISTING, input: { name: '画皮女' } })
check('★ 同名 ⇒ 拦截（name_conflict）', conflict.ok === false && conflict.code === 'name_conflict', conflict)
check('★ 冲突时指出是哪一条（id + 名称）', conflict.conflict?.id === 97 && /画皮女/.test(conflict.message), conflict)
check('★ 冲突文案说明【不静默覆盖/合并】', /不静默覆盖|不静默覆盖\/合并/.test(conflict.message), conflict.message)
check('★ 冲突 ⇒ 不产生任何落库字段（不会半落库）', conflict.fields.name === '', conflict.fields)
check('findNameConflict 直接判定同名', findNameConflict('画皮女', EXISTING)?.id === 97)
check('findNameConflict: 不同名 ⇒ null', findNameConflict('画皮女·新形态', EXISTING) === null)
check('★ 路由把同名冲突变成 409（conflict）而不是覆盖',
  routeSrc.includes('if (decision.code === \'name_conflict\') return conflict(c, decision.message)'))

group('D AC2/AC3 前端: 按钮 + 表单 + 保存 + 刷新 + 计入清单')

const pageSrc = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const apiSrc = read('frontend/app/composables/useApi.ts')
const genSrc = read('frontend/app/composables/useImageGeneration.ts')

check('★ 形象页签有「+ 新增角色条目」按钮', pageSrc.includes('+ 新增角色条目') && pageSrc.includes('openNewCharForm'))
check('★ 表单有形象描述提示（只写该形态的固定外貌, 不写剧情状态）',
  pageSrc.includes('只写该形态的固定外貌，不写剧情状态'))
check('★ 表单含 6 维枚举下拉', pageSrc.includes('NEW_CHAR_TRAIT_CATEGORIES') && pageSrc.includes("'gender', 'age', 'face', 'hair', 'body', 'outfit'"))
check('★ 表单含「是否非人角色」开关', pageSrc.includes('newCharForm.isNonHuman'))
check('★ 保存走 characterAPI.create', pageSrc.includes('characterAPI.create('))
check('★ 前端 API 层有 create 方法', apiSrc.includes("create: (data: any) => api.post('/characters', data)"))
check('★ 保存后刷新本集角色列表（新条目立即出现）',
  pageSrc.includes('await episodeAPI.characters(episode.value.id)') && pageSrc.includes('chars.value = list'))
check('★ AC3: 新条目计入『需生成形象角色』与批量清单（人工条目标记放行）',
  genSrc.includes('isManuallyCreatedCharacter(c)) return true'))
check('★ 003 的既有口径一个字未动（其余角色照旧走 characterCanGenerateImages）',
  genSrc.includes('return characterCanGenerateImages({') && read('frontend/app/utils/character-episode-appearance.ts').includes('if (!(n > 0)) return false'))
check('★ 后端三处生图闸门都放行人工条目（单张/面部三视图/批量）',
  (routeSrc.match(/isManuallyCreatedCharacter\(char\) && !characterCanGenerateImages\(/g) || []).length === 2
  && /if \(!characterCanGenerateImages\(\{ linkedStoryboardCount: batchLinked[\s\S]{0,200}?if \(!isManuallyCreatedCharacter\(char\)\) continue/.test(routeSrc))

group('E AC5 边界')

check('不动拆解提取规则(006/008)', !read('backend/src/agents/tools/extract-tools.ts').includes('msg-20261214-011'))
check('不动角色绑定闸门(007)', !read('backend/src/utils/shot-visibility.ts').includes('msg-20261214-011'))
check('不动 video_prompt 文本生成(009)',
  !read('backend/src/prompt-templates/minimax-h3.ts').includes('msg-20261214-011')
  && !read('backend/src/prompt-templates/general.ts').includes('msg-20261214-011'))
check('不动 image_prompt 组装与参考图选取(010)',
  !read('backend/src/utils/shot-physical-forms.ts').includes('msg-20261214-011')
  && !read('frontend/app/utils/shot-physical-forms.ts').includes('msg-20261214-011'))
check('不动生图模型与参数（创建端点不触发生图）',
  !/generateImage|generateVoiceSample|aiConfig/i.test(read('backend/src/utils/character-create-policy.ts')))
check('★ 不动 DB schema（用已存在但没人用的 sort_order 列当标记, 不加列）',
  !/is_manual|manual_character|manually_created|manual_flag/i.test(read('backend/src/db/schema.ts')))
check('不动扣费入口（出图由用户主动点『重新生成』触发）',
  !/charge|credit|payment|billing/i.test(read('backend/src/utils/character-create-policy.ts')))

group('F 前后端两份实现同语义（人工条目标记）')

check('★ 两边的标记常量一致', MANUAL_CHARACTER_SORT_ORDER === MANUAL_CHARACTER_SORT_ORDER_FE, {
  be: MANUAL_CHARACTER_SORT_ORDER, fe: MANUAL_CHARACTER_SORT_ORDER_FE,
})
for (const sample of [
  { sort_order: -1, name: 'a' },
  { sortOrder: -1, name: 'b' },
  { sort_order: 0, name: 'c' },
  { sort_order: null, name: 'd' },
  { name: 'e' },
  null,
]) {
  check(`★ 两边判定一致: ${JSON.stringify(sample)}`,
    isManuallyCreatedCharacter(sample) === isManuallyCreatedCharacterFe(sample), {
      be: isManuallyCreatedCharacter(sample), fe: isManuallyCreatedCharacterFe(sample),
    })
}
check('★ 提取产出的条目（sort_order 为 NULL）不算人工新建', isManuallyCreatedCharacter({ sort_order: null }) === false)

console.log(`\n断言组 (msg-20261214-011 前端『新增角色条目』入口): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
