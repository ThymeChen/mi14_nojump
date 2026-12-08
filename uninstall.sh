#!/system/bin/sh
# Mi14 NoJump Guard - Clean Uninstall

CONFIG_DIR="/data/adb/mi14_nojump"
APPLIED_LIST="$CONFIG_DIR/applied_pkgs.list"

if [ -f "$APPLIED_LIST" ]; then
  while IFS= read -r pkg; do
    [ -z "$pkg" ] && continue
    cmd appops set "$pkg" 10021 default 2>/dev/null
    cmd appops set "$pkg" START_FOREGROUND default 2>/dev/null
    cmd appops set "$pkg" SYSTEM_ALERT_WINDOW default 2>/dev/null
  done < "$APPLIED_LIST"
fi

rm -f /data/system/ifw/mi14_nojump.xml
rm -f "$APPLIED_LIST" "$CONFIG_DIR/runtime.json"
