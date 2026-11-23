# SPDX-License-Identifier: Apache-2.0
#
# Bingo — an elegant, lightweight LuCI theme.
# Drop this directory into feeds/luci/themes/ (or package/) of an OpenWrt
# buildroot / SDK and select it under LuCI -> Themes.

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-theme-bingo
PKG_VERSION:=1.0.19
PKG_RELEASE:=38

LUCI_TITLE:=Bingo — an elegant, lightweight LuCI theme
LUCI_DESCRIPTION:=A calm, card based LuCI theme with five palettes, light/dark mode, \
	a friendly home dashboard and grouped navigation. Built for OpenWrt 23.05+ (ucode LuCI).
LUCI_DEPENDS:=+luci-base
LUCI_PKGARCH:=all

# Ship CSS and JS as written. The buildroot's minifiers predate what the theme uses: csstidy
# drops @container (the home page then falls into one column), jsmin misreads some regex literals.
LUCI_MINIFY_CSS:=0
LUCI_MINIFY_JS:=0

PKG_LICENSE:=Apache-2.0
PKG_MAINTAINER:=itsmaiGe <https://github.com/itsmaiGe>

define Package/luci-theme-bingo/conffiles
/etc/config/bingo
endef

define Package/luci-theme-bingo/postrm
#!/bin/sh
[ "$$1" = upgrade ] && exit 0
[ -n "$${IPKG_INSTROOT}" ] || {
	uci -q delete luci.themes.Bingo
	[ "$$(uci -q get luci.main.mediaurlbase)" = "/luci-static/bingo" ] && \
		uci -q set luci.main.mediaurlbase=/luci-static/bootstrap
	uci commit luci
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache/
}
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
