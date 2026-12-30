// ★ msg-20260729-024 离线断言脚本（可复跑 · CI 断言台自动收录）:
//   cd backend && npx tsx ../scripts/assert/assert-voice-nationality-dialect-filter-ui-20260729-024.ts
//   ★ 纯函数：不连 DB / 不发请求 / 不扣费
//
// 本单（音色页两级筛选器 + 条目标签 + 音色下拉 label + 全局默认音频模型 + 跨语种软提示）验收:
//   AC1 筛选器位置与数量（音频配置右边 · 只 2 个下拉）
//   AC2 一级 = 语种（language 去重派生 · :value 纯值）
//   AC3 二级 = 方言（★ DOM 判据：只有选中「中国」才渲染，选别的语种 DOM 里不存在该元素）
//   AC4 筛选联动 + 空结果空态
//   AC5 条目标签（语种 / 方言 / 风格 · 方言空不出标签）
//   AC6 音色下拉 label（看得出语种 · ★ :value 必须是纯 voice_id）
//   AC7 全局默认音频模型控件（取值范围 = 该配置 models 清单 · 未配显示「未设置」）
//   AC8 跨语种软提示（★ 提示出现但选择照常生效 · 判不出不提示）
//   AC9/AC10 零扣费零写入 · backend 一行不动
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  CHINA_COUNTRY, ALL_COUNTRY_OPTION, ALL_DIALECT_OPTION,
  countryLabelOf, buildCountryOptions, buildDialectOptions, isDialectFilterVisible,
  filterVoiceProfiles, voiceSelectLabel, voiceTagChips,
  canonicalLanguage, detectTextLanguage, extractLanguageTrait, resolveCharacterLanguage,
  crossLanguageHint, buildAudioModelOptions, parseAudioModels,
} from '../../frontend/app/utils/voice-language-filter.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const PAGE_PATH = 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue'
const PAGE = readFileSync(resolve(ROOT, PAGE_PATH), 'utf8')
const COMPOSABLE = readFileSync(resolve(ROOT, 'frontend/app/composables/useConfigLoading.ts'), 'utf8')

let pass = 0, fail = 0, skip = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function skipCase(name: string, why: string) {
  skip++; console.log(`  ○ ${name} —— 跳过（${why}）`)
}

// ★ 样本音色（★ 不写死线上清单 —— 这里只用来验纯函数的行为，字段形态照 GET /ai-voices 的返回）
const PROFILES = [
  { id: 'cn-a', label: '青涩少年', language: '中文', dialect: '', traits: '清亮、少年感', voiceKind: '标准音色' },
  { id: 'cn-b', label: '磁性男声', language: '中文', dialect: '', traits: '低沉、稳重', voiceKind: '角色音' },
  { id: 'yue-a', label: '粤语音色甲', language: '粤语', dialect: '粤语', traits: '港味、随性', voiceKind: '角色音' },
  { id: 'yue-b', label: '粤语音色乙', language: '粤语', dialect: '粤语', traits: '温柔', voiceKind: '角色音' },
  { id: 'cn-c', label: '闽南音', language: '中文', dialect: '闽南语', traits: '方言感', voiceKind: '标准音色' },
  { id: 'kr-a', label: '韩国男声', language: '韩语', dialect: '', traits: '年轻、干净', voiceKind: '标准音色' },
  { id: 'kr-b', label: '韩国女声', language: '韩语', dialect: '', traits: '柔和', voiceKind: '标准音色' },
  { id: 'en-a', label: 'English Guy', language: '英语', dialect: '', traits: '标准男声', voiceKind: '彩蛋' },
  { id: 'pt-a', label: 'Português', language: '葡萄牙语', dialect: '', traits: '热情', voiceKind: '发音人' },
]

console.log('\n[A AC2 一级 = 语种（language 去重派生 · :value 纯值）]')
const countryOpts = buildCountryOptions(PROFILES)
check('★ 一级选项 = language 去重经国别映射后的集合（不硬编码语种清单）',
  countryOpts.map(o => o.value).join(',') === '中国,韩语,英语,葡萄牙语',
  countryOpts.map(o => o.value))
check('★ 每个选项的 :value 就是纯国别标签（label 与 value 同值 ⇒ 显示文案不进提交值）',
  countryOpts.every(o => o.label === o.value && o.value.trim() !== ''), countryOpts)
check('★ 中文与粤语合并到国别「中国」（粤语是中国方言）',
  countryLabelOf('中文') === CHINA_COUNTRY && countryLabelOf('粤语') === CHINA_COUNTRY
  && countryLabelOf('韩语') === '韩语')
check('★ 后端加语种时前端自动跟着有（葡萄牙语出现在选项里）',
  countryOpts.some(o => o.value === '葡萄牙语'))
check('★ 清空项的 value 是空串（不是显示文案）',
  buildCountryOptions(PROFILES, { includeAll: true })[0].value === ''
  && buildCountryOptions(PROFILES, { includeAll: true })[0].label === ALL_COUNTRY_OPTION.label)
check('★ 一级下拉绑定的是 language 去重派生的选项（页面源码）',
  PAGE.includes('buildCountryOptions(voiceProfiles.value') && PAGE.includes(':options="voiceCountryOptions"'))

console.log('\n[B AC3 二级 = 方言（DOM 判据）]')
check('★ 只有一级选中「中国」才为 true（其它语种 / 空值都是 false）',
  isDialectFilterVisible(CHINA_COUNTRY) === true
  && isDialectFilterVisible('韩语') === false
  && isDialectFilterVisible('英语') === false
  && isDialectFilterVisible('') === false
  && isDialectFilterVisible(null) === false)
check('★ 二级选项 = dialect 字段去重（来自国别=中国的音色）',
  buildDialectOptions(PROFILES, CHINA_COUNTRY).map(o => o.value).join(',') === '粤语,闽南语',
  buildDialectOptions(PROFILES, CHINA_COUNTRY))
check('★ 一级选其它语种时二级没有任何方言选项',
  buildDialectOptions(PROFILES, '韩语').length === 0
  && buildDialectOptions(PROFILES, null).length === 0)
check('★ 二级清空项 value 是空串',
  buildDialectOptions(PROFILES, CHINA_COUNTRY, { includeAll: true })[0].value === ''
  && buildDialectOptions(PROFILES, CHINA_COUNTRY, { includeAll: true })[0].label === ALL_DIALECT_OPTION.label)

// ★★ DOM 判据（源码级 · 无 DOM 测试框架 ⇒ 用「模板 v-if + 纯函数绑定」等价判定）
const filtersStart = PAGE.indexOf('class="voice-lang-filters"')
// ★ 注意：模板里每个 step 都有 toolbar-right ⇒ 必须从筛选器容器往后找
const filtersEnd = PAGE.indexOf('class="toolbar-right"', filtersStart + 1)
const filtersBlock = filtersStart >= 0 && filtersEnd > filtersStart ? PAGE.slice(filtersStart, filtersEnd) : ''
const dialectSelectMatch = /<BaseSelect\s+v-if="showDialectFilter"[\s\S]*?\/>/.exec(filtersBlock)
check('★ 二级方言下拉在模板里由 v-if="showDialectFilter" 控制（⇒ 非中国时 DOM 里不存在该元素）',
  !!dialectSelectMatch, filtersBlock.slice(0, 400))
check('★ 二级方言下拉不是 disabled / v-show / hidden（判据是「不渲染」而不是「藏起来」）',
  !!dialectSelectMatch
  && !/disabled/.test(dialectSelectMatch[0])
  && !/v-show/.test(dialectSelectMatch[0])
  && !/hidden/.test(dialectSelectMatch[0]),
  dialectSelectMatch ? dialectSelectMatch[0] : '')
check('★ showDialectFilter 直接绑定纯函数 isDialectFilterVisible(一级选中值)',
  /const showDialectFilter = computed\(\(\) => isDialectFilterVisible\(voiceCountryFilter\.value\)\)/.test(PAGE))

console.log('\n[C AC1 位置与数量]')
check('★ 音频配置控件右边有筛选器容器（.voice-lang-filters 紧跟在 .audio-cfg-switcher 之后）',
  filtersStart > PAGE.indexOf('class="audio-cfg-switcher"') && filtersStart > 0)
check('★ 筛选器容器里正好 2 个下拉（不新增第三个筛选器）',
  (filtersBlock.match(/<BaseSelect/g) || []).length === 2,
  (filtersBlock.match(/<BaseSelect/g) || []).length)
check('★ 音频配置本身的位置没动（仍在 toolbar-left 里）',
  /<div class="toolbar-left">[\s\S]*?class="audio-cfg-switcher"/.test(PAGE))

console.log('\n[D AC4 筛选联动 + 空态]')
const byCountry = filterVoiceProfiles(PROFILES, { country: CHINA_COUNTRY })
const byCountryDialect = filterVoiceProfiles(PROFILES, { country: CHINA_COUNTRY, dialect: '粤语' })
const noFilter = filterVoiceProfiles(PROFILES, { country: '', dialect: '' })
check('★ 一级筛选决定可见集合（选中国 ⇒ 只剩中文/粤语音色）',
  byCountry.length === 5 && byCountry.every(p => countryLabelOf(p.language) === CHINA_COUNTRY), byCountry.map(p => p.id))
check('★ 二级筛选与一级叠加（选中国 + 粤语 ⇒ 只剩两条粤语音色）',
  byCountryDialect.length === 2 && byCountryDialect.every(p => p.dialect === '粤语'), byCountryDialect.map(p => p.id))
check('★ 清空筛选恢复全量', noFilter.length === PROFILES.length)
check('★ 筛选到空 ⇒ 空数组（页面据此显示空态提示，不留空白区）',
  filterVoiceProfiles(PROFILES, { country: CHINA_COUNTRY, dialect: '闽南语' }).length === 1
  && filterVoiceProfiles(PROFILES, { country: '不存在的语种' }).length === 0)
check('★ 音色库列表绑到筛选后的集合（页面源码）',
  PAGE.includes('v-for="voice in filteredVoiceProfiles"'))
check('★ 角色「选择音色」下拉也绑到同一套筛选结果（页面源码）',
  PAGE.includes(':options="filteredVoiceSelectOptions"'))
check('★ 筛选结果为空时有空态文案（页面源码）',
  PAGE.includes('没有符合当前筛选条件的音色'))

console.log('\n[E AC5 条目标签]')
const chips = voiceTagChips({ id: 'x', label: 'x', language: '粤语', dialect: '粤语', traits: '港味', voiceKind: '角色音' })
const chipsNoDialect = voiceTagChips({ id: 'y', label: 'y', language: '韩语', dialect: '', traits: '年轻', voiceKind: '标准音色' })
check('★ 语种 / 方言 / 风格三个标签都在（★ 类别标签用后端 voiceKind 原值）',
  chips.length === 4 && chips.map(c => c.kind).join(',') === 'language,dialect,style,voiceKind', chips)
check('★ 方言为空 ⇒ 不产出方言标签（不渲染空串噪音标签）',
  chipsNoDialect.length === 3 && !chipsNoDialect.some(c => c.kind === 'dialect'), chipsNoDialect)
check('★ voiceKind 为空 ⇒ 也不产出类别标签',
  !voiceTagChips({ id: 'z', label: 'z', language: '韩语', dialect: '', traits: '年轻' }).some(c => c.kind === 'voiceKind'))
check('★ 标签文案用后端返回的原值',
  chips[0].text === '粤语' && chips[1].text === '粤语')
check('★ 模板里用 voiceTagChips 渲染标签（页面源码）',
  PAGE.includes('voiceTagChips(voice)'))

console.log('\n[F AC6 音色下拉 label + :value 纯 voice_id]')
const lbl = voiceSelectLabel({ id: 'v1', label: '粤语音色甲', language: '粤语', dialect: '粤语', traits: '港味' })
check('★ label 看得出语种（方言非空时一并看出方言）',
  lbl.includes('粤语') && lbl.includes('港味'), lbl)
check('★ 没方言的音色 label 只带语种',
  voiceSelectLabel({ id: 'v2', label: '韩国男声', language: '韩语', dialect: '', traits: '年轻' }).includes('韩语'))
check('★ 下拉选项的 :value = 纯 voice_id（composable 源码）',
  /voiceSelectOptions = computed\(\(\) => voiceProfiles\.value\.map\(v => \(\{ label: voiceSelectLabel\(v\), value: v\.id \}\)\)\)/.test(COMPOSABLE))
check('★ ★ :value 里不许出现显示文案函数（页面 + composable 都没有）',
  !/value:\s*voiceSelectLabel/.test(COMPOSABLE)
  && !/value:\s*voiceSelectLabel/.test(PAGE)
  && !/:value="voiceSelectLabel/.test(PAGE))
check('★ 角色下拉的可见选项按 value（voice_id）过滤，不是按 label 文案',
  PAGE.includes('visible.has(String(o.value))'))

console.log('\n[G AC7 全局默认音频模型]')
const audioOpts = buildAudioModelOptions({ configId: 4, models: ['speech-2.8-hd', 'speech-2.8-turbo'] })
check('★ 取值范围 = 该音频配置 models 清单里的模型',
  audioOpts.length === 2
  && audioOpts.map(o => o.label).join(',') === 'speech-2.8-hd,speech-2.8-turbo', audioOpts)
check('★ 提交值是复合值 configId:modelName（与后端 global_default_models 同格式）',
  audioOpts.every(o => o.value.startsWith('4:')), audioOpts.map(o => o.value))
check('★ 当前全局默认不在清单里时补一条（控件不空白）',
  buildAudioModelOptions({ configId: 4, models: ['speech-2.8-hd'], current: '21:qwen-audio-3.0-tts-plus' })
    .some(o => o.value === '21:qwen-audio-3.0-tts-plus'))
check('★ 页面读全局默认（audio 字段）并只写这一项（页面源码）',
  PAGE.includes("globalDefaults.value?.audio") && PAGE.includes("aiConfigAPI.setDefaultModel('audio'"))
check('★ 未配全局默认时显示「未设置」并写明回落口径（页面源码）',
  PAGE.includes('未设置') && PAGE.includes('按现有回落口径取用'))
check('★ 选项由当前音频配置的 models 派生（页面源码用纯函数）',
  PAGE.includes('buildAudioModelOptions(') && PAGE.includes('parseAudioModels('))
check('★ 音频配置的模型清单两种形态都认（数组 / JSON 串）',
  parseAudioModels(['speech-2.8-hd', 'speech-2.8-turbo']).length === 2
  && parseAudioModels('["speech-2.8-hd"]').length === 1
  && parseAudioModels(null).length === 0)

console.log('\n[H AC8 跨语种软提示（只提示、不拦）]')
check('★ 角色语种判不出 ⇒ 不提示（不许误报）',
  crossLanguageHint({ characterLanguage: null, voiceLanguage: '韩语' }) === null
  && crossLanguageHint({ characterLanguage: '', voiceLanguage: '韩语' }) === null)
check('★ 音色语种判不出 ⇒ 不提示',
  crossLanguageHint({ characterLanguage: '中文', voiceLanguage: null }) === null
  && crossLanguageHint({ characterLanguage: '中文', voiceLanguage: '其他' }) === null)
check('★ 同语种 ⇒ 不提示',
  crossLanguageHint({ characterLanguage: '中文', voiceLanguage: '中文' }) === null)
check('★ 中文 ↔ 粤语 按 021 互认口径 ⇒ 不提示',
  crossLanguageHint({ characterLanguage: '中文', voiceLanguage: '粤语' }) === null
  && crossLanguageHint({ characterLanguage: '粤语', voiceLanguage: '中文' }) === null)
const hint = crossLanguageHint({
  characterLanguage: '中文', voiceLanguage: '韩语', characterName: '阿青', voiceName: '韩国男声',
})
check('★ 不一致 ⇒ 提示写明角色语种与音色语种',
  !!hint && hint.includes('中文') && hint.includes('韩语') && hint.includes('阿青') && hint.includes('韩国男声'), hint)
check('★ 语种归一（英文=英语 / 普通话=中文），未收录语种按原值参与比较',
  canonicalLanguage('英文') === '英语' && canonicalLanguage('普通话') === '中文'
  && canonicalLanguage('荷兰语') === '荷兰语' && canonicalLanguage('未知') === null)
check('★ 角色语种来源：角色档案 language 维 → 本集剧本语种 → 判不出',
  resolveCharacterLanguage({ permanentTraits: JSON.stringify([{ category: 'language', value: '韩语' }]) }).language === '韩语'
  && resolveCharacterLanguage({ permanentTraits: null, scriptText: '你好，世界' }).language === '中文'
  && resolveCharacterLanguage({ permanentTraits: null, scriptText: '' }).language === null)
check('★ 角色档案没有 language 维时取不到（不误报）',
  extractLanguageTrait(JSON.stringify([{ category: 'age', value: '青年' }])) === null
  && detectTextLanguage('') === null)
// ★ 提示出现但选择照常生效：提示是纯展示，不改选项集合、不加 disabled
const optionsBefore = buildCountryOptions(PROFILES).map(o => o.value)
crossLanguageHint({ characterLanguage: '中文', voiceLanguage: '韩语' })
const optionsAfter = buildCountryOptions(PROFILES).map(o => o.value)
check('★ 提示不影响任何选项/提交值（纯展示）',
  optionsBefore.join(',') === optionsAfter.join(',') && optionsAfter.every(v => !v.includes('角色')))
const charSelect = /<BaseSelect\s+:model-value="c\.voice_style[\s\S]*?\/>/.exec(PAGE)
check('★ 角色音色下拉没有 disabled（★ 只提示、不拦、选择照常生效）',
  !!charSelect && !/disabled/.test(charSelect[0]), charSelect ? charSelect[0] : '')
check('★ 提示渲染是 v-if 展示（不回退用户选择 · 页面源码）',
  PAGE.includes('v-if="charVoiceHints[c.id]"') && PAGE.includes('if (hint) out[c.id] = hint'))

console.log('\n[I AC9 / AC10 零扣费零写入 · backend 一行不动]')
function git(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }) }
  catch { return '' }
}
// ★ msg-20260729-026 起：frontend/app/utils/voice-language-filter.ts 后来又被别的单据改过
//   （026 加了音频模型选项构造）⇒ 「最后一次碰这个文件的提交」已不是 024 单的提交。
//   ⇒ 这里钉【024 单自己的交付 commit】= 加入本断言脚本的那次提交（--diff-filter=A 加进来那次）。
const touchedCommit = git('git log --diff-filter=A --format=%H -- scripts/assert/assert-voice-nationality-dialect-filter-ui-20260729-024.ts').trim()
if (!touchedCommit) {
  skipCase('★ 本单 commit 未落地（backend/ 零改动 / 零扣费写入）', '文件还没进 git 历史')
} else {
  const files = git(`git show --name-only --format= ${touchedCommit}`).split('\n').map(s => s.trim()).filter(Boolean)
  check('★ 本单 commit 一行 backend/ 都没动',
    files.length > 0 && !files.some(f => f.startsWith('backend/')), files)
  check('★ 本单 commit 没碰 021 / 023 的后端口径文件',
    !files.some(f => f.includes('voice-language-guard') || f.includes('tts-catalog')), files)
  const added = git(`git show --format= ${touchedCommit} -- frontend/`).split('\n')
    .filter(l => l.startsWith('+') && !l.startsWith('+++')).join('\n')
  check('★ 本单没有新增任何 TTS 生成 / 试听调用（零扣费）',
    !/genSample\(|batchGenSamples\(|\/tts\b|ttsAPI/.test(added))
  check('★ 本单没有新增生产库写入（只写全局默认模型这一项 · 走既有 PUT 接口）',
    !/episodeAPI\.update\(|characterAPI\.update\(/.test(added))
}

console.log(`\n结果: ${pass} 通过 / ${fail} 失败 / ${skip} 跳过`)
if (fail > 0) process.exit(1)
