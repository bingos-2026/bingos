#
# BingOS WAC —— AP 侧代理 wac-agent（M1b 骨架）
# 方案基线：solution/ap-manager v4.0 整合定稿 + v4.1/v4.3 增补（决议 W：AP 套件仅 AP 模式）
# 骨架边界：procd 服务壳 + ubus 状态对象 + 心跳文件；MQTT/认领/配置落地/兜底 SSID 在 M2a 填充。
#
include $(TOPDIR)/rules.mk

PKG_NAME:=wac-agent
PKG_VERSION:=0.1
PKG_RELEASE:=1
PKG_LICENSE:=GPL-2.0

include $(INCLUDE_DIR)/package.mk

define Package/wac-agent
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=WAC
  TITLE:=BingOS WAC AP agent (skeleton)
  DEPENDS:=+lua +libubus-lua +libubox-lua +libuci-lua
endef

define Package/wac-agent/description
  WAC AP 侧代理骨架（M1b）：procd 服务、uci 配置、ubus 状态对象 wac-agent、
  30s 原子心跳文件 /tmp/wac_agent.heartbeat（供独立 wd-monitor 判活）。
  MQTT 接入/认领发证/配置七域落地/兜底 SSID/弱信号剔除依 v4.0 §6 在 M2a 填充。
endef

define Package/wac-agent/conffiles
/etc/config/wac-agent
endef

define Build/Prepare
endef

define Build/Compile
endef

define Package/wac-agent/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/etc/config $(1)/etc/init.d $(1)/etc/wac
	$(INSTALL_BIN) ./files/wac-agent $(1)/usr/sbin/
	$(INSTALL_DATA) ./files/wac-agent.config $(1)/etc/config/wac-agent
	$(INSTALL_BIN) ./files/wac-agent.init $(1)/etc/init.d/wac-agent
endef

$(eval $(call BuildPackage,wac-agent))
