#!/bin/sh
# wac-hardening（55d）：WAC 线 broker 凭据自愈——20261223 实战定案
# 由 /etc/init.d/wacd start() 前置调用（passwd 缺失才生成，幂等）。
# 不放 uci-defaults：早期 boot 阶段执行不可靠（V1644 fresh 实锤产物缺失）。
# AP 旧凭据失效场景由 agent r7 认证失败降级自愈兜底（3 次失败→匿名→自动认领找回）。

PASSWD=/etc/mosquitto/passwd
CRED=/etc/wac/credentials.json

gen_pwd() { head -c8 /dev/urandom | md5sum | cut -c1-16; }

[ -f "$PASSWD" ] && exit 0

M=$(gen_pwd)   # maintainer：维护通道（页面/CLI 手工调试用）
W=$(gen_pwd)   # wacd：AC 端 broker 专用身份（57c：匿名订阅被拒实锤）

mosquitto_passwd -b -c "$PASSWD" maintainer "$M" || exit 1
mosquitto_passwd -b "$PASSWD" wacd "$W"
chmod 600 "$PASSWD"

# wacd 凭据接线（wacd connect_mqtt 读 uci wacd.main.mqtt_user/pass）
uci -q get wacd.main >/dev/null || uci set wacd.main=wacd
uci set wacd.main.mqtt_user="wacd"
uci set wacd.main.mqtt_pass="$W"
uci commit wacd

# credentials.json 台账（claim 时 cred_issue 从台账复用/生成 AP 密码）
mkdir -p /etc/wac
cat > "$CRED" <<EOF
{"maintainer":{"username":"maintainer","password":"$M"}}
EOF
chmod 600 "$CRED"

logger -t wac-hardening "broker credentials generated (maintainer/wacd)"
exit 0
