// ★ qa-20260730-002 离线断言（缺陷快车道：音色页【重新分配】跟随界面语种筛选 + 顶部工具条排版）
//   cd backend && npx tsx ../scripts/assert/assert-voice-assign-follow-language-filter-and-toolbar-ui-20260730-002.ts
//   ★ 纯静态 + 纯函数：不连 DB / 不发请求 / 不扣费
//
// 本单验收:
//   AC1 筛选跟随：界面【语种】= 具体值时，自动分配的音色必须落在该筛选结果集合内；【全部语种】零漂移
//   AC2 空集合保护：筛选后集合为空 ⇒ 不写库、不清已有分配 + 可读提示
//   AC3 语种闸门分层：021 闸门默认行为不变；仅当本次带【用户显式筛选语种】时对该语种音色放行并留痕
//   AC4 筛选口径一致：一级【语种】/二级【方言】在自动分配与手动下拉两侧可见集合一致
//   AC5 UI 排版：工具条整组换行、按钮等高、间距一致、计数徽标与按钮对齐
//   AC6 显示一致：角色【选择音色】下拉在已分配音色被筛掉时仍显示为已选项
//   AC7 既有 021=28/28、022=38/0、024=55/0、026=42/0、qa-001=18/0 不回退（本次未改它们的判据内容）；本脚本零扣费
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  matchesVoiceFilter, normalizeVoiceFilter, isExplicitVoiceFilter, voiceFilterLanguages,
} from '../../backend/src/services/voice-filter.ts'
import { decideVoiceLanguageGuard } from '../../backend/src/utils/voice-language-guard.ts'
import {
  filterVoiceProfiles, countryLabelOf, isDialectFilterVisible,
} from '../../frontend/app/utils/voice-language-filter.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const PAGE = SRC('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const AGENT_ROUTE = SRC('backend/src/routes/agent.ts')
const AGENTS_INDEX = SRC('backend/src/agents/index.ts')
const VOICE_TOOLS = SRC('backend/src/agents/tools/voice-tools.ts')
const GUARD = SRC('backend/src/utils/voice-language-guard.ts')
const USE_AGENT = SRC('frontend/app/composables/useAgent.ts')
const USE_EP_AGENTS = SRC('frontend/app/composables/useEpisodeAgents.ts')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

// 一组覆盖各语种/方言的样本（★ 前后端两侧判定必须一致）
const SAMPLES = [
  { id: 'v1', language: '中文', dialect: '' },
  { id: 'v2', language: '粤语', dialect: '粤语' },
  { id: 'v3', language: '韩语', dialect: '' },
  { id: 'v4', language: '英语', dialect: '' },
  { id: 'v5', language: '葡萄牙语', dialect: '' },
  { id: 'v6', language: '普通话', dialect: '' },
]

console.log('\n=== AC1 · 自动分配跟随界面【语种】筛选 ===')
check('AC1 重新分配按钮走 doVoiceAssign', PAGE.includes('@click="doVoiceAssign"'))
check('AC1 doVoiceAssign 把界面筛选传给 doVoice', /doVoice\(\{\s*country,\s*dialect\s*\}\)/.test(PAGE))
check('AC1 doVoice 把 voiceFilter 透传给 agent 请求', USE_EP_AGENTS.includes('{ voiceFilter }'))
check('AC1 agent 请求体带 voice_filter', USE_AGENT.includes('body.voice_filter'))
check('AC1 后端路由解析 voice_filter → agentOpts', AGENT_ROUTE.includes('agentOpts.voiceFilter = voiceFilter'))
check('AC1 agent 选项透传给 createVoiceTools', AGENTS_INDEX.includes('options?.voiceFilter)'))
check('AC1 提示词里的音色清单也按筛选收窄', AGENTS_INDEX.includes('buildVoiceAssignerInstructions(instructions, episodeId, options?.voiceFilter)'))
check('AC1 assign_voice 白名单作用在筛选后的库（agent 越权不了）',
  VOICE_TOOLS.includes('filterVoiceLibrary(provider)') && VOICE_TOOLS.includes('assertVoiceInLibrary(voice_id, library)'))
check('AC1 纯函数：韩语筛选只留韩语音色',
  SAMPLES.filter(s => matchesVoiceFilter(s, { country: '韩语' })).every(s => s.language === '韩语')
  && matchesVoiceFilter({ language: '韩语', dialect: '' }, { country: '韩语' }) === true)
check('AC1 纯函数：中国筛选留 中文/粤语/普通话/汉语',
  SAMPLES.filter(s => matchesVoiceFilter(s, { country: '中国' })).length === 3
  && matchesVoiceFilter({ language: '汉语', dialect: '' }, { country: '中国' }) === true)
check('AC1 纯函数：不筛选 ⇒ 全放行（全部语种零漂移）',
  SAMPLES.every(s => matchesVoiceFilter(s, { country: '' })) && !isExplicitVoiceFilter({ country: '' }))

console.log('\n=== AC2 · 空集合保护（不写库 + 可读提示）===')
check('AC2 前端有空集合守卫', PAGE.includes('if (country && !filteredVoiceProfiles.value.length)'))
check('AC2 前端提示文案点明是筛选导致为空', PAGE.includes('下没有可用音色'))
check('AC2 守卫在调用 doVoice 之前（先 return，不触发分配）',
  PAGE.indexOf('if (country && !filteredVoiceProfiles.value.length)') > 0
  && PAGE.indexOf('if (country && !filteredVoiceProfiles.value.length)') < PAGE.indexOf('doVoice({ country, dialect })'))
check('AC2 后端显式筛选候选为空 ⇒ 直接报错不跑 agent',
  AGENT_ROUTE.includes('voice-assign-empty-filter') && AGENT_ROUTE.includes('下没有可用音色'))

console.log('\n=== AC3 · 语种闸门分层（默认不变 / 显式筛选放行）===')
const guardDefault = decideVoiceLanguageGuard({ characterLanguage: '中文', voiceLanguage: '葡萄牙语' })
check('AC3 默认仍跨语种硬拦（不传筛选参数 ⇒ ok=false）', guardDefault.ok === false)
check('AC3 默认拒绝语义原文未改', GUARD.includes('agent 自动分配不允许跨语种配音色'))
const guardFiltered = decideVoiceLanguageGuard({
  characterLanguage: '中文', voiceLanguage: '韩语', explicitFilterLanguages: ['韩语'],
})
check('AC3 显式筛选该语种 ⇒ 放行', guardFiltered.ok === true)
check('AC3 显式筛选放行仍留痕（warn=true + 文案点明是用户筛选）',
  guardFiltered.warn === true && String(guardFiltered.reason).includes('用户显式筛选'))
check('AC3 显式筛选只放行该语种（别的语种仍拒）',
  decideVoiceLanguageGuard({ characterLanguage: '中文', voiceLanguage: '葡萄牙语', explicitFilterLanguages: ['韩语'] }).ok === false)

console.log('\n=== AC4 · 筛选口径一致（自动分配 vs 手动下拉）===')
for (const country of ['中国', '韩语', '英语', '']) {
  for (const dialect of ['', '粤语']) {
    const front = filterVoiceProfiles(SAMPLES as any, { country, dialect }).map(s => s.id).sort()
    const back = SAMPLES.filter(s => matchesVoiceFilter(s, { country, dialect })).map(s => s.id).sort()
    check(`AC4 两侧可见集合一致（country=${country || '全部'} / dialect=${dialect || '无'}）`,
      front.join(',') === back.join(','), { front, back })
  }
}
check('AC4 方言只在【语种=中国】时可选（024 口径不回退）',
  isDialectFilterVisible('中国') === true && isDialectFilterVisible('韩语') === false)

console.log('\n=== AC5 · 顶部工具条排版 ===')
check('AC5 .step-toolbar 整组换行', /\.step-toolbar\s*\{[^}]*flex-wrap:\s*wrap/.test(PAGE))
check('AC5 .toolbar-right 不拆组', /\.toolbar-right\s*\{[^}]*flex-wrap:\s*nowrap/.test(PAGE))
check('AC5 .toolbar-left 不拆组', /\.toolbar-left\s*\{[^}]*flex-wrap:\s*nowrap/.test(PAGE))
check('AC5 按钮等高（28px）', /\.voice-toolbar-actions \.btn\s*\{[^}]*height:\s*28px/.test(PAGE))
check('AC5 计数徽标与按钮同高对齐', /\.toolbar-counts \.char-count\s*\{[^}]*height:\s*28px/.test(PAGE))
check('AC5 DOM：计数徽标成组', PAGE.includes('class="toolbar-counts"'))
check('AC5 DOM：按钮成组', PAGE.includes('class="voice-toolbar-actions"'))

console.log('\n=== AC6 · 已分配音色被筛掉时仍显示为已选项 ===')
check('AC6 下拉可见集合并入已分配音色',
  PAGE.includes('visible.add(String(vid))') && PAGE.includes('c?.voice_style || c?.voiceStyle'))

console.log('\n=== AC7 · 零扣费 + 规范化口径 ===')
const selfSrc = readFileSync(fileURLToPath(import.meta.url), 'utf8')
check('AC7 断言脚本自身不发 TTS 生成/试听请求',
  !new RegExp(['generateTTS', '\\('].join('')).test(selfSrc)
  && !new RegExp(['voiceSample', '\\('].join('')).test(selfSrc)
  && !new RegExp(['characterAPI', '\\.'].join('')).test(selfSrc))
check('AC7 筛选规范化：空 country ⇒ 无筛选', normalizeVoiceFilter({ country: '  ' }).languages.length === 0)
check('AC7 筛选语种集合：韩语 ⇒ [韩语]', voiceFilterLanguages('韩语').join(',') === '韩语')
check('AC7 countryLabelOf 与后端映射一致（中国 ⇔ 中文/粤语/普通话/汉语）',
  ['中文', '粤语', '普通话', '汉语'].every(l => countryLabelOf(l) === '中国')
  && matchesVoiceFilter({ language: '普通话' }, { country: '中国' }) === true)

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
