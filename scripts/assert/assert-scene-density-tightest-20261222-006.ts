// ★ [piweb] msg-20261222-006（单1）离线断言（可复跑）:
//   cd backend && npx tsx ../scripts/assert/assert-scene-density-tightest-20261222-006.ts
//
// 背景（2026-12-22 ep47 打斗场景测试）:
//   密度档原来取【本场第一镜】的 intent_function ⇒ 第一镜是「铺垫」⇒ 整场按 low（单镜下限 8s）执行,
//   而这场里有 2 个「高潮」+1 个「揭露」⇒ 一场打斗只能 6 镜 / 每镜 8 秒级
//   ⇒ #5/#6 一镜塞两个 beat（"被推 + 撞墙 + 刀脱手"挤一句）⇒ 首帧落在结果态。
//   ★ 密度档不进 step2 提示词 ⇒ 本单只改"判定档位"，不改 beat 切分（拆 beat 另立单）。
// 本脚本守住:
//   A 纯函数 tightestDensityTier: 取最紧、忽略空值、全空 → fallback
//   B 8 个戏剧功能的映射（揭露/对峙=medium，反转/高潮/情感爆发=high，铺垫/余韵/悬念=low）
//   C 两处调用点都改了（shot-duration 取最紧档；storyboard-tools 删本地表 + 同口径）
//   D 本地那份旧表（Σ 上限 25/35/50）确实没了
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tightestDensityTier, DENSITY_RANK, SCENE_DENSITY_RULES } from '../../backend/src/services/shot-duration-rules.ts'
import { INTENTION_TEMPLATES } from '../../backend/src/agents/director-intent-templates.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

console.log('[A tightestDensityTier 纯函数]')
check('high 压过 medium/low', tightestDensityTier(['low', 'high', 'medium']) === 'high')
check('medium 压过 low', tightestDensityTier(['low', 'medium']) === 'medium')
check('全是 low → low', tightestDensityTier(['low', 'low']) === 'low')
check('忽略 null/undefined', tightestDensityTier([null, undefined, 'high']) === 'high')
check('全空 → fallback=medium', tightestDensityTier([null, undefined], 'medium') === 'medium')
check('全空 → 自定义 fallback', tightestDensityTier([], 'low') === 'low')
check('单元素直接返回', tightestDensityTier(['medium']) === 'medium')
check('RANK 顺序 low<medium<high', DENSITY_RANK.low < DENSITY_RANK.medium && DENSITY_RANK.medium < DENSITY_RANK.high)

console.log('\n[B 8 个戏剧功能 → 密度档映射]')
{
  const expect: Record<string, string> = {
    揭露: 'medium', 对峙: 'medium', 反转: 'high', 铺垫: 'low',
    高潮: 'high', 余韵: 'low', 悬念: 'low', 情感爆发: 'high',
  }
  for (const [fn, want] of Object.entries(expect)) {
    const got = (INTENTION_TEMPLATES as any)[fn]?.shotDensity
    check(`${fn} → ${want}`, got === want, got)
  }
  check('★ ep47 场景118 实测组合（铺垫+悬念+高潮+揭露）→ high',
    tightestDensityTier(['铺垫', '悬念', '铺垫', '高潮', '高潮', '揭露'].map(f => (INTENTION_TEMPLATES as any)[f]?.shotDensity as any)) === 'high')
}

console.log('\n[C 两处调用点]')
{
  const SD = read('backend/src/services/shot-duration.ts')
  check('★ shot-duration 用 tightestDensityTier（不再只取第一镜）', /tightestDensityTier\(/.test(SD))
  check('shot-duration 只保留 legacyDensity 作对照/日志（不再据此定档）', /legacyDensity/.test(SD) && /const density = tightestDensityTier\(/.test(SD))
  check('档位被抬紧时有 flow-log（灰度可观测）', /scene-density-tier-tightened/.test(SD))

  const ST = read('backend/src/agents/tools/storyboard-tools.ts')
  check('★ storyboard-tools 也用 tightestDensityTier（同一口径）', /tightestDensityTier\(/.test(ST))
  check('★ 本地 SCENE_DENSITY_RULES 副本已删', !/^\s{2}const SCENE_DENSITY_RULES = \{/m.test(ST))
  check('改用共享表（SHARED_SCENE_DENSITY_RULES）', /SHARED_SCENE_DENSITY_RULES/.test(ST))
}

console.log('\n[D 共享表仍是唯一定义 + 旧上限不再出现]')
{
  check('共享表 high/medium/low 都在', !!SCENE_DENSITY_RULES.high && !!SCENE_DENSITY_RULES.medium && !!SCENE_DENSITY_RULES.low)
  check('共享表 Σ 上限 = 70/80/90（Sprint 48 T1 值，未被本地旧值覆盖）',
    SCENE_DENSITY_RULES.high.sceneMaxTotal === 70 && SCENE_DENSITY_RULES.medium.sceneMaxTotal === 80 && SCENE_DENSITY_RULES.low.sceneMaxTotal === 90,
    SCENE_DENSITY_RULES)
  const ST = read('backend/src/agents/tools/storyboard-tools.ts')
  check('★ storyboard-tools 里不再有旧上限 25/35/50 的本地表', !/sceneMaxTotal:\s*25/.test(ST) && !/sceneMaxTotal:\s*35/.test(ST) && !/sceneMaxTotal:\s*50/.test(ST))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
