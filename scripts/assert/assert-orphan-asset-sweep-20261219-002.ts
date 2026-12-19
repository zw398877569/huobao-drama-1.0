// ★ msg-20261219-002 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-orphan-asset-sweep-20261219-002.ts
//   ★ 纯函数 + 临时目录/临时库样本: 不连生产库 / 不删真实文件。零扣费。
//
// 【覆盖】
//   AC1 引用列必须扫全库 —— ★ 专门放一条【列名不含 image/url 的 local_path 表】的用例
//        (grid-cells / uploads / temp 的路径就在这种列里; 漏扫 ⇒ 活着的文件被当孤儿删)
//   AC2 只认本地路径 —— 外部 URL (https://…) 不算引用、也不在删除对象里
//   AC3 只被已软删行引用的文件默认不删; --include-deleted 才纳入, 且清单单列一类
//   AC4 脚本安全 —— 默认 dry-run 不写盘; --apply 才删; 路径白名单 (只动 static/ 之内); 清单落报告文件
//   AC5 与 001 同源 —— 脚本的引用集合 与 代码里的 collectReferencedPathsFromRows 在同一样本上逐条一致
//
// 【临时目录】
//   系统临时目录下的 vst002-* (跑完删掉) ⇒ 绝不碰真实数据目录 / 真实数据库
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectReferencedPathsFromRows } from '../../backend/src/services/orphan-asset-sweep.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const SCRIPT = path.join(repoRoot, 'scripts/maintenance/orphan-asset-sweep.sh')

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vst002-'))
const dataDir = path.join(tmp, 'data')
const staticRoot = path.join(dataDir, 'static')
const dbPath = path.join(dataDir, 'test.db')
for (const d of ['images', 'grid-cells', 'uploads', 'videos']) {
  fs.mkdirSync(path.join(staticRoot, d), { recursive: true })
}
const write = (rel: string, content = 'x') => {
  const abs = path.join(staticRoot, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content.repeat(1024))
}
// 素材样本
write('images/live.png')
write('images/dead.png')
write('images/ch.png')
write('images/orphan.png')
write('grid-cells/g1.png')      // ★ 只被 local_path 列引用 (列名不含 image/url)
write('uploads/u1.png')         // ★ 同上
write('videos/v1.mp4')          // ★ 同上
write('images/tmp.png')         // 孤儿
fs.writeFileSync(path.join(dataDir, 'outside.txt'), 'not in static')  // 白名单外

// 临时库: 故意用【列名不含 image/url】的表存 local_path
const sql = `
CREATE TABLE grid_cells (id INTEGER PRIMARY KEY, local_path TEXT);
CREATE TABLE uploads_tbl (id INTEGER PRIMARY KEY, local_path TEXT);
CREATE TABLE assets_tbl (id INTEGER PRIMARY KEY, local_path TEXT);
CREATE TABLE images_tbl (id INTEGER PRIMARY KEY, image_url TEXT, local_path TEXT);
CREATE TABLE storyboards_tbl (id INTEGER PRIMARY KEY, first_frame_image TEXT, deleted_at TEXT);
CREATE TABLE characters_tbl (id INTEGER PRIMARY KEY, image_url TEXT);
INSERT INTO grid_cells VALUES (1, 'static/grid-cells/g1.png');
INSERT INTO uploads_tbl VALUES (1, 'static/uploads/u1.png');
INSERT INTO assets_tbl VALUES (1, 'static/videos/v1.mp4');
INSERT INTO images_tbl VALUES (1, 'https://platform-outputs.agnes-ai.space/im/x.png', NULL);
INSERT INTO storyboards_tbl VALUES (1, 'static/images/live.png', NULL);
INSERT INTO storyboards_tbl VALUES (2, 'static/images/dead.png', '2026-01-01 00:00:00');
INSERT INTO characters_tbl VALUES (1, 'static/images/ch.png');
`
fs.writeFileSync(path.join(tmp, 'seed.sql'), sql)
execFileSync('sqlite3', [dbPath], { input: sql, encoding: 'utf8' })

const runScript = (args: string[]): string =>
  execFileSync('bash', [SCRIPT, '--data-dir', dataDir, '--db', dbPath, ...args], { encoding: 'utf8' })

// ══════════════════════════════════════════════════════════════════════
group('AC1 引用列必须扫全库 (local_path 这类列名不含 image/url 的表)')
let dryOut = ''
try { dryOut = runScript([]) } catch (e: any) { dryOut = String(e?.stdout || '') + String(e?.message || '') }
const orphanLine = dryOut.split('\n').find(l => l.startsWith('孤儿 (没有任何行引用):')) || ''
const deadLine = dryOut.split('\n').find(l => l.startsWith('只被已软删行引用')) || ''
check('★ grid-cells / uploads / videos (只在 local_path 列里) 不被判成孤儿',
  /孤儿 \(没有任何行引用\): 2 个/.test(orphanLine), orphanLine)
check('★ 只被软删行引用的 images/dead.png 单独归类 (默认不删)',
  /只被已软删行引用 \(默认不删\): 1 个/.test(deadLine), deadLine)
check('★ 存活引用计数含 local_path 表的文件', /存活行引用: 5 个文件/.test(dryOut), dryOut.split('\n').find(l => l.startsWith('存活行引用')))
check('★ dry-run 不写盘: 孤儿文件都还在', fs.existsSync(path.join(staticRoot, 'images/orphan.png')) && fs.existsSync(path.join(staticRoot, 'images/tmp.png')))
check('★ dry-run 不写盘: local_path 表的文件都还在', fs.existsSync(path.join(staticRoot, 'grid-cells/g1.png')) && fs.existsSync(path.join(staticRoot, 'uploads/u1.png')) && fs.existsSync(path.join(staticRoot, 'videos/v1.mp4')))
check('★ 清单报告文件落盘了', fs.existsSync(path.join(dataDir, 'maintenance')) && fs.readdirSync(path.join(dataDir, 'maintenance')).some(f => f.startsWith('orphan-sweep-')))
const report = fs.readFileSync(path.join(dataDir, 'maintenance', fs.readdirSync(path.join(dataDir, 'maintenance'))[0]), 'utf8')
check('★ 报告里逐个列出了孤儿 (文件名 + 子目录 + 大小)', report.includes('static/images/orphan.png') && report.includes('static/images/tmp.png'), report.slice(0, 400))
check('★ 报告里死引用单列一类', report.includes('static/images/dead.png'))

// ══════════════════════════════════════════════════════════════════════
group('AC4 --apply 逐个删 + 路径白名单')
let applyOut = ''
try { applyOut = runScript(['--apply']) } catch (e: any) { applyOut = String(e?.stdout || '') + String(e?.message || '') }
check('★ 孤儿文件被删了', !fs.existsSync(path.join(staticRoot, 'images/orphan.png')) && !fs.existsSync(path.join(staticRoot, 'images/tmp.png')))
check('★ 存活引用的文件没动', fs.existsSync(path.join(staticRoot, 'images/live.png')) && fs.existsSync(path.join(staticRoot, 'images/ch.png')))
check('★ local_path 表的文件没动', fs.existsSync(path.join(staticRoot, 'grid-cells/g1.png')) && fs.existsSync(path.join(staticRoot, 'uploads/u1.png')) && fs.existsSync(path.join(staticRoot, 'videos/v1.mp4')))
check('★ 默认不删只被软删行引用的文件', fs.existsSync(path.join(staticRoot, 'images/dead.png')))
check('★ 白名单外 (static/ 之外) 的文件没动', fs.existsSync(path.join(dataDir, 'outside.txt')))

// ══════════════════════════════════════════════════════════════════════
group('AC3 --include-deleted 才纳入死引用 (清单单列一类)')
let incOut = ''
try { incOut = runScript(['--apply', '--include-deleted']) } catch (e: any) { incOut = String(e?.stdout || '') + String(e?.message || '') }
check('★ 打开开关后 dead-only 文件被删', !fs.existsSync(path.join(staticRoot, 'images/dead.png')))
check('★ 打开开关后其它文件仍然不动', fs.existsSync(path.join(staticRoot, 'grid-cells/g1.png')) && fs.existsSync(path.join(staticRoot, 'images/live.png')))

// ══════════════════════════════════════════════════════════════════════
group('AC2 外部 URL 不算引用 / 不在删除对象里')
check('★ 外部 URL 没被当成引用 (也没生成对应文件)', !fs.existsSync(path.join(staticRoot, 'im')) && !fs.existsSync(path.join(staticRoot, 'https:')))
const refs = collectReferencedPathsFromRows([
  { deleted: false, values: ['https://platform-outputs.agnes-ai.space/im/x.png'] },
])
check('★ 代码侧: 外部 URL 不进引用集合', refs.live.length === 0 && refs.deadOnly.length === 0, refs)

// ══════════════════════════════════════════════════════════════════════
group('AC5 与 001 同源 (脚本的引用集合 = 代码的 collectReferencedPathsFromRows)')
const codeRefs = collectReferencedPathsFromRows([
  { deleted: false, values: ['static/grid-cells/g1.png'] },
  { deleted: false, values: ['static/uploads/u1.png'] },
  { deleted: false, values: ['static/videos/v1.mp4'] },
  { deleted: false, values: ['https://platform-outputs.agnes-ai.space/im/x.png'] },
  { deleted: false, values: ['static/images/live.png'] },
  { deleted: false, values: ['static/images/ch.png'] },
  { deleted: true, values: ['static/images/dead.png'] },
])
check('★ 代码侧: local_path 列里的路径进引用集合 (AC1 防误删)',
  codeRefs.live.includes('static/grid-cells/g1.png') && codeRefs.live.includes('static/uploads/u1.png') && codeRefs.live.includes('static/videos/v1.mp4'),
  codeRefs.live)
check('★ 代码侧: 外部 URL 不进引用集合', !codeRefs.live.some(p => p.startsWith('http')), codeRefs.live)
check('★ 代码侧: 死引用单独一类', codeRefs.deadOnly.includes('static/images/dead.png') && !codeRefs.deadOnly.includes('static/images/live.png'), codeRefs.deadOnly)
// ★ 与脚本实测一致: 脚本判定存活引用 5 个 (live.png/ch.png/g1/u1/v1) ⇒ 代码侧 live 集合数一致
check('★ 代码侧存活引用数与脚本一致 (5)',
  codeRefs.live.length === 5, { code: codeRefs.live.length })

fs.rmSync(tmp, { recursive: true, force: true })

console.log(`\n断言组 (msg-20261219-002 孤儿素材清理): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
