/**
 * ★ msg-20261210-046 断言 —— 参考图名额: 面部三视图不许被 6 张上限挤掉
 *   (A 同镜旧帧不进参考 + B 挂脸图时道具图最多留 1 张)
 *
 * ★ msg-20261213-005 更新: 规则B（挂脸图 ⇒ 道具图只留 1 张）已废止 —— 它正是 005 症状②
 *   （画面主体道具被面部三视图挤掉）的成因 ⇒ 改为【受保护名额】机制（required 标记）：
 *   面部三视图(面部可见时) 与 本镜道具图 互不挤掉。
 *
 *   cd backend && npx tsx ../scripts/assert/assert-face-ref-slot-priority-20261210-046.ts
 *
 * 【现象】(用户 2026-12-10 实机: 重生成 ep40 镜16/17/23)
 *   脸图被 6 张上限丢弃 ⇒ 同一镜【首帧挂上了新脸图、尾帧没挂上】⇒ 首尾脸不一致。
 *   尾帧那轮 6 张全是 p≤4 的 (接力0/立绘1/场景2/道具×2 p3/本镜旧首帧 p4) ⇒ 脸图 p5 排第 7 被砍。
 *
 * ★ 本单所有断言都针对【零 import 的纯函数】selectShotReferenceAssets() —— 不依赖 Vue / 浏览器 / 后端。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  selectShotReferenceAssets,
  shouldUseSameShotFrame,
} from '../../frontend/app/utils/shot-ref-slot.ts'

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
const slotSrc = read('frontend/app/utils/shot-ref-slot.ts')
const specSrc = read('docs/storyboard-split-rules.md')

/* ★ 复现镜16 尾帧那轮的候选集（生产库实测的 6 张 + 脸图） */
const CANDIDATES = [
  { path: 'static/images/bba3a693.png', priority: 0, kind: 'prev_shot', label: '同场景上一镜#15的末帧' },
  { path: 'static/images/bb4dcef9.png', priority: 1, kind: 'character', label: '画皮女角色形象' },
  { path: 'static/images/a07a748e.png', priority: 2, kind: 'scene', label: '城南旧屋(夜)场景' },
  { path: 'static/images/7383aaff.png', priority: 3, kind: 'prop', label: '羊毫彩笔道具图', required: true },
  { path: 'static/images/f55dfd1d.png', priority: 3, kind: 'prop', label: '人皮道具图', required: true },
  // ★ 本镜首帧 = 同镜首尾连贯的锚点 ⇒ 005 起也是受保护名额（与新生产端行为一致）
  { path: 'static/images/09ce3116.png', priority: 4, kind: 'first_frame', label: '已生成首帧', required: true },
  { path: 'static/images/55abc35e.png', priority: 5, kind: 'face_sheet', label: '画皮女面部三视图', required: true },
]
const FACE = 'static/images/55abc35e.png'
const OLD_FRAME = 'static/images/09ce3116.png'

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 可测性前提 (AC1) ──────────────────────────────────────────────────
  group('A 可测性前提 (AC1)')
  check('A 纯函数模块存在且零 import', !/^import\s/m.test(slotSrc))
  check('A 核心纯函数 selectShotReferenceAssets 存在', slotSrc.includes('export function selectShotReferenceAssets'))
  check('A 前端与断言共用同一个纯函数 (单一事实源)',
    genSrc.includes('selectShotReferenceAssets({') && genSrc.includes("from '~/utils/shot-ref-slot'"))

  // ── B 脸图必进 (AC2 / AC3 / AC4) ────────────────────────────────────────
  group('B 脸图必进 (AC2 / AC3 / AC4)')
  // 改前口径（对照）：旧帧进 + 道具图都 p3 ⇒ 脸图排第 7 被砍
  const legacy = [...CANDIDATES].sort((a, b) => a.priority - b.priority).slice(0, 6)
  check('B 对照组: 改前口径下脸图确实被 6 张上限砍掉（问题真实）',
    !legacy.some(c => c.path === FACE), { legacy: legacy.map(c => c.kind) })
  // 改后口径：旧帧不在会话集合 + 挂了脸图
  const sel = selectShotReferenceAssets({
    candidates: CANDIDATES,
    limit: 6,
    sessionGeneratedPaths: new Set<string>(),
    hasFaceSheet: true,
  })
  check('B ★ 改后: 脸图出现在最终送模型的参考图里 (AC2)',
    sel.kept.some(c => c.path === FACE), { kept: sel.kept.map(c => c.kind) })
  check('B ★ A 生效: 本镜旧帧不在输出里 (AC3)',
    !sel.kept.some(c => c.path === OLD_FRAME) && !sel.dropped.some(c => c.path === OLD_FRAME && c.kind === 'first_frame' && c.label === '已生成首帧' && false),
    { kept: sel.kept.map(c => c.kind), dropped: sel.dropped.map(c => c.kind) })
  check('B 旧帧被明确列入丢弃清单 (用户能看到它没进参考)', sel.dropped.some(c => c.path === OLD_FRAME))
  const keptProps = sel.kept.filter(c => c.kind === 'prop')
  // ★ msg-20261213-005: 规则B 废止 ⇒ 道具图不再被脸图压缩（005 AC3/AC4: 主体道具不得被角色图挤出）
  check('B ★ 005 新口径: 道具图不再被脸图压缩 (两张都在)', keptProps.length === 2, { keptProps: keptProps.map(c => c.label) })
  check('B ★ 005 新口径: 脸图与道具图互不挤掉 (AC4)', sel.kept.some(c => c.path === FACE) && keptProps.length === 2,
    { kept: sel.kept.map(c => c.kind) })
  check('B ★ 005 新口径: 没有道具图被降级/剔除', !sel.dropped.some(c => c.kind === 'prop'),
    { dropped: sel.dropped.map(c => c.kind) })
  check('B 脸图 priority 语义不变 (仍是 5)', CANDIDATES.find(c => c.path === FACE)!.priority === 5)

  // ── C 本轮生成的帧仍可作参考 (A 的另一半) ────────────────────────────────
  group('C 本轮生成的帧仍可作参考 (A 的另一半)')
  check('C 本轮生成过的帧 ⇒ 可作同镜参考', shouldUseSameShotFrame('static/images/new.png', new Set(['static/images/new.png'])) === true)
  check('C 旧帧 ⇒ 不可作同镜参考', shouldUseSameShotFrame('static/images/old.png', new Set(['static/images/new.png'])) === false)
  const sel2 = selectShotReferenceAssets({
    candidates: CANDIDATES,
    limit: 6,
    sessionGeneratedPaths: new Set([OLD_FRAME]),
    hasFaceSheet: true,
  })
  check('C 本轮刚生成的首帧仍进参考 (同镜首尾连贯不丢)',
    sel2.kept.some(c => c.path === OLD_FRAME), { kept: sel2.kept.map(c => c.kind) })
  check('C ★ 脸图依然在 (本轮帧在场也不挤掉脸图)',
    sel2.kept.some(c => c.path === FACE), { kept: sel2.kept.map(c => c.kind) })

  // ── D 不回归 (AC5) ──────────────────────────────────────────────────────
  group('D 不回归 (AC5)')
  check('D 既有优先级数值逐字不变 (接力0/立绘1/场景2/道具3/本镜帧4/脸图5/手工6)',
    genSrc.includes("kind: 'prev_shot'") && genSrc.includes("}, 0)") && genSrc.includes("}, 1)")
    && genSrc.includes("}, 2)") && genSrc.includes("}, 4)") && genSrc.includes("}, 5)")
    && genSrc.includes("}, 6)")
    // ★ 道具图的 priority 3 在 collectShotPropAssets 里（不是 pushAsset 的字面量）
    && genSrc.includes('priority: 3'))
  check('D 参考图总上限仍是 6 (不改成 7)', genSrc.includes('SHOT_REFERENCE_LIMIT = 6'))
  check('D 呈现方式镜不挂角色图 (040 单口径不动)', genSrc.includes('isPresentationStyle ? [] : charIds'))
  check('D 入场过渡镜不挂角色图 (Sprint 33 T5 口径不动)', genSrc.includes('isCharacterEntryTransition(sb)'))
  // ★ msg-20261213-005: 脸图挂载条件 = 镜级看见脸 或 本角色这一档看见脸（005 症状①: 镜18 镜级判不出）
  check('D 脸图挂载条件 = 镜级或本角色档看见脸 (005 更新)',
    genSrc.includes('shotFaceVisible: shouldAttachFaceSheet(visibleCategories)') && genSrc.includes('planCharacterReferences({'))
  check('D 接力图置首/置尾常量不动', genSrc.includes('SHOT_RELAY_REFERENCE_POSITION'))
  check('D 纯函数里上限默认仍是 6', slotSrc.includes("input?.limit || 6"))
  // ★ msg-20261213-005: 旧规则B 已废止（不再把道具图降级/剔除）
  check('D ★ 005: 旧规则B 已废止 (不再用 applyFaceSheetPropCap 压道具图)',
    !genSrc.includes('applyFaceSheetPropCap(') && slotSrc.includes('已废止'))

  // ── E 界面提示 (AC6) ───────────────────────────────────────────────────
  group('E 界面提示 (AC6)')
  check('E 被丢弃的参考图会提示用户 (含脸图名)', genSrc.includes('本镜有 ${droppedRefs.length} 张参考图超出上限被丢弃'))
  check('E 提示里点名了角色形象图', genSrc.includes('含 ${droppedChars.length} 张角色形象图'))
  check('E 丢弃清单带 kind + label (前端能说清丢的是哪一张)', genSrc.includes('kind: d.kind,') && genSrc.includes('label: d.label || d.kind,'))
  check('E 脸图被丢弃时也会进提示 (不是静默丢)', genSrc.includes("d.kind === 'character'") || genSrc.includes('droppedChars'))

  // ── F spec 同步 (AC8) ──────────────────────────────────────────────────
  group('F spec 同步 (AC8)')
  // ★ msg-20261213-005: spec 的规则段已改写为【受保护名额】口径
  check('F spec 写明【参考图选取规则 + 受保护名额 + 旧帧不进参考】',
    specSrc.includes('受保护名额') && specSrc.includes('旧帧') && specSrc.includes('msg-20261213-005'))

  // ── G 断言与回归 ───────────────────────────────────────────────────────
  group('G 断言与回归')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-face-ref-slot-priority-20261210-046.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-face-ref-slot-priority-20261210-046.ts 的新增 commit) —— 无法做基线对比')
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
  check(`G 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter, { epBase, epAfter })
  check('G 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('G ★ 后端零改动 (本单只动前端)', filesBetween('backend/src/').length === 0, { f: filesBetween('backend/src/') })
  check('G DB schema / prompt 模板 / 工作流 JSON 零改动',
    filesBetween('backend/src/db/schema.ts').length === 0
    && filesBetween('backend/src/prompt-templates/').length === 0
    && filesBetween('backend/src/workflows/').length === 0)
  check('G 045 的构图口径模块零改动 (不许回退)',
    filesBetween('backend/src/constants/character-portrait-prompt.ts').length === 0)
  check('G 042 的挂载判定 / 043 的判定模块 零改动',
    filesBetween('frontend/app/utils/shot-face-ref.ts').length === 0
    && filesBetween('frontend/app/utils/character-episode-appearance.ts').length === 0)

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
