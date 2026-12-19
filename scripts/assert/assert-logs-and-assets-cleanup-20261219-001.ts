// ★ msg-20261219-001 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-logs-and-assets-cleanup-20261219-001.ts
//   ★ 纯函数 + 临时目录样本: 不连生产库 / 不发 HTTP / 不删真实文件。零扣费。
//
// 【覆盖】
//   AC1 flow-logs 保留 15 天 —— 临时目录里造 20 天日期目录, 真跑脚本 (dry-run + --apply)
//   AC2 llm-debug 按天切 —— 写入器换日 ⇒ 换文件; 不丢行 (同一进程内写)
//   AC3 llm-debug 只留 7 天 —— 造 10 天 dated 文件 + 1 个遗留无日期文件
//   AC4 删剧集/删集连带清素材 —— 两个假的集 ⇒ 只清被删对象自己引用的素材
//   AC5 脚本安全 —— 默认 dry-run 不写盘; 路径白名单越界即拒
//
// 【临时目录】
//   系统临时目录下的 vst001-* (跑完删掉) ⇒ 绝不碰真实数据目录
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  FLOW_LOG_KEEP_DAYS,
  LLM_DEBUG_KEEP_DAYS,
  datedLogPath,
  isExpiredByAge,
  isExpiredFlowLogDirName,
  isExpiredLlmDebugFileName,
  isPathInsideRoot,
  localDateStr,
} from '../../backend/src/utils/data-retention.ts'
import {
  collectStaticAssetPaths,
  deleteStaticAssets,
} from '../../backend/src/utils/asset-cleanup.ts'
import { RotatingDailyFile } from '../../backend/src/utils/llm-debug-rotate.ts'

// ★ 整段跑在 async main() 里: 轮转用例要等流的异步落盘 (tsx 把本脚本编成 cjs ⇒ 不支持顶层 await)
async function main() {
let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const SCRIPT = path.join(repoRoot, 'scripts/maintenance/cleanup-data-dir.sh')

const TODAY = localDateStr()
function shiftDate(days: number): string {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return localDateStr(d)
}

// ══════════════════════════════════════════════════════════════════════
group('AC1/AC3/AC5 保留期判定 (纯函数)')
check('flow-logs 保留 15 天 / llm-debug 保留 7 天', FLOW_LOG_KEEP_DAYS === 15 && LLM_DEBUG_KEEP_DAYS === 7)
check('今天的名字不会被判过期', !isExpiredFlowLogDirName(TODAY, TODAY, FLOW_LOG_KEEP_DAYS))
check('15 天前的那天会被判过期 (保留 15 天含今天)', isExpiredFlowLogDirName(shiftDate(-15), TODAY, FLOW_LOG_KEEP_DAYS))
check('14 天前的那天还在保留期内', !isExpiredFlowLogDirName(shiftDate(-14), TODAY, FLOW_LOG_KEEP_DAYS))
check('llm-debug: 7 天前过期 / 6 天前保留',
  isExpiredLlmDebugFileName(`llm-debug-body.${shiftDate(-7)}.log`, TODAY, LLM_DEBUG_KEEP_DAYS)
  && !isExpiredLlmDebugFileName(`llm-debug-body.${shiftDate(-6)}.log`, TODAY, LLM_DEBUG_KEEP_DAYS))
check('非日期形态的目录名/文件名不会被误判',
  !isExpiredFlowLogDirName('tmp', TODAY, FLOW_LOG_KEEP_DAYS) && !isExpiredLlmDebugFileName('llm-debug-body.log', TODAY, LLM_DEBUG_KEEP_DAYS))
check('dated 文件名生成正确', datedLogPath('/app/data/llm-debug-body.log', '2026-12-19') === '/app/data/llm-debug-body.2026-12-19.log')

// ══════════════════════════════════════════════════════════════════════
group('AC2 llm-debug 按天切 (持有 fd 的那侧做轮转 · 不丢行)')
// ★ 流是异步开 fd 的 ⇒ 检查前让事件循环跑一下 (等文件落盘)
const flush = () => new Promise(resolve => setTimeout(resolve, 80))
await (async () => {
  const rotTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vst001-rot-'))
  const base = path.join(rotTmp, 'llm-debug-body.log')
  let day = new Date()
  const logger = new RotatingDailyFile(base, () => day)
  logger.write('DAY1-LINE-1\n')
  logger.write('DAY1-LINE-2\n')
  await flush()
  const day1File = path.join(rotTmp, `llm-debug-body.${localDateStr(day)}.log`)
  check('★ 写进当天日期的文件 (不是无日期文件)', fs.existsSync(day1File), fs.readdirSync(rotTmp))
  check('★ 行没有丢 (第一天两行都在)',
    fs.readFileSync(day1File, 'utf8').includes('DAY1-LINE-1') && fs.readFileSync(day1File, 'utf8').includes('DAY1-LINE-2'))
  // ★ 换日: 写进新日期的文件; 旧文件仍在 (不被改名/清空)
  day = new Date(day.getTime() + 24 * 3600 * 1000)
  logger.write('DAY2-LINE-1\n')
  await flush()
  const day2File = path.join(rotTmp, `llm-debug-body.${localDateStr(day)}.log`)
  check('★ 换日 ⇒ 写到新日期的文件', fs.existsSync(day2File), fs.readdirSync(rotTmp))
  check('★ 换日不丢行 (第二天的行在新文件里)', fs.readFileSync(day2File, 'utf8').includes('DAY2-LINE-1'))
  check('★ 换日不丢行 (第一天的行仍在旧文件里, 没被清空/改名)',
    fs.existsSync(day1File) && fs.readFileSync(day1File, 'utf8').includes('DAY1-LINE-1'), fs.readdirSync(rotTmp))
  check('★ 全程没有产生无日期文件 (不靠外部 rename)', !fs.existsSync(base), fs.readdirSync(rotTmp))
  logger.close()
  fs.rmSync(rotTmp, { recursive: true, force: true })
})()

// ══════════════════════════════════════════════════════════════════════
group('AC1/AC3/AC5 清理脚本 (临时目录真跑)')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vst001-'))
const flowDir = path.join(tmp, 'flow-logs')
fs.mkdirSync(flowDir, { recursive: true })
for (let i = 0; i < 20; i++) {
  const d = path.join(flowDir, shiftDate(-i))
  fs.mkdirSync(d, { recursive: true })
  fs.writeFileSync(path.join(d, 'flow-x.jsonl'), 'x'.repeat(1024))
}
for (let i = 0; i < 10; i++) {
  fs.writeFileSync(path.join(tmp, `llm-debug-body.${shiftDate(-i)}.log`), 'y'.repeat(2048))
}
fs.writeFileSync(path.join(tmp, 'llm-debug-body.log'), 'legacy-content')

const runScript = (args: string[]): string => execFileSync('bash', [SCRIPT, '--data-dir', tmp, ...args], { encoding: 'utf8' })

let dryOut = ''
try {
  dryOut = runScript([])
} catch (e: any) {
  dryOut = String(e?.stdout || '') + String(e?.message || '')
}
check('dry-run 报出将删的 flow-logs 目录数 (20 天里超 15 天的 = 5)', /flow-logs: 将删 5 个目录/.test(dryOut), dryOut.split('\n').filter(l => l.includes('flow-logs:')).slice(0, 2))
check('dry-run 报出将删的 llm-debug 文件数 (10 天里超 7 天的 = 3)', /llm-debug: 将删 3 个文件/.test(dryOut), dryOut.split('\n').filter(l => l.includes('llm-debug:')).slice(0, 2))
check('dry-run 报出遗留的无日期文件 (只报不删)', dryOut.includes('llm-debug-body.log') && dryOut.includes('只报不删'))
check('★ dry-run 不写盘: 20 个目录都在', fs.readdirSync(flowDir).length === 20, fs.readdirSync(flowDir).length)
check('★ dry-run 不写盘: 10 个 dated 文件都在', fs.readdirSync(tmp).filter(f => f.startsWith('llm-debug-body.2')).length === 10)

let applyOut = ''
try {
  applyOut = runScript(['--apply'])
} catch (e: any) {
  applyOut = String(e?.stdout || '') + String(e?.message || '')
}
const leftDirs = fs.readdirSync(flowDir)
check('★ --apply 之后: 只剩保留期内的 15 个日期目录', leftDirs.length === 15, leftDirs.length)
check('★ --apply 之后: 保留期内的目录名都还在',
  leftDirs.includes(shiftDate(0)) && leftDirs.includes(shiftDate(-14)) && !leftDirs.includes(shiftDate(-15)), leftDirs)
check('★ --apply 之后: 只剩 7 天内的 dated 文件', fs.readdirSync(tmp).filter(f => f.startsWith('llm-debug-body.2')).length === 7)
check('★ --apply 之后: 遗留的无日期文件没被删', fs.existsSync(path.join(tmp, 'llm-debug-body.log')))

// ══════════════════════════════════════════════════════════════════════
group('AC4/AC5 素材连带清 (纯函数 + 临时目录)')
const staticRoot = path.join(tmp, 'static')
fs.mkdirSync(path.join(staticRoot, 'images'), { recursive: true })
fs.mkdirSync(path.join(staticRoot, 'videos'), { recursive: true })
fs.mkdirSync(path.join(staticRoot, 'audio'), { recursive: true })
const ep1Files = ['static/images/ep1-a.png', 'static/videos/ep1-a.mp4', 'static/audio/refspk_11_0_abc.mp4']
const ep2Files = ['static/images/ep2-a.png', 'static/videos/ep2-a.mp4']
for (const rel of [...ep1Files, ...ep2Files]) {
  fs.writeFileSync(path.join(staticRoot, rel.replace('static/', '')), 'z')
}
const ep1Rows = {
  storyboards: [{
    firstFrameImage: 'static/images/ep1-a.png',
    lastFrameImage: null,
    videoUrl: 'static/videos/ep1-a.mp4',
    composedImage: null,
    subtitleUrl: null,
    composedVideoUrl: null,
    ttsAudioUrl: null,
    ttsSegments: JSON.stringify([{ path: 'static/audio/refspk_11_0_abc.mp4' }]),
  }],
  imageGenerations: [{ localPath: 'static/images/ep1-a.png' }],
  videoGenerations: [{ localPath: 'static/videos/ep1-a.mp4' }],
  episode: null,
  audioTrackFileNames: ['refspk_11_0_abc.mp4'],
}
const ep2Rows = {
  storyboards: [{ firstFrameImage: 'static/images/ep2-a.png', videoUrl: 'static/videos/ep2-a.mp4' }],
  imageGenerations: [], videoGenerations: [], episode: null, audioTrackFileNames: [],
}
const ep1Paths = collectStaticAssetPaths(ep1Rows as any)
const ep2Paths = collectStaticAssetPaths(ep2Rows as any)
check('★ 只收集到被删对象自己引用的素材 (集1)', ep1Paths.length === 3 && ep1Paths.every(p => p.includes('ep1') || p.includes('refspk_11')), ep1Paths)
check('★ 集1 的素材里不含集2 的 (不许误清)', !ep1Paths.some(p => p.includes('ep2')), ep1Paths)
check('★ 集2 的素材里不含集1 的', !ep2Paths.some(p => p.includes('ep1')), ep2Paths)
check('★ tts_segments 里的嵌套路径也被收出来', ep1Paths.some(p => p.includes('refspk_11')), ep1Paths)

const dryDel = deleteStaticAssets(ep1Paths, { dataDir: tmp, staticRoot, dryRun: true })
check('dry-run 报将要删 3 个文件', dryDel.deleted.length === 3, dryDel)
check('★ dry-run 不写盘: 文件都还在', ep1Files.every(rel => fs.existsSync(path.join(staticRoot, rel.replace('static/', '')))))

const badPaths = [...ep1Paths, 'static/../../etc/passwd', '../outside.txt', '/etc/passwd']
const delRes = deleteStaticAssets(badPaths, { dataDir: tmp, staticRoot, dryRun: false })
check('★ apply 之后: 被删对象的 3 个文件都没了', ep1Files.every(rel => !fs.existsSync(path.join(staticRoot, rel.replace('static/', '')))))
check('★ 别的集的素材没被碰', ep2Files.every(rel => fs.existsSync(path.join(staticRoot, rel.replace('static/', '')))))
check('★ 越界路径被拒 (含 .. 的记进 skipped)', delRes.skipped.length >= 1, delRes)
check('★ 越界路径一个都没被删',
  !delRes.deleted.some(p => p.includes('etc/passwd') || p.includes('outside')), delRes.deleted)
check('★ 路径白名单: 越界判定本身正确',
  !isPathInsideRoot('/etc/passwd', staticRoot) && isPathInsideRoot(path.join(staticRoot, 'images/a.png'), staticRoot)
  && !isPathInsideRoot(path.join(staticRoot, '../x'), staticRoot))

fs.rmSync(tmp, { recursive: true, force: true })

console.log(`\n断言组 (msg-20261219-001 生产机日志与素材的清理机制): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
}

main()
