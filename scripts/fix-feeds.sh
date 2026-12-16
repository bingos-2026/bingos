#!/bin/sh
# feeds update 后固化改动（feeds/ 被 .gitignore 忽略，scripts/feeds update 会重置，故在此重新应用）
# 本地与 CI 共用：保证 feeds 拉回后仍维持「只保留 Bingo 主题」等定制
set -e

# 1) luci-light 集合依赖 bootstrap 主题，会把 bootstrap 拉回固件 —— 删掉依赖只留 Bingo
F=feeds/luci/collections/luci-light/Makefile
if [ -f "$F" ]; then
    sed -i '/+luci-theme-bootstrap/d' "$F"
    echo "fix-feeds: 已删除 luci-light 的 bootstrap 主题依赖"
fi

# 2) 后续其它 feeds 固化改动在此追加（如 openclash 菜单、第三方源等）

echo "fix-feeds: 完成"
