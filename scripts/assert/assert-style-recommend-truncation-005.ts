// ★ qa-20261207-005 离线断言脚本 (可复跑):
//   npx tsx scripts/assert/assert-style-recommend-truncation-005.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1  输出预算能容纳「思维链 + 完整 JSON」(实测数字进断言)
 *   AC2  能识别「输出被 max_tokens 截断」并自动重试一次 (加大预算)
 *   AC3  失败提示可读 (说清截断 + 已自动重试); 成功路径文案与候选展示逐字不变
 *   AC4  截断识别 / 处理路径 / 提示文案 / 预算取值全部可离线判定;
 *        ★ 残缺 JSON 绝不能被当成候选返回
 *   AC5  成本增量口径 (见回执; 断言里锁住预算上限)
 *   AC6  其它文本调用的预算自查口径 (见回执; 断言只锁本单相关)
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  STYLE_RECOMMEND_MAX_TOKENS,
  STYLE_RECOMMEND_RETRY_MAX_TOKENS,
  detectStyleOutputTruncation,
  shouldRetryStyleRecommend,
  styleRecommendErrorMessage,
  buildRecommendPrompt,
  parseStyleCandidates,
} from '../../backend/src/services/style-recommendation.ts'
import { VISUAL_STYLES } from '../../backend/src/utils/visual-style-prompt.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const SVC = 'backend/src/services/style-recommendation.ts'
const svc = read(SVC)
const ROUTE = 'backend/src/routes/episodes.ts'
const route = read(ROUTE)

// ★ 实测基线 (DEV 探针 2026-12-07, 同 prompt = episode 39 剧本 2302 字, model=MiniMax-M3.1-Flash)
//   新预算 4096: completion 739 / 892 / 1016, reasoning 437 / 463 / 721, 候选 4~5 个, finish_reason=stop
//   旧预算 1200: completion 685 / 946 / 983 / 1160, reasoning 258 / 541 / 608 / 879
//   QA 抓到的失败样本: completion=1200, reasoning=1156 ⇒ 只剩 44 token 写答案 ⇒ JSON 残缺
const MEASURED_REASONING_MAX = 1156   // QA flow-log 里思维链吃掉 1156
const MEASURED_ANSWER_MAX = 430      // 探针实测答案段最大 ≈ 429 token
const OLD_BUDGET = 1200

group('A 输出预算 (AC1 / AC5)')
check(`A1 首调预算 = ${STYLE_RECOMMEND_MAX_TOKENS} (旧 ${OLD_BUDGET} ⇒ 提升 ${(STYLE_RECOMMEND_MAX_TOKENS / OLD_BUDGET).toFixed(1)}x)`,
  STYLE_RECOMMEND_MAX_TOKENS === 4096)
check(`A2 重试预算 = ${STYLE_RECOMMEND_RETRY_MAX_TOKENS} > 首调预算`,
  STYLE_RECOMMEND_RETRY_MAX_TOKENS === 8192 && STYLE_RECOMMEND_RETRY_MAX_TOKENS > STYLE_RECOMMEND_MAX_TOKENS)
check(`A3 预算 ≥ (思维链实测最大 ${MEASURED_REASONING_MAX} + 完整 JSON 实测最大 ${MEASURED_ANSWER_MAX}) × 2 (≥2 倍余量)`,
  STYLE_RECOMMEND_MAX_TOKENS >= (MEASURED_REASONING_MAX + MEASURED_ANSWER_MAX) * 2)
check('A4 服务里不再有写死的 max_tokens: 1200', !/max_tokens:\s*1200/.test(svc))
check('A5 请求体用的是变量 (按 attempt 取预算)', /max_tokens:\s*maxTokens/.test(svc) && /const budgets = \[STYLE_RECOMMEND_MAX_TOKENS, STYLE_RECOMMEND_RETRY_MAX_TOKENS\]/.test(svc))

group('B 截断识别 (AC2)')
const truncLen = detectStyleOutputTruncation({ finishReason: 'length', usage: { completionTokens: 1200, reasoningTokens: 1156 }, maxTokens: 1200 })
check('B1 finish_reason=length ⇒ 判定截断', truncLen.truncated === true, truncLen.reason)
check('B2 QA 失败样本 (completion=1200 触顶 + reasoning=1156 占 96%) ⇒ 判定截断',
  detectStyleOutputTruncation({ finishReason: 'length', usage: { completionTokens: 1200, reasoningTokens: 1156 }, maxTokens: 1200 }).truncated
  && detectStyleOutputTruncation({ finishReason: null, usage: { completionTokens: 1200, reasoningTokens: 1156 }, maxTokens: 1200 }).truncated)
check('B3 finish_reason = max_tokens / truncated / max_output_tokens ⇒ 判定截断',
  ['max_tokens', 'truncated', 'max_output_tokens'].every(fr => detectStyleOutputTruncation({ finishReason: fr, usage: { completionTokens: 100 }, maxTokens: 1200 }).truncated))
check('B4 思维链占比 ≥90% 且正文几乎为 0 ⇒ 判定截断 (provider 不回 finish_reason 时也认)',
  detectStyleOutputTruncation({ finishReason: null, usage: { completionTokens: 1200, reasoningTokens: 1160 }, maxTokens: 4096 }).truncated)
check('B5 正常返回 (stop + completion 1016 / reasoning 721) ⇒ 不判截断',
  detectStyleOutputTruncation({ finishReason: 'stop', usage: { completionTokens: 1016, reasoningTokens: 721 }, maxTokens: 4096 }).truncated === false)
check('B6 没有 usage 也没有 finish_reason ⇒ 不判截断 (不冤枉模型)',
  detectStyleOutputTruncation({ finishReason: null, usage: null, maxTokens: 4096 }).truncated === false)
check('B7 usage 解析复用 llm-token-guard 的 extractUsage (不重复造一套)',
  svc.includes("from './llm-token-guard.js'") && svc.includes('extractUsage(data)'))

group('C 截断时的处理路径 (AC2 / AC4)')
const trunc = { truncated: true, reason: 'x' }
const notTrunc = { truncated: false, reason: 'y' }
check('C1 0 候选 + 截断 + 第一次 ⇒ 自动重试', shouldRetryStyleRecommend({ candidates: 0, truncation: trunc, attempt: 0, maxAttempts: 2 }) === true)
check('C2 已拿到候选 ⇒ 不重试', shouldRetryStyleRecommend({ candidates: 4, truncation: trunc, attempt: 0, maxAttempts: 2 }) === false)
check('C3 不是截断 (真解析不了) ⇒ 不重试', shouldRetryStyleRecommend({ candidates: 0, truncation: notTrunc, attempt: 0, maxAttempts: 2 }) === false)
check('C4 已经到最后一次 ⇒ 不再重试 (最多自动重试一次)', shouldRetryStyleRecommend({ candidates: 0, truncation: trunc, attempt: 1, maxAttempts: 2 }) === false)
const TRUNCATED_JSON = '{"candidates":[{"slug":"shaw","reason":"更夫、青衫长巷与画皮女构成了鲜明的旧式华语鬼片气质，邵氏影像最能统一年代感与民间怪谈氛围'
check('C5 ★ 被截断的残缺 JSON 解析不出候选 (绝不能当候选返回)',
  parseStyleCandidates(TRUNCATED_JSON).length === 0)
check('C6 完整 JSON 才解析出候选 (成功路径不受影响)',
  parseStyleCandidates('{"candidates":[{"slug":"shaw","reason":"a","genre":"b","look":"c"}]}').length === 1)
check('C7 成功路径: 有候选就直接返回, 不走报错分支',
  /if \(candidates\.length\) \{[\s\S]{0,400}return \{ candidates, raw \}/.test(svc))

group('D 提示文案 (AC3)')
const oldMsg = '推荐画风的模型返回无法解析, 请重试或手动选择画风'
check('D1 非截断时文案与改动前逐字一致', styleRecommendErrorMessage({ truncated: false, retried: false }) === oldMsg)
const msgRetried = styleRecommendErrorMessage({ truncated: true, reason: '输出预算打满', retried: true })
check('D2 截断 + 已自动重试 ⇒ 文案说清「截断」和「已自动重试」',
  msgRetried.includes('截断') && msgRetried.includes('已自动重试一次'), msgRetried)
check('D3 截断 + 未重试 ⇒ 文案仍说清「截断」',
  styleRecommendErrorMessage({ truncated: true, reason: '输出预算打满', retried: false }).includes('截断'))
check('D4 成功路径的响应结构逐字不变 (ok:true + candidates + applied:false)',
  route.includes('success(c, { ok: true, candidates: result.candidates, applied: false })'))
check('D5 失败仍由路由转成 ok:false + message (不阻断拆解)',
  route.includes('success(c, { ok: false, candidates: [], message: err?.message'))

group('E do_not_touch')
const fixCommit = execSync('git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-style-recommend-truncation-005.ts', { cwd: ROOT }).toString().trim()
if (fixCommit) {
  const base = execSync(`git rev-parse ${fixCommit}^`, { cwd: ROOT }).toString().trim()
  const diff = execSync(`git diff ${base}..${fixCommit} -- backend/src/services/style-recommendation.ts`, { cwd: ROOT }).toString()
  const removed = diff.split('\n').filter(l => l.startsWith('-') && !l.startsWith('---')).join('\n')
  const promptLines = ['【可选画风清单】', '【输出要求】', '· candidates 数量', '你是短剧美术指导。下面给你一集短剧剧本', '只输出一个 JSON 对象']
  check('E1 ★ 推荐提示词文案一行未改 (diff 里没有删任何提示词行)',
    !promptLines.some(p => removed.includes(p)), removed.slice(0, 200))
  const frontendDiff = execSync(`git diff --name-only ${base}..${fixCommit} -- frontend/`, { cwd: ROOT }).toString().trim()
  check('do_not_touch: 前端零改动 (本单只动后端)', frontendDiff === '', frontendDiff)
  const schemaDiff = execSync(`git diff --name-only ${base}..${fixCommit} -- backend/src/db/ backend/src/db/schema.ts`, { cwd: ROOT }).toString().trim()
  check('do_not_touch: DB schema 零改动', schemaDiff === '', schemaDiff)
  const routeDiff = execSync(`git diff --name-only ${base}..${fixCommit} -- backend/src/routes/`, { cwd: ROOT }).toString().trim()
  check('do_not_touch: 路由零改动 (接口路径与签名不动)', routeDiff === '', routeDiff)
} else {
  console.log('  · (未找到本单 commit —— E 组 commit 对比断言待 commit 后复跑才判定)')
}
check('do_not_touch: 26 个画风预设（既有 20 个 + msg-20261219-003 新增 2 个 + msg-20261225-017 新增 4 个）', VISUAL_STYLES.length === 26 && VISUAL_STYLES.some(s => s.slug === 'shaw'))
check('do_not_touch: 推荐提示词仍要求只输出 JSON (buildRecommendPrompt 未变)',
  buildRecommendPrompt('第1集\n客服：您好').includes('【输出要求】只输出一个 JSON 对象')
  && buildRecommendPrompt('x').includes('· candidates 数量 3~5 个'))

group('F 自检')
const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
const selfCode = self.split('// ── F 自检')[0].split('\n')
  .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')
check('本脚本零 HTTP (不发任何网络请求)',
  !/\$fetch\s*\(/.test(selfCode) && !/(?<![$\w])fetch\s*\(/.test(selfCode) && !/axios\.\w+\s*\(/.test(selfCode))
check('本脚本零扣费 (无生图/生视频/配音调用)',
  !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
check('本脚本不依赖工作树状态 (git 类断言只用 commit 对比)',
  !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
