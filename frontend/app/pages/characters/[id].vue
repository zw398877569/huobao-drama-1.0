<!--
  /characters/[id] — 角色编辑页 (2026-09-24 PM msg-20260924-002 task_D)
  - 加载角色 → 编辑外貌 (PERMANENT) → 保存
  - 2026-10-10 PM msg-20261010-001 (V2 治本) — plot_state 编辑器从 character 编辑页下架 (移到 per-shot storyboard 级别)
  - 校验失败禁用保存按钮 (CharacterAppearanceEditor 暴露 validityChange)
  - 不动的字段: 暂不暴露 voice/role 等, 后续按角色管理需求扩展
-->
<script setup lang="ts">
import { ref, onMounted, computed } from 'vue'
import { useRoute } from 'vue-router'
import { toast } from 'vue-sonner'
import { characterAPI, characterAestheticsAPI } from '~/composables/useApi'

const route = useRoute()
const characterId = Number(route.params.id)

const loading = ref(true)
const saving = ref(false)
const isValid = ref(false)
const character = ref<any>(null)
// ★ msg-20261208-029: 非人角色标记 (用户手动勾选; 默认 false = 按现状注入角色美学)
const isNonHuman = ref(false)
// ★ msg-20261208-031: 角色别名 (说话人 → 角色 的匹配兜底; 多个别名用分号隔开)
const aliasText = ref('')
// ★ msg-20261225-019 (AC3): 角色级【异化观感】override (slug; 空 = 无)
//   · 走【角色 traits】通道 (角色自己的外貌描述) ⇒ 不进剧集级的脸型族/修饰
//   · 候选项来自后端 GET /character-aesthetics 的 overrides (前端不硬编码)
const aestheticOverride = ref('')
const overrideOptions = ref<Array<{ slug: string; label: string; hint?: string | null; tokens: string }>>([])
const savingOverride = ref(false)
const savingAliases = ref(false)
// V2 治本 (msg-20261010-001): character 只存 PERMANENT, 不再有 appearancePlotState / appearance 字段
const appearanceData = ref<{ appearancePermanent: string }>({
  appearancePermanent: '',
})

const loadCharacter = async () => {
  loading.value = true
  try {
    const data: any = await characterAPI.get(characterId)
    character.value = data
    appearanceData.value = {
      appearancePermanent: data.appearance_permanent || '',
    }
    isNonHuman.value = !!(data.is_non_human ?? data.isNonHuman)
    // ★ msg-20261225-019 (AC3): 角色级异化观感 (null / 空 = 未设)
    aestheticOverride.value = String(data.aesthetic_override ?? '')
    // ★ msg-20261208-031: 别名回显 (后端返回数组; 空 = 未填)
    aliasText.value = Array.isArray(data.aliases)
      ? data.aliases.join('；')
      : String(data.aliases || '')
  } catch (err: any) {
    toast.error(err?.message || '加载角色失败')
  } finally {
    loading.value = false
  }
}

const onUpdateAppearance = (val: { appearancePermanent: string }) => {
  appearanceData.value = val
}

const onValidityChange = (valid: boolean) => {
  isValid.value = valid
}

const canSave = computed(() => isValid.value && !saving.value)

const save = async () => {
  if (!canSave.value) return
  saving.value = true
  try {
    // V2 治本 (msg-20261010-001): 只 PUT appearance_permanent, 不再同步 appearance_plot_state / appearance
    await characterAPI.update(characterId, {
      appearance_permanent: appearanceData.value.appearancePermanent,
    })
    toast.success('角色外貌已保存')
  } catch (err: any) {
    toast.error(err?.message || '保存失败')
  } finally {
    saving.value = false
  }
}

// ★ msg-20261208-029: 勾选/取消『非人角色』⇒ 立即保存 (只改标记, 不碰外貌描述)
//   标记后: 该角色的立绘与镜头图【不再注入】角色美学正向 token (东亚脸/欧美脸)。
//   ★ 只改提示词拼装 —— 不会自动重生成任何已有图片 (重生成要扣费, 由用户自己决定)。
const toggleNonHuman = async (ev: Event) => {
  const el = ev.target as HTMLInputElement
  const next = !!el?.checked
  const prev = isNonHuman.value
  isNonHuman.value = next
  try {
    await characterAPI.update(characterId, { is_non_human: next })
    if (character.value) character.value.is_non_human = next
    toast.success(next ? '已标记为非人角色（立绘与镜头图不再注入角色美学）' : '已取消非人标记')
  } catch (err: any) {
    isNonHuman.value = prev
    if (el) el.checked = prev
    toast.error(err?.message || '保存失败')
  }
}
// ★ msg-20261208-031: 保存别名 (后端归一成 JSON 数组字符串; 传空 = 清空)
//   ★ 别名只用于『说话人 → 角色』匹配 —— 不会改写台词原文, 也不会进入任何生成提示词。
const saveAliases = async () => {
  if (savingAliases.value) return
  savingAliases.value = true
  try {
    await characterAPI.update(characterId, { aliases: aliasText.value })
    toast.success('别名已保存')
  } catch (err: any) {
    toast.error(err?.message || '保存别名失败')
  } finally {
    savingAliases.value = false
  }
}

// ★ msg-20261208-031: 清空别名 (列置 NULL ⇒ 回到『未填别名』的现状)
const clearAliases = async () => {
  if (savingAliases.value) return
  savingAliases.value = true
  try {
    aliasText.value = ''
    await characterAPI.update(characterId, { aliases: [] })
    toast.success('别名已清空')
  } catch (err: any) {
    toast.error(err?.message || '清空别名失败')
  } finally {
    savingAliases.value = false
  }
}
const goBack = () => {
  history.length > 1
    ? history.back()
    : (window.location.href = '/')
}

// ★ msg-20261225-019 (AC3): 异化观感候选项 (后端单一事实源; 拿不到就不显示下拉, 不影响角色卡其它功能)
const loadOverrideOptions = async () => {
  try {
    const res: any = await characterAestheticsAPI.get()
    const data = res?.data ?? res
    if (Array.isArray(data?.overrides)) overrideOptions.value = data.overrides
  } catch {
    /* 候选项拿不到 ⇒ 不显示异化观感下拉 (不影响其它功能) */
  }
}

// ★ msg-20261225-019 (AC3): 保存/清除异化观感 (只改这一列; 不碰外貌原文 / 非人标记 / 别名)
const saveOverride = async (ev: Event) => {
  const el = ev.target as HTMLSelectElement
  const next = String(el?.value || '')
  const prev = aestheticOverride.value
  aestheticOverride.value = next
  savingOverride.value = true
  try {
    await characterAPI.update(characterId, { aesthetic_override: next })
    if (character.value) character.value.aesthetic_override = next
    toast.success(next ? '异化观感已保存' : '已清除异化观感')
  } catch (err: any) {
    aestheticOverride.value = prev
    if (el) el.value = prev
    toast.error(err?.message || '保存失败')
  } finally {
    savingOverride.value = false
  }
}

onMounted(() => {
  loadCharacter()
  loadOverrideOptions()
})
</script>

<template>
  <div class="page">
    <header class="page-head">
      <button class="btn btn-ghost" @click="goBack">← 返回</button>
      <div class="head-info">
        <h1 class="page-title">角色外貌编辑</h1>
        <p v-if="character" class="page-meta">
          ID {{ character.id }} ·
          <span v-if="character.name">{{ character.name }}</span>
          <span v-else>未命名角色</span>
        </p>
      </div>
    </header>

    <main class="main">
      <div v-if="loading" class="state">加载中...</div>
      <div v-else-if="!character" class="state state-error">角色不存在或已被删除</div>
      <div v-else class="card">
        <div class="card-head">
          <h2 class="card-title">角色类型</h2>
          <p class="card-desc">勾选『非人角色』后，该角色的立绘与镜头图不再注入角色美学正向 token（东亚脸 / 欧美脸）。只影响提示词拼装，不会自动重生成已有图片。</p>
        </div>
        <div class="card-body">
          <label class="check-row">
            <input type="checkbox" :checked="isNonHuman" @change="toggleNonHuman" />
            <span>非人角色（鬼 / 狐 / 妖 / 器物 / 机器人等）</span>
          </label>
          <!-- ★ msg-20261225-019 (AC3): 角色级【异化观感】选择器 (候选 = 后端给的异化档; 前端不硬编码) -->
          <div style="margin-top:12px">
            <label class="field-label" style="display:block; margin-bottom:4px; font-size:12px">异化观感（非人角色专用 · 可留空）</label>
            <select
              class="alias-input"
              :value="aestheticOverride"
              :disabled="savingOverride || !overrideOptions.length"
              @change="saveOverride"
            >
              <option value="">无（保持角色原有外貌）</option>
              <option v-for="o in overrideOptions" :key="o.slug" :value="o.slug">{{ o.hint ? `${o.label} — ${o.hint}` : o.label }}</option>
            </select>
            <p style="font-size:11px; margin:6px 0 0; opacity:0.7">
              异化观感走【角色 traits】通道（写进这个角色自己的外貌描述），不进剧集级的脸型族 / 修饰；
              非人角色照样可用（『非人角色』那个勾选管的是不注入人骨相，两条通道互不干扰）。只影响提示词拼装，不会自动重生成已有图片。
            </p>
          </div>
        </div>
        <hr class="card-sep" />
        <div class="card-head">
          <h2 class="card-title">别名（配音说话人匹配）</h2>
          <p class="card-desc">剧本里的说话人写法跟角色名不一致时（例如剧本写「鬼」，角色是「画皮女」），把同一种说法填在这里，配音就能用该角色的音色。多个别名用分号隔开，例如「鬼；鬼魂」。别名只用于匹配，不会改写台词原文，也不会进入任何生成提示词。</p>
        </div>
        <div class="card-body">
          <input v-model="aliasText" class="alias-input" placeholder="例：鬼；鬼魂" />
        </div>
        <div class="card-foot">
          <button class="btn btn-primary" :disabled="savingAliases" @click="saveAliases">
            {{ savingAliases ? '保存中...' : '保存别名' }}
          </button>
          <button class="btn btn-ghost" :disabled="savingAliases" @click="clearAliases">清空别名</button>
        </div>
        <hr class="card-sep" />
        <div class="card-head">
          <h2 class="card-title">外貌描述</h2>
          <p class="card-desc">永久外貌是角色立绘的视觉身份;剧情态变化用于镜头图按剧情阶段切换视觉状态。</p>
        </div>
        <div class="card-body">
          <CharacterAppearanceEditor
            :model-value="appearanceData"
            @update:model-value="onUpdateAppearance"
            @validity-change="onValidityChange"
          />
        </div>
        <div class="card-foot">
          <button class="btn btn-primary" :disabled="!canSave" @click="save">
            {{ saving ? '保存中...' : '保存' }}
          </button>
        </div>
      </div>
    </main>
  </div>
</template>

<style scoped>
.page {
  max-width: 720px;
  margin: 0 auto;
  padding: 24px 16px;
}
.page-head {
  display: flex;
  align-items: center;
  gap: 16px;
  margin-bottom: 24px;
}
.head-info {
  flex: 1;
}
.page-title {
  font-size: 20px;
  font-weight: 600;
  margin: 0;
  color: var(--text-primary, #1a1a1a);
}
.page-meta {
  font-size: 13px;
  color: var(--text-secondary, #666);
  margin: 4px 0 0 0;
}
.main {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.state {
  padding: 32px;
  text-align: center;
  color: var(--text-secondary, #666);
  background: var(--bg-secondary, #f4f4f5);
  border-radius: 8px;
}
.state-error {
  color: #dc2626;
  background: #fef2f2;
}
.card {
  background: var(--bg-card, #fff);
  border: 1px solid var(--border, #e5e5e5);
  border-radius: 8px;
  padding: 24px;
}
.card-head {
  margin-bottom: 20px;
}
.card-title {
  font-size: 16px;
  font-weight: 600;
  margin: 0 0 4px 0;
  color: var(--text-primary, #1a1a1a);
}
.card-desc {
  font-size: 13px;
  color: var(--text-secondary, #666);
  margin: 0;
}
.card-body {
  margin-bottom: 20px;
}
.card-foot {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.alias-input {
  width: 100%;
  box-sizing: border-box;
  padding: 8px 10px;
  font-size: 14px;
  color: var(--text-primary, #1a1a1a);
  background: var(--bg-card, #fff);
  border: 1px solid var(--border, #e5e5e5);
  border-radius: 6px;
}
.alias-input:focus {
  outline: none;
  border-color: var(--accent, #3b82f6);
}
.check-row {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 14px;
  cursor: pointer;
}
.card-sep {
  border: none;
  border-top: 1px solid var(--border, #e5e5e5);
  margin: 20px 0;
}
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 8px 16px;
  border: 1px solid transparent;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s ease;
}
.btn-ghost {
  background: transparent;
  color: var(--text-secondary, #666);
}
.btn-ghost:hover {
  background: var(--bg-secondary, #f4f4f5);
}
.btn-primary {
  background: var(--accent, #3b82f6);
  color: #fff;
}
.btn-primary:hover:not(:disabled) {
  background: var(--accent-hover, #2563eb);
}
.btn-primary:disabled {
  background: var(--bg-disabled, #d4d4d8);
  cursor: not-allowed;
  opacity: 0.7;
}
</style>
