/**
 * ★ msg-20261208-038: 生图 prompt 【覆盖层】的读写 + 生效 (角色 / 道具 / 场景 三类语义一致)
 *
 * 【存储形态】独立表 prompt_overrides (asset_type + asset_id 唯一) —— 不动任何现有 prompt 列:
 *   · characters / props / scenes 表里的 prompt / description / appearance_permanent 一个字不改;
 *   · 覆盖层清空 ⇒ 立刻完全恢复默认 (F5)。
 *
 * 【生效口径】
 *   下次『重新生成』送进模型的 prompt = 画风 token + 【主体描述(覆盖层优先)】 + 固定尾巴。
 *   覆盖层为空 ⇒ 原样返回 ⇒ 与改动前逐字一致 (零回归 · AC2)。
 *
 * 【零副作用】
 *   · 写入只写 prompt_overrides —— 【绝不】触发生成、绝不写 image_generations (AC3);
 *   · 重拆 / 重抽 (角色提取 / 道具抽取 / 场景生成) 不碰这张表 ⇒ 覆盖层不会被冲掉 (F7)。
 */
import { db, schema } from '../db/index.js'
import { eq, and, desc } from 'drizzle-orm'
import { now } from '../utils/response.js'
import {
  composeImagePromptWithOverride,
  effectivePromptSubject,
  splitImagePromptSegments,
  type PromptOverrideAssetType,
  type PromptSegmentOptions,
} from '../utils/prompt-override.js'

export interface PromptOverrideRecord {
  assetType: PromptOverrideAssetType
  assetId: number
  dramaId: number | null
  subjectOverride: string
  createdAt: string
  updatedAt: string
}

/** 资产的剧集 + 画风 (角色 / 道具 / 场景 各查各的表) */
export function getAssetContext(
  assetType: PromptOverrideAssetType,
  assetId: number,
): { dramaId: number | null; style: string | null; name: string } | null {
  if (assetType === 'character') {
    const [row] = db.select().from(schema.characters).where(eq(schema.characters.id, assetId)).all()
    if (!row) return null
    const [drama] = db.select({ style: schema.dramas.style }).from(schema.dramas)
      .where(eq(schema.dramas.id, row.dramaId)).all()
    return { dramaId: row.dramaId ?? null, style: drama?.style ?? null, name: row.name }
  }
  if (assetType === 'prop') {
    const [row] = db.select().from(schema.props).where(eq(schema.props.id, assetId)).all()
    if (!row) return null
    const [drama] = db.select({ style: schema.dramas.style }).from(schema.dramas)
      .where(eq(schema.dramas.id, row.dramaId)).all()
    return { dramaId: row.dramaId ?? null, style: drama?.style ?? null, name: row.name }
  }
  const [row] = db.select().from(schema.scenes).where(eq(schema.scenes.id, assetId)).all()
  if (!row) return null
  const [drama] = db.select({ style: schema.dramas.style }).from(schema.dramas)
    .where(eq(schema.dramas.id, row.dramaId)).all()
  return { dramaId: row.dramaId ?? null, style: drama?.style ?? null, name: row.location }
}

/** 读覆盖层 (没有 ⇒ null) */
export function getPromptOverride(
  assetType: PromptOverrideAssetType,
  assetId: number,
): PromptOverrideRecord | null {
  const [row] = db.select().from(schema.promptOverrides)
    .where(and(eq(schema.promptOverrides.assetType, assetType), eq(schema.promptOverrides.assetId, assetId)))
    .all()
  if (!row) return null
  return {
    assetType: row.assetType as PromptOverrideAssetType,
    assetId: row.assetId,
    dramaId: row.dramaId ?? null,
    subjectOverride: String(row.subjectOverride || ''),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

/** 写覆盖层 (upsert; 【只写这一张表】—— 不触发生成、不写 image_generations) */
export function setPromptOverride(
  assetType: PromptOverrideAssetType,
  assetId: number,
  dramaId: number | null,
  subject: string,
): PromptOverrideRecord {
  const ts = now()
  const text = String(subject || '')
  const [existing] = db.select({ id: schema.promptOverrides.id })
    .from(schema.promptOverrides)
    .where(and(eq(schema.promptOverrides.assetType, assetType), eq(schema.promptOverrides.assetId, assetId)))
    .all()
  if (existing) {
    db.update(schema.promptOverrides)
      .set({ subjectOverride: text, dramaId, updatedAt: ts })
      .where(eq(schema.promptOverrides.id, existing.id))
      .run()
  } else {
    db.insert(schema.promptOverrides).values({
      assetType,
      assetId,
      dramaId,
      subjectOverride: text,
      createdAt: ts,
      updatedAt: ts,
    }).run()
  }
  return getPromptOverride(assetType, assetId)!
}

/** 清空覆盖层 (恢复默认) */
export function clearPromptOverride(assetType: PromptOverrideAssetType, assetId: number): boolean {
  const existing = getPromptOverride(assetType, assetId)
  if (!existing) return false
  db.delete(schema.promptOverrides)
    .where(and(eq(schema.promptOverrides.assetType, assetType), eq(schema.promptOverrides.assetId, assetId)))
    .run()
  return true
}

/**
 * ★ 该资产【上次实际送进模型的完整 prompt】—— 生产库 image_generations.prompt 就是它。
 *   (读接口要把它原样返回给用户 —— 用户要看到『具体送进去的是什么』)
 */
export function getLastSentPrompt(assetType: PromptOverrideAssetType, assetId: number): string | null {
  const column = assetType === 'character'
    ? schema.imageGenerations.characterId
    : (assetType === 'prop' ? schema.imageGenerations.propId : schema.imageGenerations.sceneId)
  const rows = db.select({ prompt: schema.imageGenerations.prompt, id: schema.imageGenerations.id })
    .from(schema.imageGenerations)
    .where(eq(column, assetId))
    .orderBy(desc(schema.imageGenerations.id))
    .all()
  for (const row of rows) {
    const p = String(row.prompt || '').trim()
    if (p) return p
  }
  return null
}

/**
 * ★ 生图前把覆盖层套到最终 prompt 上。
 *   覆盖层为空 ⇒ 原样返回 (逐字不变 · AC2)
 */
export function applyPromptOverride(
  assetType: PromptOverrideAssetType,
  assetId: number,
  style: string | null,
  finalPrompt: string,
): string {
  const override = getPromptOverride(assetType, assetId)
  if (!override || !override.subjectOverride.trim()) return finalPrompt
  const opts: PromptSegmentOptions = { style, assetKind: assetType }
  return composeImagePromptWithOverride(finalPrompt, opts, override.subjectOverride)
}

/** 读取接口要返回的两值: 上次送模型的 prompt + 当前生效的主体描述 */
export function buildPromptOverrideView(assetType: PromptOverrideAssetType, assetId: number) {
  const ctx = getAssetContext(assetType, assetId)
  const style = ctx?.style ?? null
  const lastPrompt = getLastSentPrompt(assetType, assetId)
  const override = getPromptOverride(assetType, assetId)
  const overrideSubject = override?.subjectOverride ?? ''
  const opts: PromptSegmentOptions = { style, assetKind: assetType }
  const segments = lastPrompt ? splitImagePromptSegments(lastPrompt, opts) : { tokens: '', subject: '', tail: '' }
  return {
    assetType,
    assetId,
    dramaId: ctx?.dramaId ?? null,
    name: ctx?.name ?? '',
    style,
    lastPrompt,
    segments,
    hasOverride: !!overrideSubject.trim(),
    overrideSubject,
    effectiveSubject: lastPrompt
      ? effectivePromptSubject(lastPrompt, opts, overrideSubject)
      : overrideSubject,
  }
}
