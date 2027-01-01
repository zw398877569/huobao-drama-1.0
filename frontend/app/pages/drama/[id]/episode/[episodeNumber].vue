<template>
  <div class="studio" v-if="drama">
    <header class="studio-topbar">
      <div class="studio-topbar-main">
        <button class="back-btn topbar-back" @click="navigateTo(`/drama/${dramaId}`)">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
            <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
          </svg>
          返回项目
        </button>
        <div class="studio-identity">
          <h1 class="studio-title">{{ drama.title }}</h1>
          <span class="studio-episode-chip">第 {{ episodeNumber }} 集</span>
          <div class="studio-meta-row">
            <span class="studio-meta-pill">{{ currentSubStageLabel }}</span>
            <span class="studio-meta-pill is-progress">{{ pipelineProgress }}/11</span>
            <span class="studio-meta-inline">{{ chars?.length ?? 0 }} 角色 · {{ sbs?.length ?? 0 }} 镜头</span>
            <!-- ★ msg-20261207-026 A: 顶栏「按剧本推荐画风」入口 (任何 tab 可见可点) + 当前画风状态 -->
            <span
              class="studio-meta-pill"
              :class="{ 'is-warn': !styleSelected }"
              :title="styleSelected ? ('当前画风: ' + currentStyleLabel) : (styleClearedAfterSplit ? STYLE_CLEARED_HINT : STYLE_GATE_HINT)"
            >
              {{ styleSelected ? ('画风: ' + currentStyleLabel) : '未选画风' }}
            </span>
            <button
              class="btn btn-sm"
              :disabled="recommendingStyle || !epId"
              :title="'读这一集的剧本 → 推荐 3~5 种画风 (只给建议, 点一下才会改剧集画风)'"
              @click="recommendStyle"
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 2.1 5.4L19.5 10l-5.4 1.6L12 17l-2.1-5.4L4.5 10l5.4-1.6z"/></svg>
              {{ recommendingStyle ? '推荐中…' : '按剧本推荐画风' }}
            </button>
            <!-- ★ msg-20261218-003 (piweb 修改): 全局「LLM 翻译模型」—— 生图/视频提示词的【中译英】+【去敏改写】都用它。
                 不选 = 自动(sanitizer → 当前文本配置 → 其它可用文本配置)。存在 global_default_models(service_type='translate')。 -->
            <button
              class="btn btn-sm"
              :title="(translateModelValue ? ('当前 LLM 翻译模型: ' + translateModelLabel) : '当前为自动: 优先 提示词无害化配置 → 当前文本配置 → 其它可用文本配置') + '（生图/视频提示词的 中译英 + 去敏改写 都用它）'"
              @click="translateModelPopoverOpen = true"
            >
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>
              LLM 翻译 · {{ translateModelLabel }}
            </button>
          </div>
        </div>
      </div>

      <div class="studio-topbar-side">
        <div class="studio-actions">
          <!-- ★ Sprint 57 T3 (PM msg-20261123-225): 构建版本 (不一致 = 当前页面是旧版本) -->
          <span class="build-stamp" :class="{ 'is-stale': buildMismatch }" :title="'页面构建 ' + pageBuildLabel + ' · 服务构建 ' + serverBuildLabel">
            页面 {{ pageBuildLabel }} · 服务 {{ serverBuildLabel }}
          </span>
          <button class="btn" @click="refresh()">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
            刷新
          </button>
          <button class="btn btn-primary" @click="panel = mergeUrl ? 'export' : ((sbs?.length ?? 0) > 0 ? 'production' : 'script')">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            {{  mergeUrl ? '查看成片' : ((sbs?.length ?? 0) > 0 ? '继续制作' : '开始制作')  }}
          </button>
        </div>
      </div>
    </header>

    <!-- ★ msg-20261207-026: 推荐候选面板 (整幅带子 —— 任何 tab 都看得见; 门禁拦住拆解时会自动弹出) -->
    <div v-if="stylePanelOpen" class="style-rec-band">
      <div class="style-rec-band-head">
        <span class="dim" style="font-size:11px">★ 推荐只是建议 —— 点一下才会改剧集画风:</span>
        <button class="btn btn-sm" @click="stylePanelOpen = false">收起</button>
      </div>
      <div v-if="recommendingStyle" class="dim" style="font-size:11px">推荐中…</div>
      <div v-else-if="!styleCandidates.length" class="dim" style="font-size:11px">
        没拿到候选 —— 去剧集页「编辑风格」也能直接选一个画风。
      </div>
      <div v-else class="style-rec-grid">
        <div v-for="c in styleCandidates" :key="c.slug" class="style-rec-item">
          <!-- ★ 026 C1: 每个候选配该画风的样例图 (缺图/外链失效 → 占位, 不报错) -->
          <img
            v-if="thumbFor(c.slug)"
            :src="thumbFor(c.slug)"
            class="style-rec-thumb"
            :alt="(c.label || c.slug) + ' 画风样例图'"
            @error="markThumbFailed(c.slug)"
          />
          <div v-else class="style-rec-thumb style-rec-thumb-ph">暂无样例图</div>
          <button class="btn btn-sm" :title="'用这个画风: ' + (c.look || '')" @click="applyRecommendedStyle(c.slug)">
            {{ c.rank }}. {{ c.label }}
          </button>
          <span class="dim" style="font-size:11px">{{ c.reason }}</span>
          <span class="dim" style="font-size:11px">适合: {{ c.genre }}</span>
          <span class="dim" style="font-size:11px">{{ c.look }}</span>
        </div>
      </div>
    </div>

    <!-- ★ msg-20261207-026 B4: 已拆解完成的集, 画风事后被清空 → 不拦任何操作, 只提示 -->
    <div v-if="styleClearedAfterSplit" class="style-gate-warn">
      ★ {{ STYLE_CLEARED_HINT }}
    </div>

    <div class="studio-body">
    <!-- ========== LEFT SIDEBAR ========== -->
    <aside class="sidebar">
      <nav class="pipeline">
        <div
          v-for="section in sidebarSections"
          :key="section.id"
          class="pipe-section"
        >
          <div class="pipe-section-label">{{ section.label }}</div>
          <button
            v-for="item in section.items"
            :key="item.key"
            :class="['pipe-item pipe-item-sub', { active: activeSubStepKey === item.key, done: item.done }]"
            @click="goSubStep(item.key)"
          >
            <span class="pipe-icon" :class="item.done ? 'icon-done' : activeSubStepKey === item.key ? 'icon-active' : ''">
              <svg v-if="item.done" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
              <component v-else :is="item.icon" :size="11" />
            </span>
            <span class="pipe-copy">
              <span class="pipe-label">{{ item.label }}</span>
              <span v-if="item.desc" class="pipe-sub">{{ item.desc }}</span>
            </span>
          </button>
        </div>
      </nav>

      <!-- Bottom: Progress + Refresh -->
      <div class="sidebar-bottom">
        <div class="progress-wrap">
          <div class="progress-head">
            <span class="progress-label">制作进度</span>
            <span class="progress-val">{{ pipelineProgress }}/11</span>
          </div>
          <div class="progress-track">
            <div class="progress-fill" :style="{ width: (pipelineProgress / 11 * 100) + '%' }"></div>
          </div>
        </div>
        <div class="sidebar-jumper" v-if="sidebarJumpSteps?.length">
          <button
            v-for="step in sidebarJumpSteps"
            :key="step.key"
            :class="['sidebar-jump-dot', { active: activeSubStepKey === step.key, done: step.done }]"
            @click="goSubStep(step.key)"
            :title="step.label"
          ></button>
        </div>
        <button class="refresh-btn" @click="refresh()">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
          刷新数据
        </button>
      </div>
    </aside>

    <!-- ★ Sprint 57 T3: 页面版本与服务不一致 → 常驻提示条 (在要花钱的那一刻拦住) -->
    <div v-if="buildMismatch" class="build-stale-banner">
      <span>当前页面是旧版本 (页面构建 {{ pageBuildLabel }} · 服务构建 {{ serverBuildLabel }}) —— 刷新后再操作, 否则可能用旧逻辑调用后端</span>
      <button class="btn btn-sm" @click="reloadPage">刷新页面</button>
    </div>

    <!-- ========== MAIN CONTENT ========== -->
    <main class="main">
      <div v-if="activeSubSteps?.length" class="stage-subnav">
        <button
          v-for="sub in activeSubSteps"
          :key="sub.key"
          :class="['stage-subnav-item', { active: activeSubStepKey === sub.key, done: sub.done }]"
          @click="goSubStep(sub.key)"
        >
          <span>{{ sub.label }}</span>
          <span v-if="sub.done" class="stage-subnav-dot"></span>
        </button>
      </div>

      <!-- ===== SCRIPT PANEL ===== -->
      <div v-if="panel === 'script'" class="content-panel">
        <!-- Step 0: Raw Content -->
        <div v-if="scriptStep === 0" class="step-editor">
          <div class="step-toolbar">
            <div class="toolbar-left">
              <div class="step-indicator">
                <span class="step-num">01</span>
                <span class="step-name">原始内容</span>
              </div>
            </div>
            <div class="toolbar-right">
              <span v-if="rawLen" class="char-count">{{ rawLen }} 字</span>
              <button class="btn btn-sm" @click="saveRaw(); toast.success('已保存')">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                保存
              </button>
            </div>
          </div>
          <textarea
            class="fill-textarea"
            v-model="localRaw"
            placeholder="粘贴小说原文、故事大纲或分镜描述..."
          />
        </div>

        <!-- Step 1: Rewrite -->
        <div v-else-if="scriptStep === 1" class="step-editor">
          <div class="step-toolbar">
            <div class="toolbar-left">
              <div class="step-indicator">
                <span class="step-num">02</span>
                <span class="step-name">AI 改写</span>
              </div>
            </div>
            <div class="toolbar-right">
              <span v-if="scriptLen" class="char-count">{{ scriptLen }} 字</span>
              <!-- ★ [piweb] msg-20261221-006: 只做结构转换、不改原文（解决"跳过改写 ⇒ 剧本无台词行 ⇒ 配音页 0 条"） -->
              <button v-if="rawContent || scriptContent" class="btn btn-sm" :disabled="formatting" @click="doFormatScript"
                title="纯规则格式化：把叙述体转成「动作行 + 角色：台词行」，内容一字不改（逐字校验通过才允许应用）">
                <Loader2 v-if="formatting" :size="11" class="animate-spin" />
                <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M4 12h10"/><path d="M4 17h13"/></svg>
                格式化（不改原文）
              </button>
              <button v-if="rawContent" class="btn btn-sm" @click="skipRewrite">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 12h14"/><path d="M13 18l6-6-6-6"/></svg>
                跳过改写
              </button>
              <button v-if="scriptContent" class="btn btn-sm" @click="doRewrite" :disabled="rn">
                <Loader2 v-if="rn && rt === 'script_rewriter'" :size="11" class="animate-spin" />
                <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/></svg>
                重新改写
              </button>
            </div>
          </div>

          <div v-if="!scriptContent && !rn" class="step-empty">
            <div class="empty-visual">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
                <path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><polyline points="10 17 15 12 10 7"/><line x1="15" y1="12" x2="3" y2="12"/>
              </svg>
            </div>
            <div class="empty-title">AI 改写为格式化剧本</div>
            <div class="empty-desc">你可以先用 AI 把原始内容整理成格式化剧本，也可以跳过这一步，直接使用原始内容继续提取角色与场景。</div>
            <div class="step-empty-actions">
              <button class="btn btn-primary" @click="doRewrite">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                开始改写
              </button>
              <button class="btn" :disabled="formatting" @click="doFormatScript" title="纯规则格式化：只调结构不改内容（逐字校验通过才允许应用）">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16"/><path d="M4 12h10"/><path d="M4 17h13"/></svg>
                格式化（不改原文）
              </button>
              <button class="btn" @click="skipRewrite">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 12h14"/><path d="M13 18l6-6-6-6"/></svg>
                跳过改写
              </button>
            </div>
          </div>
          <div v-else-if="rn && rt === 'script_rewriter'" class="step-loading">
            <Loader2 :size="24" class="animate-spin" style="color:var(--accent)" />
            <div class="loading-text">正在改写剧本...</div>
          </div>
          <textarea v-else class="fill-textarea" v-model="localScript" placeholder="格式化剧本内容..." />
        </div>

        <!-- Step 2: Extract -->
        <div v-else-if="scriptStep === 2" class="step-editor">
          <div class="step-toolbar">
            <div class="toolbar-left">
              <div class="step-indicator">
                <span class="step-num">03</span>
                <span class="step-name">提取角色与场景</span>
              </div>
            </div>
            <div class="toolbar-right">
              <span class="char-count">{{  chars?.length ?? 0  }} 角色 · {{  scenes?.length ?? 0  }} 场景 · {{  keyProps?.length ?? 0  }} 道具</span>
              <!-- ★ msg-20261217-004: 提取模型下拉 (跟「分镜模型」共用同一个选择, 后端连端点一起切) -->
              <button class="btn btn-sm model-btn" @click="extractModelPopoverOpen = !extractModelPopoverOpen" :title="'切换提取模型: ' + currentTextModelLabel + '（与分镜模型共用同一选择）'">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                提取模型 · {{ currentTextModelLabel }}
              </button>
              <button v-if="hasAnyAsset" class="btn btn-sm" @click="doExtract" :disabled="rn">
                <Loader2 v-if="rn && rt === 'extractor'" :size="11" class="animate-spin" />
                <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                重新提取
              </button>
            </div>
          </div>

          <div v-if="!chars?.length && !rn" class="step-empty">
            <div class="empty-visual">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
            </div>
            <div class="empty-title">从剧本提取角色与场景</div>
            <div class="empty-desc">AI 自动分析剧本，提取角色信息和场景列表，与项目已有数据智能去重合并</div>
            <button class="btn btn-primary" @click="doExtract">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
              开始提取
            </button>
          </div>
          <div v-else-if="rn && rt === 'extractor'" class="step-loading">
            <Loader2 :size="24" class="animate-spin" style="color:var(--accent)" />
            <div class="loading-text">正在提取角色和场景...</div>
          </div>
          <div v-else class="extract-stage">
            <aside class="card extract-summary">
              <div class="extract-summary-kicker">Extraction Board</div>
              <div class="extract-summary-title">角色 · 场景 · 道具</div>
              <div class="extract-summary-desc">从剧本里提取出的角色、场景和关键道具已经入库。这里先确认命名、定位和描述是否可直接进入后续制作。</div>
              <div class="extract-summary-stats">
                <div class="extract-summary-stat">
                  <span>角色</span>
                  <strong>{{  chars?.length ?? 0  }}</strong>
                </div>
                <div class="extract-summary-stat">
                  <span>场景</span>
                  <strong>{{  scenes?.length ?? 0  }}</strong>
                </div>
                <div class="extract-summary-stat">
                  <span>道具</span>
                  <strong>{{  keyProps?.length ?? 0  }}</strong>
                </div>
              </div>
              <div class="extract-summary-note">如果角色描述过于简短，后续分配音色和生成形象时建议先补充人物特征。</div>
            </aside>

            <div class="card extract-card">
              <div class="extract-card-head">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                <span>角色</span>
                <span class="tag tag-accent">{{  chars?.length ?? 0  }}</span>
              </div>
              <div class="extract-list">
                <div v-for="c in chars" :key="c.id" class="extract-row">
                  <div class="char-avatar">{{ c.name?.[0] || '?' }}</div>
                  <div class="extract-info">
                    <div class="extract-name-row">
                      <div class="extract-name">{{ c.name }}</div>
                      <span class="tag">{{ c.role || '角色' }}</span>
                      <!-- ★ [piweb] msg-20261221-008: 角色改名 / 别名（改名时自动把旧名写进别名 ⇒ 剧本没改也能对上） -->
                      <button
                        class="btn btn-sm btn-ghost"
                        style="margin-left:auto;padding:2px 6px"
                        title="编辑角色名 / 别名（改名会自动把旧名加进别名，剧本里的旧说话人照样能匹配）"
                        @click.stop="openCharEdit(c)"
                      >
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                        编辑
                      </button>
                    </div>
                    <!-- V2 治本 (msg-20261010-001): c.appearance 列已 DROP, 改读 appearance_permanent (snake/camel 双兼容) -->
                    <div class="extract-meta wrap">{{ c.description || (c as any).appearance_permanent || c.appearancePermanent || c.personality || '暂无描述' }}</div>
                  </div>
                </div>
              </div>
            </div>

            <div class="card extract-card" v-if="scenes?.length">
              <div class="extract-card-head">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                <span>场景</span>
                <span class="tag tag-accent">{{  scenes?.length ?? 0  }}</span>
              </div>
              <div class="extract-list">
                <div v-for="s in scenes" :key="s.id" class="extract-row">
                  <div class="scene-icon">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                  </div>
                  <div class="extract-info">
                    <div class="extract-name-row">
                      <div class="extract-name">{{ s.location }}</div>
                      <span v-if="s.time" class="tag">{{ s.time }}</span>
                    </div>
                    <div class="extract-meta wrap">{{ s.description || s.time || '等待补充场景描述' }}</div>
                  </div>
                </div>
              </div>
            </div>

            <div class="card extract-card">
              <div class="extract-card-head">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
                <span>关键道具</span>
                <span class="tag tag-purple">{{  keyProps?.length ?? 0  }}</span>
              </div>
              <div v-if="keyProps?.length" class="extract-list">
                <div v-for="p in keyProps" :key="p.id" class="extract-row" :class="`prop-weight-${p.appearance_weight || 'minor'}`">
                  <div class="prop-icon">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M20 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
                  </div>
                  <div class="extract-info">
                    <div class="extract-name-row">
                      <div class="extract-name">{{ p.name }}</div>
                      <span v-if="p.owner_character_name" class="tag tag-purple-soft">{{ p.owner_character_name }} 的</span>
                      <span v-if="p.narrative_role" class="tag">{{ p.narrative_role }}</span>
                    </div>
                    <div class="extract-meta wrap">{{ p.description || '暂无描述' }}</div>
                  </div>
                </div>
              </div>
              <div v-else class="extract-empty">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"><path d="M20 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
                <div class="extract-empty-text">本集未识别到关键道具（信物/武器/随身物）</div>
                <div class="extract-empty-hint">点击"重新提取"可重跑,或检查剧本是否包含跨镜头反复出现的物品</div>
              </div>
            </div>
          </div>
        </div>

        <!-- Step 3: Voice Assignment -->
        <div v-else-if="scriptStep === 3" class="step-editor">
          <div class="step-toolbar">
            <div class="toolbar-left">
              <div class="step-indicator">
                <span class="step-num">04</span>
                <span class="step-name">分配音色</span>
              </div>
              <!-- ★ Claude: 音频配置切换 (已建集也能切 provider, 切了音色库自动重载) -->
              <div class="audio-cfg-switcher" title="本集锁定用于配音的音频服务 (provider)。切换后「选择音色」下拉与试听/生成会跟着换音色库。">
                <span class="audio-cfg-label">音频配置</span>
                <BaseSelect
                  v-model="audioCfgSelect"
                  :options="audioConfigOptions"
                  placeholder="音频配置"
                  style="width: 180px"
                  @update:model-value="switchAudioConfig()"
                />
              </div>
              <!-- ★ msg-20260729-026: 本集音频模型下拉（★ 紧挨「音频配置」下拉）
                   ★ 选项来源 = 后端接口清单（当前音频配置的 models 清单）⇒ 后端加模型前端自动出现
                   ★ 试听与成片都按它走（成片由后端按 episodes.audio_model 取） -->
              <div class="audio-model-switcher" title="本集配音用的音频模型（试听与成片都按它走）。不选 = 沿用默认取用口径（全局默认 / 本集配置清单第一个）。">
                <span class="audio-cfg-label">音频模型</span>
                <BaseSelect
                  :model-value="episodeAudioModel"
                  :options="episodeAudioModelOptions"
                  placeholder="跟随默认"
                  style="width: 172px"
                  @update:model-value="onEpisodeAudioModelChange"
                />
              </div>
              <!-- ★ msg-20260729-024: 音色页两级筛选器 —— 一级【语种】；★ 选了「中国」之后二级【方言】才渲染出来
                   （v-if ⇒ DOM 里不存在该元素，不是 disabled / hidden） -->
              <div class="voice-lang-filters">
                <span class="voice-lang-filter-label">语种</span>
                <BaseSelect
                  v-model="voiceCountryFilter"
                  :options="voiceCountryOptions"
                  placeholder="全部语种"
                  style="width: 132px"
                />
                <BaseSelect
                  v-if="showDialectFilter"
                  v-model="voiceDialectFilter"
                  :options="voiceDialectOptions"
                  placeholder="全部方言"
                  style="width: 116px"
                />
              </div>
            </div>
            <div class="toolbar-right">
              <!-- ★ qa-20260730-002 AC5: 计数徽标成组、按钮成组 ⇒ 窄宽度时整组换行，不出现「部分按钮换行」 -->
              <div class="toolbar-counts">
                <span v-if="charsVoiced" class="char-count">{{  charsVoiced  }}/{{  chars?.length ?? 0  }} 已分配</span>
                <span v-if="voiceSampleCount" class="char-count">{{ voiceSampleCount }}/{{ charsVoiced }} 试听文件</span>
              </div>
              <div class="voice-toolbar-actions">
              <button v-if="charsVoiced" class="btn btn-sm" @click="doVoiceAssign" :disabled="rn">
                <Loader2 v-if="rn && rt === 'voice_assigner'" :size="11" class="animate-spin" />
                <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg>
                重新分配
              </button>
              <button v-if="charsVoiced" class="btn btn-sm" @click="guardBatchAction(batchGenSamples)">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19 5v14"/></svg>
                生成试听文件
              </button>
              <!-- ★ Sprint 47 T1 (PM msg-20261115-188): 一键给全部角色按年龄/体型/性格推导语音参数
                   (不点这个 = 保持音色原声, 主链路请求体与改动前逐字一致) -->
              <button v-if="charsVoiced" class="btn btn-sm" :disabled="derivingAllVoiceParams" @click="deriveAllVoiceParams"
                title="按角色的年龄/体型/性格推导音量/音高 (老年更低沉、少年更明亮); 推导后还能逐个手改">
                {{ derivingAllVoiceParams ? '推导中...' : '按角色特征推导语音参数' }}
              </button>
              </div>
            </div>
          </div>

          <div v-if="!charsVoiced && !rn" class="step-empty">
            <div class="empty-visual">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg>
            </div>
            <div class="empty-title">为角色分配合适的音色</div>
            <div class="empty-desc">AI 根据角色特征自动分配最匹配的 TTS 音色</div>
            <button class="btn btn-primary" @click="doVoiceAssign">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
              AI 自动分配
            </button>
          </div>
          <div v-else-if="rn && rt === 'voice_assigner'" class="step-loading">
            <Loader2 :size="24" class="animate-spin" style="color:var(--accent)" />
            <div class="loading-text">正在分配音色...</div>
          </div>
          <div v-else class="voice-stage">
            <aside class="card voice-stage-panel">
              <div class="voice-stage-kicker">Voice Casting</div>
              <div class="voice-stage-title">角色声音分配台</div>
              <div class="voice-stage-desc">先为每个角色选择合适音色，再生成试听。音色标签会帮助你快速区分旁白、主角、反派和配角的表达方向。</div>
              <div class="voice-stage-stats">
                <div class="voice-stage-stat">
                  <span class="voice-stage-stat-label">已分配</span>
                  <strong>{{  charsVoiced  }}/{{  chars?.length ?? 0  }}</strong>
                </div>
                <div class="voice-stage-stat">
                  <span class="voice-stage-stat-label">试听文件</span>
                  <strong>{{ voiceSampleCount }}/{{ charsVoiced }}</strong>
                </div>
              </div>
              <div class="voice-library-meta">
                <span>音色库</span>
                <span>{{  filteredVoiceProfiles?.length ?? 0  }} 条</span>
              </div>
              <div class="voice-library">
                <div v-for="voice in filteredVoiceProfiles" :key="voice.id" class="voice-library-item">
                  <div class="voice-library-head">
                    <span class="voice-library-name">{{ voice.label }}</span>
                    <span class="tag">{{ voice.gender }}</span>
                  </div>
                  <!-- ★ msg-20260729-024: 条目标签（语种 / 方言 / 风格）——★ 方言为空时不出标签 -->
                  <div class="voice-library-tags">
                    <span v-for="chip in voiceTagChips(voice)" :key="chip.kind" class="tag" :class="`tag-voice-${chip.kind}`">{{ chip.label }} · {{ chip.text }}</span>
                  </div>
                  <div class="voice-library-traits">{{ voice.traits }}</div>
                  <div class="voice-library-fit">{{ voice.suitable }}</div>
                </div>
                <div v-if="!filteredVoiceProfiles.length" class="voice-library-empty">
                  没有符合当前筛选条件的音色 —— 请调整语种 / 方言筛选，或选「全部语种」。
                </div>
              </div>
              <!-- ★ msg-20260729-024: 全局默认音频模型控件（★ 取值范围 = 当前音频配置的 models 清单；
                   ★ 不配时显示「未设置」并按现有回落口径取用；★ 后端取用顺序不变） -->
              <div class="voice-default-model">
                <div class="voice-default-model-head">
                  <span class="voice-default-model-label">全局默认音频模型</span>
                  <span class="voice-default-model-state">{{ audioDefaultModelHint }}</span>
                </div>
                <BaseSelect
                  :model-value="audioDefaultModelValue"
                  :options="audioDefaultModelOptions"
                  placeholder="未设置"
                  style="width: 100%"
                  @update:model-value="setAudioDefaultModel"
                />
              </div>
            </aside>

            <div class="voice-grid">
              <div v-for="c in chars" :key="c.id" class="card voice-card">
                <div class="voice-card-head">
                  <div class="voice-char">
                    <div class="char-avatar lg">{{ c.name?.[0] || '?' }}</div>
                    <div class="voice-name">
                      <div class="voice-name-row">
                        <div class="extract-name">{{ c.name }}</div>
                        <span class="tag" :class="(c.voice_style || c.voiceStyle) ? 'tag-success' : ''">{{ (c.voice_style || c.voiceStyle) ? '已分配' : '待分配' }}</span>
                        <!-- ★ msg-20261208-031: 角色档案入口 (别名在角色编辑页填) —— 指向既有页面, 不新增路由 -->
                        <NuxtLink class="char-profile-link" :to="`/characters/${c.id}`">档案 / 别名</NuxtLink>
                      </div>
                      <div class="extract-meta">{{ c.role || '角色' }}</div>
                    </div>
                  </div>
                </div>

                <div class="voice-card-copy">
                  <div class="voice-card-text">{{ c.description || c.personality || (c as any).appearance_permanent || c.appearancePermanent || '暂无角色描述，可根据人物定位手动挑选音色。' }}</div>
                </div>

                <div class="voice-select-block">
                  <span class="voice-block-label">选择音色</span>
                  <BaseSelect
                    :model-value="c.voice_style || c.voiceStyle || ''"
                    :options="filteredVoiceSelectOptions"
                    placeholder="选择音色"
                    searchable
                    style="width:100%"
                    @update:model-value="updateCharVoice(c.id, $event)"
                  />
                  <!-- ★ msg-20260729-024: 跨语种软提示（★ 只提示、不拦：选择照常生效、不回退、允许试听） -->
                  <div v-if="charVoiceHints[c.id]" class="voice-lang-hint">
                    {{ charVoiceHints[c.id] }}
                  </div>
                </div>

                <div v-if="getVoiceProfile(c.voice_style || c.voiceStyle)" class="voice-profile-card">
                  <div class="voice-profile-head">
                    <span class="voice-profile-name">{{ getVoiceProfile(c.voice_style || c.voiceStyle)?.label }}</span>
                    <span class="tag">{{ getVoiceProfile(c.voice_style || c.voiceStyle)?.gender }}</span>
                  </div>
                  <div class="voice-profile-traits">{{ getVoiceProfile(c.voice_style || c.voiceStyle)?.traits }}</div>
                  <div class="voice-profile-fit">{{ getVoiceProfile(c.voice_style || c.voiceStyle)?.suitable }}</div>
                </div>

                <div class="voice-actions-row">
                  <button class="btn btn-sm" :disabled="!(c.voice_style || c.voiceStyle)" @click="genSample(c.id)">
                    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>
                    {{ (c.voice_sample_url || c.voiceSampleUrl) ? '重新试听' : '生成试听' }}
                  </button>
                  <span class="dim" style="font-size:11px">{{ (c.voice_sample_url || c.voiceSampleUrl) ? '已生成声音样本，可直接播放' : '生成后可快速确认角色声音' }}</span>
                </div>

                <div v-if="c.voice_sample_url || c.voiceSampleUrl" class="voice-player">
                  <audio :src="'/' + (c.voice_sample_url || c.voiceSampleUrl)" controls preload="none" />
                </div>

                <!-- ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数
                     同一个音色分给年龄/体型不同的角色时, 靠这里做出区分 (原来所有角色音量音高完全一样) -->
                <div class="voice-params-block">
                  <div class="voice-params-head">
                    <button class="btn btn-sm btn-ghost" @click="toggleVoiceParams(c)">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>
                      语音参数
                      <span class="dim" style="font-size:11px">{{ hasCharVoiceParams(c) ? '已自定义' : '默认 (音色原声)' }}</span>
                    </button>
                    <span v-if="hasCharVoiceParams(c)" class="tag tag-success">已配置</span>
                  </div>

                  <div v-if="voiceParamsOpen[c.id]" class="voice-params-panel">
                    <div class="voice-params-grid">
                      <label class="voice-param-item">
                        <span>音量</span>
                        <input v-model.number="voiceParamsDraft[c.id].vol" type="number" :min="VOICE_PARAM_RANGES.vol.min" :max="VOICE_PARAM_RANGES.vol.max" :step="VOICE_PARAM_RANGES.vol.step" @change="saveCharVoiceParams(c)" />
                      </label>
                      <label class="voice-param-item">
                        <span>音高</span>
                        <input v-model.number="voiceParamsDraft[c.id].pitch" type="number" :min="VOICE_PARAM_RANGES.pitch.min" :max="VOICE_PARAM_RANGES.pitch.max" :step="VOICE_PARAM_RANGES.pitch.step" @change="saveCharVoiceParams(c)" />
                      </label>
                      <label class="voice-param-item">
                        <span>语速</span>
                        <input v-model.number="voiceParamsDraft[c.id].speed" type="number" :min="VOICE_PARAM_RANGES.speed.min" :max="VOICE_PARAM_RANGES.speed.max" :step="VOICE_PARAM_RANGES.speed.step" @change="saveCharVoiceParams(c)" />
                      </label>
                      <label class="voice-param-item">
                        <span>修饰音高</span>
                        <input v-model.number="voiceParamsDraft[c.id].modifyPitch" type="number" :min="VOICE_PARAM_RANGES.modifyPitch.min" :max="VOICE_PARAM_RANGES.modifyPitch.max" :step="VOICE_PARAM_RANGES.modifyPitch.step" @change="saveCharVoiceParams(c)" />
                      </label>
                      <label class="voice-param-item">
                        <span>刚劲/轻柔</span>
                        <input v-model.number="voiceParamsDraft[c.id].intensity" type="number" :min="VOICE_PARAM_RANGES.intensity.min" :max="VOICE_PARAM_RANGES.intensity.max" :step="VOICE_PARAM_RANGES.intensity.step" @change="saveCharVoiceParams(c)" />
                      </label>
                      <label class="voice-param-item">
                        <span>浑厚/清脆</span>
                        <input v-model.number="voiceParamsDraft[c.id].timbre" type="number" :min="VOICE_PARAM_RANGES.timbre.min" :max="VOICE_PARAM_RANGES.timbre.max" :step="VOICE_PARAM_RANGES.timbre.step" @change="saveCharVoiceParams(c)" />
                      </label>
                      <label class="voice-param-item">
                        <span>情绪强度</span>
                        <input v-model.number="voiceParamsDraft[c.id].emotionIntensity" type="number" :min="VOICE_PARAM_RANGES.emotionIntensity.min" :max="VOICE_PARAM_RANGES.emotionIntensity.max" :step="VOICE_PARAM_RANGES.emotionIntensity.step" @change="saveCharVoiceParams(c)" />
                      </label>
                      <label class="voice-param-item">
                        <span>音效</span>
                        <select v-model="voiceParamsDraft[c.id].soundEffects" @change="saveCharVoiceParams(c)">
                          <option v-for="o in VOICE_SOUND_EFFECT_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
                        </select>
                      </label>
                    </div>
                    <div class="voice-params-actions">
                      <button class="btn btn-sm" :disabled="derivingCharParams[c.id]" @click="deriveCharVoiceParams(c)">
                        {{ derivingCharParams[c.id] ? '推导中…' : '按特征推导' }}
                      </button>
                      <button class="btn btn-sm" :disabled="voiceParamsBusy[c.id]" @click="clearCharVoiceParams(c)">清空</button>
                      <span class="dim" style="font-size:11px">不配置 = 保持音色原声 (音量 1 / 音高 0); 音高半音 [-12,12], 修饰音高 [-100,100]; 情绪强度 0 = 不启用 (平台无强度参数, 用刚劲/轻柔+音量近似)</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Step 4: Storyboard -->
        <div v-else-if="scriptStep === 4" class="step-editor">
          <div class="step-toolbar">
            <div class="toolbar-left">
              <div class="step-indicator">
                <span class="step-num">05</span>
                <span class="step-name">分镜列表</span>
              </div>
            </div>
            <div class="toolbar-right">
              <span v-if="sbs?.length" class="char-count">{{  sbs?.length ?? 0  }} 镜头 · {{  sbsTotalDuration  }}s</span>
              <button v-if="sbs?.length" class="btn btn-sm" @click="addShot">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                添加
              </button>
              <template v-if="!sbs?.length">
                <span class="locked-config">视频模型 · {{ lockedVideoConfigLabel }}</span>
              </template>
              <!-- Sprint 6 Task E — 分镜模型选择器 (D2: 只覆盖 storyboard_planner) -->
              <button class="btn btn-sm model-btn" @click="storyboardModelPopoverOpen = !storyboardModelPopoverOpen" :title="'切换分镜模型: ' + currentTextModelLabel">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                分镜模型 · {{ currentTextModelLabel }}
                <span v-if="selectedTextConfigId" class="tag" style="font-size:10px">自定义</span>
              </button>
              <!-- ★ Sprint 47 单 189 (PM msg-20261115-189): 给【已有剧集】补齐本镜剧情目的
                   (来源 = 拆解计划里 planner 给的 intent_function, 零 LLM 成本, 不用重跑拆解) -->
              <button class="btn btn-sm" :disabled="backfillingDramatic || !sbs?.length" @click="backfillDramaticFunction"
                title="把拆解计划里的剧情目的(铺垫/高潮/对峙...)写进分镜 —— 情绪推断的最高优先级靠它, 缺了情绪就退化成'只听台词用词'">
                {{ backfillingDramatic ? '补齐中...' : '补齐剧情目的' }}
              </button>
              <button class="btn btn-sm" :disabled="rn || !selectedSb?.id || regeneratingOne" @click="regeneratingOne = true; (async () => { const sb = selectedSb?.id ? selectedSb : (sbs[Math.max(0, (sbs?.length ?? 0) - 1)] || sbs[0]); if (!sb?.id) { regeneratingOne = false; toast.error('没有可重生成的镜头'); return; } try { await $fetch(`/api/v1/agent/storyboard_breaker/storyboard/${sb.id}`, { method: `POST`, body: { drama_id: dramaId, episode_id: epId } }); toast.success(`镜头 #${sbs.indexOf(sb) + 1} 已重新生成`); await refresh(); } catch (err) { toast.error(err?.message || `重新生成本镜头失败`); } finally { regeneratingOne = false; } })()" title="只重做当前选中镜头的 17 字段,不影响其他镜头">
                <Loader2 v-if="rt === 'storyboard_breaker' && regeneratingOne" :size="11" class="animate-spin" />
                <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/><path d="M3 4v5h5"/></svg>
                重新生成本镜头
              </button>
              <!-- 老 + 新 button 整组已移到主区 (空 state 大 button + split-layout shot-list-head), 用户容易看到
                   详见 PM msg-20261010-005 wizard button position adjust (QA msg-20261010-005) -->
            </div>
          </div>

          <div v-if="sbs?.length" class="split-layout">
            <!-- Shot List -->
            <div class="shot-list">
              <div class="shot-list-head">
                <!-- 删除 .shot-list-title 节点 (用户不要 '镜头序列' 标题, 三个按钮均分主区头部宽度) -->
                <div class="shot-list-actions">
                  <span class="tag mono">{{ sbsTotalDuration }}s</span>
                  <!-- ★ 193 A+B: 剧本在上次拆解之后改过 → 提示用户重拆 (台词/配音/成片都还是旧剧本的) -->
                  <span
                    v-if="scriptNewerThanShots"
                    class="tag tag-warning"
                    title="剧本在这次拆解之后被改过, 现在的分镜/配音/成片都还是按旧剧本走的"
                  >剧本已改</span>
                  <!-- V4 wizard (PM msg-20261010-005): 主区可发现, 老 + 新 button 同 row -->
                  <button class="btn btn-sm" :disabled="rn" @click="doBreakdown" title="1 步跑完 (auto mode)">
                    <Loader2 v-if="rt === 'storyboard_breaker'" :size="11" class="animate-spin" />
                    <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                    重新拆解
                  </button>
                  <button class="btn btn-sm btn-wizard" :disabled="rn || wizardLoading" @click="openWizard" title="拆 3 步: planning → details → persist, 每步可调">
                    <Loader2 v-if="wizardLoading" :size="11" class="animate-spin" />
                    <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
                    分步拆解
                  </button>
                  <button class="btn btn-sm btn-wizard" :disabled="rn || wizardLoading" @click="reopenWizard" title="清空进度, 强制从 step 1 重新跑 wizard (跟 重新拆解 不同, 这是 wizard 3 步模式重跑)">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
                    重新分步拆解
                  </button>
                </div>
              </div>
              <!-- ★ 193 A: 剧本改过但没重拆 → 显式提示 (否则用户要到配音/合成阶段才发现对不上) -->
              <div v-if="scriptNewerThanShots" class="script-stale-hint">
                ★ 剧本在这次拆解之后被改过 —— 现在的分镜、台词、配音、成片都还是【旧剧本】的。
                建议先点【重新拆解】再配音/生成视频, 否则成片跟剧本对不上。
              </div>
              <div class="shot-list-body">
                <div
                  v-for="(sb, i) in sbs"
                  :key="sb.id"
                  :class="['shot-item', { active: selectedSb?.id === sb.id }]"
                  @click="selectedSb = sb"
                >
                  <div class="shot-item-header">
                    <div class="shot-num">#{{ String(i+1).padStart(2,'0') }}</div>
                    <span class="tag" style="font-size:10px">{{ sb.shot_type || sb.shotType || '—' }}</span>
                    <span v-if="getStoryboardCharacterIds(sb)?.length" class="tag" style="font-size:10px">{{ getStoryboardCharacterIds(sb).length }} 角色</span>
                    <div class="shot-status">
                      <div v-if="sb.imageUrl || sb.composedImage || sb.firstFrameImage" class="shot-dot has-img" title="已生成图片"></div>
                      <div v-if="sb.videoUrl || sb.composedVideoUrl" class="shot-dot has-video" title="已生成视频"></div>
                      <div v-if="sb.dialogue" class="shot-dot has-dialogue" title="有对白"></div>
                    </div>
                  </div>
                  <div class="shot-body">
                    <div class="shot-desc">{{ sb.description || sb.title || '无描述' }}</div>
                  </div>
                  <div class="shot-meta">
                    <span class="mono dim" style="font-size:10px">{{ sb.duration || 10 }}s</span>
                    <span v-if="sb.location" class="shot-location">{{ sb.location }}</span>
                    <span v-if="getStoryboardCharacterNames(sb)?.length" class="shot-location">{{ getStoryboardCharacterNames(sb).join(' / ') }}</span>
                    <span v-if="sb.dialogue" class="shot-dialogue">{{ sb.dialogue }}</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Detail Panel -->
            <div class="detail-panel" v-if="selectedSb">
                <div class="detail-head">
                  <div class="detail-head-copy">
                    <span class="detail-head-title">镜头 #{{ sbs.indexOf(selectedSb) + 1 }}</span>
                  <span class="detail-head-sub">{{ selectedSb.title || `镜头 ${sbs.indexOf(selectedSb) + 1}` }} · {{ selectedSb.shot_type || selectedSb.shotType || '未设置景别' }}</span>
                  </div>
                  <span class="tag mono">{{ (selectedSb.duration || 10) }}s</span>
                  <!-- ★ Sprint 47 T7 (PM msg-20261115-188): 拆分超长镜 (上限 12 秒)
                       不超 12 秒的镜不用拆 (拆镜会让节奏变碎) → 按钮禁用并说明 -->
                  <button class="btn btn-sm" :disabled="splittingShotId === selectedSb?.id || (selectedSb?.duration || 0) <= 12"
                    @click="splitShot(selectedSb)"
                    title="这一镜超过 12 秒时按语义拆成两镜 (台词不切在句子中间); 拆完配音会按新台词重新生成">
                    <Loader2 v-if="splittingShotId === selectedSb?.id" :size="11" class="animate-spin" />
                    {{ splittingShotId === selectedSb?.id ? '拆分中...' : '拆分此镜' }}
                  </button>
                  <button class="btn btn-ghost btn-icon ml-auto" style="color:var(--error)" @click="deleteShot(selectedSb)">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
                  </button>
              </div>
              <div class="detail-body">
                <div class="detail-hero">
                  <div class="detail-hero-copy">
                    <div class="detail-hero-label">镜头概览</div>
                    <div class="detail-hero-text">{{ selectedSb.description || selectedSb.title || '当前镜头还没有画面描述，建议先补充核心动作和构图。' }}</div>
                    <div class="detail-status-row">
                      <span class="tag">{{ getSceneName(selectedSb) }}</span>
                      <span class="tag">{{ selectedSb.angle || '未设角度' }}</span>
                      <span class="tag">{{ selectedSb.movement || '未设运镜' }}</span>
                      <span class="tag" :class="getFirstFrame(selectedSb) ? 'tag-success' : ''">首帧 {{ getFirstFrame(selectedSb) ? '已生成' : '待生成' }}</span>
                      <!-- ★ msg-20261203-003: 过渡镜的尾帧 = 后一镜首帧 (自动桥接) → 不写『待生成』 -->
                      <span class="tag" :class="getLastFrame(selectedSb) ? 'tag-success' : ''">{{ transitionTailDetailLabel(selectedSb) || `尾帧 ${getLastFrame(selectedSb) ? '已生成' : '待生成'}` }}</span>
                      <span class="tag" :class="hasVid(selectedSb) ? 'tag-success' : ''">视频 {{ hasVid(selectedSb) ? '已生成' : '待生成' }}</span>
                      <!-- ★ Sprint 48 T5: 配音状态 (拆镜后异步生成 → 进行中/完成/失败都看得见) -->
                      <span class="tag" :class="ttsTagClass(selectedSb)" :title="ttsTagTitle(selectedSb)">{{ ttsTagText(selectedSb) }}</span>
                    </div>
                  </div>
                  <div class="detail-preview-grid">
                    <div class="detail-preview-card">
                      <div class="detail-preview-title">首帧</div>
                      <div class="detail-preview-media" :style="{ aspectRatio: previewAspectCss }">
                        <img
                          v-if="getFirstFrame(selectedSb)"
                          :src="'/' + getFirstFrame(selectedSb)"
                          class="previewable-image"
                          @click.stop="openImageViewer('/' + getFirstFrame(selectedSb), `镜头 #${sbs.indexOf(selectedSb) + 1} 首帧`)"
                        />
                        <div v-else class="detail-preview-empty">待生成</div>
                      </div>
                    </div>
                    <div class="detail-preview-card">
                      <div class="detail-preview-title">尾帧</div>
                      <div class="detail-preview-media" :style="{ aspectRatio: previewAspectCss }">
                        <img
                          v-if="getLastFrame(selectedSb)"
                          :src="'/' + getLastFrame(selectedSb)"
                          class="previewable-image"
                          @click.stop="openImageViewer('/' + getLastFrame(selectedSb), `镜头 #${sbs.indexOf(selectedSb) + 1} 尾帧`)"
                        />
                        <!-- ★ msg-20261203-003: 过渡镜的尾帧 = 后一镜首帧 (自动桥接) —— 不是『待生成』, 也没有生成入口 -->
                        <div v-else-if="transitionTailDetailLabel(selectedSb)" class="detail-preview-empty">{{ transitionTailDetailLabel(selectedSb) }}</div>
                        <div v-else class="detail-preview-empty">待生成</div>
                      </div>
                    </div>
                  </div>
                </div>
                <div class="detail-section">
                  <div class="detail-section-head">
                    <span class="detail-section-title">导演意图</span>
                    <span class="detail-section-copy">Direct the scene, don't decorate it — 先回答「这一镜在叙事上做什么」</span>
                    <button
                      type="button"
                      class="btn btn-sm"
                      style="margin-left:auto"
                      :disabled="analyzingIntentionId === selectedSb?.id"
                      @click="analyzeIntention(selectedSb)"
                    >
                      <Loader2 v-if="analyzingIntentionId === selectedSb?.id" :size="11" class="animate-spin" />
                      <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>
                      {{ analyzingIntentionId === selectedSb?.id ? '生成中…' : 'AI 重新生成' }}
                    </button>
                  </div>
                  <div class="intention-pills">
                    <button v-for="fn in dramaticFunctions" :key="fn" type="button"
                      :class="['intention-pill', { active: intentionField(selectedSb, 'function') === fn }]"
                      @click="updateIntentionField(selectedSb, 'function', intentionField(selectedSb, 'function') === fn ? '' : fn)">
                      {{ fn }}
                    </button>
                  </div>
                  <div class="field-grid field-grid-2">
                    <label class="field">
                      <span class="field-label">戏剧目的</span>
                      <textarea :value="intentionField(selectedSb, 'intention')" class="textarea" rows="2"
                        @blur="updateIntentionField(selectedSb, 'intention', $event.target.value)" placeholder="一句话概括本镜的戏剧目的，例如：主角意识到被背叛的瞬间" />
                    </label>
                    <label class="field">
                      <span class="field-label">视觉策略</span>
                      <textarea :value="intentionField(selectedSb, 'visualStrategy')" class="textarea" rows="2"
                        @blur="updateIntentionField(selectedSb, 'visualStrategy', $event.target.value)" placeholder="镜头、灯光、调度如何服务于戏剧目的" />
                    </label>
                  </div>
                  <div class="field-grid field-grid-2">
                    <label class="field">
                      <span class="field-label">运镜速度</span>
                      <input :value="intentionField(selectedSb, 'cameraSpeed')" class="input"
                        @blur="updateIntentionField(selectedSb, 'cameraSpeed', $event.target.value)" placeholder="如：快速(<1秒) / 缓慢(5-10秒) / 固定" />
                    </label>
                    <label class="field">
                      <span class="field-label">竖屏提示</span>
                      <input :value="intentionField(selectedSb, 'shortDramaTips')" class="input"
                        @blur="updateIntentionField(selectedSb, 'shortDramaTips', $event.target.value)" placeholder="如：居中构图、避开状态栏" />
                    </label>
                  </div>
                  <div v-if="!parseIntention(selectedSb)" class="intention-empty-hint">
                    尚未生成导演意图分析。先填写戏剧目的和视觉策略；后续可接入 scene_intention agent 自动生成。
                  </div>
                </div>
                <div class="detail-section">
                  <div class="detail-section-head">
                    <span class="detail-section-title">镜头结构</span>
                    <span class="detail-section-copy">景别、角度、运镜、场景绑定和时长</span>
                  </div>
                  <div class="field-grid field-grid-4">
                    <label class="field">
                      <span class="field-label">标题</span>
                      <input :value="selectedSb.title || ''" class="input"
                        @blur="updateField(selectedSb, 'title', $event.target.value)" placeholder="如：雪地逼近" />
                    </label>
                    <label class="field">
                      <span class="field-label">景别</span>
                      <input
                        list="shot-type-list"
                        :value="selectedSb.shot_type || selectedSb.shotType || ''"
                        class="input"
                        placeholder="选择或输入景别"
                        @change="updateField(selectedSb, 'shot_type', $event.target.value)"
                      />
                      <datalist id="shot-type-list">
                        <option v-for="t in shotTypes" :key="t" :value="t" />
                      </datalist>
                    </label>
                    <label class="field">
                      <span class="field-label">角度</span>
                      <input
                        list="shot-angle-list"
                        :value="selectedSb.angle || ''"
                        class="input"
                        placeholder="选择或输入角度"
                        @change="updateField(selectedSb, 'angle', $event.target.value)"
                      />
                      <datalist id="shot-angle-list">
                        <option v-for="t in shotAngles" :key="t" :value="t" />
                      </datalist>
                    </label>
                    <label class="field">
                      <span class="field-label">运镜</span>
                      <input
                        list="shot-movement-list"
                        :value="selectedSb.movement || ''"
                        class="input"
                        placeholder="选择或输入运镜"
                        @change="updateField(selectedSb, 'movement', $event.target.value)"
                      />
                      <datalist id="shot-movement-list">
                        <option v-for="t in shotMovements" :key="t" :value="t" />
                      </datalist>
                    </label>
                  </div>
                  <div class="field-grid field-grid-4">
                    <label class="field">
                      <span class="field-label">绑定角色</span>
                      <div class="role-pills">
                        <button
                          v-for="char in chars"
                          :key="char.id"
                          type="button"
                          :class="['role-pill', { active: isStoryboardCharacterSelected(selectedSb, char.id) }]"
                          @click="toggleStoryboardCharacter(selectedSb, char.id)"
                        >
                          {{ char.name }}
                        </button>
                        <span v-if="!chars?.length" class="dim" style="font-size:12px">当前集还没有角色</span>
                      </div>
                    </label>
                    <label class="field">
                      <span class="field-label">绑定场景</span>
                      <select class="input" :value="selectedSb.scene_id || selectedSb.sceneId || ''"
                        @change="updateField(selectedSb, 'scene_id', $event.target.value ? Number($event.target.value) : null)">
                        <option value="">未绑定场景</option>
                        <option v-for="scene in scenes" :key="scene.id" :value="scene.id">
                          {{ scene.location }} · {{ scene.time || '未设时间' }}
                        </option>
                      </select>
                    </label>
                    <label class="field">
                      <span class="field-label">地点</span>
                      <input :value="selectedSb.location || ''" class="input"
                        @blur="updateField(selectedSb, 'location', $event.target.value)" placeholder="场景地点" />
                    </label>
                    <label class="field">
                      <span class="field-label">时间</span>
                      <input :value="selectedSb.time || ''" class="input"
                        @blur="updateField(selectedSb, 'time', $event.target.value)" placeholder="如：深夜 / 清晨" />
                    </label>
                    <label class="field">
                      <span class="field-label">时长</span>
                      <input :value="selectedSb.duration || 10" class="input" type="number" min="1" max="60"
                        @blur="updateField(selectedSb, 'duration', Number($event.target.value))" />
                    </label>
                  </div>
                </div>
                <div class="detail-section">
                  <div class="detail-section-head">
                    <span class="detail-section-title">画面语义</span>
                    <span class="detail-section-copy">动作、结果、氛围和对白</span>
                  </div>
                  <div class="field-grid field-grid-2">
                    <label class="field">
                      <span class="field-label">动作</span>
                      <textarea :value="selectedSb.action || ''" class="textarea" rows="3"
                        @blur="updateField(selectedSb, 'action', $event.target.value)" placeholder="谁在做什么，表情和动作细节是什么" />
                    </label>
                    <label class="field">
                      <span class="field-label">结果</span>
                      <textarea :value="selectedSb.result || ''" class="textarea" rows="3"
                        @blur="updateField(selectedSb, 'result', $event.target.value)" placeholder="镜头结束时的状态变化或画面结果" />
                    </label>
                  </div>
                  <div class="field-grid field-grid-2">
                    <label class="field">
                      <span class="field-label">画面描述</span>
                      <textarea :value="selectedSb.description || ''" class="textarea" rows="4"
                        @blur="updateField(selectedSb, 'description', $event.target.value)" placeholder="描述画面内容..." />
                    </label>
                    <label class="field">
                      <span class="field-label">氛围</span>
                      <textarea :value="selectedSb.atmosphere || ''" class="textarea" rows="4"
                        @blur="updateField(selectedSb, 'atmosphere', $event.target.value)" placeholder="光线、色调、空气感、环境氛围" />
                    </label>
                  </div>
                  <label class="field">
                    <span class="field-label">对白 / 旁白</span>
                    <textarea :value="selectedSb.dialogue || ''" class="textarea" rows="3"
                      @blur="updateField(selectedSb, 'dialogue', $event.target.value)" placeholder="角色名：台词内容 或 旁白：内容" />
                  </label>
                </div>
                <div class="detail-section">
                  <div class="detail-section-head">
                    <span class="detail-section-title">生成提示</span>
                    <span class="detail-section-copy">分别服务图片、视频、配乐和音效生成</span>
                    <!-- ★ Sprint 29 Task A: 显式保存按钮 (同『原始内容』面板的样式) -->
                    <button class="btn btn-sm" style="margin-left:auto" :disabled="savingPrompts || !selectedSb?.id" @click="saveShotPrompts()">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>
                      {{ savingPrompts ? '保存中...' : '保存提示词' }}
                    </button>
                  </div>
                  <label class="field">
                    <span class="field-label">静态画面提示词</span>
                    <textarea :value="selectedSb.image_prompt || selectedSb.imagePrompt || ''" class="textarea" rows="4"
                      @blur="updateField(selectedSb, 'image_prompt', $event.target.value)" placeholder="用于首帧、尾帧和镜头图片的单帧画面提示词" />
                  </label>
                  <label class="field">
                    <span class="field-label">视频提示词</span>
                    <textarea :value="selectedSb.video_prompt || selectedSb.videoPrompt || ''" class="textarea" rows="5"
                      @blur="updateField(selectedSb, 'video_prompt', $event.target.value)" placeholder="按 3 秒分段的视频提示词..." />
                  </label>
                  <!-- ★ Sprint 29 Task B: 中文版视频提示词 (PM 决策 D1: 放在视频提示词下面)
                       · 不绑失焦自动保存, 只认上面的『保存提示词』按钮 (避免改到一半被存成半成品)
                       · 角色台词在翻译时保持中文 (后端用 <d> 块保护) -->
                  <label class="field">
                    <span class="field-label">中文视频提示词（可编辑）</span>
                    <span class="dim" style="font-size:11px">改这里 → 点『保存提示词』→ 自动翻成英文覆盖上面的英文提示词 → 重新生成视频后生效</span>
                    <!-- ★ Sprint 29 follow-up Task D (PM msg-20261102-133): H3 模板的中文版是三段结构
                         → 按段展示, 用户明确知道自己在改哪一段 (段名跟上面英文框一致 → 一眼对上)。
                         general 老剧集 (库里本来就是中文自由文本) → 走下面的自由文本框, 行为不变。 -->
                    <template v-if="zhSectionsMode">
                      <div v-for="sec in zhSectionDefs" :key="sec.key" style="margin-top:8px">
                        <span v-if="!sec.hideLabel" class="dim" style="font-size:11px; display:block; margin-bottom:2px">{{ sec.label }}</span>
                        <textarea v-model="zhPromptSections[sec.key]" class="textarea" rows="4" :placeholder="sec.placeholder" />
                      </div>
                    </template>
                    <textarea v-else v-model="zhFreeText" class="textarea" rows="5"
                      placeholder="本镜暂无中文版, 可手写后保存" />
                  </label>
                  <div class="field-grid field-grid-2">
                    <label class="field">
                      <span class="field-label">配乐提示词</span>
                      <textarea :value="selectedSb.bgm_prompt || selectedSb.bgmPrompt || ''" class="textarea" rows="3"
                        @blur="updateField(selectedSb, 'bgm_prompt', $event.target.value)" placeholder="如：压抑低频弦乐，缓慢推进" />
                    </label>
                    <label class="field">
                      <span class="field-label">音效提示词</span>
                      <textarea :value="selectedSb.sound_effect || selectedSb.soundEffect || ''" class="textarea" rows="3"
                        @blur="updateField(selectedSb, 'sound_effect', $event.target.value)" placeholder="如：风雪声、脚踩积雪、衣料摩擦声" />
                    </label>
                  </div>
                  <label class="field">
                    <span class="field-label" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap">
                      <span>反向提示词（不要出现的内容）</span>
                      <span style="display:flex; gap:4px; flex-wrap:wrap">
                        <button v-for="p in NEGATIVE_PROMPT_PRESETS" :key="p.id" type="button"
                          class="preset-chip"
                          @click="applyStylePreset(selectedSb, p.id)"
                          :title="p.prompt">{{ p.label }}</button>
                      </span>
                    </span>
                    <textarea :value="selectedSb.negative_prompt || selectedSb.negativePrompt || ''" class="textarea" rows="2"
                      @blur="updateField(selectedSb, 'negative_prompt', $event.target.value)" placeholder="点上方预设一键套用，或手写「不要」的内容" />
                  </label>
                </div>

                <!-- 镜头质量评估 -->
                <div class="detail-section">
                  <div class="detail-section-head">
                    <span class="detail-section-title">镜头质量评估</span>
                    <span class="detail-section-copy">基于已生成首帧 + 戏剧意图的 4 维评分（0-10）</span>
                    <button
                      type="button"
                      class="btn btn-sm"
                      style="margin-left:auto"
                      :disabled="evaluatingId === selectedSb?.id || !(selectedSb.first_frame_image || selectedSb.firstFrameImage)"
                      :title="!(selectedSb.first_frame_image || selectedSb.firstFrameImage) ? '请先生成首帧' : ''"
                      @click="evaluateStoryboard(selectedSb)"
                    >
                      <Loader2 v-if="evaluatingId === selectedSb?.id" :size="11" class="animate-spin" />
                      <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="12 2 15 8.5 22 9.3 17 14 18.2 21 12 17.8 5.8 21 7 14 2 9.3 9 8.5 12 2"/></svg>
                      {{ evaluatingId === selectedSb?.id ? '评估中…' : (hasEvalScores(selectedSb) ? '重新评估' : 'AI 评估') }}
                    </button>
                  </div>
                  <div v-if="hasEvalScores(selectedSb)" class="eval-grid">
                    <div v-for="dim in evalDimensions" :key="dim.key" class="eval-row">
                      <span class="eval-label">{{ dim.label }}</span>
                      <div class="eval-bar-track">
                        <div
                          :class="['eval-bar-fill', 'tone-' + evalTone(evalScore(selectedSb, dim.key))]"
                          :style="{ width: ((evalScore(selectedSb, dim.key) || 0) * 10) + '%' }"
                        ></div>
                      </div>
                      <span :class="['eval-num', 'tone-' + evalTone(evalScore(selectedSb, dim.key))]">
                        {{ evalScore(selectedSb, dim.key)?.toFixed(1) }}
                      </span>
                    </div>
                  </div>
                  <div v-if="hasEvalScores(selectedSb) && (selectedSb.eval_notes || selectedSb.evalNotes)" class="eval-notes">
                    <span class="eval-notes-label">模型反馈</span>
                    <div class="eval-notes-text">{{ selectedSb.eval_notes || selectedSb.evalNotes }}</div>
                  </div>
                  <div v-else class="eval-empty">
                    该镜头尚未评估。点击右上角「AI 评估」按 prompt 契合度、画面质量、运镜自然度、意图一致性 4 维打分。
                  </div>
                </div>

                <!-- 事件密度 -->
                <div class="detail-section">
                  <div class="detail-section-head">
                    <span class="detail-section-title">事件密度</span>
                    <span class="detail-section-copy">一镜只做一件事 — 检测 video_prompt 里塞了几个独立事件</span>
                    <span :class="['density-tag', 'tone-' + eventDensityTone(eventDensity(selectedSb))]" style="margin-left:auto">
                      {{ eventDensity(selectedSb) === 'high' ? '高' : eventDensity(selectedSb) === 'medium' ? '中' : '低' }}
                      <span class="density-tag-count">{{ eventCount(selectedSb) }}</span>
                    </span>
                  </div>
                  <div v-if="eventCount(selectedSb) > 0" class="density-events">
                    <div v-for="(ev, i) in eventList(selectedSb)" :key="i" class="density-event-row">
                      <span class="density-event-idx">#{{ i + 1 }}</span>
                      <span class="density-event-text">{{ ev }}</span>
                    </div>
                  </div>
                  <div v-else class="density-empty">
                    镜头 video_prompt 内未检测到独立事件（属于低密度，正常）。
                  </div>
                  <div v-if="eventDensity(selectedSb) === 'high'" class="density-warn">
                    <span class="density-warn-label">建议</span>
                    <div class="density-warn-text">高密度镜头容易让模型生成画面混乱。考虑拆分到 2-3 个分镜，每个 1-2 个事件。</div>
                  </div>
                  <div v-else-if="eventDensity(selectedSb) === 'medium'" class="density-warn tone-warn">
                    <span class="density-warn-label">提示</span>
                    <div class="density-warn-text">中密度可以接受，但建议合并部分动作或运镜，让镜头节奏更紧凑。</div>
                  </div>
                </div>

                <!-- IP 安全检查 -->
                <div class="detail-section">
                  <div class="detail-section-head">
                    <span class="detail-section-title">IP 安全检查</span>
                    <span class="detail-section-copy">pre-flight 重写 — 检测并替换 prompt 中的名人 / 商标 / IP 角色</span>
                    <span v-if="safetyFlagged(selectedSb)" class="safety-flag-tag">已改写 {{  safetyNotes(selectedSb).length ?? 0  }} 处</span>
                    <span v-else class="safety-flag-tag safety-flag-clean">通过</span>
                  </div>
                  <div v-if="safetyFlagged(selectedSb)" class="safety-diff">
                    <div class="safety-diff-col">
                      <span class="safety-diff-label">原始</span>
                      <div class="safety-diff-text">{{ safetyOriginal(selectedSb) }}</div>
                    </div>
                    <div class="safety-diff-col">
                      <span class="safety-diff-label">改写后</span>
                      <div class="safety-diff-text">{{ selectedSb.image_prompt || selectedSb.imagePrompt }}</div>
                    </div>
                  </div>
                  <div v-if="safetyFlagged(selectedSb)" class="safety-notes-list">
                    <div v-for="(n, i) in safetyNotes(selectedSb)" :key="i" class="safety-note-row">
                      <span class="safety-note-idx">#{{ i + 1 }}</span>
                      <span class="safety-note-cat">[{{ n.category }}]</span>
                      <span class="safety-note-orig">{{ n.original }}</span>
                      <span class="safety-note-arrow">→</span>
                      <span class="safety-note-repl">{{ n.replacement }}</span>
                    </div>
                  </div>
                  <div v-else class="safety-empty">
                    本镜头 prompt 未命中商标 / 版权 / 名人敏感词，无需改写。
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div v-else-if="rn && rt === 'storyboard_breaker'" class="step-loading">
            <Loader2 :size="24" class="animate-spin" style="color:var(--accent)" />
            <div class="loading-text">正在拆解分镜并生成提示词...</div>
          </div>

          <div v-else class="step-empty">
            <div class="empty-visual">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round">
                <rect x="2" y="2" width="20" height="20" rx="2.5"/><line x1="7" y1="8" x2="7" y2="16"/><line x1="10" y1="8" x2="10" y2="16"/><line x1="13" y1="8" x2="13" y2="16"/>
              </svg>
            </div>
            <div class="empty-title">将剧本拆解为分镜序列</div>
            <div class="empty-desc">AI 自动分析剧本，生成镜头列表和视频提示词</div>
            <div class="locked-config-banner">当前集视频模型：{{ lockedVideoConfigLabel }}</div>
            <div class="empty-actions">
              <button class="btn btn-primary" @click="doBreakdown">
                <Loader2 v-if="rt === 'storyboard_breaker'" :size="13" class="animate-spin" />
                <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                AI 拆解分镜
              </button>
              <!-- V4 wizard (PM msg-20261010-005): 老在左, 新在最右, 同 row, 主区大 button 区域 -->
              <button class="btn btn-primary btn-wizard" :disabled="rn || wizardLoading" @click="openWizard" title="拆 3 步: planning → details → persist, 每步可调">
                <Loader2 v-if="wizardLoading" :size="13" class="animate-spin" />
                <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>
                分步拆解
              </button>
            </div>
          </div>
        </div>

      </div>

      <!-- ===== PRODUCTION PANEL ===== -->
      <div v-else-if="panel === 'production'" class="content-panel">
        <!-- Guard: need script -->
        <div v-if="!scriptContent || !sbs?.length" class="step-empty" style="flex:1">
          <div class="empty-visual">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
          </div>
          <div class="empty-title">尚未准备就绪</div>
          <div class="empty-desc">{{ !scriptContent ? '请先完成剧本编写' : '请先完成分镜拆解' }}</div>
          <button class="btn btn-primary" @click="panel = 'script'">前往剧本</button>
        </div>

        <template v-else>
          <div class="step-toolbar prod-toolbar">
            <div class="toolbar-left">
              <div class="step-indicator">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                <span class="step-name">制作工作台</span>
              </div>
            </div>
          </div>

          <!-- Sub: Characters -->
          <div v-if="prodTab === 'chars'" class="prod-content">
            <div class="prod-section-bar">
              <!-- ★ msg-20261213-006: 计数与【批量待生成清单】/卡片入口同源（canGenCharImages）
                   ⇒ 本集不出镜的角色不计入『需生成形象角色』（原来只排除旁白 ⇒ 更夫这类画外声角色被算进去） -->
              <span class="dim" style="font-size:12px">{{  (visualChars || []).filter((c: any) => canGenCharImages(c)).length  }} 个需生成形象角色</span>
              <!-- ★ msg-20261214-011 (AC2): 人工新增角色条目（形态条目）入口 —— 不用改剧本 + 等整集重拆 -->
              <button class="btn btn-sm" @click="openNewCharForm" title="手工新增一条角色条目并加入本集（保存后即可出图）">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
                + 新增角色条目
              </button>
              <button class="btn btn-sm model-btn" @click="modelPopoverTab = modelPopoverTab === 'chars' ? null : 'chars'" :title="'切换图片模型: ' + currentModelLabel">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                {{ currentModelLabel }}
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              <span v-if="imageConfigIds['chars']" class="tag" style="font-size:10px">自定义</span>
              <span v-else class="tag" style="font-size:10px;color:var(--text-3)">{{ imageDefaultTag }}</span>
              <span v-if="chars.length > visualChars?.length" class="tag">旁白仅保留声音</span>
              <div class="ml-auto flex gap-1">
                <!-- ★ msg-20261206-022: 同类批量互斥 —— 本类批量进行中时【置灰】+ 文案显示『批量生成中…』
                     (角色/场景/道具 三类各锁各的, 互不误锁; 批次结束(成功或失败)立刻恢复可点) -->
                <button class="btn btn-sm" :disabled="!canStartBatchImage(batchImageStates, 'character')" @click="guardBatchAction(batchCharImages)">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                  {{ batchImageButtonLabel(batchImageStates.character) }}
                </button>
              </div>
            </div>
            <!-- ★ msg-20261214-011 (AC2): 新增角色条目（人工创建 + 绑本集）-->
            <div v-if="newCharOpen" class="modal-overlay" @click.self="newCharOpen = false">
              <div class="modal" style="max-width:560px">
                <div class="modal-head">
                  <div class="modal-title">新增角色条目</div>
                </div>
                <div class="modal-body">
                  <div class="dim" style="font-size:12px;margin-bottom:10px">
                    手工补一条角色条目（如某个形态）并加入本集 —— 保存后立即出现在本集角色列表里, 可点『重新生成』/『重新生成面部三视图』出图。
                    (形象描述只写该形态的固定外貌, 不写剧情状态)
                  </div>
                  <div class="field">
                    <label>名称（必填）</label>
                    <input v-model="newCharForm.name" placeholder="例: 画皮女·人形态" />
                  </div>
                  <div class="field">
                    <label>定位 / role</label>
                    <input v-model="newCharForm.role" placeholder="例: 反派" />
                  </div>
                  <div class="field">
                    <label>形象描述（只写该形态的固定外貌，不写剧情状态）</label>
                    <textarea v-model="newCharForm.description" rows="3" placeholder="例: 眉眼精致, 唇上一点红, 眼尾上挑; 肤色肉色"></textarea>
                  </div>
                  <div class="field">
                    <label>固定外貌维度（6 维: gender / age / face / hair / body / outfit）</label>
                    <div v-for="(t, ti) in newCharForm.traits" :key="ti" style="display:flex;gap:6px;margin-bottom:6px;align-items:center">
                      <select v-model="t.category" style="min-width:110px">
                        <option v-for="cat in NEW_CHAR_TRAIT_CATEGORIES" :key="cat" :value="cat">{{ cat }}</option>
                      </select>
                      <input v-model="t.value" style="flex:1" placeholder="例: 美人面, 眉眼精致, 眼尾上挑" />
                      <button class="btn btn-sm" @click="removeNewCharTrait(ti)">×</button>
                    </div>
                    <button class="btn btn-sm" @click="addNewCharTrait()">+ 加一个维度</button>
                  </div>
                  <div class="field">
                    <label>服装（permanent_outfit, 一行一项）</label>
                    <textarea v-model="newCharForm.outfitText" rows="2" placeholder="例: 绘成五官的完整人皮壳&#10;古旧深色宽袖长袍"></textarea>
                  </div>
                  <div class="field">
                    <label>性格 / 气质</label>
                    <input v-model="newCharForm.personality" />
                  </div>
                  <div class="field">
                    <label>音色（voice_style, 可空）</label>
                    <input v-model="newCharForm.voiceStyle" />
                  </div>
                  <label style="display:flex;gap:6px;align-items:center;margin-top:6px">
                    <input type="checkbox" v-model="newCharForm.isNonHuman" />
                    <span>是否非人角色</span>
                  </label>
                </div>
                <div class="modal-foot">
                  <button class="btn" @click="newCharOpen = false">取消</button>
                  <button class="btn btn-primary" :disabled="!newCharForm.name || savingNewChar" @click="saveNewChar">
                    {{ savingNewChar ? '保存中…' : '保存并加入本集' }}
                  </button>
                </div>
              </div>
            </div>

            <div class="asset-grid" :class="{ 'is-portrait': isPortraitPreview }">
              <!-- ★ msg-20261214-003: 本集不出镜且无图的占位卡不显示 (AC2) -->
              <div v-for="c in portraitChars" :key="c.id" class="card asset-card">
                <div class="asset-cover" :style="assetCoverStyle">
                  <!-- ★ msg-20261210-043: 全身三视图与【面部三视图】两张并存 (用户原话:
                       『我要的效果是在全身三视图旁边加一张面部三视图』) ⇒ 不是替换、不是二选一。
                       ★ 只有脸图时才多出一格; 两张都没有时保持原有的空态占位。 -->
                  <div class="asset-cover-pair">
                    <img
                      v-if="c.image_url || c.imageUrl"
                      :src="'/' + (c.image_url || c.imageUrl)"
                      class="previewable-image"
                      @click.stop="openImageViewer('/' + (c.image_url || c.imageUrl), `${c.name} 角色形象`)"
                    />
                    <div v-else class="asset-cover-empty">
                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                    </div>
                    <img
                      v-if="c.face_image_url || c.faceImageUrl"
                      :src="'/' + (c.face_image_url || c.faceImageUrl)"
                      class="previewable-image"
                      @click.stop="openImageViewer('/' + (c.face_image_url || c.faceImageUrl), `${c.name} 面部三视图`)"
                    />
                  </div>
                  <span class="asset-cover-badge" :class="(c.image_url || c.imageUrl) ? 'is-ready' : (isPendingCharImage(c.id) ? 'is-pending' : '')">{{ (c.image_url || c.imageUrl) ? '已生成' : (isPendingCharImage(c.id) ? '生成中' : '待生成') }}</span>
                </div>
                <div class="asset-body">
                  <div class="asset-name">{{ c.name }}</div>
                  <div class="asset-meta dim">{{ c.role || '角色' }}</div>
                  <!-- ★ msg-20261208-029: 非人角色标记 (用户手动勾选; 默认关 = 按现状注入角色美学) -->
                  <label class="nonhuman-flag" @click.stop>
                    <input type="checkbox" :checked="!!(c.is_non_human ?? c.isNonHuman)" @change="toggleCharNonHuman(c, $event)" />
                    <span>非人角色</span>
                  </label>
                </div>
                <div class="asset-foot">
                  <span :class="['dot', (c.image_url || c.imageUrl) && 'ok', isPendingCharImage(c.id) && 'pending']" />
                  <span class="dim" style="font-size:10px">{{ (c.image_url || c.imageUrl) ? '已生成' : (isPendingCharImage(c.id) ? '生成中' : '待生成') }}</span>
                  <!-- ★ msg-20261210-043: 本集不出镜 / 档案明写脸不可见 ⇒ 不提供生图入口
                       (已生成的图仍显示, 只在下面标注『本集不出镜』) -->
                  <button
                    v-if="canGenCharImages(c)"
                    class="btn btn-sm ml-auto"
                    :disabled="isPendingCharImage(c.id)"
                    @click="genCharImg(c.id)"
                  >{{ isPendingCharImage(c.id) ? '生成中' : ((c.image_url || c.imageUrl) ? '重新生成' : '生成') }}</button>
                  <span v-else class="dim" style="font-size:10px;margin-left:auto">本集不出镜</span>
                </div>
                <!-- ★ msg-20261210-042: 面部三视图 —— 独立一张 (脸占满 768px ⇒ 解决跨镜脸漂)
                     · 手动点触发, 一次只处理该角色 (用户 2026-12-10 拍板: 不做自动触发 / 不做批量)
                     · 生成时以该角色的全身三视图为参考 ⇒ 保证是同一个人 -->
                <div class="asset-prompt-row">
                  <!-- ★ msg-20261210-043: 同上 —— 本集不出镜 / 脸不可见 ⇒ 不提供面部三视图入口 -->
                  <button
                    v-if="canGenCharImages(c)"
                    class="btn btn-sm btn-ghost"
                    :disabled="isPendingCharFaceSheet(c.id)"
                    @click.stop="genCharFaceSheet(c.id)"
                  >{{ isPendingCharFaceSheet(c.id) ? '面部三视图生成中…' : ((c.face_image_url || c.faceImageUrl) ? '重新生成面部三视图' : '生成面部三视图') }}</button>
                  <span v-if="c.face_image_url || c.faceImageUrl" class="dim" style="font-size:10px">面部三视图已生成</span>
                </div>
                <!-- ★ msg-20261208-038: 每个图片下方加一行按钮 —— 查看 / 编辑这张图的 prompt -->
                <div class="asset-prompt-row">
                  <button class="btn btn-sm btn-ghost" @click.stop="openPromptModal('character', c.id, c.name, 'view')">查看 prompt</button>
                  <button class="btn btn-sm btn-ghost" @click.stop="openPromptModal('character', c.id, c.name, 'edit')">编辑 prompt</button>
                  <!-- ★ msg-20261214-012 (AC1): 删除角色入口（软删: 只写 deleted_at, 数据保留可恢复）
                       · 011 落地了『新增角色条目』但界面没有删除入口 ⇒ 用户建错/不满意时没有自救手段。 -->
                  <button class="btn btn-sm btn-ghost" style="margin-left:auto" @click.stop="askDeleteChar(c)">删除</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Sub: Scenes -->
          <div v-else-if="prodTab === 'scenes'" class="prod-content">
            <div class="prod-section-bar">
              <span class="dim" style="font-size:12px">{{  scenes?.length ?? 0  }} 个场景</span>
              <button class="btn btn-sm model-btn" @click="modelPopoverTab = modelPopoverTab === 'scenes' ? null : 'scenes'" :title="'切换图片模型: ' + currentModelLabel">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                {{ currentModelLabel }}
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              <span v-if="imageConfigIds['scenes']" class="tag" style="font-size:10px">自定义</span>
              <span v-else class="tag" style="font-size:10px;color:var(--text-3)">{{ imageDefaultTag }}</span>
              <div class="ml-auto flex gap-1">
                <!-- ★ msg-20261206-022: 同类批量互斥 —— 本类批量进行中时【置灰】+ 文案显示『批量生成中…』
                     (角色/场景/道具 三类各锁各的, 互不误锁; 批次结束(成功或失败)立刻恢复可点) -->
                <button class="btn btn-sm" :disabled="!canStartBatchImage(batchImageStates, 'scene')" @click="guardBatchAction(batchSceneImages)">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                  {{ batchImageButtonLabel(batchImageStates.scene) }}
                </button>
              </div>
            </div>
            <div class="asset-grid" :class="{ 'is-portrait': isPortraitPreview }">
              <div v-for="s in scenes" :key="s.id" class="card asset-card">
                <div class="asset-cover wide" :style="assetCoverStyle">
                  <img
                    v-if="s.image_url || s.imageUrl"
                    :src="'/' + (s.image_url || s.imageUrl)"
                    class="previewable-image"
                    @click.stop="openImageViewer('/' + (s.image_url || s.imageUrl), `${s.location} 场景图`)"
                  />
                  <div v-else class="asset-cover-empty">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                  </div>
                  <span class="asset-cover-badge" :class="(s.image_url || s.imageUrl) ? 'is-ready' : (isPendingSceneImage(s.id) ? 'is-pending' : '')">{{ (s.image_url || s.imageUrl) ? '已生成' : (isPendingSceneImage(s.id) ? '生成中' : '待生成') }}</span>
                </div>
                <div class="asset-body">
                  <div class="asset-name">{{ s.location }}</div>
                  <div class="asset-meta dim">{{ s.time || '—' }}</div>
                </div>
                <div class="asset-foot">
                  <span :class="['dot', (s.image_url || s.imageUrl) && 'ok', isPendingSceneImage(s.id) && 'pending']" />
                  <span class="dim" style="font-size:10px">{{ (s.image_url || s.imageUrl) ? '已生成' : (isPendingSceneImage(s.id) ? '生成中' : '待生成') }}</span>
                  <button class="btn btn-sm ml-auto" :disabled="isPendingSceneImage(s.id)" @click="genSceneImg(s.id)">{{ isPendingSceneImage(s.id) ? '生成中' : ((s.image_url || s.imageUrl) ? '重新生成' : '生成') }}</button>
                </div>
                <!-- ★ msg-20261208-038: 每个图片下方加一行按钮 —— 查看 / 编辑这张图的 prompt -->
                <div class="asset-prompt-row">
                  <button class="btn btn-sm btn-ghost" @click.stop="openPromptModal('scene', s.id, s.location, 'view')">查看 prompt</button>
                  <button class="btn btn-sm btn-ghost" @click.stop="openPromptModal('scene', s.id, s.location, 'edit')">编辑 prompt</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Sub: Props -->
          <div v-else-if="prodTab === 'props'" class="prod-content">
            <div class="prod-section-bar">
              <span class="dim" style="font-size:12px">{{  keyProps?.length ?? 0  }} 个道具</span>
              <button class="btn btn-sm model-btn" @click="modelPopoverTab = modelPopoverTab === 'props' ? null : 'props'" :title="'切换图片模型: ' + currentModelLabel">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                {{ currentModelLabel }}
                <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="6 9 12 15 18 9"/></svg>
              </button>
              <span v-if="imageConfigIds['props']" class="tag" style="font-size:10px">自定义</span>
              <span v-else class="tag" style="font-size:10px;color:var(--text-3)">{{ imageDefaultTag }}</span>
              <div class="ml-auto flex gap-1">
                <!-- ★ msg-20261206-022: 同类批量互斥 —— 本类批量进行中时【置灰】+ 文案显示『批量生成中…』
                     (角色/场景/道具 三类各锁各的, 互不误锁; 批次结束(成功或失败)立刻恢复可点) -->
                <button class="btn btn-sm" :disabled="!canStartBatchImage(batchImageStates, 'prop')" @click="guardBatchAction(batchPropImages)">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                  {{ batchImageButtonLabel(batchImageStates.prop) }}
                </button>
              </div>
            </div>
            <div v-if="!keyProps?.length" class="step-empty" style="min-height:160px">
              <div class="empty-title">当前没有关键道具</div>
              <div class="empty-desc">先在提取页让 AI 提取关键道具，这里会出现道具卡片供生成参考图。</div>
            </div>
            <div class="asset-grid" v-else :class="{ 'is-portrait': isPortraitPreview }">
              <div v-for="p in keyProps" :key="p.id" class="card asset-card">
                <div class="asset-cover" :style="assetCoverStyle">
                  <img
                    v-if="p.image_url || p.imageUrl"
                    :src="'/' + (p.image_url || p.imageUrl)"
                    class="previewable-image"
                    @click.stop="openImageViewer('/' + (p.image_url || p.imageUrl), `${p.name} 道具图`)"
                  />
                  <div v-else class="asset-cover-empty">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M20 7H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2z"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/></svg>
                  </div>
                  <span class="asset-cover-badge" :class="(p.image_url || p.imageUrl) ? 'is-ready' : (isPendingPropImage(p.id) ? 'is-pending' : '')">{{ (p.image_url || p.imageUrl) ? '已生成' : (isPendingPropImage(p.id) ? '生成中' : '待生成') }}</span>
                </div>
                <div class="asset-body">
                  <div class="asset-name">{{ p.name }}</div>
                  <div class="asset-meta dim">{{ p.narrative_role || '道具' }}</div>
                </div>
                <div class="asset-foot">
                  <span :class="['dot', (p.image_url || p.imageUrl) && 'ok', isPendingPropImage(p.id) && 'pending']" />
                  <span class="dim" style="font-size:10px">{{ (p.image_url || p.imageUrl) ? '已生成' : (isPendingPropImage(p.id) ? '生成中' : '待生成') }}</span>
                  <button class="btn btn-sm ml-auto" :disabled="isPendingPropImage(p.id)" @click="genPropImg(p.id)">{{ isPendingPropImage(p.id) ? '生成中' : ((p.image_url || p.imageUrl) ? '重新生成' : '生成') }}</button>
                </div>
                <!-- ★ msg-20261208-038: 每个图片下方加一行按钮 —— 查看 / 编辑这张图的 prompt -->
                <div class="asset-prompt-row">
                  <button class="btn btn-sm btn-ghost" @click.stop="openPromptModal('prop', p.id, p.name, 'view')">查看 prompt</button>
                  <button class="btn btn-sm btn-ghost" @click.stop="openPromptModal('prop', p.id, p.name, 'edit')">编辑 prompt</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Sub: Dubbing -->
          <div v-else-if="prodTab === 'dubbing'" class="prod-content">
            <div class="prod-section-bar">
              <span class="dim" style="font-size:12px">{{ ttsEligibleCount }} 条可生成配音</span>
              <span class="tag mono">{{ ttsGeneratedCount }}/{{ ttsEligibleCount }} 已生成</span>
              <span class="tag">{{ lockedAudioConfigLabel }}</span>
              <div class="ml-auto flex gap-1">
                <button class="btn btn-sm" :disabled="(pendingTTSIds?.length ?? 0) > 0" @click="guardBatchAction(batchShotTTS)">
                  <Loader2 v-if="pendingTTSIds?.length > 0" :size="11" class="animate-spin" />
                  <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>
                  {{  pendingTTSIds?.length ?? 0 > 0 ? '生成中…' : '批量生成'  }}
                </button>
                <!-- ★ Sprint 54 (PM msg-20261118-215): 批量重新生成【已有】配音 (与『批量生成』并存, 语义不同) -->
                <button
                  class="btn btn-sm"
                  :disabled="(pendingTTSIds?.length ?? 0) > 0"
                  title="重新生成【所有有台词的镜】的配音 (会覆盖已有音频)"
                  @click="guardBatchAction(onBatchRegenerateTTS)"
                >
                  <Loader2 v-if="pendingTTSIds?.length > 0" :size="11" class="animate-spin" />
                  <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/></svg>
                  {{  pendingTTSIds?.length ?? 0 > 0 ? '生成中…' : '批量重新生成'  }}
                </button>
              </div>
            </div>

            <!-- ★ Sprint 41 T4 (PM msg-20261113-175): 批量配音的失败明细 + 只重试失败的 -->
            <div v-if="batchTTSFailures.length" class="batch-shot-failures" style="margin-top:8px">
              <div class="dim" style="font-size:11px; margin-bottom:4px">
                {{ batchTTSFailures.length }} 条配音失败 ——
                <span class="dim">『provider 临时错误』等一会儿再点重试; 『provider 报错』看原始错误</span>
              </div>
              <div v-for="f in batchTTSFailures" :key="f.storyboardId" class="batch-shot-failure">
                #{{ f.shotNumber }} — {{ f.reason }}<span v-if="f.detail">（{{ f.detail }}）</span>
              </div>
              <button class="btn btn-sm" style="margin-top:6px" @click="guardBatchAction(batchShotTTS, { retryFailures: true })">
                只重试失败的 {{ batchTTSFailures.length }} 条
              </button>
            </div>

            <div v-if="!ttsEligibleCount" class="step-empty" style="min-height:260px">
              <div class="empty-visual">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>
              </div>
              <div class="empty-title">当前没有可生成的配音</div>
              <div class="empty-desc">
                先在分镜里填写「角色名：台词」或「旁白：文案」，这里就会出现待生成的语音镜头。
                <br />
                <span class="dim">如果整集都是 0 条：多半是【剧本里没有「角色：台词」行】—— 回「AI 改写」步骤点【格式化（不改原文）】把叙述转成台词行，再重跑拆解。</span>
              </div>
            </div>

            <div v-else class="dub-grid">
                <div v-for="(sb, i) in sbs.filter(hasDialogue)" :key="sb.id" class="card dub-card">
                  <div class="dub-head">
                    <div class="dub-copy">
                    <div class="dub-title">
                      <span class="frame-num">#{{ String(sb.storyboard_number || sb.storyboardNumber || i + 1).padStart(2, '0') }}</span>
                      <span class="frame-badge">{{ getDialogueSpeaker(sb) }}</span>
                    </div>
                    <div class="dub-desc">{{ getDialogueText(sb) || '未填写文本' }}<span v-if="getDialogueLineCount(sb) > 1" class="tag tag-info" style="margin-left:6px">{{ getDialogueLineCount(sb) }} 段</span></div>
                    </div>
                    <span class="tag" :class="hasTTS(sb) ? 'tag-success' : ''">{{ hasTTS(sb) ? '已生成' : '待生成' }}</span>
                    <!-- ★ Sprint 54 T2: 批量(重新)生成失败的镜要标出来 ——
                         后端失败时不写 DB → 页面还显示着旧音频 → 别让用户以为已经是新的 -->
                    <span
                      v-if="isBatchTTSFailed(sb.id)"
                      class="tag tag-failed"
                      :title="batchTTSFailureMode(sb.id) === 'regenerate' ? '这镜【重新生成失败】, 现在播的还是旧音频 (可点上面的『只重试失败的 N 条』)' : '这镜【生成失败】, 没有音频'"
                    >{{ batchTTSFailureMode(sb.id) === 'regenerate' ? '重生成失败' : '生成失败' }}</span>
                    <!-- ★ msg-20261208-030 (AC2): 说话人没角色行/没配音色 → 用了同平台兜底音色 (要说清楚) -->
                    <span
                      v-if="hasTTSVoiceFallback(sb)"
                      class="tag tag-warning"
                      :title="ttsVoiceFallbackReason(sb)"
                    >兜底音色</span>
                    <!-- ★ Sprint 51 T3: 音高异常提示 (只在真的有异常镜时出现, 没有异常不加任何东西) -->
                    <span
                      v-if="getPitchAnomalyInfo(sb).anomaly"
                      class="tag tag-warning"
                      :title="'实测基频 ' + Math.round(getPitchAnomalyInfo(sb).f0Hz) + 'Hz 偏高 (自动重试 ' + getPitchAnomalyInfo(sb).retries + ' 次仍偏高) —— 建议试听, 不满意就手动重新生成'"
                    >音高异常</span>
                  </div>
                <div class="dub-meta">
                  <span class="dim">{{ sb.shot_type || sb.shotType || '未设景别' }}</span>
                  <span class="dim">{{ sb.duration || 10 }}s</span>
                  <span class="dim">{{ sb.location || '未设地点' }}</span>
                </div>
                <div class="dub-foot">
                <div v-if="hasTTS(sb) && getTTSSegments(sb)" class="dub-segments" :title="getTTSSegmentsTooltip(sb)">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
                  <span class="dub-segments-count">{{  getTTSSegments(sb).length ?? 0  }} 段对白</span>
                  <span class="dub-segments-list">{{ getTTSSegments(sb).map(s => s.speaker).join(' / ') }}</span>
                  <!-- ★ msg-20260730-027: 台词按【音色语种】翻译过 ⇒ 标出译语种（悬停 tooltip 里看得到 原文 → 译文） -->
                  <span v-if="getTTSTranslationInfo(sb).translated" class="dub-segments-translated">已译{{ getTTSTranslationInfo(sb).languages.join('/') }}</span>
                </div>
                <audio v-if="hasTTS(sb)" :src="'/' + getTTSUrl(sb)" controls preload="none" class="dub-audio" />
                  <!-- ★ msg-20261208-030 (AC2): 生成失败时把【可读原因】留在卡片上, 不只剩『尚未生成语音文件』 -->
                  <div v-else-if="getShotTTSFailure(sb.id)" class="dub-fail-reason" style="font-size:12px">
                    <span class="tag tag-failed">{{ getShotTTSFailure(sb.id).label }}</span>
                    <span>{{ getShotTTSFailure(sb.id).reason }}</span>
                  </div>
                  <div v-else class="dim" style="font-size:12px">尚未生成语音文件</div>
                  <button class="btn btn-sm ml-auto" :disabled="isPendingTTS(sb.id)" @click="openEditDialog(sb)" title="手动编辑台词 (多角色请分行)">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/></svg>
                    编辑台词
                  </button>
                  <button class="btn btn-sm" :disabled="isPendingTTS(sb.id)" @click="genShotTTS(sb)">
                    <Loader2 v-if="isPendingTTS(sb.id)" :size="11" class="animate-spin" />
                    {{ isPendingTTS(sb.id) ? '生成中…' : (hasTTS(sb) ? '重新生成' : '生成配音') }}
                  </button>
                </div>
              </div>
            </div>

          </div>

          <!-- Sub: Shots -->
          <div v-else-if="prodTab === 'shots'" class="prod-content">
            <div class="prod-section-bar">
              <span class="dim" style="font-size:12px">{{  sbs?.length ?? 0  }} 个镜头</span>
              <!-- ★ msg-20261223-001: 弹窗关掉后, 批量视频的提交进度在这里可见 -->
              <span v-if="batchVideoProgress" class="tag tag-accent" style="font-size:11px">
                批量视频提交中 {{ batchVideoProgress.submitted }}/{{ batchVideoProgress.total }}
              </span>
              <!-- ★ msg-20261207-024 组 B: 按当前剧集画风重刷本集全片 image_prompt (零扣费: 只改提示词, 不生图) -->
              <button
                class="btn btn-sm"
                :disabled="refreshingImagePrompts || !sbs?.length"
                :title="'按当前剧集画风重刷本集全部镜头的 image_prompt —— 只更新提示词 (不扣费); 要看到新画风还需重新生图 (扣费)'"
                @click="refreshImagePrompts"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 3v6h-6"/></svg>
                {{ refreshingImagePrompts ? '重刷中…' : '按画风重刷提示词' }}
              </button>
              <!-- ★ msg-20261207-024 组 C: 按这个剧本推荐画风 (只调文本模型; ★ 推荐只展示, 必须人点选才写入) -->
              <button
                class="btn btn-sm"
                :disabled="recommendingStyle || !epId"
                :title="'读这一集的剧本 → 推荐 3~5 种画风 (只给建议, 不会自动改剧集画风)'"
                @click="recommendStyle"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 2.1 5.4L19.5 10l-5.4 1.6L12 17l-2.1-5.4L4.5 10l5.4-1.6z"/></svg>
                {{ recommendingStyle ? '推荐中…' : '按剧本推荐画风' }}
              </button>
              <span class="tag mono">{{  shotImgCount  }}/{{  sbs?.length ?? 0  }} 已有帧图</span>
              <button class="btn btn-sm model-btn" @click="modelPopoverTab = modelPopoverTab === 'shots' ? null : 'shots'" :title="'切换图片模型: ' + currentModelLabel">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06-.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                {{ currentModelLabel }}
              </button>
              <span v-if="imageConfigIds['shots']" class="tag" style="font-size:10px">自定义</span>
              <div class="ml-auto flex gap-1">
                <BaseSelect v-model="frameMode" :options="frameModeOptions" placeholder="帧模式" searchable style="width:100px" />
                <!-- ★ Sprint 38 (PM msg-20261110-164): 批量生成首尾帧 ——
                     按 scene 分链调度: 同 scene 内严格串行 (每镜都拿得到同场景上一镜 (已跳过过渡镜) 的尾帧), scene 间并行;
                     实际并发 = min(scene 数, 上限) -->
                <BaseSelect v-model="batchConcurrencyModel" :options="batchShotConcurrencyOptions" placeholder="并发" searchable style="width:78px" />
                <button
                  class="btn btn-sm"
                  :disabled="batchShotRunning"
                  :title="'批量生成当前集全部镜的首尾帧 (同 scene 内串行保证接力图, 不同 scene 并行)'"
                  @click="runFullBatch()"
                >
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                  {{ batchShotRunning && batchShotRunScope && !batchShotRunScope.scoped ? `批量生成中 ${batchShotDone}/${batchShotTotal}` : '批量生成首尾帧' }}
                </button>
                <!-- ★ qa-20261130-003: 勾选非空时 → 主按钮旁提示 (勾选只对『选中镜』按钮生效, 这个按钮仍跑全集) -->
                <span v-if="batchShotSelectedCount && !batchShotRunning" class="batch-shot-hint">
                  ★ 已勾选 {{ batchShotSelectedCount }} 个镜 —— 勾选只对『批量生成选中镜首尾帧』生效; 点这个按钮仍会跑全集
                </span>
                <!-- ★ msg-20261130-004: 勾选范围批量 —— 只给【勾选的镜】生成首尾帧 (其余镜一个请求都不发) -->
                <button
                  class="btn btn-sm"
                  :disabled="!sbs?.length"
                  title="勾选全部分镜"
                  @click="selectAllBatchShots"
                >全选</button>
                <button
                  class="btn btn-sm"
                  :disabled="!batchShotSelectedCount"
                  title="清空勾选"
                  @click="clearBatchShotSelection"
                >清空</button>
                <div class="batch-shot-picker">
                  <button
                    class="btn btn-sm"
                    :disabled="batchShotRunning || !batchShotSelectedCount"
                    :title="'只给勾选的 ' + batchShotSelectedCount + ' 个镜生成首尾帧 (同 scene 内串行保证接力图, 不同 scene 并行)'"
                    @click="batchScopeMenuOpen = !batchScopeMenuOpen"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                    {{ batchShotRunning && batchShotRunScope && batchShotRunScope.scoped ? '选中镜生成中…' : `批量生成选中镜首尾帧 (${batchShotSelectedCount})` }}
                  </button>
                  <div v-if="batchScopeMenuOpen" class="batch-shot-menu">
                    <button type="button" class="batch-shot-menu-item" @click="runSelectedBatch('missing')">
                      <span class="batch-shot-menu-title">仅补缺失的 (默认)</span>
                      <span class="batch-shot-menu-desc">已有帧的镜不重复生成, 不重复扣费</span>
                    </button>
                    <button type="button" class="batch-shot-menu-item" @click="runSelectedBatch('overwrite')">
                      <span class="batch-shot-menu-title">重新生成选中镜 (覆盖已有帧)</span>
                      <span class="batch-shot-menu-desc">已存在的帧会被覆盖重做 (会提交请求)</span>
                    </button>
                  </div>
                </div>
                <button v-if="gridImagePath" class="btn btn-sm" @click="reopenGridPreview">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>
                  查看当前宫格图
                </button>
                <button class="btn btn-primary btn-sm" @click="openGridTool">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                  宫格图工具
                </button>
              </div>
            </div>

            <!-- ★ Sprint 38: 批量进度 + 失败明细 (PM T3) -->
            <div v-if="batchShotRunning || batchShotFailures.length" class="batch-shot-bar">
              <span class="dim" style="font-size:11px">
                {{ batchShotScopeLabel }} · {{ batchShotDone }}/{{ batchShotTotal }} 已完成
                <template v-if="batchShotCurrent.length">· 在跑: {{ batchShotCurrent.join('、') }}</template>
                <!-- ★ msg-20261222-018: 分开显示 —— 真失败 vs 因依赖跳过（后者不是错误, 补齐上一张会自动接上） -->
                <template v-if="batchShotRealFailures.length">· {{ batchShotRealFailures.length }} 张失败</template>
                <template v-if="batchShotSkipped.length">· {{ batchShotSkipped.length }} 张因依赖跳过</template>
              </span>
              <button v-if="batchShotRunning" class="btn btn-sm" @click="interruptBatchShotFrames">中断</button>
              <button v-else class="btn btn-sm" @click="guardBatchAction(batchShotFrames, { retryFailures: true })">重试未完成的 {{ batchShotFailures.length }} 张</button>
            </div>
            <!-- ★ msg-20261130-004: 勾选范围运行的摘要 (跑了几张 / 跳过了什么 / 为什么) -->
            <div v-if="batchShotSummary" class="batch-shot-summary">{{ batchShotSummary }}</div>
            <div v-if="!batchShotRunning && batchShotFailures.length" class="batch-shot-failures">
              <div v-for="f in batchShotFailures" :key="f.storyboardId + ':' + f.frameType" class="batch-shot-failure">
                #{{ f.shotNumber }} {{ f.frameType === 'first_frame' ? '首帧' : '尾帧' }} — {{ f.reason }}<span v-if="f.detail">（{{ f.detail }}）</span>
              </div>
              <div class="dim" style="font-size:11px; margin-top:4px">
                『provider 临时错误』是上游在抖 —— 等一会儿点上面的『重试失败的 N 张』就行;
                『依赖没就绪』要先补上一张的帧, 那一张好了后面自动接上。
              </div>
            </div>

            <div v-if="gridHistory?.length" class="grid-history-panel">
              <div v-if="gridImagePath" class="latest-grid-strip">
                <button class="latest-grid-strip-thumb" @click="openImageViewer('/' + gridImagePath, '当前宫格图')">
                  <img :src="'/' + gridImagePath" class="previewable-image" />
                </button>
                <div class="latest-grid-strip-copy">
                  <div class="latest-grid-strip-head">
                    <span class="tag mono">{{ gridActualLayout.rows }}x{{ gridActualLayout.cols }}</span>
                    <span class="tag" v-if="gridRecoveredMode">{{ gridRecoveredMode }}</span>
                  </div>
                  <div class="latest-grid-strip-title">当前宫格图</div>
                  <div class="latest-grid-strip-meta">
                    <span v-if="gridRecoveredAt">{{ gridRecoveredAt }}</span>
                    <span>可继续切割并分配</span>
                  </div>
                </div>
                <div class="latest-grid-strip-actions">
                  <button class="btn btn-sm" @click="reopenGridPreview">预览</button>
                  <button class="btn btn-primary btn-sm" @click="continueGridSplit">继续切割</button>
                </div>
              </div>
              <div class="grid-history-head">
                <div>
                  <div class="grid-history-title">历史宫格图</div>
                  <div class="grid-history-subtitle">按需展开切换不同宫格图，不默认占用第一屏</div>
                </div>
                <button class="btn btn-sm" @click="showAllGridHistory = !showAllGridHistory">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline :points="showAllGridHistory ? '18 15 12 9 6 15' : '6 9 12 15 18 9'"/></svg>
                  {{ showAllGridHistory ? '收起历史宫格图' : `展开全部 (${gridHistory?.length ?? 0})` }}
                </button>
              </div>
              <div v-if="showAllGridHistory" class="grid-history-list">
                <button
                  v-for="item in gridHistory"
                  :key="item.id"
                  :class="['grid-history-item', { active: item.localPath === gridImagePath }]"
                  @click="selectGridHistory(item)"
                >
                  <div class="grid-history-thumb">
                    <img :src="'/' + item.localPath" class="previewable-image" />
                  </div>
                  <div class="grid-history-copy">
                    <div class="grid-history-tags">
                      <span class="tag mono">#{{ item.id }}</span>
                      <span class="tag mono">{{ item.layout.rows }}x{{ item.layout.cols }}</span>
                      <span class="tag">{{ item.modeLabel }}</span>
                    </div>
                    <div class="grid-history-meta">{{ item.createdAtLabel }}</div>
                  </div>
                </button>
              </div>
            </div>

            <div class="frame-scroll">
              <div class="frame-grid">
                <div v-for="(sb, i) in sbs" :key="sb.id"
                  :class="['frame-row', 'card', { active: selectedSb?.id === sb.id }]"
                  @click="selectedSb = sb">
                  <!-- ★ msg-20261130-004: 勾选框 —— 只影响【批量生成范围】;
                       @click.stop 保证点勾选框【不会】改这一行的『选中镜』状态 (AC1) -->
                  <input
                    type="checkbox"
                    class="frame-pick-box"
                    :checked="batchShotSelectedIds.includes(sb.id)"
                    :aria-label="'勾选镜 #' + String(i + 1).padStart(2, '0')"
                    @click.stop
                    @change="toggleBatchShotSelection(sb.id)"
                  />
                  <!-- Info: number + type + desc -->
                  <div class="frame-info">
                    <div class="frame-top">
                      <span class="frame-num">#{{ String(i+1).padStart(2,'0') }}</span>
                      <span class="frame-badge">{{ sb.shot_type || sb.shotType || '—' }}</span>
                      <span v-if="intentionField(sb, 'function')" class="intention-badge" :title="intentionField(sb, 'intention') || ''">
                        {{ intentionField(sb, 'function') }}
                      </span>
                      <button
                        v-if="hasEvalScores(sb)"
                        type="button"
                        :class="['eval-chip', 'tone-' + evalTone(evalAverage(sb))]"
                        :title="`最近评估：${evalAverage(sb)?.toFixed(1)}/10`"
                        @click.stop="selectedSb = sb"
                      >
                        <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polygon points="12 2 15 8.5 22 9.3 17 14 18.2 21 12 17.8 5.8 21 7 14 2 9.3 9 8.5 12 2"/></svg>
                        {{ evalAverage(sb)?.toFixed(1) }}
                      </button>
                      <button
                        v-else-if="sb.first_frame_image || sb.firstFrameImage"
                        type="button"
                        class="eval-chip eval-chip-empty"
                        title="对该镜头进行质量评估"
                        :disabled="evaluatingId === sb.id"
                        @click.stop="evaluateStoryboard(sb)"
                      >
                        <Loader2 v-if="evaluatingId === sb.id" :size="9" class="animate-spin" />
                        <svg v-else width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="12 2 15 8.5 22 9.3 17 14 18.2 21 12 17.8 5.8 21 7 14 2 9.3 9 8.5 12 2"/></svg>
                        {{ evaluatingId === sb.id ? '评估中' : '评估' }}
                      </button>
                      <span
                        v-if="eventCount(sb) > 0"
                        :class="['density-dot', 'tone-' + eventDensityTone(eventDensity(sb))]"
                        :title="`事件密度：${eventDensity(sb)} (${eventCount(sb)} 个独立事件)`"
                      >
                        {{ eventCount(sb) }}
                      </span>
                      <span
                        v-if="safetyFlagged(sb)"
                        class="safety-warn-icon"
                        :title="`安全检查：检测到 ${safetyNotes(sb)?.length ?? 0} 处可能涉及商标/版权/名人，已自动改写`"
                        @click.stop="selectedSb = sb"
                      >
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/>
                          <line x1="12" y1="9" x2="12" y2="13"/>
                          <line x1="12" y1="17" x2="12.01" y2="17"/>
                        </svg>
                      </span>
                    </div>
                    <div class="frame-desc">{{ sb.description || sb.title || '—' }}</div>
                    <div class="frame-meta">
                      <!-- ★ Sprint 33 T7 (PM msg-20261103-140): 过渡镜标记 ——
                           用户一眼看出哪些镜是【垫的】(接缝处的桥镜), 也方便对上『总觉得多了几个镜』 -->
                      <span
                        v-if="isTransitionShot(sb)"
                        class="tag transition-tag"
                        :title="transitionKindOf(sb) === 'space'
                          ? '过渡镜 · 空间切换 (一个镜头内完成从旧空间到新空间的切换)'
                          : (transitionKindOf(sb) === 'character_entry'
                            ? '过渡镜 · 人物入场 (一个镜头内完成人物入画)'
                            : '过渡镜 (一个镜头内完成状态切换)')"
                      >过渡镜{{ transitionKindOf(sb) === 'space' ? '·空间' : (transitionKindOf(sb) === 'character_entry' ? '·入场' : '') }}</span>
                      <span :class="['dot', getFirstFrame(sb) && 'ok', isPendingShotFrame(sb.id, 'first_frame') && 'pending']" />
                      <span class="dim" style="font-size:11px">首帧</span>
                      <!-- ★ msg-20261203-003: 过渡镜只展示首帧一张 (它的尾帧 = 后一镜首帧, 自动桥接) -->
                      <span v-if="frameMode === 'first_last' && showShotTailCell(sb)" style="display:flex;align-items:center;gap:4px">
                        <span :class="['dot', getLastFrame(sb) && 'ok', isPendingShotFrame(sb.id, 'last_frame') && 'pending']" />
                        <span class="dim" style="font-size:11px">尾帧</span>
                      </span>
                      <!-- ★ Sprint 30 Task B: 本镜关联道具 (道具图只在生图时被消费 → 入口放【镜头图片】页) -->
                      <button
                        class="btn btn-sm prop-assign-btn"
                        :class="{ 'has-props': propIdsOf(sb).length }"
                        :title="'为本镜关联道具图 (生成首帧/尾帧时会作为参考图)'"
                        @click.stop="openPropAssign(sb)"
                      >
                        <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96L12 12.01l8.73-5.05M12 22.08V12"/></svg>
                        {{ propIdsOf(sb).length ? `道具 ×${propIdsOf(sb).length}` : '关联道具' }}
                      </button>
                      <!-- ★ msg-20261210-041: 本镜关联【场景名称】标签 —— 用户拍板: 只显示文字
                           (不做缩略图 / 弹窗 / 可点击筛选); 无场景的镜不显示 -->
                      <span
                        v-if="sceneNameOf(sb)"
                        class="scene-chip"
                        :title="'本镜关联场景: ' + sceneNameOf(sb)"
                      >{{ sceneNameOf(sb) }}</span>
                    </div>
                    <!-- 已关联的道具名 (用户一眼看出哪些镜配过道具) -->
                    <div v-if="propIdsOf(sb).length" class="prop-tags">
                      <span v-for="pid in propIdsOf(sb)" :key="pid" class="prop-tag">{{ propName(pid) }}</span>
                    </div>
                  </div>
                  <!-- Thumbnails -->
                  <div class="frame-thumbs">
                    <div class="frame-thumb-wrap">
                      <div class="frame-thumb" :style="{ aspectRatio: previewAspectCss }" :class="{ 'frame-thumb-pending': isPendingShotFrame(sb.id, 'first_frame'), 'is-portrait': isPortraitPreview }" @click.stop="!isPendingShotFrame(sb.id, 'first_frame') && genShotFrame(sb, 'first_frame')">
                        <img
                          v-if="getFirstFrame(sb)"
                          :src="'/' + getFirstFrame(sb)"
                          class="previewable-image"
                          @click.stop="openImageViewer('/' + getFirstFrame(sb), `镜头 #${String(i + 1).padStart(2, '0')} 首帧`)"
                        />
                        <div v-else class="frame-thumb-empty">
                          <Loader2 v-if="isPendingShotFrame(sb.id, 'first_frame')" :size="14" class="animate-spin" />
                          <svg v-else width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                        </div>
                        <!-- 已有图 + pending 时加蒙层, 让用户看到「正在重新生成」 -->
                        <div v-if="isPendingShotFrame(sb.id, 'first_frame') && getFirstFrame(sb)" class="frame-thumb-overlay">
                          <Loader2 :size="22" class="animate-spin" />
                          <span>重新生成中…</span>
                        </div>
                        <span v-if="getFirstFrame(sb) && !isPendingShotFrame(sb.id, 'first_frame')" class="frame-re">
                          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
                        </span>
                      </div>
                      <span class="frame-thumb-label">{{ isPendingShotFrame(sb.id, 'first_frame') ? '首帧生成中' : '首帧' }}</span>
                    </div>
                    <div v-if="frameMode === 'first_last' && showShotTailCell(sb)" class="frame-thumb-wrap">
                      <div class="frame-thumb" :style="{ aspectRatio: previewAspectCss }" :class="{ 'frame-thumb-pending': isPendingShotFrame(sb.id, 'last_frame'), 'is-portrait': isPortraitPreview }" @click.stop="!isPendingShotFrame(sb.id, 'last_frame') && genShotFrame(sb, 'last_frame')">
                        <img
                          v-if="getLastFrame(sb)"
                          :src="'/' + getLastFrame(sb)"
                          class="previewable-image"
                          @click.stop="openImageViewer('/' + getLastFrame(sb), `镜头 #${String(i + 1).padStart(2, '0')} 尾帧`)"
                        />
                        <div v-else class="frame-thumb-empty">
                          <Loader2 v-if="isPendingShotFrame(sb.id, 'last_frame')" :size="14" class="animate-spin" />
                          <svg v-else width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
                        </div>
                        <!-- 已有图 + pending 时加蒙层 -->
                        <div v-if="isPendingShotFrame(sb.id, 'last_frame') && getLastFrame(sb)" class="frame-thumb-overlay">
                          <Loader2 :size="22" class="animate-spin" />
                          <span>重新生成中…</span>
                        </div>
                        <span v-if="getLastFrame(sb) && !isPendingShotFrame(sb.id, 'last_frame')" class="frame-re">
                          <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
                        </span>
                      </div>
                      <span class="frame-thumb-label">{{ isPendingShotFrame(sb.id, 'last_frame') ? '尾帧生成中' : '尾帧' }}</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <!-- Grid Tool Dialog -->
            <div v-if="gridDialog" class="overlay" @click.self="gridDialog = false">
              <div class="card grid-tool">
                <div class="grid-tool-head">
                  <span style="font-size:15px;font-weight:600;font-family:var(--font-display)">宫格图工具</span>
                  <button class="btn btn-ghost btn-icon ml-auto" @click="gridDialog = false">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                  </button>
                </div>

                <!-- Step 0: Config -->
                <div v-if="gridStep === 0" class="grid-tool-body">
                  <div class="grid-mode-tabs">
                    <button v-for="m in gridModes" :key="m.id"
                      :class="['grid-mode-tab', { active: gridMode === m.id }]"
                      @click="gridMode = m.id; gridSelected = []; gridSingleTarget = null; gridAssignmentsState = []">
                      <span style="font-weight:600">{{ m.label }}</span>
                      <span class="dim" style="font-size:11px">{{ m.desc }}</span>
                    </button>
                  </div>

                  <div class="grid-config">
                    <label class="field" style="flex:0 0 auto" v-if="gridMode !== 'multi_ref'">
                      <span class="field-label">宫格</span>
                      <BaseSelect v-model="gridLayout" :options="gridLayoutOptions" placeholder="宫格" style="width:90px" />
                    </label>
                    <div class="field" style="flex:1">
                      <span class="field-label">
                        {{ gridMode === 'multi_ref' ? '选择目标镜头' : '选择镜头' }}
                        <span class="dim" v-if="gridMode !== 'multi_ref'">(已选 {{  gridSelected?.length ?? 0  }})</span>
                      </span>
                    </div>
                    <div style="align-self:flex-end" v-if="gridMode !== 'multi_ref'">
                      <button class="btn btn-sm" @click="gridSelectAll">{{ (gridSelected?.length ?? 0) === (sbs?.length ?? 0) ? '取消全选' : '全选' }}</button>
                    </div>
                    <!-- ★ Sprint 25 fix_2 (PM msg-20261027-127): 宫格图工具的生图模型选择器
                         (之前没有, 宫格图只能用默认配置; 别的四个生图入口都有) -->
                    <div style="align-self:flex-end">
                      <button class="btn btn-sm model-btn" @click="modelPopoverTab = modelPopoverTab === 'grid' ? null : 'grid'" :title="'切换图片模型: ' + gridModelLabel">
                        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
                        {{ gridModelLabel }}
                      </button>
                      <span v-if="imageConfigIds['grid']" class="tag" style="font-size:10px">自定义</span>
                    </div>
                  </div>

                  <div class="grid-pick-list">
                    <label v-for="(sb, i) in sbs" :key="sb.id"
                      :class="['grid-pick-item', { selected: gridMode === 'multi_ref' ? gridSingleTarget === sb.id : gridSelected.includes(sb.id) }]">
                      <input v-if="gridMode === 'multi_ref'" type="radio" :value="sb.id" v-model="gridSingleTarget" name="grid-target" />
                      <input v-else type="checkbox" :value="sb.id" v-model="gridSelected" />
                      <span class="mono" style="font-size:11px;width:28px">#{{ String(i+1).padStart(2,'0') }}</span>
                      <span class="truncate" style="flex:1;font-size:12px">{{ sb.description || sb.title || '—' }}</span>
                    </label>
                  </div>

                  <div class="grid-tool-foot">
                    <span v-if="gridCanStart" class="tag mono">{{ gridAutoLayout.rows }}x{{ gridAutoLayout.cols }} = {{ gridAutoLayout.rows * gridAutoLayout.cols }}格</span>
                    <span class="dim" style="font-size:11px">{{ gridPromptLoading ? gridPromptStatus : gridSummary }}</span>
                    <button class="btn btn-primary ml-auto" :disabled="!gridCanStart || gridPromptLoading" @click="generateGridPrompt">
                      <Loader2 v-if="gridPromptLoading" :size="12" class="animate-spin" />
                      <svg v-else width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                      {{ gridPromptLoading ? '生成中' : '生成提示词' }}
                    </button>
                  </div>
                </div>

                <!-- Step 1: Prompt Preview -->
                <div v-else-if="gridStep === 1" class="grid-tool-body">
                  <div class="grid-prompt-summary">
                    <div class="grid-prompt-label">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                      宫格图提示词
                      <span v-if="gridPromptSource" class="tag ml-8">{{ gridPromptSource === 'agent' ? 'AI生成' : '模板兜底' }}</span>
                    </div>
                    <div class="grid-prompt-text">{{ gridPromptText || '（等待生成）' }}</div>
                  </div>

                  <div class="grid-blank-preview" :style="gridBlankStyle">
                    <div v-for="(cell, i) in gridCellPrompts" :key="i" class="grid-blank-cell">
                      <div class="grid-blank-cell-index">#{{ cell.shot_number }} {{ {first_frame:'首帧',last_frame:'尾帧',reference:'参考'}[cell.frame_type] || '' }}</div>
                      <div class="grid-blank-cell-desc">{{ cell.prompt }}</div>
                    </div>
                    <div v-for="i in Math.max(0, (gridAutoLayout.rows * gridAutoLayout.cols) - (gridCellPrompts?.length ?? 0))" :key="'empty-'+i" class="grid-blank-cell empty">
                      <div class="grid-blank-cell-index">空</div>
                      <div class="grid-blank-cell-desc">—</div>
                    </div>
                  </div>

                  <div class="grid-tool-foot">
                    <button class="btn" @click="gridStep = 0">上一步</button>
                    <button class="btn ml-auto" @click="generateGridPrompt" :disabled="gridPromptLoading">
                      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>
                      重新生成
                    </button>
                    <button class="btn btn-primary" @click="startGridGen">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                      生成宫格图
                    </button>
                  </div>
                </div>

                <!-- Step 2: Generating -->
                <div v-else-if="gridStep === 2" class="grid-tool-body" style="align-items:center;justify-content:center;min-height:300px">
                  <Loader2 :size="28" class="animate-spin" style="color:var(--accent)" />
                  <div class="loading-text" style="margin-top:12px">宫格图生成中...</div>
                  <div class="dim" style="font-size:11px;margin-top:6px">{{ gridStatusText }}</div>
                </div>

                <!-- Step 3: Preview -->
                <div v-else-if="gridStep === 3" class="grid-tool-body grid-tool-body-preview">
                  <div class="grid-preview-layout">
                    <div class="grid-preview-pane">
                      <div class="grid-preview-wrap">
                        <div class="grid-preview-stage">
                          <img
                            :src="'/' + gridImagePath"
                            class="grid-preview-img previewable-image"
                            @click.stop="openImageViewer('/' + gridImagePath, '宫格图预览')"
                          />
                          <div class="grid-overlay" :style="gridOverlayStyle">
                            <button
                              v-for="(a, i) in gridAssignments"
                              :key="i"
                              type="button"
                              :class="['grid-overlay-cell', activeGridCell === i && 'active']"
                              @click="focusGridCell(i)"
                            >
                              <span class="grid-cell-label">{{ gridCellLabel(a) }}</span>
                            </button>
                          </div>
                        </div>
                      </div>
                      <div class="grid-adjust-summary">
                        <span class="tag mono">{{ gridActualLayout.rows }}x{{ gridActualLayout.cols }} = {{ gridActualLayout.rows * gridActualLayout.cols }}格</span>
                        <span class="dim" style="font-size:12px">{{  gridAssignedCount  }}/{{  gridAssignments?.length ?? 0  }} 格已分配</span>
                        <span class="tag" v-if="gridAssignedCount < gridAssignments?.length">未分配格子会被忽略，不会写回分镜</span>
                      </div>
                    </div>
                    <div class="grid-assignment-pane">
                      <div class="grid-assign-head">
                        <div class="grid-assign-title">格子分配</div>
                        <div class="grid-assign-subtitle">切分后由你自己决定每格对应哪个分镜</div>
                      </div>
                      <div v-if="gridAssignmentTotalPages > 1" class="grid-assign-pagination">
                        <button class="btn btn-sm" :disabled="gridAssignmentPage === 0" @click="gridAssignmentPage--">上一页</button>
                        <span class="dim">第 {{ gridAssignmentPage + 1 }}/{{ gridAssignmentTotalPages }} 页</span>
                        <span class="dim">{{  gridAssignmentPageStart + 1  }}-{{  gridAssignmentPageEnd  }} / {{  gridAssignments?.length ?? 0  }}</span>
                        <button class="btn btn-sm ml-auto" :disabled="gridAssignmentPage >= gridAssignmentTotalPages - 1" @click="gridAssignmentPage++">下一页</button>
                      </div>
                      <div class="grid-assign-columns">
                        <span>格</span>
                        <span>镜头</span>
                        <span>类型</span>
                        <span>当前绑定</span>
                      </div>
                      <div class="grid-assign-info">
                        <div v-for="item in pagedGridAssignments" :key="item.index" :class="['grid-assign-row', activeGridCell === item.index && 'active']">
                          <span class="grid-assign-index">格{{ item.index + 1 }}</span>
                          <BaseSelect
                            :model-value="item.assignment.storyboard_id"
                            :options="gridAssignmentShotOptions"
                            placeholder="选择镜头"
                            @update:model-value="updateGridAssignment(item.index, 'storyboard_id', $event)"
                          />
                          <BaseSelect
                            :model-value="item.assignment.frame_type"
                            :options="gridFrameTypeOptionsFor(item.assignment)"
                            placeholder="帧类型"
                            style="width:100%"
                            @update:model-value="updateGridAssignment(item.index, 'frame_type', $event)"
                          />
                          <span class="grid-assign-bind">{{ gridCellTitle(item.assignment.storyboard_id) }}</span>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div class="grid-tool-foot">
                    <button class="btn" @click="gridStep = 1">返回</button>
                    <button class="btn btn-primary ml-auto" @click="doGridSplit">
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                      切分并分配
                    </button>
                  </div>
                </div>

                <!-- Step 4: Done -->
                <div v-else-if="gridStep === 4" class="grid-tool-body" style="align-items:center;justify-content:center;min-height:200px">
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="var(--success)" stroke-width="2" stroke-linecap="round"><polyline points="20 6 9 17 4 12"/></svg>
                  <div style="font-size:17px;font-weight:700;font-family:var(--font-display);margin-top:8px">分配完成</div>
                  <div class="dim" style="font-size:13px;margin-top:4px">{{ gridAssignedCount }} 格已分配</div>
                  <button class="btn btn-primary" style="margin-top:16px" @click="gridDialog = false; refresh()">关闭</button>
                </div>
              </div>
            </div>
          </div>

          <!-- Sub: Videos -->
          <div v-else-if="prodTab === 'videos'" class="prod-content">
            <!-- ★ Sprint 55 T1 (PM msg-20261119-220): 批量视频的确认窗 (选工作流/分辨率 + 本次镜数) -->
            <BatchVideoConfirmDialog
              :show="batchVideoDialogOpen"
              :video-configs="videoConfigs"
              :config-id="currentVideoConfigId"
              :workflow="currentVideoWorkflow"
              :resolution="videoResolutionTier"
              :resolution-tiers="autodlResolutionTiers"
              :shots="batchVideoCandidateShots"
              :progress="batchVideoProgress"
              @update:show="batchVideoDialogOpen = $event"
              @confirm="onBatchVideoConfirm"
            />
            <div class="prod-section-bar">
              <span class="dim" style="font-size:12px">{{  sbs?.length ?? 0  }} 个镜头</span>
              <span class="tag mono">{{  shotVidCount  }}/{{  sbs?.length ?? 0  }} 已生成</span>
              <button class="btn btn-sm model-btn" @click="videoModelPopoverOpen = !videoModelPopoverOpen" :title="'切换视频模型: ' + currentVideoModelLabel">
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
                {{ currentVideoModelLabel }}
              </button>
              <!-- ★ Sprint 43: 分辨率档位下拉 (紧跟模型选择器; 选项随所选工作流变) -->
              <select
                v-if="videoResolutionOptions.length"
                v-model="videoResolutionTier"
                class="res-select"
                title="分辨率档位 (该工作流支持的档位; 竖/横按每个镜头的画幅自动选)"
              >
                <!-- ★ Sprint 58 追加 (230): 只改【显示文案】, :value 仍是纯档位 ('768p') → 提交/落库不受影响 -->
                <option v-for="t in videoResolutionOptions" :key="t" :value="t">{{ currentVideoProvider === 'autodl-comfyui' ? resolutionTierLabel(t, currentVideoWorkflowId) : t }}</option>
              </select>
              <!-- ★ 单 msg-20261127-002 T2: 横竖屏下拉 (紧跟分辨率右边; 选项来自后端 per-workflow aspects) -->
              <select
                v-if="videoAspectOptions.length"
                v-model="videoAspectRatio"
                class="res-select"
                title="横竖屏 (默认跟随剧集画幅; 可单镜覆盖, 只影响这一镜)"
              >
                <option v-for="a in videoAspectOptions" :key="a" :value="a">{{ a === '9:16' ? '9:16 竖屏' : a === '16:9' ? '16:9 横屏' : a }}</option>
              </select>
              <!-- ★ Sprint 52 (PM msg-20261117-207): 角色参考图开关 (默认开; 只对 minimax_h3_803 生效) -->
              <label
                class="char-ref-toggle"
                title="只对 minimax_h3_803 生效: 把本镜出场角色的形象图一起喂给模型 (稳住角色脸型)。关掉后与改动前一致"
              >
                <input type="checkbox" v-model="videoCharacterRefs" />
                <span>角色参考图</span>
              </label>
              <span v-if="videoConfigIds['videos']" class="tag" style="font-size:10px">自定义</span>
              <div class="ml-auto flex gap-1">
                <!-- Sprint 13 Task E: 批量下载原始视频 (用户 2026-10-19 确认 videos 页=原始, compose 页=合成后) -->
                <button class="btn btn-sm" :disabled="!shotVidCount" @click="openBatchDownload('videos')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                  批量下载
                </button>
                <button class="btn btn-sm" @click="guardBatchAction(openBatchVideoDialog)">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                  批量视频
                </button>
              </div>
            </div>
            <div class="prod-grid" :class="{ 'is-portrait': isPortraitPreview }">
              <div v-for="(sb, i) in sbs" :key="sb.id" class="card prod-card">
                <div class="prod-cover" :style="{ aspectRatio: previewAspectCss }">
                  <!-- ★ Sprint 41 追加单 177: 默认【不挂 <video>】(21 个媒体实例 = 页面卡) → 只显示封面图 + 播放按钮 -->
                  <video
                    v-if="hasVid(sb) && shotVideoActive(sb, false)"
                    :src="'/' + getVideoUrl(sb)"
                    class="prod-video"
                    controls
                    preload="metadata"
                    playsinline
                    @ended="stopShotVideo(sb.id)"
                  />
                  <template v-else-if="hasVid(sb)">
                    <img
                      v-if="hasImg(sb)"
                      :src="'/' + getStoryboardCover(sb)"
                      class="previewable-image"
                      loading="lazy"
                      decoding="async"
                      @click.stop="startShotVideo(sb, false)"
                    />
                    <!-- 没有封面 → 退回 video 元素, 但 preload=none (未播放不拉数据) -->
                    <video
                      v-else
                      :src="'/' + getVideoUrl(sb)"
                      class="prod-video"
                      controls
                      preload="none"
                      playsinline
                    />
                    <button class="prod-play-overlay" type="button" title="播放" @click.stop="startShotVideo(sb, false)">
                      <!-- ★ 三角 path 的视觉中心要对准圆心: x 8~19 (中心 13.5) + CSS margin-left -1.5px 抵消 -->
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><polygon points="8 5 19 12 8 19"/></svg>
                    </button>
                  </template>
                  <img
                    v-else-if="hasImg(sb)"
                    :src="'/' + getStoryboardCover(sb)"
                    class="previewable-image"
                    loading="lazy"
                    decoding="async"
                    @click.stop="openImageViewer('/' + getStoryboardCover(sb), `镜头 #${String(i + 1).padStart(2, '0')} 参考图`)"
                  />
                  <div v-else class="prod-cover-empty">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                  </div>
                  <span class="prod-idx">#{{ String(i+1).padStart(2,'0') }}</span>
                  <span v-if="hasComposed(sb)" class="prod-overlay-badge">已合成</span>
                </div>
                <div class="prod-info">
                  <div class="prod-desc truncate">{{ sb.description || sb.title || '—' }}</div>
                  <div class="prod-meta-line">{{ sb.shot_type || sb.shotType || '未设景别' }} · {{ sb.duration || 10 }}s</div>
                  <div class="prod-dots">
                    <span :class="['dot', hasImg(sb) && 'ok']" /><span style="font-size:10px">图</span>
                    <span :class="['dot', hasVid(sb) && 'ok', (isPendingVideo(sb.id) || isVideoTaskProcessing(sb.id)) && 'pending']" /><span style="font-size:10px">{{ (isPendingVideo(sb.id) || isVideoTaskProcessing(sb.id)) ? '视频生成中' : '视频' }}</span>
                  </div>
                  <div v-if="videoFallbackNote(sb.id)" class="prod-fallback-note" :title="'你选的视频模型与该镜头实际用的工作流不一致, 已自动降级 (不会中断生成)。想强制指定请确认该镜头有参考图/配音; 详细原因见 flow-log 的 VideoTask/model-fallback'">{{ videoFallbackNote(sb.id) }}</div>
                  <!-- ★ Sprint 36 (PM msg-20261106-157): 过渡镜没桥接上的常驻提示 (不是一闪而过的 toast) -->
                  <div v-if="videoBridgeNote(sb.id)" class="prod-fallback-note" :title="'过渡镜的尾帧 = 后一镜的首帧。缺了它这一刀就是硬切 (视频模型只能自己脑补尾帧)。按提示先生成后一镜首帧, 再重新生成本镜即可无缝。'">{{ videoBridgeNote(sb.id) }}</div>
                  <div v-if="videoFailMessage(sb.id)" class="prod-error">{{ videoFailMessage(sb.id) }}</div>
                </div>
                <div class="prod-actions">
                  <!-- ★ msg-20261211-001: 手动『重新查状态』—— 只查 provider 侧状态, 不重新生成、不扣费。
                       页面刷新后 (或在飞任务被部署重启打断时), 进程内 pending 状态会丢,
                       只有库里的 processing 行还在 ⇒ 这里给出自查入口。 -->
                  <button
                    v-if="isVideoTaskProcessing(sb.id)"
                    class="btn btn-sm"
                    :disabled="recheckingVideoId != null"
                    :title="'只查一次对方平台的任务状态并回填, 不会重新生成、不会扣费'"
                    @click="recheckVideoStatus(sb.id)"
                  >
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7"/><polyline points="21 3 21 9 15 9"/></svg>
                    {{ recheckingVideoId === videoTaskRowId(sb.id) ? '查询中' : '重新查状态' }}
                  </button>
                  <button class="btn btn-sm" :disabled="isPendingVideo(sb.id)" @click="genVid(sb, videoConfigId, videoResolutionTier, videoCharacterRefs, videoAspectRatio)">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                    {{ isPendingVideo(sb.id) ? '生成中' : '生成视频' }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Sub: Compose -->
          <div v-else-if="prodTab === 'compose'" class="prod-content">
            <div class="prod-section-bar">
              <span class="dim" style="font-size:12px">{{  sbs?.length ?? 0  }} 个镜头</span>
              <span class="tag mono">{{  composedCount  }}/{{  sbs?.length ?? 0  }} 已合成</span>
              <div class="ml-auto flex gap-1">
                <!-- Sprint 13 Task E: 批量下载合成后成品 (compose 页, 与 videos 页的原始视频不同) -->
                <button class="btn btn-sm" :disabled="!composedCount" @click="openBatchDownload('compose')">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                  批量下载
                </button>
                <!-- ★ 单 001 T1: 仅音轨准备 —— 只处理声音、不出字幕 (视频流 copy 不重编码) -->
                <label class="dim" style="font-size:11.5px; display:flex; align-items:center; gap:4px; white-space:nowrap">
                  <input type="checkbox" v-model="composeAudioOnly">
                  仅音轨准备（只处理声音、不出字幕）
                </label>
                <button class="btn btn-sm" @click="batchCompose(composeAudioOnly)">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                  批量合成
                </button>
              </div>
            </div>
            <div class="prod-grid" :class="{ 'is-portrait': isPortraitPreview }">
              <div v-for="(sb, i) in sbs" :key="sb.id" class="card prod-card">
                <div class="prod-cover" :style="{ aspectRatio: previewAspectCss }">
                  <!-- ★ Sprint 41 追加单 177: 同上 —— 默认只显示封面图, 点了才挂 <video> -->
                  <video
                    v-if="shotVideoActive(sb, true) && (hasComposed(sb) || hasVid(sb))"
                    :src="'/' + (hasComposed(sb) ? getComposedVideoUrl(sb) : getVideoUrl(sb))"
                    class="prod-video"
                    controls
                    preload="metadata"
                    playsinline
                    @ended="stopShotVideo(sb.id)"
                  />
                  <template v-else-if="hasComposed(sb) || hasVid(sb)">
                    <img
                      v-if="hasImg(sb)"
                      :src="'/' + getStoryboardCover(sb)"
                      class="previewable-image"
                      loading="lazy"
                      decoding="async"
                      @click.stop="startShotVideo(sb, true)"
                    />
                    <!-- 没有封面 → 退回 video 元素, 但 preload=none (未播放不拉数据) -->
                    <video
                      v-else
                      :src="'/' + (hasComposed(sb) ? getComposedVideoUrl(sb) : getVideoUrl(sb))"
                      class="prod-video"
                      controls
                      preload="none"
                      playsinline
                    />
                    <button class="prod-play-overlay" type="button" title="播放" @click.stop="startShotVideo(sb, true)">
                      <!-- ★ 三角 path 的视觉中心要对准圆心: x 8~19 (中心 13.5) + CSS margin-left -1.5px 抵消 -->
                      <svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><polygon points="8 5 19 12 8 19"/></svg>
                    </button>
                  </template>
                  <img
                    v-else-if="hasImg(sb)"
                    :src="'/' + getStoryboardCover(sb)"
                    class="previewable-image"
                    loading="lazy"
                    decoding="async"
                    @click.stop="openImageViewer('/' + getStoryboardCover(sb), `镜头 #${String(i + 1).padStart(2, '0')} 参考图`)"
                  />
                  <div v-else class="prod-cover-empty">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                  </div>
                  <span class="prod-idx">#{{ String(i+1).padStart(2,'0') }}</span>
                  <span v-if="hasComposed(sb)" class="prod-overlay-badge">已合成</span>
                </div>
                <div class="prod-info">
                  <div class="prod-desc truncate">{{ sb.description || sb.title || '—' }}</div>
                  <div class="prod-meta-line">{{ sb.shot_type || sb.shotType || '未设景别' }} · {{ sb.duration || 10 }}s</div>
                  <div class="prod-dots">
                    <span :class="['dot', hasVid(sb) && 'ok']" /><span style="font-size:10px">视频</span>
                    <span :class="['dot', hasTTS(sb) && 'ok']" /><span style="font-size:10px">配音</span>
                    <span :class="['dot', hasComposed(sb) && 'ok', isPendingCompose(sb.id) && 'pending']" /><span style="font-size:10px">{{ isPendingCompose(sb.id) ? '合成中' : '合成' }}</span>
                  </div>
                  <div v-if="composeFailMessage(sb.id)" class="prod-error">{{ composeFailMessage(sb.id) }}</div>
                </div>
                <div class="prod-actions">
                  <button class="btn btn-sm" :disabled="!hasVid(sb) || isPendingCompose(sb.id)" @click="doCompose(sb, composeAudioOnly)">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                    {{ isPendingCompose(sb.id) ? '合成中' : (hasComposed(sb) ? '重新合成' : '开始合成') }}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <!-- Production Navigator -->
        </template>
        <!-- ★ Sprint 30 追加单 (PM msg-20261027-134): 关联道具 / 台词编辑 两个弹窗【移出 tab 分支】 —— 原先它们挂在 prodTab === 'dubbing' 分支里, 但【关联道具】的入口按钮在 prodTab === 'shots' 分支 → 在镜头图片页点按钮时 dubbing 分支根本不渲染 → 弹窗没挂载 → 点了像没反应 (P0, 132 单的核心交互不可用)。现在挂在 production 面板层 (所有 prodTab 分支之外) → 任何 tab 打开都正常。★ 别再把它们挪回某个 tab 分支里 —— 入口和挂载点必须分开看。 -->
        <!-- Sprint 18 Task C: 台词编辑弹窗 (解析预览走后端, 前端不自己解析) -->
        <!-- ★ Sprint 30 Task B: 关联道具弹窗 (本集道具清单, 多选, 缩略图+名称) -->
        <div v-if="propAssignOpen" class="modal-overlay" @click.self="closePropAssign">
          <div class="modal" style="max-width:620px">
            <div class="modal-head">
              <div class="modal-title">
                关联道具 · 镜头 #{{ String(propAssignShot?.storyboard_number || propAssignShot?.storyboardNumber || 0).padStart(2, '0') }}
              </div>
              <button class="btn btn-sm btn-ghost" @click="closePropAssign">关闭</button>
            </div>
            <div class="modal-body">
              <div class="dim" style="font-size:12px;margin-bottom:10px">
                勾选本镜里【实际出现】的道具 —— 生成首帧/尾帧时, 只有勾选的道具图会作为参考图。
                (没勾选的道具图一律不进, 避免模型把别的道具画进画面)
              </div>
              <div v-if="!propAssignList.length" class="dim" style="font-size:12px">
                本集还没有道具 —— 先到『道具图片』页提取并生成道具图。
              </div>
              <div v-else class="prop-assign-list">
                <label
                  v-for="p in propAssignList"
                  :key="p.id"
                  class="prop-assign-item"
                  :class="{ selected: propAssignSelected.includes(Number(p.id)) }"
                >
                  <input type="checkbox" :checked="propAssignSelected.includes(Number(p.id))" @change="togglePropAssign(Number(p.id))" />
                  <img v-if="p.image_url || p.imageUrl" :src="'/' + (p.image_url || p.imageUrl)" class="prop-assign-thumb" />
                  <div v-else class="prop-assign-thumb prop-assign-thumb-empty">无图</div>
                  <div class="prop-assign-meta">
                    <span class="prop-assign-name">{{ p.name }}</span>
                    <span v-if="propShotNumbers(Number(p.id)).length" class="prop-assign-badge">
                      已关联 镜{{ propShotNumbers(Number(p.id)).join('、镜') }}
                    </span>
                  </div>
                </label>
              </div>
            </div>
            <div class="modal-foot">
              <button class="btn" @click="closePropAssign">取消</button>
              <button class="btn btn-primary" :disabled="propAssignSaving" @click="savePropAssign">
                {{ propAssignSaving ? '保存中…' : '保存' }}
              </button>
            </div>
          </div>
        </div>

        <!-- ★ msg-20261208-038: 生图 prompt 查看 / 编辑 (角色 / 道具 / 场景 三类入口)
             · 查看 = 上次实际送进模型的完整 prompt (只读, 可复制)
             · 编辑 = 三段呈现: 画风 token (只读) / 主体描述 (可编辑) / 固定尾巴 (只读)
             · 保存【只落库】—— 不自动生图 (生成扣费由用户自己点『重新生成』触发) -->
        <div v-if="promptModal.open" class="modal-overlay" @click.self="closePromptModal">
          <div class="modal" :class="{ 'modal-prompt-edit': promptModal.mode === 'edit' }" style="max-width:760px">
            <div class="modal-head">
              <div class="modal-title">
                {{ promptModal.mode === 'edit' ? '编辑' : '查看' }} prompt · {{ promptModal.name }}
                <span v-if="promptModalHasOverride" class="tag" style="margin-left:8px;font-size:10px">已保存覆盖层</span>
              </div>
              <button class="btn btn-sm btn-ghost" @click="closePromptModal">关闭</button>
            </div>
            <div class="modal-body">
              <div v-if="promptModal.loading" class="dim" style="font-size:12px">读取中…</div>
              <div v-else-if="!promptModal.data" class="dim" style="font-size:12px">读取失败。</div>
              <div v-else-if="!promptModal.data.lastPrompt" class="dim" style="font-size:12px">
                这个资产还没有生图记录 ⇒ 没有『上次实际送模型的 prompt』可看。先生成一次, 之后就能在这里查看 / 编辑。
              </div>
              <!-- ★ qa-20261210-001: 编辑态【只展示可编辑的主体描述这一块】。
                   画风 token 段 / 固定尾巴段 /『上次实际送模型的完整 prompt』三块在编辑态一律不渲染
                   (用户 2026-12-10 原话:『只需要展示可编辑的主体描述部分就行, 别的区域无法编辑就不展示了吧』)。
                   ★ 查看态保持 038 的原样 (完整 prompt + 复制, 只读展示) —— 不要一起删。 -->
              <template v-else-if="promptModal.mode === 'edit'">
                <div class="prompt-seg-label">主体描述（可编辑 · 只改这一段）</div>
                <textarea v-model="promptModal.subject" class="prompt-seg-input prompt-seg-input-edit" rows="14" spellcheck="false"></textarea>

                <div class="dim" style="font-size:11px;margin-top:10px">
                  保存只落库, 【不会自动生图】—— 关闭后点『重新生成』才会用新的提示词 (生成要花钱, 由你决定)。
                </div>
              </template>
              <template v-else>
                <div class="prompt-seg-label">画风 token（只读 · 灰显）</div>
                <div class="prompt-seg readonly">{{ promptModal.data.segments?.tokens || '（这一类图片的画风 token 不单独前置, 内嵌在各自的模板里）' }}</div>

                <div class="prompt-seg-label">主体描述（可编辑 · 只改这一段）</div>
                <div class="prompt-seg readonly">{{ promptModal.data.segments?.subject }}</div>

                <div class="prompt-seg-label">固定尾巴（只读 · 灰显）</div>
                <div class="prompt-seg readonly">{{ promptModal.data.segments?.tail || '（无）' }}</div>

                <div class="prompt-seg-label">
                  上次实际送模型的完整 prompt
                  <button class="btn btn-sm btn-ghost" style="margin-left:8px" @click="copyPromptText(promptModal.data.lastPrompt)">复制</button>
                </div>
                <div class="prompt-seg readonly mono">{{ promptModal.data.lastPrompt }}</div>
              </template>
            </div>
            <div class="modal-foot">
              <button class="btn" @click="closePromptModal">{{ promptModal.mode === 'edit' ? '取消' : '关闭' }}</button>
              <button v-if="promptModalHasOverride" class="btn" :disabled="promptModal.saving" @click="resetPromptOverride">恢复默认</button>
              <button v-if="promptModal.mode === 'edit'" class="btn btn-primary" :disabled="promptModal.saving" @click="savePromptOverride">
                {{ promptModal.saving ? '保存中…' : '保存' }}
              </button>
            </div>
          </div>
        </div>

        <!-- ★ qa-20261130-003: 全量『批量生成首尾帧』的确认框 (花钱入口 → 先确认再发请求; 取消则一个请求都不发) -->
        <div v-if="batchFullConfirmOpen" class="modal-overlay" @click.self="batchFullConfirmOpen = false">
          <div class="modal" style="max-width:560px">
            <div class="modal-head">
              <div class="modal-title">确认批量生成首尾帧 (全集)</div>
              <button class="btn btn-sm btn-ghost" @click="batchFullConfirmOpen = false">关闭</button>
            </div>
            <div class="modal-body">
              <div class="batch-confirm-line">· 本轮范围: <b>全集</b> (本集 {{ batchFullPreview?.shotCount || 0 }} 个镜)</div>
              <div class="batch-confirm-line">· 预计提交: <b>{{ batchFullPreview?.submit || 0 }}</b> 张生成请求 (每张都会计费)</div>
              <div v-if="batchFullPreview?.skippedExisting" class="batch-confirm-line">· 其中 {{ batchFullPreview.skippedExisting }} 张已有帧不会重复生成</div>
              <div v-if="batchFullPreview?.depSkipped" class="batch-confirm-line">· {{ batchFullPreview.depSkipped }} 张因接力依赖没就绪不会提交</div>
              <div v-if="batchShotSelectedCount" class="batch-confirm-warn">
                ★ 已勾选的 <b>{{ batchShotSelectedCount }}</b> 个镜对这个按钮<b>不生效</b> —— 想只生成勾选的镜,
                请用旁边的『批量生成选中镜首尾帧 ({{ batchShotSelectedCount }})』按钮。
              </div>
              <div class="dim" style="font-size:12px">取消则一个生成请求都不会发出。</div>
            </div>
            <div class="modal-foot">
              <button class="btn" @click="batchFullConfirmOpen = false">取消</button>
              <button class="btn btn-primary" @click="confirmFullBatch">
                确认生成 {{ batchFullPreview?.submit || 0 }} 张
              </button>
            </div>
          </div>
        </div>

        <div v-if="editTarget" class="modal-overlay" @click.self="closeEditDialog">
          <div class="modal">
            <div class="modal-head">
              <div class="modal-title">编辑台词 · 镜头 #{{ String(editTarget.storyboard_number || editTarget.storyboardNumber || editTarget.id).padStart(2, '0') }}</div>
              <button class="btn btn-sm btn-ghost" @click="closeEditDialog">关闭</button>
            </div>
            <div class="modal-body">
              <div class="form-row">
                <label>每行一段对白, 格式: 角色名：台词。多个角色请分行。</label>
                <textarea class="textarea" v-model="editText" rows="7" placeholder="林达：您……您姓什么？&#10;王秀兰：王秀兰，八三年的。" @input="scheduleEditPreview" />
              </div>
              <div class="preview-box">
                <div class="preview-head">
                  <span>解析预览</span>
                  <span v-if="editPreviewing" class="dim">解析中…</span>
                  <span v-else-if="editPreview" class="dim">{{ editPreview.segments.length }} 段</span>
                  <button v-if="editPreview && editPreview.changed" class="btn btn-sm ml-auto" @click="applyNormalizedDialogue">应用建议格式</button>
                </div>
                <div v-if="editPreview && editPreview.suspect" class="tag-warning" style="padding:6px 10px; border-radius:6px; font-size:12px;">
                  只解析出 1 段, 但文本里还有别的角色名 —— 多角色可能没分开, 建议手动分行
                </div>
                <div v-for="(seg, i) in (editPreview ? editPreview.segments : [])" :key="i" class="preview-row">
                  <span class="preview-speaker">{{ seg.speaker }}</span>
                  <span class="preview-text">{{ seg.text }}</span>
                </div>
                <div v-if="editPreview && !editPreview.segments.length" class="dim" style="font-size:12px;">解析不出对白 (会被当成没有台词, 不会生成配音)</div>
              </div>
            </div>
            <div class="modal-foot">
              <button class="btn" @click="closeEditDialog">取消</button>
              <button class="btn btn-primary" :disabled="editSaving" @click="saveEditDialog">{{ editSaving ? '保存中…' : '保存' }}</button>
            </div>
          </div>
        </div>
      </div>

      <!-- ===== EXPORT PANEL ===== -->
      <div v-else class="content-panel">
        <!-- 导出区子 tab (拼接导出 / 视频生成定时计划) -->
        <!-- ★ Sprint 26 Task A: 自由创作已提升为顶层页面 /free, 这里【移走】不再保留它的 tab -->
        <div class="step-toolbar prod-toolbar export-toolbar">
          <div class="toolbar-left">
            <div class="prod-tabs">
              <button
                :class="['prod-tab', { active: exportTab === 'merge' }]"
                @click="exportTab = 'merge'"
              >
                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                拼接导出
              </button>
            </div>
          </div>
        </div>

        <!-- 子视图: 拼接导出 -->
        <div v-if="exportTab === 'merge'" class="export-host">
          <div v-if="!sbs?.length" class="step-empty" style="flex:1">
            <div class="empty-visual">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
            </div>
            <div class="empty-title">尚未准备就绪</div>
            <div class="empty-desc">请先完成分镜和制作流程</div>
            <button class="btn btn-primary" @click="panel = 'script'">前往剧本</button>
          </div>
          <div v-else class="export-split">
            <div class="export-main">
              <!-- ★ 单 msg-20261201-010: 拼接范围勾选 (只拼选中的分镜; 没生成视频的不可选) -->
              <div class="merge-group merge-select-group">
                <div class="merge-group-title">拼接范围</div>
                <div class="merge-group-body merge-select-body">
                  <div class="merge-select-toolbar">
                    <span class="dim" style="font-size:11px">
                      已选 {{ mergeSelectedCount }} / 可选 {{ mergeSelectableCount }} 个分镜
                      <template v-if="mergeSelectedCount > 0"> · 这次成片只含勾选的镜 (按镜号顺序拼)</template>
                    </span>
                    <button class="btn btn-sm" @click="selectAllMergeShots">全选</button>
                    <button class="btn btn-sm" @click="clearMergeShots">清空</button>
                  </div>
                  <div v-if="mergeNeedsComposeCount > 0" class="merge-note">
                    已选的 {{ mergeNeedsComposeCount }} 个分镜还没合成视频 —— 拼接时会先自动合成它们
                  </div>
                  <div class="merge-shot-list">
                    <label
                      v-for="r in mergeRows"
                      :key="r.id"
                      class="merge-shot-row"
                      :class="{ 'is-disabled': !r.selectable }"
                    >
                      <input
                        type="checkbox"
                        :checked="mergeSelectedIds.includes(r.id)"
                        :disabled="!r.selectable"
                        @change="toggleMergeShot(r.id)"
                      />
                      <span class="mono" style="font-size:11px; width:30px">#{{ r.shot }}</span>
                      <span class="truncate merge-shot-title">{{ r.title }}</span>
                      <span class="mono dim" style="font-size:10px; width:40px; text-align:right">{{ r.durationSec.toFixed(1) }}s</span>
                      <span class="merge-shot-status" :class="r.hasComposed ? 'st-ok' : (r.hasVideo ? 'st-wait' : 'st-none')">
                        {{ r.hasComposed ? '已合成' : (r.hasVideo ? '待合成' : '无视频') }}
                      </span>
                    </label>
                    <div v-if="!mergeRows.length" class="merge-note">本集还没有分镜</div>
                  </div>
                </div>
              </div>

              <!-- ★ Sprint 46 T3 (PM msg-20261115-186): 拼接导出区【分组成组】——
                   以前是一堆散控件混排 (类按钮控件 / 下拉 / 数字输入 / 颜色 / 复选框 / 禁用按钮),
                   标签宽度还不一样 → 看着乱、标签和控件对不齐。
                   现在按【画面与字幕 / 音频 / 片头集数卡 / 导出素材包】分四组, 每组内部用
                   .merge-field 统一 (标签固定宽度右对齐 + 控件同行), 组与组之间有边框分隔。 -->
              <div class="merge-group">
                <div class="merge-group-title">画面与字幕</div>
                <div class="merge-group-body">
                  <button class="btn btn-sm merge-config-btn" @click="mergeTransitionsOpen = !mergeTransitionsOpen">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    转场设置
                    <span class="dim" style="font-size:11px">{{ mergeTransitionRows.length }} 个镜缝</span>
                  </button>

                  <!-- ★ Sprint 39 T4: 字幕烧录时机 (默认在合成阶段烧 = 改动前的行为) -->
                  <div class="merge-field">
                    <span class="merge-field-label">字幕烧录</span>
                    <select v-model="mergeSubtitleStage" class="merge-transition-select">
                      <option value="compose">合成阶段烧 (默认, 单镜视频带字幕)</option>
                      <option value="merge">拼接阶段烧 (字幕只过一次有损编码)</option>
                      <option value="none">不要字幕</option>
                    </select>
                  </div>

                  <!-- ★ Sprint 39 T3: 全片统一调色 (默认关闭; 参数后端持久化) -->
                  <button class="btn btn-sm merge-config-btn" @click="mergeGradeOpen = !mergeGradeOpen">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="13.5" cy="6.5" r="1.5"/><circle cx="17.5" cy="10.5" r="1.5"/><circle cx="8.5" cy="7.5" r="1.5"/><circle cx="6.5" cy="12.5" r="1.5"/><path d="M12 2a10 10 0 0 0 0 20 10 10 0 0 0 0-20z"/></svg>
                    调色设置
                    <span class="dim" style="font-size:11px">{{ mergeGrade.enabled ? '已开启' : '默认关闭' }}</span>
                  </button>
                </div>
              </div>

              <!-- ★ Sprint 46 T3: 音频组 (BGM 铺底 + ducking + 音效素材上传) -->
              <div class="merge-group">
                <div class="merge-group-title">音频</div>
                <div class="merge-group-body">
                  <!-- ★ Sprint 46 T1 (PM msg-20261115-186): 上传音乐入口
                       (以前只能自己往服务器目录塞 mp3 + 刷新页面才能在下拉里看到)
                       ★ PM 2026-11-15 调整: 放在【BGM 铺底】前面 (先上传, 再选) -->
                  <button class="btn btn-sm" :disabled="bgmUploading" @click="bgmFileInput?.click()">
                    {{ bgmUploading ? '上传中…' : '上传音乐' }}
                  </button>
                  <input ref="bgmFileInput" type="file" class="hidden-file-input" accept=".mp3,.wav,.m4a,.aac,.flac,.ogg,.opus" @change="onBgmFileSelected" />

                  <!-- ★ Sprint 40 T2 (PM msg-20261112-171): BGM 铺底 + 对白 ducking
                       默认【不加 BGM】→ 成片与改动前逐样本一致 (PM 决策 D4) -->
                  <div class="merge-field">
                    <span class="merge-field-label">BGM 铺底</span>
                    <select v-model="mergeBgm.file" class="merge-transition-select" @change="saveMergeBgmSettings">
                      <option value="">不加 BGM (默认)</option>
                      <option v-for="f in bgmFiles" :key="f.name" :value="f.name">{{ f.name }} · {{ f.durationSec.toFixed(1) }}s</option>
                    </select>
                  </div>

                  <div class="merge-field">
                    <span class="merge-field-label">音量</span>
                    <input v-model.number="mergeBgm.volumeDb" type="number" min="-60" max="0" step="1" class="merge-transition-input" style="width:56px" :disabled="!mergeBgm.file" @change="saveMergeBgmSettings" />
                    <span class="dim" style="font-size:11px">dB</span>
                  </div>

                  <!-- ★ API 生成音乐: 本期只做【禁用态口子】(PM 决策 D3) —— 入口在、说明在, 但不装样子 (不许假成功)
                       ★ Sprint 46 T3: 那句很长的未开放说明收进 title, 不再占一整行 -->
                  <button class="btn btn-sm" disabled title="未开放: 将来用生成式音乐 API 生成后自动存到素材库并自动选中">AI 生成音乐</button>
                </div>

                <div v-if="bgmLoadError" class="merge-note merge-note-error">素材库加载失败: {{ bgmLoadError }} —— 刷新页面重试</div>
                <!-- ★ Sprint 46 T3: 不再显示"素材目录 data/media/bgm/ 里还没有音频文件"这种路径教学文字 -->
                <div v-else-if="!bgmFiles.length" class="merge-note">还没有音频素材 —— 点【上传音乐】选一个本地音频文件</div>

                <!-- 对白 ducking 参数 (选中了 BGM 才显示) -->
                <div v-if="mergeBgm.file" class="merge-transition-panel">
                  <div class="merge-transition-toolbar">
                    <span class="dim" style="font-size:11px">对白 ducking (有人说话时 BGM 自动降下去)</span>
                    <span class="dim" style="font-size:11px">阈值</span>
                    <input v-model.number="mergeBgm.threshold" type="number" min="0.001" max="1" step="0.005" class="merge-transition-input" style="width:64px" @change="saveMergeBgmSettings" />
                    <span class="dim" style="font-size:11px">压缩比</span>
                    <input v-model.number="mergeBgm.ratio" type="number" min="1" max="20" step="1" class="merge-transition-input" style="width:48px" @change="saveMergeBgmSettings" />
                    <span class="dim" style="font-size:11px">起控 ms</span>
                    <input v-model.number="mergeBgm.attack" type="number" min="0.01" max="2000" step="5" class="merge-transition-input" style="width:56px" @change="saveMergeBgmSettings" />
                    <span class="dim" style="font-size:11px">释放 ms</span>
                    <input v-model.number="mergeBgm.release" type="number" min="0.01" max="9000" step="10" class="merge-transition-input" style="width:64px" @change="saveMergeBgmSettings" />
                  </div>
                </div>
              </div>

              <!-- ★ Sprint 46 T3: 片头 / 集数卡组 -->
              <div class="merge-group">
                <div class="merge-group-title">片头 / 集数卡</div>
                <div class="merge-group-body">
                  <!-- ★ Sprint 40 T4 (PM msg-20261112-171): 片头 / 集数卡 (默认关)
                       开启后: 成片开头多一段标题卡 → 总时长 +N 秒, 镜缝编号整体 +1 (片头占第 0 个片段) -->
                  <label style="display:flex; align-items:center; gap:5px; cursor:pointer">
                    <input type="checkbox" v-model="mergeTitleCard.enabled" @change="saveMergeTitleCardSettings" />
                    <span style="font-size:11px">启用</span>
                  </label>
                  <div class="merge-field">
                    <span class="merge-field-label">标题</span>
                    <input v-model="mergeTitleCard.title" type="text" :placeholder="(drama?.title || '标题')" class="merge-transition-input" style="width:110px" :disabled="!mergeTitleCard.enabled" @change="saveMergeTitleCardSettings" />
                  </div>
                  <div class="merge-field">
                    <span class="merge-field-label">副标题</span>
                    <input v-model="mergeTitleCard.subtitle" type="text" placeholder="副标题 (可留空)" class="merge-transition-input" style="width:110px" :disabled="!mergeTitleCard.enabled" @change="saveMergeTitleCardSettings" />
                  </div>
                  <div class="merge-field">
                    <span class="merge-field-label">时长</span>
                    <input v-model.number="mergeTitleCard.durationSec" type="number" min="1" max="10" step="0.5" class="merge-transition-input" style="width:52px" :disabled="!mergeTitleCard.enabled" @change="saveMergeTitleCardSettings" />
                    <span class="dim" style="font-size:11px">秒</span>
                  </div>
                  <div class="merge-field">
                    <span class="merge-field-label">底色</span>
                    <input v-model="mergeTitleCard.background" type="color" :disabled="!mergeTitleCard.enabled" @change="saveMergeTitleCardSettings" />
                  </div>
                  <div class="merge-field">
                    <span class="merge-field-label">字号</span>
                    <input v-model.number="mergeTitleCard.fontSize" type="number" min="16" max="240" step="4" class="merge-transition-input" style="width:52px" :disabled="!mergeTitleCard.enabled" @change="saveMergeTitleCardSettings" />
                  </div>
                  <span v-if="mergeTitleCard.enabled" class="dim" style="font-size:11px">(成片开头多 {{ mergeTitleCard.durationSec }}s, 镜缝编号整体 +1)</span>
                  <!-- ★ Sprint 40 追加单 173: 集数是【自动加】的, 与副标题不冲突 (两者都显示) -->
                  <span v-if="mergeTitleCard.enabled" class="dim" style="font-size:11px">
                    集数『{{ episode?.episodeNumber ? '第 ' + episode.episodeNumber + ' 集' : '' }}』自动加在右下角
                  </span>
                </div>
              </div>

              <!-- ★ Sprint 40 T1: 导出素材包 (ZIP) —— 人工精修的输入包 -->
              <div class="merge-group">
                <div class="merge-group-title">导出素材包</div>
                <div class="merge-group-body">
                  <button class="btn btn-sm" :disabled="exportingPack || mergeSelectedCount === 0" @click="exportMergePack">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    {{ exportingPack ? '正在打包...' : '导出素材包 (ZIP)' }}
                  </button>
                  <span class="dim" style="font-size:11px">只含上面勾选的 {{ mergeSelectedCount }} 个分镜 + 每镜字幕 + 结构化 manifest (给人工精修用)</span>
                  <!-- ★ msg-20270101-034: 导出【所有原始素材】(ZIP) —— 整集未合成原始素材（本地精修/重混用） -->
                  <button class="btn btn-sm" :disabled="exportingRawPack" @click="exportMergeRawPack">
                    <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    {{ exportingRawPack ? '正在打包...' : '导出所有原始素材 (ZIP)' }}
                  </button>
                  <span class="dim" style="font-size:11px">整集 · 未合成原始画面 + 配音音轨 + 字幕 + BGM 源文件</span>
                </div>
              </div>

              <!-- ★ Sprint 40 追加单 174: 上一次拼接被中断 → 明确提示, 别让用户对着『拼接中』发呆 -->
              <div v-if="mergeStale" class="dim" style="font-size:11px; margin-bottom: 12px">
                上一次拼接没跑完（服务重启或进程被中断）—— 点【{{ mergeUrl ? '重新拼接' : '开始拼接' }}】重试即可。
              </div>

              <!-- 展开的面板: 放在整行【下面】(宽度与成片一致, 内容自己滚动 → 不把视频顶出视口) -->
              <!-- ★ Sprint 39 T2: 逐镜缝转场配置 (默认折叠收起) -->
                <div v-if="mergeTransitionsOpen" class="merge-transition-panel">
                  <div class="merge-transition-toolbar">
                    <span class="dim" style="font-size:11px">全部镜缝</span>
                    <select v-model="mergeTransitionAll.type" class="merge-transition-select">
                      <option v-for="t in mergeTransitionTypes" :key="t" :value="t">{{ t }}</option>
                    </select>
                    <input v-model.number="mergeTransitionAll.durationSec" type="number" class="merge-transition-input" min="0.1" max="2" step="0.05" />
                    <span class="dim" style="font-size:11px">秒</span>
                    <button class="btn btn-sm" @click="applyMergeTransitionToAll">应用到全部</button>
                    <!-- ★ Sprint 40 T3: 音效音量 (全局, 默认 -14dB = 比人声低但听得见) -->
                    <span class="dim" style="font-size:11px">音效音量</span>
                    <input v-model.number="mergeSfxVolumeDb" type="number" min="-60" max="0" step="1" class="merge-transition-input" style="width:56px" @change="saveMergeSfxSettings" />
                    <span class="dim" style="font-size:11px">dB</span>
                    <!-- ★ Sprint 46 T1/T2 (PM msg-20261115-186): 音效素材上传 (音效目录跟 BGM 一样是空的 → 用户会碰到一样的问题) -->
                    <span class="dim" style="font-size:11px">音效素材</span>
                    <button class="btn btn-sm" :disabled="sfxUploading" @click="sfxFileInput?.click()">
                      {{ sfxUploading ? '上传中…' : '上传音效' }}
                    </button>
                    <input ref="sfxFileInput" type="file" class="hidden-file-input" accept=".mp3,.wav,.m4a,.aac,.flac,.ogg,.opus" @change="onSfxFileSelected" />
                  </div>
                  <div v-for="r in mergeTransitionRows" :key="r.index" class="merge-transition-row">
                    <span class="mono dim" style="font-size:11px; width:70px">#{{ r.index + 1 }}→#{{ r.index + 2 }}</span>
                    <select v-model="r.type" class="merge-transition-select">
                      <option v-for="t in mergeTransitionTypes" :key="t" :value="t">{{ t }}</option>
                    </select>
                    <input v-model.number="r.durationSec" type="number" class="merge-transition-input" min="0.1" max="2" step="0.05" />
                    <span class="dim" style="font-size:11px">秒</span>
                    <!-- ★ Sprint 40 T3: 这一刀切点放的音效 (默认不加) -->
                    <span class="dim" style="font-size:11px">音效</span>
                    <select v-model="r.sfx" class="merge-transition-select" @change="saveMergeSfxSettings">
                      <option value="">不加</option>
                      <option v-for="f in sfxFiles" :key="f.name" :value="f.name">{{ f.name }} · {{ f.durationSec.toFixed(1) }}s</option>
                    </select>
                  </div>
                  <div v-if="sfxLoadError" class="merge-transition-row">
                    <span class="dim" style="font-size:11px; color: var(--error)">音效库加载失败: {{ sfxLoadError }} —— 刷新页面重试</span>
                  </div>
                  <!-- ★ Sprint 46 T3: 不再显示"音效目录 data/media/sfx/ 里还没有音频文件"这种路径教学文字 -->
                  <div v-else-if="!sfxFiles.length" class="merge-transition-row">
                    <span class="dim" style="font-size:11px">还没有音效素材 —— 点【上传音效】添加</span>
                  </div>
                </div>

              <!-- ★ Sprint 39 T3: 全片统一调色面板 -->
                <div v-if="mergeGradeOpen" class="merge-transition-panel">
                  <label class="merge-transition-row" style="cursor:pointer">
                    <input type="checkbox" v-model="mergeGrade.enabled" />
                    <span style="font-size:11px">启用全片统一调色 (消除各镜之间的色调/亮度漂移)</span>
                  </label>
                  <div class="merge-transition-row">
                    <span class="dim" style="font-size:11px; width:52px">亮度</span>
                    <input v-model.number="mergeGrade.brightness" type="number" min="-1" max="1" step="0.01" class="merge-transition-input" :disabled="!mergeGrade.enabled" />
                    <span class="dim" style="font-size:11px">-1 ~ 1 (0 = 不动)</span>
                  </div>
                  <div class="merge-transition-row">
                    <span class="dim" style="font-size:11px; width:52px">对比度</span>
                    <input v-model.number="mergeGrade.contrast" type="number" min="0.5" max="2" step="0.01" class="merge-transition-input" :disabled="!mergeGrade.enabled" />
                    <span class="dim" style="font-size:11px">0.5 ~ 2 (1 = 不动)</span>
                  </div>
                  <div class="merge-transition-row">
                    <span class="dim" style="font-size:11px; width:52px">饱和度</span>
                    <input v-model.number="mergeGrade.saturation" type="number" min="0" max="3" step="0.01" class="merge-transition-input" :disabled="!mergeGrade.enabled" />
                    <span class="dim" style="font-size:11px">0 ~ 3 (1 = 不动)</span>
                  </div>
                </div>

              <template v-if="mergeUrl">
                <video :src="'/' + mergeUrl" controls class="export-video" />
                <div class="export-bar">
                  <span class="tag tag-success">拼接完成</span>
                  <span v-if="mergeIsPartial" class="tag tag-warning" style="margin-left:6px">部分拼接</span>
                  <span class="dim" style="font-size:12px">{{  mergeMergedShotCount  }} 镜头{{ mergeTitleCard.enabled ? ' + 片头' : '' }} · {{  mergeDisplayDuration  }}s</span>
                  <!-- ★ Sprint 38 追加单 166 (PM msg-20261110-166): 【重新拼接】入口 ——
                       成片旁边给一个按钮 (成片不藏起来): 改了转场时长想再试一版 / 某镜合成出错想重来,
                       都能从这里再拼一次; 流程与首次拼接一致 (按钮变『拼接中...』不可点, 完成后换成新成片) -->
                  <button
                    class="btn btn-sm ml-auto"
                    :disabled="merging || mergeSelectedCount === 0"
                    title="用当前的合成结果重新拼一次 (改了转场时长 / 某镜合成出错想重来时用)"
                    @click="doMerge"
                  >
                    {{ merging ? '拼接中...' : '重新拼接' }}
                  </button>
                  <a :href="'/' + mergeUrl" download class="btn btn-primary">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                    下载视频
                  </a>
                </div>
                <!-- ★ 单 010: 被跳过的镜 (勾了但合成失败) → 明确回报镜号 + 原因, 不静默少镜 -->
                <div v-if="mergeSkippedList.length" class="merge-note merge-note-error" style="margin-top:8px">
                  跳过了 {{ mergeSkippedList.length }} 个分镜:
                  <span v-for="(sk, i) in mergeSkippedList" :key="sk.id">
                    <template v-if="i > 0">、</template>#{{ sk.shot }} ({{ sk.reason }})
                  </span>
                </div>
                <!-- ★ 重新拼接进行中 → 旧成片仍然可见, 但要告诉用户在跑 (别让用户以为没点上) -->
                <div v-if="merging" class="empty-desc" style="margin-top:8px">
                  正在重新拼接 {{ mergeSelectedCount }} 个分镜{{ mergeTitleCard.enabled ? ' + 片头' : '' }}, 完成后这里会换成新的成片 (旧成片先保留着)
                </div>
              </template>
              <template v-else>
                <div class="step-empty">
                  <div class="empty-visual">
                    <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                  </div>
                  <div class="empty-title">拼接选中的分镜</div>
                  <div class="empty-desc">将上面勾选的 {{ mergeSelectedCount }} 个分镜拼接为视频 (按镜号顺序)</div>
                  <button class="btn btn-primary" :disabled="mergeSelectedCount === 0 || merging" @click="doMerge" style="margin-top:12px">
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/></svg>
                    {{ merging ? '拼接中...' : '开始拼接' }}
                  </button>
                  <!-- ★ Sprint 38 T2-C: 拼接进行中 → 页面要能看出在跑 (别让用户以为没点上又点一次) -->
                  <div v-if="merging" class="empty-desc" style="margin-top:8px">
                    正在拼接 {{ mergeSelectedCount }} 个分镜, 完成后这里会出现成片 (可刷新页面继续等)
                  </div>
                </div>
              </template>

            </div>
            <div class="export-list">
              <div class="export-list-head">镜头概览</div>
              <div class="export-list-body">
                <div v-for="(sb, i) in sbs" :key="sb.id" class="exp-row">
                  <span class="mono dim" style="font-size:10px">#{{ String(i+1).padStart(2,'0') }}</span>
                  <span class="truncate" style="flex:1;font-size:11px">{{ sb.description || sb.title || '—' }}</span>
                  <span :class="['dot', hasComposed(sb) && 'ok']" />
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- Sprint 10 PM msg-20261014-001 task G: 视频生成定时计划 (Nuxt auto-import ~/components/VideoSchedulePlan.vue) -->
        <div v-else-if="exportTab === 'video-schedule'" class="export-host">
          <VideoSchedulePlan :episode-id="epId" />
        </div>
      </div>

      <!-- 图片模型选择弹窗 (chars/scenes/props 子 tab 共享) -->
      <ModelSelector
        :show="!!modelPopoverTab"
        title="选择图片模型"
        :options="imageConfigSelectOptions"
        :model-value="modelPopoverTab ? (imageConfigIds[modelPopoverTab] ?? null) : null"
        @update:model-value="(v) => { if (modelPopoverTab) imageConfigIds[modelPopoverTab] = v }"
        @close="closeModelPopover"
      />

      <!-- 视频模型选择弹窗 (videos 子 tab) -->
      <ModelSelector
        :show="videoModelPopoverOpen"
        title="选择视频模型"
        :options="videoConfigSelectOptions"
        :model-value="videoConfigIds['videos'] ?? null"
        empty-text="暂无视频模型配置，请先在设置中添加"
        @update:model-value="(v) => videoConfigIds['videos'] = v"
        @close="closeVideoModelPopover"
      />

      <!-- Sprint 6 Task E — 分镜拆解模型选择弹窗 (D2: 只覆盖 storyboard_planner, 用户测 DeepSeek) -->
      <ModelSelector
        :show="storyboardModelPopoverOpen"
        title="选择分镜模型"
        :options="textConfigSelectOptions"
        :model-value="selectedTextConfigId"
        empty-text="暂无文本模型配置，请先在设置中添加"
        @update:model-value="onTextConfigChange"
        @close="closeStoryboardModelPopover"
      />

      <!-- ★ msg-20261218-003: 全局 LLM 翻译模型选择弹窗（翻译 + 去敏改写 两条链路都受影响） -->
      <ModelSelector
        :show="translateModelPopoverOpen"
        title="选择 LLM 翻译模型（全局：翻译 + 去敏改写）"
        :options="textConfigSelectOptions"
        :model-value="translateModelValue"
        empty-text="暂无文本模型配置，请先在设置中添加"
        @update:model-value="onTranslateModelChange"
        @close="translateModelPopoverOpen = false"
      />

      <!-- ★ msg-20261217-004: 提取模型选择弹窗 (与分镜模型共用同一个选择) -->
      <ModelSelector
        :show="extractModelPopoverOpen"
        title="选择提取模型（与分镜模型共用）"
        :options="textConfigSelectOptions"
        :model-value="selectedTextConfigId"
        empty-text="暂无文本模型配置，请先在设置中添加"
        @update:model-value="onTextConfigChange"
        @close="extractModelPopoverOpen = false"
      />

      <div v-if="showBottomBubble" class="step-bubble">
        <button
          v-if="panel === 'script'"
          class="bubble-btn"
          :disabled="scriptStep === 0"
          @click="goPrevStep"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
          </svg>
          {{ prevStepLabel || '上一步' }}
        </button>
        <button
          v-else-if="panel === 'production'"
          class="bubble-btn"
          :disabled="prodTabIdx === 0"
          @click="prodTabIdx = Math.max(0, prodTabIdx - 1)"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>
          </svg>
          {{ prodTabDefs[Math.max(0, prodTabIdx - 1)]?.label || '上一步' }}
        </button>

        <div class="bubble-dots">
          <button
            v-for="step in bubbleSteps"
            :key="step.key"
            :class="['bubble-dot', { done: step.done, current: step.key === activeBubbleKey }]"
            @click="goSubStep(step.key)"
            :title="step.label"
          ></button>
        </div>

        <button
          v-if="panel === 'script'"
          class="bubble-btn primary"
          :disabled="!canGoNext"
          @click="goNextStep"
        >
          {{ nextStepLabel || '下一步' }}
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
          </svg>
        </button>
        <button
          v-else-if="panel === 'production'"
          class="bubble-btn primary"
          :disabled="panel === 'production' && prodTab === 'compose' && !canExport"
          @click="goNextProd"
        >
          {{  prodTabIdx < (prodTabDefs?.length ?? 0) - 1 ? (prodTabDefs[prodTabIdx + 1]?.label || '下一步') : '进入导出'  }}
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>
          </svg>
        </button>
      </div>

        <!-- 单变量重拍 modal -->
        <div v-if="retakeDialog" class="overlay" @click.self="closeRetakeDialog">
          <div class="card retake-dialog">
            <div class="retake-dialog-head">
              <div class="retake-dialog-title">单变量重拍</div>
              <button class="btn btn-ghost btn-icon" @click="closeRetakeDialog">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
              </button>
            </div>
            <div class="retake-dialog-body">
              <div v-if="retakeTargetSb" class="retake-dialog-target">
                <div class="retake-dialog-target-title">
                  镜头 #{{ sbs.indexOf(retakeTargetSb) + 1 }} · {{ retakeTargetSb.title || '(无标题)' }}
                </div>
                <div class="retake-dialog-target-meta">
                  已重拍 {{ retakeCount(retakeTargetSb) }} / {{ RETAKE_UI_SOFT_CAP }} 次
                  · 预估成本 ¥{{ retakeCostCNY(retakeTargetSb.duration || 10) }} / 次
                </div>
              </div>
              <div class="retake-dim-list">
                <div class="retake-dim-label">选择要改进的维度（只改这一个，其他不变）</div>
                <div class="retake-dim-grid">
                  <button
                    v-for="dim in RETAKE_DIMENSIONS"
                    :key="dim.key"
                    type="button"
                    :class="['retake-dim-pill', { active: retakeDimension === dim.key }]"
                    @click="retakeDimension = dim.key"
                  >
                    <span class="retake-dim-key">{{ dim.label }}</span>
                    <span class="retake-dim-hint">{{ dim.hint }}</span>
                  </button>
                </div>
              </div>
              <label class="field" style="margin-top:8px">
                <span class="field-label">具体反馈（可选）</span>
                <textarea
                  v-model="retakeUserNote"
                  class="textarea"
                  rows="3"
                  placeholder="例如：把暖色调压一点；让头发不要挡住脸；增加前景层次"
                />
              </label>
              <div class="retake-dialog-warn">
                <strong>提示：</strong>单变量重拍会在 LLM 端强制只调整选定维度；如果改动过大（丢失关键地点 / 人物 / 戏剧意图），系统会自动拒绝并提示你重试。
              </div>
            </div>
            <div class="retake-dialog-foot">
              <button class="btn" @click="closeRetakeDialog" :disabled="retakingId !== null">取消</button>
              <button
                class="btn btn-primary"
                :disabled="retakingId !== null || !retakeDimension"
                @click="submitRetake"
              >
                <Loader2 v-if="retakingId !== null" :size="11" class="animate-spin" />
                <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                {{ retakingId !== null ? '重拍中…' : '开始重拍' }}
              </button>
            </div>
          </div>
        </div>

      <div v-if="imageViewer.open && imageViewer.src" class="overlay image-viewer-overlay" @click.self="closeImageViewer">
        <div class="card image-viewer-dialog">
          <div class="image-viewer-head">
            <div class="image-viewer-title">{{ imageViewer.title || '图片预览' }}</div>
            <button class="btn btn-ghost btn-icon" @click="closeImageViewer">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
            </button>
          </div>
          <div class="image-viewer-body">
            <img :src="imageViewer.src" :alt="imageViewer.title || '图片预览'" class="image-viewer-img" />
          </div>
        </div>
      </div>
    </main>
    </div>

    <!-- V4 wizard 3 步 modal (PM msg-20261010-003) -->
    <Teleport to="body">
      <div v-if="wizardOpen" class="wizard-overlay" @click.self="closeWizard">
        <div class="wizard-modal">
          <header class="wizard-head">
            <h3 class="wizard-title">
              分步拆解分镜 (V4)
              <span v-if="stepStatus[1] === 'done'" class="wizard-title-msg">— 🎉 step1 完成! 现在调整 shot_plan 或继续 step2</span>
              <span v-else-if="stepStatus[2] === 'done'" class="wizard-title-msg">— 🎉 step2 完成! 检查 prompt 或继续 step3</span>
            </h3>
            <div class="wizard-progress">
              <span :class="['wizard-step', stepStatus[1]]">
                <Loader2 v-if="stepStatus[1] === 'running'" :size="13" class="animate-spin" />
                <svg v-else-if="stepStatus[1] === 'done'" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                <svg v-else-if="stepStatus[1] === 'error'" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/></svg>
                1. 规划
              </span>
              <span class="wizard-arrow">→</span>
              <span :class="['wizard-step', stepStatus[2]]">
                <Loader2 v-if="stepStatus[2] === 'running'" :size="13" class="animate-spin" />
                <svg v-else-if="stepStatus[2] === 'done'" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                <svg v-else-if="stepStatus[2] === 'error'" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/></svg>
                2. 详情
              </span>
              <span class="wizard-arrow">→</span>
              <span :class="['wizard-step', stepStatus[3]]">
                <Loader2 v-if="stepStatus[3] === 'running'" :size="13" class="animate-spin" />
                <svg v-else-if="stepStatus[3] === 'done'" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                <svg v-else-if="stepStatus[3] === 'error'" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/></svg>
                3. 写入
              </span>
            </div>
            <button class="wizard-close" @click="closeWizard" title="关闭">×</button>
          </header>

          <section class="wizard-body">
            <!-- Step 1: 规划 -->
            <template v-if="currentStep === 0 || currentStep === 1">
              <p class="wizard-tip">step1: LLM 给出本集所有镜头的 shot_plan (scene_id + duration + intent + character_ids)。可调整 shot 数 / duration。</p>
              <!-- QA msg-20261010-008 ISSUE-B: modal 内联 status banner (不只 toast), running 蓝 / done 绿 / error 红 -->
              <div v-if="stepStatus[1] === 'running'" class="wizard-status wizard-status-running">
                <Loader2 :size="16" class="animate-spin" />
                <span>正在执行 step1 (LLM 规划)... 大约 30-60 秒</span>
              </div>
              <div v-else-if="stepStatus[1] === 'error'" class="wizard-status wizard-status-error">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                <span>step1 失败: {{ error }}</span>
                <button class="btn btn-sm" @click="runStep1">重试</button>
              </div>
              <!-- Sprint 23 Task D: prompt 模板选择 (默认通用 = 现有行为不变, 用户拍板 D3) -->
              <div class="wizard-template-row">
                <span class="wizard-template-label">提示词模板</span>
                <div class="tpl-seg">
                  <button
                    v-for="t in PROMPT_TEMPLATES"
                    :key="t.id"
                    class="tpl-seg-btn"
                    :class="{ active: templateId === t.id }"
                    :title="t.hint"
                    :disabled="wizardLoading"
                    @click="onPickTemplate(t.id)"
                  >{{ t.name }}</button>
                </div>
                <span class="dim" style="font-size:11px;">{{ PROMPT_TEMPLATES.find(t => t.id === templateId)?.hint }}</span>
              </div>
              <div v-if="currentStep === 0" class="wizard-action">
                <button class="btn btn-primary" :disabled="wizardLoading" @click="runStep1">
                  <Loader2 v-if="wizardLoading" :size="12" class="animate-spin" />
                  开始 step1 (LLM 规划)
                </button>
              </div>
              <div v-else class="wizard-table-wrap">
                <table class="wizard-table">
                  <thead>
                    <tr><th>#</th><th>scene</th><th>duration</th><th>intent</th><th>action</th><th>操作</th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="shot in step1Plan" :key="shot.shot_number">
                      <td>{{ shot.shot_number }}</td>
                      <td>{{ shot.scene_id }}</td>
                      <td>
                        <input type="number" min="2" max="15" :value="shot.duration"
                          @change="updateShotDuration(shot.shot_number, Number(($event.target as HTMLInputElement).value))" />
                      </td>
                      <td>{{ shot.intent_function }}</td>
                      <td>{{ shot.action }}</td>
                      <td>
                        <button class="btn btn-sm" @click="wizardRemoveShot(shot.shot_number)">删除</button>
                      </td>
                    </tr>
                  </tbody>
                </table>
                <p class="wizard-stat">共 {{ step1Plan?.length ?? 0 }} 镜, 总时长 {{ wizardTotalDuration ?? 0 }}s</p>
                <button class="btn btn-sm" @click="wizardAddShot">+ 添加镜头</button>
                <div class="wizard-actions">
                  <button class="btn" @click="runStep1" :title="'重跑 step1 LLM'">重跑 step1</button>
                  <button class="btn btn-primary" :disabled="wizardLoading" @click="runStep2">
                    <Loader2 v-if="wizardLoading" :size="12" class="animate-spin" />
                    下一步: step2 (LLM 详情)
                  </button>
                </div>
              </div>
            </template>

            <!-- Step 2: 详情 -->
            <template v-else-if="currentStep === 2">
              <p class="wizard-tip">step2: LLM 给出每个镜头的 image_prompt_permanent (5 维 enum 结构) + plot_state。可编辑 prompt。</p>
              <div v-if="stepStatus[2] === 'running'" class="wizard-status wizard-status-running">
                <Loader2 :size="16" class="animate-spin" />
                <span>正在执行 step2 (LLM 详情)... 大约 30-60 秒</span>
              </div>
              <div v-else-if="stepStatus[2] === 'error'" class="wizard-status wizard-status-error">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                <span>step2 失败: {{ error }}</span>
                <button class="btn btn-sm" @click="runStep2()">重试</button>
              </div>
              <div class="wizard-table-wrap">
                <table class="wizard-table">
                  <thead>
                    <tr><th>#</th><th>剧情 (5 维 + plot_state)</th><th>摄影参数</th></tr>
                  </thead>
                  <tbody>
                    <tr v-for="det in step2Details" :key="det.shot_number">
                      <td>{{ det.shot_number }}</td>
                      <td>
                        <div v-if="det.image_prompt_permanent" class="wizard-perm">
                          <div class="wizard-section-heading">人物外貌</div>
                          <div v-for="(t, i) in det.image_prompt_permanent.character_traits" :key="i" class="wizard-trait">
                            <span class="wizard-cat">[{{ t.category }}]</span> {{ t.value }}
                          </div>
                          <div class="wizard-section-heading">场景氛围</div>
                          <div class="wizard-trait">{{ (det.image_prompt_permanent.scene_aesthetic || []).join(' / ') }}</div>
                          <div class="wizard-section-heading">瞬时动作</div>
                          <textarea
                            class="wizard-prompt-edit"
                            :value="det.image_prompt_plot_state || ''"
                            @input="updateDetailPrompt(det.shot_number, 'image_prompt_plot_state', ($event.target as HTMLTextAreaElement).value)"
                            rows="3"
                          />
                          <div class="wizard-section-heading">描述</div>
                          <textarea
                            class="wizard-prompt-edit"
                            :value="det.description || ''"
                            @input="updateDetailPrompt(det.shot_number, 'description', ($event.target as HTMLTextAreaElement).value)"
                            rows="2"
                          />
                        </div>
                      </td>
                      <td>
                        <div v-if="det.image_prompt_permanent" class="wizard-perm">
                          <div class="wizard-section-heading">摄影</div>
                          <div class="wizard-trait">景别: {{ det.image_prompt_permanent.shot_type_ref || '—' }}</div>
                          <div class="wizard-trait">角度: {{ det.image_prompt_permanent.angle || '—' }}</div>
                          <div class="wizard-trait">运镜: {{ det.image_prompt_permanent.movement || '—' }}</div>
                        </div>
                      </td>
                    </tr>
                  </tbody>
                </table>
                <div class="wizard-actions">
                  <button class="btn" :disabled="wizardLoading" @click="() => runStep2(step1Plan)">重跑 step2</button>
                  <button class="btn btn-primary" :disabled="wizardLoading" @click="runStep3">
                    <Loader2 v-if="wizardLoading" :size="12" class="animate-spin" />
                    下一步: step3 (写入 DB)
                  </button>
                </div>
              </div>
            </template>

            <!-- Step 3: 完成 -->
            <template v-else-if="currentStep === 3">
              <div v-if="stepStatus[3] === 'running'" class="wizard-status wizard-status-running">
                <Loader2 :size="16" class="animate-spin" />
                <span>正在执行 step3 (持久化 + DB 事务)... 大约 5-15 秒</span>
              </div>
              <div v-else-if="stepStatus[3] === 'error'" class="wizard-status wizard-status-error">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                <span>step3 失败: {{ error }}</span>
                <button class="btn btn-sm" @click="runStep3">重试</button>
              </div>
              <div v-else class="wizard-done">
                <p>✓ V4 wizard 3 步完成: 创建 {{ step2Details?.length ?? 0 }} 个分镜, 已写入 storyboards 表</p>
                <button class="btn btn-primary" @click="closeWizard">关闭</button>
              </div>
            </template>
          </section>
        </div>
      </div>
    </Teleport>

    <!-- ★ [piweb] msg-20261221-006: 剧本格式化预览（纯规则，不改内容；逐字校验通过才允许应用） -->
    <div v-if="formatDialog" class="modal-overlay" @click.self="formatDialog = false">
      <div class="modal" style="max-width:860px">
        <div class="modal-head">
          <div class="modal-title">格式化剧本（不改原文）</div>
          <button class="btn btn-sm btn-ghost" @click="formatDialog = false">关闭</button>
        </div>
        <div class="modal-body">
          <div class="dim" style="font-size:12px;margin-bottom:10px">
            纯规则转换，<b>不调 LLM</b>：把叙述拆成「动作行 + 角色：台词行」，台词逐字搬，一个字都不改；
            逐字校验通过才允许应用。说话人判不出的行写成 <b>待确认：</b>，可手工改或点下面一键填。
          </div>
          <div style="display:flex;gap:10px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
            <span class="tag tag-success" v-if="formatStats">{{ formatStats.dialogueLines }} 句台词</span>
            <span class="tag" :class="formatStats && formatStats.pendingSpeakers > 0 ? 'tag-warning' : ''" v-if="formatStats">
              {{ formatStats.pendingSpeakers }} 处待确认
            </span>
            <button
              v-if="formatStats && formatStats.pendingSpeakers > 0"
              class="btn btn-sm"
              @click="fillPendingSpeakers"
            >一键填全部待确认（按上文最近角色）</button>
            <span class="dim" style="font-size:12px">填完仍可手工改</span>
          </div>
          <textarea v-model="formatPreview" class="textarea" rows="18" spellcheck="false" />
        </div>
        <div class="modal-foot">
          <button class="btn" @click="formatDialog = false">取消</button>
          <button class="btn btn-primary" @click="applyFormat">应用（写入剧本）</button>
        </div>
      </div>
    </div>

    <!-- ★ [piweb] msg-20261221-008: 角色改名 / 别名（页面级弹窗） -->
    <div v-if="charEditOpen" class="modal-overlay" @click.self="charEditOpen = false">
      <div class="modal" style="max-width:520px">
        <div class="modal-head">
          <div class="modal-title">编辑角色 · {{ charEditForm.oldName }}</div>
          <button class="btn btn-sm btn-ghost" @click="charEditOpen = false">关闭</button>
        </div>
        <div class="modal-body">
          <div class="dim" style="font-size:12px;margin-bottom:10px">
            改角色名不影响已有音色与镜头绑定；<b>旧名会自动加进别名</b>，所以剧本里还写着旧说话人（如「手后面的声音」）时，
            配音和分镜拆解照样能匹配到这个角色。
          </div>
          <label class="field">
            <span class="field-label">角色名</span>
            <input v-model="charEditForm.name" class="input" placeholder="例: 神秘人" />
          </label>
          <label class="field">
            <span class="field-label">别名 <span class="dim" style="font-weight:normal;font-size:11px">(逗号分隔；剧本里的旧说话人放这里)</span></span>
            <input v-model="charEditForm.aliases" class="input" placeholder="例: 手后面的声音, 铁门后的声音" />
          </label>
        </div>
        <div class="modal-foot">
          <button class="btn" @click="charEditOpen = false">取消</button>
          <button class="btn btn-primary" :disabled="charEditSaving" @click="saveCharEdit">{{ charEditSaving ? '保存中…' : '保存' }}</button>
        </div>
      </div>
    </div>

    <!-- Sprint 13 Task E: 批量下载弹窗 (Nuxt 3 components/ auto-import, 无需显式 import) -->
    <BatchDownloadModal
      v-model:open="batchDownloadOpen"
      :title="batchDownloadTitle"
      :shots="batchDownloadShots"
      :episode-label="batchDownloadEpisodeLabel"
    />
  </div>
</template>

<script setup lang="ts">
import { toast } from 'vue-sonner'
import {
  Users, MapPin, Video, ImageIcon, Layers, Mic2, FileText, FolderKanban, Clapperboard, Download, Package, Loader2,
} from 'lucide-vue-next'
import { dramaAPI, episodeAPI, storyboardAPI, characterAPI, sceneAPI, propsAPI, imageAPI, videoAPI, composeAPI, mergeAPI, mediaLibraryAPI, gridAPI, aiConfigAPI, voicesAPI, agentAPI, downloadBinaryFile, autodlResolutionAPI, promptOverrideAPI } from '~/composables/useApi'
// ★ msg-20261214-012: 人工新建条目标记（sort_order = -1）⇒ 删除提示分两类
import { isManuallyCreatedCharacter } from '~/utils/manual-character-flag'
// ★ Sprint 41 追加单 177: 视频卡片懒加载 (默认只挂封面图, 点了才挂 <video>)
import { useLazyVideoCards } from '~/composables/useLazyVideoCards'
// ★ Sprint 58 追加 (PM msg-20261124-230): 档位显示备注 (803 的 768p 只有竖屏)
import { resolutionTierLabel } from '~/utils/resolution-tier-label'
// ★ [piweb] msg-20261223-003: 分辨率档位按 provider 分流（grsai → 480p/720p/1080p）
import { resolveVideoResolutionTiers } from '~/utils/video-resolution-by-provider'
// ★ msg-20261201-002: 预览容器比例跟随剧集画幅 (方案 A)
import { aspectRatioCss, isPortraitAspectRatio } from '~/utils/aspect-ratio'
// ★ msg-20261206-022: 三个图片批量入口的【同类互斥】纯函数 (按钮禁用 + 文案)
import { canStartBatchImage, batchImageButtonLabel } from '~/utils/batch-image-guard'
// ★ qa-20261202-001: 拼接范围列表每行只显示一行短标题 (不铺整段 description)
import { mergeShotShortTitle } from '~/utils/merge-shot-title'
import { useAgent } from '~/composables/useAgent'
import { useEpisodeContext } from '~/composables/useEpisodeContext'
import { useImageGeneration } from '~/composables/useImageGeneration'
import { useVideoGeneration } from '~/composables/useVideoGeneration'
import { useGridTool } from '~/composables/useGridTool'
import { useStoryboardEdit } from '~/composables/useStoryboardEdit'
// ★ Sprint 33 T7 (PM msg-20261103-140): 过渡镜标记 (is_transition / transition_kind 两种字段名都兼容)
import { isTransitionShot, transitionKindOf } from '~/utils/transition'
// ★ msg-20261203-003: 过渡镜尾帧的展示口径 (只展示首帧 + 详情面板写明『尾帧＝后一镜首帧』)
import { showShotTailCell, transitionTailDetailLabel } from '~/utils/transition-tail-frame'
import { useEpisodePipeline } from '~/composables/useEpisodePipeline'
import { useStoryboardPlanner } from '~/composables/useStoryboardPlanner'
import { isStyleUnselected, STYLE_GATE_HINT, STYLE_CLEARED_HINT } from '~/utils/style-gate'
import { episodeApiUrl, readableErrorMessage } from '~/utils/episode-api-url'
import { unwrapData } from '~/utils/api-envelope'
import { imageModelLabel } from '~/utils/image-model-label'
import { useStyleThumbs } from '~/composables/useStyleThumbs'
import { useStylePresets } from '~/composables/useStylePresets'
import { useConfigLoading } from '~/composables/useConfigLoading'
import { useShotTTS } from '~/composables/useShotTTS'
import { useEpisodeAgents } from '~/composables/useEpisodeAgents'
import { $fetch } from 'ofetch'
import BaseSelect from '~/components/BaseSelect.vue'
// ★ qa-20261209-001: 『按数据进度定位步骤』的纯函数口径 (只在首次加载时用)。
import { locateEpisodeStepByProgress, EPISODE_STEP_STORYBOARD } from '~/utils/episode-step-locate'
// ★ msg-20260729-024: 音色页两级筛选器 + 条目标签 + 音色下拉 label + 跨语种软提示（纯函数口径，可离线断言）
import {
  buildCountryOptions, buildDialectOptions, isDialectFilterVisible, filterVoiceProfiles,
  voiceTagChips, resolveCharacterLanguage, crossLanguageHint, buildAudioModelOptions, parseAudioModels,
  // ★ msg-20260729-026: 本集音频模型下拉的选项（★ :value = 纯模型名）
  buildEpisodeAudioModelOptions,
} from '~/utils/voice-language-filter'

definePageMeta({ layout: 'studio' })

const route = useRoute()
const dramaId = Number(route.params.id)
const episodeNumber = Number(route.params.episodeNumber)

const panel = ref('script')
const { running: rn, runningType: rt, run: runAgentBase } = useAgent()

const {
  drama, episode, chars, scenes, keyProps, sbs, mergeData,
  localRaw, localScript, scriptStep,
  rawContent, scriptContent, epId, rawLen, scriptLen,
  charsVoiced, voiceSampleCount, composedCount, mergeUrl,
  saveRaw, saveScr,
} = useEpisodeContext()
// Configs (image/video/audio AI providers) + voice profile loading
const {
  imageConfigs, videoConfigs, audioConfigs, textConfigs, voiceProfiles,
  fallbackVoiceProfiles,
  voiceSelectOptions, videoConfigSelectOptions, imageConfigSelectOptions, textConfigSelectOptions,
  lockedImageConfigId, lockedVideoConfigId, lockedAudioConfigId, lockedAudioProvider,
  lockedImageConfigLabel, lockedVideoConfigLabel, lockedAudioConfigLabel,
  configLabel, loadConfigs, inferVoiceGender, mapVoiceProfile, loadVoices, getVoiceProfile,
  parseModelValue,
} = useConfigLoading({
  ctx: { episode },
})


// Storyboard detail-panel editing: provides getStoryboardCharacterNames + getSceneName
// for downstream useImageGeneration / useVideoGeneration / useGridTool composables.
const {
  selectedSb,
  analyzingIntentionId, evaluatingId, retakingId,
  retakeDialog, retakeTargetSb, retakeDimension, retakeUserNote,
  shotTypes, shotAngles, shotMovements,
  NEGATIVE_PROMPT_PRESETS, dramaticFunctions, evalDimensions,
  RETAKE_UI_SOFT_CAP, RETAKE_COST_CNY_PER_SHOT, RETAKE_DIMENSIONS,
  applyStylePreset, updateField, toCamel,
  parseIntention, intentionField, updateIntentionField, analyzeIntention,
  evalScore, hasEvalScores, evalAverage, evalTone, evaluateStoryboard,
  eventDensity, eventList, eventCount, eventDensityTone,
  safetyFlagged, safetyNotes, safetyOriginal,
  retakeCount, retakeVariable, retakeAtCap, retakeDimLabel, retakeCostCNY,
  openRetakeDialog, closeRetakeDialog, submitRetake,
  getStoryboardCharacterIds, getStoryboardCharacterNames,
  isStoryboardCharacterSelected, toggleStoryboardCharacter,
  getSceneName, deleteShot,
  // ★ Sprint 29 Task A/B + follow-up Task D (中文框三段展示)
  zhPromptText, savingPrompts, saveShotPrompts,
  zhPromptSections, zhSectionsMode, zhFreeText, zhSectionDefs,
} = useStoryboardEdit({
  ctx: { sbs, chars, scenes },
  refresh,
})

// ★ Sprint 30 Task B/D (PM msg-20261029-132): 道具↔分镜 手动关联
//   入口在【镜头图片】页 (道具图只在生图时被消费, 放视频生成页会让用户以为对视频生效)
const propAssignOpen = ref(false)

// ★ msg-20261214-011 (AC2): 人工新增角色条目（创建 + 绑本集 + 出图入口）
const newCharOpen = ref(false)
const savingNewChar = ref(false)
// ★ 6 维枚举（与后端 permanent_traits 的 6 维口径一致）
const NEW_CHAR_TRAIT_CATEGORIES = ['gender', 'age', 'face', 'hair', 'body', 'outfit']
const newCharForm = reactive({
  name: '',
  role: '',
  description: '',
  personality: '',
  voiceStyle: '',
  isNonHuman: false,
  outfitText: '',
  traits: [] as Array<{ category: string; value: string }>,
})
function openNewCharForm() {
  newCharForm.name = ''
  newCharForm.role = ''
  newCharForm.description = ''
  newCharForm.personality = ''
  newCharForm.voiceStyle = ''
  newCharForm.isNonHuman = false
  newCharForm.outfitText = ''
  newCharForm.traits = [{ category: 'face', value: '' }]
  newCharOpen.value = true
}
function addNewCharTrait() {
  newCharForm.traits.push({ category: 'face', value: '' })
}
function removeNewCharTrait(idx: number) {
  if (idx >= 0 && idx < newCharForm.traits.length) newCharForm.traits.splice(idx, 1)
}
// ★ msg-20261214-012 (AC1/AC2): 删除角色 —— 二次确认 + 两类条目不同提示
const deletingCharId = ref<number | null>(null)
/** ★ AC2: 确认文案区分两类条目 —— ①人工新建（sort_order = -1 标记）②拆解自动产出 */
function charDeleteConfirmText(c: any): string {
  const name = String(c?.name || '')
  if (isManuallyCreatedCharacter(c)) {
    return `确定删除角色条目「${name}」吗？\n\n· 删除后不再出现，重拆不会自动重建（它不是拆解自动产出的）\n· 只是软删（数据保留，可由技术手段恢复）`
  }
  return `确定删除角色「${name}」吗？\n\n· 该角色由拆解自动生成，重跑整集拆解后可能再次出现\n· 只是软删（数据保留，可由技术手段恢复）`
}
async function askDeleteChar(c: any) {
  const ok = window.confirm(charDeleteConfirmText(c))
  if (!ok) return
  const id = Number(c?.id)
  if (!id) return
  deletingCharId.value = id
  try {
    await characterAPI.remove(id)
    toast.success(`已删除角色「${c?.name}」`)
    // ★ AC1: 刷新本集角色列表 ⇒ 卡片立即消失, 页头『需生成形象角色』计数与批量生成清单同步更新
    //   （计数/清单复用 msg-20261214-003 的 canGenCharImages 口径, 这里只需重新取列表）
    if (episode.value?.id) {
      const list: any = await episodeAPI.characters(episode.value.id)
      chars.value = list || []
    }
  } catch (err: any) {
    toast.error(err?.message || '删除角色失败')
  } finally {
    deletingCharId.value = null
  }
}

async function saveNewChar() {
  const name = (newCharForm.name || '').trim()
  if (!name) { toast.error('角色名称必填'); return }
  savingNewChar.value = true
  try {
    await characterAPI.create({
      episode_id: episode.value?.id ?? epId.value,
      name,
      role: newCharForm.role,
      description: newCharForm.description,
      personality: newCharForm.personality,
      voice_style: newCharForm.voiceStyle,
      is_non_human: newCharForm.isNonHuman,
      permanent_traits: newCharForm.traits
        .filter((t: any) => (t.value || '').trim())
        .map((t: any) => ({ category: t.category, value: (t.value || '').trim() })),
      permanent_outfit: (newCharForm.outfitText || '').split('\n').map((s: string) => s.trim()).filter(Boolean),
    })
    newCharOpen.value = false
    toast.success(`已新增角色条目「${name}」, 可点『重新生成』/『重新生成面部三视图』出图`)
    // ★ 刷新本集角色列表 ⇒ 新条目立刻出现, 并计入页头『需生成形象角色』与批量清单（AC3）
    if (episode.value?.id) {
      const list: any = await episodeAPI.characters(episode.value.id)
      chars.value = list || []
    }
  } catch (err: any) {
    toast.error(err?.message || '新增角色条目失败')
  } finally {
    savingNewChar.value = false
  }
}
const propAssignShot = ref<any>(null)
const propAssignSelected = ref<number[]>([])
const propAssignSaving = ref(false)

/** 该镜已关联的 prop_id 集合 */
// ★ msg-20261210-041: 分镜行【场景名称】标签的取值 (纯函数)
import { sceneLabelOf } from '~/utils/shot-scene-ref'

function propIdsOf(sb: any): number[] {
  return Array.isArray(sb?.prop_ids) ? sb.prop_ids.map(Number).filter(Boolean) : []
}
function propById(id: number) {
  return (keyProps.value || []).find((p: any) => Number(p.id) === Number(id))
}
function propName(id: number): string {
  return propById(id)?.name || `道具#${id}`
}

/**
 * ★ msg-20261210-041: 本镜关联【场景名称】(只显示文字)。
 *   规则: 本镜 scene_id → scenes 里的 location, 需要时带 time; 无场景 ⇒ 空字符串 (不显示标签)。
 */
function sceneNameOf(sb: any): string {
  // ★ msg-20261210-041: 走纯函数 (与前端 shot-scene-ref.ts 同源 ⇒ 离线可断言)
  return sceneLabelOf(sb, scenes.value || [])
}

/** 该道具已关联的镜号 (升序) —— 用来排序 + 显示徽标 */
function propShotNumbers(propId: number): number[] {
  return (sbs.value || [])
    .filter((sb: any) => propIdsOf(sb).includes(Number(propId)))
    .map((sb: any) => Number(sb.storyboard_number ?? sb.storyboardNumber ?? 0))
    .filter((n: number) => n > 0)
    .sort((a: number, b: number) => a - b)
}

/**
 * 弹窗里的道具排序 (PM 决策 D6):
 *   主排序键 = 该道具已关联的【最小镜号】, 有关联的排在前面; 未关联的按道具 id 排 (≈ 剧本提及顺序)。
 *   ★ 不用 props.first_storyboard_number (实测是噪声字段)。
 */
const propAssignList = computed(() => {
  const props = [...(keyProps.value || [])]
  const minShot = (p: any) => {
    const nums = propShotNumbers(Number(p.id))
    return nums.length ? nums[0] : 99999
  }
  return props.sort((a: any, b: any) => {
    const sa = minShot(a), sb2 = minShot(b)
    if (sa !== sb2) return sa - sb2
    return Number(a.id) - Number(b.id)
  })
})

function openPropAssign(sb: any) {
  propAssignShot.value = sb
  propAssignSelected.value = [...propIdsOf(sb)]
  propAssignOpen.value = true
}
function closePropAssign() {
  propAssignOpen.value = false
  propAssignShot.value = null
  propAssignSelected.value = []
}
function togglePropAssign(id: number) {
  const i = propAssignSelected.value.indexOf(id)
  if (i >= 0) propAssignSelected.value.splice(i, 1)
  else propAssignSelected.value.push(id)
}

async function savePropAssign() {
  const sb = propAssignShot.value
  if (!sb?.id) return
  propAssignSaving.value = true
  try {
    await storyboardAPI.update(sb.id, { prop_ids: [...propAssignSelected.value] })
    sb.prop_ids = [...propAssignSelected.value]
    propAssignOpen.value = false
    toast.success('已保存道具关联')
    // ★ Sprint 30 Task D: 参考图变了 → 该镜已有的首帧/尾帧不再反映新关联, 要提示重新生成
    //   (不自动重生成 —— 批量重生成由用户在生成环节自己决定, 自动跑会烧额度)
    if (getFirstFrame(sb) || getLastFrame(sb)) {
      toast.warning('参考图已变化, 需重新生成首帧/尾帧才生效')
    }
  } catch (e: any) {
    toast.error(`保存失败: ${e?.message || '未知错误'}`)
  } finally {
    propAssignSaving.value = false
  }
}

// ★ msg-20261207-023: 画风 token 不再由前端拼进生图 prompt ——
//   原来前端把画风 token 挂在 prompt【最后】, 模型先被前面那大段内容描述带跑
//   (用户选『水彩』, 出来还是写实电影感)。现在统一由后端画风层注入: token 前置 + 尾巴按风格走。
// ★ Sprint 57 T3 (PM msg-20261123-225): 构建版本一致性 ——
//   2026-11-23 事故的根因之一 = 用户在一个【一直没关的旧标签页】里操作 (跑的是旧 bundle)
//   → 页面显示自己的构建号, 服务返回自己的构建号; 不一致 = 当前页面是旧版本。
const buildRuntimeConfig = useRuntimeConfig()
const pageBuildId = String((buildRuntimeConfig.public as any).buildId || 'dev')
const pageBuildLabel = String((buildRuntimeConfig.public as any).buildTime || 'dev')
const serverBuildId = ref('')
const serverBuildLabel = ref('')
/** 两边都是 dev (本地开发 / 没注入构建标识) → 不比较, 不打扰 */
const buildMismatch = computed(() =>
  !!serverBuildId.value
  && serverBuildId.value !== 'dev'
  && pageBuildId !== 'dev'
  && serverBuildId.value !== pageBuildId)

/** 查一次 /health 比对构建号; 不一致 → 返回 false (调用方要拦住, 别发请求) */
async function checkBuildVersion(): Promise<boolean> {
  try {
    const resp: any = await $fetch('/api/v1/health')
    const data = resp?.data ?? resp
    serverBuildId.value = String(data?.buildId || 'dev')
    serverBuildLabel.value = String(data?.buildTime || 'dev')
  } catch {
    // 查不到就不拦 (别因为 health 短暂不可用把正常操作全挡住)
    serverBuildId.value = ''
    serverBuildLabel.value = ''
    return true
  }
  if (buildMismatch.value) {
    toast.warning(`当前页面是旧版本 (页面构建 ${pageBuildLabel} · 服务构建 ${serverBuildLabel}) —— 请先刷新页面再操作`)
    return false
  }
  return true
}

/**
 * ★ 批量入口统一守卫: 版本不一致 → 【拦住, 一条生成请求都不发出去】
 *   (T3 的核心价值: 在要花钱的那一刻拦住)
 */
async function guardBatchAction(fn: (...a: any[]) => any, ...args: any[]) {
  if (!(await checkBuildVersion())) return
  await fn(...args)
}
/** 批量视频弹窗 (守卫通过后才开) */
function openBatchVideoDialog() { batchVideoDialogOpen.value = true }
function reloadPage() { if (import.meta.client) location.reload() }

// ★ Sprint 58 (PM msg-20261124-226): 生成页显示【当前生效的默认模型名】
//   全局默认 (设置页可配) > 本集锁定 > 清单第一个; 没配全局默认时维持现状显示
const globalDefaults = ref<Record<string, any>>({ image: null, video: null, translate: null, audio: null })
async function loadGlobalDefaults() {
  try {
    const resp: any = await $fetch('/api/v1/ai-configs/default-models')
    globalDefaults.value = (resp?.data ?? resp) || { image: null, video: null, translate: null, audio: null }
  } catch (e) {
    globalDefaults.value = { image: null, video: null, translate: null, audio: null }
  }
}
const imageDefaultTag = computed(() =>
  globalDefaults.value.image?.model ? `默认: ${globalDefaults.value.image.model}` : '默认')
const videoDefaultTag = computed(() =>
  globalDefaults.value.video?.model ? `默认: ${globalDefaults.value.video.model}` : '默认')

// ★ Claude: 分配音色面板里的「音频配置」切换器 — 已建集也能切音频 provider (audio_config_id 原来只在
//   建集时定死, 没入口)。选了即改本集锁定 → loadVoices 自动重载该 provider 的音色库。
const audioConfigOptions = computed(() => {
  const items = audioConfigs.value
    .filter(c => c.is_active !== false && c.is_active !== 'false')
    .map(c => ({ label: configLabel(c), value: c.id }))
  // 当前锁定值若不在选项里 (被删/被禁用), 补一条显示, 避免下拉空白
  if (lockedAudioConfigId.value && !items.some(i => i.value === lockedAudioConfigId.value)) {
    items.unshift({ label: lockedAudioConfigLabel.value || `配置 #${lockedAudioConfigId.value}`, value: lockedAudioConfigId.value })
  }
  return items
})
// 本地可写代理 — lockedAudioConfigId 是只读 computed (v-model 直绑会警告), 这里同步一份
const audioCfgSelect = ref<number | null>(null)
watch(lockedAudioConfigId, v => { audioCfgSelect.value = v }, { immediate: true })
async function switchAudioConfig() {
  if (!epId.value || !audioCfgSelect.value) return
  const next = audioCfgSelect.value
  if (next === lockedAudioConfigId.value) return   // 没变, 不动
  try {
    await episodeAPI.update(epId.value, { audio_config_id: next })
    episode.value.audio_config_id = next
    episode.value.audioConfigId = next
    // ★ msg-20260729-026: 换配置后旧模型可能不属于新配置的清单（后端会清掉本集锁定）⇒ 前端同步显示
    const nextCfg = (audioConfigs.value as any[]).find(c => Number(c.id) === next)
    const nextModels = parseAudioModels(nextCfg?.model ?? nextCfg?.models)
    if (episodeAudioModel.value && nextModels.length > 0 && !nextModels.includes(episodeAudioModel.value)) {
      episodeAudioModel.value = ''
    }
    await loadVoices()   // 重载新 provider 的音色库
    toast.success('已切换本集音频配置, 音色库已重载')
  } catch (e: any) {
    toast.error(`切换失败: ${e?.message || e}`)
  }
}

// ★ msg-20260729-024 —— 音色页两级筛选器（语种一级 + 方言二级）
//   一级选项 = 后端 GET /ai-voices 的 language 去重派生（★ 不硬编码语种清单）
//   ★ 二级【方言】只在【一级选中「中国」】时渲染（v-if ⇒ DOM 里不存在该元素）
const voiceCountryFilter = ref('')
const voiceDialectFilter = ref('')
// 一级切到别的语种 ⇒ 二级旧值作废（否则会筛出空集）
watch(voiceCountryFilter, () => { voiceDialectFilter.value = '' })
const voiceCountryOptions = computed(() => buildCountryOptions(voiceProfiles.value, { includeAll: true }))
const voiceDialectOptions = computed(() => buildDialectOptions(voiceProfiles.value, voiceCountryFilter.value, { includeAll: true }))
const showDialectFilter = computed(() => isDialectFilterVisible(voiceCountryFilter.value))
// ★ 筛选联动：音色库列表 + 角色「选择音色」下拉共用这一套可见集合（清空 ⇒ 全量）
const filteredVoiceProfiles = computed(() => filterVoiceProfiles(voiceProfiles.value, {
  country: voiceCountryFilter.value,
  dialect: voiceDialectFilter.value,
}))
// 下拉的可见条目 = 筛选后的音色（★ :value 仍是纯 voice_id —— 显示文案只在 label 里）
const filteredVoiceSelectOptions = computed(() => {
  const visible = new Set(filteredVoiceProfiles.value.map(v => v.id))
  // ★ qa-20260730-002 AC6: 当前【已分配】的音色即使被筛掉，也要把它的 voice_id 并进可见集合
  //   （否则下拉显示成空占位，与下方音色卡显示的已选音色对不上）
  for (const c of (chars.value as any[]) ?? []) {
    const vid = c?.voice_style || c?.voiceStyle
    if (vid) visible.add(String(vid))
  }
  return voiceSelectOptions.value.filter(o => visible.has(String(o.value)))
})

// ★ msg-20260729-024 —— 全局默认音频模型控件（★ 只写这一项；★ 后端取用顺序【页面显式 > 全局默认 > 本集配置 > 清单第一个】不改）
const audioDefaultModelOptions = computed(() => {
  const cfgId = Number(
    lockedAudioConfigId.value
    || audioCfgSelect.value
    || (audioConfigs.value as any[]).find(c => c?.is_active !== false)?.id
    || 0,
  )
  const cfg = (audioConfigs.value as any[]).find(c => Number(c.id) === cfgId)
  const d = globalDefaults.value?.audio
  return buildAudioModelOptions({
    configId: cfgId,
    models: parseAudioModels(cfg?.model ?? cfg?.models),
    current: String(d?.value || ''),
    currentLabel: d?.value ? `${d?.model || d?.value}（${d?.configName || '其它配置'}）` : null,
  })
})
const audioDefaultModelValue = computed(() => String(globalDefaults.value?.audio?.value || ''))
const audioDefaultModelHint = computed(() => {
  const d = globalDefaults.value?.audio
  if (!d?.model) return '未设置 —— 按现有回落口径取用（激活配置清单的第一个模型）'
  return `当前生效：${d.modelLabel || d.model}${d.configName ? `（${d.configName}）` : ''}`
})
async function setAudioDefaultModel(value: string) {
  const v = String(value ?? '')
  try {
    await aiConfigAPI.setDefaultModel('audio', v)
    await loadGlobalDefaults()
    toast.success(v ? '已更新全局默认音频模型' : '已清空全局默认音频模型')
  } catch (e: any) {
    toast.error(`保存失败: ${e?.message || e}`)
  }
}

// ★ msg-20260729-026 —— 本集音频模型（episodes.audio_model）
//   ★ :value 是【纯模型名】；选项来源 = 后端接口清单（当前音频配置的 models 清单），不硬编码
//   ★ 不选 = 不锁定 ⇒ 沿用原有取用口径（全局默认 > 本集配置清单第一个 > 回落）
const episodeAudioModel = ref<string>('')
const episodeAudioModelOptions = computed(() => {
  const cfgId = Number(lockedAudioConfigId.value || audioCfgSelect.value || 0)
  const cfg = (audioConfigs.value as any[]).find(c => Number(c.id) === cfgId)
  const opts = buildEpisodeAudioModelOptions({
    models: parseAudioModels(cfg?.model ?? cfg?.models),
    current: episodeAudioModel.value,
  })
  return [{ label: '跟随默认（不锁定本集）', value: '' }, ...opts]
})
async function onEpisodeAudioModelChange(value: string) {
  const v = String(value ?? '').trim()
  const prev = episodeAudioModel.value
  episodeAudioModel.value = v
  try {
    await episodeAPI.update(epId.value, { audio_model: v || null })
    toast.success(v ? `本集音频模型已切到 ${v}（试听与成片都按它走）` : '已取消本集音频模型锁定，回到默认取用口径')
  } catch (e: any) {
    episodeAudioModel.value = prev
    toast.error(`保存音频模型失败: ${e?.message || e}`)
  }
}

// ★ msg-20260729-024 —— 跨语种软提示（★ 只提示、不拦：判不出角色语种 ⇒ 不提示，不许误报）
const charVoiceHints = computed<Record<string, string>>(() => {
  const out: Record<string, string> = {}
  for (const c of (chars.value as any[]) ?? []) {
    const voiceId = c?.voice_style || c?.voiceStyle || ''
    if (!voiceId) continue
    const profile = getVoiceProfile(voiceId)
    if (!profile) continue
    const { language } = resolveCharacterLanguage({
      permanentTraits: c?.permanent_traits || c?.permanentTraits,
      scriptText: scriptContent.value,
    })
    const hint = crossLanguageHint({
      characterLanguage: language,
      voiceLanguage: profile.language,
      characterName: c?.name,
      voiceName: profile.label,
    })
    if (hint) out[c.id] = hint
  }
  return out
})

onMounted(() => { checkBuildVersion(); loadGlobalDefaults(); loadTranslateModel() })

// 视频/图片 config 显式 override 的 computed — 顶层 const, 模板 click handler 可访问
// (放到 useImageGeneration deps 里的话只在 composable 闭包内, template scope 拿不到 → click 时传 undefined → config_id 漏)
const imageConfigId = computed(() => imageConfigIds.value[prodTab.value] ?? null)
const videoConfigId = computed(() => videoConfigIds.value['videos'] ?? null)

/* ★ Sprint 55 T1 (PM msg-20261119-220): 批量视频的确认窗 */
const batchVideoDialogOpen = ref(false)
// 顶部选中的可能是复合格式 '<configId>:<workflow>' → 拆开给弹窗用
// ★ 2026-11-19 修: 用户没在顶部模型弹层手动选过 (videoConfigIds['videos'] 为空) 时,
//   不能再回落成"清单第一个" —— 那会选中别的 provider 甚至 is_active=0 的停用配置,
//   跟顶部显示的【本集锁定配置】对不上 (实机截图: 顶部 H3 / 弹窗 Agnes id=3)。
//   → 改用本集锁定的 video_config_id, 与顶部显示保持一致。
const currentVideoConfigId = computed<number | null>(() => {
  const raw = videoConfigId.value
  if (raw != null) {
    const id = Number(String(raw).split(':')[0])
    if (Number.isFinite(id)) return id
  }
  return lockedVideoConfigId.value ?? null
})
const currentVideoWorkflow = computed<string>(() => {
  const raw = videoConfigId.value
  if (!raw) return ''
  const parts = String(raw).split(':')
  return parts.length > 1 ? parts[1] : ''
})
// ★ 单 223 T2 候选镜 → ★ 2026-11-19 改成【全部镜】(新定义在 useVideoGeneration 之后, 要用到 isPendingVideo)
// ★ 单 223 T4: 批量提交进度
const batchVideoProgress = ref<{ submitted: number; total: number } | null>(null)
function onBatchVideoConfirm(payload: {
  configId: number | null
  workflow: string
  resolution: string | null
  shotIds: number[]
}) {
  // ★ 复合格式 '<configId>:<workflow>' —— 工作流一定是具体的 (弹窗里选的就是要下发的)
  const composite = payload.workflow
    ? `${payload.configId}:${payload.workflow}`
    : (payload.configId != null ? String(payload.configId) : videoConfigId.value)

  // ★ [piweb] msg-20261223-001: 点「确认生成」后【立刻关窗】, 批量提交/生成在后台继续。
  //   以前是 `await batchVideos(...)` 之后才关窗 ⇒ 整批跑完（每镜串行提交 + 间隔）弹窗一直挂着
  //   "生成中…"、取消按钮还被禁用，用户以为卡死（2026-12-23 用户实机截图）。
  //   进度改到工作台顶部状态条（batchVideoProgress 芯片）+ 完成 toast。
  batchVideoDialogOpen.value = false
  batchVideoProgress.value = { submitted: 0, total: payload.shotIds.length }
  // ★ 只提交【勾选的镜】(不勾的那几镜一条请求都不发)
  void batchVideos(
    composite,
    payload.resolution ?? videoResolutionTier,
    videoCharacterRefs,
    payload.shotIds,
    (p) => { batchVideoProgress.value = p },
  ).catch((e: any) => {
    toast.error(`批量生成视频失败: ${e?.message || e}`)
  }).finally(() => {
    batchVideoProgress.value = null
  })
}

/* ★ 193 A+B (用户 2026-11-19 拍板): 剧本改过但分镜没重拆 → 提示 + 给【重新拆解】加角标
   实测 (drama20/ep21): 剧本 11-15 改过、分镜没按新剧本重拆 → 台词保留率 1.7% + 31 条硬违规, 成片按旧剧本走 */
const scriptNewerThanShots = computed(() => {
  const scriptAt = (episode.value as any)?.script_updated_at
  if (!scriptAt) return false
  const list = sbs.value || []
  if (!list.length) return false
  const latestShotAt = list.reduce((max: string, sb: any) => {
    const t = String(sb?.created_at || '')
    return t > max ? t : max
  }, '')
  if (!latestShotAt) return false
  return String(scriptAt) > latestShotAt
})

// Image generation: character/scene/shot-frame image (state + handlers extracted to composable)
const {
  pendingCharImageIds, pendingSceneImageIds, pendingPropImageIds, pendingShotFrameKeys,
  isPendingCharImage, isPendingSceneImage, isPendingPropImage, isPendingShotFrame,
  genCharImg, batchCharImages, genSceneImg, batchSceneImages, genPropImg, batchPropImages, genShotFrame,
  // ★ msg-20261210-042: 面部三视图 (手动单角色生成)
  genCharFaceSheet, isPendingCharFaceSheet,
  // ★ msg-20261210-043: 本集出镜判定 (本集不出镜 / 脸不可见 ⇒ 不提供生图入口)
  canGenCharImages, charEpisodeLinkedCount,
  // ★ msg-20261206-022: 三个图片批量入口的【同类互斥】状态 (角色/场景/道具 各一份, 互不锁死)
  batchImageStates,
  // ★ Sprint 38 (PM msg-20261110-164): 分镜帧【批量生成】(按 scene 分链调度)
  batchShotRunning, batchShotDone, batchShotTotal, batchShotFailed, batchShotCurrent, batchShotFailures,
  batchShotRealFailures, batchShotSkipped,
  batchShotConcurrency, setBatchConcurrency, batchShotFrames, interruptBatchShotFrames,
  // ★ msg-20261130-004: 勾选范围 (只给勾选的镜批量生成首尾帧)
  batchShotSelectedIds, batchShotSelectedCount, toggleBatchShotSelection, selectAllBatchShots,
  clearBatchShotSelection, batchShotSummary,
  // ★ qa-20261130-003: 本轮跑的是全量还是勾选范围 (按钮文案分流) + 提交数预览 (确认框)
  batchShotRunScope, previewBatchShotTasks,
} = useImageGeneration({
  ctx: { chars, scenes, keyProps, sbs, epId, dramaId },  // QA msg-20261010-012: dramaId 是 const number 不带 .value
  refresh,
  getFirstFrame,
  getLastFrame,
  getRefs,
  getStoryboardCharacterNames,
  getSceneName,
  watchAsyncResult,
  sleep,
  videoConfigLabel: lockedVideoConfigLabel.value,
  // imageConfigId / videoConfigId 在 setup 顶层定义 (见下面), 模板直接访问
  imageConfigIdRef: imageConfigId,
  videoConfigIdRef: videoConfigId,
})

// ★ msg-20261214-003 (AC2): 『本集不出镜』且【没有已生成形象图】的角色不在工作台占位
//   (判定与生图入口同源 canGenCharImages ⇒ 不出两套口径)
//   ★ 已生成过图的角色仍显示 (msg-20261210-043 / msg-20261213-006: 不删图、已存在的图仍显示)
const portraitChars = computed(() => (visualChars.value || []).filter((c: any) =>
  canGenCharImages(c) || !!(c.image_url || c.imageUrl || c.face_image_url || c.faceImageUrl)))

// ★ msg-20261130-004: 勾选范围批量 —— 模式菜单 + 运行入口
//   口径: 勾选框只影响【批量生成范围】, 整行点击选中镜 / 右侧详情面板编辑完全不受影响
const batchScopeMenuOpen = ref(false)

/** 点菜单外面 → 关菜单 (capture 阶段: 先于按钮自己的 click) */
function onBatchScopeDocClick(e: MouseEvent) {
  if (!batchScopeMenuOpen.value) return
  const t = e.target as HTMLElement | null
  if (t?.closest?.('.batch-shot-picker')) return
  batchScopeMenuOpen.value = false
}
onMounted(() => document.addEventListener('click', onBatchScopeDocClick, true))
onBeforeUnmount(() => document.removeEventListener('click', onBatchScopeDocClick, true))

/**
 * ★ qa-20261130-003: 全量『批量生成首尾帧』→ 先弹确认框 (花钱入口)。
 *   现象: 用户勾了 #2#3 后点全量按钮 → 没有确认 → 直接提交全集 79 张付费请求,
 *         而且页面上两个按钮同时显示成『选中镜生成中』→ 用户完全分不清这轮跑的是哪条路径。
 *   修法: ① 全量按钮先进确认框 (写清范围/数量/勾选不生效) 取消则一个请求都不发
 *         ② 按钮文案按本轮范围分流 (全量轮 vs 勾选轮)
 */
const batchFullConfirmOpen = ref(false)
const batchFullPreview = ref<{
  submit: number; depSkipped: number; planned: number
  skippedExisting: number; shotCount: number; transitionShotNumbers: number[]
} | null>(null)

/** 进度条的范围标签 (全量轮 → 『全集』; 勾选轮 → 『勾选范围』) */
const batchShotScopeLabel = computed(() => (batchShotRunScope.value?.scoped ? '勾选范围' : '全集'))

/** 点全量按钮 → 先算要提交多少张, 再弹确认框 (不发任何请求) */
async function runFullBatch() {
  if (batchShotRunning.value) { toast.info('批量生成已在进行中'); return }
  if (!(await checkBuildVersion())) return
  const p = previewBatchShotTasks(null, 'missing')
  if (!p.submit) { toast.info('所有镜头的帧图都已生成'); return }
  batchFullPreview.value = p
  batchFullConfirmOpen.value = true
}

/** 确认框里点『确认生成』→ 才开始跑 (走 guardBatchAction → 构建版本守卫) */
async function confirmFullBatch() {
  batchFullConfirmOpen.value = false
  await guardBatchAction(batchShotFrames)
}

/**
 * 跑【勾选的镜】的首尾帧。
 * @param mode missing = 只补缺失的 (默认, 不重复扣费); overwrite = 覆盖重生成 (已有帧也重做)
 */
async function runSelectedBatch(mode: 'missing' | 'overwrite') {
  batchScopeMenuOpen.value = false
  const ids = [...batchShotSelectedIds.value]
  if (!ids.length) { toast.info('请先勾选要生成的镜头'); return }
  if (mode === 'overwrite') {
    let willOverwrite = 0
    for (const sb of (sbs.value || []) as any[]) {
      if (!ids.includes(sb.id)) continue
      if (getFirstFrame(sb)) willOverwrite++
      if (getLastFrame(sb)) willOverwrite++
    }
    const ok = window.confirm(
      `确认重新生成选中镜的首尾帧？\n\n`
      + `· 本次会重新生成 ${ids.length} 个镜的帧（其中 ${willOverwrite} 张已有帧，会被【覆盖】）\n\n`
      + `★ 已有帧会被覆盖重做，会重新计费；取消则什么都不发生。`,
    )
    if (!ok) return
  }
  await guardBatchAction(batchShotFrames, { scope: { shotIds: ids, mode } })
}

// ★ Sprint 38 (PM msg-20261110-164): 批量生成的并发上限 (可配, localStorage 持久化)
//   实际并发 = min(scene 数, 上限) —— ep20 只有 2 个 scene → 实际并发 2。
//   ⚠️ PM 的验收写的是『在设置里可配』; 本单 scope 只含本页面 + composable,
//      所以放在批量按钮旁边 (同样能配, 刷新页面后记住)。要挪到设置页说一声, 我加。
const batchShotConcurrencyOptions = [
  { label: '并发 1', value: 1 },
  { label: '并发 2', value: 2 },
  { label: '并发 3', value: 3 },
  { label: '并发 4', value: 4 },
  { label: '并发 5', value: 5 },
]
const batchConcurrencyModel = computed({
  get: () => batchShotConcurrency.value,
  set: (v: any) => setBatchConcurrency(Number(v)),
})

// Video generation + compose pipeline (state + handlers extracted to composable)
const {
  pendingVideoIds, pendingComposeIds, failedVideoMessages, failedComposeMessages,
  isPendingVideo, videoFailMessage, isPendingCompose, composeFailMessage,
  // Sprint 14 (PM msg-20261019-074): 降级 tag —— 用户选的模型跟实际跑的 workflow 不一致时提示
  videoFallbackNote, loadVideoFallbackNotes,
  // ★ msg-20261211-001: 在飞任务索引 + 手动『重新查状态』(只查状态, 不生成、不扣费)
  isVideoTaskProcessing, videoTaskRow, recheckVideoStatus, recheckingVideoId,
  // ★ Sprint 36 (PM msg-20261106-157): 过渡镜等后一镜首帧 —— 用它判断"正在生成"还是"根本没生成"
  videoBridgeNote,
  genVid, batchVideos, doCompose, batchCompose, pollVideoGeneration, pollComposeStatus,
} = useVideoGeneration({
  ctx: { sbs, epId, dramaId },  // QA msg-20261010-012: dramaId 是 const number 不带 .value
  refresh,
  getFirstFrame,
  getLastFrame,
  getRefs,
  hasVid,
  watchAsyncResult,
  sleep,
  isPendingShotFrame,  // ★ Sprint 36: 后一镜首帧正在生成 → 给足等待时间; 没生成 → 不干等
})

/**
 * ★ 2026-11-19: 批量视频的候选镜 = 【全部】镜 (含已有视频的)
 *   起因: 用户实机反馈「已经生成过的分镜没办法重新批量生成了 —— 效果不好会重新生成, 这是很常见的场合」。
 *   事实: 单镜的『生成视频』按钮对已有视频的镜也是直接【覆盖重做】(同一链路 videoAPI.generate),
 *        批量只是少了一步"把已有视频的镜也列出来" → 补上即可, backend 一行不用改。
 *   ★ 正在生成中的镜排除 (重复提交 = 重复扣费); 提交时 composable 里还会再过滤一次 (防御)。
 *   ★ 弹窗里默认只勾【还没视频】的; 已有视频的需要用户显式勾 (会覆盖原视频 → 弹窗里醒目提示)。
 */
const batchVideoCandidateShots = computed<any[]>(() =>
  (sbs.value || []).filter((sb: any) => !isPendingVideo(sb.id)))

// Grid tool: state + handlers for the宫格图 wizard (load + prompt + generate + assign + split)
const {
  // state
  gridDialog, gridStep,
  gridLayout, gridMode, gridSelected, gridSingleTarget,
  gridGenId, gridImagePath, gridStatusText, gridActualLayout, gridRecoveredAt, gridRecoveredMode,
  gridPromptText, gridCellPrompts, gridPromptSource, gridPromptLoading, gridPromptStatus,
  gridAssignmentsState, gridActiveShotIds, gridHistory, showAllGridHistory, activeGridCell, gridAssignmentPage,
  // constants
  gridLayoutOptions, gridModes,
  // computed
  gridStorageKey, gridLayoutShape, gridTotalCells, gridCanStart, gridSummary,
  gridAssignments, gridAssignableShotIds, gridAssignmentShotOptions, gridFrameTypeOptions, gridFrameTypeOptionsFor,
  gridAssignedCount, gridAssignmentPageSize, gridAssignmentTotalPages,
  gridAssignmentPageStart, gridAssignmentPageEnd, pagedGridAssignments,
  gridOverlayStyle, gridAutoLayout, gridBlankStyle,
  // actions
  createGridAssignments, resetGridAssignments, gridCellLabel, gridCellTitle,
  updateGridAssignment, focusGridCell, gridSelectAll, openGridTool,
  persistGridImagePath, restoreGridState, applyGridState, selectGridHistory,
  reopenGridPreview, parseGridLayoutFromFrameType, continueGridSplit,
  getGridPromptShotIds, generateGridPrompt, startGridGen, pollGridStatus,
  loadLatestGridImage, doGridSplit,
} = useGridTool({
  ctx: { sbs, epId, dramaId },  // QA msg-20261010-012: dramaId 是 const number 不带 .value
  refresh,
  // ★ Sprint 25 fix_2: 宫格图工具选的生图模型配置 (复用页面侧的 imageConfigIds['grid'])
  gridImageConfigId: computed(() => imageConfigIds.value['grid'] ?? null),
})



// Per-shot TTS: dialogue parsing, ignorability check, single + batch generation
const {
  IGNORE_TTS_SPEAKERS, IGNORE_TTS_TEXT,
  getDialogueSpeakerRaw, getDialogueText, isTTSIgnorable,
  hasDialogue, hasTTS, getTTSUrl,
  getTTSSegments, getDialogueSpeaker,
  // ★ msg-20260730-027: 台词按音色语种翻译过 ⇒ 配音卡上标出译语种 + tooltip 给原文/译文
  getTTSTranslationInfo, getTTSSegmentsTooltip,
  // ★ Sprint 51 T3: 音高体检结果
  getPitchAnomalyInfo,
  pendingTTSIds, isPendingTTS,
  genShotTTS, batchShotTTS,
  // ★ Sprint 54 (PM msg-20261118-215): 批量重新生成【已有】配音
  batchRegenerateShotTTS,
  // ★ Sprint 41 T4: 批量配音的失败明细 (镜号 + 原因分类 + 原始错误 + 只重试失败的入口)
  batchTTSFailures,
  // ★ Sprint 54 T2: 失败镜标记 (重新生成失败时页面还显示着旧音频 → 要让用户看出来)
  isBatchTTSFailed, batchTTSFailureMode,
  // ★ msg-20261208-030 (AC2/AC3): 单镜失败原因 + 兜底音色提示
  getShotTTSFailure, hasTTSVoiceFallback, ttsVoiceFallbackReason,
  getDialogueLineCount,
  editTarget, editText, editPreview, editPreviewing, editSaving,
  openEditDialog, closeEditDialog, scheduleEditPreview, applyNormalizedDialogue, saveEditDialog,
} = useShotTTS({
  ctx: { sbs },
  refresh,
})

/**
 * ★ Sprint 54 (PM msg-20261118-215): 【批量重新生成】的二次确认 (破坏性操作, 必须确认)
 *   ★ 确认框里写清: 会【覆盖】已有配音 + 本次涉及多少镜 / 多少段 (用户据此判断要花多少钱)
 *   ★ 取消 → 什么都不发生 (不覆盖任何音频)
 */
function onBatchRegenerateTTS() {
  const list = (sbs.value || []).filter((sb: any) => hasDialogue(sb))
  if (!list.length) {
    toast.info('当前没有可生成的对白或旁白')
    return
  }
  const segments = list.reduce((n: number, sb: any) => n + getDialogueLineCount(sb), 0)
  const willOverwrite = list.filter((sb: any) => hasTTS(sb)).length
  const ok = window.confirm(
    `确认批量重新生成配音？\n\n`
    + `· 本次会重新生成 ${list.length} 个镜的配音（其中 ${willOverwrite} 个已有配音，会被【覆盖】）\n`
    + `· 共约 ${segments} 段对白\n\n`
    + `★ 这是破坏性操作：已有配音文件会被覆盖；取消则什么都不发生。`,
  )
  if (!ok) return
  batchRegenerateShotTTS()
}

// Episode pipeline navigation: sidebar sections, progress, stage gating, script-step nav
const {
  prodTab, prodTabIdx, exportTab, frameMode, frameModeOptions,
  charImgCount, sceneImgCount, ttsEligibleCount, ttsGeneratedCount, shotImgCount, shotVidCount, visualCharTotal, visualChars,
  prodStepDone, canExport, goNextProd,
  stepLabels, prevStepLabel, nextStepLabel, canGoNext, goPrevStep, goNextStep,
  prodTabDefs, mainStageDefs,
  sidebarSections, activeMainStage, mainStageDone, goMainStage,
  activeSubSteps, activeSubStepKey, sidebarJumpSteps,
  bubbleSteps, activeBubbleKey, showBottomBubble, goSubStep,
  pipelineProgress, currentStageLabel, currentMainStageLabel, currentSubStageLabel,
  scriptSteps,
} = useEpisodePipeline({
  ctx: {
    drama, episode, chars, scenes, keyProps, sbs, mergeData,
    scriptStep, panel,
    localRaw, localScript,
    rawContent, scriptContent, charsVoiced, composedCount, mergeUrl,
    agentRunningType: rt,
  },
  saveRaw, saveScr,
  hasDialogue, hasTTS,
})

/**
 * ★ msg-20261211-001: 模板里要拿『这条镜最新一条视频任务的 id』(给重新查状态按钮做 loading 判断)。
 */
function videoTaskRowId(id: number): number | null {
  return videoTaskRow(id)?.id ?? null
}

// Sprint 14 (PM msg-20261019-074): 降级 tag 在刷新页面后也要能看到, 所以进 videos tab 时拉一次本剧集视频记录。
// 必须放在 useEpisodePipeline 之后 —— prodTab 在那里才解构出来, 放前面是 TDZ ReferenceError。
// 不在 onMounted 拉: 用户可能先进别的 tab, 白跑一次请求。
watch(prodTab, (tab) => {
  if (tab === 'videos') void loadVideoFallbackNotes()
}, { immediate: true })

// Sprint 6 Task E — 分镜模型选择器 state (TDZ fix: 必须在 useEpisodeAgents 调用前定义, QA msg-20260930-002 修: 挪到 destructuring 块外前面)
const selectedTextConfigId = ref<string | null>(null)
const storyboardModelPopoverOpen = ref(false)
// ★ msg-20261217-004 (piweb 修改): 提取步骤的模型选择器 —— 与「分镜模型」【共用同一个 selectedTextConfigId】
//   (用户要求: 提取走的模型跟分镜模型一致); 只是弹窗开关单独一个, 两边可以各自打开。
const extractModelPopoverOpen = ref(false)
// ★ msg-20261218-003 (piweb 修改): 全局「LLM 翻译模型」(global_default_models, service_type='translate')
//   值 = 复合值 "configId:modelName"; null = 自动（后端按 提示词无害化 → 当前文本配置 → 其它 兜底）
// ★ [piweb] msg-20261221-008: 角色改名 / 别名（改名自动把旧名写进别名）
const charEditOpen = ref(false)
const charEditSaving = ref(false)
const charEditForm = reactive({ id: 0, name: '', aliases: '', oldName: '' })

function parseAliasList(raw: any): string[] {
  if (Array.isArray(raw)) return raw.map(x => String(x || '').trim()).filter(Boolean)
  const text = String(raw || '').trim()
  if (!text) return []
  if (text.startsWith('[')) {
    try {
      const arr = JSON.parse(text)
      if (Array.isArray(arr)) return arr.map((x: any) => String(x || '').trim()).filter(Boolean)
    } catch { /* 落回分隔符解析 */ }
  }
  return text.split(/[，,；;\n\/]+/).map(x => x.trim()).filter(Boolean)
}

function openCharEdit(c: any) {
  charEditForm.id = Number(c.id)
  charEditForm.oldName = String(c.name || '')
  charEditForm.name = String(c.name || '')
  charEditForm.aliases = parseAliasList(c.aliases).join(', ')
  charEditOpen.value = true
}

async function saveCharEdit() {
  const name = charEditForm.name.trim()
  if (!name) { toast.warning('角色名不能为空'); return }
  const aliases = parseAliasList(charEditForm.aliases)
  // ★ 改名 ⇒ 旧名自动进别名（避免剧本里的旧说话人匹配不上）
  if (charEditForm.oldName && name !== charEditForm.oldName && !aliases.includes(charEditForm.oldName)) {
    aliases.push(charEditForm.oldName)
  }
  charEditSaving.value = true
  try {
    await characterAPI.update(charEditForm.id, { name, aliases })
    toast.success(charEditForm.oldName !== name
      ? `已改名为「${name}」，旧名「${charEditForm.oldName}」已加入别名`
      : '已保存角色名/别名')
    charEditOpen.value = false
    await refresh()
  } catch (e: any) {
    toast.error(`保存失败：${e?.message || e}`)
  } finally {
    charEditSaving.value = false
  }
}

// ★ [piweb] msg-20261221-006: 剧本格式化（预览 → 应用）
const formatDialog = ref(false)
const formatPreview = ref('')
const formatStats = ref<any>(null)
const formatting = ref(false)

async function doFormatScript() {
  formatting.value = true
  try {
    const resp: any = await episodeAPI.formatScript(epId.value, {})
    if (!resp?.verify?.ok) {
      toast.error(`格式化校验未通过，已拒绝：${resp?.verify?.reason || '内容前后不一致'}`)
      return
    }
    formatPreview.value = resp.formatted || ''
    formatStats.value = { ...(resp.stats || {}), verifyOk: true }
    formatDialog.value = true
  } catch (e: any) {
    toast.error(`格式化失败：${e?.message || e}`)
  } finally {
    formatting.value = false
  }
}

/** 一键填「待确认」：用该行之前最近提到的角色名（找不到 → 第一个角色） */
function fillPendingSpeakers() {
  const names: string[] = (chars.value || []).map((c: any) => String(c.name || '')).filter(Boolean)
  if (!names.length) {
    toast.warning('这一集还没有角色，先在「提取」步骤提取角色再填')
    return
  }
  const lines = formatPreview.value.split('\n')
  let filled = 0
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].trim().startsWith('待确认：')) continue
    const before = lines.slice(0, i).join(' ')
    let pick = names[0]
    let best = -1
    for (const n of names) {
      const idx = before.lastIndexOf(n)
      if (idx > best) { best = idx; pick = n }
    }
    lines[i] = lines[i].replace('待确认：', `${pick}：`)
    filled++
  }
  formatPreview.value = lines.join('\n')
  formatStats.value = { ...(formatStats.value || {}), pendingSpeakers: 0 }
  toast.success(`已填充 ${filled} 处待确认说话人（可继续手工修改）`)
}

async function applyFormat() {
  try {
    await episodeAPI.formatScript(epId.value, { apply: true, script: formatPreview.value })
    toast.success('剧本已格式化（内容未改），可以继续「AI 改写 / 提取 / 分镜」')
    formatDialog.value = false
    await refresh()
    scriptStep.value = 2
  } catch (e: any) {
    toast.error(`应用失败：${e?.message || e}`)
  }
}

const translateModelValue = ref<string | null>(null)
const translateModelPopoverOpen = ref(false)
const translateModelLabel = computed(() => {
  const v = translateModelValue.value
  if (!v) return '自动'
  const sep = v.indexOf(':')
  return sep >= 0 ? v.slice(sep + 1) : v
})

async function loadTranslateModel() {
  try {
    const resp: any = await aiConfigAPI.defaultModels()
    translateModelValue.value = resp?.translate?.value ?? null
  } catch {
    translateModelValue.value = null
  }
}

async function onTranslateModelChange(v: string | null) {
  translateModelValue.value = v
  try {
    await aiConfigAPI.setDefaultModel('translate', v || '')
    toast.success(v ? `LLM 翻译模型已设为 ${translateModelLabel.value}` : 'LLM 翻译模型已恢复自动（优先提示词无害化配置）')
  } catch (e: any) {
    toast.error(`保存 LLM 翻译模型失败: ${e?.message || e}`)
  }
}

/**
 * ★ msg-20261217-004: 把当前选中的文本模型 (复合值 "configId:model") 带给 agent 调用。
 *   定义位置在 selectedTextConfigId 之后 (避开 TDZ), useEpisodeAgents 调用时已就绪。
 */
function runAgent(type: string, msg: string, dramaId: number, episodeId: number, onDone?: () => void, opts?: { voiceFilter?: { country?: string; dialect?: string } | null }) {
  return runAgentBase(type, msg, dramaId, episodeId, onDone, { textConfigId: selectedTextConfigId.value, voiceFilter: opts?.voiceFilter })
}

// ★ qa-20260730-002: 【重新分配】跟随界面【语种】/【方言】筛选（AC1）+ 空集合保护（AC2）
//   筛选后集合为空 ⇒ 不写库、不清已有分配，只给可读提示（文案点明是筛选导致为空）
function doVoiceAssign() {
  const country = String(voiceCountryFilter.value || '').trim()
  const dialect = String(voiceDialectFilter.value || '').trim()
  if (country && !filteredVoiceProfiles.value.length) {
    toast.warning(`当前筛选（${country}${dialect ? '·' + dialect : ''}）下没有可用音色，未做任何改动 —— 请调整筛选或改为手动分配`)
    return
  }
  doVoice({ country, dialect })
}

// ★ Sprint 47 T7 (PM msg-20261115-188): 拆分超长镜 (单镜上限 12 秒)
// ★ Sprint 48 T5 (PM msg-20261116-194): 拆镜后配音在后台跑 → 这里轮询它的状态
const splittingShotId = ref<number | null>(null)
const ttsJobStatus = ref<Record<number, { status: string; error?: string }>>({})

/** 拆镜后轮询配音状态 (进行中 → 完成/失败) */
async function pollSplitTtsStatus(ids: number[]) {
  if (!ids?.length) return
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 3000))
    let st: any = {}
    try {
      st = await storyboardAPI.ttsStatus(ids)
    } catch {
      continue
    }
    ttsJobStatus.value = { ...ttsJobStatus.value, ...st }
    const list = ids.map((id) => st[id]).filter(Boolean)
    if (!list.length) continue
    const failed = list.filter((s: any) => s.status === 'failed')
    if (failed.length) {
      toast.error(
        `拆出的镜配音失败: ${failed.map((f: any) => f.error || '未知原因').join('; ')} —— 在该镜点【配音】可重试`,
      )
      await refresh()
      return
    }
    if (list.every((s: any) => s.status === 'done' || s.status === 'skipped')) {
      const skipped = list.filter((s: any) => s.status === 'skipped').length
      toast.success(
        skipped
          ? `配音完成 (${skipped} 镜没有台词, 已跳过)`
          : '配音已按新台词生成 ✓',
      )
      await refresh()
      return
    }
  }
  toast.warning('配音还在生成, 可以稍后刷新看结果')
}

/** 镜头详情面板的配音状态标签 */
function ttsTagText(sb: any): string {
  const st = ttsJobStatus.value[sb?.id]
  if (st?.status === 'running') return '配音 生成中'
  if (st?.status === 'failed') return '配音 失败'
  // ★ Sprint 48 单 195: 拆出来的镜没有台词 → 后端状态是 skipped → 显示【已跳过】, 别显示【待生成】让人以为还得点
  if (st?.status === 'skipped') return '配音 已跳过'
  const has = !!(sb?.tts_segments || sb?.ttsSegments)
  return `配音 ${has ? '已生成' : '待生成'}`
}
function ttsTagClass(sb: any): string {
  const st = ttsJobStatus.value[sb?.id]
  if (st?.status === 'failed' || st?.status === 'running') return 'tag-warning'
  return (!!(sb?.tts_segments || sb?.ttsSegments)) ? 'tag-success' : ''
}
function ttsTagTitle(sb: any): string {
  const st = ttsJobStatus.value[sb?.id]
  if (st?.error) return st.error
  return ''
}
async function splitShot(sb: any) {
  if (!sb?.id || splittingShotId.value) return
  splittingShotId.value = sb.id
  try {
    const res: any = await storyboardAPI.split(sb.id)
    if (!res?.split) {
      toast.error(
        res?.reason === 'not_over_limit'
          ? '这一镜不超过 12 秒, 不用拆'
          : '这一镜拆不了 (台词只有一句且没有可断的边界 → 不能从句子中间切断)',
      )
      return
    }
    const nums = (res?.newShotNumbers || []).join(' / ')
    toast.success(`已拆成两镜 (#${nums}); 配音正在后台生成, 首帧图需要再点一次生成`)
    await refresh()
    // ★ Sprint 48 T5: 配音在后台跑 → 轮询状态, 完成后/失败都给用户明确反馈
    void pollSplitTtsStatus(res?.tts?.storyboardIds || [])
  } catch (e: any) {
    toast.error(e?.message || '拆分失败')
  } finally {
    splittingShotId.value = null
  }
}

// ★ Sprint 47 单 189 (PM msg-20261115-189): 给已有剧集补齐本镜剧情目的
const backfillingDramatic = ref(false)
async function backfillDramaticFunction() {
  if (backfillingDramatic.value) return
  backfillingDramatic.value = true
  try {
    const res: any = await episodeAPI.backfillDramaticFunction(epId.value)
    if (res?.source === 'none') {
      toast.error('这一集没有拆解计划数据 → 补不了; 只能重跑拆解, 或对单个镜头跑意图分析')
      return
    }
    const parts = [`已补齐 ${res?.updated ?? 0} 个镜头的剧情目的`]
    if (res?.skipped) parts.push(`跳过 ${res.skipped} 个已填的`)
    if (res?.missing) parts.push(`${res.missing} 个镜没找到对应数据`)
    toast.success(parts.join(' · '))
    await refresh()
  } catch (e: any) {
    toast.error(e?.message || '补齐剧情目的失败')
  } finally {
    backfillingDramatic.value = false
  }
}

// Script-stage + production agents (rewrite / extract / voice / breakdown / samples / add shot)
const {
  doRewrite, skipRewrite, doExtract, doVoice,
  batchGenSamples, doBreakdown: doBreakdownRaw, genSample, updateCharVoice, addShot,
} = useEpisodeAgents({
  ctx: { chars, sbs, epId, localRaw, localScript, rawContent, scriptStep, charsVoiced },
  dramaId,
  saveRaw, saveScr,
  runAgent,
  refresh,
  videoConfigs, lockedVideoConfigId, lockedAudioProvider,
  running: rn,
  runningType: rt,
  // Sprint 6 Task E — 分镜拆解模型选择传 useEpisodeAgents
  selectedTextConfigId,
  // ★ msg-20260729-026: 本集所选音频模型 ⇒ 试听请求带它
  audioModel: episodeAudioModel,
})

// ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数 (音量/音高/语速/声音修饰)
//   ★ 不配置 = 主链路请求体与改动前逐字一致 (vol=1 / pitch=0 / 请求里没有 voice_modify)
//   官方取值范围 (MiniMax speech-t2a-http / speech-t2a-async-create):
//     voice_setting: vol (0,10] / pitch [-12,12] 整数 / speed [0.5,2]
//     voice_modify: pitch / intensity / timbre [-100,100] (★ 与上面 pitch 是两套刻度!) / sound_effects 单选
const VOICE_PARAM_RANGES = {
  vol: { min: 0.1, max: 10, step: 0.1, def: 1 },
  pitch: { min: -12, max: 12, step: 1, def: 0 },
  speed: { min: 0.5, max: 2, step: 0.05, def: 1 },
  modifyPitch: { min: -100, max: 100, step: 5, def: 0 },
  intensity: { min: -100, max: 100, step: 5, def: 0 },
  timbre: { min: -100, max: 100, step: 5, def: 0 },
  emotionIntensity: { min: 0, max: 100, step: 5, def: 0 },
} as const
const VOICE_SOUND_EFFECT_OPTIONS = [
  { value: '', label: '无' },
  { value: 'spacious_echo', label: '空旷回音' },
  { value: 'auditorium_echo', label: '礼堂广播' },
  { value: 'lofi_telephone', label: '电话失真' },
  { value: 'robotic', label: '电音' },
]
const voiceParamsOpen = ref<Record<number, boolean>>({})
const voiceParamsDraft = ref<Record<number, any>>({})
const voiceParamsBusy = ref<Record<number, boolean>>({})
const derivingCharParams = ref<Record<number, boolean>>({})
const derivingAllVoiceParams = ref(false)

function readCharVoiceParams(c: any): Record<string, any> {
  const raw = c?.voice_params ?? c?.voiceParams
  if (!raw) return {}
  try { return typeof raw === 'string' ? JSON.parse(raw) : { ...raw } } catch { return {} }
}
function hasCharVoiceParams(c: any): boolean {
  return Object.keys(readCharVoiceParams(c)).length > 0
}
function toggleVoiceParams(c: any) {
  const id = c.id
  const open = !voiceParamsOpen.value[id]
  voiceParamsOpen.value[id] = open
  if (open && !voiceParamsDraft.value[id]) {
    voiceParamsDraft.value[id] = { ...readCharVoiceParams(c) }
  }
}
// ★ msg-20261208-029: 勾选/取消『非人角色』⇒ 立即保存 (只改标记, 不碰角色原文/外貌)
//   标记后: 该角色的立绘与镜头图【不再注入】角色美学正向 token (东亚脸/欧美脸)。
//   ★ 不自动重生成任何图片 (重生成要扣费, 由用户自己决定)。
async function toggleCharNonHuman(c: any, ev: any) {
  const el = ev?.target as HTMLInputElement | undefined
  const next = !!el?.checked
  try {
    await characterAPI.update(c.id, { is_non_human: next })
    c.is_non_human = next
    toast.success(next ? `「${c.name}」已标记为非人角色（立绘与镜头图不再注入角色美学）` : `「${c.name}」已取消非人标记`)
  } catch (err: any) {
    if (el) el.checked = !next
    toast.error(err?.message || '保存失败')
  }
}

async function saveCharVoiceParams(c: any) {
  const id = c.id
  if (voiceParamsBusy.value[id]) return
  voiceParamsBusy.value[id] = true
  try {
    const params: Record<string, any> = { ...(voiceParamsDraft.value[id] || {}) }
    // 空值不要传 (后端夹取后为空 = 清空 = 回到"不配置")
    for (const k of Object.keys(params)) {
      const v = params[k]
      if (v === null || v === undefined || v === '') delete params[k]
    }
    await characterAPI.saveVoiceParams(id, params)
    toast.success('语音参数已保存')
    await refresh()
  } catch (e: any) {
    toast.error(e?.message || '保存语音参数失败')
  } finally {
    voiceParamsBusy.value[id] = false
  }
}
async function deriveCharVoiceParams(c: any) {
  const id = c.id
  if (derivingCharParams.value[id]) return
  derivingCharParams.value[id] = true
  try {
    const res: any = await characterAPI.voiceParams(id)
    const derived = res?.derived || {}
    if (!Object.keys(derived).length) {
      toast.error('这个角色的年龄/体型/性格特征太少, 推导不出默认值 —— 请手动填')
      return
    }
    voiceParamsDraft.value[id] = { ...derived }
    voiceParamsOpen.value[id] = true
    await saveCharVoiceParams(c)
  } catch (e: any) {
    toast.error(e?.message || '推导失败')
  } finally {
    derivingCharParams.value[id] = false
  }
}
async function clearCharVoiceParams(c: any) {
  voiceParamsDraft.value[c.id] = {}
  await saveCharVoiceParams(c)
}
async function deriveAllVoiceParams() {
  if (derivingAllVoiceParams.value) return
  derivingAllVoiceParams.value = true
  try {
    const res: any = await characterAPI.deriveVoiceParams(dramaId)
    toast.success(`已为 ${res?.changed ?? 0} 个角色按特征推导语音参数`)
    await refresh()
  } catch (e: any) {
    toast.error(e?.message || '批量推导失败')
  } finally {
    derivingAllVoiceParams.value = false
  }
}

// V4 拆 3 步 wizard (PM msg-20261010-003): 新 button '分步拆解' 触发, 老 button 'AI 拆解分镜' 保留走 1 步 auto mode
// QA msg-20261010-010 急修: page destructure 加 error, modal status banner 才能显示具体 error 文本
//   (之前 commit f6c3f16 漏加 error 导致 modal 显示 'step1 失败: ' 空文本)
// QA msg-20261010-008 ISSUE-A: wizardLoading / stepStatus 直接导出, page 端不再 destructure rename
const {
  wizardOpen, currentStep, step1Plan, step2Details, wizardLoading, stepStatus,
  error,
  totalDuration: wizardTotalDuration,
  openWizard: openWizardRaw, closeWizard, reopenWizard: reopenWizardRaw, runStep1: runStep1Raw, runStep2, runStep3,
  updateShotDuration, removeShot: wizardRemoveShot, addShot: wizardAddShot,
  updateDetailPrompt,
  // Sprint 23 Task D: prompt 模板选择
  templateId,
  setTemplateId,
  PROMPT_TEMPLATES,
} = useStoryboardPlanner({
  dramaId,  // QA-012: dramaId 是 const number 不带 .value (主因: wizard 后端 400)
  episodeId: () => epId.value,
  selectedTextConfigId: () => selectedTextConfigId.value,
  // ★ [piweb] msg-20261221-006: 拆解前检查剧本有没有台词行
  scriptContent: () => String(localScript.value || rawContent.value || ''),
  // ★ qa-20261209-001: 拆解完成 ⇒ 落到【分镜】步骤 (既有体验不变: 跑完拆解直接看到新分镜)。
  //   这不是『自动刷新把人拽走』—— 是拆解结果的落地, 单独显式做。
  onComplete: () => { refresh(); scriptStep.value = EPISODE_STEP_STORYBOARD; closeWizard() },
})

// Sprint 23 Task D: 切模板 —— 已跑过 step1/step2 时要确认 (V4 persist 是 DELETE+INSERT 重建 storyboard)
function onPickTemplate(id: string) {
  if (id === templateId.value) return
  const hasProgress = stepStatus.value[1] === 'done' || stepStatus.value[2] === 'done'
  if (hasProgress) {
    if (!confirm('切换提示词模板需要重新拆解 (step1/step2 会重跑), 已有分镜会被替换。继续？')) return
  }
  setTemplateId(id)
}

const regeneratingOne = ref(false)
const imageViewer = ref({ open: false, src: '', title: '' })

// ★ msg-20261208-038: 生图 prompt 查看 / 编辑 (角色 / 道具 / 场景 三类入口)
type PromptAssetType = 'character' | 'prop' | 'scene'
const promptModal = ref({
  open: false,
  mode: 'view' as 'view' | 'edit',
  assetType: 'prop' as PromptAssetType,
  assetId: 0,
  name: '',
  loading: false,
  saving: false,
  data: null as any,
  subject: '',
})
const promptModalHasOverride = computed(() => !!promptModal.value.data?.hasOverride)

async function openPromptModal(assetType: PromptAssetType, assetId: number, name: string, mode: 'view' | 'edit') {
  const st = promptModal.value
  st.open = true
  st.mode = mode
  st.assetType = assetType
  st.assetId = assetId
  st.name = name || ''
  st.loading = true
  st.data = null
  st.subject = ''
  try {
    const data: any = await promptOverrideAPI.get(assetType, assetId)
    st.data = data
    st.subject = data?.overrideSubject || data?.segments?.subject || ''
  } catch (err: any) {
    toast.error(err?.message || '读取 prompt 失败')
    st.open = false
  } finally {
    st.loading = false
  }
}

function closePromptModal() {
  promptModal.value.open = false
}

async function savePromptOverride() {
  const st = promptModal.value
  st.saving = true
  try {
    await promptOverrideAPI.save(st.assetType, st.assetId, { subject: st.subject })
    toast.success('已保存 —— 点『重新生成』后生效')
    const data: any = await promptOverrideAPI.get(st.assetType, st.assetId)
    st.data = data
    st.subject = data?.overrideSubject || data?.segments?.subject || ''
    st.mode = 'view'
  } catch (err: any) {
    toast.error(err?.message || '保存失败')
  } finally {
    st.saving = false
  }
}

async function resetPromptOverride() {
  const st = promptModal.value
  st.saving = true
  try {
    await promptOverrideAPI.clear(st.assetType, st.assetId)
    toast.success('已恢复默认 —— 下次重新生成用原提示词')
    const data: any = await promptOverrideAPI.get(st.assetType, st.assetId)
    st.data = data
    st.subject = data?.overrideSubject || data?.segments?.subject || ''
  } catch (err: any) {
    toast.error(err?.message || '恢复默认失败')
  } finally {
    st.saving = false
  }
}

async function copyPromptText(text: string) {
  try {
    await navigator.clipboard.writeText(text || '')
    toast.success('已复制')
  } catch {
    toast.error('复制失败 —— 请手动选中复制')
  }
}
// 制作 tab 临时覆盖的图片配置 id（null = 用 episode 锁定），key 为 prodTab 值
// 制作 tab 临时覆盖的图片配置 value (null = 用 episode 锁定), key 为 prodTab 值
// value 格式: "<configId>:<modelName>" 复合格式 (Phase 2a 后多模型展开)
const imageConfigIds = ref<Record<string, string | null>>({})
// 制作 tab 临时覆盖的视频配置 value (key 为 'videos'), 格式同上
const videoConfigIds = ref<Record<string, string | null>>({})
// 视频子 tab 的 ModelSelector 状态 (null = 关闭), 与 modelPopoverTab 独立
const videoModelPopoverOpen = ref(false)

// ── ★ Sprint 43 (PM msg-20261115-183): 分辨率档位下拉 (紧跟在模型选择器后面) ──
//   ★ 选项随【所选工作流】变: 选完工作流就把该工作流支持的档位加载进下拉
//   ★ 存的是【档位】('960p') 而不是字面量 ('960p竖') → 竖/横由每个分镜的画幅决定
//     (用户选 960p → 竖屏镜发 '960p竖'、横屏镜发 '960p横')
//   ★ 档位表的事实来源 = 后端 adapter 的 RESOLUTION_PROFILES (GET /videos/autodl-comfyui/resolutions)
//     → 前端不会跟后端漂移
const autodlResolutionTiers = ref<Record<string, { tiers: string[]; defaultTier: string; aspects?: string[] }>>({})
// ★ 单 002 T2: 横竖屏下拉 —— 默认跟剧集画幅, 可单镜覆盖; 选项来自后端 per-workflow aspects
const videoAspectOptions = computed<string[]>(() => {
  const a = autodlResolutionTiers.value[currentVideoWorkflowId.value]?.aspects
  return Array.isArray(a) && a.length ? a : ['16:9', '9:16']
})
const dramaAspectRatio = computed<string>(() => {
  try {
    const m: any = drama.value?.metadata
    const j: any = typeof m === 'string' ? JSON.parse(m || '{}') : (m || {})
    const a = j?.aspect_ratio
    return ['16:9', '9:16', '4:3', '1:1'].includes(a) ? a : '16:9'
  } catch { return '16:9' }
})
// ★ msg-20261201-002 (PM 单): 预览容器比例【跟随剧集画幅】(方案 A —— 用户 2026-12-01 拍板)
//   ★ 取【原始】metadata.aspect_ratio, 不走上面 dramaAspectRatio 的白名单 —— 那条白名单是
//     【生成侧】横竖屏下拉的默认值用的 (只认 4 个值), 预览要按剧集真实画幅显示;
//     画幅缺失/认不出 → 16/9 兜底 (与改动前硬编码一致)。
const dramaPreviewAspect = computed<string>(() => {
  try {
    const m: any = drama.value?.metadata
    const j: any = typeof m === 'string' ? JSON.parse(m || '{}') : (m || {})
    const a = j?.aspect_ratio
    return typeof a === 'string' && a.trim() ? a.trim() : '16:9'
  } catch { return '16:9' }
})
/** 画幅 → CSS aspect-ratio 值 (16/9 / 9/16 …); 认不出 → 16/9 */
const previewAspectCss = computed<string>(() => aspectRatioCss(dramaPreviewAspect.value))
/** 竖屏 (高 > 宽) → 容器改比例 + 网格收窄; 横屏/认不出 → 老样式一个字不动 */
const isPortraitPreview = computed<boolean>(() => isPortraitAspectRatio(dramaPreviewAspect.value))
/** 资产卡覆盖样式: 只在竖屏给比例 (横屏 → undefined, 内联样式为空 → CSS 类规则原样生效) */
const assetCoverStyle = computed<Record<string, string> | undefined>(() => (
  isPortraitPreview.value ? { aspectRatio: previewAspectCss.value } : undefined
))
const videoAspectRatio = ref<string>('16:9')
watch(dramaAspectRatio, (v) => { videoAspectRatio.value = v || '16:9' }, { immediate: true })
const videoResolutionTier = ref<string>('')
/**
 * ★ Sprint 52 (PM msg-20261117-207): 角色参考图开关 (默认开)
 *   只对 minimax_h3_803 生效 —— 把本镜出场角色的形象图一起喂给模型, 稳住角色脸型。
 */
const videoCharacterRefs = ref<boolean>(true)

/** 当前选中的视频工作流 id (从 "<configId>:<model>" 的 model 部分取) */
const currentVideoWorkflowId = computed(() => {
  const stored = videoConfigIds.value['videos']
  if (!stored) return ''
  const [, modelName] = stored.split(':')
  return modelName || ''
})
/** 当前视频配置的 provider（决定档位口径: autodl 带方向 / grsai 只有 480p/720p/1080p） */
const currentVideoProvider = computed<string>(() => {
  const cfg = (videoConfigs.value || []).find((c: any) => c.id === currentVideoConfigId.value)
  return String((cfg as any)?.provider || '')
})
/**
 * 当前可选的分辨率档位。
 * ★ [piweb] msg-20261223-003: 按 provider 分流 ——
 *   autodl-comfyui → 老逻辑（该工作流的 tiers，逐字不变）
 *   grsai          → 480p / 720p / 1080p（没有方向后缀，横竖由 aspectRatio 决定）
 *   实测 2026-12-23: 选了 wan-3.0 后工具栏【没有分辨率下拉】——因为这里只认 autodl 的档位表。
 */
const videoResolutionOptions = computed(() => {
  const provider = currentVideoProvider.value
  const wf = currentVideoWorkflowId.value
  const resolved = resolveVideoResolutionTiers({
    provider,
    autodl: (provider === 'autodl-comfyui' && wf) ? (autodlResolutionTiers.value[wf] || null) : null,
  })
  return resolved.tiers
})
async function loadAutodlResolutionTiers() {
  try {
    const resp: any = await autodlResolutionAPI.list()
    autodlResolutionTiers.value = resp?.workflows || resp?.data?.workflows || {}
    // 档位表到了以后补一次当前选择
    if (!videoResolutionTier.value) syncVideoResolutionTier()
  } catch {
    autodlResolutionTiers.value = {}
  }
}
/** 把当前选择同步成【该工作流的默认档】 */
function syncVideoResolutionTier() {
  const provider = currentVideoProvider.value
  const wf = currentVideoWorkflowId.value
  const resolved = resolveVideoResolutionTiers({
    provider,
    autodl: (provider === 'autodl-comfyui' && wf) ? (autodlResolutionTiers.value[wf] || null) : null,
  })
  // 只有当前值不在新档位表里时才改写（用户显式选过的保留）
  if (!videoResolutionTier.value || !resolved.tiers.includes(videoResolutionTier.value)) {
    videoResolutionTier.value = resolved.defaultTier || resolved.tiers[0] || ''
  }
}
// 换工作流 → 档位回到新工作流的默认档 (别留着上一个工作流的非法档位)
watch(currentVideoWorkflowId, () => { syncVideoResolutionTier() })
// 档位表是异步到的 → 到了之后同步一次
watch(videoResolutionOptions, () => {
  if (!videoResolutionTier.value && videoResolutionOptions.value.length) syncVideoResolutionTier()
})
// 模型选择器弹窗：哪个 tab 打开了选择器（null = 关闭）
const modelPopoverTab = ref<string | null>(null)

// 获取当前选中模型的显示标签
// ★ Sprint 25 fix_2: 宫格图工具的生图模型标签 (跟 currentModelLabel 同口径, 只是取 imageConfigIds['grid'])
const gridModelLabel = computed(() => {
  const stored = imageConfigIds.value['grid']
  if (!stored) return globalDefaults.value.image ? imageDefaultTag.value : (lockedImageConfigLabel.value || '未配置')
  // ★ qa-20261207-004: 显示【用户实际选中的那个模型】(复合格式 "configId:modelName" 的 model 部分),
  //   之前只取该 config 清单里的第一个模型 ⇒ 选 nano-banana-pro 却显示 nano-banana-fast
  return imageModelLabel(stored, imageConfigs.value) || '未配置'
})

const currentModelLabel = computed(() => {
  const stored = imageConfigIds.value[prodTab.value]
  if (!stored) return globalDefaults.value.image ? imageDefaultTag.value : (lockedImageConfigLabel.value || '未配置')
  // ★ qa-20261207-004: 显示【用户实际选中的那个模型】(复合格式 "configId:modelName" 的 model 部分),
  //   之前只取该 config 清单里的第一个模型 ⇒ 选 nano-banana-pro 却显示 nano-banana-fast
  return imageModelLabel(stored, imageConfigs.value) || '未配置'
})

// 关闭图片模型选择器
function closeModelPopover() {
  modelPopoverTab.value = null
}

// 视频子 tab 当前选中模型的显示标签 (解析 "<id>:<model>" 复合格式)
const currentVideoModelLabel = computed(() => {
  const stored = videoConfigIds.value['videos']
  if (!stored) return globalDefaults.value.video ? videoDefaultTag.value : (lockedVideoConfigLabel.value || '未配置')
  const configId = parseModelValue(stored)
  if (!configId) return '未配置'
  const cfg = videoConfigs.value.find(c => c.id === configId)
  if (!cfg) return '未配置'
  // 解析 model 字段
  let models: string[] = []
  if (Array.isArray(cfg.model)) {
    models = cfg.model.filter((m: any) => typeof m === 'string')
  } else if (typeof cfg.model === 'string' && cfg.model) {
    try {
      const m = JSON.parse(cfg.model)
      models = Array.isArray(m) ? m.filter((x: any) => typeof x === 'string') : [cfg.model]
    } catch { models = [cfg.model] }
  }
  // 从 stored 的 "<id>:<model>" 取 model 部分作为 label (用户具体选的那个)
  const [, modelName] = stored.split(':')
  return modelName || models[0] || cfg.name
})

// 关闭视频模型选择器
function closeVideoModelPopover() {
  videoModelPopoverOpen.value = false
}

// Sprint 6 Task E — 分镜模型 (text config) 选择器
function closeStoryboardModelPopover() {
  storyboardModelPopoverOpen.value = false
}

const currentTextModelLabel = computed(() => {
  const stored = selectedTextConfigId.value
  if (!stored) return '默认'
  const configId = parseModelValue(stored)
  if (!configId) return '默认'
  const cfg = textConfigs.value.find((c: any) => c.id === configId)
  if (!cfg) return '默认'
  // 解析 model 字段
  let models: string[] = []
  if (Array.isArray(cfg.model)) {
    models = cfg.model.filter((m: any) => typeof m === 'string')
  } else if (typeof cfg.model === 'string' && cfg.model) {
    try {
      const m = JSON.parse(cfg.model)
      models = Array.isArray(m) ? m.filter((x: any) => typeof x === 'string') : [cfg.model]
    } catch { models = [cfg.model] }
  }
  // 复合格式 "<id>:<model>" 取 model 部分 (模型名里不会有冒号)
  // ★ msg-20261216-001 (piweb 修改): 选过的模型已从配置清单里删掉时回落到 models[0],
  //   不把一个发不出去的模型名显示成"当前选择"
  const sep = stored.indexOf(':')
  const storedModel = sep >= 0 ? stored.slice(sep + 1) : ''
  if (storedModel && models.length > 0 && !models.includes(storedModel)) return models[0] || cfg.name
  return storedModel || models[0] || cfg.name
})

// Sprint 6 Task E — 选 model 后自动 PATCH 到 episodes.text_config_id (持久化, 跟 image/video/audio 一致)
async function onTextConfigChange(v: string | null) {
  selectedTextConfigId.value = v
  const configId = v ? parseModelValue(v) : null
  // ★ msg-20261216-001 (piweb 修改): 模型名一起落库 (episodes.text_model)。
  //   只存 configId 时多模型配置 (百炼 qwen3.8-flash / qwen3.6-flash) 会静默退回 models[0],
  //   用户刷新后发现自己选的模型没了。
  const sep = v ? v.indexOf(':') : -1
  const modelName = v && sep >= 0 ? v.slice(sep + 1) : null
  try {
    await episodeAPI.update(epId.value, {
      text_config_id: configId,  // null = 清除, 走 active fallback
      text_model: modelName,     // null = 用该配置的 models[0]
    })
    // logTaskProgress 也跟着加, 跟 Task F 后端对齐
    toast.success(configId
      ? `已选择分镜模型 ${modelName || '配置默认模型'} (configId=${configId})`
      : '已清除分镜模型, 使用默认 active text config')
  } catch (e: any) {
    toast.error(`保存分镜模型失败: ${e?.message || e}`)
  }
}

// 2026-09-10 review: 提取按钮显示条件 — 任一资产(角色/场景/道具)非空就行
// V4 防御 — 全文 audit (QA msg-20261010-019): ref.value 可能 race condition undefined, 加 ? 防 throw
const hasAnyAsset = computed(() => (chars.value?.length ?? 0) > 0 || (scenes.value?.length ?? 0) > 0 || (keyProps.value?.length ?? 0) > 0)


function openImageViewer(src, title = '') {
  if (!src) return
  imageViewer.value = { open: true, src, title }
}

function closeImageViewer() {
  imageViewer.value = { open: false, src: '', title: '' }
}

function handleImageViewerKeydown(event) {
  if (event.key === 'Escape' && imageViewer.value.open) closeImageViewer()
}

onMounted(() => {
  window.addEventListener('keydown', handleImageViewerKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleImageViewerKeydown)
})


// Production step helpers

// Script step navigation


// ★ Sprint 26 Task B: 已删集提示只弹一次 (refresh 会被多次调用)
const episodeDeletedNotified = ref(false)

// ★ msg-20261207-024 组 B —— 按当前剧集画风重刷本集全片 image_prompt (零扣费: 只重组提示词, 不生图)
const refreshingImagePrompts = ref(false)
async function refreshImagePrompts() {
  if (refreshingImagePrompts.value) return
  const n = sbs?.length ?? 0
  if (!confirm(`只更新本集 ${n} 镜的提示词（不扣费）；要看到新画风还需重新生图（扣费）。\n\n确定继续？`)) return
  if (!epId.value) { toast.error('拿不到当前集的 id（剧集还没加载好），刷新页面再试'); return }
  refreshingImagePrompts.value = true
  try {
    const res: any = await $fetch(episodeApiUrl(epId.value, 'refresh-image-prompts'), { method: 'POST', body: {} })
    // ★ qa-20261207-002: 后端统一返回 { code, data, message } ⇒ 取 data 段 (之前读顶层 notice 永远 undefined)
    const { data: body } = unwrapData(res)
    toast.success(body?.notice || `已更新 ${body?.refreshed ?? 0} 镜的提示词`)
    await refresh()
  } catch (err: any) {
    toast.error(readableErrorMessage(err, '重刷提示词失败（不扣费，可稍后重试）'))
  } finally {
    refreshingImagePrompts.value = false
  }
}

// ★ msg-20261207-026: 画风门禁 —— 未选画风不许启动拆解 (只拦「启动拆解」这一动作)
const { loadStyleThumbs, thumbFor, markThumbFailed } = useStyleThumbs()
const { styleLabel, load: loadStylePresets } = useStylePresets()
const stylePanelOpen = ref(false)
/** 画风是否已选 (判据与后端 backend/src/services/style-gate.ts 同口径) */
const styleSelected = computed(() => !isStyleUnselected(drama.value?.style))
const currentStyleLabel = computed(() => styleLabel(drama.value?.style))
/** 已拆解完成的集, 画风事后被清空 ⇒ 只提示, 不拦 (PM B4) */
const styleClearedAfterSplit = computed(() => !styleSelected.value && ((sbs?.value?.length ?? 0) > 0))

/**
 * 拆解前的门禁: 没选画风 → 弹提示 + 顺手把推荐候选面板弹出来 (用户一步就能选定后继续),
 * 返回 false 表示【不要启动拆解】。已拆解过的集不拦 (只提示「建议重新拆解」)。
 */
function ensureStyleSelected(): boolean {
  if (styleSelected.value) return true
  if (styleClearedAfterSplit.value) {
    toast.warning(STYLE_CLEARED_HINT)
    return true
  }
  toast.warning(STYLE_GATE_HINT)
  stylePanelOpen.value = true
  void recommendStyle()
  return false
}

// ★ 拆解入口全部过门禁 (拆解 / 重新拆解 / 分步拆解 / 重新分步拆解 / wizard 的 step1)
async function doBreakdown() {
  if (!ensureStyleSelected()) return
  await doBreakdownRaw()
}
async function openWizard() {
  if (!ensureStyleSelected()) return
  await openWizardRaw()
}
async function reopenWizard() {
  if (!ensureStyleSelected()) return
  await reopenWizardRaw()
}
async function runStep1() {
  if (!ensureStyleSelected()) return
  await runStep1Raw()
}

onMounted(() => {
  // 画风预设 / 样例图加载失败都不该影响页面 ⇒ 各自吞掉错误
  void loadStylePresets().catch(() => {})
  void loadStyleThumbs()
})

// ★ msg-20261207-024 组 C —— 按这个剧本推荐画风 (只调文本模型; ★ 只展示不写入, 必须人点选)
const recommendingStyle = ref(false)
const styleCandidates = ref<any[]>([])
async function recommendStyle() {
  if (recommendingStyle.value) return
  recommendingStyle.value = true
  styleCandidates.value = []
  stylePanelOpen.value = true
  if (!epId.value) { toast.error('拿不到当前集的 id（剧集还没加载好），刷新页面再试'); return }
  try {
    const res: any = await $fetch(episodeApiUrl(epId.value, 'recommend-style'), { method: 'POST', body: {} })
    // ★ qa-20261207-002: 后端统一返回 { code, data, message } ⇒ 必须取 data 段
    //   (之前直读 res.candidates ⇒ 永远 undefined ⇒ 面板永远显示「没拿到候选」)
    const { data: body, shapeOk } = unwrapData(res)
    if (!shapeOk) {
      styleCandidates.value = []
      toast.error('推荐画风失败: 接口返回格式异常（没读到 data 段）')
      return
    }
    if (body?.ok === false) { toast.error(body?.message || '推荐画风失败 (可手动选画风, 不影响拆解)'); return }
    styleCandidates.value = Array.isArray(body?.candidates) ? body.candidates : []
    if (!styleCandidates.value.length) toast.error('模型没给出可用候选, 可手动选画风')
  } catch (err: any) {
    toast.error(readableErrorMessage(err, '推荐画风失败 (可手动选画风, 不影响拆解)'))
  } finally {
    recommendingStyle.value = false
  }
}
async function applyRecommendedStyle(slug: string) {
  try {
    await dramaAPI.update(dramaId, { style: slug })
    toast.success('已按你选中的画风更新剧集')
    styleCandidates.value = []
    stylePanelOpen.value = false
    await refresh()
  } catch (err: any) {
    toast.error(err?.message || '更新画风失败')
  }
}

/**
 * ★ qa-20261209-001: 按【数据进度】定位当前步骤 —— 【只在首次加载时调用】。
 *   自动数据刷新 (顶栏『刷新』/ 批量生图轮询 / 保存 / 应用画风 / 批量配音 / 角色试听完成 …)
 *   一律不许改写用户当前所在的步骤 ⇒ 否则用户在看『原始内容』时会被自动拽回『分镜』。
 */
function locateStepByProgress() {
  scriptStep.value = locateEpisodeStepByProgress({
    hasContent: !!(episode.value?.content),
    hasScript: !!(episode.value?.script_content || episode.value?.scriptContent),
    hasChars: (chars.value?.length ?? 0) > 0,
    hasVoicedChar: chars.value.some(c => c.voice_style || c.voiceStyle),
    hasStoryboards: (sbs.value?.length ?? 0) > 0,
  })
}

/**
 * ★ qa-20261209-001: 拉数据。
 *   opts.locate === true ⇒ 顺带按数据进度定位步骤 (【只给首次加载用】)。
 *   ★ 模板上那两个『刷新』按钮都写成带括号的调用 —— 不带括号会把 MouseEvent 当 opts 传进来。
 */
async function refresh(opts?: { locate?: boolean }) {
  try {
    drama.value = await dramaAPI.get(dramaId)
    const ep = drama.value.episodes?.find(e => (e.episode_number || e.episodeNumber) === episodeNumber)
    if (!ep && Array.isArray(drama.value?.episodes)) {
      // ★ Sprint 26 Task B: 这一集被软删了 (已删集不在 GET /dramas/:id 的 episodes 数组里)。
      //   原来这里直接往下走 → ep.id 是 undefined → 后面 4 个接口全炸 → 白屏。
      if (!episodeDeletedNotified.value) {
        episodeDeletedNotified.value = true
        toast.error('该剧集已被删除')
        await navigateTo(`/drama/${dramaId}`)
      }
      return
    }
    if (ep) {
      episode.value = ep
      // 2026-09-10 review: 4 个端点并行 (Promise.allSettled) 而不是串行
      const [cRes, sRes, pRes, sbRes] = await Promise.allSettled([
        episodeAPI.characters(ep.id),
        episodeAPI.scenes(ep.id),
        episodeAPI.props(ep.id),
        episodeAPI.storyboards(ep.id),
      ])
      chars.value = cRes.status === 'fulfilled' ? cRes.value : []
      scenes.value = sRes.status === 'fulfilled' ? sRes.value : []
      keyProps.value = pRes.status === 'fulfilled' ? pRes.value : []
      sbs.value = sbRes.status === 'fulfilled' ? sbRes.value : []
      // 修复 refresh 后 selectedSb stale reference: 找到 id 相同的新对象重新指向,避免显示旧数据
      if (selectedSb.value) {
        const refreshed = sbs.value.find(s => s.id === selectedSb.value.id)
        if (refreshed) selectedSb.value = refreshed
        } else if ((sbs.value?.length ?? 0) > 0) {
        selectedSb.value = sbs.value[0]
      }

      // Clean up stale pending IDs: remove from pending list if image is already generated
      pendingCharImageIds.value = pendingCharImageIds.value.filter(id => {
        const char = chars.value.find(c => c.id === id)
        return !char || !(char.image_url || char.imageUrl)
      })
      pendingSceneImageIds.value = pendingSceneImageIds.value.filter(id => {
        const scene = scenes.value.find(s => s.id === id)
        return !scene || !(scene.image_url || scene.imageUrl)
      })
      pendingShotFrameKeys.value = pendingShotFrameKeys.value.filter(key => {
        const [sbIdStr, frameType] = key.split(':')
        const sbId = Number(sbIdStr)
        const sb = sbs.value.find(s => s.id === sbId)
        if (!sb) return false
        if (frameType === 'first_frame') return !getFirstFrame(sb)
        if (frameType === 'last_frame') return !getLastFrame(sb)
        return true
      })

      // Sprint 6 Task E — 加载分镜拆解选中的 text config (持久化, 跟 image/video/audio config_id 一致)
      // ★ msg-20261216-001 (piweb 修改): 同时恢复【具体模型名】(episodes.text_model) —— 一个文本配置可挂
      //   多个模型 (百炼 qwen3.8-flash / qwen3.6-flash), 只存 configId 会静默退回 models[0]。
      //   复合格式 "configId:modelName" 是后端 parseConfigIdWithModel 的既有入参格式。
      // ★ msg-20260729-026: 恢复本集锁定的音频模型（episodes.audio_model；null = 未锁定）
      episodeAudioModel.value = String(episode.value?.audio_model ?? episode.value?.audioModel ?? '')
      const storedTextCfgId = episode.value?.text_config_id ?? episode.value?.textConfigId ?? null
      const storedTextModel = episode.value?.text_model ?? episode.value?.textModel ?? null
      selectedTextConfigId.value = storedTextCfgId
        ? (storedTextModel ? `${storedTextCfgId}:${storedTextModel}` : String(storedTextCfgId))
        : null

      // ★ qa-20261209-001: 只有【首次加载】才按数据进度定位步骤。
      //   其它任何刷新 (顶栏刷新 / 批量生成轮询 / 保存 / 应用画风 / 配音完成 …) 都不得改写用户当前步骤。
      if (opts?.locate === true) locateStepByProgress()
      await loadLatestGridImage()
    }
  } catch (e) {
    toast.error(e.message)
  }
  try { mergeData.value = await mergeAPI.status(epId.value) } catch {}
  // ★ Sprint 39 T3: 拉本集的拼接设置 (调色参数等, 后端持久化 → 下次再拼同一集仍然生效)
  await loadMergeSettings()
  // ★ Sprint 40 T2: 拉素材库 (BGM 下拉列表)
  await loadMediaLibrary()
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function watchAsyncResult(check, attempts = 120, delay = 2000) {
  // 用 setInterval 替代 sleep+loop:
  // - 不依赖调用栈持有 IIFE,组件卸载后 interval 会被 GC 回收
  // - 比 setTimeout 链更稳,前端框架节流友好
  // - inFlight 防重叠:如果 refresh() 耗时 > delay,skip 下一轮(避免请求堆积)
  // - 单次 refresh 异常被 try/catch 吞,不影响后续轮询
  // - visibilitychange 监听:浏览器后台 tab 把 setInterval 降到 1 次/分钟,
  //   用户切回时立即 tick 一次,避免图片/视频生成好了看不到(2026-08-21 bug)
  let cancelled = false
  let count = 0
  let inFlight = false
  let intervalId: ReturnType<typeof setInterval> | null = null
  let onVisibility: (() => void) | null = null

  return new Promise<void>((resolve) => {
    const finish = () => {
      if (intervalId !== null) {
        clearInterval(intervalId)
        intervalId = null
      }
      if (onVisibility) {
        document.removeEventListener('visibilitychange', onVisibility)
        onVisibility = null
      }
      resolve()
    }

    const tick = async () => {
      if (cancelled || count >= attempts) {
        finish()
        return
      }
      if (inFlight) return  // 上一次 refresh 还没结束,skip 避免请求堆积
      inFlight = true
      count++
      try {
        await refresh()
      } catch (err: any) {
        console.warn('[watchAsyncResult] refresh failed at attempt', count, '— will retry:', err?.message || err)
      } finally {
        inFlight = false
      }
      if (cancelled) {
        finish()
        return
      }
      if (check()) {
        cancelled = true
        finish()
      }
    }

    onVisibility = () => {
      // tab 重新可见时立即补一次 tick;inFlight 防重叠,无需 await
      if (!cancelled && document.visibilityState === 'visible') {
        void tick()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)

    intervalId = setInterval(tick, delay)
  })
}


function getFirstFrame(s) { return s?.first_frame_image || s?.firstFrameImage || null }
function getLastFrame(s) { return s?.last_frame_image || s?.lastFrameImage || null }
function getStoryboardCover(s) { return s?.composed_image || s?.composedImage || getFirstFrame(s) || getLastFrame(s) || null }
// ── Sprint 13 Task E: 批量下载 ──
//   videos 页传原始视频 (getVideoUrl), compose 页传合成后成品 (getComposedVideoUrl)。
//   两个页面共用 BatchDownloadModal 组件, 弹窗状态互相独立 (各自 openBatchDownload 调用)。
const batchDownloadOpen = ref(false)
const batchDownloadKind = ref<'videos' | 'compose'>('videos')

function openBatchDownload(kind: 'videos' | 'compose') {
  batchDownloadKind.value = kind
  batchDownloadOpen.value = true
}

const batchDownloadShots = computed(() => {
  const kind = batchDownloadKind.value
  return (sbs.value || []).map((sb: any, i: number) => ({
    id: sb.id,
    storyboardNumber: sb.storyboard_number ?? sb.storyboardNumber ?? (i + 1),
    description: sb.description || sb.title || '',
    duration: sb.duration ?? null,
    url: kind === 'videos' ? (getVideoUrl(sb) || '') : (getComposedVideoUrl(sb) || ''),
  })).filter((x: any) => !!x.url)
})

const batchDownloadTitle = computed(() =>
  batchDownloadKind.value === 'videos'
    ? `批量下载原始视频 (第${episodeNumber}集)`
    : `批量下载合成后视频 (第${episodeNumber}集)`
)

const batchDownloadEpisodeLabel = computed(() => `第${String(episodeNumber).padStart(2, '0')}集`)

function getVideoUrl(s) { return s?.video_url || s?.videoUrl || null }
function getComposedVideoUrl(s) { return s?.composed_video_url || s?.composedVideoUrl || null }
// ── ★ Sprint 41 追加单 177 (PM msg-20261114-177): 视频卡片懒加载 ─────────────────
//
// 【为什么要改】一页 21 个 <video> 元素 = Chrome 给【每个】建一个独立媒体实例 + 解码器 + 缓冲
//   → 页面滚动/点播放都卡 (而同样文件下载到本地播完全正常 → 用户以为片子或服务坏了)。
// ★ 关键不是"懒加载", 是【销毁】: 只做 IntersectionObserver 的话, 21 个元素还是都挂着, 解码器照样占着。
//   所以默认【根本不渲染 <video>】, 只渲染封面图 + 播放按钮; 用户点了才把 <video> 挂进去。
//   播完 / 切 tab / 视频被重新生成 (URL 变了) → 把那个 <video> 从 DOM 里拆掉。
//   ★ 逻辑在 composables/useLazyVideoCards.ts (解耦 + 可离线断言); 这里只做薄包装给模板用。
const lazyShotVideos = useLazyVideoCards({
  shots: sbs,
  videoUrlOf: (sb) => getVideoUrl(sb),
  composedUrlOf: (sb) => getComposedVideoUrl(sb),
  tabKey: prodTab,
})
function shotVideoActive(s: any, preferComposed: boolean) { return lazyShotVideos.isActive(s, preferComposed) }
function startShotVideo(s: any, preferComposed: boolean) { lazyShotVideos.start(s, preferComposed) }
function stopShotVideo(shotId: number) { lazyShotVideos.stop(shotId) }

function hasImg(s) { return !!getStoryboardCover(s) }
function hasVid(s) { return !!getVideoUrl(s) }
function hasComposed(s) { return !!getComposedVideoUrl(s) }

// ── ★ 单 msg-20261201-010: 拼接范围勾选 (只拼选中的分镜; 没生成视频的不可选) ──
//   ★ 默认全选【可拼的】分镜 → 全部齐了的时候, 用户不改直接提交 = 与改动前逐字一致
//   ★ 顺序一律按镜号升序 (用户勾选的先后顺序不参与)
//   ★ 用户手动改过之后就不再自动重置 (免得视频生成完把用户的勾选冲掉)
interface MergeShotRow {
  id: number
  shot: number
  title: string
  durationSec: number
  hasVideo: boolean
  hasComposed: boolean
  selectable: boolean
}
const mergeSelectedIds = ref<number[]>([])
const mergeSelectionTouched = ref(false)
const mergeRows = computed<MergeShotRow[]>(() => (sbs.value || []).map((sb: any, i: number) => {
  const hasComposed = !!getComposedVideoUrl(sb)
  const hasVideo = !!getVideoUrl(sb)
  return {
    id: Number(sb.id),
    shot: Number(sb.storyboard_number ?? sb.storyboardNumber ?? i + 1),
    // ★ qa-20261202-001: 短标题 (一行, 截断) —— 以前铺整段 description → 撑高行 + 横向溢出压住右侧面板
    title: mergeShotShortTitle(sb),
    durationSec: Number(sb.duration || 0),
    hasVideo,
    hasComposed,
    // ★ 没生成视频的分镜不可选 (用户原话: 『未生成视频的分镜不能选择』)
    selectable: hasComposed || hasVideo,
  }
}))
const mergeSelectableCount = computed(() => mergeRows.value.filter(r => r.selectable).length)
const mergeSelectedCount = computed(() => mergeSelectedIds.value.length)
/** 已选里【还没合成】的个数 → 拼接时会先自动合成它们 */
const mergeNeedsComposeCount = computed(() => {
  const byId = new Map(mergeRows.value.map(r => [r.id, r]))
  return mergeSelectedIds.value.filter(id => {
    const r = byId.get(id)
    return !!r && r.selectable && !r.hasComposed
  }).length
})
/** 提交用: 按镜号升序 (后端也会再排一次 → 两边口径一致) */
const mergeSelectedIdsOrdered = computed(() => {
  const order = new Map(mergeRows.value.map((r, i) => [r.id, i]))
  return mergeSelectedIds.value.slice().sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0))
})
watch(mergeRows, (rows) => {
  const valid = new Set(rows.map(r => r.id))
  if (mergeSelectionTouched.value) {
    mergeSelectedIds.value = mergeSelectedIds.value.filter(id => valid.has(id))
    return
  }
  mergeSelectedIds.value = rows.filter(r => r.selectable).map(r => r.id)
}, { immediate: true })
function toggleMergeShot(id: number) {
  mergeSelectionTouched.value = true
  mergeSelectedIds.value = mergeSelectedIds.value.includes(id)
    ? mergeSelectedIds.value.filter(x => x !== id)
    : [...mergeSelectedIds.value, id]
}
// ★ 切集 → 勾选状态重置 (别的集的镜号对不上) → 回到默认全选
watch(() => epId.value, () => {
  mergeSelectionTouched.value = false
  mergeSelectedIds.value = mergeRows.value.filter(r => r.selectable).map(r => r.id)
})
function selectAllMergeShots() {
  mergeSelectionTouched.value = true
  mergeSelectedIds.value = mergeRows.value.filter(r => r.selectable).map(r => r.id)
}
function clearMergeShots() {
  mergeSelectionTouched.value = true
  mergeSelectedIds.value = []
}
/** ★ 单 010: 这次拼接入片了几个镜 (来自 merge 记录) */
const mergeMergedShotCount = computed(() => {
  const ids = (mergeData.value as any)?.storyboard_ids
  if (Array.isArray(ids)) return ids.length
  return sbs.value?.length ?? 0
})
/** ★ 单 010: 是不是部分拼接 (入片镜数 < 本集镜数) */
const mergeIsPartial = computed(() => {
  const d = mergeData.value as any
  if (typeof d?.partial === 'boolean') return d.partial
  return mergeMergedShotCount.value < (sbs.value?.length ?? 0)
})
/** ★ 单 010: 勾了但合成失败被跳过的镜 → 回报镜号 + 原因 */
const mergeSkippedList = computed<Array<{ id: number; shot: number; reason: string }>>(() => {
  const raw = (mergeData.value as any)?.skipped_storyboards
  if (!Array.isArray(raw)) return []
  return raw.map((x: any) => ({
    id: Number(x?.id),
    shot: Number(x?.storyboard_number ?? x?.shot ?? 0),
    reason: String(x?.reason || '未知原因'),
  }))
})

// ★ Sprint 38 T2-C (PM msg-20261110-165): 拼接进行中 —— 状态【从后端读】, 所以刷新页面/切走再回来
//   依然能看到『拼接中』(不只靠内存里那个轮询)。后端也会去重 (已有处理中的 merge → 复用那条)。
const merging = computed(() => {
  const st = mergeData.value?.status
  if (st !== 'processing' && st !== 'pending') return false
  // ★ Sprint 40 追加单 174: 后端判定这条已经僵死 (超时未完成, 进程多半被杀过)
  //   → 别无限期显示『拼接中...』, 让用户能重新发起
  return !(mergeData.value as any)?.stale
})
/** ★ Sprint 40 追加单 174: 上一次拼接被中断 (页面提示用) */
const mergeStale = computed(() => !!(mergeData.value as any)?.stale)

// ★ Sprint 39 T2 (PM msg-20261111-169): 逐镜缝转场配置 (默认折叠收起, 不干扰一键拼接)
//   与后端 XFADE_TRANSITION_TYPES 对齐 (backend/src/services/ffmpeg-merge.ts)
const mergeTransitionsOpen = ref(false)
const mergeTransitionTypes = [
  'fade', 'fadeblack', 'fadewhite',
  'wipeleft', 'wiperight', 'wipup', 'wipedown',
  'slideleft', 'slideright', 'slideup', 'slidedown',
  'smoothleft', 'smoothright', 'smoothup', 'smoothdown',
  'circlecrop', 'rectcrop', 'circleopen', 'circleclose',
  'vertopen', 'vertclose', 'horzopen', 'horzclose',
  'dissolve', 'pixelize', 'radial', 'distance',
]
const MERGE_TRANSITION_MIN = 0.1
const MERGE_TRANSITION_MAX = 2.0
/** 「应用到全部」的那一组值 (默认 fade + 0.4s = 与改动前一致) */
const mergeTransitionAll = ref({ type: 'fade', durationSec: 0.4 })
/** 逐镜缝: index = 镜缝序号 (0 = 第1镜与第2镜之间) */
const mergeTransitionRows = ref<Array<{ index: number; type: string; durationSec: number; sfx: string }>>([])
// 镜缝数 = 镜头数 - 1; 镜头数变了就补齐行 (已改过的行保留)
watch(() => sbs.value?.length ?? 0, (n) => {
  const gapCount = Math.max(0, (n || 0) - 1)
  const rows = mergeTransitionRows.value
  mergeTransitionRows.value = Array.from({ length: gapCount }, (_, i) =>
    rows[i] ?? { index: i, type: mergeTransitionAll.value.type, durationSec: mergeTransitionAll.value.durationSec, sfx: '' })
}, { immediate: true })
function applyMergeTransitionToAll() {
  const t = mergeTransitionAll.value
  mergeTransitionRows.value = mergeTransitionRows.value.map(r => ({ ...r, type: t.type, durationSec: t.durationSec }))
}

// ★ Sprint 39 T3 (PM msg-20261111-169): 全片统一调色 (可选, 默认关闭 = 与改动前逐帧一致)
const mergeGradeOpen = ref(false)
// ★ 单 001 T1: 合成页「仅音轨准备」开关 (只处理声音、不出字幕; 视频流 copy)
const composeAudioOnly = ref(false)
const mergeGrade = ref({ enabled: false, brightness: 0, contrast: 1, saturation: 1 })
// ★ Sprint 39 T4: 字幕烧录时机 —— compose = 合成阶段烧 (默认, 改动前的行为); merge = 拼接阶段烧 (只过一次有损编码)
const mergeSubtitleStage = ref<'compose' | 'merge' | 'none'>('compose')
async function loadMergeSettings() {
  try {
    const st: any = await mergeAPI.settings(epId.value)
    if (st?.grade) mergeGrade.value = { ...mergeGrade.value, ...st.grade }
    if (st?.subtitleStage === 'merge' || st?.subtitleStage === 'compose' || st?.subtitleStage === 'none') mergeSubtitleStage.value = st.subtitleStage
    // ★ Sprint 40 T2: BGM 选择 + 音量 + duck 参数 (后端持久化 → 刷新页面仍在)
    if (st?.bgm) mergeBgm.value = { ...mergeBgm.value, ...st.bgm }
    // ★ Sprint 40 T4: 片头 (先恢复 → 音效的镜缝序号要按它做偏移)
    if (st?.titleCard) mergeTitleCard.value = { ...mergeTitleCard.value, ...st.titleCard }
    // ★ Sprint 40 T3: 音效 (音量 + 逐镜缝选择)
    if (st?.sfx) {
      if (typeof st.sfx.volumeDb === 'number') mergeSfxVolumeDb.value = st.sfx.volumeDb
      const offset = mergeTitleCard.value.enabled ? 1 : 0
      const byIndex = new Map<number, string>()
      for (const g of (st.sfx.gaps || [])) byIndex.set(Number(g.index) - offset, String(g.file))
      mergeTransitionRows.value = mergeTransitionRows.value.map(r => ({ ...r, sfx: byIndex.get(r.index) || '' }))
    }
  } catch { /* 拉不到就用默认值 (调色关闭 + 合成阶段烧字幕 + 不加 BGM) */ }
}

// ★ Sprint 40 T3 (PM msg-20261112-171): 逐镜缝音效 (默认不加 → 成片与改动前一致)
const sfxFiles = ref<Array<{ name: string; sizeBytes: number; durationSec: number }>>([])
const mergeSfxVolumeDb = ref(-14)
// ★ Sprint 40 T4 (PM msg-20261112-171): 片头 / 集数卡 (默认关)
const mergeTitleCard = ref({
  enabled: false, title: '', subtitle: '', durationSec: 2,
  background: '#101014', textColor: '#ffffff', fontSize: 64,
})
/** ★ 开了片头 → 片头占第 0 个镜缝 → 用户配的镜缝序号整体 +1 (后端链内编号) */
const mergeGapOffset = computed(() => (mergeTitleCard.value.enabled ? 1 : 0))
/** 分镜总时长 (★ 页面里原来用的是没定义的 totalDuration → 那行渲染成空, 这里补一个真的) */
const sbsTotalDuration = computed(() =>
  (sbs.value || []).reduce((sum: number, sb: any) => sum + Number(sb?.duration || 0), 0),
)
/** 成片时长: 优先后端记录的真实成片时长; 没有就按分镜时长 + (片头时长) */
const mergeDisplayDuration = computed(() => {
  const actual = Number((mergeData.value as any)?.duration || 0)
  if (actual > 0) return actual
  return Math.round(sbsTotalDuration.value + (mergeTitleCard.value.enabled ? Number(mergeTitleCard.value.durationSec || 0) : 0))
})
/** 音效 payload (镜缝序号按片头偏移) */
const mergeSfxPayload = computed(() => ({
  volumeDb: Number(mergeSfxVolumeDb.value),
  gaps: mergeTransitionRows.value
    .filter(r => r.sfx)
    .map(r => ({ index: r.index + mergeGapOffset.value, file: r.sfx })),
}))
let sfxSaveTimer: ReturnType<typeof setTimeout> | null = null
function saveMergeSfxSettings() {
  if (sfxSaveTimer) clearTimeout(sfxSaveTimer)
  sfxSaveTimer = setTimeout(async () => {
    try {
      await mergeAPI.saveSettings(epId.value, { sfx: mergeSfxPayload.value })
    } catch (e: any) {
      toast.error(e?.message || '保存音效设置失败')
    }
  }, 400)
}
let cardSaveTimer: ReturnType<typeof setTimeout> | null = null
function saveMergeTitleCardSettings() {
  if (cardSaveTimer) clearTimeout(cardSaveTimer)
  cardSaveTimer = setTimeout(async () => {
    try {
      await mergeAPI.saveSettings(epId.value, { titleCard: { ...mergeTitleCard.value } })
    } catch (e: any) {
      toast.error(e?.message || '保存片头设置失败')
    }
  }, 400)
}

// ★ Sprint 40 T2 (PM msg-20261112-171): BGM 铺底 + 对白 ducking
//   默认不加 BGM → 成片与改动前逐样本一致 (PM 决策 D4)
const bgmFiles = ref<Array<{ name: string; sizeBytes: number; durationSec: number }>>([])
const mergeBgm = ref({ file: '', volumeDb: -18, threshold: 0.03, ratio: 8, attack: 15, release: 350 })
/** 拉素材库 (data/media/bgm/ 下的音频文件) */
/**
 * ★ Sprint 41 追加单 178 (PM msg-20261114-178): 素材库加载状态 ——
 *   要区分【接口失败】与【目录里没素材】。以前两个 catch 都把错误吞成空列表 →
 *   用户看到"列表是空的" → 会以为自己没放素材文件, 永远不会知道是接口坏了
 *   (BGM/音效面板从上线起就因为后端路径写重一直拿不到数据)。
 *   ★ 不用 toast 报错 —— 页面加载时就会拉一次 → 会刷屏; 错误显示在面板里。
 */
const bgmLoadError = ref('')
const sfxLoadError = ref('')
async function loadMediaLibrary() {
  try {
    const lib: any = await mediaLibraryAPI.list('bgm')
    bgmFiles.value = Array.isArray(lib?.items) ? lib.items : []
    bgmLoadError.value = ''
  } catch (e: any) {
    bgmFiles.value = []
    bgmLoadError.value = e?.message || String(e)
  }
  // ★ Sprint 40 T3: 音效素材 (复用同一个素材库接口, kind=sfx)
  try {
    const lib: any = await mediaLibraryAPI.list('sfx')
    sfxFiles.value = Array.isArray(lib?.items) ? lib.items : []
    sfxLoadError.value = ''
  } catch (e: any) {
    sfxFiles.value = []
    sfxLoadError.value = e?.message || String(e)
  }
}
let bgmSaveTimer: ReturnType<typeof setTimeout> | null = null
let bgmSaveResolve: (() => void) | null = null
/**
 * 改完 BGM 设置就存 (不用点拼接也能留住)。
 * ★ Sprint 46 T2 (PM msg-20261115-186): 返回 Promise —— 上传完要【自动选中并自动保存】,
 *   上传流程得等保存真的落到后端了再提示成功 (否则用户刷新页面发现没选中)。
 *   (行为不变: 还是 400ms 防抖; 原来的调用方忽略返回值, 不受影响)
 */
function saveMergeBgmSettings(): Promise<void> {
  return new Promise((resolve) => {
    // 防抖: 连着改几个参数时只存一次
    if (bgmSaveTimer) { clearTimeout(bgmSaveTimer); bgmSaveTimer = null }
    if (bgmSaveResolve) { bgmSaveResolve(); bgmSaveResolve = null }
    bgmSaveResolve = resolve
    bgmSaveTimer = setTimeout(async () => {
      bgmSaveTimer = null
      const done = bgmSaveResolve
      bgmSaveResolve = null
      try {
        await mergeAPI.saveSettings(epId.value, { bgm: { ...mergeBgm.value } })
      } catch (e: any) {
        toast.error(e?.message || '保存 BGM 设置失败')
      }
      done?.()
    }, 400)
  })
}

// ★ Sprint 46 T2 (PM msg-20261115-186): 素材上传 (BGM / 音效 通用)
//   上传完的链路: 上传 → 刷新素材列表 → (BGM) 自动选中 → 自动保存 → 提示成功
//   ★ 落库的是【纯文件名】(后端拼绝对路径时要求 basename 相等) → 前端存 res.name, 不存路径/URL
const bgmUploading = ref(false)
const sfxUploading = ref(false)
const bgmFileInput = ref<HTMLInputElement | null>(null)
const sfxFileInput = ref<HTMLInputElement | null>(null)

async function uploadMediaAsset(kind: 'bgm' | 'sfx', file: File) {
  const uploading = kind === 'bgm' ? bgmUploading : sfxUploading
  if (uploading.value) return
  uploading.value = true
  try {
    const res: any = await mediaLibraryAPI.upload(kind, file)
    await loadMediaLibrary()
    if (kind === 'bgm' && res?.name) {
      mergeBgm.value.file = res.name
      await saveMergeBgmSettings()
    }
    toast.success(`已上传 ${res?.name || file.name}`)
  } catch (e: any) {
    toast.error(e?.message || '上传失败')
  } finally {
    uploading.value = false
  }
}

function onBgmFileSelected(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''   // 清掉 → 允许连续选同一个文件再传
  if (file) uploadMediaAsset('bgm', file)
}

function onSfxFileSelected(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file) uploadMediaAsset('sfx', file)
}

// ★ Sprint 40 T1 (PM msg-20261112-171): 导出素材包 (整集视频 + 每镜字幕 + 结构化 manifest)
//   → 给人工精修 (OpenChatCut 之类) 用的输入包。
const exportingPack = ref(false)
async function exportMergePack() {
  if (exportingPack.value) return
  exportingPack.value = true
  try {
    // ★ 单 010: 素材包只含勾选的镜 (不勾 = 不导半成品包)
    const ids = mergeSelectedIdsOrdered.value
    if (!ids.length) { toast.error('至少勾选一个分镜才能导出素材包'); return }
    await downloadBinaryFile(`/merge/episodes/${epId.value}/merge/export-pack?storyboardIds=${ids.join(',')}`, `episode-${epId.value}-export-pack.zip`)
    toast.success('素材包已开始下载')
  } catch (e: any) {
    toast.error(e?.message || '导出素材包失败')
  } finally {
    exportingPack.value = false
  }
}

// ★ msg-20270101-034: 导出【所有原始素材 (ZIP)】—— 整集全部镜的未合成原始素材
//   · ★ 不依赖勾选（一个分镜都不勾也能点，直接导整集）
//   · 与【导出素材包】互不影响：那个是成片包（compose 产物 + ducked BGM + 规格归一化）
const exportingRawPack = ref(false)
async function exportMergeRawPack() {
  if (exportingRawPack.value) return
  exportingRawPack.value = true
  try {
    await downloadBinaryFile(`/merge/episodes/${epId.value}/merge/raw-pack`, `episode-${epId.value}-raw-pack.zip`)
    toast.success('原始素材包已开始下载')
  } catch (e: any) {
    toast.error(e?.message || '导出原始素材包失败')
  } finally {
    exportingRawPack.value = false
  }
}

async function doMerge() {
  if (merging.value) { toast.info('拼接正在进行中, 请稍候'); return }
  try {
    // ★ Sprint 39 T2: 本地先校验转场配置 (不合法就不提交 → 后端也会再挡一次, 不会产生脏记录)
    const badRow = mergeTransitionRows.value.find(r =>
      !(Number(r.durationSec) >= MERGE_TRANSITION_MIN && Number(r.durationSec) <= MERGE_TRANSITION_MAX))
    if (badRow) {
      toast.error(`第 ${badRow.index + 1} 个镜缝的转场时长必须在 ${MERGE_TRANSITION_MIN}~${MERGE_TRANSITION_MAX} 秒之间`)
      return
    }
    // ★ Sprint 39 T3: 调色参数本地校验 (不合法不提交; 后端也会再挡一次)
    const g = mergeGrade.value
    if (g.enabled) {
      const bad = [
        ['亮度', Number(g.brightness), -1, 1],
        ['对比度', Number(g.contrast), 0.5, 2],
        ['饱和度', Number(g.saturation), 0, 3],
      ].find(([, v, min, max]) => !(Number.isFinite(v as number) && (v as number) >= (min as number) && (v as number) <= (max as number)))
      if (bad) {
        toast.error(`${bad[0]}必须在 ${bad[2]}~${bad[3]} 之间`)
        return
      }
    }
    // ★ 单 010: 一个都不选 → 不提交 (后端也会拒 → 不产出空片)
    if (!mergeSelectedIdsOrdered.value.length) {
      toast.error('至少勾选一个分镜才能拼接')
      return
    }
    const resp: any = await mergeAPI.merge(epId.value, {
      // ★ 单 010: 勾选范围 (按镜号升序; 后端再排一次)
      storyboardIds: mergeSelectedIdsOrdered.value,
      transitions: {
        defaultType: 'fade',
        defaultDurationSec: 0.4,
        // ★ Sprint 40 T4: 开了片头 → 镜缝序号整体 +1 (片头占第 0 个片段)
        gaps: mergeTransitionRows.value.map(r => ({ index: r.index + mergeGapOffset.value, type: r.type, durationSec: Number(r.durationSec) })),
      },
      grade: { enabled: !!g.enabled, brightness: Number(g.brightness), contrast: Number(g.contrast), saturation: Number(g.saturation) },
      // ★ Sprint 39 T4: 字幕烧录时机 (后端会持久化 → 下次再拼同一集仍然生效)
      subtitleStage: mergeSubtitleStage.value,
      // ★ Sprint 40 T2: BGM + 对白 ducking 参数 (后端会持久化 → 下次再拼同一集仍然生效)
      bgm: { ...mergeBgm.value },
      // ★ Sprint 40 T3: 逐镜缝音效 (镜缝序号已按片头偏移)
      sfx: mergeSfxPayload.value,
      // ★ Sprint 40 T4: 片头 / 集数卡 (默认关)
      titleCard: { ...mergeTitleCard.value },
    })
    // ★ 立刻把后端返回的状态写进去 → 按钮马上变『拼接中...』且不可点
    //   (以前只弹一个 toast, 页面还是那个空状态 + 可点的按钮 → 用户以为没点上又点一次)
    if (resp) {
      mergeData.value = { ...(mergeData.value || {}), status: resp.status || 'processing', id: resp.merge_id }
    }
    toast.success('拼接中...')
    const poll = setInterval(async () => {
      try {
        const st: any = await mergeAPI.status(epId.value)
        // ★ Sprint 38 追加单 166: 重新拼接时, 新记录还没出成片 (merged_url 为空)
        //   → 空值沿用【旧的】成片 → 用户已有的成片不会在拼接过程中消失 (完成后自动换成新的)
        if (st) {
          mergeData.value = {
            ...st,
            merged_url: st.merged_url || st.mergedUrl || mergeData.value?.merged_url || null,
          }
        }
        // ★ Sprint 40 追加单 174: 这条已经僵死 (超时未完成) → 别一直转圈, 停下来让用户重新发起
        if (st?.stale) {
          clearInterval(poll)
          mergeData.value = { ...mergeData.value, status: 'failed', stale: true }
          toast.error('上次拼接没跑完（进程可能被中断），请重新拼接')
        }
      } catch {}
      if (mergeData.value?.status === 'completed' || mergeData.value?.status === 'failed') {
        clearInterval(poll)
        mergeData.value.status === 'completed' ? toast.success('拼接完成') : toast.error('拼接失败')
      }
    }, 3000)
  } catch (e: any) {
    // ★ 失败 → 状态清回未拼接 (按钮恢复可点, 不残留『拼接中』)
    mergeData.value = { ...(mergeData.value || {}), status: 'failed' }
    toast.error(e?.message || '拼接失败')
  }
}

function getRefs(sb) {
  const raw = sb.reference_images || sb.referenceImages
  if (!raw) return []
  try { return JSON.parse(raw) } catch { return [] }
}

// ★ qa-20261209-001: 首次加载才按数据进度定位步骤 (已拆解的集直接落在『分镜』)。
//   之后所有刷新都不再改写用户当前步骤。
onMounted(() => { refresh({ locate: true }); loadAutodlResolutionTiers() })
</script>

<style scoped>
/* ===== Studio Layout ===== */
.studio {
  display: flex;
  flex-direction: column;
  height: 100vh;
  overflow: hidden;
  padding: 14px;
  gap: 12px;
  background:
    radial-gradient(circle at top left, rgba(255,255,255,0.7), transparent 28%),
    linear-gradient(180deg, rgba(255,255,255,0.22), rgba(255,255,255,0)),
    var(--bg-base);
}

.studio-topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-shrink: 0;
  padding: 8px 12px;
  border-radius: 18px;
  background: rgba(252, 253, 255, 0.84);
  border: 1px solid rgba(27, 41, 64, 0.08);
  box-shadow: 0 14px 36px rgba(20, 32, 54, 0.07), 0 3px 10px rgba(20, 32, 54, 0.04);
  backdrop-filter: blur(16px);
}

.studio-topbar-main,
.sidebar,
.main {
  background: rgba(252, 253, 255, 0.84);
  border: 1px solid rgba(27, 41, 64, 0.08);
  box-shadow: 0 18px 48px rgba(20, 32, 54, 0.08), 0 4px 14px rgba(20, 32, 54, 0.05);
  backdrop-filter: blur(16px);
}

.studio-topbar-main {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  box-shadow: none;
  backdrop-filter: none;
  background: transparent;
  min-width: 0;
}

.topbar-back {
  width: auto;
  min-width: 76px;
  padding: 0 8px;
  height: 28px;
  border-radius: 999px;
  white-space: nowrap;
  font-size: 11px;
}

.studio-identity {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.studio-overline {
  display: none;
  font-size: 8px;
  font-weight: 700;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--text-3);
}

.studio-title-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.studio-title {
  font-size: 14px;
  line-height: 1;
  letter-spacing: -0.04em;
  white-space: nowrap;
}

.studio-episode-chip {
  display: inline-flex;
  align-items: center;
  height: 20px;
  padding: 0 7px;
  border-radius: 999px;
  background: rgba(19, 51, 121, 0.08);
  color: var(--accent-text);
  font-size: 9px;
  font-weight: 700;
}

.studio-meta-row {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: nowrap;
  min-width: 0;
}

.studio-meta-pill {
  display: inline-flex;
  align-items: center;
  height: 18px;
  padding: 0 6px;
  border-radius: 999px;
  background: rgba(18, 25, 42, 0.05);
  color: var(--text-2);
  font-size: 8px;
  font-weight: 600;
  white-space: nowrap;
}

.studio-meta-pill.is-stage {
  background: rgba(19, 51, 121, 0.08);
  color: var(--accent-text);
}
.studio-meta-pill.is-progress {
  background: rgba(45, 122, 69, 0.08);
  color: var(--success);
}
.studio-meta-inline {
  font-size: 9px;
  color: var(--text-3);
  font-weight: 600;
  white-space: nowrap;
}

.studio-topbar-side {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.studio-actions {
  display: flex;
  gap: 6px;
}
.studio-topbar .btn {
  height: 28px;
  padding: 0 10px;
  font-size: 11px;
  white-space: nowrap;
}

.studio-body {
  display: grid;
  grid-template-columns: 244px minmax(0, 1fr);
  gap: 10px;
  min-height: 0;
  flex: 0 1 auto;
  align-items: stretch;
  max-height: calc(100vh - 86px);  /* 86 = topbar 58 + padding 14*2 + gap 12 */
  overflow: hidden;
}

/* ===== Sidebar ===== */
.sidebar {
  width: auto;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden auto;  /* 长内容 sidebar 自己滚, 之前是 hidden 会撑出 viewport */
  min-height: 0;
  max-height: calc(100vh - 86px);  /* 不超过 body 高度 (topbar + padding + gap) */
  border-radius: 28px;
}
.back-btn {
  width: 40px; height: 40px; flex-shrink: 0;
  display: flex; align-items: center; justify-content: center;
  border: 1px solid rgba(27, 41, 64, 0.1); border-radius: 14px;
  background: rgba(255,255,255,0.8); color: var(--text-2);
  cursor: pointer; transition: all 0.15s;
  box-shadow: var(--shadow-xs);
}
.back-btn:hover { background: #fff; color: var(--text-0); }

/* Pipeline Nav */
.pipeline { flex: 1; overflow-y: auto; padding: 16px 14px 12px; display: flex; flex-direction: column; gap: 12px; }
.pipe-section { display: flex; flex-direction: column; gap: 4px; }
.pipe-section-label {
  font-size: 10px; font-weight: 700; color: #95a1b6;
  text-transform: uppercase; letter-spacing: 0.1em;
  padding: 2px 8px 3px;
}
.pipe-item {
  display: grid; grid-template-columns: auto 1fr auto; align-items: center; gap: 10px;
  padding: 7px 10px;
  border-radius: 17px;
  font-size: 12px; font-weight: 600;
  background: none; border: 1px solid transparent; color: var(--text-2); cursor: pointer;
  transition: all 0.14s; width: 100%; text-align: left;
}
.pipe-item:hover { background: rgba(255,255,255,0.3); color: var(--text-0); }
.pipe-item.active {
  background: rgba(255,255,255,0.94);
  color: var(--text-0);
  border-color: rgba(27, 41, 64, 0.05);
  box-shadow: 0 8px 18px rgba(19, 33, 56, 0.045);
}
.pipe-item.done { color: var(--success); }
.pipe-item-sub {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  padding: 7px 10px;
  position: relative;
  min-height: 42px;
}

.pipe-item-sub:not(:last-child)::after {
  content: '';
  position: absolute;
  left: 18px;
  top: 25px;
  bottom: -7px;
  width: 1px;
  background: rgba(27, 41, 64, 0.07);
}

.pipe-icon {
  width: 17px; height: 17px; border-radius: 999px;
  display: flex; align-items: center; justify-content: center;
  background: rgba(246,248,252,0.98); border: 1px solid rgba(18,25,42,0.08);
  color: #aab4c6; flex-shrink: 0; transition: all 0.15s;
  position: relative;
  z-index: 1;
}
.pipe-item.active .pipe-icon { background: rgba(19, 51, 121, 0.07); border-color: rgba(19, 51, 121, 0.1); color: var(--accent-text); }
.pipe-item.done .pipe-icon { background: rgba(45, 122, 69, 0.96); border-color: rgba(45,122,69,0.18); color: #fff; }
.icon-active { background: var(--accent-dark) !important; border-color: var(--accent-dark) !important; color: #fff !important; }
.icon-done { background: var(--success) !important; border-color: var(--success) !important; color: #fff !important; }

.pipe-label { flex: 1; font-size: 11.5px; }
.pipe-copy { min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.pipe-sub {
  font-size: 8.5px;
  line-height: 1.35;
  color: var(--text-3);
  font-weight: 500;
}
.pipe-badge {
  font-size: 9px; font-weight: 700; padding: 1px 5px;
  border-radius: 99px; background: var(--bg-3); color: var(--text-3);
  font-family: var(--font-mono);
}
.pipe-badge.badge-done { background: var(--success-bg); color: var(--success); }
.pipe-spinner { width: 10px; height: 10px; border: 1.5px solid var(--accent-bg); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }

/* Sidebar Bottom */
.sidebar-bottom {
  padding: 12px 14px 14px;
  border-top: 1px solid rgba(27, 41, 64, 0.08);
  display: flex; flex-direction: column; gap: 8px;
  flex-shrink: 0;
  background: linear-gradient(180deg, rgba(255,255,255,0.12), rgba(255,255,255,0.72));
}
.sidebar-jumper {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 3px 0 2px;
}
.sidebar-jump-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  border: none;
  background: rgba(45, 122, 69, 0.22);
  cursor: pointer;
  transition: transform 0.14s, background 0.14s, box-shadow 0.14s;
}
.sidebar-jump-dot:hover {
  transform: scale(1.08);
}
.sidebar-jump-dot.active {
  background: var(--accent-dark);
  box-shadow: 0 0 0 2px rgba(76, 125, 255, 0.14);
}
.sidebar-jump-dot.done {
  background: var(--success);
}
.sidebar-jump-dot.active.done {
  background: #1e3f8a;
}
.progress-wrap { display: flex; flex-direction: column; gap: 5px; }
.progress-head { display: flex; justify-content: space-between; }
.progress-label { font-size: 10.5px; color: var(--text-3); font-weight: 500; }
.progress-val { font-size: 10.5px; color: var(--text-2); font-family: var(--font-mono); font-weight: 600; }
.progress-track { height: 6px; background: rgba(194, 207, 227, 0.92); border-radius: 99px; overflow: hidden; }
.progress-fill { height: 100%; background: var(--accent-gradient); border-radius: 99px; transition: width 0.5s var(--ease-out); }
.refresh-btn {
  width: 100%; display: flex; align-items: center; justify-content: center; gap: 6px;
  padding: 8px; font-size: 11.5px; color: var(--text-2);
  background: rgba(255,255,255,0.86); border: 1px solid rgba(27, 41, 64, 0.08); border-radius: 999px;
  cursor: pointer; transition: all 0.15s;
}
.refresh-btn:hover { background: #fff; color: var(--text-0); }

/* ===== Main Content ===== */
.main { flex: 1 1 auto; display: flex; flex-direction: column; overflow: hidden; min-width: 0; min-height: 0; border-radius: 30px; }
.content-panel { flex: 1 1 auto; display: flex; flex-direction: column; overflow: auto; position: relative; min-height: 0; max-height: calc(100vh - 100px); }
.stage-subnav {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid rgba(27, 41, 64, 0.08);
  background: linear-gradient(180deg, rgba(255,255,255,0.86), rgba(255,255,255,0.52));
  overflow-x: auto;
  flex-shrink: 0;
}
.stage-subnav-item {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 30px;
  padding: 0 11px;
  border-radius: 999px;
  border: 1px solid rgba(27, 41, 64, 0.08);
  background: rgba(255,255,255,0.7);
  color: var(--text-2);
  font-size: 11px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
  transition: all 0.15s ease;
}
.stage-subnav-item:hover {
  background: #fff;
  color: var(--text-0);
}
.stage-subnav-item.active {
  background: rgba(19, 51, 121, 0.08);
  border-color: rgba(19, 51, 121, 0.12);
  color: #1e3f8a;
}
.stage-subnav-item.done {
  color: var(--text-1);
}
.stage-subnav-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--success);
  box-shadow: 0 0 0 4px rgba(45, 122, 69, 0.1);
}

/* Toolbar */
.step-toolbar {
  /* ★ qa-20260730-002 AC5: 工具条整组换行（左右两组各自成组 ⇒ 不会出现「部分按钮换行、部分留在原行」） */
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap; row-gap: 8px;
  padding: 11px 14px; border-bottom: 1px solid rgba(27, 41, 64, 0.08);
  background: linear-gradient(180deg, rgba(255,255,255,0.8), rgba(255,255,255,0.42)); flex-shrink: 0;
}
.prod-toolbar { padding-top: 8px; padding-bottom: 8px; background: linear-gradient(180deg, rgba(255,255,255,0.8), rgba(255,255,255,0.42)); }
.toolbar-left { display: flex; align-items: center; gap: 8px; flex: 1 1 auto; min-width: 0; flex-wrap: nowrap; }
/* ★ Claude: 分配音色面板的音频配置切换器 */
.audio-cfg-switcher { display: inline-flex; align-items: center; gap: 6px; margin-left: 6px; }
.audio-cfg-label { font-size: 11px; color: var(--text-3, #888); white-space: nowrap; }
.toolbar-right { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; }
/* ★ qa-20260730-002 AC5: 计数徽标成组 / 按钮成组；按钮等高、间距一致、徽标与按钮垂直对齐 */
.toolbar-counts { display: inline-flex; align-items: center; gap: 8px; flex-wrap: nowrap; }
.voice-toolbar-actions { display: inline-flex; align-items: center; gap: 8px; flex-wrap: nowrap; }
.voice-toolbar-actions .btn { height: 28px; display: inline-flex; align-items: center; justify-content: center; }
.toolbar-counts .char-count { height: 28px; }
.step-indicator { display: flex; align-items: center; gap: 8px; }
.step-num {
  width: 26px; height: 26px; border-radius: 10px;
  display: inline-flex; align-items: center; justify-content: center;
  background: rgba(19, 51, 121, 0.08);
  font-family: var(--font-mono); font-size: 10px; font-weight: 800; color: var(--accent-text); letter-spacing: 0.05em;
}
.step-name { font-size: 13px; font-weight: 700; color: var(--text-1); font-family: var(--font-display); }
.char-count { font-size: 11px; color: var(--text-3); font-family: var(--font-mono); display: inline-flex; align-items: center; white-space: nowrap; }

/* Editor Area */
.step-editor { flex: 1; display: flex; flex-direction: column; min-height: 0; }
.fill-textarea {
  flex: 1; border: none; border-radius: 0; padding: 26px 28px;
  font-size: 13.5px; line-height: 1.9; resize: none; outline: none;
  font-family: var(--font-body); background: linear-gradient(180deg, rgba(255,255,255,0.28), rgba(255,255,255,0.12)); color: var(--text-0);
}
.fill-textarea:focus { box-shadow: none; }

/* Step Empty State */
.step-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  flex: 1; min-height: 300px; gap: 10px; padding: 46px;
  animation: fadeIn 0.3s var(--ease-out);
}
.empty-visual {
  width: 72px; height: 72px; border-radius: 22px;
  background: rgba(255,255,255,0.8); color: var(--accent);
  border: 1px solid rgba(27, 41, 64, 0.08);
  box-shadow: var(--shadow-sm);
  display: flex; align-items: center; justify-content: center;
  margin-bottom: 8px;
}
.empty-title { font-size: 22px; font-weight: 700; font-family: var(--font-display); color: var(--text-0); }
.empty-desc { font-size: 13px; color: var(--text-2); max-width: 420px; text-align: center; line-height: 1.8; }
.step-empty-actions { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; justify-content: center; }

/* Step Loading */
.step-loading {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  flex: 1; gap: 12px;
}
.loading-text { font-size: 13px; color: var(--text-2); }

/* Step Navigator Bubble */
.step-bubble {
  position: static;
  display: flex; align-items: center; gap: 12px;
  padding: 10px 14px 12px;
  background: linear-gradient(180deg, rgba(255,255,255,0.22), rgba(255,255,255,0.58));
  border-top: 1px solid rgba(27, 41, 64, 0.08);
  margin-top: auto;
}
.bubble-btn {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 12px; border-radius: 999px; font-size: 11.5px; font-weight: 500;
  border: 1px solid rgba(27, 41, 64, 0.08); background: rgba(255,255,255,0.84); color: var(--text-2); cursor: pointer;
  transition: all 0.15s; white-space: nowrap;
}
.bubble-btn:hover:not(:disabled) { background: #fff; color: var(--text-0); }
.bubble-btn:disabled { opacity: 0.3; cursor: not-allowed; }
.bubble-btn.primary { margin-left: auto; background: linear-gradient(135deg, #557ff4, #345fcc); color: #fff; box-shadow: 0 6px 16px rgba(53, 95, 206, 0.2); border-color: transparent; }
.bubble-btn.primary:hover:not(:disabled) { filter: brightness(1.08); }
.bubble-btn.primary:disabled { filter: none; box-shadow: none; opacity: 0.5; }
.bubble-dots { display: flex; gap: 7px; padding: 0 4px; }
.bubble-dot {
  width: 8px; height: 8px; border-radius: 50%;
  background: rgba(143, 160, 184, 0.4); cursor: pointer; transition: all 0.15s;
  border: none;
}
.bubble-dot.done { background: var(--success); }
.bubble-dot.current { background: var(--accent-dark); transform: scale(1.2); box-shadow: 0 0 0 2px rgba(76, 125, 255, 0.14); }

/* Extract grid */
/* 2026-09-10 review: 4 列在 <1400px 自动降为 2 列, <900px 降为 1 列 */
.extract-stage { flex: 1; min-height: 0; overflow: hidden; padding: 12px 16px; display: grid; grid-template-columns: 280px minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr); gap: 12px; align-items: stretch; }
@media (max-width: 1400px) { .extract-stage { grid-template-columns: 280px 1fr 1fr; } }
@media (max-width: 1100px) { .extract-stage { grid-template-columns: 1fr 1fr; } }
@media (max-width: 800px)  { .extract-stage { grid-template-columns: 1fr; } }
.extract-summary { padding: 16px; display: flex; flex-direction: column; gap: 14px; align-self: stretch; position: sticky; top: 0; max-height: 100%; }
.extract-summary-kicker { font-size: 10px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: var(--text-3); }
.extract-summary-title { font-size: 20px; line-height: 1.05; font-family: var(--font-display); color: var(--text-0); }
.extract-summary-desc { font-size: 12px; color: var(--text-2); line-height: 1.7; }
.extract-summary-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.extract-summary-stat { padding: 10px 12px; border-radius: 14px; background: rgba(19, 51, 121, 0.05); border: 1px solid rgba(19, 51, 121, 0.08); display: flex; flex-direction: column; gap: 4px; }
.extract-summary-stat span { font-size: 10px; color: var(--text-3); text-transform: uppercase; letter-spacing: 0.08em; }
.extract-summary-stat strong { font-size: 18px; color: var(--text-0); font-family: var(--font-display); }
.extract-summary-note { padding: 10px 12px; border-radius: 14px; background: rgba(255,255,255,0.56); border: 1px solid rgba(27, 41, 64, 0.08); font-size: 11px; line-height: 1.7; color: var(--text-2); }
.extract-card { overflow: hidden; min-height: 0; display: flex; flex-direction: column; }
.extract-card-head {
  display: flex; align-items: center; gap: 8px;
  padding: 11px 14px; font-size: 12px; font-weight: 600;
  border-bottom: 1px solid var(--border); background: var(--bg-1);
  color: var(--text-1);
}
.extract-list { padding: 8px 14px; flex: 1; min-height: 0; overflow-y: auto; }
.extract-row { display: flex; align-items: center; gap: 10px; padding: 7px 0; }
.extract-row + .extract-row { border-top: 1px solid var(--border); }
.char-avatar {
  width: 30px; height: 30px; border-radius: 50%;
  background: var(--accent-bg); color: var(--accent-text);
  display: flex; align-items: center; justify-content: center;
  font-size: 12px; font-weight: 700; flex-shrink: 0;
}
.scene-icon {
  width: 30px; height: 30px; border-radius: 6px;
  background: var(--bg-2); border: 1px solid var(--border);
  display: flex; align-items: center; justify-content: center;
  color: var(--text-3); flex-shrink: 0;
}
/* 2026-09-10 review: 用 --purple 变量替换 hardcode */
.prop-icon {
  width: 30px; height: 30px; border-radius: 6px;
  background: var(--purple-bg); border: 1px solid var(--purple-glow);
  display: flex; align-items: center; justify-content: center;
  color: var(--purple-dark); flex-shrink: 0;
}

/* 2026-09-10 review: 关键道具按剧情重要性分 3 档视觉差异 */
.prop-weight-critical .prop-icon {
  background: var(--purple); border-color: var(--purple-dark);
  color: #fff; box-shadow: 0 0 0 2px var(--purple-glow);
}
.prop-weight-critical .extract-name { color: var(--purple-dark); }
.prop-weight-major .prop-icon { color: var(--purple-dark); }
.prop-weight-minor { opacity: 0.78; }

/* 2026-09-10 review: 空态样式 */
.extract-empty {
  display: flex; flex-direction: column; align-items: center; justify-content: center;
  gap: 8px; padding: 32px 16px; color: var(--text-3);
}
.extract-empty-text { font-size: 13px; color: var(--text-2); }
.extract-empty-hint { font-size: 11px; color: var(--text-3); text-align: center; line-height: 1.5; }

/* 2026-09-10 review: 紫色 tag */
.tag-purple { background: var(--purple-bg); color: var(--purple-text); }
.tag-purple-soft { background: rgba(168,85,247,0.05); color: var(--purple-text); }
.extract-info { min-width: 0; }
.extract-name-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.extract-name { font-size: 13px; font-weight: 600; }
/* ★ msg-20261208-031: 角色档案 (别名) 入口 */
.char-profile-link { font-size: 11px; color: var(--text-secondary, #666); text-decoration: underline; white-space: nowrap; }
.extract-meta { font-size: 11px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.extract-meta.wrap { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }

/* Voice grid */
.voice-stage { flex: 1; min-height: 0; overflow-y: auto; padding: 14px 16px; display: grid; grid-template-columns: 280px minmax(0, 1fr); gap: 12px; }
.voice-stage-panel {
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  align-self: start;
  position: sticky;
  top: 0;
  min-height: 0;
  max-height: calc(100vh - 210px);
  overflow: hidden;
}
.voice-stage-kicker { font-size: 10px; font-weight: 700; letter-spacing: 0.14em; text-transform: uppercase; color: var(--text-3); }
.voice-stage-title { font-size: 20px; line-height: 1.05; font-family: var(--font-display); color: var(--text-0); }
.voice-stage-desc { font-size: 12px; color: var(--text-2); line-height: 1.7; }
.voice-stage-stats { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.voice-stage-stat { padding: 10px 12px; border-radius: 14px; background: rgba(19, 51, 121, 0.05); border: 1px solid rgba(19, 51, 121, 0.08); display: flex; flex-direction: column; gap: 3px; }
.voice-stage-stat-label { font-size: 10px; color: var(--text-3); text-transform: uppercase; letter-spacing: 0.08em; }
.voice-stage-stat strong { font-size: 18px; color: var(--text-0); font-family: var(--font-display); }
.voice-library-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 10px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-3);
}
.voice-library {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 0;
  overflow-y: auto;
  padding-right: 4px;
}
.voice-library-item { padding: 10px 12px; border-radius: 14px; background: rgba(255,255,255,0.56); border: 1px solid rgba(27, 41, 64, 0.08); display: flex; flex-direction: column; gap: 4px; }
.voice-library-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.voice-library-name { font-size: 13px; font-weight: 700; color: var(--text-0); }
.voice-library-traits { font-size: 11px; color: var(--text-1); }
.voice-library-fit { font-size: 10px; color: var(--text-3); line-height: 1.5; }
/* ★ msg-20260729-024: 两级筛选器 + 条目标签 + 全局默认音频模型 + 跨语种软提示 */
.voice-lang-filters { display: inline-flex; align-items: center; gap: 6px; margin-left: 4px; flex-wrap: wrap; }
.voice-lang-filters :deep(.base-select-trigger),
.audio-cfg-switcher :deep(.base-select-trigger),
.audio-model-switcher :deep(.base-select-trigger) { height: 28px; }
.voice-lang-filter-label { font-size: 11px; color: var(--text-3, #888); white-space: nowrap; }
.voice-library-tags { display: flex; flex-wrap: wrap; gap: 4px; }
.voice-library-tags .tag { font-size: 10px; letter-spacing: 0; }
.tag-voice-language { background: rgba(19, 51, 121, 0.08); color: var(--accent-text); }
.tag-voice-dialect { background: rgba(180, 83, 9, 0.10); color: #a45b09; }
.tag-voice-style { background: rgba(45, 122, 69, 0.10); color: #2d7a45; }
.tag-voice-voiceKind { background: rgba(27, 41, 64, 0.06); color: var(--text-2); }
.voice-library-empty {
  font-size: 11px; color: var(--text-3); line-height: 1.6;
  padding: 10px 12px; border-radius: 14px; border: 1px dashed rgba(27, 41, 64, 0.14);
}
.voice-default-model {
  display: flex; flex-direction: column; gap: 6px;
  padding-top: 10px; border-top: 1px solid rgba(27, 41, 64, 0.08);
}
.voice-default-model-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.voice-default-model-label { font-size: 11px; font-weight: 700; color: var(--text-1); }
.voice-default-model-state { font-size: 10px; color: var(--text-3); text-align: right; }
.voice-lang-hint {
  font-size: 11px; line-height: 1.6; color: #a45b09;
  background: rgba(180, 83, 9, 0.08); border: 1px solid rgba(180, 83, 9, 0.18);
  border-radius: 10px; padding: 6px 8px;
}

.voice-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(320px, 1fr)); gap: 12px; align-content: start; }
.voice-card { padding: 16px; display: flex; flex-direction: column; gap: 12px; border-radius: 22px; min-height: 0; }
.voice-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.voice-char { display: flex; align-items: center; gap: 10px; flex: 1; min-width: 0; }
.voice-name { min-width: 0; flex: 1; }
.voice-name-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.voice-card-copy { min-height: 58px; }
.voice-card-text { font-size: 12px; line-height: 1.7; color: var(--text-2); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.voice-select-block { display: flex; flex-direction: column; gap: 6px; }
.voice-block-label { font-size: 10px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: var(--text-3); }
.voice-profile-card { padding: 12px; border-radius: 16px; background: linear-gradient(135deg, rgba(19, 51, 121, 0.08), rgba(255,255,255,0.78)); border: 1px solid rgba(19, 51, 121, 0.1); display: flex; flex-direction: column; gap: 4px; }
.voice-profile-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.voice-profile-name { font-size: 13px; font-weight: 700; color: var(--accent-text); }
.voice-profile-traits { font-size: 11px; color: var(--text-1); }
.voice-profile-fit { font-size: 10px; color: var(--text-2); line-height: 1.5; }
.voice-actions-row { display: flex; align-items: center; gap: 8px; }
.voice-player audio { width: 100%; height: 30px; border-radius: var(--radius); }
.char-avatar.lg { width: 38px; height: 38px; font-size: 16px; }

/* Split layout (storyboard) */
.split-layout { flex: 1; display: flex; min-height: 0; overflow: hidden; }
.shot-list { width: 296px; flex-shrink: 0; overflow-y: auto; border-right: 1px solid var(--border); background: var(--bg-0); }
.shot-list-head {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
  padding: 11px 12px 10px;
  border-bottom: 1px solid rgba(27, 41, 64, 0.06);
  background: rgba(255,255,255,0.92);
  backdrop-filter: blur(10px);
}
.shot-list-title { font-size: 13px; font-weight: 700; color: var(--text-0); }
.shot-list-sub { display: none; }  /* PM msg-20261012-042 P0: 296px 窄列 7 行断行, 藏副标题, 节点保留方便恢复 */
.shot-list-body { padding: 6px; }
.shot-item {
  position: relative; padding: 10px 11px; cursor: pointer;
  border: 1px solid transparent; border-left: 3px solid transparent;
  transition: all 0.15s;
  display: flex; flex-direction: column; gap: 5px;
  border-radius: 14px;
}
.shot-item + .shot-item { margin-top: 6px; }
.shot-item:hover { background: var(--bg-hover); border-color: rgba(27, 41, 64, 0.06); }
.shot-item.active {
  background: var(--bg-0);
  border-left-color: var(--accent);
  box-shadow: inset 0 0 0 1px var(--accent-glow);
  z-index: 1;
}
.shot-item-header { display: flex; align-items: center; gap: 8px; }
.shot-num {
  font-size: 11px; font-family: var(--font-mono); font-weight: 700;
  color: var(--accent); background: var(--accent-bg);
  padding: 2px 6px; border-radius: 4px; flex-shrink: 0;
  letter-spacing: 0.03em;
}
.shot-item.active .shot-num { background: var(--accent); color: #fff; }
.shot-status { display: flex; gap: 4px; margin-left: auto; flex-shrink: 0; }
.shot-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--bg-3); flex-shrink: 0; }
.shot-dot.has-img { background: var(--success); }
.shot-dot.has-video { background: var(--info); }
.shot-dot.has-dialogue { background: var(--warning); }
.shot-body { }
.shot-desc { font-size: 12px; line-height: 1.4; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; color: var(--text-1); }
.shot-item.active .shot-desc { color: var(--text-0); }
.shot-meta { display: flex; align-items: center; gap: 6px; }
.shot-location {
  font-size: 10px;
  color: var(--text-3);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.shot-dialogue {
  font-size: 10px; color: var(--text-3); margin-top: 2px;
  white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  padding-left: 2px; border-left: 2px solid var(--border);
  padding-left: 6px;
}

.detail-panel { flex: 1; display: flex; flex-direction: column; overflow-y: auto; min-width: 0; }
.detail-head { display: flex; align-items: center; gap: 8px; padding: 9px 14px; border-bottom: 1px solid var(--border); flex-shrink: 0; }
.detail-head-copy { display: flex; flex-direction: column; gap: 2px; }
.detail-head-title { font-size: 14px; font-weight: 700; color: var(--text-0); }
.detail-head-sub { font-size: 11px; color: var(--text-3); }
.detail-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }
.detail-hero {
  display: grid;
  grid-template-columns: minmax(0, 1.2fr) minmax(220px, 0.9fr);
  gap: 12px;
  padding: 12px;
  border-radius: 16px;
  background: linear-gradient(135deg, rgba(20,39,82,0.08), rgba(255,255,255,0.68));
  border: 1px solid rgba(27, 41, 64, 0.08);
}
.detail-hero-copy { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.detail-hero-label {
  font-size: 10px; font-weight: 700; letter-spacing: 0.12em;
  text-transform: uppercase; color: var(--text-3);
}
.detail-hero-text { font-size: 13px; color: var(--text-1); line-height: 1.7; }
.detail-status-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.detail-preview-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.detail-preview-card { display: flex; flex-direction: column; gap: 6px; }
.detail-preview-title { font-size: 11px; font-weight: 700; color: var(--text-2); }
.detail-preview-media {
  position: relative; aspect-ratio: 16/9; overflow: hidden;
  border-radius: 14px; background: rgba(18,25,42,0.08);
  border: 1px solid rgba(27, 41, 64, 0.08);
}
.detail-preview-media img { width: 100%; height: 100%; object-fit: cover; display: block; }
.detail-preview-empty {
  width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;
  color: var(--text-3); font-size: 12px;
}
.detail-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px 14px;
  border-radius: 16px;
  background: rgba(255,255,255,0.72);
  border: 1px solid rgba(27, 41, 64, 0.08);
}
.detail-section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.detail-section-title { font-size: 12px; font-weight: 700; color: var(--text-0); }
.detail-section-copy { font-size: 11px; color: var(--text-3); }

/* Field */
.field { display: flex; flex-direction: column; gap: 5px; }
.field-label { font-size: 12px; font-weight: 500; color: var(--text-1); }
.field-row { display: flex; gap: 12px; }
.field-grid { display: grid; gap: 12px; }
.field-grid-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.field-grid-4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.locked-config {
  display: inline-flex;
  align-items: center;
  height: 30px;
  padding: 0 12px;
  border-radius: 999px;
  background: rgba(19, 51, 121, 0.08);
  border: 1px solid rgba(19, 51, 121, 0.12);
  color: var(--text-1);
  font-size: 11px;
  font-weight: 600;
}
.locked-config-banner {
  margin-bottom: 8px;
  font-size: 12px;
  color: var(--text-2);
}
.role-pills { display: flex; flex-wrap: wrap; gap: 8px; }
.role-pill {
  height: 32px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid rgba(27, 41, 64, 0.12);
  background: rgba(255,255,255,0.86);
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}
.role-pill:hover { border-color: var(--accent); color: var(--text-0); }
.role-pill.active {
  border-color: var(--accent);
  background: var(--accent);
  color: #fff;
  box-shadow: 0 8px 18px rgba(29, 77, 176, 0.18);
}

/* Scene Intention (导演意图) pills */
.intention-pills { display: flex; flex-wrap: wrap; gap: 8px; }
.intention-pill {
  height: 32px;
  padding: 0 14px;
  border-radius: 999px;
  border: 1px solid rgba(27, 41, 64, 0.12);
  background: rgba(255, 255, 255, 0.86);
  color: var(--text-2);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
  letter-spacing: 0.02em;
}
.intention-pill:hover {
  border-color: var(--accent);
  color: var(--text-0);
  transform: translateY(-1px);
}
.intention-pill.active {
  border-color: rgba(29, 77, 176, 0.5);
  background: linear-gradient(135deg, rgba(29, 77, 176, 0.12), rgba(33, 88, 255, 0.18));
  color: var(--accent);
  box-shadow: 0 6px 14px rgba(29, 77, 176, 0.14);
}
.intention-empty-hint {
  margin-top: 4px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(29, 77, 176, 0.04);
  border: 1px dashed rgba(29, 77, 176, 0.18);
  color: var(--text-2);
  font-size: 12px;
  line-height: 1.6;
}

/* Frame-row eval chip — compact star + score badge, or empty "评估" CTA */
.eval-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.02em;
  border: 1px solid transparent;
  white-space: nowrap;
  cursor: pointer;
  font-family: var(--font-mono);
  transition: all 0.15s ease;
  background: transparent;
}
.eval-chip.tone-good {
  background: rgba(36, 125, 72, 0.12);
  color: #1f6f3f;
  border-color: rgba(36, 125, 72, 0.22);
}
.eval-chip.tone-warn {
  background: rgba(184, 122, 18, 0.14);
  color: #8d5a05;
  border-color: rgba(184, 122, 18, 0.28);
}
.eval-chip.tone-bad {
  background: rgba(176, 32, 32, 0.12);
  color: #9c1c1c;
  border-color: rgba(176, 32, 32, 0.24);
}
.eval-chip.tone-neutral {
  background: rgba(27, 41, 64, 0.06);
  color: var(--text-2);
  border-color: rgba(27, 41, 64, 0.12);
}
.eval-chip-empty {
  background: transparent;
  color: var(--text-3);
  border-color: rgba(27, 41, 64, 0.12);
}
.eval-chip-empty:hover:not(:disabled) {
  background: rgba(29, 77, 176, 0.08);
  color: var(--accent);
  border-color: rgba(29, 77, 176, 0.28);
}
.eval-chip:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* Detail panel: eval grid (one row per dimension) */
.eval-grid {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.eval-row {
  display: grid;
  grid-template-columns: 96px minmax(0, 1fr) 44px;
  gap: 12px;
  align-items: center;
}
.eval-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-1);
}
.eval-bar-track {
  height: 8px;
  border-radius: 999px;
  background: rgba(27, 41, 64, 0.08);
  overflow: hidden;
}
.eval-bar-fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.35s var(--ease-out);
}
.eval-bar-fill.tone-good { background: linear-gradient(90deg, rgba(36, 125, 72, 0.55), rgba(36, 125, 72, 0.85)); }
.eval-bar-fill.tone-warn { background: linear-gradient(90deg, rgba(184, 122, 18, 0.55), rgba(184, 122, 18, 0.85)); }
.eval-bar-fill.tone-bad  { background: linear-gradient(90deg, rgba(176, 32, 32, 0.55), rgba(176, 32, 32, 0.85)); }
.eval-num {
  font-size: 12px;
  font-weight: 700;
  font-family: var(--font-mono);
  text-align: right;
}
.eval-num.tone-good { color: #1f6f3f; }
.eval-num.tone-warn { color: #8d5a05; }
.eval-num.tone-bad  { color: #9c1c1c; }
.eval-num.tone-neutral { color: var(--text-3); }

.eval-notes {
  margin-top: 6px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(29, 77, 176, 0.04);
  border: 1px solid rgba(29, 77, 176, 0.14);
}
.eval-notes-label {
  display: block;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-3);
  margin-bottom: 4px;
}
.eval-notes-text {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-1);
}
.eval-empty {
  padding: 12px;
  border-radius: 12px;
  background: rgba(27, 41, 64, 0.04);
  border: 1px dashed rgba(27, 41, 64, 0.16);
  color: var(--text-2);
  font-size: 12px;
  line-height: 1.6;
}

/* Event density — frame-row dot + detail-panel list */
.density-dot {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 20px;
  height: 22px;
  padding: 0 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  font-family: var(--font-mono);
  cursor: help;
  border: 1px solid transparent;
}
.density-dot.tone-good { background: rgba(36, 125, 72, 0.12); color: #1f6f3f; border-color: rgba(36, 125, 72, 0.22); }
.density-dot.tone-warn { background: rgba(184, 122, 18, 0.18); color: #8d5a05; border-color: rgba(184, 122, 18, 0.32); }
.density-dot.tone-bad  { background: rgba(176, 32, 32, 0.14); color: #9c1c1c; border-color: rgba(176, 32, 32, 0.28); }

.density-tag {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.02em;
  border: 1px solid transparent;
}
.density-tag-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 16px;
  padding: 0 4px;
  height: 16px;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.12);
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
}
.density-tag.tone-good { background: rgba(36, 125, 72, 0.12); color: #1f6f3f; border-color: rgba(36, 125, 72, 0.22); }
.density-tag.tone-warn { background: rgba(184, 122, 18, 0.16); color: #8d5a05; border-color: rgba(184, 122, 18, 0.32); }
.density-tag.tone-bad  { background: rgba(176, 32, 32, 0.14); color: #9c1c1c; border-color: rgba(176, 32, 32, 0.28); }

.density-events {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.density-event-row {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr);
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(27, 41, 64, 0.04);
  align-items: baseline;
}
.density-event-idx {
  font-size: 10.5px;
  font-weight: 700;
  font-family: var(--font-mono);
  color: var(--text-3);
}
.density-event-text {
  font-size: 12px;
  color: var(--text-1);
  line-height: 1.5;
}
.density-empty {
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(27, 41, 64, 0.04);
  border: 1px dashed rgba(27, 41, 64, 0.14);
  color: var(--text-2);
  font-size: 12px;
  line-height: 1.6;
}
.density-warn {
  margin-top: 6px;
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(176, 32, 32, 0.06);
  border: 1px solid rgba(176, 32, 32, 0.22);
}
.density-warn.tone-warn {
  background: rgba(184, 122, 18, 0.06);
  border-color: rgba(184, 122, 18, 0.22);
}
.density-warn-label {
  display: block;
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: #9c1c1c;
  margin-bottom: 4px;
}
.density-warn.tone-warn .density-warn-label {
  color: #8d5a05;
}
.density-warn-text {
  font-size: 12px;
  line-height: 1.6;
  color: var(--text-1);
}

/* IP safety — frame-row warn icon + detail-panel diff/list */
.safety-warn-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 999px;
  background: rgba(184, 122, 18, 0.14);
  color: #8d5a05;
  border: 1px solid rgba(184, 122, 18, 0.28);
  cursor: pointer;
  transition: transform 0.15s ease;
}
.safety-warn-icon:hover { transform: translateY(-1px); }

.safety-flag-tag {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  background: rgba(184, 122, 18, 0.14);
  color: #8d5a05;
  border: 1px solid rgba(184, 122, 18, 0.28);
  margin-left: auto;
}
.safety-flag-clean {
  background: rgba(36, 125, 72, 0.10);
  color: #1f6f3f;
  border-color: rgba(36, 125, 72, 0.20);
}

.safety-diff {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px;
}
.safety-diff-col {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.safety-diff-label {
  font-size: 10.5px;
  font-weight: 700;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-3);
}
.safety-diff-text {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(27, 41, 64, 0.04);
  border: 1px solid rgba(27, 41, 64, 0.10);
  font-size: 12px;
  line-height: 1.55;
  color: var(--text-1);
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 160px;
  overflow-y: auto;
}

.safety-notes-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 4px;
}
.safety-note-row {
  display: grid;
  grid-template-columns: 36px 80px minmax(0, 1fr) 16px minmax(0, 1fr);
  gap: 8px;
  padding: 6px 8px;
  border-radius: 8px;
  background: rgba(184, 122, 18, 0.06);
  align-items: baseline;
  font-size: 12px;
}
.safety-note-idx {
  font-family: var(--font-mono);
  font-size: 10.5px;
  font-weight: 700;
  color: var(--text-3);
}
.safety-note-cat {
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: #8d5a05;
}
.safety-note-orig {
  color: var(--text-2);
  text-decoration: line-through;
  word-break: break-word;
}
.safety-note-arrow {
  color: var(--text-3);
  text-align: center;
}
.safety-note-repl {
  color: var(--text-1);
  word-break: break-word;
}

.safety-empty {
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(36, 125, 72, 0.04);
  border: 1px dashed rgba(36, 125, 72, 0.22);
  color: var(--text-2);
  font-size: 12px;
  line-height: 1.6;
}

/* ── Retake — frame-row chip + eval cost row + dialog ─────────── */
.retake-chip {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 700;
  font-family: var(--font-mono);
  cursor: pointer;
  background: rgba(29, 77, 176, 0.10);
  color: var(--accent);
  border: 1px solid rgba(29, 77, 176, 0.22);
  white-space: nowrap;
}
.retake-chip.tone-bad {
  background: rgba(176, 32, 32, 0.14);
  color: #9c1c1c;
  border-color: rgba(176, 32, 32, 0.32);
}

.retake-cost-row {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  padding-top: 4px;
  border-top: 1px dashed rgba(27, 41, 64, 0.10);
  margin-top: 2px;
}
.retake-cost-pill {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 700;
  background: rgba(29, 77, 176, 0.10);
  color: var(--accent);
  border: 1px solid rgba(29, 77, 176, 0.22);
}
.retake-cost-pill.tone-bad {
  background: rgba(176, 32, 32, 0.14);
  color: #9c1c1c;
  border-color: rgba(176, 32, 32, 0.32);
}
.retake-var-pill {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 10px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: rgba(27, 41, 64, 0.06);
  color: var(--text-2);
  border: 1px solid rgba(27, 41, 64, 0.10);
}
.retake-cost-amt {
  font-size: 11px;
  color: var(--text-3);
  margin-left: auto;
}

.btn:disabled,
.btn:disabled.btn-disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.retake-dialog {
  width: min(560px, calc(100vw - 32px));
  background: linear-gradient(180deg, rgba(255, 255, 255, 0.96), rgba(248, 251, 255, 0.92));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  max-height: calc(100vh - 64px);
  animation: scaleIn 0.2s var(--ease-out);
}
.retake-dialog-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px 18px;
  border-bottom: 1px solid rgba(27, 41, 64, 0.08);
}
.retake-dialog-title {
  font-size: 15px;
  font-weight: 700;
  font-family: var(--font-display);
  color: var(--text-0);
}
.retake-dialog-body {
  padding: 16px 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-y: auto;
}
.retake-dialog-target {
  padding: 10px 12px;
  border-radius: 12px;
  background: rgba(29, 77, 176, 0.04);
  border: 1px solid rgba(29, 77, 176, 0.14);
}
.retake-dialog-target-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-0);
  margin-bottom: 4px;
}
.retake-dialog-target-meta {
  font-size: 11px;
  color: var(--text-3);
  line-height: 1.6;
}
.retake-dim-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.retake-dim-label {
  font-size: 11px;
  font-weight: 600;
  color: var(--text-2);
}
.retake-dim-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}
.retake-dim-pill {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid rgba(27, 41, 64, 0.12);
  background: rgba(255, 255, 255, 0.86);
  cursor: pointer;
  transition: all 0.15s ease;
  gap: 2px;
}
.retake-dim-pill:hover {
  border-color: rgba(29, 77, 176, 0.28);
  background: rgba(29, 77, 176, 0.04);
}
.retake-dim-pill.active {
  border-color: rgba(29, 77, 176, 0.5);
  background: linear-gradient(135deg, rgba(29, 77, 176, 0.10), rgba(33, 88, 255, 0.18));
  box-shadow: 0 4px 12px rgba(29, 77, 176, 0.10);
}
.retake-dim-key {
  font-size: 12.5px;
  font-weight: 700;
  color: var(--text-0);
}
.retake-dim-hint {
  font-size: 10.5px;
  color: var(--text-3);
  line-height: 1.4;
}
.retake-dialog-warn {
  padding: 10px 12px;
  border-radius: 10px;
  background: rgba(184, 122, 18, 0.06);
  border: 1px solid rgba(184, 122, 18, 0.22);
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--text-1);
}
.retake-dialog-warn strong { color: #8d5a05; }
.retake-dialog-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 12px 18px;
  border-top: 1px solid rgba(27, 41, 64, 0.08);
  background: rgba(248, 251, 255, 0.6);
}
.retake-dialog-foot .btn-primary { margin-left: auto; }

/* Frame-row intention badge — small chip showing the dramatic function */
.intention-badge {
  display: inline-flex;
  align-items: center;
  height: 22px;
  padding: 0 8px;
  border-radius: 999px;
  background: linear-gradient(135deg, rgba(29, 77, 176, 0.12), rgba(33, 88, 255, 0.18));
  color: var(--accent);
  font-size: 10.5px;
  font-weight: 600;
  letter-spacing: 0.02em;
  border: 1px solid rgba(29, 77, 176, 0.18);
  white-space: nowrap;
  cursor: help;
  max-width: 80px;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Production tabs */
.prod-tabs { display: flex; gap: 0; background: var(--bg-2); border-radius: var(--radius); padding: 2px; }
.prod-tab {
  display: flex; align-items: center; gap: 4px; padding: 6px 12px; font-size: 12px;
  border: none; background: transparent; color: var(--text-2); cursor: pointer;
  border-radius: calc(var(--radius) - 2px); transition: all 0.15s; font-weight: 500;
}
.prod-tab:hover { color: var(--text-0); }
.prod-tab.active { background: var(--bg-0); color: var(--text-0); font-weight: 600; box-shadow: var(--shadow-xs); }
.prod-tab-badge { font-size: 10px; font-family: var(--font-mono); padding: 0 4px; background: var(--bg-3); border-radius: 99px; }
.prod-tab.active .prod-tab-badge { background: var(--accent-bg); color: var(--accent-text); }

/* Production content */
.prod-content { flex: 1 1 auto; min-height: 0; overflow-y: auto; padding: 10px 14px; display: flex; flex-direction: column; gap: 10px; max-height: calc(100vh - 260px); }
.prod-section-bar { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.model-select {
  font-size: 11px; padding: 3px 6px; border-radius: 6px;
  border: 1px solid var(--border); background: var(--bg-1); color: var(--text-1);
  cursor: pointer; outline: none; max-width: 180px;
}
.model-select:focus { border-color: var(--accent); }

/* ★ Sprint 38: 批量生成首尾帧 —— 进度条 + 失败明细 */
/* ★ Sprint 54 T3 (PM msg-20261118-215 追加): flex-shrink: 0 ——
   .prod-content 是 display:flex; flex-direction:column → 它的直接子元素默认 flex-shrink:1,
   空间不够时【先被压扁】; 而带 overflow:auto 的元素 min-height 自动为 0 → 能被压到 0 高,
   内容被自己的 overflow 裁掉 → 批量失败明细块被压成一条扁条, 里面的『只重试失败的 N 条』按钮点不到。
   ★ 加了 flex-shrink:0 → 该块保持自然高度, 内容超出时由 .prod-content 自己滚动。 */
.batch-shot-bar {
  display: flex; align-items: center; gap: 8px; flex-wrap: wrap;
  padding: 6px 10px; margin-bottom: 8px;
  border: 1px solid var(--border); border-radius: 6px; background: var(--bg-1);
  flex-shrink: 0;
}
.batch-shot-failures {
  display: flex; flex-direction: column; gap: 3px;
  max-height: 160px; overflow: auto;
  padding: 6px 10px; margin-bottom: 8px;
  border: 1px solid var(--border); border-radius: 6px;
  flex-shrink: 0;
}
.batch-shot-failure { font-size: 11px; color: var(--text-2); }

/* ★ Sprint 39 T2: 逐镜缝转场配置面板 */
.merge-transition-config { margin-top: 12px; }
.merge-transition-panel {
  margin-top: 8px; max-height: 180px; overflow-y: auto;
  border: 1px solid var(--border); border-radius: 6px; padding: 8px;
  display: flex; flex-direction: column; gap: 4px;
}
/* ★ qa-20261127-002: 面板内部的行也不许被压扁 —— 超出 max-height 时由面板自身滚动 (行保持原高) */
.merge-transition-panel > * { flex-shrink: 0; }
.merge-transition-toolbar {
  display: flex; align-items: center; gap: 6px;
  padding-bottom: 6px; border-bottom: 1px solid var(--border);
}
.merge-transition-row { display: flex; align-items: center; gap: 6px; flex-wrap: nowrap; }
.merge-transition-select {
  font-size: 11px; padding: 2px 4px; border-radius: 4px;
  border: 1px solid var(--border); background: var(--bg-1); color: var(--text-1);
}
.merge-transition-input {
  width: 70px; font-size: 11px; padding: 2px 4px; border-radius: 4px;
  border: 1px solid var(--border); background: var(--bg-1); color: var(--text-1);
}
/* ★ Sprint 46 T2 (PM msg-20261115-186): 上传按钮点的是隐藏的 file input */
.hidden-file-input { display: none; }

/* ★ Sprint 46 T3 (PM msg-20261115-186): 拼接导出区【分组成组】
   以前是一堆散控件混排 (类按钮控件 / 下拉 / 数字输入 / 颜色 / 复选框 / 禁用按钮),
   标签宽度各不相同 + 各行起始位置不齐 → 看着乱、标签和控件对不齐。
   现在: 4 组 (画面与字幕 / 音频 / 片头集数卡 / 导出素材包), 组内用 .merge-field 统一
   (标签固定宽度右对齐 + 控件同行), 组之间有边框分隔。
   ★ 窄屏 (<900px) 时组内改成竖排, 但【标签仍与控件同一行】(不再出现"标签在上、控件在下")。 */
.merge-group {
  width: 100%; max-width: 720px;
  border: 1px solid var(--border); border-radius: 8px;
  padding: 10px 12px; margin-bottom: 12px;
  display: flex; flex-direction: column; gap: 8px;
}
.merge-group-title { font-size: 11px; font-weight: 700; color: var(--text-3); }
.merge-group-body { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; }
.merge-field { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
.merge-field-label { font-size: 11px; color: var(--text-3); min-width: 46px; text-align: right; }
.merge-group .merge-transition-select { height: 25px; padding: 0 6px; font-size: 12px; width: 220px; }
.merge-note { font-size: 11px; color: var(--text-3); }
.merge-note-error { color: var(--error); }

/* ★ 单 msg-20261201-010: 拼接范围勾选器 (行: 勾选框 / 镜号 / 标题 / 时长 / 状态) */
.merge-select-group { max-width: 720px; }
.merge-select-body { flex-direction: column; align-items: stretch; gap: 6px; }
.merge-select-toolbar { display: flex; align-items: center; gap: 8px; }
.merge-shot-list {
  max-height: 190px; overflow-y: auto; overflow-x: hidden;
  border: 1px solid var(--border); border-radius: var(--radius);
  padding: 4px 6px; background: var(--bg-2, transparent);
}
.merge-shot-row { display: flex; align-items: center; gap: 8px; padding: 3px 4px; border-radius: 4px; cursor: pointer; }
.merge-shot-row:hover { background: var(--bg-hover); }
.merge-shot-row.is-disabled { cursor: not-allowed; opacity: 0.5; }
.merge-shot-row.is-disabled:hover { background: transparent; }
/* ★ qa-20261202-001: 短标题单行显示 —— min-width:0 才能让 flex 子项收缩,
   .truncate 的 text-overflow:ellipsis 才生效 (否则 min-content 撑开 → 横向溢出)。 */
.merge-shot-title { flex: 1; min-width: 0; font-size: 11px; }
.merge-shot-status { font-size: 10px; width: 44px; text-align: right; }
.merge-shot-status.st-ok { color: var(--success, #4ade80); }
.merge-shot-status.st-wait { color: var(--text-3); }
.merge-shot-status.st-none { color: var(--text-3); }

/* ★ Sprint 39 追加单 170 (PM msg-20261112-170): 三个配置入口 (转场设置 / 字幕烧录 / 调色设置)
   移到成片【上方】, 横着并排; 容器宽度与成片播放器一致 (720px, 同 .export-video)。 */
.merge-config-row {
  display: flex; flex-wrap: wrap; align-items: center; gap: 8px;
  width: 100%; max-width: 720px;
  margin-bottom: 12px;
}
.merge-config-btn { display: inline-flex; align-items: center; gap: 4px; }
.merge-config-item { display: flex; align-items: center; gap: 6px; }
/* 下拉框与按钮同高 (studio.css: .btn-sm = padding 4px 10px / font-size 12px → 高约 25px) */
.merge-config-row .merge-transition-select { height: 25px; padding: 0 6px; font-size: 12px; width: 220px; }
.merge-transition-panel { width: 100%; max-width: 720px; }
.merge-transition-panel .merge-transition-select { width: 150px; }
/* 窄屏 (<900px): 三个入口换行, 不出横向滚动条 */
@media (max-width: 900px) {
  .merge-config-row { flex-direction: column; align-items: stretch; }
  .merge-config-item { justify-content: space-between; }
  .merge-config-row .merge-transition-select { width: 100%; }
  /* ★ Sprint 46 T3: 分组内竖排 —— 但标签跟控件仍在同一行 (不再"标签在上、控件在下") */
  .merge-group-body { flex-direction: column; align-items: stretch; gap: 6px; }
  .merge-field { width: 100%; justify-content: flex-start; }
  .merge-field-label { text-align: left; min-width: 0; flex: 0 0 auto; }
  .merge-group .merge-transition-select { flex: 1; width: auto; min-width: 0; }
}

/* ★ Sprint 47 T1 (PM msg-20261115-188): 角色级语音参数 */
.voice-params-block { margin-top: 10px; border-top: 1px solid var(--border); padding-top: 8px; }
.voice-params-head { display: flex; align-items: center; gap: 8px; }
.voice-params-panel { margin-top: 8px; display: flex; flex-direction: column; gap: 8px; }
.voice-params-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(130px, 1fr)); gap: 6px 10px; }
.voice-param-item { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-3); }
.voice-param-item input, .voice-param-item select {
  flex: 1; min-width: 0; font-size: 11px; padding: 2px 4px; border-radius: 4px;
  border: 1px solid var(--border); background: var(--bg-1); color: var(--text-1);
}
.voice-params-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }

.dub-grid { display: flex; flex-direction: column; gap: 10px; }
.dub-card { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; border-radius: 20px; background: linear-gradient(180deg, rgba(255,255,255,0.74), rgba(248,251,255,0.58)); }
.dub-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 10px; }
.dub-copy { min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.dub-title { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dub-desc { font-size: 13px; line-height: 1.6; color: var(--text-1); }
.dub-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 11px; }
.dub-segments {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11px;
  color: var(--text-secondary, #6b7280);
  margin-bottom: 4px;
}
.dub-segments-count {
  color: var(--text-tertiary, #9ca3af);
}
.dub-segments-list {
  color: var(--accent, #6366f1);
  font-weight: 500;
}
/* ★ msg-20260730-027: 台词按音色语种翻译过的标记（配音卡上） */
.dub-segments-translated {
  color: #b45309;
  background: rgba(245, 158, 11, 0.12);
  border: 1px solid rgba(245, 158, 11, 0.35);
  border-radius: 4px;
  padding: 0 4px;
  font-weight: 500;
}
.dub-foot { display: flex; align-items: center; gap: 10px; padding-top: 8px; border-top: 1px solid rgba(27, 41, 64, 0.08); }
.dub-audio { flex: 1; min-width: 0; height: 30px; }

/* Asset grid */
.asset-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(170px, 1fr)); gap: 12px; }
/* ★ msg-20261201-002: 竖屏剧集的资产卡按 9:16 变高 → 列宽同步收窄 */
.asset-grid.is-portrait { grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); }
.asset-card {
  display: flex; flex-direction: column; overflow: hidden;
  transition: transform 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out), border-color 0.18s var(--ease-out);
}
.asset-card:hover { transform: translateY(-2px); box-shadow: 0 16px 30px rgba(20, 32, 54, 0.08); }
.asset-cover { position: relative; aspect-ratio: 1; background: var(--bg-2); overflow: hidden; }
.asset-cover.wide { aspect-ratio: 16/9; }
.asset-cover img { width: 100%; height: 100%; object-fit: cover; }
.previewable-image { cursor: zoom-in; transition: transform 0.18s var(--ease-out), filter 0.18s var(--ease-out); }
.previewable-image:hover { transform: scale(1.015); filter: saturate(1.04); }
.asset-cover-badge {
  position: absolute;
  top: 8px;
  left: 8px;
  display: inline-flex;
  align-items: center;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgba(7,11,21,0.58);
  color: #fff;
  font-size: 10px;
  font-weight: 700;
}
.asset-cover-badge.is-ready {
  background: rgba(36, 125, 72, 0.92);
}
.asset-cover-badge.is-pending {
  background: rgba(19, 51, 121, 0.92);
}
.asset-cover-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-3); }
.asset-body { padding: 8px 10px; }
.asset-name { font-size: 13px; font-weight: 600; }
.asset-meta { font-size: 11px; }
.asset-foot { display: flex; align-items: center; gap: 4px; padding: 6px 10px; border-top: 1px solid var(--border); }

/* ★ msg-20261208-038: 图片卡片下方的『查看/编辑 prompt』按钮行 + prompt 三段弹层 */
.asset-prompt-row { display: flex; gap: 6px; padding: 0 10px 8px; }
.asset-prompt-row .btn { font-size: 10px; padding: 3px 7px; }
.prompt-seg-label { font-size: 11px; color: var(--text-2); margin: 10px 0 4px; display: flex; align-items: center; }
.prompt-seg { font-size: 12px; line-height: 1.55; border: 1px solid var(--border); border-radius: 4px; padding: 8px 10px; word-break: break-word; }
.prompt-seg.readonly { background: var(--bg-2); color: var(--text-2); }
.prompt-seg.mono { font-family: var(--font-mono, ui-monospace, monospace); font-size: 11px; }
.prompt-seg-input { width: 100%; box-sizing: border-box; font-size: 12px; line-height: 1.55; padding: 8px 10px; border: 1px solid var(--border); border-radius: 4px; background: var(--bg-1); color: var(--text-0); resize: vertical; }
/* ★ qa-20261210-001: 『编辑 prompt』弹窗的【主体描述】编辑框要够大 (一次能看到十几行)。
   ★ 关键: flex 子项默认可收缩 —— .modal-body 是 flex column, 不显式写 flex-shrink: 0 的话,
     textarea 会被压到约一行高 (用户实机截图: 只显示 'consistent character design across all views' 一行)。
   ★ 只作用于编辑态弹窗 (.modal-prompt-edit), 其它弹窗与查看态零影响。 */
.modal-prompt-edit .prompt-seg-input-edit { min-height: 240px; flex-shrink: 0; }
.modal-prompt-edit .modal-head,
.modal-prompt-edit .modal-foot { flex-shrink: 0; }

/* ★ msg-20261130-004: 分镜列表勾选框 + 勾选范围批量菜单 */
.frame-pick-box {
  width: 15px; height: 15px; flex-shrink: 0; cursor: pointer; margin: 0;
  accent-color: var(--accent);
}
.batch-shot-picker { position: relative; display: inline-flex; }
.batch-shot-menu {
  position: absolute; top: calc(100% + 4px); right: 0; z-index: 60;
  display: flex; flex-direction: column; gap: 2px;
  min-width: 236px; padding: 4px;
  background: var(--bg-1); border: 1px solid var(--border);
  border-radius: var(--radius); box-shadow: var(--shadow-lg);
}
.batch-shot-menu-item {
  display: flex; flex-direction: column; gap: 2px; align-items: flex-start;
  width: 100%; padding: 7px 9px; text-align: left;
  border: none; border-radius: var(--radius-sm); background: transparent;
  color: var(--text-1); cursor: pointer;
}
.batch-shot-menu-item:hover { background: var(--bg-0); }
.batch-shot-menu-title { font-size: 12px; font-weight: 600; }
.batch-shot-menu-desc { font-size: 10px; color: var(--text-3); }
.batch-shot-summary { font-size: 11px; color: var(--text-2); padding: 4px 2px; }

/* Frame grid */
.frame-grid { display: flex; flex-direction: column; gap: 8px; }
.frame-row {
  display: flex; align-items: center; gap: 14px;
  padding: 12px 14px; cursor: pointer;
  border-radius: var(--radius-lg);
  transition: all 0.15s;
  border: 1.5px solid transparent;
}
.frame-row:hover { background: var(--bg-0); border-color: var(--border); }
.frame-row.active {
  background: var(--bg-0);
  border-color: var(--accent);
  box-shadow: 0 0 0 3px var(--accent-glow);
}
.frame-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.frame-top { display: flex; align-items: center; gap: 8px; }
.frame-num {
  font-size: 13px; font-family: var(--font-mono); font-weight: 800;
  color: var(--accent);
}
.frame-badge {
  font-size: 11px; font-weight: 600; padding: 2px 8px;
  border-radius: 20px;
  background: var(--accent-bg); color: var(--accent);
  border: 1px solid var(--accent-glow);
  white-space: nowrap;
}
.frame-desc {
  font-size: 12px; line-height: 1.5; color: var(--text-1);
  display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
  overflow: hidden;
}
.frame-meta { display: flex; align-items: center; gap: 6px; }
.frame-thumbs { display: flex; gap: 8px; flex-shrink: 0; }
.frame-thumb-wrap { display: flex; flex-direction: column; gap: 3px; align-items: center; }
.frame-thumb-label { font-size: 10px; font-weight: 600; color: var(--text-3); }
.frame-thumb {
  position: relative; width: 130px; aspect-ratio: 16/9;
  border-radius: 6px; overflow: hidden;
  background: var(--bg-2); cursor: pointer;
  transition: all 0.15s; border: 1.5px solid var(--border);
}
/* ★ msg-20261201-002: 竖屏缩略图按 9:16 (84px 宽 → 149px 高), 免得一行被撑得过高 */
.frame-thumb.is-portrait { width: 84px; }
.frame-thumb:hover { border-color: var(--accent); box-shadow: 0 2px 8px rgba(0,0,0,0.2); }
.frame-thumb img { width: 100%; height: 100%; object-fit: cover; }
.frame-thumb-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-3); }
.frame-re {
  position: absolute; top: 3px; right: 3px; width: 18px; height: 18px;
  border-radius: 50%; background: rgba(0,0,0,0.5); color: #fff;
  display: none; align-items: center; justify-content: center;
}
.frame-thumb:hover .frame-re { display: flex; }
.frame-thumb-pending { cursor: wait; }
.frame-thumb-overlay {
  position: absolute; inset: 0;
  background: rgba(0, 0, 0, 0.55);
  display: flex; flex-direction: column;
  align-items: center; justify-content: center; gap: 6px;
  color: #fff; font-size: 11px; font-weight: 600;
  pointer-events: none;
}
.frame-scroll { flex: 1; overflow-y: auto; padding: 10px 12px; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--bg-3); flex-shrink: 0; }
.dot.ok { background: var(--success); }
.dot.pending {
  background: var(--accent-dark);
  box-shadow: 0 0 0 3px rgba(76, 125, 255, 0.14);
}

/* Prod grid */
.prod-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 12px; }
/* ★ msg-20261201-002: 竖屏(9:16)剧集 —— 卡片按剧集画幅变高, 网格列宽相应收窄
   (否则 190px 的列在 9:16 下每张卡近 340px 高, 一屏放不下几个)。
   ★ 横屏剧集不带 is-portrait → 上面那条 minmax(190px,1fr) 原样生效 (零回归)。 */
.prod-grid.is-portrait { grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); }
.prod-card {
  display: flex; flex-direction: column; overflow: hidden;
  transition: transform 0.18s var(--ease-out), box-shadow 0.18s var(--ease-out), border-color 0.18s var(--ease-out);
  border-radius: 20px;
  background: linear-gradient(180deg, rgba(255,255,255,0.74), rgba(248,251,255,0.58));
}
.prod-card:hover { transform: translateY(-2px); box-shadow: 0 16px 30px rgba(20, 32, 54, 0.08); }
.prod-cover { position: relative; aspect-ratio: 16/9; background: var(--bg-2); overflow: hidden; }
.prod-cover img { width: 100%; height: 100%; object-fit: cover; }
/* ★ msg-20261201-003: object-fit 由 cover 改 contain —— 【卡片内零视觉变化】(002 已把 .prod-cover
   的 aspect-ratio 改成跟随剧集画幅, 容器与视频同比例时 contain 与 cover 渲染结果完全一样);
   ★ 全屏/放大态: 原生播放器全屏时 video 按视口比例铺开, 作者样式的 cover 优先级高于 UA 对
   :fullscreen 的 contain 默认值 → 9:16 视频被按宽铺满、上下裁掉 (人物只剩躯干) → 改 contain 兜底,
   多余部分留黑边; 顺带把『单镜画幅与剧集不一致会被 cover 裁掉』那条遗留的可见症状一起解决。 */
.prod-video { width: 100%; height: 100%; object-fit: contain; background: #000; display: block; }
/* ★ Sprint 41 追加单 177: 封面上的播放按钮 (默认不挂 <video>, 点了才挂) */
.prod-play-overlay {
  position: absolute; inset: 0; margin: auto;
  width: 52px; height: 52px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  background: rgba(0, 0, 0, 0.55); color: #fff; border: none; cursor: pointer;
  transition: transform .12s ease, background .12s ease;
}
.prod-play-overlay:hover { background: rgba(0, 0, 0, 0.78); transform: scale(1.07); }
.prod-play-overlay svg { margin-left: -1.5px; }
.prod-cover-empty { width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; color: var(--text-3); }
.prod-idx {
  position: absolute; top: 5px; left: 5px; font-size: 10px; font-weight: 700;
  font-family: var(--font-mono); background: rgba(0,0,0,0.5); color: #fff; padding: 1px 5px; border-radius: 3px;
}
.prod-overlay-badge {
  position: absolute; bottom: 5px; right: 5px; font-size: 10px; font-weight: 600;
  background: var(--success); color: #fff; padding: 1px 5px; border-radius: 3px;
}
.prod-info { padding: 10px 12px 8px; }
.prod-desc { font-size: 12px; line-height: 1.4; }
.prod-meta-line { margin-top: 5px; font-size: 10px; color: var(--text-3); }
.prod-dots { display: flex; align-items: center; gap: 4px; margin-top: 5px; color: var(--text-3); }
.prod-error {
  margin-top: 6px;
  padding: 4px 6px;
  background: rgba(220, 38, 38, 0.06);
  border-radius: 4px;
  font-size: 10.5px;
  line-height: 1.4;
  color: var(--error);
  word-break: break-word;
  overflow-wrap: anywhere;
  max-height: 4.5em;       /* 3 行封顶 */
  overflow-y: auto;
}
/* Sprint 14 (PM msg-20261019-074): 模型降级提示 — 琥珀色, 跟红色错误区分开 (这是提示不是失败) */
.prod-fallback-note {
  margin-top: 6px;
  padding: 3px 6px;
  background: rgba(217, 119, 6, 0.08);
  border: 1px solid rgba(217, 119, 6, 0.28);
  border-radius: 4px;
  font-size: 10.5px;
  line-height: 1.4;
  color: #b45309;
  cursor: help;
}
.prod-actions { display: flex; gap: 6px; padding: 8px 10px 10px; border-top: 1px solid rgba(27, 41, 64, 0.08); }
.prod-actions .btn { flex: 1; justify-content: center; }

/* Image viewer */
.image-viewer-overlay {
  z-index: 120;
  padding: 28px;
  background: rgba(18, 24, 34, 0.68);
  backdrop-filter: blur(10px);
}
.image-viewer-dialog {
  width: min(1100px, calc(100vw - 56px));
  max-height: calc(100vh - 56px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 24px;
  background: linear-gradient(180deg, rgba(255,255,255,0.96), rgba(248,251,255,0.92));
}
.image-viewer-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 16px 18px;
  border-bottom: 1px solid rgba(27, 41, 64, 0.08);
}
.image-viewer-title {
  font-size: 14px;
  font-weight: 700;
  color: var(--text-1);
  font-family: var(--font-display);
}
.image-viewer-body {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  overflow: auto;
  min-height: 0;
}
.image-viewer-img {
  display: block;
  max-width: 100%;
  max-height: calc(100vh - 140px);
  border-radius: 18px;
  box-shadow: 0 18px 48px rgba(8, 14, 24, 0.22);
  background: rgba(255,255,255,0.9);
}

/* Grid tool dialog */
.grid-tool { width: min(1320px, calc(100vw - 40px)); max-height: calc(100vh - 48px); display: flex; flex-direction: column; overflow: hidden; animation: scaleIn 0.2s var(--ease-out); }
.grid-tool-head { display: flex; align-items: center; gap: 8px; padding: 16px 20px; border-bottom: 1px solid var(--border); flex-shrink: 0; }
.grid-tool-body { flex: 1; overflow-y: auto; padding: 16px 20px; display: flex; flex-direction: column; gap: 12px; }
.grid-tool-body-preview { overflow: hidden; min-height: 0; padding-bottom: 10px; }
.grid-tool-foot { display: flex; align-items: center; gap: 8px; padding-top: 12px; border-top: 1px solid var(--border); margin-top: 4px; }
.grid-preview-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.72fr) minmax(340px, 400px);
  gap: 14px;
  min-height: 0;
  flex: 1;
  align-items: start;
}
.grid-preview-pane {
  min-height: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.grid-assignment-pane {
  min-height: 0;
  display: flex;
  flex-direction: column;
  border: 1px solid rgba(27, 41, 64, 0.08);
  border-radius: 18px;
  background: rgba(255,255,255,0.66);
  overflow: hidden;
  max-height: min(70vh, 840px);
}
.grid-assign-head {
  padding: 10px 12px;
  border-bottom: 1px solid rgba(27, 41, 64, 0.08);
  background: linear-gradient(180deg, rgba(255,255,255,0.9), rgba(255,255,255,0.72));
}
.grid-assign-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-0);
  font-family: var(--font-display);
}
.grid-assign-subtitle {
  margin-top: 2px;
  font-size: 11px;
  color: var(--text-3);
}
.grid-assign-pagination {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 12px;
  border-bottom: 1px solid rgba(27, 41, 64, 0.08);
  background: rgba(255,255,255,0.86);
}
.grid-assign-columns {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) 96px minmax(0, 1fr);
  gap: 8px;
  padding: 7px 12px;
  border-bottom: 1px solid rgba(27, 41, 64, 0.08);
  background: rgba(246, 248, 252, 0.92);
  font-size: 10px;
  font-weight: 700;
  color: var(--text-3);
  text-transform: uppercase;
  letter-spacing: 0.04em;
}

/* Prompt preview */
.grid-prompt-summary { background: var(--bg-2); border: 1px solid var(--border); border-radius: var(--radius); padding: 12px 14px; }
.grid-prompt-label { display: flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; color: var(--text-2); margin-bottom: 6px; }
.grid-prompt-text { font-size: 12px; color: var(--text-1); line-height: 1.7; }

.grid-blank-preview {
  display: grid;
  gap: 4px;
  border: 1.5px dashed var(--border-strong);
  border-radius: var(--radius);
  padding: 8px;
  min-height: 200px;
}
.grid-blank-cell {
  background: var(--bg-2);
  border: 1px solid var(--border);
  border-radius: 4px;
  padding: 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 70px;
}
.grid-blank-cell.empty { opacity: 0.4; }
.grid-blank-cell-index { font-size: 10px; font-weight: 700; color: var(--accent); font-family: var(--font-mono); }
.grid-blank-cell-desc { font-size: 11px; color: var(--text-2); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.grid-mode-tabs { display: flex; gap: 6px; }
.grid-mode-tab { flex: 1; display: flex; flex-direction: column; gap: 2px; padding: 10px 12px; border: 1.5px solid var(--border); border-radius: var(--radius); background: var(--bg-0); cursor: pointer; transition: all 0.15s; text-align: left; }
.grid-mode-tab:hover { border-color: var(--border-strong); }
.grid-mode-tab.active { border-color: var(--accent); background: var(--accent-bg); }
.grid-config { display: flex; gap: 12px; align-items: flex-end; }
.grid-pick-list { display: flex; flex-direction: column; gap: 2px; max-height: 260px; overflow-y: auto; border: 1px solid var(--border); border-radius: var(--radius); padding: 4px; }
.grid-pick-item { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-radius: 4px; cursor: pointer; transition: background 0.1s; }
.grid-pick-item:hover { background: var(--bg-hover); }
.grid-pick-item.selected { background: var(--accent-bg); }
.grid-pick-item input { accent-color: var(--accent); }
.grid-preview-wrap {
  border-radius: var(--radius);
  overflow: auto;
  border: 1px solid var(--border);
  background: rgba(14, 19, 28, 0.06);
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 300px;
  max-height: min(70vh, 860px);
  padding: 10px;
}
.grid-preview-stage {
  position: relative;
  width: fit-content;
  max-width: 100%;
  margin: auto;
  line-height: 0;
}
.grid-preview-img {
  display: block;
  width: auto;
  max-width: 100%;
  max-height: min(66vh, 820px);
  object-fit: contain;
}
.grid-overlay { position: absolute; inset: 0; display: grid; }
.grid-overlay-cell {
  border: 1px dashed rgba(255,255,255,0.42);
  display: flex;
  align-items: flex-end;
  justify-content: flex-start;
  padding: 4px 6px;
  background: transparent;
  cursor: pointer;
  transition: background 0.15s ease, box-shadow 0.15s ease;
}
.grid-overlay-cell.active {
  background: rgba(255,255,255,0.08);
  box-shadow: inset 0 0 0 1px rgba(255,255,255,0.28);
}
.grid-cell-label { font-size: 10px; font-weight: 700; color: #fff; background: rgba(0,0,0,0.5); padding: 1px 5px; border-radius: 3px; }
.grid-adjust-summary { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 0 2px; }
.grid-assign-info {
  display: flex;
  flex-direction: column;
  gap: 0;
  flex: 1;
  overflow-y: auto;
  min-height: 0;
  padding: 4px 12px 10px;
}
.grid-assign-row {
  display: grid;
  grid-template-columns: 42px minmax(0, 1fr) 112px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  padding: 6px 0;
  border-bottom: 1px dashed rgba(27, 41, 64, 0.08);
}
.grid-assign-row.active {
  background: rgba(32, 86, 190, 0.05);
  border-radius: 12px;
  padding-left: 6px;
  padding-right: 6px;
}
.grid-assign-row:last-child { border-bottom: 0; }
.grid-assign-index {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-3);
  font-family: var(--font-mono);
}
.grid-assign-bind {
  font-size: 11px;
  color: var(--text-2);
  line-height: 1.45;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.grid-history-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 12px;
  padding: 10px 12px 12px;
  border: 1px solid rgba(27, 41, 64, 0.08);
  border-radius: 20px;
  background: linear-gradient(180deg, rgba(255,255,255,0.82), rgba(255,255,255,0.64));
}
.grid-history-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}
.grid-history-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--text-0);
  font-family: var(--font-display);
}
.grid-history-subtitle {
  font-size: 11px;
  color: var(--text-3);
}
.grid-history-list {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(160px, 182px);
  gap: 10px;
  overflow-x: auto;
  padding-bottom: 2px;
}
.grid-history-item {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 8px;
  border: 1px solid rgba(27, 41, 64, 0.08);
  border-radius: 16px;
  background: rgba(255,255,255,0.78);
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, box-shadow 0.15s ease, transform 0.15s ease;
}
.grid-history-item:hover {
  border-color: rgba(33, 88, 255, 0.18);
  box-shadow: 0 12px 24px rgba(15, 23, 42, 0.08);
  transform: translateY(-1px);
}
.grid-history-item.active {
  border-color: rgba(33, 88, 255, 0.26);
  background: linear-gradient(180deg, rgba(244,248,255,0.96), rgba(255,255,255,0.86));
  box-shadow: 0 14px 28px rgba(33, 88, 255, 0.12);
}
.grid-history-thumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  overflow: hidden;
  border-radius: 12px;
  border: 1px solid rgba(27, 41, 64, 0.08);
  background: rgba(14, 19, 28, 0.05);
}
.grid-history-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.grid-history-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.grid-history-tags {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.grid-history-meta {
  font-size: 10.5px;
  color: var(--text-3);
  line-height: 1.45;
  word-break: break-word;
}

.latest-grid-strip {
  display: grid;
  grid-template-columns: 72px minmax(0, 1fr) auto;
  gap: 8px;
  align-items: center;
  padding: 8px 10px;
  border: 1px solid rgba(27, 41, 64, 0.08);
  border-radius: 16px;
  background: linear-gradient(180deg, rgba(255,255,255,0.84), rgba(255,255,255,0.62));
}
.latest-grid-strip-thumb {
  width: 72px;
  height: 48px;
  padding: 0;
  border: 1px solid rgba(27, 41, 64, 0.08);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(14, 19, 28, 0.06);
  cursor: zoom-in;
  box-shadow: none;
}
.latest-grid-strip-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.latest-grid-strip-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.latest-grid-strip-head {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.latest-grid-strip-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-0);
  font-family: var(--font-display);
}
.latest-grid-strip-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  font-size: 10px;
  color: var(--text-3);
}
.latest-grid-strip-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
  justify-content: flex-end;
}

/* Export */
.export-toolbar { padding: 8px 16px; border-bottom: 1px solid var(--border); background: var(--bg-0); flex-shrink: 0; }
.export-host { flex: 1 1 auto; display: flex; flex-direction: column; min-height: 0; overflow: auto; }
.export-split { flex: 1; display: flex; min-height: 0; }
/* ★ qa-20261127-002: 导出主区的四个分组 / 转场面板 / 视频预览都是 flex 列的子项,
   默认 flex-shrink:1 会在内容超高时把它们【压扁】(实测转场面板被压到 18px, 内容裁在 16px 滚动区里)。
   → 子项一律不收缩: 保持各自完整高度, 由外层 .export-host 统一纵向滚动。 */
.export-main > * { flex-shrink: 0; }
/* ★ qa-20261127-001: 不能无条件 justify-content: center —— 内容比可视区高时,
   居中会把溢出上下各分一半 → 顶部被推到滚动容器之外 (scrollTop=0 也够不到, 矮窗口看不到『画面与字幕』)。
   safe center: 空间够时保持居中 (高窗口布局不变), 内容溢出时回退到顶部对齐 (顶部永远可见可滚)。 */
.export-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: flex-start;   /* 不支持 safe 的浏览器兜底: 顶部对齐 */
  justify-content: safe center;  /* 支持 safe 的浏览器: 居中但溢出时顶部对齐 */
  padding: 32px;
}
.export-video { max-width: 720px; width: 100%; border-radius: var(--radius-lg); background: #000; }
.export-bar { display: flex; align-items: center; gap: 12px; margin-top: 16px; width: 100%; max-width: 720px; }
.export-list { width: 240px; flex-shrink: 0; border-left: 1px solid var(--border); display: flex; flex-direction: column; overflow: hidden; }
.export-list-head { padding: 11px 14px; font-size: 11px; font-weight: 700; color: var(--text-3); border-bottom: 1px solid var(--border); text-transform: uppercase; letter-spacing: 0.06em; }
.export-list-body { flex: 1; overflow-y: auto; padding: 6px; }
.exp-row { display: flex; align-items: center; gap: 8px; padding: 5px 8px; border-radius: var(--radius); }
.exp-row:hover { background: var(--bg-hover); }

/* Shared */
.dim { color: var(--text-3); }

@media (max-width: 1240px) {
  .studio-body {
    grid-template-columns: 1fr;
  }

  .studio-topbar {
    flex-direction: column;
    align-items: stretch;
  }

  .studio-topbar-side {
    justify-content: space-between;
  }

  .split-layout,
  .export-split {
    flex-direction: column;
  }

  .sidebar {
    max-height: 340px;
  }

  .shot-list,
  .export-list {
    width: 100%;
  }

  .detail-panel {
    min-height: 420px;
  }

  .field-grid-4 {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  .image-viewer-overlay {
    padding: 16px;
  }

  .image-viewer-dialog {
    width: calc(100vw - 32px);
    max-height: calc(100vh - 32px);
  }

  .grid-tool {
    width: calc(100vw - 24px);
    max-height: calc(100vh - 24px);
  }

  .grid-preview-layout {
    grid-template-columns: 1fr;
  }

  .grid-preview-wrap,
  .grid-preview-img {
    max-height: 42vh;
  }

  .grid-assignment-pane {
    max-height: 42vh;
  }

  .grid-assign-columns {
    display: none;
  }

  .grid-assign-row {
    grid-template-columns: 1fr;
    align-items: stretch;
  }
}

@media (max-width: 860px) {
  .studio {
    padding: 12px;
    gap: 12px;
  }

  .studio-topbar-main {
    align-items: flex-start;
  }

  .studio-topbar-side,
  .studio-actions {
    flex-wrap: wrap;
  }

  .step-bubble,
  .export-bar {
    flex-wrap: wrap;
  }
  /* ★ qa-20260730-002: .toolbar-right 保持整组不拆（窄宽度由 .step-toolbar 整组换行） */
  .toolbar-right { flex-wrap: nowrap; }

  .extract-grid,
  .voice-grid,
  .asset-grid,
  .prod-grid {
    grid-template-columns: 1fr;
  }

  .voice-stage {
    grid-template-columns: 1fr;
  }

  .extract-stage {
    grid-template-columns: 1fr;
  }

  .extract-summary {
    position: static;
  }

  .voice-stage-panel {
    position: static;
    max-height: none;
    overflow: visible;
  }

  .frame-row {
    flex-direction: column;
    align-items: stretch;
  }

  .detail-hero {
    grid-template-columns: 1fr;
  }

  .field-grid-2,
  .field-grid-4 {
    grid-template-columns: 1fr;
  }

  .frame-thumbs {
    width: 100%;
  }

  .frame-thumb {
    width: 100%;
  }

  .latest-grid-strip {
    grid-template-columns: 1fr;
  }

  .grid-history-list {
    grid-auto-columns: minmax(148px, 168px);
  }

  .latest-grid-strip-thumb {
    width: 100%;
    height: auto;
    aspect-ratio: 16 / 9;
  }

  .latest-grid-strip-actions {
    justify-content: flex-start;
  }
}

.preset-chip {
  font-size: 11px;
  padding: 2px 8px;
  border: 1px solid var(--border, #3a3a3a);
  border-radius: 4px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  transition: background 0.15s;
}

.preset-chip:hover {
  background: var(--hover, #2a2a2a);
}

/* Model selector */
.model-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--border, rgba(27, 41, 64, 0.12));
  background: var(--bg-0, #fff);
  color: var(--text-1, #1a1a2e);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
}
.model-btn:hover {
  border-color: var(--accent, #6366f1);
  background: var(--accent-bg, rgba(99, 102, 241, 0.08));
}
/* ★ Sprint 43: 分辨率档位下拉 (跟模型按钮同一排, 同一套视觉) */
/* ★ Sprint 52: 角色参考图开关 (视频生成页) */
.char-ref-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--text-dim);
  cursor: pointer;
  user-select: none;
}
.char-ref-toggle input { margin: 0; cursor: pointer; }

.res-select {
  padding: 4px 8px;
  border-radius: 6px;
  border: 1px solid var(--border, rgba(27, 41, 64, 0.12));
  background: var(--bg-0, #fff);
  color: var(--text-1, #1a1a2e);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: all 0.15s;
}
.res-select:hover {
  border-color: var(--accent, #6366f1);
  background: var(--accent-bg, rgba(99, 102, 241, 0.08));
}

/* V4 wizard button position adjust (PM msg-20261010-005) — 主区老按钮 + 新按钮并排 */
.empty-actions { display: flex; gap: 12px; justify-content: center; align-items: center; flex-wrap: wrap; }
/* ★ 193 A+B (用户 2026-11-19 拍板): 剧本改过但分镜没重拆的提示条 */
.script-stale-hint {
  margin: 0 0 8px;
  padding: 7px 10px;
  border: 1px solid var(--warning, #f59e0b);
  border-radius: 8px;
  background: var(--warning-bg, rgba(245, 158, 11, 0.10));
  color: var(--text-1);
  font-size: 12px;
  line-height: 1.5;
}

.shot-list-actions { display: flex; align-items: center; gap: 6px; flex: 1; min-width: 0; }
.shot-list-actions > .btn { flex: 1; justify-content: center; min-width: 0; padding: 0 8px; }
.shot-list-actions > .tag { margin-right: 4px; flex-shrink: 0; }
.btn-wizard { background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 100%) !important; color: #fff !important; border-color: transparent !important; }
.btn-wizard:hover { opacity: 0.92; }

/* V4 wizard styles (PM msg-20261010-003) */
.wizard-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; z-index: 9999; }
.wizard-modal { background: #fff; border-radius: 12px; box-shadow: 0 10px 40px rgba(0,0,0,0.2); width: 90vw; max-width: 1200px; max-height: 85vh; display: flex; flex-direction: column; overflow: hidden; }
.wizard-head { padding: 16px 20px; border-bottom: 1px solid #e5e7eb; display: flex; align-items: center; gap: 16px; }
.wizard-title { margin: 0; font-size: 16px; font-weight: 600; }
.wizard-progress { flex: 1; display: flex; align-items: center; justify-content: center; gap: 8px; }
.wizard-step { padding: 4px 12px; border-radius: 14px; background: #f3f4f6; color: #6b7280; font-size: 12px; }
.wizard-step { display: inline-flex; align-items: center; gap: 6px; padding: 4px 12px; border-radius: 14px; background: #f3f4f6; color: #6b7280; font-size: 12px; }
.wizard-step.active { background: #dbeafe; color: #1d4ed8; font-weight: 600; }
.wizard-step.done { background: #d1fae5; color: #065f46; }
.wizard-step.running { background: #dbeafe; color: #1d4ed8; font-weight: 600; }
.wizard-step.error { background: #fee2e2; color: #991b1b; font-weight: 600; }
.wizard-arrow { color: #9ca3af; }
/* QA msg-20261010-008 ISSUE-B: modal 内联 status banner (不只 toast), running/done/error 视觉区分 */
.wizard-status { display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-radius: 6px; margin-bottom: 16px; font-weight: 500; font-size: 14px; }
.wizard-status-running { background: #dbeafe; color: #1e40af; }
.wizard-status-done { background: #dcfce7; color: #166534; }
.wizard-status-error { background: #fee2e2; color: #991b1b; }
.wizard-status-error button { margin-left: auto; }
/* QA msg-20261010-008 ISSUE-C: modal 标题区 step 完成提示文字 */
.wizard-title-msg { font-size: 13px; font-weight: 400; color: #059669; }
.wizard-close { background: none; border: none; font-size: 24px; color: #6b7280; cursor: pointer; padding: 0 8px; }
.wizard-close:hover { color: #111827; }
.wizard-body { flex: 1; overflow-y: auto; padding: 20px; }
/* Sprint 23 Task D: prompt 模板选择器 (分段控件) */
.wizard-template-row { display: flex; align-items: center; gap: 10px; margin-bottom: 12px; flex-wrap: wrap; }
.wizard-template-label { font-size: 12px; color: var(--text-1); font-weight: 500; }
.tpl-seg { display: inline-flex; border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; background: var(--bg-0); }
.tpl-seg-btn {
  border: none; background: transparent; color: var(--text-1);
  font-size: 12px; font-family: var(--font-body); cursor: pointer;
  padding: 5px 12px; transition: all .16s var(--ease-out); white-space: nowrap;
}
.tpl-seg-btn + .tpl-seg-btn { border-left: 1px solid var(--border); }
.tpl-seg-btn:hover { background: var(--bg-hover); color: var(--text-0); }
.tpl-seg-btn.active { background: var(--accent-bg); color: var(--accent-text); font-weight: 600; }
.tpl-seg-btn:disabled { opacity: .45; cursor: not-allowed; }
.wizard-tip { background: #f9fafb; border-left: 3px solid #3b82f6; padding: 10px 14px; border-radius: 4px; margin: 0 0 16px; color: #4b5563; font-size: 13px; }
.wizard-action { display: flex; justify-content: center; padding: 40px 0; }
.wizard-table-wrap { overflow-x: auto; }
.wizard-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.wizard-table th { background: #f9fafb; padding: 8px; text-align: left; border-bottom: 1px solid #e5e7eb; font-weight: 600; }
.wizard-table td { padding: 8px; border-bottom: 1px solid #f3f4f6; vertical-align: top; }
.wizard-table input[type="number"] { width: 60px; padding: 4px 6px; border: 1px solid #d1d5db; border-radius: 4px; }
.wizard-perm { font-size: 12px; line-height: 1.5; }
.wizard-trait { padding: 2px 0; }
.wizard-cat { display: inline-block; min-width: 50px; padding: 1px 6px; background: #e0e7ff; color: #3730a3; border-radius: 3px; font-size: 11px; margin-right: 4px; }
.wizard-meta { color: #6b7280; font-size: 11px; margin-top: 4px; }
.wizard-section-heading { font-size: 11px; color: #6b7280; margin-top: 6px; margin-bottom: 2px; font-weight: 500; }
.wizard-prompt-edit { width: 100%; padding: 6px 8px; border: 1px solid #d1d5db; border-radius: 4px; font-size: 12px; font-family: inherit; resize: vertical; box-sizing: border-box; }
.wizard-stat { margin: 12px 0; color: #4b5563; font-size: 13px; }
.wizard-actions { margin-top: 16px; display: flex; gap: 8px; justify-content: flex-end; }
.wizard-done { text-align: center; padding: 40px 20px; }
.wizard-done p { font-size: 16px; color: #065f46; margin-bottom: 20px; }

/* Sprint 18 Task C: 台词编辑弹窗 —— 样式照抄 components/VideoSchedulePlan.vue 的 modal 段
   (那边是 scoped style, 跨组件用不了, 这里复制一份) */
/* ★ Sprint 30 Task B: 关联道具 */
.prop-assign-btn { margin-left:auto; font-size:10px; padding:2px 7px; }
/* ★ Sprint 33 T7: 过渡镜标记 (橙色调, 一眼能认出是垫的桥镜) */
.transition-tag {
  font-size:10px; padding:1px 6px; border-radius:6px; white-space:nowrap;
  background:rgba(232, 150, 40, 0.14); color:#a35b08; border:1px solid rgba(232, 150, 40, 0.34);
}
.prop-assign-btn.has-props { border-color: var(--accent); color: var(--accent); }
.prop-tags { display:flex; flex-wrap:wrap; gap:4px; margin-top:4px; }
.prop-tag { font-size:10px; padding:1px 6px; border-radius:3px; background: var(--bg-2); border:1px solid var(--border); color: var(--text-3); }
/* ★ msg-20261210-041: 分镜行的【场景名称】标签 —— 只显示文字, 不可点击 */
.scene-chip { font-size:10px; padding:1px 6px; border-radius:3px; background: var(--bg-2); border:1px solid var(--border); color: var(--text-2); white-space:nowrap; }
/* ★ msg-20261210-043: 角色卡片的【全身三视图 + 面部三视图】两张并排 */
.asset-cover-pair { display:flex; gap:4px; align-items:stretch; width:100%; height:100%; }
.asset-cover-pair > img,
.asset-cover-pair > .asset-cover-empty { flex:1 1 0; min-width:0; height:100%; object-fit:cover; }
.prop-assign-list { display:flex; flex-direction:column; gap:6px; max-height:52vh; overflow:auto; }
.prop-assign-item { display:flex; align-items:center; gap:8px; padding:6px; border:1px solid var(--border); border-radius:var(--radius); cursor:pointer; }
.prop-assign-item.selected { border-color: var(--accent); background: var(--bg-2); }
.prop-assign-thumb { width:40px; height:40px; object-fit:cover; border-radius:3px; flex-shrink:0; background: var(--bg-2); }
.prop-assign-thumb-empty { display:flex; align-items:center; justify-content:center; font-size:9px; color: var(--text-3); }
.prop-assign-meta { display:flex; flex-direction:column; gap:2px; min-width:0; }
.prop-assign-name { font-size:12px; color: var(--text-1); }
.prop-assign-badge { font-size:10px; color: var(--accent); }

/* ★ qa-20261130-003: 全量批量按钮旁的勾选提示 + 确认框内容 */
.batch-shot-hint {
  font-size: 10px;
  color: var(--accent);
  line-height: 1.4;
  max-width: 260px;
  align-self: center;
}
.batch-confirm-line { font-size: 13px; line-height: 1.8; }
.batch-confirm-warn {
  font-size: 12px;
  line-height: 1.7;
  padding: 8px 10px;
  border-radius: 6px;
  border: 1px solid var(--border);
  color: var(--accent);
}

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
.modal-title { font-weight: 600; font-size: 15px; }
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
.form-row { display: flex; flex-direction: column; gap: 6px; }
.form-row label { font-size: 12px; color: var(--text-1); font-weight: 500; }
.form-row .textarea { min-height: 120px; line-height: 1.7; }
.preview-box {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  background: var(--bg-0);
}
.preview-head { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 600; }
.preview-row { display: flex; gap: 8px; font-size: 12px; align-items: baseline; }
.preview-speaker {
  flex: 0 0 auto;
  min-width: 64px;
  font-weight: 600;
  color: var(--accent-text, var(--text-1));
}
.preview-text { flex: 1; color: var(--text-1); word-break: break-word; }

/* ★ Sprint 57 T3: 构建版本显示 (一致 = 全灰低调; 不一致 = 黄 + 提示条) */
.build-stamp {
  font-size: 11px;
  color: var(--text-3);
  font-family: var(--font-mono);
  white-space: nowrap;
}
.build-stamp.is-stale { color: var(--warning, #d98b1f); font-weight: 600; }
.build-stale-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 8px 12px;
  padding: 8px 12px;
  border: 1px solid var(--warning, #d98b1f);
  background: var(--warning-bg, rgba(217, 139, 31, 0.12));
  border-radius: 8px;
  font-size: 12px;
  color: var(--text-1);
}

/* ★ msg-20261207-024 组 C: 画风推荐候选面板 (只展示, 点一下才写入) */
.style-rec-panel {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin: 6px 12px;
  padding: 8px 10px;
  border: 1px solid var(--border, #2a2f3a);
  border-radius: 8px;
  background: var(--bg-2, rgba(255, 255, 255, 0.03));
  font-size: 12px;
}
.style-rec-item {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 3px 8px;
  border: 1px solid var(--border, #2a2f3a);
  border-radius: 6px;
  background: var(--bg-1, rgba(255, 255, 255, 0.05));
  font-size: 11px;
}

/* ★ msg-20261207-026: 画风门禁 + 推荐候选带 + 样例图 */
/* 深一点的琥珀 (原 #d97706 在浅底上只有 2.9:1) ⇒ 提到 #b45309 (4.7:1) */
.studio-meta-pill.is-warn { color: #b45309; border-color: rgba(180, 83, 9, 0.35); }
/* ★ qa-20261207-002: 底色改回页面浅色体系 (之前硬编码 rgba(15,23,42,.35) 深色半透明 ⇒ 浅字看不清)。
   取值: 底 var(--bg-1) = #f8fbff; 正文 var(--text-1) = #2c3850; 次要文字 var(--text-2) = #60718a
   对比度 (WCAG): 底 vs 正文 = 11.7:1, 底 vs 次要 = 4.9:1 (≥4.5) */
.style-rec-band {
  padding: 10px 16px;
  border-bottom: 1px solid var(--border);
  background: var(--bg-1);
  color: var(--text-1);
}
/* ★ band 作用域内局部覆盖: 全局 .dim 是 var(--text-3) #8fa0b8, 浅底上不够读 ⇒ band 内改 var(--text-2)
   (不动全局 .dim —— 那是全页取值, 改它会影响所有页面) */
.style-rec-band .dim { color: var(--text-2); }
.style-rec-band-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-bottom: 6px; }
.style-rec-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 10px; }
.style-rec-item { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
.style-rec-thumb {
  width: 100%;
  aspect-ratio: 16 / 9;
  object-fit: cover;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg-2);
}
/* 占位底用 --bg-1 (与 band 同色) + 虚线边框: 文字 --text-2 ⇒ 4.79:1 (≥4.5);
   用 --bg-2 (#eef3f9) 时只有 4.45:1, 差一点点不够 */
.style-rec-thumb-ph {
  display: flex; align-items: center; justify-content: center;
  font-size: 11px; color: var(--text-2);
  background: var(--bg-1);
  border: 1px dashed var(--border-strong);
}
.style-gate-warn {
  padding: 8px 16px;
  font-size: 12px;
  color: #f59e0b;
  background: rgba(245, 158, 11, 0.1);
  border-bottom: 1px solid rgba(245, 158, 11, 0.28);
}
</style>
