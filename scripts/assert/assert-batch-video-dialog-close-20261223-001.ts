// ★ [piweb] msg-20261223-001 离线断言
//   cd backend && npx tsx ../scripts/assert/assert-batch-video-dialog-close-20261223-001.ts
//
// 现象（2026-12-23 实机截图）: 批量视频弹窗点「确认生成」后不关闭 ——
//   因为父组件 `await batchVideos(...)` 之后才关窗, 而批量是串行提交+间隔+每镜生成,
//   整批跑完前弹窗一直显示"生成中…"，取消按钮还被禁用（用户以为卡死）。
// 修法:
//   A 点确认 ⇒ 立刻关窗; 批量在后台继续（void + catch + finally）
//   B 进度改到工作台顶部芯片（batchVideoProgress）
//   C 弹窗关闭时复位 running（否则下次打开仍显示"生成中…"）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const PAGE = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const DIALOG = read('frontend/app/components/BatchVideoConfirmDialog.vue')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 点确认即关窗]')
{
  const fn = PAGE.slice(PAGE.indexOf('function onBatchVideoConfirm'), PAGE.indexOf('function onBatchVideoConfirm') + 1800)
  check('★ 关窗在 batchVideos 之前（不再 await 后才关）', /batchVideoDialogOpen\.value = false\s*\n\s*batchVideoProgress\.value = \{ submitted: 0/.test(fn))
  // 只查【代码行】（注释里提到 await batchVideos 是解释背景, 不算回归）
  const codeLines = fn.split('\n').filter(l => !l.trim().startsWith('//'))
  check('不再有 await batchVideos（改成 void 后台跑）', !codeLines.some(l => /await batchVideos\(/.test(l)) && /void batchVideos\(/.test(fn))
  check('后台失败有 toast 兜底', /catch\(\(e: any\) => \{\s*\n\s*toast\.error\(`批量生成视频失败/.test(fn))
  check('结束时清理进度', /finally\(\(\) => \{\s*\n\s*batchVideoProgress\.value = null/.test(fn))
}

console.log('\n[B 顶部进度芯片]')
{
  check('★ 工作台状态条有"批量视频提交中 N/M"', /批量视频提交中 \{\{ batchVideoProgress\.submitted \}\}\/\{\{ batchVideoProgress\.total \}\}/.test(PAGE))
  check('芯片只在有进度时显示', /v-if="batchVideoProgress"/.test(PAGE))
}

console.log('\n[C 弹窗关闭复位]')
{
  check('★ watch(show) 关闭分支复位 running', /if \(!v\) \{ running\.value = false; return \}/.test(DIALOG))
  check('打开分支仍复位 running', /running\.value = false\n\s*localConfigId\.value = initialConfigId\.value/.test(DIALOG))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
