# SPDX-License-Identifier: Apache-2.0
#
# Bingo 多WAN管理 —— 基于 mwan3 的简化多WAN配置页（bingo 主题风格）。
# 独立 opkg 包：装机即出「网络 → 多WAN」，卸载即从导航消失。
# 依赖 luci-theme-bingo（页面样式/公共 JS/图标）与 mwan3（多WAN 引擎）。

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-bingo-multiwan
PKG_VERSION:=1.0.0
PKG_RELEASE:=1

LUCI_TITLE:=Bingo Multi-WAN management page (mwan3 based)
LUCI_DESCRIPTION:=Simplified multi-WAN page in bingo theme style: switch a LAN \
	port into a 2nd WAN, use wireless as WAN, pick failover/load-balance policy. \
	Powered by mwan3; hides upstream mwan3 native pages from navigation.
LUCI_DEPENDS:=+luci-theme-bingo +mwan3
LUCI_PKGARCH:=all

PKG_LICENSE:=Apache-2.0
PKG_MAINTAINER:=ts@lguang.net

define Package/luci-app-bingo-multiwan/postrm
#!/bin/sh
[ "$$1" = upgrade ] && exit 0
[ -n "$${IPKG_INSTROOT}" ] || {
	uci -q delete bingo.multiwan
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache/
}
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
