// ★ msg-20261202-009 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-step2-dialogue-empty-rule.ts
//   ★ 纯断言 (不连数据库/不调 LLM) —— 验两个模板的 prompt 文本里 R1~R4 的规则都在
//
//   ★ 加跑端到端 (真实拆一次 ep31, 验 AC3/AC4/AC5):
//   DB_PATH=/tmp/e2e_ep31/huobao_drama.db npx tsx ../scripts/assert/assert-step2-dialogue-empty-rule.ts --e2e
//   (DB_PATH 指向【剧本/角色/step1_plan/AI 配置】齐全的 DB 副本; 会真的调 LLM, 3~6 分钟)
import { H3_STEP2_SYSTEM_PROMPT } from '../../backend/src/prompt-templates/minimax-h3.ts'
import { GENERAL_STEP2_SYSTEM_PROMPT } from '../../backend/src/prompt-templates/general.ts'
import { checkDialogueVerbatim, parseScriptDialogue, findUnassignedScriptLines, normalizeShotDialogueSpeakers, stripMarkdownEmphasis } from '../../backend/src/services/dialogue-preservation.ts'
import { findDescriptionLeaks, buildScriptProvenance, parseRealScriptDialogue } from '../../backend/src/services/dialogue-provenance.ts'
// ★ msg-20261203-002: 【同一句台词被分配到多镜】的独立检查 —— 用来把「台词行总数 ≠ 剧本台词行数」判负说具体
import { detectDuplicateDialogueAssignments } from '../../backend/src/services/dialogue-duplication.ts'
import { planStep2LocalRetry } from '../../backend/src/services/step2-local-retry.ts'

// ★ 真剧本 fixture (从生产库导出的三集真剧本原文 + 角色表) —— 放在 fixtures/ 里, 断言不连数据库
const fsMod = require('fs')
const pathMod = require('path')
function loadRealScripts(): any {
  const cands = [
    pathMod.join(typeof __dirname !== 'undefined' ? __dirname : process.cwd(), 'fixtures/step2-dialogue-scripts.json'),
    pathMod.join(process.cwd(), 'scripts/assert/fixtures/step2-dialogue-scripts.json'),
    pathMod.join(process.cwd(), '../scripts/assert/fixtures/step2-dialogue-scripts.json'),
  ]
  for (const c of cands) if (fsMod.existsSync(c)) return JSON.parse(fsMod.readFileSync(c, 'utf-8'))
  throw new Error('真剧本 fixture 找不到: ' + cands.join(' | '))
}
const REAL = loadRealScripts()
/** 台词总字数 (与 parseRealScriptDialogue 同一口径: 只算正文, 去空白) */
function charsOf(lines: any[]): number {
  return lines.reduce((s: number, l: any) => s + String(l.text || '').replace(/[\s　]/g, '').length, 0)
}

// ── qa-20261203-001 的三处修复 ──────────────────────────────────────────
// ① better-sqlite3 解析: ★ 本脚本在 scripts/assert/ 下, node 的模块解析从【脚本所在目录】往上找 node_modules
//    → 够不到 backend/node_modules → require('better-sqlite3') 抛 MODULE_NOT_FOUND (落库段断言根本跑不到)。
//    ★ 修法: 用 createRequire 从 backend/ 的 package.json 起解析 (与本脚本里 undici 同一把尺子)。
function loadBetterSqlite3(): any {
  const { createRequire } = require('node:module')
  const bases = [
    process.cwd(),
    typeof __dirname !== 'undefined' ? pathMod.resolve(__dirname, '../../backend') : '',
    pathMod.resolve(process.cwd(), 'backend'),
  ].filter(Boolean)
  const tried: string[] = []
  for (const b of bases) {
    try { return createRequire(pathMod.join(b, 'package.json'))('better-sqlite3') }
    catch (e: any) { tried.push(`${b} [${e?.code || e?.message}]`) }
  }
  throw new Error(`找不到 better-sqlite3 —— 试过: ${tried.join(' | ')}`)
}

/** 比对用的归一化: 去空白 + 去 markdown 标记 (★ 产物里的说话人没有状态括号, 剧本里有 → 只比正文) */
function normMatch(s: any): string {
  return String(s || '').replace(/[\s　]/g, '').replace(/[*_`~]/g, '')
}

/** ★ qa-20261203-001 AC3: 产物里的【台词行总数】(一镜多行时拆开数) —— 不再拿『有台词的镜数』当等式 */
function countDialogueLines(shots: any[]): number {
  return shots.reduce((s: number, x: any) =>
    s + String(x?.dialogue || '').split('\n').filter((l: string) => l.trim()).length, 0)
}

/**
 * ★ qa-20261203-001 AC2: 剧本块 → 产出的镜 的【可靠映射】(机械推导, 不看 dialogue 有没有内容)。
 *
 * 【旧写法为什么假失败】step1_plan 里【action 不含 '：“'】的非过渡镜 —— 那是碎片特征,
 *   会把别的剧本块的镜也选进来 (实测误选 #7/#9, 而真正对应剧本第 7/9 块的是 #12/#16)。
 *
 * 【新口径】三步, 每步都可复算:
 *   ① 锚点: 每句【真台词行】按剧本顺序, 逐字命中产物里【第一个还往后的镜】→ 得到 (剧本块 → 镜) 的锚点
 *      (★ 用台词正文比对: 产物里的说话人没有『（画外音）』这类状态括号, 剧本里有)
 *   ② 缺口: 某个「(无台词)」块 = 上一个有锚点的块的最大镜号 与 下一个有锚点的块的最小镜号 之间的镜
 *   ③ 剔掉过渡镜 (过渡镜是 step1 拆镜时插入的, 不属于任何剧本块)
 */
function mapNoDialogueBlocksToShots(script: string, characterNames: string[], shots: any[], plan: any) {
  const prov = buildScriptProvenance(script, characterNames)
  const realLines = parseRealScriptDialogue(script, characterNames)
  // ★ 台词行 → 剧本块: 【按【下标】对齐, 不按 raw 文本】—— 同一句台词在剧本里可能出现两次
  //   (ep31: 「夜班补贴按四十二张床结算。」在第 10 块与第 13 块各一遍 → 用 raw 做键会串块, 实测把块13 的锚点错落到 #18)
  const provDialogue = prov.filter((l) => l.isDialogue)
  if (provDialogue.length !== realLines.length) {
    throw new Error(`台词行与出处行数对不上 (prov=${provDialogue.length} vs real=${realLines.length}) —— 映射不可靠, 宁可报错不猜`)
  }
  const blockOfLine = new Map<number, number>()
  realLines.forEach((_line, i) => {
    const b = provDialogue[i]?.shotNumber
    if (b !== null && b !== undefined) blockOfLine.set(i, b)
  })
  const noDlgBlocks = [...new Set(prov
    .filter((l) => l.blockNoDialogue && l.shotNumber !== null)
    .map((l) => l.shotNumber as number))].sort((a, b) => a - b)

  // ① 锚点 (单调推进: 后一句只能落在前一镜或更后面)
  const anchors = new Map<number, number[]>()
  const anchorTrace: string[] = []
  let cursor = 0
  for (let li = 0; li < realLines.length; li++) {
    const line = realLines[li]
    const body = normMatch(line.text)
    if (!body) continue
    let hit = -1
    for (let i = cursor; i < shots.length; i++) {
      const d = normMatch(shots[i]?.dialogue)
      if (d && d.includes(body)) { hit = i; break }
    }
    if (hit < 0) continue
    cursor = hit
    const b = blockOfLine.get(li)
    if (b === undefined) continue
    const arr = anchors.get(b) || []
    arr.push(Number(shots[hit].shot_number))
    anchors.set(b, arr)
    anchorTrace.push(`块${b}「${String(line.text).slice(0, 10)}」→镜#${shots[hit].shot_number}`)
  }

  // ② 缺口 + ③ 剔过渡镜
  const transitionShots = new Set<number>
    (((plan?.step1_plan || []) as any[])
      .filter((x: any) => x?.is_transition)
      .map((x: any) => Number(x.shot_number)))
  const shotNumbers = shots.map((s: any) => Number(s.shot_number)).sort((a, b) => a - b)
  const derivations: string[] = []
  const mapped: number[] = []
  for (const b of noDlgBlocks) {
    const anchoredBlocks = [...anchors.keys()].sort((x, y) => x - y)
    const prevBlocks = anchoredBlocks.filter((k) => k < b)
    const nextBlocks = anchoredBlocks.filter((k) => k > b)
    const prevMax = prevBlocks.length ? Math.max(...(anchors.get(prevBlocks[prevBlocks.length - 1]) as number[])) : -Infinity
    const nextMin = nextBlocks.length ? Math.min(...(anchors.get(nextBlocks[0]) as number[])) : Infinity
    const gap = shotNumbers.filter((n) => n > prevMax && n < nextMin)
    const dropped = gap.filter((n) => transitionShots.has(n))
    const kept = gap.filter((n) => !transitionShots.has(n))
    mapped.push(...kept)
    derivations.push(`块${b}: 前锚#${prevMax === -Infinity ? '-' : prevMax} 后锚#${nextMin === Infinity ? '-' : nextMin}`
      + ` 缺口镜[${gap.join(',')}] 剔过渡[${dropped.join(',')}] → 保留[${kept.join(',')}]`)
  }
  return {
    noDlgBlocks,
    noDlgShots: [...new Set(mapped)].sort((a, b) => a - b),
    derivations,
    anchorTrace,
  }
}

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

// ── 真实样本 fixture (drama 28 / ep31《别数床》) ─────────────────────────────
const EP31_CHARS = ['小宁', '阿芬', '白大褂背影', '夜班护工群', '医院广播']
const EP31_SCRIPT = "第1镜 护士站走廊（夜，俯拍特写，手电光）\n一排金属床号牌从画面上沿斜着掠过，光柱贴着牌面横扫，把每一块都照亮一下又甩开。手电光最后停住——停在「42」那一块上。牌角贴着一小张手写便签，边角已经翘起来。画面里没有人，只有牌子和光。\n**阿芬（画外）**：又是你值夜班？那本手册你看一眼就行——别数床。\n\n第2镜 护士站走廊尽头（夜，仰拍中景）\n走廊尽头一扇关着的门，门牌在画面右上角。门缝下面没有光——走廊的灯照到门口就被那道黑截断了。门的漆是旧的，下沿有一圈磨白的痕迹。没有人出镜。\n**医院广播（画外）**：本院不承认 42 号病人，请护士核对人数。\n**小宁（画外音）**：不承认。\n\n第3镜 护士站台前（夜，特写，胸前）\n一张塑封工牌挂在制服胸口，卡面朝外，边角有一道磨白的折痕。一只手伸进画面，把工牌翻了过去——卡面朝内，只剩背面和别针。背景是虚化的台面和一角白板。\n**小宁（画外音）**：四十一。\n\n第4镜 护士站台面（夜，俯拍中近景）\n台面俯拍。左边一块白板，上面一栏写着一个数字，底下是空的。右边一张摊开的表格，纸面分栏，最上面一栏也有一个数字。两个数字不一样。一只手从画面右下伸进来，把一支笔拍在右侧表格的一行上，笔杆在台面上弹了一下。\n**阿芬（画外）**：签 42。那一格是咱们的。\n\n第5镜 护士站交接台（夜，俯拍中近景）\n台面俯拍。下半画面是一张摊开的表格，纸面分栏。上半画面是台面纵深方向排开的一排手臂，从画面上沿伸进来，每只手握着笔：袖口各不相同——深蓝工装袖、洗得发白的灰袖、起球的针织袖、袖口磨破的冲锋衣。一只签完把笔放下，下一只立刻拿起来签第二张。画面再往上，隐约是几个人的上半身轮廓，被景深压得极虚，没有一张脸是清楚的，也没有任何一张脸朝镜头。台面右侧摞着一小摞同样的表格。\n**医院广播（画外）**：夜班交接开始。请各位护工在交接表上签字。\n**小宁（画外音）**：……都签 42 号？\n\n第6镜 护士站走廊（夜，中景，背影）\n一个穿浅色短褂的背影从画面左侧走进，横穿到右侧。全程只有背影：后脑、肩膀、白大褂的下摆、一双平底鞋，没有脸，连侧脸都不给。右手平端一个翻盖的记录夹。他走得很慢，走过镜头前时，夹子被稍稍抬起，用夹口在夹面的某一横格上划了一下，然后继续走。\n**小宁（画外音）**：他划到四十一就停了。\n\n第7镜 护士站走廊（夜，俯拍特写，手电光）\n与第1镜同一个机位、同一排牌，但这次光不再横扫。光柱从一端一格一格地挪过去，每停一下就在牌面上停住。挪到「41」那一块时，光停住了，不再往前挪。牌列在光柱尽头继续向前延伸进黑里，但那一段没有光。没有人出镜。\n（无台词）\n\n第8镜 护士站交接台（夜，特写，笔尖）\n一支笔的笔尖落在表格纸面上，压住一行，停顿了一下，笔尖在纸上留下一个慢慢洇开的墨点，然后落笔，一笔写下去。画面左下角压着几张已经签好的表格——只看得见栏框和几处签名的墨迹，看不清写的是什么。笔写完抬起，一只手把表格往画面中央推正了一下。\n**小宁（画外音）**：四十二。\n\n第9镜 护士站（夜，特写，手册内页）\n一本边角卷起的小册子摊在膝上。一页一页被翻过去，每一页都印着密密麻麻的横格。最后一页翻过去时，册子的夹层里露出半张比别的纸更薄的纸——是另一张纸，被夹在层与层之间。纸的上半露在外面。一只手把那张薄纸抽出来一半。\n（无台词）\n\n第10镜 护士站交接台（夜，中景，台面）\n小宁把那张签好的表格双手推过台面推向画面左侧，阿芬的手接过去——只给到台面和两只手，两人都只有身体的下半段在画面里。接过去的表格被阿芬的手在台面上翻了一下，对齐了边角，压在台面上一摞表格的最上面。\n**医院广播（画外）**：夜班补贴按四十二张床结算。\n**阿芬（画外）**：拿好。别数。\n\n第11镜 护士站走廊尽头（夜，中景，门）\n与第2镜同一扇门、同一机位，但这次门牌边角压着的那张手写便签被看得更清楚——与第1镜是同一张纸。门仍然关着，门缝下面依然没有光。一只手从画面右下伸过来，按住门把手往下压——门开了，开得很顺，没有锁。门缝里透出来的不是灯光，是更深的黑。\n**小宁（画外音）**：空的。\n\n第12镜 42号房内（夜，特写，门缝与手）\n门开着一条约两指宽的缝。一只手从缝里伸进去，手背朝下，贴到了一床被子的被面上——停住了，没有缩回来。被面是压出褶皱的旧棉布，在极弱的余光下能看见布纹和一道阴影。手背上什么都没有——没有夹子、没有病历牌、没有任何标识。画面其余部分全是黑。\n**小宁（画外音）**：……温的。\n\n第13镜 42号房门口（夜，中景转特写）\n前景：门牌「42」，边角压着那张手写便签「空床」——与第1镜、第11镜是同一张纸。画面下缘：一只手捏着一张表格的一角，只有纸面最下两栏可见，手一直捏着，没有放下。走廊深处：一个完全虚化的背影从那头走过来，看不清脸、看不清是谁，但右手清楚拿着一支笔。他朝画面走来。门缝仍是两指宽的一条黑，没有光从里面透出来。\n**医院广播（画外）**：夜班补贴按四十二张床结算。"
/** ★ 008 实测到的坏产物: 镜#25 的 dialogue = 剧本第 13 镜的画面描述原文 (逐字) */
const EP31_BAD_SHOT25 = "前景：门牌「42」，边角压着那张手写便签「空床」——与第1镜、第11镜是同一张纸。画面下缘：一只手捏着一张表格的一角，只有纸面最下两栏可见，手一直捏着，没有放下。走廊深处：一个完全虚化的背影从那头走过来，看不清脸、看不清是谁，但右手清楚拿着一支笔。他朝画面走来。门缝仍是两指宽的一条黑，没有光从里面透出来。"

// R1/R2/R3 的四条关键短语 (两个模板都必须有)
const PHRASES = {
  R1_授权留空: ['填空字符串', '空字符串是【合法值】', '不是缺失值'],
  R2_拆镜归属: ['只属于其中一镜', '其余镜的 dialogue 一律留空'],
  R3_禁混写: ['画面描述永远不许进 dialogue', '画面描述文字】一个字都不许写进 dialogue', 'ctx.script 里每镜的描述段落'],
  R3_自检: ['在 ctx.script_dialogue 里【逐字找得到】', 'dialogue 只允许两种值'],
  R3_反例: ['✗ 错误 (画面描述粘进了台词)', '✓ 正确 (只留台词那一行)'],
}

// ── A minimax-h3.ts 的 step2 prompt ────────────────────────────────────────
group('A minimax-h3.ts: R1~R4 都在')
{
  const p = H3_STEP2_SYSTEM_PROMPT
  check('R1 授权留空: 提到"填空字符串"', p.includes('填空字符串'))
  check('R1 授权留空: 提到"空字符串是【合法值】"', p.includes('空字符串是【合法值】'))
  check('R1 授权留空: 提到"不是缺失值"', p.includes('不是缺失值'))
  check('R2 拆镜归属: 提到"只属于其中一镜"', p.includes('只属于其中一镜'))
  check('R2 拆镜归属: 提到"其余镜的 dialogue 一律留空"', p.includes('其余镜的 dialogue 一律留空'))
  check('R3 禁混写: 提到"画面描述永远不许进 dialogue"', p.includes('画面描述永远不许进 dialogue'))
  check('R3 禁混写: 提到两处画面描述来源 (step1 action + ctx.script 描述段落) 不许进 dialogue',
    p.includes('这两处的【画面描述文字】一个字都不许写进 dialogue'))
  check('★ R3 禁混写: 明确点名 ctx.script 里的描述段落 (008 实测的泄露源)',
    p.includes('ctx.script 里每镜的描述段落'))
  check('★ R3 禁混写: 带"在 ctx.script_dialogue 里逐字找得到"的自检',
    p.includes('在 ctx.script_dialogue 里【逐字找得到】'))
  check('★ 带 ep31 实测反例 (✗ 粘了描述 / ✓ 只留台词)', 
    p.includes('✗ 错误 (画面描述粘进了台词)') && p.includes('✓ 正确 (只留台词那一行)'))
  check('★ 指出 action 里台词在中文引号【里面】', p.includes('台词就在那对中文引号【里面】'))
  check('规则块标注了本单号 (便于追溯)', p.includes('msg-20261202-009'))
  check('★ R4: dialogue 的"(string, 必填)"措辞已改掉',
    !/dialogue\s+\(string,\s*必填\)/.test(p), p.match(/dialogue\s+\(string,[^)]*\)/)?.[0])
  check('★ R4: dialogue 字段行现在写的是"(string, 可留空)"', /dialogue\s+\(string,\s*可留空\)/.test(p))
  check('★ 字段行已从"本镜的对白原文"改成"本镜的【对白】" (原文→整段粘贴的诱因)',
    p.includes('本镜的【对白】'))
  check('★ 字段行声明"画面文字一个字都不许出现在本字段里"',
    p.includes('【画面文字一个字都不许出现在本字段里】'))
}

// ── B general.ts 的 step2 prompt ───────────────────────────────────────────
group('B general.ts: R1~R3 都在')
{
  const p = GENERAL_STEP2_SYSTEM_PROMPT
  check('R1 授权留空: 提到"填空字符串"', p.includes('填空字符串'))
  check('R1 授权留空: 提到"空字符串是【合法值】"', p.includes('空字符串是【合法值】'))
  check('R1 授权留空: 提到"不是缺失值"', p.includes('不是缺失值'))
  check('R2 拆镜归属: 提到"只属于其中一镜"', p.includes('只属于其中一镜'))
  check('R2 拆镜归属: 提到"其余镜的 dialogue 一律留空"', p.includes('其余镜的 dialogue 一律留空'))
  check('R3 禁混写: 提到"画面描述永远不许进 dialogue"', p.includes('画面描述永远不许进 dialogue'))
  check('R3 禁混写: 提到两处画面描述来源 (step1 action + ctx.script 描述段落) 不许进 dialogue',
    p.includes('这两处的【画面描述文字】一个字都不许写进 dialogue'))
  check('★ R3 禁混写: 明确点名 ctx.script 里的描述段落 (008 实测的泄露源)',
    p.includes('ctx.script 里每镜的描述段落'))
  check('★ R3 禁混写: 带"在 ctx.script_dialogue 里逐字找得到"的自检',
    p.includes('在 ctx.script_dialogue 里【逐字找得到】'))
  check('★ 带 ep31 实测反例 (✗ 粘了描述 / ✓ 只留台词)', 
    p.includes('✗ 错误 (画面描述粘进了台词)') && p.includes('✓ 正确 (只留台词那一行)'))
  check('★ 指出 action 里台词在中文引号【里面】', p.includes('台词就在那对中文引号【里面】'))
  check('规则块标注了本单号 (便于追溯)', p.includes('msg-20261202-009'))
  check('★ general.ts 里也没有 dialogue 的"必填"措辞', !/dialogue\s+\(string,\s*必填\)/.test(p))
}

// ── C 两个模板的规则块语义一致 (同一套四条) ────────────────────────────────
group('C 两个模板用的是同一套规则')
{
  for (const [k, words] of Object.entries(PHRASES)) {
    const inH3 = words.every((w) => H3_STEP2_SYSTEM_PROMPT.includes(w))
    const inGeneral = words.every((w) => GENERAL_STEP2_SYSTEM_PROMPT.includes(w))
    check(`${k}: 两个模板都有`, inH3 && inGeneral, { inH3, inGeneral })
  }
}

// ── D 其它字段的"必填"措辞一个没动 (AC2) ─────────────────────────────────
group('D 其它字段的"必填"措辞原样保留 (AC2)')
{
  const p = H3_STEP2_SYSTEM_PROMPT
  const mustKeep = [
    'shot_number       (number, 必填)',
    'scene_id          (number, 必填)',
    'character_ids     (number[], 必填)',
    'duration          (number, 必填)',
    'intent_function   (string, 必填)',
    'description       (string, 必填)',
    'shot_type         (string, 必填)',
    'angle             (string, 必填)',
    'movement          (string, 必填)',
    'result            (string, 必填)',
    'image_prompt_permanent  (object, 必填)',
    'image_prompt_plot_state (string, 必填)',
    '3. character_ids 必填',
  ]
  for (const w of mustKeep) check(`仍在: ${w}`, p.includes(w))
  // ★ "必填" 的总数: 改前 15 处 (含 dialogue 那处), 改后 14 处 —— 只少了 dialogue 那一个
  const count = (p.match(/必填/g) || []).length
  check('"必填"出现次数 = 14 (改前 15, 只少了 dialogue 那处)', count === 14, count)
  check('★ 除 dialogue 外, 原文的每一条"必填"逐字都在 (上面 mustKeep 列表 + 计数)', count === 14)
}

// ── E 产物校验器 (纯函数): 负例必须被判不合格 ────────────────────────────
group('E 产物校验器: 008 实测的坏产物必须判不合格')
{
  // 校验器: 一份拆解产物是否符合 R1~R3 (画面描述不进 dialogue / 台词保留 / 无台词块留空)
  function validateProduct(script: string, characterNames: string[], shots: any[]) {
    const leaks = findDescriptionLeaks({
      script, characterNames,
      shots: shots.map((s, i) => ({ index: i, shotNumber: s.shot_number, dialogue: s.dialogue })),
      minChars: Math.round((15 - 1) * 4.5),
    })
    const verbatim = checkDialogueVerbatim(script, shots as any)
    // 剧本标注 (无台词) 的块 → 对应镜的 dialogue 必须为空
    const prov = buildScriptProvenance(script, characterNames)
    const noDlgBlocks = new Set(prov.filter((l) => l.blockNoDialogue).map((l) => l.shotNumber))
    const noDlgViolations: number[] = []
    for (const s of shots) {
      const n = s.shot_number
      if (noDlgBlocks.has(n) && String(s.dialogue || '').trim()) noDlgViolations.push(n)
    }
    return {
      leaks: leaks.length,
      leakDetail: leaks.map((l) => `镜#${l.shotNumber} ${l.sourceLabel}`),
      keepRate: verbatim.keepRate,
      coverage: verbatim.coverage,
      hardCount: verbatim.hardCount,
      noDlgViolations,
      ok: leaks.length === 0 && noDlgViolations.length === 0 && verbatim.hardCount === 0,
    }
  }

  // 负例: 008 实测的 ep31 坏产物 (镜#25 的 dialogue = 第 13 镜画面描述)
  const bad = validateProduct(EP31_SCRIPT, EP31_CHARS, [
    { shot_number: 1, dialogue: '**阿芬**：又是你值夜班？那本手册你看一眼就行——别数床。' },
    { shot_number: 25, dialogue: EP31_BAD_SHOT25 },
  ])
  check('坏产物被判不合格 (描述混进 dialogue)', bad.ok === false, bad)
  check('坏产物被抓到出处【第 13 镜画面描述】', bad.leakDetail.some((d) => d.includes('第 13 镜画面描述')), bad.leakDetail)

  // 负例: 剧本标注 (无台词) 的镜被填了描述 → 不合格
  const prov = buildScriptProvenance(EP31_SCRIPT, EP31_CHARS)
  const desc7 = prov.find((l) => l.blockNoDialogue && l.shotNumber === 7 && l.raw.length > 30)
  const bad2 = validateProduct(EP31_SCRIPT, EP31_CHARS, [
    { shot_number: 7, dialogue: desc7 ? desc7.raw : '' },
  ])
  check('「(无台词)」的镜被填了描述 → 判不合格', bad2.ok === false, bad2)
}

// ── F0 剧本台词行严格化 (msg-20261202-009 的治本那一半) ────────────────────
group('F0 剧本台词行: 画面描述段落不再被当成台词行')
{
  const real = parseRealScriptDialogue(EP31_SCRIPT, EP31_CHARS)
  const old = parseScriptDialogue(EP31_SCRIPT)
  check('老口径把 ep31 剧本第 13 镜的画面描述「前景：…」当成台词行', old.some((l) => l.raw.startsWith('前景：')))
  check('★ 新口径不再把「前景：…」当台词行', !real.some((l) => l.raw.startsWith('前景：')))
  check('★ 新口径下 ep31 的台词行数 = 14 (老口径 15)', real.length === 14 && old.length === 15, { real: real.length, old: old.length })
  check('★ 真实台词行一个都没少 (逐行都在)', old.filter((l) => !l.raw.startsWith('前景：')).every((l) => real.some((r) => r.raw === l.raw)))
  check('★ 角色名单为空时保持老口径 (一行都不滤, 宁可放过不误伤)',
    parseRealScriptDialogue(EP31_SCRIPT, []).length === old.length)

  // 覆盖率口径: 用真台词行算, 模型的产物应该是 100% (而不是被描述段落抬高的分母压到 49%)
  const shots = [
    { shot_number: 1, dialogue: '**阿芬**：又是你值夜班？那本手册你看一眼就行——别数床。' },
    { shot_number: 25, dialogue: '**医院广播**：夜班补贴按四十二张床结算。' },
  ]
  const vReal = checkDialogueVerbatim(EP31_SCRIPT, shots as any, real)
  const vOld = checkDialogueVerbatim(EP31_SCRIPT, shots as any)
  check('★ 老口径下保留率被描述段落压低 (分母被抬高)', vOld.keepRate < 0.85, vOld.keepRate)
  check('★ 新口径下保留率不再被描述段落压低', vReal.totalChars < vOld.totalChars, { real: vReal.totalChars, old: vOld.totalChars })
  check('★ 未分配台词不再把画面描述算进去', findUnassignedScriptLines(EP31_SCRIPT, shots as any, real).every((r) => !r.startsWith('前景：')))
}

// ── F1 三集真剧本 (AC11/AC12/AC13/AC14) ────────────────────────────────────
group('F1 真剧本三集: 台词行判定 + 说话人去星号 + 三处同源')
{
  // ── R5a: ep31 (drama 28《别数床》) ──────────────────────────────────────
  const ep31 = REAL.ep31
  const ep31Old = parseScriptDialogue(ep31.script)
  const ep31Real = parseRealScriptDialogue(ep31.script, ep31.characters)
  const dropped31 = ep31Old.filter((l) => !ep31Real.some((r) => r.raw === l.raw))
  check('★ AC11/R5a: ep31 老口径把「前景：门牌「42」…」当成台词行', ep31Old.some((l) => l.raw.startsWith('前景：')))
  check('★ AC11/R5a: ep31 新口径不再含「前景：」行', !ep31Real.some((l) => l.raw.startsWith('前景：')))
  check('★ AC11/R5a: ep31 台词行数 15 → 14', ep31Old.length === 15 && ep31Real.length === 14, { old: ep31Old.length, real: ep31Real.length })
  check('★ AC11/R5a: ep31 台词总字数 294 → 144 (剔掉 150 字画面描述)',
    charsOf(ep31Old) === 294 && charsOf(ep31Real) === 144, { old: charsOf(ep31Old), real: charsOf(ep31Real) })
  check('★ AC11/R5a: ep31 被剔掉的正好是那 1 行 150 字画面描述',
    dropped31.length === 1 && dropped31[0].raw.startsWith('前景：') && dropped31[0].text.length === 150,
    dropped31.map((d) => ({ head: d.raw.slice(0, 12), chars: d.text.length })))
  check('★ AC11/R5a: ep31 真台词行一条都没少', ep31Old.filter((l) => !l.raw.startsWith('前景：')).every((l) => ep31Real.some((r) => r.raw === l.raw)))

  // ── R5b: ep25 (drama 23《老陈面馆》) ─────────────────────────────────────
  const ep25 = REAL.ep25
  const ep25Old = parseScriptDialogue(ep25.script)
  const ep25Real = parseRealScriptDialogue(ep25.script, ep25.characters)
  const dropped25 = ep25Old.filter((l) => !ep25Real.some((r) => r.raw === l.raw))
  check('★ AC12/R5b: ep25 老口径含「竖构图：陈守义站在…」那 42 字', ep25Old.some((l) => l.raw.startsWith('竖构图：')))
  check('★ AC12/R5b: ep25 新口径不含「竖构图：」行', !ep25Real.some((l) => l.raw.startsWith('竖构图：')))
  check('★ AC12/R5b: ep25 台词行数 37 → 36', ep25Old.length === 37 && ep25Real.length === 36, { old: ep25Old.length, real: ep25Real.length })
  check('★ AC12/R5b: ep25 台词总字数 544 → 502 (剔掉 42 字)',
    charsOf(ep25Old) === 544 && charsOf(ep25Real) === 502, { old: charsOf(ep25Old), real: charsOf(ep25Real) })
  check('★ AC12/R5b: ep25 被剔掉的正好是那 1 行 42 字画面描述',
    dropped25.length === 1 && dropped25[0].raw.startsWith('竖构图：') && dropped25[0].text.length === 42,
    dropped25.map((d) => ({ head: d.raw.slice(0, 12), chars: d.text.length })))

  // ── R5c: ep21 (drama 20《梁祝》) —— 祝英台不在角色表里, 一句都不能少 ──
  const ep21 = REAL.ep21
  const namesWithoutZyt = (ep21.characters as string[]).filter((n) => n !== '祝英台')
  check('★ AC12/R5c: 前提 —— 角色表里去掉祝英台 (模拟 PM 口径)', !namesWithoutZyt.includes('祝英台'), namesWithoutZyt)
  const ep21Old = parseScriptDialogue(ep21.script)
  const ep21Real = parseRealScriptDialogue(ep21.script, namesWithoutZyt)
  const zytOld = ep21Old.filter((l) => l.speaker.includes('祝英台'))
  const zytReal = ep21Real.filter((l) => l.speaker.includes('祝英台'))
  check('★ AC12/R5c: ep21 祝英台 37 句一句不少 (不在角色表里也保住)', zytReal.length === 37 && zytOld.length === 37,
    { old: zytOld.length, real: zytReal.length })
  check('★ AC12/R5c: ep21 祝英台台词总字数 416 (与改动前一致)', charsOf(zytReal) === 416 && charsOf(zytOld) === 416,
    { old: charsOf(zytOld), real: charsOf(zytReal) })
  check('★ AC12/R5c: ep21 祝英台每句逐字都在', zytOld.every((l) => zytReal.some((r) => r.raw === l.raw)))
  check('★ AC12/R5c: ep21 新口径没误伤任何一行 (70 行 = 老口径 70 行, 字数 1109 = 1109)',
    ep21Real.length === ep21Old.length && charsOf(ep21Real) === charsOf(ep21Old),
    { old: ep21Old.length, real: ep21Real.length, oldChars: charsOf(ep21Old), realChars: charsOf(ep21Real) })

  // ── R5d / AC13: 说话人一律不含 markdown 星号 ────────────────────────────
  const allReal = [ep31Real, ep25Real, ep21Real]
  check('★ AC13/R5d: 三集真台词行的说话人都不含星号', allReal.every((ls) => ls.every((l: any) => !l.speaker.includes('*'))))
  check('★ AC13/R5d: ctx.script_dialogue 形态 (角色：正文) 不含星号',
    ep31Real.every((l: any) => !`${l.speaker}：${l.text}`.includes('*')))
  check('★ AC13/R5d: stripMarkdownEmphasis 剥星号', stripMarkdownEmphasis('**陈守义**') === '陈守义')
  check('★ AC13/R5d: 产物说话人前缀去星号 (台词正文不动)',
    normalizeShotDialogueSpeakers('**陈守义**：别急，一人一碗，汤管够。') === '陈守义：别急，一人一碗，汤管够。',
    normalizeShotDialogueSpeakers('**陈守义**：别急，一人一碗，汤管够。'))
  check('★ AC13/R5d: 多行逐行去星号',
    normalizeShotDialogueSpeakers('**阿芬**：拿好。\n**小宁**：空的。') === '阿芬：拿好。\n小宁：空的。')
  check('★ AC13/R5d: 台词正文里的星号保留 (只动说话人前缀)',
    normalizeShotDialogueSpeakers('**阿芬**：注意**42**号床') === '阿芬：注意**42**号床')
  check('★ AC13/R5d: 没有星号的行一个字节都不动',
    normalizeShotDialogueSpeakers('阿芬：拿好。') === '阿芬：拿好。')
  check('★ AC13/R5d: 台词正文里的星号不会影响逐字比对 (两侧同样归一化)',
    checkDialogueVerbatim(ep31.script, [{ index: 0, shotNumber: 1, dialogue: '阿芬：又是你值夜班？那本手册你看一眼就行——别数床。' }] as any, ep31Real).hardCount === 0)

  // ── AC14: ctx.script_dialogue / 逐字校验基线 / mustUseLines 三处同一份 ──
  const promptLines = ep31Real.map((l: any) => `${l.speaker}：${l.text}`)
  const v = checkDialogueVerbatim(ep31.script, [] as any, ep31Real)
  check('★ AC14: ctx.script_dialogue 的行数 = 真台词行数', promptLines.length === ep31Real.length)
  check('★ AC14: 逐字校验基线 scriptChars = 真台词总字数',
    v.episodeViolations.scriptChars === charsOf(ep31Real),
    { scriptChars: v.episodeViolations.scriptChars, expect: charsOf(ep31Real) })
  const scope = planStep2LocalRetry({
    script: ep31.script,
    scriptLines: ep31Real,
    shots: [{ shot_number: 1, dialogue: '阿芬：又是你值夜班？那本手册你看一眼就行——别数床。' }],
    violations: [{ index: 0, shotNumber: 2, kind: 'hard', got: 'x', expected: 'y' }],
    unassignedLines: [],
  })
  const scopeRaws = scope ? scope.scriptLineRaws : []
  check('★ AC14: 局部重试回喂的台词行 ⊆ 真台词行集合 (不含画面描述)',
    scopeRaws.length > 0 && scopeRaws.every((raw) => ep31Real.some((l: any) => l.raw === raw)),
    scopeRaws.filter((raw) => !ep31Real.some((l: any) => l.raw === raw)).slice(0, 3))
  check('★ AC14: 局部重试回喂的行里没有「前景：…」', !scopeRaws.some((raw) => raw.startsWith('前景：')))
}

// ── G qa-20261203-001: 断言脚本自身的三处缺陷 (离线: 用落盘 fixture, 不连数据库/不调 LLM) ──
group('G qa-20261203-001: 块→镜映射可靠 + 台词行总数口径 (离线 fixture)')
{
  function loadEp31PlanProduct(): any {
    const cands = [
      pathMod.join(typeof __dirname !== 'undefined' ? __dirname : process.cwd(), 'fixtures/step2-ep31-plan-product.json'),
      pathMod.join(process.cwd(), 'scripts/assert/fixtures/step2-ep31-plan-product.json'),
      pathMod.join(process.cwd(), '../scripts/assert/fixtures/step2-ep31-plan-product.json'),
    ]
    for (const c of cands) if (fsMod.existsSync(c)) return JSON.parse(fsMod.readFileSync(c, 'utf-8'))
    throw new Error('ep31 产物 fixture 找不到: ' + cands.join(' | '))
  }
  const FIX2 = loadEp31PlanProduct()
  const planFix = { step1_plan: FIX2.step1_plan }
  const prodFix = FIX2.product as any[]
  check('★ G: fixture 自洽 (25 镜产物 + 25 镜 step1_plan)', prodFix.length === 25 && FIX2.step1_plan.length === 25,
    { product: prodFix.length, plan: FIX2.step1_plan.length })

  // ① AC2: 块→镜映射 —— 连续跑 3 次必须恒定, 且恒等于 {12,16}
  const runs = [0, 1, 2].map(() => mapNoDialogueBlocksToShots(EP31_SCRIPT, EP31_CHARS, prodFix, planFix))
  check('★ AC2: 块→镜映射 3 次结果完全一致 (稳定, 不看 dialogue 有没有内容)',
    runs.every((r) => JSON.stringify(r.noDlgShots) === JSON.stringify(runs[0].noDlgShots)),
    runs.map((r) => r.noDlgShots))
  check('★ AC2: 块→镜映射 = {12, 16} (剧本第 7/9 块拆出来的那两镜)',
    JSON.stringify(runs[0].noDlgShots) === JSON.stringify([12, 16]), runs[0].noDlgShots)
  check('★ AC2: 映射结果里没有旧启发式的错镜号 {7, 9}',
    !runs[0].noDlgShots.includes(7) && !runs[0].noDlgShots.includes(9), runs[0].noDlgShots)
  check('★ AC2: 映射推导可复算 (每块给 前锚/后锚/缺口镜/剔过渡/保留)',
    runs[0].derivations.length === runs[0].noDlgBlocks.length
    && runs[0].derivations.every((d) => d.includes('缺口镜[') && d.includes('保留[')),
    runs[0].derivations)
  console.log(`  · 映射推导: ${runs[0].derivations.join(' ; ')}`)
  console.log(`  · 锚点: ${runs[0].anchorTrace.join(' / ')}`)

  // ② AC3: 台词行总数口径 —— QA 的合法产物 (13 个有台词的镜 / 14 行台词) 必须【通过】
  const realFix = parseRealScriptDialogue(EP31_SCRIPT, EP31_CHARS)
  const prodLines = countDialogueLines(prodFix)
  const shotsWithDlg = prodFix.filter((s: any) => String(s.dialogue || '').trim()).length
  // ★ msg-20261203-002 T2 ①: 判负时把【多出来的是哪句】报具体 (哪句 / 多了几次 / 哪几个镜号)
  const dupClean = detectDuplicateDialogueAssignments({
    scriptLines: realFix,
    shots: prodFix.map((s: any, i: number) => ({ index: i, shotNumber: Number(s.shot_number), dialogue: s.dialogue })),
  })
  const dupCleanDetail = dupClean.map((d: any) =>
    `「${d.line}」剧本里 ${d.scriptCount} 次 / 产物里 ${d.productCount} 次 (镜 ${d.shotNumbers.map((n: number) => `#${n}`).join('、')})`)
  check('★ AC3: QA 的合法产物 (13 个有台词的镜 / 14 行台词) 通过台词行总数等式 (不再判负)',
    prodLines === realFix.length && prodLines === 14 && shotsWithDlg === 13,
    { prodLines, scriptLines: realFix.length, shotsWithDialogue: shotsWithDlg, 多分配的台词: dupCleanDetail })
  check('★ msg-20261203-002: 合法产物 (14 行 = 剧本 14 行) 不被「同一句多镜分配」检查误伤 (0 条违规)',
    dupClean.length === 0, dupCleanDetail)

  // ③ AC3 负例: 删掉一句剧本台词 → 行数不等 (判负) + 未分配台词行能被报出来
  const broken = prodFix.map((s: any) => ({ ...s }))
  const victim = broken.find((s: any) => String(s.dialogue || '').includes('不承认。'))
  if (victim) victim.dialogue = String(victim.dialogue).replace(/小宁：不承认。\s*/g, '')
  const brokenLines = countDialogueLines(broken)
  check('★ AC3: 删掉一句台词后行数不再相等 (必须判负)', brokenLines !== realFix.length && brokenLines === 13,
    { brokenLines, scriptLines: realFix.length })
  const unassignedFix = findUnassignedScriptLines(EP31_SCRIPT, broken as any, realFix)
  check('★ AC3: 「剧本台词行没被分配」仍能判负 (未分配行被抓到)', unassignedFix.length > 0,
    unassignedFix.slice(0, 3))
}

// ── F 端到端 (可选): 真实跑一次 ep31 拆解 ─────────────────────────────────
//   --e2e    : 真调 LLM 跑一次 ep31 (3~10 分钟, 会烧额度)
//   --replay : 不调 LLM —— 直接拿【上一次实跑落下来的 LLM 原始响应】重跑下面同一套验收断言
//              (用来证明"断言逻辑"和"实跑产物"是同一份东西, 不重复烧额度)
async function assertProduct(shots: any[], plan: any, totalDuration: number) {
  console.log(`  · step2 产出 ${shots.length} 镜`)

  const leaks = findDescriptionLeaks({
    script: EP31_SCRIPT, characterNames: EP31_CHARS,
    shots: shots.map((s, i) => ({ index: i, shotNumber: s.shot_number, dialogue: s.dialogue })),
    minChars: Math.round((15 - 1) * 4.5),
  })
  check('★ AC3: 没有任何镜的 dialogue = 剧本画面描述原文', leaks.length === 0,
    leaks.map((l) => `镜#${l.shotNumber} ${l.sourceLabel} ${l.got?.slice(0, 40)}`))

  const realLines = parseRealScriptDialogue(EP31_SCRIPT, EP31_CHARS)
  const verbatim = checkDialogueVerbatim(EP31_SCRIPT, shots as any, realLines)
  check(`★ AC3: 台词保留率 ${(verbatim.keepRate * 100).toFixed(1)}% ≥ 95%`, verbatim.keepRate >= 0.95, verbatim.keepRate)
  check('★ AC3: 逐字校验硬违规 = 0', verbatim.hardCount === 0, verbatim.hardCount)

  const unassigned = findUnassignedScriptLines(EP31_SCRIPT, shots as any, realLines)
  check('★ AC3: 没有未分配的剧本台词行', unassigned.length === 0, unassigned)

  // ★ AC4: 剧本标注「(无台词)」的块 → 对应镜的 dialogue 必须是空字符串
  //   映射 (机械推导): step1_plan 里【非过渡镜】且【action 里没有 "：“" 台词引号】的那几镜
  //     = 剧本「(无台词)」块拆出来的那几镜 (ep31: 剧本第 7/9 镜 → step1 镜#12/#16)
  //   ★ qa-20261203-001 AC2: 映射换成【可靠口径】(锚点 → 缺口 → 剔过渡镜), 不再用 action 里有没有 '：“' 的碎片特征
  const mapFix = mapNoDialogueBlocksToShots(EP31_SCRIPT, EP31_CHARS, shots, plan)
  const noDlgBlocks = mapFix.noDlgBlocks
  const noDlgShots: number[] = mapFix.noDlgShots
  console.log(`  · AC4 块→镜映射 (锚点: ${mapFix.anchorTrace.join(' / ')})`)
  console.log(`  · AC4 缺口推导: ${mapFix.derivations.join(' ; ')}`)
  check(`★ AC4: 「(无台词)」块数 = 对应的非过渡无台词镜数 (${noDlgBlocks.length} vs ${noDlgShots.length})`,
    noDlgBlocks.length === noDlgShots.length, { noDlgBlocks, noDlgShots })
  const filled = noDlgShots.filter((n) => {
    const s = shots.find((x: any) => Number(x.shot_number) === n)
    return s && String(s.dialogue || '').trim()
  })
  check(`★ AC4: 剧本标注(无台词)的镜 (${noDlgShots.join('/')}) 的 dialogue 都是空字符串`, filled.length === 0, filled)
  // ★ qa-20261203-001 AC3: 兜底改成【台词行总数】口径 —— prompt 允许一镜多行 (多角色时每个角色写一行),
  //   所以拿『有台词的镜数』当等式会把合法产物判负 (QA 实跑: 13 个有台词的镜 / 14 行台词)。
  const withDlg = shots.filter((s: any) => String(s.dialogue || '').trim()).length
  const totalDlgLines = countDialogueLines(shots)
  // ★ msg-20261203-002 T2 ①: 判负时【必须说清多出来的是哪句】(哪句台词 / 多了几次 / 哪几个镜号) ——
  //   以前这条等式判负只给一个【整轮无名判负】(总数不等 → 看不出差在哪)。
  const dupViolations = detectDuplicateDialogueAssignments({
    scriptLines: realLines,
    shots: shots.map((s: any, i: number) => ({ index: i, shotNumber: Number(s.shot_number), dialogue: s.dialogue })),
  })
  const dupDetail = dupViolations.map((d) =>
    `「${d.line}」剧本里 ${d.scriptCount} 次 / 产物里 ${d.productCount} 次 (镜 ${d.shotNumbers.map((n: number) => `#${n}`).join('、')})`)
  check(`★ AC4: 台词行总数 (${totalDlgLines}) = 剧本台词行数 (${realLines.length})`,
    totalDlgLines === realLines.length, {
      totalDlgLines, scriptLines: realLines.length, shotsWithDialogue: withDlg,
      多分配的台词: dupDetail,
      未分配的剧本台词行: unassigned,
    })

  // ★ AC13: 新拆解产物里说话人不许带 markdown 星号
  const starred = shots.filter((s: any) => String(s.dialogue || '').includes('*'))
  check('★ AC13: 产物里没有任何一行的说话人带 markdown 星号', starred.length === 0,
    starred.map((s: any) => `#${s.shot_number} ${String(s.dialogue).slice(0, 40)}`))

  const total = shots.reduce((s, x) => s + Number(x.duration || 0), 0)
  check(`★ AC5: 产出 ${shots.length} 镜 (期望 25)`, shots.length === 25, shots.length)
  check(`★ AC5: 时长合计 ${total}s vs step1 totalDuration ${totalDuration}s (±10%)`,
    Math.abs(total - totalDuration) <= totalDuration * 0.1, { total, totalDuration })

  console.log('\n  ── 逐镜产物 (镜号 / 时长 / dialogue 全文) ──')
  for (const s of shots) {
    console.log(`  #${s.shot_number} [${s.duration}s] ${String(s.dialogue || '').replace(/\n/g, ' / ')}`)
  }
  const empty = shots.filter((s: any) => !String(s.dialogue || '').trim()).map((s: any) => s.shot_number)
  console.log(`  · dialogue 为空的镜: ${empty.length ? empty.join(',') : '(无)'}`)
  console.log(`  · 保留率 ${(verbatim.keepRate * 100).toFixed(1)}% / 覆盖率 ${(verbatim.coverage * 100).toFixed(1)}% / 硬违规 ${verbatim.hardCount}`)
  console.log(`  · 时长合计 ${total}s`)
  // ★ qa-20261203-001: 把映射结果带出去 (落库段要用同一份口径, 不再写死 [12,16])
  return { noDlgShots }
}

async function main() {
if (process.argv.includes('--replay')) {
  group('F 端到端(重放): 用上次实跑落盘的 LLM 原始响应重跑验收断言')
  const { getPlanningData } = await import('../../backend/src/services/storyboard-planner-service.ts')
  const plan = await getPlanningData(31) as any
  const totalDuration = plan.step1_plan?.reduce((s: number, x: any) => s + Number(x.duration || 0), 0) || 0
  // ★ qa-20261203-001: RAW 路径可用环境变量覆盖 (EP31_RAW_PATH) —— 免得多次实跑互相覆盖落盘产物
  const rawPath = process.env.EP31_RAW_PATH || '/tmp/e2e_ep31/llm-raw.jsonl'
  const raw = require('fs').readFileSync(rawPath, 'utf-8')
  const bodies = raw.split('\n=====\n').filter((x: string) => x.trim())
  let shots: any[] | null = null
  for (const b of bodies) {
    try {
      const content = JSON.parse(b)?.choices?.[0]?.message?.content || ''
      const parsed = JSON.parse(content)
      const list = parsed?.shot_details
      if (Array.isArray(list) && list.length) { shots = list; break }
    } catch { continue }
  }
  check('★ 重放: 从落盘的 LLM 原始响应里解析出 25 镜产物', !!shots && shots.length === 25, shots?.length)
  if (shots) await assertProduct(shots, plan, totalDuration)
} else if (process.argv.includes('--e2e')) {
  group('F 端到端: 真实跑一次 ep31 拆解 (会调 LLM, 3~10 分钟)')
  const { runStep2, getPlanningData } = await import('../../backend/src/services/storyboard-planner-service.ts')
  const plan = await getPlanningData(31) as any
  const totalDuration = plan.step1_plan?.reduce((s: number, x: any) => s + Number(x.duration || 0), 0) || 0
  console.log(`  · step1_plan: ${plan.step1_plan?.length} 镜, totalDuration=${totalDuration}s`)

  // ★ 抓 LLM 原始响应 (本地 in-process 跑没有 index.ts 的 fetch 打补丁 → 自己补一个)
  //   失败时要把模型【实际产出的每一镜 dialogue】打印出来, 否则只知道「抄了描述」不知道抄在哪
  const RAW = process.env.EP31_RAW_PATH || '/tmp/e2e_ep31/llm-raw.jsonl'
  const rawBodies: string[] = []
  // ★ Node 内置 fetch 的 undici 默认 headersTimeout=300s → 25 镜大输出偶发被预断 (UND_ERR_HEADERS_TIMEOUT)。
  //   这里换用 undici 包 + 长 headersTimeout 跑本地实测; 应用层 AbortSignal.timeout(420s) 保持原样不动。
  const { createRequire } = await import('node:module')
  const req = createRequire(process.cwd() + '/package.json')
  const undici: any = req('undici')
  const agent = new undici.Agent({ headersTimeout: 900_000, bodyTimeout: 900_000, connectTimeout: 30_000 })
  ;(globalThis as any).__undiciAgent = agent
  const origFetch = globalThis.fetch
  ;(globalThis as any).fetch = async (input: any, init: any) => {
    let resp: any
    try {
      // ★ undici.fetch 只认 init.dispatcher (第三个参数会被忽略)
      resp = await undici.fetch(input, { ...(init || {}), dispatcher: agent })
    } catch (e: any) {
      console.log(`  · fetch 失败: ${e?.message} cause=${e?.cause?.message || e?.cause || ''} code=${e?.cause?.code || ''}`)
      throw e
    }
    try {
      const text = await resp.clone().text()
      rawBodies.push(text)
    } catch { /* clone 失败不阻塞主流程 */ }
    return resp
  }
  const dumpRaw = () => {
    try {
      require('fs').writeFileSync(RAW, rawBodies.join('\n=====\n'))
      console.log(`  · LLM 原始响应已落: ${RAW} (${rawBodies.length} 条)`)
    } catch (e: any) { console.log(`  · 原始响应落盘失败: ${e?.message}`) }
  }

  let result: any
  try {
    const cfgId = Number(process.env.EP31_TEXT_CONFIG_ID || 1)
    const t0 = Date.now()
    // ★ 硬超时护栏: 应用层 AbortSignal 是 420s, 但 undici 清理可能拖更久 → 本地实测加个 900s 兜底
    const HARD_TIMEOUT_MS = Number(process.env.EP31_HARD_TIMEOUT_MS || 900_000)
    result = await Promise.race([
      runStep2({ dramaId: 28, episodeId: 31, textConfigId: cfgId, templateId: 'minimax-h3' }),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`本地硬超时 ${HARD_TIMEOUT_MS}ms`)), HARD_TIMEOUT_MS)),
    ])
    console.log(`  · runStep2 用时 ${((Date.now() - t0) / 1000).toFixed(1)}s (textConfigId=${cfgId})`)
  } catch (err: any) {
    dumpRaw()
    console.log(`\n  ✗ runStep2 抛错: ${err?.message || String(err)}`)
    // 从最后一次 LLM 响应里把模型的原始产物抠出来打印
    for (const body of rawBodies) {
      let content = ''
      try { content = JSON.parse(body)?.choices?.[0]?.message?.content || '' } catch { continue }
      if (!content) continue
      let parsed: any = null
      try { parsed = JSON.parse(content) } catch { continue }
      const list = parsed?.shot_details || parsed?.shotDetails || []
      if (!Array.isArray(list) || !list.length) continue
      console.log(`\n  ── 模型原始产物 (共 ${list.length} 镜) ──`)
      for (const s of list) {
        const d = String(s?.dialogue ?? '')
        console.log(`  #${s?.shot_number} [${s?.duration}s] dialogue=${d.length}字 ${JSON.stringify(d.slice(0, 110))}`)
      }
      break
    }
    throw err
  }
  dumpRaw()
  const prodMap = await assertProduct(result.shot_details as any[], plan, totalDuration)

  // ★ AC5 / AC15: 落库验证 —— runStep3 把 step2 产物写成 storyboards (纯写库, 不调 LLM)
  //   ★ 重点看【落库后的 dialogue】: AC13 要验的是"新拆解产物"里没有星号, 落库行才是最终产物
  const { runStep3 } = await import('../../backend/src/services/storyboard-planner-service.ts')
  const step3 = await runStep3({
    dramaId: 28, episodeId: 31,
    shotDetailsOverride: result.shot_details as any,
    templateId: 'minimax-h3',
  })
  console.log(`  · runStep3 落库: ${step3.createdStoryboardIds.length} 条 storyboards`)
  // ★ qa-20261203-001 ①: 脚本在 scripts/assert/ 下 → node 的模块解析从【脚本所在目录】往上找 node_modules
  //   → 够不到 backend/node_modules → require('better-sqlite3') 抛 MODULE_NOT_FOUND, 落库段断言从来跑不到 (AC1)。
  //   ★ 修法: createRequire 从 backend/ 的 package.json 起解析 (与本脚本里 undici 同一把尺子)。
  const dbPath = process.env.DB_PATH
  if (!dbPath) throw new Error('DB_PATH 没设 (指向带 ep31 的 DB 副本, 例: DB_PATH=/tmp/e2e_ep31/huobao_drama.db)')
  const Database = loadBetterSqlite3()
  const conn = new Database(dbPath)
  const rows: any[] = conn.prepare(
    'SELECT storyboard_number, duration, dialogue, is_transition FROM storyboards WHERE episode_id = ? AND deleted_at IS NULL ORDER BY storyboard_number',
  ).all(31)
  check('★ AC5/AC15: storyboards 落库 25 条', rows.length === 25, rows.length)
  const starredRows = rows.filter((r) => String(r.dialogue || '').includes('*'))
  check('★ AC13: 落库的 storyboards 里没有任何一行带 markdown 星号', starredRows.length === 0,
    starredRows.map((r) => `#${r.storyboard_number} ${String(r.dialogue).slice(0, 40)}`))
  const emptyRows = rows.filter((r) => !String(r.dialogue || '').trim()).map((r) => r.storyboard_number)
  console.log(`  · 落库 dialogue 为空的镜: ${emptyRows.join(',') || '(无)'}`)
  // ★ qa-20261203-001 AC2: 用【同一份映射口径】(不再写死 [12,16])
  const noDlgShotsDb = (prodMap?.noDlgShots || []) as number[]
  check(`★ AC4/AC15: 落库后剧本「(无台词)」对应的镜 (${noDlgShotsDb.join('/')}) 仍是空字符串`,
    noDlgShotsDb.length > 0 && noDlgShotsDb.every((n) => { const r = rows.find((x) => Number(x.storyboard_number) === n); return r && !String(r.dialogue || '').trim() }),
    noDlgShotsDb.map((n) => ({ n, dialogue: rows.find((x) => Number(x.storyboard_number) === n)?.dialogue })))
  // ★ AC5 的『时长合计对得上 step1 totalDuration』在【step2 产物】层面验 (上面已验: 156s vs 157s)。
  //   ★ 落库后的 duration 是【applyDurationPolicy 收敛后的值】(Sprint 11 既有机制: 五因子估算 → clamp[4,15] → Σ 收敛),
  //     不是 step2 的原始值 —— 这里只断言收敛后的合法区间 (过渡镜 2s / 普通镜 4~15s), 不碰那套既有策略。
  const dbTotal = rows.reduce((a: number, r: any) => a + Number(r.duration || 0), 0)
  check(`★ AC5: 落库时长合计 ${dbTotal}s > 0 (收敛后)`, dbTotal > 0, { dbTotal })
  check('★ AC5: 落库每镜时长都在 [2,15] (过渡镜 2s / VIDEO_MIN 4s / VIDEO_MAX 15s)',
    rows.every((r: any) => Number(r.duration || 0) >= 2 && Number(r.duration || 0) <= 15),
    rows.filter((r: any) => Number(r.duration || 0) < 2 || Number(r.duration || 0) > 15).map((r: any) => `#${r.storyboard_number}=${r.duration}`))
  conn.close()
} else {
  console.log('\n[F 端到端] 跳过 (加 --e2e 真跑一次拆解 / 加 --replay 重放上次实跑的产物)')
}

console.log(`\n断言组 (msg-20261202-009 dialogue 留空授权): ${pass} 通过 / ${fail} 失败`)
// ★ undici Agent 的 keep-alive 会让事件循环不退出 → 实测脚本必须显式退出
try { (globalThis as any).__undiciAgent?.close?.() } catch { /* noop */ }
if (fail > 0) process.exit(1)
process.exit(0)
}

main()
