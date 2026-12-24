/**
 * ★ msg-20261224-007 —— GET /api/v1/character-aesthetics
 *
 * 【为什么有这个接口】(AC3)
 *   角色美学档位表之前是【前端硬编码】的 (frontend/app/composables/useCharacterAesthetics.ts)
 *   ⇒ 后端加一档, 前端不知道 ⇒ 两边迟早走偏。
 *   ⇒ 这里把档位表 / 维度映射 / 冲突词 / 最终拼接预览 一次性给前端 ⇒ 前端只渲染, 不硬编码。
 *
 * 【返回】
 *   tiers        : 4 档 (slug / label / hint / tokens / keywords / conflictWords / dimensions)
 *   dimensions   : 全局 ≤6 维 (dim / label / keywords) —— 自由文本命中 ⇒ 降权
 *   conflictWords: 画风冲突词全集 (只读复用画风预设的 conflictWords + 画风 label) —— 只警告, 不自动剥词
 *   preview      : ?tier=&note= (可选 drama_id) ⇒ 最终拼接预览 (档位 token + 译文 + 降权后的结果)
 *
 * ★ 零扣费: 本接口不调任何模型 (译文只来自存时翻好的 note_en)。
 */
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success } from '../utils/response.js'
import {
  AESTHETIC_DIMENSIONS,
  CHARACTER_AESTHETICS,
  getCharacterAestheticOption,
} from '../constants/character-aesthetics.js'
import {
  buildComposition,
  composeTierTokens,
  decodeNoteTranslation,
  resolveAestheticTierSlug,
  styleConflictWordList,
} from '../utils/character-aesthetic-v2.js'

const app = new Hono()

app.get('/', async (c) => {
  const q = c.req.query()
  const dramaId = q.drama_id ? Number(q.drama_id) : null

  // ★ 当前剧集的状态 (有 drama_id 时) —— 前端弹窗用它显示『暂未生效 / 可重试』
  let dramaState: {
    slug: string
    noteRaw: string | null
    noteEnRaw: string | null
    noteEnglish: string | null
    noteStatus: string
    replacedDims: string[]
  } | null = null
  if (dramaId && Number.isFinite(dramaId)) {
    const [drama] = db.select({
      v2: schema.dramas.characterAestheticV2,
      legacy: schema.dramas.characterAesthetic,
      note: schema.dramas.characterAestheticNote,
      noteEn: schema.dramas.characterAestheticNoteEn,
      metadata: schema.dramas.metadata,
    })
      .from(schema.dramas).where(eq(schema.dramas.id, dramaId)).all()
    if (drama) {
      let replaced: string[] = []
      try {
        const parsed = drama.metadata ? JSON.parse(String(drama.metadata)) : null
        const list = parsed?.character_aesthetic_replaced_dims
        if (Array.isArray(list)) replaced = list.map((x: any) => String(x || '')).filter(Boolean)
      } catch { /* metadata 坏 JSON ⇒ 当没有 */ }
      const decoded = decodeNoteTranslation(drama.noteEn, drama.note)
      dramaState = {
        slug: resolveAestheticTierSlug(drama.v2, drama.legacy),
        noteRaw: drama.note ? String(drama.note) : null,
        noteEnRaw: drama.noteEn ? String(drama.noteEn) : null,
        noteEnglish: decoded.status === 'ok' ? decoded.english : null,
        noteStatus: decoded.status,
        replacedDims: replaced,
      }
    }
  }

  const tierSlug = String(q.tier ?? '').trim() || dramaState?.slug || 'neutral'
  const note = q.note !== undefined && q.note !== null ? String(q.note) : (dramaState?.noteRaw ?? null)
  const tier = getCharacterAestheticOption(tierSlug)
  const replacedDims = q.replaced ? String(q.replaced).split(',').map(s => s.trim()).filter(Boolean) : (dramaState?.replacedDims ?? [])

  const comp = composeTierTokens(tier, note, replacedDims)
  // ★ 译文只认【库里那篇原文翻好的、且指纹对得上】的版本。
  //   请求里带了别的 note (预览还没保存的输入) ⇒ 那篇 note 没有译文 ⇒ pending (UI: 暂未生效, 可重试)。
  const storedDecoded = dramaState ? decodeNoteTranslation(dramaState.noteEnRaw, dramaState.noteRaw) : { english: null as string | null, status: 'pending' as const }
  const noteChanged = q.note !== undefined && q.note !== null && String(q.note) !== (dramaState?.noteRaw ?? '')
  const effectiveEnglish = noteChanged ? null : storedDecoded.english
  const effectiveStatus = noteChanged ? ('pending' as const) : storedDecoded.status
  const preview = buildComposition({
    tierSlug,
    note,
    noteEnglish: effectiveEnglish,
    noteStatus: effectiveStatus,
    replacedDims,
    blacklist: styleConflictWordList(),
  })

  return success(c, {
    tiers: CHARACTER_AESTHETICS.map(t => ({
      slug: t.slug,
      label: t.label,
      hint: t.hint ?? null,
      tokens: t.tokens,
      keywords: t.keywords,
      conflictWords: t.conflictWords,
      dimensions: t.dimensions.map(d => ({ dim: d.dim, sentence: d.sentence })),
    })),
    dimensions: AESTHETIC_DIMENSIONS.map(d => ({ dim: d.dim, label: d.label, keywords: d.keywords })),
    conflictWords: styleConflictWordList(),
    preview: {
      ...preview,
      droppedSentences: comp.droppedSentences,
    },
    drama: dramaState,
  })
})

export default app
