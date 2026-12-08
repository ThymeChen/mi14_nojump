#!/system/bin/sh
# Mi14 NoJump Guard - Core System Policy Engine

MODDIR="${0%/*}/.."
CONFIG_DIR="/data/adb/mi14_nojump"
CONFIG_FILE="$CONFIG_DIR/config.json"
APPLIED_LIST="$CONFIG_DIR/applied_pkgs.list"
LOG_FILE="$CONFIG_DIR/intercept.log"
RUNTIME_FILE="$CONFIG_DIR/runtime.json"

mkdir -p "$CONFIG_DIR"

log_event() {
  local ts
  ts=$(date "+%Y-%m-%d %H:%M:%S")
  echo "[$ts] $1" >> "$LOG_FILE"
  if [ -f "$LOG_FILE" ]; then
    local lines
    lines=$(wc -l < "$LOG_FILE" 2>/dev/null || echo 0)
    if [ "$lines" -gt 500 ]; then
      tail -n 300 "$LOG_FILE" > "${LOG_FILE}.tmp" && mv "${LOG_FILE}.tmp" "$LOG_FILE"
    fi
  fi
}

reset_pkg_ops() {
  local pkg="$1"
  [ -z "$pkg" ] && return
  cmd appops set "$pkg" 10021 default 2>/dev/null
  cmd appops set "$pkg" SYSTEM_ALERT_WINDOW default 2>/dev/null
}

reset_all() {
  if [ -f "$APPLIED_LIST" ]; then
    while IFS= read -r pkg; do
      [ -z "$pkg" ] && continue
      reset_pkg_ops "$pkg"
    done < "$APPLIED_LIST"
    rm -f "$APPLIED_LIST"
  fi
  rm -f /data/system/ifw/mi14_nojump.xml
}

is_global_enabled() {
  [ ! -f "$CONFIG_FILE" ] && echo "0" && return
  local first_line
  first_line=$(sed -n '/"enabled"[[:space:]]*:/ { p; q; }' "$CONFIG_FILE")
  case "$first_line" in
    *true*) echo "1" ;;
    *) echo "0" ;;
  esac
}

apply_policies() {
  reset_all

  local enabled
  enabled=$(is_global_enabled)
  local count=0
  : > "$APPLIED_LIST"

  if [ "$enabled" = "1" ] && [ -f "$CONFIG_FILE" ]; then
    in_apps=0
    cur_pkg=""
    app_enabled=1
    chain=1
    overlay=0

    while IFS= read -r line; do
      trimmed=$(printf '%s' "$line" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
      if [ "$in_apps" = "0" ]; then
        case "$trimmed" in
          '"apps"'*':'*'{'*)
            in_apps=1
            case "$trimmed" in *'{}'*) in_apps=0 ;; esac
            ;;
        esac
        continue
      fi

      if [ -z "$cur_pkg" ]; then
        case "$trimmed" in
          '}'|'},')
            in_apps=0
            ;;
          '"'*'":'*'{'*)
            cur_pkg=$(printf '%s' "$trimmed" | sed 's/^"\([^"]*\)".*/\1/')
            app_enabled=1
            chain=1
            overlay=0
            ;;
        esac
      else
        case "$trimmed" in
          '"enabled"'*':'*false*) app_enabled=0 ;;
          '"block_chain_launch"'*':'*false*) chain=0 ;;
          '"block_overlay"'*':'*true*) overlay=1 ;;
          '}'|'},')
            if [ "$app_enabled" = "1" ] && [ -n "$cur_pkg" ]; then
              echo "$cur_pkg" >> "$APPLIED_LIST"
              if [ "$chain" = "1" ]; then
                cmd appops set "$cur_pkg" 10021 deny 2>/dev/null
              fi
              if [ "$overlay" = "1" ]; then
                cmd appops set "$cur_pkg" SYSTEM_ALERT_WINDOW deny 2>/dev/null
              fi
            fi
            cur_pkg=""
            ;;
        esac
      fi
    done < "$CONFIG_FILE"

    if [ -f "$APPLIED_LIST" ]; then
      count=$(wc -l < "$APPLIED_LIST" 2>/dev/null | tr -d ' ')
    fi
    log_event "[SYSTEM] 策略已同步生效，当前受控应用数: ${count:-0}"
  else
    log_event "[SYSTEM] 全局总开关已关闭，已恢复所有应用默认系统策略"
  fi

  update_runtime_json "$enabled" "${count:-0}"
}

update_runtime_json() {
  local enabled="$1"
  local count="$2"
  local device model hyperos android_ver zygisk_so zygisk_active engine_mode

  device=$(getprop ro.product.device)
  model=$(getprop ro.product.model)
  hyperos=$(getprop ro.mi.os.version.name)
  android_ver=$(getprop ro.build.version.release)

  if [ -f "$MODDIR/zygisk/arm64-v8a.so" ]; then
    zygisk_so="true"
  else
    zygisk_so="false"
  fi

  if [ -d "/data/adb/modules/zygisksu" ] || [ -d "/data/adb/modules/rezygisk" ] || [ -f "/data/adb/ksu/bin/zygiskd" ]; then
    zygisk_active="true"
  else
    zygisk_active="false"
  fi

  if [ "$zygisk_so" = "true" ] && [ "$zygisk_active" = "true" ]; then
    engine_mode="full_zygisk_hook"
  else
    engine_mode="system_policy_only"
  fi

  cat << EOF > "$RUNTIME_FILE"
{
  "device": "${device:-unknown}",
  "model": "${model:-unknown}",
  "hyperos": "${hyperos:-unknown}",
  "android": "${android_ver:-unknown}",
  "enabled": $( [ "$enabled" = "1" ] && echo "true" || echo "false" ),
  "managed_apps_count": ${count:-0},
  "zygisk_binary_present": ${zygisk_so},
  "zygisk_framework_detected": ${zygisk_active},
  "engine_mode": "${engine_mode}",
  "updated_at": "$(date '+%Y-%m-%d %H:%M:%S')"
}
EOF
  chmod 0644 "$RUNTIME_FILE"
}

case "$1" in
  apply)
    apply_policies
    echo "OK: policies applied"
    ;;
  reset)
    reset_all
    update_runtime_json "0" "0"
    log_event "[SYSTEM] 已手动重置所有系统策略"
    echo "OK: policies reset"
    ;;
  status)
    if [ ! -f "$RUNTIME_FILE" ]; then
      update_runtime_json "$(is_global_enabled)" "0"
    fi
    cat "$RUNTIME_FILE"
    ;;
  clear_logs)
    : > "$LOG_FILE"
    log_event "[SYSTEM] 日志已清空"
    echo "OK: logs cleared"
    ;;
  *)
    echo "Usage: $0 {apply|reset|status|clear_logs}"
    exit 1
    ;;
esac
