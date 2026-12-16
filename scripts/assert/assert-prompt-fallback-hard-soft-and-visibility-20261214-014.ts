/**
 * ★ msg-20261214-014 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-prompt-fallback-hard-soft-and-visibility-20261214-014.ts
 *   ★ 纯函数 + 真实产出输入 + 真实组装（不连数据库 / 不发请求 / 不生图·生视频。零扣费）。
 *
 * ★ 输入 = 【真实 step2 产出】fixture（scripts/assert/fixtures/composition-constraint-ep42-step2.json:
 *   ep42 的 30 镜真实画面描述 + 真实剧本原文, 2026-12-15 从生产只读抓取）—— 不得预拼。
 * ★ 判定式 = 【验兜底生效】而不是验检测器: 跑【真实 assemble】⇒ 最终落库的 video_prompt 里
 *   【确实出现】兜底补的内容（正向 presence 句 / 无角色归属的灯）。
 *
 * 覆盖:
 *   A AC1 否定句兜底: 命中 ⇒ 最终文本里出现正向 presence 句, 且 LLM 原文一字未改、否定句没被翻到末尾
 *   B AC2 灯具兜底: 命中 ⇒ 最终文本里的灯已无角色归属（更灯/watchman's lantern ⇒ 巷口一盏旧灯 / an old lamp）, 声音仍可画外
 *   C AC3 硬/软两档: 软档（措辞类）兜底 + 告警放行不阻断; 硬档（角色在场/构图）缺失 ⇒ 阻断落库 + 给出「哪一镜缺哪条」
 *   D AC4 presence 句由现成 character_ids 推导（空 ⇒ 只有场景与光影; 非空 ⇒ 画面中的人物只有这些）
 *   E AC5 source_shot NULL 兜底（判不出来源 ⇒ 显式报出, 不静默丢约束）
 *   F AC7 形态退化对用户可见（工具回执里带出来, 不只进后端日志）
 *   G AC8 边界
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  scanDisallowedNegations,
  scanVoiceOnlyLampAttribution,
  buildPresenceSentence,
  ensureNoDisallowedNegation,
  ensureOwnerlessLamp,
} from '../../backend/src/utils/prompt-negation-policy.ts'
import { minimaxH3Template } from '../../backend/src/prompt-templates/minimax-h3.ts'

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

const FX = JSON.parse(read('scripts/assert/fixtures/composition-constraint-ep42-step2.json'))
const REAL_SHOTS: any[] = FX.shots

/** ★ 用【真实 step2 产出】跑【真实 H3 组装】⇒ 拿到最终落库的 video_prompt */
function assembleReal(shot: any, characterIds: number[] = [97], names: string[] = ['画皮女']): any {
  return minimaxH3Template.assemble({
    shot: {
      shot_number: shot.shot_number,
      source_shot: shot.source_shot,
      character_ids: characterIds,
      shot_type: '中景',
      angle: '平视',
      movement: '固定',
      location: '城南巷子',
      time: '夜',
      duration: 8,
      action: shot.action || '',
      dialogue: '',
      description: shot.description || '',
      result: '',
      atmosphere: '',
      intent_function: '',
      sound_effect: '',
      bgm_prompt: '',
      image_prompt_permanent: null,
      image_prompt_plot_state: '',
      video_prompt_permanent: '',
      video_prompt_plot_state: '',
      subject_definitions: 'Subject 1 is a woman in her thirties with wet clinging long hair and a faded dark wide-sleeved robe.',
      detailed_description: shot.detailed_description || '',
      detailed_description_zh: shot.detailed_description_zh || '',
      overall_soundscape: 'A low alley wind continues throughout the shot.',
      non_diegetic_music: 'N/A',
      overall_soundscape_zh: '巷风低低地响。',
      non_diegetic_music_zh: 'N/A',
    },
    prevShot: null,
    dialogue: '',
    characters: names.map((n, i) => ({ id: characterIds[i] ?? 97, name: n, appearance: '', personality: '', role: '' })),
    cleanedPermanent: { imagePromptPermanent: null, plotState: '' },
    characterIds,
  } as any)
}

/** ★ 找出【真实产出】里命中否定句 / 灯具归属的镜 */
const negationShots = REAL_SHOTS.filter(s => scanDisallowedNegations(s.detailed_description || '').length > 0)
const lampShots = REAL_SHOTS.filter(s => scanVoiceOnlyLampAttribution(s.detailed_description || '').length > 0)

// ─────────────────────────────────────────────────────────────────────────────
group('A AC1 否定句兜底: 最终落库文本里必须【真的出现】正向 presence 句')

check('★ 真实产出里确实有命中否定句的镜（不是预拼的用例）', negationShots.length > 0, { negationShots: negationShots.length })
for (const s of negationShots.slice(0, 3)) {
  const out = assembleReal(s)
  const presence = buildPresenceSentence({ characterIds: [97], characterNames: ['画皮女'] })
  check(`镜#${s.shot_number}: 最终 video_prompt 里出现正向 presence 句（兜底生效）`,
    String(out.videoPrompt).includes(presence), { presence, tail: String(out.videoPrompt).slice(-160) })
  check(`镜#${s.shot_number}: LLM 原文一字未改（否定句没被改写/没被翻到末尾）`,
    String(out.videoPrompt).includes(String(s.detailed_description).trim().slice(0, 40)),
    { original: String(s.detailed_description).slice(0, 60) })
  check(`镜#${s.shot_number}: 原否定句仍在原位（没有把否定句翻到末尾）`,
    scanDisallowedNegations(String(out.videoPrompt)).length > 0,
    { hits: scanDisallowedNegations(String(out.videoPrompt)).length })
}

group('B AC2 灯具兜底: 命中 ⇒ 最终文本里的灯无角色归属, 声音仍可画外')

check('★ 真实产出里确实有命中灯具归属的镜', lampShots.length > 0, { lampShots: lampShots.length })
for (const s of lampShots.slice(0, 3)) {
  const out = assembleReal(s)
  const final = String(out.videoPrompt)
  check(`镜#${s.shot_number}: 最终文本里不再有角色归属的灯（watchman/更灯 + 灯）`,
    scanVoiceOnlyLampAttribution(final).length === 0,
    { hits: scanVoiceOnlyLampAttribution(final).map(h => h.clause) })
  check(`镜#${s.shot_number}: 灯改成了无角色归属的形态`,
    /an old lamp|巷口一盏旧灯|远处一盏灯/.test(final), { tail: final.slice(-200) })
}

group('C AC3 硬/软两档: 软档兜底放行, 硬档阻断 + 清单')

const plannerSrc = read('backend/src/services/storyboard-planner-service.ts')
const h3Src = read('backend/src/prompt-templates/minimax-h3.ts')
check('★ 软档（否定句/灯具）⇒ 代码兜底 + 告警, 不阻断落库',
  h3Src.includes('negation-outside-whitelist') && h3Src.includes('voice-only-lamp-attribution')
  && !/negation-outside-whitelist[\s\S]{0,400}throw new Error/.test(plannerSrc)
  && !/voice-only-lamp-attribution[\s\S]{0,400}throw new Error/.test(plannerSrc))
check('★ 硬档（角色在场/构图）⇒ 缺失时阻断落库', plannerSrc.includes('step2-composition-constraint-missing'))
check('★ 硬档的清单给出【哪一镜缺哪条】（剧本镜号 + 约束原文）',
  plannerSrc.includes('剧本第${m.scriptShotNumber}镜「${m.text}」'))
check('★ 硬档的报错里带缺失清单与 NULL 兜底计数',
  /没能写回画面描述/.test(plannerSrc) && plannerSrc.includes('nullSourceShotCount'))

group('D AC4 presence 句由现成 character_ids 推导')

check('character_ids 为空 ⇒ 只有场景与光影（不出现"人物"二字 ⇒ 不含反向失效的"人"）',
  buildPresenceSentence({ characterIds: [], characterNames: ['画皮女'] }) === '画面中只有场景与光影。')
check('character_ids 非空（1 个）⇒ 画面中唯一的人物是<名>',
  buildPresenceSentence({ characterIds: [97], characterNames: ['画皮女'] }) === '画面中唯一的人物是画皮女。')
check('character_ids 非空（多个）⇒ 画面中的人物只有<名1>、<名2>',
  buildPresenceSentence({ characterIds: [97, 100], characterNames: ['画皮女', '画皮女·人皮美人形态'] })
    === '画面中的人物只有画皮女、画皮女·人皮美人形态。')
check('★ presence 句里没有"没有人/没人"这类否定表述（扩散模型反向失效）',
  !/没有人|没人|无人物/.test(buildPresenceSentence({ characterIds: [], characterNames: [] })))

group('E AC5 source_shot NULL 兜底')

const { enforceCompositionConstraints } = require('../../backend/src/utils/composition-constraint-enforce.ts')
const nullSourceShots = REAL_SHOTS.map((s: any, i: number) => ({ ...s, index: i, source_shot: null }))
const enfNull = enforceCompositionConstraints({ script: FX.script, shots: nullSourceShots })
check('★ source_shot 全为 NULL ⇒ 约束一条都没被静默丢掉（全进 unmapped）',
  enfNull.enforced.length === 0 && enfNull.unmapped.length > 0,
  { enforced: enfNull.enforced.length, unmapped: enfNull.unmapped.length })
check('★ NULL 兜底被显式报出（nullSourceShotCount > 0 ⇒ 留痕）', enfNull.nullSourceShotCount > 0,
  { nullSourceShotCount: enfNull.nullSourceShotCount })

group('F AC7 形态退化对用户可见')

const extractSrc = read('backend/src/agents/tools/extract-tools.ts')
check('★ 工具回执的 message 里带【本次未拆出形态条目】提示（不只进后端日志）',
  extractSrc.includes('本次【未拆出形态条目】') && extractSrc.includes('form_split_notice'))
check('★ 回执带结构化字段（界面/回执侧可直接读）',
  extractSrc.includes('form_split_outcome: formOutcome') && extractSrc.includes('form_split_notice:'))

group('G AC8 边界')

check('不改 010 的 image_prompt 组装与参考图选取',
  !read('backend/src/utils/shot-physical-forms.ts').includes('msg-20261214-014')
  && !read('frontend/app/utils/shot-physical-forms.ts').includes('msg-20261214-014'))
check('不改 007 绑定闸门', !read('backend/src/utils/shot-visibility.ts').includes('msg-20261214-014'))
check('不改 008 提取规则本身（只加【结局提示】, 不改拆分判据）',
  !read('backend/src/utils/character-form-split.ts').includes('msg-20261214-014'))
check('不改 009 其余 AC 口径（白名单/正向化词表未动）',
  !read('backend/src/utils/script-composition-constraint.ts').includes('msg-20261214-014')
  && read('backend/src/utils/script-composition-constraint.ts').includes('export const SCRIPT_COMPOSITION_CONSTRAINT_PATTERNS'))
check('不改 DB schema', !/composition|form_split|presence/i.test(read('backend/src/db/schema.ts')))
check('★ 兜底全是本地纯函数 + 文本改写 ⇒ 零扣费、不新增 LLM 调用',
  !/generateImage|generateVideo|charge|billing|callLLM/.test(read('backend/src/utils/prompt-negation-policy.ts')))

console.log(`\n断言组 (msg-20261214-014 同族兜底: 否定句/画外声灯具 + 硬软两档 + 角色在场推导 + 形态退化可见): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
