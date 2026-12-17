# ── Build-time mirror configuration ──────────────────────────────────────
# Defaults to TUNA (China) so plain `docker build` is fast out of the box.
# Both args accept an empty string to fall back to official sources:
#   docker build --build-arg APT_MIRROR= --build-arg NPM_REGISTRY= -t huobao-drama .
#
# The APT_MIRROR is set as the FIRST source; APT automatically falls back to
# Aliyun / Tencent if the primary is unreachable. Order:
#   1. APT_MIRROR       (default: https://mirrors.tuna.tsinghua.edu.cn) — user-chosen
#   2. Aliyun           (https://mirrors.aliyun.com) — second CDN
#   3. Tencent          (https://mirrors.cloud.tencent.com) — last-resort
ARG APT_MIRROR=https://mirrors.tuna.tsinghua.edu.cn
ARG NPM_REGISTRY=https://registry.npmmirror.com

# ── Stage 1: Build frontend ──────────────────────────────────
FROM node:24-slim AS frontend-build

ARG NPM_REGISTRY
ENV NPM_CONFIG_REGISTRY=$NPM_REGISTRY

WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./

# ★ msg-20261217-001 (piweb 修改): 构建版本标识【必须放在重活之后】
#   Docker 缓存规则: ENV 变了 → 它之后的每一层缓存全失效。
#   原来 BUILD_ID 声明在 npm ci 之前 ⇒ 每个 commit 都重跑 npm ci + npm run generate。
#   现在挪到 generate 之前 (npm ci 可命中缓存), 且 generate 本来就必须按 commit 重跑。
ARG BUILD_ID=""
ARG BUILD_TIME=""
ENV BUILD_ID=$BUILD_ID
ENV BUILD_TIME=$BUILD_TIME
RUN npm run generate

# ── Stage 2: Build backend native modules ────────────────────
FROM node:24-slim AS backend-build

# ★ msg-20261217-001 (piweb 修改): 这里【不再声明】BUILD_ID/BUILD_TIME ——
#   本 stage 没有任何步骤用到它, 最终镜像的 ENV 才生效 (在 stage 3 末尾声明)。
#   原位置在 npm ci 之前 ⇒ 每个 commit 都让 native 模块重编一遍, 纯浪费。
ARG NPM_REGISTRY
ENV NPM_CONFIG_REGISTRY=$NPM_REGISTRY
ARG APT_MIRROR
# Conditional mirror switch: replace official deb.debian.org with user-provided mirror
# (only runs if APT_MIRROR is non-empty, so default behavior is unchanged)
RUN if [ -n "$APT_MIRROR" ]; then \
      sed -i "s#https://deb.debian.org/debian#$APT_MIRROR/debian https://mirrors.aliyun.com/debian https://mirrors.cloud.tencent.com/debian#g" /etc/apt/sources.list.d/debian.sources ; \
    fi && \
    apt-get update && apt-get install -y --no-install-recommends \
      python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./

# Production deps only (native modules compiled here)
RUN npm ci --omit=dev

# ── Stage 3: Production image (lean) ────────────────────────
FROM node:24-slim

# ★ msg-20261217-001 (piweb 修改): BUILD_ID/BUILD_TIME 挪到镜像最后 (见文件末尾)。
#   原来在最开头 ⇒ ENV 一变, 下面那层 apt ffmpeg/字体 (251MB) 每个 commit 都重建、
#   重推 GHCR、并被宿主机 Portainer 重新拉 251MB。挪走后该层跨 commit 可缓存、digest 不变。
ARG NPM_REGISTRY
ENV NPM_CONFIG_REGISTRY=$NPM_REGISTRY
ARG APT_MIRROR

# ffmpeg (runtime) + 中文字体 + tsx (runs TS directly)
# Sprint 23 Task F (PM msg-20261027-095 决策 6/10): 装 fontconfig + fonts-noto-cjk。
#   原因: QA msg-20261024-081 的 P0 —— 容器镜像没装任何中文字体, libass 渲染中文全是豆腐块,
#   【中文字幕从来没成功渲染过一次】(历史上一直 fallback)。
#   ⚠️ fontconfig 必须一起装 —— libass 是通过 fontconfig 发现系统字体的, 光有字体文件它认不出来。
#   ⚠️ 显式 fc-cache -f —— 装包 postinst 会跑, 但 node:24-slim 里可能静默跳过 → 缓存没生成 → 仍然找不到字体。
#
# ★ msg-20261217-002 (piweb 修改): 字体瘦身 —— fonts-noto-cjk 会装 4 个 ttc (≈89MB),
#   但本项目只用得到 Sans Regular:
#     · 字幕 (ffmpeg-merge.ts / ffmpeg-compose.ts): fontsdir + force_style 里【没有粗体】→ libass 用 regular, 粗体自己合成
#     · 片头标题卡 (merge-title-card.ts): CJK_FONT_CANDIDATES 第一个就是 NotoSansCJK-Regular.ttc
#   → 删掉两个 Serif (≈44MB 安装体积 / ≈20MB 压缩层), Sans Regular + Bold 保留 (粗体观感零变化)。
#   ⚠️ 路径 /usr/share/fonts/opentype/noto 是代码里写死的 (SUBTITLE_FONTS_DIR) ——
#     删文件可以, 但【不能换发行版/改字体目录】(Alpine 等方案的隐性成本就在这里)。
#
# ★ msg-20261217-002 备注（静态 ffmpeg 评估结果, 别再重复调研）:
#   Debian 的 ffmpeg 会因 libavdevice → libgl1 → mesa → libllvm15 拖进 ~490MB 安装体积 / ~138MB 压缩。
#   实测两个主流静态源 (2026-12-17):
#     · johnvansickle 7.0.2 static: 两个二进制 59MB 压缩 (很香), 但【没有 drawtext 滤镜】→ 片头标题卡会挂, 不可用
#     · BtbN n8.1 gpl static: 能力齐全 (drawtext ✓), 但两个二进制 gzip 后 = 138MB, 与 Debian 持平 → 无收益
#   ⇒ 本次只做字体瘦身 (镜像 379MB → 约 355MB)。真要再省 ~100MB, 得自编"只 enable 用到的 codec/filter"
#     的精简 ffmpeg 并发布成固定 digest 镜像, 属独立工程 (需字幕/片头回归), 不在本次范围。
# Same conditional mirror switch — saves 5-10 min on China builds by avoiding deb.debian.org
RUN if [ -n "$APT_MIRROR" ]; then \
      sed -i "s#https://deb.debian.org/debian#$APT_MIRROR/debian https://mirrors.aliyun.com/debian https://mirrors.cloud.tencent.com/debian#g" /etc/apt/sources.list.d/debian.sources ; \
    fi && \
    apt-get update && apt-get install -y --no-install-recommends ffmpeg sqlite3 \
    fontconfig fonts-noto-cjk \
    && rm -f /usr/share/fonts/opentype/noto/NotoSerifCJK-*.ttc \
    && fc-cache -f \
    && echo "--- noto cjk fonts (给 QA 核对 family name / 实际安装路径 / 瘦身后体积) ---" \
    && ls -la /usr/share/fonts/opentype/noto \
    && du -sh /usr/share/fonts/opentype/noto \
    && fc-list | grep -i 'noto sans cjk' | head -3 \
    && rm -rf /var/lib/apt/lists/* \
    && npm i -g tsx

# ★ msg-20261217-002 (piweb 修改): ffmpeg 能力闸门 —— 代码用到的编解码器/滤镜缺一个就【构建失败】。
#   为什么需要: 以前换 ffmpeg 源只能等运行时才发现 (字幕豆腐块 / 片头失败 / Unknown encoder),
#   而这里把 5 个硬依赖挡在构建期 (缺 drawtext = 片头卡挂; 缺 subtitles = 字幕挂; 缺 libx264/aac = 合成挂)。
#   注: 只测"在不在", 不测输出质量 (观感差异仍需一次人工回归)。
RUN set -eux; \
    ffmpeg -version | head -1; \
    ffmpeg -hide_banner -filters  2>/dev/null | grep -q 'drawtext'; \
    ffmpeg -hide_banner -filters  2>/dev/null | grep -q 'subtitles'; \
    ffmpeg -hide_banner -filters  2>/dev/null | grep -q 'thumbnail'; \
    ffmpeg -hide_banner -encoders 2>/dev/null | grep -q 'libx264'; \
    ffmpeg -hide_banner -encoders 2>/dev/null | grep -q ' aac '; \
    ffprobe -version | head -1; \
    echo "ffmpeg 能力检查通过 (drawtext/subtitles/thumbnail/libx264/aac + ffprobe)"

WORKDIR /app

# Pre-built node_modules (production only, native modules ready)
COPY --from=backend-build /app/backend/node_modules ./backend/node_modules
COPY backend/package.json backend/package-lock.json ./backend/

# Backend source
COPY backend/src ./backend/src
COPY backend/tsconfig.json ./backend/

# Migrations (manual SQL + .ts runner scripts) — production image needs these so users can run `docker exec ... sh -c "sqlite3 /app/data/huobao_drama.db < /app/backend/migrations/manual-*.sql"` directly without docker cp
COPY backend/migrations ./backend/migrations

# Frontend static output
COPY --from=frontend-build /app/frontend/.output/public ./frontend/dist

# Skills
COPY skills/ ./skills/

# Config
COPY configs/config.example.yaml ./configs/config.yaml

RUN mkdir -p data/static

# ★ msg-20261217-001 (piweb 修改): 构建版本标识放在【最后】—— 它下面没有任何一层了,
#   BUILD_ID 每个 commit 都变也不会让上面的重活 (apt/npm/字体) 缓存失效。
#   ★ 最终镜像的 ENV 不会从 stage1/2 继承 ⇒ 必须在 final stage 声明 (漏了 /health 会返回 dev)。
#   ★ CI 传: --build-arg BUILD_ID=<sha> --build-arg BUILD_TIME=<ISO>
ARG BUILD_ID=""
ARG BUILD_TIME=""
ENV BUILD_ID=$BUILD_ID
ENV BUILD_TIME=$BUILD_TIME

ENV NODE_ENV=production
ENV PORT=5679
# Sprint 10 fix: 容器 timezone 设 Asia/Shanghai, 让 new Date() / logTask* 输出本地时间
ENV TZ=Asia/Shanghai

EXPOSE 5679
VOLUME ["/app/data"]

CMD ["tsx", "backend/src/index.ts"]
