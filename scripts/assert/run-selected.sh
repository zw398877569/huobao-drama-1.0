#!/usr/bin/env bash
# ★ 断言台【本地快速跑法】（msg-20261213-001）
#   agent 本地只跑受影响的 1~3 个脚本，只读最后那行 JSON 汇总；
#   全量断言台交给 CI（.github/workflows/assert-suite.yml）。
#
#   用法:
#     scripts/assert/run-selected.sh assert-aspect-ratio assert-canonical-refs-and-labels-20261211-005
#     scripts/assert/run-selected.sh --all             # 全量（CI 用）
#     scripts/assert/run-selected.sh --all --verbose   # 全量 + 失败脚本全文
#     scripts/assert/run-selected.sh --list            # 列出全部断言脚本名
#     可加 --out <file> 把 JSON 汇总写到文件
#
#   ★ 不带参数 = 只打用法并退出（绝不默认跑全量）
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT/backend" || exit 2

if [ ! -x "$ROOT/backend/node_modules/.bin/tsx" ]; then
  echo "[run-selected] backend/node_modules/.bin/tsx 不存在 ⇒ 先在 backend 跑 npm install" >&2
  exit 2
fi

exec node "$ROOT/scripts/assert/runner.mjs" "$@"
