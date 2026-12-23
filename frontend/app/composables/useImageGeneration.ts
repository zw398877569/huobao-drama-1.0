import { toast } from 'vue-sonner'
// ★ Sprint 33 T5 (PM msg-20261103-140): 过渡镜工具 (接力跳过 / 首帧参考图规则)
import { isTransitionShot, isCharacterEntryTransition } from '~/utils/transition'
// ★ msg-20261213-009 (AC3/AC4): 尾帧提示的组装 (结果状态 + 运镜终点 + 与首帧的差异句; 缺失可查告警)
import { buildTailFrameComposition } from '~/utils/static-shot-policy'
// ★ msg-20261207-027: 生图失败终态判定 (含『内容审核拦下』的明确提示)
import { isImageGenerationFailedStatus, isModerationBlockedStatus, imageGenerationErrorMessage } from '~/utils/image-generation-status'
// ★ msg-20261203-003: 『上一镜尾帧』的指代口径 —— 同场景上一镜 (已跳过过渡镜), 镜号可能不是数字相邻那镜
import {
  relayTailBatchDependencyHint,
  relayTailMissingCopy,
  relayTailNotReadyCopy,
  relayTailWaitingCopy,
} from '~/utils/transition-tail-frame'
// ★ msg-20261130-004: 批量生成首尾帧的【勾选范围】纯函数 (范围过滤/依赖判定/增量-覆盖口径)
import {
  prevInChain as prevShotInChain,
  planBatchShotTasks,
  checkBatchShotDependency,
  estimateBatchShotSubmissions,
  shotNumberOf,
} from '~/utils/batch-shot-scope'
import type { BatchShotMode, BatchShotFrameType } from '~/utils/batch-shot-scope'
// ★ Sprint 36 (PM msg-20261106-155): 角色档案里的【剧情道具】剥离 (前后端同语义, 改动要同步)
import { stripPropsFromAppearance } from '~/utils/prop-guard'
// ★ msg-20261208-033 (AC4/AC11/AC12): 「本镜画面里有谁」判据 (前后端同语义, 改动要同步)
import {
  resolveVisibleCategories,
  trimAppearanceTextByVisibility,
  applyFaceVisibilityToAppearance,
  // ★ msg-20261211-002: 本镜可见度四档 (单一事实源) —— 角色档案按【本角色这一档】裁
  resolveCharacterVisibilityTier,
  mergeVisibleCategories,
} from '~/utils/shot-visibility'
// ★ msg-20261209-040 追加 AC9~AC12: 【呈现方式类镜头】判定 + 主体槽位文案 (纯函数 · 零 import)
import {
  isPresentationStyleShot,
  presentationStyleSubjectSection,
  silhouetteSubjectDescription,
} from '~/utils/shot-presentation-style'
// ★ msg-20261211-005: 参考图的【语义标签】(场景·旧屋 / 道具·彩笔 / 角色立绘·画皮女 / 外部图+原因)
import {
  classifyReferenceLabel,
  referenceSemanticLabel,
  EXTERNAL_REFERENCE_REASON,
  type ReferenceLabelEntry,
} from '~/utils/shot-ref-label'
// ★ msg-20261210-041: 本镜场景图取哪个 scene（过渡镜也取本镜自己的）+ 分镜行场景名称标签
import { shotSceneId } from '~/utils/shot-scene-ref'
// ★ msg-20261210-043: 角色【本集出镜 / 脸可见】判定 (与后端同语义)
import { characterCanGenerateImages } from '~/utils/character-episode-appearance'
// ★ msg-20261214-011: 人工新建的角色条目标记（sort_order = -1; 不改 DB schema）
import { isManuallyCreatedCharacter } from '~/utils/manual-character-flag'
// ★ msg-20261210-046: 参考图名额 —— 旧帧不进参考 + 挂脸图时道具图最多留 1 张 (纯函数)
import {
  shouldUseSameShotFrame,
  applyFaceSheetPropCap,
  selectShotReferenceAssets,
  planCharacterReferences,
  detectExplicitlyOffFrameCharacters,
} from '~/utils/shot-ref-slot'
// ★ msg-20261214-010: 一镜多形态时, 非实体呈现的形态不挂立绘与面部三视图（纯函数判定）
import { selectPhysicalForms } from '~/utils/shot-physical-forms'
// ★ msg-20261210-042: 【面部三视图】的挂载判定与用途说明 (纯函数)
import {
  shouldAttachFaceSheet,
  FACE_SHEET_KIND,
  FACE_SHEET_ROLE_LABEL,
  FULL_SHEET_ROLE_LABEL,
} from '~/utils/shot-face-ref'
import { characterAPI, sceneAPI, propsAPI, imageAPI } from '~/composables/useApi'
// ★ msg-20261206-022: 剧集制作页三个图片批量入口的【同类互斥】守卫 (纯函数 · 零 import)
import {
  canStartBatchImage,
  setBatchImageState,
  initialBatchImageStates,
  batchImageBlockedHint,
} from '~/utils/batch-image-guard'
import type { BatchImageKind, BatchImageState, BatchImageStates } from '~/utils/batch-image-guard'
// ★ Sprint 41 (PM msg-20261113-175): 批量策略共享 (并发闸门 + 退避重试 + 可重试标记)
import {
  runBatchWithRetry, runWithConcurrency,
  loadBatchConcurrency as loadSharedBatchConcurrency,
  saveBatchConcurrency as saveSharedBatchConcurrency,
  isRetryableMessage, stripRetryableMarker,
} from '~/composables/useBatchPolicy'
import type { Ref, ComputedRef } from 'vue'

type Deps = {
  ctx: {
    chars: Ref<any[]>
    scenes: Ref<any[]>
    keyProps: Ref<any[]>
    sbs: Ref<any[]>
    epId: ComputedRef<number>
    dramaId: number
  },
  refresh: () => Promise<void>,
  getFirstFrame: (s: any) => string | null,
  getLastFrame: (s: any) => string | null,
  getRefs: (s: any) => string[],
  getStoryboardCharacterNames: (s: any) => string[],
  getSceneName: (s: any) => string,
  watchAsyncResult: (check: () => boolean, attempts?: number, delay?: number) => Promise<void>,
  sleep: (ms: number) => Promise<void>,
  videoConfigLabel?: string,
  // ★ msg-20261207-023: 画风 token 不再由前端拼进 prompt ——
  //   原来前端把 drama 的画风 token 挂在 prompt【最后】(主体写完了才轮到它),
  //   模型先被前面那一大段内容描述带跑 ⇒ 用户选了『水彩』出来还是写实电影感。
  //   现在画风层统一在后端 (utils/visual-style-prompt.ts) 注入: token 前置 + 固定尾巴按风格走。
  /** 制作 tab 临时覆盖的图片配置 id，null 时回退到 episode 锁定配置 */
  imageConfigIdRef?: Ref<string | number | null>,
}

export type ShotFrameType = 'first_frame' | 'last_frame'

/** ★ msg-20261130-004: 一次批量运行的【范围 + 模式】 */
interface BatchRunCtx {
  /** 只跑这些任务 (key = `${shotId}:${frameType}`) —— 『重试失败的 N 张』 */
  taskFilter?: Set<string>
  /** 勾选范围 (null = 全集) */
  scopeSet: Set<number> | null
  /** missing = 只补缺失的; overwrite = 覆盖重生成 */
  mode: BatchShotMode
  /** 是不是勾选范围路径 (决定提示/计数口径) */
  scoped: boolean
}

/** ★ Sprint 38 (PM msg-20261110-164): 批量生成里失败的帧 */
export interface BatchShotFailure {
  storyboardId: number
  frameType: ShotFrameType
  shotNumber: number
  /** provider 报错 / 依赖没就绪 / 其它 */
  reason: string
  detail?: string
  /** ★ Sprint 41: 是不是 provider 的临时错误 (可重试) */
  retryable?: boolean
  /** ★ Sprint 41: 实际尝试了几次 */
  attempts?: number
}

export function useImageGeneration(deps: Deps) {
  const { ctx, refresh, getFirstFrame, getLastFrame, getRefs, getSceneName, watchAsyncResult, sleep, videoConfigLabel, imageConfigIdRef } = deps

  const pendingCharImageIds = ref<number[]>([])
  const pendingSceneImageIds = ref<number[]>([])
  const pendingPropImageIds = ref<number[]>([])
  const pendingShotFrameKeys = ref<string[]>([])

  // ── ★ msg-20261206-022: 三个图片批量入口的【同类互斥】状态 ──────────────────
  // ★ 为什么不用 pendingXxxIds 判定『批量在跑』: 那三个数组被【单个卡片的生成按钮】共用
  //   (genCharImg / genSceneImg / genPropImg 也会往里 push) ⇒ 用它判定会把『单个生成』
  //   误当成批量在跑。故另立 per-kind 的批次状态。
  // ★ 三类各一份 ⇒ 角色批量进行中不影响场景/道具的批量按钮 (AC4)。
  const batchImageStates = ref<BatchImageStates>(initialBatchImageStates())

  /** 这一类批量现在是不是在跑 */
  function isBatchImageRunning(kind: BatchImageKind): boolean {
    return !canStartBatchImage(batchImageStates.value, kind)
  }

  /**
   * 同步改某一类的批次状态 (★ 不 await —— 置位必须发生在任何 await 之前, 否则两次点击能穿过)。
   */
  function markBatchImageState(kind: BatchImageKind, state: BatchImageState) {
    batchImageStates.value = setBatchImageState(batchImageStates.value, kind, state)
  }

  // ── ★ Sprint 38 (PM msg-20261110-164): 分镜帧【批量生成】调度器状态 ──────────
  const batchShotRunning = ref(false)
  const batchShotDone = ref(0)
  const batchShotTotal = ref(0)
  const batchShotFailed = ref(0)
  // ★ [piweb] msg-20261222-018: 批量结果分两类 —— 真失败 vs 因依赖没就绪被跳过。
  //   原来两者都算进 batchShotFailed ⇒ 截图里出现"0 成功 10 失败"（其实 9 张是跳过）, 会误导用户。
  const batchShotRealFailures = computed(() => batchShotFailures.value.filter(f => f.reason !== '依赖没就绪'))
  const batchShotSkipped = computed(() => batchShotFailures.value.filter(f => f.reason === '依赖没就绪'))
  const batchShotCurrent = ref<string[]>([])     // 正在跑的镜 (显示用)
  const batchShotFailures = ref<BatchShotFailure[]>([])
  const batchShotInterrupted = ref(false)
  const batchShotConcurrency = ref(3)            // 并发上限 (可配, localStorage 持久化)

  // ── ★ msg-20261130-004: 勾选范围 (只给【勾选的镜】批量生成首尾帧) ───────────
  // ★ 口径⑥: 勾选状态【不持久化】(刷新 / 切集即清空) → 只放内存 ref, 不写 localStorage
  const batchShotSelectedIds = ref<number[]>([])
  /** 本次【勾选范围】运行的摘要 (全量老路径不写 → 老 UI 逐字不变) */
  const batchShotSummary = ref('')
  /** 上次运行的范围 (『重试失败的 N 张』要沿用同一范围 + 同一模式) */
  const batchShotLastScope = ref<{ shotIds: number[] | null; mode: BatchShotMode } | null>(null)
  const batchShotSelectedCount = computed(() => batchShotSelectedIds.value.length)
  /**
   * ★ qa-20261130-003: 本轮批量跑的是【全量】还是【勾选范围】。
   *   ★ 两个按钮同时显示成『勾选路径』的样子 → 用户分不清这轮在跑什么 (用户实际跑了全集)。
   *   → 按钮文案 / 进度条按这个分流: 全量轮只体现全集, 勾选轮只体现勾选范围。
   *   (跑完后【不清空】→ 进度条在失败明细那会儿也能显示正确的范围标签)
   */
  const batchShotRunScope = ref<{ scoped: boolean; shotCount: number; mode: BatchShotMode } | null>(null)

  function toggleBatchShotSelection(id: number) {
    const cur = batchShotSelectedIds.value
    batchShotSelectedIds.value = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]
  }
  function selectAllBatchShots() {
    batchShotSelectedIds.value = (ctx.sbs.value || []).map((s: any) => s.id)
  }
  function clearBatchShotSelection() {
    batchShotSelectedIds.value = []
  }
  // 切集 → 勾选清空 (口径⑥: 不持久化)
  watch(() => ctx.epId.value, () => { batchShotSelectedIds.value = [] })


  /** 场景/道具的图片 URL (snake/camel 双写兼容) */
  function imageUrlOf(row: any): string | null {
    return row?.image_url || row?.imageUrl || null
  }

  function framePendingKey(id: number, frameType: string) {
    return `${id}:${frameType}`
  }
  function isPendingCharImage(id: number) {
    return pendingCharImageIds.value.includes(id)
  }
  function isPendingSceneImage(id: number) {
    return pendingSceneImageIds.value.includes(id)
  }
  function isPendingPropImage(id: number) {
    return pendingPropImageIds.value.includes(id)
  }
  function isPendingShotFrame(id: number, frameType: string) {
    return pendingShotFrameKeys.value.includes(framePendingKey(id, frameType))
  }

  /**
   * ★ Sprint 28 Task A (PM msg-20261028-128): 参考图的数量上限与优先级。
   *
   * 原来是『先来先占, 攒够 6 张就不收了』→ 加了接力图之后, 角色多的镜头会把关键的角色图挤掉
   * (用户/PM 都点名过这个风险)。改成【按优先级取前 6 张】:
   *   接力(上一镜末帧) > 角色 > 场景 > 本镜首/尾帧 > 其它参考图
   * → 角色图(决定脸, 掉了就换脸)优先于场景图(决定空间; 而接力图本身已经提供了空间延续信息)。
   *   实测: 5 个角色的镜头 = 接力1 + 角色5 = 6 张, 角色图全保住, 只挤掉场景图;
   *   6 个角色(极端情况)会挤掉 1 张角色图 —— 被挤掉的会 console.warn 出来。
   */
  const SHOT_REFERENCE_LIMIT = 6

  /**
   * ★ 接力图放在参考图数组的第几位: 'first' = 置首 (默认), 'last' = 追加到末尾。
   *
   * PM 单里让 dev 实测两种顺序 (A=[上一镜末帧,场景,角色] / B=[场景,角色,上一镜末帧]) 哪个
   * 『空间延续』更明显 —— 我没法自己跑生图做 A/B 对比 (没有成片判读能力), 所以做成常量:
   * 实测后改这一行就能切换。
   *
   * 默认 'first' 的理由: 用户的核心诉求是【空间连续性】(『两个视频之间毫无关联』『衔接割裂』),
   * 而 nano-banana 对参考图数组的【第一张】权重最高 (它通常被当作主图);
   * 过度照抄上一镜的风险, 用 prompt 里的『承接但不要重复』指引来压 (见 buildShotImagePrompt)。
   */
  const SHOT_RELAY_REFERENCE_POSITION: 'first' | 'last' = 'first'

  /**
   * 找到上一镜 (同 episode 内 storyboard_number = 当前 - 1) —— 接力参考的来源。
   *
   * ★ Sprint 28 Task A: D2 决策是【全链接力】—— 用户反例『人物从屋内走到屋外, 屋内是一个分镜
   *   屋外是另一个, 同场景内接力的话这两个分镜割裂感依然很强烈』→ 场景边界 ≠ 叙事断点,
   *   所以【跨场景也接力】, 只按镜头序号找上一镜, 不看 scene。
   */
  function findPrevShot(sb: any) {
    const num = Number(sb?.storyboard_number ?? sb?.storyboardNumber ?? 0)
    if (!num) return null
    // ★ Sprint 33 T5 (PM msg-20261103-140): 【跳过过渡镜】——
    //   过渡镜的尾帧 = 后一镜的首帧 (同一张图, 保证接缝连续) → 如果后一镜的首帧再参考
    //   过渡镜的尾帧就成环了 (自己参考自己)。所以往回找【第一个非过渡镜】。
    //   ★ 对过渡镜自己也没影响: 过渡镜的上一镜一定不是过渡镜 (每个边界至多 1 个)。
    for (let n = num - 1; n >= 1; n--) {
      const found = ctx.sbs.value.find((s: any) => {
        const sn = Number(s?.storyboard_number ?? s?.storyboardNumber ?? 0)
        return sn === n
      })
      if (!found) return null          // 中间缺号 → 没有上一镜
      if (!isTransitionShot(found)) return found
    }
    return null
  }

  /**
   * 本镜与上一镜是不是【同一个场景】(Sprint 28 fix_1, PM msg-20261028-129)。
   *
   * ★ 为什么要在意: 接力指引如果写死"必须承接同一空间", 跨场景时就是自相矛盾 ——
   *   上一镜的末帧跟本镜根本不是同一个空间 (ep17: 镜1~5=scene51 楼道, 镜6~13=scene52 室内;
   *   镜5→镜6 正是跨场景), 模型会把上一场景的空间元素带进本镜 → 场景污染。
   *   同场景的措辞不能改弱 (那是接力的主要价值), 跨场景要换成"只承接与空间无关的连续性"。
   * 拿不到 scene_id 时保守按【同场景】处理 (维持原行为, 不误判)。
   */
  function isSameSceneAsPrevShot(sb: any): boolean {
    const prev = findPrevShot(sb)
    if (!prev) return true
    const cur = sb?.scene_id ?? sb?.sceneId ?? null
    const pre = prev.scene_id ?? prev.sceneId ?? null
    if (cur === null || pre === null) return true
    return Number(cur) === Number(pre)
  }

  /**
   * 名字的 n-gram 是否出现在文本里 (中文没有空格分词, 用 3-gram 近似)。
   * ★ 用 3 而不是 2: 2-gram 太松 (道具名「手机订单备注」会跟文本里随便一个「手机」沾上),
   *   3-gram 才能稳定命中「订单备注」这种真正的关键词。
   */
  function hasNgramHit(name: string, text: string, n = 3): boolean {
    const s0 = String(name || '').toLowerCase().trim()
    if (!s0 || !text) return false
    if (s0.length <= n) return text.includes(s0)
    if (text.includes(s0)) return true
    for (let i = 0; i + n <= s0.length; i++) {
      if (text.includes(s0.slice(i, i + n))) return true
    }
    return false
  }

  /**
   * 收集本镜【相关】的道具图 (Sprint 28 follow-up, PM msg-20261028-130 fix_1)。
   *
   * ★ 数据结构限制: 项目里【没有 storyboard↔prop 的关联表】(只有 episode_props 按 episode 关联,
   *   storyboards 表也没有 props 字段) → 无法精确知道"哪个道具出现在哪个镜"。
   *   → 只能用【文本相关度】近似: 道具名的 3-gram 命中本镜的描述/提示词文本 → 算相关, 排前面。
   *   (实测 ep19 镜3 的 description 含「订单备注」→ 命中道具「手机订单备注」✓)
   *
   * ★ Sprint 34 (PM msg-20261106-141): 兜底路径现在【只进 3-gram 命中的】——
   *   不相关的道具图【一律不进参考图, 也不在 legend 里出现】(改前是 priority 5 排在后面,
   *   但名额没满照样进图 → 模型把本镜根本没有的道具画进画面)。
   *   显式关联的镜【永远优先】于文本相关度, 且关联外的一张都不进 (132 单的核心行为, 未动)。
   * 优先级: 相关道具 3 (场景之后) —— 既有五类(接力>角色>场景>道具>本镜首尾>杂项)的相对顺序不变。
   */
  function collectShotPropAssets(sb: any): Array<{ asset: any; priority: number }> {
    const props = (ctx.keyProps?.value || [])
    const out: Array<{ asset: any; priority: number }> = []
    const explicitPropIds = Array.isArray(sb?.prop_ids) ? sb.prop_ids.map(Number).filter(Boolean) : []

    // ★ Sprint 30 Task C (PM msg-20261029-132): 该镜【有显式关联】→ 只进关联的道具图,
    //   【关联外的一张都不进】(连下面的 3-gram 兜底也不要)。
    //   原因: legend 里写着本镜根本没有的道具 → 模型有概率把别的道具画进画面 (这单要治的病)。
    //   关联的道具沿用"相关道具"那一档优先级 (场景之后, 本镜首尾帧之前)。
    if (explicitPropIds.length) {
      for (const pr of props) {
        const pid = Number(pr?.id)
        if (!explicitPropIds.includes(pid)) continue
        const path = pr?.image_url || pr?.imageUrl
        const name = String(pr?.name || '').trim()
        if (!path || !name) continue
        out.push({
          asset: {
            path,
            kind: 'prop',
            label: `${name}道具图(画面里的该道具以这张图为准)`,
            propName: name,
          },
          priority: 3,
        })
      }
      return out
    }

    // ★ 该镜【完全没有显式关联】→ 走 3-gram 兜底: 【只进文本命中的道具图】。
    //   ★★ Sprint 34 (PM msg-20261106-141): 改前这里把【每一个】道具都 push 进 out,
    //     不相关的只靠 priority 5 排在后面 —— 但 6 张名额没满它照样进图, 而且每张都带
    //     一句 'xxx道具图(画面里的该道具以这张图为准)' 的 legend → 模型被明确告知
    //     『这些道具都在画面里』→ 楼道空镜里画出『一碗热气升腾的面』和『501门牌』(实测)。
    //     现在不相关的【直接不进 out】→ 参考图与 legend 里都不会出现。
    //   ⚠️ 边界 (PM 决策 D4 的字面语义): 用户把某镜的关联【全部取消】后, 该镜也会回到兜底路径。
    const text = [
      sb?.description || '', sb?.image_prompt || sb?.imagePrompt || '',
      sb?.action || '', sb?.dialogue || '', sb?.result || '', sb?.atmosphere || '',
    ].join(' ').toLowerCase()
    if (!text.trim()) return out
    for (const pr of props) {
      const path = pr?.image_url || pr?.imageUrl
      const name = String(pr?.name || '').trim()
      if (!path || !name) continue
      // ★ 只有【文本相关】的道具才进参考图 —— 不相关的道具图一律不进 (也不再占名额)
      if (!hasNgramHit(name, text)) continue
      out.push({
        asset: {
          path,
          kind: 'prop',
          // ★ 用途说明跟角色图/场景图同等级 —— 模型得知道这张图是拿来干嘛的
          label: `${name}道具图(画面里的该道具以这张图为准)`,
          propName: name,
        },
        priority: 3,
      })
    }
    return out
  }

  // 写"图片N = 角色X,保持其脸部特征"提示,改善 nano-banana 角色一致性 (2026-08-22)
  // 2026-09-18 fix: 加 excludeFirstFrame 参数, 重新生成 first_frame 时不引用旧 first_frame
  //   (避免把"待替换的旧图"作为参考让 LLM 复制旧图的错误)
  /**
   * 收集本镜的参考图。
   * @param excludeFirstFrame 排除【本镜自己的旧首帧】(重新生成首帧时用)
   * @param out              被上限挤掉的参考图清单 (flow-log + toast 用)
   * @param excludeLastFrame  排除【本镜自己的旧尾帧】(Sprint 34 追加单2)
   */
  /**
   * ★ msg-20261210-046: 本次会话里【刚生成】的帧路径。
   *   只有它才允许作【同镜】参考图（旧帧既占掉 6 张名额，又是与最终画面错配的旧版）。
   */
  const sessionGeneratedFramePaths = new Set<string>()

  /**
   * ★ msg-20261211-005: 本集已知素材的【语义标签目录】(场景 / 道具 / 角色立绘 / 面部三视图)。
   *   ★ 按图片路径匹配 ⇒ 参考图能认出自己是谁。
   */
  function buildRefLabelCatalog(): ReferenceLabelEntry[] {
    const out: ReferenceLabelEntry[] = []
    for (const s of (ctx.scenes?.value || []) as any[]) {
      const p = s?.image_url || s?.imageUrl
      if (!p) continue
      out.push({ path: p, kind: 'scene', label: referenceSemanticLabel('scene', s?.location || s?.time || '') })
    }
    for (const pr of ((ctx.keyProps?.value || []) as any[])) {
      const p = pr?.image_url || pr?.imageUrl
      if (!p) continue
      out.push({ path: p, kind: 'prop', label: referenceSemanticLabel('prop', pr?.name || '') })
    }
    for (const c of (ctx.chars?.value || []) as any[]) {
      const p = c?.image_url || c?.imageUrl
      if (p) out.push({ path: p, kind: 'character', label: referenceSemanticLabel('character', c?.name || '') })
      const f = c?.face_image_url || c?.faceImageUrl
      if (f) out.push({ path: f, kind: 'face_sheet', label: referenceSemanticLabel('face_sheet', c?.name || '') })
    }
    return out
  }

  function buildShotReferenceAssets(sb: any, excludeFirstFrame = false, out?: { dropped?: any[] }, excludeLastFrame = false) {
    // ① 先收集候选 (带优先级), 后面统一排序取前 N 张
    const candidates: Array<{ asset: any; priority: number }> = []
    const pushAsset = (asset: any, priority: number) => {
      if (!asset?.path) return
      if (candidates.some(c => c.asset.path === asset.path)) return
      candidates.push({ asset, priority })
    }

    // ★ 接力图 (上一镜末帧) —— 优先级最高
    const prevShot = findPrevShot(sb)
    const prevLastFrame = prevShot ? (prevShot.last_frame_image || prevShot.lastFrameImage || null) : null
    const prevShotNumber = prevShot ? Number(prevShot.storyboard_number ?? prevShot.storyboardNumber ?? 0) : 0
    if (prevLastFrame) {
      pushAsset({
        path: prevLastFrame,
        kind: 'prev_shot',
        // ★ msg-20261203-003: 接力图来源的口径 —— 同场景上一镜 (已跳过过渡镜), 镜号可能不是数字相邻那镜
        label: `同场景上一镜#${prevShotNumber}(已跳过过渡镜)的末帧`,
        prevShotNumber,
      }, 0)
    }

    // ★ msg-20261210-041 (用户 2026-12-10 拍板 A 方案): 过渡镜 (space / character_entry)
    //   的场景图一律取【本镜自己的 scene_id】, 不再取前一镜的场景。
    //   依据: 拆解层产出的过渡镜, storyboards.scene_id 与 description 都指向【新场景】
    //   (例: 镜3『跨入纵深巷道』+ scene_id=98 城南·巷子), 三者本就一致
    //   ⇒ 取本镜场景图才是与内容相符的那一张。
    //   ★ 改前取的是前一镜的 scene ⇒ ep40 的 5 个 space 过渡镜 (3/7/10/14/16) 空间与描述不符。
    const sceneId = shotSceneId(sb)
    const scene = ctx.scenes.value.find(item => item.id === sceneId)
    if (scene?.image_url || scene?.imageUrl) {
      pushAsset({
        path: scene.image_url || scene.imageUrl,
        kind: 'scene',
        label: scene.location ? `${scene.location}${scene.time ? `(${scene.time})` : ''}场景` : '场景',
      }, 2)
    }

    // ★ msg-20261208-033 (AC4/AC12): 本镜【出镜】角色 = 关联角色 − 本镜画外音角色。
    //   画外音角色不出现在参考图与生图 prompt 里 (只影响出镜判定, 台词与配音不受影响)。
    const charIds = visibleShotCharacterIds(sb)
    // ★ msg-20261208-033 (AC11): 局部特写镜里, 角色【档案外貌文本】按「本镜拍得到什么」裁 ——
    //   拍鞋的特写里不该出现「翠色鬼面、满口锯齿、乌黑长发、纤细挺直」这一整套脸与身材。
    const visibleCategories = resolveVisibleCategories({
      shotType: sb?.shot_type || sb?.shotType || '',
      description: sb?.description || '',
      action: sb?.action || '',
    })
    // ★ Sprint 33 T5: character_entry 类过渡镜【不传角色形象图】——
    //   本镜画面里【没有人】(人物尚未入画); 传了角色立绘, 模型一上来就把人画完整
    //   → 『尚未入画』就实现不了。人物一致性由尾帧(=后一镜首帧, 里面有人)保证。
    //   space 类过渡镜【照常传】(人本来就在前一镜那个空间里, PM 决策 D4)。
    // ★ msg-20261211-002: 本镜可见度四档 (单一事实源) —— 【逐角色】判档。
    //   ★ 与既有 resolveVisibleCategories 求交集 ⇒ 只会更严, 不会更松 (033 / 047 口径零回归)。
    //   ★ 只作用于【档案文字】; 参考图挂载条件一字不改 (shouldAttachFaceSheet 仍用 visibleCategories)。
    const shotVisibilityText = {
      shotType: sb?.shot_type || sb?.shotType || '',
      description: sb?.description || '',
      action: sb?.action || '',
    }
    const shotCharacterNames = charIds
      .map(id => ctx.chars.value.find(item => item.id === id)?.name)
      .filter((n): n is string => !!n)
    const skipCharacterRefs = isCharacterEntryTransition(sb)
    // ★ msg-20261209-040 追加 AC10/AC11: 【呈现方式类镜头】(剪影/轮廓/隔窗看人…)
    //   不挂角色立绘参考图 —— 挂了模型就会把主体画成清晰可见的人, 与剪影诉求矛盾;
    //   而且立绘一挂, prompt 里就会出现『character face…consistent with image N』句式,
    //   角色档案外貌也会跟着进主体段 (『entire body covered by a seamless skin layer』)。
    //   ★ 只禁【角色立绘】—— 场景 / 道具参考图照旧保留 (跨镜连续性需要)。
    const isPresentationStyle = isPresentationStyleShot({ description: sb?.description })
    // ★ msg-20261213-005: 本镜是否挂了【面部三视图】不再用来压道具图（005 AC3/AC4）
    //   ⇒ 改为【受保护名额】机制（required 标记）⇒ 三视图与道具图互不挤掉
    // ★ msg-20261213-005 (AC1): 本镜文本【明写某角色不入画】⇒ 该角色不在画面内
    //   ⇒ 它的全身图/面部三视图一律不挂（四档判档器不认识『X没有入画』这种写法 ⇒ 单独判）
    const offFrameCharacterNames = detectExplicitlyOffFrameCharacters(
      `${sb?.description || ''} ${sb?.action || ''}`,
      shotCharacterNames,
    )
    // ★ msg-20261214-010 (AC2): 一镜多形态 ⇒ 只给【实体出镜】的形态挂参考图（立绘 + 面部三视图）。
    //   背景: ep42 镜30 (id=1476) 首帧两个画皮女 —— 两个形态的正面立绘都挂上了 ⇒ 模型画出两个人。
    //   ★ 判不准 ⇒ 兜底只挂一套（宁可少给, 不得双给）; 丢弃明细在后端组装层留痕（AC7）。
    const physicalFormSelection = selectPhysicalForms({
      characters: charIds
        .map(id => ctx.chars.value.find(item => item.id === id))
        .filter((c): c is NonNullable<typeof c> => !!c)
        .map(c => ({ id: c.id, name: c.name })),
      description: sb?.description,
      action: sb?.action,
      shotType: sb?.shot_type,
    })
    const droppedRefCharacterIds = new Set(physicalFormSelection.dropped.map(d => d.id))
    for (const charId of (skipCharacterRefs || isPresentationStyle ? [] : charIds)) {
      // ★ msg-20261214-010 (AC2): 非实体呈现（纸面投影/剪影/倒影）的形态 ⇒ 不挂立绘与面部三视图
      if (droppedRefCharacterIds.has(charId)) continue
      const char = ctx.chars.value.find(item => item.id === charId)
      const path = char?.image_url || char?.imageUrl
      if (!path) continue
      // ★ msg-20261211-002: 档案文字按【本角色这一档】裁 ——
      //   背影 / 侧影 / 局部 ⇒ 不给 face; 剪影 ⇒ 只留轮廓与姿态; 纯道具 ⇒ 不写人物词。
      //   ★ 与既有 visibleCategories 求交集 ⇒ 零回归 (既有判定语义一字未动)。
      //   ★ 只动【档案文字】; 参考图挂载条件一个字不改 (shouldAttachFaceSheet 仍用 visibleCategories)。
      const tierInfo = resolveCharacterVisibilityTier({
        ...shotVisibilityText,
        characterName: char.name,
        characterNames: shotCharacterNames,
      })
      // ★ msg-20261213-005 (AC1/AC2): 角色参考图取舍 —— 明写不入画 ⇒ 全身图/三视图都不挂；
      //   面部可见 ⇒ 必须挂三视图（受保护名额，不被 6 张上限挤掉）
      const faceUrl = (char as any)?.face_image_url || (char as any)?.faceImageUrl
      const refPlan = planCharacterReferences({
        tier: tierInfo.tier,
        shotFaceVisible: shouldAttachFaceSheet(visibleCategories),
        hasFullBodyUrl: !!path,
        hasFaceSheetUrl: !!faceUrl,
        explicitlyOffFrame: offFrameCharacterNames.includes(char.name),
        skipCharacterRefs: skipCharacterRefs || isPresentationStyle,
      })
      // ★ AC1: 人物不在本镜画面内 ⇒ 该角色任何参考图（全身图/面部三视图）都不挂
      if (!refPlan.includeFullBody) continue
      const archiveVisible = mergeVisibleCategories(visibleCategories, tierInfo.visibleCategories)
      // ★ 纯道具/画面无人 ⇒ 【不写任何人物词】
      //   (trimAppearanceTextByVisibility 把空数组当『不裁』, 所以这里显式处理)
      const appearanceText = tierInfo.tier === 'prop_only'
        ? ''
        : trimAppearanceTextByVisibility(
            stripPropsFromAppearance(
              ((char as any).appearance_permanent || char.appearancePermanent || char.description || '').trim(),
              ctx.keyProps?.value || [],
            ).text,
            archiveVisible,
          )

      pushAsset({
        path,
        kind: 'character',
        label: `${char.name}角色形象`,
        characterName: char.name,
        // ★ msg-20261210-042 (AC7): prompt 里要能看出【哪张管脸 / 哪张管全身】
        roleNote: `${char.name} · ${FULL_SHEET_ROLE_LABEL}`,
        // V2 治本 (msg-20261010-001): characters.appearance 列被 DROP, 改读 appearance_permanent (snake/camel 双兼容)
        // ★ Sprint 36 (PM msg-20261106-155): 档案里混进的【剧情道具】不能进镜头 prompt ——
        //   角色形象图已经干净了, 但这里不剥的话 prompt 仍在要求模型「给主角挂个保温箱」→ 画面照样多一个箱子。
        // ★ msg-20261208-033 (AC11): 再按「本镜拍得到什么」裁维度 (拍鞋 ⇒ 只留 outfit; 拍脸 ⇒ 只留 face)。
        // ★ msg-20261210-047 (AC2): face 段【只在本镜拍得到脸时注入】——
        //   拍的是颈项 / 侧身 / 脸被罩住 ⇒ 不复述档案的『翠色鬼脸 / 满口锯齿』;
        //   身份交给参考图里的全身立绘 / 面部三视图。
        characterAppearance: applyFaceVisibilityToAppearance(
          appearanceText,
          shotVisibilityText,
        ),
      }, 1)

      // ★ msg-20261213-005 (AC2): 三视图挂载条件 = 【镜级看见脸】或【本角色这一档看见脸】
      //   ★ 005 症状①: ep41 镜18 镜级 visibleCategories=null ⇒ 老口径脸图漏挂；
      //     本角色档=face_visible ⇒ 现在挂上（且受保护 ⇒ 不会被名额挤掉）
      //   ★ priority 5 语义不变（图片N 的顺序语义不动）
      if (refPlan.includeFaceSheet) {
        pushAsset({
          path: faceUrl,
          kind: FACE_SHEET_KIND,
          label: `${char.name}面部三视图`,
          characterName: char.name,
          roleNote: `${char.name} · ${FACE_SHEET_ROLE_LABEL}`,
          required: refPlan.faceSheetRequired,
        }, 5)
      }
    }

    // ★ Sprint 28 follow-up fix_1: 道具图 (原来【完全没有】这一类 → 模型只能凭空画道具,
    //   ep19 镜3 的手机屏幕内容就是这么编出来的)
    // ★ msg-20261213-005 (AC3): 本镜道具图 = 画面内会出现的道具 ⇒ 【受保护名额】
    //   ⇒ 不得被任何角色图（三视图/全身图）挤出
    //   ★ 2026-12-10 的规则B（挂脸图 ⇒ 道具图只留 1 张）已废止 —— 它正是 005 症状②的成因
    const propAssets = collectShotPropAssets(sb).map(p => ({ ...p.asset, priority: p.priority, required: true }))
    for (const pa of propAssets) {
      pushAsset(pa, pa.priority)
    }

    // 重新生成 first_frame 时跳过 first_frame 引用 (避免参考待替换的旧图)
    // last_frame 引用 first_frame 仍合法 (保持视觉连贯)
    //
    // ★ Sprint 34 追加单2 (PM msg-20261106-142): 本镜【自己的旧尾帧】一律不进参考图 ——
    //   旧尾帧是【上一轮自己的产物】(可能带无关道具图 / 旧内容), 拿它当参考 → 模型把老内容
    //   继承回来 → 用户点【重新生成】却看到跟上一版一样的东西 → 越修越乱。
    //   ★ 只排除【本镜自己】的旧尾帧; 【跨镜接力】(上一镜的末帧, 来自 findPrevShot) 原样保留 ——
    //     那条是设计要的 (镜#3 首帧 ← 镜#2 尾帧), 不能一起排掉。
    //   ★ 生成尾帧时【保留】本镜已生成的首帧 (首尾连贯靠它) —— 只排自己的旧尾帧。
    // ★ msg-20261210-046 (A): 同镜重生成时【本镜的旧帧】不进参考 —— 只有【本轮已生成且未被替换】
    //   的帧才作参考（旧帧既占掉 6 张名额（把脸图挤到第 7 位被砍）, 又是与最终画面错配的旧版）。
    const first = excludeFirstFrame ? null : getFirstFrame(sb)
    const last = excludeLastFrame ? null : getLastFrame(sb)
    // ★ msg-20261213-005: 本镜刚生成的帧 = 同镜首尾连贯的锚点 ⇒ 也是【受保护名额】
    //   （005 AC5: 首帧与尾帧遵循同一套规则；不受名额挤掉 ⇒ 同镜首尾不会因为多了脸图/道具图而丢连贯）
    if (first && shouldUseSameShotFrame(first, sessionGeneratedFramePaths)) {
      pushAsset({ path: first, kind: 'first_frame', label: '已生成首帧', required: true }, 4)
    }
    if (last && shouldUseSameShotFrame(last, sessionGeneratedFramePaths)) {
      pushAsset({ path: last, kind: 'last_frame', label: '已生成尾帧', required: true }, 4)
    }

    // ★ msg-20261211-005: 每张参考图都要有【语义标签】—— 不再出现无标注的『其它参考图』。
    //   ★ 只改 label, 不改 kind ⇒ 参考图优先级 / 6 张上限 / 040 / 046 的口径一个字不动 (AC4)。
    //   ★ 确实是外部第三方图 ⇒ 标『外部图』+ 给出原因（AC3 明确允许）。
    const refLabelCatalog = buildRefLabelCatalog()
    for (const ref of getRefs(sb)) {
      const labeled = classifyReferenceLabel(ref, refLabelCatalog)
      pushAsset({
        path: ref,
        kind: 'reference',
        label: labeled.kind === 'external'
          ? `${labeled.label}（${labeled.reason || EXTERNAL_REFERENCE_REASON}）`
          : labeled.label,
        externalReason: labeled.kind === 'external' ? (labeled.reason || EXTERNAL_REFERENCE_REASON) : null,
      }, 6)
    }

    // ② 按优先级取前 N 张; ③ 接力图按 SHOT_RELAY_REFERENCE_POSITION 决定置首还是置尾
    // ★ msg-20261210-046 (AC1): 这段整段抽成【零 import 的纯函数】selectShotReferenceAssets()
    //   ⇒ 本单所有断言都针对它, 不依赖 Vue / 浏览器 / 后端; 前端与断言共用同一事实源。
    //   (A 同镜旧帧不进参考 + B 挂脸图时道具图只留 1 张 都在纯函数里)
    const picked = selectShotReferenceAssets({
      candidates: candidates.map(c => ({ ...c.asset, priority: c.priority })),
      limit: SHOT_REFERENCE_LIMIT,
      sessionGeneratedPaths: sessionGeneratedFramePaths,
    })
    const kept = picked.kept
    const dropped = picked.dropped
    if (dropped.length) {
      // ★ Sprint 28 fix_2 (PM msg-20261028-129): 被丢弃的清单要 (a) 回传给调用方 (进 flow-log + toast),
      //   (b) 不再只 console 直打 stdout (用户看不到)。
      const droppedList = dropped.map(d => ({
        kind: d.kind,
        label: d.label || d.kind,
        characterName: d.characterName || null,
      }))
      if (out) out.dropped = droppedList
      console.warn('[shot-reference] 超出上限被丢弃:', droppedList.map(d => d.kind + ':' + d.label))
    }
    const relay = kept.filter(c => c.kind === 'prev_shot')
    const rest = kept.filter(c => c.kind !== 'prev_shot')
    const ordered = SHOT_RELAY_REFERENCE_POSITION === 'first'
      ? [...relay, ...rest]
      : [...rest, ...relay]

    return ordered.map((c, i) => ({ ...c, index: i + 1, imageLabel: `图片${i + 1}` }))
  }

  /**
   * ★ msg-20261208-035: 本镜【出镜】角色 id = storyboard_characters 关联表 (唯一事实源)。
   *   ★ 不再按 storyboards.off_screen_speakers 减角色 —— 「（画外）」只修饰【声音来源】,
   *     拆解层已按【本镜画面描述】判出镜 (人可以在画面里、声音从画外来)。
   */
  function visibleShotCharacterIds(sb: any): number[] {
    const raw: number[] = sb?.character_ids || sb?.characterIds || []
    return raw
  }

  // 向后兼容: 保留 getShotReferenceImages,内部走 buildShotReferenceAssets
  function getShotReferenceImages(sb: any) {
    return buildShotReferenceAssets(sb).map(a => a.path)
  }

  function buildShotImagePrompt(sb: any, frameType: string) {
    const title = sb.title || ''
    // ★ [piweb] msg-20261222-007（单2）: 三时点取材 ——
    //   首帧 = start_state（本镜动作开始前那一刻），【不取】image_prompt / image_prompt_plot_state
    //   （那两个里面写的是"过程+结果"，实测 ep47 #6 首帧因此画成"已撞墙" ⇒ 视频看不到过程）。
    //   尾帧继续用 image_prompt（含 result 差异句由 buildTailFrameComposition 负责）。
    //   老数据没有 start_state ⇒ 回退 description（不是 image_prompt，避免把结果态带进首帧）⇒ 行为可解释。
    const startState = (sb.start_state || sb.startState || '').trim()
    const fullImagePrompt = sb.image_prompt || sb.imagePrompt || ''
    const description = frameType === 'first_frame'
      ? (startState || sb.description || fullImagePrompt)
      : (fullImagePrompt || sb.description || '')
    const shotType = sb.shot_type || sb.shotType || ''
    const angle = sb.angle || ''
    const movement = sb.movement || ''
    const location = sb.location || getSceneName(sb)
    const time = sb.time || ''
    // ★ msg-20261208-033 (AC4): 角色名也按【本镜出镜】口径 (画外音角色不进 prompt)
    const visibleIds = visibleShotCharacterIds(sb)
    // ★ qa-20261210-002: 角色名数组也留着 —— 剪影化时要能替换【角色名主语】的句子
    const visibleCharacterNames = ctx.chars.value
      .filter(c => visibleIds.includes(c.id))
      .map(c => c.name)
    const charactersText = visibleCharacterNames.join('、')
    const action = sb.action || ''
    const atmosphere = sb.atmosphere || ''
    // ★ msg-20261213-009 (AC3/AC4): 尾帧提示必须交代【本镜 result】+【运镜终点】+
    //   【与首帧的可见差异句】—— 否则尾帧还是首帧的复制品, 模型只能自己编动作。
    //   ★ 差异句永远存在 (兜底); result/movement 缺了会记进 missing (调用方告警, 不静默)。
    const frameHint = frameType === 'first_frame'
      ? '生成这个镜头的起始关键帧，突出建立关系和动作开始瞬间'
      : buildTailFrameComposition({
          movement: sb.movement,
          result: sb.result,
          action: sb.action,
          description: sb.description,
        }).hint

    // ★ Sprint 28 Task A: 与 genShotFrame 用【同一份】assets (excludeFirstFrame 口径一致)
    //   —— 原来两边口径不同 (prompt 的 legend 带 excludeFirstFrame=false 的列表, 实际发的是 true 的列表)
    //   → 重新生成首帧时 legend 的编号跟实际 images 数组会错位一格。
    // ★ 与 genShotFrame 的实际请求【同一套排除参数】—— legend 必须与实际参考图一致
    //   (历史上出过 legend 编号与 images 数组错位一格的问题)
    const assets = buildShotReferenceAssets(sb, frameType === 'first_frame', undefined, true)
    const characterAssets = assets.filter(a => a.kind === 'character')
    const relayAsset = assets.find(a => a.kind === 'prev_shot')

    // ★ msg-20261209-040 追加 AC9: 呈现方式镜的主体槽位必须【以呈现方式为主语】
    //   (判定依据 = 镜级 description; result 只作补充、不单独触发)。
    //   不加这一段 ⇒ LLM 会把『女子轮廓』理解成『人 + 影子在窗上』⇒ 主体槽位写成清晰可见的人。
    const presentationStyle = isPresentationStyleShot({ description: sb?.description })
    const sections = [
      title ? `镜头标题：${title}` : '',
      // ★ qa-20261210-002: 呈现方式段必须【排在画面描述之前】——
      //   排在后面时 LLM 会跟画面描述走, 把主体写成『清晰可见的人』, 剪影只落成末尾定语
      //   (用户 2026-12-10 实机复现: 重新生成还是有人物在窗前)。
      presentationStyle ? presentationStyleSubjectSection() : '',
      // ★ 同时把画面描述里【以清晰可见的人为主语】的句子剪影化 —— 只改送给 LLM 的这段, 库里原文不动
      description ? `画面描述：${presentationStyle ? silhouetteSubjectDescription(description, visibleCharacterNames) : description}` : '',
      shotType ? `景别：${shotType}` : '',
      angle ? `机位：${angle}` : '',
      movement ? `运镜：${movement}` : '',
      charactersText ? `角色：${charactersText}` : '',
      // 给每个角色追加外貌描述,空时只保留名字
      ...characterAssets.map(a => {
        const appearance = a.characterAppearance ? `:${a.characterAppearance}` : ''
        return `${a.characterName}外貌${appearance}`
      }),
      location ? `地点：${location}` : '',
      time ? `时间：${time}` : '',
      action ? `动作：${action}` : '',
      atmosphere ? `氛围：${atmosphere}` : '',
      frameHint,
    ]

    // ★ Sprint 28 Task A: 接力指引 —— 明确告诉模型这张图是"上一镜的结束画面", 要承接它的空间关系。
    //   光把图塞进参考图数组不够 (模型不知道它是什么), 这句话才是接力的关键。
    if (relayAsset) {
      // ★ Sprint 28 fix_1 (PM msg-20261028-129): 同场景 / 跨场景 用不同的措辞。
      //   跨场景时若还写"必须承接同一空间", 模型会把上一场景的空间元素带进本镜 → 场景污染。
      //   同场景的措辞保持原样 (不能改弱, 那是接力的主要价值)。
      const sameScene = isSameSceneAsPrevShot(sb)
      sections.push(sameScene
        ? `连续性: ${relayAsset.imageLabel} 是上一镜的结束画面 —— 本镜的构图必须【承接】它: `
          + `同一空间/同一机位高度与光线方向/人物位置与视线方向延续, `
          + `但只承接空间关系, 【不要照抄】它的画面内容与人物动作。`
        : `连续性: ${relayAsset.imageLabel} 是上一镜的结束画面 —— 本镜与上一镜【不在同一空间】, `
          + `【不要】把它的场景/背景/光线带过来; 只承接与空间无关的连续性: `
          + `人物的位置与视线方向、运动方向、人物状态的延续; `
          + `也【不要照抄】它的画面内容与人物动作。`
      )
    }

    // 参考图说明 + 角色一致性要求(nano-banana 的 images 字段不强制 character
    // consistency,必须用 prompt 显式声明谁对应哪张图,并要求保持脸部特征)
    if ((assets?.length ?? 0) > 0) {
      // ★ msg-20261210-041 (AC5): 参考图的编号与内容【必须由代码按实际传入数组顺序钉死】。
      //   buildShotReferenceAssets 已给每张算好 imageLabel(图片1/图片2/…) 与 label(内容),
      //   这里逐条拼出来 + 明确声明「照抄, 不要自行描述或改号」——
      //   否则 LLM 改写时会自己编一套编号语义 (实测镜12: prompt 写『图片1=城南旧屋场景』,
      //   实际传入是『图片1=镜11末帧』⇒ 编号与内容完全错位)。
      const legend = assets.map(a => {
        // ★ msg-20261210-042 (AC7): roleNote 优先 ⇒ 清单里能看出【哪张管脸 / 哪张管全身】
        const detail = a.roleNote
          || (a.characterAppearance
            ? `${a.characterName}(${a.characterAppearance})`
            : a.label)
        return `${a.imageLabel}=${detail}`
      }).join('；')
      sections.push(`参考图编号（代码钉死, 以下编号即实际传入顺序, 请照抄, 严禁自行描述或改号）: ${legend}`)
      if ((characterAssets?.length ?? 0) > 0) {
        sections.push(
          `角色一致性: ${characterAssets.map(a => a.imageLabel).join('、')} 是 ${characterAssets.map(a => a.characterName).join('、')} 的形象参考,`
          + `首帧中必须严格保持其脸部特征、发型、年龄、衣着,不要换脸或改变体型。`
        )
      }
    }

    // H3-aware hint: if downstream video model is H3, nudge the image model to produce
    // a first/last frame that's compatible with H3's training distribution (single subject,
    // stable composition, cinematic). Helps avoid the "AI-generated still that H3 can't
    // smoothly animate from" problem.
    if (videoConfigLabel && /H3|minimax/i.test(videoConfigLabel)) {
      const frameRole = frameType === 'first_frame' ? 'first' : 'last'
      sections.push(
        '# 下游视频模型: MiniMax H3 — 此图为 ' + frameRole + ' 帧输入；' +
        '构图需稳定单一主体 + 半身/全身景别 + 自然光影 + 与本集画风一致；' +
        '避免极端运镜、动作模糊、文字水印、多余人物'
      )
    }

    // ★ msg-20261207-023: 这里【不再】拼 '# 风格: ...' 段 ——
    //   画风 token 由后端画风层统一前置注入 (镜头图/场景图/道具图同一套取法),
    //   前端拼在末尾既压不住模型, 又会和后端注入的重复。

    return sections.filter(Boolean).join('；')
  }

  // ── 轮询 helper ─────────────────────────────────────────────
  // 早期实现把 imageAPI.get(genId) 写在 watchAsyncResult 的 check() 里,
  // 每个 tick (2s) 都发一次 GET — 单个角色 4 分钟会发 ~60 次多余请求。
  // 改成显式 for + sleep(8s) + 串行查: 单角色最多 30 次 × 8s = 4 分钟。
  // 批量场景: 每个 tick 一次 Promise.all(genIds) 而不是 N 次串行,所有角色
  // 共用 30 次 tick 周期,而不是 N×30 次。
  async function pollImageGeneration(genId: number, charId: number) {
    for (let i = 0; i < 30; i++) {
      await sleep(8000)
      try {
        const res = await imageAPI.get(genId)
        // 状态字段: 后端 DB 写 'completed',某些 adapter 早期写过 'succeeded'
        if (res?.status === 'completed' || res?.status === 'succeeded') {
          await refresh()
          pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== charId)
          return
        }
        // ★ msg-20261207-027: 'moderation_blocked' 也是失败终态 —— 退出轮询 + 给明确提示
        if (isImageGenerationFailedStatus(res?.status)) {
          pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== charId)
          toast.error(imageGenerationErrorMessage(res, '图片生成失败'))
          return
        }
      } catch (e: any) {
      }
    }
    // 超时
    pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== charId)
    toast.error('图片生成超时')
  }

  // 批量轮询: 每个 tick 一次 Promise.all,所有 genId 共享一个 8s 周期
  async function pollBatchImageGeneration(genIds: (number | null)[], charIds: number[]) {
    // ★ msg-20261206-022: 返回【本轮有没有失败项】→ 批次终态更准 (成功/失败都解锁, 但状态可读)
    let sawFailure = false
    let anyModeration = false
    for (let i = 0; i < 30; i++) {
      await sleep(8000)
      try {
        const results = await Promise.all(
          genIds.map(gid => gid ? imageAPI.get(gid).catch(() => null) : Promise.resolve(null))
        )
        let allDone = true
        let anyFailed = false
        for (let j = 0; j < (results?.length ?? 0); j++) {
          const res = results[j]
          const charId = charIds[j]
          if (res?.status === 'completed' || res?.status === 'succeeded') {
            pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== charId)
          } else if (isImageGenerationFailedStatus(res?.status)) {
            pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== charId)
            anyFailed = true
            // ★ msg-20261207-027: 批量里若有被内容审核拦下的, 明确说清是审核问题
            if (isModerationBlockedStatus(res?.status)) anyModeration = true
          } else {
            allDone = false
          }
        }
        if (anyFailed) {
          sawFailure = true
          toast.error(anyModeration ? imageGenerationErrorMessage({ status: 'moderation_blocked' }, '部分图片生成失败') : '部分图片生成失败')
        }
        if (allDone) {
          await refresh()
          return sawFailure
        }
        // 部分还在跑 — refresh 让 UI 显示已完成的角色
        await refresh()
      } catch {}
    }
    // 超时: 清理所有未完成的
    pendingCharImageIds.value = pendingCharImageIds.value.filter(item => !charIds.includes(item))
    toast.error('部分图片生成超时')
    return true   // ★ msg-20261206-022: 超时 = 失败终态 (失败也解锁, 但状态可读)
  }

  async function genCharImg(id: number) {
    let genId: number | null = null
    try {
      if (!isPendingCharImage(id)) pendingCharImageIds.value.push(id)
      const resp = await characterAPI.generateImage(id, ctx.epId.value, imageConfigIdRef?.value) as any
      genId = resp?.image_generation_id || null
      toast.success('角色图片生成中')
      await refresh()
      // 早期实现: watchAsyncResult 内每 2s 调 imageAPI.get(genId) — 60 次多余请求
      // 新实现: 显式 for + sleep(8s) + 单次 imageAPI.get — 最多 30 次
      if (genId) {
        await pollImageGeneration(genId, id)
      } else {
        // 拿不到 genId(极端情况) — 退回 watchAsyncResult 模式
        await watchAsyncResult(() => {
          const char = ctx.chars.value.find(c => c.id === id)
          const done = !!(char?.image_url || char?.imageUrl)
          if (done) {
            pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
            return true
          }
          return false
        })
      }
    } catch (e: any) {
      pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
      toast.error(e.message)
    }
  }

  // ★ msg-20261210-042: 面部三视图的 pending 状态 (与全身图分开, 两者可各自独立触发生成)
  const pendingCharFaceSheetIds = ref<number[]>([])
  function isPendingCharFaceSheet(id: number): boolean {
    return pendingCharFaceSheetIds.value.includes(Number(id))
  }

  /**
   * ★ msg-20261210-042: 生成【面部三视图】(手动点触发, 一次只处理该角色)。
   *   流程: 调后端端点 (它以该角色的全身立绘为参考图) ⇒ 轮询到完成 ⇒ 把 image_url 回写
   *   characters.face_image_url ⇒ 刷新角色列表。
   *   ★ 只落库, 不自动生图 (本按钮就是手动触发的那一次)。
   */
  async function genCharFaceSheet(id: number) {
    if (isPendingCharFaceSheet(id)) return
    let genId: number | null = null
    try {
      pendingCharFaceSheetIds.value = [...pendingCharFaceSheetIds.value, id]
      const resp: any = await characterAPI.generateFaceSheet(id, ctx.epId.value, imageConfigIdRef?.value)
      genId = resp?.image_generation_id || null
      if (!genId) throw new Error('拿不到生成任务 id')
      toast.success('面部三视图生成中')
      await refresh()
      let done: string | null = null
      for (let i = 0; i < 60; i++) {
        await new Promise(resolve => setTimeout(resolve, 5000))
        const r: any = await imageAPI.get(genId)
        const rec = r?.data || r
        const st = rec?.status
        if (st === 'completed' && rec?.image_url) { done = String(rec.image_url); break }
        if (st === 'failed') break
      }
      if (!done) throw new Error('面部三视图生成超时或失败')
      await characterAPI.update(id, { face_image_url: done })
      toast.success('面部三视图已保存 —— 之后生成分镜图时，本镜拍得到脸就会自动挂上')
      await refresh()
    } catch (e: any) {
      toast.error(e?.message || '面部三视图生成失败')
    } finally {
      pendingCharFaceSheetIds.value = pendingCharFaceSheetIds.value.filter(x => x !== id)
    }
  }

  /**
   * ★ msg-20261210-043: 该角色在本集（episode）的出镜判定。
   *   本集关联数 = 本集 storyboards 里 character_ids 含该角色的数量。
   */
  function charEpisodeLinkedCount(c: any): number {
    return (ctx.sbs.value || []).filter((sb: any) => {
      const ids = sb?.character_ids || sb?.characterIds || []
      return Array.isArray(ids) && ids.map(Number).includes(Number(c?.id))
    }).length
  }

  /** ★ msg-20261210-043: 本集不出镜 (关联数 = 0) 或档案明写脸不可见 ⇒ 不提供生图入口 */
  function canGenCharImages(c: any): boolean {
    const archive = `${(c as any)?.appearance_permanent || (c as any)?.appearancePermanent || ''} ${(c as any)?.description || ''}`
    // ★ msg-20261213-006: 后端按既有 shot-visibility 口径算好的【本集是否可见】⇒ 与界面标记/清单/计数同源
    const visibleInAnyShot = (c as any)?.visible_in_any_shot ?? (c as any)?.visibleInAnyShot
    // ★ msg-20261214-011 (AC3): 人工新建的角色条目（sort_order = -1 标记）⇒ 计入【需生成形象角色】与批量清单
    //   （它在本集还没绑到任何一镜 ⇒ 关联数 = 0 ⇒ 003 的『本集不出镜』保护会把它挡掉 ⇒ 用户手工建的条目永远排不进待生成清单）;
    //   ★ 其余角色仍走 003 的既有口径, 一个字未动（更夫这类本集不出镜的角色照旧被排除）。
    if (isManuallyCreatedCharacter(c)) return true
    return characterCanGenerateImages({
      linkedStoryboardCount: charEpisodeLinkedCount(c),
      archiveText: archive,
      visibleInAnyShot: visibleInAnyShot === undefined ? undefined : !!visibleInAnyShot,
    })
  }

  function batchCharImages() {
    // ★ msg-20261206-022: 同类批量互斥 —— 【入口第一行同步拦截】。
    //   ★ 为什么不能只靠按钮 :disabled —— 按钮点击走 guardBatchAction, 它先 await checkBuildVersion()
    //     (一次 HTTP) 才调本函数 ⇒ 两次点击会【各自】过那个 await, disabled 在这个窗口内还没生效
    //     ⇒ 必须在函数体内同步判断 + 同步置位, 才能保证『点两次只进一批』(AC3)。
    if (!canStartBatchImage(batchImageStates.value, 'character')) {
      toast.info(batchImageBlockedHint())
      return
    }
    // isNarratorCharacter 抽到 utils/character.ts (Nuxt 3 auto-import)
    // ★ msg-20261210-043: 批量入口同样跳过【本集不出镜 / 档案明写脸不可见】的角色
    const ids = ctx.chars.value
      .filter(c => !isNarratorCharacter(c) && !(c.image_url || c.imageUrl) && canGenCharImages(c))
      .map(c => c.id)
    if (!((ids?.length ?? 0) > 0)) {
      toast.info('所有角色图片已生成')
      return
    }
    // ★ 同步置位 (在下面任何一个 await / 网络调用之前)
    markBatchImageState('character', 'running')
    pendingCharImageIds.value = [...new Set([...pendingCharImageIds.value, ...ids])]
    characterAPI.batchImages(ids, ctx.epId.value, imageConfigIdRef?.value).then(async (resp: any) => {
      toast.success('角色图片批量生成中')
      await refresh()
      const genIds: (number | null)[] = resp?.ids || []
      // 早期实现: watchAsyncResult 内每 2s 给每个 genId 各发一次 imageAPI.get
      //          — 5 角色 × 60 tick = 300 次请求
      // 新实现: 共享一个 8s 周期,Promise.all(genIds) 一次拿全状态
      if (genIds.some(Boolean)) {
        // ★ msg-20261206-022: 批次终态 (有失败项? failed : succeeded —— 两者都解锁)
        markBatchImageState('character', (await pollBatchImageGeneration(genIds, ids)) ? 'failed' : 'succeeded')
      } else {
        // 极端情况: 拿不到任何 genId,退回 watchAsyncResult
        await watchAsyncResult(() => ids.every(id => {
          const char = ctx.chars.value.find(c => c.id === id)
          const done = !!(char?.image_url || char?.imageUrl)
          if (done) pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
          return done
        }))
        markBatchImageState('character', 'succeeded')
      }
    }).catch((e: any) => {
      // ★ msg-20261206-022: 请求失败 → 终态 (解锁, 不永久锁死)
      markBatchImageState('character', 'failed')
      pendingCharImageIds.value = pendingCharImageIds.value.filter(item => !ids.includes(item))
      toast.error(e.message)
    })
  }

  async function genSceneImg(id: number) {
    // ★ Sprint 37 (PM msg-20261109-161): 记下【生成前】的图片 URL ——
    //   完成条件必须是『URL 变了』而不是『有没有图』: 重新生成【已存在】的图时旧图本来就在,
    //   用『有没有图』判 → 第一轮 check 就 true → 轮询立刻结束 → 不会再 refresh
    //   → 页面一直显示旧图 (用户得手动点右上角『刷新』才看到新图)。
    //   首次生成 (本来就没有图) 时 beforeUrl=null → 判定逻辑与改动前逐字一致。
    const beforeUrl = imageUrlOf(ctx.scenes.value.find(s => s.id === id))
    try {
      if (!isPendingSceneImage(id)) pendingSceneImageIds.value.push(id)
      await sceneAPI.generateImage(id, ctx.epId.value, imageConfigIdRef?.value)
      toast.success('场景图片生成中')
      await refresh()
      await watchAsyncResult(() => {
        const scene = ctx.scenes.value.find(s => s.id === id)
        // 成功: 图片 URL 变了; 失败: 明确标记 failed — 两种终态都要退出轮询
        const isFailed = isImageGenerationFailedStatus(scene?.status)
        const nowUrl = imageUrlOf(scene)
        const done = (!!nowUrl && nowUrl !== beforeUrl) || isFailed
        if (done) {
          pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id)
          if (isFailed) toast.error(imageGenerationErrorMessage(scene, '场景图片生成失败'))
          return true
        }
        return false
      })
    } catch (e: any) {
      pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id)
      toast.error(e.message)
    }
  }

  function batchSceneImages() {
    // ★ msg-20261206-022: 同类批量互斥 —— 入口第一行同步拦截 (说明见 batchCharImages)
    if (!canStartBatchImage(batchImageStates.value, 'scene')) {
      toast.info(batchImageBlockedHint())
      return
    }
    const ids = ctx.scenes.value.filter(s => !(s.image_url || s.imageUrl)).map(s => s.id)
    if (!((ids?.length ?? 0) > 0)) {
      toast.info('所有场景图片已生成')
      return
    }
    // ★ 同步置位 (在下面任何一个 await / 网络调用之前)
    markBatchImageState('scene', 'running')
    pendingSceneImageIds.value = [...new Set([...pendingSceneImageIds.value, ...ids])]
    ids.forEach(id => { sceneAPI.generateImage(id, ctx.epId.value, imageConfigIdRef?.value).then(() => refresh()).catch((e: any) => toast.error(e.message)) })
    toast.success('场景图片批量生成中')
    void watchAsyncResult(() => {
      const scenes = ids.map(id => ctx.scenes.value.find(s => s.id === id))
      const allDone = scenes.every(s =>
        !!(s?.image_url || s?.imageUrl) || isImageGenerationFailedStatus(s?.status)
      )
      if (!allDone) return false
      pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => !ids.includes(item))
      const failedCount = (scenes?.filter(s => isImageGenerationFailedStatus(s?.status)) || []).length
      // ★ msg-20261206-022: 批次终态 (成功/失败都解锁)
      markBatchImageState('scene', failedCount > 0 ? 'failed' : 'succeeded')
      if (failedCount > 0) {
        const moderation = (scenes || []).some(s => isModerationBlockedStatus(s?.status))
        toast.error(moderation
          ? imageGenerationErrorMessage({ status: 'moderation_blocked' }, `${failedCount} 个场景图片生成失败`)
          : `${failedCount} 个场景图片生成失败`)
      } else {
        toast.success('所有场景图片生成完成')
      }
      return true
    }, 36).finally(() => {
      // ★ 兜底: watchAsyncResult 一定会 settle (全部完成 / 次数耗尽) ⇒ 这里保证不永久锁死
      if (isBatchImageRunning('scene')) markBatchImageState('scene', 'failed')
    })
  }

  async function genPropImg(id: number) {
    // ★ Sprint 37 (PM msg-20261109-161): 同 genSceneImg —— 完成条件改成『URL 变了』。
    //   道具表【没有 status 字段】→ 失败只能从生图记录看 (跟 batchPropImages 同款),
    //   每 4 tick (~8s) 查一次, 不每 2s 查 (早期实现那样会把请求打满)。
    const beforeUrl = imageUrlOf(ctx.keyProps.value.find(s => s.id === id))
    try {
      if (!isPendingPropImage(id)) pendingPropImageIds.value.push(id)
      const resp = await propsAPI.generateImage(id, ctx.epId.value, imageConfigIdRef?.value) as any
      const genId = resp?.image_generation_id || null
      toast.success('道具图片生成中')
      await refresh()
      let genStatus: any = null
      let tick = 0
      await watchAsyncResult(() => {
        if (genId && tick % 4 === 0) {
          imageAPI.get(genId).then((r: any) => { genStatus = r }).catch(() => { })
        }
        tick++
        const prop = ctx.keyProps.value.find(s => s.id === id)
        const nowUrl = imageUrlOf(prop)
        const isFailed = isImageGenerationFailedStatus(genStatus?.status)
        const done = (!!nowUrl && nowUrl !== beforeUrl) || isFailed
        if (done) {
          pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id)
          if (isFailed) toast.error(imageGenerationErrorMessage(genStatus, '道具图片生成失败'))
          return true
        }
        return false
      })
    } catch (e: any) {
      pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id)
      toast.error(e.message)
    }
  }

  async function batchPropImages() {
    // ★ msg-20261206-022: 同类批量互斥 —— 入口第一行同步拦截 (说明见 batchCharImages)
    if (!canStartBatchImage(batchImageStates.value, 'prop')) {
      toast.info(batchImageBlockedHint())
      return
    }
    const ids = ctx.keyProps.value.filter(s => !(s.image_url || s.imageUrl)).map(s => s.id)
    if (!ids.length) {
      toast.info('所有道具图片已生成')
      return
    }
    // ★ 同步置位 (在下面任何一个 await / 网络调用之前)
    markBatchImageState('prop', 'running')
    try {
      pendingPropImageIds.value = [...new Set([...pendingPropImageIds.value, ...ids])]
      // ★ Sprint 24 fix_1 (PM msg-20261026-104): 之前只在【请求返回时】刷新一次, 没有任何轮询
      //   → pendingPropImageIds 永远清不掉 → 卡片一直显示"生成中…" (后端其实早就生成好了,
      //   实测 6/6 全部成功, 用户刷新一下就好了)。
      //   其他三个批量入口都有轮询 (batchCharImages → pollBatchImageGeneration;
      //   batchSceneImages / genPropImg → watchAsyncResult), 只有这里漏了。
      //
      //   道具表【没有 status 字段】(不像 scene / storyboard), 失败状态只能从 image_generations 记录看
      //   → 用 imageAPI.get(genId) 判终态 (跟 batchCharImages 同款), 成功/失败都能退出轮询。
      const genIds: (number | null)[] = []
      ids.forEach((id, idx) => {
        propsAPI.generateImage(id, ctx.epId.value, imageConfigIdRef?.value)
          .then((resp: any) => { genIds[idx] = resp?.image_generation_id || null })
          .catch((e: any) => {
            pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id)
            toast.error(e.message)
          })
      })
      toast.success('道具图片批量生成中')
      // 轮询: 每个 tick 一次 Promise.all 拿全部状态 (30 次 × 8s = 4 分钟)
      for (let i = 0; i < 30; i++) {
        await sleep(8000)
        try {
          const results = await Promise.all(
            ids.map((_, j) => (genIds[j] ? imageAPI.get(genIds[j] as number).catch(() => null) : Promise.resolve(null)))
          )
          let stillPending = 0
          let failedCount = 0
          let moderationCount = 0
          for (let j = 0; j < ids.length; j++) {
            // 已经出过终态的 (成功 / 请求直接失败) 不用再看
            if (!pendingPropImageIds.value.includes(ids[j])) continue
            const res = results[j]
            if (res?.status === 'completed' || res?.status === 'succeeded') {
              pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== ids[j])
            } else if (isImageGenerationFailedStatus(res?.status)) {
              pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== ids[j])
              failedCount++
              // ★ msg-20261207-027: 批量里若有被内容审核拦下的, 明确说清是审核问题
              if (isModerationBlockedStatus(res?.status)) moderationCount++
            } else {
              stillPending++
            }
          }
          if (stillPending === 0) {
            await refresh()
            // ★ msg-20261206-022: 批次终态 (成功/失败都解锁)
            markBatchImageState('prop', failedCount > 0 ? 'failed' : 'succeeded')
            if (failedCount > 0) {
              toast.error(moderationCount > 0
                ? imageGenerationErrorMessage({ status: 'moderation_blocked' }, `${failedCount} 个道具图片生成失败`)
                : `${failedCount} 个道具图片生成失败`)
            } else toast.success('所有道具图片生成完成')
            return
          }
          await refresh()
        } catch {}
        }
        // 超时: 清理所有未完成的
        pendingPropImageIds.value = pendingPropImageIds.value.filter(item => !ids.includes(item))
        toast.error('部分道具图片生成超时')
        // ★ msg-20261206-022: 超时 = 失败终态 (失败也解锁)
        markBatchImageState('prop', 'failed')
    } finally {
      // ★ 兜底: 任何异常 / 提前 return 都落到终态 ⇒ 按钮不会永久锁死 (PM 口径)
      if (isBatchImageRunning('prop')) markBatchImageState('prop', 'failed')
    }
  }

  /**
   * ★ Sprint 28 Task B (PM msg-20261028-128): 等上一镜的末帧就绪 (接力依赖)。
   *
   * 首尾帧是【逐镜点击】生成的 (没有批量按钮) → 上一镜的末帧有三种状态:
   *   ① 已经生成好        → 直接接力 (Task A 的 buildShotReferenceAssets 会取到)
   *   ② 正在生成中        → 等它完成再接力本镜 (用户刚点了它的尾帧但还没出)
   *   ③ 根本没生成        → 等也没用 (它不会自己出现) → 立即降级不接力 + 明确提示
   *
   * 等待只发生在【本镜】内部, 不阻塞别的镜头 (每个镜头各自等自己的上一镜)。
   */
  async function waitPrevShotLastFrame(sb: any): Promise<boolean> {
    const prev = findPrevShot(sb)
    if (!prev) return false
    if (prev.last_frame_image || prev.lastFrameImage) return true
    const prevNum = Number(prev.storyboard_number ?? prev.storyboardNumber ?? 0)
    // ② 上一镜的末帧正在生成 → 等它 (最多 100 次 × 3s = 5 分钟, 与生图轮询同量级)
    if (isPendingShotFrame(prev.id, 'last_frame')) {
      toast.info(relayTailWaitingCopy(prevNum))
      await watchAsyncResult(() => {
        const cur = ctx.sbs.value.find(s => s.id === prev.id)
        return !!(cur?.last_frame_image || cur?.lastFrameImage)
      }, 100, 3000)
      const cur = ctx.sbs.value.find(s => s.id === prev.id)
      if (cur?.last_frame_image || cur?.lastFrameImage) return true
      toast.warning(relayTailNotReadyCopy(prevNum))
      return false
    }
    // ③ 根本没生成 → 立即降级 + 提示 (等下去没意义)
    toast.warning(relayTailMissingCopy(prevNum))
    return false
  }

  /**
   * 生成镜头的一帧 (首帧 / 尾帧)。
   *
   * ★ Sprint 38 (PM msg-20261110-164) 两处改动:
   *   ① 【尾帧也要等上一镜的尾帧】(关联项 B) ——
   *      以前只有首帧等 (waitPrevShotLastFrame 只在 first_frame 分支调用) → 生成尾帧时若上一镜
   *      尾帧没就绪, 会【静默少一张参考图】(用户和 QA 都看不出来; 批量里还会让同批镜子的
   *      参考图集合不一致 → 结果不可复现)。现在尾帧也走同一口径 (在生成中就等, 根本没生成
   *      就立即提示不等待)。★ 首帧侧的行为逐字不变。
   *   ② 返回结果 + requireRelay —— 批量调度要知道成功/失败, 且【上一镜尾帧没就绪就不提交】
   *      (批量里不能像单张那样「降级直接生成」, 否则整批参考图集合会不一致)。
   */
  async function genShotFrame(
    sb: any,
    frameType: string,
    opts?: { requireRelay?: boolean; skipRelayWait?: boolean; attempt?: number; retryDelayMs?: number },
  ): Promise<{ ok: boolean; reason?: 'dependency' | 'provider'; error?: string; retryable?: boolean }> {
    const key = framePendingKey(sb.id, frameType)
    // ★ Sprint 37 (PM msg-20261109-161): 记下【生成前】的帧 URL ——
    //   完成条件必须是『URL 变了』而不是『有没有帧』: 重新生成【已存在】的帧时旧图本来就在,
    //   用『有没有帧』判 → 第一轮 check 就 true → 轮询立刻结束 → 不会再 refresh
    //   → 卡片缩略图一直显示旧图 (要手动点右上角『刷新』才更新)。
    //   首次生成 (本来就没有帧) 时 beforeUrl=null → 判定逻辑与改动前逐字一致。
    const beforeUrl = frameType === 'first_frame' ? getFirstFrame(sb) : getLastFrame(sb)
    try {
      // 先标记 pending, 再等接力 —— 等待期间 UI 也显示"生成中", 不会出现点了没反应
      if (!pendingShotFrameKeys.value.includes(key)) pendingShotFrameKeys.value.push(key)
      // ★ Sprint 28 Task B + Sprint 38 T2: 生成【首帧/尾帧】前都要确保上一镜的末帧就绪 (接力依赖)
      //   首帧侧行为不变 (在生成中就等, 根本没生成就立即降级 + 提示);
      //   尾帧侧新增同样的等待 (以前是静默少一张参考图)。
      //   ★ skipRelayWait: 批量调度里【scene 边界那一刀】不等上一镜尾帧 (PM D3: 跨空间接力意义不大)
      //     —— 否则另一条链还在跑时会白等, 甚至因『上一镜没尾帧』把本镜判成依赖没就绪。
      const relayReady = opts?.skipRelayWait ? true : await waitPrevShotLastFrame(sb)
      // ★ 批量模式: 上一镜尾帧没就绪 → 不提交 (整批参考图集合必须一致)
      if (opts?.requireRelay && !relayReady) {
        pendingShotFrameKeys.value = pendingShotFrameKeys.value.filter(item => item !== key)
        return { ok: false, reason: 'dependency' }
      }
      const prompt = buildShotImagePrompt(sb, frameType)
      // ★ msg-20261213-009 (AC4): 尾帧提示缺东西时必须【可查】—— 不许静默发出去。
      //   (差异句本身永远在, 缺的是 result/movement 这两项补充信息)
      if (frameType === 'last_frame') {
        const tailComposition = buildTailFrameComposition({
          movement: sb.movement,
          result: sb.result,
          action: sb.action,
          description: sb.description,
        })
        if (tailComposition.missing.length) {
          console.warn(
            `[009] 镜#${sb.id} 的尾帧提示缺少 ${tailComposition.missing.join('、')} —— 已用兜底文案, `
            + '但尾帧与首帧的差异可能不够明显 (查: buildTailFrameComposition.missing)',
          )
        }
      }
      // 重新生成 first_frame 时不引用旧 first_frame (避免 LLM 复制旧图错误)
      // ★ Sprint 28 fix_2: 顺手收集【被上限挤掉的参考图】, 后面交给后端记 flow-log + 给用户 toast
      const droppedBox: { dropped?: any[] } = {}
      // ★ 最后一个参数 excludeLastFrame=true: 本镜自己的旧尾帧不进参考图 (Sprint 34 追加单2)
      const shotAssets = buildShotReferenceAssets(sb, frameType === 'first_frame', droppedBox, true)
      const referenceImages = shotAssets.map(a => a.path)
      // ★ Sprint 28 Task A / fix_2: 用了哪张接力图 —— 改成随请求体传给后端记 flow-log
      //   (原来只在 console 里, 用户与 QA 都看不到; console 那两行已去掉, 信息没丢)
      const relay = shotAssets.find(a => a.kind === 'prev_shot')
      const droppedRefs = droppedBox.dropped || []
      if (droppedRefs.length) {
        const droppedChars = droppedRefs.filter(d => d.kind === 'character')
        toast.warning(
          `本镜有 ${droppedRefs.length} 张参考图超出上限被丢弃: ${droppedRefs.map(d => d.label).join('、')}`
          + (droppedChars.length ? ` (含 ${droppedChars.length} 张角色形象图, 脸可能对不上)` : '')
        )
      }
      const body: Record<string, any> = {
        storyboard_id: sb.id,
        drama_id: ctx.dramaId,
        prompt,
        frame_type: frameType,
        reference_images: (referenceImages?.length ?? 0) > 0 ? referenceImages : undefined,
        // ★ Sprint 28 fix_2: 这两个字段后端会记进 flow-log (ImageAPI/relay-reference + ImageAPI/reference-dropped)
        relay_shot_number: relay?.prevShotNumber ?? null,
        dropped_references: droppedRefs.length ? droppedRefs : undefined,
        // ★ Sprint 41 T2: 把批量重试的【第几次尝试 / 间隔多少】带给后端 → 记进 flow-log
        ...(opts?.attempt && opts.attempt > 1
          ? { batch_attempt: opts.attempt, batch_retry_delay_ms: opts.retryDelayMs ?? null }
          : {}),
      }
      // config_id 走复合格式 '<id>:<model>': 后端 parseConfigIdWithModel 拆开
      if (imageConfigIdRef?.value != null) body.config_id = imageConfigIdRef.value
      await imageAPI.generate(body)
      toast.success(frameType === 'first_frame' ? '首帧生成中' : '尾帧生成中')
      await refresh()
      let failed = false
      let rawErr = ''
      // ★ [piweb] msg-20261222-018: 等待窗口 4min → 10min（与后端 poll 上限 600s 一致）。
      //   实测 provider 出图可达 5分12秒(#3 首帧) ⇒ 旧口径 120×2s=240s 会误判"等待超时",
      //   进而触发重试 ⇒ 同一帧生成两次（重复扣费）。
      await watchAsyncResult(() => {
        const target = ctx.sbs.value.find(s => s.id === sb.id)
        // 成功: 帧 URL 变了 (重新生成时旧图本来就在, 必须比 URL 而不是看有没有图);
        // 失败: storyboard.status=failed — 两种终态都退出轮询
        const isFailed = isImageGenerationFailedStatus(target?.status)
        const nowUrl = frameType === 'first_frame' ? getFirstFrame(target) : getLastFrame(target)
        // ★ msg-20261210-046: 本轮刚生成的帧登记进会话集合 ⇒ 它可以作同镜参考（旧的就不行）
        if (nowUrl && nowUrl !== beforeUrl) sessionGeneratedFramePaths.add(nowUrl)
        const done = (!!nowUrl && nowUrl !== beforeUrl) || isFailed
        if (done) {
          pendingShotFrameKeys.value = pendingShotFrameKeys.value.filter(item => item !== key)
          if (isFailed) {
            failed = true
            // ★ msg-20261207-027: 被内容审核拦下时给明确提示 (不是泛泛的『生成失败』)
            if (isModerationBlockedStatus(target?.status)) {
              rawErr = imageGenerationErrorMessage(target, '首尾帧生成失败')
              toast.error(rawErr)
            } else {
              // ★ Sprint 41: 留住 provider 的原始错误文本 (失败明细要显示它, 不能只写『生成失败』)
              rawErr = target?.error_msg || target?.errorMsg || '首尾帧生成失败'
              toast.error(stripRetryableMarker(rawErr) || '首尾帧生成失败')
            }
          }
        }
        return done
      }, 300)
      // ★ Sprint 38: 把结果带回给调用方 (批量调度要按成功/失败分流: 重试 / 记失败 / 继续)
      if (failed) {
        return { ok: false, reason: 'provider', error: rawErr || '生成失败', retryable: isRetryableMessage(rawErr) }
      }
      const after = ctx.sbs.value.find(s => s.id === sb.id)
      const afterUrl = frameType === 'first_frame' ? getFirstFrame(after) : getLastFrame(after)
      if (!afterUrl || afterUrl === beforeUrl) return { ok: false, reason: 'provider', error: '等待超时' }
      return { ok: true }
    } catch (e: any) {
      pendingShotFrameKeys.value = pendingShotFrameKeys.value.filter(item => item !== key)
      toast.error(e.message)
      return {
        ok: false, reason: 'provider',
        error: e?.message || '生成失败',
        retryable: isRetryableMessage(e?.message),
      }
    }
  }

  // ── ★ Sprint 38 (PM msg-20261110-164): 分镜帧【批量生成】调度器 ────────────────
  //
  // 【为什么这样调度】镜N的首帧要参考镜N-1的尾帧 (接力图) → 同 scene 内必须串行,
  //   否则并发推进时后面的镜首帧拿不到接力图 (QA 的 wave 并发 3 → 19 镜里约 12 镜丢接力图)。
  //   不同 scene 的链没有接力依赖 → 可以并行 (PM D1: 同 scene 内串行 + scene 间并行)。
  //
  // 【口径】(PM 2026-11-10 拍板)
  //   D1 同 scene 内严格串行 (镜N首 → 镜N尾 → 镜N+1首 …)
  //   D2 并发上限 3 (可配), 实际 = min(scene 数, 上限)
  //   D3 scene 边界那一刀不等上一镜尾帧 (跨空间接力意义不大)
  //   D5 过渡镜只生成首帧 (尾帧 = 后一镜首帧, 视频层直接复用 → 每个过渡镜省一次生成)
  //   D6 单张失败 → 自动重试 1 次 (间隔 10s) → 仍失败则记失败、继续跑后面的
  //   D7 已完成 (有帧) 的直接跳过 → 天然支持【刷新后续跑】; 手动正在生成的也跳过 (手动优先生效)

  const BATCH_CONCURRENCY_KEY = 'huobao.batchShotConcurrency'

  // ★ Sprint 41: 并发配置改用共享的那一份 (★ 生图与配音共用同一个 localStorage key → 改一处两边生效)
  function loadBatchConcurrency(): number {
    return loadSharedBatchConcurrency()
  }
  function setBatchConcurrency(v: number) {
    batchShotConcurrency.value = saveSharedBatchConcurrency(v)
  }
  batchShotConcurrency.value = loadBatchConcurrency()

  function shotNumOf(sb: any) { return shotNumberOf(sb) }
  function frameUrlOf(sb: any, frameType: ShotFrameType): string | null {
    if (!sb) return null
    return frameType === 'first_frame' ? getFirstFrame(sb) : getLastFrame(sb)
  }
  function liveShot(id: number) { return ctx.sbs.value.find((s: any) => s.id === id) }

  /** 同 scene 内的上一镜 (跳过过渡镜, 与 findPrevShot 同语义) —— 纯函数在 utils/batch-shot-scope */
  function prevInChain(chain: any[], sb: any): any | null {
    return prevShotInChain(chain, sb, isTransitionShot)
  }

  /**
   * 批量模式的依赖检查 (PM T1): 依赖没就绪【不提交】——
   *   不能像单张那样「上一镜尾帧不在生成中就不等直接降级」, 那个降级会让整批的参考图集合不一致。
   * ★ msg-20261130-004: 判定抽成纯函数 (可离线断言); 勾选范围路径会把【原因】写进失败明细。
   */
  function batchDependencyCheck(
    chain: any[], sb: any, frameType: ShotFrameType,
  ): { ok: boolean; reason?: string } {
    const prev = prevInChain(chain, sb)
    return checkBatchShotDependency({
      frameType,
      // ① 尾帧任务: 本镜自己的首帧必须已就绪
      hasOwnFirstFrame: !!frameUrlOf(liveShot(sb.id), 'first_frame'),
      // ② 同 scene 内上一镜 (跳过过渡镜) 的尾帧必须已就绪 (scene 边界 → prev 为 null → 不等)
      prevShotNumber: prev ? shotNumOf(prev) : null,
      hasPrevLastFrame: prev ? !!frameUrlOf(liveShot(prev.id), 'last_frame') : true,
    })
  }

  function recordBatchFailure(
    sb: any, frameType: ShotFrameType, reason: string, detail?: string,
    extra?: { retryable?: boolean; attempts?: number },
  ) {
    batchShotFailures.value = [...batchShotFailures.value, {
      storyboardId: sb.id,
      frameType,
      shotNumber: shotNumOf(sb),
      reason,
      detail,
      retryable: extra?.retryable,
      attempts: extra?.attempts,
    }]
    batchShotFailed.value = batchShotFailures.value.length
  }

  async function runBatchTask(chain: any[], sb: any, frameType: ShotFrameType, rc: BatchRunCtx): Promise<void> {
    const taskKey = `${sb.id}:${frameType}`
    if (rc.taskFilter && !rc.taskFilter.has(taskKey)) return
    // ★ msg-20261130-004: 勾选范围 —— 只有勾选的镜才提交请求 (其余镜一个请求都不发)
    if (rc.scopeSet && !rc.scopeSet.has(sb.id)) return
    const live = liveShot(sb.id) || sb
    // 已完成 → 跳过 (续跑: 刷新页面后重进批量, 已完成的直接略过)
    //   ★ msg-20261130-004: 覆盖模式 (overwrite) 不跳过 → 已有帧也重做 (会提交请求)
    if (rc.mode === 'missing' && frameUrlOf(live, frameType)) {
      // 全量老路径: 计数口径逐字不变; 勾选路径: 不计入 done (保证 done ≤ total)
      if (!rc.scoped) batchShotDone.value++
      return
    }
    // 手动正在生成 → 让手动的那次优先生效 (PM D7)
    if (isPendingShotFrame(live.id, frameType)) return
    const dep = batchDependencyCheck(chain, live, frameType)
    if (!dep.ok) {
      // ★ msg-20261130-004: 勾选范围路径要把【为什么】写清楚 (口径③: 不能静默少生成)
      recordBatchFailure(live, frameType, '依赖没就绪', rc.scoped ? dep.reason : undefined)
      return
    }
    const label = `#${shotNumOf(live)}${frameType === 'first_frame' ? '首帧' : '尾帧'}`
    batchShotCurrent.value = [...batchShotCurrent.value, label]
    // ★ PM D3: 接力只在【同 scene 内】才算数 ——
    //   prevInChain 跳过过渡镜, 所以「链里没有上一镜」就意味着这个镜的接力图在【别的 scene】
    //   (跨空间接力意义不大) → 不等、不要求 (D3: scene 边界那一刀不等上一镜尾帧)。
    //   ★ 判据不能用『是不是链里的第一个』—— 过渡镜占着链首时, 真正的同 scene 上一镜在链外。
    const chainPrev = prevInChain(chain, sb)
    const relayOpts = chainPrev ? { requireRelay: true } : { skipRelayWait: true }
    // ★ Sprint 41 T2 (PM msg-20261113-175): 退避重试 (首次 + 最多 2 次 = 3 次尝试; 30s → 60s 递增)
    //   ★ 只重试【可重试】的错误 (错误文本里有后端打的【可重试】标记):
    //     『模型维护中』/『rate limit』这类值得等; 鉴权/参数/内容安全拒绝重试也没意义 → 直接交回
    //   ★ 只重试【这一张】(不整批重跑 → 不会重复扣已经成功那些镜的钱)
    //   ★ 「依赖没就绪」是确定性的 → 不重试 (重试也等不来)
    let lastDelay = 0
    const outcome = await runBatchWithRetry(
      async (attempt) => {
        const liveNow = liveShot(sb.id) || sb
        const r = await genShotFrame(liveNow, frameType, {
          ...relayOpts,
          attempt,
          retryDelayMs: lastDelay || undefined,
        })
        return { ok: r.ok, retryable: !!r.retryable, reason: r.reason, error: r.error }
      },
      {
        onRetry: (_attempt, res, delayMs) => { lastDelay = delayMs },
      },
    )
    batchShotCurrent.value = batchShotCurrent.value.filter(x => x !== label)
    if (outcome.ok) { batchShotDone.value++; return }
    const res = outcome.result
    // ★ T4: 失败明细区分两类原因 —— 用户该做的动作不同
    const reason = res.reason === 'dependency'
      ? `依赖没就绪 (${relayTailBatchDependencyHint()})`
      : (res.retryable
        ? `provider 临时错误 (已自动重试 ${outcome.attempts} 次仍失败, 等一会儿再点重试)`
        : 'provider 报错 (重试也没用, 看原始错误)')
    recordBatchFailure(live, frameType, reason, stripRetryableMarker(res.error || ''), {
      retryable: !!res.retryable,
      attempts: outcome.attempts,
    })
  }

  async function runBatchChain(chain: any[], rc: BatchRunCtx): Promise<void> {
    for (const sb of chain) {
      if (batchShotInterrupted.value) return
      await runBatchTask(chain, sb, 'first_frame', rc)
      // ★ D5: 过渡镜只生成首帧 (它的尾帧 = 后一镜的首帧, 视频层直接复用 → 省一次生成)
      if (!isTransitionShot(sb)) {
        if (batchShotInterrupted.value) return
        await runBatchTask(chain, sb, 'last_frame', rc)
      }
    }
  }

  /**
   * ★ qa-20261130-003: 预览本轮会提交多少张 (【不提交任何请求】) —— 给全量按钮的确认框用。
   *   submit = 实际会发出的生成请求数 (含接力依赖判定); depSkipped = 因依赖没就绪不会提交的。
   */
  function previewBatchShotTasks(scopeIds: number[] | null, mode: BatchShotMode = 'missing') {
    const input = {
      shots: ctx.sbs.value || [],
      scopeIds,
      mode,
      taskFilter: null,
      hasFrame: (sb: any, ft: BatchShotFrameType) => !!frameUrlOf(liveShot(sb.id) || sb, ft),
      isTransition: isTransitionShot,
    }
    const plan = planBatchShotTasks(input)
    const est = estimateBatchShotSubmissions(input)
    return {
      submit: est.submit,
      depSkipped: est.depSkipped,
      planned: est.planned,
      skippedExisting: plan.skippedExisting,
      shotCount: plan.scopeShotIds.length,
      transitionShotNumbers: plan.transitionShotNumbers,
    }
  }

  /**
   * ★ Sprint 38: 批量生成【当前集全部镜】的首尾帧。
   * ★ msg-20261130-004: 新增【勾选范围】路径 —— 只给勾选的镜提交生成请求。
   * @param opts.retryFailures 只重试上次失败的那些 (PM T3: 『N 张失败, 点这里重试』)
   * @param opts.scope         勾选范围 (shotIds + 模式); 不传 = 全集 (老行为逐字不变)
   */
  async function batchShotFrames(opts?: {
    retryFailures?: boolean
    scope?: { shotIds?: number[] | null; mode?: BatchShotMode }
  }): Promise<void> {
    if (batchShotRunning.value) { toast.info('批量生成已在进行中'); return }

    // ★ msg-20261130-004: 范围与模式的解析
    //   · 全量老路径 (不传 scope) → scopeIds = null (全集) + mode = missing → 行为与改动前逐字一致
    //   · 勾选路径 (传 scope)      → scopeIds = 勾选的镜 + mode 由用户选 (missing / overwrite)
    //   · 重试 (retryFailures)    → 沿用【上次运行】的范围与模式 (AC8: 重试也只重试这个范围内的失败项)
    const lastScope = batchShotLastScope.value
    const scopeIds = opts?.scope
      ? (opts.scope.shotIds ?? null)
      : (opts?.retryFailures ? (lastScope?.shotIds ?? null) : null)
    const mode: BatchShotMode = opts?.scope
      ? (opts.scope.mode ?? 'missing')
      : (opts?.retryFailures ? (lastScope?.mode ?? 'missing') : 'missing')
    const scoped = scopeIds !== null
    if (scoped && (!scopeIds || scopeIds.length === 0)) { toast.info('请先勾选要生成的镜头'); return }

    const filter = opts?.retryFailures
      ? new Set(batchShotFailures.value.map(f => `${f.storyboardId}:${f.frameType}`))
      : undefined

    // ★ 任务表 = 规划 (纯函数): 范围过滤 + 增量跳过 + 覆盖开关 + 过渡镜不生成尾帧
    //   链按【全集】分 → 勾选范围只收窄【提交什么】, 不改『同 scene 串行 / 不同 scene 并行』的调度语义
    const plan = planBatchShotTasks({
      shots: ctx.sbs.value || [],
      scopeIds,
      mode,
      taskFilter: filter ?? null,
      hasFrame: (sb, ft) => !!frameUrlOf(liveShot(sb.id) || sb, ft),
      isTransition: isTransitionShot,
    })
    const chains = plan.chains
    if (!chains.length) { toast.info(scoped ? '勾选的镜头不在本集' : '本集没有镜头'); return }

    // 任务总数 (已完成的跳过 → 天然支持续跑)
    const total = plan.tasks.length
    if (!total) {
      toast.success(
        opts?.retryFailures ? '没有需要重试的帧'
          : scoped ? '勾选的镜头帧图都已生成' : '所有镜头的帧图都已生成',
      )
      return
    }

    const rc: BatchRunCtx = {
      taskFilter: filter,
      scopeSet: scopeIds ? new Set(scopeIds) : null,
      mode,
      scoped,
    }

    // ★ qa-20261130-003: 记下这轮跑的是【全量】还是【勾选范围】→ 按钮文案分流
    batchShotRunScope.value = { scoped, shotCount: plan.scopeShotIds.length, mode }
    batchShotRunning.value = true
    batchShotInterrupted.value = false
    batchShotFailures.value = []
    batchShotFailed.value = 0
    batchShotDone.value = 0
    batchShotTotal.value = total
    batchShotCurrent.value = []
    batchShotSummary.value = ''
    batchShotLastScope.value = { shotIds: scopeIds ? [...scopeIds] : null, mode }
    try {
      // ★ D2: 并发上限可配; 实际并发 = min(scene 数, 上限)
      const limit = Math.max(1, Math.min(batchShotConcurrency.value, chains.length))
      let cursor = 0
      const worker = async () => {
        while (true) {
          if (batchShotInterrupted.value) return
          const idx = cursor++
          if (idx >= chains.length) return
          await runBatchChain(chains[idx], rc)
        }
      }
      await Promise.all(Array.from({ length: limit }, () => worker()))
    } finally {
      batchShotRunning.value = false
      batchShotCurrent.value = []
      const failed = batchShotFailures.value.length
      if (scoped) {
        // ★ msg-20261130-004: 勾选范围路径 —— 把【跑了几张 / 跳过了什么 / 为什么】写清楚 (口径③)
        const depSkips = batchShotFailures.value.filter(f => f.reason === '依赖没就绪')
        const parts: string[] = [
          failed
            ? `批量生成结束: ${batchShotDone.value} 张成功, ${failed} 张失败`
            : `批量生成完成: ${batchShotDone.value} 张成功`,
        ]
        if (depSkips.length) {
          parts.push(`其中 ${depSkips.length} 张因依赖没就绪被跳过: `
            + depSkips.map(f => `#${f.shotNumber}${f.frameType === 'first_frame' ? '首帧' : '尾帧'}`
              + `(${f.detail || '依赖没就绪'})`).join('、'))
        }
        if (plan.transitionShotNumbers.length) {
          parts.push(`过渡镜 #${plan.transitionShotNumbers.join('、#')} 只生成了首帧`)
        }
        if (plan.skippedExisting) {
          parts.push(`已有帧的 ${plan.skippedExisting} 张未重复生成`)
        }
        batchShotSummary.value = parts.join(' · ')
        if (failed) toast.error(batchShotSummary.value)
        else toast.success(batchShotSummary.value)
      } else {
        if (failed) toast.error(`批量生成结束: ${batchShotDone.value} 张成功, ${failed} 张失败`)
        else toast.success(`批量生成完成: ${batchShotDone.value} 张`)
      }
    }
  }

  /** 中断: 停止继续提交新的任务 (已提交的任务等它跑完) */
  function interruptBatchShotFrames() {
    if (!batchShotRunning.value) return
    batchShotInterrupted.value = true
    toast.info('已停止提交新任务, 正在跑的任务等它完成')
  }

  return {
    pendingCharImageIds, pendingSceneImageIds, pendingPropImageIds, pendingShotFrameKeys,
    isPendingCharImage, isPendingSceneImage, isPendingPropImage, isPendingShotFrame, framePendingKey,
    genCharImg, batchCharImages, genSceneImg, batchSceneImages, genPropImg, batchPropImages, genShotFrame,
  // ★ msg-20261210-042: 面部三视图 (手动单角色生成)
  genCharFaceSheet, isPendingCharFaceSheet,
  // ★ msg-20261210-043: 本集出镜判定 (本集不出镜 / 脸不可见 ⇒ 不提供生图入口)
  canGenCharImages, charEpisodeLinkedCount,
    // ★ msg-20261206-022: 三个图片批量入口的【同类互斥】状态 (页面按钮禁用 + 文案用)
    batchImageStates, isBatchImageRunning,
    // ★ Sprint 38: 分镜帧批量生成
    batchShotRunning, batchShotDone, batchShotTotal, batchShotFailed, batchShotCurrent, batchShotFailures,
    batchShotRealFailures, batchShotSkipped,
    batchShotConcurrency, setBatchConcurrency, batchShotFrames, interruptBatchShotFrames,
    // ★ msg-20261130-004: 勾选范围 (只给勾选的镜批量生成首尾帧)
    batchShotSelectedIds, batchShotSelectedCount, toggleBatchShotSelection, selectAllBatchShots,
    clearBatchShotSelection, batchShotSummary,
    // ★ qa-20261130-003: 本轮跑的是全量还是勾选范围 (按钮文案分流) + 提交数预览 (确认框)
    batchShotRunScope, previewBatchShotTasks,
    buildShotReferenceAssets, getShotReferenceImages, buildShotImagePrompt,
  }
}
