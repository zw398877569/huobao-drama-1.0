// ★ [piweb] msg-20261221-006 离线断言脚本（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-script-format-20261221-006.ts
//   ★ 纯函数 + 源码静态核对：不连 DB / 不发请求 / 不调 LLM
//
// 背景（2026-12-21 drama37/ep1 实测）: 用户跳过「AI 改写」，剧本是一整段 630 字小说式叙述（0 换行），
//   拆解解析不出任何「角色：台词」行 ⇒ step2 的台词来源为空 ⇒ 29 镜 dialogue 全空 ⇒ 配音页「0 条」。
// 本脚本守住「格式化（不改原文）」的四条命门:
//   A 只做结构转换：台词行抽得出、说话人判不出时写「待确认」、台词正文逐字搬
//   B ★ 逐字校验：把各段 original 拼回去必须与原文一致（这是"没改内容"的证明）
//   C ★ 不调 LLM（源码里没有 fetch / LLM 调用）
//   D 接线：接口 / 逐字校验不通过时拒绝写入 / 拆解前置校验 / 前端按钮与一键填待确认
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { formatScriptForRecognition, PENDING_SPEAKER } from '../../backend/src/services/script-formatter.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 结构转换：叙述体 → 动作行 + 角色：台词]')
const narrative = '老陈是宠物医院的夜班护工，十年里替别人签过一百多张同意书。'
  + '铁门缝里伸出一只手，掌心一枚黑色按钮。'
  + '手后面一个平静的声音说：按一下，它多活一年，你少活一年。'
  + '他问：我按了五下，第六下是谁按的。'
  + '广播说：下一位。'
const names = ['老陈', '兽医']
{
  const r = formatScriptForRecognition(narrative, { characterNames: names })
  check('★ 逐字校验通过（verify.ok）', r.verify.ok === true, r.verify)
  check('抽出台词行（>=3 句）', r.stats.dialogueLines >= 3, r.stats)
  check('已知角色名能直接判定说话人（广播）', /广播：下一位。/.test(r.formatted), r.formatted)
  check('★ 代词/无名主语写「待确认」（不猜）', r.formatted.includes(`${PENDING_SPEAKER}：`), r.formatted)
  check('★ 台词正文逐字保留（不改写）', r.formatted.includes('按一下，它多活一年，你少活一年。') && r.formatted.includes('我按了五下，第六下是谁按的。'))
  check('动作行原样保留（一句一行）', r.formatted.includes('老陈是宠物医院的夜班护工，十年里替别人签过一百多张同意书。'))
  check('待确认计数与标记一致', r.stats.pendingSpeakers === (r.formatted.match(/待确认：/g) || []).length, r.stats.pendingSpeakers)
  // B 逐字校验的"证明"：把 original 拼回去 == 原文（去空白）
  const rebuild = r.segments.map(s => s.original).join('').replace(/\s+/g, '')
  check('★ segments.original 拼回去 == 原文（去空白）', rebuild === narrative.replace(/\s+/g, ''), { rebuildLen: rebuild.length })
}
{
  // 已经是规范格式的剧本：再格式化一遍不应破坏
  const already = '老陈：我按了五下。\n兽医：签字吧。'
  const r = formatScriptForRecognition(already, { characterNames: names })
  check('已规范剧本再格式化：逐字校验通过', r.verify.ok === true)
  check('已规范剧本：台词行仍是 2 句', r.stats.dialogueLines === 2, r.stats)
  check('已规范剧本：说话人正确判定', r.formatted.includes('老陈：') && r.formatted.includes('兽医：'), r.formatted)
}
{
  // 描述性冒号（不是台词）不该被当台词
  const desc = '画面：一条昏暗的走廊，铁门在尽头。'
  const r = formatScriptForRecognition(desc, { characterNames: names })
  check('描述性冒号不被当台词（guard）', r.stats.dialogueLines === 0, r.stats)
  check('描述行原样保留', r.formatted.includes('画面：一条昏暗的走廊'), r.formatted)
}

console.log('\n[C 不调 LLM]')
{
  const SRC = read('backend/src/services/script-formatter.ts')
  check('★ 源码没有 fetch / axios / LLM 调用', !/\bfetch\s*\(|axios|callLLM|chat\/completions/i.test(SRC))
}

console.log('\n[D 接线]')
{
  const ROUTE = read('backend/src/routes/episodes.ts')
  check('有 POST /:id/format-script 接口', /app\.post\('\/:id\/format-script'/.test(ROUTE))
  check('★ 逐字校验不通过 ⇒ 拒绝写入', /if \(!result\.verify\.ok\)[\s\S]{0,200}return badRequest/.test(ROUTE))
  check('应用时写 script_content', /scriptContent: finalText/.test(ROUTE))

  const AGENT = read('backend/src/routes/agent.ts')
  check('拆解前置校验：无台词行 ⇒ 409', /guardScriptDialogueLines\(/.test(AGENT) && /NO_DIALOGUE_LINES/.test(AGENT))
  check('★ 可用 allow_no_dialogue=true 显式放行（纯动作集）', /allow_no_dialogue === true/.test(AGENT))
  check('legacy planning + step1 都拦了', (AGENT.match(/guardScriptDialogueLines\(/g) || []).length >= 2)

  const PAGE = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
  check('前端有「格式化（不改原文）」按钮', PAGE.includes('格式化（不改原文）'))
  check('前端有预览弹窗 + 一键填待确认', PAGE.includes('fillPendingSpeakers') && PAGE.includes('applyFormat'))
  // ★ 2026-12-21 事故: 第一次只加了 script 里的状态/处理函数, **template 里的弹窗没插进去** ⇒
  //   点按钮后端 200 了但界面"没反应"。这里补上"弹窗真的在 template 里"的断言。
  check('★ 预览弹窗真的在 template 里（v-if + modal-overlay + 绑 formatPreview）',
    /v-if="formatDialog"[\s\S]{0,400}modal-overlay/.test(PAGE) && /v-model="formatPreview"/.test(PAGE))
  // ★★ 2026-12-21 第二次翻车: 弹窗插在了 `panel === 'production'` 里面, 而按钮在剧本面板 ⇒ 永远不渲染。
  //   断言: 弹窗必须位于【最后一个面板之后】= 页面级（位置 > EXPORT PANEL 标记）。
  check('★★ 弹窗在页面级（不在任何 panel 内, 位置晚于 EXPORT PANEL）',
    PAGE.indexOf('v-if="formatDialog"') > PAGE.indexOf('===== EXPORT PANEL ====='))
  check('★ 弹窗有「应用（写入剧本）」按钮', PAGE.includes('applyFormat">应用'))
  check('按钮文案与 title 都表明「不改原文」', PAGE.includes('格式化（不改原文）') && PAGE.includes('不改原文'))
  check('前端配音空态指向「格式化」', /没有「角色：台词」行/.test(PAGE))
  const AGENTS_FE = read('frontend/app/composables/useEpisodeAgents.ts')
  check('拆解前前端二次确认（带 allow_no_dialogue）', AGENTS_FE.includes('countScriptDialogueLines') && AGENTS_FE.includes('allow_no_dialogue'))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
