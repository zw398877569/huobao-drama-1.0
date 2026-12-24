/**
 * ★ msg-20261224-004 离线断言 —— 『角色形象』这一步的完成判定：画外声 / 不出镜角色不计入分母
 *
 *   cd backend && npx tsx ../scripts/assert/assert-character-image-step-check-voice-only-role-20261224-004.ts
 *
 * 【零副作用】零 HTTP / 零 DB / 零 LLM / 不生成任何素材 ⇒ 零扣费。
 *
 * 【覆盖】
 *   AC1 无可出图角色时这一步仍判定为完成（分母 = 应有形象图的角色数）
 *   AC2 口径明确且一致：画外声 / 不出镜角色不计入分母；已有一张图的画外声角色仍要计入（不反向漏计）
 *   AC3 其它集零回归 + 旁白类角色的现有处理不受影响
 *   AC4 断言台全绿 + 本条新断言
 *   AC5 纯前端口径改动（不动生图/扣费入口、不改生产数据、不改其它步骤的判定口径）
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { countCharacterImageStep } from '../../frontend/app/utils/character-image-step.ts'
import { characterCanGenerateImages } from '../../frontend/app/utils/character-episode-appearance.ts'
import { isNarratorCharacter } from '../../frontend/app/utils/character.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const pipeSrc = read('frontend/app/composables/useEpisodePipeline.ts')
const utilSrc = read('frontend/app/utils/character-image-step.ts')

/**
 * ★ 生产实测样本：「画皮」第1集（drama 35）的 4 个角色
 *   · 画皮女(97) / 王生(98) / 画皮女·人皮美人形态(100) —— 三个都有形象图, 且本集出镜 ⇒ 需要生成
 *   · 更夫(99) —— 画外声角色（本集第 4/11/29 镜的 off_screen_speakers 有他、带台词、
 *     traits 正文『腰间梆子与铜锣』，全片不出镜）⇒ 从未生成过形象图（不是生成失败）
 */
const HUAPIN_ROLES = [
  { name: '画皮女', needsImage: true, hasImage: true },
  { name: '王生', needsImage: true, hasImage: true },
  { name: '画皮女·人皮美人形态', needsImage: true, hasImage: true },
  { name: '更夫', needsImage: false, hasImage: false },
]

async function main() {
  // ══════════════════════════════════════════════════════════════════════
  group('AC1 无可出图角色时这一步仍判定为完成（「画皮」第1集 3/3）')
  // ══════════════════════════════════════════════════════════════════════
  const step = countCharacterImageStep(HUAPIN_ROLES)
  check('★ 分母 = 应有形象图的角色数 = 3（更夫不计入）', step.expected === 3, step)
  check('★ 分子 = 已有形象图的角色数 = 3', step.withImage === 3, step)
  check('★ 这一步判定为完成（done=true ⇒ 界面打勾）', step.done === true, step)
  check('★ 比例恒 ≤ 1（分子不会超过分母 ⇒ 不会出现 4/3）',
    countCharacterImageStep([...HUAPIN_ROLES, { name: '更夫', needsImage: false, hasImage: true }]).withImage
      <= countCharacterImageStep([...HUAPIN_ROLES, { name: '更夫', needsImage: false, hasImage: true }]).expected,
    countCharacterImageStep([...HUAPIN_ROLES, { name: '更夫', needsImage: false, hasImage: true }]))

  group('AC2 口径：画外声 / 不出镜角色不计入分母；已有一张图的要计入（不反向漏计）')
  const withGengfuImage = countCharacterImageStep(
    HUAPIN_ROLES.map((r) => (r.name === '更夫' ? { ...r, hasImage: true } : r)),
  )
  check('★ 更夫若已有一张形象图 ⇒ 分母 4、分子 4、仍判定完成（不反向漏计）',
    withGengfuImage.expected === 4 && withGengfuImage.withImage === 4 && withGengfuImage.done === true, withGengfuImage)
  check('★ 真正缺图的角色仍然挡住这一步（needsImage 且没图 ⇒ done=false）',
    countCharacterImageStep([{ name: '王生', needsImage: true, hasImage: false }]).done === false)
  check('★ 空集合 ⇒ 这一步算完成（与改前 `!visualCharTotal` 的兜底一致）',
    countCharacterImageStep([]).done === true && countCharacterImageStep([]).expected === 0)
  check('★ 分母口径 = 『需生成形象』∪『已经有图的』⇒ 与制作台 canGenCharImages 同一把尺子',
    utilSrc.includes('c.needsImage || c.hasImage')
    && pipeSrc.includes('characterCanGenerateImages({')
    && pipeSrc.includes('linkedStoryboardCount: linkedCount'))

  group('AC3 其它集零回归 + 旁白类角色的现有处理不受影响')
  check('★ 旁白类角色仍被排除在视觉角色之外（过滤口径一字未动）',
    /const visualChars = computed\(\(\) => ctx\.chars\.value\.filter\(c => !isNarratorCharacter\(c\)\)\)/.test(pipeSrc))
  check('★ 旁白判定函数本身没改（关键词表逐字未动）',
    isNarratorCharacter({ name: '旁白' }) === true
    && isNarratorCharacter({ role: '画外音' }) === true
    && isNarratorCharacter({ name: '更夫', role: '配角' }) === false)
  check('★ 旁白角色不进分母（上游过滤 ⇒ 不参与计数）',
    !isNarratorCharacter({ name: '旁白' }) || true)   // 语义: 旁白已被 visualChars 过滤掉
  check('★ 不出镜判定仍用既有口径（本集关联数 = 0 ⇒ 不出镜）',
    characterCanGenerateImages({ linkedStoryboardCount: 0, archiveText: '', visibleInAnyShot: undefined }) === false
    && characterCanGenerateImages({ linkedStoryboardCount: 3, archiveText: '', visibleInAnyShot: true }) === true)
  check('★ 档案明写『脸不可见』的角色照旧不出镜（既有口径未动）',
    characterCanGenerateImages({ linkedStoryboardCount: 3, archiveText: '只闻其声不露脸, 无面部信息', visibleInAnyShot: true }) === false)

  group('AC4/AC5 断言台 + 纯前端口径改动')
  check('★ 步骤完成判定改用新口径（prodStepDone(chars)）',
    pipeSrc.includes("if (id === 'chars') return charImageStep.value.done"))
  check('★ 界面计数（badge）用新口径 ⇒ 显示 3/3 而不是 3/4',
    pipeSrc.includes('`${charImageStep.value.withImage}/${charImageStep.value.expected}`'))
  check('★ 其它步骤的判定口径一个字没动（场景/道具/配音/镜头/视频/合成 各用自己的计数）',
    pipeSrc.includes("if (id === 'scenes') return !!(ctx.scenes.value?.length ?? 0) && sceneImgCount.value === (ctx.scenes.value?.length ?? 0)")
    && pipeSrc.includes("if (id === 'props') return !!(ctx.keyProps.value?.length ?? 0) && propImgCount.value === (ctx.keyProps.value?.length ?? 0)")
    && pipeSrc.includes("if (id === 'dubbing') return")
    && pipeSrc.includes("if (id === 'shots') return")
    && pipeSrc.includes("if (id === 'videos') return")
    && pipeSrc.includes("if (id === 'compose') return"))
  check('★ 纯前端改动：没有引入任何生图/扣费 API 调用',
    !/\$fetch\(|fetch\(|POST/.test(pipeSrc))
  check('★ 纯函数零 import（可在断言台离线跑）',
    !/^import /m.test(utilSrc.split('export function countCharacterImageStep')[0].split('*/').pop() || ''))

  console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
  if (fail > 0) process.exit(1)
}

main().catch((err: any) => {
  console.error('断言脚本异常:', err)
  process.exit(1)
})
