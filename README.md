# luci-app-wifischedule（WiFi 定时开关插件 · AN7581 云编译）

LuCI WiFi 定时开关插件，源码同步自 [openwrt/luci](https://github.com/openwrt/luci/tree/master/applications/luci-app-wifischedule) 官方 master 分支。

本仓库通过 GitHub Actions **单独编译插件包（不编译整个固件）**，使用 ImmortalWrt 官方 snapshot SDK：

- 目标平台：`airoha / an7581`（`aarch64_cortex-a53`，musl，APK 包格式）
- 适配固件：[PonWrt AN7581](https://github.com/pbs05/ponwrt)（Nokia XG-040G-MD 等，master 分支云编译版）

## 下载

到 [Releases · latest](https://github.com/zhuchengjie-hash/luci-app-wifischedule/releases/tag/latest) 下载：

| 文件 | 说明 |
|------|------|
| `luci-app-wifischedule-*.apk` | 插件主包（必装） |
| `wifischedule-*.apk` | 插件依赖的定时脚本包（必装，主包依赖它） |
| `luci-i18n-wifischedule-zh-cn-*.apk` | 简体中文界面（可选） |
| `sha256sums.txt` | 校验和 |

## 安装（SSH 到路由器）

```sh
# 1. 把下载的 apk 上传到路由器 /tmp 目录（scp / WinSCP / LuCI 上传均可）
# 2. 安装（固件使用 APK 包管理器，第三方包需 --allow-untrusted 跳过签名校验）
apk add --allow-untrusted /tmp/wifischedule-*.apk /tmp/luci-app-wifischedule-*.apk

# 3. 可选：安装简体中文界面
apk add --allow-untrusted /tmp/luci-i18n-wifischedule-zh-cn-*.apk

# 4. 重启 rpcd 使 LuCI 菜单生效（新版包会自动执行）
/etc/init.d/rpcd restart
```

> 2026-12-04 起的编译版本在安装/升级时会**自动启用 `wifi_schedule` 开机自启**（旧版依赖包的 init 脚本与包名不一致，APK 安装后不会自动启用）。如果你装的是旧版本包，请手动执行一次：`/etc/init.d/wifi_schedule enable`

> 2026-12-04 起的编译版本同时修复了**定时任务静默失败**的严重缺陷：原版 `wifi_schedule.sh` 的 `_cron_restart` 会在定时任务里执行 `service cron restart`——busybox crond + procd 环境下，cron 任务与 crond 同进程组，重启 crond 会把正在执行的定时任务连脚本带 crond 一起杀死，导致**所有到点自动开/关 WiFi 的动作静默失效**（只有 LuCI 页面操作和 SSH 手动命令有效）。busybox crond 每分钟会自动重新读取 crontab，重启 crond 纯属多余，故已将其改为 no-op 并经真机复现验证。旧版包升级后无需其他操作，脚本文件会被新版 `wifischedule` 包覆盖。

然后浏览器刷新 LuCI 页面，在 **网络 → 无线 → WiFi 定时**（Wireless → WiFi Schedule）配置定时开关。

## 使用说明

- 可以创建任意多条定时规则（星期几 + 开始/结束时间）
- 「强制关闭」：到点直接关 WiFi；不勾选则会等待已连接设备断开后才关闭（每 `recheck_interval` 分钟复查一次）
- 「卸载驱动模块」为实验功能：关闭 WiFi 后同时卸载无线驱动模块以进一步省电，可用「自动检测模块」生成列表
- 底层脚本 `wifi_schedule.sh` 可独立使用：`cron | start | stop | forcestop | recheck | getmodules | savemodules | help`
- UCI 配置文件：`/etc/config/wifi_schedule`

## 云编译说明

工作流：[.github/workflows/build.yml](.github/workflows/build.yml)

- 触发方式：手动（Actions → Run workflow）或推送代码自动触发
- 流程：下载 ImmortalWrt an7581 SDK → 更新 feeds → 把本仓库源码注入 luci feed → 仅编译 `luci-app-wifischedule` 及其依赖 → 产物自动发布到 Release
- 不编译内核、不编译固件镜像，全程约 20~40 分钟（依赖缓存后更快）
- 修改插件源码后 push 即可自动重新编译出新版本

> 注意：本地自编译固件默认只信任自身构建密钥，所以安装本仓库产物需要 `--allow-untrusted` 参数（官方固件安装官方源之外的包均如此）。
