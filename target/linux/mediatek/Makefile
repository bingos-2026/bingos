# Copyright (c) 2015 OpenWrt.org
#
include $(TOPDIR)/rules.mk

ARCH:=arm
BOARD:=mediatek
BOARDNAME:=MediaTek ARM
SUBTARGETS:=filogic mt7622 mt7623 mt7629
FEATURES:=dt-overlay emmc fpu gpio nand pci pcie rootfs-part separate_ramdisk squashfs usb

KERNEL_PATCHVER:=6.6

include $(INCLUDE_DIR)/target.mk
# WAP 线裁剪定案（20261228）：本机无 USB 口、无拨号、无 NAT/代理需求，
# vendor 默认的 USB 全栈/存储工具/iptables 残留/ttyd/btrfs 全部裁掉，只留 AP 最小集。
DEFAULT_PACKAGES += \
	kmod-leds-gpio kmod-gpio-button-hotplug autocore-arm ethtool \
	kmod-dummy kmod-veth kmod-inet-diag \
	dnsmasq-full firewall4 default-settings-chn

$(eval $(call BuildTarget))
