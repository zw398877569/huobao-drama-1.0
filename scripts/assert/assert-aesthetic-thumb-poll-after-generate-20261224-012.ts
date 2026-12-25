// ★ msg-20261224-012 离线断言 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-aesthetic-thumb-poll-after-generate-20261224-012.ts
//   ★ 纯源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】(AC5)
//   ① onGenerateAestheticThumbs 之后会触发轮询/重拉（源码级核对）
//   ② 轮询有间隔与上限（3s 一次、最多 5 分钟）—— 不许无限轮询
//   ③ 失败 / 未完成态有独立展示分支（与『生成中』『待生成』区分开）+ 显式重试入口
//   ④ 轮询路径里【没有】第二次调生成接口（防重复扣费）
//   ⑤ 009 / 011 的既有断言保持绿（由 CI 全量台保证）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 300) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
const PAGE = 'frontend/app/pages/drama/[id]/index.vue'
const COMP = 'frontend/app/composables/useCharacterAesthetics.ts'
const pageSrc = readSrc(PAGE)
const compSrc = readSrc(COMP)

/** 取某个函数体（从函数名到下一个同缩进的顶层声明） */
function fnBody(src: string, name: string): string {
  const i = src.indexOf(`function ${name}(`)
  if (i < 0) return ''
  const rest = src.slice(i)
  const m = /\n(?:async )?function [A-Za-z0-9_]+\(/g
  let end = rest.length
  let hit
  while ((hit = m.exec(rest))) {
    if (hit.index > 0) { end = hit.index; break }
  }
  return rest.slice(0, end)
}

// ══════════════════════════════════════════════════════════════════════════
// [A] ① 生成后触发轮询/重拉
// ══════════════════════════════════════════════════════════════════════════
group('A ① 生成排队成功后自动轮询出图')

const onGenerate = fnBody(pageSrc, 'onGenerateAestheticThumbs')
check('① onGenerateAestheticThumbs 里调用了 startAestheticThumbPolling()',
  onGenerate.includes('startAestheticThumbPolling()'), onGenerate.slice(0, 120))
check('① 页面确实从 composable 取了 startAestheticThumbPolling',
  pageSrc.includes('startAestheticThumbPolling') && pageSrc.includes('useCharacterAesthetics()'))
check('① composable 里 startAestheticThumbPolling 真正去拉列表（loadAestheticThumbs）',
  fnBody(compSrc, 'startAestheticThumbPolling').includes('loadAestheticThumbs()'))
check('① 生成前把状态置为 generating（格子显示『生成中…』而不是『待生成』）',
  onGenerate.includes("setAestheticThumbsPhase('generating')"))

// ══════════════════════════════════════════════════════════════════════════
// [B] ② 轮询有间隔与上限
// ══════════════════════════════════════════════════════════════════════════
group('B ② 轮询有间隔与上限（不许无限轮询）')

const pollBody = fnBody(compSrc, 'startAestheticThumbPolling')
check('② 轮询间隔 = 3s (AESTHETIC_POLL_INTERVAL_MS = 3000)',
  compSrc.includes('export const AESTHETIC_POLL_INTERVAL_MS = 3000'))
check('② 轮询上限 = 5 分钟 (AESTHETIC_POLL_MAX_MS = 5 * 60 * 1000)',
  compSrc.includes('export const AESTHETIC_POLL_MAX_MS = 5 * 60 * 1000'))
check('② 轮询用 setTimeout(tick, AESTHETIC_POLL_INTERVAL_MS) ⇒ 有间隔（不是死循环）',
  pollBody.includes('setTimeout(tick, AESTHETIC_POLL_INTERVAL_MS)'))
check('② 超过上限就停（Date.now() - 起点 >= MAX ⇒ 停）',
  pollBody.includes('AESTHETIC_POLL_MAX_MS') && pollBody.includes('stopAestheticThumbPolling()'))
check('② 齐了就停（ready >= 期望张数 ⇒ 停）',
  pollBody.includes('expectedAestheticThumbCount()') && pollBody.includes("aestheticThumbsPhase.value = 'ready'"))
check('② 页面卸载时停掉轮询（不在后台一直轮询）',
  pageSrc.includes('onBeforeUnmount') && pageSrc.includes('stopAestheticThumbPolling()'))

// ══════════════════════════════════════════════════════════════════════════
// [C] ③ 失败 / 未完成态独立展示 + 显式重试
// ══════════════════════════════════════════════════════════════════════════
group('C ③ 生成中 / 未完成 / 待生成 三态区分 + 显式重试入口')

check('③ 格子占位文案有三态（生成中 / 未完成 / 待生成）',
  pageSrc.includes("'生成中") && pageSrc.includes("'未完成'") && pageSrc.includes("'待生成'"))
check('③ 『生成中…』带已就绪张数', pageSrc.includes('${ready}/${total}'))
check('③ 未完成 / 失败有独立提示分支（timeout 与 failed）',
  pageSrc.includes("aestheticThumbsPhase === 'timeout'") && pageSrc.includes("aestheticThumbsPhase === 'failed'"))
check('③ 有显式重试入口（重试按钮 + 文案）',
  pageSrc.includes('重试生成 12 张实例图（会扣费）'))
check('③ 生成按钮在『生成中 / 轮询中』禁用（防连点）',
  pageSrc.includes(':disabled="aestheticThumbsBusy"'))

// ══════════════════════════════════════════════════════════════════════════
// [D] ④ 轮询路径里没有第二次调生成接口（防重复扣费）
// ══════════════════════════════════════════════════════════════════════════
group('D ④ 轮询路径不碰生成接口（防重复扣费）')

check('④ 轮询函数体里【没有】调用生成接口',
  !pollBody.includes('generateAestheticThumbnails') && !pollBody.includes('generateThumbnails'),
  pollBody.slice(0, 160))
check('④ 轮询只拉列表（GET /images?image_type=aesthetic_thumbnail）',
  fnBody(compSrc, 'loadAestheticThumbs').includes("image_type: 'aesthetic_thumbnail'"))
check('④ 生成入口在忙碌时直接 return（轮询中不会二次调生成）',
  onGenerate.includes('if (aestheticThumbsBusy.value) return'))
check('④ 生成接口只有一个调用点（页面里 onGenerateAestheticThumbs 一处）',
  (pageSrc.match(/generateAestheticThumbnails\(\)/g) || []).length === 1)

// ══════════════════════════════════════════════════════════════════════════
// [E] ⑤ 刷新页面仍是兜底（不许退化）+ 既有功能没动
// ══════════════════════════════════════════════════════════════════════════
group('E ⑤ 刷新页面兜底仍可用 + 既有功能没动')

// ★ 013 追加后 onMounted 变成多行块（多了 Esc 监听）⇒ 改成正则匹配, 不再锁死单行写法
check('⑤ 页面挂载时仍会拉一次实例图列表（刷新页面 = 兜底路径）',
  /onMounted\(\(\)\s*=>\s*\{[\s\S]{0,260}loadAestheticThumbs\(\)/.test(pageSrc))
// ★ msg-20261225-019: 档位表扩到 6 档 ⇒ 实例图 8 → 12 张 ⇒ 按钮文案同步 (019 改的, 口径不变)
check('⑤ 既有生成按钮文案一字未改 (019: 12 张 / 6 档)',
  pageSrc.includes('生成 12 张实例图（6 档 × 男女 · 会扣费）'))
check('⑤ 011 的弹窗结构没动（两个入口 + 可滚层 + 4 列 × 2 行）',
  pageSrc.includes('@click="openEditStyle"') && pageSrc.includes('@click="openEditAesthetic"')
  && pageSrc.includes('grid-template-columns: repeat(4, 1fr)') && pageSrc.includes('overflow-y: auto'))

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
