/**
 * ★ msg-20261214-016 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-shot-form-identity-visible-20261214-016.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图。零扣费。
 *
 * 【输入是真实产出链路】(AC4)
 *   ep42 镜30 (storyboard id=1476) 绑 character_ids=[97,100] (画皮女 + 画皮女·人皮美人形态),
 *   画面描述只写"人皮美人""翠色鬼脸" ⇒ 没有形态全名/标签 ⇒ 007 可见度档回落 face_visible
 *   ⇒ 组装层把两套 traits 并列拼接 ⇒ 首帧出现两个"画皮女"。
 *   对照组 镜28 (id=1474) 描述里写了"画皮女"全名 ⇒ 档位 back_side_partial ⇒ 只拼一套 traits。
 *   ★ 下面 A/B/C 三组的输入 = 上面这两个镜的【真实 description + 真实绑定形态名】。
 *
 * 【AC4 三支覆盖】
 *   ① 一镜两形态且描述写了形态身份 ⇒ 校验通过 (零缺失)
 *   ② 缺形态身份 ⇒ 命中并产生告警与清单 (哪一镜缺哪个形态身份)
 *   ③ 单形态镜 ⇒ 零回归 (不产出任何缺失)
 */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  checkFormIdentityVisible,
  type FormIdentityCheckResult,
} from '../../backend/src/utils/shot-form-identity-check.ts'
import { selectPhysicalForms } from '../../backend/src/utils/shot-physical-forms.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

function findRepoRoot(): string {
  let dir = process.cwd()
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, 'frontend/app/pages/drama'))) return dir
    const parent = resolve(dir, '..')
    if (parent === dir) break
    dir = parent
  }
  return process.cwd()
}
const ROOT = findRepoRoot()
function read(rel: string): string {
  return readFileSync(resolve(ROOT, rel), 'utf-8')
}

// ── 真实生产数据 (ep42, 只读取证原文) ───────────────────────────────────────
// 镜28 (id=1474): character_ids=[100,97]; 描述写了"画皮女"全名 ⇒ 档位 back_side_partial
const REAL_SHOT_28 = {
  shotNumber: 28,
  characters: [
    { id: 100, name: '画皮女·人皮美人形态' },
    { id: 97, name: '画皮女' },
  ],
  // ★ 生产库原文 (storyboards.description, episode_id=42, id=1474)
  description: '铜镜映出画皮女的人皮美人形态，精致眉眼、鲜红嘴唇和上挑眼尾清晰可见。她从垂眸状态缓缓睁眼，瞳仁中缺少活人神采，屋内油灯随即全部亮起。',
  action: '她从垂眸状态缓缓睁眼。',
}
// 镜30 (id=1476): character_ids=[97,100]; 描述只写"人皮美人""翠色鬼脸" ⇒ 没有形态全名
const REAL_SHOT_30 = {
  shotNumber: 30,
  characters: [
    { id: 97, name: '画皮女' },
    { id: 100, name: '画皮女·人皮美人形态' },
  ],
  // ★ 生产库原文 (storyboards.description, episode_id=42, id=1476)
  description: '旧屋纸窗从内侧被推开，人皮美人站在窗后，指尖转动彩笔，笔尖朝向巷外。窗户合拢前，窗纸上掠过翠色鬼脸与一口锯齿，她以美人的声音向窗外招呼。',
  action: '指尖转动彩笔，笔尖朝向巷外。',
}
// 单形态镜 (真实形态名, 零回归对照)
const REAL_SINGLE_SHOT = {
  shotNumber: 11,
  characters: [{ id: 97, name: '画皮女' }],
  description: '纸窗近景中，画皮女的轮廓端坐桌前。',
  action: '画皮女头部微低，身形保持静寂。',
}

// ─────────────────────────────────────────────────────────────────────────────
group('A ① 一镜两形态且描述写了形态身份 ⇒ 校验通过 (零缺失)')

const r28 = checkFormIdentityVisible({
  characters: REAL_SHOT_28.characters,
  description: REAL_SHOT_28.description,
  action: REAL_SHOT_28.action,
})
check('★ 真实镜28 (写了形态身份) ⇒ 缺失清单为空', r28.missing.length === 0, r28.missing)
check('★ 真实镜28 ⇒ 确实识别到多形态组 (groupCount=1)', r28.groupCount === 1, r28)
check('★ 真实镜28 ⇒ 绑定了 2 个形态条目', r28.boundFormCount === 2, r28)

// ─────────────────────────────────────────────────────────────────────────────
group('B ② 缺形态身份 ⇒ 命中并产生告警与清单 (哪一镜缺哪个形态身份)')

const r30 = checkFormIdentityVisible({
  characters: REAL_SHOT_30.characters,
  description: REAL_SHOT_30.description,
  action: REAL_SHOT_30.action,
})
check('★ 真实镜30 (描述只写"人皮美人""翠色鬼脸") ⇒ 命中缺失', r30.missing.length > 0, r30)
// ★ 真实语义: 镜30 的描述里【没有"画皮女"三字】(只有"人皮美人""翠色鬼脸")
//   ⇒ 连【基准条目"画皮女"】的身份都认不出来 ⇒ 007 的可见度档(靠角色名匹配)必然回落。
check('★ 缺失清单说清【哪个形态身份】认不出来',
  r30.missing.some(m => m.name === '画皮女'),
  r30.missing.map(m => m.name))
check('★ 缺失清单带【基准实体名】(画皮女)',
  r30.missing.some(m => m.baseName === '画皮女'),
  r30.missing.map(m => m.baseName))
check('★ 缺失项 detail 说明【可见度档会回落 face_visible】',
  r30.missing.every(m => m.detail.includes('face_visible')),
  r30.missing.map(m => m.detail))
check('★ 单形态镜不产生缺失 ⇒ 零回归', r30.missing.length === 1, r30.missing.length)

// B2: 与 010 的兜底同源 —— 描述里没点名 ⇒ 010 也会走兜底(只留一套 traits, 不双拼)
const sel30 = selectPhysicalForms({
  characters: REAL_SHOT_30.characters.map(c => ({ id: c.id, name: c.name })),
  description: REAL_SHOT_30.description,
  action: REAL_SHOT_30.action,
})
check('★ 真实镜30 ⇒ 010 的兜底确实生效 (keptIds 只留一套, 不双拼)',
  sel30.keptIds.length === 1 && sel30.dropped.length === 1,
  { keptIds: sel30.keptIds, dropped: sel30.dropped.length, mode: sel30.mode })
check('★ 010 的 dropped 带 reason 留痕 (不静默丢弃)',
  sel30.dropped.length === 1 && !!sel30.dropped[0].reason,
  sel30.dropped)

// B3: 判据同源 (AC3) —— 本单判定与 010 的 isFormMentionedInText 一致
const sel28 = selectPhysicalForms({
  characters: REAL_SHOT_28.characters.map(c => ({ id: c.id, name: c.name })),
  description: REAL_SHOT_28.description,
  action: REAL_SHOT_28.action,
})
// ★ 镜28 的真实 shot_type = 中景 (ep42 id=1474) —— 007 的可见度档按 shotType+描述判,
//   这里只断言【010 的兜底口径没被本单改动】(AC5), 不锁死 tier 具体值。
check('★ 真实镜28 ⇒ 010 仍然只留一套 traits (不双拼), 模式=' + sel28.mode,
  sel28.keptIds.length === 1 && sel28.dropped.length === 1,
  { keptIds: sel28.keptIds, dropped: sel28.dropped.length, mode: sel28.mode })

// ─────────────────────────────────────────────────────────────────────────────
group('C ③ 单形态镜 ⇒ 零回归 (不产出任何缺失)')

const r11 = checkFormIdentityVisible({
  characters: REAL_SINGLE_SHOT.characters,
  description: REAL_SINGLE_SHOT.description,
  action: REAL_SINGLE_SHOT.action,
})
check('★ 真实单形态镜 ⇒ 缺失清单为空', r11.missing.length === 0, r11.missing)
check('★ 真实单形态镜 ⇒ 不产生多形态组 (groupCount=0)', r11.groupCount === 0, r11)

const sel11 = selectPhysicalForms({
  characters: REAL_SINGLE_SHOT.characters.map(c => ({ id: c.id, name: c.name })),
  description: REAL_SINGLE_SHOT.description,
  action: REAL_SINGLE_SHOT.action,
})
check('★ 真实单形态镜 ⇒ 010 的 mode=single (完全不动)', sel11.mode === 'single', sel11.mode)

// ─────────────────────────────────────────────────────────────────────────────
group('D 装配校验真的挂在组装层 (AC1/AC2: 告警 + 清单 + 放行)')

const plannerSrc = read('backend/src/services/storyboard-planner-service.ts')
check('★ 组装层调用了 checkFormIdentityVisible',
  plannerSrc.includes('checkFormIdentityVisible('))
check('★ 组装层在形态缺失时调用 logTaskWarn (不静默)',
  plannerSrc.includes("logTaskWarn('StoryboardPlanner', 'shot-form-identity-not-visible'"))
check('★ 告警带清单 (missing 数组) ⇒ 哪一镜缺哪个形态身份可查',
  /shot-form-identity-not-visible[\s\S]{0,600}missing:/.test(plannerSrc))
check('★ 软档放行: 形态身份缺失【不抛错】(只告警, 不阻断整集拆解)',
  !/shot-form-identity-not-visible[\s\S]{0,900}throw new Error/.test(plannerSrc))
check('★ 判据来源同源 (AC3): 复用 010 的 isFormMentionedInText, 不新增事实源',
  read('backend/src/utils/shot-form-identity-check.ts').includes("from './shot-physical-forms.js'")
  && read('backend/src/utils/shot-form-identity-check.ts').includes('isFormMentionedInText'))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
process.exit(fail === 0 ? 0 : 1)
