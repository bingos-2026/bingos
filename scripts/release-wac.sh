#!/bin/bash
# WAC 线打包入口——核心逻辑见 bingo-release-core.sh（LINE_SPECS 注册表驱动）
# 用法: scripts/release-wac.sh [型号] [--flash IP]
DIR="$(cd "$(dirname "$0")" && pwd)"
DEV="tenhot_wr3000k-v2"
if [ -n "${1:-}" ] && [ "${1:-}" != "--flash" ]; then DEV="$1"; shift; fi
exec "$DIR/bingo-release-core.sh" WAC "$DEV" "$@"
