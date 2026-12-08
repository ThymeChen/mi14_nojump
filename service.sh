#!/system/bin/sh
# Mi14 NoJump Guard - Late-Start Boot Service

MODDIR="${0%/*}"

# Wait until Android boot completes
while [ "$(getprop sys.boot_completed)" != "1" ]; do
  sleep 2
done

# Give HyperOS package/appops services a few extra seconds to settle
sleep 5

if [ -x "$MODDIR/scripts/apply_rules.sh" ]; then
  "$MODDIR/scripts/apply_rules.sh" apply >/dev/null 2>&1
fi
