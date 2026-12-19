/**
 * ★ msg-20261219-002 —— 孤儿素材扫描 (磁盘上有文件、但【全库没有任何存活行】引用它)
 *
 * 【口径 (用户 2026-12-19 拍板)】
 *   孤儿 = 磁盘上有该文件 ∧ 全库没有任何存活行引用它
 *   ★ 只被【已软删行】引用的文件默认【不删】(可能仍会被查看/恢复) ⇒ 开关打开才纳入, 且清单单列一类
 *   ★ 只认 static/<子目录>/<文件名> 形态的本地路径; 外部 URL (https://…) 不算引用、也不是删除对象
 *
 * 【★AC1 的核心: 引用集合必须扫【全库所有列】, 不能按列名筛】
 *   2026-12-19 PM 实测踩过: grid-cells / uploads / temp 的路径存在 `local_path` 列
 *   (列名不含 image/url/audio) ⇒ 任何「按列名 LIKE」的扫描都会漏 ⇒ 漏一列就误删。
 *   ⇒ 本实现【不按列名筛】: 把每张表的【每一个 text 列】的值都过一遍路径解析
 *     (复用 001 的 collectPathsFrom ⇒ 同一套解析, 不写两套)。
 *
 * 【零扣费零写入】本模块只做判定与删除执行; 删不删由调用方决定 (脚本默认 dry-run)。
 */
import fs from 'fs'
import path from 'path'
import { getTableColumns } from 'drizzle-orm'
import { db, schema } from '../db/index.js'
import { collectPathsFrom, deleteStaticAssets } from '../utils/asset-cleanup.js'

/** 一个待判定的行 (deleted = 该行所属对象已被软删) */
export interface ReferencedRow {
  deleted: boolean
  values: unknown[]
}

/**
 * ★ 纯函数: 把一批行里的 'static/...' 路径收出来, 分成【存活行引用】与【只被软删行引用】。
 *   (路径解析复用 001 的 collectPathsFrom ⇒ 同源)
 */
export function collectReferencedPathsFromRows(rows: ReferencedRow[]): {
  live: string[]
  deadOnly: string[]
} {
  const live = new Set<string>()
  const dead = new Set<string>()
  for (const row of rows || []) {
    const target = row?.deleted ? dead : live
    for (const v of row?.values || []) collectPathsFrom(v, target)
  }
  // ★ 同一路径既被存活行引用又被软删行引用 ⇒ 算【存活引用】(不许进 dead-only)
  const deadOnly = [...dead].filter(p => !live.has(p)).sort()
  return { live: [...live].sort(), deadOnly }
}

/**
 * ★ 扫全库: 每张表的【每一个 text 列】都过一遍路径解析 ⇒ 不按列名筛 ⇒ 漏不掉 local_path 这类列。
 *   软删判定 = 该表有 deleted_at 列且该行有值。
 */
export function sweepDatabaseReferences(): { live: string[]; deadOnly: string[] } {
  const rows: ReferencedRow[] = []
  for (const table of Object.values(schema as Record<string, unknown>)) {
    let cols: Record<string, any>
    try { cols = getTableColumns(table as any) } catch { continue }
    const deletedEntry = Object.entries(cols).find(([, c]) => c?.name === 'deleted_at')
    let tableRows: any[] = []
    try { tableRows = db.select().from(table as any).all() as any[] } catch { continue }
    for (const r of tableRows) {
      const deleted = deletedEntry ? !!r[deletedEntry[0]] : false
      rows.push({ deleted, values: Object.values(r ?? {}) })
    }
  }
  return collectReferencedPathsFromRows(rows)
}

export interface StaticFileInfo {
  /** 相对路径 (static/<子目录>/<文件名>) */
  relPath: string
  /** 所在子目录 (如 images) */
  subDir: string
  fileName: string
  /** 绝对路径 */
  absPath: string
  bytes: number
}

/** 递归列出 static/ 下的所有文件 */
export function listStaticFiles(staticRoot: string): StaticFileInfo[] {
  const out: StaticFileInfo[] = []
  const walk = (dir: string, relPrefix: string) => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      const abs = path.join(dir, e.name)
      const rel = relPrefix ? `${relPrefix}/${e.name}` : e.name
      if (e.isDirectory()) { walk(abs, rel); continue }
      if (!e.isFile()) continue
      let bytes = 0
      try { bytes = fs.statSync(abs).size } catch { bytes = 0 }
      out.push({
        relPath: `static/${rel}`,
        subDir: rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : '(根)',
        fileName: e.name,
        absPath: abs,
        bytes,
      })
    }
  }
  walk(path.resolve(staticRoot), '')
  return out
}

export interface OrphanClassification {
  /** 孤儿: 没有任何行引用 */
  orphans: StaticFileInfo[]
  /** 只被软删行引用 (默认不删) */
  deadOnly: StaticFileInfo[]
  /** 被存活行引用 (保留) */
  referencedCount: number
  /** 统计到的文件总数 */
  total: number
}

/** 把 static/ 下的文件按【存活引用 / 只被软删行引用 / 孤儿】分类 */
export function classifyStaticFiles(opts: {
  staticRoot: string
  live: string[] | Set<string>
  deadOnly: string[] | Set<string>
}): OrphanClassification {
  const live = opts.live instanceof Set ? opts.live : new Set(opts.live)
  const dead = opts.deadOnly instanceof Set ? opts.deadOnly : new Set(opts.deadOnly)
  const files = listStaticFiles(opts.staticRoot)
  const orphans: StaticFileInfo[] = []
  const deadFiles: StaticFileInfo[] = []
  let referencedCount = 0
  for (const f of files) {
    if (live.has(f.relPath)) { referencedCount++; continue }
    if (dead.has(f.relPath)) { deadFiles.push(f); continue }
    orphans.push(f)
  }
  return { orphans, deadOnly: deadFiles, referencedCount, total: files.length }
}

export interface OrphanSweepSummary {
  dryRun: boolean
  includeDeleted: boolean
  /** 孤儿文件数 */
  orphanFiles: number
  /** 孤儿占用字节 */
  orphanBytes: number
  /** 只被软删行引用的文件数 (默认不删) */
  deadOnlyFiles: number
  deadOnlyBytes: number
  /** 被存活行引用的文件数 */
  referencedFiles: number
  /** 扫到的文件总数 */
  totalFiles: number
  /** 实际删掉的文件 (dry-run 时为空) */
  deleted: string[]
  skipped: string[]
  errors: string[]
  /** 明细 (清单) */
  orphans: StaticFileInfo[]
  deadOnly: StaticFileInfo[]
}

/**
 * ★ 孤儿素材扫描 + (可选) 删除。
 * @param opts.dataDir     数据目录 (static 的上一级)
 * @param opts.staticRoot  static 根目录
 * @param opts.dryRun      true = 只判定不删 (默认)
 * @param opts.includeDeleted  true = 把【只被软删行引用】的文件也纳入删除 (默认 false)
 */
export function sweepOrphanAssets(opts: {
  dataDir: string
  staticRoot: string
  dryRun: boolean
  includeDeleted?: boolean
  live?: string[] | Set<string>
  deadOnly?: string[] | Set<string>
}): OrphanSweepSummary {
  const refs = (opts.live && opts.deadOnly)
    ? { live: opts.live as string[], deadOnly: opts.deadOnly as string[] }
    : sweepDatabaseReferences()
  const cls = classifyStaticFiles({ staticRoot: opts.staticRoot, live: refs.live, deadOnly: refs.deadOnly })
  const toDelete = opts.includeDeleted ? [...cls.orphans, ...cls.deadOnly] : cls.orphans
  const res = deleteStaticAssets(toDelete.map(f => f.relPath), {
    dataDir: opts.dataDir,
    staticRoot: opts.staticRoot,
    dryRun: opts.dryRun,
  })
  const sum = (list: StaticFileInfo[]) => list.reduce((a, f) => a + f.bytes, 0)
  return {
    dryRun: opts.dryRun,
    includeDeleted: !!opts.includeDeleted,
    orphanFiles: cls.orphans.length,
    orphanBytes: sum(cls.orphans),
    deadOnlyFiles: cls.deadOnly.length,
    deadOnlyBytes: sum(cls.deadOnly),
    referencedFiles: cls.referencedCount,
    totalFiles: cls.total,
    deleted: res.deleted,
    skipped: res.skipped,
    errors: res.errors,
    orphans: cls.orphans,
    deadOnly: cls.deadOnly,
  }
}
