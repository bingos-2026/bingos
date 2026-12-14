# BingOS — WR3000K_V2 Custom Firmware

ImmortalWrt-based build tree for the Tenhot WR3000K_V2 (MT7981B / AX3000), using the MTK closed-source mtwifi driver stack, targeting wireless relay / mesh scenarios.

## Supported Devices

| Model | SoC | Wi-Fi | Flash | Driver |
| --- | --- | --- | --- | --- |
| Tenhot WR3000K_V2 | MT7981B | AX3000 (2.4G 574M + 5G 2402M) | 128MB SPI-NAND | mtwifi (closed-source) |

## Baseline

| Item | Value |
| --- | --- |
| Upstream | [padavanonly/immortalwrt-mt798x-6.6](https://github.com/padavanonly/immortalwrt-mt798x-6.6) |
| Version | 24.10-SNAPSHOT |
| Kernel | 6.6.133 |
| Wireless | MTK closed-source mtwifi (ra0 / rax0) |

## Features

- **4-mode wireless relay**: WDS 4-address true bridge / universal repeater (wireless WAN+NAT) / access point / wireless bridge; per-mode configs fully isolated with independent echo-back
- **Tx power levels**: eco (40%) / balanced (70%) / wall (100%), mtwifi percentage semantics
- **5GHz 160MHz**: channel 36/44/52/60 combo validation, preventing silent HE80 downgrade on ch149+160
- **Hardware NAT**: HWNAT (flow offloading)
- **Factory dependency preinstall**: all passwall / tailscale dependencies (xray-core, geoview, chinadns-ng, kmod-netlink-diag, 19 packages) baked into firmware; the apps themselves are NOT preinstalled — installing them manually requires zero online download and hits zero kmod errors
- **Multi-image output**: sysupgrade / factory / initramfs

## Build

```bash
# Environment: Debian 11+, AMD64, ≥4GB RAM, ≥25GB disk, internet access
./scripts/bingo-pack.sh tenhot_wr3000k-v2
```

Output is under `bin/targets/mediatek/filogic/bingos/`.

## Branch Convention

| Branch | Description |
| --- | --- |
| `WR3000K_V2_padavanonly` | WR3000K_V2 product branch (mtwifi closed-source driver) |

## Default Login

- Admin URL: `http://192.168.1.1`
- Username: `root`
- Password: `admin` (factory default; change after first login)

## Flashing

```bash
# sysupgrade (reset config)
sysupgrade -n /tmp/BingOS_WR_*-tenhot_wr3000k-v2-sysupgrade.bin
```

> Upstream ImmortalWrt documentation: [README.ImmortalWrt.md](README.ImmortalWrt.md).
