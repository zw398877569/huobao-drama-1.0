import { aiConfigAPI, ttsModelsAPI } from '~/composables/useApi'
import { toast } from 'vue-sonner'

/**
 * autodl-comfyui 工作流 id → 中文展示标签
 * 与 backend/src/services/adapters/autodl-comfyui-workflow.ts 的 WORKFLOW_* 常量对应
 * 新增/删除工作流时同步更新（详见 docs/comfyui-workflows.md）
 */
/**
 * ★ [piweb] msg-20261223-002: Grsai 视频模型标签（provider=grsai）
 *   名称逐字取自接口文档（Grsai「wan-video/happywan 接口」）
 */
export const GRSAI_VIDEO_MODEL_LABELS: Record<string, string> = {
  'wan-3.0': 'Wan 3.0（文生/首尾帧 · 2-30s · 480p/720p/1080p）',
  happywan: 'HappyWan（长时长 2-45s · 参考图/音频更强）',
}

export const AUTODL_COMFYUI_MODEL_LABELS: Record<string, string> = {
  minimax_h3_lightx2v_no_pic: 'T2V 文生视频（无参考图）',
  minimax_h3_lightx2v: 'FL2V 首尾帧生视频',
  minimax_h3_lightx2v_v5: 'Ref2V 多图参考（1-10s）',
  minimax_h3_lightx2v_v5_15s: 'Ref2V 多图参考（1-15s）',
  minimax_h3_zm_u24: 'Ref2V 画质升级版 zm_u24（1-15s）',
  minimax_h3_zm_u08: 'Ref2V 高速版 zm_u08（1-15s）',
  minimax_h3_image_audio_to_video_v2: 'Ref2V 多图+多音频 v2（1-10s）',
  minimax_h3_image_audio_to_video_v2_15s: 'Ref2V 多图+多音频 v2（1-15s）',
  // ★ Sprint 34 (PM msg-20261103-144): 九图三音 15s 画质增强版 (默认 1088p, 比 v5 的 1080p 便宜 40%)
  minimax_h3_803: 'Ref2V 九图三音 15s 画质增强版（1-15s）',
  // ★ Sprint 42 (PM msg-20261114-181): AutoDL 调用量最大的两个档位
  //   —— 标签【逐字照抄平台官方叫法】(平台侧就是这么写的, 别自己改写)
  minimax_h3_zm_nono: 'H3多图多音频生视频(影视画质)',
  minimax_h3_zm_u30: 'H3多图多音频生视频(超清画质)',
  // ★ 用户要求接入 (2026-12-14): 平台官方叫法是「H3极速生视频(...)」, 逐字照抄
  minimax_h3_adl_int8: 'H3极速生视频(质量高并发高)',
  minimax_h3_adl_int8_1080p: 'H3极速生视频(1080p)',
  minimax_h3_adl_int8_2k: 'H3极速生视频(2K直出非超分)',
  // ★ [piweb] msg-20261222-019: 平台 2026-12-22 新增（官方 INT8 非剪枝版权重 · 动作优化）
  minimax_h3_adl_int8_action: 'H3极速生视频(动作优化版)',
  // ★ [piweb] msg-20261222-020: 目录里一直有、但前端没标签的 7 个（下拉里只能显示裸 id）
  //   名称逐字照抄平台档案标题（Obsidian/ComfyUi/autodl-workflows-auto.md）
  minimax_h3_801: 'H3九图15s(无字幕版)',
  minimax_h3_802: 'H3九图15s(画质增强版)',
  minimax_h3_804: 'H3九图15s(多模式版)',
  minimax_h3_805: 'H3九图三音15s(多模式版)',
  minimax_h3_zm_titi: 'H3全自动角色动迁替换',
  minimax_h3_zm_titim: 'H3全自动多角色动迁替换',
  minimax_h3_zm_u22: 'H3多图多音频生视频(短剧带货版)',
}

/**
 * ★ 各工作流【实际会用的默认档】的价格 (元/秒, 高峰时段 08:00~24:00)。
 *
 * 数据源: Obsidian/ComfyUi/autodl-workflows-auto.md (AutoDL 官方档案自动同步)。
 *   · 空闲时段 (00:00~08:00) 同档便宜约 20%, 这里只标高峰价 (用户白天生成为主)。
 *   · 括号里是【默认档】—— 价格按档位走, 同一工作流换档价格不同 (如 803: 1088p ¥0.06 / 1440p ¥0.07)。
 *   · v5_15s 用 768p: 官方档案的 resolution 枚举里【没有 1080p】(用户 2026-11-03 double check 确认),
 *     价格表也只有 480p/768p 两档 → 代码原先给它发 1080p竖 是非法值, 已一并修正。
 */
export const AUTODL_COMFYUI_MODEL_PRICES: Record<string, string> = {
  minimax_h3_lightx2v_no_pic: '¥0.05/秒 (768p)',
  minimax_h3_lightx2v: '¥0.05/秒 (768p)',
  minimax_h3_lightx2v_v5: '¥0.10/秒 (1080p)',
  minimax_h3_lightx2v_v5_15s: '¥0.05/秒 (768p)',
  minimax_h3_zm_u24: '¥0.05/秒 (768p)',
  minimax_h3_zm_u08: '¥0.05/秒 (768p)',
  minimax_h3_image_audio_to_video_v2: '¥0.11/秒 (1080p)',
  minimax_h3_image_audio_to_video_v2_15s: '¥0.05/秒 (768p)',
  // ★ 九图三音 15s 画质增强版: 默认 1088p, 比 v5 的 1080p 便宜 40% 且更清晰
  minimax_h3_803: '¥0.06/秒 (1088p)',
  // ★ Sprint 42: zm_nono / zm_u30 默认档都是 768p (与 u24/u08 同价 → 不涨价); 960p 更贵
  minimax_h3_zm_nono: '¥0.05/秒 (768p)',
  minimax_h3_zm_u30: '¥0.05/秒 (768p)',
  // ★ 用户要求接入 (2026-12-14): INT8 极速版 —— 每档只有一种分辨率, 无档位可选
  //   ★ 1080p/2K 两档【没有空闲时段折扣】(高峰/空闲同价), 768p 档空闲 00:00~08:00 降到 ¥0.04/秒
  minimax_h3_adl_int8: '¥0.05/秒 (768p, 空闲¥0.04)',
  minimax_h3_adl_int8_1080p: '¥0.13/秒 (1080p)',
  minimax_h3_adl_int8_2k: '¥0.18/秒 (1440p)',
  // ★ [piweb] msg-20261222-019: 档案实测 480p ¥0.04 / 768p ¥0.05（高峰），默认档 768p
  minimax_h3_adl_int8_action: '¥0.05/秒 (768p, 空闲¥0.04)',
  // ★ [piweb] msg-20261222-020: 补齐 7 个缺价格的（默认档高峰价, 数据来自平台档案价格表）
  minimax_h3_801: '¥0.06/秒 (768p, 空闲¥0.05)',
  minimax_h3_802: '¥0.05/秒 (768p, 空闲¥0.04)',
  minimax_h3_804: '¥0.05/秒 (768p, 空闲¥0.04)',
  minimax_h3_805: '¥0.05/秒 (768p, 空闲¥0.04)',
  minimax_h3_zm_titi: '¥0.10/秒 (768p, 空闲¥0.09)',
  minimax_h3_zm_titim: '¥0.11/秒 (768p, 空闲¥0.10)',
  minimax_h3_zm_u22: '¥0.05/秒 (768p, 空闲¥0.04)',
}

/**
 * 给前端 dropdown / 弹窗展示用的模型标签
 * - autodl-comfyui provider 走上面的中文映射 (+ 价格, 让用户选之前就知道花多少钱)
 * - 其他 provider（MiniMax-Hailuo、Vidu、火山等）的 model id 本身已经是产品友好名，直接返回
 * - 没匹配上的 id 也直接返回，避免误显示
 */
export function getModelLabel(id: string, provider?: string): string {
  if (provider === 'autodl-comfyui') {
    if (provider === 'grsai' && GRSAI_VIDEO_MODEL_LABELS[id]) return `${GRSAI_VIDEO_MODEL_LABELS[id]} · ${id}`
    const zh = AUTODL_COMFYUI_MODEL_LABELS[id]
    if (zh) {
      const price = AUTODL_COMFYUI_MODEL_PRICES[id]
      return price ? `${zh} · ${price} · ${id}` : `${zh} · ${id}`
    }
  }
  return id
}

/**
 * ★ msg-20260728-011: 音频模型清单的【兜底】（只在后端 /tts-models 接口不可用时用）
 *   ★ 清单本体在后端 backend/src/services/tts-catalog.ts（官方 MiniMax 文档口径）
 */
const FALLBACK_AUDIO_MODELS = {
  minimax: ['speech-2.8-hd'],
  bailian: ['qwen-audio-3.0-tts-plus'],
}

export function useSettingsAi(loadAgents: () => Promise<void>) {
  // Dialog + edit state
  const cfgDialog = ref(false)
  const cfgEditId = ref<number | null>(null)
  const presetDialog = ref(false)
  const cfgTesting = ref(false)
  const cfgTestResult = ref<any>(null)

  // Data
  const cfgs = ref<any[]>([])

  // ★ msg-20260728-011: 语音模型清单【一律后端给】（官方清单：模型 / 语种 / 方言）
  //   前端不硬编码方言/语种枚举；这里的兜底数组只在后端清单接口不可用时用
  const ttsModels = ref<any>(null)
  async function loadTtsModels() {
    try {
      ttsModels.value = await ttsModelsAPI.list()
    } catch (e: any) {
      console.warn('[tts-models] 拉取后端语音模型清单失败 ⇒ 用兜底清单', e?.message)
    }
  }

  // Edit form
  const cfgForm = reactive({
    name: '',
    provider: '',
    api_key: '',
    base_url: '',
    modelStr: '',
    service_type: 'text',
    priority: 0,
    // ★ 单 001: bailian 音频的默认音色 (存 ai_configs.settings, 不改 schema); 其它 provider 不用
    voice: '',
  })

  // Huobao preset form
  const huobaoForm = reactive({ apiKey: '' })

  // Provider metadata (single source of truth for UI labels + presets)
  // ★ Sprint 58 (PM msg-20261124-226): 全局默认模型 (image / video 各一个全局默认)
  //   存的是复合值 "configId:modelName" —— 因为换模型常常要连配置一起换
  const globalDefaults = ref<Record<string, any>>({ image: null, video: null })
  async function loadGlobalDefaults() {
    try {
      const resp: any = await aiConfigAPI.defaultModels()
      globalDefaults.value = (resp?.data ?? resp) || { image: null, video: null }
    } catch (e: any) {
      // 查不到就不显示 (不影响别的功能)
      globalDefaults.value = { image: null, video: null }
    }
  }
  /** 保存全局默认; ★ 后端校验失败时把【原文】抛出去 (前端要显示给用户) */
  async function saveGlobalDefault(serviceType: 'image' | 'video', value: string) {
    const resp = await aiConfigAPI.setDefaultModel(serviceType, value)
    await loadGlobalDefaults()
    return resp
  }
  /** 某个配置自己的 model 清单 (宽松解析: 兼容 JSON 数组 / 逗号分隔) */
  function modelListOf(c: any): string[] {
    const m = c?.model
    if (Array.isArray(m)) return m.filter((x: any) => typeof x === 'string' && x.trim())
    if (typeof m === 'string' && m.trim()) {
      try {
        const arr = JSON.parse(m)
        if (Array.isArray(arr)) return arr.filter((x: any) => typeof x === 'string' && x.trim())
      } catch {}
      return m.split(',').map((s: string) => s.trim()).filter(Boolean)
    }
    return []
  }

  const serviceTypes = [
    { type: 'text', label: '文本' },
    { type: 'image', label: '图片' },
    { type: 'video', label: '视频' },
    { type: 'audio', label: '音频' },
    // Sprint 11 (QA msg-20261016-067): sanitizer 后端 2026-09-25 PM msg-20260924-006 (Q5 task_B)
    //   就已支持 (backend ServiceType 类型含 'sanitizer', aiServiceConfigs.service_type 是纯 TEXT 无枚举约束),
    //   但前端 UI 一直没加这个选项 → 只能从 DB 手动插数据。这里补齐 UI 入口。
    { type: 'sanitizer', label: '提示词无害化' },
  ]

  const providers = [
    'autodl-comfyui', 'nano-banana', 'agnes', 'ali', 'chatfire',
    'bailian', 'deepseek', 'gemini', 'grsai', 'minimax', 'minimax-hailuo', 'minimax-official', 'openai', 'openrouter', 'vidu', 'volcengine',
  ]
  const providerSelectOptions = computed(() => providers.map(p => ({ label: p, value: p })))

  const serviceMeta: Record<string, { label: string, desc: string }> = {
    text: { label: '文本', desc: '剧本改写、角色场景提取、分镜拆解等 Agent 文本能力' },
    image: { label: '图片', desc: '角色图、场景图、镜头图与首尾帧等静态图像生成' },
    video: { label: '视频', desc: '镜头视频生成，支持单图、多图和首尾帧模式' },
    audio: { label: '音频', desc: '角色试听、旁白与对白语音生成' },
    sanitizer: { label: '提示词无害化', desc: '生图 prompt 去敏改写 + 中译英（绕过三方生图 API 内容审核）' },
  }

  const providerPresets: Record<string, Record<string, any>> = {
    text: {
      chatfire: { label: 'ChatFire 推荐', baseUrl: 'https://api.chatfire.site', models: ['gemini-3-pro-preview'] },
      openrouter: { label: 'OpenRouter 推荐', baseUrl: 'https://openrouter.ai/api', models: ['google/gemini-3-flash-preview'] },
      openai: { label: 'OpenAI 推荐', baseUrl: 'https://api.openai.com', models: ['gpt-4.1-mini'] },
      // Sprint 6 PM msg-20260930-001 Task C — DeepSeek 推荐预设 (用户测 DeepSeek 分镜能力)
      deepseek: { label: 'DeepSeek 推荐', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-flash', 'deepseek-v4-pro'] },
      // ★ msg-20261216-001 (piweb 修改): 百炼 Token Plan 文本预设 —— 用户想用自己的百炼额度跑
      //   剧本改写/角色场景提取/分镜拆解。base 不带 path (端点前缀由 endpointPrefixes 补 /compatible-mode/v1),
      //   这样「实际端点前缀」提示不会拼成 .../compatible-mode/v1/compatible-mode/v1。
      //   模型清单按用户 Token Plan 现有型号填; 另外可用的 qwen3.8-max / qwen3.8-plus 需要时手动加到「模型」里即可。
      bailian: {
        label: '百炼 Token Plan 推荐',
        baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com',
        models: ['qwen3.8-flash', 'qwen3.6-flash'],
      },
    },
    image: {
      chatfire: { label: 'ChatFire 推荐', baseUrl: 'https://api.chatfire.site', models: ['doubao-seedream-4-5-251128'] },
      gemini: { label: 'Gemini 推荐', baseUrl: 'https://api.chatfire.site', models: ['gemini-3-pro-image-preview'] },
      volcengine: { label: '火山推荐', baseUrl: 'https://ark.cn-beijing.volces.com', models: ['doubao-seedream-4-0-250828'] },
      agnes: { label: 'Agnes 推荐', baseUrl: 'https://apihub.agnes-ai.com', models: ['agnes-image-2.0-flash'] },
      'nano-banana': { label: 'Nano Banana 推荐', baseUrl: 'https://grsai.dakka.com.cn/v1', models: ['nano-banana-fast'] },
      grsai: { label: 'GPT 推荐', baseUrl: 'https://grsai.dakka.com.cn/v1', models: ['gpt-image-2'] },
    },
    video: {
      'minimax-hailuo': { label: 'MiniMax Hailuo官方推荐', baseUrl: 'https://api.minimax.cn', models: ['MiniMax-Hailuo-2.3', 'MiniMax-Hailuo-02'] },
      'minimax-official': { label: 'MiniMax H3官方推荐', baseUrl: 'https://api.minimax.cn', models: ['MiniMax-H3'] },
      volcengine: { label: '火宝视频', baseUrl: 'https://api.chatfire.site/volcengine', models: ['doubao-seedance-1-5-pro-251215'] },
      vidu: { label: 'Vidu 推荐', baseUrl: 'https://api.vidu.com', models: ['viduq3-turbo'] },
      ali: { label: '阿里推荐', baseUrl: 'https://dashscope.aliyuncs.com', models: ['wan2.6-i2v-flash'] },
      agnes: { label: 'Agnes 推荐', baseUrl: 'https://apihub.agnes-ai.com', models: ['agnes-video-v2.0'] },
      // ★ [piweb] msg-20261223-002: Grsai 视频（wan-3.0 / happywan）
      //   国内节点与图片共用；首尾帧模式（帧与参考图互斥，按用户拍板的方案 A）
      grsai: { label: 'Grsai 视频推荐', baseUrl: 'https://grsai.dakka.com.cn/v1', models: ['wan-3.0', 'happywan'] },
      'autodl-comfyui': {
        label: 'AutoDL H3 推荐',
        baseUrl: 'https://autodl.art/api/v1',
        models: [
          'minimax_h3_lightx2v_no_pic',                       // T2V    文生视频（无参考图）              1-10s   480p/768p
          'minimax_h3_lightx2v',                               // FL2V   首尾帧生视频                    1-10s   480p/768p
          'minimax_h3_lightx2v_v5',                            // Ref2V  多图参考默认版                  1-10s   480p/768p/1080p
          'minimax_h3_lightx2v_v5_15s',                        // Ref2V  多图参考 15s 长版               1-15s   480p/768p
          'minimax_h3_zm_u24',                                 // Ref2V  画质升级版 (zm_u24)             1-15s   480p/768p
          'minimax_h3_zm_u08',                                 // Ref2V  高速版 (zm_u08)                 1-15s   480p/768p
          'minimax_h3_image_audio_to_video_v2',                // Ref2V  多图+多音频（口型/配乐驱动）     1-10s   480p/768p/1080p
          'minimax_h3_image_audio_to_video_v2_15s',            // Ref2V  多图+多音频 15s 长版            1-15s   480p/768p
          'minimax_h3_803',                                    // Ref2V  九图三音 15s 画质增强版           1-15s   480p/768p/1088p/1440p
          'minimax_h3_zm_nono',                                 // Ref2V  影视画质版 (zm_nono)             1-15s   480p/768p/960p (无1:1)
          'minimax_h3_zm_u30',                                  // Ref2V  超清画质版 (zm_u30)              1-15s   480p/768p/960p (无1:1)
          // ★ 用户要求接入 (2026-12-14): INT8 极速版三档 —— 每档只有一种分辨率
          'minimax_h3_adl_int8',                                // Ref2V  INT8极速版 768p                 1-15s   仅768p (价格最低)
          'minimax_h3_adl_int8_1080p',                          // Ref2V  INT8极速版 1080p                1-15s   仅1080p
          'minimax_h3_adl_int8_2k',                             // Ref2V  INT8极速版 2K直出非超分          1-15s   仅1440p
          // 详细中文说明见 backend/src/services/adapters/autodl-comfyui-workflow.ts 的 JSDoc 与 docs/comfyui-workflows.md
        ],
      },
    },
    audio: {
      // ★ 单 msg-20261128-001: 百炼 Token Plan TTS (专属域名, 不是 dashscope; 与 minimax 并存)
      bailian: {
        label: '百炼 Token Plan',
        baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com',
        // ★ msg-20260728-011: 清单本体在后端 /tts-models（官方清单）⇒ 这里只是接口不可用时的兜底
        models: [...FALLBACK_AUDIO_MODELS.bailian],
        voice: 'longanhuan_v3.6',
      },
      minimax: {
        label: '火宝音频',
        baseUrl: 'https://api.chatfire.site/minimax',
        // ★ msg-20260728-011: 清单本体在后端 /tts-models（官方清单）⇒ 这里只是接口不可用时的兜底
        models: [...FALLBACK_AUDIO_MODELS.minimax],
      },
      'autodl-comfyui': { label: 'AutoDL TTS 推荐', baseUrl: 'https://autodl.art/api/v1', models: ['indextts2-v1'] },
    },
    // Sprint 11: sanitizer 专用预设 — 后端优先取 sanitizer 类型配置, 没配才回退 text。
    //   deepseek-chat 不输出 thinking block (省 token, 改写结果干净), MiniMax-M3.1-Flash 走 openai 兼容协议。
    //   ★ msg-20261208-034: 模型名全局统一到正式名 MiniMax-M3.1-Flash (历史配置名 M3.1-Flash-Preview 已停用)。
    sanitizer: {
      // ★ msg-20261218-002 (piweb 修改): 「提示词无害化」= 去敏改写 + 中译英 的专用配置。
      //   加百炼推荐：MiniMax 额度耗尽 (429/2056) 时，生图/去敏的翻译链路会整条断 ⇒ 手动加一条百炼即可兜住。
      //   模型建议用 flash（翻译/去敏要快，不需要重推理）。
      bailian: {
        label: '百炼推荐',
        baseUrl: 'https://token-plan.cn-beijing.maas.aliyuncs.com',
        models: ['qwen3.8-flash', 'qwen3.6-flash'],
      },
      deepseek: { label: 'DeepSeek 推荐', baseUrl: 'https://api.deepseek.com/v1', models: ['deepseek-chat'] },
      openai: { label: 'MiniMax M3.1 推荐', baseUrl: 'https://api.minimaxi.com', models: ['MiniMax-M3.1-Flash'] },
      chatfire: { label: 'ChatFire 推荐', baseUrl: 'https://api.chatfire.site', models: ['gemini-3-pro-preview'] },
    },
  }

  const huobaoPresetCards = [
    { serviceType: 'text', label: '文本', provider: 'chatfire', baseUrl: 'https://api.chatfire.site', model: 'gemini-3-pro-preview', priority: 100 },
    { serviceType: 'image', label: '图片', provider: 'gemini', baseUrl: 'https://api.chatfire.site', model: 'gemini-3-pro-image-preview', priority: 99 },
    { serviceType: 'video', label: '视频', provider: 'volcengine', baseUrl: 'https://api.chatfire.site/volcengine', model: 'doubao-seedance-1-5-pro-251215', priority: 98 },
    { serviceType: 'audio', label: '音频', provider: 'minimax', baseUrl: 'https://api.chatfire.site/minimax', model: 'speech-2.8-hd', priority: 97 },
  ]

  const endpointPrefixes: Record<string, string> = {
    chatfire: '/v1',
    openai: '/v1',
    openrouter: '/v1',
    // Sprint 6 Task C — DeepSeek API 是 OpenAI 兼容协议, 端点前缀 '/v1'
    deepseek: '/v1',
    // ★ msg-20261216-001 (piweb 修改): 百炼 Token Plan / DashScope 的 OpenAI 兼容端点前缀
    //   (不是 /api/v1 —— 那个是 native 协议, TTS/万相走那条)
    bailian: '/compatible-mode/v1',
    minimax: '/v1',
    gemini: '/v1beta',
    volcengine: '/api/v3',
    ali: '/api/v1',
    vidu: '/ent/v2',
    agnes: '/v1',
    'autodl-comfyui': '/api/v1',
    'nano-banana': '/v1',
    grsai: '/v1',   // 图片/视频共用（视频 adapter 走 {base}/v1/api/generate）
    'minimax-official': '',
    'minimax-hailuo': '',
  }

  const endpointHint = computed(() => {
    const provider = cfgForm.provider
    const base = cfgForm.base_url || 'https://...'
    const prefix = endpointPrefixes[provider] || ''
    if (!provider) return '选择服务商后显示推荐端点前缀'
    return `${base}${prefix}`
  })

  function byType(t: string) { return cfgs.value.filter(c => c.service_type === t) }
  function countActive(t: string) { return byType(t).filter(c => c.is_active).length }
  function fmtModel(m: any) { return Array.isArray(m) ? m.join(', ') : m || '—' }

  function presetsByType(type: string) {
    const group = providerPresets[type] || {}
    return Object.entries(group).map(([provider, preset]) => {
      const p: any = { provider, ...(preset as any) }
      // ★ msg-20260728-011: 音频的【模型清单】以后端给的官方清单为准（前端不硬编码清单）
      if (type === 'audio') {
        const fromApi = (ttsModels.value?.[provider]?.models || []).map((m: any) => m?.id).filter(Boolean)
        if (fromApi.length > 0) p.models = fromApi
      }
      return p
    })
  }

  function applyProviderPreset(type: string, provider: string) {
    const preset = providerPresets[type]?.[provider]
    if (!preset) return
    cfgForm.provider = provider
    cfgForm.base_url = preset.baseUrl
    cfgForm.modelStr = preset.models.join(', ')
    cfgForm.name = `${preset.label}-${serviceMeta[type].label}`
    // ★ 单 001: 音频预设带默认音色 (bailian longanhuan_v3.6)
    if ((preset as any).voice) cfgForm.voice = (preset as any).voice
  }

  async function loadCfgs() {
    try { cfgs.value = await aiConfigAPI.list() } catch (e: any) { toast.error(e.message) }
  }

  async function toggleCfg(c: any) {
    // 2026-10-13 sprint 43 FIX-053-DELETE-FEEDBACK (QA msg-20261013-053 P1): 跟 delCfg 同步加 try/catch + toast.error
    // 跟 useAgent.ts / useShotTTS.ts / useSettingsSkills.ts 风格一致
    try {
      await aiConfigAPI.update(c.id, { is_active: !c.is_active })
      toast.success(c.is_active ? '已禁用' : '已启用')
      await loadCfgs()
    } catch (e: any) {
      toast.error('切换失败: ' + (e?.message || String(e)))
    }
  }

  async function delCfg(c: any) {
    // 2026-10-13 sprint 43 FIX-053-DELETE-FEEDBACK (QA msg-20261013-053 P1):
    //   接收整个 config 对象 (settings.vue 删前 confirm dialog 需要 c.name / c.provider)
    //   加 try/catch + toast.error, 错误冒泡到全局 handler user 看不到提示 + cfgs 不刷新
    const confirmed = confirm(`确认删除配置「${c.name || c.provider}」?\n删除后无法恢复`)
    if (!confirmed) return
    try {
      await aiConfigAPI.del(c.id)
      toast.success('已删除')
      await loadCfgs()
    } catch (e: any) {
      toast.error('删除失败: ' + (e?.message || String(e)))
    }
  }

  function startAddCfg(t: string) {
    cfgEditId.value = null
    cfgTestResult.value = null
    Object.assign(cfgForm, { name: '', provider: '', api_key: '', base_url: '', modelStr: '', service_type: t, priority: 0, voice: '' })
    const firstPreset = presetsByType(t)[0]
    if (firstPreset) applyProviderPreset(t, firstPreset.provider)
    cfgDialog.value = true
  }

  function startEditCfg(c: any) {
    cfgEditId.value = c.id
    cfgTestResult.value = null
    Object.assign(cfgForm, {
      name: c.name || '',
      provider: c.provider,
      api_key: c.api_key || '',
      base_url: c.base_url || '',
      modelStr: fmtModel(c.model),
      service_type: c.service_type,
      priority: c.priority ?? 0,
      voice: (() => {
        try { const st = typeof c.settings === 'string' ? JSON.parse(c.settings || '{}') : (c.settings || {}); return st?.voice || '' } catch { return '' }
      })(),
    })
    cfgDialog.value = true
  }

  async function testCfgPayload(payload: any) {
    cfgTesting.value = true
    try {
      cfgTestResult.value = await aiConfigAPI.test(payload)
      if (cfgTestResult.value.reachable) toast.success('端点已响应')
      else toast.warning('端点未通过测试')
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      cfgTesting.value = false
    }
  }

  async function testDraftCfg() {
    await testCfgPayload({
      service_type: cfgForm.service_type,
      provider: cfgForm.provider,
      api_key: cfgForm.api_key,
      base_url: cfgForm.base_url,
      model: cfgForm.modelStr.split(',').map((s: string) => s.trim()).filter(Boolean),
    })
  }

  async function testExistingCfg(c: any) {
    startEditCfg(c)
    await testCfgPayload({
      service_type: c.service_type,
      provider: c.provider,
      api_key: c.api_key || '',
      base_url: c.base_url || '',
      model: Array.isArray(c.model) ? c.model : [],
    })
  }

  async function saveCfg() {
    if (!cfgForm.provider) { toast.warning('选择服务商'); return }
    const models = cfgForm.modelStr.split(',').map((s: string) => s.trim()).filter(Boolean)
    try {
      if (cfgEditId.value) {
        await aiConfigAPI.update(cfgEditId.value, {
          name: cfgForm.name,
          provider: cfgForm.provider,
          api_key: cfgForm.api_key,
          base_url: cfgForm.base_url,
          model: models,
          priority: cfgForm.priority,
          ...(cfgForm.service_type === 'audio' && cfgForm.voice ? { settings: { voice: cfgForm.voice } } : {}),
        })
      } else {
        await aiConfigAPI.create({
          service_type: cfgForm.service_type,
          provider: cfgForm.provider,
          name: cfgForm.name || `${cfgForm.provider}-${cfgForm.service_type}`,
          api_key: cfgForm.api_key,
          base_url: cfgForm.base_url,
          model: models,
          priority: cfgForm.priority,
          ...(cfgForm.service_type === 'audio' && cfgForm.voice ? { settings: { voice: cfgForm.voice } } : {}),
        })
      }
      cfgDialog.value = false
      toast.success('已保存')
      loadCfgs()
    } catch (e: any) { toast.error(e.message) }
  }

  async function applyHuobaoPreset() {
    if (!huobaoForm.apiKey) {
      toast.warning('请填写 Huobao API Key')
      return
    }
    try {
      await aiConfigAPI.huobaoPreset(huobaoForm.apiKey)
      await loadCfgs()
      await loadAgents()  // cross-tab refresh: Agents tab picks up the default agent LLM
      presetDialog.value = false
      toast.success('火宝推荐配置与默认 Agent LLM 已写入')
    } catch (e: any) {
      toast.error(e.message)
    }
  }

  onMounted(() => { loadCfgs(); loadTtsModels() })

  return {
    // dialog / edit state
    cfgDialog, cfgEditId, presetDialog, cfgTesting, cfgTestResult,
    // data
    cfgs,
    // forms
    cfgForm, huobaoForm,
    // metadata
    serviceTypes, providers, providerSelectOptions, serviceMeta,
    // ★ Sprint 58: 全局默认模型
    globalDefaults, loadGlobalDefaults, saveGlobalDefault, modelListOf,
    providerPresets, huobaoPresetCards, endpointPrefixes, endpointHint,
    // helpers
    byType, countActive, fmtModel, presetsByType, applyProviderPreset,
    // actions
    loadCfgs, toggleCfg, delCfg,
    startAddCfg, startEditCfg,
    testCfgPayload, testDraftCfg, testExistingCfg, saveCfg,
    applyHuobaoPreset,
  }
}
