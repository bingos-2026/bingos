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

# 1b) WAP 线拨号链裁剪（20261228 定案）：AP 不拨号，luci-light 去 luci-proto-ppp，
#     ppp/ppp-mod-pppoe/kmod-ppp 全家随 defconfig 退出
#     ⚠ 仅 WAP 分支生效——WAC/WR 是路由线，ppp 是真实功能，绝不剥
CUR=$(git branch --show-current 2>/dev/null || echo "")
case "$CUR" in
  *WAP*|*wap*)
    if [ -f "$F" ]; then
        sed -i '/+luci-proto-ppp/d' "$F"
        echo "fix-feeds: 已删除 luci-light 的 luci-proto-ppp 依赖"
    fi
    # WAP 出货不带应用市场前端（opkg 本体保留，仅去 LuCI 前端入口）
    FL=feeds/luci/collections/luci/Makefile
    if [ -f "$FL" ]; then
        sed -i '/+luci-app-package-manager/d' "$FL"
        echo "fix-feeds: 已删除 luci collection 的 luci-app-package-manager 依赖"
    fi
    ;;
esac

# 2) 后续其它 feeds 固化改动在此追加（如 openclash 菜单、第三方源等）

echo "fix-feeds: 完成"
