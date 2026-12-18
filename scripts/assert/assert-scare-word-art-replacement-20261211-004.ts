/**
 * ★ msg-20261211-004 断言 —— 惊吓词 → 美术词替换表（注入前改写）+ 被拒软化兜底收口
 *
 *   cd backend && npx tsx ../scripts/assert/assert-scare-word-art-replacement-20261211-004.ts
 *
 * 【现象】ep40 有 15 镜的图像 prompt 带 face/teeth/green 类词；镜27 尾帧已被内容策略真拦下
 *   （image_generations id=969, moderation_blocked, 积分已返还）。
 *   现状只有【被拒之后】才软化重试一次（msg-20261210-047）⇒ 第一次仍会被拒、还白跑一次。
 * 【本单】补【事前】一层: 惊吓词在【进模型之前】换成等价的美术词。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  SCARE_WORD_RULES,
  replaceScareWords,
  describeScareWordHits,
  SCARE_WORD_HIT_SECTION_HEADER,
} from '../../backend/src/utils/image-scare-words.ts'
import { MAX_MODERATION_RETRIES, softenImagePrompt } from '../../backend/src/utils/image-moderation-soften.ts'
import { buildFaceSheetPrompt } from '../../backend/src/constants/character-portrait-prompt.ts'
import REAL_PROMPTS_RAW from './fixtures/scare-words-ep40-prompts.json' with { type: 'json' }

/** ★ 生产真实镜头 prompt 样本（16 条, 逐字; 出自 2026-12-11 的实际送模型文本） */
const REAL_PROMPTS = REAL_PROMPTS_RAW as Array<{ n: number; kind: string; gid: string; text: string }>

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const scareSrc = read('backend/src/utils/image-scare-words.ts')
const imgGenSrc = read('backend/src/services/image-generation.ts')
const softenSrc = read('backend/src/utils/image-moderation-soften.ts')
const specSrc = read('docs/image-prompt-moderation.md')

/* ── ep40 生产 prompt 里的真实措辞（逐字, 出自 2026-12-11 的实际送模型文本） ── */
const ARCHIVE_EN = 'Huapi woman, apparent age around twenty, unknown true age, slender body, light silent movements, '
  + 'long black hair loose to the waist, one strand tucked behind her ear after changing appearance, '
  + 'green face, skin like soaked blue-green cloth, jagged pointed teeth with a touch of deep red at the tips, '
  + 'green-toned skin before changing appearance, clothing concealed beneath the skin, green shadowed figure. '
  + 'A slender young woman with waist-length loose black hair, her true face an emerald mask-like face with '
  + 'pale serrated teeth and a red tip, smooth green skin resembling wet cloth, faint green shadow.'

/* ── AC1 要求的最低覆盖（PM 单原文列的词） ─────────────────────────────── */
const REQUIRED_TERMS = [
  'green ghostlike face', 'greenish', 'ghost',
  'serrated pointed teeth', 'jagged pointed teeth', 'sharp teeth', 'teeth with red tips', 'blood',
]
/* ── 触发词（替换后的表述不许再含这些） ─────────────────────────────────── */
const TRIGGER_WORDS = /ghostlike|ghostly|\bghost\b|greenish|serrated|jagged|sharp teeth|pointed teeth|\bblood\b/i

async function main() {
  // ── A 替换表 (AC1) ─────────────────────────────────────────────────────
  group('A 替换表 (AC1)')

  const terms = SCARE_WORD_RULES.map(r => r.term.toLowerCase())
  for (const t of REQUIRED_TERMS) {
    check(`A 替换表覆盖「${t}」`, terms.includes(t), { terms: terms.slice(0, 8) })
  }
  check('A 替换表是零依赖纯常量（无 import / 无 DB）',
    !/^\s*import\s/m.test(scareSrc) && !/from '.*db\//.test(scareSrc))
  check('A 每条规则都有 id / term / replacement',
    SCARE_WORD_RULES.every(r => !!r.id && !!r.term && !!r.replacement)
    && new Set(SCARE_WORD_RULES.map(r => r.id)).size === SCARE_WORD_RULES.length)
  check('A 替换后的表述不含触发词',
    SCARE_WORD_RULES.every(r => !TRIGGER_WORDS.test(r.replacement)),
    SCARE_WORD_RULES.filter(r => TRIGGER_WORDS.test(r.replacement)).map(r => r.replacement))
  check('A 替换词保留了美术质感（emerald / narrow uneven / rust-red / spectral 至少各出现一次）',
    /emerald/i.test(SCARE_WORD_RULES.map(r => r.replacement).join(' '))
    && /narrow uneven/i.test(SCARE_WORD_RULES.map(r => r.replacement).join(' '))
    && /rust-red/i.test(SCARE_WORD_RULES.map(r => r.replacement).join(' '))
    && /spectral/i.test(SCARE_WORD_RULES.map(r => r.replacement).join(' ')))
  check('A 表里有说明（note）—— 为什么这么换要写清楚',
    SCARE_WORD_RULES.filter(r => !!r.note).length >= SCARE_WORD_RULES.length * 0.8)

  // ── B 注入前改写 (AC2) ─────────────────────────────────────────────────
  group('B 注入前改写 (AC2)')

  const r = replaceScareWords(ARCHIVE_EN)
  check('B 改写后不含原词（green face / jagged pointed teeth / serrated teeth …）',
    !/green face|jagged pointed teeth|serrated teeth|green-toned|green shadowed|blue-green/i.test(r.text), { text: r.text })
  check('B 改写后含替换词',
    /emerald-pale mask-like face/.test(r.text) && /narrow uneven teeth/.test(r.text)
    && /emerald-tinted skin/.test(r.text) && /indigo cloth/.test(r.text), { text: r.text })
  check('B ★ 没命中替换表的普通描写逐字不变',
    r.text.includes('Huapi woman, apparent age around twenty, unknown true age, slender body')
    && r.text.includes('long black hair loose to the waist')
    && r.text.includes('one strand tucked behind her ear after changing appearance')
    && r.text.includes('clothing concealed beneath the skin'), { text: r.text })
  check('B 命中明细可查（ruleId / term / replacement / count）',
    r.applied.length > 0 && r.applied.every(a => !!a.ruleId && !!a.term && !!a.replacement && a.count >= 1),
    r.applied)
  check('B 长词优先（green ghostlike face 先于 ghostlike 命中）',
    (() => {
      const one = replaceScareWords('a green ghostlike face in the frame')
      return one.applied.some(a => a.ruleId === 'scare-green-ghostlike-face')
        && !one.applied.some(a => a.ruleId === 'scare-ghostlike')
    })())
  check('B 完全不含惊吓词的 prompt 逐字不变',
    replaceScareWords('a quiet old room with a wooden bed and an oil lamp').text === 'a quiet old room with a wooden bed and an oil lamp')

  // ── ★ QA 追加验收项: 生产真实 prompt 覆盖回归 ─────────────────────────
  group('★ 生产真实 prompt 覆盖回归 (QA 追加项)')

  /** 改写后【不许残留】的触发型措辞（QA 点名的 + ep40 真实措辞里的同族） */
  const RESIDUAL_TRIGGERS = [
    'greenish', 'ghost', 'ghostlike', 'jagged', 'serrated', 'saw-toothed', 'sharp teeth', 'pointed teeth',
    'blood', 'flesh', 'wet blue cloth', 'green cloth', 'green coloration', 'green mask-like', 'crimson tips',
    'red tips', 'deep red', 'green skin', 'green face', 'green hands', 'green spectral', 'green ghostly',
    'green appearance', 'tinted green', 'green jade', 'jade-green', 'green-blue', 'green-toned',
    'green-tinted', 'green shadow', 'deep green', 'green wet skin', 'green-faced', 'green painted',
  ]
  const residualOf = (text: string) => RESIDUAL_TRIGGERS.filter(w => text.toLowerCase().includes(w.toLowerCase()))

  for (const s of REAL_PROMPTS) {
    const r = replaceScareWords(s.text)
    const left = residualOf(r.text)
    check(`★ 镜${s.n} ${s.kind} (id=${s.gid}) ⇒ 改写后零触发词残留`, left.length === 0, { left, text: r.text.slice(0, 240) })
  }
  check('★ id=969（ep40 镜27 尾帧, 被内容审核真拦下的那条）逐字断言不含 wet blue cloth',
    (() => {
      const s = REAL_PROMPTS.find(x => x.gid === '969')
      if (!s) return false
      return !replaceScareWords(s.text).text.toLowerCase().includes('wet blue cloth')
    })())
  check('★ 表未覆盖的生产措辞清单为空（QA 当时列的 6 条现已全部进表）',
    ['green mask-like visage', 'green cloth', 'green coloration', 'wet blue cloth', 'flesh-colored', 'crimson tips']
      .every(term => SCARE_WORD_RULES.some(r => r.term.toLowerCase() === term.toLowerCase())),
    { count: SCARE_WORD_RULES.length })

  // ── C 命中可查 (AC3) ───────────────────────────────────────────────────
  group('C 命中可查 (AC3)')
  check('C 命中明细能排成可读文本（与 039/044 同口径）',
    describeScareWordHits(r.applied).includes('green face → emerald-pale mask-like face')
    && describeScareWordHits(r.applied).includes('scare-green-face'))
  check('C 命中明细为空时不产生段落',
    describeScareWordHits([]) === '')
  check('C service 层把命中写进 flow-log（ImageTask/scare-words-replaced）',
    /logTaskWarn\('ImageTask', 'scare-words-replaced'/.test(imgGenSrc))
  check('C 被拒时错误信息带【本次事前改写命中的措辞】段',
    /SCARE_WORD_HIT_SECTION_HEADER/.test(imgGenSrc) && /describeScareWordHits\(scareCache\.applied/.test(imgGenSrc))

  // ── D 软化兜底不回归 (AC4) ─────────────────────────────────────────────
  group('D 软化兜底不回归 (AC4)')
  check('D 软化重试上限仍是 1 次（没被本单放大到 2 次）', MAX_MODERATION_RETRIES === 1, MAX_MODERATION_RETRIES)
  check('D service 层没有改软化重试次数',
    !/MAX_MODERATION_RETRIES\s*=\s*[02]/.test(imgGenSrc)
    && /moderationRetry/.test(imgGenSrc))
  check('D 软化模块本体零改动（037/039/047 的口径不动）',
    !/replaceScareWords|SCARE_WORD/.test(softenSrc))

  // ── E 不回归 (AC5) ─────────────────────────────────────────────────────
  group('E 不回归 (AC5)')
  check('E 面部三视图的 prompt 仍带 face/hair/body 三段（且不带 outfit:）',
    (() => {
      const p = buildFaceSheetPrompt({
        name: '画皮女',
        identitySegments: 'face: 真容为翠色鬼脸 | hair: 黑发披散及腰 | body: 身形纤细',
      })
      return p.includes('真容为翠色鬼脸') && p.includes('黑发披散及腰') && p.includes('身形纤细') && !p.includes('outfit:')
    })())
  check('E ★ 替换只作用【镜头图】链路（storyboardId 非空才替换）',
    /if \(finalPrompt && genRecord\.storyboardId\)/.test(imgGenSrc))
  check('E 角色立绘 / 场景图 / 道具图链路不经过这段（它们没有 storyboardId）',
    /if \(finalPrompt && genRecord\.storyboardId\)/.test(imgGenSrc)
    && !/if \(finalPrompt && genRecord\.characterId\)/.test(imgGenSrc))

  // ── F 零副作用 (AC6) ───────────────────────────────────────────────────
  group('F 零副作用 (AC6)')
  check('F 事前改写只改【送模型的那份 prompt】（库里的原文不动）',
    /finalPrompt = scared\.text/.test(imgGenSrc)
    && !/db\.update\(schema\.imageGenerations\)[\s\S]{0,200}prompt:/.test(imgGenSrc))
  check('F 事前改写发生在【软化之前】（软化兜底仍在改写后的文本上跑）',
    (() => {
      const i = imgGenSrc.indexOf('replaceScareWords(finalPrompt)')
      // ★ msg-20261218-005: 现在有两个软化点(预防性 nudity / 被拒后全量) ⇒ 取最早的, 且必须晚于 scare
      const idx = [
        imgGenSrc.indexOf('softenNudityPrompt(finalPrompt'),
        imgGenSrc.indexOf('softenImagePrompt(finalPrompt'),
      ].filter(x => x > 0)
      const j = idx.length ? Math.min(...idx) : -1
      return i > 0 && j > i
    })())

  // ── G spec 同步 (AC7) ───────────────────────────────────────────────────
  group('G spec 同步 (AC7)')
  check('G spec 写明这张替换表的位置与用法',
    /image-scare-words/.test(specSrc) && /replaceScareWords/.test(specSrc))
  check('G spec 写明与软化兜底的两层关系 + 只作用镜头图',
    /事前改写/.test(specSrc) && /软化兜底/.test(specSrc) && /只作用镜头图链路/.test(specSrc))

  // ── H 基线对比 ─────────────────────────────────────────────────────────
  group('H 基线对比')
  const thisCommit = execSync(
    'git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-scare-word-art-replacement-20261211-004.ts',
    { cwd: ROOT },
  ).toString().trim()
  if (!thisCommit) {
    console.log('  · (未提交 ⇒ 基线对比段跳过; 提交后重跑本脚本即可看到该段结果)')
  } else {
    const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
    const filesBetween = (path: string) =>
      execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
    console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)
    check('H1 软化模块零改动（037/039/047 的口径不回退）',
      filesBetween('backend/src/utils/image-moderation-soften.ts').length === 0)
    check('H2 面部三视图的 prompt 常量零改动（044/045 不回退）',
      filesBetween('backend/src/constants/character-portrait-prompt.ts').length === 0
      && filesBetween('backend/src/constants/character-face-sheet.ts').length === 0)
    check('H3 003 的视频主体声明模块零改动', filesBetween('backend/src/utils/video-subject-definitions.ts').length === 0)
    check('H4 DB schema / prompt 模板 / 工作流 / 拆解链路零改动',
      filesBetween('backend/src/db/schema.ts').length === 0
      && filesBetween('backend/src/prompt-templates/').length === 0
      && filesBetween('backend/src/workflows/').length === 0
      && filesBetween('backend/src/services/storyboard-planner-service.ts').length === 0)
    check('H5 provider adapter 零改动（请求体格式不动）',
      filesBetween('backend/src/services/adapters/').length === 0)
    check('H6 本单改动文件清单 = 预期',
      (() => {
        const changed = execSync(`git diff --name-only ${baseCommit}..${thisCommit}`, { cwd: ROOT })
          .toString().trim().split('\n').filter(Boolean)
        const allowed = [
          'backend/src/utils/image-scare-words.ts',
          'backend/src/services/image-generation.ts',
          'docs/image-prompt-moderation.md',
          'scripts/assert/assert-scare-word-art-replacement-20261211-004.ts',
          'scripts/assert/fixtures/scare-words-ep40-prompts.json',
        ]
        return changed.every((f: string) => allowed.includes(f))
      })())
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
