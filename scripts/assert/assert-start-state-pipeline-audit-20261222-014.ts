// ★ [piweb] msg-20261222-014 全链路审计（防"又漏一跳"）
//   cd backend && npx tsx ../scripts/assert/assert-start-state-pipeline-audit-20261222-014.ts
//
// 教训：start_state 连续两轮落库全 NULL ——
//   第一次漏了 planner 的 insert；第二次漏了 H3 字段清单 + H3 itemSchema（zod strip）。
//   这条脚本把【每一跳】都钉住，任何一跳被改回去都会红：
//     ① DB 列定义 + ensureColumn（老库能升级）
//     ② step2 schema（general / H3 两套）都接收
//     ③ step3 revalidate 用的 itemSchema 不 strip（H3 是独立 z.object）
//     ④ 两份提示词都要求模型输出（字段清单/JSON 清单）
//     ⑤ planner 落库 + agent save/update 三条写入路径都映射
//     ⑥ API 返回全列（前端才读得到）
//     ⑦ 前端首帧取 start_state（不是 image_prompt / plot_state）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ShotDetailsItemSchema, Step2Schema } from '../../backend/src/prompt-templates/schemas.ts'
import { H3ShotDetailsItemSchema, H3_STEP2_SYSTEM_PROMPT, minimaxH3Template } from '../../backend/src/prompt-templates/minimax-h3.ts'
import { generalTemplate } from '../../backend/src/prompt-templates/general.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[① DB 列 + 老库升级]')
check('schema.ts 有 startState 列', /startState: text\('start_state'\)/.test(read('backend/src/db/schema.ts')))
check('db/index.ts 有 ensureColumn（老库能加列）', /ensureColumn\('storyboards', 'start_state'/.test(read('backend/src/db/index.ts')))

console.log('\n[② step2 schema 两套都接收（用 shape + partial 解析双查，避免必填字段干扰）]')
{
  const gShape = (ShotDetailsItemSchema as any).shape
  check('general ShotDetailsItemSchema.shape 有 start_state', !!gShape?.start_state)
  const g = (ShotDetailsItemSchema as any).partial().parse({ shot_number: 1, start_state: '刀身相抵' })
  check('general partial 解析后 start_state 还在（没被 strip）', g.start_state === '刀身相抵', g)
  const hShape = (H3ShotDetailsItemSchema as any).shape
  check('★ H3ShotDetailsItemSchema.shape 有 start_state', !!hShape?.start_state)
  const h = (H3ShotDetailsItemSchema as any).partial().parse({ shot_number: 1, start_state: '刀身相抵' })
  check('★ H3 partial 解析后 start_state 还在（zod 不 strip）', h.start_state === '刀身相抵', h)
}

console.log('\n[③ step3 revalidate 的 itemSchema 不 strip]')
{
  for (const [name, tpl] of [['general', generalTemplate], ['minimax-h3', minimaxH3Template]] as const) {
    const itemSchema = (tpl.step2 as any).itemSchema
    const hasShape = !!itemSchema?.shape?.start_state
    check(`★ ${name} 的 itemSchema.shape 有 start_state`, hasShape)
    const parsed: any = (itemSchema as any).partial().parse({ shot_number: 7, start_state: 'X' })
    check(`★ ${name} 的 itemSchema partial 解析保留 start_state`, parsed.start_state === 'X', parsed)
  }
}

console.log('\n[④ 两份提示词都要求输出]')
{
  check('★ H3 字段清单里有 start_state 行', /^\s{2}start_state\s+\(string,/m.test(H3_STEP2_SYSTEM_PROMPT))
  const GEN_PROMPT = (generalTemplate.step2 as any).systemPrompt as string
  check('★ general 输出 JSON 清单含 start_state', /description, result, start_state, atmosphere/.test(GEN_PROMPT))
  check('general 有「三时点」规则块', /三时点字段 · start_state/.test(GEN_PROMPT))
  check('H3 有「三时点」规则块', /三时点字段 · start_state/.test(H3_STEP2_SYSTEM_PROMPT))
  // ★ msg-20261222-017: start_state 统一中文（与 description 同语言, 便于人工核对）
  check('★ general 要求 start_state 用中文写', /start_state【必须用中文写】/.test(GEN_PROMPT))
  check('★ H3 要求 start_state 用中文写', /start_state【必须用中文写】/.test(H3_STEP2_SYSTEM_PROMPT))
  check('H3 字段清单行标注中文', /start_state\s+\(string, 不可省\).*用中文写/.test(H3_STEP2_SYSTEM_PROMPT))
  check('限制 ≤60 字且只写画面', /≤60 字/.test(GEN_PROMPT) && /只写【画面可见的姿态/.test(GEN_PROMPT))
}

console.log('\n[⑤ 三条写入路径都映射 start_state]')
{
  const PLANNER = read('backend/src/services/storyboard-planner-service.ts')
  check('★ planner insert（step3 落库）', /startState: \(det as any\)\.start_state\?\.trim\(\) \|\| null/.test(PLANNER))
  const TOOLS = read('backend/src/agents/tools/storyboard-tools.ts')
  check('★ agent save_storyboards 落库', /startState: \(sp as any\)\.start_state \|\| null/.test(TOOLS))
  check('★ agent save 的 inputSchema 声明 start_state', /description: z\.string\(\)\.optional\(\),\s*\n\s*result: z\.string\(\)\.optional\(\),\s*\n\s*\/\/ ★ \[piweb\] msg-20261222-014[\s\S]{0,160}start_state: z\.string\(\)\.nullish\(\)/.test(TOOLS))
  check('★ agent update 的 inputSchema 声明 start_state', /update_storyboard[\s\S]{0,400}start_state: z\.string\(\)\.nullish\(\)/.test(TOOLS))
  check('agent update 落库映射 + 缓存标脏', /if \('start_state' in fields\) updates\.startState = fields\.start_state/.test(TOOLS) && /image-prompt-marked-stale/.test(TOOLS))
}

console.log('\n[⑥ API 返回全列（前端才读得到）]')
{
  const ROUTE = read('backend/src/routes/episodes.ts')
  check('★ storyboards 列表是 select().from(storyboards)（全列，含 startState）', /app\.get\('\/:episode_id\/storyboards'[\s\S]{0,400}db\.select\(\)\.from\(schema\.storyboards\)/.test(ROUTE))
}

console.log('\n[⑦ 前端首帧取 start_state]')
{
  const FE = read('frontend/app/composables/useImageGeneration.ts')
  check('★ 首帧分支优先 start_state', /const startState = \(sb\.start_state \|\| sb\.startState \|\| ''\)\.trim\(\)/.test(FE))
  check('★ 首帧 = startState → 回退 description（不取 image_prompt）', /frameType === 'first_frame'\s*\n?\s*\? \(startState \|\| sb\.description \|\| fullImagePrompt\)/.test(FE))
  const PLANNER_TYPES = read('frontend/app/composables/useStoryboardPlanner.ts')
  check('前端 ShotDetailsItem 类型含 start_state', /start_state\?: string/.test(PLANNER_TYPES))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
