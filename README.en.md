# BingOS · OpenWrt Made Simple! / 让 OpenWrt 更易用！

![BingOS Dashboard](docs/screenshot-home.png)

BingOS is a consumer router firmware deeply customized from OpenWrt (ImmortalWrt 24.10 / immortalwrt-mt798x upstream), with device-wide improvements focused on **simplified interaction, bilingual UI, and out-of-the-box usability**.

## Features

- **BingOS theme (luci-theme-bingo)**: indigo accent color, solid-color login page, dot-matrix banner, logo system (square-B favicon + horizontal wordmark), branded footer site-wide.
- **Simplified & themed pages**: overview port cards (socket-style tiles with LED/rate indicators), simplified system status page, operating mode, diagnostics, routing tables, VPN, and more.
- **Bilingual (Chinese / English)**: menu and page titles translated per UI language, all hardcoded strings in 11 views localized, language switcher built in.
- **User management**: tabulated online/wireless users with combined real-time up/down rates, static IP binding & edit mode, device blacklist (WAN-only block), DHCP lease notes.
- **One-stop VPN**: unified page for WireGuard / PPTP / L2TP / OpenVPN (.ovpn upload), with keepalive watchdog, status display, and connection locking.
- **Tailscale management**: service toggle, connection status, exit node, subnet routes, DNS, auth link; auto-hidden when not installed.
- **Network details**: relay hijack domain `bingos.setup` (fw4 port-53 redirect + dnsmasq per-ingress reply), MAC cloning, URL filter fixes, hardware/software flow offload hints.
- **Firmware packaging**: `scripts/bingo-pack.sh`, firmware naming `BingOS_WR_V<yyyyMMddHHmm>`, os-release as single source of versioning.
- **Factory tool (factory-tool)**: dual-mode MAC read/write with test/user mode gating, integrated telnet/sftp (a /tmp flag reverts to user mode after reboot).

## Screenshots

Navigation map:

![BingOS Navigation Map](docs/nav-map.png)

All 51 page screenshots are in [docs/screenshots/](docs/screenshots/).

| Overview | Devices | Wi-Fi |
|---|---|---|
| ![Overview](docs/screenshot-home.png) | ![Online users](docs/screenshots/devices-online.png) | ![Wi-Fi](docs/screenshots/wifi-wifi.png) |
| **Network · VPN** | **Security · Blacklist** | **System · Load** |
| ![VPN](docs/screenshots/network-vpn.png) | ![Blacklist](docs/screenshots/security-secmgmt.png) | ![Load](docs/screenshots/realtime-load.png) |

## Supported Devices

| Device | Platform | Notes |
|---|---|---|
| WR1811KJ (JCG Q20) | MT7621 / AX1800 | Mainline branch `wr1811kj-2410.6` |
| WR3000K_V2 (Tenhot) | MT7981B / AX3000 | Branch `WR3000K_V2_padavanonly`, wireless driver mtwifi (upstream padavanonly/immortalwrt-mt798x-6.6, baseline 24.10-SNAPSHOT / kernel 6.6.133); early mt76 adaptation was based on official ImmortalWrt v24.10.6, superseded by the mtwifi migration |

## Building

```bash
# 1. Install dependencies (Debian/Ubuntu example)
sudo apt install build-essential clang flex bison g++ gawk gcc gettext git \
  libncurses-dev libssl-dev python3 python3-pip rsync unzip zlib1g-dev file wget

# 2. Update & install feeds
./scripts/feeds update -a
./scripts/feeds install -a

# 3. Configure and build
#    For new custom packages: `echo CONFIG_PACKAGE_xxx=m` then run make defconfig
make defconfig
make -j$(nproc)
```

> Notes: one branch per product (`wr1811kj-2410.6` / `WR3000K_V2_padavanonly`); never run concurrent `make` against the same build_dir; rebuild (don't prune) after modifying base-files.

## License

Inherits the licenses of upstream components (GPL-2.0 and each package's own license); see LICENSE files in each directory.

## Credits

- [ImmortalWrt](https://github.com/immortalwrt/immortalwrt)
- [padavanonly/immortalwrt-mt798x](https://github.com/padavanonly/immortalwrt-mt798x)
- [luci-theme-7dollar](https://github.com/itsmaiGe/luci-theme-7dollar) (base theme of luci-theme-bingo)
- [OpenWrt](https://openwrt.org) and all upstream open-source projects
