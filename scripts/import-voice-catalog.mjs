#!/usr/bin/env node
/**
 * ★ [piweb] msg-20261221-004 — 把官方音色目录（JSON）导入 ai_voices 表（幂等 upsert）
 *
 * 为什么要它：
 *   · 官方「qwen-audio-3.0-tts-plus 基础音色」有 597 个，全塞进 agent 提示词会让 list_voices 膨胀 ~40KB；
 *     ⇒ 目录全量入库（前端音色下拉里可以手工挑任意一个），但 agent 的 list_voices 只给精选子集
 *       （见 backend/src/services/voice-catalog-curated.ts）。
 *   · 「精选的都不满足」时的正确姿势：直接在前端挑 597 里任意一个（无需改代码/部署）；
 *     想让 agent 也认识它 → 把 id 加进 curated 列表（一行）。
 *
 * 用法（在仓库根）：
 *   DB_PATH=./data/huobao_drama.db node scripts/import-voice-catalog.mjs            # 真导
 *   DB_PATH=./data/huobao_drama.db node scripts/import-voice-catalog.mjs --dry-run  # 只看差异
 *
 * 目录文件：data/voice-catalog/qwen-audio-3.0-tts-plus.json
 *   （由官方 Excel 解析而来；同目录保留了原始 xlsx 以防本地丢文件）
 */
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const Database = require(path.resolve(process.cwd(), 'backend/node_modules/better-sqlite3'))

const DRY = process.argv.includes('--dry-run')
const DB_PATH = process.env.DB_PATH || path.resolve(process.cwd(), 'data/huobao_drama.db')
const CATALOG = path.resolve(process.cwd(), 'data/voice-catalog/qwen-audio-3.0-tts-plus.json')

if (!fs.existsSync(DB_PATH)) { console.error('❌ DB 不存在:', DB_PATH); process.exit(1) }
if (!fs.existsSync(CATALOG)) { console.error('❌ 目录 JSON 不存在:', CATALOG); process.exit(1) }

const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8'))
const voices = catalog.voices || []
const provider = 'bailian'

const db = new Database(DB_PATH, { timeout: 30000 })
db.pragma('busy_timeout = 30000')

const existing = new Map(
  db.prepare('SELECT voice_id, voice_name, description FROM ai_voices WHERE provider = ?').all(provider)
    .map(r => [r.voice_id, r]),
)

const toInsert = []
const toUpdate = []
for (const v of voices) {
  const desc = JSON.stringify([v.traits || '', v.gender || '中性', v.language || '中文'])
  const cur = existing.get(v.voiceId)
  if (!cur) toInsert.push({ ...v, desc })
  else if (cur.voice_name !== v.voiceName || cur.description !== desc) toUpdate.push({ ...v, desc })
}

console.log(`目录: ${voices.length} 个 | 库里已有: ${existing.size} 个 | 待插入: ${toInsert.length} | 待更新: ${toUpdate.length}`)
if (DRY) {
  console.log('（--dry-run，不写库）')
  process.exit(0)
}

const ins = db.prepare(`INSERT INTO ai_voices (voice_id, voice_name, description, language, provider, created_at)
                        VALUES (?, ?, ?, ?, ?, datetime('now'))`)
const upd = db.prepare(`UPDATE ai_voices SET voice_name = ?, description = ?, language = ? WHERE provider = ? AND voice_id = ?`)
const tx = db.transaction(() => {
  for (const v of toInsert) ins.run(v.voiceId, v.voiceName, v.desc, v.language || '中文', provider)
  for (const v of toUpdate) upd.run(v.voiceName, v.desc, v.language || '中文', provider, v.voiceId)
})
tx()

const total = db.prepare('SELECT COUNT(*) AS n FROM ai_voices WHERE provider = ?').get(provider).n
console.log(`✅ 完成: 插入 ${toInsert.length} / 更新 ${toUpdate.length} | 现在库里 ${provider} 共 ${total} 个`)
db.close()
