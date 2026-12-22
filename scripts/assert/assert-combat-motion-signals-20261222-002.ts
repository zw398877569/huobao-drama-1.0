// ★ [piweb] msg-20261222-002 离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-combat-motion-signals-20261222-002.ts
//
// 背景（2026-12-22 drama40 / ep47「打斗场景测试」上线后用户反馈: 打斗不连续）:
//   12 个镜的视频里只有 5 个用了首尾帧(first_last)，其余走 single(只给首帧) ⇒ 动作做不出来、镜头接不上。
//   查出根因: 静镜判定把【打斗动作镜】判成了静镜 ——
//     镜#9「两刀猛烈撞击，火星迸闪」/ 镜#6「单刀抡起」/ 镜#12「撞上土墙、刀脱手」全部「动作线索 = 空」
//     因为中文动作词表里没有劈/砍/抡/冲/撞/迸/闪/脱手 这类打斗动词 ⇒ 判成"画面里没东西在动"。
// 本脚本守住:
//   A 打斗/武侠动词进词表（前后端两份必须一致）
//   B 真实样本: 打斗镜 → 非静镜（会走首尾帧驱动）
//   C 不误伤: 纯环境空镜 / 真静镜仍判静镜
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { detectMotionSignals, decideStaticShot } from '../../backend/src/utils/static-shot-policy.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A 打斗动词进词表（前后端一致）]')
// ★ 不含『晃/摇晃/抖/震/闪』: 那几个是环境氛围词, 会把「灯光轻微摇晃」的空镜误判成动作镜
const COMBAT_WORDS = ['劈', '砍', '斩', '刺', '抡', '冲上', '猛冲', '撞', '撞击', '踢', '跃', '脱手', '迸', '架刀', '格挡']
{
  const BE = read('backend/src/utils/static-shot-policy.ts')
  const FE = read('frontend/app/utils/static-shot-policy.ts')
  const missBE = COMBAT_WORDS.filter(w => !BE.includes(`'${w}'`))
  const missFE = COMBAT_WORDS.filter(w => !FE.includes(`'${w}'`))
  check('★ 后端词表含全部打斗动词', missBE.length === 0, missBE)
  check('★ 前端副本同步（漏了会导致前后端判定不一致）', missFE.length === 0, missFE)
  // 词表片段逐字一致（去掉注释行后比较）
  const zhBlock = (src: string) => {
    const m = src.match(/const MOTION_SIGNAL_ZH = \[([\s\S]*?)\n\]/)
    return (m?.[1] || '').split('\n').filter(l => l.trim().startsWith("'")).join(',')
  }
  check('★ 前后端中文词表逐字一致', zhBlock(BE) === zhBlock(FE) && zhBlock(BE).length > 100)
}

console.log('\n[B 真实打斗镜不再是静镜]')
{
  // ep47 原样文本（来自 storyboards.description）
  const SHOT9 = { movement: '固定', dialogue: '', characterIds: [117, 118], result: 'The two men hold their locked blades together.',
    action: '', description: '拦路者猛冲上前单刀劈下，刀客横刀上迎，两刀在半空猛烈撞击，火星迸闪。' }
  const SHOT6 = { movement: '固定', dialogue: '', characterIds: [117], result: 'The swordsman holds the blade at shoulder height.',
    action: '', description: '刀客手腕一翻，单刀从右下方抡起至肩高停住，刀身在黄昏光线中反出一道冷光。' }
  const SHOT12 = { movement: '固定', dialogue: '', characterIds: [118], result: 'The blocker slumps against the wall.',
    action: '', description: '拦路者被推得连退两步，后背重重撞上土墙，手中单刀脱手掉在碎石地上弹跳一下。' }
  for (const [label, sb] of [['镜#9 两刀相撞', SHOT9], ['镜#6 抡刀', SHOT6], ['镜#12 撞墙脱手', SHOT12]] as const) {
    const d = decideStaticShot(sb as any)
    check(`★ ${label} → 非静镜（走首尾帧驱动）`, d.isStatic === false, { isStatic: d.isStatic, signals: d.motionSignals })
  }
}

console.log('\n[C 不误伤真静镜]')
{
  const EMPTY_SHOT = { movement: '推', dialogue: '', characterIds: [], result: '',
    action: '镜头在场景内缓慢移动，交代环境与现场气氛，不出现人物。',
    description: '环境空镜：当前场景（同一时刻），画面里没有人，只交代空间、光线与现场氛围。' }
  const d = decideStaticShot(EMPTY_SHOT as any)
  check('环境空镜仍判静镜（只给首帧，不给模型编动作）', d.isStatic === true, { isStatic: d.isStatic, signals: d.motionSignals })
  check('纯静物文本不产生动作线索', detectMotionSignals(['土墙上的碎草屑，光线很暗。']).length === 0)
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
