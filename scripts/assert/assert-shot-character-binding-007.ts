// ★ msg-20261213-007 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-shot-character-binding-007.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1 画面里有可见身影指代但角色没进关联表 ⇒ 机械发现 + 自动补绑 (不依赖人眼)
 *   AC2 判定能识别【不写角色名】的指代 (背影/女子/剪影/轮廓/男子 + 代词他/她)
 *   AC3 只有声音形态的角色 (画外音/旁白) 仍然【不算可见】⇒ 不进关联表, 也不被本单拉回表
 *   AC4 既有正确绑定零回归 (ep41 全 32 镜逐镜比对)
 *   AC5 离线断言 (纯函数 · 零 token · 零网络 · 可批量列出命中镜号)
 *   AC6 零扣费 / 零 DB schema 变更 / 不改角色档案 / 不改 step1 切镜
 *   AC7 交付动作 (commit + push + 回执 + 投 QA) —— 由回执自检, 不在本脚本内
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  resolveShotVisibility,
  filterOffScreenCharacterIds,
} from '../../backend/src/utils/shot-visibility.ts'
import {
  detectUnnamedVisiblePresence,
  scanShotsForUnboundPresence,
  extractCharacterGender,
} from '../../backend/src/utils/shot-unnamed-presence.ts'

let pass = 0
let fail = 0
let skip = 0
function check(name: string, cond: boolean, extra?: unknown) {
  //   ★ 失败/成功前缀用 ✓/✗ (与断言台其它脚本一致) ⇒ runner 的 parseCounts fallback 与
  //     foldFailures 都能正确识别 (此前用 +/x ⇒ CI 日志里看不到失败用例名, 只看到一个计数)。
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }
function note(name: string) { skip++; console.log(`  - ${name} (SKIP)`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')
function gitOut(cmd: string): string {
  try { return execSync(cmd, { cwd: ROOT }).toString().trim() } catch { return '' }
}

const PRESENCE_SRC = 'backend/src/utils/shot-unnamed-presence.ts'
const VISIBILITY_SRC = 'backend/src/utils/shot-visibility.ts'
const PLANNER_SRC = 'backend/src/services/storyboard-planner-service.ts'
const FIXTURE = 'scripts/assert/fixtures/ep41-shot-character-binding.json'

// ── fixture: ep41 (drama 34『heap』第 1 集) 生产库只读快照 (32 镜 + 3 个角色) ──
const fx = JSON.parse(readSrc(FIXTURE))
const characters = fx.characters.map((c: any) => ({
  id: Number(c.id), name: String(c.name), gender: c.gender ?? null, archiveText: String(c.archive || ''),
}))
const nameList = fx.characters.map((c: any) => ({ id: Number(c.id), name: String(c.name) }))
const shots = fx.shots.map((s: any) => ({
  shotNumber: Number(s.n),
  description: String(s.d || ''),
  action: String(s.a || ''),
  imagePrompt: String(s.ps || ''),
  boundIds: (s.ids || []).map(Number),
}))

/**
 * 按【生产链路的两步】算本镜最终 character_ids:
 *   ① 解绑: 只有声音形态 (voice-only) 的角色从关联表剔除 (msg-20261208-033/035 的既有口径 + 007 AC3 扩展)
 *   ② 补绑: 无名可见身影指代 + 候选唯一 ⇒ 补进关联表 (007 AC1/AC2)
 * ★ 这里复现的是【纯函数部分】; planner 里 declaredIds / permanent 外貌项那两步在 fixture 里没有,
 *   故断言针对"既有正确绑定不被破坏 + 两类漏绑/错绑被纠正" (AC3/AC4 口径)。
 */
function computeFinal(shot: typeof shots[number]) {
  const vis = resolveShotVisibility({
    description: shot.description,
    action: shot.action,
    characters: nameList,
    offScreenNames: [],
  })
  const exclude = [...new Set([...vis.voiceOnlyNames, ...vis.markerOnlyNames])]
  const unbound = filterOffScreenCharacterIds({
    ids: shot.boundIds, characters: nameList, offScreenNames: exclude,
  }).ids
  const boundChars = characters.filter((c) => unbound.includes(c.id))
  const presence = detectUnnamedVisiblePresence({
    description: shot.description,
    action: shot.action,
    imagePrompt: shot.imagePrompt,
    boundCharacters: boundChars,
    candidates: characters,
  })
  const added = presence.bindableId && !unbound.includes(presence.bindableId) ? [presence.bindableId] : []
  const final = [...unbound, ...added].sort((a, b) => a - b)
  return { vis, unbound, added, final, presence }
}
const finals = new Map(shots.map((s) => [s.shotNumber, computeFinal(s)]))
const shotByNo = new Map(shots.map((s) => [s.shotNumber, s]))

// ══════════════════════════════════════════════════════════════════════
group('AC1 漏绑可机械发现 + 自动补绑 (不依赖人眼)')

{
  const s5 = finals.get(5)!
  const s14 = finals.get(14)!
  check('镜5: 无名指代判出唯一候选 94 画皮女 ⇒ 可自动补绑', s5.presence.bindableId === 94, s5.presence.bindableId)
  check('镜5: 补绑后 character_ids = [94,95]', JSON.stringify(s5.final) === JSON.stringify([94, 95]), s5.final)
  check('镜14: 无名指代判出唯一候选 94 画皮女 ⇒ 可自动补绑', s14.presence.bindableId === 94, s14.presence.bindableId)
  check('镜14: 补绑后 character_ids = [94,95]', JSON.stringify(s14.final) === JSON.stringify([94, 95]), s14.final)
  check('AC1: 判定【不依赖角色名】—— 镜5 全篇没有出现「画皮女」',
    !shotByNo.get(5)!.description.includes('画皮女') && !shotByNo.get(5)!.imagePrompt.includes('画皮女'))
}
{
  // 机械发现的载体: WARN 留痕 (落库自检) —— 源码静态核对
  const planner = readSrc(PLANNER_SRC)
  check('planner 已接线无名身影指代判定', planner.includes('detectUnnamedVisiblePresence'))
  check('planner 自动补绑有 WARN 留痕 (unnamed-visible-presence-auto-linked)',
    planner.includes('unnamed-visible-presence-auto-linked'))
  check('planner 证据不足时只报不绑 (unnamed-visible-presence-need-review)',
    planner.includes('unnamed-visible-presence-need-review'))
}

// ══════════════════════════════════════════════════════════════════════
group('AC2 能识别【不写角色名】的指代')

{
  const one = (text: string, opts: Record<string, unknown> = {}) => detectUnnamedVisiblePresence({
    description: text, action: '', imagePrompt: '', boundCharacters: [], candidates: [], ...opts,
  })
  const kinds = (r: ReturnType<typeof one>) => r.hits.map((h) => h.kind)
  check('识别「背影」', kinds(one('他攥紧折扇，盯住前方背影。')).includes('背影'))
  check('识别「剪影」', kinds(one('窗上不自然的女子剪影。')).includes('剪影'))
  check('识别「轮廓」', kinds(one('灯从后方勾出薄皮轮廓。')).includes('轮廓'))
  check('识别「身影 / 人影」', kinds(one('一道身影侧身挤入门内。')).includes('身影'))
  check('识别「女子」', kinds(one('压低脚步跟在女子身后。')).includes('女子'))
  check('识别「男子」', kinds(one('窗纸上贴着一个男人模糊轮廓。')).includes('男子'))
  const weak = one('他攥紧折扇，她已经走远。')
  check('识别代词「他 / 她」(弱证据 ⇒ 只报不绑)',
    weak.weakOnly.some((h) => h.kind === '代词他') && weak.weakOnly.some((h) => h.kind === '代词她'))
  check('弱证据不给绑定建议', weak.bindableId === null, weak.bindableId)
  const fem = one('压低脚步跟在女子身后。')
  check('性别化指代能识别性别 (女子 ⇒ female)',
    fem.hits.find((h) => h.kind === '女子')?.gender === 'female')
}

// ══════════════════════════════════════════════════════════════════════
group('AC3 只有声音形态的角色仍然【不算可见】')

{
  const s4 = shotByNo.get(4)!
  const vis = finals.get(4)!.vis
  check('镜4: 更夫 (只有远处画外声) 被判为 voice-only', vis.voiceOnlyNames.includes('更夫'), vis.voiceOnlyNames)
  check('镜4: 画皮女 (实体在画面) 不被判 voice-only', !vis.voiceOnlyNames.includes('画皮女'))
  check('镜4: 更夫 96 从关联表剔除 ⇒ 最终 [94]', JSON.stringify(finals.get(4)!.final) === JSON.stringify([94]), finals.get(4)!.final)
  check('镜4: 剔除的是 96 (不是别的角色)', !finals.get(4)!.final.includes(96))
  check('镜4: 画面里没出现更夫的任何可见形态描述',
    !/更夫[^。；]{0,6}(走|站|坐|立|出现于|入画|背影|轮廓)/.test(s4.description))
}
{
  // 本单不得把画外音角色拉回表里
  const onlyVoice = detectUnnamedVisiblePresence({
    description: '空屋寂静，画外王生低声开口，窗外无人。',
    action: '', imagePrompt: '',
    boundCharacters: [],
    candidates: [{ id: 95, name: '王生', gender: 'male', archiveText: 'gender: 男 | age: 约20岁' }],
  })
  check('画外音角色不会被无名指代判定拉回表', onlyVoice.bindableId === null, onlyVoice.bindableId)
  const onlySound = detectUnnamedVisiblePresence({
    description: '更夫只以远处画外声出现，巷中空无一人。',
    action: '', imagePrompt: '',
    boundCharacters: [],
    candidates: [{ id: 96, name: '更夫', gender: 'male', archiveText: 'gender: 男 | age: 约50岁' }],
  })
  check('「只以画外声出现」的角色不会被拉回表', onlySound.bindableId === null, onlySound.bindableId)
  const neg = detectUnnamedVisiblePresence({
    description: '画面中始终没有人影，只有一张摊开的人皮。',
    action: '', imagePrompt: '',
    boundCharacters: [],
    candidates: [{ id: 94, name: '画皮女', gender: 'female', archiveText: 'gender: 女 | age: 约25-30岁' }],
  })
  check('否定语境 (没有人影) ⇒ 不判可见身影', neg.needReview.length === 0 && neg.bindableId === null, neg.hits.map((h) => h.kind))
}

// ══════════════════════════════════════════════════════════════════════
group('AC4 既有正确绑定零回归 (ep41 全 32 镜逐镜比对)')

{
  // ★ 镜4 依 AC3 明确点名要纠正 (更夫只有画外声) ⇒ 允许变化, 其余 29 镜必须一个都不许变。
  const EXPECTED_CHANGED: Record<number, number[]> = { 4: [94], 5: [94, 95], 14: [94, 95] }
  const changed: number[] = []
  for (const s of shots) {
    const final = finals.get(s.shotNumber)!.final
    if (JSON.stringify(final) !== JSON.stringify([...s.boundIds].sort((a, b) => a - b))) changed.push(s.shotNumber)
  }
  check('整集恰好 3 镜变化 (4 / 5 / 14)', JSON.stringify(changed) === JSON.stringify([4, 5, 14]), changed)
  for (const s of shots) {
    const final = finals.get(s.shotNumber)!.final
    const expected = EXPECTED_CHANGED[s.shotNumber] ?? [...s.boundIds].sort((a, b) => a - b)
    check(`镜${s.shotNumber}: 关联表符合期望 [${expected.join(',')}]`, JSON.stringify(final) === JSON.stringify(expected), final)
  }
  // AC4 点名的"结果不变"镜逐个点名断言 (清单来自 PM 单 AC4)
  const AC4_UNCHANGED = [3, 6, 8, 12, 13, 16, 18, 19, 20, 21, 22, 23, 25, 26, 27, 28, 29, 30, 31, 32]
  for (const n of AC4_UNCHANGED) {
    const s = shotByNo.get(n)!
    const final = finals.get(n)!.final
    check(`AC4 清单镜${n}: 结果不变`, JSON.stringify(final) === JSON.stringify([...s.boundIds].sort((a, b) => a - b)), final)
  }
}

// ══════════════════════════════════════════════════════════════════════
group('AC5 离线断言 (纯函数 · 零 token · 零网络 · 可列出命中镜号)')

{
  const reports = scanShotsForUnboundPresence(shots, characters)
  // ★ 只认【待处理】的镜 (可自动补绑 / 需人工确认) ⇒ 已被『已绑定角色解释 / 载体投影 / 空镜标记』消化的不算
  const hitNos = reports.filter((r) => r.pending).map((r) => r.shotNumber).sort((a, b) => a - b)
  check('批量扫描能列出【有可见身影指代】的命中镜号', hitNos.length > 0, hitNos)
  check('命中镜号 = [5,9,12,14,16,20,27]', JSON.stringify(hitNos) === JSON.stringify([5, 9, 12, 14, 16, 20, 27]), hitNos)
  const rep5 = reports.find((r) => r.shotNumber === 5)!
  check('命中项带可补绑的角色 id 与名字', rep5?.bindableId === 94 && rep5?.bindableName === '画皮女', rep5 && [rep5.bindableId, rep5.bindableName])
  const rep14 = reports.find((r) => r.shotNumber === 14)!
  check('镜14 同样给出唯一候选', rep14?.bindableId === 94, rep14?.bindableId)
  // 载体投影 / 空镜 排除 ⇒ 不得出现在命中清单里
  check('载体投影 (剪影映在纸窗上 / 男人轮廓贴在窗纸) 不算可见身影',
    !hitNos.includes(31) && !hitNos.includes(32), hitNos)
  check('空镜标记 (本镜无人物 / 过渡空景) 不算可见身影', !hitNos.includes(13), hitNos)
}
{
  const src = readSrc(PRESENCE_SRC)
  check('纯函数文件零 import (可离线跑)', !/^\s*import\s/m.test(src))
  check('纯函数文件不碰 DB / 不发请求', !/\bdb\.|sqlite|Database\(|fetch\(|axios|http\.request/i.test(src))
  check('纯函数文件不触发生图 / 生视频 / 配音', !/generateImage|createTTS|ttsSynthesis|generateVideo/i.test(src))
  check('纯函数文件不做角色档案写入', !/appearance_permanent\s*[:=]\s*[^=]/.test(src))
}

// ══════════════════════════════════════════════════════════════════════
group('AC6 零扣费 / 零 DB schema 变更 / 不改角色档案 / 不改 step1 切镜')

{
  // ★ 基线用固定 commit 比较 (不是"只看未提交改动")
  // ★ 2026-12-17 (piweb 修改, 连带红灯修复): 区间右端【锚到 007 自己的交付 tip】(4e36d0b7),
  //   不用 HEAD —— 否则【之后的独立单】合法地改 backend/src/db/** (例: 2026-12-16 分镜模型持久化
  //   给 episodes 加 text_model 列) 时, 这条『007 未改 schema』的守卫会误报成红。
  //   守卫本意是『007 没改』, 不是『从 007 之后没人改』。仓库里同类守卫都是 base..本单 tip 的写法
  //   (见 assert-video-camera-timeline-008.ts 的 BASE_END / assert-duration-rounding-ceil-010.ts 的 SELF_TIP)。
  const BASE = '7394d144' // ★ 007 开工前的 master 头 (v3 的 wip 收口 commit) —— 固定基线, 不用"未提交改动"
  const SELF_TIP = '4e36d0b7' // ★ 007 交付 tip (impl cb90b3a0 + 连带修复 886fd9b9 + QA 返工 4e36d0b7)
  const files = gitOut(`git diff --name-only ${BASE} ${SELF_TIP}`).split('\n').map((s) => s.trim()).filter(Boolean)
  check('基线 commit 可解析', files.length > 0)
  for (const f of [PRESENCE_SRC, VISIBILITY_SRC, PLANNER_SRC, FIXTURE, 'scripts/assert/assert-shot-character-binding-007.ts']) {
    check(`改动清单含 ${f}`, files.includes(f), files)
  }
  check('零 DB schema 变更 (未改 backend/src/db/**)', !files.some((f) => f.startsWith('backend/src/db/')))
  //   ★ 口径精确到【切镜规则】, 而不是文件名前缀 ——
  //     008 在 storyboard-split-spec.ts 里只加了 durationFloor 字段 (单镜下限), 没动切镜规则段
  //     ⇒ 用源码核对切镜规则函数仍在, 而不是禁止该文件被改。
  const specSrc = readSrc('backend/src/services/storyboard-split-spec.ts')
  check('未改 step1 切镜逻辑 (切镜规则函数仍在: planSpecShotDeletions / planSpecFillerShots / planSpecTransitions)',
    /planSpecShotDeletions/.test(specSrc) && /planSpecFillerShots/.test(specSrc) && /planSpecTransitions/.test(specSrc))
  //   ★ 只查【后端源码路径】—— scripts/assert/ 下的同名断言脚本不算"改了切镜纯规则"
  check('未改切镜纯规则文件 (后端 storyboard-split-rules.ts)',
    !files.some((f) => f.startsWith('backend/src/') && f.includes('storyboard-split-rules')))
  //   ★ msg-20261214-011: 011 按 PM 要求给 characters 路由【新增了创建角色端点】+ 人工条目的生图放行
  //     ⇒ 本守卫从"改动清单里没有 characters 路由"改成【按内容核对】: 角色档案的【写入口径】必须没变
  //       （PUT 的可写字段白名单 + 提取链路的 permanentTraits 落库字段）—— 011 改的是【新增入口 + 放行人工条目】, 不碰档案字段。
  const charRouteSrc = readSrc('backend/src/routes/characters.ts')
  const extractToolsSrc = readSrc('backend/src/agents/tools/extract-tools.ts')
  check('未改角色档案内容 (角色档案写入口径未动: PUT 可写字段白名单 + 提取链路 permanentTraits 落库)',
    /for \(const key of \['name', 'role', 'description', 'appearancePermanent', 'personality', 'voiceStyle', 'voiceProvider', 'imageUrl', 'faceImageUrl', 'localPath'\]\)/.test(charRouteSrc)
    && /permanentTraits: cleanTraits\.length \? JSON\.stringify\(cleanTraits\) : null/.test(extractToolsSrc))
  check('未改扣费 / 批量生成入口 (未改 images / batch 路由)',
    !files.some((f) => /backend\/src\/routes\/(images|batch)/.test(f)))
}

// ══════════════════════════════════════════════════════════════════════
group('性别解析工具')

{
  check('extractCharacterGender 解析档案文本 (女)', extractCharacterGender('gender: 女 | age: 约25-30岁') === 'female')
  check('extractCharacterGender 解析档案文本 (男)', extractCharacterGender('gender: 男 | age: 约20岁') === 'male')
  check('extractCharacterGender 解析不出时返回 null', extractCharacterGender('脸: 翠色鬼面') === null)
}

// ══════════════════════════════════════════════════════════════════════
console.log(`\n${'='.repeat(60)}`)
// ★ 汇总行格式与断言台其它脚本一致 (runner 的 parseCounts 能解析 ⇒ 计入 CI 的 cases 总数)
console.log(`结果: ${pass} 通过 / ${fail} 失败 / ${skip} 跳过`)
console.log(`通过 ${pass} / 失败 ${fail} / 跳过 ${skip}`)
if (fail > 0) {
  console.log(`\n❌ 断言未通过 (${fail} 条)`)
  process.exit(1)
}
console.log(`\n✅ 全部通过 (${pass} 条) —— msg-20261213-007 分镜角色绑定闸门`)
