// ★ [piweb] msg-20261221-008 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-character-rename-alias-20261221-008.ts
//   ★ 纯函数 + 源码静态核对：不连 DB / 不发请求
//
// 背景（2026-12-21 drama38）：用户把剧本/原文里的「手后面的声音」改成了「神秘人」，
//   但角色行还是旧名（提取发生在改名之前）⇒ 拆解只认【角色名】，那两句台词绑不到人。
// 方案（用户拍板 A + ②）: 提取页加「编辑角色」入口（改名 + 别名，改名自动把旧名写进别名）
//   + 拆解链路只要【别名】也参与「说话人 → 角色」匹配即可。
// 本脚本守住:
//   A 纯函数: 名单 = 名字 + 别名（去重）；说话人 → 规范角色名（名字优先，别名兜底，找不到返回 null）
//   B 拆解接线: characterNames 走 collectCharacterMatchNames；script_dialogue 的说话人做规范化
//   C ★ 硬边界: 别名【不进】任何生图/视频提示词（planner 给 LLM 的角色清单里不得出现 aliases 字段）
//   D 前端: 提取页有「编辑」入口 + 改名自动追加旧名到别名 + PUT 走 characterAPI.update
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { collectCharacterMatchNames, canonicalSpeakerName } from '../../backend/src/utils/character-alias.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 纯函数：名单 + 规范名]')
const chars = [
  { id: 109, name: '老陈', aliases: null },
  { id: 111, name: '铁门后的声音', aliases: '["手后面的声音","门后的声音"]' },
  { id: 112, name: '广播', aliases: '标准播音' },
]
{
  const names = collectCharacterMatchNames(chars as any)
  check('名单含角色名', names.includes('老陈') && names.includes('铁门后的声音'))
  check('★ 名单含别名', names.includes('手后面的声音') && names.includes('门后的声音') && names.includes('标准播音'), names)
  check('名单无重复', new Set(names).size === names.length, names)
}
check('★ 说话人用旧名 ⇒ 能映射到新角色名', canonicalSpeakerName(chars as any, '手后面的声音') === '铁门后的声音')
check('角色名直接命中', canonicalSpeakerName(chars as any, '老陈') === '老陈')
check('完全未知的说话人 ⇒ null（不瞎猜）', canonicalSpeakerName(chars as any, '路过的警察') === null)
check('旁白按 narrator 处理（有旁白角色才命中）', canonicalSpeakerName(chars as any, '旁白', { isNarrator: true }) === null)

console.log('\n[B 拆解接线]')
{
  const PLANNER = read('backend/src/services/storyboard-planner-service.ts')
  check('★ characterNames 走 collectCharacterMatchNames（别名可参与台词行判定）', /collectCharacterMatchNames\(ctx\.characters/.test(PLANNER))
  check('★ script_dialogue 的说话人做规范化（别名命中即换正式名）', /canonicalSpeakerName\(ctx\.characters/.test(PLANNER))
}

console.log('\n[C 硬边界：别名不进生图/视频提示词]')
{
  const PLANNER = read('backend/src/services/storyboard-planner-service.ts')
  // planner 给 step2 LLM 的角色清单只允许 id/name/role/appearancePermanent
  const payload = PLANNER.slice(PLANNER.indexOf('characters: ctx.characters.map'))
  const head = payload.slice(0, 300)
  check('★ 角色清单里没有 aliases 字段', !/aliases/.test(head), head.slice(0, 160))
}

console.log('\n[D 前端编辑入口]')
{
  const PAGE = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
  check('提取页有「编辑」入口（openCharEdit）', PAGE.includes('openCharEdit'))
  check('★ 改名自动把旧名追加进别名', /if \(charEditForm\.oldName && name !== charEditForm\.oldName && !aliases\.includes\(charEditForm\.oldName\)\)/.test(PAGE))
  check('保存走 characterAPI.update（name + aliases）', /characterAPI\.update\(charEditForm\.id, \{ name, aliases \}\)/.test(PAGE))
  check('弹窗在页面级（不在任何 panel 内）', PAGE.indexOf('v-if="charEditOpen"') > PAGE.indexOf('===== EXPORT PANEL ====='))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
