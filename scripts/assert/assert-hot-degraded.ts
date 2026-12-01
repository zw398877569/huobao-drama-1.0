// ★ msg-20261201-007 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-hot-degraded.ts
//   ★ 全部是纯函数 + 源码断言, 不连数据库/不发请求/不打开浏览器
/**
 * ★ msg-20261201-007 离线断言组: 热点看板的残缺标记 + 去重条目数
 *   A 裁剪保留名单: 五个 degraded 字段原样带出 (值与上报 raw 一致)   → T1-AC1
 *   B 零回归: sources_count 一个字没变 / kept_count 仍与它严格同构    → do_not_touch + T3-AC4
 *   C 历史数据兼容: 没有 degraded 字段的 raw → 裁剪不报错、不凭空造出 → T1-AC5
 *   D 路由透出: GET /daily-hot 顶层能看到这些字段                    → T1-AC1
 *   E 页面展示: degraded 严格 true 才显示残缺提示 (正常日一字不加)    → T1-AC2 + T1-AC3
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  countKeptBySource,
  trimDailyHot,
} from '../../backend/src/services/daily-hot-trim.ts'
import { resolveItemCount } from '../../frontend/app/utils/hot-item-count.ts'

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

/** 造一份带残缺标记的 raw (11-27 那种: 8 个源全为 0) */
function makeRaw(withDegraded: boolean) {
  const raw: any = {
    date: '2026-11-27',
    generated_at: '2026-11-27T23:10:00+08:00',
    sources_count: { aico_douyin: 20, xhs_hot: 81, hot_weibo: 50, hongguo_hot_search: 40 },
    genre_stats: { tags: [{ name: 'AI漫剧', count: 12 }] },
    aicoder_cli: { douyin: [], xiaohongshu: [], bilibili: [] },
    xhs_hot: [],
    hot_search: { weibo: [], douyin: [] },
    hongguo_hot_search: { 'ai-drama': [], 'comic-drama': [] },
  }
  if (withDegraded) {
    raw.degraded = true
    raw.degraded_reasons = ['8 个源取数为 0']
    raw.failed_sources = ['xhs_hot', 'hot_weibo']
    raw.stale_sources = ['hongguo_hot_search']
    raw.source_status = { xhs_hot: 'failed', hot_weibo: 'failed', hongguo_hot_search: 'stale' }
  }
  return raw
}

// ── A 裁剪保留名单 ───────────────────────────────────────────
group('A 裁剪后五个 degraded 字段原样带出')
{
  const raw = makeRaw(true)
  const { data } = trimDailyHot(raw)
  check('A1 degraded 原样带出', data.degraded === true, data.degraded)
  check('A2 degraded_reasons 原样带出', Array.isArray(data.degraded_reasons) && data.degraded_reasons.length === 1)
  check('A3 failed_sources 原样带出', Array.isArray(data.failed_sources) && data.failed_sources.join(',') === 'xhs_hot,hot_weibo')
  check('A4 stale_sources 原样带出', Array.isArray(data.stale_sources) && data.stale_sources[0] === 'hongguo_hot_search')
  check('A5 source_status 原样带出 (对象不被递归裁)', data.source_status?.xhs_hot === 'failed')
  check('A6 值与上报 raw 一致', JSON.stringify(data.degraded_reasons) === JSON.stringify(raw.degraded_reasons))
}

// ── B 零回归 ─────────────────────────────────────────────────
group('B sources_count / kept_count 一个字没动')
{
  const raw = makeRaw(true)
  const { data } = trimDailyHot(raw)
  check('B1 sources_count 原样保留', JSON.stringify(data.sources_count) === JSON.stringify(raw.sources_count))
  check('B2 sources_count 的 key 集合没变', Object.keys(data.sources_count).join(',') === Object.keys(raw.sources_count).join(','))
  const kept = data.kept_count || countKeptBySource(data)
  check('B3 kept_count 与 sources_count 严格同构',
    Object.keys(kept).sort().join(',') === Object.keys(data.sources_count).sort().join(','),
    { kept: Object.keys(kept), src: Object.keys(data.sources_count) })
  check('B4 kept_count 的值按裁剪后数组长度算',
    kept.xhs_hot === 0 && kept.hot_weibo === 0 && kept.hongguo_hot_search === 0, kept)
}

// ── C 历史数据兼容 ───────────────────────────────────────────
group('C 历史数据 (没有 degraded 字段)')
{
  const raw = makeRaw(false)
  let err: any = null
  let data: any = null
  try { data = trimDailyHot(raw).data } catch (e: any) { err = e }
  check('C1 裁剪不报错', !err, err?.message)
  check('C2 不会凭空造出 degraded 字段', data && data.degraded === undefined)
  check('C3 前端按"没有 degraded"处理 (页面源码里是 !== true 的严格判断)',
    readFileSync(resolve(findRepoRoot(), 'frontend/app/pages/hot.vue'), 'utf-8').includes('d.degraded !== true'))
}

// ── D 路由透出 ───────────────────────────────────────────────
group('D GET /daily-hot 顶层透出')
{
  const route = readFileSync(resolve(findRepoRoot(), 'backend/src/routes/dailyHot.ts'), 'utf-8')
  check('D1 路由把残缺字段提到响应顶层', route.includes('PASSTHROUGH_TOP_KEYS'))
  check('D2 五个 degraded 字段都在名单里', ['degraded', 'degraded_reasons', 'failed_sources', 'stale_sources', 'source_status']
    .every(k => route.includes(`'${k}'`)))
  check('D3 字段不存在时不出现 (不凭空造)', route.includes('json[k] !== undefined'))
}

// ── E 页面展示 ───────────────────────────────────────────────
group('E 页面: 残缺提示只在该出现时出现')
{
  const page = readFileSync(resolve(findRepoRoot(), 'frontend/app/pages/hot.vue'), 'utf-8')
  check('E1 有残缺提示块', page.includes('hot-degraded'))
  check('E2 提示文案说明抓取失败', page.includes('当日抓取失败'))
  check('E3 列出失败的源', page.includes('degradedInfo.failed.join'))
  check('E4 提示块挂在 v-else (数据有的分支) → 空状态不会误显示', page.includes('v-if="degradedInfo"'))
  check('E5 空状态文案没改 (仍是"还没有 daily-hot 数据")', page.includes('还没有 daily-hot 数据 —— 等 M3 上的 daily-hot 跑完后上报上来。'))
}

// ── G 去重条目数 (T3) ───────────────────────────────────────
group('G 去重后的真实条目数 (有 unique_item_count 用去重, 没有就退回累加)')
{
  // G1 有去重数 → 用它, 标「跨源去重」
  const withUnique = resolveItemCount({ uniqueItemCount: 381, summedCount: 407 })
  check('G1 有 unique_item_count → 显示去重数', withUnique.count === 381, withUnique)
  check('G2 口径标注为跨源去重', withUnique.basis === 'unique' && withUnique.label === '跨源去重', withUnique)
  // G3 历史数据 (没有这个字段) → 退回累加口径, 不报错、不显示成 0
  const legacy = resolveItemCount({ summedCount: 407 })
  check('G3 没有 unique_item_count → 退回累加口径', legacy.count === 407 && legacy.basis === 'summed', legacy)
  check('G4 累加口径的标签是「分区累加」', legacy.label === '分区累加', legacy)
  // G5 非法值 → 退回累加 (不当 0, 也不当成去重数)
  const bad = resolveItemCount({ uniqueItemCount: 'abc' as any, summedCount: 407 })
  check('G5 非法值 → 退回累加口径', bad.count === 407 && bad.basis === 'summed', bad)
  // G6 0 是合法的去重数 (别把它当成"没有")
  const zero = resolveItemCount({ uniqueItemCount: 0, summedCount: 407 })
  check('G6 unique_item_count = 0 → 按去重数显示 0', zero.count === 0 && zero.basis === 'unique', zero)
  // G7 裁剪后必须保留 unique_item_count (跟那五个 degraded 字段走同一套保留机制)
  const raw = makeRaw(true)
  raw.unique_item_count = 381
  const trimmed = trimDailyHot(raw).data
  check('G7 裁剪后 unique_item_count 被保留', trimmed.unique_item_count === 381, trimmed.unique_item_count)
  // G8 sources_count / kept_count 的同构关系不变 (一个键都不能多)
  check('G8 kept_count 与 sources_count 仍严格同构',
    Object.keys(trimmed.kept_count || countKeptBySource(trimmed)).sort().join(',')
      === Object.keys(trimmed.sources_count).sort().join(','))
  // G9 路由顶层透出 + 页面用这个纯函数
  const route = readFileSync(resolve(findRepoRoot(), 'backend/src/routes/dailyHot.ts'), 'utf-8')
  const page = readFileSync(resolve(findRepoRoot(), 'frontend/app/pages/hot.vue'), 'utf-8')
  check('G9 GET 顶层透出 unique_item_count', route.includes("'unique_item_count'"))
  check('G10 页面用 resolveItemCount 取数 + 显示口径标签',
    page.includes('resolveItemCount') && page.includes('itemCountView.label') && page.includes('itemCountView.count'))
  check('G11 裁剪保留名单里有 unique_item_count',
    readFileSync(resolve(findRepoRoot(), 'backend/src/services/daily-hot-trim.ts'), 'utf-8')
      .includes("UNIQUE_ITEM_COUNT_KEY = 'unique_item_count'")
      && readFileSync(resolve(findRepoRoot(), 'backend/src/services/daily-hot-trim.ts'), 'utf-8')
        .includes('...DEGRADED_KEYS, UNIQUE_ITEM_COUNT_KEY]'))
}

console.log(`\n通过 ${pass} / 失败 ${fail}`)
if (fail > 0) process.exit(1)
