const BASE = '/api/v1'

async function req<T = any>(method: string, path: string, body?: any): Promise<T> {
  const opts: RequestInit = { method, headers: { 'Content-Type': 'application/json' } }
  if (body) opts.body = JSON.stringify(body)

  const start = performance.now()

  try {
    const resp = await fetch(`${BASE}${path}`, opts)
    const json = await resp.json()
    const ms = Math.round(performance.now() - start)

    if (!resp.ok || (json.code && json.code >= 400)) {
      throw new Error(json.message || `${resp.status}`)
    }

    return json.data ?? json
  } catch (err: any) {
    // 2026-10-13 sprint 43 FIX-053-DELETE-FEEDBACK (QA msg-20261013-053 P1): 全局 console.error
    //   caller 仍 throw 让 try/catch 处理 (toast.error 兜底), 但 console 调试可见
    // 2026-10-13 sprint 43 FIX-053-DELETE-FEEDBACK (QA msg-20261013-053 P1): 全局 console.error
    //   caller 仍 throw 让 try/catch 处理 (toast.error 兜底), 但 console 调试可见
    console.error('[API]', method, path, err)
    throw err
  }
}

/**
 * ★ Sprint 40 T1 (PM msg-20261112-171): 下载二进制文件 (素材包 ZIP)。
 *   走 fetch 而不是直接 <a download>: 后端可能返回 JSON 错误 (例: 还有镜没合成完),
 *   直接 <a> 会把错误 JSON 当文件下载下来 → 用户一脸懵。
 */
export async function downloadBinaryFile(path: string, fallbackName: string): Promise<void> {
  const resp = await fetch(`${BASE}${path}`)
  const contentType = resp.headers.get('content-type') || ''
  if (!resp.ok || contentType.includes('application/json')) {
    let msg = `下载失败 (${resp.status})`
    try {
      const j: any = await resp.json()
      if (j?.message) msg = j.message
    } catch { /* 不是 JSON → 用默认提示 */ }
    throw new Error(msg)
  }
  const blob = await resp.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fallbackName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 3000)
}

// ★ msg-20261224-007 (AC3): 角色美学选项的单一事实源 (档位表 / 维度映射 / 冲突词 / 最终拼接预览)
export const characterAestheticsAPI = {
  get: (params?: Record<string, any>) => api.get('/character-aesthetics', params),
  // ★ 重新翻译 note (V4: 翻译失败 ⇒ note 整条不生效, 档位 token 不受影响)
  translateNote: (dramaId: number, note: string) => api.post(`/dramas/${dramaId}/character-aesthetic-note/translate`, { note }),
  // ★ msg-20261224-009 (AC6): ★ msg-20261225-019: 用户点一次 ⇒ 产出 12 张实例图 (6 档 × 男女) —— 扣费动作归用户
  generateThumbnails: () => api.post('/character-aesthetics/thumbnails'),
}

export const api = {
  get: <T = any>(p: string, params?: any) => {
    if (params) {
      const qs = new URLSearchParams(params).toString()
      p = `${p}?${qs}`
    }
    return req<T>('GET', p)
  },
  post: <T = any>(p: string, b?: any) => req<T>('POST', p, b),
  put: <T = any>(p: string, b?: any) => req<T>('PUT', p, b),
  del: <T = any>(p: string) => req<T>('DELETE', p),
}

export const dramaAPI = {
  list: () => api.get<{ items: any[] }>('/dramas'),
  get: (id: number) => api.get(`/dramas/${id}`),
  create: (data: any) => api.post('/dramas', data),
  update: (id: number, data: any) => api.put(`/dramas/${id}`, data),
  del: (id: number) => api.del(`/dramas/${id}`),
}

export const episodeAPI = {
  create: (data: any) => api.post('/episodes', data),
  get: (id: number) => api.get(`/episodes/${id}`),
  update: (id: number, data: any) => api.put(`/episodes/${id}`, data),
  // ★ [piweb] msg-20261221-006: 剧本格式化（不改原文，纯规则）—— 预览/应用
  formatScript: (id: number, body: any) => api.post(`/episodes/${id}/format-script`, body),
  // Step 4.E: 智能估算目标时长 (后端 heuristic: drama 平均 prior + 100s fallback)
  estimateTargetDuration: (dramaId: number) => api.post('/episodes/estimate-target-duration', { drama_id: dramaId }),
  characters: (id: number) => api.get(`/episodes/${id}/characters`),
  scenes: (id: number) => api.get(`/episodes/${id}/scenes`),
  props: (id: number) => api.get(`/episodes/${id}/props`),
  storyboards: (id: number) => api.get(`/episodes/${id}/storyboards`),
  pipelineStatus: (id: number) => api.get(`/episodes/${id}/pipeline-status`),
  // ★ Sprint 26 Task B: 删除前的规模统计 (确认框显示 N 分镜 / M 图 / K 视频)
  stats: (id: number) => api.get(`/episodes/${id}/stats`),
  // ★ Sprint 47 单 189 (PM msg-20261115-189): 给已有剧集补齐本镜剧情目的
  //   (来源 = episodes.planning_data 里 planner 的 intent_function, 零 LLM 成本)
  backfillDramaticFunction: (id: number, opts?: { overwrite?: boolean }) =>
    api.post(`/episodes/${id}/backfill-dramatic-function`, opts || {}),
  // ★ Sprint 26 Task B: 剧集软删 (后端只打 deleted_at 标记, 数据保留)
  //   ★ 修: 原来写成 api.delete(...) → 封装里根本没有 delete 方法 (只有 api.del)
  //     → 压缩后报 "t.delete is not a function" → 删除功能完全不可用。
  //     项目里其它删除 (dramas / storyboards / ai-configs / agent-configs / skills) 全部用 api.del, 这里跟齐。
  del: (id: number) => api.del(`/episodes/${id}`),
}

export const storyboardAPI = {
  create: (data: any) => api.post('/storyboards', data),
  get: (id: number) => api.get(`/storyboards/${id}`),
  update: (id: number, data: any) => api.put(`/storyboards/${id}`, data),
  // ★ Sprint 41 T2: body 里带 batch_attempt / batch_retry_delay_ms → 后端记进 flow-log
  generateTTS: (id: number, body?: any) => api.post(`/storyboards/${id}/generate-tts`, body || {}),
  // Sprint 18: 台词编辑弹窗的实时解析预览 (纯只读, 后端解析, 前端不自己解析)
  previewDialogue: (id: number, body: { dialogue: string }) => api.post(`/storyboards/${id}/preview-dialogue`, body),
  analyzeIntention: (id: number) => api.post(`/storyboards/${id}/analyze-intention`),
  // ★ Sprint 48 T5: 拆镜后异步配音的状态查询 (进行中/完成/失败)
  ttsStatus: (ids: number[]) => api.get('/storyboards/tts-status', { ids: ids.join(',') }),
  evaluate: (id: number) => api.post(`/storyboards/${id}/evaluate`),
  retake: (id: number, body: { dimension: string; user_note?: string }) => api.post(`/storyboards/${id}/retake`, body),
  // ★ Sprint 47 T7 (PM msg-20261115-188): 拆分超长镜 (单镜上限 12 秒)
  split: (id: number) => api.post(`/storyboards/${id}/split`, {}),
  del: (id: number) => api.del(`/storyboards/${id}`),
}

export const characterAPI = {
  get: (id: number) => api.get(`/characters/${id}`),
  update: (id: number, data: any) => api.put(`/characters/${id}`, data),
  // ★ msg-20261214-011 (AC1): 人工创建角色条目（角色行 + 绑本集）—— 同名冲突由后端返回 409 + 明确说明
  create: (data: any) => api.post('/characters', data),
  // ★ msg-20261214-012 (AC1): 删除角色（软删: 只写 deleted_at, 数据保留可恢复）
  remove: (id: number) => api.del(`/characters/${id}`),
  // ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数 (音量/音高/语速/声音修饰)
  //   GET → { params (已存), derived (按角色特征自动推导的建议值) }
  voiceParams: (id: number) => api.get(`/characters/${id}/voice-params`),
  //   PUT params 传空对象 = 清空 = 回到"不配置" (主链路请求体逐字保持现状)
  saveVoiceParams: (id: number, params: any) => api.put(`/characters/${id}/voice-params`, { params }),
  //   为整个 drama 的角色批量按特征推导并落库
  deriveVoiceParams: (dramaId: number) => api.post(`/dramas/${dramaId}/characters/voice-params/derive`),
  // ★ msg-20260729-026: 试听请求带【本集所选音频模型】（model 缺省 = 不传 ⇒ 请求体与改动前逐字一致）
  voiceSample: (id: number, episodeId: number, model?: string | null) => api.post(`/characters/${id}/generate-voice-sample`, { episode_id: episodeId, model: model || undefined }),
  generateImage: (id: number, episodeId: number, configId?: number | string | null) => api.post(`/characters/${id}/generate-image`, { episode_id: episodeId, config_id: configId }),
  // ★ msg-20261210-042: 生成【面部三视图】(独立一张, 以全身立绘为参考 ⇒ 同一个人)
  generateFaceSheet: (id: number, episodeId: number, configId?: number | string | null) => api.post(`/characters/${id}/generate-face-sheet`, { episode_id: episodeId, config_id: configId }),
  batchImages: (ids: number[], episodeId: number, configId?: number | string | null) => api.post('/characters/batch-generate-images', { character_ids: ids, episode_id: episodeId, config_id: configId }),
}

export const sceneAPI = {
  generateImage: (id: number, episodeId: number, configId?: number | string | null) => api.post(`/scenes/${id}/generate-image`, { episode_id: episodeId, config_id: configId }),
}

export const propsAPI = {
  generateImage: (id: number, episodeId: number, configId?: number | string | null) => api.post(`/props/${id}/generate-image`, { episode_id: episodeId, config_id: configId }),
}

/**
 * ★ msg-20261208-038: 生图 prompt 覆盖层 (角色 / 道具 / 场景 三类)
 *   · get   → 上次实际送模型的 prompt + 当前生效的主体描述 + 三段拆分
 *   · save  → 只写覆盖层 (【绝不】触发生成 —— 生成扣费只由用户点『重新生成』触发)
 *   · clear → 清空覆盖层 (恢复默认)
 */
export const promptOverrideAPI = {
  get: (assetType: 'character' | 'prop' | 'scene', assetId: number) =>
    api.get(`/prompt-overrides/${assetType}/${assetId}`),
  save: (assetType: 'character' | 'prop' | 'scene', assetId: number, body: { subject: string }) =>
    api.put(`/prompt-overrides/${assetType}/${assetId}`, body),
  clear: (assetType: 'character' | 'prop' | 'scene', assetId: number) =>
    api.del(`/prompt-overrides/${assetType}/${assetId}`),
}

export const imageAPI = {
  get: (id: number) => api.get(`/images/${id}`),
  generate: (d: any) => api.post('/images', d),
  // ★ msg-20261224-009: 支持 image_type（角色美学实例图 = 'aesthetic_thumbnail'，画风样例图 = 'style_thumbnail'）
  list: (params?: { drama_id?: number; storyboard_id?: number; episode_id?: number; image_type?: string }) => {
    const query = new URLSearchParams()
    if (params?.drama_id) query.set('drama_id', String(params.drama_id))
    if (params?.storyboard_id) query.set('storyboard_id', String(params.storyboard_id))
    if (params?.image_type) query.set('image_type', String(params.image_type))
    if (params?.episode_id) query.set('episode_id', String(params.episode_id))
    return api.get(`/images${query.size ? `?${query.toString()}` : ''}`)
  },
}
export const gridAPI = {
  prompt: (d: any) => api.post('/grid/prompt', d),
  generate: (d: any) => api.post('/grid/generate', d),
  status: (id: number) => api.get(`/grid/status/${id}`),
  split: (d: any) => api.post('/grid/split', d),
}
export const videoAPI = {
  generate: (d: any) => api.post('/videos', d),
  get: (id: number) => api.get(`/videos/${id}`),
  // ★ msg-20261211-001: 手动『重新查状态』(只查 provider 状态, 不生成、不扣费)
  recheck: (id: number) => api.post(`/videos/${id}/recheck`),
  // 自由创作历史: ?source=free 返回非正式分镜记录 (与正式分镜视频列表隔离)
  listFree: () => api.get('/videos?source=free'),
  // Sprint 14 (PM msg-20261019-074): 按剧集拉视频生成记录, 前端取 fallback_reason 渲染降级 tag
  list: (params: { drama_id?: number | string; storyboard_id?: number | string } = {}) =>
    api.get('/videos?' + new URLSearchParams(params as any).toString()),
}
// 外部 launchd cron 任务监控 — 来自 ~/bin/task-runner.sh 上报
export const cronAPI = {
  list: (params: { date?: string; status?: string; name?: string; limit?: number } = {}) =>
    api.get('/cron/runs?' + new URLSearchParams(params as any).toString()),
  get: (runId: string) => api.get(`/cron/runs/${runId}`),
  // ★ Sprint 57 T2-A: 批量删运行记录 (正式任务名会被后端拒绝)
  deleteRuns: (params: { name: string; from: string; to: string }) =>
    api.del(`/cron/runs?${new URLSearchParams(params as any).toString()}`),
}
// ★ Sprint 43: 各 AutoDL 工作流支持的分辨率档位 (给前端『分辨率』下拉用; 事实来源是后端 adapter)
export const autodlResolutionAPI = {
  list: () => api.get('/videos/autodl-comfyui/resolutions'),
}
// ★ [piweb] msg-20261222-001: AutoDL 工作流目录（定时计划页下拉用它，配置 model 清单不再当唯一来源）
export const autodlWorkflowAPI = {
  list: () => api.get('/videos/autodl-comfyui/workflows'),
}
export const composeAPI = {
  // ★ 单 001 T1: body 可选 { audioOnly: true } = 仅音轨准备 (不传 = 与改动前一致)
  shot: (id: number, body?: any) => api.post(`/compose/storyboards/${id}/compose`, body || {}),
  all: (epId: number, body?: any) => api.post(`/compose/episodes/${epId}/compose-all`, body || {}),
  status: (epId: number) => api.get(`/compose/episodes/${epId}/compose-status`),
}
export const mergeAPI = {
  // ★ Sprint 39 T2 (PM msg-20261111-169): 逐镜缝转场配置 (可选, 不传 = 与改动前一致)
  merge: (epId: number, body?: any) => api.post(`/merge/episodes/${epId}/merge`, body || {}),
  status: (epId: number) => api.get(`/merge/episodes/${epId}/merge`),
  // ★ Sprint 39 T3 (PM msg-20261111-169): 拼接设置 (调色参数等, 后端持久化)
  settings: (epId: number) => api.get(`/merge/episodes/${epId}/merge/settings`),
  // ★ Sprint 40 T2 (PM msg-20261112-171): 只保存拼接设置 (BGM 选择/音量/duck 参数), 不启动拼接
  saveSettings: (epId: number, body: any) => api.post(`/merge/episodes/${epId}/merge/settings`, body || {}),
}

/**
 * ★ Sprint 46 T1 (PM msg-20261115-186): 素材上传 (BGM / 音效 通用)
 *   ★ 不能用 api.post —— 那个封装固定发 JSON; 这里要发 multipart/form-data。
 *   ★ 【不能】手写 Content-Type —— 浏览器要自己带 boundary, 手写会让后端解析失败。
 */
export async function uploadMediaFile(kind: 'bgm' | 'sfx', file: File): Promise<any> {
  const fd = new FormData()
  fd.append('file', file)
  const resp = await fetch(`${BASE}/media-library/upload?kind=${kind}`, { method: 'POST', body: fd })
  let json: any = {}
  try { json = await resp.json() } catch { /* 非 JSON (例如网关错误页) */ }
  if (!resp.ok || (json?.code && json.code >= 400)) {
    throw new Error(json?.message || `上传失败 (${resp.status})`)
  }
  return json?.data ?? json
}

// ★ Sprint 40 T2 (PM msg-20261112-171): 素材库接口 (data/media/bgm, data/media/sfx)
//   ★ Sprint 46 T1: 加 upload (落点跟扫描点一致 → 传完立刻能在下拉里看到)
export const mediaLibraryAPI = {
  list: (kind?: 'bgm' | 'sfx') => api.get('/media-library', kind ? { kind } : undefined),
  upload: (kind: 'bgm' | 'sfx', file: File) => uploadMediaFile(kind, file),
}
export const agentAPI = {
  chat: (type: string, body: { message: string; drama_id: number; episode_id: number }) =>
    api.post(`/agent/${type}/chat`, body),
  // 重新生成本镜头(单镜头增量,不覆盖其他镜头)
  regenerateStoryboard: (storyboardId: number, body: { drama_id: number; episode_id: number }) =>
    api.post(`/agent/storyboard_breaker/storyboard/${storyboardId}`, body),
  // 两阶段分镜拆解 — SSE 流式
  streamPlanning: (body: { drama_id: number; episode_id: number }, onEvent: (event: string, data: any) => void) =>
    new Promise<void>((resolve, reject) => {
      const ctrl = new AbortController()
      const url = `${BASE}/agent/storyboard_breaker/planning`
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      }).then(async (resp) => {
        if (!resp.ok) {
          const text = await resp.text()
          reject(new Error(text || `HTTP ${resp.status}`))
          return
        }
        const reader = resp.body?.getReader()
        if (!reader) { reject(new Error('No body')); return }
        const decoder = new TextDecoder()
        let buffer = ''
        const read = async () => {
          try {
            // event/data 提到 for 外, 让 SSE 末尾没换行的最后一条事件也能 flush
            let event = '', data = ''
            while (true) {
              const { done, value } = await reader.read()
              if (done) break
              buffer += decoder.decode(value, { stream: true })
              const lines = buffer.split('\n')
              buffer = lines.pop() || ''
              for (const line of lines) {
                if (line.startsWith('event:')) event = line.slice(6).trim()
                else if (line.startsWith('data:')) data = line.slice(5).trim()
                else if (line === '') {
                  if (event && data) {
                    try { onEvent(event, JSON.parse(data)) } catch {}
                    event = ''; data = ''
                  }
                }
              }
            }
            // flush remaining (SSE 流末尾没空行终止的最后一条事件)
            if (event && data) { try { onEvent(event, JSON.parse(data)) } catch {} }
            resolve()
          } catch (e: any) {
            if (e.name !== 'AbortError') reject(e)
          }
        }
        void read()
        // expose abort for cancellation — 必须在 .then() 回调里才有 resp
        ;(resp as any)._ctrl = ctrl
      }).catch(reject)
    }),

  // V4 wizard 重进 modal 时恢复 step1/step2/step3 进度 (PM msg-20261010-027 Part B)
  //   GET /api/v1/agent/storyboard_breaker/planning/state?drama_id=X&episode_id=Y
  //   返回 { step1_plan, step2_details, step3_storyboard_ids, current_step }
  planningState: (body: { drama_id: number; episode_id: number }) =>
    api.get('/agent/storyboard_breaker/planning/state', body),  // 直接 body 当 params (URLSearchParams 接受 plain object), 不要 axios-style { params: body } 包装
}

export const aiConfigAPI = {
  list: (t?: string) => api.get(`/ai-configs${t ? `?service_type=${t}` : ''}`),
  create: (d: any) => api.post('/ai-configs', d),
  update: (id: number, d: any) => api.put(`/ai-configs/${id}`, d),
  del: (id: number) => api.del(`/ai-configs/${id}`),
  test: (d: any) => api.post('/ai-configs/test', d),
  huobaoPreset: (apiKey: string) => api.post('/ai-configs/huobao-preset', { api_key: apiKey }),
  // ★ Sprint 58 (PM msg-20261124-226): 全局默认模型 (image / video 各一个)
  defaultModels: () => api.get('/ai-configs/default-models'),
  setDefaultModel: (serviceType: string, value: string) =>
    api.put('/ai-configs/default-models', { service_type: serviceType, value }),
}

// ★ Sprint 58 (PM msg-20261123-227): daily-hot 看板 (M3 上报 → Intel 后端落盘 → 前端查)
export const dailyHotAPI = {
  get: (date?: string) => api.get(`/daily-hot${date ? `?date=${encodeURIComponent(date)}` : ''}`),
}

// ★ [piweb] msg-20261222-004: 分部拆解用的【代码模板】只读接口（模板改动必须发版）
export const promptTemplateAPI = {
  list: () => api.get('/prompt-templates'),
  get: (id: string, step?: 'step1' | 'step2') => api.get(`/prompt-templates/${id}${step ? `?step=${step}` : ''}`),
}

export const agentConfigAPI = {
  list: () => api.get('/agent-configs'),
  // ★ msg-20261217-007: 默认提示词从后端取（单一事实源；前端不再依赖硬编码副本）
  defaults: () => api.get('/agent-configs/defaults'),
  get: (id: number) => api.get(`/agent-configs/${id}`),
  create: (d: any) => api.post('/agent-configs', d),
  update: (id: number, d: any) => api.put(`/agent-configs/${id}`, d),
  del: (id: number) => api.del(`/agent-configs/${id}`),
}

export const skillsAPI = {
  list: () => api.get('/skills'),
  get: (id: string) => api.get(`/skills/${id}`),
  create: (data: { id: string; name: string; description?: string }) => api.post('/skills', data),
  update: (id: string, content: string) => api.put(`/skills/${id}`, { content }),
  del: (id: string) => api.del(`/skills/${id}`),
}

/**
 * ★ msg-20260728-011: 语音模型/音色/方言/语种清单（只读 · 后端给 · 前端不硬编码）
 */
export const ttsModelsAPI = {
  list: () => api.get('/tts-models'),
}

export const voicesAPI = {
  list: (provider?: string) => api.get(`/ai-voices${provider ? `?provider=${provider}` : ''}`),
  sync: () => api.post('/ai-voices/sync', {}),
}

export const stylePresetAPI = {
  // 返回 { stylePresets: [...], negativePresets: [...] } — 后端路由 /api/v1/style-presets
  list: () => api.get('/style-presets'),
}
