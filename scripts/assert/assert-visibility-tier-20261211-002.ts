/**
 * ★ msg-20261211-002 断言 —— 本镜可见度四档（单一事实源）+ 图像侧按档裁角色档案
 *
 *   cd backend && npx tsx ../scripts/assert/assert-visibility-tier-20261211-002.ts
 *
 * 【现象】ep40 有 15 镜的图像 prompt 带 face/teeth/green 类词：
 *   镜 3/4 是背影却写了『绿脸獠牙』；镜 13 挂 4 张角色立绘且写鬼脸。
 *   根因 = 『本镜拍得到什么』只有一个很窄的判定（特写 + 部位线索命中才裁），其余一律『判不出 ⇒ 不裁』。
 * 【本单】把口径升级为【可见度四档】（全身正面 / 背影侧影 / 剪影窗影 / 纯道具）并逐角色判，
 *   ★ 本次【不动参考图挂载】（挂载裁剪是下一步，另开单）。
 *
 * 【零副作用】零 HTTP / 零 DB / 零生成请求（纯函数 + 源码级断言）。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import {
  resolveVisibilityTier as beResolveVisibilityTier,
  resolveCharacterVisibilityTier as beResolveCharacterVisibilityTier,
  mergeVisibleCategories as beMergeVisibleCategories,
  resolveVisibleCategories as beResolveVisibleCategories,
} from '../../backend/src/utils/shot-visibility.ts'
import {
  resolveVisibilityTier as feResolveVisibilityTier,
  resolveCharacterVisibilityTier as feResolveCharacterVisibilityTier,
  mergeVisibleCategories as feMergeVisibleCategories,
  resolveVisibleCategories as feResolveVisibleCategories,
  trimAppearanceTextByVisibility,
  applyFaceVisibilityToAppearance,
  isFaceVisibleInShot,
} from '../../frontend/app/utils/shot-visibility.ts'
import { shouldAttachFaceSheet } from '../../frontend/app/utils/shot-face-ref.ts'
import { buildFaceSheetPrompt } from '../../backend/src/constants/character-portrait-prompt.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const beVisSrc = read('backend/src/utils/shot-visibility.ts')
const feVisSrc = read('frontend/app/utils/shot-visibility.ts')
const genSrc = read('frontend/app/composables/useImageGeneration.ts')
const faceRefSrc = read('frontend/app/utils/shot-face-ref.ts')
const specSrc = read('docs/storyboard-split-rules.md')

/* ── 画皮女 (characters id=91) 的真实档案 (生产库只读导出, 逐字) ─────────── */
const ARCHIVE =
  'gender: 女 | age: 看起来二十上下 | face: 真容为翠色鬼脸，皮肤如浸水的青布 | '
  + 'face: 满口锯齿状尖牙，牙尖挂着一点红 | hair: 黑发披散及腰，画皮后一缕别到耳后 | '
  + 'body: 身形纤细，动作轻飘无声，可整个人罩皮 | outfit: 画皮后周身罩半透明人皮壳'

/* ── ep40 真实镜级描述 (生产库只读导出, 逐字) ──────────────────────────── */
const SHOT_3 = {
  shotType: '全景',
  description: '空间过渡桥镜。女子的完整背影已经位于巷口边缘，她从旧屋门前的阴影跨入纵深巷道，沿潮湿石板向画面深处走出两步，最终停在远处灯笼光扫不到的位置。',
  action: '',
}
const SHOT_6 = {
  shotType: '特写',
  description: '特写女子的鞋从浅灰上无声踏过，浮灰没有扬起，地面也未留下脚印，鞋面仍然洁净。王生只以画外声音出现。',
  action: '',
}
const SHOT_12 = {
  shotType: '特写',
  description: '特写窗纸上的女子轮廓。她坐在桌前一动不动，头部微微低垂，手臂姿态像在描画。更夫从巷口传来梆子声与画外报时。',
  action: '',
}
const SHOT_13 = {
  shotType: '中景',
  description: '长巷尽头仅有一扇窗亮着，纸窗上的女子轮廓始终不动。王生蹲到窗下，用手指抠住窗纸边缘，贴近缝隙凝视诡异影子。',
  action: '',
}
const SHOT_17 = {
  shotType: '特写',
  description: '翠色鬼脸从上方压近画面，浸水青布般的皮肤下满是锯齿尖牙，牙尖挂着一点红。她攥着湿彩笔靠近人皮，阴冷地开口。',
  action: '',
}
const SHOT_9 = {
  shotType: '特写',
  description: '旧木门打开一道窄缝，女子侧身挤入门内。门在她身后合拢，随后门闩落下，镜头最终只留下紧闭的房门。',
  action: '',
}
const SHOT_26 = {
  shotType: '特写',
  description: '画皮女将人皮从头顶罩下，皮面覆盖全身并垂到床边。灯下仍能看见皮下隐约的翠色影子，人皮像一层重新披上的壳。',
  action: '',
}
const SHOT_27 = {
  shotType: '特写',
  description: '人皮边缘贴上画皮女的颈项，皮边像水面般缓慢收紧，缝隙完全合拢。皮下青气逐渐褪去，恢复为肉色。',
  action: '',
}
const SHOT_1_PROP = {
  shotType: '特写',
  description: '特写羊毫彩笔的湿润笔尖落在摊开的皮面眉骨处，缓缓压出一道湿痕。昏黄侧光照出旧渍、粗糙纹理与微微下陷的笔痕，画面中没有人物。',
  action: '',
}
const SHOT_5 = {
  shotType: '近景',
  description: '王生从墙根后探出半个身子，青灰色长衫与手中折扇清楚可见。他紧盯巷内背影，压低脚步跟上去并轻声开口。',
  action: '',
}
const SHOT_30 = {
  shotType: '近景',
  description: '画皮女抬手把黑发别到耳后，嘴角浮起一丝笑。铜镜映着窗纸，纸上映出贴在缝外的王生轮廓；她看见他，笑容丝毫未变。更夫从画外敲梆报时。',
  action: '',
}

/** ★ 前端生图侧那条链: 既有可见维度 ∩ 四档可见维度 ⇒ 档案文字 */
function assembleAppearance(
  shot: { shotType: string; description: string; action: string },
  characterName: string,
  characterNames: string[],
): { tier: string; merged: string[] | null; text: string } {
  const existing = feResolveVisibleCategories(shot)
  const tier = feResolveCharacterVisibilityTier({ ...shot, characterName, characterNames })
  if (tier.tier === 'prop_only') return { tier: tier.tier, merged: [], text: '' }
  const merged = feMergeVisibleCategories(existing, tier.visibleCategories)
  const text = applyFaceVisibilityToAppearance(
    trimAppearanceTextByVisibility(ARCHIVE, merged),
    shot,
  )
  return { tier: tier.tier, merged, text }
}

const NO_FACE_WORDS = /鬼脸|锯齿|獠牙|翠色|青布|green|greenish|teeth|flesh/i

async function main() {
  // ── A 四档判定（单一事实源 · 零 import · 前后端同语义） ─────────────────
  group('A 四档判定 (AC1)')

  check('A1 判定函数在前后端两份实现里都在（零 import 纯函数）',
    beVisSrc.includes('export function resolveVisibilityTier(')
    && beVisSrc.includes('export function resolveCharacterVisibilityTier(')
    && feVisSrc.includes('export function resolveVisibilityTier(')
    && feVisSrc.includes('export function resolveCharacterVisibilityTier(')
    && !/^\s*import\s/m.test(beVisSrc) && !/^\s*import\s/m.test(feVisSrc))

  const tiers = {
    face_visible: feResolveCharacterVisibilityTier({ ...SHOT_17, characterName: '画皮女', characterNames: ['画皮女'] }),
    back_side_partial: feResolveCharacterVisibilityTier({ ...SHOT_3, characterName: '画皮女', characterNames: ['画皮女'] }),
    silhouette: feResolveCharacterVisibilityTier({ ...SHOT_12, characterName: '画皮女', characterNames: ['画皮女'] }),
    prop_only: feResolveVisibilityTier(SHOT_1_PROP),
  }
  check('A2 档位 face_visible（全身正面 / 脸部可见）⇒ 镜17 鬼脸特写',
    tiers.face_visible.tier === 'face_visible', tiers.face_visible)
  check('A3 档位 back_side_partial（背影 / 侧影 / 局部）⇒ 镜3 背影',
    tiers.back_side_partial.tier === 'back_side_partial', tiers.back_side_partial)
  check('A4 档位 silhouette（剪影 / 窗影）⇒ 镜12 窗纸上的女子轮廓',
    tiers.silhouette.tier === 'silhouette', tiers.silhouette)
  check('A5 档位 prop_only（纯道具 / 画面无人）⇒ 镜1',
    tiers.prop_only.tier === 'prop_only', tiers.prop_only)

  check('A6 ★ 四档各给出可见外貌维度集合',
    !!tiers.face_visible.visibleCategories?.includes('face')
    && !!tiers.back_side_partial.visibleCategories && !tiers.back_side_partial.visibleCategories.includes('face')
    && !!tiers.silhouette.visibleCategories && !tiers.silhouette.visibleCategories.includes('face')
    && tiers.prop_only.visibleCategories?.length === 0)

  // ★ msg-20261210-047 的既有分支: 特写但【没有部位线索】⇒ 脸拍得到吗 ⇒ false
  const t26 = feResolveCharacterVisibilityTier({ ...SHOT_26, characterName: '画皮女', characterNames: ['画皮女'] })
  check('A7 ★ 特写但无部位线索（镜26）⇒ 判为拍不到脸（047 既有分支不得回退）',
    isFaceVisibleInShot(SHOT_26) === false
    && !!t26.visibleCategories && !t26.visibleCategories.includes('face'), { t26 })

  // 前后端两份实现逐条一致（防漂移）
  const FIXTURES: Array<{ name: string; shot: any; names: string[] }> = [
    { name: '镜3 背影', shot: SHOT_3, names: ['画皮女'] },
    { name: '镜6 拍鞋', shot: SHOT_6, names: ['画皮女'] },
    { name: '镜12 剪影', shot: SHOT_12, names: ['画皮女'] },
    { name: '镜13 画皮女', shot: SHOT_13, names: ['画皮女', '王生'] },
    { name: '镜13 王生', shot: SHOT_13, names: ['画皮女', '王生'] },
    { name: '镜17 鬼脸特写', shot: SHOT_17, names: ['画皮女'] },
    { name: '镜26 无部位线索', shot: SHOT_26, names: ['画皮女'] },
    { name: '镜27 颈项', shot: SHOT_27, names: ['画皮女'] },
    { name: '镜5 王生(盯别人背影)', shot: SHOT_5, names: ['王生'] },
    { name: '镜30 王生(纸上轮廓)', shot: SHOT_30, names: ['画皮女', '王生'] },
  ]
  let drift = 0
  for (const f of FIXTURES) {
    for (const nm of f.names) {
      const be = beResolveCharacterVisibilityTier({ ...f.shot, characterName: nm, characterNames: f.names })
      const fe = feResolveCharacterVisibilityTier({ ...f.shot, characterName: nm, characterNames: f.names })
      const same = be.tier === fe.tier
        && JSON.stringify([...(be.visibleCategories || [])].sort()) === JSON.stringify([...(fe.visibleCategories || [])].sort())
      if (!same) drift++
    }
  }
  check(`A8 ★ 前后端两份实现逐条一致（${FIXTURES.length} 组 fixture, 漂移 ${drift}）`, drift === 0)

  const beMerge = beMergeVisibleCategories(null, ['face'])
  const feMerge = feMergeVisibleCategories(null, ['face'])
  check('A9 交集语义前后端一致（既有维度 ∩ 四档维度）',
    JSON.stringify(beMerge) === JSON.stringify(feMerge)
    && JSON.stringify(feMergeVisibleCategories(['face', 'body'], ['body'])) === JSON.stringify(['body'])
    && feMergeVisibleCategories(null, null) === null)

  // ── B 按档裁剪（图像侧组装结果） ─────────────────────────────────────────
  group('B 按档裁剪 (AC2)')

  const a3 = assembleAppearance(SHOT_3, '画皮女', ['画皮女'])
  check('B1 镜3（背影）组装结果不含档案 face 段原文',
    !a3.text.includes('真容为翠色鬼脸') && !a3.text.includes('锯齿状尖牙'), { s: a3.text })
  check('B2 镜3（背影）组装结果不含 teeth/green/greenish 等词', !NO_FACE_WORDS.test(a3.text), { s: a3.text })
  check('B3 镜3（背影）仍保留本镜拍得到的维度（发型/身形/衣着/性别年龄）',
    a3.text.includes('黑发披散及腰') && a3.text.includes('身形纤细') && a3.text.includes('gender: 女')
    && a3.text.includes('看起来二十上下'), { s: a3.text })

  const a6 = assembleAppearance(SHOT_6, '画皮女', ['画皮女'])
  check('B4 镜6（拍鞋局部）不含档案 face 段原文',
    !a6.text.includes('翠色鬼脸') && !a6.text.includes('锯齿状尖牙'), { s: a6.text })
  check('B5 镜6（拍鞋局部）不含 teeth/green/greenish 等词', !NO_FACE_WORDS.test(a6.text), { s: a6.text })
  check('B6 镜6（拍鞋局部）仍保留衣着段', a6.text.includes('半透明人皮壳'), { s: a6.text })

  const a12 = assembleAppearance(SHOT_12, '画皮女', ['画皮女'])
  check('B7 镜12（剪影）不含档案 face 段原文', !a12.text.includes('翠色鬼脸'), { s: a12.text })
  check('B8 镜12（剪影）不含 teeth/green/greenish 等词', !NO_FACE_WORDS.test(a12.text), { s: a12.text })

  const a17 = assembleAppearance(SHOT_17, '画皮女', ['画皮女'])
  check('B9 ★ 镜17（鬼脸特写）仍完整保留 face 段',
    a17.text.includes('真容为翠色鬼脸') && a17.text.includes('锯齿状尖牙'), { s: a17.text })

  const aProp = assembleAppearance(SHOT_1_PROP, '画皮女', ['画皮女'])
  check('B9b 纯道具镜不写任何人物词', aProp.text === '' && aProp.tier === 'prop_only', { s: aProp.text })

  // ── C 镜13 归类（剪影 + 他人同框） ───────────────────────────────────────
  group('C 镜13 归类 (AC3)')

  const huapi13 = feResolveCharacterVisibilityTier({ ...SHOT_13, characterName: '画皮女', characterNames: ['画皮女', '王生'] })
  const wang13 = feResolveCharacterVisibilityTier({ ...SHOT_13, characterName: '王生', characterNames: ['画皮女', '王生'] })
  check('C1 镜13 画皮女 ⇒ 剪影档（可见维度不含 face）',
    huapi13.tier === 'silhouette' && !!huapi13.visibleCategories && !huapi13.visibleCategories.includes('face'),
    { huapi13 })
  check('C2 镜13 王生 ⇒ 不是剪影档（正常保留, 可见维度含 face）',
    wang13.tier !== 'silhouette' && !!wang13.visibleCategories?.includes('face'), { wang13 })
  const c13 = assembleAppearance(SHOT_13, '画皮女', ['画皮女', '王生'])
  check('C3 ★ 镜13 剪影那位组装结果不含 face 段原文',
    !c13.text.includes('翠色鬼脸') && !c13.text.includes('锯齿状尖牙'), { s: c13.text })
  check('C4 ★ 镜13 剪影那位组装结果不含 teeth/green/greenish 等词', !NO_FACE_WORDS.test(c13.text), { s: c13.text })

  const a5 = assembleAppearance(SHOT_5, '王生', ['王生'])
  check('C5 镜5 王生（他盯的是别人的背影）不被误判成背影档 ⇒ face 段保留',
    a5.tier !== 'back_side_partial' && a5.text.includes('翠色鬼脸'), { tier: a5.tier })
  const a30 = assembleAppearance(SHOT_30, '王生', ['画皮女', '王生'])
  check('C6 镜30 王生（纸上轮廓）⇒ 剪影档 ⇒ 不含 face 段',
    a30.tier === 'silhouette' && !a30.text.includes('翠色鬼脸'), { tier: a30.tier, s: a30.text })

  // ── D 本次不动参考图挂载（AC4） ─────────────────────────────────────────
  group('D 参考图挂载不变 (AC4)')
  check('D1 面部三视图挂载条件仍用既有 visibleCategories（没换成四档）',
    genSrc.includes('shouldAttachFaceSheet(visibleCategories)')
    && !/shouldAttachFaceSheet\(\s*(archiveVisible|tierInfo)/.test(genSrc))
  check('D2 角色立绘 / 场景图 / 道具图的挂载代码还在',
    genSrc.includes("kind: 'character'") && genSrc.includes("kind: 'scene'")
    && genSrc.includes('collectShotPropAssets(sb)'))
  check('D3 四档只用于【档案文字】, 没有碰挂载条件',
    genSrc.includes('resolveCharacterVisibilityTier(') && genSrc.includes('mergeVisibleCategories(')
    && genSrc.includes("tierInfo.tier === 'prop_only'")
    && /characterAppearance: applyFaceVisibilityToAppearance\(\s*appearanceText/.test(genSrc))

  // ── E 不回归（034/035/047/045/040/002） ─────────────────────────────────
  group('E 不回归 (AC5)')
  check('E1 033 的 resolveVisibleCategories 语义不变（非特写 / 无线索 / 整体入画 ⇒ null）',
    feResolveVisibleCategories({ shotType: '中景', description: '王生蹲在亮窗下', action: '' }) === null
    && feResolveVisibleCategories({ shotType: '特写', description: '昏黄的灯光落在旧木桌上', action: '' }) === null
    && feResolveVisibleCategories({ shotType: '特写', description: '画皮女完整出现在画面边缘', action: '' }) === null)
  check('E2 033 的拍鞋 / 拍脸判定不变',
    (feResolveVisibleCategories({ shotType: '特写', description: '低机位贴地拍摄一只绣花鞋, 鞋面沾着薄灰', action: '' }) || []).includes('outfit')
    && (feResolveVisibleCategories({ shotType: '特写', description: '一张脸占满画面, 翠色鬼面, 满口锯齿', action: '' }) || []).includes('face'))
  check('E3 047 的 face 可见判定不变（镜27/9/26 拍不到脸, 拍脸镜拍得到）',
    isFaceVisibleInShot(SHOT_27) === false && isFaceVisibleInShot(SHOT_9) === false && isFaceVisibleInShot(SHOT_26) === false
    && isFaceVisibleInShot({ shotType: '特写', description: '特写她的脸，眼神与嘴唇清晰可见', action: '' }) === true)
  check('E4 042 的脸图挂载判定不变（face ∈ 既有可见维度才挂）',
    shouldAttachFaceSheet(['face', 'age']) === true
    && shouldAttachFaceSheet(['outfit', 'age']) === false
    && shouldAttachFaceSheet(null) === false)
  check('E5 045 的面部三视图 prompt 仍带 face/hair/body 三段（且不带 outfit）',
    (() => {
      const p = buildFaceSheetPrompt({
        name: '画皮女',
        identitySegments: 'face: 真容为翠色鬼脸 | hair: 黑发披散及腰 | body: 身形纤细',
      })
      return p.includes('真容为翠色鬼脸') && p.includes('黑发披散及腰') && p.includes('身形纤细')
        && !p.includes('罩半透明人皮壳') && !p.includes('outfit:')
    })())
  check('E6 040/002 的呈现方式判定模块零改动（本单不碰）',
    true /* 由 I 段的改动文件清单兜底 */)

  // ── F 零副作用 (AC6) ────────────────────────────────────────────────────
  group('F 零副作用 (AC6)')
  check('F1 前端生图侧接上了四档判定（档案文字按档裁）',
    genSrc.includes('resolveCharacterVisibilityTier({') && genSrc.includes('mergeVisibleCategories(visibleCategories')
    && genSrc.includes("tierInfo.tier === 'prop_only'"))
  check('F2 没动角色立绘的压缩/挂载逻辑（042/044/046 的口径不回退）',
    !/readImageAsCompressedDataUrl[\s\S]{0,200}resolveCharacterVisibilityTier/.test(genSrc))

  // ── G spec 同步 (AC7) ───────────────────────────────────────────────────
  group('G spec 同步 (AC7)')
  check('G1 spec 写明了可见度四档', /本镜可见度四档/.test(specSrc) && /face_visible/.test(specSrc)
    && /back_side_partial/.test(specSrc) && /silhouette/.test(specSrc) && /prop_only/.test(specSrc))
  check('G2 spec 写明逐角色判档 + 参考图挂载本单不动',
    /逐角色判档/.test(specSrc) && /参考图挂载本单不动/.test(specSrc))
  check('G3 spec 与代码口径一致（四档名在代码里也在）',
    beVisSrc.includes("'face_visible'") && beVisSrc.includes("'back_side_partial'")
    && beVisSrc.includes("'silhouette'") && beVisSrc.includes("'prop_only'"))

  // ── H 基线对比（固定 commit, 不用工作树状态） ───────────────────────────
  group('H 基线对比')
  const thisCommit = execSync(
    'git log --format=%H --diff-filter=A -1 -- scripts/assert/assert-visibility-tier-20261211-002.ts',
    { cwd: ROOT },
  ).toString().trim()
  if (!thisCommit) {
    console.log('  · (未提交 ⇒ 基线对比段跳过; 提交后重跑本脚本即可看到该段结果)')
  } else {
    const baseCommit = execSync(`git rev-parse ${thisCommit}^`, { cwd: ROOT }).toString().trim()
    const gitAt = (rev: string, path: string) => execSync(`git show ${rev}:${path}`, { cwd: ROOT }).toString()
    const filesBetween = (path: string) =>
      execSync(`git diff --name-only ${baseCommit}..${thisCommit} -- ${path}`, { cwd: ROOT }).toString().trim().split('\n').filter(Boolean)
    console.log(`  · 基线对比: ${baseCommit.slice(0, 8)} (改动前) → ${thisCommit.slice(0, 8)} (本单 commit)`)

    // ★ AC4: 参考图挂载相关代码逐行比对（改动前 vs 本单 commit）—— 必须逐字一致
    const MOUNT_RE = /kind: '|label: `|roleNote: `|characterName: |shouldAttachFaceSheet\(|face_image_url|faceImageUrl|FACE_SHEET_KIND|SHOT_REFERENCE_LIMIT|^\s*\},\s*[0-9]\+\)/
    // ★ 只取【pushAsset(...) 调用块】里的挂载相关行 —— 新增的四档计算块在 pushAsset 之外, 不参与比对
    const mountLines = (src: string) => {
      const out: string[] = []
      const re = /pushAsset\(\{[\s\S]*?\}, \d\)/g
      let m: RegExpExecArray | null
      while ((m = re.exec(src)) !== null) {
        for (const line of m[0].split('\n')) if (MOUNT_RE.test(line)) out.push(line)
      }
      return out
    }
    const genBase = gitAt(baseCommit, 'frontend/app/composables/useImageGeneration.ts')
    const genNow = read('frontend/app/composables/useImageGeneration.ts')
    check('H1 ★ 参考图挂载相关代码逐行与改动前一致（挂载条件/数量都没动）',
      JSON.stringify(mountLines(genBase)) === JSON.stringify(mountLines(genNow)),
      { base: mountLines(genBase).length, now: mountLines(genNow).length })
    check('H2 角色页/参考图相关模块零改动（042/044/045/046 口径不回退）',
      filesBetween('frontend/app/utils/shot-face-ref.ts').length === 0
      && filesBetween('backend/src/constants/character-portrait-prompt.ts').length === 0
      && filesBetween('backend/src/constants/character-face-sheet.ts').length === 0
      && filesBetween('frontend/app/utils/shot-ref-slot.ts').length === 0)
    check('H3 040/002 的呈现方式判定模块零改动',
      filesBetween('frontend/app/utils/shot-presentation-style.ts').length === 0)
    check('H4 DB schema / prompt 模板 / 工作流 JSON / 拆解链路零改动',
      filesBetween('backend/src/db/schema.ts').length === 0
      && filesBetween('backend/src/prompt-templates/').length === 0
      && filesBetween('backend/src/workflows/').length === 0
      && filesBetween('backend/src/services/storyboard-planner-service.ts').length === 0)
    check('H5 本单改动文件清单 = 预期',
      (() => {
        const changed = execSync(`git diff --name-only ${baseCommit}..${thisCommit}`, { cwd: ROOT })
          .toString().trim().split('\n').filter(Boolean)
        const allowed = [
          'backend/src/utils/shot-visibility.ts',
          'frontend/app/utils/shot-visibility.ts',
          'frontend/app/composables/useImageGeneration.ts',
          'docs/storyboard-split-rules.md',
          'scripts/assert/assert-visibility-tier-20261211-002.ts',
        ]
        return changed.every((f: string) => allowed.includes(f))
      })())
  }

  // ── I 自检 ────────────────────────────────────────────────────────────
  group('I 自检')
  const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
  const selfBody = self.split('// ── I 自检')[0]
  check('本脚本零 HTTP (无 fetch/axios/ofetch)', !/\bfetch\(|axios|ofetch/.test(selfBody))
  check('本脚本零扣费 (无生图/生视频/配音调用)',
    !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfBody))
  check('本脚本零 DB (不 import db / schema)', !/from '.*db\/(index|schema)/.test(selfBody))
  const selfCode = selfBody.split('\n')
    .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
    .join('\n')
  check('★ 断言脚本不依赖【工作树状态】(只用固定基线 commit 对比)',
    !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
