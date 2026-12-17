// ★ msg-20261217-009 (piweb 修改) 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-h3-step2-source-shot-20261217-009.ts
//   ★ 纯 zod 解析 + 源码静态核对：不连 DB / 不发请求 / 不扣费
//
// 覆盖:
//   A H3 step2 schema 必须【保留 source_shot】(含 null):
//     旧实现只在提示词里要求、schema 漏声明 ⇒ zod strip ⇒ 下游拿到 null
//   B 防复发: 提示词里要求输出的字段, schema 必须全部声明（同类漏洞一次拦住）
//   C 下游接线: 构图约束写回 / 删镜保护 都读 source_shot
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { H3ShotDetailsItemSchema, H3_STEP2_SYSTEM_PROMPT } from '../../backend/src/prompt-templates/minimax-h3.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(n: string) { console.log(`\n[${n}]`) }

const SAMPLE = {
  shot_number: 26,
  source_shot: 19,
  scene_id: 104,
  character_ids: [103],
  duration: 5,
  intent_function: '铺垫',
  description: '旧屋油灯下',
  shot_type: '中景',
  angle: '平视',
  movement: '固定',
  dialogue: '',
  result: '灯灭',
  image_prompt_permanent: null,
  image_prompt_plot_state: '油灯',
  subject_definitions: 'the woman',
  detailed_description: 'She sits by the lamp.',
  overall_soundscape: 'lamp hum',
  non_diegetic_music: 'N/A',
  detailed_description_zh: '她坐在灯旁',
  overall_soundscape_zh: '油灯嗡鸣',
  non_diegetic_music_zh: '无',
}

group('A H3 schema 保留 source_shot')
{
  const parsed: any = H3ShotDetailsItemSchema.parse(SAMPLE)
  check('★ source_shot=19 解析后仍是 19（不再被 zod strip）', parsed.source_shot === 19, parsed.source_shot)
  check('其它字段没被影响（shot_number 仍是 26）', parsed.shot_number === 26)
}
{
  const parsed: any = H3ShotDetailsItemSchema.parse({ ...SAMPLE, source_shot: null })
  check('source_shot=null 合法（剧本无「第N镜」标记时的口径）', parsed.source_shot === null)
}
{
  const parsed: any = H3ShotDetailsItemSchema.parse({ ...SAMPLE, source_shot: undefined })
  check('source_shot 缺失也不报错（向后兼容老输出）', parsed.source_shot === undefined)
}
{
  const bad = H3ShotDetailsItemSchema.safeParse({ ...SAMPLE, source_shot: 0 })
  check('source_shot=0 被拒（镜号必须正数）', bad.success === false)
}

group('B 防复发：提示词要求的字段，schema 必须全声明')
{
  const promptFields = Array.from(H3_STEP2_SYSTEM_PROMPT.matchAll(/^ {2}([a-z_]+)\s+\(/gm)).map(m => m[1])
  const schemaKeys = Object.keys(H3ShotDetailsItemSchema.shape)
  const missing = promptFields.filter(f => !schemaKeys.includes(f))
  check('提示词字段能被解析出来（>= 20 个）', promptFields.length >= 20, promptFields.length)
  check('★ 提示词要求但 schema 缺的字段 = 空（否则会被静默 strip）', missing.length === 0, missing)
}

group('C 下游接线（source_shot 是两条链路的输入）')
const PLANNER = read('backend/src/services/storyboard-planner-service.ts')
check('构图约束写回映射读 source_shot', /source_shot: d\?\.source_shot \?\? null/.test(PLANNER))
check('删镜保护按 source_shot 判定来源', read('backend/src/utils/single-shot-regen.ts').includes('sourceShot'))
check('H3 schema 里 source_shot 用 nullish（允许 null）', /source_shot: z\.number\(\)\.int\(\)\.positive\(\)\.nullish\(\)/.test(read('backend/src/prompt-templates/minimax-h3.ts')))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
