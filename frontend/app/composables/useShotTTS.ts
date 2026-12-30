import { storyboardAPI } from '~/composables/useApi'
import { ref } from 'vue'
import { toast } from 'vue-sonner'
// ★ Sprint 41 (PM msg-20261113-175): 批量策略共享 (并发闸门 + 退避重试 + 可重试标记)
import {
  runBatchWithRetry, runWithConcurrency,
  loadBatchConcurrency, isRetryableMessage, stripRetryableMarker,
} from '~/composables/useBatchPolicy'
import type { Ref, ComputedRef } from 'vue'
// ★ msg-20261208-030 (AC2/AC3): 配音失败原因的可读分类 (纯函数)
import { parseTTSFailure, parseTTSVoiceFallback, type TTSFailureInfo } from '~/utils/tts-failure-kind'

type Deps = {
  ctx: {
    sbs: Ref<any[]>
  },
  refresh: () => Promise<void>,
}

/**
 * ★ Sprint 54 T2 (PM msg-20261118-215 追加): 批量配音的【取数口径】(纯函数 → 可离线断言)
 *
 *  · generate      → 只处理【还没有配音】的镜 (现有『批量生成』的语义, 一个字不许变)
 *  · retryFailures → 按【失败清单】取 (★ 不看有没有配音:
 *      重新生成失败的镜恰恰还持有一份旧音频 → 若先按 !hasTTS 过滤, 那些镜永远轮不到重试)
 */
export function pickBatchTTSTargets(
  shots: any[],
  failures: Array<{ storyboardId: number }>,
  mode: 'generate' | 'retryFailures',
  hasDialogue: (sb: any) => boolean,
  hasTTS: (sb: any) => boolean,
): any[] {
  if (mode === 'retryFailures') {
    const failed = new Set((failures || []).map(f => f.storyboardId))
    return (shots || []).filter(sb => hasDialogue(sb) && failed.has(sb.id))
  }
  return (shots || []).filter(sb => hasDialogue(sb) && !hasTTS(sb))
}

export function useShotTTS(deps: Deps) {
  const { ctx, refresh } = deps

  // 单镜配音生成 pending 状态 — 模板用 isPendingTTS(sb.id) 绑 :disabled + 改按钮文字
  // v17 修 button disabled 时漏了 TTS (修了 useImageGeneration/useVideoGeneration/useGridTool)
  // 这里补上, 避免用户连点触发重复请求 / 看不到正在生成反馈
  const pendingTTSIds = ref<number[]>([])
  function isPendingTTS(id: number) {
    return pendingTTSIds.value.includes(id)
  }

  /**
   * ★ msg-20261208-030 (AC2/AC3): 单镜配音【失败原因】(镜 id → 可读原因)。
   *   ★ 为什么要有: 后端失败时不写 DB → 卡片上只剩『尚未生成语音文件』, 用户完全看不到原因
   *     (2026-12-08 用户截图: 说话人「鬼」那镜点生成必然 400, 界面毫无提示)。
   *   ★ kind 区分『音色/参数不合法』与『内容审核拒绝』(AC3) —— 不再都显示成同一句『生成失败』。
   */
  const shotTTSFailures = ref<Record<number, TTSFailureInfo>>({})

  function getShotTTSFailure(storyboardId: number): TTSFailureInfo | null {
    return shotTTSFailures.value[storyboardId] || null
  }

  function clearShotTTSFailure(storyboardId: number) {
    delete shotTTSFailures.value[storyboardId]
  }

  // Pattern that matches speaker prefixes for which we should NOT generate TTS
  // (pure ambient audio / SFX / BGM — these need no voiceover).
  const IGNORE_TTS_SPEAKERS = /^(环境音|环境声|音效|效果音|sfx|sound ?effect|bgm|背景音|背景音乐|ambient)$/i

  // Pattern that matches a dialogue body which should be skipped
  // (no dialogue / placeholder / pure ambient / SFX cues).
  const IGNORE_TTS_TEXT = /^(无|无对白|无台词|无旁白|无需配音|无需对白|none|null|n\/a|na|环境音|环境声|音效|效果音|纯音效|纯环境音|只有环境音|仅环境音|背景音|背景音乐|bgm|sfx|ambient)$/i

  function getDialogueSpeakerRaw(sb: any) {
    const dialogue = sb?.dialogue?.trim() || ''
    const match = dialogue.match(/^(.+?)[:：]/)
    return match ? match[1].replace(/[（(].+?[)）]/g, '').trim() : ''
  }

  function getDialogueText(sb: any) {
    const dialogue = sb?.dialogue?.trim() || ''
    if (!dialogue) return ''
    // ★ Sprint 24 fix_2 (PM msg-20261026-104): 原来用 /^.+?[:：]\s*/ 剥 speaker 前缀, 没加 m flag
    //   → ^ 只匹配【整个字符串的开头】→ 多行台词只有第一行的前缀被剥掉, 第二行的还在正文里
    //   (显示成 '林达，送单的。 王秀兰：好，进来坐会儿吧。' —— 看着像林达在念'王秀兰：')。
    //   改成【逐行】剥, 每行各自去掉自己的前缀。
    //   ⚠️ 只影响这张卡片上的文案 —— 配音内容走 tts_segments (不经过这个字符串),
    //      编辑弹窗的初值/保存也用的是 sb?.dialogue 原始串, 不会把第二行的前缀删掉。
    return dialogue
      .split(/\r?\n/)
      .map(l => l.trim().replace(/^.+?[:：]\s*/, '').trim())
      .filter(Boolean)
      .join(' ')
  }

  // Strip leading / trailing full-width and half-width parens plus
  // surrounding whitespace from the dialogue body. Shot plans sometimes
  // write values like "旁白：（无对白）" or "旁白:(无对白)" and the raw
  // text would not match IGNORE_TTS_TEXT, leaking an empty narrator
  // card into the dubbing list with a 生成配音 button enabled.
  function normalizeDialogueBody(text: string) {
    return (text || '')
      .replace(/^[\s\uFF08(]+|[\s\uFF09)]+$/g, '')
      .trim()
  }

  function getDialogueBodyNormalized(sb: any) {
    return normalizeDialogueBody(getDialogueText(sb))
  }

  function isTTSIgnorable(sb: any) {
    const speaker = getDialogueSpeakerRaw(sb)
    const text = getDialogueBodyNormalized(sb)
    if (!sb?.dialogue?.trim()) return true
    if (speaker && IGNORE_TTS_SPEAKERS.test(speaker)) return true
    if (!text) return true
    if (IGNORE_TTS_TEXT.test(text)) return true
    return false
  }

  function hasDialogue(sb: any) { return !isTTSIgnorable(sb) }
  function hasTTS(sb: any) { return !!(sb?.tts_audio_url || sb?.ttsAudioUrl) }
  function getTTSUrl(sb: any) { return sb?.tts_audio_url || sb?.ttsAudioUrl || '' }

  // 解析后端存的 tts_segments(JSON 数组 [{ speaker, text, voice, isNarrator, segmentPath }])
  // 老 TTS 记录(只有 ttsAudioUrl 没有 ttsSegments)返回 null
  function getTTSSegments(sb: any) {
    const raw = sb?.tts_segments || sb?.ttsSegments
    if (!raw) return null
    try {
      const arr = typeof raw === 'string' ? JSON.parse(raw) : raw
      return Array.isArray(arr) ? arr : null
    } catch { return null }
  }

  /**
   * ★ Sprint 51 T3 (PM msg-20261117-204): 音高体检结果 ——
   *   后端在生成后实测了基频; 判为异常的段会自动降参重试, 3 次仍异常就标出来让用户知道。
   *   返回: anomaly=有没有兜不住的异常段, retries=重试了几次, f0Hz=最高实测基频
   */
  function getPitchAnomalyInfo(sb: any): { anomaly: boolean; retries: number; f0Hz: number } {
    const segs = getTTSSegments(sb) as any[] | null
    if (!segs || !segs.length) return { anomaly: false, retries: 0, f0Hz: 0 }
    let anomaly = false
    let retries = 0
    let f0Hz = 0
    for (const g of segs) {
      if (g?.pitchAnomaly) anomaly = true
      const r = Number(g?.pitchRetries || 0)
      if (r > retries) retries = r
      const f = Number(g?.f0Hz || 0)
      if (f > f0Hz) f0Hz = f
    }
    return { anomaly, retries, f0Hz }
  }

  // 台词有几段 (按行/分号计) —— 多角色规范化后是多行, 卡片上要能一眼看出
  function getDialogueLineCount(sb: any) {
    const d = (sb?.dialogue || '').trim()
    if (!d) return 0
    return d.split(/\r?\n|;/).map((l: string) => l.trim()).filter(Boolean).length
  }

  function getDialogueSpeaker(sb: any) {
    const speaker = getDialogueSpeakerRaw(sb)
    if (!speaker) return '旁白'
    return speaker
  }

  async function genShotTTS(sb: any) {
    if (!isPendingTTS(sb.id)) pendingTTSIds.value.push(sb.id)
    try {
      await storyboardAPI.generateTTS(sb.id)
      clearShotTTSFailure(sb.id)
      toast.success(`镜头 #${sb.storyboard_number || sb.storyboardNumber || sb.id} 配音已生成`)
      await refresh()
    } catch (e: any) {
      // ★ msg-20261208-030 (AC2): 失败原因留在卡片上 (不只是 toast 一闪而过)
      shotTTSFailures.value[sb.id] = parseTTSFailure(e?.message || '生成失败')
      toast.error(e?.message || '生成失败')
    } finally {
      pendingTTSIds.value = pendingTTSIds.value.filter(item => item !== sb.id)
    }
  }

  /**
   * ★ Sprint 41 T2/T3/T4 (PM msg-20261113-175): 批量配音
   *   · T3 并发闸门: 以前 Promise.allSettled 一次性全发 → 16 条必撞 RPM;
   *     现在最多同时跑 N 条 (N = 共享的并发上限, 与批量生图同一份配置)
   *   · T2 退避重试: provider 临时错误 (『rate limit exceeded(RPM)』等, 后端打了【可重试】标记)
   *     → 最多 3 次尝试 (30s → 60s 递增); 不可重试的直接交回
   *   · T4 失败明细: 点名是哪个镜 + 属于哪一类原因 + 带 provider 原始错误文本
   */
  const batchTTSFailures = ref<Array<{
    storyboardId: number
    shotNumber: number
    reason: string
    detail?: string
    retryable?: boolean
    attempts?: number
  }>>([])

  async function batchShotTTS(opts?: { retryFailures?: boolean }) {
    // ★ Sprint 54 T2 (PM msg-20261118-215 追加): 取数口径抽成纯函数
    //   ★ retryFailures 【不能】被『只补没有配音的』这层前置过滤卡住:
    //     批量【重新生成】失败的镜, 后端抛错时不写 DB → tts_audio_url 还是旧值 → hasTTS=true
    //     → 恰恰是【应该重试】的那些镜被那一层排掉了 (逻辑正好反了)
    const pending = pickBatchTTSTargets(
      ctx.sbs.value,
      batchTTSFailures.value,
      opts?.retryFailures ? 'retryFailures' : 'generate',
      hasDialogue,
      hasTTS,
    )
    if (!pending.length) {
      // pending is 0: either every eligible sb already has TTS, or no sb has dialogue at all.
      // Disambiguate via inline count (avoid cross-composable dep on ttsEligibleCount).
      const eligibleCount = ctx.sbs.value.filter(sb => hasDialogue(sb)).length
      if (opts?.retryFailures) toast.info('没有需要重试的配音')
      else toast.info(eligibleCount ? '所有镜头配音已生成' : '当前没有可生成的对白或旁白')
      return
    }
    await runBatchTTSList(pending, { successText: (n) => `已生成 ${n} 条镜头配音`, mode: 'generate' })
  }

  /**
   * ★ Sprint 54 (PM msg-20261118-215): 批量跑一段【镜头列表】的公共实现
   *   ★ 并发闸门 / 退避重试 / 失败明细 / pending 互斥 —— 全部复用『批量生成』这一套 (D3/D4)
   */
  async function runBatchTTSList(list: any[], opts: { successText: (ok: number) => string; mode: 'generate' | 'regenerate' }) {
    // 批量配音一次性 push 所有 id 进 pending, 模板批量按钮绑 isBatchTTSPending 整体置灰
    const pendingIds = list.map(sb => sb.id)
    for (const id of pendingIds) {
      if (!isPendingTTS(id)) pendingTTSIds.value.push(id)
    }
    const failures: typeof batchTTSFailures.value = []
    let okCount = 0
    try {
      // ★ T3: 并发闸门 (与批量生图共用同一份并发配置)
      await runWithConcurrency(list, loadBatchConcurrency(), async (sb) => {
        const shotNumber = Number(sb?.storyboard_number ?? sb?.storyboardNumber ?? sb?.id ?? 0)
        let lastDelay = 0
        // ★ T2: 只重试【这一条】(不整批重跑 → 不重复扣已成功那些的钱)
        const outcome = await runBatchWithRetry(
          async (attempt) => {
            try {
              await storyboardAPI.generateTTS(sb.id, attempt > 1
                ? { attempt, retry_delay_ms: lastDelay || null }
                : undefined)
              return { ok: true }
            } catch (e: any) {
              const msg = e?.message || '生成失败'
              return { ok: false, retryable: isRetryableMessage(msg), error: msg, reason: 'provider 报错' }
            }
          },
          { onRetry: (_a, _r, delayMs) => { lastDelay = delayMs } },
        )
        if (outcome.ok) { okCount++; return }
        const res = outcome.result
        failures.push({
          storyboardId: sb.id,
          shotNumber,
          // ★ Sprint 54 T2: 记清这镜是【批量生成】还是【批量重新生成】失败的
          //   (重新生成失败时后端没写 DB → 页面还显示着旧音频, 需要让用户看出"这镜没重生成成功")
          mode: opts.mode,
          reason: res.retryable
            ? `provider 临时错误 (已自动重试 ${outcome.attempts} 次仍失败, 等一会儿再点重试)`
            : 'provider 报错 (重试也没用, 看原始错误)',
          detail: stripRetryableMarker(res.error || ''),
          retryable: !!res.retryable,
          attempts: outcome.attempts,
        })
      })
      batchTTSFailures.value = failures
      if (okCount) toast.success(opts.successText(okCount))
      if (failures.length) toast.error(`${failures.length} 条镜头配音生成失败`)
      await refresh()
    } finally {
      pendingTTSIds.value = pendingTTSIds.value.filter(item => !pendingIds.includes(item))
    }
  }

  /**
   * ★ Sprint 54 (PM msg-20261118-215): 【批量重新生成】已有配音
   *   范围 = 本集【所有有台词的镜】(不管当前有没有配音)
   *   ★ 与『批量生成』(只补没有配音的镜) 并存, 两个按钮各司其职 (D1/D5: 不改『批量生成』的语义)
   *   ★ 复用同一套: 并发闸门 + 退避重试 + 失败明细 +『只重试失败的 N 条』(D3)
   *   ★ 破坏性操作 (会覆盖已有音频) → 二次确认由页面侧负责 (D2)
   */
  async function batchRegenerateShotTTS() {
    const all = ctx.sbs.value.filter(sb => hasDialogue(sb))
    if (!all.length) {
      toast.info('当前没有可生成的对白或旁白')
      return
    }
    await runBatchTTSList(all, { successText: (n) => `已重新生成 ${n} 条镜头配音`, mode: 'regenerate' })
  }

  // ── Sprint 18 Task C: 台词编辑弹窗 + 实时解析预览 ──
  //   为什么要这个: 多角色台词挤在一行时, 自动解析可能判错 (QA msg-20261021-078)。
  //   用户需要能看见"后端把它拆成了几段、每段是谁", 并手动改。
  //   ⚠️ 解析一律走后端 preview 接口 —— 前端自己做一份会跟后端 parser 漂移。
  const editTarget = ref<any>(null)
  const editText = ref('')
  const editPreview = ref<{ segments: any[]; normalized: string; changed: boolean; suspect: boolean } | null>(null)
  const editPreviewing = ref(false)
  const editSaving = ref(false)
  let editPreviewTimer: ReturnType<typeof setTimeout> | null = null

  function openEditDialog(sb: any) {
    editTarget.value = sb
    editText.value = sb?.dialogue || ''
    editPreview.value = null
    scheduleEditPreview()
  }

  function closeEditDialog() {
    editTarget.value = null
    editText.value = ''
    editPreview.value = null
    if (editPreviewTimer) { clearTimeout(editPreviewTimer); editPreviewTimer = null }
  }

  // 输入防抖 300ms —— 边打字边调接口会打爆后端
  function scheduleEditPreview() {
    if (editPreviewTimer) clearTimeout(editPreviewTimer)
    editPreviewTimer = setTimeout(() => { void runEditPreview() }, 300)
  }

  async function runEditPreview() {
    const sb = editTarget.value
    if (!sb) return
    editPreviewing.value = true
    try {
      const r = await storyboardAPI.previewDialogue(sb.id, { dialogue: editText.value })
      editPreview.value = r as any
    } catch {
      // 预览失败不打断编辑 —— 用户照样能改能存
      editPreview.value = null
    } finally {
      editPreviewing.value = false
    }
  }

  // 一键采用后端给的规范格式
  function applyNormalizedDialogue() {
    const n = editPreview.value?.normalized
    if (!n) return
    editText.value = n
    scheduleEditPreview()
  }

  async function saveEditDialog() {
    const sb = editTarget.value
    if (!sb) return
    editSaving.value = true
    try {
      await storyboardAPI.update(sb.id, { dialogue: editText.value })
      // 后端 PUT 在 body 含 dialogue 时会清掉 ttsAudioUrl + subtitleUrl —— 必须提示重新生成
      toast.success('台词已保存, 请重新生成配音')
      closeEditDialog()
      await refresh()
    } catch (e: any) {
      toast.error(e.message)
    } finally {
      editSaving.value = false
    }
  }

  /**
   * ★ msg-20261208-030 (AC2): 这镜有没有段是【兜底音色】合成的 (说话人没角色行 / 没配音色)
   */
  function hasTTSVoiceFallback(sb: any): boolean {
    return parseTTSVoiceFallback(getTTSSegments(sb)).used
  }

  function ttsVoiceFallbackReason(sb: any): string {
    return parseTTSVoiceFallback(getTTSSegments(sb)).reason || ''
  }

  /**
   * ★ Sprint 54 T2: 某镜是否在【最近一次批量】的失败清单里
   *   (批量重新生成失败时, 页面还显示着旧音频 → 用户要能看出"这镜没重生成成功")
   */
  function isBatchTTSFailed(storyboardId: number): boolean {
    return batchTTSFailures.value.some(f => f.storyboardId === storyboardId)
  }

  /**
   * ★ msg-20260730-027: 这一镜的台词有没有被【按音色语种】翻译过
   *   （成片按音色语种出声 ⇒ 韩语音色的台词会被翻成韩语）
   *   返回 { translated, languages } —— 配音页据此显示【已译韩语】标记（AC5：翻译了但用户看不到 = 不合格）
   */
  function getTTSTranslationInfo(sb: any): { translated: boolean; languages: string[] } {
    const segs = getTTSSegments(sb) as any[] | null
    if (!segs || !segs.length) return { translated: false, languages: [] }
    const languages = [...new Set(segs.map(s => String(s?.translatedTo || '').trim()).filter(Boolean))]
    return { translated: languages.length > 0, languages }
  }

  /** 配音页 tooltip：把【原文 → 译文】一起给出来（用户能看到到底翻成了什么） */
  function getTTSSegmentsTooltip(sb: any): string {
    const segs = getTTSSegments(sb) as any[] | null
    if (!segs) return ''
    return segs.map(s => {
      const speaker = String(s?.speaker || '')
      const origin = String(s?.text || '')
      const spoken = String(s?.spokenText || '')
      return spoken && spoken !== origin ? `${speaker}:${origin} → ${spoken}` : `${speaker}:${origin}`
    }).join('\n')
  }

  /** 失败镜的批次类型 (generate / regenerate) —— 页面用它决定提示文案 */
  function batchTTSFailureMode(storyboardId: number): 'generate' | 'regenerate' | null {
    const hit = batchTTSFailures.value.find(f => f.storyboardId === storyboardId)
    return (hit as any)?.mode ?? null
  }

  return {
    IGNORE_TTS_SPEAKERS, IGNORE_TTS_TEXT,
    getDialogueSpeakerRaw, getDialogueText, getDialogueBodyNormalized, isTTSIgnorable,
    hasDialogue, hasTTS, getTTSUrl,
    getTTSSegments, getDialogueSpeaker, getDialogueLineCount,
    // ★ Sprint 51 T3: 音高体检结果 (哪几镜异常 + 重试了几次)
    getPitchAnomalyInfo,
    pendingTTSIds, isPendingTTS,
    // ★ msg-20261208-030 (AC2/AC3): 单镜失败原因 (卡片上显示) + 兜底音色提示
    shotTTSFailures, getShotTTSFailure, clearShotTTSFailure,
    hasTTSVoiceFallback, ttsVoiceFallbackReason,
    // ★ msg-20260730-027: 台词被翻译过的标记 + 译文 tooltip（AC5 用户可见）
    getTTSTranslationInfo, getTTSSegmentsTooltip,
    genShotTTS, batchShotTTS,
    // ★ Sprint 54: 批量重新生成【已有】配音 (与『批量生成』并存)
    batchRegenerateShotTTS,
    // ★ Sprint 54 T2: 失败镜标记 (重新生成失败时页面还显示着旧音频 → 要让用户看出来)
    isBatchTTSFailed, batchTTSFailureMode,
    // ★ Sprint 54 T2: 批量取数口径 (纯函数, 便于离线断言)
    pickBatchTTSTargets,
    // ★ Sprint 41 T4: 批量配音的失败明细 (镜号 + 原因分类 + 原始错误)
    batchTTSFailures,
    editTarget, editText, editPreview, editPreviewing, editSaving,
    openEditDialog, closeEditDialog, scheduleEditPreview, applyNormalizedDialogue, saveEditDialog,
  }
}
