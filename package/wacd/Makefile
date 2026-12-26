#
# BingOS WAC —— 控制器守护 wacd（M1b 骨架）
# 方案基线：solution/ap-manager v4.0 整合定稿 + v4.1/v4.3 增补
# 骨架边界：procd 服务壳 + ubus 状态对象 + 心跳文件；MQTT/sqlite/状态机在 M3 填充。
#
include $(TOPDIR)/rules.mk

PKG_NAME:=wacd
PKG_VERSION:=0.1
PKG_RELEASE:=67
PKG_LICENSE:=GPL-2.0

include $(INCLUDE_DIR)/package.mk

define Package/wacd
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=WAC
  TITLE:=BingOS WAC controller daemon (skeleton)
  DEPENDS:=+lua +libubus-lua +libubox-lua +libuci-lua
endef

define Package/wacd/description
  WAC 控制器守护骨架（M1b）：procd 服务、uci 配置、ubus 状态对象 wacd、
  30s 原子心跳文件 /tmp/wacd.heartbeat。MQTT 接入/认领状态机/sqlite/待推队列
  依 v4.0 §6 在 M3 填充。
endef

define Package/wacd/conffiles
/etc/config/wacd
endef

define Build/Prepare
endef

define Build/Compile
endef

define Package/wacd/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/etc/config $(1)/etc/init.d $(1)/etc/wac $(1)/etc/uci-defaults
	$(INSTALL_BIN) ./files/wacd $(1)/usr/sbin/
	$(INSTALL_DATA) ./files/wacd.config $(1)/etc/config/wacd
	$(INSTALL_BIN) ./files/wacd.init $(1)/etc/init.d/wacd
	$(INSTALL_BIN) ./files/etc/uci-defaults/95-wacd-mosquitto-listener $(1)/etc/uci-defaults/
	$(INSTALL_BIN) ./files/etc/uci-defaults/94-wac-ntp-hijack $(1)/etc/uci-defaults/
	$(INSTALL_DIR) $(1)/etc/hotplug.d/iface
	$(INSTALL_BIN) ./files/etc/hotplug.d/iface/94-wac-ntp-hijack $(1)/etc/hotplug.d/iface/
	$(INSTALL_DIR) $(1)/etc/mosquitto
	$(INSTALL_DATA) ./files/etc/mosquitto/acl $(1)/etc/mosquitto/acl
	$(INSTALL_DIR) $(1)/usr/libexec
	$(INSTALL_BIN) ./files/usr/libexec/wac-hardening.sh $(1)/usr/libexec/wac-hardening.sh
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./files/usr/share/rpcd/acl.d/wacd.json $(1)/usr/share/rpcd/acl.d/wacd.json
endef

$(eval $(call BuildPackage,wacd))
