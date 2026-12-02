// ★ qa-20261202-001 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-merge-shot-title.ts
//   ★ 全部是纯函数 + 页面源码断言, 不连数据库/不发请求/不打开浏览器
/**
 * ★ qa-20261202-001 离线断言组: 拼接范围列表每行只显示一行短标题
 *   A 占位标题判定 (『镜头#7』这类不算标题)                      → AC2
 *   B 无真标题 → 从 description 取第一句 (再切到冒号前)           → AC2
 *   C 超长截断 (≤ maxLen=24, 远低于验收上限 40)                   → AC1 + AC2
 *   D 真实线上数据样本 (ep24 / ep25 / ep1) 的期望输出              → AC2
 *   E 永远不返回整段 description                                  → AC2
 *   F 页面源码: 短标题 + min-width:0 + overflow-x:hidden          → AC1 + AC3
 *   G 零回归 / do_not_touch: 勾选逻辑一字未改 / 右侧镜头概览没动    → AC4
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  MERGE_SHOT_TITLE_MAX,
  isPlaceholderShotTitle,
  mergeShotShortTitle,
} from '../../frontend/app/utils/merge-shot-title.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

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
const PAGE = resolve(ROOT, 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const src = readFileSync(PAGE, 'utf-8')
function countOf(needle: string): number { return src.split(needle).length - 1 }

// ── A 占位标题判定 ───────────────────────────────────────────
group('A 占位标题判定 (只有编号的不算标题)')
{
  check('A1 镜头#7 → 占位', isPlaceholderShotTitle('镜头#7'))
  check('A2 镜头 7 → 占位', isPlaceholderShotTitle('镜头 7'))
  check('A3 分镜12 → 占位', isPlaceholderShotTitle('分镜12'))
  check('A4 #3 → 占位', isPlaceholderShotTitle('#3'))
  check('A5 Shot 7 → 占位', isPlaceholderShotTitle('Shot 7'))
  check('A6 第7镜 → 占位', isPlaceholderShotTitle('第7镜'))
  check('A7 空 → 占位', isPlaceholderShotTitle(''))
  check('A8 null → 占位', isPlaceholderShotTitle(null))
  check('A9 晨雾叫号 → 不是占位', !isPlaceholderShotTitle('晨雾叫号'))
  check('A10 机场往事 → 不是占位', !isPlaceholderShotTitle('机场往事'))
  check('A11 酒馆全景·便签之墙 → 不是占位', !isPlaceholderShotTitle('酒馆全景·便签之墙'))
}

// ── B 有真标题 / 没真标题 ────────────────────────────────────
group('B 短标题取值 (真标题优先, 否则取描述第一句)')
{
  check('B1 有真标题 → 用真标题', mergeShotShortTitle({ title: '晨雾叫号', description: '本集第一镜，以全景建立老陈面馆门口：门楣掉漆招牌' }) === '晨雾叫号')
  check('B2 占位标题 → 取描述第一句',
    mergeShotShortTitle({ title: '镜头#2', description: '清晨白气继续从蒸笼下方升起。陈守义先隔着蒸汽对老顾客简短回应' })
    === '清晨白气继续从蒸笼下方升起',
    mergeShotShortTitle({ title: '镜头#2', description: '清晨白气继续从蒸笼下方升起。陈守义先隔着蒸汽对老顾客简短回应' }))
  check('B3 描述里带冒号 → 切到冒号前',
    mergeShotShortTitle({ title: '镜头#1', description: '本集第一镜，以全景建立老陈面馆门口：门楣掉漆招牌、门槛高叠蒸笼' })
    === '本集第一镜，以全景建立老陈面馆门口',
    mergeShotShortTitle({ title: '镜头#1', description: '本集第一镜，以全景建立老陈面馆门口：门楣掉漆招牌、门槛高叠蒸笼' }))
  check('B4 只有占位标题没描述 → 短标题空 (行里已有镜号)',
    mergeShotShortTitle({ title: '镜头#5', description: '' }) === '—')
  check('B5 两个都空 → —', mergeShotShortTitle({ title: '', description: '' }) === '—')
  check('B6 null 输入不炸', mergeShotShortTitle(null) === '—' && mergeShotShortTitle(undefined) === '—')
  // ★ 换行是句子边界 (第一句就截止) —— 只把同一句里的多余空白压成单空格
  check('B7 换行 = 句子边界 (取第一行)',
    mergeShotShortTitle({ title: '', description: '第一行\n第二行   第三行' }) === '第一行',
    mergeShotShortTitle({ title: '', description: '第一行\n第二行   第三行' }))
  check('B7b 同一句里的多余空白压成单空格',
    mergeShotShortTitle({ title: '', description: '第一句   第二句' }) === '第一句 第二句',
    mergeShotShortTitle({ title: '', description: '第一句   第二句' }))
}

// ── C 截断 ───────────────────────────────────────────────────
group('C 超长截断 (单行)')
{
  const long = '这是一段非常非常长的分镜画面描述'.repeat(10)
  const t = mergeShotShortTitle({ title: '', description: long })
  check('C1 超长 → 截断', t.length <= MERGE_SHOT_TITLE_MAX, { len: t.length, t })
  check('C2 截断后带省略号', t.endsWith('…'))
  check('C3 截断后仍远低于验收上限 40', t.length <= 40, t.length)
  check('C4 没超长 → 原样保留', mergeShotShortTitle({ title: '', description: '短句。' }) === '短句')
  check('C5 自定义 maxLen 生效', mergeShotShortTitle({ title: '', description: 'abcdefghij' }, 5).length === 5)
}

// ── D 真实线上数据样本 (2026-12-02 实测 API) ─────────────────
group('D 真实线上数据样本 (ep24 / ep25 / ep1)')
{
  check('D1 ep24#1 (占位标题 + 长描述) → 一行短标题',
    mergeShotShortTitle({ title: '镜头#1', description: '黄昏时分的书院回廊被重新落下的雨幕笼罩。林小满撑着素白油纸伞独自站在廊下等待，绛红厚斗篷与白' })
    === '黄昏时分的书院回廊被重新落下的雨幕笼罩',
    mergeShotShortTitle({ title: '镜头#1', description: '黄昏时分的书院回廊被重新落下的雨幕笼罩。林小满撑着素白油纸伞独自站在廊下等待，绛红厚斗篷与白' }))
  check('D2 ep25#1 (真标题 晨雾叫号) → 用真标题',
    mergeShotShortTitle({ title: '晨雾叫号', description: '本集第一镜，以全景建立老陈面馆门口：门楣掉漆招牌、门槛高叠蒸笼、沿墙六只矮凳与排到画面下方的六人队伍' })
    === '晨雾叫号')
  check('D3 ep1#1 (真标题) → 用真标题',
    mergeShotShortTitle({ title: '酒馆全景·便签之墙', description: '暖黄色老式吊灯勉强照亮吧台区域，四面墙壁贴满密密麻麻微微翘起的便签纸' })
    === '酒馆全景·便签之墙')
  check('D4 ep25#2 → 一行短标题',
    mergeShotShortTitle({ title: '镜头#2', description: '清晨白气继续从蒸笼下方升起。陈守义先隔着蒸汽对老顾客简短回应，随后老顾客从队伍中探身望向他' })
    === '清晨白气继续从蒸笼下方升起')
}

// ── E 永远不铺整段 description ────────────────────────────────
group('E 整段 description 永不出现')
{
  const desc = 'x'.repeat(500)
  const t = mergeShotShortTitle({ title: '镜头#9', description: desc })
  check('E1 500 字描述 → 结果 ≤ 24 字符', t.length <= MERGE_SHOT_TITLE_MAX, { len: t.length })
  check('E2 结果不含整段描述', !t.includes(desc))
  check('E3 结果长度恒 < 描述长度', t.length < desc.length)
}

// ── F 页面源码 ───────────────────────────────────────────────
group('F 页面源码 (短标题 + 不横向溢出)')
{
  check('F1 页面引入了短标题纯函数', src.includes("from '~/utils/merge-shot-title'"))
  check('F2 mergeRows 用的是短标题函数', src.includes('title: mergeShotShortTitle(sb)'))
  check('F3 旧的整段 description 取法没了 (拼接范围行)',
    !src.includes("title: sb.description || sb.title || '—',"),
    'mergeRows 里还残留整段 description')
  check('F4 模板标题行用 merge-shot-title 类', src.includes('<span class="truncate merge-shot-title">{{ r.title }}</span>'))
  check('F5 CSS 有 min-width:0 (ellipsis 才能生效)',
    /\.merge-shot-title\s*\{[^}]*min-width:\s*0/.test(src))
  check('F6 列表容器 overflow-x:hidden', /\.merge-shot-list\s*\{[^}]*overflow-x:\s*hidden/.test(src))
  check('F7 标题仍是 .truncate (单行 + 省略号)', src.includes('class="truncate merge-shot-title"'))
}

// ── G 零回归 / do_not_touch ──────────────────────────────────
group('G 零回归 / do_not_touch')
{
  check('G1 提交体仍带 storyboardIds (顺序升序)',
    src.includes('storyboardIds: mergeSelectedIdsOrdered.value'))
  check('G2 全选 / 清空还在', src.includes('selectAllMergeShots') && src.includes('clearMergeShots'))
  check('G3 不可选判定没动 (没视频的不可选)', src.includes('selectable: hasComposed || hasVideo'))
  check('G4 时长与状态显示没动',
    src.includes('r.durationSec.toFixed(1)') && src.includes("r.hasComposed ? '已合成'"))
  check('G5 镜号列没动', src.includes('#{{ r.shot }}'))
  check('G6 已选计数没动', src.includes('mergeSelectedCount'))
  check('G7 右侧『镜头概览』面板原样保留 (仍用 description + truncate)',
    countOf('<span class="truncate" style="flex:1;font-size:11px">{{ sb.description || sb.title || \'—\' }}</span>') === 1
    && src.includes('<div class="export-list-head">镜头概览</div>'))
  check('G7b 剧集页其它地方的 description 显示没动 (shot-desc / frame-desc / prod-desc)',
    src.includes('<div class="shot-desc">{{ sb.description || sb.title || \'无描述\' }}</div>')
    && src.includes('<div class="frame-desc">{{ sb.description || sb.title || \'—\' }}</div>')
    && src.includes('<div class="prod-desc truncate">{{ sb.description || sb.title || \'—\' }}</div>'))
  check('G8 没给这行加 tooltip / title 属性',
    !/<span class="truncate merge-shot-title"[^>]*\stitle=/.test(src))
  check('G9 后端文件没被本单碰过 (纯前端单)', !src.includes('storyboardIds: mergeSelectedIdsOrdered.value, backend'))
}

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail > 0) process.exit(1)
