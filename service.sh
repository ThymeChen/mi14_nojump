#!/system/bin/sh
# Mi14 NoJump Guard - Late-Start Boot Service

MODDIR="${0%/*}"

while [ "$(getprop sys.boot_completed)" != "1" ]; do
  sleep 2
done

sleep 5

if [ -x "$MODDIR/scripts/apply_rules.sh" ]; then
  "$MODDIR/scripts/apply_rules.sh" apply >/dev/null 2>&1
fi
