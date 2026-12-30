import { toast } from 'vue-sonner'
import { api } from './useApi'

export function useAgent() {
  const running = ref(false)
  const runningType = ref<string | null>(null)

  /**
   * ★ msg-20261217-004 (piweb 修改): 可选带上【本次要用哪个文本模型】。
   *   textConfigId 是复合值 "configId:modelName" (剧集页「提取模型」/「分镜模型」共用同一个选择),
   *   后端 parseConfigIdWithModel 会拆成 configId + model ⇒ 连端点一起切。
   *   不传 ⇒ 仍走 agent 配置 / active text config (历史行为不变)。
   */
  async function run(
    type: string,
    msg: string,
    dramaId: number,
    episodeId: number,
    onDone?: () => void,
    opts?: { textConfigId?: string | null; voiceFilter?: { country?: string; dialect?: string } | null },
  ) {
    if (running.value) { toast.warning('操作执行中'); return }
    running.value = true
    runningType.value = type
    try {
      const body: Record<string, any> = {
        message: msg,
        drama_id: dramaId,
        episode_id: episodeId,
      }
      if (opts?.textConfigId) body.text_config_id = opts.textConfigId
      // ★ qa-20260730-002: 界面【语种】/【方言】筛选 ⇒ 后端只给筛选结果集合内的音色
      //   （不传 ⇒ 全部语种 ⇒ 行为与改动前完全一致）
      if (opts?.voiceFilter?.country) {
        body.voice_filter = { country: opts.voiceFilter.country, dialect: opts.voiceFilter.dialect || '' }
      }
      const data = await api.post<any>(`/agent/${type}/chat`, body)
      toast.success('完成')
      onDone?.()
    } catch (err: any) {
      toast.error(err.message)
    } finally {
      running.value = false
      runningType.value = null
    }
  }

  return { running, runningType, run }
}
