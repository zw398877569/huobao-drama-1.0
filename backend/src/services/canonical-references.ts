/**
 * ★ msg-20261211-005 —— 参考图【canonical 化】（同一场景/道具全片只引用一张）
 *
 * 【现象】(PM 单 msg-20261211-005; 证据 handoff/提示词拆解优化清单-20261211.md §②-4)
 *   ep40 的旧屋场景图有 4 个版本并存: a07a748e（21 镜）/ 755d3985（7 镜）/ 61a655a8（3 镜）/ ae5b4fca（2 镜），
 *   ★ 镜16 同一镜里同时挂了两张旧屋场景图 ⇒ 模型吃到互相冲突的空间参考。
 *
 * 【口径】(用户 2026-12-11 拍板 D5)
 *   · 每个场景/道具/角色定【唯一 canonical 参考图】= 该素材【当前那张】(scenes.image_url / props.image_url / characters.image_url)，
 *     全片统一引用; 历史版本一律被替换成 canonical。
 *   · ★ 不改既有表结构; ★ 不自动改写存量镜头的 reference_images（存量刷不刷由用户另行决定）;
 *     ⇒ 本模块只在【组装参考图那一刻】做解析 ⇒ 存量镜【重新生成】时自动走上 canonical，新生成镜天然是 canonical。
 *   · 被淘汰的版本【有记录可查】（flow-log 的 ImageTask/reference-canonicalized）。
 *
 * ★ 零 import 纯函数 ⇒ 可离线断言。
 */

/** 素材类别（与参考图的 kind 同名） */
export type CanonicalAssetKind = 'scene' | 'prop' | 'character' | 'face_sheet'

export interface CanonicalCatalogEntry {
  /** 该素材【当前】那张 = canonical */
  canonicalPath: string
  /** 该素材【所有已知】图片路径（当前 + 历史版本） */
  paths: string[]
  kind: CanonicalAssetKind
  /** 语义标签（给人看的） */
  label: string
}

export interface CanonicalReplacement {
  /** 被淘汰的历史版本 */
  from: string
  /** 换成的 canonical */
  to: string
  kind: CanonicalAssetKind
  label: string
}

export interface CanonicalizeResult {
  /** 换完之后的路径列表（顺序与入参一致 ⇒ 不改优先级/名额） */
  paths: string[]
  /** 被淘汰的版本（可查） */
  replaced: CanonicalReplacement[]
  /** 匹配不到任何素材的图（第三方图 / 非本集素材） */
  external: string[]
  /** canonical 化后重复的图（同一张被挂了两版 ⇒ 去重, 这正是"禁两版并存"要治的） */
  duplicates: string[]
}

function normalizePath(p: string | null | undefined): string {
  return String(p || '').trim().replace(/^\/+/, '')
}

/**
 * 把一组参考图路径里的【历史版本】换成【canonical】。
 * ★ 顺序不变（只换路径）⇒ 参考图优先级 / 6 张上限 / 各类挂载口径一个字不动 (AC4)。
 */
export function canonicalizeReferencePaths(
  paths: string[] | null | undefined,
  catalog: CanonicalCatalogEntry[] | null | undefined,
): CanonicalizeResult {
  const input = (paths || []).map(p => String(p || '').trim()).filter(Boolean)
  const entries = (catalog || []).filter(e => e && normalizePath(e.canonicalPath))
  // path → 该素材（一个路径只归一个素材; 素材之间不重叠）
  // ★ msg-20261211-005 (QA 追加项): 同一条路径被多个素材认领时, 取【更具体】的那个
  //   (面部三视图 > 角色立绘 > 道具 > 场景) ⇒ 脸图引用不会被角色立绘条目抢走。
  const KIND_SPECIFICITY: Record<string, number> = { face_sheet: 4, character: 3, prop: 2, scene: 1 }
  const byPath = new Map<string, CanonicalCatalogEntry>()
  for (const e of entries) {
    for (const p of [e.canonicalPath, ...(e.paths || [])]) {
      const key = normalizePath(p)
      if (!key) continue
      const prev = byPath.get(key)
      if (!prev) { byPath.set(key, e); continue }
      const prevRank = KIND_SPECIFICITY[prev.kind] ?? 0
      const curRank = KIND_SPECIFICITY[e.kind] ?? 0
      if (curRank > prevRank) byPath.set(key, e)
    }
  }
  const out: string[] = []
  const replaced: CanonicalReplacement[] = []
  const external: string[] = []
  const duplicates: string[] = []
  const seen = new Set<string>()
  for (const raw of input) {
    const key = normalizePath(raw)
    const entry = byPath.get(key)
    if (!entry) {
      out.push(raw)
      external.push(raw)
      seen.add(key)
      continue
    }
    const canonical = normalizePath(entry.canonicalPath)
    if (canonical !== key) {
      replaced.push({ from: raw, to: canonical, kind: entry.kind, label: entry.label })
    }
    // ★ canonical 化之后可能撞成同一张（镜16 同一镜挂了两版旧屋）⇒ 去重（禁两版并存）
    if (seen.has(canonical)) {
      duplicates.push(raw)
      continue
    }
    seen.add(canonical)
    out.push(canonical)
  }
  return { paths: out, replaced, external, duplicates }
}

/** 语义标签（前端与后端同一套措辞） */
export function canonicalLabel(kind: CanonicalAssetKind, name: string): string {
  const n = String(name || '').trim()
  switch (kind) {
    case 'scene': return `场景·${n}`
    case 'prop': return `道具·${n}`
    case 'character': return `角色立绘·${n}`
    case 'face_sheet': return `面部三视图·${n}`
    default: return n
  }
}

/* ─────────────── catalog 组装（纯函数 · 可离线断言） ─────────────── */

export interface CanonicalSceneRow { id: number; location?: string | null; imageUrl?: string | null }
export interface CanonicalPropRow { id: number; name?: string | null; imageUrl?: string | null }
export interface CanonicalCharacterRow {
  id: number
  name?: string | null
  imageUrl?: string | null
  faceImageUrl?: string | null
}
export interface CanonicalHistoryRow {
  sceneId?: number | null
  propId?: number | null
  characterId?: number | null
  imageType?: string | null
  localPath?: string | null
  imageUrl?: string | null
}

/**
 * 由【素材当前图 + 历史产出记录】组装 canonical 目录。
 *
 * ★ msg-20261211-005 (QA 追加项): 角色条目的历史路径【不许认领面部三视图的产出行】
 *   —— 脸图生成行也带 character_id, 不排除的话脸图路径会被角色立绘条目认领 ⇒
 *   canonical 化时脸图引用被换成全身立绘、再被去重丢掉 ⇒ 那条镜的参考图少一张、脸图挂载消失。
 *   ⇒ 全身立绘与面部三视图是两种不同素材, 各认各的。
 */
export function buildCanonicalReferenceCatalogFromRows(input: {
  scenes: CanonicalSceneRow[]
  props: CanonicalPropRow[]
  characters: CanonicalCharacterRow[]
  history: CanonicalHistoryRow[]
}): CanonicalCatalogEntry[] {
  const entries: CanonicalCatalogEntry[] = []
  const history = input.history || []

  const pathsOf = (
    kind: 'scene' | 'prop' | 'character' | 'face_sheet',
    id: number,
  ): string[] => {
    const out: string[] = []
    for (const h of history) {
      const hit = kind === 'scene' ? h.sceneId === id
        : kind === 'prop' ? h.propId === id
        : kind === 'face_sheet' ? (h.characterId === id && String(h.imageType || '') === 'face_sheet')
        : h.characterId === id
      if (!hit) continue
      // ★ 角色条目的历史不许认领脸图产出行
      if (kind === 'character' && String(h.imageType || '') === 'face_sheet') continue
      const p = String(h.localPath || h.imageUrl || '').trim()
      if (p) out.push(p)
    }
    return out
  }

  for (const s of input.scenes || []) {
    const canonical = String(s.imageUrl || '').trim()
    if (!canonical) continue
    entries.push({
      canonicalPath: canonical,
      paths: [canonical, ...pathsOf('scene', s.id)],
      kind: 'scene',
      label: canonicalLabel('scene', s.location || ''),
    })
  }
  for (const pr of input.props || []) {
    const canonical = String(pr.imageUrl || '').trim()
    if (!canonical) continue
    entries.push({
      canonicalPath: canonical,
      paths: [canonical, ...pathsOf('prop', pr.id)],
      kind: 'prop',
      label: canonicalLabel('prop', pr.name || ''),
    })
  }
  for (const c of input.characters || []) {
    const canonical = String(c.imageUrl || '').trim()
    if (canonical) {
      entries.push({
        canonicalPath: canonical,
        paths: [canonical, ...pathsOf('character', c.id)],
        kind: 'character',
        label: canonicalLabel('character', c.name || ''),
      })
    }
    const face = String(c.faceImageUrl || '').trim()
    if (face) {
      entries.push({
        canonicalPath: face,
        paths: [face, ...pathsOf('face_sheet', c.id)],
        kind: 'face_sheet',
        label: canonicalLabel('face_sheet', c.name || ''),
      })
    }
  }
  return entries
}
