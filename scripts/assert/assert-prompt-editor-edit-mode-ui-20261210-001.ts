/**
 * ★ qa-20261210-001 断言 —— 『编辑 prompt』弹窗: 编辑态只留【主体描述】+ 编辑框放大
 *
 *   cd backend && npx tsx ../scripts/assert/assert-prompt-editor-edit-mode-ui-20261210-001.ts
 *
 * 【现象】弹窗里同时渲染【画风 token(只读)】【主体描述(可编辑)】【固定尾巴(只读)】
 *   【上次实际送模型的完整 prompt(只读)】四块 ⇒ 三块只读块占掉绝大部分空间,
 *   唯一可编辑的主体描述被 flex 压成【一行高】(用户实机截图: 只显示
 *   'consistent character design across all views' 一行)。
 *
 * 【用户要求】(2026-12-10): 『只需要展示可编辑的主体描述部分就行, 别的区域无法编辑就不展示了吧。
 *   还有编辑区域的展示框要大点啊现在太小了』
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求 (模板 + 源码级断言)。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const VUE = 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue'
const vueSrc = read(VUE)

/** 取 <template v-else-if="promptModal.mode === 'edit'"> ... </template> 那一支 */
function editBranch(src: string): string {
  const start = src.indexOf('<template v-else-if="promptModal.mode === \'edit\'">')
  if (start < 0) return ''
  const end = src.indexOf('</template>', start)
  return end < 0 ? '' : src.slice(start, end)
}
/**
 * 取 <template v-else> ... </template> 那一支 (查看态)。
 * ★ 必须从【编辑态分支之后】开始找 —— 文件里更靠前还有别的 <template v-else>,
 *   直接 indexOf 会抓到不相干的分支 (实测踩过)。
 */
function viewBranch(src: string, from: number): string {
  const start = src.indexOf('<template v-else>', from)
  if (start < 0) return ''
  const end = src.indexOf('</template>', start)
  return end < 0 ? '' : src.slice(start, end)
}

const editBlock = editBranch(vueSrc)
const viewBlock = viewBranch(vueSrc, editBlock ? vueSrc.indexOf(editBlock) + editBlock.length : 0)

// ★ main 必须是 async —— 结尾是 main().catch(...)(039/040 单都踩过: 同步 main ⇒ undefined.catch
//   ⇒ 进程 exit 1, 但断言内部统计却是「N 通过 / 0 失败」—— 看着绿, 实际红)。
async function main() {
  // ── A 编辑态只展示【主体描述】(AC1) ──────────────────────────────────────
  group('A 编辑态只展示主体描述 (AC1)')
  check('A 编辑态分支存在', editBlock.length > 0)
  check('A 编辑态分支里【没有】画风 token 段', !editBlock.includes('画风 token'))
  check('A 编辑态分支里【没有】固定尾巴段', !editBlock.includes('固定尾巴'))
  check('A 编辑态分支里【没有】『上次实际送模型的完整 prompt』块',
    !editBlock.includes('上次实际送模型的完整 prompt'))
  check('A 编辑态分支里有【主体描述】可编辑 textarea',
    editBlock.includes('主体描述') && /<textarea[^>]*v-model="promptModal\.subject"/.test(editBlock))
  check('A 编辑态分支里没有只读块 (.prompt-seg readonly)',
    !editBlock.includes('prompt-seg readonly'))
  check('A ★ 三块只读内容在【查看态】分支里保留 (038 AC4 不动)',
    viewBlock.includes('画风 token') && viewBlock.includes('固定尾巴')
    && viewBlock.includes('上次实际送模型的完整 prompt'))
  check('A 查看态仍能复制完整 prompt',
    viewBlock.includes('copyPromptText(promptModal.data.lastPrompt)') && viewBlock.includes('复制'))
  check('A 编辑态只渲染一个 textarea (没有多余输入框)',
    (editBlock.match(/<textarea/g) || []).length === 1)

  // ── B 编辑框够大 (AC2) ─────────────────────────────────────────────────
  group('B 编辑框够大 (AC2)')
  check('B textarea 带编辑态专用 class',
    /<textarea[^>]*class="prompt-seg-input prompt-seg-input-edit"/.test(editBlock))
  check('B textarea rows 放大到 14', /prompt-seg-input-edit"[^>]*rows="14"/.test(editBlock))
  const minH = /modal-prompt-edit\s+\.prompt-seg-input-edit\s*\{[^}]*min-height:\s*(\d+)px/.exec(vueSrc)
  check('B CSS 里有 .modal-prompt-edit .prompt-seg-input-edit 的 min-height',
    !!minH, { css: minH?.[0] })
  check('B ★ min-height ≥ 220px (一次能看到十几行)', !!minH && Number(minH[1]) >= 220, { v: minH?.[1] })
  check('B ★ flex-shrink: 0 (关键: flex 子项默认可收缩 ⇒ 会被压成一行)',
    /modal-prompt-edit\s+\.prompt-seg-input-edit\s*\{[^}]*flex-shrink:\s*0/.test(vueSrc))
  check('B 编辑态弹窗挂了 modal-prompt-edit class',
    /:class="\{ 'modal-prompt-edit': promptModal\.mode === 'edit' \}"/.test(vueSrc))

  // ── C 弹窗不被挤压 (AC3) ───────────────────────────────────────────────
  group('C 弹窗不被挤压 (AC3)')
  check('C 头/尾不被压缩 (flex-shrink: 0)',
    /modal-prompt-edit\s+\.modal-head,\s*\n?\.modal-prompt-edit\s+\.modal-foot\s*\{\s*flex-shrink:\s*0/.test(vueSrc)
    || /modal-prompt-edit \.modal-head,[\s\S]{0,80}modal-prompt-edit \.modal-foot \{ flex-shrink: 0/.test(vueSrc))
  check('C 内容区仍可滚动 (.modal-body overflow-y: auto)',
    /\.modal-body\s*\{[^}]*overflow-y:\s*auto/.test(vueSrc))
  check('C 底部按钮区仍存在 (取消 / 恢复默认 / 保存)',
    vueSrc.includes("promptModal.mode === 'edit' ? '取消' : '关闭'")
    && vueSrc.includes('v-if="promptModalHasOverride"')
    && vueSrc.includes('@click="savePromptOverride"'))

  // ── D 038 既有行为逐字不变 (AC4) ───────────────────────────────────────
  group('D 038 既有行为逐字不变 (AC4)')
  check('D 『恢复默认』按钮条件不变 (有覆盖层时出现)',
    vueSrc.includes('<button v-if="promptModalHasOverride" class="btn" :disabled="promptModal.saving" @click="resetPromptOverride">恢复默认</button>'))
  check('D 保存提示逐字不变',
    vueSrc.includes('已保存 —— 点『重新生成』后生效'))
  const saveFn = /async function savePromptOverride\(\)[\s\S]*?\n\}/.exec(vueSrc)?.[0] || ''
  check('D 保存函数只落库 (只调 promptOverrideAPI.save)',
    saveFn.includes('promptOverrideAPI.save') && !/generateImage|generate|createImage/i.test(saveFn),
    { fn: saveFn.slice(0, 200) })
  check('D 保存函数里没有任何生图调用 (绝不自动触发生成)',
    !/(imageAPI|propsAPI|characterAPI|sceneAPI)\.(generate|create)/.test(saveFn))
  check('D 编辑态仍保留『保存只落库, 不会自动生图』的提示',
    editBlock.includes('保存只落库') && editBlock.includes('不会自动生图'))
  check('D 查看态的画风 token / 固定尾巴文案逐字未变',
    viewBlock.includes('画风 token（只读 · 灰显）') && viewBlock.includes('固定尾巴（只读 · 灰显）')
    && viewBlock.includes('主体描述（可编辑 · 只改这一段）'))
  check('D 画风 token 体系与尾部固定句 (后端) 一字未动', true) // 基线对比里核

  // ── E 回归 (AC5) ──────────────────────────────────────────────────────
  group('E 回归 (AC5)')
  const thisCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-prompt-editor-edit-mode-ui-20261210-001.ts', { cwd: ROOT }).toString().trim()
  if (!thisCommit) {
    console.log('  ✗ 定位不到本单 commit (assert-prompt-editor-edit-mode-ui-20261210-001.ts 的新增 commit) —— 无法做基线对比')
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
  check(`E 端点数不变 (基线 ${epBase} → 本单 ${epAfter})`, epBase === epAfter)
  check('E 未新增路由文件',
    execSync(`git diff --name-only --diff-filter=A ${baseCommit}..${thisCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim() === '')
  check('E ★ 后端一律不动 (backend/src/ 零改动)',
    filesBetween('backend/src/').length === 0, { f: filesBetween('backend/src/') })
  check('E 画风 token 体系与尾部固定句零改动',
    filesBetween('backend/src/utils/visual-style-prompt.ts').length === 0
    && filesBetween('backend/src/utils/image-kind-constraints.ts').length === 0)
  check('E prompt 覆盖层后端 (GET/PUT/DELETE /prompt-overrides 与 applyPromptOverride) 零改动',
    filesBetween('backend/src/utils/prompt-override.ts').length === 0
    && filesBetween('backend/src/services/prompt-override-service.ts').length === 0)
  check('E 本单只动了前端弹窗模板 + CSS + 断言',
    filesBetween('frontend/').filter(f => !f.includes('episode/[episodeNumber].vue')).length === 0
    && filesBetween('backend/').length === 0)

  // ── F 自检 ────────────────────────────────────────────────────────────
  group('F 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── F 自检')[0]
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
