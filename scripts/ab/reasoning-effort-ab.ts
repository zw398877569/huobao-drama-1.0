// ★ msg-20261208-034 round-2 (AC11) A/B 对照脚本:
//   cd backend && npx tsx ../scripts/ab/reasoning-effort-ab.ts
//
// ★ 干什么: 用【生产已有的真实输入】(episode 39 剧本 / image_generations 847 生图 prompt /
//   agent_configs 2 角色提取 system prompt) 对比【改动前】与【改动后】的请求体表现:
//     改前 = extra_body:{reasoning:{enabled:false}} (官方不认的假字段) + agent max_tokens=16384
//     改后 = 删假字段 + 顶层 reasoning_effort=low + agent max_tokens=8192 (走共享工具 applyReasoningEffort)
// ★ 只调【文本接口】(chat/completions): 零生图 / 零生视频 / 零配音 / 零写库 / 零扣图片视频配音额度。
// ★ 限额: 3 条输入 × 改前改后各 1 次 = 6 次文本调用 (PM 拍板 ≤5 条输入, 每条只跑一次/变体)。
//
// ★ 素材 (只读导出, 不落仓库; 缺素材时本脚本直接跳过并 exit 0):
//   /tmp/ab_raw.txt      生产 ai_service_configs 只读导出 (含 CFG|18|sanitizer|... 行: baseUrl/model/apiKey)
//   /tmp/ab_script.txt   episodes 39 的 script_content (2302 字)
//   /tmp/ab_genprompt.txt image_generations id=847 的 prompt (739 字)
//   /tmp/ab_extractor.txt agent_configs id=2 (extractor) 的 system_prompt
//   重新取素材 (只读): 见回执 handoff/DEV_to_PM_msg-20261208-034.json 的「素材来源」段。
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyReasoningEffort, REASONING_EFFORT_BY_CHAIN } from '../../backend/src/utils/reasoning-effort.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const MAT = {
  raw: resolve('/tmp/ab_raw.txt'),
  script: resolve('/tmp/ab_script.txt'),
  genPrompt: resolve('/tmp/ab_genprompt.txt'),
  extractor: resolve('/tmp/ab_extractor.txt'),
}
for (const [k, p] of Object.entries(MAT)) {
  if (!existsSync(p)) {
    console.log(`[AB] 素材缺失 (${k}: ${p}) ⇒ 跳过 A/B (需要只读导出生产素材后再跑)`)
    process.exit(0)
  }
}
const raw = readFileSync(MAT.raw, 'utf8')
const scriptText = readFileSync(MAT.script, 'utf8')
const genPrompt = readFileSync(MAT.genPrompt, 'utf8')
const extractorPrompt = readFileSync(MAT.extractor, 'utf8')

// ── 从只读导出里取 sanitizer 专用配置 (id=18) ───────────────────────────────
const cfgLine = raw.split('\n').find(l => l.startsWith('CFG|18|')) || ''
const cfg = cfgLine.split('|')
const CFG = { serviceType: cfg[2], provider: cfg[3], baseUrl: cfg[4], models: JSON.parse(cfg[5] || '[]') as string[], apiKey: cfg[6] || '' }
const MODEL = CFG.models[0]
const ENDPOINT = `${CFG.baseUrl.replace(/\/+$/, '')}/v1/chat/completions`
if (!CFG.apiKey || !MODEL) {
  console.log('[AB] CFG|18 行解析失败 ⇒ 跳过')
  process.exit(0)
}
console.log(`[AB] 配置: provider=${CFG.provider} model=${MODEL} baseUrl=${CFG.baseUrl} (apiKey 不打印)`)

// ── 工具 ────────────────────────────────────────────────────────────────────
const THINK_BLOCK = /<\s*(think|thinking|reasoning|reflection)\b/i
function hasThinkResidue(text: string): boolean {
  return THINK_BLOCK.test(text) || /^\s*(Note|Output|Result|Here's|Here is)\b/i.test(text.trim())
}
function contentWords(text: string): string[] {
  return [...new Set((text.toLowerCase().match(/[a-z][a-z-]{5,}/g) || []))]
}
function zhBigrams(text: string): string[] {
  const s = text.replace(/\s+/g, '')
  const out = new Set<string>()
  for (let i = 0; i + 2 <= s.length; i++) out.add(s.slice(i, i + 2))
  return [...out]
}
function coverage(words: string[], haystack: string): number {
  if (!words.length) return 1
  const h = haystack.toLowerCase()
  let hit = 0
  for (const w of words) if (h.includes(w.toLowerCase())) hit++
  return hit / words.length
}
function meta(text: string): { ok: boolean; reason: string } {
  if (!text || !text.trim()) return { ok: false, reason: '正文为空' }
  if (hasThinkResidue(text)) return { ok: false, reason: '正文含 thinking / 元评论残留' }
  return { ok: true, reason: 'ok' }
}

type Variant = 'before' | 'after'
async function callLLM(
  label: string,
  variant: Variant,
  body: Record<string, any>,
  tier: string,
): Promise<Record<string, any>> {
  const payload = variant === 'before'
    ? { ...body, extra_body: { reasoning: { enabled: false } } }
    : applyReasoningEffort({ ...body }, { model: MODEL, tier })
  const started = Date.now()
  const resp = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${CFG.apiKey}` },
    body: JSON.stringify(payload),
  })
  const elapsed = Date.now() - started
  const text = await resp.text()
  if (!resp.ok) {
    return { label, variant, status: resp.status, elapsedMs: elapsed, error: text.slice(0, 300), content: '', reasoningTokens: null, completionTokens: null }
  }
  let j: any = {}
  try { j = JSON.parse(text) } catch { /* 保持空 */ }
  const msg = j?.choices?.[0]?.message || {}
  const content = String(msg?.content ?? '')
  const reasoningContent = String(msg?.reasoning_content ?? '')
  return {
    label, variant, status: resp.status, elapsedMs: elapsed,
    finishReason: j?.choices?.[0]?.finish_reason,
    completionTokens: j?.usage?.completion_tokens ?? null,
    reasoningTokens: j?.usage?.completion_tokens_details?.reasoning_tokens ?? null,
    reasoningContentLen: reasoningContent.length,
    content, reasoningContent,
    sentHasExtraBody: !!payload.extra_body,
    sentEffort: payload.reasoning_effort ?? null,
    sentMaxTokens: payload.max_tokens ?? null,
  }
}

// ── 三条真实生产输入 ────────────────────────────────────────────────────────
const CASES = [
  {
    key: '生图prompt去敏改写',
    note: 'image_generations id=847 的 prompt (sanitizer 链路, max_tokens 两边都是 8192)',
    system: extractSanitizerSystem(),
    user: `原文 prompt:\n<<<${genPrompt}>>>`,
    maxTokensBefore: 8192,
    maxTokensAfter: 8192,
    tier: REASONING_EFFORT_BY_CHAIN.promptSanitizer,
    kind: 'en' as const,
  },
  {
    key: 'prompt翻译对齐',
    note: 'image_generations id=847 的 prompt (services/ai.ts 翻译链路, max_tokens 两边都是 8192)',
    system: 'You are translating an AI image generation prompt into fluent English. '
      + 'Preserve all concrete visual details: face / appearance / outfit / scene / lighting / color '
      + '/ camera angle / style tokens (cinematic, anamorphic, shallow DOF, etc.). '
      + 'Output ONLY the English translation — no commentary, no explanation, no thinking blocks. '
      + 'Do NOT preserve any Chinese in the output; the entire result should be English.',
    user: genPrompt,
    maxTokensBefore: 8192,
    maxTokensAfter: 8192,
    tier: REASONING_EFFORT_BY_CHAIN.promptTranslation,
    kind: 'en' as const,
  },
  {
    key: 'agent-角色提取',
    note: 'agent_configs id=2 extractor system_prompt + episodes 39 剧本 (改前 max_tokens=16384, 改后=8192)',
    system: extractorPrompt,
    user: scriptText,
    maxTokensBefore: 16384,
    maxTokensAfter: 8192,
    tier: REASONING_EFFORT_BY_CHAIN.agent,
    kind: 'zh' as const,
  },
]

/** 从 prompt-sanitizer.ts 源码里取出真实改写 system instruction (数组字面量) */
function extractSanitizerSystem(): string {
  const src = readFileSync(resolve(ROOT, 'backend/src/utils/prompt-sanitizer.ts'), 'utf8')
  const start = src.indexOf('const SYSTEM_INSTRUCTION_BASE = [')
  if (start < 0) return '你是一名视觉概念设计师,任务是把描述改写成中性、更容易被图像 API 接受的视觉画面。'
  const end = src.indexOf('\n]', start)
  const block = src.slice(src.indexOf('[', start) + 1, end)
  const parts = [...block.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(m => m[1])
  return parts.join('\n')
}

async function main() {
  // ── 跑 ──────────────────────────────────────────────────────────────────────
  const rows: any[] = []
  for (const c of CASES) {
    const before = await callLLM(c.key, 'before', {
      model: MODEL,
      messages: [{ role: 'system', content: c.system }, { role: 'user', content: c.user }],
      temperature: 0.4,
      max_tokens: c.maxTokensBefore,
    }, c.tier)
    const after = await callLLM(c.key, 'after', {
      model: MODEL,
      messages: [{ role: 'system', content: c.system }, { role: 'user', content: c.user }],
      temperature: 0.4,
      max_tokens: c.maxTokensAfter,
    }, c.tier)
    const keys = c.kind === 'zh' ? zhBigrams(c.user) : contentWords(c.user)
    const covB = coverage(keys, before.content || '')
    const covA = coverage(keys, after.content || '')
    const mB = meta(before.content || '')
    const mA = meta(after.content || '')
    rows.push({
      case: c.key, note: c.note,
      before: { ...before, meta: mB, coverage: +covB.toFixed(3) },
      after: { ...after, meta: mA, coverage: +covA.toFixed(3) },
      delta: {
        reasoningTokens: (before.reasoningTokens ?? 0) - (after.reasoningTokens ?? 0),
        elapsedMs: before.elapsedMs - after.elapsedMs,
        coverage: +(covA - covB).toFixed(3),
      },
    })
    console.log(`\n── ${c.key}`)
    for (const [v, r, m] of [['改前', before, mB], ['改后', after, mA]] as const) {
      console.log(`  ${v}: status=${r.status} finish=${r.finishReason} completion=${r.completionTokens} reasoning=${r.reasoningTokens} `
        + `reasoningContentLen=${r.reasoningContentLen} contentLen=${(r.content || '').length} ${r.elapsedMs}ms `
        + `extraBody=${r.sentHasExtraBody} effort=${r.sentEffort} maxTokens=${r.sentMaxTokens} 正文=${m.reason} 关键信息覆盖=${v === '改前' ? covB.toFixed(3) : covA.toFixed(3)}`)
      if (r.error) console.log(`    error: ${r.error}`)
    }
    console.log(`  Δ(reasoning_tokens 改前-改后)=${rows[rows.length - 1].delta.reasoningTokens} `
      + `Δ(耗时)=${rows[rows.length - 1].delta.elapsedMs}ms Δ(关键信息覆盖)=${rows[rows.length - 1].delta.coverage}`)
  }

  // ★ 完整结果落文件 (stdout 只留摘要, 免得刷屏)
  writeFileSync('/tmp/ab_result.json', JSON.stringify({ model: MODEL, calls: rows.length, rows }, null, 2))
  console.log(`\n${'='.repeat(70)}`)
  console.log(`A/B 汇总: ${rows.length} 条输入 × 改前改后 = ${rows.length * 2} 次调用; 完整结果见 /tmp/ab_result.json`)
  console.log('='.repeat(70))

}
main().catch((e) => { console.error(e); process.exit(1) })
