<!--
  VideoSchedulePlan.vue — Sprint 10 PM msg-20261014-001 task F
  视频生成定时计划组件, 用 useBatchVideoSchedule composable + episodeAPI 拿 shots
-->
<template>
  <div class="video-schedule-plan">
    <div class="section-bar">
      <div>
        <div class="section-title">视频生成定时计划</div>
        <div class="section-sub">项目内 node-cron 调度, 一次性计划, 失败手动重跑</div>
      </div>
      <button class="btn btn-primary" :disabled="loading" @click="openCreateModal">
        + 新建计划
      </button>
    </div>

    <div v-if="loading && plans.length === 0" class="empty-state">加载中…</div>
    <div v-else-if="plans.length === 0" class="empty-state">
      还没有定时计划 · 视频生成平台夜间便宜, 建议设 0-6 点触发
    </div>
    <table v-else class="plan-table">
      <thead>
        <tr>
          <th>触发时间</th>
          <th>倒计时</th>
          <th>状态</th>
          <th>镜头</th>
          <th>成功 / 失败</th>
          <!-- Sprint 11c (PM msg-20261016-003): 生成耗时列 (plan 总耗时) -->
          <th>耗时</th>
          <th>配置</th>
          <th>详情</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <!-- Sprint 10 v2 Task B: 主行 + 详情行 (expandable) 一起 for, click toggle expand -->
        <template v-for="p in plans" :key="p.id">
          <tr :class="`row-${p.status}`" style="cursor: pointer" @click="toggleExpand(p.id)">
            <td>{{ formatDateTime(p.scheduledAt) }}</td>
            <td>{{ formatCountdown(p.scheduledAt) }}</td>
            <td><span class="tag" :class="`tag-${p.status}`">{{ statusLabel(p.status) }}</span></td>
            <td>
              {{ p.shotCount }} 镜
              <div class="dim mono" style="font-size:10px" :title="shotNumbersOf(p)">{{ shotNumbersShort(p) }}</div>
            </td>
            <td>{{ p.successCount }} / {{ p.failedCount }}</td>
            <!-- Sprint 11c: plan 总耗时 (串行生成, 约等于各单镜耗时之和) -->
            <td class="mono">{{ fmtDuration(p.planDurationSecs) }}</td>
            <td>
              {{ p.videoConfigId ?? 'episode 锁定' }}
              <!-- ★ Sprint 49 (PM msg-20261116-200): 让用户一眼看出这个计划用哪个工作流 -->
              <div v-if="p.videoModel" class="dim mono" style="font-size:10px" :title="p.videoModel">
                {{ workflowLabel(p.videoModel) }}
              </div>
              <!-- ★ msg-20261130-006 T1: 这个计划用的分辨率档位 (空 = 默认档位) -->
              <div class="dim mono" style="font-size:10px">
                分辨率 {{ resolutionLabelOf(p) }}
              </div>
            </td>
            <td>
              <span class="expand-toggle">{{ expandedPlans.has(p.id) ? '▼' : '▶' }}</span>
            </td>
            <td @click.stop>
              <!-- ★ [piweb] msg-20261222-001: 编辑未触发的计划（时间/镜头/工作流/分辨率） -->
              <button
                v-if="p.status === 'pending'"
                class="btn btn-sm btn-ghost"
                @click="onEdit(p)"
              >编辑</button>
              <button
                v-if="p.status === 'pending'"
                class="btn btn-sm btn-ghost"
                style="color: var(--error)"
                @click="onCancel(p.id)"
              >取消</button>
              <span v-else class="dim">—</span>
            </td>
          </tr>
          <!-- 详情行: 只在展开时渲染 -->
          <tr v-if="expandedPlans.has(p.id) && perShotElapsedOf(p).length > 0" class="row-detail">
            <td colspan="9">
              <div class="per-shot-detail">
                <!-- ★ msg-20261130-006 T1: 详情里也把计划用的分辨率写清楚 (空 = 默认档位) -->
                <div class="dim mono" style="margin-bottom: 6px;">
                  计划配置: 视频配置 {{ p.videoConfigId ?? 'episode 锁定' }} · 工作流 {{ p.videoModel ? workflowLabel(p.videoModel) : '默认(自动选)' }} · 分辨率 {{ resolutionLabelOf(p) }}
                </div>
                <div class="dim" style="margin-bottom: 6px;">per-shot 执行结果 ({{ p.successCount }} 成功 / {{ p.failedCount }} 失败):</div>
                <div v-for="shot in perShotElapsedOf(p)" :key="shot.shot_id" class="per-shot-row">
                  <span class="mono">#{{ shot.shot_id }}</span>
                  <span v-if="shot.status === 'completed'" class="tag tag-done">✓ 成功</span>
                  <span v-else class="tag tag-failed">✗ 失败</span>
                  <span v-if="shot.video_generation_id" class="dim mono">vid={{ shot.video_generation_id }}</span>
                  <!-- Sprint 11c: 单镜耗时 (来自 video_generations.created_at→completed_at) -->
                  <span class="dim mono">⏱ {{ fmtDuration(shot.durationSecs) }}</span>
                  <span v-if="shot.error" class="dim per-shot-error">{{ shot.error }}</span>
                </div>
              </div>
            </td>
          </tr>
        </template>
      </tbody>
    </table>

    <!-- 新建 modal -->
    <div v-if="createModalOpen" class="modal-overlay" @click.self="createModalOpen = false">
      <div class="modal">
        <div class="modal-head">
          <span class="modal-title">{{ editingPlanId ? '编辑视频生成定时计划' : '新建视频生成定时计划' }}</span>
          <button class="btn btn-ghost btn-icon" @click="createModalOpen = false">×</button>
        </div>
        <div class="modal-body">
          <div class="form-row">
            <label>触发时间 (本地时间 Asia/Shanghai)</label>
            <input type="datetime-local" v-model="createForm.scheduledAtLocal" />
          </div>
          <div class="form-row">
            <label>选择镜头 ({{ createForm.shotIds.length }} / {{ shots.length }} 选)</label>
            <div class="shot-actions">
              <button type="button" class="btn btn-sm" @click="selectAllShots">全选</button>
              <button type="button" class="btn btn-sm" @click="selectNoneShots">清空</button>
            </div>
            <div class="shot-list">
              <label v-for="sb in shots" :key="sb.id" class="shot-item" :class="{ disabled: shotConflictMap.has(sb.id) }">
                <input type="checkbox" :value="sb.id" v-model="createForm.shotIds" :disabled="shotConflictMap.has(sb.id)" />
                <span class="shot-num">#{{ sb.storyboardNumber ?? sb.id }}</span>
                <span class="shot-title">{{ sb.title || sb.description || '无标题' }}</span>
                <!-- ★ Sprint 41 追加单 176: 已在未完成计划里的镜头 → 置灰不可选, 并说明在哪条计划 -->
                <span
                  v-if="shotConflictMap.has(sb.id)"
                  class="tag tag-pending"
                  :title="'该镜头已被未完成的计划占用, 到点会生成一次 → 不能再排进别的计划'"
                >已在计划 #{{ shotConflictMap.get(sb.id)?.planId }} ({{ formatDateTime(shotConflictMap.get(sb.id)?.scheduledAt) }})</span>
                <!-- 已生成/未生成标识 (sprint-10-v2 user 提需求, dev 直接做, 不走 PM 派单) -->
                <span v-if="sb.video_url || sb.videoUrl" class="tag tag-done" title="该 storyboard 已生成视频, 重新生成会覆盖">✓ 已生成</span>
                <span v-else class="tag tag-pending dim" title="未生成视频">○ 未生成</span>
                <span v-if="sb.duration" class="dim mono">{{ sb.duration }}s</span>
              </label>
              <div v-if="shots.length === 0" class="dim" style="padding: 12px">没有镜头可选</div>
            </div>
          </div>
          <div class="form-row">
            <label>视频配置 (可选, 默认走 MiniMax 官方推荐, fallback 用 episode 锁定)</label>
            <select v-model="createForm.videoConfigId">
              <!-- Sprint 10 v2 Task A (PM msg-20261014-002): 按 name 匹配『MiniMax 官方推荐』, 找不到才 fallback null (用 episode 锁定) -->
              <option v-if="defaultVideoConfig" :value="defaultVideoConfig.id">
                {{ defaultVideoConfig.name }} (id={{ defaultVideoConfig.id }}) (默认)
              </option>
              <option :value="null">用 episode 锁定</option>
              <option v-for="cfg in nonDefaultVideoConfigs" :key="cfg.id" :value="cfg.id">
                {{ cfg.name }} (id={{ cfg.id }})
              </option>
            </select>
          </div>
          <!-- ★ Sprint 49 (PM msg-20261116-200): 计划级指定【具体工作流】(如 803 音频驱动) -->
          <div class="form-row">
            <label>工作流 (可选; 不选 = 按首/尾帧/时长自动选默认工作流)</label>
            <select v-model="createForm.videoModel" :disabled="selectedWorkflowOptions.length === 0">
              <option value="">默认工作流 (自动选)</option>
              <option v-for="wf in selectedWorkflowOptions" :key="wf.id" :value="wf.id">
                {{ wf.label }}
              </option>
            </select>
            <div v-if="selectedWorkflowOptions.length === 0" class="dim" style="font-size:11px">
              先选一个 AutoDL ComfyUI 视频配置, 才能选它下面的具体工作流
            </div>
            <div v-else-if="createForm.videoModel" class="dim" style="font-size:11px">
              该计划每一镜都用这个工作流; 若某镜时长超过它的上限, 会明确报错 (不会悄悄换工作流)
            </div>
          </div>
          <!-- ★ msg-20261130-006 T1: 计划级【分辨率档位】—— 选项来源与视频生成页面同一套 -->
          <div class="form-row">
            <label>分辨率 (可选; 不选 = 用该工作流的默认档位)</label>
            <select v-model="createForm.resolution">
              <option value="">默认档位</option>
              <!-- ★ 显示文案走 resolutionTierLabel (带「只支持竖屏」这类备注); :value 仍是纯档位 ('768p') -->
              <option v-for="t in scheduleResolutionOptions" :key="t" :value="t">
                {{ resolutionTierLabel(t, createForm.videoModel || null) }}
              </option>
            </select>
            <div v-if="scheduleResolutionOptions.length === 0" class="dim" style="font-size:11px">
              没有可选档位 (档位表没拉到, 或该工作流不支持分辨率档位)
            </div>
            <div v-else-if="createForm.videoModel" class="dim" style="font-size:11px">
              只列出这个工作流支持的档位; 计划里的每一镜都按它生成
            </div>
            <div v-else class="dim" style="font-size:11px">
              没选工作流 → 列出所有工作流档位的并集; 实际用哪个档位由计划选中的工作流决定
            </div>
          </div>
          <div v-if="createError" class="form-error">{{ createError }}</div>
        </div>
        <div class="modal-foot">
          <button class="btn btn-ghost" @click="createModalOpen = false">取消</button>
          <button class="btn btn-primary" :disabled="!canCreate || creating" @click="onCreate">
            {{ creating ? (editingPlanId ? '保存中…' : '创建中…') : (editingPlanId ? '保存修改' : '创建') }}
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'
import {
  useBatchVideoSchedule,
  formatCountdown,
  type BatchVideoPlan,
} from '~/composables/useBatchVideoSchedule'
import { episodeAPI, aiConfigAPI, autodlResolutionAPI, autodlWorkflowAPI } from '~/composables/useApi'
import { getModelLabel } from '~/composables/useSettingsAi'
// ★ msg-20261130-006 T1: 分辨率档位 —— 档位表与显示文案都复用视频生成页面那套
import { resolutionTierLabel } from '~/utils/resolution-tier-label'
import { resolveScheduleResolutionOptions } from '~/utils/schedule-resolution'
// ★ [piweb] msg-20261222-001: 计划时间的「回填 / 提交」成对纯函数（按本地字面值, 不转 UTC）
import { toLocalInputValue, fromLocalInputValue } from '~/utils/schedule-datetime'
import { toast } from 'vue-sonner'

const props = defineProps<{ episodeId: number }>()

const { plans, loading, loadPlans, createPlan, updatePlan, cancelPlan } =
  useBatchVideoSchedule(() => props.episodeId)

const shots = ref<any[]>([])
async function loadShots() {
  try {
    const resp = (await episodeAPI.storyboards(props.episodeId)) as any
    shots.value = Array.isArray(resp) ? resp : resp?.data ?? []
  } catch (err: any) {
    toast.error('加载镜头失败: ' + (err?.message || String(err)))
    shots.value = []
  }
}

const videoConfigs = ref<any[]>([])
async function loadVideoConfigs() {
  try {
    const cfgs = (await aiConfigAPI.list()) as any
    const items = cfgs?.items || cfgs || []
    videoConfigs.value = items.filter(
      (c: any) => (c.service_type || c.serviceType) === 'video',
    )
  } catch {
    // ignore, 视频配置下拉为空, 不阻塞创建
  }
}

// ★ msg-20261130-006 T1: 各工作流支持的【分辨率档位】——
//   事实来源 = 后端 adapter 的 RESOLUTION_PROFILES (GET /videos/autodl-comfyui/resolutions),
//   跟视频生成页面用的是【同一个接口 + 同一个显示文案纯函数】(resolutionTierLabel)。
const autodlResolutionTiers = ref<Record<string, { tiers: string[]; defaultTier: string; aspects?: string[] }>>({})
async function loadResolutionTiers() {
  try {
    const resp: any = await autodlResolutionAPI.list()
    autodlResolutionTiers.value = resp?.workflows || resp?.data?.workflows || {}
  } catch {
    // 档位表拉不到 → 下拉只剩「默认档位」, 不阻塞建计划
    autodlResolutionTiers.value = {}
  }
}

// Sprint 10 v2 Task A (PM msg-20261014-002): 默认配置按『MiniMax 官方推荐』name 匹配
//   不用 hardcode id=9 (不同 DB 配置 id 不同), fallback 到 null (用 episode 锁定)
const defaultVideoConfig = computed<{ id: number; name: string } | null>(() => {
  const matched = videoConfigs.value.find((c: any) =>
    (c.name || '').includes('MiniMax官方推荐'),  // DB 实际命名无空格 (sprint-10-v2 verify user 实测 id=9 'MiniMax官方推荐-视频')
  )
  if (!matched) return null
  return { id: matched.id, name: matched.name }
})
// 非默认配置列表 (排除掉 defaultVideoConfig, 避免重复展示)
const nonDefaultVideoConfigs = computed(() => {
  const defId = defaultVideoConfig.value?.id
  return defId == null
    ? videoConfigs.value
    : videoConfigs.value.filter((c: any) => c.id !== defId)
})

// Sprint 10 v2 Task B: per-shot 详情展开
const expandedPlans = ref<Set<number>>(new Set())
function toggleExpand(planId: number) {
  if (expandedPlans.value.has(planId)) expandedPlans.value.delete(planId)
  else expandedPlans.value.add(planId)
  // 触发响应式 (Set 没自动 deep reactive, 重新赋值触发)
  expandedPlans.value = new Set(expandedPlans.value)
}
interface PerShotEntry {
  shot_id: number
  status: 'completed' | 'failed'
  video_generation_id?: number
  error?: string
  /** Sprint 11c (PM msg-20261016-003): 单镜生成耗时 (秒)。失败 shot 为 null (无 video_generation_id)。 */
  durationSecs?: number | null
}

/**
 * Sprint 11c: 人类可读的耗时格式化 (PM msg-20261016-003 D2 规则)
 *   null / undefined → '—'
 *   < 60s           → 'Xs'        (如 '45s')
 *   < 3600s         → 'Xm Ys'     (Ys=0 时省略, 如 '6m')
 *   >= 3600s        → 'Xh Ym'     (如 '1h 7m')
 */
function fmtDuration(secs: number | null | undefined): string {
  if (secs == null || !Number.isFinite(secs) || secs < 0) return '—'
  const s = Math.round(secs)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  const remS = s % 60
  if (m < 60) return remS === 0 ? `${m}m` : `${m}m ${remS}s`
  const h = Math.floor(m / 60)
  const remM = m % 60
  return remM === 0 ? `${h}h` : `${h}h ${remM}m`
}

/**
 * Sprint 11c: 取 plan 的 per-shot 列表 (含后端算好的 durationSecs)。
 *   优先 perShotElapsed (后端 GET 时按 video_generation_id 关联算好, 带耗时);
 *   降级 parsePerShotStatus (老后端没返 perShotElapsed 时至少还能看成功/失败, 耗时显示 '—')。
 */
function perShotElapsedOf(p: BatchVideoPlan): PerShotEntry[] {
  const enriched = (p as any).perShotElapsed
  if (Array.isArray(enriched) && enriched.length > 0) return enriched as PerShotEntry[]
  return parsePerShotStatus(p.perShotStatus)
}
function parsePerShotStatus(raw: string | null): PerShotEntry[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

// Sprint 10 v2 Task D (PM msg-20261014-002): 进度轮询 5s, 只在有 running/pending plan 时启, 全 done/failed/cancelled 后停
//   节省请求; 普通 poll (不长轮询), 简单 setInterval
let pollTimer: ReturnType<typeof setInterval> | null = null
function startPolling() {
  if (pollTimer) return  // 已经在跑
  pollTimer = setInterval(() => {
    const hasActive = plans.value.some((p) => p.status === 'running' || p.status === 'pending')
    if (!hasActive) {
      // 全 done/failed/cancelled, 停轮询
      if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
      return
    }
    loadPlans()
  }, 5000)
}
function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null }
}

onMounted(() => {
  loadPlans()
  loadShots()
  loadVideoConfigs()
  // ★ msg-20261130-006 T1: 分辨率档位表 (异步到 → 下拉自动补上)
  loadResolutionTiers()
  // ★ [piweb] msg-20261222-001: 工作流目录（平台新增工作流后这里自动出现, 不用再改配置 model 清单）
  loadWorkflowCatalog()
})

// 启动轮询: 初次加载完成后启 (后续 triggerPlan 也会 push 到 polling 表)
onMounted(() => {
  // 等 loadPlans 完成后再启轮询, 避免首次就跑了空列表
  setTimeout(startPolling, 100)
})

onBeforeUnmount(() => {
  stopPolling()
})

const createModalOpen = ref(false)
const creating = ref(false)
const createError = ref('')
const createForm = ref({
  scheduledAtLocal: '', // YYYY-MM-DDTHH:MM (datetime-local format)
  shotIds: [] as number[],
  videoConfigId: null as number | null,
  // ★ Sprint 49 (PM msg-20261116-200): 计划级指定的工作流 ('' = 默认工作流)
  videoModel: '',
  // ★ msg-20261130-006 T1: 计划级指定的分辨率档位 ('' = 默认留空 = 用工作流默认档)
  resolution: '',
})

/** ★ Sprint 49: 当前选中的视频配置 (null = 用 episode 锁定) */
const selectedVideoConfig = computed<any>(() => {
  const id = createForm.value.videoConfigId
  if (id == null) return null
  return videoConfigs.value.find((c: any) => c.id === id) || null
})

/**
 * ★ Sprint 49 (PM msg-20261116-200): 该配置下【实际可用】的工作流清单 ——
 *   从配置自己的 model 列表取 (不写死常量), 换了配置就换清单。
 */
// ★ [piweb] msg-20261222-001: AutoDL 工作流【目录】(同步知识库档案的全集) ——
//   配置行里的 model 清单只是 fallback: 实测配置 id=5 只有 9 个, 平台已 24 个 ⇒ 新工作流选不到。
const workflowCatalog = ref<{ id: string; maxDuration?: number }[]>([])
async function loadWorkflowCatalog() {
  try {
    const resp: any = await autodlWorkflowAPI.list()
    const list = resp?.workflows || resp?.data?.workflows || []
    workflowCatalog.value = Array.isArray(list)
      ? list.filter((w: any) => w && typeof w.id === 'string' && w.id.trim())
      : []
  } catch {
    workflowCatalog.value = []   // 目录拉不到 → 退回配置 model 清单（不阻塞建计划）
  }
}

const selectedWorkflowOptions = computed<{ id: string; label: string }[]>(() => {
  const cfg = selectedVideoConfig.value
  if (!cfg) return []
  // ① 目录优先: 配置是 AutoDL → 用目录全集（并保留存量计划里已选、但目录里没有的旧 id）
  if ((cfg.provider || '') === 'autodl-comfyui' && workflowCatalog.value.length) {
    const ids = workflowCatalog.value.map(w => w.id)
    const cur = createForm.value.videoModel
    if (cur && !ids.includes(cur)) ids.push(cur)
    return ids.map(id => ({ id, label: getModelLabel(id, 'autodl-comfyui') }))
  }
  let models: string[] = []
  const raw = cfg.model
  if (Array.isArray(raw)) {
    models = raw.filter((m: any) => typeof m === 'string' && m.trim())
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw)
      models = Array.isArray(parsed) ? parsed.filter((m: any) => typeof m === 'string') : [raw]
    } catch {
      models = [raw]
    }
  }
  return models.map((m) => ({ id: m, label: getModelLabel(m, cfg.provider) }))
})

// 换配置时, 之前选的工作流可能不在新配置下 → 清掉 (避免提交一个非法组合)
watch(() => createForm.value.videoConfigId, () => {
  const cur = createForm.value.videoModel
  if (cur && !selectedWorkflowOptions.value.some((o) => o.id === cur)) {
    createForm.value.videoModel = ''
  }
})

/**
 * ★ msg-20261130-006 T1: 分辨率下拉的选项 ——
 *   选了工作流 → 只给这个工作流支持的档位; 没选工作流 → 给所有工作流档位的并集。
 *   ★ 返回的永远是【纯档位】(显示文案在模板里用 resolutionTierLabel 渲染, 不进提交值)。
 */
const scheduleResolutionOptions = computed<string[]>(() =>
  resolveScheduleResolutionOptions({
    tiersByWorkflow: autodlResolutionTiers.value,
    workflowId: createForm.value.videoModel,
  }),
)

// 换工作流 → 之前选的档位可能不被新工作流支持 → 清掉 (别提交一个非法组合)
watch(() => createForm.value.videoModel, () => {
  const cur = createForm.value.resolution
  if (cur && !scheduleResolutionOptions.value.includes(cur)) {
    createForm.value.resolution = ''
  }
})

/** ★ msg-20261130-006 T1: 计划用的分辨率 (空 = 默认档位) */
function resolutionLabelOf(p: BatchVideoPlan): string {
  const r = (p.resolution || '').trim()
  if (!r) return '默认'
  return resolutionTierLabel(r, p.videoModel || null)
}

/** 工作流 id → 可读文案 (中文名 + 价格 + 原始 id; 不认识就原样返回 id) */
function workflowLabel(id: string) {
  return getModelLabel(id, 'autodl-comfyui')
}

const canCreate = computed(
  () =>
    !!createForm.value.scheduledAtLocal &&
    createForm.value.shotIds.length > 0 &&
    !creating.value,
)

// ★ [piweb] msg-20261222-001: 编辑态（null = 新建）
const editingPlanId = ref<number | null>(null)

function openEditModal(p: BatchVideoPlan) {
  editingPlanId.value = p.id
  let shotIds: number[] = []
  try {
    const parsed = JSON.parse(p.shotIds || '[]')
    shotIds = Array.isArray(parsed) ? parsed.map(Number).filter(n => Number.isInteger(n)) : []
  } catch { shotIds = [] }
  createForm.value = {
    scheduledAtLocal: toLocalInputValue(p.scheduledAt),
    shotIds,
    videoConfigId: p.videoConfigId ?? null,
    videoModel: p.videoModel || '',
    resolution: p.resolution || '',
  }
  createError.value = ''
  createModalOpen.value = true
}

function onEdit(p: BatchVideoPlan) {
  openEditModal(p)
}

function openCreateModal() {
  editingPlanId.value = null
  // Bug D2 修: 默认时间用 Asia/Shanghai 本地时间 (datetime-local input 显示用户期望时间)
  //   修前: new Date().toISOString().slice(0,16) = UTC 字符串 (例 '2026-10-15T01:40' = 北京 9:40, 但 input 显示的是字面 01:40)
  //   修后: 直接拿本地 Date 字段, 拼成 datetime-local 接受的 'YYYY-MM-DDTHH:MM' 格式
  const now = new Date()
  now.setMinutes(now.getMinutes() + 30)
  // toISOString 转 UTC 然后取前 16 字符是 UTC 时间, 不是本地
  // 应该用本地时区格式化: getFullYear/getMonth/getDate/getHours/getMinutes 都返回本地时区
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const HH = String(now.getHours()).padStart(2, '0')
  const MM = String(now.getMinutes()).padStart(2, '0')
  createForm.value.scheduledAtLocal = `${yyyy}-${mm}-${dd}T${HH}:${MM}`
  createForm.value.shotIds = []
  // ★ msg-20261130-006 T1: 分辨率默认留空 (= 用工作流默认档位)
  createForm.value.resolution = ''
  // Sprint 10 v2 Task A: 默认用 MiniMax 官方推荐, 找不到才 null (用 episode 锁定)
  createForm.value.videoConfigId = defaultVideoConfig.value?.id ?? null
  createError.value = ''
  createModalOpen.value = true
}

/**
 * ★ Sprint 41 追加单 176 (PM msg-20261113-176): 已经在【未完成计划 (pending / running)】里的镜头
 *   → 置灰不可选 (前端体验层; 后端那道校验才是真正的防呆)。
 *   ★ done / failed / cancelled 不算占用 → 用户还能重跑一个失败的镜头。
 */
const shotConflictMap = computed<Map<number, { planId: number; scheduledAt: string }>>(() => {
  const map = new Map<number, { planId: number; scheduledAt: string }>()
  for (const p of plans.value || []) {
    const st = p.status
    if (st !== 'pending' && st !== 'running') continue
    let ids: number[] = []
    try { ids = JSON.parse(p.shotIds || '[]') } catch { ids = [] }
    for (const raw of ids) {
      const id = Number(raw)
      if (!Number.isInteger(id) || map.has(id)) continue
      map.set(id, { planId: p.id, scheduledAt: p.scheduledAt })
    }
  }
  return map
})

/** 计划占用的镜头号 (列表页要能看出每条计划占了哪些镜头) */
function shotNumbersOf(p: any): string {
  let ids: number[] = []
  try { ids = JSON.parse(p?.shotIds || '[]') } catch { ids = [] }
  return ids.map((raw: any) => {
    const id = Number(raw)
    const sb = shots.value.find((s: any) => s.id === id)
    const no = sb?.storyboardNumber ?? sb?.storyboard_number ?? id
    return `#${no}`
  }).join(', ')
}
function shotNumbersShort(p: any): string {
  const s = shotNumbersOf(p)
  if (!s) return ''
  const parts = s.split(', ')
  return parts.length > 6 ? parts.slice(0, 6).join(', ') + ` …共 ${parts.length} 个` : s
}

function selectAllShots() {
  // ★ 全选不能把已在未完成计划里的镜头带进来 (否则点一下全选就重复排了)
  createForm.value.shotIds = shots.value.filter((s) => !shotConflictMap.value.has(s.id)).map((s) => s.id)
}
function selectNoneShots() {
  createForm.value.shotIds = []
}

async function onCreate() {
  if (!canCreate.value) return
  createError.value = ''
  // ★ Sprint 41 追加单 176: 提交前再查一次冲突 (复选框已置灰, 但表单状态可能是打开弹窗前留下的)
  const conflictIds = createForm.value.shotIds.filter((id) => shotConflictMap.value.has(id))
  if (conflictIds.length) {
    createError.value = '有镜头已经在别的未完成计划里了 —— 请先取消那条计划, 或换其它镜头'
    return
  }
  creating.value = true
  try {
    // datetime-local 是 'YYYY-MM-DDTHH:MM' 格式 (浏览器本地时间, Asia/Shanghai), 拼秒让它成 ISO datetime 字符串
    // 不调 toISOString 避免转 UTC, 后端 isoToCron6 提取的字段直接是 Asia/Shanghai 本地时间
    // (修时区错配: 之前 new Date()+toISOString 转 UTC, cron timezone=Asia/Shanghai 解释错位 8 小时)
    // ★ [piweb] msg-20261222-001: 抽成纯函数（fromLocalInputValue）, 与回填口径成对, 可离线断言
    const scheduled_at = fromLocalInputValue(createForm.value.scheduledAtLocal)
    const payload = {
      scheduled_at,
      shot_ids: createForm.value.shotIds,
      video_config_id: createForm.value.videoConfigId,
      video_model: createForm.value.videoModel || null,
      // ★ msg-20261130-006 T1: 分辨率档位 (纯档位; 空 = 不传 → 工作流默认档)
      resolution: createForm.value.resolution || null,
    }
    const plan = editingPlanId.value
      ? await updatePlan(editingPlanId.value, { ...payload, episode_id: props.episodeId })
      : await createPlan({ episode_id: props.episodeId, ...payload })
    if (plan) { createModalOpen.value = false; editingPlanId.value = null }
  } catch (err: any) {
    createError.value = err?.message || String(err)
  } finally {
    creating.value = false
  }
}

async function onCancel(id: number) {
  if (!confirm('确认取消此定时计划?')) return
  await cancelPlan(id)
}

function statusLabel(s: BatchVideoPlan['status']) {
  return (
    {
      pending: '待触发',
      running: '运行中',
      done: '已完成',
      failed: '失败',
      cancelled: '已取消',
    } as Record<string, string>
  )[s] || s
}

function formatDateTime(iso: string) {
  if (!iso) return '—'
  // 智能判断: 跟后端 normalizeScheduledAt 一致
  //   - 有 Z 或 +HH:MM 时区后缀: UTC ISO, new Date 按 UTC 解析
  //   - 无后缀: 历史数据 (Bug D 修复前的 plan), 强制 +08:00 当 Asia/Shanghai 本地时间
  let d: Date
  if (/[Zz]$|[+-]\d{2}:?\d{2}$/.test(iso)) {
    d = new Date(iso)
  } else {
    d = new Date(iso + '+08:00')
  }
  if (isNaN(d.getTime())) return '—'
  // 用 zh-CN locale + Asia/Shanghai 时区 (跟 scheduler 一致)
  return d.toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false })
}
</script>

<style scoped>
.video-schedule-plan {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.section-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 0;
}
.section-title {
  font-size: 15px;
  font-weight: 600;
}
.section-sub {
  font-size: 12px;
  color: var(--text-2);
  margin-top: 2px;
}
.empty-state {
  padding: 24px;
  text-align: center;
  color: var(--text-2);
  border: 1px dashed var(--border);
  border-radius: 8px;
}
.plan-table {
  width: 100%;
  border-collapse: collapse;
  font-size: 13px;
}
.plan-table th,
.plan-table td {
  padding: 8px 10px;
  border-bottom: 1px solid var(--border);
  text-align: left;
}
.plan-table th {
  background: var(--bg-0);
  font-weight: 600;
  color: var(--text-1);
}
.row-cancelled { opacity: 0.55; }
.row-running td { background: rgba(99, 102, 241, 0.05); }
.row-failed td { background: rgba(239, 68, 68, 0.05); }
.tag-pending { background: #fef3c7; color: #92400e; }
.tag-running { background: #dbeafe; color: #1d4ed8; }
.tag-done { background: #d1fae5; color: #065f46; }
.tag-failed { background: #fee2e2; color: #991b1b; }
.tag-cancelled { background: #f3f4f6; color: #6b7280; }
.mono { font-family: ui-monospace, monospace; font-size: 12px; }
.dim { color: var(--text-2); }

.modal-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 9999;
}
.modal {
  background: var(--bg-1, #fff);
  border-radius: 10px;
  width: 560px;
  max-height: 85vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  box-shadow: 0 10px 40px rgba(0, 0, 0, 0.2);
}
.modal-head {
  padding: 14px 18px;
  border-bottom: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.modal-title {
  font-weight: 600;
  font-size: 15px;
}
.modal-body {
  padding: 16px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.modal-foot {
  padding: 12px 18px;
  border-top: 1px solid var(--border);
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}
.form-row {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.form-row label {
  font-size: 12px;
  color: var(--text-1);
  font-weight: 500;
}
.form-row input,
.form-row select {
  padding: 6px 8px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-0);
  color: var(--text-0);
  font-size: 13px;
}
.shot-actions {
  display: flex;
  gap: 6px;
}
.shot-list {
  max-height: 240px;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px;
}
.shot-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 6px;
  cursor: pointer;
  font-size: 13px;
  border-radius: 4px;
}
.shot-item:hover { background: var(--bg-0); }
/* ★ Sprint 41 追加单 176: 已在未完成计划里的镜头 → 置灰不可选 */
.shot-item.disabled { opacity: 0.5; cursor: not-allowed; }
.shot-item.disabled:hover { background: transparent; }
.shot-num {
  font-family: ui-monospace, monospace;
  font-size: 11px;
  color: var(--text-2);
  min-width: 30px;
}
.shot-title { flex: 1; }
.form-error {
  color: var(--error);
  font-size: 12px;
  padding: 6px 8px;
  background: rgba(239, 68, 68, 0.06);
  border-radius: 4px;
}
</style>
