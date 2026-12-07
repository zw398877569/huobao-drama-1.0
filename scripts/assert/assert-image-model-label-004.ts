// ★ qa-20261207-004 离线断言脚本 (可复跑):
//   npx tsx scripts/assert/assert-image-model-label-004.ts
//   ★ 纯函数断言 + 源码静态核对: 不连数据库 / 不发任何 HTTP / 不生图·生视频·配音。零扣费。
/**
 * 【覆盖】
 *   AC1  选中任意非第一项 ⇒ 按钮显示所选模型名 (不再恒为清单第一个)
 *   AC2  角色/场景/道具/镜头/宫格 五个按钮同口径
 *   AC3  未显式选择时的显示与改动前逐字一致 (imageDefaultTag / lockedImageConfigLabel 口径不动)
 *   AC4  边界: 多模型配置 / 复合值没有 model 后缀 / 空值 / 找不到配置 / 已停用配置
 *   AC5  零后端改动、提交值格式一字不改、显示文案不进提交值
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { imageModelLabel } from '../../frontend/app/utils/image-model-label.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (rel: string) => readFileSync(resolve(ROOT, rel), 'utf8')

const PAGE = 'frontend/app/pages/drama/[id]/episode/[episodeNumber].vue'
const pageSrc = read(PAGE)

// ★ 生产真实形状: ai_service_configs id=7『Nano Banana 推荐-图片』的 10 个模型
const NB_MODELS = [
  'nano-banana-fast', 'nano-banana-2', 'nano-banana-2-cl', 'nano-banana-2-2k-cl', 'nano-banana-2-4k-cl',
  'nano-banana-pro', 'nano-banana-pro-vt', 'nano-banana-pro-cl', 'nano-banana-pro-vip', 'nano-banana-pro-4k-vip'
]
const CFG7 = { id: 7, name: 'Nano Banana 推荐-图片', provider: 'nano-banana', model: JSON.stringify(NB_MODELS), is_active: 1 }
const CFG7_ARR = { id: 7, name: 'Nano Banana 推荐-图片', provider: 'nano-banana', model: NB_MODELS, is_active: 1 }
const CFG7_OFF = { ...CFG7, is_active: 0 }
const CFG_GRSAI = { id: 1, name: 'GRSAI 推荐-图片', provider: 'grsai', model: JSON.stringify(['gpt-image-2', 'gpt-image-2.5']), is_active: 1 }

group('A 标签 = 所选模型 (AC1, 纯函数)')
check('A1 选 nano-banana-pro ⇒ 显示 nano-banana-pro (不是清单第一个)',
  imageModelLabel('7:nano-banana-pro', [CFG7]) === 'nano-banana-pro')
check('A2 选 nano-banana-2-4k-cl ⇒ 显示所选',
  imageModelLabel('7:nano-banana-2-4k-cl', [CFG7]) === 'nano-banana-2-4k-cl')
check('A3 选清单第一个 ⇒ 仍显示第一个',
  imageModelLabel('7:nano-banana-fast', [CFG7]) === 'nano-banana-fast')
check('A4 cfg.model 是数组形状时同样取所选',
  imageModelLabel('7:nano-banana-pro', [CFG7_ARR]) === 'nano-banana-pro')
check('A5 另一配置 (grsai) 选第二个 ⇒ 显示 gpt-image-2.5',
  imageModelLabel('1:gpt-image-2.5', [CFG_GRSAI, CFG7]) === 'gpt-image-2.5')
check('A6 十项里任意一项都按所选显示 (逐项扫)',
  NB_MODELS.every(m => imageModelLabel(`7:${m}`, [CFG7]) === m))

group('B 边界 (AC4)')
check('B1 复合值没有 model 后缀 (旧格式 "7") ⇒ 空串 ⇒ 调用方回落「未配置」(与改动前逐字一致)',
  imageModelLabel('7', [CFG7]) === '')
check('B2 空值 (null / undefined / "" / 空白) ⇒ 空串 ⇒ 调用方走 imageDefaultTag / lockedImageConfigLabel 口径',
  imageModelLabel(null, [CFG7]) === '' && imageModelLabel(undefined, [CFG7]) === ''
  && imageModelLabel('', [CFG7]) === '' && imageModelLabel('   ', [CFG7]) === '')
check('B3 找不到配置 ("99:x") ⇒ 空串 ⇒ 「未配置」',
  imageModelLabel('99:nano-banana-pro', [CFG7]) === '')
check('B4 id 不是数字 ("abc:x") ⇒ 空串',
  imageModelLabel('abc:nano-banana-pro', [CFG7]) === '')
check('B5 已停用配置 (is_active=0) ⇒ 仍显示所选模型 (改动前也不看 is_active, 口径不动)',
  imageModelLabel('7:nano-banana-pro', [CFG7_OFF]) === 'nano-banana-pro')
check('B6 有 ":" 但 model 段为空 ("7:") ⇒ 回落该 config 清单第一个模型 (与改动前逐字一致)',
  imageModelLabel('7:', [CFG7]) === 'nano-banana-fast')
check('B7 cfg 没有模型名 (model 段为空) ⇒ 回落 cfg.name',
  imageModelLabel('8:', [{ id: 8, name: '某配置', provider: 'p', model: '[]' }]) === '某配置')
check('B8 cfg 没有 name 也没有模型 (model 段为空) ⇒ 空串',
  imageModelLabel('8:', [{ id: 8, model: '[]' }]) === '')
check('B9 stored 的 model 已不在 config 清单里 (陈旧值) ⇒ 仍显示 stored 的 model (后端就是按它跑)',
  imageModelLabel('7:已下线的模型', [CFG7]) === '已下线的模型')

group('C 接线 (AC2 / AC3 / AC5)')
check('C1 页面两个标签 computed 都走 imageModelLabel 纯函数',
  (pageSrc.match(/imageModelLabel\(stored, imageConfigs\.value\)/g) || []).length === 2)
check('C2 页面不再有「取 config 清单第一个模型当显示」的老逻辑 (modelStr 已清零)',
  !pageSrc.includes('modelStr'))
check('C3 未显式选择时的回落分支逐字未动 (两处都是 imageDefaultTag / lockedImageConfigLabel)',
  (pageSrc.match(/globalDefaults\.value\.image \? imageDefaultTag\.value : \(lockedImageConfigLabel\.value \|\| '未配置'\)/g) || []).length === 2)
check('C4 imageDefaultTag / lockedImageConfigLabel 的定义一字未动',
  pageSrc.includes("const imageDefaultTag = computed(() =>\n  globalDefaults.value.image?.model ? `默认: ${globalDefaults.value.image.model}` : '默认')")
  && read('frontend/app/composables/useConfigLoading.ts').includes("const lockedImageConfigLabel = computed(() => configLabel(imageConfigs.value.find(c => c.id === lockedImageConfigId.value)))"))
check('C5 五个图片模型按钮同口径 (角色/场景/道具/镜头 = currentModelLabel, 宫格 = gridModelLabel)',
  (pageSrc.match(/\{\{ currentModelLabel \}\}/g) || []).length === 4
  && (pageSrc.match(/\{\{ gridModelLabel \}\}/g) || []).length === 1)
check('C6 提交值格式未改 (ModelSelector 提交 opt.value = "configId:modelName", 展示用 opt.label)',
  read('frontend/app/composables/useConfigLoading.ts').includes('value: `${c.id}:${m}`')
  && read('frontend/app/components/ModelSelector.vue').includes('@click="select(opt.value)"')
  && read('frontend/app/components/ModelSelector.vue').includes('{{ opt.label }}'))
check('C7 页面 import 走纯函数 (不是复制一份逻辑)',
  pageSrc.includes("import { imageModelLabel } from '~/utils/image-model-label'"))
check('C8 parseModelValue 的拆法未动 (后端契约口径)',
  read('frontend/app/composables/useConfigLoading.ts').includes("if (!value || !value.includes(':')) return null")
  && read('frontend/app/composables/useConfigLoading.ts').includes("const [idStr] = value.split(':')"))

group('D do_not_touch')
const fixCommit = execSync('git log --format=%H --diff-filter=A -1 -- frontend/app/utils/image-model-label.ts', { cwd: ROOT }).toString().trim()
if (fixCommit) {
  const base = execSync(`git rev-parse ${fixCommit}^`, { cwd: ROOT }).toString().trim()
  const backendDiff = execSync(`git diff --name-only ${base}..${fixCommit} -- backend/`, { cwd: ROOT }).toString().trim()
  check('AC5 零后端改动', backendDiff === '', backendDiff)
  const selectorDiff = execSync(`git diff --name-only ${base}..${fixCommit} -- frontend/app/components/ModelSelector.vue frontend/app/composables/useConfigLoading.ts`, { cwd: ROOT }).toString().trim()
  check('do_not_touch: ModelSelector 组件行为 / useConfigLoading 选项构造未动', selectorDiff === '', selectorDiff)
} else {
  console.log('  · (未找到本单 commit —— 两条 commit 对比断言待 commit 后复跑才判定)')
}
check('do_not_touch: 024 的 19 个画风预设未动',
  read('backend/src/utils/visual-style-prompt.ts').includes('shaw'))

group('E 自检')
const self = readFileSync(fileURLToPath(import.meta.url), 'utf8')
const selfCode = self.split('// ── E 自检')[0].split('\n')
  .filter(l => { const t = l.trim(); return !t.startsWith('//') && !t.startsWith('*') && !t.startsWith('/*') })
  .join('\n')
check('本脚本零 HTTP (不发任何网络请求)',
  !/\$fetch\s*\(/.test(selfCode) && !/(?<![$\w])fetch\s*\(/.test(selfCode) && !/axios\.\w+\s*\(/.test(selfCode))
check('本脚本零扣费 (无生图/生视频/配音调用)',
  !/(generateImage|generateVideo|synthesize|doTTS)\s*\(/.test(selfCode))
check('本脚本不依赖工作树状态 (git 类断言只用 commit 对比)',
  !/git diff --name-only HEAD/.test(selfCode) && !/git status --porcelain/.test(selfCode))

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
