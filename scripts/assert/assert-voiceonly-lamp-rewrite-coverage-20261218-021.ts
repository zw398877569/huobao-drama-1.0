// ★ msg-20261218-021 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-voiceonly-lamp-rewrite-coverage-20261218-021.ts
//   ★ 纯函数 + 静态源码核对: 不连数据库 / 不调 LLM / 不发任何请求。零扣费。
//
// 【覆盖】
//   AC1 判定覆盖面 —— ep42 29 镜的 description / image_prompt / image_prompt_permanent 三处文本:
//        改写后再判定, 承载照明职能的『更灯』命中数 = 0; 且改写前必须【判得出】镜3(跨子句)与镜4(同子句)
//   AC2 改写覆盖面 —— 改写只替换标志物写法, 原句其余部分逐字不变
//   AC3 跨子句 —— 标志物与照明词分属相邻子句 ⇒ 判违规 + 改写后不再构成归属关系
//   AC4 不误伤 —— ① 远景元素 ② 画外声的声音 ③ 普通灯具 (油灯/提灯/灯笼) ⇒ 都不判违规
//   AC5 离线 —— 断言台零 DB / 零 HTTP / 零 LLM; 被断言的判定+改写是纯函数
//   AC8 既有口径未动 —— 009 的既有措辞 (更灯 ⇒ 巷口一盏旧灯) 逐字未改
//
// 【数据】
//   fixtures/voiceonly-lamp-021-ep42.json = 生产只读快照 (ep42 = drama 35「画皮」第1集, 29 镜三处文本)
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  collectVoiceOnlyPropLightSourceViolations,
  rewriteVoiceOnlyPropLighting,
  type VoiceOnlyRoleInfo,
} from '../../backend/src/utils/shot-voice-only-prop-light.ts'
import { ensureOwnerlessLamp, LAMP_WORDS } from '../../backend/src/utils/prompt-negation-policy.ts'
import { carriesLightingFunction } from '../../backend/src/utils/shot-voice-only-prop-light.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const fx = JSON.parse(readFileSync(`${here}fixtures/voiceonly-lamp-021-ep42.json`, 'utf8'))
const readSrc = (rel: string) => readFileSync(`${repoRoot}${rel}`, 'utf8')

const voiceOnlyNames: string[] = fx.voice_only_roles
const voiceOnlyRoles: VoiceOnlyRoleInfo[] = fx.voice_only_roles.map((n: string) => ({ name: n, propNames: fx.voice_only_props }))

type TextItem = { field: string; text: string }
const textsOf = (shot: any): TextItem[] => [
  { field: 'description', text: shot.description || '' },
  { field: 'image_prompt', text: shot.image_prompt || '' },
  ...(shot.scene_aesthetic || []).map((t: string, i: number) => ({ field: `scene_aesthetic[${i}]`, text: t || '' })),
  ...(shot.character_traits || []).map((t: string, i: number) => ({ field: `character_traits[${i}]`, text: t || '' })),
]

const detect = (shotNumber: number, texts: TextItem[]) => collectVoiceOnlyPropLightSourceViolations({
  shotNumber,
  voiceOnlyNames,
  voiceOnlyRoles,
  onScreenRoleNames: [],
  texts,
})

const rewrite = (text: string) => rewriteVoiceOnlyPropLighting({ text, voiceOnlyRoles, onScreenRoleNames: [] })

/** 改写是否只动了标志物写法 (其余部分逐字不变) */
function onlyLampTokenChanged(before: string, after: string, rewrites: Array<{ from: string; to: string }>): boolean {
  let a = before
  let b = after
  for (const r of rewrites) {
    const ia = a.indexOf(r.from)
    const ib = b.indexOf(r.to)
    if (ia < 0 || ib < 0) return false
    a = a.slice(0, ia) + a.slice(ia + r.from.length)
    b = b.slice(0, ib) + b.slice(ib + r.to.length)
  }
  return a === b
}

// ══════════════════════════════════════════════════════════════════════
group('AC1 判定覆盖面 (ep42 29 镜 × 三处文本)')
let preViolations: any[] = []
let postViolations: any[] = []
let rewriteEntries: any[] = []
for (const shot of fx.shots) {
  const texts = textsOf(shot)
  const pre = detect(shot.shot_number, texts).filter(v => v.hasLightingFunction)
  preViolations.push(...pre)
  // 逐项改写 (改写落回【同一处文本】) ⇒ 再判定
  const afterTexts = texts.map(t => ({ field: t.field, text: rewrite(t.text).text }))
  const post = detect(shot.shot_number, afterTexts).filter(v => v.hasLightingFunction)
  postViolations.push(...post)
  for (const t of texts) {
    const r = rewrite(t.text)
    if (r.applied) rewriteEntries.push({ shot: shot.shot_number, field: t.field, from: r.rewrites.map(x => x.from).join(' / '), to: r.rewrites.map(x => x.to).join(' / ') })
  }
}
check('ep42 快照 29 镜都扫到了', fx.shots.length === 29, fx.shots.length)
check(`改写前判出了违规 (${preViolations.length} 条)`, preViolations.length > 0)
check('★ 镜3 的 description (跨子句) 被判为违规',
  preViolations.some(v => v.shotNumber === 3 && v.field === 'description'), preViolations.filter(v => v.shotNumber === 3))
check('★ 镜4 的 description (同子句) 判为违规',
  preViolations.some(v => v.shotNumber === 4 && v.field === 'description'))
check('★ 镜3 的 character_traits 判为违规 (021 补的覆盖面)',
  preViolations.some(v => v.shotNumber === 3 && v.field.startsWith('character_traits')))
check('★ 镜4 的 scene_aesthetic 判为违规',
  preViolations.some(v => v.shotNumber === 4 && v.field.startsWith('scene_aesthetic')))
check(`★ 改写后复扫命中数 = 0 (实测 ${postViolations.length})`, postViolations.length === 0, postViolations)

// ══════════════════════════════════════════════════════════════════════
group('AC2 改写覆盖面 (只替换标志物写法, 其余逐字不变)')
let allOnlyTokenChanged = true
const badSamples: any[] = []
for (const shot of fx.shots) {
  for (const t of textsOf(shot)) {
    const r = rewrite(t.text)
    if (!r.applied) continue
    if (!onlyLampTokenChanged(t.text, r.text, r.rewrites)) { allOnlyTokenChanged = false; badSamples.push({ shot: shot.shot_number, field: t.field }) }
  }
}
check('每一处改写都只替换了标志物写法 (其余部分逐字不变)', allOnlyTokenChanged, badSamples)
check(`改写条目数 > 0 (${rewriteEntries.length} 条)`, rewriteEntries.length > 0)
// ★ ④ 口径: 远景元素 (不承载照明职能) 的『更灯』必须逐字保留 ⇒ 改写后允许残留, 但只能落在无照明职能的子句里
const clausesOf = (t: string) => t.split(/[.。;；!?！？\n]+|(?:\s*[,，]\s*)/).map((x) => x.trim()).filter(Boolean)
const remainingLampClauses: string[] = []
for (const s of fx.shots) {
  for (const t of textsOf(s)) {
    for (const c of clausesOf(rewrite(t.text).text)) {
      if (c.includes('更灯')) remainingLampClauses.push(`镜${s.shot_number}/${t.field}: ${c}`)
    }
  }
}
check('★ 改写后残留的『更灯』只落在不承载照明职能的子句里 (远景元素逐字保留)',
  remainingLampClauses.every(c => !carriesLightingFunction(c)), remainingLampClauses)
check('改写用既有措辞 (巷口一盏旧灯 / 旧灯), 不另起一套',
  rewriteEntries.every(e => /旧灯/.test(e.to)), rewriteEntries)

// ══════════════════════════════════════════════════════════════════════
group('AC3 跨子句 (标志物与照明词分属相邻子句)')
const crossText = '远处更灯在巷口摇曳，暖光短暂扫过墙面。'
const crossHits = detect(99, [{ field: 'sample', text: crossText }])
check('跨子句样例被判为违规', crossHits.filter(v => v.hasLightingFunction).length === 1, crossHits)
check('★ 归属判定标成『相邻子句』', crossHits.some(h => h.branch !== undefined) && crossHits.filter(v => v.hasLightingFunction).some(v => /相邻子句/.test(v.detail)), crossHits.map(v => v.detail))
const crossFixed = rewrite(crossText)
check('★ 跨子句样例被改写 (applied=true)', crossFixed.applied === true, crossFixed)
check('★ 改写后不再构成归属关系 (复扫 = 0)',
  detect(99, [{ field: 'sample', text: crossFixed.text }]).filter(v => v.hasLightingFunction).length === 0)
check('★ 照明词与句子其余部分逐字保留',
  crossFixed.text.includes('暖光短暂扫过墙面') && onlyLampTokenChanged(crossText, crossFixed.text, crossFixed.rewrites))

// ══════════════════════════════════════════════════════════════════════
group('AC4 不误伤')
const remoteOnly = '远处更灯在巷口摇动'
check('① 远景元素 (不承载照明职能) 不判违规',
  detect(98, [{ field: 's', text: remoteOnly }]).filter(v => v.hasLightingFunction).length === 0)
check('① 远景元素不改写', rewrite(remoteOnly).applied === false)
const remoteWithSceneLight = '远处更灯在巷口摇动，冷蓝的月光洒在湿石板上'
check('① 远景元素 + 明确的场景光源(月光) 不判违规',
  detect(98, [{ field: 's', text: remoteWithSceneLight }]).filter(v => v.hasLightingFunction).length === 0)
check('① 远景元素 + 明确的场景光源 不改写', rewrite(remoteWithSceneLight).applied === false)
const voiceOnlySound = '更夫梆子声从巷口传来，更夫在画外报时'
check('② 画外声角色的【声音】不判违规',
  detect(98, [{ field: 's', text: voiceOnlySound }]).filter(v => v.hasLightingFunction).length === 0)
check('② 画外声角色的【声音】不改写', rewrite(voiceOnlySound).applied === false)
for (const lamp of ['油灯在桌上亮着', '提灯挂在门后', '灯笼在檐下晃', '一盏油灯照亮桌面']) {
  check(`③ 普通灯具不判违规: ${lamp}`,
    detect(98, [{ field: 's', text: lamp }]).filter(v => v.hasLightingFunction).length === 0)
  check(`③ 普通灯具不改写: ${lamp}`, rewrite(lamp).applied === false)
}

// ══════════════════════════════════════════════════════════════════════
group('AC5 离线 + 纯函数')
const utilSrc = readSrc('backend/src/utils/shot-voice-only-prop-light.ts')
check('判定/改写模块零 DB / 零 HTTP / 零 LLM',
  !/\b(fetch\(|axios|openai|drizzle|db\.)/.test(utilSrc))
const selfImports = readSrc('scripts/assert/assert-voiceonly-lamp-rewrite-coverage-20261218-021.ts')
  .split('\n').filter(l => l.trim().startsWith('import ')).join('\n')
check('断言台只读 fixture (只 import 纯模块, 不 import DB/HTTP 客户端)',
  !/(sqlite|drizzle|axios|node-fetch|undici|api\/)/.test(selfImports), selfImports)
check('纯函数: 同输入两次判定结果一致',
  JSON.stringify(detect(3, textsOf(fx.shots[2]))) === JSON.stringify(detect(3, textsOf(fx.shots[2]))))
check('纯函数: 同输入两次改写结果一致',
  rewrite(crossText).text === rewrite(crossText).text)

// ══════════════════════════════════════════════════════════════════════
group('AC8 既有口径未动 (009 的措辞逐字未改)')
check('009 的既有改写仍逐字相同 (更灯 ⇒ 巷口一盏旧灯)', ensureOwnerlessLamp('更灯').text === '巷口一盏旧灯')
check('009 的灯具词表仍在 (更灯 / 更夫…灯 / watchman…lantern / 油灯…)',
  LAMP_WORDS.length >= 5 && LAMP_WORDS.some(re => re.test('更灯')) && LAMP_WORDS.some(re => re.test('油灯')))
check('本单只扩展覆盖面, 没改 009 的实现文件',
  !readSrc('backend/src/utils/prompt-negation-policy.ts').includes('shot-voice-only-prop-light'))

console.log(`\n断言组 (msg-20261218-021 画外声标志物判定与改写的覆盖面): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
