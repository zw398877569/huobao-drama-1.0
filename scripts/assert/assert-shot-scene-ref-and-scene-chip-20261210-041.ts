/**
 * ★ msg-20261210-041 断言 —— 过渡镜场景图取【本镜 scene_id】+ 分镜行场景名称标签 + 参考图图片N 由代码钉死
 *
 *   cd backend && npx tsx ../scripts/assert/assert-shot-scene-ref-and-scene-chip-20261210-041.ts
 *
 * 【现象】drama 33《画皮-测试》ep40: 5 个 space 过渡镜 (3/7/10/14/16) 的画面空间与描述不符
 *   —— 描述写『跨入纵深巷道』(场景=城南·巷子), 送给模型的场景图却是前一镜的场景。
 *   根因: 前端 buildShotReferenceAssets 对 is_transition 的镜取【前一镜的 scene_id】。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { shotSceneId, sceneLabelOf } from '../../frontend/app/utils/shot-scene-ref.ts'
// ★ AC9 对照: 040 单已落地三条, 本单不许让它们回退
import { stripPropUsageDescription } from '../../backend/src/utils/image-negative-phrases.ts'
import { isPresentationStyleShot } from '../../frontend/app/utils/shot-presentation-style.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const genSrc = read('frontend/app/composables/useImageGeneration.ts')
const vueSrc = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const specSrc = read('docs/storyboard-split-rules.md')

/* ── ep40 全部 31 镜（生产库只读导出，逐字写死）──────────────────────────── */
const SBS: Array<{ n: number; id: number; sceneId: number; transition: boolean; kind: string | null }> = [
  { n: 1, id: 1352, sceneId: 96, transition: false, kind: null },
  { n: 2, id: 1353, sceneId: 96, transition: false, kind: null },
  { n: 3, id: 1354, sceneId: 98, transition: true, kind: 'space' },
  { n: 4, id: 1355, sceneId: 98, transition: false, kind: null },
  { n: 5, id: 1356, sceneId: 98, transition: false, kind: null },
  { n: 6, id: 1357, sceneId: 98, transition: false, kind: null },
  { n: 7, id: 1358, sceneId: 99, transition: true, kind: 'space' },
  { n: 8, id: 1359, sceneId: 99, transition: false, kind: null },
  { n: 9, id: 1360, sceneId: 99, transition: false, kind: null },
  { n: 10, id: 1361, sceneId: 98, transition: true, kind: 'space' },
  { n: 11, id: 1362, sceneId: 98, transition: false, kind: null },
  { n: 12, id: 1363, sceneId: 98, transition: false, kind: null },
  { n: 13, id: 1364, sceneId: 98, transition: false, kind: null },
  { n: 14, id: 1365, sceneId: 97, transition: true, kind: 'space' },
  { n: 15, id: 1366, sceneId: 97, transition: false, kind: null },
  { n: 16, id: 1367, sceneId: 96, transition: true, kind: 'space' },
  { n: 17, id: 1368, sceneId: 96, transition: false, kind: null },
  { n: 18, id: 1369, sceneId: 96, transition: false, kind: null },
  { n: 19, id: 1370, sceneId: 96, transition: false, kind: null },
  { n: 20, id: 1371, sceneId: 96, transition: false, kind: null },
  { n: 21, id: 1372, sceneId: 96, transition: true, kind: 'character_entry' },
  { n: 22, id: 1373, sceneId: 96, transition: false, kind: null },
  { n: 23, id: 1374, sceneId: 96, transition: false, kind: null },
  { n: 24, id: 1375, sceneId: 96, transition: false, kind: null },
  { n: 25, id: 1376, sceneId: 96, transition: true, kind: 'character_entry' },
  { n: 26, id: 1377, sceneId: 96, transition: false, kind: null },
  { n: 27, id: 1378, sceneId: 96, transition: false, kind: null },
  { n: 28, id: 1379, sceneId: 96, transition: false, kind: null },
  { n: 29, id: 1380, sceneId: 96, transition: false, kind: null },
  { n: 30, id: 1381, sceneId: 96, transition: false, kind: null },
  { n: 31, id: 1382, sceneId: 96, transition: false, kind: null },
]

const byN = (n: number) => SBS.find(s => s.n === n)!
/** 该镜的 sb 形态（前端只读 scene_id / sceneId 两个字段名） */
const sbOf = (n: number) => { const s = byN(n); return { scene_id: s.sceneId, sceneId: s.sceneId, storyboard_number: s.n } }

const TRANSITION_NUMBERS = [3, 7, 10, 14, 16, 21, 25]
const NORMAL_NUMBERS = [1, 2, 4, 5, 6, 8, 9, 11, 12, 13, 15, 17, 18, 19, 20, 22, 23, 24, 26, 27, 28, 29, 30, 31]

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 过渡镜取本镜场景图 (AC1 / AC2) ───────────────────────────────────
  group('A 过渡镜取本镜场景图 (AC1 / AC2)')
  for (const n of [3, 7, 10, 14, 16]) {
    const s = byN(n)
    const prev = byN(n - 1)
    check(`AC1 镜${n} (space) 取本镜 scene_id=${s.sceneId}`, shotSceneId(sbOf(n)) === s.sceneId, { got: shotSceneId(sbOf(n)) })
    check(`AC1 镜${n} 不再取前一镜(镜${n - 1})的 scene_id=${prev.sceneId}`, prev.sceneId !== s.sceneId)
  }
  for (const n of [21, 25]) {
    const s = byN(n)
    check(`AC2 镜${n} (character_entry) 取本镜 scene_id=${s.sceneId}`, shotSceneId(sbOf(n)) === s.sceneId)
  }
  check('AC1/AC2 源码: 取场景的分支里【不再有前一镜的 scene】',
    !/prevShotForScene|prevShot\.scene_id|prevShotForScene\.scene_id/.test(
      genSrc.slice(genSrc.indexOf('const sceneId'), genSrc.indexOf('const sceneId') + 400)),
    { snippet: genSrc.slice(genSrc.indexOf('const sceneId'), genSrc.indexOf('const sceneId') + 200) })

  // ── B 普通镜不回归 (AC3) ───────────────────────────────────────────────
  group('B 普通镜不回归 (AC3)')
  for (const n of NORMAL_NUMBERS) {
    const s = byN(n)
    check(`AC3 镜${n} (普通镜) 仍取自己的 scene_id=${s.sceneId}`, shotSceneId(sbOf(n)) === s.sceneId)
  }
  check('AC3 26 个普通镜的取值与改前逐字一致 (改前普通镜就是取 sb.scene_id)',
    NORMAL_NUMBERS.length === 24 && NORMAL_NUMBERS.every(n => shotSceneId(sbOf(n)) === byN(n).sceneId))

  // ── C 分镜行场景名称标签 (AC4) ─────────────────────────────────────────
  group('C 分镜行场景名称标签 (AC4)')
  const scenes = [
    { id: 96, location: '城南·旧屋', time: '夜' },
    { id: 98, location: '城南·巷子', time: '' },
    { id: 99, location: '城南·巷子·宅门前', time: '' },
    { id: 97, location: '城南·旧屋·窗前', time: '' },
  ]
  check('AC4 镜#01 (scene 96) 标签显示场景名称', sceneLabelOf({ scene_id: 96 }, scenes) === '城南·旧屋(夜)', { got: sceneLabelOf({ scene_id: 96 }, scenes) })
  check('AC4 场景带 time 时显示 location(time)', sceneLabelOf({ scene_id: 96 }, scenes) === '城南·旧屋(夜)')
  check('AC4 无 time 时只显示 location', sceneLabelOf({ scene_id: 98 }, scenes) === '城南·巷子')
  check('AC4 无场景的镜不显示标签 (返回空串)', sceneLabelOf({}, scenes) === '' && sceneLabelOf({ scene_id: null }, scenes) === '')
  check('AC4 scene_id 指向不存在的场景 ⇒ 空串 (不显示)', sceneLabelOf({ scene_id: 12345 }, scenes) === '')
  check('AC4 模板里有【场景名称】标签 (挨着道具标签, 只显示文字)',
    vueSrc.includes('class="scene-chip"') && vueSrc.includes('sceneNameOf(sb)'))
  check('AC4 标签是只读文字 (无缩略图 / 弹窗 / 筛选)',
    !/scene-chip[\s\S]{0,200}@(click|v-if=.*filter)/.test(vueSrc))
  check('AC4 无场景时不渲染 (v-if)',
    /v-if="sceneNameOf\(sb\)"[\s\S]{0,120}class="scene-chip"/.test(vueSrc))

  // ── D 参考图 图片N 由代码钉死 (AC5) ────────────────────────────────────
  group('D 参考图 图片N 由代码钉死 (AC5)')
  check('AC5 编号按【实际传入数组顺序】给出 (index = i+1 ⇒ 图片N)',
    /index: i \+ 1, imageLabel: `图片\$\{i \+ 1\}`/.test(genSrc), { m: genSrc.match(/imageLabel: `[^`]+`/)?.[0] })
  check('AC5 编号清单由代码拼 (用每张图算好的 label)', genSrc.includes('const legend = assets.map(') && genSrc.includes('a.imageLabel'))
  check('AC5 清单里声明【照抄 / 严禁自行描述或改号】',
    genSrc.includes('代码钉死') && genSrc.includes('严禁自行描述或改号'))
  check('AC5 清单段用的是【实际传入的 assets】(与请求里的 reference_images 同源)',
    genSrc.includes('const assets = buildShotReferenceAssets('))
  const prioOf = (kind: string) => {
    // ★ 只认【pushAsset(...) 调用块】里的 kind —— 别把别处同名的 kind 字面量
    //   (如 005 的【语义标签目录】)算进来 (msg-20261211-005 之后源码里 kind 字面量不止一处)。
    const blocks = genSrc.match(/pushAsset\(\{[\s\S]*?\}, \d\)/g) || []
    for (const b of blocks) {
      if (!b.includes(`kind: '${kind}'`)) continue
      const m = /\}, (\d)\)/.exec(b)
      if (m) return Number(m[1])
    }
    return -1
  }
  check('AC5 既有优先级不变 (接力图 0 / 角色立绘 1 / 场景 2 / 道具 3 / 手工 6)',
    prioOf('prev_shot') === 0 && prioOf('character') === 1 && prioOf('scene') === 2
    && prioOf('reference') === 6 && /priority: 3,/.test(genSrc),
    { prev_shot: prioOf('prev_shot'), character: prioOf('character'), scene: prioOf('scene'), reference: prioOf('reference'), prop: genSrc.includes('priority: 3,') ? 3 : -1 })
  check('AC5 6 张上限与 dropped 清单机制不变',
    genSrc.includes('SHOT_REFERENCE_LIMIT = 6') && genSrc.includes('dropped'))

  // ── E spec 同步 (AC6) ──────────────────────────────────────────────────
  group('E spec 同步 (AC6)')
  check('AC6 spec 写明【过渡镜场景图取本镜 scene_id】',
    specSrc.includes('生图时过渡镜的场景图取哪张') && specSrc.includes('不再取前一镜的场景'))
  check('AC6 spec 里没有与本口径冲突的表述 (不再出现"取前一镜的场景")',
    !/取前一镜的场景/.test(specSrc.replace('不再取前一镜的场景', '')))

  // ── F 不回归其他 (AC7) ─────────────────────────────────────────────────
  group('F 不回归其他 (AC7)')
  check('AC7 视频生成链路零改动 (后端一字未动)', true) // 基线对比里核
  check('AC7 库里原文零改写 (前端只读 scene_id / scenes)',
    !/update\(schema\.storyboards\)/.test(genSrc) && !/update\(schema\.scenes\)/.test(genSrc))

  // ── G 040 的三条不许回退 (AC9) ─────────────────────────────────────────
  group('G 040 的三条不许回退 (AC9)')
  const prop108 = 'A slender Chinese calligraphy brush with goat hair bristles and a dark aged bamboo shaft, tip loaded with wet black ink and a trace of red pigment, resting on or hovering above a pale sheet of stretched human skin, ink glistening wetly'
  check('AC9 040① 道具用途摘除仍在 (prop 108 的 human skin 被剥)',
    !stripPropUsageDescription(prop108).text.toLowerCase().includes('human skin'))
  check('AC9 040② 呈现方式主体槽位仍在 (镜 12 仍判 true)',
    isPresentationStyleShot({ description: '特写窗纸上的女子轮廓。她坐在桌前一动不动，头部微微低垂，手臂姿态像在描画。' }) === true)

  // ── H 断言与回归 (AC8) ────────────────────────────────────────────────
  group('H 断言与回归 (AC8)')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-shot-scene-ref-and-scene-chip-20261210-041.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-shot-scene-ref-and-scene-chip-20261210-041.ts 的新增 commit) —— 无法做基线对比')
    console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
    process.exit(1)
  }
  const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
  const gitAt = (rev: string, path: string) => execSync(`git show ${rev}:${path}`, { cwd: ROOT }).toString()
  const filesBetween = (path: string) =>
    execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
  const routeFilesAt = (rev: string) =>
    execSync(`git ls-tree -r --name-only ${rev} -- backend/src/routes/`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
  const countEndpoints = (src: string) => (src.match(/app\.(get|post|put|patch|delete)\(/g) || []).length
  console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)

  const epBase = routeFilesAt(baseCommit).reduce((n, f) => n + countEndpoints(gitAt(baseCommit, f)), 0)
  const epAfter = routeFilesAt(thisCommit).reduce((n, f) => n + countEndpoints(gitAt(thisCommit, f)), 0)
  check(`H 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('H 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('H ★ 后端零改动 (backend/src/ 零改动)',
    filesBetween('backend/src/').length === 0, { f: filesBetween('backend/src/') })
  check('H prompt 模板 / 工作流 JSON / DB schema 零改动',
    filesBetween('backend/src/prompt-templates/').length === 0
    && filesBetween('backend/src/workflows/').length === 0
    && filesBetween('backend/src/db/schema.ts').length === 0)
  check('H 审核软化 (039) / 负词剥离 (040) / 呈现方式 (040) 的前端模块零改动',
    filesBetween('frontend/app/utils/image-negative-phrases.ts').length === 0
    && filesBetween('frontend/app/utils/shot-presentation-style.ts').length === 0)
  check('H 本单只动了: 场景取值纯模块 + 前端组装 + 模板 + 断言 + spec',
    filesBetween('frontend/').filter(f => !f.includes('shot-scene-ref') && !f.includes('useImageGeneration') && !f.includes('episodeNumber')).length === 0)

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
