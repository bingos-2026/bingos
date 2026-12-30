#!/bin/sh
# bingo DDNS helper：服务列表 / 状态查询（只暴露这两个白名单动作）
# 用法: bingo-ddns.sh list | status <段名>
# list 输出 "id:显示名"（供前端 select 直接使用；常用国内外服务商排前）

label_of() {
	case "$1" in
		3322.org) echo "3322 公云（国内）";;
		oray.com) echo "花生壳 Oray（国内）";;
		dyn.com) echo "Dyn.com";;
		dyndns.org) echo "DynDNS";;
		dynv6.com) echo "dynv6.com";;
		duckdns.org) echo "DuckDNS";;
		he.net) echo "HE.net (Hurricane Electric)";;
		namecheap.com) echo "Namecheap";;
		changeip.com) echo "ChangeIP";;
		nsupdate.info) echo "nsupdate.info";;
		*) echo "$1";;
	esac
}

case "$1" in
	list)
		all=$(ls /usr/share/ddns/default/ 2>/dev/null | sed 's/\.json$//' | sort)
		common=" oray.com 3322.org dyn.com dynv6.com duckdns.org he.net namecheap.com changeip.com nsupdate.info "
		for p in $common; do
			[ -f "/usr/share/ddns/default/$p.json" ] && echo "$p:$(label_of "$p")"
		done
		for p in $all; do
			case "$common" in
				*" $p "*) continue;;
			esac
			echo "$p:$(label_of "$p")"
		done
		;;
	status)
		cfg="$2"
		[ -z "$cfg" ] && exit 0
		if [ -f "/var/run/ddns/$cfg.dat" ]; then
			ip=$(cat "/var/run/ddns/$cfg.dat" 2>/dev/null | head -1)
			echo "当前绑定 IP: $ip"
		fi
		if [ -f "/var/log/ddns/$cfg.log" ]; then
			sed -n '$p' "/var/log/ddns/$cfg.log" 2>/dev/null | cut -c1-160
		fi
		;;
esac
exit 0
