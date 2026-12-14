# BingOS — WR3000K_V2 定制固件

Tenhot WR3000K_V2（MT7981B / AX3000）的 ImmortalWrt 定制构建树，采用 MTK 闭源 mtwifi 驱动栈，面向无线中继 / 组网场景。

## 支持设备

| 型号 | SoC | Wi-Fi | Flash | 驱动栈 |
| --- | --- | --- | --- | --- |
| Tenhot WR3000K_V2 | MT7981B | AX3000（2.4G 574M + 5G 2402M） | 128MB SPI-NAND | mtwifi（闭源） |

## 基线

| 项 | 值 |
| --- | --- |
| 上游 | [padavanonly/immortalwrt-mt798x-6.6](https://github.com/padavanonly/immortalwrt-mt798x-6.6) |
| 版本 | 24.10-SNAPSHOT |
| 内核 | 6.6.133 |
| 无线 | MTK 闭源 mtwifi（ra0 / rax0） |

## 特性

- **4 模式无线中继**：WDS 四地址真桥 / 万能中继（无线 WAN+NAT）/ 接入点 / 无线桥接；各模式配置全隔离、切卡回显互不串
- **功率档**：eco（40%）/ 平衡（70%）/ 穿墙（100%），mtwifi 百分比语义
- **5G 160MHz**：信道 36/44/52/60 组合校验，杜绝 ch149+160 静默降级 HE80
- **硬件转发**：HWNAT（flow offloading）
- **出厂依赖预装**：passwall / tailscale 全部依赖（xray-core、geoview、chinadns-ng、kmod-netlink-diag 等 19 项）烤进固件，本体不预装——手动装本体零联网下载、零 kmod 报错
- **多镜像出包**：sysupgrade / factory / initramfs 三件套

## 构建

```bash
# 环境：Debian 11+，AMD64，≥4GB RAM，≥25GB 磁盘，可访问外网
./scripts/bingo-pack.sh tenhot_wr3000k-v2
```

产物位于 `bin/targets/mediatek/filogic/bingos/`。

## 分支约定

| 分支 | 说明 |
| --- | --- |
| `WR3000K_V2_padavanonly` | WR3000K_V2 产品分支（mtwifi 闭源驱动） |

## 默认登录

- 管理地址：`http://192.168.1.1`
- 用户：`root`
- 密码：`admin`（出厂默认，建议首次登录后修改）

## 刷机

```bash
# sysupgrade（重置配置）
sysupgrade -n /tmp/BingOS_WR_*-tenhot_wr3000k-v2-sysupgrade.bin
```

> 上游 ImmortalWrt 原始说明见 [README.ImmortalWrt.md](README.ImmortalWrt.md)。
