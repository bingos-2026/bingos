#!/bin/bash
# bingo-release.sh —— BingOS 分线发布总控（20261226 立项：双线多型号防错打包）
# 背景：luci-theme-bingo / wacd 等包名在 WAC/WAP 分支同名不同内容，部分重编会
#       命中另一线 ipk 缓存（r46/wap-theme 两次实锤）——本脚本强制全量三包编译
#       + ipk 变体解剖 + manifest 硬门禁，杜绝线错乱。
#
# 用法:
#   scripts/bingo-release.sh WAC [型号]            # 编译+打包，不刷机
#   scripts/bingo-release.sh WAP [型号] --flash IP # 编译+打包+刷机验证
#   scripts/bingo-release.sh WAC tenhot_wr3000k-v2
#
# 型号适配：在 MODELS 注册表加条目即可（分支名/目标/镜像路径模式/密码文件）。
set -e
cd "$(dirname "$0")/.."
TOPD=$(pwd)

# ── 产品线注册表 ───────────────────────────────────────────
# 20261226 用户定案四线：WAC=含无线的路由器+AC功能；WAP=无线AP；WR=无线路由器；GW=具备AC功能的有线网关路由器
# 格式: 线:主题变体串:装agent(1/0):装wacd(1/0):agent最低r:wacd最低r
# 20261222 定案版本前缀已由 Bingo_W* 迁至 BingOS_W*（bingo-pack.sh PREFIX 同步），
# 门禁正则与注册表须一致，否则提取到 BingOS_WAC 匹配不上旧 Bingo_WAC → 误报缓存互踩。
LINE_SPECS=(
  "WAC:theme=BingOS_WAC:agent=1:wacd=1:agent_min=24:wacd_min=66"
  "WAP:theme=BingOS_WAP:agent=1:wacd=0:agent_min=12:wacd_min=0"
  "WR:theme=BingOS_WR:agent=0:wacd=0:agent_min=0:wacd_min=0"
  "GW:theme=BingOS_GW:agent=0:wacd=1:agent_min=0:wacd_min=66"
)
spec() { for s in "${LINE_SPECS[@]}"; do [ "${s%%:*}" = "$1" ] && echo "$s" && return; done; }

# ── 型号注册表 ──────────────────────────────────────────────
# dev|分支基名(分支=基名_线)|target子目录
MODELS=(
  "tenhot_wr3000k-v2|WR3000K_V2_PADA|mediatek/filogic|tenhot_wr3000k-v2"
)
PASSWD_FILE="/home/trylong/work/nexus/product/WR3000K_V2/password"

LINE="${1:?用法: bingo-release.sh WAC|WAP|WR|GW [型号] [--flash IP]}"
DEV="${2:-tenhot_wr3000k-v2}"
FLASH_IP=""
[ "$3" = "--flash" ] && FLASH_IP="${4:?--flash 需要 IP}"

SPEC=$(spec "$LINE") || { echo "未知线: $LINE（支持: WAC WAP WR GW）"; exit 1; }
IFS=':' read -r _ THEME_VAR AGENT_ON WACD_ON AGENT_MIN WACD_MIN <<< "$SPEC"
THEME_VAR=${THEME_VAR#theme=}; AGENT_ON=${AGENT_ON#agent=}; WACD_ON=${WACD_ON#wacd=}
AGENT_MIN=${AGENT_MIN#agent_min=}; WACD_MIN=${WACD_MIN#wacd_min=}

MODEL_OK=""
for m in "${MODELS[@]}"; do
  IFS='|' read -r mdev mbase mtgt mdev2 <<< "$m"
  [ "$DEV" = "$mdev" ] && { BR_BASE=$mbase; TGT=$mtgt; MODEL_OK=1; break; }
done
[ -z "$MODEL_OK" ] && { echo "未知型号: $DEV（注册表: ${MODELS[*]%%|*}）"; exit 1; }
BRANCH="${BR_BASE}_${LINE}"
OTHER=""
case "$LINE" in
  WAC) OTHER=WR3000K_V2_PADA_WAP ;;
  WAP) OTHER=WR3000K_V2_PADA_WAC ;;
esac

case "$LINE" in
  WAC) PKGS="wacd wac-agent luci-theme-bingo" ;;
  WAP) PKGS="wac-agent luci-theme-bingo" ;;
  WR)  PKGS="luci-theme-bingo" ;;
  GW)  PKGS="wacd luci-theme-bingo" ;;
esac
IPKG=bin/packages/aarch64_cortex-a53/base
ROOTD=build_dir/target-aarch64_cortex-a53_musl/root-mediatek
FAIL=0
ok(){  echo "  ✓ $1"; }
bad(){ echo "  ✗ $1 —— 禁止发布"; FAIL=1; }

echo "=== BingOS 发布 [$LINE / $DEV] ==="

# ── 1. 分支与工作区 ────────────────────────────────────────
git checkout -- .bingo-pack-stamp package/luci-theme-bingo/htdocs/luci-static/resources/bingo/common.js .config 2>/dev/null || true
CUR=$(git branch --show-current)
[ "$CUR" = "$BRANCH" ] || git checkout "$BRANCH" 2>&1 | tail -1
CUR=$(git branch --show-current)
[ "$CUR" = "$BRANCH" ] && ok "分支=$CUR" || bad "分支=$CUR 应为 $BRANCH"
DIRTY=$(git status -s | grep -v '^??' | grep -v bingo-pack-stamp | head -3)
[ -z "$DIRTY" ] && ok "工作区干净" || bad "未提交修改: $DIRTY"
# 其它线的分支不得有未推提交误带（提示性）
[ "$LINE" = WAC ] && OTHER_AHEAD=$(git rev-list --count bingos/$OTHER..$OTHER 2>/dev/null || echo "?") && \
  echo "  ℹ 其它线 $OTHER 未推提交: $OTHER_AHEAD"

# ── 1b. 标准化 .config（每线独立维护，防手工残留）──────────
CFG=scripts/configs/$DEV-$LINE.config
[ -f "$CFG" ] || { echo "缺标准 config: $CFG（先从对应分支导出）"; exit 1; }
# 以分支 git 内 .config 刷新归档（保持归档=分支现状），再从归档恢复构建树
git show "$BRANCH":.config > "$CFG"
cp "$CFG" .config
make defconfig > /dev/null 2>&1
# 归档自动同步（.config 已入 commit 而归档未跟时,此处自动 commit 防脏检查拦死——P3 实锤）
if ! git diff --quiet "$CFG" 2>/dev/null; then
  git add "$CFG" && git commit -m "release: 同步$LINE归档config(自动跟分支.config)" >/dev/null && ok "归档已自动同步: $CFG"
fi
ok "标准化 .config=$CFG ($(wc -l < $CFG) 行)"
# r177b：跨线共享 build_dir 预判（20261228 WAP 裁剪实锤——vermagic/包集随线变，切线后
# 旧 kmod ipk 失配、被 clean 的包缺失，package/install Error 255）。每线记"上次成功构建
# 的 config 哈希"，与本线不一致（跨线切换或 config 变更）→ 自动先 make -j4 再往下走。
PB=.release-prebuild/$LINE.hash
mkdir -p .release-prebuild
CUR=$(sha256sum "$CFG" | cut -d' ' -f1)
if [ "$(cat $PB 2>/dev/null)" != "$CUR" ]; then
  echo "  ℹ config 与上次成功构建不一致（切线/config变更），自动全量预编 make -j4 …"
  make -j4 > /tmp/release-prebuild-$LINE.log 2>&1 || { echo "  ✗ 预编失败，看 /tmp/release-prebuild-$LINE.log"; exit 2; }
  ok "预编完成"
fi
# config 层面线校验
case "$LINE" in
  WAC) grep -q 'CONFIG_PACKAGE_wacd=y' .config && ok "config 含 wacd" || bad "WAC config 缺 wacd" ;;
  WAP|WR) grep -q 'CONFIG_PACKAGE_wacd=y' .config && bad "$LINE config 不应含 wacd" || ok "$LINE config 无 wacd ✓" ;;
  GW) grep -q 'CONFIG_PACKAGE_wacd=y' .config && ok "config 含 wacd" || bad "GW config 缺 wacd" ;;
esac

# ── 2. 三包全量编译（防 ipk 缓存互踩——铁律）───────────────
echo "== 全量编译（$PKGS，含另一线同名包做缓存覆盖对冲）=="
CLEAN=""; COMPILE=""
for p in $PKGS; do CLEAN="$CLEAN package/$p/clean"; COMPILE="$COMPILE package/$p/compile"; done
# 对冲：把另一线的同名包也 clean+compile 一遍，保证缓存里没有上一线残留
if [ "$WACD_ON" = 1 ]; then OTHER_PKGS="luci-theme-bingo"; else OTHER_PKGS=""; fi
for p in $OTHER_PKGS; do CLEAN="$CLEAN package/$p/clean"; done
# 主题 build_dir 强制清理（防 build_dir 陈旧串打进 ipk——r165 陈旧串实锤）
rm -rf build_dir/target-aarch64_cortex-a53_musl/luci-theme-bingo
# 注意：同分支下同名包只此一份——真正的对冲是下面第 4 步 ipk 解剖门禁
make $CLEAN $COMPILE -j4 > /tmp/release-build.log 2>&1 || { echo "编译失败，见 /tmp/release-build.log"; exit 1; }
ok "三包编译完成"

# ── 3. rootfs 重装 + 整机 ─────────────────────────────────
scripts/bingo-pack.sh --no-build > /tmp/release-pack.log 2>&1
rm -rf $ROOTD
make package/install V=s >> /tmp/release-build.log 2>&1
make package/index   V=s >> /tmp/release-build.log 2>&1
make target/install  V=s >> /tmp/release-build.log 2>&1
ok "rootfs 重装 + 整机编译"

# ── 4. manifest 硬门禁 ────────────────────────────────────
MF=$(ls bin/targets/$TGT/*.manifest -t | head -1)
WACD_R=$(grep -oE '^wacd - 0\.1-r[0-9]+' "$MF" | grep -oE 'r[0-9]+$' || true)
case "$LINE" in
  WAC|GW)
    grep -q '^wacd ' "$MF" && ok "manifest 含 wacd ($WACD_R)" || bad "$LINE 镜像缺 wacd"
    [ "${WACD_R#r}" -ge "$WACD_MIN" ] 2>/dev/null && ok "wacd≥$WACD_MIN" || bad "wacd=$WACD_R <$WACD_MIN（缓存互踩！）"
    ;;
  WAP|WR)
    grep -q '^wacd ' "$MF" && bad "$LINE 镜像不应含 wacd" || ok "$LINE 无 wacd ✓"
    ;;
esac
case "$LINE" in
  WAC|WAP)
    grep -q '^wac-agent ' "$MF" && ok "manifest 含 wac-agent" || bad "缺 wac-agent"
    A_R=$(grep -oE '^wac-agent - 0\.1-r[0-9]+' "$MF" | grep -oE 'r[0-9]+$' || true)
    [ "${A_R#r}" -ge "$AGENT_MIN" ] 2>/dev/null && ok "agent≥$AGENT_MIN" || bad "agent=$A_R <$AGENT_MIN"
    ;;
  WR|GW) grep -q '^wac-agent ' "$MF" && bad "$LINE 镜像不应含 wac-agent" || ok "$LINE 无 wac-agent ✓" ;;
esac
grep -q '^luci-theme-bingo - 1\.0\.21-r' "$MF" && ok "主题版本 r 格式 ✓" || bad "主题版本异常"

# ── 5. ipk 变体解剖（主题串+出厂 config）──────────────────
CHK=$(mktemp -d)
IPKT=$(ls -t $IPKG/luci-theme-bingo_*.ipk | head -1)
tar xzf "$IPKT" -C "$CHK" 2>/dev/null || tar xf "$IPKT" -C "$CHK"
mkdir -p "$CHK/d" && tar xzf "$CHK/data.tar.gz" -C "$CHK/d" 2>/dev/null || tar xf "$CHK/data.tar.gz" -C "$CHK/d"
VAR=$(grep -raoE 'BingOS_W[A-Z]+-[V0-9a-z.-]+' "$CHK/d" 2>/dev/null | head -1)
case "$LINE" in
  WAC|WAP)
    echo "$VAR" | grep -q "$THEME_VAR" && ok "主题变体=$THEME_VAR ($VAR)" || bad "主题变体错: $VAR（应为 $THEME_VAR——缓存互踩！）" ;;
  WR|GW) echo "  ℹ 主题变体 $VAR（$LINE 线变体分支待建时以 ${THEME_VAR} 为准）" ;;
esac
if [ "$WACD_ON" = 1 ]; then
  rm -rf $CHK && mkdir -p $CHK && tar xzf $(ls -t $IPKG/wacd_*.ipk | head -1) -C $CHK 2>/dev/null || tar xf $(ls -t $IPKG/wacd_*.ipk | head -1) -C $CHK
  mkdir -p $CHK/d && tar xzf $CHK/data.tar.gz -C $CHK/d 2>/dev/null || tar xf $CHK/data.tar.gz -C $CHK/d
  grep -aq "option enabled '1'" $CHK/d/etc/config/wacd && ok "wacd 出厂 config enabled=1" || bad "wacd config enabled≠1（出厂数据缺失）"
  [ -f $CHK/d/usr/sbin/wacd ] && ok "wacd 二进制在 ipk 内" || bad "ipk 缺 wacd 二进制"
fi
rm -rf $CHK

[ "$FAIL" = 1 ] && { echo "=== 门禁红灯，中止 ==="; exit 1; }

# ── 6. 打包出镜像 ─────────────────────────────────────────
DISTRIB_TS=$(grep DISTRIB_DESCRIPTION $ROOTD/etc/openwrt_release | grep -oE 'V[0-9]+')
scripts/bingo-pack.sh --pack-only ${DISTRIB_TS#V} "$DEV" > /tmp/release-pack2.log 2>&1
FW=$(ls -t bin/targets/$TGT/bingos/*${LINE}*${DISTRIB_TS}*sysupgrade*.bin | head -1)
MD5=$(md5sum "$FW" | cut -d' ' -f1)
ok "镜像: $(basename $FW)"
echo "  md5=$MD5"
grep DISTRIB_DESCRIPTION $ROOTD/etc/openwrt_release

[ "$FAIL" = 1 ] && { echo "=== 门禁红灯，中止 ==="; exit 1; }
echo "=== 发布包完成 [$LINE $DISTRIB_TS] ==="
mkdir -p .release-prebuild && sha256sum "$CFG" | cut -d' ' -f1 > ".release-prebuild/$LINE.hash"  # 记录成功构建哈希（预判门禁用）

# ── 7. 可选刷机验证 ───────────────────────────────────────
if [ -n "$FLASH_IP" ]; then
  [ -f "$PASSWD_FILE" ] || { echo "缺密码文件 $PASSWD_FILE"; exit 1; }
  export SSHPASS=$(cat "$PASSWD_FILE")
  echo "== 刷机 $FLASH_IP =="
  cat "$FW" | timeout 60 sshpass -e ssh -o StrictHostKeyChecking=no root@$FLASH_IP "cat > /tmp/fw.bin && md5sum /tmp/fw.bin" | grep -q "$MD5" && ok "传输 md5 对拍" || { echo "md5 不对拍，中止"; exit 1; }
  timeout 30 sshpass -e ssh -o StrictHostKeyChecking=no root@$FLASH_IP "sysupgrade -n /tmp/fw.bin" >/dev/null 2>&1 || true
  sleep 110
  for i in $(seq 1 14); do ping -c1 -W2 $FLASH_IP >/dev/null 2>&1 && break; sleep 12; done
  ssh-keygen -R $FLASH_IP >/dev/null 2>&1; sleep 8
  timeout 40 sshpass -e ssh -o StrictHostKeyChecking=no root@$FLASH_IP "grep DISTRIB_DESCRIPTION /etc/openwrt_release; opkg list-installed | grep -E '^(wacd|wac-agent|luci-theme-bingo) '; ls /etc/uci-defaults/ | wc -l" && ok "刷机回核完成" || echo "⚠ 回核失败，人工检查"
  echo "注意：出厂态 LAN 为默认网段（DHCP/出厂静态），请按现场拓扑确认设备新地址。"
fi
