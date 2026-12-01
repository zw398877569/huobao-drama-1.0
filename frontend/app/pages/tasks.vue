<script setup lang="ts">
/**
 * /tasks — 外部 launchd 定时任务监控页
 * 数据来源: ~/bin/task-runner.sh → POST /api/v1/cron/runs
 * 完全独立于项目内 logTask / videoGenerations 等
 */
import { computed, onMounted, ref } from 'vue'
import { toast } from 'vue-sonner'
import { cronAPI } from '~/composables/useApi'

// ====== 工具 ======
function todayStr(offsetDays = 0) {
  const d = new Date()
  d.setDate(d.getDate() + offsetDays)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function fmtTime(ts: number | null | undefined) {
  if (!ts) return '—'
  const d = new Date(ts)
  return d.toLocaleString('zh-CN', {
    month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  })
}

function fmtDur(ms: number | null | undefined) {
  if (ms == null) return '—'
  if (ms < 1000) return `${ms}ms`
  if (ms < 60000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s`
}

function statusTag(s: string): { label: string; cls: string } {
  if (s === 'success') return { label: '成功', cls: 'tag-success' }
  if (s === 'failed') return { label: '失败', cls: 'tag-error' }
  if (s === 'running') return { label: '运行中', cls: 'tag-pending' }
  return { label: s, cls: 'tag-default' }
}

// ====== state ======
const date = ref(todayStr(-1))         // 默认昨天
const statusFilter = ref<string>('')   // '' / running / success / failed
const nameFilter = ref<string>('')
const runs = ref<any[]>([])
/** ★ 单 007 T2: 这批跑里【残缺】的次数 (degraded === true; null = 没标记过, 不算) */
const degradedRunCount = computed(() => runs.value.filter(r => r?.degraded === true).length)
const stats = ref<{ total: number; success: number; failed: number; running: number; avgDurationMs: number }>(
  { total: 0, success: 0, failed: 0, running: 0, avgDurationMs: 0 }
)
const loading = ref(false)
// ★ Sprint 57 T2-A (PM msg-20261123-226): 调度健康度 + 清理脏记录
const error = ref('')
const health = ref<any[]>([])
const healthByName = computed<Record<string, any>>(() => {
  const m: Record<string, any> = {}
  for (const h of health.value) m[h.taskName] = h
  return m
})
const cleanupOpen = ref(false)
const cleanupName = ref('')
const cleanupFrom = ref('')
const cleanupTo = ref('')
const cleanupError = ref('')
const cleanupBusy = ref(false)
function openCleanup() {
  cleanupName.value = nameFilter.value || ''
  cleanupFrom.value = date.value
  cleanupTo.value = date.value
  cleanupError.value = ''
  cleanupOpen.value = true
}
async function doCleanup() {
  cleanupError.value = ''
  if (!cleanupName.value.trim() || !cleanupFrom.value || !cleanupTo.value) {
    cleanupError.value = '任务名 / 起止日期都要填'
    return
  }
  if (!confirm(`确认删除 ${cleanupName.value} 在 ${cleanupFrom.value} ~ ${cleanupTo.value} 的运行记录?\n(正式任务名会被后端拒绝)`)) return
  cleanupBusy.value = true
  try {
    const r: any = await cronAPI.deleteRuns({ name: cleanupName.value.trim(), from: cleanupFrom.value, to: cleanupTo.value })
    toast.success(`已删除 ${r?.deleted ?? 0} 条记录`)
    cleanupOpen.value = false
    await load()
  } catch (e: any) {
    cleanupError.value = e?.message || '删除失败'
  } finally {
    cleanupBusy.value = false
  }
}
const selected = ref<any | null>(null)
const detailLoading = ref(false)

// 可选任务名 (从后端拉到的不重复列表)
const nameOptions = computed(() => {
  const s = new Set<string>()
  for (const r of runs.value) if (r.name) s.add(r.name)
  return Array.from(s).sort()
})

// 按任务聚合 (2026-09-28 增量) — 一眼看出哪个任务健康, 不用全表扫
interface ByTaskRow {
  name: string
  success: number
  failed: number
  running: number
  total: number
  lastRunAt: number | null
  lastStatus: string
  successRate: number
}
const byTaskStats = computed<ByTaskRow[]>(() => {
  const m = new Map<string, ByTaskRow>()
  for (const r of runs.value) {
    const n = r.name
    if (!n) continue
    let row = m.get(n)
    if (!row) {
      row = { name: n, success: 0, failed: 0, running: 0, total: 0, lastRunAt: null, lastStatus: '', successRate: 0 }
      m.set(n, row)
    }
    row.total += 1
    if (r.status === 'success') row.success += 1
    else if (r.status === 'failed') row.failed += 1
    else if (r.status === 'running') row.running += 1
    if (row.lastRunAt == null || (r.startedAt && r.startedAt > row.lastRunAt)) {
      row.lastRunAt = r.startedAt ?? null
      row.lastStatus = r.status ?? ''
    }
  }
  // 计算成功率 (只算已完成的, running 不计入分母)
  for (const row of m.values()) {
    const completed = row.success + row.failed
    row.successRate = completed > 0 ? Math.round(row.success * 100 / completed) : 0
  }
  // 按"最近跑"倒序排
  return Array.from(m.values()).sort((a, b) => {
    const ta = a.lastRunAt ?? 0
    const tb = b.lastRunAt ?? 0
    return tb - ta
  })
})

// 点击任务卡片 → 触发 name filter 跳到表格
function pickTask(name: string) {
  nameFilter.value = name
  load()
}

// 2026-09-28 增量: 产出物路径渲染 + 点击复制
function shortPath(p: string): string {
  // 截取最后 2 段路径 (e.g., "face-archive/nRqy...md") 减少列宽
  const parts = p.replace(/^\/Users\/mac\/Obsidian\//, '').split('/')
  return parts.slice(-2).join('/')
}
async function copyPath(p: string) {
  try {
    await navigator.clipboard.writeText(p)
    // 2026-09-30 增量: 复制成功后 toast 反馈, 用户知道是否复制成功
    toast.success(`已复制: ${shortPath(p)}`, {
      description: p,
      duration: 2500,
    })
  } catch (e: any) {
    // clipboard 不可用时降级用 prompt (Safari 限制)
    console.warn('clipboard.writeText failed', e)
    // 降级方案: 用 prompt 让用户手动复制
    window.prompt('请手动复制路径', p)
    toast.error('自动复制失败, 已弹窗手动复制')
  }
}

async function load() {
  loading.value = true
  try {
    const params: any = { date: date.value, limit: 300 }
    if (statusFilter.value) params.status = statusFilter.value
    if (nameFilter.value) params.name = nameFilter.value
    const data: any = await cronAPI.list(params)
    runs.value = data?.runs || []
    stats.value = data?.stats || stats.value
    health.value = data?.health || []
    error.value = ''
  } catch (e: any) {
    console.warn('load runs failed', e)
    runs.value = []
    health.value = []
    error.value = e?.message || '未知错误'
  } finally {
    loading.value = false
  }
}

async function openDetail(row: any) {
  selected.value = row
  detailLoading.value = true
  try {
    const full = await cronAPI.get(row.runId)
    if (full) selected.value = full
  } catch (e) {
    // 用列表里的行也凑合
  } finally {
    detailLoading.value = false
  }
}

function closeDetail() { selected.value = null }

function quickJump(days: number) {
  date.value = todayStr(days)
  load()
}

function statusBadge(s: string) {
  return statusTag(s).cls
}

onMounted(load)
</script>

<template>
  <div class="tasks-page">
    <!-- 顶部工具栏 -->
    <div class="tasks-toolbar">
      <div class="tasks-filters">
        <label class="tasks-field">
          <span class="tasks-field-label">日期</span>
          <div class="tasks-quick-row">
            <button class="quick-btn" :class="{ active: date === todayStr(-1) }" @click="quickJump(-1)">昨天</button>
            <button class="quick-btn" :class="{ active: date === todayStr(0) }" @click="quickJump(0)">今天</button>
            <button class="quick-btn" :class="{ active: date === todayStr(-7) }" @click="quickJump(-7)">7 天前</button>
          </div>
          <input v-model="date" type="date" class="tasks-input" @change="load" />
        </label>
        <label class="tasks-field">
          <span class="tasks-field-label">任务</span>
          <select v-model="nameFilter" class="tasks-input" @change="load">
            <option value="">全部</option>
            <option v-for="n in nameOptions" :key="n" :value="n">{{ n }}</option>
          </select>
        </label>
        <label class="tasks-field">
          <span class="tasks-field-label">状态</span>
          <select v-model="statusFilter" class="tasks-input" @change="load">
            <option value="">全部</option>
            <option value="success">成功</option>
            <option value="failed">失败</option>
            <option value="running">运行中</option>
          </select>
        </label>
      </div>
      <div class="tasks-actions">
        <button class="btn" :disabled="loading" @click="openCleanup" title="按任务名 + 日期范围批量删除运行记录 (正式任务名会被后端拒绝)">
          清理脏记录
        </button>
        <button class="btn btn-primary" :disabled="loading" @click="load">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
            <path d="M23 4v6h-6"/><path d="M1 20v-6h6"/>
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10"/><path d="M20.49 15a9 9 0 0 1-14.85 3.36L1 14"/>
          </svg>
          {{ loading ? '加载中…' : '刷新' }}
        </button>
      </div>
    </div>

    <!-- ★ Sprint 57 T2-A: 请求失败态 -->
    <div v-if="error" class="tasks-error">
      <span>加载失败：{{ error }}</span>
      <button class="btn btn-sm" @click="load">重试</button>
    </div>

    <!-- 统计卡片 -->
    <div class="tasks-stats">
      <div class="stat-card">
        <div class="stat-num">{{ stats.total }}</div>
        <div class="stat-label">总运行次数</div>
      </div>
      <div class="stat-card stat-success">
        <div class="stat-num">{{ stats.success }}</div>
        <div class="stat-label">成功</div>
      </div>
      <div class="stat-card stat-failed">
        <div class="stat-num">{{ stats.failed }}</div>
        <div class="stat-label">失败</div>
      </div>
      <div class="stat-card stat-running">
        <div class="stat-num">{{ stats.running }}</div>
        <div class="stat-label">运行中</div>
      </div>
      <div class="stat-card">
        <div class="stat-num">{{ fmtDur(stats.avgDurationMs) }}</div>
        <div class="stat-label">平均耗时</div>
      </div>
      <div class="stat-card">
        <div class="stat-num">{{ stats.total > 0 ? Math.round(stats.success * 100 / stats.total) : 0 }}%</div>
        <div class="stat-label">成功率</div>
      </div>
    </div>

    <!-- 按任务聚合 (2026-09-28 增量) — 一眼看出哪个任务健康 -->
    <div v-if="byTaskStats.length" class="tasks-by-task">
      <div class="tasks-by-task-title">
        <span>按任务聚合</span>
        <span class="dim" style="font-size:11px; font-weight:normal">点击卡片过滤下表</span>
      </div>
      <div class="tasks-by-task-grid">
        <div
          v-for="t in byTaskStats"
          :key="t.name"
          class="task-card"
          :class="[
            { 'task-card-failed': t.failed > 0 && t.running === 0 },
            { 'task-card-running': t.running > 0 },
            { 'task-card-selected': nameFilter === t.name }
          ]"
          @click="pickTask(t.name)"
        >
          <div class="task-card-head">
            <span class="task-card-name">{{ t.name }}</span>
            <span :class="['tag', statusBadge(t.lastStatus)]">{{ statusTag(t.lastStatus).label }}</span>
          </div>
          <div class="task-card-stats">
            <span class="task-card-stat task-card-stat-success">✓ {{ t.success }}</span>
            <span class="task-card-stat task-card-stat-failed">✗ {{ t.failed }}</span>
            <span v-if="t.running" class="task-card-stat task-card-stat-running">⏳ {{ t.running }}</span>
            <span class="task-card-stat task-card-stat-rate">{{ t.successRate }}%</span>
          </div>
          <div class="task-card-foot dim mono">
            最近: {{ fmtTime(t.lastRunAt) }}
          </div>
        </div>
      </div>
    </div>

    <!-- ★ Sprint 57 T2-A: 调度健康度 (应跑 / 实跑 / 漏跑) -->
    <div v-if="health.length" class="tasks-health">
      <div class="tasks-by-task-title">
        <span>调度健康度</span>
        <span class="dim" style="font-size:11px; font-weight:normal">
          应跑 = 档位表应有条数 · 实跑 = 该任务当天命中的【去重】档位数 (同档位跑多次只算 1 次; 手动/未知不计入)
        </span>
      </div>
      <div class="tasks-by-task-grid">
        <div
          v-for="h in health"
          :key="h.taskName"
          class="task-card"
          :class="{ 'task-card-failed': h.missing > 0 }"
        >
          <div class="task-card-head">
            <span class="task-card-name">{{ h.taskName }}</span>
            <span :class="['tag', h.missing > 0 ? 'tag-error' : 'tag-success']">
              {{ h.missing > 0 ? `漏跑 ${h.missing}` : '正常' }}
            </span>
          </div>
          <div class="task-card-stats">
            <span class="task-card-stat">应跑 {{ h.expected }}</span>
            <span class="task-card-stat task-card-stat-success">实跑 {{ h.actual }}</span>
            <span class="task-card-stat" :class="{ 'task-card-stat-failed': h.missing > 0 }">漏跑 {{ h.missing }}</span>
          </div>
          <div class="task-card-foot dim mono">
            定时 {{ h.bySource?.scheduled ?? 0 }} · 手动 {{ h.bySource?.manual ?? 0 }} · 未知 {{ h.bySource?.unknown ?? 0 }}
          </div>
          <div v-if="h.hitSlots?.length" class="task-card-foot dim mono">
            命中: {{ h.hitSlots.join(' / ') }}
          </div>
          <div v-if="h.missedSlots?.length" class="task-card-foot dim">
            漏: {{ h.missedSlots.join(' / ') }}
          </div>
          <!-- ★ 异常诊断: 重复跑 / 跑了失败 / 档位日期不符 / 没上报档位 —— 都不混进实跑数 -->
          <div
            v-if="(h.duplicateRuns || 0) + (h.failedSlots?.length || 0) + (h.mismatchedSlotRuns || 0) + (h.offGridRuns || 0) + (h.slotlessRuns || 0) > 0"
            class="task-card-foot dim mono"
          >
            <span v-if="h.duplicateRuns">重复 {{ h.duplicateRuns }} · </span>
            <span v-if="h.failedSlots?.length">失败 {{ h.failedSlots.length }} · </span>
            <span v-if="h.mismatchedSlotRuns">档位日期不符 {{ h.mismatchedSlotRuns }} · </span>
            <span v-if="h.offGridRuns">非档位表 {{ h.offGridRuns }} · </span>
            <span v-if="h.slotlessRuns">无档位 {{ h.slotlessRuns }}</span>
          </div>
        </div>
      </div>
    </div>

    <!-- ★ 单 007 T2: 残缺的跑 —— 一眼能看出这批里哪几次的数据不完整 -->
    <div v-if="degradedRunCount > 0" class="tasks-degraded-note">
      本次查询里有 <b>{{ degradedRunCount }}</b> 次跑是<span class="tasks-degraded-strong">残缺</span>的（数据不完整，但退出码可能是 0）
    </div>

    <!-- 表格 -->
    <div class="tasks-table-wrap">
      <table class="tasks-table">
        <thead>
          <tr>
            <th style="width: 160px">开始时间</th>
            <th style="width: 140px">任务名</th>
            <th style="width: 100px">状态</th>
            <th style="width: 100px">退出码</th>
            <th style="width: 90px">耗时</th>
            <th style="width: 240px">产出</th>
            <th style="width: 70px">来源</th>
            <th style="width: 120px">档位</th>
            <th style="width: 100px">操作</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="loading && !runs.length">
            <td colspan="9" class="tasks-empty">加载中…</td>
          </tr>
          <tr v-else-if="!runs.length">
            <td colspan="9" class="tasks-empty">
              <div>{{ date }} 没有记录</div>
              <div class="dim" style="font-size:11px; margin-top:4px">
                数据从代码改动那一刻开始记录 — 之前的日志捞不回来
              </div>
            </td>
          </tr>
          <tr v-for="r in runs" :key="r.runId || r.id" class="tasks-row" @click="openDetail(r)">
            <td class="mono">{{ fmtTime(r.startedAt) }}</td>
            <td>{{ r.name }}</td>
            <td>
              <span :class="['tag', statusBadge(r.status)]">{{ statusTag(r.status).label }}</span>
              <!-- ★ 单 007 T2: 本次跑【残缺】(采集侧跑批结束时标记) —— 与"成功但数据不全"区分开 -->
              <span v-if="r.degraded === true" class="tag tag-degraded" title="这次跑的数据不完整 (采集侧标记)">残缺</span>
            </td>
            <td class="mono">{{ r.exitCode ?? '—' }}</td>
            <td class="mono">{{ fmtDur(r.durationMs) }}</td>
            <td class="tasks-outputs-cell">
              <span v-if="!r.outputs || r.outputs.length === 0" class="dim">—</span>
              <span v-for="(p, idx) in r.outputs" v-else :key="idx" class="output-chip" :title="p" @click.stop="copyPath(p)">
                {{ shortPath(p) }}
              </span>
            </td>
            <td>
              <span :class="['tag', r.source === 'scheduled' ? 'tag-success' : (r.source === 'manual' ? 'tag-info' : '')]">
                {{ r.source === 'scheduled' ? '定时' : (r.source === 'manual' ? '手动' : '未知') }}
              </span>
            </td>
            <td class="mono dim">{{ r.slot || '—' }}</td>
            <td>
              <button class="btn btn-sm" @click.stop="openDetail(r)">查看</button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- ★ Sprint 57 T2-A: 清理脏记录弹窗 (样式自带在本页 <style scoped>, 不抽组件) -->
    <div v-if="cleanupOpen" class="tasks-cleanup-mask" @click.self="cleanupOpen = false">
      <div class="tasks-cleanup-box" @click.stop>
        <div class="tasks-cleanup-title">清理运行记录</div>
        <div class="dim" style="font-size:11px; margin-bottom:10px">
          按任务名 + 日期范围批量删除。★ 正式任务名 (dailylearn / minimaxlearn / videounderstand / face-archive 等) 会被后端拒绝。
        </div>
        <label class="tasks-cleanup-field">
          <span>任务名</span>
          <input class="input" v-model="cleanupName" placeholder="如 array-retest" />
        </label>
        <label class="tasks-cleanup-field">
          <span>起始日期</span>
          <input class="input" v-model="cleanupFrom" placeholder="YYYY-MM-DD" />
        </label>
        <label class="tasks-cleanup-field">
          <span>结束日期</span>
          <input class="input" v-model="cleanupTo" placeholder="YYYY-MM-DD" />
        </label>
        <div v-if="cleanupError" style="color:var(--error); font-size:12px; margin-top:6px">{{ cleanupError }}</div>
        <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:14px">
          <button class="btn btn-ghost" :disabled="cleanupBusy" @click="cleanupOpen = false">取消</button>
          <button class="btn btn-primary" :disabled="cleanupBusy" @click="doCleanup">
            {{ cleanupBusy ? '删除中…' : '确认删除' }}
          </button>
        </div>
      </div>
    </div>

    <!-- 详情抽屉 -->
    <div v-if="selected" class="tasks-detail-mask" @click="closeDetail">
      <div class="tasks-detail" @click.stop>
        <div class="tasks-detail-head">
          <div>
            <div class="tasks-detail-title">
              {{ selected.name }} <span :class="['tag', statusBadge(selected.status)]">{{ statusTag(selected.status).label }}</span>
            </div>
            <div class="tasks-detail-sub mono">{{ fmtTime(selected.startedAt) }} · {{ fmtDur(selected.durationMs) }} · exit={{ selected.exitCode ?? '—' }}</div>
          </div>
          <button class="btn btn-ghost btn-icon" @click="closeDetail">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
          </button>
        </div>
        <div class="tasks-detail-body">
          <div class="detail-row">
            <div class="detail-key">run_id</div>
            <div class="detail-val mono">{{ selected.runId }}</div>
          </div>
          <div class="detail-row">
            <div class="detail-key">开始</div>
            <div class="detail-val mono">{{ fmtTime(selected.startedAt) }}</div>
          </div>
          <div class="detail-row">
            <div class="detail-key">结束</div>
            <div class="detail-val mono">{{ fmtTime(selected.endedAt) }}</div>
          </div>
          <div class="detail-row">
            <div class="detail-key">输出 (末尾 2000 字)</div>
          </div>
          <pre v-if="selected.output" class="tasks-output">{{ selected.output }}</pre>
          <div v-else class="dim tasks-output-empty">无输出</div>

          <!-- 2026-10-09 增量: 完整日志 (wrapper 单独上传的末尾 50KB)
               不影响上面 truncated output, 独立折叠区 -->
          <details v-if="selected.outputFull" class="tasks-full-log">
            <summary>完整日志 (末尾 50KB) — 点击展开</summary>
            <pre class="tasks-output">{{ selected.outputFull }}</pre>
          </details>
          <div v-if="detailLoading" class="dim" style="font-size:11px; padding:4px 0">详情加载中…</div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.tasks-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 16px 20px;
  height: 100%;
  overflow: auto;
}

/* 工具栏 */
.tasks-toolbar {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.tasks-filters { display: flex; gap: 12px; flex-wrap: wrap; }
.tasks-field { display: flex; flex-direction: column; gap: 4px; }
.tasks-field-label { font-size: 11px; color: var(--text-3); font-weight: 600; }
.tasks-input {
  padding: 6px 9px;
  font-size: 12.5px;
  background: var(--bg-0);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  color: var(--text-1);
  outline: none;
  min-width: 140px;
}
.tasks-input:focus { border-color: var(--accent); }
.tasks-quick-row { display: flex; gap: 4px; margin-bottom: 4px; }
.quick-btn {
  padding: 3px 8px;
  font-size: 11px;
  background: var(--bg-1);
  border: 1px solid var(--border);
  border-radius: 99px;
  cursor: pointer;
  color: var(--text-2);
  transition: all 0.12s;
}
.quick-btn:hover { background: var(--bg-hover); }
.quick-btn.active { background: var(--accent-bg); border-color: var(--accent); color: var(--accent-text); }

/* 统计 */
.tasks-stats {
  display: grid;
  grid-template-columns: repeat(6, 1fr);
  gap: 10px;
}
.stat-card {
  padding: 12px 14px;
  background: var(--bg-0);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.stat-card.stat-success { border-left: 3px solid #28a745; }
.stat-card.stat-failed { border-left: 3px solid #dc3545; }
.stat-card.stat-running { border-left: 3px solid var(--accent); }
.stat-num { font-size: 22px; font-weight: 700; color: var(--text-0); font-family: var(--font-mono); }
.stat-label { font-size: 11px; color: var(--text-3); }

/* 表格 */
.tasks-table-wrap {
  background: var(--bg-0);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: auto;
  flex: 1 1 auto;
  min-height: 200px;
}
.tasks-table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
.tasks-table thead { background: var(--bg-1); position: sticky; top: 0; z-index: 1; }
.tasks-table th {
  text-align: left;
  padding: 10px 12px;
  font-weight: 600;
  color: var(--text-2);
  font-size: 11.5px;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  border-bottom: 1px solid var(--border);
}
.tasks-table td { padding: 9px 12px; border-bottom: 1px solid var(--border); color: var(--text-1); }
.tasks-row { cursor: pointer; transition: background 0.1s; }
.tasks-row:hover { background: var(--bg-hover); }
.tasks-empty { padding: 40px 12px; text-align: center; color: var(--text-3); }
/* ★ Sprint 57 T2-A: 调度健康度 + 清理弹窗 (样式自带在本页 → 不会因为 scoped 跨组件而失效) */
.tasks-error {
  display: flex; align-items: center; gap: 10px;
  padding: 10px 14px; margin-bottom: 10px;
  border: 1px solid var(--error); border-radius: var(--radius);
  background: var(--error-bg, rgba(220, 53, 69, 0.08));
  color: var(--error); font-size: 12.5px;
}
.tasks-health { margin-bottom: 14px; }
.tasks-cleanup-mask {
  position: fixed; inset: 0; z-index: 9999;
  background: rgba(0, 0, 0, 0.4);
  display: flex; align-items: center; justify-content: center;
}
.tasks-cleanup-box {
  width: 420px; max-width: 92vw;
  background: var(--bg-1); color: var(--text-1);
  border: 1px solid var(--border); border-radius: 10px;
  padding: 18px; box-shadow: 0 10px 40px rgba(0, 0, 0, 0.2);
}
.tasks-cleanup-title { font-size: 15px; font-weight: 600; margin-bottom: 8px; }
.tasks-cleanup-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 8px; font-size: 12px; color: var(--text-2); }
.mono { font-family: var(--font-mono); font-size: 12px; color: var(--text-2); }

/* tag */
.tag { padding: 2px 8px; border-radius: 99px; font-size: 10.5px; font-weight: 600; }
.tag-success { background: rgba(40, 167, 69, 0.15); color: #28a745; }
.tag-error { background: rgba(220, 53, 69, 0.15); color: #dc3545; }
.tag-pending { background: rgba(76, 125, 255, 0.15); color: var(--accent-dark); }
.tag-default { background: var(--bg-2); color: var(--text-3); }
/* ★ 单 007 T2: 残缺的跑 (数据不完整, 但退出码可能是 0) */
.tag-degraded { background: rgba(245, 158, 11, 0.16); color: #d97706; margin-left: 4px; }
.tasks-degraded-note {
  margin: 8px 0 6px; padding: 6px 10px; font-size: 11.5px; color: var(--text-2);
  background: rgba(245, 158, 11, 0.08); border: 1px solid rgba(245, 158, 11, 0.35); border-radius: 6px;
}
.tasks-degraded-strong { color: #d97706; font-weight: 700; }

/* 详情抽屉 */
.tasks-detail-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(4px);
  display: flex;
  justify-content: flex-end;
  z-index: 200;
  animation: fadeIn 0.15s ease;
}
.tasks-detail {
  width: 540px;
  max-width: 90vw;
  height: 100%;
  background: var(--bg-0);
  border-left: 1px solid var(--border);
  display: flex;
  flex-direction: column;
  animation: slideIn 0.2s ease;
}
@keyframes slideIn { from { transform: translateX(20px); opacity: 0; } to { transform: none; opacity: 1; } }
.tasks-detail-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 16px 18px;
  border-bottom: 1px solid var(--border);
}
.tasks-detail-title { font-size: 15px; font-weight: 700; display: flex; align-items: center; gap: 8px; }
.tasks-detail-sub { font-size: 11.5px; color: var(--text-3); margin-top: 4px; }
.tasks-detail-body { padding: 14px 18px; overflow-y: auto; flex: 1; }
.detail-row { display: flex; gap: 8px; padding: 4px 0; font-size: 12px; }
.detail-key { color: var(--text-3); width: 100px; flex-shrink: 0; }
.detail-val { color: var(--text-1); flex: 1; word-break: break-all; }
.tasks-output {
  margin: 6px 0 0;
  padding: 10px 12px;
  background: #0e1116;
  color: #d4d4d4;
  font-family: var(--font-mono);
  font-size: 11.5px;
  border-radius: var(--radius);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 50vh;
  overflow-y: auto;
}
.tasks-output-empty { padding: 12px; text-align: center; font-size: 12px; }

/* 2026-10-09 增量: 完整日志折叠区样式 */
.tasks-full-log {
  margin-top: 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: #0e1116;
}
.tasks-full-log summary {
  padding: 8px 12px;
  cursor: pointer;
  font-size: 12px;
  color: var(--text-2);
  user-select: none;
  font-family: var(--font-mono);
}
.tasks-full-log summary:hover { color: var(--text-1); background: rgba(255,255,255,0.03); }
.tasks-full-log .tasks-output { margin: 0; border-radius: 0 0 var(--radius) var(--radius); }

/* dim */
.dim { color: var(--text-3); }

@media (max-width: 900px) {
  .tasks-stats { grid-template-columns: repeat(3, 1fr); }
}

/* 按任务聚合区块 (2026-09-28 增量) */
.tasks-by-task {
  background: var(--bg-0);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.tasks-by-task-title {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  font-size: 13px;
  font-weight: 600;
  color: var(--text-1);
}
.tasks-by-task-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 8px;
}
.task-card {
  background: var(--bg-1);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  padding: 10px 12px;
  cursor: pointer;
  transition: all 0.12s;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.task-card:hover { background: var(--bg-hover); border-color: var(--accent); }
.task-card-failed { border-left: 3px solid #dc3545; }
.task-card-running { border-left: 3px solid var(--accent); }
.task-card-selected { border-color: var(--accent); background: var(--accent-bg); }
.task-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
}
.task-card-name {
  font-family: var(--font-mono);
  color: var(--text-0);
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.task-card-stats {
  display: flex;
  gap: 10px;
  font-size: 11.5px;
  font-family: var(--font-mono);
}
.task-card-stat { color: var(--text-2); }
.task-card-stat-success { color: #28a745; }
.task-card-stat-failed { color: #dc3545; }
.task-card-stat-running { color: var(--accent-dark); }
.task-card-stat-rate { color: var(--text-0); font-weight: 600; margin-left: auto; }
.task-card-foot {
  font-size: 11px;
  border-top: 1px solid var(--border);
  padding-top: 6px;
}

/* 产出列 (2026-09-28 增量) */
.tasks-outputs-cell {
  display: flex;
  flex-wrap: wrap;
  gap: 3px;
  align-items: center;
  font-family: var(--font-mono);
  font-size: 11px;
}
.output-chip {
  background: var(--bg-2);
  color: var(--text-1);
  padding: 2px 6px;
  border-radius: 3px;
  cursor: pointer;
  border: 1px solid transparent;
  white-space: nowrap;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: all 0.1s;
}
.output-chip:hover { border-color: var(--accent); background: var(--accent-bg); color: var(--accent-text); }
@media (max-width: 600px) {
  .tasks-stats { grid-template-columns: repeat(2, 1fr); }
  .tasks-table { font-size: 11.5px; }
  .tasks-table th, .tasks-table td { padding: 7px 8px; }
}
</style>
