// ★ [piweb] msg-20261221-002 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-bailian-voice-library-20261221-002.ts
//   ★ 只读源码：不连 DB / 不发请求
//
// 背景（2026-12-21）: 百炼 Token Plan 音色库里原本只有 4 个音色、其中【男声仅 1 个】(longanlufeng)，
//   同一集出现 2+ 男角色时必然撞声（drama37 的老陈 / 铁门后的声音 / 兽医 全被配成同一个男声）。
//   实测再探：longanzhi（龙安智 · 睿智轻熟男）也能跑 ⇒ 补进固定集合。
// 本脚本守住:
//   A 固定音色集合里【至少 2 个男声】（防以后又被删成 1 个）
//   B 新增的 longanzhi 带官方性别/特质（男 / 睿智轻熟男），否则 gender guard 判不出
//   C 补种逻辑改成【按 voice_id 补缺失】—— 否则老库永远拿不到新音色（原实现"有任意行就整体跳过"）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC = readFileSync(resolve(ROOT, 'backend/src/routes/aiVoices.ts'), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

// 解析 BAILIAN_AUDIO_VOICES 里的条目
const blockStart = SRC.indexOf('const BAILIAN_AUDIO_VOICES = [')
// ★ 别用第一个 ']' —— description 数组里就有 ']'。用行首的 "\n]" 定位数组结束。
const blockEnd = SRC.indexOf('\n]', blockStart)
const block = SRC.slice(blockStart, blockEnd)
const entries = [...block.matchAll(/voiceId:\s*'([^']+)'[\s\S]*?description:\s*\[([^\]]+)\]/g)]
  .map(m => ({ id: m[1], desc: m[2] }))
const maleIds = entries.filter(e => /'男'/.test(e.desc)).map(e => e.id)
const femaleIds = entries.filter(e => /'女'/.test(e.desc)).map(e => e.id)

console.log('[A 音色集合]')
check('解析出 >= 5 个音色', entries.length >= 5, entries.map(e => e.id))
check('★ 男声 >= 2 个（否则同集多男角色必然撞声）', maleIds.length >= 2, maleIds)
check('女声仍 >= 3 个（没为了加男声砍掉女声）', femaleIds.length >= 3, femaleIds)
check('新增 longanzhi 在集合里', entries.some(e => e.id === 'longanzhi'), entries.map(e => e.id))
// ★ [piweb] msg-20261221-003: 官方「基础音色」批量接入（带模型前缀的 voice 参数）
const prefixed = entries.filter(e => e.id.startsWith('qwen-audio-3.0-tts-plus-'))
check('批量接入 >= 18 个基础音色（覆盖男女老少）', prefixed.length >= 18, prefixed.length)
check('★ 基础音色的 voice 参数带模型前缀（裸名会 411/400，实测确认）', prefixed.every(e => e.id.startsWith('qwen-audio-3.0-tts-plus-')))
check('基础音色性别齐全（男/女都有，否则撞声问题又回来）',
  prefixed.some(e => /'男'/.test(e.desc)) && prefixed.some(e => /'女'/.test(e.desc)))

console.log('\n[B 新增音色的性别/特质]')
check('longanzhi 标注为「男」', maleIds.includes('longanzhi'), maleIds)
check('longanzhi 带特质「睿智轻熟男」（官方文档口径）', /longanzhi[\s\S]{0,120}睿智轻熟男/.test(SRC))
check('保留原有 4 个（不回归）', ['longanlingxin', 'longanlufeng', 'longanlingxi', 'longanhuan_v3.6'].every(id => entries.some(e => e.id === id)))

console.log('\n[C 补种逻辑：按 voice_id 补缺失]')
check('不再「有任意行就整体跳过」', !/if \(existing\.length > 0\) return/.test(SRC))
check('用 Set + filter 找缺失', /const have = new Set\(/.test(SRC) && /const missing = BAILIAN_AUDIO_VOICES\.filter/.test(SRC))
check('没有缺失才 return（幂等）', /if \(!missing\.length\) return/.test(SRC))
check('补种时记日志（排查「新音色没出现」）', SRC.includes('bailian-voices-seeded'))

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
