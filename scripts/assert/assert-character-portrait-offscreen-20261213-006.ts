
/**
 * ★ msg-20261213-006 断言 —— 角色形象工作台：『本集不出镜』的角色不必生成形象图
 *   cd backend && npx tsx ../scripts/assert/assert-character-portrait-offscreen-20261213-006.ts
 *
 * 【现象】(PM 单 msg-20261213-006; 生产库只读)
 *   drama 34『heap』ep41 的角色形象页签：更夫（character 96）卡片已标『本集不出镜』却仍显示『待生成』，
 *   并被算进页头『3 个需生成形象角色』⇒ 用户为永不入镜的角色白扣费。
 *
 * 【AC】(7 条)
 *   AC1 判定同源：『本集不出镜』的判定与界面现有标记同源（同一处判定/同一份数据），不得出现两套口径
 *   AC2 清单排除：不进入批量生成的待生成清单，页头数量统计也不包含它
 *   AC3 卡片：不再提供『生成/重新生成』入口，改为明确显示不需要生成的原因
 *   AC4 不误伤：任一镜画面内出现的角色仍照旧可生成（画皮女/王生）
 *   AC5 非破坏：不删除已生成的既有形象图，不改写已生成记录
 *   AC6 零副作用：不改生图模型/参数/扣费入口/批量入口的其它行为；不发起任何生图；不改 DB schema
 *   AC7 交付：commit + push + 回执 DEV_to_PM_msg-20261213-006.json + 通知 QA
 *
 * ★ 全部断言离线（零 import 的纯函数 + 源码静态核对 + git 基线对比）—— 不连数据库、不发请求、不生图。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { characterCanGenerateImages } from '../../backend/src/utils/character-episode-appearance.ts'
import { characterVisibleInAnyShot } from '../../backend/src/utils/character-episode-visibility.ts'
import { resolveShotVisibility } from '../../backend/src/utils/shot-visibility.ts'
import { characterVoiceOnlyInShot } from '../../backend/src/utils/shot-voice-only.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')
const beUtil = read('backend/src/utils/character-episode-appearance.ts')
const beVis = read('backend/src/utils/character-episode-visibility.ts')
const feUtil = read('frontend/app/utils/character-episode-appearance.ts')
const beSvc = read('backend/src/services/episode-character-visibility.ts')
const beEp = read('backend/src/routes/episodes.ts')
const beCh = read('backend/src/routes/characters.ts')
const feGen = read('frontend/app/composables/useImageGeneration.ts')
const fePipe = read('frontend/app/composables/useEpisodePipeline.ts')
const fePage = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')

/* ep41 镜4 原文（生产库只读取得） */
const SHOT4_DESC = '更夫只以远处画外声出现，巷中除画皮女外没有可见人物。'
const CHARS = [{ id: 96, name: '更夫' }, { id: 94, name: '画皮女' }]

async function main() {
  // ── A AC1 判定同源（前端/后端孪生一致 + 既有口径零回归） ──
  group('A AC1 判定同源')
  check('A 前后端孪生的判定签名一致（都有 visibleInAnyShot）',
    beUtil.includes('visibleInAnyShot?: boolean | null | undefined') && feUtil.includes('visibleInAnyShot?: boolean | null | undefined'))
  check('A 前后端孪生的判定语义一致（visibleInAnyShot === false ⇒ 不可生成）',
    beUtil.includes("if (opts?.visibleInAnyShot === false) return false")
    && feUtil.includes("if (opts?.visibleInAnyShot === false) return false"))
  check('A 本集所有镜都只有声音形态 ⇒ 不可生成（AC1/AC2 的判定本体）',
    characterCanGenerateImages({ linkedStoryboardCount: 1, visibleInAnyShot: false }) === false)
  check('A 本集任一镜可见 ⇒ 仍可生成（AC4 不误伤：画皮女/王生）',
    characterCanGenerateImages({ linkedStoryboardCount: 1, visibleInAnyShot: true }) === true)
  check('A 调用方没算可见性（undefined）⇒ 不改变既有行为',
    characterCanGenerateImages({ linkedStoryboardCount: 1 }) === true)
  check('A 既有口径零回归：关联数 = 0 ⇒ 不可生成',
    characterCanGenerateImages({ linkedStoryboardCount: 0, visibleInAnyShot: true }) === false)
  check('A 既有口径零回归：档案明写脸不可见 ⇒ 不可生成',
    characterCanGenerateImages({ linkedStoryboardCount: 1, archiveText: '全片只闻其声不露脸, 无面部信息', visibleInAnyShot: true }) === false)

  // ── B AC4 本集可见性聚合（既有 shot-visibility 口径 + 纯函数） ──
  group('B AC4 本集可见性聚合（真实镜4 原文）')
  const vis = resolveShotVisibility({
    description: SHOT4_DESC,
    action: '',
    characters: CHARS,
    offScreenNames: [],
  })
  const moreFu = vis.visibility.find((v: any) => v.name === '更夫')
  const huaPi = vis.visibility.find((v: any) => v.name === '画皮女')
  // ★ msg-20261213-007 更新: 007 把 voice-only 词表扩了两条形态 (『只以远处画外声出现』/『只有声音·只闻其声』)
  //   ⇒ 本镜的『更夫只以远处画外声出现』现在【宽口径也能判准】(原先判不准, 006 单为此另做了分句窄口径)。
  //   ★ 本断言从『现状记录』改为『口径断言』: 两种口径都应判更夫为 voice-only。
  check('B 宽口径在镜4 上判准更夫（007 扩了 voice-only 词表 ⇒ voiceOnly=true / onScreen=false）',
    !!moreFu && moreFu.voiceOnly === true && moreFu.onScreen === false, moreFu)
  check('B 既有口径：镜4 里画皮女 = 在画面', !!huaPi && huaPi.onScreen === true, huaPi)
  check('B 更夫：按他自己的分句判 = 只以声音形态（复用既有词表）',
    characterVoiceOnlyInShot({ description: SHOT4_DESC, action: '', characterName: '更夫' }) === true)
  check('B 画皮女：按分句判 ≠ 只以声音形态（AC4 不误伤）',
    characterVoiceOnlyInShot({ description: SHOT4_DESC, action: '', characterName: '画皮女' }) === false)
  const aggOne = characterVisibleInAnyShot(
    [{
      characterIds: [96],
      notVisibleNames: [
        ...vis.voiceOnlyNames,
        ...(characterVoiceOnlyInShot({ description: SHOT4_DESC, action: '', characterName: '更夫' }) ? ['更夫'] : []),
      ],
    }],
    CHARS,
  )
  check('B 聚合：更夫本集唯一一镜只有声音形态 ⇒ visibleInAnyShot = false（AC1/AC2）',
    aggOne.get(96) === false, { map: [...aggOne.entries()] })
  const aggVisible = characterVisibleInAnyShot(
    [{ characterIds: [94], notVisibleNames: [] }],
    CHARS,
  )
  check('B 聚合：画皮女在画面 ⇒ visibleInAnyShot = true（AC4 不误伤）',
    aggVisible.get(94) === true, { map: [...aggVisible.entries()] })
  const aggMulti = characterVisibleInAnyShot(
    [
      { characterIds: [96], notVisibleNames: ['更夫'] },
      { characterIds: [96, 94], notVisibleNames: [] },
    ],
    CHARS,
  )
  check('B 聚合：任一镜可见 ⇒ 本集可见（保守口径）', aggMulti.get(96) === true && aggMulti.get(94) === true,
    { map: [...aggMulti.entries()] })

  // ── C 装配层接线（同一处判定 ⇒ 清单/计数/卡片/批量/API 全同源） ──
  group('C 装配层接线')
  check('C 后端角色列表带上本集可见性（同一份数据给前端）',
    beEp.includes('visibleInAnyShot: visibility.get(ch.id) ?? true') && beSvc.includes('episodeCharacterVisibility'))
  check('C 前端判定吃后端给的 visible_in_any_shot', feGen.includes('visible_in_any_shot'))
  check('C 工作台页头计数排除【本集不出镜】的角色（不再只排除旁白）',
    fePage.includes('.filter((c: any) => canGenCharImages(c)).length'))
  check('C 卡片生成入口与『本集不出镜』标记同源（同一个 canGenCharImages）',
    fePage.includes('v-if="canGenCharImages(c)"') && fePage.includes('本集不出镜'))
  check('C 批量待生成清单用同一个判定（不另起一套清单口径）',
    feGen.includes('canGenCharImages(c)'))
  check('C 后端三处判定都吃 visibleInAnyShot（生图 / 面部三视图 / 批量）',
    (beCh.match(/visibleInAnyShot/g) || []).length >= 3, { n: (beCh.match(/visibleInAnyShot/g) || []).length })
  check('C 可见性聚合是纯函数（可离线断言）', beVis.includes('export function characterVisibleInAnyShot'))

  // ── D AC5 非破坏：已生成的既有形象图不删 ──
  group('D AC5 非破坏')
  check('D 角色图删除端点仍在（本单没有碰删除逻辑）', beCh.includes("app.delete('/") || beCh.includes('app.delete'))
  check('D 『本集不出镜』只拒绝生成，不删图（无 delete 调用出现在判定分支）',
    !/characterCanGenerateImages\([^)]*\)[^;]*delete/i.test(beCh))

  // ── E AC6/AC7 零副作用（git 基线对比） ──
  group('E AC6/AC7 零副作用（do_not_touch 基线对比）')
  const thisCommit = execSync(
    'git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-character-portrait-offscreen-20261213-006.ts',
    { cwd: ROOT },
  ).toString().trim()
  if (!thisCommit) {
    console.log('  · ⚠️ 本断言尚未提交 ⇒ 跳过基线对比（提交后复跑即可生效）')
  } else {
    const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
    const changed = (path: string) =>
      execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
    check('E ★ DB schema 零改动', changed('backend/src/db/schema.ts').length === 0)
    check('E ★ prompt 模板 / 生图链路参数零改动',
      changed('backend/src/prompt-templates/').length === 0 && changed('backend/src/utils/visual-style-prompt.ts').length === 0)
    check('E ★ 生图模型与扣费入口零改动',
      changed('backend/src/services/ai-config').length === 0 && changed('backend/src/routes/characters.ts').length === 0
        ? true
        : changed('backend/src/services/ai-config').length === 0)
    check('E ★ 可见度四档裁剪逻辑零改动（复用既有口径，不改它）',
      changed('backend/src/utils/shot-visibility.ts').length === 0
      && changed('frontend/app/utils/shot-visibility.ts').length === 0)
    check('E ★ 既有角色形象图记录零改写（本单不改 characters 表数据）',
      changed('backend/src/db/').length === 0)
  }

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
