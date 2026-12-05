// ★ msg-20261205-016 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-transition-permanent-and-prop-assoc.ts
//   ★ 全部是纯函数断言, 不连数据库 / 不调 LLM / 不生成任何图·视频·配音。
//
// 【覆盖】
//   AC1  过渡镜 permanent 无人物外貌项, 但场景/光线/色调/空间描述一字不少
//   AC2  剔除只作用于过渡镜 —— 66 条主体镜的 permanent 逐字不变
//   AC4  镜级道具关联由拆解链路自身产出, 关键道具至少各一条, 规则确定性
//   AC5  关联判定是零 import 纯函数 ⇒ 可离线机械判定
//
// 【数据】
//   fixtures/drama29-split-015.json = 015 实跑落库的 drama 29 (集 32/33/34) 生产快照 (只读导出)。
//   ★ 生产库里那 78 镜的 storyboard_props 仍是 0 条 (本单不擅自回填) —— 本脚本只验证【规则】。
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  stripPersonAppearanceTraits,
  stripTransitionPersonAppearanceTraits,
  isPersonAppearanceTrait,
} from '../../backend/src/utils/transition-permanent-traits.ts'
import {
  associatePropsToShots,
  buildShotVisualText,
  matchPropInText,
  canonicalPropNames,
} from '../../backend/src/utils/storyboard-prop-association.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const fixturePath = fileURLToPath(new URL('./fixtures/drama29-split-015.json', import.meta.url))
const fx = JSON.parse(readFileSync(fixturePath, 'utf8'))

const appearances: string[] = fx.characters.map((c: any) => c.appearancePermanent)
const transitionShots = fx.shots.filter((s: any) => s.isTransition)
const normalShots = fx.shots.filter((s: any) => !s.isTransition)

// ══════════════════════════════════════════════════════════════════════
// [fixture] 快照本身
// ══════════════════════════════════════════════════════════════════════
group('fixture (015 生产快照)')
check('78 镜 (主体 66 + 过渡 12)', fx.shots.length === 78 && transitionShots.length === 12 && normalShots.length === 66,
  { total: fx.shots.length, transition: transitionShots.length, normal: normalShots.length })
check('23 个道具 / 4 个角色', fx.props.length === 23 && fx.characters.length === 4,
  { props: fx.props.length, chars: fx.characters.length })

// ══════════════════════════════════════════════════════════════════════
// [AC1] 过渡镜 permanent: 无人物项 + 场景描述一字不少
// ══════════════════════════════════════════════════════════════════════
group('AC1 过渡镜 permanent 剔人物外貌项 (场景描写一字不少)')

for (const shot of transitionShots) {
  const label = `EP${shot.episode}#${shot.shot}`
  const out = stripTransitionPersonAppearanceTraits(shot.permanent, {
    isTransition: true,
    characterAppearances: appearances,
  })
  const kept = out.permanent.character_traits || []
  // ① 剩下的 trait 里不得再有【人物外貌项】
  const personLeft = kept.filter((t: any) => isPersonAppearanceTrait(t, { characterAppearances: appearances }))
  check(`${label} → 剩余 trait 无人物外貌项`, personLeft.length === 0, personLeft)
  // ② 场景/光线/色调/空间描述一字不少
  check(`${label} → scene_aesthetic 逐字不变`,
    JSON.stringify(out.permanent.scene_aesthetic) === JSON.stringify(shot.permanent.scene_aesthetic))
  check(`${label} → shot_type_ref/angle/movement 逐字不变`,
    out.permanent.shot_type_ref === shot.permanent.shot_type_ref
    && out.permanent.angle === shot.permanent.angle
    && out.permanent.movement === shot.permanent.movement)
  // ③ 被剔掉的必须全是人物项 (不能误伤场景项)
  const sceneRemoved = out.removed.filter((t: any) => !isPersonAppearanceTrait(t, { characterAppearances: appearances }))
  check(`${label} → 剔掉的全是人物项 (没误伤场景项)`, sceneRemoved.length === 0, sceneRemoved)
}

// ④ EP1/EP2 的 8 条过渡镜: trait 本来就是场景类 → 一条都不该被剔
const sceneOnlyTransitions = transitionShots.filter((s: any) => (s.permanent.character_traits || []).length > 0
  && s.permanent.character_traits.every((t: any) => t.category === 'body'))
check('EP1/EP2 的 8 条场景类过渡镜: trait 一条不剔 (场景描述一字不少)',
  sceneOnlyTransitions.length === 8
  && sceneOnlyTransitions.every((s: any) => {
    const out = stripTransitionPersonAppearanceTraits(s.permanent, { isTransition: true, characterAppearances: appearances })
    return out.removed.length === 0
      && JSON.stringify(out.permanent.character_traits) === JSON.stringify(s.permanent.character_traits)
  }),
  { count: sceneOnlyTransitions.length })

// ⑤ EP3 的 4 条过渡镜: 5 条人物外貌项全剔, 场景字段留着
const ep3Transitions = transitionShots.filter((s: any) => s.episode === 3)
check('EP3 的 4 条过渡镜: 人物外貌项全剔 (age/face/hair/body/outfit)',
  ep3Transitions.length === 4
  && ep3Transitions.every((s: any) => {
    const out = stripTransitionPersonAppearanceTraits(s.permanent, { isTransition: true, characterAppearances: appearances })
    return out.removed.length === 5 && (out.permanent.character_traits || []).length === 0
  }))
check('EP3 过渡镜: character_traits 字段保留 (空数组, 不是空对象/不删字段)',
  ep3Transitions.every((s: any) => {
    const out = stripTransitionPersonAppearanceTraits(s.permanent, { isTransition: true, characterAppearances: appearances })
    return Array.isArray(out.permanent.character_traits)
      && Array.isArray(s.permanent.character_traits)
      && 'character_traits' in out.permanent
  }))
check('EP3 过渡镜: scene_aesthetic 三条都在',
  ep3Transitions.every((s: any) => (s.permanent.scene_aesthetic || []).length === 3))

// ══════════════════════════════════════════════════════════════════════
// [AC2] 普通镜 (主体镜) permanent 逐字不变
// ══════════════════════════════════════════════════════════════════════
group('AC2 剔除只作用于过渡镜 (主体镜逐字不变)')
const normalChanged = normalShots.filter((s: any) => {
  const out = stripTransitionPersonAppearanceTraits(s.permanent, {
    isTransition: false,
    characterAppearances: appearances,
  })
  return JSON.stringify(out.permanent) !== JSON.stringify(s.permanent)
})
check('66 条主体镜: permanent 逐字不变 (isTransition=false 时原样返回)', normalChanged.length === 0,
  normalChanged.map((s: any) => `EP${s.episode}#${s.shot}`))
check('主体镜里确实有人物外貌项 (说明这条断言不是空跑)',
  normalShots.some((s: any) => (s.permanent.character_traits || []).some(
    (t: any) => isPersonAppearanceTrait(t, { characterAppearances: appearances }),
  )))

// ══════════════════════════════════════════════════════════════════════
// [AC4/AC5] 镜级道具关联: 确定性 + 关键道具覆盖 + 不跨集
// ══════════════════════════════════════════════════════════════════════
group('AC4/AC5 镜级道具关联 (纯函数 · 确定性 · 关键道具覆盖)')

const episodes = Object.keys(fx.episodeProps)
const assocByEpisode: Record<string, ReturnType<typeof associatePropsToShots>> = {}
for (const ep of episodes) {
  const props = fx.episodeProps[ep].map((id: number) => fx.props.find((p: any) => p.id === id))
  const shots = fx.shots
    .filter((s: any) => String(s.episode) === ep)
    .map((s: any) => ({ shotNumber: s.shot, text: buildShotVisualText(s) }))
  assocByEpisode[ep] = associatePropsToShots(props, shots)
}

// ① 确定性: 跑两次结果逐字相同
for (const ep of episodes) {
  const props = fx.episodeProps[ep].map((id: number) => fx.props.find((p: any) => p.id === id))
  const shots = fx.shots
    .filter((s: any) => String(s.episode) === ep)
    .map((s: any) => ({ shotNumber: s.shot, text: buildShotVisualText(s) }))
  const again = associatePropsToShots(props, shots)
  check(`EP${ep}: 同样输入两次跑出同样关联集合 (确定性)`,
    JSON.stringify(again) === JSON.stringify(assocByEpisode[ep]))
}

// ② 关键道具: 007工牌 / 话务屏 / 队列屏 / 转接键与升级键 各 ≥1 条
const KEY_PROPS = ['007工牌', '话务屏', '队列屏', '转接键与升级键']
for (const key of KEY_PROPS) {
  let hits: number[] = []
  for (const ep of episodes) {
    const prop = fx.props.find((p: any) => p.name === key)
    if (!prop || !fx.episodeProps[ep].includes(prop.id)) continue
    hits = hits.concat(assocByEpisode[ep]
      .filter((a: any) => a.propIds.includes(prop.id))
      .map((a: any) => a.shotNumber))
  }
  check(`关键道具「${key}」至少一条镜级关联`, hits.length >= 1, hits)
}

// ③ 不跨集: 本集关联到的 prop 必须都在本集 episodeProps 里
for (const ep of episodes) {
  const allowed = new Set(fx.episodeProps[ep])
  const bad = assocByEpisode[ep].filter((a: any) => a.propIds.some((id: number) => !allowed.has(id)))
  check(`EP${ep}: 关联不跨集 (只用本集道具)`, bad.length === 0, bad)
}

// ④ 精度回归: 历史上 3-gram 翻车的那几类必须不命中
check('「话务工位」不算话务屏 (前缀没紧跟头部名词)',
  matchPropInText('话务屏', '人物入场前的过渡空镜，只保留空置的话务工位、冷蓝屏幕光与暖黄台灯形成的空间层次。') === null)
check('纯数字「007」不命中工牌 (片段必须含 ≥2 汉字)',
  matchPropInText('工牌', '排班表按工号排列，007所在格显露姓名。') === null)
check('角色档案里的「工牌挂绳」不算命中 (不拿 image_prompt 判画面)',
  matchPropInText('工牌', '深灰蓝立领制服上衣，袖口挽起两折，佩戴黑色工牌挂绳') !== null
  && buildShotVisualText({ description: '客服右手搭在鼠标上', action: '' }).indexOf('工牌') === -1)
check('「旧工牌」不归新工牌 (限定词冲突)',
  matchPropInText('新工牌', '旧工牌独自躺在台面一角，牌面朝上，工号位置依然空着。') === null)
check('「新工牌」归新工牌', matchPropInText('新工牌', '新工牌与方形印章并排位于台面，新卡材质较新。') !== null)
check('「排班小屏」算排班屏 (前缀 + 紧跟头部名词)',
  matchPropInText('排班屏', '特写台面上的排班小屏，客服左手将屏幕翻正。') !== null)
check('复合名拆开 (转接键与升级键 → 转接键)',
  canonicalPropNames('转接键与升级键').includes('转接键')
  && canonicalPropNames('转接键与升级键').includes('升级键'))
check('编号归一 (007工牌 → 工牌 / 新工牌0108 → 新工牌)',
  canonicalPropNames('007工牌').includes('工牌')
  && canonicalPropNames('新工牌0108').includes('新工牌'))

// ⑤ EP3 的同名不同物裁决: 25 镜是新工牌, 24 镜是旧工牌 (007)
const ep3 = assocByEpisode['3']
const shot25 = ep3.find((a: any) => a.shotNumber === 25)
const shot24 = ep3.find((a: any) => a.shotNumber === 24)
const propIdOf = (name: string) => fx.props.find((p: any) => p.name === name)?.id
check('EP3#25 (新工牌): 挂「新工牌0108」, 不挂「007工牌」',
  !!shot25 && shot25.propIds.includes(propIdOf('新工牌0108')) && !shot25.propIds.includes(propIdOf('007工牌')),
  shot25?.matches)
check('EP3#24 (旧工牌): 挂「007工牌」',
  !!shot24 && shot24.propIds.includes(propIdOf('007工牌')),
  shot24?.matches)

console.log(`\n断言组 (msg-20261205-016 过渡镜 permanent + 镜级道具关联): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
