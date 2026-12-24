import type { Ref, ComputedRef } from 'vue'
// ★ msg-20261224-004: 角色形象这一步的分子/分母口径 (纯函数; 与制作台『需生成形象角色』同一把尺子)
import { countCharacterImageStep } from '~/utils/character-image-step'
import { characterCanGenerateImages } from '~/utils/character-episode-appearance'
// ★ msg-20261224-004: 人工新建的角色条目 (sort_order = -1) ⇒ 计入【需生成形象角色】(同 msg-20261214-011 口径)
import { isManuallyCreatedCharacter } from '~/utils/manual-character-flag'

type Deps = {
  ctx: {
    drama: Ref<any>
    episode: Ref<any>
    chars: Ref<any[]>
    scenes: Ref<any[]>
    keyProps: Ref<any[]>
    sbs: Ref<any[]>
    mergeData: Ref<any>
    scriptStep: Ref<number>
    panel: Ref<string>
    localRaw: Ref<string>
    localScript: Ref<string>
    rawContent: ComputedRef<string>
    scriptContent: ComputedRef<string>
    charsVoiced: ComputedRef<number>
    composedCount: ComputedRef<number>
    mergeUrl: ComputedRef<string | null>
  },
  saveRaw: () => void,
  saveScr: () => void,
  hasDialogue: (sb: any) => boolean,
  hasTTS: (sb: any) => boolean,
}

export function useEpisodePipeline(deps: Deps) {
  const { ctx, saveRaw, saveScr, hasDialogue, hasTTS } = deps

  // Top-level panel state
  const prodTab = ref('chars')
  const prodTabIdx = computed({
    get: () => prodTabDefs.value.findIndex(t => t.id === prodTab.value),
    set: (v) => { prodTab.value = prodTabDefs.value[v]?.id || 'chars' },
  })
  // 导出区子 tab: 'merge' = 拼接导出 (默认), 'video-schedule' = 视频生成定时计划
  // ★ Sprint 26 Task A (PM msg-20261027-121): 'free' (自由创作) 已提升为顶层页面 /free,
  //   从这里【移走】(PM 2026-10-27 拍板 D1: 移走不是复制) → 导出区只剩两个子 tab。
  const exportTab = ref<'merge' | 'video-schedule'>('merge')
  const frameMode = ref('first')
  const frameModeOptions = [{ label: '仅首帧', value: 'first' }, { label: '首尾帧', value: 'first_last' }]

  // Character / scene / shot counts (used by step gating + progress UI)
  const charImgCount = computed(() => visualChars.value.filter(c => c.image_url || c.imageUrl).length)
  const sceneImgCount = computed(() => ctx.scenes.value.filter(s => s.image_url || s.imageUrl).length)
  const propImgCount = computed(() => ctx.keyProps.value.filter(p => p.image_url || p.imageUrl).length)
  const ttsEligibleCount = computed(() => ctx.sbs.value.filter(s => hasDialogue(s)).length)
  const ttsGeneratedCount = computed(() => ctx.sbs.value.filter(s => hasDialogue(s) && hasTTS(s)).length)
  const shotImgCount = computed(() => ctx.sbs.value.filter(s => s.first_frame_image || s.firstFrameImage || s.last_frame_image || s.lastFrameImage || s.composed_image || s.composedImage).length)
  const shotVidCount = computed(() => ctx.sbs.value.filter(s => s.video_url || s.videoUrl).length)
  const visualCharTotal = computed(() => (visualChars.value?.length ?? 0))

  // ★ msg-20261224-004: 本集【能不能提供生图入口】的角色判定 ——
  //   与制作台的 canGenCharImages() 同一把尺子 (本集关联数 = 0 / 档案明写脸不可见 / 后端算的 visible_in_any_shot=false ⇒ 都不出镜)
  //   ⇒ 画外声 / 不出镜的角色 (例: 更夫) 本来就没有形象图, 不该拖住『角色形象』这一步。
  function charNeedsImage(c: any): boolean {
    const archive = `${(c as any)?.appearance_permanent || (c as any)?.appearancePermanent || ''} ${(c as any)?.description || ''}`
    const linkedCount = (ctx.sbs.value || []).filter((sb: any) => {
      const ids = sb?.character_ids || sb?.characterIds || []
      return Array.isArray(ids) && ids.map(Number).includes(Number((c as any)?.id))
    }).length
    const visibleInAnyShot = (c as any)?.visible_in_any_shot ?? (c as any)?.visibleInAnyShot
    if (isManuallyCreatedCharacter(c)) return true
    return characterCanGenerateImages({
      linkedStoryboardCount: linkedCount,
      archiveText: archive,
      visibleInAnyShot: visibleInAnyShot === undefined ? undefined : !!visibleInAnyShot,
    })
  }
  // ★ 分母 = 应有形象图的角色数 (需生成的 ∪ 已经有图的); 分子 = 已有形象图的角色数 ⇒ 比例恒 ≤ 1
  const charImageStep = computed(() => countCharacterImageStep((visualChars.value || []).map((c: any) => ({
    needsImage: charNeedsImage(c),
    hasImage: !!(c.image_url || c.imageUrl),
  }))))

  function prodStepDone(id: string) {
    // ★ msg-20261224-004: 判定口径 = 分子分母同源（分母 = 应有形象图的角色数）
    if (id === 'chars') return charImageStep.value.done
    if (id === 'scenes') return !!(ctx.scenes.value?.length ?? 0) && sceneImgCount.value === (ctx.scenes.value?.length ?? 0)
    if (id === 'props') return !!(ctx.keyProps.value?.length ?? 0) && propImgCount.value === (ctx.keyProps.value?.length ?? 0)
    if (id === 'dubbing') return !!(ctx.sbs.value?.length ?? 0) && (!ttsEligibleCount.value || ttsGeneratedCount.value === ttsEligibleCount.value)
    if (id === 'shots') return !!(ctx.sbs.value?.length ?? 0) && shotImgCount.value === (ctx.sbs.value?.length ?? 0)
    if (id === 'videos') return !!(ctx.sbs.value?.length ?? 0) && shotVidCount.value === (ctx.sbs.value?.length ?? 0)
    if (id === 'compose') return !!(ctx.sbs.value?.length ?? 0) && ctx.composedCount.value === (ctx.sbs.value?.length ?? 0)
    return false
  }

  const canExport = computed(() => !!(ctx.sbs.value?.length ?? 0) && ctx.composedCount.value === (ctx.sbs.value?.length ?? 0))

  function goNextProd() {
    if (prodTabIdx.value < (prodTabDefs.value?.length ?? 0) - 1) {
      prodTabIdx.value++
    } else {
      ctx.panel.value = 'export'
    }
  }

  // Script step navigation
  const stepLabels = ['原始内容', 'AI 改写', '提取', '音色', '分镜']
  const prevStepLabel = computed(() => ctx.scriptStep.value > 0 ? stepLabels[ctx.scriptStep.value - 1] : '')
  const nextStepLabel = computed(() => {
    if (ctx.scriptStep.value === 4) return '进入制作'
    return stepLabels[ctx.scriptStep.value + 1] || ''
  })
  const canGoNext = computed(() => {
    if (ctx.scriptStep.value === 0) return !!ctx.localRaw.value.trim()
    if (ctx.scriptStep.value === 1) return !!ctx.localScript.value.trim() || !!ctx.scriptContent.value
    if (ctx.scriptStep.value === 2) return (ctx.chars.value?.length ?? 0) > 0
    if (ctx.scriptStep.value === 3) return ctx.charsVoiced.value > 0
    if (ctx.scriptStep.value === 4) return (ctx.sbs.value?.length ?? 0) > 0
    return false
  })
  function goPrevStep() { if (ctx.scriptStep.value > 0) ctx.scriptStep.value-- }
  function goNextStep() {
    if (ctx.scriptStep.value === 0 && ctx.localRaw.value.trim()) { saveRaw() }
    if (ctx.scriptStep.value === 1 && ctx.localScript.value.trim()) { saveScr() }
    if (ctx.scriptStep.value === 4) { ctx.panel.value = 'production'; return }
    if (canGoNext.value) ctx.scriptStep.value++
  }

  const prodTabDefs = computed(() => [
    { id: 'chars', label: '角色形象', icon: 'Users', badge: charImageStep.value.expected ? `${charImageStep.value.withImage}/${charImageStep.value.expected}` : '' },
    { id: 'scenes', label: '场景图片', icon: 'MapPin', badge: sceneImgCount.value ? `${sceneImgCount.value}/${(ctx.scenes.value?.length ?? 0)}` : '' },
    { id: 'props', label: '道具图片', icon: 'Package', badge: propImgCount.value ? `${propImgCount.value}/${(ctx.keyProps.value?.length ?? 0)}` : '' },
    { id: 'dubbing', label: '配音生成', icon: 'Mic2', badge: '' },
    { id: 'shots', label: '镜头图片', icon: 'ImageIcon', badge: shotImgCount.value ? `${shotImgCount.value}/${(ctx.sbs.value?.length ?? 0)}` : '' },
    { id: 'videos', label: '视频生成', icon: 'Videotape', badge: shotVidCount.value ? `${shotVidCount.value}/${(ctx.sbs.value?.length ?? 0)}` : '' },
    { id: 'compose', label: '视频合成', icon: 'Layers', badge: ctx.composedCount.value ? `${ctx.composedCount.value}/${(ctx.sbs.value?.length ?? 0)}` : '' },
  ])

  const mainStageDefs = [
    { id: 'script', label: '剧本', desc: '内容改写与整理', icon: 'FileText' },
    { id: 'assets', label: '资产', desc: '角色、场景与音色', icon: 'FolderKanban' },
    { id: 'storyboard', label: '分镜', desc: '镜头制作与合成', icon: 'Clapperboard' },
    { id: 'export', label: '导出', desc: '拼接与成片输出', icon: 'Download' },
  ]

  const sidebarSections = computed(() => ([
    {
      id: 'script',
      label: '剧本',
      items: [
        { key: 'script:raw', label: '原始内容', desc: '', icon: 'FileText', done: !!ctx.rawContent.value },
        { key: 'script:rewrite', label: 'AI 改写', desc: '', icon: 'FileText', done: !!ctx.scriptContent.value },
        { key: 'script:extract', label: '提取', desc: '', icon: 'Users', done: !!(ctx.chars.value?.length ?? 0) },
        { key: 'script:voice', label: '音色', desc: '', icon: 'Mic2', done: !!(ctx.chars.value?.length ?? 0) && ctx.charsVoiced.value === (ctx.chars.value?.length ?? 0) },
        { key: 'script:storyboard', label: '分镜', desc: '', icon: 'Clapperboard', done: !!(ctx.sbs.value?.length ?? 0) },
      ],
    },
    {
      id: 'production',
      label: '制作',
      items: [
        { key: 'prod:chars', label: '角色形象', desc: '', icon: 'Users', done: prodStepDone('chars') },
        { key: 'prod:scenes', label: '场景图片', desc: '', icon: 'MapPin', done: prodStepDone('scenes') },
        { key: 'prod:props', label: '道具图片', desc: '', icon: 'Package', done: prodStepDone('props') },
        { key: 'prod:dubbing', label: '配音生成', desc: '', icon: 'Mic2', done: prodStepDone('dubbing') },
        { key: 'prod:shots', label: '镜头图片', desc: '', icon: 'ImageIcon', done: prodStepDone('shots') },
        { key: 'prod:videos', label: '视频生成', desc: '', icon: 'Videotape', done: prodStepDone('videos') },
        { key: 'prod:compose', label: '视频合成', desc: '', icon: 'Layers', done: prodStepDone('compose') },
      ],
    },
    {
      id: 'export',
      label: '导出',
      items: [
        { key: 'export:merge', label: '拼接导出', desc: '', icon: 'Download', done: !!ctx.mergeUrl.value },
        // ★ Sprint 26 Task A: 'export:free' (自由创作) 已移到顶层页 /free, 这里不再有它的进度项
        // Sprint 10 PM msg-20261014-001 task G: 视频生成定时计划 (项目内 node-cron 调度)
        { key: 'export:video-schedule', label: '视频生成定时计划', desc: '', icon: 'Clock', done: false },
      ],
    },
  ]))

  const activeMainStage = computed(() => {
    if (ctx.panel.value === 'export') return 'export'
    if (ctx.panel.value === 'production') {
      return ['chars', 'scenes'].includes(prodTab.value) ? 'assets' : 'storyboard'
    }
    if (ctx.scriptStep.value <= 1) return 'script'
    if (ctx.scriptStep.value <= 3) return 'assets'
    return 'storyboard'
  })

  function mainStageDone(stageId: string) {
    if (stageId === 'script') return !!ctx.scriptContent.value
    if (stageId === 'assets') {
      const charsReady = !!(ctx.chars.value?.length ?? 0) && ctx.charsVoiced.value === (ctx.chars.value?.length ?? 0)
      const charImagesReady = !visualCharTotal.value || charImgCount.value === visualCharTotal.value
      const sceneImagesReady = !(ctx.scenes.value?.length ?? 0) || sceneImgCount.value === (ctx.scenes.value?.length ?? 0)
      return charsReady && charImagesReady && sceneImagesReady
    }
    if (stageId === 'storyboard') {
      const shotsReady = !(ctx.sbs.value?.length ?? 0) || (shotImgCount.value === (ctx.sbs.value?.length ?? 0) && shotVidCount.value === (ctx.sbs.value?.length ?? 0) && ctx.composedCount.value === (ctx.sbs.value?.length ?? 0))
      return shotsReady
    }
    if (stageId === 'export') return !!ctx.mergeUrl.value
    return false
  }

  function goMainStage(stageId: string) {
    if (stageId === 'script') { ctx.panel.value = 'script'; return }
    if (stageId === 'assets') { ctx.panel.value = 'production'; prodTab.value = 'chars'; return }
    if (stageId === 'storyboard') { ctx.panel.value = 'production'; prodTab.value = 'shots'; return }
    if (stageId === 'export') { ctx.panel.value = 'export'; return }
  }

  const activeSubSteps = computed(() => {
    if (ctx.panel.value === 'export') return []
    if (ctx.panel.value === 'production') {
      return sidebarSections.value.find(s => s.id === 'production')?.items.filter(item => item.key.startsWith('prod:')) || []
    }
    return sidebarSections.value.find(s => s.id === 'script')?.items || []
  })

  const activeSubStepKey = computed(() => {
    if (ctx.panel.value === 'production') {
      return `prod:${prodTab.value}`
    }
    if (ctx.panel.value === 'script') {
      return `script:${['raw', 'rewrite', 'extract', 'voice', 'storyboard'][ctx.scriptStep.value] || 'raw'}`
    }
    if (ctx.panel.value === 'export') {
      return `export:${exportTab.value}`
    }
    return ''
  })

  const sidebarJumpSteps = computed(() => {
    return sidebarSections.value.flatMap(section => section.items.filter(item => prodStepDone(item.key.split(':')[1]) || ['prod:dubbing'].includes(item.key)))
  })

  const bubbleSteps = computed(() => {
    const isProd = ctx.panel.value === 'production'
    const sectionId = isProd ? 'production' : 'script'
    return sidebarSections.value.find(s => s.id === sectionId)?.items || []
  })

  const activeBubbleKey = computed(() => {
    if (ctx.panel.value === 'production') {
      return `prod:${prodTab.value}`
    }
    if (ctx.panel.value === 'script') {
      return `script:${['raw', 'rewrite', 'extract', 'voice', 'storyboard'][ctx.scriptStep.value] || 'raw'}`
    }
    if (ctx.panel.value === 'export') {
      return `export:${exportTab.value}`
    }
    return ''
  })

  const showBottomBubble = computed(() => ctx.panel.value === 'script' || ctx.panel.value === 'production')

  function goSubStep(key: string) {
    const [section, step] = key.split(':')
    if (section === 'script') {
      ctx.panel.value = 'script'
      const stepIdx = ['raw', 'rewrite', 'extract', 'voice', 'storyboard'].indexOf(step)
      if (stepIdx >= 0) ctx.scriptStep.value = stepIdx
      return
    }
    if (section === 'prod') {
      ctx.panel.value = 'production'
      prodTab.value = step
      return
    }
    if (section === 'export') {
      ctx.panel.value = 'export'
      // export:merge / export:video-schedule — 设置对应的子 tab
      // ★ Sprint 26 Task A: 'free' 已移到顶层页 /free
      if (step === 'merge' || step === 'video-schedule') {
        exportTab.value = step
      }
    }
  }

  const pipelineProgress = computed(() => {
    const sections = sidebarSections.value
    const all = sections.flatMap(s => s.items)
    const done = all.filter(i => i.done).length
    return `${done}/${all.length}`
  })

  const currentStageLabel = computed(() => {
    if (ctx.panel.value === 'export') return '导出'
    if (ctx.panel.value === 'production') {
      const tab = prodTabDefs.value.find(t => t.id === prodTab.value)
      return tab?.label || ''
    }
    return stepLabels[ctx.scriptStep.value] || ''
  })

  const currentMainStageLabel = computed(() => {
    const stage = mainStageDefs.find(s => s.id === activeMainStage.value)
    return stage?.label || ''
  })

  const currentSubStageLabel = computed(() => {
    const current = activeSubSteps.value.find(step => step.key === activeSubStepKey.value)
    return current?.label || currentStageLabel.value
  })

  const scriptSteps = computed(() => {
    const hasScript = !!ctx.scriptContent.value
    const hasChars = (ctx.chars.value?.length ?? 0) > 0 && hasScript
    const hasVoice = ctx.charsVoiced.value > 0 && hasChars
    const hasSbs = (ctx.sbs.value?.length ?? 0) > 0
    return [
      { label: '原始内容', state: ctx.rawContent.value ? 'done' : 'active', spinning: false },
      { label: 'AI 改写', state: hasScript ? 'done' : (ctx.rawContent.value ? 'active' : ''), spinning: ctx.agentRunningType.value === 'script_rewriter' },
      { label: '提取', state: hasChars ? 'done' : (hasScript ? 'active' : ''), spinning: ctx.agentRunningType.value === 'extractor' },
      { label: '音色', state: hasVoice ? 'done' : (hasChars ? 'active' : ''), spinning: ctx.agentRunningType.value === 'voice_assigner' },
      { label: '分镜', state: hasSbs ? 'done' : (hasVoice ? 'active' : ''), spinning: ctx.agentRunningType.value === 'storyboard_breaker' },
    ]
  })

  // isNarratorCharacter 已抽到 utils/character.ts (Nuxt 3 auto-import)
  const visualChars = computed(() => ctx.chars.value.filter(c => !isNarratorCharacter(c)))

  return {
    // state
    prodTab, prodTabIdx, exportTab, frameMode, frameModeOptions,
    // counts
    charImgCount, sceneImgCount, propImgCount, ttsEligibleCount, ttsGeneratedCount, shotImgCount, shotVidCount, visualCharTotal, visualChars, charImageStep,
    // gating
    prodStepDone, canExport, goNextProd,
    // script step nav
    stepLabels, prevStepLabel, nextStepLabel, canGoNext, goPrevStep, goNextStep,
    // production tabs
    prodTabDefs, mainStageDefs,
    // sidebar / progress
    sidebarSections, activeMainStage, mainStageDone, goMainStage,
    activeSubSteps, activeSubStepKey, sidebarJumpSteps,
    bubbleSteps, activeBubbleKey, showBottomBubble, goSubStep,
    pipelineProgress, currentStageLabel, currentMainStageLabel, currentSubStageLabel,
    scriptSteps,
  }
}
