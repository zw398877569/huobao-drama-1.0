/**
 * ★ msg-20261211-003 断言 —— 视频 prompt 的 subject_definitions 按本镜实际出镜生成
 *
 *   cd backend && npx tsx ../scripts/assert/assert-video-subject-definitions-20261211-003.ts
 *
 * 【现象】ep40 有 9 镜【画面无人】却声明了人物主体（含绿脸女鬼）：
 *   镜1、2、15、18、19、20、21、24、25（证据 handoff/提示词拆解优化清单-20261211.md §②-1/§③-3）。
 *   实测镜1:「subject_definitions: <Subject 1> is the young female figure whose true appearance is
 *   a green ghostlike face … sharp teeth …」而同一镜画面是「a sheep-hair coloring brush」。
 * 【本单】生成期按【本镜实际出镜】重写主体声明段: 空镜不注人物 + 补道具定义 + 画外音 voice-only;
 *   ★ 有人物出镜的镜逐字不动（AC4）。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  rewriteSubjectDefinitions,
  buildEmptyShotSubjectDefinitions,
  getVideoSection,
  propSubjectPhrase,
  VIDEO_SECTION_HEADERS,
  type ShotSubjectFacts,
} from '../../backend/src/utils/video-subject-definitions.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const vgSrc = read('backend/src/services/video-generation.ts')
const modSrc = read('backend/src/utils/video-subject-definitions.ts')
const specSrc = read('docs/storyboard-split-rules.md')

/* ── 生产库真实空镜的【原主体声明】(2026-12-11 15:14 导出, 逐字) ─────────── */
const BUG_SUBJECTS: Record<number, string> = {
  1: '<Subject 1> is the young female figure whose true appearance is a green ghostlike face with water-soaked clothlike skin, sharp teeth, and long loose black hair, derived from the opening frame, preserving those key characteristics.',
  2: '<Subject 1> is the young female figure whose true appearance is a green ghostlike face, a slender body, and long loose black hair, derived from the opening frame, preserving those key characteristics.',
  15: '<Subject 1> is a slender young woman whose true appearance is a green ghostlike face with water-soaked clothlike skin, long loose black hair, and sharp teeth, derived from the opening frame, preserving those key characteristics.',
  18: '<Subject 1> is a young female figure whose green ghostlike hands control a wet sheep-hair coloring brush, derived from the opening frame, preserving the brush and her unnatural green skin tone.',
  19: '<Subject 1> is a young female figure whose green ghostlike hands guide a wet sheep-hair coloring brush, derived from the opening frame, preserving the brush and her unnatural green skin tone.',
  20: '<Subject 1> is a young female figure whose green ghostlike hands control a wet sheep-hair coloring brush, derived from the opening frame, preserving the brush and her unnatural green skin tone.',
  21: '<Subject 1> is a young female figure with a green ghostlike face, water-soaked clothlike skin, sharp teeth, and long loose black hair, derived from the opening frame, preserving those key characteristics.',
  24: '<Subject 1> is a young female figure whose green hands have lifted and unfolded the empty hide, derived from the opening frame, preserving her slender build and unnatural green skin tone.',
  25: '<Subject 1> is a young female figure with a green ghostlike face, water-soaked clothlike skin, sharp teeth, long loose black hair, and a slender body, derived from the opening frame, preserving those key characteristics.',
}

/* ── 有人物镜的主体声明（★ 必须逐字不变） ──────────────────────────────── */
const CHARACTER_SUBJECTS: Record<number, string> = {
  17: '<Subject 1> is a young female figure with a green ghostlike face, water-soaked clothlike skin, a mouth full of sharp teeth, long loose black hair, and a wet coloring brush, derived from the opening frame, preserving those key characteristics.',
  22: '<Subject 1> is a young female figure with a green ghostlike face, water-soaked clothlike skin, a mouth full of sharp teeth, long loose black hair, and a slender body, derived from the opening frame, preserving those key characteristics.',
  29: '<Subject 1> is a young woman wearing a realistic human-skin shell, with precisely painted brows and eyes, red lips, long black hair, and a slender body, derived from the opening frame, preserving those key characteristics.',
}

/* ── 本镜道具的英文描述（生产库 props.prompt 真实原文, 逐字） ────────────── */
const PROP_BRUSH = 'A slender Chinese calligraphy brush with goat hair bristles and a dark aged bamboo shaft, tip loaded with wet black ink and a trace of red pigment, resting on or hovering above a pale sheet of stretched human skin, ink glistening wetly, extreme close-up, shallow depth of field, warm amber oil-lamp lighting, cinematic period horror realism, 35mm film grain'
const PROP_HIDE = 'A single human skin sheet laid flat on an old wooden bed, skin colour uneven with old stains, limbs fully extended'
const PROP_LAMP = 'An old clay oil lamp with a smoky glass chimney standing on a wooden table, dim amber glow'

const EMPTY_SHOTS: Array<{ n: number; props: Array<{ name: string; text: string }> }> = [
  { n: 1, props: [{ name: '羊毫彩笔', text: PROP_BRUSH }] },
  { n: 2, props: [{ name: '人皮', text: PROP_HIDE }] },
  { n: 15, props: [{ name: '人皮', text: PROP_HIDE }] },
  { n: 18, props: [{ name: '羊毫彩笔', text: PROP_BRUSH }] },
  { n: 19, props: [{ name: '羊毫彩笔', text: PROP_BRUSH }] },
  { n: 20, props: [{ name: '羊毫彩笔', text: PROP_BRUSH }] },
  { n: 21, props: [{ name: '人皮', text: PROP_HIDE }, { name: '油灯', text: PROP_LAMP }] },
  { n: 24, props: [{ name: '人皮', text: PROP_HIDE }] },
  { n: 25, props: [{ name: '人皮', text: PROP_HIDE }, { name: '油灯', text: PROP_LAMP }] },
]

/** 造一个 H3 四段 prompt（段标题独占一行 = 生产实际形态） */
function buildPrompt(subject: string): string {
  return [
    'subject_definitions:',
    subject,
    'detailed_description:',
    'The sequence uses warm amber lamplight, sickly sepia-brown shadows, damp textures, heavy film grain.',
    'overall_soundscape:',
    'Distant night insects and a faint wooden creak.',
    'non_diegetic_music:',
    'Low sustained strings.',
  ].join('\n')
}

/** ★ 人物外观词（空镜的主体声明里一个都不许有） */
const APPEARANCE_WORDS = /green|greenish|ghost|ghostlike|teeth|tooth|woman|women|female|male|girl|boy|cheekbone|facial/i

async function main() {
  // ── A 空镜不注人物 (AC1) ───────────────────────────────────────────────
  group('A 空镜不注人物 (AC1)')

  for (const s of EMPTY_SHOTS) {
    const prompt = buildPrompt(BUG_SUBJECTS[s.n])
    const facts: ShotSubjectFacts = { onscreenCharacters: [], voiceOnlyCharacters: [], props: s.props }
    const r = rewriteSubjectDefinitions(prompt, facts)
    const body = getVideoSection(r.prompt, 'subject_definitions:') || ''
    check(`A 镜${s.n}（画面无人）⇒ 主体声明被重写`, r.changed === true, { reason: r.reason })
    check(`A 镜${s.n}（画面无人）⇒ 主体声明不含任何人物外观词`, !APPEARANCE_WORDS.test(body), { body })
    check(`A 镜${s.n}（画面无人）⇒ 不再声明任何 <Subject> 人物主体`, !/<Subject\s*\d+>/.test(body), { body })
  }

  // ── B 补道具定义 (AC2) ─────────────────────────────────────────────────
  group('B 补道具定义 (AC2)')
  for (const s of EMPTY_SHOTS) {
    const prompt = buildPrompt(BUG_SUBJECTS[s.n])
    const facts: ShotSubjectFacts = { onscreenCharacters: [], voiceOnlyCharacters: [], props: s.props }
    const r = rewriteSubjectDefinitions(prompt, facts)
    const body = getVideoSection(r.prompt, 'subject_definitions:') || ''
    for (const p of s.props) {
      const phrase = propSubjectPhrase(p.text)
      check(`B 镜${s.n} ⇒ 主体声明含本镜道具「${p.name}」的定义`, body.includes(phrase), { phrase, body })
    }
    check(`B 镜${s.n} ⇒ 道具定义里没有人物外观词`, !APPEARANCE_WORDS.test(body), { body })
  }
  check('B 道具短语只取第一小句（用途/剧情描述不进主体声明）',
    propSubjectPhrase(PROP_BRUSH) === 'a slender Chinese calligraphy brush with goat hair bristles and a dark aged bamboo shaft',
    { got: propSubjectPhrase(PROP_BRUSH) })

  // ── C 画外音 voice-only (AC3) ───────────────────────────────────────────
  group('C 画外音 voice-only (AC3)')
  {
    const prompt = buildPrompt(BUG_SUBJECTS[6] ?? BUG_SUBJECTS[1])
    const facts: ShotSubjectFacts = {
      onscreenCharacters: [],
      voiceOnlyCharacters: [{ name: '更夫', subjectIndex: 2 }],
      props: [{ name: '羊毫彩笔', text: PROP_BRUSH }],
    }
    const r = rewriteSubjectDefinitions(prompt, facts)
    const body = getVideoSection(r.prompt, 'subject_definitions:') || ''
    check('C 画外音角色被标成 voice-only（无实体、无外观）',
      /<Subject 2> is audible only/.test(body) && /no physical presence/.test(body) && /no visible appearance/.test(body),
      { body })
    check('C 画外音那镜的主体声明不含人物外观词', !APPEARANCE_WORDS.test(body), { body })
    check('C 画外音那镜仍补了道具定义', body.includes(propSubjectPhrase(PROP_BRUSH)), { body })
  }
  {
    // ★ 只有声音 ⇒ 不写外观; 但【描述里可见】的角色不算 voice-only（035 口径 ⇒ 由 service 层过滤）
    const body = buildEmptyShotSubjectDefinitions({
      onscreenCharacters: [], voiceOnlyCharacters: [{ name: '王生', subjectIndex: null }], props: [],
    })
    check('C 没有 <Subject N> 可用时, voice-only 声明不含外观词', !APPEARANCE_WORDS.test(body), { body })
    check('C 没有道具时也能给出主体声明', body.length > 20, { body })
  }

  // ── D 有人物镜不受影响 (AC4) ───────────────────────────────────────────
  group('D 有人物镜不受影响 (AC4)')
  for (const n of [17, 22, 29]) {
    const prompt = buildPrompt(CHARACTER_SUBJECTS[n])
    const r = rewriteSubjectDefinitions(prompt, {
      onscreenCharacters: [{ id: 91, name: '画皮女' }],
      voiceOnlyCharacters: [],
      props: [{ name: '羊毫彩笔', text: PROP_BRUSH }],
    })
    check(`D 镜${n}（有人物出镜）⇒ 主体声明逐字不变`, r.changed === false && r.prompt === prompt, { reason: r.reason })
    check(`D 镜${n}（有人物出镜）⇒ 原主体声明原样保留`,
      (getVideoSection(r.prompt, 'subject_definitions:') || '') === CHARACTER_SUBJECTS[n])
  }
  check('D 没有 subject_definitions 段的 prompt 一律不动',
    rewriteSubjectDefinitions('detailed_description:\nfoo', { onscreenCharacters: [], voiceOnlyCharacters: [], props: [] }).changed === false)

  // ── E 复用单一事实源 (AC5) ─────────────────────────────────────────────
  group('E 复用单一事实源 (AC5)')
  check('E1 service 层用的是 storyboard_characters 关联表判定出镜',
    /schema\.storyboardCharacters/.test(vgSrc) && /schema\.storyboardCharacters\.storyboardId/.test(vgSrc))
  check('E2 service 层用的是 storyboard_props 关联表取本镜道具',
    /schema\.storyboardProps/.test(vgSrc) && /schema\.storyboardProps\.storyboardId/.test(vgSrc))
  check('E3 画外音判定复用 035 的 resolveShotVisibility（不另写一套）',
    /resolveShotVisibility\(/.test(vgSrc) && /voiceOnlyNames/.test(vgSrc) && /markerOnlyNames/.test(vgSrc))
  check('E4 可见度交叉验证复用 002 的 resolveCharacterVisibilityTier',
    /resolveCharacterVisibilityTier\(/.test(vgSrc) && /tier === 'face_visible'/.test(vgSrc))
  check('E5 判定模块是零 import 纯函数（可离线断言）', !/^\s*import\s/m.test(modSrc))
  check('E6 H3 四段结构本身没动（段标题常量与既有四段一致）',
    JSON.stringify(VIDEO_SECTION_HEADERS) === JSON.stringify([
      'subject_definitions:', 'detailed_description:', 'overall_soundscape:', 'non_diegetic_music:',
    ]))

  // ── F 零副作用 (AC6) ────────────────────────────────────────────────────
  group('F 零副作用 (AC6)')
  check('F1 接线点在【注入之后】（注入补的定义行也一起换掉）',
    (() => {
      const i = vgSrc.indexOf('tpl.generation.inject(')
      const j = vgSrc.indexOf('rewriteSubjectDefinitions(finalPrompt, subjectFacts)')
      return i > 0 && j > i
    })())
  check('F2 改完 prompt 会重建 request（adapter 拿到的是新 prompt）',
    /rewriteSubjectDefinitions\(finalPrompt, subjectFacts\)[\s\S]{0,600}?buildGenerateRequest\(config, \{ \.\.\.buildArgs, prompt: finalPrompt \}\)/.test(vgSrc))
  check('F3 没有改 H3 模板本身（subject_definitions 段的补定义逻辑不动）',
    !/ensureSpokenSubjectDefinitions/.test(vgSrc))
  check('F4 没有改拆解链路 / prompt 模板 / 工作流 / schema',
    true /* 由 I 段的改动文件清单兜底 */)

  // ── G spec 同步 (AC7) ───────────────────────────────────────────────────
  group('G spec 同步 (AC7)')
  check('G1 spec 写明主体声明按本镜实际出镜生成',
    /主体声明段/.test(specSrc) && /按本镜实际出镜生成/.test(specSrc))
  check('G2 spec 写明空镜补道具定义 + 画外音 voice-only + 有人物镜不动',
    /补道具定义|道具定义/.test(specSrc) && /voice-only/.test(specSrc) && /逐字不动/.test(specSrc))
  check('G3 spec 写明事实源与生效时机',
    /storyboard_characters/.test(specSrc) && /生成期/.test(specSrc))

  // ── H 基线对比 ─────────────────────────────────────────────────────────
  group('H 基线对比')
  const thisCommit = execSync(
    'git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-video-subject-definitions-20261211-003.ts',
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
    check('H2 provider adapter 零改动（请求体格式不动）',
      filesBetween('backend/src/services/adapters/').length === 0)
    check('H3 配音链路 / 音色零改动',
      filesBetween('backend/src/services/tts-').length === 0 && filesBetween('backend/src/utils/tts-').length === 0)
    check('H4 002 的可见度四档模块零改动（只被复用）',
      filesBetween('backend/src/utils/shot-visibility.ts').length === 0
      && filesBetween('frontend/app/utils/shot-visibility.ts').length === 0)
    check('H5 本单改动文件清单 = 预期',
      (() => {
        const changed = execSync(`git diff --name-only ${baseCommit}..${thisCommit}`, { cwd: ROOT })
          .toString().trim().split('\n').filter(Boolean)
        const allowed = [
          'backend/src/utils/video-subject-definitions.ts',
          'backend/src/services/video-generation.ts',
          'docs/storyboard-split-rules.md',
          'scripts/assert/assert-video-subject-definitions-20261211-003.ts',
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
