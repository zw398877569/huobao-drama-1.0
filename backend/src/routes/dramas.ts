import { Hono } from 'hono'
import { eq, and, isNull, like, desc } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
// ★ 单 msg-20261127-002: 剧集画幅存 dramas.metadata (不改 schema)
import { stringifyDramaMetadata } from '../utils/drama-aspect.js'
import { DEFAULT_TEMPLATE_ID } from '../prompt-templates/index.js'
import { success, badRequest, notFound, created, now } from '../utils/response.js'
import { toSnakeCase, toSnakeCaseArray } from '../utils/transform.js'
import { getActiveVideoConfigLabel, translateImagePromptToEnglish } from '../services/ai.js'
// ★ msg-20261224-007: 角色美学 v2 —— note 的存时翻译 (指纹头写进 note_en)
import { encodeNoteTranslation } from '../utils/character-aesthetic-v2.js'
// ★ msg-20261219-001: 删剧连带清该剧所有集的素材 (软删语义不变, 只多清磁盘文件)
import { cleanupDramaAssets } from '../services/asset-cleanup-service.js'
// ★ Sprint 50 T2 (PM msg-20261117-201): 存量角色重算要有 flow-log 记录 (处理了哪些角色/新旧值)
import { logTaskProgress, logTaskSuccess, logTaskWarn } from '../utils/task-logger.js'
// ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数的批量自动推导
import {
  deriveCharacterVoiceParams, serializeVoiceParams, isVoiceParamsEmpty, parseVoiceParams,
} from '../services/character-voice-params.js'

const app = new Hono()

/**
 * ★ msg-20261224-007: 往 drama.metadata 里合并一个键 (不加列) ——
 *   「用户显式替代了哪几个维度」(AC9 的按钮) 存在这里。
 */
function mergeDramaMetadata(current: string | null | undefined, patch: Record<string, unknown>): string {
  let base: any = {}
  try { base = current ? JSON.parse(String(current)) : {} } catch { base = {} }
  if (!base || typeof base !== 'object' || Array.isArray(base)) base = {}
  return JSON.stringify({ ...base, ...patch })
}

/**
 * ★ msg-20261224-007 (AC6 / V4): note 的存时翻译 —— 复用现成的 translateImagePromptToEnglish
 *   (拍板清单 §1-6: 不新建服务)。★ 只在【存时】翻一次 (逐镜翻 ⇒ 跨镜脸漂)。
 *   @returns 英文译文; 失败抛错 (调用方按『note 整条不生效』处理, 绝不塞中文原文)。
 */
async function translateAestheticNote(note: string): Promise<string> {
  const raw = String(note || '').trim()
  if (!raw) throw new Error('空 note')
  const out = String(await translateImagePromptToEnglish(raw) || '').trim()
  if (!out) throw new Error('译文为空')
  // ★ 译文里还有中文 ⇒ 当失败 (绝不塞中文进英文 prompt)
  if (/[\u4e00-\u9fff]/.test(out)) throw new Error('译文仍含中文')
  return out
}

// GET /dramas - List dramas
app.get('/', async (c) => {
  const page = Number(c.req.query('page') || 1)
  const pageSize = Number(c.req.query('page_size') || 20)
  const status = c.req.query('status')
  const keyword = c.req.query('keyword')

  let query = db.select().from(schema.dramas).where(isNull(schema.dramas.deletedAt))

  const allRows = await query.orderBy(desc(schema.dramas.updatedAt))
  let filtered = allRows

  if (status) filtered = filtered.filter(d => d.status === status)
  if (keyword) filtered = filtered.filter(d => d.title.includes(keyword))

  const total = filtered.length
  const items = filtered.slice((page - 1) * pageSize, page * pageSize)

  // Attach episode/character/scene counts
  const enriched = await Promise.all(items.map(async (drama) => {
    // ★ Sprint 26 Task B: 过滤已软删的剧集 (否则删掉的集还显示在剧集列表里 = 删除没生效)
    const eps = await db.select().from(schema.episodes)
      .where(and(eq(schema.episodes.dramaId, drama.id), isNull(schema.episodes.deletedAt)))
    const chars = await db.select().from(schema.characters)
      .where(eq(schema.characters.dramaId, drama.id))
    const scns = await db.select().from(schema.scenes)
      .where(eq(schema.scenes.dramaId, drama.id))
    return {
      ...toSnakeCase(drama),
      tags: drama.tags ? JSON.parse(drama.tags) : [],
      total_episodes: eps.length,
      episodes: toSnakeCaseArray(eps).map((ep: any) => ({
      ...ep,
      // 2026-10-12 sprint 43 FIX-7: 跟后端 getActiveConfig('video') 行为对齐, 不再误显示"未配置"
      activeVideoConfigLabel: getActiveVideoConfigLabel(ep.videoConfigId),
    })),
      characters: toSnakeCaseArray(chars),
      scenes: toSnakeCaseArray(scns),
    }
  }))

  return success(c, {
    items: enriched,
    pagination: { page, page_size: pageSize, total, total_pages: Math.ceil(total / pageSize) },
  })
})

// POST /dramas - Create drama
app.post('/', async (c) => {
  const body = await c.req.json()
  const ts = now()
  const res = db.insert(schema.dramas).values({
    title: body.title,
    description: body.description,
    genre: body.genre,
    // ★ msg-20261207-024 组 C: 建集时画风可留空 ⇒ 落 NULL (空串会让下游分不清"没选"与"选了空")
    //   全链路兜底: resolveVisualStyle(null) → 写实 (VISUAL_STYLES[0]); 拆解/生图各环节都不报错
    style: body.style ? String(body.style) : null,
    // 2026-09-23: 角色美学独立维度, nullable, 默认 null → 代码 fallback 'neutral'
    characterAesthetic: body.character_aesthetic ?? null,
    tags: body.tags ? JSON.stringify(body.tags) : null,
    metadata: stringifyDramaMetadata(body.metadata),
    status: 'draft',
    createdAt: ts,
    updatedAt: ts,
  }).run()

  const [result] = db.select().from(schema.dramas)
    .where(eq(schema.dramas.id, Number(res.lastInsertRowid))).all()

  // Create default episodes
  const totalEpisodes = body.total_episodes || 1
  for (let i = 1; i <= totalEpisodes; i++) {
    db.insert(schema.episodes).values({
      dramaId: result.id,
      episodeNumber: i,
      title: `第${i}集`,
      status: 'draft',
      // ★ Sprint 25 (PM msg-20261027-112): 新建 drama 的默认 episode 模板 = H3 (同上, 必须显式写)
      promptTemplate: DEFAULT_TEMPLATE_ID,
      createdAt: ts,
      updatedAt: ts,
    }).run()
  }

  return created(c, toSnakeCase(result))
})


// GET /dramas/stats — must be before /:id
app.get('/stats', async (c) => {
  const all = db.select().from(schema.dramas).where(isNull(schema.dramas.deletedAt)).all()
  const byStatus = Object.entries(
    all.reduce((acc, d) => {
      acc[d.status || 'draft'] = (acc[d.status || 'draft'] || 0) + 1
      return acc
    }, {} as Record<string, number>)
  ).map(([status, count]) => ({ status, count }))
  return success(c, { total: all.length, by_status: byStatus })
})

// GET /dramas/:id - Get drama detail
app.get('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const [drama] = await db.select().from(schema.dramas).where(eq(schema.dramas.id, id))
  if (!drama) return notFound(c, '剧本不存在')

  // ★ Sprint 26 Task B: 同样过滤已软删的剧集
  const eps = await db.select().from(schema.episodes)
    .where(and(eq(schema.episodes.dramaId, id), isNull(schema.episodes.deletedAt)))
  const chars = await db.select().from(schema.characters)
    .where(eq(schema.characters.dramaId, id))
  const scns = await db.select().from(schema.scenes)
    .where(eq(schema.scenes.dramaId, id))
  const prps = await db.select().from(schema.props)
    .where(eq(schema.props.dramaId, id))

  return success(c, {
    ...toSnakeCase(drama),
    tags: drama.tags ? JSON.parse(drama.tags) : [],
    episodes: toSnakeCaseArray(eps).map((ep: any) => ({
      ...ep,
      // 2026-10-12 sprint 43 FIX-7: 跟后端 getActiveConfig('video') 行为对齐, 不再误显示"未配置"
      activeVideoConfigLabel: getActiveVideoConfigLabel(ep.videoConfigId),
    })),
    characters: toSnakeCaseArray(chars),
    scenes: toSnakeCaseArray(scns),
    props: toSnakeCaseArray(prps),
  })
})

// PUT /dramas/:id - Update drama
app.put('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json()
  const updates: Record<string, any> = { updatedAt: now() }
  if (body.title !== undefined) updates.title = body.title
  if (body.description !== undefined) updates.description = body.description
  if (body.genre !== undefined) updates.genre = body.genre
  if (body.style !== undefined) updates.style = body.style
  if (body.character_aesthetic !== undefined) updates.characterAesthetic = body.character_aesthetic
  // ★ msg-20261224-007 (AC4/AC5): v2 档位 + 中文原文 (存量剧集没这两个键 ⇒ 旧列继续生效 ⇒ 零回归)
  if (body.character_aesthetic_v2 !== undefined) updates.characterAestheticV2 = body.character_aesthetic_v2 || null
  if (body.character_aesthetic_note !== undefined) updates.characterAestheticNote = body.character_aesthetic_note || null
  // ★ 用户显式点了「用我的写法替代该维度」(AC9) ⇒ 记进 drama.metadata (不加列)
  if (Array.isArray(body.character_aesthetic_replaced_dims)) {
    const [current] = db.select({ metadata: schema.dramas.metadata })
      .from(schema.dramas).where(eq(schema.dramas.id, id)).all()
    updates.metadata = mergeDramaMetadata(current?.metadata, {
      character_aesthetic_replaced_dims: body.character_aesthetic_replaced_dims.map((x: any) => String(x || '')).filter(Boolean),
    })
  }
  if (body.status !== undefined) updates.status = body.status
  if (body.tags !== undefined) updates.tags = JSON.stringify(body.tags)
  if (body.metadata !== undefined) {
    // ★ 单 002: 支持传对象或 JSON 字符串, 统一按字符串落库 (dramas.metadata 是 TEXT)
    updates.metadata = stringifyDramaMetadata(body.metadata)
  }
  const [before] = db.select({ note: schema.dramas.characterAestheticNote })
    .from(schema.dramas).where(eq(schema.dramas.id, id)).all()
  db.update(schema.dramas).set(updates).where(eq(schema.dramas.id, id)).run()

  // ★ msg-20261224-007 (AC6 / V4): 存时翻一次 —— 【保存立即回, 后台翻完回填】。
  //   翻译失败 ⇒ note 整条不生效 (生成期只用档位 token, 绝不塞中文原文) + UI 明示可重试。
  const nextNote = body.character_aesthetic_note !== undefined ? String(body.character_aesthetic_note || '') : (before?.note || '')
  const noteChanged = body.character_aesthetic_note !== undefined && nextNote !== String(before?.note || '')
  if (noteChanged && nextNote.trim()) {
    void (async () => {
      try {
        const english = await translateAestheticNote(nextNote)
        db.update(schema.dramas)
          .set({ characterAestheticNoteEn: encodeNoteTranslation(nextNote, english), updatedAt: now() })
          .where(eq(schema.dramas.id, id)).run()
        logTaskProgress('DramaAPI', 'aesthetic-note-translated', { dramaId: id, chars: english.length })
      } catch (err: any) {
        logTaskWarn('DramaAPI', 'aesthetic-note-translate-failed', {
          dramaId: id,
          error: err?.message || String(err),
          hint: 'note 整条不生效 (绝不塞中文原文); 档位 token 不受影响; UI 明示可重试',
        })
      }
    })()
  }
  return success(c)
})

/**
 * ★ msg-20261224-007 (AC10): 重新翻译 note —— 弹窗里的「重新翻译」按钮调它。
 *   ★ 同步返回译文 (前端当场更新预览); 成功后回填 note_en (带指纹头)。
 *   ★ 失败 ⇒ 返回 status='failed' + 不写 note_en ⇒ note 整条不生效, 档位 token 不受影响。
 */
app.post('/:id/character-aesthetic-note/translate', async (c) => {
  const id = Number(c.req.param('id'))
  const body = await c.req.json().catch(() => ({} as any))
  const [row] = db.select({ note: schema.dramas.characterAestheticNote })
    .from(schema.dramas).where(eq(schema.dramas.id, id)).all()
  const note = body?.note !== undefined ? String(body.note || '') : String(row?.note || '')
  if (!note.trim()) return success(c, { status: 'none', english: null })
  try {
    const english = await translateAestheticNote(note)
    db.update(schema.dramas)
      .set({ characterAestheticNoteEn: encodeNoteTranslation(note, english), updatedAt: now() })
      .where(eq(schema.dramas.id, id)).run()
    logTaskProgress('DramaAPI', 'aesthetic-note-retranslated', { dramaId: id, chars: english.length })
    return success(c, { status: 'ok', english })
  } catch (err: any) {
    logTaskWarn('DramaAPI', 'aesthetic-note-translate-failed', {
      dramaId: id, error: err?.message || String(err),
      hint: 'note 整条不生效 (绝不塞中文原文); 档位 token 不受影响; UI 明示可重试',
    })
    return success(c, { status: 'failed', english: null, error: err?.message || String(err) })
  }
})

// DELETE /dramas/:id - Soft delete
app.delete('/:id', async (c) => {
  const id = Number(c.req.param('id'))
  await db.update(schema.dramas).set({ deletedAt: now() }).where(eq(schema.dramas.id, id))
  // ★ msg-20261219-001: 删剧连带清【该剧所有集引用的】素材文件
  //   ★ 软删语义不变 (deleted_at 照旧打、storyboards 行照旧不删) —— 这里只多清磁盘文件
  const assets = cleanupDramaAssets(id)
  return success(c, {
    id,
    assets_cleaned: { paths: assets.paths, files: assets.files, bytes: assets.bytes, skipped: assets.skipped, errors: assets.errors },
  })
})

// PUT /dramas/:id/characters - Save characters
/**
 * ★ Sprint 47 T1 (PM msg-20261115-188): 为整个 drama 的角色【批量按特征推导语音参数】。
 *   前端音色页一个按钮搞定 (不然要一个一个点) —— 推导值直接落库, 用户还能逐个再手改。
 */
app.post('/:id/characters/voice-params/derive', async (c) => {
  const id = Number(c.req.param('id'))
  const [drama] = db.select().from(schema.dramas).where(eq(schema.dramas.id, id)).all()
  if (!drama) return notFound(c, 'Drama not found')
  const chars = db.select().from(schema.characters)
    .where(eq(schema.characters.dramaId, id)).all()
  const items: Array<{ id: number; name: string; params: any; before: any }> = []
  let changed = 0      // ★ 推导出了参数的角色数 (前端提示用)
  let updated = 0      // ★ 落库值与旧值【真的不同】的角色数 (工单 201 T2 验收要能看出来)
  logTaskProgress('VoiceParamsDerive', 'derive-start', {
    dramaId: id, total: chars.length,
    hint: '按角色特征重新推导音高/音量档位 (Sprint 50 T1 新档表: 45-59 新增一档, 女声不再被压进男声区)',
  })
  for (const ch of chars) {
    if (ch.deletedAt) continue
    const derived = deriveCharacterVoiceParams({
      name: ch.name,
      role: ch.role,
      description: ch.description,
      personality: ch.personality,
      appearancePermanent: ch.appearancePermanent,
      permanentTraits: ch.permanentTraits,
    })
    // ★ 旧值 (解析成对象, 便于日志/响应里对比新旧)
    const before = parseVoiceParams(ch.voiceParams ?? null)
    if (isVoiceParamsEmpty(derived)) {
      items.push({ id: ch.id, name: ch.name, params: {}, before })
      logTaskProgress('VoiceParamsDerive', 'character-empty', {
        dramaId: id, characterId: ch.id, name: ch.name, before,
        hint: '推导不出参数 (年龄/性别读不出来) → 保持现状, 不写入',
      })
      continue
    }
    const serialized = serializeVoiceParams(derived)
    const valueChanged = serialized !== (ch.voiceParams ?? '')
    db.update(schema.characters)
      .set({ voiceParams: serialized, updatedAt: now() })
      .where(eq(schema.characters.id, ch.id))
      .run()
    changed++
    if (valueChanged) updated++
    items.push({ id: ch.id, name: ch.name, params: derived, before })
    logTaskProgress('VoiceParamsDerive', 'character-derived', {
      dramaId: id, characterId: ch.id, name: ch.name,
      before, after: derived, valueChanged,
    })
  }
  logTaskSuccess('VoiceParamsDerive', 'derive-done', {
    dramaId: id, total: chars.length, derived: changed, updated,
    hint: 'derived = 推导出了参数的角色数; updated = 落库值与旧值真的不同的角色数',
  })
  return success(c, { dramaId: id, total: chars.length, changed, updated, items })
})

app.put('/:id/characters', async (c) => {
  const dramaId = Number(c.req.param('id'))
  const body = await c.req.json()
  const chars = body.characters || []
  const ts = now()

  for (const char of chars) {
    if (char.id) {
      await db.update(schema.characters).set({ ...char, updatedAt: ts }).where(eq(schema.characters.id, char.id))
    } else {
      await db.insert(schema.characters).values({ ...char, dramaId, createdAt: ts, updatedAt: ts })
    }
  }
  return success(c)
})

// PUT /dramas/:id/episodes - Save episodes
app.put('/:id/episodes', async (c) => {
  const dramaId = Number(c.req.param('id'))
  const body = await c.req.json()
  const episodes = body.episodes || []
  const ts = now()

  for (const ep of episodes) {
    if (ep.id) {
      await db.update(schema.episodes).set({ ...ep, updatedAt: ts }).where(eq(schema.episodes.id, ep.id))
    } else {
      await db.insert(schema.episodes).values({
        ...ep,
        dramaId,
        episodeNumber: ep.episode_number || ep.episodeNumber || 1,
        title: ep.title || '未命名',
        // ★ Sprint 25: 批量新建 episode 时也要显式写默认模板 (同上)
        promptTemplate: (ep.prompt_template ? String(ep.prompt_template).trim() : '') || DEFAULT_TEMPLATE_ID,
        createdAt: ts,
        updatedAt: ts,
      })
    }
  }
  return success(c)
})

export default app
