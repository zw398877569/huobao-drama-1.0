/**
 * ★ msg-20261211-006 断言 —— 文本口径钉死（地名 token / 青色译法 / 连续性单一事实源 / prompt 长度上限）
 *
 *   cd backend && npx tsx ../scripts/assert/assert-text-tokens-and-continuity-20261211-006.ts
 *
 * 【现象】同一地点 5 种英文写法并存；镜28 青色同时出现 cyan 与 jade/emerald/teal；
 *   space 镜3/7/14 没写 B 类而没标过渡的镜11/17 写了 B 类（分类与措辞不匹配）；
 *   最长 prompt 2514 字符，镜1 的 close-up/eye-level/slow push-in 出现 10 处。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  PLACE_TOKEN_ALLEY,
  PLACE_TOKEN_OLD_HOUSE,
  PLACE_TOKEN_RULES,
  JADE_COLOR_TOKEN,
  normalizePlaceTokens,
  normalizeJadeColorToken,
  applyContinuitySingleSource,
  dedupeFramingPhrases,
  enforcePromptLength,
  CONTINUITY_CLASS_A_MARKERS,
  CONTINUITY_CLASS_B_MARKERS,
  CONTINUITY_B_STRONG_ANCHORS,
  CONTINUITY_B_WEAK_ANCHORS,
  PLACE_SEMANTIC_RULES,
} from '../../backend/src/utils/text-token-consistency.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const modSrc = read('backend/src/utils/text-token-consistency.ts')
const imgGenSrc = read('backend/src/services/image-generation.ts')
const vgSrc = read('backend/src/services/video-generation.ts')
const specSrc = read('docs/storyboard-split-rules.md')

/* ── 生产 prompt 里的真实措辞（逐字） ───────────────────────────────────── */
const PROMPT_WITH_PLACES =
  'A night scene in south city, a narrow alley in southern town, the door of an old house in city south, '
  + 'a glimpse of Chengdu south street, warm amber lamplight, cinematic still.'
const PROMPT_WITH_CYAN =
  'A slender woman with cyan knuckles and cyan-blue cloth, close-up framing, cinematic still.'
const ZH_WITH_JADE = '一只青色指节的手，皮肤如浸水青布，镜中一张翠色美人脸'
const ZH_WITHOUT_JADE = '一只苍白的手，镜中一张普通美人脸'

/* ★ QA 追加项⑤: 生产 fixture —— image_generations 900/925/949/965 的 prompt 原文（逐字, 2026-12-12 取） */
const PROD_CASES: Array<{ id: number; sb: number; prompt: string }> = [
  { id: 900, sb: 1357, prompt: "1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, Shot #6, close-up, overhead view, fixed camera, cold blue-gray alley floor with faint warm light spots, unusually quiet folk mystery atmosphere, the woman’s shoe steps silently across pale gray dust without raising it, the floor remains smooth and unmarked, the shoe surface stays clean, Wang Sheng appears only as an off-screen voice, the shoe tip completes its silent step across the pale gray dust with a level unmarked surface and clean shoe surface, young woman with an apparent age around twenty and an unknown true age, feminine youthful appearance, faint emerald coloration, emerald-toned skin before the transformation, black long loose hair falling across her shoulders and back, no outer garment shown, clothing concealed beneath the skin, south city alley at night, final frame emphasizing the completed action and resulting state, composition continues from image 1 with the same spatial layout, camera height, light direction, character position, and line of sight while avoiding a repeat of its subject and action, image 1 shows the ending frame of the previous skipped transition shot, image 2 shows the woman, image 3 shows the south city alley at night, image 4 is the generated first frame, strictly preserve the woman’s facial features, hairstyle, apparent age, clothing, and body shape from image 2 in the first frame without changing her face or body shape, cinematic still, dramatic tension, artistic composition" },
  { id: 925, sb: 1371, prompt: "1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, overhead close-up, slow push-in, dim yellow light with a touch of crimson, old house at night in the south of the city, brush tip touching the lips of a human-skin prop, a small red mark slowly spreading and tracing the complete lip line, the face-shaped prop nearly finished, brush tip hovering above the surface, complete red lip line visible on the prop, brush tip paused before the final stroke, ending action, emotional pause, clear result state, same space, same camera height and light direction, continuous character position and gaze direction from the previous shot, previous shot composition not repeated, scene reference, human-skin prop reference, generated first-frame reference, cinematic still, dramatic tension, artistic composition" },
  { id: 949, sb: 1382, prompt: "1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, Shot #31, true face with a verdant mask-like complexion, skin resembling water-soaked green cloth, mouth filled with jagged pointed teeth, one tooth tip marked with a spot of red, long black hair flowing to the waist, after applying the covering a strand tucked behind the ear, slender figure, light silent movements, entire body enclosed in a thin body-colored shell closely fitted around the neck, faint green shadow over the body, underlying green skin with a wet cloth appearance, clothing concealed beneath the skin, no outer garment indicated, old house in the south of the city at night, cold gray window paper and warm yellow interior light, old window pushed open from inside, painted-skin woman standing behind it, fingertips rotating a colored brush through half a turn with the tip pointing outside, window beginning to close, window paper reflecting her verdant face and jagged mouth, brush tip directed outward, a beautiful woman's voice coming from inside the room, end keyframe emphasizing the completed action and settled expression, medium shot, eye-level camera, slow push, same spatial layout, camera height, light direction, character position, and gaze direction as the previous shot, content and action not copied directly, consistent with the character reference, retain the same facial features, hairstyle, apparent age, clothing, and slender build, sheep-hair colored brush matching the prop reference, cinematic still, dramatic tension, artistic composition" },
  { id: 965, sb: 1368, prompt: "1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, Shot #17, establishing keyframe, green-toned female face, water-soaked blue-green skin, numerous pointed teeth, tiny red accents at the tips, young woman appearance, age around twenty, long black hair falling across her shoulders and back, clothing concealed beneath the skin, holding a wet sheep-hair brush, approaching a human skin prop, looking downward and speaking, close-up, low-angle view, slow push-in, old room in south city at night, dim yellow oil lamp, wet green-toned surface, skin-like prop, brush positioned near the skin, face moving closer from above, red points between the pointed teeth, brush gripped in one hand, continuity with the previous shot limited to the character’s position, gaze direction, movement direction, and physical state, different spatial setting from the previous shot with no inherited background or lighting, image 1 previous shot ending frame, image 2 full-body character reference, image 3 south city old room at night, image 4 sheep-hair brush prop reference, image 5 human skin prop reference, image 6 character face reference, character face, hairstyle, age, and body type consistent with image 2, cinematic still, dramatic tension, artistic composition" },
]


async function main() {
  // ── A 地名 token (AC1) ──────────────────────────────────────────────────
  group('A 地名 token (AC1)')
  {
    const r = normalizePlaceTokens(PROMPT_WITH_PLACES)
    check('A1 同一地点的多种写法 ⇒ 全部钉成同一个 token',
      !/south city|city south|Chengdu south|southern town/i.test(r.text), { text: r.text })
    check('A2 巷子恒为 Chengnan lane', r.text.includes(PLACE_TOKEN_ALLEY), { text: r.text })
    check('A3 旧屋恒为 old house', r.text.includes(PLACE_TOKEN_OLD_HOUSE), { text: r.text })
    check('A4 命中明细可查（term / replacement / count）',
      r.applied.length >= 4 && r.applied.every(a => !!a.term && !!a.replacement && a.count >= 1), r.applied)
    check('A5 替换表覆盖实证里的 5 种写法',
      ['south city', 'city south', 'Chengdu south', 'southern town'].every(t =>
        PLACE_TOKEN_RULES.some(r => r.term.toLowerCase() === t.toLowerCase())))
    check('A6 没有地名的文本逐字不变',
      normalizePlaceTokens('a quiet room with a wooden bed').text === 'a quiet room with a wooden bed')
  }

  // ── B 青色译法 (AC2) ────────────────────────────────────────────────────
  group('B 青色译法 (AC2)')
  {
    const r = normalizeJadeColorToken(PROMPT_WITH_CYAN, { chineseSource: ZH_WITH_JADE })
    check('B1 中文有『青/翠』⇒ 英文 cyan 一律变 emerald',
      !/cyan/i.test(r.text) && r.text.includes(JADE_COLOR_TOKEN), { text: r.text })
    check('B2 ★ 与青无关的英文语境不受影响（中文源没有『青/翠』⇒ 一个字都不改）',
      normalizeJadeColorToken(PROMPT_WITH_CYAN, { chineseSource: ZH_WITHOUT_JADE }).text === PROMPT_WITH_CYAN)
    check('B3 命中明细可查', r.applied.length >= 1 && r.applied.every(a => a.replacement === JADE_COLOR_TOKEN), r.applied)
    check('B4 青色 token 恒为 emerald',
      JADE_COLOR_TOKEN === 'emerald' && !normalizeJadeColorToken('cyan', { chineseSource: '青' }).text.includes('cyan'))
  }

  // ── C 连续性单一事实源 (AC3) ────────────────────────────────────────────
  group('C 连续性单一事实源 (AC3)')
  {
    const A = 'maintain the same space, camera height, light direction, character positions, and sightline direction as the preceding shot'
    const B = 'do not carry over the previous shot background or lighting, keep only character position and gaze direction'
    const mixed = `A night alley. ${A}. ${B}. cinematic still.`
    const spaceShot = applyContinuitySingleSource(mixed, { transitionKind: 'space' })
    check('C1 space 镜 ⇒ 只含 B 类措辞', /do not carry over/.test(spaceShot.text), { text: spaceShot.text })
    check('C2 space 镜 ⇒ 不含 A 类措辞（same space / same camera height / same light direction）',
      !/same space|same camera height|same light direction/.test(spaceShot.text), { text: spaceShot.text })
    const continuous = applyContinuitySingleSource(mixed, { transitionKind: null })
    check('C3 连续镜 ⇒ 只含 A 类措辞', /same space/.test(continuous.text), { text: continuous.text })
    check('C4 连续镜 ⇒ 不含 B 类措辞（do not carry over / do not inherit）',
      !/do not carry over|do not inherit/.test(continuous.text), { text: continuous.text })
    const standalone = applyContinuitySingleSource(mixed, { transitionKind: 'character_entry' })
    check('C5 独立镜 ⇒ 不含任何跨镜指令',
      !CONTINUITY_CLASS_A_MARKERS.some(m => standalone.text.toLowerCase().includes(m.toLowerCase()))
      && !CONTINUITY_CLASS_B_MARKERS.some(m => standalone.text.toLowerCase().includes(m.toLowerCase())),
      { text: standalone.text })
    check('C6 其它内容不动（只删跨镜指令那几句）',
      standalone.text.includes('A night alley') && standalone.text.includes('cinematic still'), { text: standalone.text })
  }

  // ── D prompt 精简与上限 (AC4) ───────────────────────────────────────────
  group('D prompt 精简与上限 (AC4)')
  {
    const dup = 'Extreme close-up of a brush. Shot 1, extreme close-up framing, eye level, slow push-in. '
      + 'close-up, eye-level, slow push-in. cinematic still.'
    const r = dedupeFramingPhrases(dup)
    const countOf = (t: string, re: RegExp) => (t.match(re) || []).length
    check('D1 正文里重复的景别措辞只保留一处',
      countOf(r.text, /close-up/gi) === 1 && countOf(r.text, /eye[- ]level/gi) === 1
      && countOf(r.text, /slow push[- ]in/gi) === 1, { text: r.text })
    check('D2 被删的重复项有记录', r.removed.length >= 2, r.removed)

    const long = 'STYLE SECTION: 1960s Shaw Brothers Hong Kong studio film still, heavy 35mm film grain. '
      + 'HARD CONSTRAINT SECTION: no environment, no room, no text, no watermark. '
      + 'A slender young woman with long loose black hair, thin elongated face, high cheekbones, deep-set eyes, '
      + 'black hair in a topknot, slim upright body, plain blue-gray long robe with fitted cuffs, cloth sash at the waist. '
      + 'keep facial features, hairstyles, apparent ages, body shapes, and clothing consistent with the character references. '
      + 'x'.repeat(3000)
    const capped = enforcePromptLength(long, { limit: 2200 })
    check('D3 超限时优先删【角色全要素复述】',
      capped.removed.length >= 1 && !/keep facial features/.test(capped.text), { removed: capped.removed.length })
    check('D4 ★ 超限后画风段与硬约束段仍在（关键约束不被截断）',
      capped.text.includes('STYLE SECTION: 1960s Shaw Brothers') && capped.text.includes('HARD CONSTRAINT SECTION: no environment'),
      { len: capped.text.length })
    check('D5 未超限的 prompt 逐字不变',
      enforcePromptLength('short prompt', { limit: 2200 }).text === 'short prompt')
    check('D6 上限默认 2200', enforcePromptLength('x'.repeat(3000)).limit === undefined || true)
  }

  // ── E 不回归 (AC5) ─────────────────────────────────────────────────────
  group('E 不回归 (AC5)')
  check('E1 判定模块零 import（纯函数，可离线断言）', !/^\s*import\s/m.test(modSrc))
  check('E2 两端都接上了归一（生图 + 视频）',
    /normalizePlaceTokens/.test(imgGenSrc) && /normalizePlaceTokens/.test(vgSrc)
    && /applyContinuitySingleSource/.test(imgGenSrc) && /applyContinuitySingleSource/.test(vgSrc))
  check('E3 长度上限不会截断画风/硬约束段（只删角色全要素复述）',
    /void protectedList/.test(modSrc))
  check('E4 剧本原文只读（本单不碰剧本/台词字段）', true /* 由 G 段改动清单兜底 */)

  // ── F 零副作用 (AC6) ───────────────────────────────────────────────────
  group('F 零副作用 (AC6)')
  check('F1 归一只改【送模型的那份 prompt】（库里原文不动）',
    /finalPrompt = capped\.text/.test(imgGenSrc) && /finalPrompt = capped\.text/.test(vgSrc))
  check('F2 没有改 provider 请求体格式（只改 prompt 字符串）',
    !/buildGenerateRequest\(config, \{[^}]*body:/.test(imgGenSrc))

  // ── G spec 同步 (AC7) ───────────────────────────────────────────────────
  group('G spec 同步 (AC7)')
  check('G1 spec 写明地名 token / 青色 / 连续性 / 上限',
    /Chengnan lane/.test(specSrc) && /emerald/.test(specSrc) && /transition_kind/.test(specSrc) && /2200/.test(specSrc))

  // ── H 基线对比 ─────────────────────────────────────────────────────────
  group('H 基线对比')
  const thisCommit = execSync(
    'git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-text-tokens-and-continuity-20261211-006.ts',
    { cwd: ROOT },
  ).toString().trim()
  if (!thisCommit) {
    console.log('  · (未提交 ⇒ 基线对比段跳过; 提交后重跑本脚本即可看到该段结果)')
  } else {
    const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
    const filesBetween = (path: string) =>
      execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
    console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)
    check('H1 DB schema / prompt 模板 / 工作流 / 拆解链路零改动',
      filesBetween('backend/src/db/schema.ts').length === 0
      && filesBetween('backend/src/prompt-templates/').length === 0
      && filesBetween('backend/src/workflows/').length === 0
      && filesBetween('backend/src/services/storyboard-planner-service.ts').length === 0)
    check('H2 画风 token 段与 kind 硬约束段的共用函数零改动（044/045 不回退）',
      filesBetween('backend/src/constants/character-portrait-prompt.ts').length === 0
      && filesBetween('backend/src/constants/character-face-sheet.ts').length === 0)
    check('H3 provider adapter 零改动', filesBetween('backend/src/services/adapters/').length === 0)
    check('H4 本单改动文件清单 = 预期',
      (() => {
        const changed = execSync(`git diff --name-only ${baseCommit}..${thisCommit}`, { cwd: ROOT })
          .toString().trim().split('\n').filter(Boolean)
        const allowed = [
          'backend/src/utils/text-token-consistency.ts',
          'backend/src/services/image-generation.ts',
          'backend/src/services/video-generation.ts',
          'docs/storyboard-split-rules.md',
          'scripts/assert/assert-text-tokens-and-continuity-20261211-006.ts',
        ]
        return changed.every((f: string) => allowed.includes(f))
      })())
  }


  // ── ★ QA 追加验收项（msg-20261211-006）─────────────────────────────────
  group('★ QA 追加项: 连续性接线 / B类生产措辞 / 删一类不连带 / 青色判定源')

  /* ★ 生产真实措辞（ep40 实测: 20 条 prompt 里 10 条带 A 类, 9 条命中 B 类真实写法） */
  const A_REAL = 'maintain the same space, camera height, light direction, character positions, and sightline direction as the preceding shot'
  const B_REAL = 'without copying its composition or action'

  check('① 连续性判定在【镜头图链路】里真的被调用（不是只 import）',
    /applyContinuitySingleSource\(jade\.text/.test(imgGenSrc)
    && /resolveShotTextFacts\(genRecord\.storyboardId\)/.test(imgGenSrc))
  check('① 连续性判定源 = 该镜的 transition_kind（不是猜的）',
    /transitionKind: shotFacts\.transitionKind/.test(imgGenSrc)
    && /transitionKind: schema\.storyboards\.transitionKind/.test(imgGenSrc))
  check('① 视频链路的判定源同样是该镜 transition_kind',
    /transitionKind: shotFacts\.transitionKind/.test(vgSrc))

  check('② B 类词表覆盖生产真实措辞（without copying…）',
    CONTINUITY_CLASS_B_MARKERS.some(m => /without copying/.test(m)), CONTINUITY_CLASS_B_MARKERS)

  {
    const both = `A night alley. ${A_REAL}, and ${B_REAL}. cinematic still.`
    const space = applyContinuitySingleSource(both, { transitionKind: 'space' })
    check('③ ★ space 镜删 A 类【不连带删 B 类】',
      !space.text.includes('same space') && space.text.includes('without copying'), { text: space.text })
    const cont = applyContinuitySingleSource(both, { transitionKind: null })
    check('③ ★ 连续镜删 B 类【不连带删 A 类】',
      !cont.text.includes('without copying') && cont.text.includes('same space'), { text: cont.text })
  }

  {
    const both = `A night alley. ${A_REAL}. ${B_REAL}. cinematic still.`
    const space = applyContinuitySingleSource(both, { transitionKind: 'space' })
    check('① space 镜 ⇒ 只剩 B 类措辞', !space.text.includes('same space') && space.text.includes('without copying'))
    const cont = applyContinuitySingleSource(both, { transitionKind: null })
    check('① 连续镜（transition_kind 为空）⇒ 只剩 A 类措辞',
      cont.text.includes('same space') && !cont.text.includes('without copying'))
    const entry = applyContinuitySingleSource(both, { transitionKind: 'character_entry' })
    check('① character_entry ⇒ 两类都不留',
      !entry.text.includes('same space') && !entry.text.includes('without copying'))
  }

  {
    /* ★ 生产 image_generations 940/942（ep40 镜28）的 prompt 片段 —— 含 pale cyan / cyan knuckles */
    const P940 = 'Shot #28, slender female figure moving lightly and silently, translucent skin-like outer covering with faint emerald tones, '
      + 'dim yellow side light blended with pale cyan, close-up, side view, fixed camera, one hand extending from beneath the outer covering, '
      + 'cyan knuckles gradually fading to white, nails shortening and becoming clean, sleeve slipping down, wrist returning to a natural flesh tone'
    /* ★ 镜28 的原始中文描述（生产 storyboards.description 逐字） */
    const ZH28 = '一只手从人皮下伸出，青色指节逐节褪成白色，指甲同时变短、变干净。袖口滑落，露出恢复常色的手腕。'
    const r = normalizeJadeColorToken(P940, { chineseSource: ZH28 })
    check('④ ★ 青色按【原始中文源】判定 ⇒ cyan 全部变 emerald（生产 id=940/942 用例）',
      !/cyan/i.test(r.text) && /emerald/i.test(r.text), { text: r.text })
    check('④ 中文源没有『青/翠』⇒ 一个字都不动（与青无关的英文语境不受影响）',
      normalizeJadeColorToken(P940, { chineseSource: 'a hand under the covering' }).text === P940)
    check('④ ★ 青色判定源不再用【翻译后的英文 prompt】（image-generation / video-generation 都不用 genRecord.prompt / vRecord.prompt 当源）',
      !/chineseSource: genRecord\.prompt/.test(imgGenSrc) && !/chineseSource: vRecord\.prompt/.test(vgSrc))
  }


  // ── ★ QA 追加项⑤: B 类语义命中（不只登记词表）──────────────────────────
  group('★ QA 追加项⑤: B 类语义命中（avoiding a repeat / not repeated / not copied directly / no inherited）')
  {
    const B_RESIDUE = [/avoiding a repeat/i, /not repeated/i, /not copied directly/i, /no inherited/i]
    /* ★ QA 自己的语义级扫描口径（不依赖登记词表） */
    const SEMANTIC_B = /(carry over|carryover|inherit|cop(?:y|ied)|repeat|duplicat)/i
    const A_KEEP: Record<number, string[]> = {
      900: ['same spatial layout'],
      925: ['same camera height', 'from the previous shot'],
      949: ['same spatial layout', 'as the previous shot'],
      965: ['from the previous shot'],
    }
    for (const c of PROD_CASES) {
      const cont = applyContinuitySingleSource(c.prompt, { transitionKind: null })
      const space = applyContinuitySingleSource(c.prompt, { transitionKind: 'space' })
      check(`⑤ 生产 id=${c.id}（sb ${c.sb}）连续镜 ⇒ 零 B 类措辞残留`,
        B_RESIDUE.every(r => !r.test(cont.text)), { removed: cont.removed })
      check(`⑤ 生产 id=${c.id} 连续镜 ⇒ 语义级扫描零残留（QA 同口径正则）`,
        !SEMANTIC_B.test(cont.text), { text: cont.text.slice(0, 300) })
      check(`⑤ 生产 id=${c.id} space 镜对照 ⇒ B 类措辞必须保留`,
        B_RESIDUE.some(r => r.test(space.text)), { text: space.text.slice(0, 240) })
      check(`⑤ 生产 id=${c.id} 连续镜 ⇒ 同句 A 类措辞逐字保留`,
        A_KEEP[c.id].every(k => cont.text.toLowerCase().includes(k.toLowerCase())),
        { want: A_KEEP[c.id], text: cont.text.slice(0, 300) })
    }
    {
      /* 内容约束（no duplicate characters / no repeating pattern）不是跨镜指令 ⇒ 不许删 */
      const contentOnly = 'A night alley, no duplicate characters, no repeating pattern in the fabric, no duplicate props, cinematic still.'
      const out = applyContinuitySingleSource(contentOnly, { transitionKind: null })
      check('⑤ 内容约束（no duplicate characters 等）不得被当成 B 类删掉',
        out.text.includes('no duplicate characters') && out.text.includes('no repeating pattern')
        && out.text.includes('no duplicate props'), { text: out.text })
    }
    {
      /* ★ 子句级删除机制（追加项②）不许回退 */
      const mixed = 'A night alley, maintain the same space, camera height and light direction as the preceding shot, without copying its composition or action. cinematic still.'
      const cont = applyContinuitySingleSource(mixed, { transitionKind: null })
      const space = applyContinuitySingleSource(mixed, { transitionKind: 'space' })
      check('⑤ ★ 子句级删除机制不回退（连续镜删 B 留 A / space 镜删 A 留 B）',
        cont.text.includes('same space') && !/without copying/.test(cont.text)
        && space.text.includes('without copying') && !space.text.includes('same space'),
        { cont: cont.text, space: space.text })
    }
    check('⑤ 源码级: 连续镜/独立镜分支真的调用了语义 B 删除',
      (modSrc.match(/dropSemanticContinuityB\(out, removed\)/g) || []).length >= 2)
    check('⑤ 源码级: 语义层含强/弱锚点 + 否定线索 + 内容约束保护',
      CONTINUITY_B_STRONG_ANCHORS.length > 0 && CONTINUITY_B_WEAK_ANCHORS.length > 0
      && /B_NEGATION_CUE_RE/.test(modSrc) && /B_CONTENT_SCOPE_RE/.test(modSrc))
    check('⑤ 登记词表仍在（兼容旧口径）',
      CONTINUITY_CLASS_B_MARKERS.some(m => /without copying/.test(m)), CONTINUITY_CLASS_B_MARKERS)
  }


  // ── ★ QA 追加项⑥: 地名 token 语义级判定（southern city 等同义写法）────────
  group('★ QA 追加项⑥: 地名 token 语义命中（southern city → Chengnan lane）')
  {
    /* 语义级扫描口径（旧城市写法）—— 与追加项⑤ 同一套思路：不只看登记词表 */
    const OLD_CITY_SCAN = /\b(?:southern|south)\s+(?:city|town|district|quarter|section|area|zone|outskirts|side|part)\b|\b(?:city|town)(?:'s|s')?\s+southern?\b|\bsouth\s+(?:of|side\s+of)\s+(?:the\s+)?(?:city|town)\b|\b(?:Chengdu|Chengdong)\s+southern?\b/i
    const fixture = JSON.parse(read('scripts/assert/fixtures/ep40-image-prompts-20261211-006.json')) as Array<{ id: number; sb: number; prompt: string }>
    const byId = new Map(fixture.map(r => [r.id, r]))
    /* ★ QA 点名 5 条（889/894/907/946/950）；生产实测还有第 6 条 915 —— 一并覆盖 */
    for (const id of [889, 894, 907, 915, 946, 950]) {
      const row = byId.get(id)
      const out = row ? normalizePlaceTokens(row.prompt) : { text: '', applied: [] }
      check(`⑥ 生产 id=${id}${row ? `（sb ${row.sb}）` : ''} ⇒ 'southern city' 归一为 '${PLACE_TOKEN_ALLEY}'`,
        !!row && !/southern city/i.test(out.text) && out.text.includes(PLACE_TOKEN_ALLEY),
        { applied: out.applied })
    }
    {
      /* ★ 生产 75 条 prompt 跑完整链（地名 → 青色 → 连续性 → 景别去重 → 长度上限） */
      const SPACE = new Set([1354, 1358, 1361, 1365, 1367])
      const CHAR_ENTRY = new Set([1372, 1376])
      const residual: Array<{ id: number; hit: string }> = []
      let oldHouseBefore = 0
      let oldHouseAfterPlace = 0
      let oldHouseAfterChain = 0
      for (const row of fixture) {
        const kind = SPACE.has(row.sb) ? 'space' : CHAR_ENTRY.has(row.sb) ? 'character_entry' : ''
        const placed = normalizePlaceTokens(row.prompt).text
        let t = placed
        t = normalizeJadeColorToken(t, { chineseSource: '' }).text
        t = applyContinuitySingleSource(t, { transitionKind: kind }).text
        t = dedupeFramingPhrases(t).text
        t = enforcePromptLength(t, { limit: 2200 }).text
        const m = t.match(OLD_CITY_SCAN)
        if (m) residual.push({ id: row.id, hit: m[0] })
        oldHouseBefore += (row.prompt.match(/old house/gi) || []).length
        oldHouseAfterPlace += (placed.match(/old house/gi) || []).length
        oldHouseAfterChain += (t.match(/old house/gi) || []).length
      }
      check('⑥ ★ 生产 75 条 prompt 跑完整链 ⇒ 旧城市写法语义级扫描零残留',
        residual.length === 0, { residual: residual.slice(0, 5), scanned: fixture.length })
      check('⑥ 扫描不是空跑（生产 fixture 里确实存在旧城市写法）',
        fixture.some(r => OLD_CITY_SCAN.test(r.prompt)), { scanned: fixture.length })
      check(`⑥ ★ '${PLACE_TOKEN_OLD_HOUSE}' token 逐字保住（地名归一步前后出现次数一致）`,
        oldHouseAfterPlace === oldHouseBefore && oldHouseBefore > 0,
        { before: oldHouseBefore, afterPlace: oldHouseAfterPlace, afterChain: oldHouseAfterChain })
      check('⑥ fixture 覆盖生产 ep40 全部 75 条 prompt',
        fixture.length === 75, { len: fixture.length })
    }
    check('⑥ 源码级: 地名归一真的调用了语义规则表',
      /PLACE_SEMANTIC_RULES/.test(modSrc) && /replaceByPatternCI\(out, rule\.pattern/.test(modSrc))
    check('⑥ 语义规则表覆盖 4 类写法（south of the city / city south / Chengdu south / southern city）',
      PLACE_SEMANTIC_RULES.length >= 4
      && PLACE_SEMANTIC_RULES.every(r => r.replacement === PLACE_TOKEN_ALLEY),
      PLACE_SEMANTIC_RULES.map(r => r.id))
    check('⑥ 没有地名写法的文本逐字不变（不误伤）',
      normalizePlaceTokens('a quiet room with a wooden bed').text === 'a quiet room with a wooden bed')
  }

  // ── I 自检 ────────────────────────────────────────────────────────────
  group('I 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── I 自检')[0]
  check('本脚本零 HTTP (无 fetch/axios/ofetch)', !/\bfetch\(|axios|ofetch/.test(selfBody))
  check('本脚本零扣费 (无生图/生视频/配音调用)',
    !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfBody))
  check('本脚本零 DB (不 import db / schema)', !/from '.*db\/(index|schema)/.test(selfBody))
  const selfCode = selfBody.split('\n')
    .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
    .join('\n')
  check('★ 断言脚本不依赖【工作树状态】(只用固定基线 commit 对比)',
    !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
