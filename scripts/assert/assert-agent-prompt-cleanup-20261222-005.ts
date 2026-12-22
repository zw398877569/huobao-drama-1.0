// ★ [piweb] msg-20261222-005 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-agent-prompt-cleanup-20261222-005.ts
//
// 依据：《最终口径-三份文档合并(piweb)-20261222.md》+《待办清单-待确认-20261222.md》
//   ① C1 extractor 外貌口径统一（6 维结构化，不再 300-500 字散文）
//   ② C4 音色：唯一流程 = 先 preview 再 assign（第五节与第九节不再互斥）；SKILL 只留补充
//   ③ C3 h3 SKILL：删越权声明/死指令；时间戳统一 <n>0-3s</n>
//   ④ C2 时长口径统一（4~15s，删 60s）；R4 前置：主提示词含 18 个镜头字段名
//   ⑤ P4 清理：章号唯一、无「段六」二义、无 Sprint/msg 编号、死资产已搬走
// 黑名单 = 不该再出现；白名单 = 必须仍在
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DEFAULT_PROMPTS } from '../../backend/src/agents/index.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const SK = {
  extractor: read('skills/extractor/SKILL.md'),
  sb: read('skills/storyboard_breaker/SKILL.md'),
  h3: read('skills/storyboard_breaker/h3-official-prompt/SKILL.md'),
  voice: read('skills/voice_assigner/SKILL.md'),
  grid: read('skills/grid_prompt_generator/SKILL.md'),
}
const P = (k: keyof typeof DEFAULT_PROMPTS) => (DEFAULT_PROMPTS as any)[k].instructions as string

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function blacklist(label: string, text: string, words: string[]) {
  const hit = words.filter(w => text.includes(w))
  check(`黑名单 ${label}`, hit.length === 0, hit)
}

console.log('[C1 extractor 外貌口径]')
blacklist('extractor SKILL 无散文口径', SK.extractor, ['300-500'])
check('★ SKILL 明确 6 维结构化 + ≤50 字', /6 维枚举/.test(SK.extractor) && /50 字/.test(SK.extractor))
check('主提示词仍是 6 维 + permanent_outfit', /permanent_traits/.test(P('extractor')) && /permanent_outfit/.test(P('extractor')))

console.log('\n[C4 音色：唯一流程 + SKILL 只留补充]')
check('★ 第五节流程里有「先 preview」', /打分后【先 preview】/.test(P('voice_assigner')))
check('★ 第五节要求不能跳过 preview', /不允许跳过 preview 直接分配/.test(P('voice_assigner')))
check('第九节保留硬禁止（不 preview 直接 assign）', /禁止: 在不调 preview_voice_tts 的情况下直接 assign_voice/.test(P('voice_assigner')))
check('★ 第八节重复块已去重（触发行只 1 次）', (P('voice_assigner').match(/触发:user message 含"重新分配 X 的音色"/g) || []).length === 1)
check('★ 第四节编号已补（四、当前可用音色清单）', /四、当前可用音色清单/.test(P('voice_assigner')))
check('哨兵块 {{VOICE_GUIDE}} 仍在（运行时替换，禁删）', P('voice_assigner').includes('{{VOICE_GUIDE}}'))
check('正文旧称「文末【当前可用音色清单】」已改', !P('voice_assigner').includes('文末【当前可用音色清单】'))
check('★ SKILL 不再复写 5 步流程', !/assign_voice 分配合适的音色/.test(SK.voice) && SK.voice.length < 900)
check('SKILL 保留跨集沿用 + 撞音判据', /跨集沿用/.test(SK.voice) && /撞音/.test(SK.voice))

console.log('\n[C3 h3 SKILL：越权声明 / 死指令 / 时间戳]')
blacklist('h3 SKILL', SK.h3, ['fl2va.md', 'ref2va.md', '本 skill >', '优先遵守本 skill', '[Shot 1]', '0.00', 'compatibility:'])
check('★ 时间戳统一 `<n>0-3s</n>`', SK.h3.includes('<n>0-3s</n>'))
check('★ 冲突口径改成「以主提示词为准」', /以主提示词为准/.test(SK.h3))

console.log('\n[C2 时长口径 + R4 前置]')
blacklist('sb SKILL 时长旧口径', SK.sb, ['60s', '10-15 秒'])
check('★ 统一为 4~15s / 推荐 5-10s', /4~15/.test(SK.sb) && /推荐 5-10 秒/.test(SK.sb))
check('★ 主提示词已含 18 个镜头字段名（删 SKILL 清单的前提）', (() => {
  const t = P('storyboard_breaker')
  const fields = ['title','shot_type','angle','movement','location','time','action','dialogue','description','result','atmosphere','duration','image_prompt','video_prompt','bgm_prompt','sound_effect','scene_id','character_ids']
  const miss = fields.filter(f => !t.includes(f))
  return miss.length === 0 && /18 项/.test(t)
})())
check('★ SKILL 的 17/18 要素清单已删（避免双份）', !/## 镜头要素/.test(SK.sb))
check('storyboard_planner 影子副本的 60s 已改', !P('storyboard_planner').includes('60s'))

console.log('\n[P4 清理：章号 / 引用 / 历史编号 / 死资产]')
check('★ extractor 章号唯一且连续（一~十一）', (() => {
  const t = P('extractor')
  const heads = [...t.matchAll(/^([一二三四五六七八九十]+)、/gm)].map(m => m[1])
  return heads.join(',') === '一,二,三,四,五,六,七,八,九,十,十一'
})())
check('★ 「段六」二义引用已消除', !P('extractor').includes('段六'))
check('★ 原则顺序回到 1→2→3→4（同一 section 内）', (() => {
  const seg = P('extractor').slice(0, P('extractor').indexOf('二、角色 6 维'))
  return [...seg.matchAll(/原则 (\d)【/g)].map(m => m[1]).join(',') === '1,2,3,4'
})())
check('extractor 无 Sprint / msg 编号', !/Sprint \d|msg-20/.test(P('extractor')))
check('sb / voice / grid / planner 无 Sprint / msg 编号',
  ['storyboard_breaker','voice_assigner','grid_prompt_generator','storyboard_planner'].every(k => !/Sprint \d|msg-20/.test(P(k as any))))
check('★ 死资产已搬出 skills（fl2va/ref2va/reference）',
  !existsSync(resolve(ROOT, 'skills/storyboard_breaker/h3-official-prompt/fl2va.md'))
  && !existsSync(resolve(ROOT, 'skills/storyboard_breaker/h3-official-prompt/ref2va.md'))
  && !existsSync(resolve(ROOT, 'skills/grid_prompt_generator/reference'))
  && existsSync(resolve(ROOT, 'docs/prompt-references/README.md')))
check('grid SKILL 无 reference/ 死指针', !SK.grid.includes('reference/'))

console.log('\n[其他必须仍在的东西]')
check('sb 主提示词 H3 三段式仍在', /Integrated multimodal description/.test(P('storyboard_breaker')))
check('voice 硬约束「禁止同剧音色完全相同」仍在', /禁止同一剧集多个角色用完全相同的音色/.test(P('voice_assigner')))
check('grid 主提示词仍要求 exactly / no merged panels', /exactly/.test(P('grid_prompt_generator')) && /no merged panels/.test(P('grid_prompt_generator')))
check('script_rewriter 未被本次改动影响（含信息点守恒三条）', /信息点守恒/.test(P('script_rewriter')))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
