# Copyright (c) 2016, prpl Foundation
#
# Permission to use, copy, modify, and/or distribute this software for any purpose with or without
# fee is hereby granted, provided that the above copyright notice and this permission notice appear
# in all copies.
#
# THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE
# INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE
# FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM
# LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
# ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
#
# Author: Nils Koenig <openwrt@newk.it>

include $(TOPDIR)/rules.mk

LUCI_TITLE:=Turns WiFi on and off according to a schedule
LUCI_DEPENDS:=+luci-base +wifischedule

PKG_LICENSE:=ISC
PKG_MAINTAINER:=Nils Koenig <openwrt@newk.it>

# 版本号：CI 工作流会把「构建日期.时间.本仓库提交短哈希」写入包目录的 .pkg-version，
# 保证每次构建版本号唯一（同版本号 apk add 会跳过安装，无法升级）。
# 本地无此文件时为空，回退到 luci feed 的自动版本（PKG_SRC_VERSION）。
PKG_VERSION:=$(strip $(shell cat $(CURDIR)/.pkg-version 2>/dev/null))

# 安装/升级时自动启用开机自启（依赖包 wifischedule 的 init 脚本名为
# wifi_schedule，与包名不一致，APK 时代的默认安装逻辑不会自动启用它，
# 这里在本包 postinst 里显式补上；同时保留 luci.mk 默认 postinst 的
# rpcd reload / 缓存清理，保证 LuCI 菜单正常生效）
define Package/luci-app-wifischedule/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || { \
	if [ -x /etc/init.d/wifi_schedule ]; then \
		/etc/init.d/wifi_schedule enable 2>/dev/null; \
	fi; \
	rm -f /tmp/luci-indexcache.*; \
	rm -rf /tmp/luci-modulecache/; \
	/etc/init.d/rpcd reload 2>/dev/null; \
	exit 0; \
}
endef

include ../../luci.mk

# call BuildPackage - OpenWrt buildroot signature
