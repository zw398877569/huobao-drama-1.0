// ★ [piweb] msg-20261223-002 离线断言
//   cd backend && npx tsx ../scripts/assert/assert-grsai-video-adapter-20261223-002.ts
//
// 接入 Grsai 视频（wan-3.0 / happywan）—— 用户拍板：① 帧模式优先（方案A）② 分辨率按 provider 分流 ③ base64 可接受
// 本脚本守:
//   A 提交请求形状：POST {base}/v1/api/generate + Bearer + model/prompt/aspectRatio/resolution/duration/replyType=async
//   B 帧模式（方案A）：firstFrame/lastFrame 传给 body；**不传 images/audios**（文档互斥）
//   C 时长 clamp（wan-3.0 ≤30 / happywan ≤45，下限 2）；分辨率归一化只认 480p/720p/1080p
//   D 轮询：GET {base}/v1/api/result?id=...；状态映射 running→processing / succeeded→completed / violation|failed→failed
//   E registry 注册 + 既有 provider 解析不变（零回归）
//   F 前端：provider 预设 + 模型标签 + 分辨率按 provider 分流（autodl 分支不变）
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { GrsaiVideoAdapter } from '../../backend/src/services/adapters/grsai-video.ts'
import { getVideoAdapter } from '../../backend/src/services/adapters/registry.ts'
import { resolveVideoResolutionTiers } from '../../frontend/app/utils/video-resolution-by-provider.ts'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const read = (p: string) => readFileSync(resolve(ROOT, p), 'utf8')

let pass = 0, fail = 0
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✓ ${name}`) }
  else { fail++; console.log(`  ✗ ${name}`, extra !== undefined ? JSON.stringify(extra) : '') }
}

const cfg = { provider: 'grsai', baseUrl: 'https://grsai.dakka.com.cn/v1', apiKey: 'sk-test', model: 'wan-3.0' } as any
const A = new GrsaiVideoAdapter()

console.log('[A 提交请求形状]')
{
  const req = A.buildGenerateRequest(cfg, {
    id: 1, model: 'wan-3.0', prompt: '刀光一闪', duration: 6, aspectRatio: '9:16', resolution: '720p',
    referenceMode: 'first_last', firstFrameUrl: 'data:image/png;base64,AAA', lastFrameUrl: 'data:image/png;base64,BBB',
  } as any)
  check('★ URL = {base}/v1/api/generate', req.url === 'https://grsai.dakka.com.cn/v1/api/generate', req.url)
  check('★ Bearer 鉴权', req.headers.Authorization === 'Bearer sk-test')
  check('replyType=async（异步轮询）', req.body.replyType === 'async')
  check('model/prompt/aspectRatio/resolution/duration 齐', req.body.model === 'wan-3.0' && req.body.prompt === '刀光一闪' && req.body.aspectRatio === '9:16' && req.body.resolution === '720p' && req.body.duration === 6, req.body)
}

console.log('\n[B 帧模式（方案A）+ 互斥]')
{
  const req = A.buildGenerateRequest(cfg, {
    id: 2, prompt: 'p', duration: 5, resolution: '720p', referenceMode: 'first_last',
    firstFrameUrl: 'F', lastFrameUrl: 'L',
    referenceImageUrls: JSON.stringify(['R1', 'R2']), audioUrls: ['A1'],
  } as any)
  check('★ firstFrame/lastFrame 都传了', req.body.firstFrame === 'F' && req.body.lastFrame === 'L')
  check('★ 不传 images（与帧互斥）', req.body.images === undefined)
  check('★ 不传 audios（与帧互斥）', req.body.audios === undefined)
  check('★ 不传 referenceImageUrls 里的参考图', !JSON.stringify(req.body).includes('R1'))
  const single = A.buildGenerateRequest(cfg, { id: 3, prompt: 'p', referenceMode: 'single', imageUrl: 'IMG' } as any)
  check('single（静镜）→ 只传 firstFrame', single.body.firstFrame === 'IMG' && single.body.lastFrame === undefined)
}

console.log('\n[C 时长 / 分辨率 归一化]')
{
  const long = A.buildGenerateRequest(cfg, { id: 4, prompt: 'p', duration: 60 } as any)
  check('wan-3.0 时长上限 30', long.body.duration === 30, long.body.duration)
  const hw = A.buildGenerateRequest({ ...cfg, model: 'happywan' } as any, { id: 5, prompt: 'p', model: 'happywan', duration: 40 } as any)
  check('happywan 时长上限 45（40 保留）', hw.body.duration === 40, hw.body.duration)
  // duration=0/缺省 → 默认 5（与既有 adapter 同口径）；duration=1 → 抬到下限 2
  check('缺省/0 时长 → 默认 5', A.buildGenerateRequest(cfg, { id: 6, prompt: 'p', duration: 0 } as any).body.duration === 5)
  check('时长下限 2（1 → 2）', A.buildGenerateRequest(cfg, { id: 6, prompt: 'p', duration: 1 } as any).body.duration === 2)
  check('未知分辨率回落 720p', A.buildGenerateRequest(cfg, { id: 7, prompt: 'p', resolution: '768p竖' } as any).body.resolution === '720p')
  check('1080p 保留', A.buildGenerateRequest(cfg, { id: 8, prompt: 'p', resolution: '1080p' } as any).body.resolution === '1080p')
}

console.log('\n[D 轮询与状态映射]')
{
  const poll = A.buildPollRequest(cfg, '', '14-abc')
  check('★ GET {base}/v1/api/result?id=<id>', poll.method === 'GET' && poll.url === 'https://grsai.dakka.com.cn/v1/api/result?id=14-abc', poll.url)
  check('轮询也带 Bearer', poll.headers.Authorization === 'Bearer sk-test')
  check('running → processing', A.parsePollResponse({ status: 'running' }).status === 'processing')
  const ok = A.parsePollResponse({ id: 'x', status: 'succeeded', results: [{ url: 'https://v.mp4' }] })
  check('★ succeeded → completed + videoUrl', ok.status === 'completed' && ok.videoUrl === 'https://v.mp4', ok)
  check('violation → failed（内容违规）', A.parsePollResponse({ status: 'violation' }).status === 'failed')
  check('failed → failed', A.parsePollResponse({ status: 'failed', error: 'boom' }).status === 'failed')
  check('succeeded 但无 url → failed（不静默成功）', A.parsePollResponse({ status: 'succeeded', results: [] }).status === 'failed')
}

console.log('\n[E registry 与零回归]')
{
  check('★ 注册表能取到 grsai 视频 adapter', getVideoAdapter('grsai') instanceof GrsaiVideoAdapter)
  check('既有 provider 解析不变（autodl-comfyui 仍是原 adapter）', getVideoAdapter('autodl-comfyui').provider === 'autodl-comfyui')
  check('未知 provider 仍回落 minimax（老行为）', getVideoAdapter('xxx-unknown').provider === 'minimax')
}

console.log('\n[F 前端接线]')
{
  const S = read('frontend/app/composables/useSettingsAi.ts')
  check('★ 视频 provider 预设加了 grsai（含 wan-3.0/happywan）', /grsai: \{ label: 'Grsai 视频推荐'[^}]*models: \['wan-3\.0', 'happywan'\]/.test(S))
  check('★ 模型标签按 provider=grsai 走专用表', /GRSAI_VIDEO_MODEL_LABELS\[id\]/.test(S))
  const r1 = resolveVideoResolutionTiers({ provider: 'grsai', autodl: { tiers: ['768p竖'] } })
  check('★ grsai → 480p/720p/1080p（默认 720p）', JSON.stringify(r1.tiers) === JSON.stringify(['480p', '720p', '1080p']) && r1.defaultTier === '720p', r1)
  const r2 = resolveVideoResolutionTiers({ provider: 'autodl-comfyui', autodl: { tiers: ['480p竖', '768p竖'], defaultTier: '768p竖' } })
  check('★ autodl 分支不变（原样返回）', JSON.stringify(r2.tiers) === JSON.stringify(['480p竖', '768p竖']) && r2.defaultTier === '768p竖', r2)
  const V = read('frontend/app/components/BatchVideoConfirmDialog.vue')
  check('弹窗分辨率走分流', /resolveVideoResolutionTiers\(\{\s*\n\s*provider: selectedConfig\.value\?\.provider/.test(V))
  // ★ msg-20261223-003: 工具栏（单镜生成那条）也要分流 —— 实测选了 wan-3.0 后没有分辨率下拉
  const PAGE = read('frontend/app/pages/drama/[id]/episode/[episodeNumber].vue')
  check('★ 工具栏有 currentVideoProvider', /const currentVideoProvider = computed<string>/.test(PAGE))
  check('★ 工具栏档位按 provider 分流', /const resolved = resolveVideoResolutionTiers\(\{\s*\n\s*provider,\s*\n\s*autodl: \(provider === 'autodl-comfyui'/.test(PAGE))
  check('★ autodl 仍走原档位表（判断条件里显式限定 provider）', /autodl: \(provider === 'autodl-comfyui' && wf\) \? \(autodlResolutionTiers\.value\[wf\] \|\| null\) : null/.test(PAGE))
  check('非 autodl 时不套 autodl 的档位文案', /currentVideoProvider === 'autodl-comfyui' \? resolutionTierLabel\(t, currentVideoWorkflowId\) : t/.test(PAGE))
  check('默认档同步也走分流（保留用户显式选择）', /if \(!videoResolutionTier\.value \|\| !resolved\.tiers\.includes\(videoResolutionTier\.value\)\)/.test(PAGE))
}

console.log(`\n${fail === 0 ? '✅' : '❌'} ${pass} passed, ${fail} failed`)
if (fail > 0) process.exit(1)
