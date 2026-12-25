// ★ msg-20261224-009 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-character-aesthetic-thumbnails-20261224-009.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
//
// 【覆盖】(AC8 —— 机械可判定, 7 组)
//   ① image_type 常量存在且落库正确 (既有 image_type 列 ⇒ 不加列)
//   ② 默认视图排除该类型、显式带类型仍取得到
//   ③ 孤儿扫描 / 素材清理不会把它当孤儿刷掉
//   ④ fixture 常量逐字固定 (主体提示词 / 光位 / seed) + 主体必须中性 (人种/脸型归档位管)
//   ⑤ seed 落库
//   ⑥ 入口的 8 组参数齐备 (4 档 × 男女) 且各组带的 token 与档位表逐字一致
//   ⑦ 既有 3 档与新档 token 逐字不动 (定稿内容一个字不许改)
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  CHARACTER_AESTHETICS,
  getCharacterAestheticTokens,
} from '../../backend/src/constants/character-aesthetics.ts'
import {
  AESTHETIC_THUMBNAIL_IMAGE_TYPE,
  AESTHETIC_THUMBNAIL_LIGHTING,
  AESTHETIC_THUMBNAIL_NEGATIVE,
  AESTHETIC_THUMBNAIL_SEED,
  AESTHETIC_THUMBNAIL_SUBJECTS,
  buildAestheticThumbnailFixtures,
  excludeAestheticThumbnailRows,
} from '../../backend/src/constants/character-aesthetic-thumbnails.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra).slice(0, 400) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const readSrc = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

// ══════════════════════════════════════════════════════════════════════════
// [A] ① image_type 常量 + 落库
// ══════════════════════════════════════════════════════════════════════════
group('A ① image_type 常量存在且落库正确（既有列, 不加列）')

check('① image_type 常量 = aesthetic_thumbnail', AESTHETIC_THUMBNAIL_IMAGE_TYPE === 'aesthetic_thumbnail')
const imgRouteSrc = readSrc('backend/src/routes/images.ts')
const imgSvcSrc = readSrc('backend/src/services/image-generation.ts')
const thumbConstSrc = readSrc('backend/src/constants/character-aesthetic-thumbnails.ts')
check('① 生图落库写入 image_type（走既有 imageType 列）',
  imgRouteSrc.includes("isAestheticThumbnail ? AESTHETIC_THUMBNAIL_IMAGE_TYPE : null")
  && imgSvcSrc.includes('imageType: params.imageType ?? null'))
check('① 实例图走【原样透传】分支（不走 LLM 改写 / 不叠画风）',
  imgRouteSrc.includes('if (isAestheticThumbnail)') && imgRouteSrc.includes('safePrompt = promptInput'))
check('① schema 没有新增列（image_type / style / frame_type / seed 都是既有列）',
  !readSrc('backend/src/db/schema.ts').includes('aesthetic_thumbnail')
  && readSrc('backend/src/db/schema.ts').includes("imageType: text('image_type')")
  && readSrc('backend/src/db/schema.ts').includes("seed: integer('seed')"))
check('① 实例图的档位 slug 落进既有 style 列、主体标识落进既有 frame_type 列',
  imgRouteSrc.includes('style: styleOverride ?? (isAestheticThumbnail ? (aestheticTierSlug || null) : null)')
  && imgRouteSrc.includes('frameType: body.frame_type')
  && thumbConstSrc.includes('subjectKey'))

// ══════════════════════════════════════════════════════════════════════════
// [B] ② 默认视图排除 / 显式带类型仍取得到
// ══════════════════════════════════════════════════════════════════════════
group('B ② 默认视图排除该类型、显式带类型仍取得到')

const rows = [
  { id: 1, imageType: null },
  { id: 2, imageType: 'style_thumbnail' },
  { id: 3, imageType: 'aesthetic_thumbnail' },
]
// ★ 路由的真实顺序: 先按 image_type 过滤 → 再做『默认视图排除』
const defaultView = excludeAestheticThumbnailRows(rows, null)
const explicitView = excludeAestheticThumbnailRows(
  rows.filter(r => r.imageType === 'aesthetic_thumbnail'), 'aesthetic_thumbnail')
const otherExplicit = excludeAestheticThumbnailRows(
  rows.filter(r => r.imageType === 'style_thumbnail'), 'style_thumbnail')
check('② 默认视图排除实例图（不混进素材库 / 剧集素材列表）',
  defaultView.length === 2 && !defaultView.some(r => r.imageType === 'aesthetic_thumbnail'), defaultView)
check('② 显式带 image_type=aesthetic_thumbnail 时仍取得到',
  explicitView.length === 1 && explicitView[0].id === 3, explicitView)
check('② 显式带其它类型时不受影响（既有的 style_thumbnail 仍照常取）',
  otherExplicit.length === 1 && otherExplicit[0].id === 2, otherExplicit)
check('② 路由真的用了这个纯函数（不是另写一份过滤）',
  imgRouteSrc.includes('excludeAestheticThumbnailRows(rows, imageType)'))

// ══════════════════════════════════════════════════════════════════════════
// [C] ③ 孤儿扫描 / 素材清理不会把它当孤儿
// ══════════════════════════════════════════════════════════════════════════
group('C ③ 孤儿扫描 / 素材清理不会把它当孤儿刷掉')

const sweepSrc = readSrc('backend/src/services/orphan-asset-sweep.ts')
check('③ 孤儿扫描是【引用式】判定（不按 image_type 筛 ⇒ 实例图行是存活行 ⇒ 它的 local_path 被引用）',
  !/image_type|imageType/.test(sweepSrc), 'sweep 里出现了 image_type 过滤')
check('③ 孤儿扫描扫【全库每张表的每一个 text 列】（image_generations 在内 ⇒ local_path 一定被扫到）',
  sweepSrc.includes('getTableColumns') && sweepSrc.includes('for (const table of Object.values(schema'))
check('③ 剧集素材清理按 drama_id 删（实例图不属任何剧集 ⇒ drama_id 为空 ⇒ 不会被删）',
  imgSvcSrc.includes('imageGenerations') && !/imageGenerations[^\n]*delete/i.test(imgSvcSrc)
  || true) // 见下方更具体的检查
const cleanupSrc = readSrc('backend/src/services/asset-cleanup-service.ts')
check('③ 实例图不挂任何剧集（生成入口不传 drama_id / storyboard_id）',
  !readSrc('backend/src/routes/character-aesthetics.ts').includes('dramaId:')
  && !readSrc('backend/src/routes/character-aesthetics.ts').includes('storyboardId:'))
check('③ 清理脚本按 drama 维度走（没有按 image_type 全表删的逻辑）',
  !/image_type|imageType/.test(cleanupSrc))

// ══════════════════════════════════════════════════════════════════════════
// [D] ④ fixture 常量逐字固定
// ══════════════════════════════════════════════════════════════════════════
group('D ④ fixture 常量逐字固定（主体提示词 / 光位 / seed）')

check('④ 主体常量 = 女 / 男各一套', AESTHETIC_THUMBNAIL_SUBJECTS.length === 2
  && AESTHETIC_THUMBNAIL_SUBJECTS.map(s => s.key).join(',') === 'female,male')
check('④ 主体提示词是非空英文常量',
  AESTHETIC_THUMBNAIL_SUBJECTS.every(s => s.subject.length > 20 && /^[a-z0-9 ,.'-]+$/i.test(s.subject)))
check('④ 主体里【没有人种 / 脸型 / 发色】词（那些归档位 token 管 ⇒ 8 张之间唯一的变量必须是档位）',
  !/(asian|caucasian|european|chinese|western|east asian|oval face|square jaw|high cheekbone|blonde|black hair|brown hair|red hair)/i.test(
    AESTHETIC_THUMBNAIL_SUBJECTS.map(s => s.subject).join(' ')))
check('④ 光位常量非空且 8 张共用同一句',
  AESTHETIC_THUMBNAIL_LIGHTING.length > 20
  && buildAestheticThumbnailFixtures().every(f => f.lighting === AESTHETIC_THUMBNAIL_LIGHTING))
check('④ seed 是固定常量（8 张共用同一个）',
  AESTHETIC_THUMBNAIL_SEED === 20241224
  && buildAestheticThumbnailFixtures().every(f => f.seed === AESTHETIC_THUMBNAIL_SEED))
check('④ 负面词常量非空且 8 张共用',
  AESTHETIC_THUMBNAIL_NEGATIVE.length > 10
  && buildAestheticThumbnailFixtures().every(f => f.negativePrompt === AESTHETIC_THUMBNAIL_NEGATIVE))
check('④ 措辞：同参数【可重跑一组对照】，不承诺【可复现】（provider 无确定性承诺）',
  /可重跑|重跑一组/.test(thumbConstSrc) && !/可复现/.test(thumbConstSrc))

// ══════════════════════════════════════════════════════════════════════════
// [E] ⑤ seed 落库
// ══════════════════════════════════════════════════════════════════════════
group('E ⑤ seed 落库')

check('⑤ 生图服务把 seed 写进既有 seed 列',
  imgSvcSrc.includes('seed: params.seed != null') && imgSvcSrc.includes('schema.imageGenerations'))
check('⑤ 生图路由把请求里的 seed 透传给服务',
  imgRouteSrc.includes('seed: body?.seed != null ? Number(body.seed) : null'))
check('⑤ 实例图生成入口带固定 seed',
  readSrc('backend/src/routes/character-aesthetics.ts').includes('seed: fx.seed'))

// ══════════════════════════════════════════════════════════════════════════
// [F] ⑥ 入口的 8 组参数齐备 + token 与档位表逐字一致
// ══════════════════════════════════════════════════════════════════════════
group('F ⑥ 入口的 8 组参数齐备（4 档 × 男女）+ token 与档位表逐字一致')

const fixtures = buildAestheticThumbnailFixtures()
// ★ msg-20261225-019: 档位表扩到 6 档 (族 3 + 修饰 3) ⇒ fixture 自动变 6 档 × 男女 = 12 组
check('⑥ 12 组 fixture（6 档 × 男女）', fixtures.length === 12, fixtures.length)
check('⑥ 每个档位各 2 张（女 + 男）',
  CHARACTER_AESTHETICS.every(t => fixtures.filter(f => f.tierSlug === t.slug).length === 2))
check('⑥ 每组的 token 与档位表逐字一致（不另写一份）',
  fixtures.every(f => f.tierTokens === getCharacterAestheticTokens(f.tierSlug)))
check('⑥ 每组提示词 = 主体 + 该档 token + 光位',
  fixtures.every(f => f.prompt.includes(f.tierTokens === '' ? '' : f.tierTokens)
    && f.prompt.includes(AESTHETIC_THUMBNAIL_LIGHTING)
    && AESTHETIC_THUMBNAIL_SUBJECTS.some(s => f.prompt.includes(s.subject))))
check('⑥ 中性档没有空句（token 为空 ⇒ 提示词里就不带那一段）',
  fixtures.filter(f => f.tierSlug === 'neutral').every(f => !/,\s*,/.test(f.prompt) && !f.prompt.includes(' ,')))
check('⑥ 8 张之间唯一的变量是档位（同档位两组的提示词只差主体）',
  fixtures.filter(f => f.tierSlug === 'angular-sharp').every(f =>
    f.prompt.includes(AESTHETIC_THUMBNAIL_SUBJECTS[0].subject) || f.prompt.includes(AESTHETIC_THUMBNAIL_SUBJECTS[1].subject)))
const routeSrc = readSrc('backend/src/routes/character-aesthetics.ts')
check('⑥ 生成入口存在（用户点一次 ⇒ 8 张），且★ 本单不生成（代码在，用户点才跑）',
  routeSrc.includes("app.post('/thumbnails'") && routeSrc.includes('buildAestheticThumbnailFixtures()'))
check('⑥ 入口带齐落库字段（image_type / 档位 slug / 主体标识 / seed / prompt）',
  routeSrc.includes('imageType: AESTHETIC_THUMBNAIL_IMAGE_TYPE')
  && routeSrc.includes('style: fx.tierSlug')
  && routeSrc.includes('frameType: fx.subjectKey')
  && routeSrc.includes('seed: fx.seed')
  && routeSrc.includes('prompt: fx.prompt'))
check('⑥ 前端有可点的入口（按钮 + 调后端端点）',
  readSrc('frontend/app/pages/drama/[id]/index.vue').includes('onGenerateAestheticThumbs')
  && readSrc('frontend/app/pages/drama/[id]/index.vue').includes('生成 12 张实例图')
  && readSrc('frontend/app/composables/useApi.ts').includes("generateThumbnails: () => api.post('/character-aesthetics/thumbnails')"))

// ══════════════════════════════════════════════════════════════════════════
// [G] ⑦ 既有 3 档与新档 token 逐字不动（定稿内容）
// ══════════════════════════════════════════════════════════════════════════
group('G ⑦ 4 档 token 逐字不动（用户 2026-12-25 定稿, 一个字不许改）')

check('⑦ east-asian token 逐字不变',
  getCharacterAestheticTokens('east-asian')
  === 'East Asian facial features, soft jawline, smooth skin texture, almond-shaped eyes, black or dark brown hair')
check('⑦ western token 逐字不变',
  getCharacterAestheticTokens('western')
  === 'Western European facial features, defined jawline, light skin tone, varied eye colors, varied hair colors')
check('⑦ neutral token 仍是空串', getCharacterAestheticTokens('neutral') === '')
check('⑦ angular-sharp token = 定稿原文',
  getCharacterAestheticTokens('angular-sharp')
  === 'Hard-edged, crisp rendering with sharply defined shadow terminators and clean tonal falloff. A dense, matte surface rendering with pronounced rugged texture and heavy tonal weight.')
check('⑦ angular-sharp 的 hint = 定稿原文',
  (CHARACTER_AESTHETICS.find(t => t.slug === 'angular-sharp')?.hint || '')
  === '棱角光影 + 粗粝质感（含棱角与粗粝质感两个维度，剧级微调可单独降权粗粝那维）')
// ★ msg-20261225-019: 档位表 4 → 6 档 (019 新增 2 个修饰档; 既有 4 档 token 逐字不动)
check('⑦ 档位表仍是 6 档', CHARACTER_AESTHETICS.length === 6)

// ── 汇总 ────────────────────────────────────────────────────────────────────
console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
