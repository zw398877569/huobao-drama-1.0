#!/usr/bin/env bash
# ★ msg-20261219-001 —— 生产机数据目录清理 (flow-logs 保留期 + llm-debug 保留期)
#
# 【口径 (用户 2026-12-19 拍板)】
#   ① flow-logs 保留 15 天 (更早的整目录删掉)
#   ② llm-debug-* 只留 7 天 (含今天)
#   ③ 静态素材不在本脚本范围 (删剧集/删集时由代码连带清)
#
# 【用法】
#   bash cleanup-data-dir.sh                       # dry-run (默认, 只报不删)
#   bash cleanup-data-dir.sh --data-dir <dir>     # 指定数据目录 (默认 $DATA_DIR 或 ~/aicg1.0/data)
#   bash cleanup-data-dir.sh --apply              # ★ 真正执行 (先跑一次 dry-run 看影响面)
#
# ★ 安全: ① 默认 dry-run ② 只在数据目录内操作 (路径白名单; 越界即拒) ③ 只删"按判定必然过期"的
#   —— 不做模糊匹配删除。★ 本脚本在【生产机 (Intel)】上跑 ⇒ 不要放到 ~/Documents 下
#   (非交互 shell / launchd 读那里会 Operation not permitted)。
set -uo pipefail

FLOW_LOG_KEEP_DAYS="${FLOW_LOG_KEEP_DAYS:-15}"
LLM_DEBUG_KEEP_DAYS="${LLM_DEBUG_KEEP_DAYS:-7}"
DATA_DIR="${DATA_DIR:-$HOME/aicg1.0/data}"
APPLY=0

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1 ;;
    --data-dir)
      shift
      DATA_DIR="${1:-}"
      ;;
    --help|-h) usage; exit 0 ;;
    *) echo "未知参数: $1" >&2; usage; exit 2 ;;
  esac
  shift
done

[ -n "$DATA_DIR" ] || { echo "数据目录为空" >&2; exit 2; }
if [ ! -d "$DATA_DIR" ]; then
  echo "数据目录不存在: $DATA_DIR" >&2
  exit 2
fi
DATA_DIR_ABS="$(cd "$DATA_DIR" && pwd -P)"

say() { printf '%s\n' "$*"; }

# ★ 路径白名单: 目标必须在数据目录之内 (物理路径, 防 .. 逃逸)
inside_data_dir() {
  local target="$1" dir
  dir="$(dirname "$target")"
  if [ ! -d "$dir" ]; then return 1; fi
  local phys
  phys="$(cd "$dir" && pwd -P)/$(basename "$target")"
  case "$phys" in
    "$DATA_DIR_ABS"/*) return 0 ;;
    *) return 1 ;;
  esac
}

# ★ 归一到【当天 00:00:00】: BSD date 的 -f 只替换格式里出现的字段 ⇒ 不给时分秒的话它会沿用【当前时分秒】
#   ⇒ 两个日期相减会在整点边界少 1 天 (2026-12-19 实测: 15 天前的那天被算成 14 天)
epoch_of() {
  local d="$1" e="" mid=""
  mid="$(date -j -f "%Y-%m-%d" "$d" "+%Y-%m-%d 00:00:00" 2>/dev/null || true)"
  if [ -n "$mid" ]; then
    e="$(date -j -f "%Y-%m-%d %H:%M:%S" "$mid" +%s 2>/dev/null || true)"
  fi
  if [ -z "$e" ]; then e="$(date -d "$d 00:00:00" +%s 2>/dev/null || true)"; fi
  printf '%s' "$e"
}

TODAY="$(date +%Y-%m-%d)"
TODAY_EPOCH="$(epoch_of "$TODAY")"

age_days() {
  local d="$1" e
  e="$(epoch_of "$d")"
  if [ -z "$e" ] || [ -z "$TODAY_EPOCH" ]; then printf 'NA'; return; fi
  printf '%d' $(( (TODAY_EPOCH - e) / 86400 ))
}

size_kb() {
  local p="$1"
  du -sk "$p" 2>/dev/null | awk '{print $1}' || echo 0
}

FLOW_DIR="$DATA_DIR_ABS/flow-logs"
flow_dirs=0
flow_bytes=0
llm_files=0
llm_bytes=0
legacy=""

say "== 数据目录清理 (msg-20261219-001) =="
say "数据目录: $DATA_DIR_ABS"
say "今天: $TODAY   模式: $([ "$APPLY" = "1" ] && echo 'APPLY (真删)' || echo 'DRY-RUN (只报不删)')"
say ""

# ── ① flow-logs: 日期目录保留 15 天 ──
if [ -d "$FLOW_DIR" ]; then
  for d in "$FLOW_DIR"/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]; do
    [ -d "$d" ] || continue
    name="$(basename "$d")"
    age="$(age_days "$name")"
    [ "$age" = "NA" ] && continue
    [ "$age" -ge "$FLOW_LOG_KEEP_DAYS" ] || continue
    if ! inside_data_dir "$d"; then
      say "  跳过(越界): $d"
      continue
    fi
    kb="$(size_kb "$d")"
    say "  过期 flow-logs 目录: $name ($age 天前, ${kb} KB)"
    flow_dirs=$((flow_dirs + 1))
    flow_bytes=$((flow_bytes + kb * 1024))
    if [ "$APPLY" = "1" ]; then rm -rf "$d" || say "  ★ 删除失败: $d"; fi
  done
fi
say "flow-logs: 将删 $flow_dirs 个目录 / $((flow_bytes / 1024 / 1024)) MB"
say ""

# ── ② llm-debug-*: dated 文件只留 7 天 ──
for f in "$DATA_DIR_ABS"/llm-debug-*.log; do
  [ -f "$f" ] || continue
  base="$(basename "$f")"
  dated="$(printf '%s' "$base" | sed -nE 's/^llm-debug-.*\.([0-9]{4}-[0-9]{2}-[0-9]{2})\.log$/\1/p')"
  if [ -z "$dated" ]; then
    # ★ 遗留的【无日期】文件 (旧代码写的单文件): 只报不删 ——
    #   旧进程还持有 fd 时外部删了也释放不了空间 (POSIX: 写入继续落进被删的 inode) ⇒ 留给用户重启后端后处理
    legacy="$legacy $base"
    continue
  fi
  age="$(age_days "$dated")"
  [ "$age" = "NA" ] && continue
  [ "$age" -ge "$LLM_DEBUG_KEEP_DAYS" ] || continue
  if ! inside_data_dir "$f"; then
    say "  跳过(越界): $f"
    continue
  fi
  kb="$(size_kb "$f")"
  say "  过期 llm-debug 文件: $base ($age 天前, ${kb} KB)"
  llm_files=$((llm_files + 1))
  llm_bytes=$((llm_bytes + kb * 1024))
  if [ "$APPLY" = "1" ]; then rm -f "$f" || say "  ★ 删除失败: $f"; fi
done
say "llm-debug: 将删 $llm_files 个文件 / $((llm_bytes / 1024 / 1024)) MB"
if [ -n "$legacy" ]; then
  say "遗留的【无日期】llm-debug 文件 (只报不删, 需重启后端释放 fd 后再删):$legacy"
fi
say ""
say "合计: 将删 $((flow_dirs + llm_files)) 项 / $(((flow_bytes + llm_bytes) / 1024 / 1024)) MB"
if [ "$APPLY" != "1" ]; then
  say "★ 这是 dry-run: 什么也没删。确认影响面后再加 --apply 重跑。"
fi
