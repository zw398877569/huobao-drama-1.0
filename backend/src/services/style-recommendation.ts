/**
 * ★ msg-20261207-024 组 C —— 『按这个剧本推荐画风』。
 *
 * 【口径 (PM 拍板, 不可自行放宽)】
 *   · 只调【文本模型】读该集剧本 → 返回 3~5 种候选 + 排序 + 每种一句理由 + 适合题材 + 一句话画出来长什么样。
 *   · ★ 推荐结果【只展示不写入】—— 必须由人点选才写 dramas.style (选择权留给人)。
 *   · 推荐失败【不阻断拆解流程】(前端自己提示 + 允许重试即可)。
 *   · 不触发生图 (只调文本模型; 生图是另一件事、另一笔费用)。
 *
 * 【模块结构】
 *   buildRecommendPrompt()  —— 纯函数 (拼提示词) ⇒ 断言台可离线判定
 *   parseStyleCandidates()  —— 纯函数 (解析模型返回) ⇒ 断言台可离线判定
 *   recommendStylesForScript() —— 真正调文本模型 (只有用户点按钮时才走)
 */
import { getTextConfig, getTextChatCompletionsUrl } from './ai.js'
import { VISUAL_STYLES } from '../utils/visual-style-prompt.js'
import { logTaskProgress, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'

export interface StyleCandidate {
  slug: string
  label: string
  /** 排序 (1 = 最推荐) */
  rank: number
  /** 一句理由: 为什么这个剧本适合这个画风 */
  reason: string
  /** 适合什么题材 */
  genre: string
  /** 一句话: 画出来长什么样 */
  look: string
}

export interface StyleRecommendResult {
  candidates: StyleCandidate[]
  /** 模型原始返回 (便于排障 / flow-log 留痕) */
  raw?: string
}

/** 可选画风的清单 (给模型看的) —— 数据源 = 风格预设表 (单一事实源) */
export function listStyleOptionsForPrompt(): { slug: string; label: string; hint: string }[] {
  return VISUAL_STYLES.map((s) => ({
    slug: s.slug,
    label: s.label,
    hint: s.hint || '',
  }))
}

/**
 * 纯函数: 拼『按剧本推荐画风』的提示词。
 * ★ 候选里的 slug 必须来自风格预设表 —— 模型不许自造风格。
 */
export function buildRecommendPrompt(script: string, options?: { slug: string; label: string; hint: string }[]): string {
  const opts = options && options.length ? options : listStyleOptionsForPrompt()
  const list = opts.map((o) => `- ${o.slug} (${o.label})${o.hint ? ` — 适合: ${o.hint}` : ''}`).join('\n')
  const body = String(script || '').slice(0, 6000)
  return [
    '你是短剧美术指导。下面给你一集短剧剧本, 请从给定的画风清单里挑 3~5 种最合适的, 并按推荐度排序。',
    '',
    '【可选画风清单】(只能从这些 slug 里选, 不许自造风格):',
    list,
    '',
    '【剧本】',
    body || '(剧本为空)',
    '',
    '【输出要求】只输出一个 JSON 对象, 不要任何解释文字, 格式:',
    '{"candidates":[{"slug":"<上面的slug>","reason":"<一句理由, 为什么这个剧本适合它>","genre":"<适合什么题材>","look":"<一句话: 画出来长什么样>"}]}',
    '· candidates 数量 3~5 个, 按推荐度从高到低排列',
    '· reason / genre / look 都是中文, 各一句话以内',
  ].join('\n')
}

/**
 * 纯函数: 解析模型返回的候选列表 (容错: markdown 围栏 / 前后废话 / 未知 slug 一律丢掉)。
 * ★ 未知 slug 丢掉而不是硬塞 —— 前端点选要按 slug 回填, 塞了假的会写坏 dramas.style。
 */
export function parseStyleCandidates(raw: string): StyleCandidate[] {
  const known = new Map(VISUAL_STYLES.map((s) => [s.slug, s]))
  let text = String(raw || '').trim()
  const fence = text.match(/```(?:json)?\s*([\s\S]*?)```/i)
  if (fence) text = fence[1].trim()
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return []
  let obj: any
  try { obj = JSON.parse(text.slice(start, end + 1)) } catch { return [] }
  const list = Array.isArray(obj?.candidates) ? obj.candidates : Array.isArray(obj) ? obj : []
  const out: StyleCandidate[] = []
  const seen = new Set<string>()
  for (const item of list) {
    const slug = String(item?.slug ?? '').trim().toLowerCase()
    if (!known.has(slug) || seen.has(slug)) continue
    seen.add(slug)
    out.push({
      slug,
      label: known.get(slug)!.label,
      rank: out.length + 1,
      reason: String(item?.reason ?? '').trim().slice(0, 200),
      genre: String(item?.genre ?? '').trim().slice(0, 120),
      look: String(item?.look ?? '').trim().slice(0, 200),
    })
    if (out.length >= 5) break
  }
  return out
}

/**
 * 真正调文本模型 (只有用户点『按这个剧本推荐画风』才走这条路)。
 * ★ 失败时抛错 —— 由路由转成友好提示, 不阻断拆解流程。
 */
export async function recommendStylesForScript(script: string): Promise<StyleRecommendResult> {
  const config = getTextConfig()
  const url = getTextChatCompletionsUrl(config)
  const prompt = buildRecommendPrompt(script)
  logTaskProgress('StyleRecommend', 'llm-call-begin', { chars: String(script || '').length })
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages: [
        { role: 'system', content: '你是短剧美术指导。只输出 JSON, 不要解释。' },
        { role: 'user', content: prompt },
      ],
      temperature: 0.6,
      max_tokens: 1200,
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(90_000),
  })
  if (!resp.ok) {
    const errText = await resp.text().catch(() => '')
    logTaskWarn('StyleRecommend', 'llm-call-failed', { status: resp.status, body: errText.slice(0, 300) })
    throw new Error(`推荐画风的模型调用失败 (${resp.status})`)
  }
  const data: any = await resp.json()
  const raw = String(data?.choices?.[0]?.message?.content ?? '').trim()
  const candidates = parseStyleCandidates(raw)
  logTaskSuccess('StyleRecommend', 'llm-call-complete', { candidates: candidates.length })
  if (!candidates.length) throw new Error('推荐画风的模型返回无法解析, 请重试或手动选择画风')
  return { candidates, raw }
}
