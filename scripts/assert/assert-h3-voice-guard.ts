// ★ msg-20261203-004 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-h3-voice-guard.ts
//   ★ 全部是纯函数 + 真实产物 fixture 断言, 不连数据库/不发请求/不烧额度
/**
 * ★ msg-20261203-004 离线断言组: H3 视频提示词的声音侧三件
 *   T1 (A) 画面描述里不许复述台词内容 (英文叙述从句 + 中文复述)            → AC1 + AC4
 *   T2 (B) 有台词那套限制项补齐音频侧禁止项 (无台词那套逐字不变)           → AC2
 *   T3     台词里的每个 <Subject N> 在 subject_definitions 里都有定义行     → AC3
 *   零回归: 无台词镜 / 逐字校验阈值 / 单镜 15s 上限 / 槽位与源音轨口径     → AC5
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  H3_CONSTRAINTS_NO_DIALOGUE,
  H3_CONSTRAINTS_WITH_DIALOGUE,
  dialogueBodiesFromText,
  detectRestatements,
  ensureSpokenSubjectDefinitions,
  stripNarrativeRestatement,
} from '../../backend/src/services/h3-voice-guard.ts'
import { injectH3 } from '../../backend/src/prompt-templates/minimax-h3.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

/** 找仓库根 (从 cwd 往上找, 兼容在 backend/ 或仓库根跑) */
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
function readJson(rel: string): any {
  return JSON.parse(read(rel))
}

// ─────────────────────────────────────────────────────────────────────────────
const FIX = readJson('scripts/assert/fixtures/h3-voice-guard-ep31.json')
const S25 = FIX.shot25
const S24 = FIX.shot24_no_dialogue
const CHARS = FIX.characters

function sectionOf(prompt: string, name: string): string {
  const re = new RegExp(`(?:^|\\n)(${name}\\s*:)`, 'i')
  const m = re.exec(prompt)
  if (!m) return ''
  const start = m.index + m[0].length
  const rest = prompt.slice(start)
  const next = /\n\n(?=(?:subject_definitions|detailed_description|overall_soundscape|non_diegetic_music)\s*:)/i.exec(rest)
  const end = next ? start + next.index : prompt.length
  return prompt.slice(start, end).replace(/^\s*\n/, '').trimEnd()
}

const BODIES = dialogueBodiesFromText(S25.dialogue)
const OLD_EN = sectionOf(S25.video_prompt, 'detailed_description')
const OLD_ZH = sectionOf(S25.video_prompt_zh, 'detailed_description')
const SCRUB_EN = stripNarrativeRestatement(OLD_EN, BODIES)
const SCRUB_ZH = stripNarrativeRestatement(OLD_ZH, BODIES)

group('A T1 (A): 画面描述不再有复述台词内容的英文叙述从句 (AC1)')
check('台词正文提取 = 只取台词, 不含角色前缀', BODIES.length === 1 && BODIES[0] === '夜班补贴按四十二张床结算。', BODIES)
check('★ 英文: 复述句被摘掉 (那半句英文陈述不再出现)',
  !SCRUB_EN.text.includes('night-shift allowance is calculated according to forty-two beds'))
// ★ msg-20261203-005: 摘句改成连引导词 "that" 一起摘 (否则留下 "..., that," 这种断口)
//   → 这里用后缀匹配, 断言的语义没变 (摘掉的就只是那半句英文陈述)
check('★ 英文: 只摘了那半句 (其余逐字保留)',
  SCRUB_EN.removed.length === 1 && /night-shift allowance is calculated according to forty-two beds$/.test(SCRUB_EN.removed[0]),
  SCRUB_EN.removed)
check('英文: 『广播发生』留着 (An overhead hospital broadcast ...)',
  SCRUB_EN.text.includes('An overhead hospital broadcast'))
check('英文: 画面描述没被删薄 (门牌/便签/手/门缝/走近的人 全在)',
  SCRUB_EN.text.includes('metal door plate marked 42')
  && SCRUB_EN.text.includes('handwritten paper slip')
  && SCRUB_EN.text.includes('grips one corner of a handover form')
  && SCRUB_EN.text.includes('open about two finger-widths')
  && SCRUB_EN.text.includes('advances toward the doorway'))
check('英文: 画面描述长度没有被砍掉一截 (只少被摘的那半句)',
  OLD_EN.length - SCRUB_EN.text.length < 90, { old: OLD_EN.length, now: SCRUB_EN.text.length })
check('英文: 幂等 (再洗一次不再变)', stripNarrativeRestatement(SCRUB_EN.text, BODIES).text === SCRUB_EN.text)

group('B T1 (A): 中文版同样不复述台词内容 (AC4 中英文语义一致)')
check('★ 中文: 复述的台词内容被摘掉', !SCRUB_ZH.text.includes('夜班补贴按四十二张床结算'))
check('中文: 『广播发生』与底噪留着',
  SCRUB_ZH.text.includes('医院广播') && SCRUB_ZH.text.includes('伴轻微电流底噪与空旷混响'))
check('中文: 画面描述没被删薄 (门牌/便签/手/门缝/走近的人 全在)',
  SCRUB_ZH.text.includes('金属门牌') && SCRUB_ZH.text.includes('手写便签')
  && SCRUB_ZH.text.includes('捏住交接表格一角的手') && SCRUB_ZH.text.includes('竖缝')
  && SCRUB_ZH.text.includes('高个男人沿纵深缓慢走近'))
check('中文: 幂等', stripNarrativeRestatement(SCRUB_ZH.text, BODIES).text === SCRUB_ZH.text)
check('中英都不复述 (两边都查得到同一句台词正文 → 两边都清干净)',
  !SCRUB_EN.text.includes('night-shift allowance is calculated') && !SCRUB_ZH.text.includes('夜班补贴按四十二张床结算'))

group('C 不误伤: 关系从句 / 名词短语 that / 无台词的镜 一律不动 (AC1 不删薄)')
check('关系从句不动 (voice that contrasts with ...)',
  stripNarrativeRestatement('The nurse speaks off-screen in a calm voice that contrasts with the disturbing action.', BODIES).text
    === 'The nurse speaks off-screen in a calm voice that contrasts with the disturbing action.')
check('that 引导的名词短语不动 (reads that page again and turns it over)',
  stripNarrativeRestatement('She reads that page again and turns it over.', BODIES).text
    === 'She reads that page again and turns it over.')
check('无台词的镜: 画面描述一字不动',
  stripNarrativeRestatement('A poster states that the clinic is closed.', []).text
    === 'A poster states that the clinic is closed.')

group('D T2 (B): 有台词那套限制项有音频侧禁止项 / 无台词那套逐字不变 (AC2)')
check('有台词: 禁止音乐', H3_CONSTRAINTS_WITH_DIALOGUE.includes('no music'))
check('有台词: 禁止歌唱/哼唱', H3_CONSTRAINTS_WITH_DIALOGUE.includes('no singing'))
check('有台词: 禁止本镜台词以外的额外人声与额外发声',
  H3_CONSTRAINTS_WITH_DIALOGUE.includes('no extra voice')
  && H3_CONSTRAINTS_WITH_DIALOGUE.includes('vocal sound of any kind beyond the exact dialogue lines'))
check('有台词: 保留官方原版那几句', H3_CONSTRAINTS_WITH_DIALOGUE.startsWith(
  'No text, subtitles, logos or watermarks of any kind, single continuous shot without cuts,'))
check('有台词: 不含 no dialogue (否则会把真台词压掉)', !H3_CONSTRAINTS_WITH_DIALOGUE.includes('no dialogue'))
check('★ 无台词那套: 逐字不变',
  H3_CONSTRAINTS_NO_DIALOGUE === 'No text, subtitles, logos or watermarks of any kind, no dialogue, single continuous shot without cuts, maintain spatial continuity, avoid character deformation and identity drift.',
  H3_CONSTRAINTS_NO_DIALOGUE)

group('E T3: 台词里的 <Subject N> 在 subject_definitions 里都有定义行 (AC3)')
const OLD_DEFS = sectionOf(S25.video_prompt, 'subject_definitions')
const spoken = [{ index: 5, role: '旁白', appearance: CHARS.find((c: any) => c.id === 77)?.appearancePermanent }]
const ensured = ensureSpokenSubjectDefinitions(OLD_DEFS, spoken)
check('★ <Subject 5> (医院广播/旁白) 补出了定义行', ensured.added.length === 1 && ensured.added[0].startsWith('<Subject 5> is'))
check('补的定义行写明是【只有声音、没有实体】', ensured.added[0]?.includes('voice-only subject'))
check('已有的定义行逐字保留 (<Subject 1> / <Subject 3> / <Audio 1>)',
  ensured.text.includes('<Subject 1> is a slim woman')
  && ensured.text.includes('<Subject 3> is a tall man')
  && ensured.text.includes('<Audio 1> provides a hospital broadcast voice'))
check('已有定义的角色不重复补 (Subject 1 已在 → 不动)',
  ensureSpokenSubjectDefinitions(OLD_DEFS, [{ index: 1 }]).added.length === 0)
check('同一编号只补一次 (台词里同一个编号出现两次)',
  ensureSpokenSubjectDefinitions(OLD_DEFS, [spoken[0], spoken[0]]).added.length === 1)

group('F 真实产物走一遍生成期注入 (端到端: 老提示词 → 新提示词)')
const injected = injectH3({
  prompt: S25.video_prompt,
  referenceImageMode: 'fl2v-first-frame',
  storyboardId: S25.id,
  episodeId: 31,
  ttsSegments: S25.tts_segments,
  characters: CHARS,
  previousResult: null,
}) || ''
const INJ_DEFS = sectionOf(injected, 'subject_definitions')
const INJ_DD = sectionOf(injected, 'detailed_description')
check('四段结构完整 (subject_definitions / detailed_description / overall_soundscape / non_diegetic_music 一段不缺)',
  ['subject_definitions', 'detailed_description', 'overall_soundscape', 'non_diegetic_music'].every(s => sectionOf(injected, s).length > 0))
check('★ 注入后: 画面描述里那半句英文复述不在了',
  !INJ_DD.includes('night-shift allowance is calculated according to forty-two beds'))
check('注入后: 画面描述本体保留 (门牌/便签/手/门缝/走近的人)',
  INJ_DD.includes('metal door plate marked 42') && INJ_DD.includes('handwritten paper slip')
  && INJ_DD.includes('grips one corner of a handover form') && INJ_DD.includes('advances toward the doorway'))
check('★ 注入后: <Subject 5> 有定义行了', INJ_DEFS.includes('<Subject 5> is'))
check('注入后: 台词行逐字保留 (<d>[Chinese]…</d>)',
  injected.includes('<d>[Chinese]夜班补贴按四十二张床结算。</d>'))
check('注入后: 末尾限制项 = 有台词那套 (带音频禁止项)', injected.trimEnd().endsWith(H3_CONSTRAINTS_WITH_DIALOGUE))
check('注入后: <Subject 5> (S5) 的 Speaker ID 写法不变',
  injected.includes('<Subject 5> (S5) says,'))

group('G 零回归: 无台词的镜 (AC2 无台词那套 / AC5 存量与槽位不动)')
const injectedNoDialogue = injectH3({
  prompt: S24.video_prompt,
  referenceImageMode: 'fl2v-first-frame',
  storyboardId: S24.id,
  episodeId: 31,
  ttsSegments: S24.tts_segments,
  characters: CHARS,
  previousResult: null,
}) || ''
check('无台词镜: 末尾限制项逐字 = 无台词那套', injectedNoDialogue.trimEnd().endsWith(H3_CONSTRAINTS_NO_DIALOGUE))
check('无台词镜: 没被塞进音频禁止项 (不逐字变化)',
  !injectedNoDialogue.includes('no extra voice'))
check('无台词镜: detailed_description 一字没动 (只多了官方首帧锚点, 原文逐字还在)',
  sectionOf(injectedNoDialogue, 'detailed_description').includes(sectionOf(S24.video_prompt, 'detailed_description')))
check('无台词镜: 没被补任何 <Subject N> 定义行',
  sectionOf(injectedNoDialogue, 'subject_definitions') === sectionOf(S24.video_prompt, 'subject_definitions'))

group('H 零回归: 阈值与口径没动 (AC5)')
const dialoguePreservation = read('backend/src/services/dialogue-preservation.ts')
const shotBaseline = read('backend/src/constants/shot-type-baseline.ts')
check('逐字校验阈值 DIALOGUE_COVERAGE_MIN = 0.8 未动', dialoguePreservation.includes('DIALOGUE_COVERAGE_MIN = 0.8'))
check('逐字校验阈值 DIALOGUE_RETENTION_MIN = 0.85 未动', dialoguePreservation.includes('DIALOGUE_RETENTION_MIN = 0.85'))
check('单镜上限 VIDEO_MAX_DURATION = 15 未动', shotBaseline.includes('VIDEO_MAX_DURATION = 15'))
const ffmpegCompose = read('backend/src/services/ffmpeg-compose.ts')
check('源音轨口径 decideSourceVoice 未动 (keep=true 保留模型音轨的判定仍在)',
  ffmpegCompose.includes('export function decideSourceVoice'))
const videoGeneration = read('backend/src/services/video-generation.ts')
check('TTS 合成与 decideSourceVoice 一个字没改 (本单只改提示词)',
  !videoGeneration.includes('h3-voice-guard') && !videoGeneration.includes('stripNarrativeRestatement'))


// ─── msg-20261203-005 (T1 扩句型 / T2 误伤防护) ─────────────────────────────
const FIX2 = readJson('scripts/assert/fixtures/h3-voice-guard-ep31.json')
const S03 = FIX2.shot03_doorplate
const S07 = FIX2.shot07_infinitive
const S09 = FIX2.shot09_whether
const S11 = FIX2.shot11_what_that
const S14 = FIX2.shot14_relative_clause
const S18 = FIX2.shot18_about_clause

function ddOf(shot: any): string { return sectionOf(shot.video_prompt, 'detailed_description') }
function scrubOf(shot: any) {
  return stripNarrativeRestatement(ddOf(shot), dialogueBodiesFromText(shot.dialogue || ''))
}
/** 断口体检: ",." / ",," / ".." / 句尾悬空连词 */
function brokenPieces(text: string): string[] {
  // ★ "a while." / "for a moment." 里的 while/moment 不是断口 → 只查真正会悬空的连词
  const bad = /\.\.|\.,|,,|,\s*,|\s,|\s\.|\b(?:and|or|but|so|then|because|that)\s*\.\s*$/i
  return text.split(/(?<=[.!?])\s+/).filter(s => bad.test(s))
}

group('I T1 (AC1): #7 不定式句型 —— 台词内容摘掉, 谁在说/什么语气保留')
{
  const r = scrubOf(S07)
  check('★ #7: 台词内容不在了 (42 / 那一格是咱们的)',
    !r.text.includes('use the number 42') && !r.text.includes('the marked space belongs to them'))
  check('★ #7: 发声主体与语气保留 (谁在说 / 什么语气)',
    r.text.includes('the older nurse speaks in a matter-of-fact but directive voice'))
  check('★ #7: 没有断口 (不留 "and asserting" / ", that")',
    !/\band asserting\b/.test(r.text) && !/,\s*that\b/.test(r.text) && brokenPieces(r.text).length === 0)
  check('★ #7: 画面信息没删薄 (白板 / 表格 / 笔)',
    r.text.includes('whiteboard') && r.text.includes('ruled handover sheet') && r.text.includes('black pen'))
  check('★ #7: 摘掉的两块 = 不定式宾语 + that 从句',
    r.removed.length === 2
    && r.removed[0].includes('instructing the younger nurse to use the number 42')
    && r.removed[1].includes('asserting that the marked space belongs to them'), r.removed)
}

group('J T1 (AC2): #9 whether 名词性从句 —— 犹豫/停顿这类表演信息保留')
{
  const r = scrubOf(S09)
  check('★ #9: 台词内容不在了 (都签 42 号？)',
    !r.text.includes('whether everyone is signing number 42') && !r.text.includes('number 42'))
  check('★ #9: 表演信息保留 (audible hesitation / first pausing before the question)',
    r.text.includes('audible hesitation') && r.text.includes('first pausing before the question'))
  check('★ #9: 没有断口', !/\band asking\b/.test(r.text) && brokenPieces(r.text).length === 0)
  check('★ #9: 画面信息没删薄 (手 / 笔 / 表格 / 人群)',
    r.text.includes('ruled form') && r.text.includes('pen') && r.text.includes('caregiver'))
  check('★ #9: 摘掉的是 that/whether 从句本身',
    r.removed.length === 1 && r.removed[0].includes('asking whether everyone is signing number 42'), r.removed)
}

group('K T1 (AC3): #3 门牌那一句逐字不动 (画面上本来就有的数字不许摘)')
{
  const before = ddOf(S03)
  const r = scrubOf(S03)
  check('★ #3: 整段逐字不变', r.text === before)
  check('★ #3: 门牌句逐字保留', r.text.includes('The small metal plate marked 42 sits at the upper right'))
  check('★ #3: 什么都没被摘', r.removed.length === 0, r.removed)
}

group('L T1 (AC9): #14 —— 台词内容摘掉, 关系从句保留 (维持现状)')
{
  const r = scrubOf(S14)
  check('★ #14: 台词内容不在了 (四十二 → forty-two)',
    !r.text.includes('repeating the number forty-two'))
  check('★ #14: 关系从句逐字保留 (that contrasts with the disturbing action)',
    r.text.includes('in a calm voice that contrasts with the disturbing action'))
  check('★ #14: 摘完的句子通顺', brokenPieces(r.text).length === 0
    && r.text.includes('The young nurse then speaks off-screen in a calm voice'), r.text)
}

group('M T1 (AC1 附加): #11 what 从句 + #18 介词短语 —— 台词内容也摘干净')
{
  const r11 = scrubOf(S11)
  check('★ #11: 台词内容不在了 (划到四十一 → stopped at forty-one)',
    !r11.text.includes('the case edge stopped at forty-one'))
  check('★ #11: 没断口', brokenPieces(r11.text).length === 0 && !r11.text.includes(', that'), r11.text)
  const r18 = scrubOf(S18)
  check('★ #18: 台词内容不在了 (夜班补贴按四十二张床结算)',
    !r18.text.includes('about the night-shift allowance being calculated according to forty-two beds')
    && !r18.text.includes('forty-two beds'))
  check('★ #18: 『广播发生』留着 (不是把画面删薄)',
    r18.text.includes('An overhead hospital broadcast system delivers'))
  check('★ #18: 没断口', brokenPieces(r18.text).length === 0, r18.text)
}

group('N T2 (AC4): 四个既有行为一个都不许回退')
{
  check('① 关系从句不动 (that contrasts with the disturbing action)',
    stripNarrativeRestatement('The nurse speaks off-screen in a calm voice that contrasts with the disturbing action.', dialogueBodiesFromText('小宁：四十二。')).text
      === 'The nurse speaks off-screen in a calm voice that contrasts with the disturbing action.')
  check('② that 引导的名词短语不动 (reads that page again and turns it over)',
    stripNarrativeRestatement('She reads that page again and turns it over.', dialogueBodiesFromText('小宁：四十二。')).text
      === 'She reads that page again and turns it over.')
  check('③ 画面上本来就有的数字不动 (门牌 marked 42)',
    stripNarrativeRestatement('The small metal plate marked 42 sits at the upper right.', dialogueBodiesFromText('医院广播：本院不承认 42 号病人。')).text
      === 'The small metal plate marked 42 sits at the upper right.')
  check('④ 无台词的镜: 画面描述一字不动 (真实产物 shot24)',
    stripNarrativeRestatement(ddOf(FIX2.shot24_no_dialogue), []).text === ddOf(FIX2.shot24_no_dialogue))
  check('④ 无台词的镜: 有台词也不动那一句 (poster states ...)',
    stripNarrativeRestatement('A poster states that the clinic is closed.', []).text
      === 'A poster states that the clinic is closed.')
}

group('O T1 (AC5): 生产库 156 个带台词镜全量复扫 —— 台词内容残留 = 0')
const CORPUS = (() => {
  const raw = read('scripts/assert/fixtures/h3-voice-guard-corpus-156.jsonl')
  return raw.split('\n').filter(l => l.trim() && !l.trim().startsWith('#')).map(l => JSON.parse(l))
})()
{
  const CN_DIGITS: Record<string, number> = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 }
  const CN_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }
  const ONES = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven',
    'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen']
  const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']
  /** 台词里出现的【数】(中文数字 + 阿拉伯数字) */
  function numbersInDialogue(dialogue: string): number[] {
    const out = new Set<number>()
    for (const m of dialogue.match(/\d+/g) || []) out.add(Number(m))
    for (const m of dialogue.match(/[零一二两三四五六七八九十百千]+/g) || []) {
      if (!/[零一二两三四五六七八九十百千]/.test(m)) continue
      let section = 0, num = 0
      for (const ch of m) {
        if (CN_UNITS[ch]) { section += (num || 1) * CN_UNITS[ch]; num = 0 }
        else num = CN_DIGITS[ch] ?? 0
      }
      if (section + num > 0) out.add(section + num)
    }
    return [...out]
  }
  /** 这个数在英文描述里可能出现的形式 */
  function englishForms(n: number): string[] {
    const forms = [String(n)]
    if (n < 20) { if (ONES[n]) forms.push(ONES[n]) }
    else if (n < 100) {
      const t = TENS[Math.floor(n / 10)], o = ONES[n % 10]
      if (t) { forms.push(o ? `${t}-${o}` : t); if (o) forms.push(`${t} ${o}`) }
    }
    return forms
  }
  let scanned = 0, changed = 0, residual = 0, nonIdem = 0, broken = 0
  const residualHits: string[] = []
  const brokenHits: string[] = []
  for (const shot of CORPUS) {
    if (!shot.desc) continue
    scanned++
    const bodies = dialogueBodiesFromText(shot.dialogue || '')
    const r = stripNarrativeRestatement(shot.desc, bodies)
    if (r.text !== shot.desc) changed++
    // 幂等: 再洗一次不再变
    if (stripNarrativeRestatement(r.text, bodies).text !== r.text) nonIdem++
    // 断口体检
    const brokenHere = brokenPieces(r.text)
    if (brokenHere.length) { broken++; brokenHits.push(`[${shot.drama}/${shot.ep}#${shot.n}] ${brokenHere[0]}`) }
    // 残留体检: 台词里的【数】还落在言语从句里 → 那就是台词内容没摘干净
    const cands = detectRestatements(r.text)
    for (const n of numbersInDialogue(shot.dialogue || '')) {
      for (const f of englishForms(n)) {
        const re = new RegExp(`\\b${f.replace(/-/g, '[- ]?')}\\b`, 'gi')
        let m: RegExpExecArray | null
        while ((m = re.exec(r.text))) {
          if (cands.some(c => m!.index >= c.s && m!.index + f.length <= c.e)) {
            residual++
            residualHits.push(`[${shot.drama}/${shot.ep}#${shot.n}] ${f}`)
          }
        }
      }
    }
  }
  check('语料齐了 (生产库 156 个带台词镜)', CORPUS.length === 156, CORPUS.length)
  check(`★ AC5: 全量复扫后【台词内容残留】= 0 (扫了 ${scanned} 镜有英文描述的)`,
    residual === 0, residualHits)
  check('全量复扫确实动了镜 (规则没被写死成只认那一句)', changed >= 20, { changed })
  check('全量: 摘两次 = 摘一次 (幂等)', nonIdem === 0, nonIdem)
  check('全量: 摘完没有断口 (",." / ",," / 悬空连词)', broken === 0, brokenHits)
}

group('P T1 (AC1 附加): 摘台词不许把【并行的画面动作】一起摘掉')
{
  const r11 = scrubOf(S11)
  check('★ #11: 画面从句 ", while the man\'s body continues forward without reacting" 逐字保留',
    r11.text.includes("while the man's body continues forward without reacting"), r11.text)
  check('★ #11: 摘完只剩台词内容被摘 (that 从句), 画面从句不进 removed',
    r11.removed.length === 1 && r11.removed[0].includes('the case edge stopped at forty-one')
    && !r11.removed[0].includes('while'), r11.removed)
  check('★ #11: 摘完的句子通顺 (没有断口 / 不悬空)',
    brokenPieces(r11.text).length === 0
    && r11.text.includes('calmly reports what she has noticed, while'), r11.text)
  check('通用: 从句后面接 ", while" → 只摘从句, 画面从句留着',
    stripNarrativeRestatement('She reports what she saw, that the plate read 42, while the nurse walks away.', dialogueBodiesFromText('小宁：四十二。')).text
      === 'She reports what she saw, while the nurse walks away.')
  check('通用: ", whereas" 同样留着',
    stripNarrativeRestatement('He says that the form read 42, whereas the plate shows 43.', dialogueBodiesFromText('小宁：四十二。')).text
      === 'He says, whereas the plate shows 43.')
}

console.log(`\n断言组 (msg-20261203-004 + msg-20261203-005 H3 声音侧防护): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
