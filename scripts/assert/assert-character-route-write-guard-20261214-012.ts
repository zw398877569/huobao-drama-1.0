/**
 * ★ msg-20261214-012 离线断言脚本 (可复跑):
 *   cd backend && npx tsx ../scripts/assert/assert-character-route-write-guard-20261214-012.ts
 *   ★ 纯函数 + 源码静态核对: 不连数据库 / 不发请求 / 不生图·生视频。零扣费。
 *
 * 覆盖:
 *   A AC3 characters 路由的【写入口径白名单】守卫 —— 出现未登记的写入口径即判红
 *     （钉住 011 的 AC4『不静默覆盖/合并』语义不会被 PATCH / 批量 PUT 之类悄悄绕过）
 *   B AC1 删除入口（前端按钮 + 二次确认 + 既有软删端点 + 刷新列表）
 *   C AC2 两类条目的确认文案差异（人工新建 vs 拆解自动产出）
 *   D AC4 边界（软删语义 / 提取规则 / 绑定闸门 / video_prompt / image_prompt 组装 / 011 的判定语义 / schema / 扣费）
 */
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { isManuallyCreatedCharacter } from '../../backend/src/utils/manual-character-flag.ts'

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

const routeSrc = read('backend/src/routes/characters.ts')
const pageSrc = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
const apiSrc = read('frontend/app/composables/useApi.ts')

// ─────────────────────────────────────────────────────────────────────────────
group('A AC3 characters 路由的写入口径白名单守卫')

/** ★ 登记在册的写入口径（QA v4 建议的守卫白名单） */
const ALLOWED_WRITE_ENTRIES = [
  'POST /',                    // ★ msg-20261214-011 新建（经 decideCharacterCreate 判定 ⇒ 不静默覆盖/合并）
  'PUT /:id',                  // 既有字段白名单
  'PUT /:id/voice-params',
  'POST /:id/generate-voice-sample',
  'POST /:id/generate-image',
  'POST /:id/generate-face-sheet',
  'POST /batch-generate-images',
  'DELETE /:id',               // 软删（只写 deleted_at）
]

const writeEntries = [...routeSrc.matchAll(/app\.(post|put|patch|delete)\(\s*'([^']*)'/g)]
  .map(m => `${m[1].toUpperCase()} ${m[2]}`)
const extra = writeEntries.filter(e => !ALLOWED_WRITE_ENTRIES.includes(e))
const missing = ALLOWED_WRITE_ENTRIES.filter(e => !writeEntries.includes(e))

check('★ 没有【未登记】的写入口径（PATCH / 批量 PUT 之类会被这里抓住）',
  extra.length === 0, { extra, writeEntries })
check('★ 登记在册的写入口径都在（没有把已登记的删掉）',
  missing.length === 0, { missing, writeEntries })
check('★ POST / 新建走 decideCharacterCreate 的判定（⇒ 不静默覆盖/合并语义不被绕过）',
  /app\.post\('\/'/.test(routeSrc)
  && routeSrc.includes('decideCharacterCreate({')
  && routeSrc.includes("if (decision.code === 'name_conflict') return conflict(c, decision.message)"))
check('★ PUT /:id 仍是【既有字段白名单】（没有变成任意字段可写）',
  /for \(const key of \['name', 'role', 'description', 'appearancePermanent', 'personality', 'voiceStyle', 'voiceProvider', 'imageUrl', 'faceImageUrl', 'localPath'\]\)/.test(routeSrc))
check('★ DELETE /:id 仍是软删（只写 deleted_at, 不物理删）',
  /app\.delete\('\/:\id'[\s\S]{0,400}?set\(\{ deletedAt: now\(\) \}\)/.test(routeSrc)
  && !/app\.delete\('\/:\id'[\s\S]{0,400}?db\.delete\(/.test(routeSrc))

group('B AC1 删除入口（前端按钮 + 二次确认 + 既有软删端点 + 刷新）')

check('★ 角色卡片上有「删除」按钮', pageSrc.includes('>删除</button>') && pageSrc.includes('askDeleteChar(c)'))
check('★ 删除走既有的 DELETE 端点（characterAPI.remove ⇒ api.del）',
  apiSrc.includes("remove: (id: number) => api.del(`/characters/${id}`)") && pageSrc.includes('characterAPI.remove(id)'))
check('★ 二次确认（window.confirm）', pageSrc.includes('window.confirm(charDeleteConfirmText(c))'))
check('★ 删除后刷新本集角色列表 ⇒ 卡片立即消失 / 计数与批量清单同步更新',
  pageSrc.includes('await episodeAPI.characters(episode.value.id)') && pageSrc.includes('chars.value = list'))
check('★ 计数口径未动（仍复用 003 的 canGenCharImages）',
  read('frontend/app/composables/useImageGeneration.ts').includes('return characterCanGenerateImages({')
  && !read('frontend/app/utils/character-episode-appearance.ts').includes('msg-20261214-012'))
check('★ 后端 DELETE 端点存在且返回 success', /app\.delete\('\/:\id'/.test(routeSrc) && /app\.delete\('\/:\id'[\s\S]{0,300}?return success\(c\)/.test(routeSrc))

group('C AC2 两类条目的确认文案差异')

check('★ 人工新建条目 ⇒ 提示「删除后不再出现，重拆不会自动重建」',
  pageSrc.includes('删除后不再出现，重拆不会自动重建'))
check('★ 拆解自动产出的条目 ⇒ 提示「该角色由拆解自动生成，重跑整集拆解后可能再次出现」',
  pageSrc.includes('该角色由拆解自动生成，重跑整集拆解后可能再次出现'))
check('★ 两类判定用【人工条目标记】区分（sort_order = MANUAL_CHARACTER_SORT_ORDER）',
  pageSrc.includes('isManuallyCreatedCharacter(c)') && pageSrc.includes("from '~/utils/manual-character-flag'"))
check('★ 标记判定本身: sort_order = -1 ⇒ 人工新建', isManuallyCreatedCharacter({ sort_order: -1 }) === true)
check('★ 标记判定本身: 提取产出的条目（sort_order 为 NULL）⇒ 不是人工新建',
  isManuallyCreatedCharacter({ sort_order: null }) === false)

group('D AC4 边界')

check('★ 不改软删语义（仍只写 deleted_at）',
  /app\.delete\('\/:\id'[\s\S]{0,400}?set\(\{ deletedAt: now\(\) \}\)/.test(routeSrc))
check('不改拆解提取规则(006/008)', !read('backend/src/agents/tools/extract-tools.ts').includes('msg-20261214-012'))
check('不改角色绑定闸门(007)', !read('backend/src/utils/shot-visibility.ts').includes('msg-20261214-012'))
check('不改 video_prompt 文本(009)',
  !read('backend/src/prompt-templates/minimax-h3.ts').includes('msg-20261214-012')
  && !read('backend/src/prompt-templates/general.ts').includes('msg-20261214-012'))
check('不改 image_prompt 组装与参考图选取(010)',
  !read('backend/src/utils/shot-physical-forms.ts').includes('msg-20261214-012')
  && !read('frontend/app/utils/shot-physical-forms.ts').includes('msg-20261214-012'))
check('★ 不改创建角色端点的既有判定语义(011)',
  !read('backend/src/utils/character-create-policy.ts').includes('msg-20261214-012')
  && routeSrc.includes('decideCharacterCreate({'))
check('不改生图模型与参数（删除不触发生图）',
  !/generateImage|generateVoiceSample|aiConfig/i.test(pageSrc.slice(pageSrc.indexOf('async function askDeleteChar'), pageSrc.indexOf('async function askDeleteChar') + 1200)))
check('★ 不改 DB schema', !/is_manual|manual_character|manually_created/i.test(read('backend/src/db/schema.ts')))
check('不动扣费入口（删除零扣费）', !/charge|credit|payment|billing/i.test(read('backend/src/routes/characters.ts').slice(0, 400)))

console.log(`\n断言组 (msg-20261214-012 角色删除入口 + characters 路由写入口径守卫): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
