/**
 * ★ msg-20261225-019 (AC3) —— 角色级【异化观感】override 的注入通道
 *
 * 【定位】
 *   剧集级角色美学 = 【族 + 修饰】(msg-20261225-015), 受 029 的非人豁免约束。
 *   本模块是【第三条通道】: 角色自己的异化观感 (characters.aesthetic_override ⇒ 异化档 token),
 *   走【角色 traits】(角色自己的外貌描述), 不进族/修饰, 也不改非人豁免的任何一个字节。
 *
 * 【三条口径】
 *   1. ★ 存量行一律 NULL ⇒ 没设 override 的角色, 行为与改动前【逐字一致】。
 *   2. ★ 非人角色【照样能设】override —— 这正是它的用途 (029 是"不给非人注入人骨相",
 *      override 是"给非人注入它自己的非人形貌")。⇒ 两条通道互不干扰。
 *   3. ★ 生成期注入 (落库的 prompt 一个字不动) ⇒ 改 override 不用重拆, 直接重生成即可生效。
 */
import { and, eq, inArray } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { getCharacterAestheticOverrideTokens } from '../constants/character-aesthetic-overrides.js'
import { APPEARANCE_BLOCK_RE } from './character-aesthetic-gate.js'

/** 一个带 override 的角色 */
export interface AestheticOverrideItem {
  /** 角色名 (与 characters.name 一致) */
  name: string
  /** override slug (characters.aesthetic_override) */
  slug: string
  /** 该 slug 对应的异化 token */
  token: string
}

/** 取单个角色的 override (slug + token); 没设 / 不认得 ⇒ slug=null, token='' */
export function resolveCharacterAestheticOverride(characterId: number | null | undefined): { slug: string | null; token: string } {
  if (!characterId || Number.isNaN(Number(characterId))) return { slug: null, token: '' }
  const [row] = db.select({ override: schema.characters.aestheticOverride })
    .from(schema.characters).where(eq(schema.characters.id, Number(characterId))).all()
  const slug = row?.override ? String(row.override) : null
  return { slug, token: slug ? getCharacterAestheticOverrideTokens(slug) : '' }
}

/** 本镜【确实出现】且设了 override 的角色 */
export function resolveShotAestheticOverrides(storyboardId: number | null | undefined): AestheticOverrideItem[] {
  if (!storyboardId || Number.isNaN(Number(storyboardId))) return []
  const links = db.select({ characterId: schema.storyboardCharacters.characterId })
    .from(schema.storyboardCharacters)
    .where(eq(schema.storyboardCharacters.storyboardId, Number(storyboardId)))
    .all()
  const ids = links.map(l => l.characterId).filter(Boolean)
  if (!ids.length) return []
  const rows = db.select({ name: schema.characters.name, override: schema.characters.aestheticOverride })
    .from(schema.characters).where(inArray(schema.characters.id, ids)).all()
  return rows.map(r => ({
    name: String(r.name || '').trim(),
    slug: String(r.override || '').trim(),
    token: getCharacterAestheticOverrideTokens(r.override),
  })).filter(x => !!x.name && !!x.slug && !!x.token)
}

/** 兜底: 按角色名反查 (关联表缺行时) —— 只认本剧的角色 */
export function resolveCharacterOverridesByName(dramaId: number | null | undefined, names: string[]): AestheticOverrideItem[] {
  const wanted = (Array.isArray(names) ? names : []).map(n => String(n || '').trim()).filter(Boolean)
  if (!dramaId || !wanted.length) return []
  const rows = db.select({ name: schema.characters.name, override: schema.characters.aestheticOverride })
    .from(schema.characters)
    .where(and(
      eq(schema.characters.dramaId, Number(dramaId)),
      inArray(schema.characters.name, wanted),
    ))
    .all()
  return rows.map(r => ({
    name: String(r.name || '').trim(),
    slug: String(r.override || '').trim(),
    token: getCharacterAestheticOverrideTokens(r.override),
  })).filter(x => !!x.name && !!x.slug && !!x.token)
}

/**
 * 把异化 token 注进【该角色自己的外貌块】(纯函数)。
 *   ★ 与剧集级注入的差别:
 *     - 逐角色定位 (只给设了 override 的那个角色加);
 *     - ★ 非人角色【照注】 (029 豁免管的是剧集级 token, 不管这条通道);
 *     - 幂等: 提示词里已经有这组 token ⇒ 原样返回。
 *   ★ 没定位到该角色的外貌块 ⇒ 不注入 (不凭空往提示词里塞一个没有主人的描述)。
 */
export function injectOverrideIntoAppearanceBlocks(
  prompt: string,
  overrides: AestheticOverrideItem[],
): { text: string; injected: boolean; injectedCharacters: string[]; reason: string } {
  const src = String(prompt || '')
  const list = (Array.isArray(overrides) ? overrides : []).filter(o => o && o.name && o.token)
  if (!list.length) return { text: src, injected: false, injectedCharacters: [], reason: 'no-overrides' }
  const injectedCharacters: string[] = []
  const re = new RegExp(APPEARANCE_BLOCK_RE.source, 'g')
  const text = src.replace(re, (full: string, prefix: string, colon: string, body: string) => {
    const owner = normalizeOwner(prefix)
    const hit = list.find(o => o.name === owner)
    if (!hit) return full
    if (src.toLowerCase().includes(hit.token.toLowerCase())) return full
    const cleanBody = String(body || '').replace(/[，,、\s]*$/, '')
    if (!injectedCharacters.includes(owner)) injectedCharacters.push(owner)
    return `${prefix}外貌${colon}${cleanBody}，${hit.token}`
  })
  if (!injectedCharacters.length) {
    return { text: src, injected: false, injectedCharacters: [], reason: 'no-matching-appearance-block' }
  }
  return {
    text,
    injected: true,
    injectedCharacters,
    reason: `injected-into-${injectedCharacters.length}-appearance-block(s)`,
  }
}

/**
 * 尾部兜底 —— 外貌块定位不到时 (H3 新格式 / 立绘), 补一句带角色名的异化描述。
 *   ★ 幂等: 已经出现过 ⇒ 原样返回。
 */
export function ensureOverrideInPrompt(
  prompt: string,
  token: string,
  name?: string,
): { text: string; injected: boolean; reason: string } {
  const src = String(prompt || '')
  const t = String(token || '').trim()
  if (!t) return { text: src, injected: false, reason: 'no-token' }
  if (src.toLowerCase().includes(t.toLowerCase())) {
    return { text: src, injected: false, reason: 'already-present' }
  }
  const who = String(name || '').trim()
  const clause = who ? `${who} appearance: ${t}` : `character appearance: ${t}`
  return {
    text: `${src.replace(/[；;，,\s]*$/, '')}, ${clause}`,
    injected: true,
    reason: 'appended-at-tail',
  }
}

/**
 * 外貌块前缀 ⇒ 角色名。
 *   ★ 三种写法都认得: '王生外貌:…' / '角色外观 —— 王生(外貌:…)' / '角色外观 —— 王生('
 */
function normalizeOwner(prefix: string): string {
  let s = String(prefix || '').trim()
  const dash = s.lastIndexOf('——')
  if (dash >= 0) s = s.slice(dash + 2)
  const dot = Math.max(s.lastIndexOf('。'), s.lastIndexOf('.'))
  if (dot >= 0) s = s.slice(dot + 1)
  return s.trim().replace(/[（(【[]+$/g, '').trim()
}
