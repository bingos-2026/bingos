#!/bin/sh
# BingOS 整机出包脚本（20261207 用户定案）
# 固件版本名：BingOS_WR_V<yyyyMMddHHmm>（X=年月日时分，12 位，打包时间）
# 生效位置（同源，改 /etc/openwrt_release 一处即全同步）：
#   1) 主题总览-路由器状态卡（home.js ← ubus system board release.description）
#   2) 系统-状态页固件版本行（status/include/10_system.js，同源）
#   3) 镜像文件名 BingOS_WR_V<时间>-<设备名>-factory/sysupgrade.bin
# 用法：
#   scripts/bingo-pack.sh            # 写版本 + 重编 base-files + 全量编译 + 改名拷贝
#   scripts/bingo-pack.sh --no-build # 只写版本 + 重编 base-files（不跑整机编译/拷贝）
#   scripts/bingo-pack.sh --pack-only <时间戳>  # 只拷贝改名（配上次构建用，一般不用）
# 注：版本写入临时生效（打包后还原模板），构建树 git 不留 diff（build_dir root.*
#     不可 rm——还原只改 files/ 模板，不影响已编好的 rootfs）。

set -e
TOPD=$(cd "$(dirname "$0")/.." && pwd)
cd "$TOPD"

# 参数：<mode> [dev] 或 <dev> —— dev=机型（tenhot_wr3000k-v2）；--pack-only 时 dev 为第 3 参
case "$1" in
    tenhot_wr3000k-v2) MODE=""; DEV="$1" ;;
    *) MODE="$1"; if [ "$MODE" = "--pack-only" ]; then DEV="$3"; else DEV="$2"; fi ;;
esac
DEV=${DEV:-tenhot_wr3000k-v2}
# 版本名前缀按产品线分支判定（20261222 用户定案）：WAC 线分支 → BingOS_WAC，其余 → BingOS_WR；
# 可用环境变量 BINGO_PREFIX 显式覆盖
BRANCH=$(git rev-parse --abbrev-ref HEAD 2>/dev/null || echo "")
case "$BRANCH" in
    *WAC*) PREFIX=BingOS_WAC ;;
    *WAP*) PREFIX=BingOS_WAP ;;
    *) PREFIX=${BINGO_PREFIX:-BingOS_WR} ;;
esac
case "$DEV" in
    tenhot_wr3000k-v2)  TGTDIR=mediatek/filogic; IMGS="*mediatek-filogic-$DEV-squashfs-sysupgrade.bin *mediatek-filogic-$DEV-squashfs-factory.bin *mediatek-filogic-$DEV-initramfs-kernel.bin" ;;
    *) echo "未知机型: $DEV"; exit 1 ;;
esac
STAMP_FILE="$TOPD/.bingo-pack-stamp"

# 时间戳：三步共用一个，保证页面版本 == 镜像名
if [ "$MODE" = "--pack-only" ]; then
    T=$2
else
    T=$(date +%Y%m%d%H%M)
    echo "$T" > "$STAMP_FILE"
fi
echo "==> ${PREFIX}_V$T"

REL=package/base-files/files/etc/openwrt_release

if [ "$MODE" != "--pack-only" ]; then
    # 1) 写版本：DISTRIB_DESCRIPTION 定为字面版本号（无 % 占位符，VERSION_SED_SCRIPT 原样保留）
    sed -i "s#^DISTRIB_DESCRIPTION=.*#DISTRIB_DESCRIPTION='${PREFIX}_V$T'#" "$REL"
    grep DISTRIB_DESCRIPTION "$REL"

    # 1b) banner 版本行同步为 ${PREFIX}_V$T（SSH/串口登录横幅）
    sed -i "s#^ BingOS_.*_V.*# ${PREFIX}_V$T#" package/base-files/files/etc/banner

    # 1c) os-release 的 OPENWRT_RELEASE 同步（ubus system board → 页面固件版本真正源头）
    sed -i "s#^OPENWRT_RELEASE=.*#OPENWRT_RELEASE=\"${PREFIX}_V$T\"#" package/base-files/files/usr/lib/os-release

    # 1d) 主题打包版本 Bingo_V<yyyyMMddHHMM> 注入 common.js（总览页「主题版本」行）
    sed -i "s#^const BUILD = 'Bingo_V0';#const BUILD = 'Bingo_V$T';#" \
        package/luci-theme-bingo/htdocs/luci-static/resources/bingo/common.js
    # 1e) 主题展示版本 THEME_VER 同步 PKG_RELEASE（根治 r115 硬编码历次 bump 脱链；
    #     luci.mk 自带 Build/Compile 会覆盖 Makefile 内注入，故在这里做）
    _REL=$(sed -n 's/^PKG_RELEASE:=//p' package/luci-theme-bingo/Makefile)
    _PV=$(sed -n 's/^PKG_VERSION:=//p' package/luci-theme-bingo/Makefile)
    sed -i "s#^const THEME_VER = '[^']*';#const THEME_VER = '${PREFIX}-V${_PV}-r${_REL}';#" \
        package/luci-theme-bingo/htdocs/luci-static/resources/bingo/common.js

    # 2) 强制重编 base-files（clean compile；勿 rm build_dir root.*）
    echo "==> 重编 base-files"
    make package/base-files/clean package/base-files/compile -j$(nproc)

    # 3) 整机编译（可跳过）
    if [ "$MODE" != "--no-build" ]; then
        echo "==> 整机编译（增量）"
        make -j$(nproc)
    fi

    # 4) 还原模板（git 不留 diff；已编好的 rootfs/镜像不受影响）
    sed -i "s#^DISTRIB_DESCRIPTION=.*#DISTRIB_DESCRIPTION='%D %V %C'#" "$REL"
    sed -i "s#^ BingOS_.*_V.*# ${PREFIX}_V0#" package/base-files/files/etc/banner
    sed -i "s#^OPENWRT_RELEASE=.*#OPENWRT_RELEASE=\"${PREFIX}_V0\"#" package/base-files/files/usr/lib/os-release
    sed -i "s#^const BUILD = 'Bingo_V.*';#const BUILD = 'Bingo_V0';#" \
        package/luci-theme-bingo/htdocs/luci-static/resources/bingo/common.js
fi

# 5) 镜像改名拷贝（只出当前产品镜像）
OUT=$TOPD/bin/targets/$TGTDIR
if [ -d "$OUT" ] && [ "$MODE" != "--no-build" ]; then
    DEST=$TOPD/bin/targets/$TGTDIR/bingos
    mkdir -p "$DEST"
    for pat in $IMGS; do
        # VERSIONOPT 开启后镜像名带版本号前缀（immortalwrt-<ver>-<hash>-mediatek-...），
        # 用 glob 匹配并按 mtime 取最新，避免拷到残留的旧名镜像（20261216 实测坑）
        f=$(ls -t "$OUT"/$pat 2>/dev/null | head -1)
        [ -n "$f" ] && [ -e "$f" ] || continue
        base=$(basename "$f")
        kind=$(echo "$base" | grep -q factory && echo factory || { echo "$base" | grep -q initramfs && echo initramfs || echo sysupgrade; })
        cp -f "$f" "$DEST/${PREFIX}_V$T-$DEV-$kind.bin"
        echo "    $DEST/${PREFIX}_V$T-$DEV-$kind.bin"
    done
fi
echo "==> 完成"
