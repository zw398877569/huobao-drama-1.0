#!/usr/bin/env bash
# ★ msg-20261219-002 —— 孤儿素材扫描 (磁盘上有文件、但全库没有任何存活行引用它)
#
# 【口径 (用户 2026-12-19 拍板)】
#   孤儿 = 磁盘上有该文件 ∧ 全库没有任何存活行引用它
#   ★ 只被【已软删行】引用的文件默认【不删】(可能仍会被查看/恢复) ⇒ --include-deleted 才纳入, 且清单单列一类
#   ★ 只认 static/<子目录>/<文件名> 形态的本地路径; 外部 URL (https://…) 不算引用、也不是删除对象
#
# 【★ 为什么引用集合要扫全库所有列 (AC1 的核心防误删)】
#   2026-12-19 PM 实测踩过: grid-cells / uploads / temp 的路径存在 `local_path` 列
#   (列名不含 image/url/audio) ⇒ 任何「按列名 LIKE」的扫描都会漏 ⇒ 漏一列就把活着的文件当孤儿删掉。
#   ⇒ 本脚本【不按列名筛】: 把每张表的【每一个 text 列】都过一遍 (见 build_reference_sql)。
#
# 【用法】(在生产机 Intel 上跑; 脚本必须放在非 ~/Documents 的路径)
#   bash orphan-asset-sweep.sh                     # dry-run (默认, 只出清单不删)
#   bash orphan-asset-sweep.sh --apply             # 真正删除清单里的孤儿文件 (逐个删)
#   bash orphan-asset-sweep.sh --apply --include-deleted   # 连"只被软删行引用"的也删 (清单单列一类)
#   bash orphan-asset-sweep.sh --data-dir <dir> --db <db路径>
set -uo pipefail

DATA_DIR="${DATA_DIR:-$HOME/aicg1.0/data}"
DB_PATH=""
APPLY=0
INCLUDE_DELETED=0
REPORT_PATH=""

usage() {
  sed -n '2,22p' "$0" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) APPLY=1 ;;
    --include-deleted) INCLUDE_DELETED=1 ;;
    --data-dir) shift; DATA_DIR="${1:-}" ;;
    --db) shift; DB_PATH="${1:-}" ;;
    --report) shift; REPORT_PATH="${1:-}" ;;
    --help|-h) usage; exit 0 ;;
    *) echo "未知参数: $1" >&2; usage; exit 2 ;;
  esac
  shift
done

[ -n "$DATA_DIR" ] || { echo "数据目录为空" >&2; exit 2; }
[ -d "$DATA_DIR" ] || { echo "数据目录不存在: $DATA_DIR" >&2; exit 2; }
DATA_DIR_ABS="$(cd "$DATA_DIR" && pwd -P)"
STATIC_ROOT="$DATA_DIR_ABS/static"
[ -d "$STATIC_ROOT" ] || { echo "static 目录不存在: $STATIC_ROOT" >&2; exit 2; }
[ -n "$DB_PATH" ] || DB_PATH="$DATA_DIR_ABS/huobao_drama.db"
[ -f "$DB_PATH" ] || { echo "数据库不存在: $DB_PATH" >&2; exit 2; }
SQLITE="${SQLITE:-sqlite3}"

WORK="$(mktemp -d "${TMPDIR:-/tmp}/orphan-sweep.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT
LIVE_FILE="$WORK/live.txt"
DEAD_FILE="$WORK/dead.txt"
ALL_FILE="$WORK/all.txt"
CAND_FILE="$WORK/cand.txt"
ORPHAN_FILE="$WORK/orphan.txt"
DEADONLY_FILE="$WORK/deadonly.txt"
SIZE_FILE="$WORK/sizes.tsv"
DEAD_SIZE_FILE="$WORK/deadonly.tsv"

say() { printf '%s\n' "$*"; }

# ── 引用集合: 每张表的【每一个 text 列】都过一遍 (不按列名筛 ⇒ 漏不掉 local_path 这类列) ──
build_reference_sql() {
  local want_deleted="$1"   # 0 = 只要存活行; 1 = 只要已软删行
  local sql="" tbl cols deleted_col where_extra="" i=0
  while IFS= read -r tbl; do
    [ -n "$tbl" ] || continue
    # ★ 排除 sqlite 内部表
    case "$tbl" in sqlite_*) continue ;; esac
    cols="$($SQLITE -readonly -separator '|' "$DB_PATH" "SELECT name FROM pragma_table_info('$tbl') WHERE lower(type)='text';")"
    [ -n "$cols" ] || continue
    deleted_col="$($SQLITE -readonly "$DB_PATH" "SELECT COUNT(*) FROM pragma_table_info('$tbl') WHERE name='deleted_at';")"
    local select_list="" cond_list="" c
    while IFS= read -r c; do
      [ -n "$c" ] || continue
      select_list="${select_list:+$select_list, }\"$c\""
      cond_list="${cond_list:+$cond_list OR }\"$c\" LIKE '%static/%'"
    done <<< "$cols"
    [ -n "$select_list" ] || continue
    if [ "$deleted_col" = "1" ]; then
      if [ "$want_deleted" = "1" ]; then where_extra=" AND \"deleted_at\" IS NOT NULL"; else where_extra=" AND \"deleted_at\" IS NULL"; fi
    else
      where_extra=""
    fi
    i=$((i + 1))
    sql="${sql}SELECT $select_list FROM \"$tbl\" WHERE ($cond_list)$where_extra; "
  done < <($SQLITE -readonly "$DB_PATH" "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;")
  printf '%s' "$sql"
}

extract_static_paths() {
  # ★ 只取 static/… 形态的 token (外部 URL 不含 static/ ⇒ 自动排除)
  tr -d '"' | grep -oE 'static/[A-Za-z0-9._/-]+' | LC_ALL=C sort -u
}

build_reference_sql 0 > "$WORK/live.sql"
build_reference_sql 1 > "$WORK/dead.sql"
$SQLITE -readonly "$DB_PATH" < "$WORK/live.sql" 2>/dev/null | extract_static_paths > "$LIVE_FILE" || : > "$LIVE_FILE"
$SQLITE -readonly "$DB_PATH" < "$WORK/dead.sql" 2>/dev/null | extract_static_paths > "$DEAD_FILE" || : > "$DEAD_FILE"

# ★ 只被软删行引用的 = 软删引用集 减去 存活引用集 (两边都引用的算存活引用)
LC_ALL=C sort -u "$DEAD_FILE" > "$WORK/dead_u.txt"
LC_ALL=C sort -u "$LIVE_FILE" > "$WORK/live_u.txt"
comm -23 "$WORK/dead_u.txt" "$WORK/live_u.txt" > "$DEADONLY_FILE"

# ── 磁盘上的全部文件 (相对路径 static/<子目录>/<文件名>) ──
find "$STATIC_ROOT" -type f | sed "s|^$STATIC_ROOT/||" | sed 's|^|static/|' | LC_ALL=C sort > "$ALL_FILE"
# 没被存活行引用的
comm -23 "$ALL_FILE" "$WORK/live_u.txt" > "$CAND_FILE"
# 连软删行都没引用的 ⇒ 孤儿
comm -23 "$CAND_FILE" "$DEADONLY_FILE" > "$ORPHAN_FILE"

file_bytes() {
  local f="$1" b=""
  # ★ [piweb] msg-20261221-007: 取文件大小必须【跨平台 + 输出必须是纯数字】。
  #   旧写法先试 macOS 的 `stat -f '%z'`，但 GNU coreutils 的 `stat -f` 是 --file-system ——
  #   它【不报错退出】（错误写 stderr、文件系统信息写 stdout）⇒ `2>/dev/null || true` 把错误吞了，
  #   b 里拿到的是多行文件系统信息 ⇒ 后面的 $((orphan_bytes + bytes)) 直接把脚本打崩
  #   （CI 实测: `line 133: File: unbound variable`），本地 macOS 却正常。
  #   现在：先试 GNU 的 `stat -c %s`，拿到非纯数字再试 BSD/macOS 的 `stat -f %z`，最后兜底 0。
  b="$(stat -c '%s' "$f" 2>/dev/null || true)"
  case "$b" in
    ''|*[!0-9]*) b="$(stat -f '%z' "$f" 2>/dev/null || true)" ;;
  esac
  case "$b" in
    ''|*[!0-9]*) b=0 ;;
  esac
  printf '%s' "$b"
}

: > "$SIZE_FILE"
orphan_count=0; orphan_bytes=0
deadonly_count=0; deadonly_bytes=0; referenced_count=0
while IFS= read -r rel; do
  [ -n "$rel" ] || continue
  abs="$DATA_DIR_ABS/$rel"
  bytes="$(file_bytes "$abs")"
  sub="${rel#static/}"; sub="${sub%%/*}"; [ "$sub" = "$rel" ] && sub="(根)"
  printf '%s\t%s\t%s\n' "$rel" "$bytes" "$sub" >> "$SIZE_FILE"
  orphan_count=$((orphan_count + 1)); orphan_bytes=$((orphan_bytes + bytes))
done < "$ORPHAN_FILE"
: > "$DEAD_SIZE_FILE"
while IFS= read -r rel; do
  [ -n "$rel" ] || continue
  abs="$DATA_DIR_ABS/$rel"
  bytes="$(file_bytes "$abs")"
  deadonly_count=$((deadonly_count + 1)); deadonly_bytes=$((deadonly_bytes + bytes))
  printf '%s\t%s\n' "$rel" "$bytes" >> "$DEAD_SIZE_FILE"
done < "$DEADONLY_FILE"
referenced_count=$(( $(wc -l < "$ALL_FILE" | tr -d ' ') - orphan_count - deadonly_count ))

TS="$(date +%Y%m%d-%H%M%S)"
if [ -n "$REPORT_PATH" ]; then
  REPORT="$REPORT_PATH"
else
  REPORT_DIR="$DATA_DIR_ABS/maintenance"
  REPORT="$REPORT_DIR/orphan-sweep-$TS.txt"
  mkdir -p "$REPORT_DIR" 2>/dev/null || REPORT="$WORK/orphan-sweep-$TS.txt"
fi

{
  echo "# 孤儿素材扫描报告 (msg-20261219-002)"
  echo "时间: $(date '+%Y-%m-%d %H:%M:%S')   模式: $([ "$APPLY" = "1" ] && echo 'APPLY (真删)' || echo 'DRY-RUN (只报不删)')"
  echo "数据目录: $DATA_DIR_ABS   static: $STATIC_ROOT   db: $DB_PATH"
  echo "存活行引用: $referenced_count 个文件   孤儿: $orphan_count 个 / $((orphan_bytes / 1024 / 1024)) MB"
  echo "只被已软删行引用(默认不删): $deadonly_count 个 / $((deadonly_bytes / 1024 / 1024)) MB"
  echo ""
  echo "== 孤儿清单 (相对路径 / 字节 / 子目录) =="
  while IFS=$'\t' read -r rel bytes sub; do
    [ -n "$rel" ] || continue
    case "$rel" in
      static/*) printf '%s\t%s\t%s\n' "$rel" "$bytes" "$sub" ;;
    esac
  done < "$SIZE_FILE"
  echo ""
  echo "== 只被已软删行引用 (默认不删; --include-deleted 才纳入删除) =="
  while IFS=$'\t' read -r rel bytes; do
    [ -n "$rel" ] || continue
    printf '%s\t%s\n' "$rel" "$bytes"
  done < "$DEAD_SIZE_FILE"
} > "$REPORT"

say "== 孤儿素材扫描 (msg-20261219-002) =="
say "数据目录: $DATA_DIR_ABS"
say "数据库: $DB_PATH"
say "模式: $([ "$APPLY" = "1" ] && echo 'APPLY (真删)' || echo 'DRY-RUN (只报不删)')"
say "存活行引用: $referenced_count 个文件"
say "孤儿 (没有任何行引用): $orphan_count 个 / $((orphan_bytes / 1024 / 1024)) MB"
say "只被已软删行引用 (默认不删): $deadonly_count 个 / $((deadonly_bytes / 1024 / 1024)) MB"
say "预计可回收: $((orphan_bytes / 1024 / 1024)) MB (不含只被软删行引用的那部分)"
say "清单报告: $REPORT"
if [ "$APPLY" != "1" ]; then
  say "★ dry-run: 没有删任何文件。确认清单后再加 --apply 重跑。"
  exit 0
fi

# ── apply: 逐个文件删 (不做通配符/模糊匹配); 路径白名单: 只允许 static/ 之内 ──
deleted=0; skipped=0
delete_one() {
  local rel="$1" abs
  [ -n "$rel" ] || return
  case "$rel" in static/*) ;; *) skipped=$((skipped + 1)); return ;; esac
  abs="$DATA_DIR_ABS/$rel"
  case "$abs" in
    "$STATIC_ROOT"/*) ;;
    *) skipped=$((skipped + 1)); return ;;
  esac
  [ -f "$abs" ] || { skipped=$((skipped + 1)); return; }
  if rm -f "$abs"; then deleted=$((deleted + 1)); else skipped=$((skipped + 1)); fi
}
while IFS=$'\t' read -r rel bytes sub; do
  delete_one "$rel"
done < "$SIZE_FILE"
if [ "$INCLUDE_DELETED" = "1" ]; then
  while IFS=$'\t' read -r rel bytes; do
    delete_one "$rel"
  done < "$DEAD_SIZE_FILE"
fi
say "已删: $deleted 个   跳过: $skipped 个   清单: $REPORT"
