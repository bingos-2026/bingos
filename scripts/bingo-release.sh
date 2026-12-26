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

# ── 型号注册表 ──────────────────────────────────────────────
# dev|WAC分支|WAP分支|target子目录|设备名(dev)
MODELS=(
  "tenhot_wr3000k-v2|WR3000K_V2_PADA_WAC|WR3000K_V2_PADA_WAP|mediatek/filogic|tenhot_wr3000k-v2"
)
PASSWD_FILE="/home/trylong/work/nexus/product/WR3000K_V2/password"

LINE="${1:?用法: bingo-release.sh WAC|WAP [型号] [--flash IP]}"
DEV="${2:-tenhot_wr3000k-v2}"
FLASH_IP=""
[ "$3" = "--flash" ] && FLASH_IP="${4:?--flash 需要 IP}"

# 解析型号
MODEL_OK=""
for m in "${MODELS[@]}"; do
  IFS='|' read -r mdev mWAC mWAP mtgt mdev2 <<< "$m"
  [ "$DEV" = "$mdev" ] && { BR_WAC=$mWAC; BR_WAP=$mWAP; TGT=$mtgt; MODEL_OK=1; break; }
done
[ -z "$MODEL_OK" ] && { echo "未知型号: $DEV（注册表: ${MODELS[*]%%|*}）"; exit 1; }

case "$LINE" in
  WAC) BRANCH=$BR_WAC; OTHER=$BR_WAP; PKGS="wacd wac-agent luci-theme-bingo" ;;
  WAP) BRANCH=$BR_WAP; OTHER=$BR_WAC; PKGS="wac-agent luci-theme-bingo" ;; # WAP 线不装 wacd
  *)   echo "线必须是 WAC 或 WAP"; exit 1 ;;
esac
IPKG=bin/packages/aarch64_cortex-a53/base
ROOTD=build_dir/target-aarch64_cortex-a53_musl/root-mediatek
FAIL=0
ok(){  echo "  ✓ $1"; }
bad(){ echo "  ✗ $1 —— 禁止发布"; FAIL=1; }

echo "=== BingOS 发布 [$LINE / $DEV] ==="

# ── 1. 分支与工作区 ────────────────────────────────────────
git checkout -- .bingo-pack-stamp package/luci-theme-bingo/htdocs/luci-static/resources/bingo/common.js 2>/dev/null || true
CUR=$(git branch --show-current)
[ "$CUR" = "$BRANCH" ] || git checkout "$BRANCH" 2>&1 | tail -1
CUR=$(git branch --show-current)
[ "$CUR" = "$BRANCH" ] && ok "分支=$CUR" || bad "分支=$CUR 应为 $BRANCH"
DIRTY=$(git status -s | grep -v '^??' | grep -v bingo-pack-stamp | head -3)
[ -z "$DIRTY" ] && ok "工作区干净" || bad "未提交修改: $DIRTY"
# 其它线的分支不得有未推提交误带（提示性）
[ "$LINE" = WAC ] && OTHER_AHEAD=$(git rev-list --count bingos/$OTHER..$OTHER 2>/dev/null || echo "?") && \
  echo "  ℹ 其它线 $OTHER 未推提交: $OTHER_AHEAD"

# ── 2. 三包全量编译（防 ipk 缓存互踩——铁律）───────────────
echo "== 全量编译（$PKGS，含另一线同名包做缓存覆盖对冲）=="
CLEAN=""; COMPILE=""
for p in $PKGS; do CLEAN="$CLEAN package/$p/clean"; COMPILE="$COMPILE package/$p/compile"; done
# 对冲：把另一线的同名包也 clean+compile 一遍，保证缓存里没有上一线残留
if [ "$LINE" = WAC ]; then OTHER_PKGS="luci-theme-bingo"; else OTHER_PKGS=""; fi
for p in $OTHER_PKGS; do CLEAN="$CLEAN package/$p/clean"; done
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
grep -qE '^wacd 0\.1-r6[0-9]' "$MF" && WACD_R=$(grep -oE '^wacd 0\.1-r[0-9]+' "$MF" | grep -oE 'r[0-9]+$')
case "$LINE" in
  WAC)
    grep -q '^wacd ' "$MF" && ok "manifest 含 wacd ($WACD_R)" || bad "WAC 镜像缺 wacd"
    [ "${WACD_R#r}" -ge 66 ] 2>/dev/null && ok "wacd 版本≥r66" || bad "wacd 版本=$WACD_R <r66（缓存互踩！）"
    grep -q '^wac-agent ' "$MF" && ok "manifest 含 wac-agent" || bad "缺 wac-agent"
    A_R=$(grep -oE '^wac-agent 0\.1-r[0-9]+' "$MF" | grep -oE 'r[0-9]+$')
    [ "${A_R#r}" -ge 24 ] 2>/dev/null && ok "agent≥r24" || bad "agent=$A_R <r24"
    grep -q '^luci-theme-bingo ' "$MF" && ok "manifest 含主题" || bad "缺主题"
    ;;
  WAP)
    grep -q '^wacd ' "$MF" && bad "WAP 镜像不应含 wacd" || ok "WAP 无 wacd ✓"
    grep -q '^wac-agent ' "$MF" && ok "manifest 含 wac-agent" || bad "缺 wac-agent"
    A_R=$(grep -oE '^wac-agent 0\.1-r[0-9]+' "$MF" | grep -oE 'r[0-9]+$')
    [ "${A_R#r}" -ge 12 ] 2>/dev/null && ok "agent≥r12" || bad "agent=$A_R <r12"
    ;;
esac
grep -q '^luci-theme-bingo 1\.0\.21-r' "$MF" && ok "主题版本 r 格式 ✓" || bad "主题版本异常"

# ── 5. ipk 变体解剖（主题串+出厂 config）──────────────────
CHK=$(mktemp -d)
IPKT=$(ls -t $IPKG/luci-theme-bingo_*.ipk | head -1)
tar xzf "$IPKT" -C "$CHK" 2>/dev/null || tar xf "$IPKT" -C "$CHK"
VAR=$(grep -raoE 'Bingo_W[A-Z]+-r[0-9]+' "$CHK" 2>/dev/null | head -1)
case "$LINE" in
  WAC) echo "$VAR" | grep -q 'Bingo_WAC' && ok "主题变体=Bingo_WAC ($VAR)" || bad "主题变体错: $VAR（应为 Bingo_WAC——缓存互踩！）" ;;
  WAP) echo "$VAR" | grep -q 'Bingo_WAP' && ok "主题变体=Bingo_WAP ($VAR)" || bad "主题变体错: $VAR（应为 Bingo_WAP——缓存互踩！）" ;;
esac
if [ "$LINE" = WAC ]; then
  rm -rf $CHK && mkdir -p $CHK && tar xzf $(ls -t $IPKG/wacd_*.ipk | head -1) -C $CHK 2>/dev/null || tar xf $(ls -t $IPKG/wacd_*.ipk | head -1) -C $CHK
  grep -aq "option enabled '1'" $CHK/etc/config/wacd && ok "wacd 出厂 config enabled=1" || bad "wacd config enabled≠1（出厂数据缺失）"
  [ -f $CHK/usr/sbin/wacd ] && ok "wacd 二进制在 ipk 内" || bad "ipk 缺 wacd 二进制"
fi
rm -rf $CHK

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
