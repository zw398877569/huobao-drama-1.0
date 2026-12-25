/**
 * ★ msg-20261224-006 —— 角色美学注入的【事实源查询】(生图侧 / 生视频侧共用一处)
 *
 * 【为什么抽出来】
 *   角色美学 token 要注进 prompt, 必须先知道两件事:
 *     ① 这个剧集选了哪个档位 (dramas.character_aesthetic);
 *     ② 这一镜【确实出现】哪些角色 + 哪些被用户标记为非人 (storyboard_characters 关联表
 *        + characters.is_non_human —— msg-20261208-029 的单一事实源)。
 *   原来这两条查询只写在 routes/images.ts 里; msg-20261224-006 要给【视频侧】补上等价注入
 *   ⇒ 两边共用同一个模块, 免得同一套口径写两份、日后走偏。
 *
 * ★ 只读 (纯查询), 不写库; 查不到一律返回空/null ⇒ 调用方按"没有角色 / 没设档位"处理。
 */
import { and, eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import type { AestheticGateCharacter } from './character-aesthetic-gate.js'
import {
  getCharacterAestheticOption,
  isCharacterAestheticFamily,
  isCharacterAestheticModifier,
  type CharacterAestheticOption,
} from '../constants/character-aesthetics.js'
import {
  buildEffectiveAestheticTier,
  composeTierTokens,
  decodeNoteTranslation,
  resolveAestheticSegments,
  type AestheticNoteStatus,
} from './character-aesthetic-v2.js'

/**
 * 本镜【确实出现】的角色 + 各自的非人标记。
 *   来源 = storyboard_characters 关联表 (拆解期写入) ⇒ 无人镜 ⇒ 空数组 ⇒ 一律不注入。
 */
export function resolveShotAestheticCharacters(storyboardId: number | null | undefined): AestheticGateCharacter[] {
  if (!storyboardId || Number.isNaN(Number(storyboardId))) return []
  const links = db.select({ characterId: schema.storyboardCharacters.characterId })
    .from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, Number(storyboardId)))
    .all()
  const ids = links.map(l => l.characterId).filter(Boolean)
  if (!ids.length) return []
  const rows = db.select({ name: schema.characters.name, isNonHuman: schema.characters.isNonHuman })
    .from(schema.characters).where(inArray(schema.characters.id, ids)).all()
  return rows.map(r => ({ name: r.name, isNonHuman: !!r.isNonHuman }))
}

/**
 * 剧集的【生效】角色美学【族】slug (B1 解析: v2 → 旧列 → neutral; 修饰另存)。
 *   ★ 存量剧集 (没有 v2) ⇒ 走旧列 ⇒ 与改动前逐字一致 (零回归)。
 */
export function resolveDramaCharacterAestheticSlug(dramaId: number | null | undefined): string | null {
  if (!dramaId || Number.isNaN(Number(dramaId))) return null
  const [drama] = db.select({
    v2: schema.dramas.characterAestheticV2,
    legacy: schema.dramas.characterAesthetic,
    modifier: schema.dramas.characterAestheticModifier,
  })
    .from(schema.dramas).where(eq(schema.dramas.id, Number(dramaId))).all()
  if (!drama) return null
  return resolveAestheticSegments(drama.v2, drama.legacy, drama.modifier).family
}

/** drama.metadata 里的『用户显式替代的维度』(AC9 按钮) —— 存在既有 metadata JSON 里, 不加列 */
function readReplacedDimensions(metadata: string | null | undefined): string[] {
  if (!metadata) return []
  try {
    const parsed = JSON.parse(String(metadata))
    const list = parsed?.character_aesthetic_replaced_dims
    return Array.isArray(list) ? list.map((x: any) => String(x || '')).filter(Boolean) : []
  } catch {
    return []
  }
}

export interface DramaAestheticBundle {
  /** 生效的【脸型族】slug */
  slug: string
  /** ★ B1: 生效的【修饰】slug（null = 无修饰） */
  modifierSlug: string | null
  /** 档位定义 */
  tier: CharacterAestheticOption | null
  /** 【降权后】的档位 token (注入用) */
  tokens: string
  /** 降权前的完整 token */
  fullTokens: string
  /** note 命中的维度 (自动降权) */
  hitDimensions: string[]
  /** 实际被删掉的维度 (自动命中 + 用户显式替代) */
  droppedDimensions: string[]
  /** 生效的英文 note (未生效 ⇒ null —— ★ 绝不塞中文原文) */
  note: string | null
  /** note 状态: none / ok / pending / stale */
  noteStatus: AestheticNoteStatus
  /** 中文原文 (只给 UI 看, 不进 prompt) */
  noteRaw: string | null
  /** 用户显式替代的维度 */
  replacedDimensions: string[]
}

/**
 * ★ msg-20261224-007: 取一个剧集的【角色美学注入包】(档位 + 降权后的 token + 生效的 note)。
 *   image 侧 / video 侧 / 立绘侧共用这一份 ⇒ 三条链路口径一致。
 */
export function resolveDramaAestheticBundle(dramaId: number | null | undefined): DramaAestheticBundle {
  const empty: DramaAestheticBundle = {
    slug: 'neutral', modifierSlug: null, tier: null, tokens: '', fullTokens: '',
    hitDimensions: [], droppedDimensions: [], note: null, noteStatus: 'none',
    noteRaw: null, replacedDimensions: [],
  }
  if (!dramaId || Number.isNaN(Number(dramaId))) return empty
  const [drama] = db.select({
    v2: schema.dramas.characterAestheticV2,
    legacy: schema.dramas.characterAesthetic,
    modifier: schema.dramas.characterAestheticModifier,
    note: schema.dramas.characterAestheticNote,
    noteEn: schema.dramas.characterAestheticNoteEn,
    metadata: schema.dramas.metadata,
  })
    .from(schema.dramas).where(eq(schema.dramas.id, Number(dramaId))).all()
  if (!drama) return empty

  // ★ B1: 族 + 修饰 合成 effective tier ⇒ 最终 token = 族 token + ', ' + 修饰 token（族在前）
  const seg = resolveAestheticSegments(drama.v2, drama.legacy, drama.modifier)
  const slug = seg.family
  const tier = buildEffectiveAestheticTier(seg.family, seg.modifier)
  const noteRaw = drama.note ? String(drama.note) : null
  const replacedDimensions = readReplacedDimensions(drama.metadata)
  const decoded = decodeNoteTranslation(drama.noteEn, noteRaw)
  const comp = composeTierTokens(tier, noteRaw, replacedDimensions)
  return {
    slug,
    /** ★ B1: 生效的修饰 slug（null = 无修饰） */
    modifierSlug: seg.modifier,
    tier,
    tokens: comp.tokens,
    fullTokens: comp.fullTokens,
    hitDimensions: comp.hitDimensions,
    droppedDimensions: comp.droppedDimensions,
    // ★ 只有 status='ok' 时译文才算生效 (原文改了 ⇒ 旧译文自动失效 ⇒ 整条 note 不生效)
    note: decoded.status === 'ok' ? decoded.english : null,
    noteStatus: decoded.status,
    noteRaw,
    replacedDimensions,
  }
}

/**
 * 按角色名反查该剧的角色 (含非人标记)。
 *   ★ 用途: storyboard_characters 关联表缺行时的兜底 —— 提示词里写了『王生外貌:…』
 *     ⇒ 这个角色就在画面里 (prompt 自己说的) ⇒ 不该因为关联表缺行就整镜不注入。
 *   ★ 只认本剧的角色 (dramaId 限定) ⇒ 不会把别的剧的同名角色拉进来。
 */
export function resolveCharactersByName(
  dramaId: number | null | undefined,
  names: string[],
): AestheticGateCharacter[] {
  const wanted = (Array.isArray(names) ? names : [])
    .map(n => String(n || '').trim())
    .filter(Boolean)
  if (!dramaId || !wanted.length) return []
  const rows = db.select({
    name: schema.characters.name,
    isNonHuman: schema.characters.isNonHuman,
  })
    .from(schema.characters)
    .where(and(
      eq(schema.characters.dramaId, Number(dramaId)),
      inArray(schema.characters.name, wanted),
    ))
    .all()
  const byName = new Map(rows.map(r => [String(r.name || '').trim(), { name: r.name, isNonHuman: !!r.isNonHuman }]))
  const out: AestheticGateCharacter[] = []
  for (const n of wanted) {
    const hit = byName.get(n)
    if (hit && !out.some(o => o.name === hit.name)) out.push(hit)
  }
  return out
}
