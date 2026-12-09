// ★ qa-20261208-001 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-character-nonhuman-20260808-001.ts
//   ★ 路由级实测 (临时库 /tmp, 绝不碰生产库) + 源码静态核对: 不连生产库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1 只提交 { is_non_human } ⇒ 真落库 (true→1 / false→0), GET 回显一致
 *   AC2 不传该字段的其它 PUT (只改 name / voice_style) ⇒ 该字段保持原值, 不被误清
 *   AC3 只提交该字段时不动 voice_sample_url 等既有字段; 提交 voice_style 时既有清理逻辑仍在
 *   AC4 前端两处勾选框交互不变 (勾选即提交, 只带这一个字段)
 *   AC5 源码级: is_non_human 的写库【不在】voice_style 分支内 (防再次被嵌套回去)
 *   AC6 范围: 不改 schema / 不改 029 判定 / 不改 031 别名处理 / 不新增端点
 */
import { readFileSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  + ${name}`) }
  else { fail++; console.log(`  x ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
function stripSelfCheckRegion(src: string): string {
  const s = src.indexOf('// @self-check-' + 'ignore-start')
  const e = src.indexOf('// @self-check-' + 'ignore-end')
  if (s < 0 || e < 0 || e <= s) return src
  return src.slice(0, s) + '\n' + src.slice(e)
}
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString().trim() } catch { return '' }
}

const ROUTE_SRC = readSrc('backend/src/routes/characters.ts')
const SCHEMA_SRC = readSrc('backend/src/db/schema.ts')
const PAGE_SRC = readSrc('frontend/app/pages/characters/[id].vue')
const EPISODE_SRC = readSrc('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')

// ══════════════════════════════════════════════════════════════════════
group('AC5 源码级 (写库语句不在 voice_style 分支内)')

// 只在 PUT /characters/:id 这个 handler 里分析 (避免别处干扰)
const putStart = ROUTE_SRC.indexOf("app.put('/:id'")
const putEnd = ROUTE_SRC.indexOf("app.get('/:id/voice-params'")
const PUT_SRC = ROUTE_SRC.slice(putStart, putEnd > 0 ? putEnd : ROUTE_SRC.length)

/** 从 startIdx 处的 '{' 开始做花括号配对, 返回该块的 [起, 止] */
function blockRange(src: string, startIdx: number): [number, number] {
  const open = src.indexOf('{', startIdx)
  if (open < 0) return [-1, -1]
  let depth = 0
  for (let i = open; i < src.length; i++) {
    if (src[i] === '{') depth++
    else if (src[i] === '}') { depth--; if (depth === 0) return [open, i] }
  }
  return [open, -1]
}
const vsIdx = PUT_SRC.indexOf("if ('voice_style' in body || 'voiceStyle' in body) {")
const writeIdx = PUT_SRC.indexOf('updates.isNonHuman =')
const [bStart, bEnd] = vsIdx >= 0 ? blockRange(PUT_SRC, vsIdx) : [-1, -1]
check('PUT handler 里能找到 is_non_human 的写库语句', writeIdx > 0)
check('is_non_human 的写库【不在】voice_style 分支内 (这次洞的根因)',
  vsIdx >= 0 && writeIdx > 0 && !(writeIdx > bStart && writeIdx < bEnd))
check('voice_sample_url 的既有清理逻辑仍挂在 voice_style 分支上',
  PUT_SRC.indexOf('updates.voiceSampleUrl = null') > bStart
  && PUT_SRC.indexOf('updates.voiceSampleUrl = null') < bEnd)
check('031 的 aliases 处理仍在顶层 (没被本单挪走)',
  /if \('aliases' in body \|\| 'alias' in body\) \{[\s\S]{0,300}updates\.aliases = serializeAliases\(/.test(PUT_SRC))
check('只有用户手动勾选才会写库 (没有关键词猜测 / LLM 推断)',
  /raw === true \|\| raw === 1 \|\| raw === '1' \|\| raw === 'true'/.test(PUT_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC4 前端两处勾选框交互不变')

check('角色档案页只提交 is_non_human 一个字段',
  /characterAPI\.update\(characterId,\s*\{\s*is_non_human:\s*next\s*\}\)/.test(PAGE_SRC))
check('剧集制作页角色卡只提交 is_non_human 一个字段',
  /characterAPI\.update\(c\.id,\s*\{\s*is_non_human:\s*next\s*\}\)/.test(EPISODE_SRC))
check('角色档案页: 勾选即提交 + 失败回滚 (交互形态未改)',
  /const toggleNonHuman = async/.test(PAGE_SRC)
  && /isNonHuman\.value = prev/.test(PAGE_SRC))
check('剧集制作页: 勾选即提交 + 失败回滚 (交互形态未改)',
  /toggleCharNonHuman/.test(EPISODE_SRC))

// ══════════════════════════════════════════════════════════════════════
group('AC6 范围 (不改 schema / 不动 029 与 031 / 不新增端点)')

check('schema 没动 (is_non_human 列定义原样)',
  /isNonHuman: integer\('is_non_human', \{ mode: 'boolean' \}\)/.test(SCHEMA_SRC))
check('没有新加别的列 (本单不该出现新的 characters 列声明)',
  !/aliases: text\('aliases'\),\s*\n\s*isNonHuman/.test(SCHEMA_SRC))

// 基线对比: ★ 用【固定基线 commit】比, 不用【只看未提交改动】的写法 (026 单踩过)
// ★ qa-20261209-002: 『本单实现 commit』【写死】, 不再用 git log 去猜 ——
//   之前拿【这个断言文件自己的 git log】当锚点: 后续单子只要碰一下它 (哪怕只改 scripts/assert/ 下的文件),
//   锚点就被劫持到别人的 commit 上 ⇒ 『改动文件都在预期清单内』『没有改 031 的别名匹配逻辑』两条误报
//   (038 的 feebf031 实测把这条打红)。写死 = 永远不可能漂移。
//   ★ 万一历史被改写 (rebase/squash), 下面两道检查会【大声报错】, 而不是悄悄算错。
const OWN_COMMIT = '61a08ff07659f32dc1fa29de58383c042d57b698'
// 本单实现 commit 的提交信息里带的单号 (拼接构造, 免自匹配)
const OWN_COMMIT_SUBJECT_HINT = ['qa-2026', '1208-001'].join('')

const ownCommitExists = gitOut(`git cat-file -t ${OWN_COMMIT}`) === 'commit'
check('★ 写死的本单实现 commit 存在 (历史若被改写 ⇒ 请更新这个常量)', ownCommitExists, OWN_COMMIT)
const ownSubject = ownCommitExists ? gitOut(`git log -1 --format=%s ${OWN_COMMIT}`) : ''
check('★ 锚定到的确实是本单的实现 commit (提交信息里带本单号)',
  ownCommitExists && ownSubject.includes(OWN_COMMIT_SUBJECT_HINT), ownSubject || '(commit 不存在)')

const base = ownCommitExists ? gitOut(`git rev-parse ${OWN_COMMIT}^`) : ''
const files = ownCommitExists
  ? gitOut(`git diff --name-only ${base}..${OWN_COMMIT}`).split('\n').filter(Boolean)
  : []
function endpointCount(ref?: string): number {
  const cmd = ref
    ? `git grep -c -E "app\\.(get|post|put|patch|delete)\\(" ${ref} -- backend/src/routes/`
    : `git grep -c -E "app\\.(get|post|put|patch|delete)\\(" -- backend/src/routes/`
  const out = gitOut(cmd)
  let sum = 0
  for (const line of out.split('\n')) {
    const m = line.match(/:(\d+)$/)
    if (m) sum += Number(m[1])
  }
  return sum
}

console.log(`  . 基线 commit = ${base}`)
console.log(`  . 本单 commit = ${OWN_COMMIT.slice(0, 8)} (写死的固定 commit)`)
console.log(`  . 改动文件 = ${files.length ? files.join(', ') : '(无)'}`)
const EXPECTED = [
  'backend/src/routes/characters.ts',
  'scripts/assert/assert-character-nonhuman-20260808-001.ts',
]
/** 守护谓词 ①: 本单只动路由 + 本断言 —— 抽成函数, 便于做反向自检 (证明它真的还会红) */
function guardUnexpectedFiles(changed: string[], expected: string[]): string[] {
  return changed.filter(f => !expected.includes(f))
}
/** 守护谓词 ②: 没有改 031 的别名匹配逻辑 —— 同样抽成函数 */
function guardTouchedAliasLogic(changed: string[]): boolean {
  return changed.some(f => f.includes('character-alias') || f.includes('tts-concat'))
}
const unexpected = guardUnexpectedFiles(files, EXPECTED)
check('改动文件都在预期清单内 (只动路由 + 本断言)', unexpected.length === 0, unexpected)
check('没有改 029 的角色美学豁免判定',
  !files.some(f => f.includes('character-aesthetic-gate') || f.includes('age-anchor')))
check('没有改 031 的别名匹配逻辑', !guardTouchedAliasLogic(files))
// ★ qa-20261209-002: 反向自检 —— 这两条守护【真的还会红】(拿故意越界的文件列表喂一遍, 必须被判红),
//   防止以后有人把守护写死成永远绿。
check('★ 反向自检: 越界改动 (动了 031 的别名匹配逻辑) 会被上面两条判红',
  guardUnexpectedFiles(['backend/src/utils/character-alias.ts'], EXPECTED).length > 0
  && guardTouchedAliasLogic(['backend/src/utils/character-alias.ts']) === true)
check('★ 反向自检: 动了本单预期清单之外的文件会被『只动路由 + 本断言』判红',
  guardUnexpectedFiles(['backend/src/services/ai.ts'], EXPECTED).length > 0)
check('★ 反向自检: 本单的合法改动清单喂进去 ⇒ 两条都不报红 (守护不是写死的永远绿)',
  guardUnexpectedFiles(EXPECTED, EXPECTED).length === 0
  && guardTouchedAliasLogic(EXPECTED) === false)
check('没有改前端 (交互形态不动)',
  !files.some(f => f.startsWith('frontend/')))
check('没有改 schema / 迁移脚本',
  !files.some(f => f.includes('db/schema') || f.includes('db/index') || f.includes('db/migrations')))
// ★ 端点数基线只看【本单自己的 commit】: 038 给 prompt 覆盖层加了 3 个端点后,
//   拿【当前 HEAD】去比本单基线会让本单断言被后续单子打红 ⇒ 口径统一成 base ↔ 本单 commit。
const baseEp = endpointCount(base)
const ownEp = OWN_COMMIT ? endpointCount(OWN_COMMIT) : 0
check(`端点数与基线一致 (本单 ${ownEp} = 基线 ${baseEp})`, baseEp > 0 && ownEp > 0 && baseEp === ownEp)

// ══════════════════════════════════════════════════════════════════════
group('AC1~AC3 路由级实测 (临时库 /tmp, 不碰生产库)')

/**
 * ★ 用真实的 PUT /characters/:id handler 打一次 —— 路由模块必须在设好 DB_PATH 之后才 import,
 *   所以这里用动态 import (静态 import 会先执行, DB_PATH 就来不及了)。
 */
async function routeLevelChecks(): Promise<void> {
  const dbPath = `/tmp/huobao-assert-nonhuman-${process.pid}-${Date.now()}.db`
  process.env.DB_PATH = dbPath
  const { default: app } = await import('../../backend/src/routes/characters.ts')
  const { db, schema } = await import('../../backend/src/db/index.ts')
  const now = new Date().toISOString()
  const cleanup = () => {
    for (const f of [dbPath, dbPath + '-wal', dbPath + '-shm']) {
      try { unlinkSync(f) } catch { /* ignore */ }
    }
  }
  try {
    // 种子行: 带 voice_style + voice_sample_url (用来验证只提交该字段时不动既有字段)
    db.insert(schema.characters).values({
      dramaId: 1,
      name: '测试角色',
      voiceStyle: 'longanlingxi',
      voiceSampleUrl: 'static/audio/sample.mp3',
      createdAt: now,
      updatedAt: now,
    }).run()
    const row = () => (db.select().from(schema.characters).all() as any[]).find((r) => r.id === 1)
    const put = async (body: any) => {
      const res = await app.request('/1', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return res.status
    }

    const s1 = await put({ is_non_human: true })
    check('只提交 { is_non_human: true } ⇒ 接口 200', s1 === 200, s1)
    check('★ 只提交 { is_non_human: true } ⇒ 真落库 (is_non_human = 1)', row().isNonHuman === true, row().isNonHuman)
    check('只提交该字段时 voice_sample_url 没被清掉', row().voiceSampleUrl === 'static/audio/sample.mp3', row().voiceSampleUrl)
    check('只提交该字段时 voice_style 没被动', row().voiceStyle === 'longanlingxi', row().voiceStyle)

    const getRes = await app.request('/1')
    const getJson: any = await getRes.json()
    check('GET /characters/:id 回显 is_non_human = true', getJson?.data?.is_non_human === true, getJson?.data)

    await put({ name: '改名了' })
    check('不传 is_non_human 的 PUT ⇒ 该字段保持原值 (不被误清, 仍为 1)', row().isNonHuman === true, row().isNonHuman)
    check('不传该字段时 name 正常更新', row().name === '改名了', row().name)

    await put({ is_non_human: false })
    check('提交 { is_non_human: false } ⇒ 变回 0', row().isNonHuman === false, row().isNonHuman)

    await put({ is_non_human: true })
    await put({ voice_style: 'longanlufeng' })
    check('提交 voice_style 时 voice_sample_url 仍按既有逻辑清空', row().voiceSampleUrl === null, row().voiceSampleUrl)
    check('提交 voice_style (不传该字段) ⇒ is_non_human 保持原值 (仍为 1)', row().isNonHuman === true, row().isNonHuman)

    await put({ isNonHuman: false })
    check('也认 camelCase 的 isNonHuman', row().isNonHuman === false, row().isNonHuman)
  } finally {
    cleanup()
  }
}

// @self-check-ignore-start
const selfSrc = stripSelfCheckRegion(readSrc('scripts/assert/assert-character-nonhuman-20260808-001.ts'))
check('自检: 断言脚本没有用『只看未提交改动』的判定写法',
  !/git diff --name-only HEAD/.test(selfSrc) && !/git status --porcelain/.test(selfSrc))
check('自检: 基线用固定 commit 比较', /git rev-parse/.test(selfSrc))
check('自检: 本脚本不连生产库 (DB_PATH 指到 /tmp 的临时库)', /huobao-assert-nonhuman-/.test(selfSrc))
check('自检: 本脚本不发任何外部请求', !/fetch\(|axios|http\.request/i.test(selfSrc))
// @self-check-ignore-end

routeLevelChecks()
  .catch((e) => {
    console.error('路由级实测失败:', e?.message || e)
    fail++
  })
  .finally(() => {
    console.log(`\n${'='.repeat(60)}`)
    console.log(`  通过 ${pass} / 失败 ${fail}`)
    console.log('='.repeat(60))
    process.exit(fail > 0 ? 1 : 0)
  })
