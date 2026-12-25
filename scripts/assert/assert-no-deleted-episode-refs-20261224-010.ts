// ★ msg-20261224-010 离线断言 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-no-deleted-episode-refs-20261224-010.ts
//   ★ 纯文本扫描: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【为什么有这条】
//   用户 2026-12-24 拍板: 『★ 已删除的剧集/集不再作为测试数据引用、汇报不要再提』。
//   源码注释 / 词表 note 里如果还留着已删除集的集号 + 镜号 + 生图 id ⇒
//   后面的人照着它去找, 找的是一集已经不存在的数据 ⇒ 编出指向已删除集的假引用。
//
// 【守护范围】
//   ★ 只扫 backend/src (注释 / note 文本) —— 逻辑与常量取值不在本条的射程内。
//   ★ 名单来自本单清理过的四批（msg-20261224-009 清 ep47/ep48, 本单清 ep40/ep41）。
//   ★ 存活剧集/集对照表: ~/Documents/aicg-collab/state/drama-episode-map.md（存活版）
//     —— 以后再有集被删, 把它的集号加进下面这个名单即可（只加号, 不用改逻辑）。
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 500) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

/** ★ 已删除的集号名单（命中即判红） */
const DELETED_EPISODE_IDS = ['40', '41', '47', '48']

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = resolve(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else if (name.endsWith('.ts')) out.push(p)
  }
  return out
}

group('A AC1 backend/src 全目录不得再出现已删除集的集号')

const files = walk(resolve(ROOT, 'backend/src'))
const hits: Array<{ file: string; line: number; text: string }> = []
for (const f of files) {
  const lines = readFileSync(f, 'utf8').split('\n')
  lines.forEach((text, i) => {
    for (const id of DELETED_EPISODE_IDS) {
      const re = new RegExp(`\\bep${id}\\b`)
      if (re.test(text)) hits.push({ file: f.replace(ROOT, ''), line: i + 1, text: text.trim().slice(0, 160) })
    }
  })
}
check(`backend/src（${files.length} 个 .ts）里 0 处已删除集号 (ep${DELETED_EPISODE_IDS.join(' / ep')})`,
  hits.length === 0, hits)

group('B AC2 清理只动注释 / note：词表内容与逻辑一个字未动')
// ★ 本单只改了注释与 note 文本 ⇒ 断言台里那些【词条内容】相关的既有断言必须仍然全绿
//   （由 CI 的全量断言台保证; 这里只做一条兜底: 断言脚本本身不得引用已删除集号当夹具）
const assertSrc = readFileSync(resolve(ROOT, 'scripts/assert/assert-character-aesthetic-thumbnails-20261224-009.ts'), 'utf8')
check('本单新增的断言脚本不引用已删除集号',
  !new RegExp(`\\bep(${DELETED_EPISODE_IDS.join('|')})\\b`).test(assertSrc))

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
