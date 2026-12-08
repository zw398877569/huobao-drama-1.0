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
import { characterAPI } from '~/composables/useApi'

const route = useRoute()
const characterId = Number(route.params.id)

const loading = ref(true)
const saving = ref(false)
const isValid = ref(false)
const character = ref<any>(null)
// ★ msg-20261208-029: 非人角色标记 (用户手动勾选; 默认 false = 按现状注入角色美学)
const isNonHuman = ref(false)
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
const goBack = () => {
  history.length > 1
    ? history.back()
    : (window.location.href = '/')
}

onMounted(() => {
  loadCharacter()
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
