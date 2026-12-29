#!/usr/bin/env bash
# ★ install-compact-threshold-job.sh —— 装【压缩阈值自愈】排程（launchd）
#
# ★ 为什么必须有排程（msg-20260729-017 AC4）：
#   relay catalog（~/.codex/model-catalogs/relay-*.json）由 Codex++ 生成/维护，
#   它会把 auto_compact_token_limit 重写回 0.9 × context_window ⇒
#   只做一次修复没有意义（会被回写），必须能自愈。
#
# ★ 为什么要装到 ~/.codex/codex-ops/（而不是直接跑仓库里的脚本）：
#   launchd 起的进程没有「文稿」文件夹的 TCC 授权 ⇒ 读 ~/Documents 会 Operation not permitted
#   （2026-12-13 实测，com.aicg.quota-watchdog 同理）⇒ 装一份自包含副本到 TCC 友好的 ~/.codex 下。
#
# 用法：
#   bash scripts/codex-ops/install-compact-threshold-job.sh          # 安装 + 启用
#   bash scripts/codex-ops/install-compact-threshold-job.sh --uninstall
set -uo pipefail

LABEL="com.aicg.codex.compact-threshold"
PLIST="$HOME/Library/LaunchAgents/${LABEL}.plist"
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/fix-compact-threshold.mjs"
DEST_DIR="$HOME/.codex/codex-ops"
DEST="$DEST_DIR/fix-compact-threshold.mjs"
NODE="$(command -v node || echo /opt/homebrew/bin/node)"

if [ "${1:-}" = "--uninstall" ]; then
  launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
  rm -f "$PLIST"
  echo "已卸载 ${LABEL}（自愈副本保留在 $DEST）"
  exit 0
fi

mkdir -p "$DEST_DIR" "$HOME/Library/LaunchAgents"
cp "$SRC" "$DEST"
chmod +x "$DEST"

cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>${LABEL}</string>
    <!-- ★ 压缩阈值自愈（msg-20260729-017）：relay catalog 会被 Codex++ 回写
         ⇒ 每 10 分钟把 config.toml 顶层 model_auto_compact_token_limit 与 relay catalog 的
         per-model 阈值重新校准到 300000。自包含副本在 ~/.codex/codex-ops/（TCC 友好，不读 ~/Documents） -->
    <key>ProgramArguments</key>
    <array>
        <string>${NODE}</string>
        <string>${DEST}</string>
    </array>
    <key>StartInterval</key>
    <integer>600</integer>
    <key>RunAtLoad</key>
    <true/>
    <key>StandardOutPath</key>
    <string>${DEST_DIR}/compact-threshold.out.log</string>
    <key>StandardErrorPath</key>
    <string>${DEST_DIR}/compact-threshold.err.log</string>
    <key>EnvironmentVariables</key>
    <dict>
        <key>HOME</key>
        <string>${HOME}</string>
        <key>PATH</key>
        <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin</string>
    </dict>
</dict>
</plist>
PLIST_EOF

launchctl bootout "gui/$(id -u)/${LABEL}" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST" 2>&1 | head -3
launchctl enable "gui/$(id -u)/${LABEL}" 2>/dev/null || true
echo "已安装并启用 ${LABEL}（每 600s 自愈一次）"
echo "  自愈副本：$DEST"
echo "  plist：$PLIST"
echo "  卸载：bash scripts/codex-ops/install-compact-threshold-job.sh --uninstall"
