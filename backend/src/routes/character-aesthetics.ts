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
import { and, eq } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { success, badRequest } from '../utils/response.js'
import { generateImage } from '../services/image-generation.js'
import { getActiveConfig } from '../services/ai.js'
import {
  AESTHETIC_THUMBNAIL_IMAGE_TYPE,
  AESTHETIC_THUMBNAIL_SUBJECTS,
  buildAestheticThumbnailFixtures,
} from '../constants/character-aesthetic-thumbnails.js'
import {
  AESTHETIC_DIMENSIONS,
  CHARACTER_AESTHETICS,
  CHARACTER_AESTHETIC_FAMILIES,
  CHARACTER_AESTHETIC_MODIFIERS,
  getCharacterAestheticOption,
} from '../constants/character-aesthetics.js'
// ★ msg-20261225-019 (AC3): 角色级【异化观感】override 的候选 (前端不硬编码)
import { CHARACTER_AESTHETIC_OVERRIDES } from '../constants/character-aesthetic-overrides.js'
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
    // ★ msg-20261225-015 (B1): 两段结构 —— 脸型族（3 个）+ 修饰（可选）
    families: CHARACTER_AESTHETIC_FAMILIES.map(t => ({
      slug: t.slug, label: t.label, hint: t.hint ?? null, tokens: t.tokens,
      keywords: t.keywords, conflictWords: t.conflictWords,
      dimensions: t.dimensions.map(d => ({ dim: d.dim, sentence: d.sentence })),
    })),
    modifiers: CHARACTER_AESTHETIC_MODIFIERS.map(t => ({
      slug: t.slug, label: t.label, hint: t.hint ?? null, tokens: t.tokens,
      keywords: t.keywords, conflictWords: t.conflictWords,
      dimensions: t.dimensions.map(d => ({ dim: d.dim, sentence: d.sentence })),
    })),
    // ★ msg-20261225-019 (AC3): 角色级异化观感候选 (角色卡下拉用; 前端不硬编码)
    overrides: CHARACTER_AESTHETIC_OVERRIDES.map(o => ({
      slug: o.slug, label: o.label, hint: o.hint ?? null, tokens: o.tokens,
      keywords: o.keywords,
      dimensions: o.dimensions.map(d => ({ dim: d.dim, sentence: d.sentence })),
    })),
    // ★ msg-20261224-009: 实例图的主体清单 (前端不硬编码) + 实例图的 image_type
    thumbnailSubjects: AESTHETIC_THUMBNAIL_SUBJECTS.map(x => ({ key: x.key, label: x.label })),
    thumbnailImageType: AESTHETIC_THUMBNAIL_IMAGE_TYPE,
    conflictWords: styleConflictWordList(),
    preview: {
      ...preview,
      droppedSentences: comp.droppedSentences,
    },
    drama: dramaState,
  })
})


/**
 * ★ msg-20261224-009 (AC6): 【用户在 app 里点一次 ⇒ 产出 8 张实例图】(4 档 × 男女)
 *
 *   ★ 本单【不生成任何图】—— 只有用户点那个按钮才会走到这里 (扣费动作归用户)。
 *   ★ 每张提示词 = 主体常量 + 该档 token（逐字取自档位表）+ 光位 ⇒ 8 张之间唯一的变量是档位。
 *   ★ 幂等: 同一 (档位, 主体) 15 分钟内已有在跑的 ⇒ 复用那条 (不重复调 provider / 不重复扣费),
 *     与生图路由的 in-flight 复用同一口径。
 */
app.post('/thumbnails', async (c) => {
  const config = getActiveConfig('image', { silent: true })
  if (!config) return badRequest(c, '没有可用的生图配置（image）⇒ 先在设置里配一个')

  const fixtures = buildAestheticThumbnailFixtures()
  const ids: number[] = []
  const reused: number[] = []
  const failed: Array<{ tier: string; subject: string; error: string }> = []

  for (const fx of fixtures) {
    // ★ in-flight 复用 (同档位 + 同主体 + processing + ≤15min)
    const inflight = db.select()
      .from(schema.imageGenerations)
      .where(and(
        eq(schema.imageGenerations.imageType, AESTHETIC_THUMBNAIL_IMAGE_TYPE),
        eq(schema.imageGenerations.style, fx.tierSlug),
        eq(schema.imageGenerations.frameType, fx.subjectKey),
        eq(schema.imageGenerations.status, 'processing'),
      ))
      .all()[0]
    const fresh = inflight?.updatedAt ? (Date.now() - Date.parse(String(inflight.updatedAt))) < 15 * 60 * 1000 : false
    if (inflight && fresh) {
      ids.push(inflight.id)
      reused.push(inflight.id)
      continue
    }
    try {
      const id = await generateImage({
        prompt: fx.prompt,
        negativePrompt: fx.negativePrompt,
        // ★ 落库可查: image_type=业务类型 / style=档位 slug / frame_type=主体标识 / seed=固定 seed
        imageType: AESTHETIC_THUMBNAIL_IMAGE_TYPE,
        style: fx.tierSlug,
        frameType: fx.subjectKey,
        seed: fx.seed,
        configId: config.configId,
      })
      ids.push(id)
    } catch (err: any) {
      failed.push({ tier: fx.tierSlug, subject: fx.subjectKey, error: err?.message || String(err) })
    }
  }

  return success(c, {
    ids,
    reused,
    failed,
    // ★ fixture 明细回给前端 (用户要过目主体常量; 与 token 定稿同口径)
    fixtures: fixtures.map(f => ({
      tier: f.tierSlug, tierLabel: f.tierLabel,
      subject: f.subjectKey, subjectLabel: f.subjectLabel,
      prompt: f.prompt, lighting: f.lighting, seed: f.seed,
    })),
  })
})

export default app
