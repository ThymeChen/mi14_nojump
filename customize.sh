#!/system/bin/sh
# Mi14 NoJump Guard - KernelSU Module Installer

SKIPUNZIP=0

CONFIG_DIR="/data/adb/mi14_nojump"
CONFIG_FILE="$CONFIG_DIR/config.json"
LOG_FILE="$CONFIG_DIR/intercept.log"

ui_print "========================================="
ui_print "   Mi14 NoJump Guard (小米14防跳转卫士)   "
ui_print "========================================="

# Check architecture
ARCH_ABI=$(getprop ro.product.cpu.abi)
DEVICE=$(getprop ro.product.device)
MODEL=$(getprop ro.product.model)
OS_VER=$(getprop ro.mi.os.version.name)
ANDROID_VER=$(getprop ro.build.version.release)

ui_print "- 设备型号: ${MODEL:-Unknown} (${DEVICE:-Unknown})"
ui_print "- 系统版本: Android ${ANDROID_VER:-Unknown} / HyperOS ${OS_VER:-Unknown}"
ui_print "- CPU 架构: ${ARCH_ABI:-Unknown}"

if [ "$ARCH" != "arm64" ]; then
  abort "! 本模块仅支持 arm64-v8a 设备（小米14为 arm64），安装中止。"
fi

if [ "$DEVICE" != "houji" ]; then
  ui_print "! 提示: 检测到设备代号为 ${DEVICE:-Unknown}（非小米14 houji），仍可通用运行。"
fi

if [ -z "$KSU" ]; then
  ui_print "! 提示: 未检测到 KernelSU 环境变量，模块仍将安装（WebUI 需要 KernelSU / KsuWebUI）。"
else
  ui_print "- KernelSU 版本: ${KSU_VER:-Unknown} (${KSU_VER_CODE:-0})"
fi

# Create persistent config directory
mkdir -p "$CONFIG_DIR"
chmod 0755 "$CONFIG_DIR"

if [ ! -f "$CONFIG_FILE" ]; then
  ui_print "- 初始化默认配置文件: $CONFIG_FILE"
  cat << 'EOF' > "$CONFIG_FILE"
{
  "enabled": true,
  "safe_mode": true,
  "log_enabled": true,
  "global_whitelist": [
    "com.android.permissioncontroller",
    "com.lbe.security.miui",
    "com.android.documentsui",
    "com.google.android.documentsui",
    "com.miui.gallery",
    "com.android.camera",
    "com.miui.securitycenter",
    "com.android.packageinstaller",
    "com.miui.packageinstaller"
  ],
  "payment_whitelist": {
    "wechat": true,
    "alipay": true
  },
  "blocked_schemes": [
    "tbopen",
    "taobao",
    "tmall",
    "openapp.jdmobile",
    "jdmobile",
    "pinduoduo",
    "pddopen",
    "snssdk1128",
    "aweme",
    "kwai",
    "ksnebula",
    "bilibili",
    "zhihu",
    "xhsdiscover",
    "market",
    "mimarket",
    "intent",
    "hap",
    "quickapp"
  ],
  "apps": {}
}
EOF
  chmod 0644 "$CONFIG_FILE"
else
  ui_print "- 保留已有配置文件: $CONFIG_FILE"
fi

if [ ! -f "$LOG_FILE" ]; then
  touch "$LOG_FILE"
  chmod 0644 "$LOG_FILE"
fi

# Check whether compiled Zygisk native binary is present
if [ -f "$MODPATH/zygisk/arm64-v8a.so" ]; then
  ui_print "- 检测到 Zygisk 深度拦截引擎 (arm64-v8a.so)，全形式前台跳转拦截已就绪！"
else
  ui_print "- 当前为系统策略 + WebUI 即装版（HyperOS 链式启动/后台弹窗拦截已就绪）"
  ui_print "- 如需拦截前台 Scheme/DeepLink/Activity 跳转，请按 README 编译 zygisk-src"
fi

# Set permissions for shell scripts only (DO NOT modify webroot/ SELinux context!)
set_perm_recursive "$MODPATH/scripts" 0 0 0755 0755
set_perm "$MODPATH/service.sh" 0 0 0755
set_perm "$MODPATH/action.sh" 0 0 0755
set_perm "$MODPATH/uninstall.sh" 0 0 0755

ui_print "- 安装完成！重启后在 KernelSU 管理器中点击本模块的 WebUI 即可配置。"
