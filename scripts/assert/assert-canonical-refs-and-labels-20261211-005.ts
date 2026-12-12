/**
 * ★ msg-20261211-005 断言 —— 参考图 canonical 化（同物唯一版本）+ 参考图语义标签
 *
 *   cd backend && npx tsx ../scripts/assert/assert-canonical-refs-and-labels-20261211-005.ts
 *
 * 【现象】ep40 的旧屋场景图有 4 个版本并存；镜16 同一镜里同时挂了两张旧屋场景图；
 *   早期镜的彩笔落在【其它参考图】里（无语义标签）⇒ 没法审计模型到底吃了哪张图。
 * 【本单】① 同一场景/道具全片只引用一张 canonical；② 每张参考图都带语义标签。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  canonicalizeReferencePaths,
  canonicalLabel,
  buildCanonicalReferenceCatalogFromRows,
  type CanonicalCatalogEntry,
} from '../../backend/src/services/canonical-references.ts'
import {
  classifyReferenceLabel,
  referenceSemanticLabel,
  EXTERNAL_REFERENCE_REASON,
  type ReferenceLabelEntry,
} from '../../frontend/app/utils/shot-ref-label.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const canonSrc = read('backend/src/services/canonical-references.ts')
const labelSrc = read('frontend/app/utils/shot-ref-label.ts')
const imgGenSrc = read('backend/src/services/image-generation.ts')
const genSrc = read('frontend/app/composables/useImageGeneration.ts')
const slotSrc = read('frontend/app/utils/shot-ref-slot.ts')
const specSrc = read('docs/storyboard-split-rules.md')

/* ── ep40 旧屋场景图的 4 个版本（生产实证, 逐字） ───────────────────────── */
const SCENE_V1 = 'static/images/a07a748e.png'
const SCENE_V2 = 'static/images/755d3985.png'
const SCENE_V3 = 'static/images/61a655a8.png'
const SCENE_V4 = 'static/images/ae5b4fca.png'
const CANONICAL_SCENE = SCENE_V1

const CATALOG: CanonicalCatalogEntry[] = [
  {
    canonicalPath: CANONICAL_SCENE,
    paths: [CANONICAL_SCENE, SCENE_V2, SCENE_V3, SCENE_V4],
    kind: 'scene',
    label: canonicalLabel('scene', '城南·旧屋'),
  },
  {
    canonicalPath: 'static/images/prop-brush.png',
    paths: ['static/images/prop-brush.png', 'static/images/prop-brush-old.png'],
    kind: 'prop',
    label: canonicalLabel('prop', '羊毫彩笔'),
  },
]

async function main() {
  // ── A canonical 唯一 (AC1) ──────────────────────────────────────────────
  group('A canonical 唯一 (AC1)')
  {
    const r = canonicalizeReferencePaths([SCENE_V2, CANONICAL_SCENE], CATALOG)
    check('A1 同一场景的两个版本 ⇒ 组装结果里只出现选定的那个（且不重复占名额）',
      r.paths.filter(p => p.includes('755d3985') || p.includes('a07a748e')).length === 1
      && r.paths.includes(CANONICAL_SCENE), r.paths)
    check('A1b ★ canonical 化后重复的图被去重（镜16 同挂两版旧屋 ⇒ 这就是"禁两版并存"）',
      r.duplicates.length === 1 && r.duplicates[0] === CANONICAL_SCENE, r.duplicates)
    check('A2 被淘汰的有记录（可查）',
      r.replaced.length === 1 && r.replaced[0].from === SCENE_V2 && r.replaced[0].to === CANONICAL_SCENE
      && r.replaced[0].kind === 'scene' && r.replaced[0].label === '场景·城南·旧屋', r.replaced)
    check('A3 顺序不变（只换路径 ⇒ 优先级不动；重复的去重）',
      r.paths.length === 1 && r.paths[0] === CANONICAL_SCENE, r.paths)
    const r2 = canonicalizeReferencePaths([SCENE_V3, SCENE_V4, SCENE_V2], CATALOG)
    check('A4 三个历史版本全被换成 canonical',
      r2.paths.every(p => p === CANONICAL_SCENE) && r2.replaced.length === 3, { paths: r2.paths, replaced: r2.replaced })
    const r3 = canonicalizeReferencePaths(['static/images/prop-brush-old.png'], CATALOG)
    check('A5 道具也一样（历史版本 → 当前那张）',
      r3.paths[0] === 'static/images/prop-brush.png' && r3.replaced[0].kind === 'prop', r3)
    const r4 = canonicalizeReferencePaths(['static/images/3rd-party.png'], CATALOG)
    check('A6 第三方图原样保留（不硬套 canonical）',
      r4.paths[0] === 'static/images/3rd-party.png' && r4.replaced.length === 0 && r4.external.length === 1, r4)
  }

  // ── B 存储与选择 (AC2) ──────────────────────────────────────────────────
  group('B 存储与选择 (AC2)')
  check('B1 canonical 由【该素材当前那张】决定（不需要新表）',
    /canonicalPath/.test(canonSrc) && /scenes\.imageUrl|props\.imageUrl|characters\.imageUrl/.test(imgGenSrc))
  check('B2 ★ 不自动改写存量镜头的 reference_images（库里原文不动）',
    !/db\.update\(schema\.storyboards\)[\s\S]{0,300}referenceImages/.test(imgGenSrc)
    && !/set\(\{[^}]*referenceImages/.test(imgGenSrc))
  check('B3 组装那一刻才做 canonical 解析（重新生成即生效）',
    /canonicalizeReferencePaths\(resolvedReferenceImages, catalog\)/.test(imgGenSrc))
  check('B4 canonical 目录覆盖 场景/道具/角色立绘/面部三视图 四类',
    /kind: 'scene'/.test(canonSrc) && /kind: 'prop'/.test(canonSrc)
    && /kind: 'character'/.test(canonSrc) && /kind: 'face_sheet'/.test(canonSrc)
    && /buildCanonicalReferenceCatalogFromRows\(/.test(imgGenSrc))

  // ── C 语义标签 (AC3) ───────────────────────────────────────────────────
  group('C 语义标签 (AC3)')
  const LABEL_CATALOG: ReferenceLabelEntry[] = [
    { path: CANONICAL_SCENE, kind: 'scene', label: referenceSemanticLabel('scene', '城南·旧屋') },
    { path: 'static/images/prop-brush.png', kind: 'prop', label: referenceSemanticLabel('prop', '羊毫彩笔') },
    { path: 'static/images/char-huapi.png', kind: 'character', label: referenceSemanticLabel('character', '画皮女') },
    { path: 'static/images/char-huapi-face.png', kind: 'face_sheet', label: referenceSemanticLabel('face_sheet', '画皮女') },
  ]
  check('C1 场景图 → 场景·<地点>',
    classifyReferenceLabel(CANONICAL_SCENE, LABEL_CATALOG).label === '场景·城南·旧屋')
  check('C2 道具图 → 道具·<名>',
    classifyReferenceLabel('static/images/prop-brush.png', LABEL_CATALOG).label === '道具·羊毫彩笔')
  check('C3 角色立绘 → 角色立绘·<名>',
    classifyReferenceLabel('static/images/char-huapi.png', LABEL_CATALOG).label === '角色立绘·画皮女')
  check('C4 面部三视图 → 面部三视图·<名>',
    classifyReferenceLabel('static/images/char-huapi-face.png', LABEL_CATALOG).label === '面部三视图·画皮女')
  {
    const ext = classifyReferenceLabel('static/images/3rd-party.png', LABEL_CATALOG)
    check('C5 ★ 外部图也带标签 + 原因字段（不许出现无标注的『其它参考图』）',
      ext.kind === 'external' && ext.label === '外部图' && ext.reason === EXTERNAL_REFERENCE_REASON, ext)
  }
  check('C6 前端组装处不再用无标注的『参考图』标签',
    !/label: '参考图'/.test(genSrc) && /classifyReferenceLabel\(/.test(genSrc))
  check('C7 标签只改 label 不改 kind（优先级不动）',
    /kind: 'reference',\s*\n\s*label:/.test(genSrc.replace(/\s+/g, '\n')) || /kind: 'reference'/.test(genSrc))
  check('C8 两端标签措辞一致',
    canonicalLabel('scene', 'X') === referenceSemanticLabel('scene', 'X')
    && canonicalLabel('prop', 'X') === referenceSemanticLabel('prop', 'X')
    && canonicalLabel('character', 'X') === referenceSemanticLabel('character', 'X')
    && canonicalLabel('face_sheet', 'X') === referenceSemanticLabel('face_sheet', 'X'))

  // ── D 不回归 (AC4) ─────────────────────────────────────────────────────
  group('D 不回归 (AC4)')
  check('D1 参考图优先级顺序没动（接力 0 / 角色 1 / 场景 2 / 道具 3 / 首尾帧 4 / 其它 6）',
    /kind: 'prev_shot'/.test(genSrc) && /}, 6\)/.test(genSrc) && /}, 1\)/.test(genSrc) && /}, 2\)/.test(genSrc))
  check('D2 6 张上限没动', /const SHOT_REFERENCE_LIMIT = 6/.test(genSrc))
  check('D3 046 的名额纯函数零改动', !/msg-20261211-005/.test(slotSrc))
  check('D4 040 的呈现方式镜不挂角色图的口径没动',
    /isPresentationStyleShot/.test(genSrc) && /skipCharacterRefs \|\| isPresentationStyle/.test(genSrc))

  // ── E 零副作用 (AC5) ───────────────────────────────────────────────────
  group('E 零副作用 (AC5)')
  check('E1 两个纯函数模块都是零 import（可离线断言）',
    !/^\s*import\s/m.test(canonSrc) && !/^\s*import\s/m.test(labelSrc))
  check('E2 没有新增端点',
    !/app\.(get|post|put|patch|delete)\('\/?videos/.test(imgGenSrc))


  // ── ★ QA 追加验收项: 面部三视图引用不许被【角色立绘】条目认领 ──────────────
  group('★ QA 追加项: 脸图引用不被 canonical 吃掉')

  /* ★ 生产真实路径 (ep40, 2026-12-11 实际送模型的参考图清单) */
  const FACE_URL = 'static/images/55abc35e-de48-4615-97d1-d2dc852ff855.png'      // characters 91 的 face_image_url
  const FULL_SHEET_URL = 'static/images/bb4dcef9-9dd1-4ae2-b921-b7f635e6bf99.png' // characters 91 的 image_url (全身三视图)
  const PROP_OLD = 'static/images/4a6e979e-d414-4f8d-b149-8c2dde830dfd.png'       // 羊毫彩笔 旧版本
  const PROP_NOW = 'static/images/7383aaff-8f68-488c-b84e-b15a7e806eb2.png'        // 羊毫彩笔 当前版本
  const FACE_URL_2 = 'static/images/09ce3116-3b64-4638-a71f-adc60ec8b6d1.png'      // 另一条镜的脸图引用

  /* ★ 生产形态的素材目录: 脸图产出行【也带 character_id】(真实情况) */
  const PROD_CATALOG = buildCanonicalReferenceCatalogFromRows({
    scenes: [{ id: 96, location: '城南·旧屋', imageUrl: 'static/images/a07a748e-3b59-4125-8ee0-def74b40139f.png' }],
    props: [{ id: 108, name: '羊毫彩笔', imageUrl: PROP_NOW }],
    characters: [{ id: 91, name: '画皮女', imageUrl: FULL_SHEET_URL, faceImageUrl: FACE_URL }],
    history: [
      { characterId: 91, imageType: 'face_sheet', localPath: FACE_URL },
      { propId: 108, localPath: PROP_OLD },
    ],
  })

  check('★ 角色条目的历史路径不认领面部三视图的产出行（根因修复）',
    !PROD_CATALOG.some(e => e.kind === 'character' && (e.paths || []).includes(FACE_URL)))
  check('★ 面部三视图条目自己认领脸图路径',
    PROD_CATALOG.some(e => e.kind === 'face_sheet' && e.canonicalPath === FACE_URL))

  {
    const r = canonicalizeReferencePaths([FACE_URL], PROD_CATALOG)
    check('★ ① 生产 characters id=91 的 face_image_url ⇒ canonical 化后仍是脸图、replaced 为空',
      r.paths.length === 1 && r.paths[0] === FACE_URL && r.replaced.length === 0, { paths: r.paths, replaced: r.replaced })
  }

  {
    // ★ 生产真实参考图清单 (gen 963/965/966: 6 张, 含脸图 + 彩笔旧版本)
    const PROD_LIST = [
      'static/images/bba3a693-f094-499f-bed1-822c1badbf8a.png',
      FULL_SHEET_URL,
      'static/images/a07a748e-3b59-4125-8ee0-def74b40139f.png',
      PROP_OLD,
      'static/images/f55dfd1d-342e-49c4-ba04-e633b931a7f7.png',
      FACE_URL_2,
    ]
    const r = canonicalizeReferencePaths(PROD_LIST, PROD_CATALOG)
    check('★ ② 脸图引用仍在（不被换成全身立绘）',
      r.paths.includes(FACE_URL_2) && !r.replaced.some(x => x.from === FACE_URL_2), { replaced: r.replaced })
    check('★ ② 脸图不与全身立绘去重（不静默少一张）',
      r.paths.filter(p => p === FULL_SHEET_URL).length === 1 && r.paths.filter(p => p === FACE_URL_2).length === 1, { paths: r.paths })
    check('★ ② 道具旧版本 → 当前版本 的替换仍然生效（4a6e979e → 7383aaff）',
      r.replaced.some(x => x.from === PROP_OLD && x.to === PROP_NOW && x.kind === 'prop'), { replaced: r.replaced })
    check('★ ③ 这三条镜的参考图张数回到 6（不静默少 1 张）',
      r.paths.length === PROD_LIST.length, { before: PROD_LIST.length, after: r.paths.length })
  }

  // ── F spec 同步 (AC6) ───────────────────────────────────────────────────
  group('F spec 同步 (AC6)')
  check('F1 spec 写明 canonical 唯一 + 语义标签',
    /canonical/.test(specSrc) && /语义标签/.test(specSrc))
  check('F2 spec 写明不改表结构 + 不自动回填存量',
    /不改既有表结构/.test(specSrc) && /不自动改写存量镜头/.test(specSrc))
  check('F3 spec 写明标签只改 label 不改 kind',
    /只改\*\*标签\*\*/.test(specSrc) || /不改 kind/.test(specSrc))

  // ── G 基线对比 ─────────────────────────────────────────────────────────
  group('G 基线对比')
  const thisCommit = execSync(
    'git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-canonical-refs-and-labels-20261211-005.ts',
    { cwd: ROOT },
  ).toString().trim()
  if (!thisCommit) {
    console.log('  · (未提交 ⇒ 基线对比段跳过; 提交后重跑本脚本即可看到该段结果)')
  } else {
    const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
    const filesBetween = (path: string) =>
      execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
    console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)
    check('G1 ★ DB schema 零改动（既有表结构不动）', filesBetween('backend/src/db/schema.ts').length === 0)
    check('G2 046 的名额模块 / 040 的呈现方式模块零改动',
      filesBetween('frontend/app/utils/shot-ref-slot.ts').length === 0
      && filesBetween('frontend/app/utils/shot-presentation-style.ts').length === 0)
    check('G3 provider adapter / prompt 模板 / 工作流零改动',
      filesBetween('backend/src/services/adapters/').length === 0
      && filesBetween('backend/src/prompt-templates/').length === 0)
    check('G4 本单改动文件清单 = 预期',
      (() => {
        const changed = execSync(`git diff --name-only ${baseCommit}..${thisCommit}`, { cwd: ROOT })
          .toString().trim().split('\n').filter(Boolean)
        const allowed = [
          'backend/src/services/canonical-references.ts',
          'backend/src/services/image-generation.ts',
          'frontend/app/utils/shot-ref-label.ts',
          'frontend/app/composables/useImageGeneration.ts',
          'docs/storyboard-split-rules.md',
          'scripts/assert/assert-canonical-refs-and-labels-20261211-005.ts',
        ]
        return changed.every((f: string) => allowed.includes(f))
      })())
  }

  // ── H 自检 ────────────────────────────────────────────────────────────
  group('H 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── H 自检')[0]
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
