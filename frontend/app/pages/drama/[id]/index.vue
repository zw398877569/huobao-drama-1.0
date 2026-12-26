<template>
  <div class="page" v-if="drama">
    <!-- Header -->
    <div class="page-head">
      <div class="head-left">
        <button class="back-btn" @click="navigateTo('/')">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
          </svg>
          返回
        </button>
        <div class="head-info">
          <h1 class="page-title">{{ drama.title }}</h1>
          <div class="page-meta">
            <span v-if="drama.style" class="style-chip" :title="`风格：${styleLabel(drama.style)}`">{{ styleLabel(drama.style) }}</span>
            <span v-if="drama.style" class="meta-divider"></span>
            <span v-if="drama.character_aesthetic_v2 || drama.character_aesthetic || drama.characterAesthetic" class="style-chip aesthetic-chip" :title="`角色美学：${characterAestheticLabel(drama.character_aesthetic_v2 || drama.character_aesthetic || drama.characterAesthetic)}`">{{ characterAestheticLabel(drama.character_aesthetic_v2 || drama.character_aesthetic || drama.characterAesthetic) }}</span>
            <span v-if="drama.character_aesthetic_v2 || drama.character_aesthetic || drama.characterAesthetic" class="meta-divider"></span>
            <span class="meta-item">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
              {{ drama.characters?.length || 0 }} 角色
            </span>
            <span class="meta-divider"></span>
            <span class="meta-item">
              <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/></svg>
              {{ drama.scenes?.length || 0 }} 场景
            </span>
          </div>
        </div>
      </div>
      <!-- ★ msg-20261224-011 (AC1): 拆成【剧集风格】/【角色风格】两个入口, 各管各的信息
           （原来一个『编辑风格』把视觉风格 + 角色美学塞一起 ⇒ 下面的角色美学够不着）
           ★ msg-20261225-013 追加 (AC10): 两个入口按钮【相邻】(同一父容器, 间距 10px);
             与右侧『添加集』保持原有 8px 间距; chip 与其它元素位置不动。 -->
      <div class="head-actions">
        <div class="style-actions">
          <button class="btn" @click="openEditStyle" title="编辑剧集视觉风格（画风）">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
            </svg>
            剧集风格
          </button>
          <button class="btn" @click="openEditAesthetic" title="编辑角色美学（档位 / 中文微调 / 实例图）">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
              <circle cx="12" cy="8" r="3.2"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>
            </svg>
            角色风格
          </button>
        </div>
        <button class="btn btn-primary" @click="openAddEpisode">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">
          <line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>
        </svg>
        添加集
        </button>
      </div>
    </div>

    <!-- Episode List -->
    <div class="section-label">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <rect x="2" y="2" width="20" height="20" rx="2.5"/>
        <line x1="7" y1="8" x2="7" y2="16"/>
        <line x1="10" y1="8" x2="10" y2="16"/>
        <line x1="13" y1="8" x2="13" y2="16"/>
        <line x1="16" y1="8" x2="16" y2="16"/>
      </svg>
      剧集列表
    </div>

    <div class="ep-grid">
      <div
        v-for="(ep, i) in drama.episodes"
        :key="ep.id"
        class="card ep-card"
        :style="{ animationDelay: `${i * 0.05}s` }"
        @click="navigateTo(`/drama/${drama.id}/episode/${ep.episode_number || ep.episodeNumber}`)"
      >
        <div class="ep-number">E{{ String(ep.episode_number || ep.episodeNumber).padStart(2, '0') }}</div>
        <div class="ep-body">
          <span class="ep-title">{{ ep.title }}</span>
          <div class="ep-status">
            <span :class="['status-dot', hasScript(ep) ? 'dot-ready' : 'dot-pending']"></span>
            <span class="status-text">{{ hasScript(ep) ? '已完成剧本' : '待编写' }}</span>
            <span v-if="ep.duration" class="ep-duration">{{ ep.duration }}s</span>
          </div>
        </div>
        <!-- ★ Sprint 26 Task B: 删除本集 (hover 才显现; @click.stop 阻止冒泡, 不触发整行跳转) -->
        <button
          class="ep-delete"
          :title="`删除 E${String(ep.episode_number || ep.episodeNumber).padStart(2, '0')}`"
          @click.stop="deleteEpisode(ep)"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>
          </svg>
        </button>
        <div class="ep-arrow">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="9 18 15 12 9 6"/>
          </svg>
        </div>
      </div>

      <!-- Empty episode state -->
      <div v-if="!drama.episodes?.length" class="card ep-empty">
        <div class="ep-empty-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
            <circle cx="12" cy="12" r="10"/>
            <line x1="12" y1="8" x2="12" y2="16"/>
            <line x1="8" y1="12" x2="16" y2="12"/>
          </svg>
        </div>
        <p>点击上方「添加集」创建第一集</p>
      </div>
    </div>

    <div v-if="addDialog" class="dialog-mask" @click.self="addDialog = false">
      <div class="card dialog">
        <div class="dialog-head">
          <div class="dialog-head-copy">
            <div class="dialog-kicker">Episode Setup</div>
            <div class="dialog-title-row">
              <div class="dialog-title">创建新集</div>
              <span class="dialog-badge">配置将锁定</span>
            </div>
            <div class="dialog-sub">为这一集预先锁定图片、视频和音频生成服务。创建后，这些生成链路将始终跟随当前集配置。</div>
          </div>
          <button class="back-btn" @click="addDialog = false">取消</button>
        </div>
        <div class="dialog-summary">
          <div class="summary-chip">图片 · {{ imageConfigs.length }} 可选</div>
          <div class="summary-chip">视频 · {{ videoConfigs.length }} 可选</div>
          <div class="summary-chip">音频 · {{ audioConfigs.length }} 可选</div>
        </div>
        <div class="dialog-body">
          <div class="dialog-section">
            <div class="dialog-section-head">
              <span class="dialog-section-title">基础信息</span>
              <span class="dialog-section-copy">这一项只影响显示名称，不影响生成配置</span>
            </div>
            <label class="field">
              <span class="field-label">标题</span>
              <input v-model="newEpisodeTitle" class="input" placeholder="默认按集数自动命名" />
              <span class="field-hint">留空时会自动按集数命名，例如“第 3 集”。</span>
            </label>
          </div>

          <div class="dialog-section">
            <div class="dialog-section-head">
              <span class="dialog-section-title">目标时长</span>
              <span class="dialog-section-copy">这一集 Σ 镜头时长的收敛目标，step 3.D 接入 estimator 自动用</span>
            </div>
            <div class="target-duration-row">
              <label class="field target-duration-input">
                <span class="field-label">秒数</span>
                <input
                  v-model.number="newEpisodeTargetDuration"
                  class="input"
                  type="number"
                  min="60"
                  max="240"
                  step="5"
                  placeholder="100"
                />
                <span class="field-hint">范围 60–240 秒（±50s 调节）</span>
              </label>
              <label class="field target-duration-slider">
                <span class="field-label">滑块（±50s）</span>
                <input
                  v-model.number="newEpisodeTargetDuration"
                  class="range"
                  type="range"
                  min="60"
                  max="240"
                  step="5"
                />
                <div class="range-marks">
                  <span>60s</span>
                  <span>150s</span>
                  <span>240s</span>
                </div>
              </label>
              <div class="target-duration-action">
                <button
                  class="btn btn-sm btn-estimate"
                  :disabled="estimatingTarget"
                  @click="estimateTarget"
                  title="调后端 heuristic: drama 平均 prior 或 100s baseline"
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
                    <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/>
                  </svg>
                  {{ estimatingTarget ? '估算中…' : '智能估算' }}
                </button>
              </div>
            </div>
          </div>

          <div class="dialog-section">
            <div class="dialog-section-head">
              <span class="dialog-section-title">生成配置</span>
              <span class="dialog-section-copy">创建后不可更改，建议在这里一次性选对</span>
            </div>
            <div class="config-grid">
              <label class="config-card">
                <span class="config-card-kicker">IMAGE</span>
                <span class="field-label">图片配置</span>
                <BaseSelect v-model="newEpisodeImageConfigId" :options="imageConfigOptions" placeholder="选择图片服务" searchable />
              </label>
              <label class="config-card">
                <span class="config-card-kicker">VIDEO</span>
                <span class="field-label">视频配置</span>
                <BaseSelect v-model="newEpisodeVideoConfigId" :options="videoConfigOptions" placeholder="选择视频服务" searchable />
              </label>
              <label class="config-card">
                <span class="config-card-kicker">AUDIO</span>
                <span class="field-label">音频配置</span>
                <BaseSelect v-model="newEpisodeAudioConfigId" :options="audioConfigOptions" placeholder="选择音频服务" searchable />
              </label>
            </div>
          </div>
        </div>
        <div class="dialog-foot">
          <div class="dialog-foot-copy">创建后，工作台中的图片、视频、音频生成入口都会锁定到当前集。</div>
          <button class="btn btn-primary" :disabled="creatingEpisode || !canCreateEpisode" @click="addEpisode">
            {{ creatingEpisode ? '创建中...' : '创建并锁定配置' }}
          </button>
        </div>
      </div>
    </div>
  </div>

    <!-- ★ msg-20261224-011: 剧集风格 / 角色风格 两个独立弹窗（各管各的信息） -->

    <!-- 剧集风格弹窗：只装视觉风格（画风下拉 + 当前画风预览 + 画风样例网格），不含角色美学 -->
    <div v-if="editStyle" class="dialog-mask" @click.self="editStyle = false">
      <div class="dialog card">
        <div class="dialog-header">
          <div class="dialog-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              <path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
            </svg>
          </div>
          <h2 class="dialog-title">剧集风格</h2>
          <p class="dialog-desc">视觉风格（画风）一个维度</p>
        </div>
        <form @submit.prevent="saveStyle" class="dialog-form">
          <label class="field">
            <span class="field-label">视觉风格</span>
            <BaseSelect v-model="editForm.style" :options="styleSelectOptions" placeholder="选择风格" searchable />
            <!-- ★ msg-20261225-013 (AC1/AC2/AC3): 只展示【当前选中画风】的样例图 ——
                 原来把全部预设铺成网格（21+ 张混在同一屏, 选中的那张找不到）⇒ 全量网格已移除。
                 ★ 切换下拉即换图（从已加载的 map 按 slug 取, 不新增请求）;
                 ★ 选中风格没有样例图 ⇒ 占位 + 可读提示, 绝不显示别的风格充数。 -->
            <div class="style-sample">
              <img
                v-if="selectedStyleSample.url"
                :src="selectedStyleSample.url"
                class="style-thumb clickable-img"
                :alt="selectedStyleSample.label + ' 画风样例图'"
                loading="lazy"
                decoding="async"
                @error="markThumbFailed(editForm.style)"
                @click="openLightbox(selectedStyleSample.fullUrl || selectedStyleSample.url, selectedStyleSample.label + ' 画风样例图')"
              />
              <div v-else class="style-sample-ph">{{ selectedStyleSample.hint }}</div>
              <div v-if="selectedStyleSample.label" class="style-sample-name">{{ selectedStyleSample.label }}</div>
            </div>
            <!-- ★ msg-20261225-017 (AC4): 选中的风格还没有样例图 ⇒ 给一个一键生成入口
                 （沿用 POST /images + image_type=style_thumbnail + style=<slug>; 同 slug 在跑 ⇒ 复用不重复扣费） -->
            <button
              v-if="editForm.style && !styleThumbUrl"
              type="button"
              class="btn"
              style="margin-top:6px; font-size:11px"
              :disabled="generatingStyleThumb"
              @click="onGenerateStyleThumb"
            >{{ generatingStyleThumb ? '生成中…' : '生成该风格样例图（会扣费）' }}</button>
            <p v-if="styleThumbNotice" class="dim" style="font-size:11px; margin:4px 0 0">{{ styleThumbNotice }}</p>
            <p v-if="styleThumbError" class="dim" style="font-size:11px; color:#e0a458; margin:4px 0 0">{{ styleThumbError }}</p>
          </label>
          <div class="dialog-actions">
            <button type="button" class="btn" @click="editStyle = false">取消</button>
            <button type="submit" class="btn btn-primary" :disabled="savingStyle">
              {{ savingStyle ? '保存中…' : '保存' }}
            </button>
          </div>
        </form>
      </div>
    </div>

    <!-- 角色风格弹窗：只装角色美学（档位 + 12 格实例图 + 中文微调 + 冲突警告 + 降权提示 + 最终拼接预览 + 重新翻译），
         ★ 不含画风样例网格；副标题保留『角色美学』字样 -->
    <div v-if="editAesthetic" class="dialog-mask" @click.self="editAesthetic = false">
      <div class="dialog card">
        <div class="dialog-header">
          <div class="dialog-icon">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
              <circle cx="12" cy="8" r="3.2"/><path d="M5 20c0-3.6 3.1-6 7-6s7 2.4 7 6"/>
            </svg>
          </div>
          <h2 class="dialog-title">角色风格</h2>
          <p class="dialog-desc">角色美学：档位 / 中文微调 / 实例图</p>
        </div>
        <form @submit.prevent="saveAesthetic" class="dialog-form">
          <label class="field">
            <span class="field-label">角色美学 · 脸型族</span>
            <BaseSelect v-model="editForm.character_aesthetic_v2" :options="aestheticOptions" placeholder="选择脸型族" searchable />
            <!-- ★ msg-20261225-015 (B1): 两个【并列】下拉, 各自独立、可各自为空、不做级联（用户拍板『单组就行』）-->
            <span class="field-label" style="margin-top:8px">修饰（可选）</span>
            <BaseSelect v-model="editForm.character_aesthetic_modifier" :options="modifierOptions" placeholder="不加修饰" />
            <p class="dim" style="font-size:11px; margin:4px 0 0">脸型族决定脸型与肤色族；修饰只加渲染强度（棱角硬朗）。两者独立，修饰可留空。</p>
            <!-- ★ msg-20261224-009 (AC7): 角色美学实例图位 —— ★ msg-20261225-019: 6 档（族 3 + 修饰 3）× 男女 = 12 张
                 (007 留的占位接上了; 图由用户点下面的按钮生成 ⇒ 扣费归用户)
                 ★ msg-20261224-011 (AC5): 4 列排布（每格更大、档位名可读、不再挤成 6+2 藏进 300px 容器）; ★ 019: 12 张 ⇒ 4 列 × 3 行 -->
            <div class="aesthetic-thumb-grid">
              <div v-for="cell in aestheticThumbCells" :key="cell.key" class="style-gallery-item">
                <img
                  v-if="cell.url"
                  :src="cell.url"
                  class="style-gallery-img clickable-img"
                  :alt="cell.label + ' 实例图'"
                  loading="lazy"
                  decoding="async"
                  @error="markAestheticThumbFailed(cell.tier, cell.subject)"
                  @click="openLightbox(cell.fullUrl || cell.url, cell.label + ' 实例图')"
                />
                <div v-else class="style-gallery-ph">{{ cell.placeholder }}</div>
                <div class="style-gallery-name">{{ cell.label }}</div>
                <div v-if="cell.badge" class="style-gallery-badge">{{ cell.badge }}</div>
              </div>
            </div>
            <button
              type="button"
              class="btn"
              style="margin-top:6px; font-size:11px"
              :disabled="aestheticThumbsBusy"
              @click="onGenerateAestheticThumbs"
            ">{{ aestheticThumbsBusy ? '生成中…' : '生成 12 张实例图（6 档 × 男女 · 会扣费）' }}</button>
            <!-- ★ msg-20261224-012 (AC3): 未完成 / 失败 ⇒ 显式重试入口（重试必须用户手点） -->
            <p v-if="aestheticThumbsPhase === 'timeout' || aestheticThumbsPhase === 'failed'" class="dim" style="font-size:11px; color:#e0a458; margin:6px 0 0">
              {{ aestheticThumbsPhase === 'timeout' ? '已等满 5 分钟仍有没出的' : '这次没排上' }}（已就绪 {{ aestheticThumbsReady }}/{{ expectedThumbCount }}）—— 可点下面重试（会再扣费）
            </p>
            <button
              v-if="aestheticThumbsPhase === 'timeout' || aestheticThumbsPhase === 'failed'"
              type="button"
              class="btn"
              style="margin-top:6px; font-size:11px"
              @click="onGenerateAestheticThumbs"
            >重试生成 12 张实例图（会扣费）</button>
          </label>
          <label class="field">
            <span class="field-label">自由微调（中文，可选）</span>
            <textarea v-model="editForm.character_aesthetic_note" rows="2" placeholder="例：眼神更冷一点，下颌线更硬" @input="onNoteInput"></textarea>
            <!-- ★ 冲突词: 只警告 + 提示, 【绝不自动剥词】 (后端不改用户原文) -->
            <p v-if="conflictHits.length" class="dim" style="font-size:11px; color:#e0a458; margin:4px 0 0">
              ⚠ 命中画风冲突词：{{ conflictHits.join('、') }}（只提示，不会删除你的写法）
            </p>
            <!-- ★ 维度命中 ⇒ 轻量降权: 只删档位 token 里那一维那一句, 其余保留 -->
            <p v-if="hitDimensionLabels.length" class="dim" style="font-size:11px; margin:4px 0 0">
              命中维度：{{ hitDimensionLabels.join('、') }} ⇒ 档位 token 里对应的那一句会被降权（其余保留）
            </p>
            <div style="display:flex; gap:6px; flex-wrap:wrap; margin-top:6px">
              <button
                v-for="d in (preview?.hitDimensions || [])"
                :key="d"
                type="button"
                class="btn"
                style="font-size:11px; padding:2px 8px"
                @click="toggleReplaceDim(d)"
              >{{ isReplaced(d) ? '撤销替代' : '用我的写法替代' }}「{{ aestheticDimensionLabel(d) }}」</button>
              <button type="button" class="btn" style="font-size:11px; padding:2px 8px" :disabled="retranslating" @click="retranslateAestheticNote">
                {{ retranslating ? '翻译中…' : '重新翻译' }}
              </button>
            </div>
            <p v-if="noteStatusText" class="dim" style="font-size:11px; margin:4px 0 0">{{ noteStatusText }}</p>
            <!-- ★ 最终拼接结果预览 (后端算好 ⇒ 前端不重算规则) -->
            <p class="dim" style="font-size:11px; margin:4px 0 0">最终拼接：{{ preview?.finalComposition || '（无）' }}</p>
          </label>
          <div class="dialog-actions">
            <button type="button" class="btn" @click="editAesthetic = false">取消</button>
            <button type="submit" class="btn btn-primary" :disabled="savingStyle">
              {{ savingStyle ? '保存中…' : '保存' }}
            </button>
          </div>
        </form>
      </div>
    </div>
    <!-- ★ msg-20261225-013 追加 (AC9): 图片点击放大 —— 画风样例图 / 角色美学实例图都可点开大图
         ★ Esc 关闭 + 点遮罩关闭; 放大的是【原图 URL】(不额外请求); 不改现有布局、不引入新依赖。
         ★ Teleport 到 body: 弹窗自身有层级, 留在原地会被 BaseSelect 的 backdrop 盖住 ⇒ 点不到遮罩。 -->
    <Teleport to="body">
      <div v-if="lightboxUrl" class="lightbox-mask" @click.self="closeLightbox">
        <img class="lightbox-img" :src="lightboxUrl" :alt="lightboxAlt" @click.stop />
        <button type="button" class="btn lightbox-close" @click="closeLightbox">关闭</button>
      </div>
    </Teleport>
</template>

<script setup>
import { toast } from 'vue-sonner'
import { useStylePresets } from '~/composables/useStylePresets'
// ★ msg-20261224-007 (AC3/AC10): 档位表 + 维度映射 + 冲突词 + 最终拼接预览 全部取自后端接口
import { useCharacterAesthetics } from '~/composables/useCharacterAesthetics'
import { characterAestheticsAPI } from '~/composables/useApi'
import { useStyleThumbs } from '~/composables/useStyleThumbs'

const route = useRoute()
const drama = ref(null)

// 风格 label 来自后端, 单一来源
const { styleLabel, stylePresets, load: loadStylePresets } = useStylePresets()
// ★ msg-20261207-024 组 E: 画风样例图 —— 生图记录里 image_type='style_thumbnail' + style=<slug>
//   (零 schema 变更: 这两列本来就存在, 全库原本为空)。样例图缺失时不报错, 只是不显示。
// ★ msg-20261207-026: 改用共享 composable —— 旧写法直接遍历裸 $fetch 的响应对象,
//   而 GET /images 返回 { code, data: [...] } ⇒ 取不到任何图 (前端样例图一直显示不出来)。
const { loadStyleThumbs, thumbFor, thumbFullFor, markThumbFailed, generateStyleThumb, generatingStyleThumb, styleThumbError, styleThumbNotice } = useStyleThumbs()
onMounted(() => {
  loadStylePresets(); loadStyleThumbs(); loadAestheticThumbs()
  // ★ msg-20261225-013 追加 (AC9): 放大层的 Esc 关闭
  window.addEventListener('keydown', onLightboxKey)
})
// ★ msg-20261224-012: 离开页面时停掉实例图轮询（别在后台一直轮询）
onBeforeUnmount(() => {
  stopAestheticThumbPolling()
  window.removeEventListener('keydown', onLightboxKey)
})

const dramaId = Number(route.params.id)
const addDialog = ref(false)
const creatingEpisode = ref(false)
// 2026-09-23 PM msg-20260923-002 fix #2: 编辑剧集风格 (visual + character_aesthetic) 状态
const editStyle = ref(false)
// ★ msg-20261224-011: 角色风格是【另一个弹窗】(与剧集风格各管各的信息)
const editAesthetic = ref(false)
const savingStyle = ref(false)
const editForm = ref({
  style: '',
  // ★ msg-20261224-007: v2 档位 + 中文原文 + 用户显式替代的维度
  character_aesthetic_v2: 'neutral',
  // ★ B1: 修饰档 slug（'' = 无修饰）
  character_aesthetic_modifier: '',
  character_aesthetic_note: '',
  character_aesthetic_replaced_dims: [],
})
// ★ 组 E: 当前选中的画风的样例图 (没有就空 ⇒ 前端不显示图片)
const styleThumbUrl = computed(() => thumbFor(editForm.value.style))
// ★ msg-20260726-001: 原图 URL（放大用）
const styleThumbFullUrl = computed(() => thumbFullFor(editForm.value.style))

/**
 * ★ msg-20261225-013 (AC1/AC2/AC3): 当前选中画风的样例图 —— 只一张。
 *   · 按 slug 从【已加载的样例图 map】取 ⇒ 切换下拉立即换图, 不新增请求;
 *   · 没选中 ⇒ 占位提示; 选中的风格没有样例图 ⇒ 占位 +『该风格暂无样例图』,
 *     ★ 绝不显示别的风格的图来充数。
 */
const selectedStyleSample = computed(() => {
  const slug = editForm.value.style || ''
  if (!slug) return { url: '', label: '', hint: '请先选择一个画风风格' }
  const preset = stylePresets.value.find(p => p.slug === slug)
  const label = preset?.label || slug
  const url = styleThumbUrl.value
  if (!url) return { url: '', fullUrl: '', label, hint: '该风格暂无样例图' }
  return { url, fullUrl: styleThumbFullUrl.value, label, hint: '' }
})
// 2026-09-23: styleSelectOptions 复用 useStylePresets 的 stylePresets
// ★ msg-20261225-017 (AC3): 画风下拉按【三类】分段（组标题 + 组内项）
//   · 组名 ∈ {二维动画, 三维与仿真, 艺术与特殊}; 组内保持预设表原顺序
//   · ★ 仍可搜索（BaseSelect 的搜索是跨组命中的）
const STYLE_GROUP_ORDER = ['二维动画', '三维与仿真', '艺术与特殊']
const styleSelectOptions = computed(() => {
  const groups = new Map()
  for (const g of STYLE_GROUP_ORDER) groups.set(g, [])
  for (const p of stylePresets.value) {
    const g = p.group || '艺术与特殊'
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g).push({ label: p.hint ? `${p.label} — ${p.hint}` : p.label, value: p.slug })
  }
  return [...groups.entries()]
    .filter(([, options]) => options.length)
    .map(([label, options]) => ({ label, options }))
})
// 2026-09-23: 角色美学独立选项 (与 drama.style 解耦)
// ★ msg-20261224-007: 选项 / 预览 来自后端接口 (前端不硬编码档位表)
const {
  aestheticOptions, modifierOptions, modifiers,
  load: loadAesthetics, preview, conflictHits, hitDimensionLabels,
  noteStatusText, aestheticDimensionLabel, dramaState, characterAestheticLabel,
  // ★ msg-20261224-009: 实例图 (★ msg-20261225-019: 6 档 × 男女 = 12 张)
  tiers, thumbnailSubjects, aestheticThumbUrl, markAestheticThumbFailed,
  // ★ msg-20260726-001: 原图 URL (点开放大用)
  aestheticThumbFullUrl,
  generatingAestheticThumbs, loadAestheticThumbs, generateAestheticThumbnails,
  // ★ msg-20261224-012: 生成后自动轮询出图（只 GET, 不碰生成接口 ⇒ 不重复扣费）
  aestheticThumbsPhase, aestheticThumbsBusy, aestheticThumbsReady,
  setAestheticThumbsPhase, startAestheticThumbPolling, stopAestheticThumbPolling,
  expectedAestheticThumbCount,
} = useCharacterAesthetics()
const retranslating = ref(false)

/** ★ msg-20261224-009: 实例图格子 (档位 × 主体) */
const aestheticThumbCells = computed(() => {
  const out = []
  // ★ msg-20261224-012: 生成中 / 未完成 / 待生成 三态明确区分（『待生成』会被读成没生成）
  const phase = aestheticThumbsPhase.value
  const busy = phase === 'generating' || phase === 'polling'
  const failed = phase === 'timeout' || phase === 'failed'
  const ready = aestheticThumbsReady.value
  const total = expectedAestheticThumbCount()
  for (const t of tiers.value) {
    for (const s of thumbnailSubjects.value) {
      const url = aestheticThumbUrl(t.slug, s.key)
      // ★ msg-20260726-001: 网格用缩略图, 放大用原图
      const fullUrl = aestheticThumbFullUrl(t.slug, s.key)
      // ★ B1 (AC7): ★ 019: 12 张里 6 张是【族】的效果, 6 张是【修饰】效果示意 ⇒ 标出来
      const isModifier = modifiers.value.some(m => m.slug === t.slug)
      out.push({
        key: `${t.slug}:${s.key}`,
        tier: t.slug,
        subject: s.key,
        label: `${t.label} · ${s.label}`,
        badge: isModifier ? '修饰示意' : '',
        url,
        fullUrl,
        placeholder: url ? '' : (busy ? `生成中…（${ready}/${total}）` : (failed ? '未完成' : '待生成')),
      })
    }
  }
  return out
})
const expectedThumbCount = computed(() => expectedAestheticThumbCount())

/**
 * ★ msg-20261225-013 追加 (AC9): 图片点击放大。
 *   ★ 放大的是原图 URL（不额外请求）; Esc 关闭 + 点遮罩关闭; 不改任何现有布局。
 */
const lightboxUrl = ref('')
const lightboxAlt = ref('')
function openLightbox(url, alt) {
  if (!url) return
  lightboxUrl.value = url
  lightboxAlt.value = alt || ''
}
function closeLightbox() {
  lightboxUrl.value = ''
  lightboxAlt.value = ''
}
function onLightboxKey(e) {
  if (e.key === 'Escape') closeLightbox()
}

/** ★ msg-20261224-009 (AC6): ★ msg-20261225-019: 用户点一次 ⇒ 12 张实例图排队 (扣费归用户) */
async function onGenerateAestheticThumbs() {
  // ★ msg-20261224-012: 生成中 / 轮询中一律【不许再调生成接口】⇒ 防重复扣费（重试必须用户手点）
  if (aestheticThumbsBusy.value) return
  setAestheticThumbsPhase('generating')
  try {
    const data = await generateAestheticThumbnails()
    const failed = data?.failed?.length || 0
    if (failed) toast.error(`有 ${failed} 张没排上（详见 flow-log）`)
    else toast.success('已排 12 张实例图的生成任务（扣费归你）')
    // ★ msg-20261224-012 (AC1): 排队成功后自动轮询出图（每 3s 一次, 上限 5 分钟）
    //   ★ 轮询只 GET /images?image_type=aesthetic_thumbnail ⇒ 不会重复调生成接口 ⇒ 不会重复扣费
    startAestheticThumbPolling()
  } catch (e) {
    setAestheticThumbsPhase('failed')
    toast.error(e?.message || '生成失败')
  }
}
// ★ 用户显式点了「用我的写法替代该维度」的维度 (可撤销; 存进 drama.metadata ⇒ 留痕)
function isReplaced(dim) {
  return (editForm.value.character_aesthetic_replaced_dims || []).includes(dim)
}
function toggleReplaceDim(dim) {
  const list = [...(editForm.value.character_aesthetic_replaced_dims || [])]
  const i = list.indexOf(dim)
  if (i >= 0) list.splice(i, 1)
  else list.push(dim)
  editForm.value.character_aesthetic_replaced_dims = list
  void refreshAestheticPreview()
}
let aestheticPreviewTimer = null
function onNoteInput() {
  if (aestheticPreviewTimer) clearTimeout(aestheticPreviewTimer)
  aestheticPreviewTimer = setTimeout(() => { void refreshAestheticPreview() }, 400)
}
async function refreshAestheticPreview() {
  try {
    await loadAesthetics({
      dramaId,
      tier: editForm.value.character_aesthetic_v2,
      note: editForm.value.character_aesthetic_note,
      replaced: (editForm.value.character_aesthetic_replaced_dims || []).join(','),
    })
  } catch { /* 预览失败不挡保存 */ }
}
async function retranslateAestheticNote() {
  if (retranslating.value) return
  retranslating.value = true
  try {
    const res = await characterAestheticsAPI.translateNote(dramaId, editForm.value.character_aesthetic_note)
    const data = res?.data ?? res
    if (data?.status === 'ok') toast.success('译文已更新')
    else toast.error(data?.error || '翻译失败 —— 微调暂未生效 (档位 token 不受影响)')
    await refreshAestheticPreview()
  } catch (e) {
    toast.error(e?.message || '翻译失败')
  } finally {
    retranslating.value = false
  }
}
const newEpisodeTitle = ref('')
const imageConfigs = ref([])
const videoConfigs = ref([])
const audioConfigs = ref([])
const newEpisodeImageConfigId = ref(null)
const newEpisodeVideoConfigId = ref(null)
const newEpisodeAudioConfigId = ref(null)
// Step 4.E: 目标时长 (UI 滑块 + 智能估算按钮)
const newEpisodeTargetDuration = ref(100)  // 默认 100s (后端 DEFAULT_EPISODE_TARGET_SECONDS)
const estimatingTarget = ref(false)

function hasScript(ep) { return !!(ep.script_content || ep.scriptContent) }

/**
 * ★ Sprint 26 Task B (PM msg-20261027-121): 删除剧集 (软删)
 *
 * 流程: 先 GET /episodes/:id/stats 拿规模 → 二次确认框显示 N 分镜 / M 图 / K 视频
 *   → 用户确认 → DELETE /episodes/:id (后端只打 deleted_at 标记, 数据保留在库中)
 *   → 刷新剧集列表 (后端已过滤 deleted_at → 这集从列表消失)。
 * ⚠️ 统计走【预查】而不是 DELETE 的响应 —— 确认框在删除【之前】弹, DELETE 返回时已经晚了。
 */
async function deleteEpisode(ep) {
  if (!ep?.id) return
  let stats = null
  try {
    stats = await episodeAPI.stats(ep.id)
  } catch (e) {
    toast.error(e?.message || '获取剧集信息失败')
    return
  }
  const num = String(ep.episode_number || ep.episodeNumber).padStart(2, '0')
  const title = ep.title || `第${num}集`
  const msg = [
    `确定删除「E${num} ${title}」？`,
    '',
    `将删除 ${stats?.storyboard_count ?? 0} 个分镜 / ${stats?.image_count ?? 0} 张图片 / ${stats?.video_count ?? 0} 个视频。`,
    '',
    '该集将从列表中移除（数据仍保留在数据库中，但界面上无法再访问）。',
  ].join('\n')
  if (!confirm(msg)) return
  try {
    await episodeAPI.del(ep.id)
    toast.success(`已删除 E${num} ${title}`)
    await load()
  } catch (e) {
    toast.error(e?.message || '删除失败')
  }
}

function configLabel(config) {
  if (!config) return ''
  let modelName = ''
  try { const m = JSON.parse(config.model || '[]'); modelName = Array.isArray(m) ? (m[0] || '') : (m || '') } catch { modelName = config.model || '' }
  return modelName ? `${config.name} · ${modelName} (${config.provider})` : `${config.name} (${config.provider})`
}

const imageConfigOptions = computed(() => imageConfigs.value.map(c => ({ label: configLabel(c), value: c.id })))
const videoConfigOptions = computed(() => videoConfigs.value.map(c => ({ label: configLabel(c), value: c.id })))
const audioConfigOptions = computed(() => audioConfigs.value.map(c => ({ label: configLabel(c), value: c.id })))
const canCreateEpisode = computed(() => !!(newEpisodeImageConfigId.value && newEpisodeVideoConfigId.value && newEpisodeAudioConfigId.value))

async function load() {
  try {
    drama.value = await dramaAPI.get(dramaId)
  } catch (e) {
    toast.error(e.message)
  }
}

async function loadConfigs() {
  try {
    const [imgs, vids, auds] = await Promise.all([
      aiConfigAPI.list('image'),
      aiConfigAPI.list('video'),
      aiConfigAPI.list('audio'),
    ])
    imageConfigs.value = imgs || []
    videoConfigs.value = vids || []
    audioConfigs.value = auds || []
    if (!newEpisodeImageConfigId.value && (imageConfigs.value?.length ?? 0)) newEpisodeImageConfigId.value = imageConfigs.value[0].id
    if (!newEpisodeVideoConfigId.value && (videoConfigs.value?.length ?? 0)) newEpisodeVideoConfigId.value = videoConfigs.value[0].id
    if (!newEpisodeAudioConfigId.value && (audioConfigs.value?.length ?? 0)) newEpisodeAudioConfigId.value = audioConfigs.value[0].id
  } catch (e) {
    toast.error(e.message)
  }
}

// 2026-09-23 PM msg-20260923-002 fix #2: 打开编辑风格弹窗
/** ★ msg-20261224-011: 两个弹窗共用一份表单状态 */
function fillEditForm() {
  editForm.value = {
    style: drama.value?.style || '',
    // 生效档位: v2 有值 ⇒ v2; 否则后端算出的生效档位 (旧列 → neutral)
    character_aesthetic_v2: drama.value?.character_aesthetic_v2 || drama.value?.characterAestheticV2 || dramaState.value?.slug || 'neutral',
    // ★ B1: 修饰档（空 = 无修饰）
    character_aesthetic_modifier: drama.value?.character_aesthetic_modifier || drama.value?.characterAestheticModifier || '',
    character_aesthetic_note: drama.value?.character_aesthetic_note || drama.value?.characterAestheticNote || dramaState.value?.noteRaw || '',
    character_aesthetic_replaced_dims: [...(dramaState.value?.replacedDims || [])],
  }
}

async function openEditStyle() {
  editStyle.value = true
  // ★ msg-20261224-007: 先取后端的选项 + 该剧当前状态 (档位 / note / 已生效译文 / 已替代维度)
  try { await loadAesthetics({ dramaId }) } catch { /* 取不到就用空列表 */ }
  fillEditForm()
}

/** ★ msg-20261225-017 (AC4): 给当前选中的风格生成一张样例图（用户主动点 ⇒ 扣费归用户） */
async function onGenerateStyleThumb() {
  const slug = editForm.value.style
  if (!slug) return
  const ok = await generateStyleThumb(slug)
  if (ok) toast.success('样例图已生成')
}

/** ★ msg-20261224-011: 角色风格弹窗 —— 只管角色美学那半 */
async function openEditAesthetic() {
  editAesthetic.value = true
  try { await loadAesthetics({ dramaId }) } catch { /* 取不到就用空列表 */ }
  fillEditForm()
  await refreshAestheticPreview()
  await loadAestheticThumbs()
}

async function saveStyle() {
  if (savingStyle.value) return
  savingStyle.value = true
  try {
    // ★ msg-20261224-011: 剧集风格弹窗【只存画风】; 角色美学那半由角色风格弹窗存
    await dramaAPI.update(dramaId, {
      style: editForm.value.style || null,
    })
    // 更新本地 drama (snake_case from server)
    drama.value.style = editForm.value.style || ''
    toast.success('剧集风格已保存')
    editStyle.value = false
    await load()  // 重新拉取 drama 数据以保证 character_aesthetic 等字段刷新
  } catch (e) {
    toast.error(e?.message || '保存失败')
  } finally {
    savingStyle.value = false
  }
}

/** ★ msg-20261224-011: 角色风格弹窗的保存 —— 只存角色美学那半（007-009 的字段与请求体一字未改） */
async function saveAesthetic() {
  if (savingStyle.value) return
  savingStyle.value = true
  try {
    await dramaAPI.update(dramaId, {
      // ★ msg-20261224-007: 档位写 v2 列 (旧列保留 ⇒ 用户改主意还能回退)
      character_aesthetic_v2: editForm.value.character_aesthetic_v2 || null,
      // ★ B1: 修饰档（空 = 无修饰 ⇒ 落 NULL）
      character_aesthetic_modifier: editForm.value.character_aesthetic_modifier || null,
      character_aesthetic_note: editForm.value.character_aesthetic_note || null,
      character_aesthetic_replaced_dims: editForm.value.character_aesthetic_replaced_dims || [],
    })
    drama.value.character_aesthetic_v2 = editForm.value.character_aesthetic_v2 || null
    drama.value.character_aesthetic_note = editForm.value.character_aesthetic_note || null
    toast.success('角色风格已保存（微调译文后台翻好后才生效）')
    editAesthetic.value = false
    await load()
  } catch (e) {
    toast.error(e?.message || '保存失败')
  } finally {
    savingStyle.value = false
  }
}

function openAddEpisode() {
  newEpisodeTitle.value = ''
  newEpisodeTargetDuration.value = 100  // 重置为默认 baseline
  addDialog.value = true
}

// Step 4.E: 智能估算按钮 → 调后端 heuristic 接口
async function estimateTarget() {
  try {
    estimatingTarget.value = true
    const res = await episodeAPI.estimateTargetDuration(dramaId)
    if (res && typeof res.target_duration === 'number') {
      newEpisodeTargetDuration.value = res.target_duration
      toast.success(`估算 ${res.target_duration}s (${res.source === 'drama-average' ? `基于已有 ${res.sample_count} 集均值` : '基线 100s'})`)
    }
  } catch (e) {
    toast.error(e?.message || '估算失败')
  } finally {
    estimatingTarget.value = false
  }
}

async function addEpisode() {
  try {
    creatingEpisode.value = true
    // Step 4.E: 滑块值落到 [60, 240] 区间, 合法才传 target_duration (null 让后端 estimator 兜底)
    const td = Math.round(Number(newEpisodeTargetDuration.value) || 0)
    await episodeAPI.create({
      drama_id: dramaId,
      title: newEpisodeTitle.value || undefined,
      image_config_id: newEpisodeImageConfigId.value,
      video_config_id: newEpisodeVideoConfigId.value,
      audio_config_id: newEpisodeAudioConfigId.value,
      target_duration: (td >= 60 && td <= 240) ? td : undefined,
    })
    toast.success('已添加新集')
    addDialog.value = false
    load()
  } catch (e) {
    toast.error(e.message)
  } finally {
    creatingEpisode.value = false
  }
}

onMounted(() => { load(); loadConfigs() })
</script>

<style scoped>
.page {
  padding: 28px 48px 40px;
  overflow-y: auto;
  height: 100%;
  animation: fadeUp 0.35s var(--ease-out) both;
}

.page-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  margin-bottom: 24px;
  gap: 20px;
}
.head-left { display: flex; align-items: flex-start; gap: 12px; }
/* ★ msg-20261225-013 追加 (AC10): 右上角操作区 —— 两个风格入口相邻(10px), 与『添加集』8px */
.head-actions { display: flex; align-items: center; gap: 8px; }
.style-actions { display: flex; align-items: center; gap: 10px; }
.head-info { display: flex; flex-direction: column; gap: 8px; }

.back-btn {
  display: flex; align-items: center; gap: 6px;
  padding: 7px 12px; font-size: 13px; font-weight: 500;
  border: 1px solid var(--border); border-radius: var(--radius);
  background: var(--bg-0); color: var(--text-2);
  cursor: pointer; transition: all 0.18s var(--ease-out);
  box-shadow: var(--shadow-xs);
}
.back-btn:hover { background: var(--bg-hover); border-color: var(--border-strong); color: var(--text-0); }

.page-title {
  font-family: var(--font-display);
  font-size: 26px; font-weight: 700;
  letter-spacing: -0.02em;
  line-height: 1.2;
}

.page-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.style-chip {
  font-size: 11px; font-weight: 500;
  padding: 2px 8px;
  background: var(--accent-bg); color: var(--accent-text);
  border-radius: 99px; border: 1px solid rgba(184,120,20,0.12);
}
.meta-divider { width: 3px; height: 3px; border-radius: 50%; background: var(--text-3); }
.meta-item {
  display: flex; align-items: center; gap: 5px;
  font-size: 12px; color: var(--text-2);
}

/* Step 4.E: 目标时长 UI */
.target-duration-row {
  display: grid;
  grid-template-columns: minmax(120px, 0.8fr) 1fr auto;
  gap: 16px;
  align-items: stretch;
}
.target-duration-input { display: flex; flex-direction: column; }
.target-duration-slider { display: flex; flex-direction: column; }
.range {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 6px;
  background: linear-gradient(to right, var(--accent) 0%, var(--accent) var(--range-fill, 25%), var(--bg-hover) var(--range-fill, 25%), var(--bg-hover) 100%);
  border-radius: 99px;
  outline: none;
  cursor: pointer;
}
.range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--bg-0);
  border: 2px solid var(--accent);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
  transition: transform 0.15s var(--ease-out);
}
.range::-webkit-slider-thumb:hover { transform: scale(1.15); }
.range::-moz-range-thumb {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--bg-0);
  border: 2px solid var(--accent);
  box-shadow: var(--shadow-xs);
  cursor: pointer;
}
.range-marks {
  display: flex;
  justify-content: space-between;
  margin-top: 6px;
  font-size: 11px;
  color: var(--text-3);
}
.target-duration-action { display: flex; align-items: flex-end; }
.btn-estimate {
  display: inline-flex; align-items: center; gap: 6px;
  white-space: nowrap;
}

/* Section label */
.section-label {
  display: flex; align-items: center; gap: 7px;
  font-size: 11px; font-weight: 700;
  color: var(--text-3); letter-spacing: 0.08em;
  text-transform: uppercase;
  margin-bottom: 12px;
}

/* Episode Grid */
.ep-grid { display: flex; flex-direction: column; gap: 10px; max-width: 760px; }

.ep-card {
  display: flex; align-items: center; gap: 16px;
  padding: 14px 16px;
  cursor: pointer;
  animation: fadeUp 0.35s var(--ease-out) both;
  transition: transform 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out), border-color 0.18s;
}
.ep-card:hover {
  border-color: var(--accent);
  box-shadow: var(--shadow);
  transform: translateX(4px);
}

/* ★ Sprint 26 Task B: 剧集删除按钮 —— 默认完全透明且不可点 (避免误触), hover 卡片时才出现 */
.ep-delete {
  flex-shrink: 0;
  width: 26px; height: 26px;
  display: flex; align-items: center; justify-content: center;
  padding: 0;
  border-radius: var(--radius);
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-3);
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s, color 0.15s, border-color 0.15s, background 0.15s;
}
.ep-card:hover .ep-delete { opacity: 1; pointer-events: auto; }
.ep-delete:hover { color: #e5534b; border-color: var(--border); background: var(--bg-2); }
.ep-delete:focus-visible { opacity: 1; pointer-events: auto; outline: 1px solid var(--accent); }

.ep-number {
  width: 44px; height: 44px; flex-shrink: 0;
  border-radius: var(--radius);
  background: var(--bg-2);
  border: 1px solid var(--border);
  display: flex; align-items: center; justify-content: center;
  font-family: var(--font-mono);
  font-size: 12px; font-weight: 700;
  color: var(--text-2);
  transition: all 0.18s;
}
.ep-card:hover .ep-number {
  background: var(--accent-bg);
  border-color: rgba(184,120,20,0.2);
  color: var(--accent);
}

.ep-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 5px; }
.ep-title { font-size: 14px; font-weight: 600; color: var(--text-0); }
.ep-status { display: flex; align-items: center; gap: 6px; }
.status-dot {
  width: 6px; height: 6px; border-radius: 50%;
}
.dot-ready { background: var(--success); }
.dot-pending { background: var(--text-3); }
.status-text { font-size: 11px; color: var(--text-3); }
.ep-duration { font-size: 11px; color: var(--text-3); font-family: var(--font-mono); margin-left: 4px; }

.ep-arrow { color: var(--text-3); flex-shrink: 0; transition: transform 0.18s; }
.ep-card:hover .ep-arrow { transform: translateX(3px); color: var(--accent); }

/* Empty */
.ep-empty {
  display: flex; flex-direction: column; align-items: center; gap: 10px;
  padding: 48px; text-align: center; color: var(--text-3); font-size: 13px;
  border-style: dashed;
}
.ep-empty-icon {
  width: 48px; height: 48px; border-radius: 50%;
  background: var(--bg-2); display: flex; align-items: center; justify-content: center;
}

.dialog-mask {
  position: fixed;
  inset: 0;
  background: rgba(15, 23, 38, 0.18);
  backdrop-filter: blur(8px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
.dialog {
  width: min(760px, 100%);
  max-height: min(860px, calc(100vh - 48px));
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 26px 26px 22px;
  border-radius: 28px;
  background:
    radial-gradient(circle at top left, rgba(122,167,255,0.14), transparent 34%),
    radial-gradient(circle at top right, rgba(76,125,255,0.08), transparent 26%),
    linear-gradient(180deg, rgba(255,255,255,0.98), rgba(242,247,255,0.92));
  /* ★ msg-20261224-011 (AC4): 原来这里会【把超出部分直接裁掉】485px 且整条祖先链无任何可滚层
     ⇒ 角色美学整块既看不见也够不着。现在卡片自己可滚（兜底），表单体也自带可滚层（头/尾固定）。 */
  overflow-y: auto;
  overscroll-behavior: contain;
  border: 1px solid rgba(27, 41, 64, 0.08);
  box-shadow: 0 22px 52px rgba(32, 48, 77, 0.14), 0 8px 18px rgba(32, 48, 77, 0.08);
}

/* ★ msg-20261224-011 (AC4): 表单体 = 可滚层（内容超高时滚到底, 头尾按钮仍可见） */
.dialog-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}

/* ★ msg-20261224-011 (AC5): 角色美学实例图 4 列（★ 019: 12 张 ⇒ 4 列 × 3 行; 每格更大、档位名可读） */
.aesthetic-thumb-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 10px;
  margin-top: 8px;
}
.aesthetic-thumb-grid .style-gallery-name { font-size: 12px; opacity: 0.92; }
/* ★ B1: 实例图上的『修饰示意』徽标（8 张里 2 张是修饰效果示意） */
.style-gallery-badge { font-size: 10px; color: var(--text-3); opacity: 0.9; }
.dialog-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.dialog-head-copy { display: flex; flex-direction: column; gap: 8px; max-width: 520px; }
.dialog-kicker {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--text-3);
}
.dialog-title-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dialog-title { font-size: 28px; font-weight: 800; color: var(--text-0); letter-spacing: -0.03em; }
.dialog-badge {
  display: inline-flex;
  align-items: center;
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  background: rgba(76,125,255,0.1);
  color: var(--accent-text);
  font-size: 12px;
  font-weight: 700;
}
.dialog-sub { font-size: 14px; line-height: 1.7; color: var(--text-2); }
.dialog-summary {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.summary-chip {
  display: inline-flex;
  align-items: center;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  background: rgba(255,255,255,0.78);
  border: 1px solid rgba(27, 41, 64, 0.08);
  font-size: 12px;
  color: var(--text-2);
}
.dialog-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-y: auto;
  padding-right: 4px;
}
.dialog-section {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 16px 18px;
  border-radius: 22px;
  background: rgba(255,255,255,0.72);
  border: 1px solid rgba(27, 41, 64, 0.08);
}
.dialog-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.dialog-section-title { font-size: 14px; font-weight: 700; color: var(--text-0); }
.dialog-section-copy { font-size: 12px; color: var(--text-3); }
.config-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}
.config-card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  border-radius: 18px;
  background: linear-gradient(180deg, rgba(244,248,255,0.96), rgba(255,255,255,0.78));
  border: 1px solid rgba(27, 41, 64, 0.08);
}
.config-card-kicker {
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--text-3);
}
.dialog-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding-top: 2px;
}
.dialog-foot-copy {
  flex: 1;
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-3);
}
.field { display: flex; flex-direction: column; gap: 6px; }
.field-label { font-size: 12px; font-weight: 600; color: var(--text-1); }
.field-hint { font-size: 12px; color: var(--text-3); }

@media (max-width: 860px) {
  .dialog {
    width: 100%;
    max-height: calc(100vh - 24px);
    padding: 18px;
    border-radius: 22px;
  }

  .dialog-title {
    font-size: 24px;
  }

  .config-grid {
    grid-template-columns: 1fr;
  }

  .dialog-foot {
    flex-direction: column;
    align-items: stretch;
  }
}

/* ★ msg-20261207-024 组 E: 画风样例图 */
.style-thumb {
  display: block;
  width: 100%;
  max-width: 320px;
  margin-top: 8px;
  border: 1px solid var(--border, #2a2f3a);
  border-radius: 8px;
}

/* ★ msg-20261225-013: 当前选中画风的样例图区（一张大图 + label; 不再铺全量网格） */
.style-sample { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.style-sample .style-thumb { max-width: 100%; max-height: 360px; object-fit: contain; background: rgba(148, 163, 184, 0.06); }
.style-sample-ph {
  display: flex; align-items: center; justify-content: center;
  min-height: 140px; font-size: 12px; color: rgba(148, 163, 184, 0.85);
  background: rgba(148, 163, 184, 0.08); border-radius: 8px;
}
.style-sample-name { font-size: 12px; font-weight: 600; color: var(--text-1); }

/* ★ msg-20261225-013 追加 (AC9): 图片点击放大 */
.clickable-img { cursor: zoom-in; }
.lightbox-mask {
  position: fixed;
  inset: 0;
  /* ★ 高于 BaseSelect 的 backdrop(9998) ⇒ 放大层始终在最上面, 点得到遮罩 */
  z-index: 10050;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(8, 12, 20, 0.82);
}
.lightbox-img { max-width: 92vw; max-height: 86vh; object-fit: contain; border-radius: 10px; }
.lightbox-close { position: absolute; top: 18px; right: 22px; }

/* ★ msg-20261207-026 C2: 全部画风样例图对照网格 */
.style-gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(104px, 1fr));
  gap: 8px;
  margin-top: 10px;
  max-height: 300px;
  overflow: auto;
  padding-right: 2px;
}
.style-gallery-item { display: flex; flex-direction: column; gap: 3px; }
.style-gallery-item.is-current { outline: 2px solid rgba(59, 130, 246, 0.75); outline-offset: 1px; border-radius: 6px; }
.style-gallery-img {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  border-radius: 4px;
  border: 1px solid rgba(148, 163, 184, 0.22);
}
.style-gallery-ph {
  display: flex; align-items: center; justify-content: center;
  aspect-ratio: 16 / 9;
  font-size: 10px;
  color: rgba(148, 163, 184, 0.75);
  background: rgba(148, 163, 184, 0.08);
  border-radius: 4px;
}
.style-gallery-name { font-size: 10px; line-height: 1.3; opacity: 0.85; }
</style>
