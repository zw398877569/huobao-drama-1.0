import { toast } from 'vue-sonner'
import { characterAPI, storyboardAPI, agentAPI } from '~/composables/useApi'
// ★ qa-20261209-001: 拆解完成要落到【分镜】步骤 (常量口径与页面一致)。
import { EPISODE_STEP_STORYBOARD } from '~/utils/episode-step-locate'
// ★ [piweb] msg-20261221-006: 剧本没有台词行时先提醒（否则拆解产出 29 个空台词镜头, 配音页 0 条）
import { countScriptDialogueLines } from '~/utils/script-dialogue-check'
import type { Ref, ComputedRef } from 'vue'

type Deps = {
  ctx: {
    chars: Ref<any[]>
    sbs: Ref<any[]>
    epId: ComputedRef<number>
    localRaw: Ref<string>
    localScript: Ref<string>
    rawContent: ComputedRef<string>
    scriptStep: Ref<number>
    charsVoiced: ComputedRef<number>
  },
  dramaId: number,
  saveRaw: () => void,
  saveScr: () => void,
  // ★ qa-20260730-002: 多带一个 voiceFilter（界面【语种】/【方言】筛选）⇒ 自动分配只给筛选结果集合内的音色
  runAgent: (type: string, prompt: string, dramaId: number, episodeId: number, refresh: () => Promise<void>, opts?: { voiceFilter?: { country?: string; dialect?: string } | null }) => void,
  refresh: () => Promise<void>,
  videoConfigs: Ref<any[]>,
  lockedVideoConfigId: ComputedRef<number | null>,
  lockedAudioProvider: ComputedRef<string>,
  running: Ref<boolean>,
  runningType: Ref<string | null>,
  // Sprint 6 PM msg-20260930-001 Task E — 分镜拆解模型选择 (D2: 只覆盖 storyboard_planner)
  selectedTextConfigId?: Ref<string | null>,
  // ★ msg-20260729-026: 本集所选音频模型（音色页模型下拉）—— 试听按它走（成片由后端按本集锁定走）
  audioModel?: Ref<string | null>,
}

export function useEpisodeAgents(deps: Deps) {
  const { ctx, dramaId, saveRaw, saveScr, runAgent, refresh, videoConfigs, lockedVideoConfigId, lockedAudioProvider, running, runningType, selectedTextConfigId, audioModel } = deps

  function doRewrite() { saveRaw(); runAgent('script_rewriter', '请读取剧本并改写为格式化剧本，然后保存', dramaId, ctx.epId.value, refresh) }

  function skipRewrite() {
    const raw = (ctx.localRaw.value || ctx.rawContent.value || '').trim()
    if (!raw) {
      toast.warning('请先填写原始内容')
      return
    }
    ctx.localScript.value = raw
    saveScr()
    toast.success('已跳过 AI 改写，当前将直接使用原始内容')
    ctx.scriptStep.value = 2
  }

  function doExtract() { saveScr(); runAgent('extractor', '请从剧本中提取所有角色和场景信息，提取时自动与项目已有数据进行去重合并', dramaId, ctx.epId.value, refresh) }
  // ★ qa-20260730-002: doVoice 带上界面筛选（★ 不筛（全部语种）⇒ 不传 ⇒ 零漂移）
  function doVoice(voiceFilter?: { country?: string; dialect?: string } | null) {
    runAgent('voice_assigner', '请为所有角色分配合适的音色', dramaId, ctx.epId.value, refresh, { voiceFilter })
  }

  async function batchGenSamples() {
    const pending = ctx.chars.value.filter(c => (c.voice_style || c.voiceStyle) && !(c.voice_sample_url || c.voiceSampleUrl))
    if (!pending.length) {
      toast.info(ctx.charsVoiced.value ? '所有角色的试听文件已生成' : '请先分配音色')
      return
    }
    // ★ msg-20260729-026: 试听按本集所选音频模型（没选 = 不传 ⇒ 走默认取用口径）
    const results = await Promise.allSettled(pending.map(c => characterAPI.voiceSample(c.id, ctx.epId.value, audioModel?.value || undefined)))
    const okCount = results.filter(r => r.status === 'fulfilled').length
    const failCount = results.length - okCount
    if (okCount) toast.success(`已生成 ${okCount} 份试听文件`)
    if (failCount) toast.error(`${failCount} 份试听文件生成失败`)
    await refresh()
  }

  async function doBreakdown() {
    // ★ [piweb] msg-20261221-006: 剧本台词行=0 ⇒ 拆解产物 dialogue 会全空 ⇒ 先确认
    const scriptForCheck = String(ctx.localScript.value || ctx.rawContent.value || '')
    const dlgLines = countScriptDialogueLines(scriptForCheck)
    if (dlgLines === 0) {
      const go = confirm('剧本里没有可识别的「角色：台词」行。\n\n台词是分镜/配音的来源，现在拆解会得到一集【没有台词】的分镜（配音页会显示 0 条）。\n\n建议先回到「AI 改写」步骤点【格式化（不改原文）】把叙述转成「角色：台词」每行一句。\n\n仍要强制继续拆解吗？')
      if (!go) return
    }
    const cfg = videoConfigs.value.find((c: any) => c.id === lockedVideoConfigId.value)
    const label = cfg ? `${cfg.name} (${cfg.provider})` : '默认'
    running.value = true
    runningType.value = 'storyboard_breaker'
    let currentTip = ''
    try {
      // Sprint 6 Task E — 分镜拆解模型选择 (复合格式 "configId:modelName", 后端 parseConfigIdWithModel 再拆一次)
      const body: any = { drama_id: dramaId, episode_id: ctx.epId.value, ...(dlgLines === 0 ? { allow_no_dialogue: true } : {}) }
      if (selectedTextConfigId?.value) body.text_config_id = selectedTextConfigId.value
      await agentAPI.streamPlanning(body, (event, data) => {
        if (event === 'status') {
          toast.info(`分镜规划中，视频模型：${label}...`)
        } else if (event === 'progress') {
          currentTip = data.tip || ''
          toast.info(currentTip)
        } else if (event === 'done') {
          toast.success(`分镜完成：${data.shotCount || '?'} 个镜头，耗时 ${data.elapsed || '?'}s`)
          refresh()
          // ★ qa-20261209-001: 拆解完成 ⇒ 落到【分镜】步骤 (既有体验不变)。
          //   refresh() 本身不再改写当前步骤, 这里显式落到分镜。
          ctx.scriptStep.value = EPISODE_STEP_STORYBOARD
        } else if (event === 'error') {
          toast.error(data.message || '分镜失败')
        }
      })
    } catch (e: any) {
      toast.error(e.message || '分镜失败')
    } finally {
      running.value = false
      runningType.value = null
    }
  }

  async function genSample(id: number) {
    try {
      await characterAPI.voiceSample(id, ctx.epId.value, audioModel?.value || undefined)
      toast.success('试听已生成')
      refresh()
    } catch (e: any) { toast.error(e.message) }
  }

  // 角色配音分配(模板里 <BaseSelect @update:model-value="updateCharVoice(c.id, $event)" /> 调)
  // 注意:lockedAudioProvider 在 useConfigLoading 里,deps 注入进来
  function updateCharVoice(charId: number, voiceId: string) {
    const provider = lockedAudioProvider.value || undefined
    characterAPI.update(charId, { voice_style: voiceId, voice_provider: provider })
    const c = ctx.chars.value.find((ch: any) => ch.id === charId)
    if (c) {
      c.voice_style = voiceId
      c.voiceStyle = voiceId
      c.voice_provider = lockedAudioProvider.value || ''
      c.voiceProvider = lockedAudioProvider.value || ''
      c.voice_sample_url = ''
      c.voiceSampleUrl = ''
    }
  }

  async function addShot() {
    await storyboardAPI.create({
      episode_id: ctx.epId.value,
      storyboard_number: ctx.sbs.value?.length ?? 0 + 1,
      title: `镜头${ctx.sbs.value?.length ?? 0 + 1}`,
      duration: 10,
    })
    refresh()
  }

  return {
    doRewrite, skipRewrite, doExtract, doVoice,
    batchGenSamples, doBreakdown, genSample, updateCharVoice, addShot,
  }
}
