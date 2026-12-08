#!/system/bin/sh
# Mi14 NoJump Guard - Clean Uninstall

MODDIR="${0%/*}"
CONFIG_DIR="/data/adb/mi14_nojump"
APPLIED_LIST="$CONFIG_DIR/applied_pkgs.list"

# Restore any appops modified by this module
if [ -f "$APPLIED_LIST" ]; then
  while IFS= read -r pkg; do
    [ -z "$pkg" ] && continue
    cmd appops set "$pkg" 10021 default 2>/dev/null
    cmd appops set "$pkg" START_FOREGROUND default 2>/dev/null
    cmd appops set "$pkg" SYSTEM_ALERT_WINDOW default 2>/dev/null
  done < "$APPLIED_LIST"
fi

# Remove any generated IFW file
rm -f /data/system/ifw/mi14_nojump.xml

# Clean runtime state while leaving user backup clean
rm -f "$APPLIED_LIST" "$CONFIG_DIR/runtime.json"
