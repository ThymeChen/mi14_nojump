#!/system/bin/sh
# Mi14 NoJump Guard - KernelSU Manager Action Button

MODDIR="${0%/*}"

echo "========================================"
echo "  Mi14 NoJump Guard - 状态检查与策略应用"
echo "========================================"

if [ -x "$MODDIR/scripts/apply_rules.sh" ]; then
  "$MODDIR/scripts/apply_rules.sh" apply
  echo ""
  "$MODDIR/scripts/apply_rules.sh" status
else
  echo "! 未找到 scripts/apply_rules.sh"
fi
