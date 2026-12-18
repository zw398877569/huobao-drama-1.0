// ★ msg-20261218-020 离线断言脚本 (可复跑):
//   cd backend && npx tsx ../scripts/assert/assert-video-style-token-20261218-020.ts [输出文件]
//   ★ 纯函数 + 静态源码核对: 不连数据库 / 不调 LLM / 不发任何请求。零扣费。
//
// 【覆盖】
//   AC1 画风 token 同源同值 (与出图请求逐字相同)
//   AC2 画风 token 位于提示词最前面 (在三大段之前)
//   AC3 H3 官方结构完整保留 (段不丢 / 不重排 / 正文逐字不动)
//   AC4 图片链路零变化 (新模块零 import + 图片链路文件不引用它)
//   AC5 不误伤 (style 为空 / prompt 为空 / 幂等 / 纯函数)
//   AC8 工作流与配置零改动 (新模块不含工作流/档位字样; 注入点只有一处)
//
// 【数据】
//   fixtures/video-style-token-020-ep43-shot4.json = 生产只读快照:
//   drama 36《画皮-百炼》style=shaw / ep43 镜4 (id=1480) 的真实出图 prompt
//   + 存库 video_prompt + 2026-12-18 19:40 真实发给 video provider 的 prompt (改动前)
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  composeFinalImagePrompt,
  resolveVisualStyle,
  splitStyleTokens,
} from '../../backend/src/utils/visual-style-prompt.ts'
import { composeStyleTokenString, prependVideoStyleTokens } from '../../backend/src/utils/video-style-token.ts'

let pass = 0
let fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}
function group(name: string) { console.log(`\n[${name}]`) }

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
const fx = JSON.parse(readFileSync(`${here}fixtures/video-style-token-020-ep43-shot4.json`, 'utf8'))
const readSrc = (rel: string) => readFileSync(`${repoRoot}${rel}`, 'utf8')

// ★ 本单视频侧取 token 的口径 = 出图侧那一套 (resolveVisualStyle(...).shotTokens 拆逗号再 ', ' 拼回)
const videoTokens = splitStyleTokens(resolveVisualStyle(fx.drama_style).shotTokens)
const videoTokenString = composeStyleTokenString(videoTokens)
const imageTokenString = composeFinalImagePrompt({ style: fx.drama_style, assetKind: 'shot', subject: '__SUBJECT__' }).tokens.join(', ')
const headersOf = (t: string) => (t.match(/^[a-z_]+:/gm) || [])
const H3_SECTIONS = ['subject_definitions:', 'detailed_description:', 'overall_soundscape:', 'non_diegetic_music:']

// ══════════════════════════════════════════════════════════════════════
group('AC1 画风 token 同源同值 (与出图请求逐字相同)')
check('视频侧 token 串 == 出图侧 token 串', videoTokenString === imageTokenString, { videoTokenString, imageTokenString })
check('== 画风预设 shotTokens (逐字, 未被改写)', videoTokenString === resolveVisualStyle(fx.drama_style).shotTokens)
check('真实出图 prompt 以同一串开头 (逐字比对)', fx.image_prompt.startsWith(videoTokenString))
check('画风 token 非空', videoTokenString.length > 0, videoTokenString.length)
check('真实出图 prompt 里画风 token 只在第 0 位出现一次', fx.image_prompt.indexOf(videoTokenString) === 0)

// ══════════════════════════════════════════════════════════════════════
group('AC2 画风 token 位于提示词最前面')
const out = prependVideoStyleTokens({ prompt: fx.before_request_prompt, styleTokens: videoTokens })
check('已前置', out.applied === true, out.reason)
check('提示词第 0 位就是画风 token', out.prompt.startsWith(videoTokenString))
check('画风 token 结束位置 < 第一个段头位置', out.prompt.indexOf('subject_definitions:') > videoTokenString.length)
for (const h of headersOf(fx.before_request_prompt)) {
  check(`段头 ${h} 排在画风 token 之后`, out.prompt.indexOf(h) > videoTokenString.length)
}
check('与出图侧同一位置 (都是第 0 位)', fx.image_prompt.indexOf(videoTokenString) === 0 && out.prompt.indexOf(videoTokenString) === 0)

// ══════════════════════════════════════════════════════════════════════
group('AC3 H3 官方结构完整保留 (段不丢 / 不重排 / 正文逐字不动)')
check('段头序列逐字不变 (顺序 + 次数)',
  JSON.stringify(headersOf(out.prompt)) === JSON.stringify(headersOf(fx.before_request_prompt)),
  { before: headersOf(fx.before_request_prompt), after: headersOf(out.prompt) })
check('段正文逐字不动 (只多了前缀)', out.prompt.slice(videoTokenString.length + 1) === fx.before_request_prompt)
for (const h of H3_SECTIONS) check(`必填段仍在: ${h}`, out.prompt.includes(h))
const generalPrompt = 'integrated_multimodal_description:\nA narrow alley at night.\n\nsummary:\nA woman walks away.'
const generalOut = prependVideoStyleTokens({ prompt: generalPrompt, styleTokens: videoTokens })
check('general 模板: 段头顺序不变', JSON.stringify(headersOf(generalOut.prompt)) === JSON.stringify(headersOf(generalPrompt)))
check('general 模板: 正文逐字不动', generalOut.prompt.slice(videoTokenString.length + 1) === generalPrompt)
check('general 模板: integrated_multimodal_description 排在画风 token 之后',
  generalOut.prompt.indexOf('integrated_multimodal_description:') > videoTokenString.length)

// ══════════════════════════════════════════════════════════════════════
group('AC4 图片链路零变化')
const tokenSrc = readSrc('backend/src/utils/video-style-token.ts')
check('新模块零 import (纯函数, 不牵库/网络)', !/^\s*import\s/m.test(tokenSrc))
check('新模块不含 db / fetch / 网络调用', !/\b(fetch|db\.|drizzle|http)\b/.test(tokenSrc))
check('图片链路 routes/images.ts 未引用新模块', !readSrc('backend/src/routes/images.ts').includes('video-style-token'))
check('图片链路 utils/prompt-sanitizer.ts 未引用新模块', !readSrc('backend/src/utils/prompt-sanitizer.ts').includes('video-style-token'))
check('画风预设表 visual-style-prompt.ts 未被本单牵动', !readSrc('backend/src/utils/visual-style-prompt.ts').includes('video-style-token'))
check('出图侧最终 prompt 仍以同一串画风 token 开头',
  composeFinalImagePrompt({ style: fx.drama_style, assetKind: 'shot', subject: '__SUBJECT__' }).prompt.startsWith(videoTokenString))

// ══════════════════════════════════════════════════════════════════════
group('AC5 不误伤 (空画风 / 空提示词 / 幂等 / 纯函数)')
const P = fx.before_request_prompt
const noStyle = prependVideoStyleTokens({ prompt: P, styleTokens: [] })
check('没设画风 (tokens 为空) ⇒ 不注入', noStyle.applied === false && noStyle.prompt === P, noStyle.reason)
const blankTokens = prependVideoStyleTokens({ prompt: P, styleTokens: ['', '   '] })
check('tokens 全是空白 ⇒ 不注入', blankTokens.applied === false && blankTokens.prompt === P)
const emptyPrompt = prependVideoStyleTokens({ prompt: '', styleTokens: videoTokens })
check('提示词为空 ⇒ 不注入且不抛异常', emptyPrompt.applied === false && emptyPrompt.prompt === '')
const again = prependVideoStyleTokens({ prompt: out.prompt, styleTokens: videoTokens })
check('幂等: 已前置过 ⇒ 不重复加', again.applied === false && again.prompt === out.prompt, again.reason)
const r1 = prependVideoStyleTokens({ prompt: P, styleTokens: videoTokens })
const r2 = prependVideoStyleTokens({ prompt: P, styleTokens: videoTokens })
check('纯函数: 同输入两次调用结果一致 (无副作用)', r1.prompt === r2.prompt)
check('空 token 列表拼出来是空串', composeStyleTokenString([]) === '')

// ══════════════════════════════════════════════════════════════════════
group('AC8 工作流与配置零改动')
check('新模块不含工作流/档位/模型选择字样', !/(workflow|autodl|tier|档位|极速|画质|model)/i.test(tokenSrc))
const videoSrc = readSrc('backend/src/services/video-generation.ts')
check('视频链路注入点只有一处 (prependVideoStyleTokens 调用 1 次)',
  (videoSrc.match(/prependVideoStyleTokens\(/g) || []).length === 1)
const addedBlock = (videoSrc.split('★ msg-20261218-020: 生视频请求前置剧集画风 token (让成片画风与出图对齐)')[1] || '').split('const { url, method')[0]
check('本单新增代码块里没有工作流/档位字样', !/(workflow|autodl|tier|档位|极速|画质)/i.test(addedBlock))

// ★ 交付用: 把【最终发给 video provider 的那条 prompt】落盘 (供交付说明贴原文)
const outFile = process.argv[2]
if (outFile) {
  writeFileSync(outFile, out.prompt)
  console.log(`\n[产出] 最终 prompt 已写入 ${outFile} (${out.prompt.length} 字符; 画风 token ${videoTokenString.length} 字符 @ 位置 0)`)
}

console.log(`\n断言组 (msg-20261218-020 生视频请求前置剧集画风 token): ${pass} 通过 / ${fail} 失败`)
if (fail > 0) process.exit(1)
