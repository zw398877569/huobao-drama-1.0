// ★ msg-20261204-001 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-startup-preset-user-disabled.ts
//   ★ 全程不连生产库、不发任何请求、不烧额度 —— DB 集成那几组用的是【临时空库】
//     (每个 case 一个全新的临时 SQLite, 跑完即弃), 真跑的是 backend 里的 applyHuobaoPreset 本体。
/**
 * ★ msg-20261204-001 断言组: 后端启动时的「火宝默认预设」不许复活用户手动停用的配置
 *   A 纯判定表: decidePresetStartupAction 的五种动作 (含「用户停用 → 不写」)        → AC1 / AC2
 *   B DB 集成: 用户停用的预设行 → 连续两次重启仍停用 + 一个字节都没写 + 有明确日志  → AC1 / AC2 / AC5
 *   C DB 集成: seed 行为没回归 (库里没有该预设行 + 同 serviceType 无 active 行 → 仍 seed) → AC3
 *   D DB 集成: apiKey fallback 顺序不变 + 保留用户手动配的字段不变                  → AC4
 *   E DB 集成: 整表 is_active 快照零变化 (真实生产表形状)                            → AC5
 *   F 边界: 显式 reset 仍是既有语义 / is_active 为 NULL 视为停用 / 没有 key 时 skipped
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { decidePresetStartupAction } from '../../backend/src/services/preset-startup-policy.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

/** 找仓库根 (兼容在 backend/ 或仓库根跑) */
function findRepoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, 'backend/src/routes/aiConfigs.ts'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}
const ROOT = findRepoRoot()
const WORKER = resolve(ROOT, 'scripts/assert/fixtures/startup-preset-worker.ts')

interface SeedRow {
  serviceType: string; provider: string; name: string; baseUrl: string; apiKey: string
  model: string; priority?: number; isActive: boolean | null; settings?: string | null; updatedAt?: string
}
interface Call { apiKey?: string; overwriteExisting?: boolean }
interface SnapRow {
  id: number; serviceType: string; provider: string; name: string; baseUrl: string; apiKey: string
  model: string | null; priority: number | null; isActive: boolean | null; settings: string | null; updatedAt: string
}
interface CaseResult {
  before: SnapRow[]
  results: Array<{ call: Call; result: { applied: number; serviceCount: number; agentCount: number; reason?: string }; logs: string[]; after: SnapRow[] }>
}

const TMP = mkdtempSync(join(tmpdir(), 'preset-assert-'))
let caseNo = 0
/** 起一个子进程: 全新临时 DB + 真跑 applyHuobaoPreset */
function runCase(name: string, seed: SeedRow[], calls: Call[], env: Record<string, string> = {}): CaseResult {
  caseNo++
  const specPath = join(TMP, `spec-${caseNo}.json`)
  const outPath = join(TMP, `out-${caseNo}.json`)
  const dbPath = join(TMP, `db-${caseNo}.db`)
  writeFileSync(specPath, JSON.stringify({ name, seed, calls }, null, 2))
  const childEnv: Record<string, string> = { ...(process.env as Record<string, string>), DB_PATH: dbPath }
  // ★ 每个 case 显式控制 HUOBAO_API_KEY (不传就删掉, 不能继承父进程的)
  if ('HUOBAO_API_KEY' in env) childEnv.HUOBAO_API_KEY = env.HUOBAO_API_KEY
  else delete childEnv.HUOBAO_API_KEY
  execFileSync('npx', ['tsx', WORKER, specPath, outPath], {
    cwd: resolve(ROOT, 'backend'),
    env: childEnv,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  return JSON.parse(readFileSync(outPath, 'utf-8'))
}

const rowOf = (rows: SnapRow[], serviceType: string, provider: string) =>
  rows.find(r => r.serviceType === serviceType && r.provider === provider)
const logsOf = (res: CaseResult['results'][number], needle: string) => res.logs.filter(l => l.includes(needle))

// 生产库真实形状 (2026-12-04 导出, 只留本单用得到的字段)
const PROD_MINIMAX_AUDIO: SeedRow = {
  serviceType: 'audio', provider: 'minimax', name: '火宝默认音频服务',
  baseUrl: 'https://api.minimaxi.com', apiKey: 'sk-cp-minimax', model: '["speech-2.8-hd"]',
  priority: 97, isActive: false, updatedAt: '2026-12-01T08:00:00.000Z',
}
const PROD_BAILIAN_AUDIO: SeedRow = {
  serviceType: 'audio', provider: 'bailian', name: '百炼 Token Plan-音频',
  baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com', apiKey: 'sk-sp-bailian',
  model: '["qwen-audio-3.0-tts-plus"]', priority: 0, isActive: true, updatedAt: '2026-12-03T08:37:07.083Z',
}

// ─────────────────────────────────────────────────────────────────────────────
group('A 纯判定表 (decidePresetStartupAction)')
{
  const active = { id: 4, isActive: true, apiKey: 'sk-old' }
  const disabled = { id: 4, isActive: false, apiKey: 'sk-old' }

  check('预设行存在 + 用户停用 → skip-user-disabled (不写)',
    decidePresetStartupAction({ existing: disabled, effectiveKey: 'sk-new' }).kind === 'skip-user-disabled')
  check('预设行存在 + 用户停用 + 显式 reset → overwrite-all (显式 reset 优先)',
    decidePresetStartupAction({ existing: disabled, effectiveKey: 'sk-new', overwriteExisting: true }).kind === 'overwrite-all')
  check('预设行存在 + 启用中 + key 变了 → refresh-apikey(keyChanged=true)',
    JSON.stringify(decidePresetStartupAction({ existing: active, effectiveKey: 'sk-new' }))
      === JSON.stringify({ kind: 'refresh-apikey', configId: 4, keyChanged: true }))
  check('预设行存在 + 启用中 + key 没变 → refresh-apikey(keyChanged=false) → 不写库',
    JSON.stringify(decidePresetStartupAction({ existing: active, effectiveKey: 'sk-old' }))
      === JSON.stringify({ kind: 'refresh-apikey', configId: 4, keyChanged: false }))
  check('预设行存在 + is_active 为 NULL → 按停用处理 (不写)',
    decidePresetStartupAction({ existing: { id: 4, isActive: null, apiKey: 'k' }, effectiveKey: 'k' }).kind === 'skip-user-disabled')
  check('预设行不存在 + 同 serviceType 无 active 行 → insert (seed 照旧)',
    decidePresetStartupAction({ existing: null, hasActiveRowOfSameServiceType: false, effectiveKey: 'k' }).kind === 'insert')
  check('预设行不存在 + 同 serviceType 有 active 行 → skip-insert-active-exists (既有行为)',
    decidePresetStartupAction({ existing: null, hasActiveRowOfSameServiceType: true, effectiveKey: 'k' }).kind === 'skip-insert-active-exists')
  check('existing 传 undefined 也按「不存在」处理',
    decidePresetStartupAction({ effectiveKey: 'k' }).kind === 'insert')
  check('skip-user-disabled 带 configId (日志/排查要能定位到哪一行)',
    (decidePresetStartupAction({ existing: disabled, effectiveKey: 'k' }) as { configId: number }).configId === 4)
  check('★ 停用判定只看 is_active, 不看 key 是否变化 (key 变了也照样不写)',
    decidePresetStartupAction({ existing: disabled, effectiveKey: 'sk-完全不同的新key' }).kind === 'skip-user-disabled')
}

// ─────────────────────────────────────────────────────────────────────────────
group('B 用户停用的预设行: 连续两次重启仍停用 + 一个字节都没写 (AC1 / AC2 / AC5)')
{
  const c = runCase('user-disabled', [PROD_MINIMAX_AUDIO, PROD_BAILIAN_AUDIO], [{}, {}])
  const r0 = c.results[0]
  const r1 = c.results[1]
  const m0 = rowOf(r0.after, 'audio', 'minimax')!
  const m1 = rowOf(r1.after, 'audio', 'minimax')!

  check('★ AC1 第一次重启后 is_active 仍是 0 (没被复活)', m0.isActive === false, m0)
  check('★ AC1 第二次重启后 is_active 仍是 0 (连续重启不来回翻转)', m1.isActive === false, m1)
  check('★ 停用行连 apiKey 都没被改 (key 一个字节不动)', m0.apiKey === 'sk-cp-minimax' && m1.apiKey === 'sk-cp-minimax')
  check('★ 停用行连 updated_at 都没被改 (证明启动时完全没写这一行)',
    m0.updatedAt === '2026-12-01T08:00:00.000Z' && m1.updatedAt === '2026-12-01T08:00:00.000Z')
  check('停用行的 baseUrl / model / name / priority / settings 一字不动',
    m0.baseUrl === 'https://api.minimaxi.com' && m0.model === '["speech-2.8-hd"]'
    && m0.name === '火宝默认音频服务' && m0.priority === 97)
  check('★ AC2 两次重启都有一条明确的「用户已停用 → 跳过」日志',
    logsOf(r0, 'huobao-preset-skip-user-disabled').length === 1 && logsOf(r1, 'huobao-preset-skip-user-disabled').length === 1)
  check('★ AC2 那条日志带 configId + wrote=false (能看出是哪一行、且没写库)',
    logsOf(r0, 'huobao-preset-skip-user-disabled')[0].includes('configId=1')
    && logsOf(r0, 'huobao-preset-skip-user-disabled')[0].includes('wrote=false'))
  check('日志里不再出现 preserve-user-config 那种"要写库"的行 (audio/minimax 这条)',
    !r0.logs.some(l => l.includes('huobao-preset-preserve-user-config') && l.includes('serviceType=audio')))
  check('同 serviceType 的百炼音频行 (用户自建) 也一个字节没动',
    rowOf(r1.after, 'audio', 'bailian')!.updatedAt === '2026-12-03T08:37:07.083Z'
    && rowOf(r1.after, 'audio', 'bailian')!.isActive === true)
  check('第二次重启 applied=0 (没有任何新增/写入)', r1.result.applied === 0, r1.result)
}

// ─────────────────────────────────────────────────────────────────────────────
group('C seed 行为没回归 (AC3)')
{
  // C1: 库里什么都没有 → 5 条预设全部 seed 出来
  const c1 = runCase('seed-empty', [], [{}], { HUOBAO_API_KEY: 'sk-env' })
  const a1 = c1.results[0].after
  check('空库 → 5 条预设全部 seed (applied=5)', c1.results[0].result.applied === 5, c1.results[0].result)
  check('seed 出来的 audio/minimax 行 is_active=1 (seed 语义 = 启用)',
    rowOf(a1, 'audio', 'minimax')!.isActive === true)
  check('seed 出来的行 apiKey = env 的 key', rowOf(a1, 'audio', 'minimax')!.apiKey === 'sk-env')
  check('seed 出来的行 baseUrl/name/model/priority 都是预设值',
    rowOf(a1, 'audio', 'minimax')!.baseUrl === 'https://api.chatfire.site/minimax'
    && rowOf(a1, 'audio', 'minimax')!.name === '火宝默认音频服务'
    && rowOf(a1, 'audio', 'minimax')!.model === '["speech-2.8-hd"]'
    && rowOf(a1, 'audio', 'minimax')!.priority === 97)
  check('空库 seed 时没有任何 skip-user-disabled 日志', logsOf(c1.results[0], 'skip-user-disabled').length === 0)

  // C2: 该 serviceType 只有【被停用】的其它 provider 行, 没有预设 provider 行 → 仍要 seed
  const c2 = runCase('seed-no-active', [{ ...PROD_BAILIAN_AUDIO, isActive: false }], [{}], { HUOBAO_API_KEY: 'sk-env' })
  const a2 = c2.results[0].after
  check('★ AC3 同 serviceType 没有任何 active 行 → 预设仍被 seed 出来',
    !!rowOf(a2, 'audio', 'minimax') && rowOf(a2, 'audio', 'minimax')!.isActive === true)
  check('★ AC3 用户那条被停用的百炼行没被复活也没被动',
    rowOf(a2, 'audio', 'bailian')!.isActive === false
    && rowOf(a2, 'audio', 'bailian')!.updatedAt === '2026-12-03T08:37:07.083Z')

  // C3: 同 serviceType 已有 active 行 (但没有预设 provider 行) → 既有行为: 不插
  const c3 = runCase('skip-insert', [PROD_BAILIAN_AUDIO], [{}], { HUOBAO_API_KEY: 'sk-env' })
  check('同 serviceType 已有 active 行 → 不插预设行 (既有行为不变)',
    !rowOf(c3.results[0].after, 'audio', 'minimax'))
  check('不插的那条有 skip-insert-active-exists 日志',
    logsOf(c3.results[0], 'huobao-preset-skip-insert-active-exists')
      .some(l => l.includes('serviceType=audio') && l.includes('existing_provider=bailian') && l.includes('skipped_preset_provider=minimax')))
}

// ─────────────────────────────────────────────────────────────────────────────
group('D apiKey fallback 顺序 + 保留用户手动配的字段 (AC4)')
{
  const minimaxActive: SeedRow = { ...PROD_MINIMAX_AUDIO, isActive: true, apiKey: 'sk-old', settings: '{"defaultVoice":"x"}' }

  // D1: 显式传参 > env
  const d1 = runCase('key-explicit', [minimaxActive, PROD_BAILIAN_AUDIO], [{ apiKey: 'sk-explicit' }], { HUOBAO_API_KEY: 'sk-env' })
  check('★ 显式传参优先于 env', rowOf(d1.results[0].after, 'audio', 'minimax')!.apiKey === 'sk-explicit')
  check('key 变了才写库 (日志 wrote=true / updated_apiKey=true)',
    logsOf(d1.results[0], 'huobao-preset-preserve-user-config').some(l => l.includes('updated_apiKey=true') && l.includes('wrote=true')))

  // D2: env > 库里 active 行
  const d2 = runCase('key-env', [minimaxActive, PROD_BAILIAN_AUDIO], [{}], { HUOBAO_API_KEY: 'sk-env' })
  check('★ 没传参时用 HUOBAO_API_KEY env', rowOf(d2.results[0].after, 'audio', 'minimax')!.apiKey === 'sk-env')

  // D3: 都没有 → 复用库里第一条 active 行的 key
  const d3 = runCase('key-db', [PROD_BAILIAN_AUDIO, minimaxActive], [{}], {})
  check('★ env 也没有时复用库里 active 行的 key (bailian 排在前面 → 用它的)',
    rowOf(d3.results[0].after, 'audio', 'minimax')!.apiKey === 'sk-sp-bailian')

  // D4: 启用中的预设行 → 用户手动配的 baseUrl/model/provider/name/priority/settings 一律保留
  const d4 = runCase('preserve-user-config', [minimaxActive], [{}], { HUOBAO_API_KEY: 'sk-new' })
  const p = rowOf(d4.results[0].after, 'audio', 'minimax')!
  check('★ AC4 baseUrl 保留用户配的 (没被预设值覆盖)', p.baseUrl === 'https://api.minimaxi.com')
  check('★ AC4 model 保留用户配的', p.model === '["speech-2.8-hd"]')
  check('★ AC4 name 保留用户配的', p.name === '火宝默认音频服务')
  check('★ AC4 priority 保留用户配的', p.priority === 97)
  check('★ AC4 settings 保留用户配的', p.settings === '{"defaultVoice":"x"}')
  check('★ AC4 启用中的行 is_active 仍是 1 (没被写坏)', p.isActive === true)
  check('只有 apiKey 被刷新', p.apiKey === 'sk-new')

  // D5: 启用中 + key 没变 → 完全不写库 (幂等, updated_at 保持用户最后一次操作的时刻)
  const d5 = runCase('key-same-no-write', [minimaxActive], [{}], { HUOBAO_API_KEY: 'sk-old' })
  const q = rowOf(d5.results[0].after, 'audio', 'minimax')!
  check('★ key 没变 → 不写库 (updated_at 保持不变)', q.updatedAt === '2026-12-01T08:00:00.000Z')
  check('key 没变时日志 wrote=false', logsOf(d5.results[0], 'huobao-preset-preserve-user-config').some(l => l.includes('wrote=false')))

  // D6: 完全没有 key (env 没设 + 库里没有 active 行) → 整段跳过, 一行都不写
  const d6 = runCase('no-key', [{ ...PROD_MINIMAX_AUDIO, isActive: false }], [{}], {})
  check('★ 没有可用 key → reason=no apiKey 且不写任何行',
    d6.results[0].result.reason === 'no apiKey' && d6.results[0].result.applied === 0
    && JSON.stringify(d6.results[0].after) === JSON.stringify(d6.before))
  check('没有 key 时有 huobao-preset-skipped 日志', logsOf(d6.results[0], 'huobao-preset-skipped').length === 1)
}

// ─────────────────────────────────────────────────────────────────────────────
group('E 整表 is_active 快照零变化 (AC5, 生产表真实形状)')
{
  const seed: SeedRow[] = [
    { serviceType: 'text', provider: 'openai', name: 'minimax-chat', baseUrl: 'https://api.minimaxi.com', apiKey: 'k1', model: '["m"]', priority: 10, isActive: true, updatedAt: '2026-11-29T02:32:41.833Z' },
    { serviceType: 'text', provider: 'deepseek', name: 'DeepSeek 推荐-文本', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'k2', model: '["m"]', priority: 0, isActive: true, updatedAt: '2026-11-29T02:32:40.227Z' },
    { serviceType: 'text', provider: 'bailian', name: '百炼', baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1', apiKey: 'k3', model: '["m"]', priority: 0, isActive: false, updatedAt: '2026-11-30T03:47:37.847Z' },
    { serviceType: 'image', provider: 'agnes', name: 'Agnes 推荐-图片', baseUrl: 'https://apihub.agnes-ai.com', apiKey: 'k4', model: '["m"]', priority: 0, isActive: false, updatedAt: '2026-08-19T05:59:50.382Z' },
    { serviceType: 'image', provider: 'nano-banana', name: 'Nano Banana 推荐-图片', baseUrl: 'https://grsai.dakka.com.cn/v1', apiKey: 'k5', model: '["m"]', priority: 0, isActive: true, updatedAt: '2026-09-12T05:49:34.699Z' },
    { serviceType: 'video', provider: 'agnes', name: 'Agnes 推荐-视频', baseUrl: 'https://apihub.agnes-ai.com', apiKey: 'k6', model: '["m"]', priority: 0, isActive: false, updatedAt: '2026-08-18T08:10:24.789Z' },
    { serviceType: 'video', provider: 'autodl-comfyui', name: 'AutoDL H3 推荐-视频', baseUrl: 'https://autodl.art/api/v1', apiKey: 'k7', model: '["m"]', priority: 0, isActive: true, updatedAt: '2026-11-09T13:31:32.369Z' },
    { serviceType: 'video', provider: 'minimax-hailuo', name: 'MiniMax Hailuo官方推荐-视频', baseUrl: 'https://api.minimax.cn', apiKey: 'k8', model: '["m"]', priority: 0, isActive: true, updatedAt: '2026-09-14T13:12:22.763Z' },
    { serviceType: 'sanitizer', provider: 'openai', name: 'sanitizer-dedicated', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'k9', model: '["m"]', priority: 0, isActive: false, updatedAt: '2026-09-28 03:11:46' },
    { serviceType: 'sanitizer', provider: 'openai', name: 'minimax-chat', baseUrl: 'https://api.minimaxi.com', apiKey: 'k10', model: '["m"]', priority: 96, isActive: true, updatedAt: '2026-10-16T13:31:33.309Z' },
    PROD_MINIMAX_AUDIO,
    PROD_BAILIAN_AUDIO,
  ]
  const c = runCase('whole-table', seed, [{}, {}])
  const snap = (rows: SnapRow[]) => rows.map(r => `${r.id}:${r.serviceType}/${r.provider}:${r.isActive}`).join(',')
  check('★ AC5 第一次重启后: 存量 12 行的 is_active 与重启前逐行一致', snap(c.results[0].after.filter(r => r.id <= 12)) === snap(c.before))
  check('★ AC5 第二次重启后: 存量 12 行的 is_active 仍逐行一致', snap(c.results[1].after.filter(r => r.id <= 12)) === snap(c.before))
  check('★ AC5 存量行连 updated_at 都没变 (没有任何一行被启动写库)',
    c.results[1].after.filter(r => r.id <= 12).every(r => r.updatedAt === c.before.find(b => b.id === r.id)!.updatedAt))
  check('★ AC5 两次重启都没有新增行 (每个 serviceType 都有 active 行 → 全部 skip-insert)',
    c.results[0].after.length === 12 && c.results[1].after.length === 12 && c.results[1].result.applied === 0)
  check('★ 停用的 audio/minimax 在整表里也是 0', rowOf(c.results[1].after, 'audio', 'minimax')!.isActive === false)
  check('★ 非预设的停用行 (百炼文本 / Agnes 图片 / Agnes 视频 / sanitizer-dedicated) 一个都没被复活',
    rowOf(c.results[1].after, 'text', 'bailian')!.isActive === false
    && rowOf(c.results[1].after, 'image', 'agnes')!.isActive === false
    && rowOf(c.results[1].after, 'video', 'agnes')!.isActive === false
    && c.results[1].after.filter(r => r.serviceType === 'sanitizer' && r.name === 'sanitizer-dedicated')[0].isActive === false)
}

// ─────────────────────────────────────────────────────────────────────────────
group('F 边界: 显式 reset 仍是既有语义 / is_active 为 NULL')
{
  // F1: POST /ai-configs/huobao-preset (显式 reset) 仍然全量覆盖, 含重新启用 —— 既有语义, 锁定住
  const f1 = runCase('explicit-reset', [PROD_MINIMAX_AUDIO], [{ apiKey: 'sk-x', overwriteExisting: true }], {})
  const r = rowOf(f1.results[0].after, 'audio', 'minimax')!
  check('显式 reset 会重新启用 (既有语义, 本单没改)', r.isActive === true)
  check('显式 reset 会把 baseUrl/name/model/priority 覆盖回预设值',
    r.baseUrl === 'https://api.chatfire.site/minimax' && r.name === '火宝默认音频服务'
    && r.model === '["speech-2.8-hd"]' && r.priority === 97)

  // F2: is_active 为 NULL (老数据/异常值) → 按停用处理, 不写
  const f2 = runCase('null-is-active', [{ ...PROD_MINIMAX_AUDIO, isActive: null }, PROD_BAILIAN_AUDIO], [{}], {})
  const n = rowOf(f2.results[0].after, 'audio', 'minimax')!
  check('★ is_active 为 NULL → 视为停用, 启动不写这一行', n.isActive === null && n.updatedAt === '2026-12-01T08:00:00.000Z')
  check('is_active 为 NULL 也有 skip-user-disabled 日志', logsOf(f2.results[0], 'huobao-preset-skip-user-disabled').length === 1)
}

// ─────────────────────────────────────────────────────────────────────────────
group('G 源码断言: 启动路径不再写 is_active 列')
{
  const src = readFileSync(resolve(ROOT, 'backend/src/routes/aiConfigs.ts'), 'utf-8')
  const startupBlock = src.slice(src.indexOf("decision.kind === 'refresh-apikey'"), src.indexOf("decision.kind === 'skip-insert-active-exists'"))
  check('refresh-apikey 分支的 update 不含 isActive', !/set\(\{[^}]*isActive/.test(startupBlock))
  check('整个文件里再没有 `.set({ apiKey: effectiveKey, isActive: true` 这种写法',
    !src.includes('isActive: true, updatedAt: ts }'))
  check('applyHuobaoPreset 接的是纯函数判定', src.includes('decidePresetStartupAction('))
  check('用户停用分支有独立日志名 (AC2 能一眼看出来)', src.includes('huobao-preset-skip-user-disabled'))
}

console.log(`\n断言组 (msg-20261204-001 启动预设不许复活用户停用的配置): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
