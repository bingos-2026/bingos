#!/bin/sh
# 设备页数据面：静态 IP(DHCP 固定租约)增删查 + ARP 表
CONF=dhcp

statics() {
	local i=0 mac ip name
	while :; do
		t=$(uci -q get $CONF.@host[$i]) || break
		mac=$(uci -q get $CONF.@host[$i].mac)
		ip=$(uci -q get $CONF.@host[$i].ip)
		name=$(uci -q get $CONF.@host[$i].name)
		[ -n "$mac$ip" ] && echo "idx=$i mac=$mac ip=$ip name=$name"
		i=$((i + 1))
	done
	[ "$i" = "0" ] && echo "none"
}

case "$1" in
	arp)
		cat /proc/net/arp 2>/dev/null | tail -n +2 | awk '$3!="0x0" || $6!="0x0" {print $1" "$4" "$6}' | grep -v '00:00:00:00:00:00'
		;;
	static)
		statics
		;;
	addstatic) # addstatic <MAC> <IP> [name]
		mac=$(echo "$2" | tr 'a-f' 'A-F')
		ip="$3"; name="$4"
		echo "$mac" | grep -qiE '^([0-9A-F]{2}:){5}[0-9A-F]{2}$' || { echo "err: bad mac"; exit 1; }
		echo "$ip" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' || { echo "err: bad ip"; exit 1; }
		# 已存在同 MAC 则改 IP，不重复添加
		i=0
		while uci -q get $CONF.@host[$i] >/dev/null; do
			m=$(uci -q get $CONF.@host[$i].mac | tr 'a-f' 'A-F')
			if [ "$m" = "$mac" ]; then
				uci set $CONF.@host[$i].ip="$ip"
				[ -n "$name" ] && uci set $CONF.@host[$i].name="$name"
				uci commit $CONF
				/etc/init.d/dnsmasq restart >/dev/null 2>&1
				echo "ok:updated"
				exit 0
			fi
			i=$((i + 1))
		done
		uci add $CONF host >/dev/null
		i=$(($(uci -q show $CONF | grep -c '=host') - 1))
		uci set $CONF.@host[$i].mac="$mac"
		uci set $CONF.@host[$i].ip="$ip"
		[ -n "$name" ] && uci set $CONF.@host[$i].name="$name"
		uci commit $CONF
		/etc/init.d/dnsmasq restart >/dev/null 2>&1
		echo "ok:added"
		;;
	delstatic) # delstatic <idx>
		uci -q delete $CONF.@host[$2] || { echo "err:notfound"; exit 1; }
		uci commit $CONF
		/etc/init.d/dnsmasq restart >/dev/null 2>&1
		echo "ok:deleted"
		;;
	*)
		echo "usage: $0 arp|static|addstatic <MAC> <IP> [name]|delstatic <idx>"
		;;
esac
