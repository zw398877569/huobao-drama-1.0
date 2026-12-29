import { aiConfigAPI, voicesAPI } from '~/composables/useApi'
// ★ Sprint 43: AUTODL_COMFYUI_MODEL_LABELS 的 key = 项目已接入的工作流全集 (drift 脚本与后端校验)
import { getModelLabel, AUTODL_COMFYUI_MODEL_LABELS } from '~/composables/useSettingsAi'
import type { Ref } from 'vue'
// ★ msg-20260729-024: 音色下拉 label 要能看出语种/方言（★ :value 仍是纯 voice_id）
import { voiceSelectLabel } from '~/utils/voice-language-filter'

type Deps = {
  ctx: {
    episode: Ref<any>
  },
}

export function useConfigLoading(deps: Deps) {
  const { ctx } = deps

  const imageConfigs = ref<any[]>([])
  const videoConfigs = ref<any[]>([])
  const audioConfigs = ref<any[]>([])
  // Sprint 6 PM msg-20260930-001 Task D — textConfigs (供分镜拆解模型选择器用, 跟 image/video/audio config 同结构)
  const textConfigs = ref<any[]>([])
  const voiceProfiles = ref<any[]>([])

  // Fallback list shown when no voices can be loaded from the configured provider.
  const fallbackVoiceProfiles = [
    { id: 'alloy', label: 'Alloy', gender: '中性', traits: '平衡、自然、克制', suitable: '通用叙述、旁白、需要稳定输出的角色' },
    { id: 'echo', label: 'Echo', gender: '男声', traits: '低沉、稳重、冷静', suitable: '成熟男性、父辈、旁白、压迫感角色' },
    { id: 'fable', label: 'Fable', gender: '男声', traits: '温暖、讲述感、表现力强', suitable: '男主、成长型角色、叙事担当' },
    { id: 'onyx', label: 'Onyx', gender: '男声', traits: '深沉、有力、权威', suitable: '反派、强势角色、掌控型人物' },
    { id: 'nova', label: 'Nova', gender: '女声', traits: '温柔、甜润、亲和', suitable: '女主、母亲、柔和配角' },
    { id: 'shimmer', label: 'Shimmer', gender: '女声', traits: '明亮、活泼、年轻', suitable: '少女、轻快角色、跳脱配角' },
  ]

  // ★ msg-20260729-024: label = 名称 · 语种(/方言) · 风格；★ value = 纯 voice_id（显示文案不进提交值）
  const voiceSelectOptions = computed(() => voiceProfiles.value.map(v => ({ label: voiceSelectLabel(v), value: v.id })))

  // video config 选择器选项: 按 provider 分组, 展开 model 字段为独立选项
  // 每个选项的 value 是 "configId:modelName" 格式 (与 image 一致), 用于精确匹配
  // 2D group 结构为将来 ComfyUI workflow 分组预留 (Q3=y)
  const videoConfigSelectOptions = computed(() => {
    if (!((videoConfigs.value?.length ?? 0) > 0)) return []
    const byProvider = new Map<string, Array<{ label: string; value: string }>>()
    for (const c of videoConfigs.value) {
      // 跳过停用配置: 和 image 一致, 避免选了之后被后端 getConfigById 拒
      if (!c.is_active) continue
      // 解析 model 字段: 后端已返回数组, 但兼容一下原始字符串情况
      let models: string[] = []
      if (Array.isArray(c.model)) {
        models = c.model.filter((m: any) => typeof m === 'string' && m.trim())
      } else if (typeof c.model === 'string' && c.model) {
        try {
          const parsed = JSON.parse(c.model)
          models = Array.isArray(parsed) ? parsed.filter((m: any) => typeof m === 'string') : [c.model]
        } catch {
          models = [c.model]
        }
      }
      // ★ Sprint 43: AutoDL 的清单跟【项目已接入的工作流全集】取并集 ——
      //   配置里的 model 数组只是【选择器的展示清单】(后端不校验它, 只是 UI 选哪几个),
      //   所以新接入的工作流不该要求用户先去设置页手动加一遍 → 这里直接补上。
      //   ★ 该清单由 scripts/check-workflow-sync.js 与后端校验 (不会漂移)。
      if (c.provider === 'autodl-comfyui') {
        for (const id of Object.keys(AUTODL_COMFYUI_MODEL_LABELS)) {
          if (!models.includes(id)) models.push(id)
        }
      }
      if (!models.length) continue
      // 每个模型生成独立选项, value 为 "configId:modelName"
      const existing = byProvider.get(c.provider) || []
      // autodl 的 workflow id 很难记, dropdown 显示中文标签 + raw id
      // 其他 provider 的 id 已经是产品友好名, getModelLabel 会原样返回
      const items = models.map(m => ({ label: getModelLabel(m, c.provider), value: `${c.id}:${m}` }))
      byProvider.set(c.provider, [...existing, ...items])
    }
    const groups: Array<{ group: string; items: Array<{ label: string; value: string }> }> = []
    for (const [provider, items] of byProvider.entries()) {
      groups.push({ group: provider, items })
    }
    return groups
  })

  function configLabel(config: any) {
    if (!config) return '未配置'
    let modelName = ''
    try { const m = JSON.parse(config.model || '[]'); modelName = Array.isArray(m) ? (m[0] || '') : (m || '') } catch { modelName = config.model || '' }
    // inactive 配置加后缀提示,免得选了之后被后端 getConfigById 拒掉还以为是别的问题
    const suffix = config.is_active === false ? ' · 已停用' : ''
    return modelName ? `${config.name} · ${modelName} (${config.provider})${suffix}` : `${config.name} (${config.provider})${suffix}`
  }

  const lockedImageConfigId = computed(() => ctx.episode.value?.image_config_id || ctx.episode.value?.imageConfigId || null)
  const lockedVideoConfigId = computed(() => ctx.episode.value?.video_config_id || ctx.episode.value?.videoConfigId || null)
  const lockedAudioConfigId = computed(() => ctx.episode.value?.audio_config_id || ctx.episode.value?.audioConfigId || null)
  const lockedAudioProvider = computed(() => audioConfigs.value.find(c => c.id === lockedAudioConfigId.value)?.provider || '')
  const lockedImageConfigLabel = computed(() => configLabel(imageConfigs.value.find(c => c.id === lockedImageConfigId.value)))
  // 2026-10-12 sprint 43 FIX-7: 优先用后端 GET episode 时算的 activeVideoConfigLabel (跟 getActiveConfig('video') 行为一致),
  //   跟 videoConfigs 列表 lookup 解耦 — 避免用户没在 episode 锁定 video config 时前端误显示 "未配置",
  //   而后端实际用 aiServiceConfigs serviceType='video' 默认行跑视频, 前后端状态不一致
  const lockedVideoConfigLabel = computed(() => {
    const fromServer = ctx.episode.value?.activeVideoConfigLabel
      || ctx.episode.value?.active_video_config_label
    if (fromServer) return fromServer
    return configLabel(videoConfigs.value.find(c => c.id === lockedVideoConfigId.value))
  })
  const lockedAudioConfigLabel = computed(() => configLabel(audioConfigs.value.find(c => c.id === lockedAudioConfigId.value)))

  // image config 选择器选项：按 provider 分组，展开 model 字段为独立选项
  // 每个选项的 value 是 "configId:modelName" 格式，用于精确匹配
  // R3 review: 空 config 时返回空数组, 前端用 v-if 隐藏 select, 显示 "未配置" tag
  // 2026-09-12
  const imageConfigSelectOptions = computed(() => {
    if (!((imageConfigs.value?.length ?? 0) > 0)) return []
    const byProvider = new Map<string, Array<{ label: string; value: string }>>()
    for (const c of imageConfigs.value) {
      // 跳过停用配置：避免选了之后请求被后端 getConfigById 拒掉
      // 用户在设置页关掉的配置不应该出现在「制作 tab」模型选择弹窗里
      if (!c.is_active) continue
      // 解析 model 字段：后端已返回数组，但兼容一下原始字符串情况
      let models: string[] = []
      if (Array.isArray(c.model)) {
        models = c.model.filter((m: any) => typeof m === 'string' && m.trim())
      } else if (typeof c.model === 'string' && c.model) {
        try {
          const parsed = JSON.parse(c.model)
          models = Array.isArray(parsed) ? parsed.filter((m: any) => typeof m === 'string') : [c.model]
        } catch {
          models = [c.model]
        }
      }
      if (!models.length) continue

      // 每个模型生成独立选项，value 为 "configId:modelName"
      const existing = byProvider.get(c.provider) || []
      const items = models.map(m => ({ label: m, value: `${c.id}:${m}` }))
      byProvider.set(c.provider, [...existing, ...items])
    }
    const groups: Array<{ group: string; items: Array<{ label: string; value: string }> }> = []
    for (const [provider, items] of byProvider.entries()) {
      groups.push({ group: provider, items })
    }
    return groups
  })

  // Sprint 6 Task D — text config options (分镜拆解模型选择器用, 跟 imageConfigSelectOptions 同结构)
  const textConfigSelectOptions = computed(() => {
    if (!((textConfigs.value?.length ?? 0) > 0)) return []
    const byProvider = new Map<string, Array<{ label: string; value: string }>>()
    for (const c of textConfigs.value) {
      if (!c.is_active) continue
      let models: string[] = []
      if (Array.isArray(c.model)) {
        models = c.model.filter((m: any) => typeof m === 'string' && m.trim())
      } else if (typeof c.model === 'string' && c.model) {
        try {
          const parsed = JSON.parse(c.model)
          models = Array.isArray(parsed) ? parsed.filter((m: any) => typeof m === 'string') : [c.model]
        } catch {
          models = [c.model]
        }
      }
      if (!models.length) continue
      const existing = byProvider.get(c.provider) || []
      const items = models.map(m => ({ label: m, value: `${c.id}:${m}` }))
      byProvider.set(c.provider, [...existing, ...items])
    }
    const groups: Array<{ group: string; items: Array<{ label: string; value: string }> }> = []
    for (const [provider, items] of byProvider.entries()) {
      groups.push({ group: provider, items })
    }
    return groups
  })

  // 解析 "configId:modelName" 格式的 value，返回 configId
  function parseModelValue(value: string | null | undefined): number | null {
    if (!value || !value.includes(':')) return null
    const [idStr] = value.split(':')
    const id = Number(idStr)
    return isNaN(id) ? null : id
  }

  async function loadConfigs() {
    try {
      const [imgCfgs, vidCfgs, audCfgs, txtCfgs] = await Promise.all([
        aiConfigAPI.list('image'),
        aiConfigAPI.list('video'),
        aiConfigAPI.list('audio'),
        aiConfigAPI.list('text'),
      ])
      imageConfigs.value = imgCfgs || []
      videoConfigs.value = vidCfgs || []
      audioConfigs.value = audCfgs || []
      textConfigs.value = txtCfgs || []
    } catch (e) { console.error('Failed to load AI configs', e) }
  }

  function inferVoiceGender(name: string, desc: string[] = []) {
    const text = `${name} ${Array.isArray(desc) ? desc.join(' ') : ''}`
    if (/[男|青年|大爷|学长|boy|man|male]/i.test(text)) return '男声'
    if (/[女|少女|御姐|奶奶|girl|woman|female]/i.test(text)) return '女声'
    return '中性'
  }

  function mapVoiceProfile(v: any) {
    const desc = Array.isArray(v.description) ? v.description : []
    return {
      id: v.voice_id,
      label: v.voice_name || v.voice_id,
      gender: inferVoiceGender(v.voice_name || v.voice_id, desc),
      traits: desc.length ? desc.slice(0, 2).join('、') : `${v.language || '多语言'}音色`,
      suitable: desc.length > 2 ? desc.slice(2).join('、') : `${v.language || '通用'}角色`,
      // ★ msg-20260729-024: 只读消费后端已有字段（language / dialect / voiceKind）⇒ 零后端改动
      language: v.language || '',
      dialect: v.dialect || '',
      voiceKind: v.voiceKind || v.voice_kind || '',
    }
  }

  async function loadVoices() {
    try {
      const provider = lockedAudioProvider.value || 'minimax'
      const rows = await voicesAPI.list(provider)
      voiceProfiles.value = rows?.length ? rows.map(mapVoiceProfile) : fallbackVoiceProfiles
    } catch (e) {
      console.error('Failed to load voices', e)
      voiceProfiles.value = fallbackVoiceProfiles
    }
  }

  // 查 voiceProfiles 找指定 voiceId 的完整 profile(模板用,refactor 时漏掉导致 'is not a function' 报错)
  function getVoiceProfile(voiceId: string) {
    return voiceProfiles.value.find(v => v.id === voiceId) || null
  }

  // Re-fetch voices whenever the locked audio config or provider changes
  watch([lockedAudioConfigId, audioConfigs], () => { loadVoices() }, { deep: true })

  // Initial load on mount
  onMounted(() => { loadConfigs(); loadVoices() })

  return {
    imageConfigs, videoConfigs, audioConfigs, textConfigs, voiceProfiles,
    fallbackVoiceProfiles,
    voiceSelectOptions, videoConfigSelectOptions, imageConfigSelectOptions, textConfigSelectOptions,
    lockedImageConfigId, lockedVideoConfigId, lockedAudioConfigId, lockedAudioProvider,
    lockedImageConfigLabel, lockedVideoConfigLabel, lockedAudioConfigLabel,
    configLabel, loadConfigs, inferVoiceGender, mapVoiceProfile, loadVoices, getVoiceProfile,
    parseModelValue,
  }
}
