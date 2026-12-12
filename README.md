# BingOS · 让 OpenWrt 更易用！ / OpenWrt Made Simple!

![BingOS 总览页](docs/screenshot-home.png)

BingOS 是基于 OpenWrt（ImmortalWrt 24.10 / immortalwrt-mt798x 上游）深度定制的家用路由器固件，围绕 **简化交互、双语界面、开箱即用** 做了大量整机关联改造。英文说明见 [README.en.md](README.en.md)。

BingOS is a consumer router firmware deeply customized from OpenWrt (ImmortalWrt 24.10 / immortalwrt-mt798x upstream). See [README.en.md](README.en.md) for the English guide.

## 特性

- **BingOS 主题（luci-theme-bingo）**：蓝紫主题色、登录页、点阵 Banner、图标体系（方形 B favicon + 横版组合标）、全站页脚品牌化。
- **界面精简与主题化**：总览页网口卡（插口式瓦片 + LED/速率指示）、系统状态页简化版、工作模式、诊断页、路由表、VPN 等页面逐一定制。
- **中英双语**：菜单/页面标题按界面语言翻译，11 个视图硬编码文案全面双语化，支持语言切换。
- **用户管理增强**：在线用户/无线用户表格化并合并实时上下行速率、静态 IP 绑定与修改模式、设备黑名单（仅断外网）、DHCP 租约说明。
- **VPN 一页通**：WireGuard / PPTP / L2TP / OpenVPN（.ovpn 上传）统一入口，含保活看门狗、状态回显、连接锁定。
- **Tailscale 管理页**：服务开关、连接状态、出口节点、广告路由、DNS、授权链接，未安装时自动隐藏。
- **网络细节**：中继劫持域名 `bingos.setup`（fw4 重定向 53 端口 + dnsmasq 按入接口应答）、MAC 克隆、网址过滤修复、硬件/软件快速转发切换提示。
- **出包体系**：`scripts/bingo-pack.sh` 出包脚本，固件命名 `BingOS_WR_V<yyyyMMddHHmm>`，os-release 源头版本管理。
- **产测工具（factory-tool）**：双模式 MAC 读写 + test/user 模式门禁 + 集成 telnet/sftp（/tmp 标志重启回 user 模式）。

## 界面截图

功能导航总览：

![BingOS 功能导航](docs/nav-map.png)

全部 51 张页面截图见 [docs/screenshots/](docs/screenshots/)。

| 总览 | 设备 | Wi-Fi |
|---|---|---|
| ![总览](docs/screenshot-home.png) | ![在线用户](docs/screenshots/devices-online.png) | ![Wi-Fi](docs/screenshots/wifi-wifi.png) |
| **网络 · VPN** | **安全 · 黑名单** | **系统 · 实时负载** |
| ![VPN](docs/screenshots/network-vpn.png) | ![黑名单](docs/screenshots/security-secmgmt.png) | ![负载](docs/screenshots/realtime-load.png) |

## 支持设备

| 设备 | 平台 | 说明 |
|---|---|---|
| WR1811KJ (JCG Q20) | MT7621 / AX1800 | 当前主线分支 `wr1811kj-2410.6` |
| WR3000K_V2 (Tenhot) | MT7981B / AX3000 | 分支 `WR3000K_V2_padavanonly`，无线驱动 mtwifi（上游 padavanonly/immortalwrt-mt798x-6.6，基线 24.10-SNAPSHOT / 内核 6.6.133）；早期沃存适配基于 ImmortalWrt 官方 v24.10.6（mt76），mtwifi 迁移后已弃用 |

## 构建

```bash
# 1. 安装依赖（Debian/Ubuntu 为例）
sudo apt install build-essential clang flex bison g++ gawk gcc gettext git \
  libncurses-dev libssl-dev python3 python3-pip rsync unzip zlib1g-dev file wget

# 2. 更新与安装 feeds
./scripts/feeds update -a
./scripts/feeds install -a

# 3. 选择设备并编译
#    新增自定义包请用 `echo CONFIG_PACKAGE_xxx=m` 后执行 make defconfig
make defconfig
make -j$(nproc)
```

> 注意：本仓库每产品一个分支（`wr1811kj-2410.6` / `WR3000K_V2_padavanonly`）；`make` 不可并发修改同一 build_dir；改 base-files 后需重编。完整依赖清单参见 [README.ImmortalWrt.md](README.ImmortalWrt.md)。

## 许可证

继承上游各组件的许可证（GPL-2.0 及各软件包自身的许可证），详见各目录下的 LICENSE 文件。

## 致谢

- [ImmortalWrt](https://github.com/immortalwrt/immortalwrt)
- [padavanonly/immortalwrt-mt798x](https://github.com/padavanonly/immortalwrt-mt798x)
- [luci-theme-7dollar](https://github.com/itsmaiGe/luci-theme-7dollar)（luci-theme-bingo 的基底主题）
- [OpenWrt](https://openwrt.org) 及所有上游开源项目
