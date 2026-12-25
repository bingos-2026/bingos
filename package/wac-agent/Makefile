#
# BingOS WAC —— AP 侧代理 wac-agent（M2a）
# 方案基线：solution/ap-manager v4.0 整合定稿（决议 W：AP 套件仅 AP 模式）
# M2a 口径：MQTT 全量(v2.1 §4) / 配置自愈(P0-6) / clients 去抖 / 弱信号剔除 /
#           兜底 SSID+mini-DHCP(§6.6) / 托管硬锁 / 认领关默认 SSID(§6.2) /
#           预期不可达窗口标志(§6.4) / 独立 wd-monitor(§6.5)
#
include $(TOPDIR)/rules.mk

PKG_NAME:=wac-agent
PKG_VERSION:=0.1
PKG_RELEASE:=10
PKG_LICENSE:=GPL-2.0
PKG_MAINTAINER:=BingOS WAC

include $(INCLUDE_DIR)/package.mk

define Package/wac-agent
  SECTION:=net
  CATEGORY:=Network
  SUBMENU:=WAC
  TITLE:=BingOS WAC AP-side agent (M2a)
  # M1a 留白定案：MQTT 客户端 = lua-mosquitto 0.4.1（libmosquitto 2.0.23 绑定，纯客户端）
  # 真机实测：出货固件 Lua 组件缺 libubox-lua 与 lua-mosquitto —— 出包 .config 须 =y
  DEPENDS:=+lua +libubus-lua +libubox-lua +libuci-lua +lua-cjson +lua-mosquitto
endef

define Package/wac-agent/description
  WAC 被管 AP 侧守护（仅 AP 模式，决议 W）：MQTT 上报与命令、配置自愈
  （备份→合并→wifi reload 60s 超时→校验→回滚）、clients 去抖、弱信号剔除、
  兜底 SSID+mini-DHCP、托管硬锁、预期不可达窗口标志、30s 原子心跳。
  独立看门狗 wd-monitor 同包交付（procd 双服务）。
endef

define Package/wac-agent/conffiles
/etc/config/wac-agent
endef

define Build/Compile
endef

define Package/wac-agent/install
	$(INSTALL_DIR) $(1)/usr/sbin $(1)/etc/init.d $(1)/etc/config $(1)/etc/wac
	$(INSTALL_BIN) ./files/wac-agent $(1)/usr/sbin/wac-agent
	$(INSTALL_BIN) ./files/wd-monitor $(1)/usr/sbin/wd-monitor
	$(INSTALL_BIN) ./files/wac-agent.init $(1)/etc/init.d/wac-agent
	$(INSTALL_BIN) ./files/wd-monitor.init $(1)/etc/init.d/wd-monitor
	$(INSTALL_CONF) ./files/wac-agent.config $(1)/etc/config/wac-agent
	$(INSTALL_DATA) ./files/README.wac-agent $(1)/etc/wac/README
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./files/usr/share/rpcd/acl.d/wac-agent.json $(1)/usr/share/rpcd/acl.d/wac-agent.json
endef

$(eval $(call BuildPackage,wac-agent))
