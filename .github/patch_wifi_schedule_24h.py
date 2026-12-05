#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
方案 B 补丁：wifischedule 支持 24:00 窗口 + 每日 0:00 收敛 + 跨午夜判断修正
用法（CI 中）：python3 patch_wifi_schedule_24h.py <feeds里wifi_schedule.sh路径>
本地验证：python3 patch_wifi_schedule_24h.py .workbuddy/wifi_schedule.router.sh --dry-run

三处修改（锚点均基于真机实拉脚本验证）：
[1] _cfg_entry_is_now_within_timewindow: 修正跨午夜窗口凌晨段误判
    上游 bug：22:00-06:00 窗口在 0:00-6:00 被判为窗口外（nowts 未加天）
[2] _crontab_add_from_cfg_entry: stoptime=24:00 时不生成非法 stop cron 行
    （busybox crond 对 hour=24 报 "parse error at 24" 并丢弃该行，且每分钟刷日志）
[3] _crontab_reset_from_cfg: 追加每日 0:00 startup 收敛任务
    在所有 24:00 边界（= 次日 0:00）按窗口状态自动开/关，替代被跳过的 stop 行

已知局限（本补丁不处理）：跨午夜窗口（如 22:00-06:00）的 stop cron 仍生成在
当天早间（比 start 早 12 小时，触发时无害但凌晨段无法自动关闭）。当前用户
日程全部为 0:00/24:00 边界，不受影响。如需跨午夜窗口，后续再加 fdow 平移。
"""
import sys, io

def main():
    path = sys.argv[1]
    dry = "--dry-run" in sys.argv
    with io.open(path, encoding="utf-8") as f:
        src = f.read()

    patches = []

    # [1] 跨午夜窗口凌晨段修正：nowts 也按需 +86400
    a1 = """    # add a day if stopts goes past midnight
    stopts=$(( stopts < startts ? stopts + 86400 : stopts ))

    _arith_bool $(( nowts >= startts && nowts < stopts ))"""
    b1 = """    # add a day if stopts goes past midnight
    stopts=$(( stopts < startts ? stopts + 86400 : stopts ))
    # add a day if now is past midnight into a window started yesterday
    nowts=$(( nowts < startts ? nowts + 86400 : nowts ))

    _arith_bool $(( nowts >= startts && nowts < stopts ))"""
    patches.append(("跨午夜凌晨段修正", a1, b1))

    # [2] stoptime=24:00 跳过非法 stop 行
    a2 = """    _crontab_append_line "${stopmm} ${stophh} * * ${fdow} ${SCRIPT} ${stopmode} ${entry}"

    return 0
}"""
    b2 = """    # `24:00` means "until the end of the day": an hour-24 cron field is
    # invalid and busybox crond rejects the whole line ("parse error at 24").
    # Skip the stop job; the daily midnight convergence job handles the boundary.
    if [ "${stoptime}" != "24:00" ]; then
        _crontab_append_line "${stopmm} ${stophh} * * ${fdow} ${SCRIPT} ${stopmode} ${entry}"
    fi

    return 0
}"""
    patches.append(("24:00 跳过非法 stop 行", a2, b2))

    # [3] 每日 0:00 收敛任务
    a3 = """        _crontab_add_from_cfg_entry "${entry}"
    done
}"""
    b3 = """        _crontab_add_from_cfg_entry "${entry}"
    done

    # Daily midnight convergence: re-evaluate every window once at 00:00.
    # Handles "24:00" boundaries (e.g. weekend window ending Sun 24:00 must
    # disable wifi at Mon 00:00) and keeps state correct without stop crons.
    _crontab_append_line "0 0 * * * ${SCRIPT} startup"
}"""
    patches.append(("每日 0:00 收敛任务", a3, b3))

    # [4a] 空 daysofweek = 模块不生效：跳过 cron 生成
    #      （否则 fdow 为空会让 cron 行字段错位，行为不可预测）
    a4a = """    forcewifidown=$(_uci_get_value "${PACKAGE}.${entry}.forcewifidown")
    """
    b4a = """    forcewifidown=$(_uci_get_value "${PACKAGE}.${entry}.forcewifidown")

    # empty daysofweek = module disabled: never create cron jobs for it
    [ -n "${daysofweek}" ] || return 0
    """
    patches.append(("空生效日跳过 cron 生成", a4a, b4a))

    # [4b] 空 daysofweek 在窗口判断中永不命中（grep 空串虽已安全，显式防护）
    a4b = """    # check if day of week matches today
    nowdow="$(date +%A)\""""
    b4b = """    # empty daysofweek = module disabled: never matches any day
    [ -n "${daysofweek}" ] || return 1

    # check if day of week matches today
    nowdow="$(date +%A)\""""
    patches.append(("空生效日窗口判断防护", a4b, b4b))

    out = src
    ok = True
    for name, a, b in patches:
        n = out.count(a)
        if n != 1:
            print(f"::error::补丁 [{name}] 锚点匹配 {n} 次（期望 1 次），上游脚本可能已变化")
            ok = False
            continue
        out = out.replace(a, b)
        print(f"补丁 [{name}] 将应用")

    if not ok:
        sys.exit(1)
    if dry:
        print("dry-run：校验通过，未写文件")
        sys.exit(0)

    with io.open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(out)
    # 终验
    for name, a, b in patches:
        if b not in out:
            print(f"::error::补丁 [{name}] 写入后校验失败")
            sys.exit(1)
    print("全部补丁应用并校验通过")

if __name__ == "__main__":
    main()
