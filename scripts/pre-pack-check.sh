#!/bin/bash
# 烤前预检（20261223 定案：每次 bingo-pack 前必须全绿，否则拒绝打包）
# 用法: scripts/pre-pack-check.sh WAC|WAP
# 退出码: 0=全绿可打包; 1=有红灯禁止打包
set -u
LINE="${1:-}"
R=build_dir/target-aarch64_cortex-a53_musl/root-mediatek
FAIL=0
ok()   { echo "  ✓ $1"; }
bad()  { echo "  ✗ $1 —— 禁止打包"; FAIL=1; }

# ── 0. 线名 ─────────────────────────────────────────────
BR=$(git branch --show-current)
case "$LINE" in
  WAC) WANT=WR3000K_V2_PADA_WAC ;;
  WAP) WANT=WR3000K_V2_PADA_WAP ;;
  *)   echo "用法: $0 WAC|WAP"; exit 1 ;;
esac
echo "== 烤前预检 [$LINE] =="

# ── 1. 分支匹配（跨分支烤制=镜像线错乱）──────────────────
[ "$BR" = "$WANT" ] && ok "分支=$BR" || bad "分支=$BR 应为 $WANT"

# ── 2. 工作区干净（untracked 残留会进 rootfs——V0835 污染实锤）──
# 工作区干净（untracked 残留会进 rootfs——V0835 污染实锤）；.bingo-pack-stamp 是打包流程自身产物，排除
DIRTY=$(git status -s | grep -v '^??' | grep -v 'bingo-pack-stamp' | head -5)
[ -z "$DIRTY" ] && ok "无未提交修改" || bad "有未提交修改: $DIRTY"
UNTR=$(git status -s | grep '^??' | grep -E 'luci-theme-bingo|wacd|wac-agent' | head -5)
[ -z "$UNTR" ] && ok "关键包无 untracked 残留" || bad "untracked 残留: $UNTR"

# ── 3. rootfs 骨架（make world 后才有意义；无 rootfs 时仅提示）──
if [ -d "$R" ]; then
  # 3.1 wacd 进/不进 rootfs（WAC=y 必须在; WAP=m 必须不在——用户定案 AP 不装 wacd）
  if [ "$LINE" = WAC ]; then
    [ -f "$R/usr/sbin/wacd" ] && ok "wacd 在 rootfs" || bad "wacd 不在 rootfs（检查 .config wacd=y）"
  else
    [ ! -f "$R/usr/sbin/wacd" ] && ok "wacd 不在 rootfs（AP 线定案）" || bad "wacd 在 rootfs（检查 .config wacd=m）"
  fi
  # 3.2 agent（两线都要）+ mosquitto acl（仅 WAC——broker 侧出厂 ACL 最小集；WAP 不跑 broker）
  [ -f "$R/usr/sbin/wac-agent" ] && ok "wac-agent 在 rootfs" || bad "wac-agent 缺失"
  if [ "$LINE" = WAC ]; then
    [ -f "$R/etc/mosquitto/acl" ] && ok "出厂 acl 骨架在 rootfs" || bad "acl 骨架缺失"
  else
    [ ! -f "$R/etc/mosquitto/acl" ] && ok "WAP 无 acl（不跑 broker，定案）" || bad "WAP rootfs 不应有 acl（broker 专属）"
  fi
  # 3.3 固化脚本：按线检查（WAP=100-wap-ap-mode; WAC=48-wac-ntp-hijack+95）
  if [ "$LINE" = WAP ]; then
    F="$R/etc/uci-defaults/999-bingo-wap-ap-mode"
    [ -f "$F" ] && ok "100-wap-ap-mode 在 rootfs" || bad "100-wap-ap-mode 缺失"
    [ -f "$F" ] && grep -q 'set system.ntp.server' "$F" && ok "ntp 用 set（add_list 静默丢坑已防）" || bad "ntp 未用 set"
    [ -f "$F" ] && [ "$(tail -1 "$F" | grep -c 'exit 0')" -ge 1 ] && grep -qE 'disable' "$F" && ok "wacd disable 段生效（无 exit0 死代码）" || bad "48/100 死代码或缺 disable"
  else
    [ -f "$R/etc/uci-defaults/94-wac-ntp-hijack" ] && ok "94-ntp-hijack 在 rootfs" || bad "94 缺失"
    [ -f "$R/etc/hotplug.d/iface/94-wac-ntp-hijack" ] && ok "hotplug 跟随在 rootfs" || bad "hotplug 缺失"
    [ -f "$R/etc/uci-defaults/95-wacd-mosquitto-listener" ] && ok "95-listener 在 rootfs" || bad "95 缺失"
    # 3.3b 55d hardening 脚本（V1709 not found 实锤：加文件忘加 Makefile install）
    [ -f "$R/usr/libexec/wac-hardening.sh" ] && ok "hardening.sh 在 rootfs" || bad "hardening.sh 缺失"
  fi
  # 3.4 版本台账（低于台账=组装配旧 ipk 坑）
  VW=$(grep Version "$R/usr/lib/opkg/info/wacd.control" 2>/dev/null | sed 's/.*-//')
  VA=$(grep Version "$R/usr/lib/opkg/info/wac-agent.control" 2>/dev/null | sed 's/.*-//')
  ok "wacd=$VW agent=$VA（人工核对台账: WAC线 wacd≥r42 agent≥r5）"
else
  echo "  - rootfs 未生成（首次烤制后重跑本脚本复核）"
fi

# ── 4. 结论 ─────────────────────────────────────────────
[ $FAIL -eq 0 ] && { echo "== 预检全绿，可打包 =="; exit 0; } || { echo "== 预检红灯，禁止打包 =="; exit 1; }
