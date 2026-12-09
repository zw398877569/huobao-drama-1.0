// ★ msg-20261208-038 运行时断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-prompt-override-038-runtime.ts
//   ★ 与主断言的区别: 这里【真的跑一遍服务层】(临时 sqlite 库) ⇒ 能证明
//     「写覆盖层不会触发生图 / 不产生任何生成记录」这类只能靠运行时计数断言的 AC。
//   ★ 零生产库写入: DB_PATH 指向 os.tmpdir() 下的临时库, 跑完自动删除。
import { existsSync, readFileSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC = join(ROOT, 'backend/src')
const DB_FILE = join(tmpdir(), `aicg-038-runtime-${process.pid}.db`)
// ★ 必须在 import db 之前设置 (ESM import 会被提升) —— 动态 import 绕开这个坑。
process.env.DB_PATH = DB_FILE

/** ★ 生产 fixture (道具 876 的真实 prompt) —— 写在文件里, 不连生产库 */
const FIXTURE_PROP = '1960s Shaw Brothers Hong Kong studio film still, warm tungsten stage lighting, deep amber and crimson palette, heavy 35mm film grain, faded washed-out color, light leaks and film scratches, strong chiaroscuro shadows, painted studio set depth, aged archival film print texture, melodramatic period costume drama cinematography, An antique tarnished bronze hand mirror, mottled oxidized patina, darkened reflective surface, resting on a rough wooden table, angled toward a lattice window, dim amber oil-lamp reflections rippling across the metal, cinematic still, dramatic tension, artistic composition'

async function main() {
  console.log(`[运行时] 临时库: ${DB_FILE}`)
  const { db, schema } = await import(`${SRC}/db/index.js`)
  // ★ better-sqlite3 在 backend/node_modules 下 —— 必须用绝对路径 import (脚本在 scripts/assert, 解析不到)
  const Database = (await import(`${ROOT}/backend/node_modules/better-sqlite3/lib/index.js`)).default
  const svc = await import(`${SRC}/services/prompt-override-service.js`)

  const ts = new Date().toISOString()
  const raw = new Database(DB_FILE)
  raw.prepare(`INSERT OR REPLACE INTO dramas (id, title, style, created_at, updated_at) VALUES (?,?,?,?,?)`).run(9001, 'T', 'shaw', ts, ts)
  raw.prepare(`INSERT OR REPLACE INTO props (id, drama_id, name, description, prompt, created_at, updated_at) VALUES (?,?,?,?,?,?,?)`).run(9001, 9001, 'm', 'd', 'p', ts, ts)
  raw.prepare(`INSERT OR REPLACE INTO image_generations (id, drama_id, prop_id, prompt, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?)`).run(9001, 9001, 9001, FIXTURE_PROP, 'completed', ts, ts)

  const view = svc.buildPromptOverrideView('prop', 9001)
  check('读取接口返回上次实际送模型的 prompt (= image_generations.prompt)', view.lastPrompt === FIXTURE_PROP)
  check('读取接口返回当前生效的主体描述', view.effectiveSubject === view.segments.subject && view.segments.subject.includes('hand mirror'))
  check('读取接口拆出画风 token 段', view.segments.tokens.includes('Shaw Brothers'))
  check('读取接口拆出固定尾巴段', view.segments.tail.includes('cinematic still'))
  check('初始没有覆盖层', view.hasOverride === false)

  // ★ 写覆盖层 —— 这里数生成记录条数 (证明【不触发生图 / 不产生任何生成记录】)
  const genCountBefore = db.select().from(schema.imageGenerations).all().length
  svc.setPromptOverride('prop', 9001, 9001, 'MY CUSTOM SUBJECT')
  const genCountAfter = db.select().from(schema.imageGenerations).all().length
  check('写覆盖层后生成记录条数不变 (不产生任何生成记录)',
    genCountBefore === 1 && genCountAfter === 1, { genCountBefore, genCountAfter })
  check('写覆盖层后 props 表的原始 prompt 列一字未改',
    (db.select().from(schema.props).all()[0] as any).prompt === 'p')

  const applied = svc.applyPromptOverride('prop', 9001, 'shaw', FIXTURE_PROP)
  check('覆盖层生效: 画风 token 仍在最前', applied.startsWith(view.segments.tokens))
  check('覆盖层生效: 主体段被替换', applied.includes('MY CUSTOM SUBJECT') && !applied.includes(view.segments.subject))
  check('覆盖层生效: 固定尾巴仍在最后', applied.endsWith(view.segments.tail))

  svc.clearPromptOverride('prop', 9001)
  check('恢复默认 ⇒ 送模型的 prompt 与改动前逐字相同',
    svc.applyPromptOverride('prop', 9001, 'shaw', FIXTURE_PROP) === FIXTURE_PROP)
  check('恢复默认后覆盖层为空', svc.getPromptOverride('prop', 9001) === null)

  // ── 自检 ────────────────────────────────────────────────────────────────
  check('★ 只用临时库 (DB_PATH 在 tmpdir 下)', DB_FILE.startsWith(tmpdir()))
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── 自检')[0]
  check('本脚本零 HTTP (无 fetch/axios/ofetch)', !/\bfetch\(|axios|ofetch/.test(selfBody))
  check('本脚本零生图调用', !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfBody))
  check('本脚本只连临时库 (没碰生产 DB_PATH)',
    !/\/Users\/mac\/aicg1\.0/.test(selfBody) && !/192\.168\.3\.16/.test(selfBody))

  raw.close()
  for (const suffix of ['', '-wal', '-shm']) {
    const f = `${DB_FILE}${suffix}`
    if (existsSync(f)) { try { unlinkSync(f) } catch { /* 删不掉就算了 (临时文件) */ } }
  }
  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
