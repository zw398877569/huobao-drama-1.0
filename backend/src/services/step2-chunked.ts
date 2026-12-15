/**
 * ★ msg-20261214-013 (AC4) —— step2 的【分批生成】（单次输出体量不得越限）
 *
 * 【为什么】(PM 单 msg-20261214-013 硬证据)
 *   ep42 走 wizard 拆解时 attempt=0 出现 `json-parse-failed`（rawLen=80686, cleanedLen=80686,
 *   内容开头是正常 shot_details ⇒ 疑为尾部截断）⇒ 36 镜单次输出的 JSON 体量已顶到解析上限。
 *   ★ 而 009 AC9 原来的纠正路线（把约束回喂给 LLM 让它重跑 step2）会【再加长输入输出】⇒ 更容易撞上限。
 *   ⇒ 本单把纠正改成【代码层写回】, 并且把 step2 本身改成【分批生成】: 每批 ≤ MAX_SHOTS_PER_STEP2_CALL 镜
 *     ⇒ 单次输出的体量受控 ⇒ 不再撞解析上限。
 *   ★ 某批失败 ⇒ 只重跑那批（已完成批次的产出保留在 fullDetails ⇒ 进度不丢）。
 */

export const MAX_SHOTS_PER_STEP2_CALL = 16

export interface Step2Chunk {
  /** 在 plan 数组里的下标 */
  indices: number[]
  /** 对应的剧本/分镜号（step1 的 shot_number） */
  shotNumbers: number[]
}

/** ★ 按 plan 顺序切成若干批（每批 ≤ max 镜） */
export function buildStep2Chunks(plan: any[], max: number = MAX_SHOTS_PER_STEP2_CALL): Step2Chunk[] {
  const list = plan || []
  if (!Array.isArray(list) || list.length === 0) return []
  const size = Math.max(1, Math.floor(max) || MAX_SHOTS_PER_STEP2_CALL)
  const chunks: Step2Chunk[] = []
  for (let i = 0; i < list.length; i += size) {
    const slice = list.slice(i, i + size)
    chunks.push({
      indices: slice.map((_, k) => i + k),
      shotNumbers: slice.map((p: any) => Number(p?.shot_number)).filter((n: number) => Number.isFinite(n)),
    })
  }
  return chunks
}

/**
 * ★ 分批生成的 user prompt（只输出本批这几镜; 其余内容照常写）。
 *   ★ ctx.script 给【整集剧本】⇒ LLM 仍有完整上下文（上下文长不影响【输出体量】）。
 */
export function buildStep2ChunkPrompt(
  chunk: Step2Chunk,
  parts: {
    plan?: any[]
    scenes?: unknown
    characters?: unknown
    script?: string
    script_dialogue?: unknown
  },
): Record<string, unknown> {
  const fullPlan = parts.plan || []
  const planSubset = chunk.indices.map(i => fullPlan[i]).filter(Boolean)
  return {
    mode: 'chunked_generation',
    instructions: [
      '【分批生成】整集镜头较多, 单次输出过长会解析失败 ⇒ 这一轮只输出下面这几镜。',
      '只输出列出的这几镜, shot_details 数组的数量必须与列出的镜数一致, shot_number 用给定的。',
      '台词只能从 ctx.script_dialogue 里【逐字复制】(不许压缩/改写/合并/截短)。',
      '画面内容照常写（描述 / 景别 / 机位 / 运镜 / 时长 / image_prompt_permanent 等）。',
      '★ 剧本里的构图约束（如『画面里没有人』）由【代码层】兜底写回, 你不必自己写（写了也不冲突）。',
    ].join('\n'),
    target_shot_numbers: chunk.shotNumbers,
    step1_plan: planSubset,
    ctx: {
      script: parts.script || '',
      script_dialogue: parts.script_dialogue || [],
      scenes: parts.scenes,
      characters: parts.characters,
    },
  }
}

/**
 * ★ 把本批的产出合并回整集（只收本批的镜; 已有的同号镜被替换; 按镜号排序）。
 *   ★ 不丢其它批次的产出 ⇒ 某批失败重跑时, 已完成批次的内容仍在。
 */
export function mergeChunkDetails(full: any[], returned: any[], chunk: Step2Chunk): any[] {
  const byNumber = new Map<number, any>()
  for (const d of full || []) {
    const n = Number(d?.shot_number)
    if (Number.isFinite(n)) byNumber.set(n, d)
  }
  const allowed = new Set(chunk.shotNumbers)
  for (const d of returned || []) {
    const n = Number(d?.shot_number)
    if (!Number.isFinite(n)) continue
    if (allowed.size > 0 && !allowed.has(n)) continue   // 只收本批的镜（模型多吐的不要）
    byNumber.set(n, d)
  }
  return [...byNumber.values()].sort((a, b) => Number(a?.shot_number || 0) - Number(b?.shot_number || 0))
}
