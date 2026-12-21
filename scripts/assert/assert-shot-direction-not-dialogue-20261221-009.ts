// ★ [piweb] msg-20261221-009 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-shot-direction-not-dialogue-20261221-009.ts
//   ★ 纯函数，不连 DB / 不发请求
//
// 背景（2026-12-21 drama39 / ep46 实测）: 剧本里写 `过肩：老陈的侧脸在画面前景，…（44 字）`
//   这种机位提示带中文冒号 → 被当成「说话人：台词」→ 算进剧本台词总字数 101 字
//   → 模型只输出真台词 57 字 → 覆盖率 56% → step2 连试 3 次全被判违规（整集拆解卡死）。
// 本脚本守住:
//   A 机位/景别/字幕标签行（未知说话人）不算台词
//   B ★ 不误伤: 未知说话人「神秘人（画外）」/「旁白」/「画外音」仍算台词
//   C ★ 角色名单优先: 真有角色叫这些词时仍按台词算
//   D ep46 原样复现: 101 → 57（覆盖率从 56% 变 100%）
import { parseRealScriptDialogue } from '../../backend/src/services/dialogue-provenance.ts'
import { checkDialogueVerbatim } from '../../backend/src/services/dialogue-preservation.ts'

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
const chars = (lines: Array<{ text: string }>) => lines.reduce((s, l) => s + l.text.replace(/\s/g, '').length, 0)

console.log('[A 机位/景别/字幕标签不算台词]')
const s1 = [
  '## S1 | 内景 · 诊室 | 夜',
  '',
  '一张对折的单据被拍在不锈钢台面上，笔尖悬在签字栏上方。',
  '',
  '老陈（画外）：这一栏，我签过一百多次。',
  '',
  '过肩：老陈的侧脸在画面前景，对面只有一件白大褂的肩背，虚化到看不清五官。',
  '',
  '兽医（画外）：今晚不签，明天早上它疼得更久。',
].join('\n')
{
  const real = parseRealScriptDialogue(s1, ['老陈', '兽医'])
  check('★ 台词行之后夹的「过肩：…」被剔除', !real.some(l => l.speaker === '过肩'), real.map(l => l.speaker))
  check('真台词行一条不少', real.length === 2 && real[0].speaker === '老陈' && real[1].speaker === '兽医')
}
{
  const real = parseRealScriptDialogue(['特写：手指按在按钮上，红漆指针停在最左边。', '字幕：便民服务点，二十四小时。', '空镜：走廊尽头一盏灯一闪一闪。', '老陈：走吧。'].join('\n'), ['老陈'])
  check('特写/字幕/空镜 三种标签都剔掉', real.length === 1 && real[0].speaker === '老陈', real.map(l => l.speaker))
}

console.log('\n[B 不误伤未知说话人]')
{
  const real = parseRealScriptDialogue(['神秘人（画外）：按一下，它多活一年。', '旁白：那年冬天特别冷。', '画外音：下一位。'].join('\n'), ['老陈'])
  check('★ 未知说话人「神秘人（画外）」仍算台词', real.some(l => l.speaker === '神秘人'), real.map(l => l.speaker))
  check('旁白仍算台词', real.some(l => l.speaker === '旁白'), real.map(l => l.speaker))
  check('画外音仍算台词', real.some(l => l.speaker === '画外音'), real.map(l => l.speaker))
}

console.log('\n[C 角色名单优先]')
{
  const real = parseRealScriptDialogue(['前景：我在这儿呢。'].join('\n'), ['前景'])
  check('★ 真有个角色叫「前景」时，仍按台词算', real.length === 1 && real[0].speaker === '前景', real.map(l => l.speaker))
}

console.log('\n[D ep46 原样复现（覆盖率必须到 100%）]')
const EP46 = [
  '## S1 | 内景 · 宠物医院夜班诊室 | 夜',
  '',
  '一张对折的单据被拍在不锈钢台面上，一只手把它按平。（纸面文字全部留白，后期贴字）',
  '',
  '老陈（画外）：这一栏，我签过一百多次。',
  '',
  '过肩：老陈的侧脸在画面前景，对面只有一件白大褂的肩背，虚化到看不清五官。他的目光落在画面右侧。',
  '',
  '兽医（画外）：今晚不签，明天早上它疼得更久。',
  '',
  '老陈：疼两天，我陪它两天。',
  '',
  '广播（画外）：按一下，它多活一年。你少活一年。',
  '',
  '广播（画外）：下一位。',
].join('\n')
{
  const real = parseRealScriptDialogue(EP46, ['老陈', '兽医', '广播'])
  check('★ 真台词合计 57 字（不再把过肩的 44 字算进来）', chars(real) === 57, chars(real))
  const shots = [
    { index: 1, dialogue: '老陈：这一栏，我签过一百多次。' },
    { index: 2, dialogue: '兽医：今晚不签，明天早上它疼得更久。\n老陈：疼两天，我陪它两天。' },
    { index: 3, dialogue: '广播：按一下，它多活一年。你少活一年。\n广播：下一位。' },
  ]
  const v = checkDialogueVerbatim(EP46, shots as any, real)
  check('★ 覆盖率 = 100%（老口径会是 56%）', Math.round(v.coverage * 100) === 100, { coverage: v.coverage, totalChars: v.totalChars })
  check('★ 无整集级违规（不再触发重试）', v.episodeViolations.reasons.length === 0, v.episodeViolations.reasons)
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
