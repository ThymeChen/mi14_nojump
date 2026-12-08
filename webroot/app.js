/**
 * Mi14 NoJump Guard - KernelSU WebUI Controller
 * Uses native window.ksu bridge (zero npm/bundler dependency) with timeout & error resilience.
 */
(() => {
  "use strict";

  const MOD_DIR = "/data/adb/modules/mi14_nojump";
  const CONFIG_DIR = "/data/adb/mi14_nojump";
  const CONFIG_FILE = `${CONFIG_DIR}/config.json`;
  const LOG_FILE = `${CONFIG_DIR}/intercept.log`;
  const APPLY_SCRIPT = `${MOD_DIR}/scripts/apply_rules.sh`;

  const DEFAULT_APP_RULE = {
    enabled: true,
    block_cross_app: true,
    block_scheme: true,
    block_browser: true,
    block_market: true,
    block_chooser: false,
    block_chain_launch: true
  };

  const DEFAULT_CONFIG = {
    enabled: true,
    safe_mode: true,
    log_enabled: true,
    global_whitelist: [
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
    payment_whitelist: { wechat: true, alipay: true },
    blocked_schemes: [
      "tbopen", "taobao", "tmall", "openapp.jdmobile", "jdmobile",
      "pinduoduo", "pddopen", "snssdk1128", "aweme", "kwai",
      "bilibili", "zhihu", "xhsdiscover", "market", "mimarket",
      "intent", "hap", "quickapp"
    ],
    apps: {}
  };

  function cloneObj(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // --- KernelSU Bridge ---
  let cbSeq = 0;
  const hasKsu = () => typeof window.ksu !== "undefined" && typeof window.ksu.exec === "function";

  function ksuExec(cmd, timeoutMs = 8000) {
    if (!hasKsu()) {
      return Promise.resolve({ errno: 0, stdout: "", stderr: "MOCK_MODE" });
    }
    return new Promise((resolve) => {
      const cbName = `ksu_exec_cb_${Date.now()}_${cbSeq++}`;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          delete window[cbName];
          resolve({ errno: -1, stdout: "", stderr: "EXEC_TIMEOUT" });
        }
      }, timeoutMs);

      window[cbName] = (errno, stdout, stderr) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        delete window[cbName];
        resolve({ errno: Number(errno), stdout: stdout || "", stderr: stderr || "" });
      };
      try {
        window.ksu.exec(cmd, "{}", cbName);
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          delete window[cbName];
          resolve({ errno: -2, stdout: "", stderr: String(err) });
        }
      }
    });
  }

  function showToast(msg) {
    if (hasKsu() && typeof window.ksu.toast === "function") {
      try {
        window.ksu.toast(msg);
        return;
      } catch (_) {}
    }
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => { el.hidden = true; }, 2400);
  }

  // --- State ---
  let config = cloneObj(DEFAULT_CONFIG);
  let runtime = {};
  let installedApps = [];
  let currentFilter = "all";
  let editingPkg = null;

  // --- Data Loaders ---
  async function loadConfig() {
    if (!hasKsu()) {
      const saved = localStorage.getItem("mi14_nojump_mock_config");
      if (saved) {
        try { config = { ...cloneObj(DEFAULT_CONFIG), ...JSON.parse(saved) }; } catch (_) {}
      }
      return;
    }
    const res = await ksuExec(`cat "${CONFIG_FILE}" 2>/dev/null`);
    if (res.errno === 0 && res.stdout.trim()) {
      try {
        config = { ...cloneObj(DEFAULT_CONFIG), ...JSON.parse(res.stdout) };
      } catch (_) {
        showToast("配置文件解析失败，已使用默认配置");
      }
    }
  }

  async function saveConfigAndApply(silent = false) {
    const jsonText = JSON.stringify(config, null, 2);
    const editor = document.getElementById("rawConfigEditor");
    if (editor) editor.value = jsonText;

    if (!hasKsu()) {
      localStorage.setItem("mi14_nojump_mock_config", jsonText);
      if (!silent) showToast("预览模式：配置已保存");
      renderStatus();
      return;
    }

    const b64 = btoa(unescape(encodeURIComponent(jsonText)));
    const writeRes = await ksuExec(
      `mkdir -p "${CONFIG_DIR}" && printf '%s' '${b64}' | base64 -d > "${CONFIG_FILE}.tmp" && mv "${CONFIG_FILE}.tmp" "${CONFIG_FILE}" && chmod 0644 "${CONFIG_FILE}"`
    );
    if (writeRes.errno !== 0) {
      showToast(`保存失败: ${writeRes.stderr || writeRes.errno}`);
      return;
    }

    await ksuExec(`sh "${APPLY_SCRIPT}" apply`);
    await loadRuntime();
    if (!silent) showToast("配置已保存并应用生效");
  }

  async function loadRuntime() {
    if (!hasKsu()) {
      runtime = {
        device: "houji",
        model: "Xiaomi 14 (浏览器预览)",
        hyperos: "OS2.0 (Demo)",
        android: "15",
        enabled: config.enabled,
        managed_apps_count: Object.values(config.apps).filter(a => a && a.enabled).length,
        zygisk_binary_present: false,
        zygisk_framework_detected: false,
        engine_mode: "system_policy_only",
        updated_at: new Date().toLocaleString()
      };
      renderStatus();
      return;
    }
    const res = await ksuExec(`sh "${APPLY_SCRIPT}" status 2>/dev/null`);
    if (res.errno === 0 && res.stdout.trim()) {
      try {
        runtime = JSON.parse(res.stdout);
      } catch (_) {}
    }
    renderStatus();
  }

  async function loadInstalledApps() {
    if (!hasKsu()) {
      installedApps = [
        { packageName: "com.sina.weibo", appLabel: "微博", isSystem: false },
        { packageName: "com.zhihu.android", appLabel: "知乎", isSystem: false },
        { packageName: "tv.danmaku.bili", appLabel: "哔哩哔哩", isSystem: false },
        { packageName: "com.xingin.xhs", appLabel: "小红书", isSystem: false },
        { packageName: "com.ss.android.ugc.aweme", appLabel: "抖音", isSystem: false },
        { packageName: "com.dragon.read", appLabel: "番茄免费小说", isSystem: false },
        { packageName: "com.miui.video", appLabel: "小米视频", isSystem: true },
        { packageName: "com.android.browser", appLabel: "小米浏览器", isSystem: true }
      ];
      renderAppList();
      return;
    }

    try {
      if (typeof window.ksu.listPackages === "function") {
        const userPkgs = JSON.parse(window.ksu.listPackages("user") || "[]");
        const sysPkgs = JSON.parse(window.ksu.listPackages("system") || "[]");
        const allPkgs = Array.from(new Set([...userPkgs, ...sysPkgs]));
        const sysSet = new Set(sysPkgs);

        if (typeof window.ksu.getPackagesInfo === "function" && allPkgs.length > 0) {
          const infos = [];
          for (let i = 0; i < allPkgs.length; i += 80) {
            const chunk = allPkgs.slice(i, i + 80);
            const raw = window.ksu.getPackagesInfo(JSON.stringify(chunk));
            if (raw) {
              const parsed = JSON.parse(raw);
              if (Array.isArray(parsed)) infos.push(...parsed);
            }
          }
          if (infos.length > 0) {
            installedApps = infos.map(item => ({
              packageName: item.packageName,
              appLabel: item.appLabel || item.packageName,
              isSystem: typeof item.isSystem === "boolean" ? item.isSystem : sysSet.has(item.packageName)
            }));
            sortApps();
            renderAppList();
            return;
          }
        }
      }
    } catch (err) {
      console.warn("Native KSU package API fallback:", err);
    }

    const [uRes, sRes] = await Promise.all([
      ksuExec("pm list packages -3 | sed 's/^package://'"),
      ksuExec("pm list packages -s | sed 's/^package://'")
    ]);
    const list = [];
    (uRes.stdout || "").split(/\r?\n/).filter(Boolean).forEach(pkg => {
      list.push({ packageName: pkg.trim(), appLabel: pkg.trim(), isSystem: false });
    });
    (sRes.stdout || "").split(/\r?\n/).filter(Boolean).forEach(pkg => {
      list.push({ packageName: pkg.trim(), appLabel: pkg.trim(), isSystem: true });
    });
    installedApps = list;
    sortApps();
    renderAppList();
  }

  function sortApps() {
    installedApps.sort((a, b) => {
      const aManaged = config.apps[a.packageName]?.enabled ? 1 : 0;
      const bManaged = config.apps[b.packageName]?.enabled ? 1 : 0;
      if (aManaged !== bManaged) return bManaged - aManaged;
      return a.appLabel.localeCompare(b.appLabel, "zh-CN");
    });
  }

  async function loadLogs() {
    const viewer = document.getElementById("logViewer");
    if (!hasKsu()) {
      viewer.textContent =
        "[2026-12-08 10:15:02] [SYSTEM] 预览模式已启动\n" +
        "[2026-12-08 10:15:18] [BLOCK] com.sina.weibo -> tbopen://m.taobao.com/... (URL Scheme 拦截)\n" +
        "[2026-12-08 10:15:29] [ALLOW] com.sina.weibo -> com.tencent.mm (支付白名单放行)";
      return;
    }
    const res = await ksuExec(`tail -n 120 "${LOG_FILE}" 2>/dev/null`);
    viewer.textContent = res.stdout.trim() || "暂无拦截日志…";
  }

  // --- Renderers ---
  function renderStatus() {
    document.getElementById("masterSwitch").checked = !!config.enabled;
    const managed = Object.values(config.apps).filter(r => r && r.enabled).length;
    document.getElementById("managedCount").textContent = `已管控 ${managed} 个应用`;

    const modelText = runtime.model ? `${runtime.model} · HyperOS ${runtime.hyperos || ""}` : "小米14 · KernelSU";
    document.getElementById("deviceBadge").textContent = modelText;

    const badge = document.getElementById("engineBadge");
    const hint = document.getElementById("engineHint");
    if (!config.enabled) {
      badge.className = "status-pill warn";
      badge.textContent = "已暂停";
      hint.textContent = "全局总开关已关闭，所有应用均按系统默认行为运行。";
    } else if (runtime.engine_mode === "full_zygisk_hook") {
      badge.className = "status-pill ok";
      badge.textContent = "全形式深度拦截已激活";
      hint.textContent = "Zygisk 进程内代理 + HyperOS 系统策略双引擎运行中，前台与后台跳转全面拦截。";
    } else {
      badge.className = "status-pill warn";
      badge.textContent = "系统策略模式";
      hint.textContent = "HyperOS 链式启动/后台弹窗拦截已激活；如需拦截前台 Scheme/DeepLink 跳转，请启用 Zygisk 并放入编译后的 arm64-v8a.so。";
    }

    const sysList = document.getElementById("sysInfoList");
    sysList.innerHTML = [
      ["设备代号", `${runtime.model || "-"} (${runtime.device || "-"})`],
      ["系统版本", `Android ${runtime.android || "-"} / HyperOS ${runtime.hyperos || "-"}`],
      ["Zygisk 模块二进制", runtime.zygisk_binary_present ? "已就绪 (arm64-v8a.so)" : "未编译 (仅系统策略)"],
      ["Zygisk 框架检测", runtime.zygisk_framework_detected ? "已检测到" : "未检测到"],
      ["最近同步时间", runtime.updated_at || "-"]
    ].map(([k, v]) => `<div class="kv"><span>${k}</span><strong>${escapeHtml(v)}</strong></div>`).join("");

    document.getElementById("wlWechat").checked = !!config.payment_whitelist?.wechat;
    document.getElementById("wlAlipay").checked = !!config.payment_whitelist?.alipay;
    document.getElementById("safeModeSwitch").checked = config.safe_mode !== false;
    document.getElementById("globalWhitelistInput").value = (config.global_whitelist || []).join("\n");
    document.getElementById("blockedSchemesInput").value = (config.blocked_schemes || []).join("\n");
    document.getElementById("rawConfigEditor").value = JSON.stringify(config, null, 2);
  }

  function renderAppList() {
    const container = document.getElementById("appList");
    const keyword = (document.getElementById("appSearch").value || "").trim().toLowerCase();

    const filtered = installedApps.filter(app => {
      const rule = config.apps[app.packageName];
      const isManaged = !!(rule && rule.enabled);
      if (currentFilter === "all" && app.isSystem && !isManaged) return false;
      if (currentFilter === "managed" && !isManaged) return false;
      if (keyword) {
        return (
          app.appLabel.toLowerCase().includes(keyword) ||
          app.packageName.toLowerCase().includes(keyword)
        );
      }
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">没有找到符合条件的应用</div>`;
      return;
    }

    const fragment = document.createDocumentFragment();
    filtered.forEach(app => {
      const rule = config.apps[app.packageName];
      const isManaged = !!(rule && rule.enabled);

      const card = document.createElement("div");
      card.className = `app-card${isManaged ? " managed" : ""}`;

      const initialChar = escapeHtml((app.appLabel || "A").slice(0, 1));
      const iconHtml = hasKsu()
        ? `<img src="ksu://icon/${encodeURIComponent(app.packageName)}" alt="" onerror="this.remove();this.parentNode.textContent='${initialChar}'" />`
        : initialChar;

      const tags = [];
      if (isManaged) {
        if (rule.block_cross_app !== false) tags.push("禁跨应用");
        if (rule.block_scheme !== false) tags.push("禁Scheme");
        if (rule.block_browser !== false) tags.push("禁外链");
        if (rule.block_chain_launch !== false) tags.push("禁链式启动");
      }

      card.innerHTML = `
        <div class="app-icon">${iconHtml}</div>
        <div class="app-info">
          <div class="app-name">${escapeHtml(app.appLabel)}</div>
          <div class="app-pkg">${escapeHtml(app.packageName)}</div>
          ${tags.length ? `<div class="app-tags">${tags.map(t => `<span class="mini-tag">${t}</span>`).join("")}</div>` : ""}
        </div>
        <div class="app-actions">
          <button class="btn-gear" title="详细规则">规则</button>
          <label class="switch">
            <input type="checkbox" ${isManaged ? "checked" : ""} />
            <span class="slider"></span>
          </label>
        </div>
      `;

      const toggle = card.querySelector('input[type="checkbox"]');
      toggle.addEventListener("change", async () => {
        if (toggle.checked) {
          config.apps[app.packageName] = { ...DEFAULT_APP_RULE, ...(config.apps[app.packageName] || {}), enabled: true };
        } else if (config.apps[app.packageName]) {
          config.apps[app.packageName].enabled = false;
        }
        renderAppList();
        await saveConfigAndApply();
      });

      const openModal = () => openRuleModal(app);
      card.querySelector(".btn-gear").addEventListener("click", openModal);
      card.querySelector(".app-info").addEventListener("click", openModal);

      fragment.appendChild(card);
    });

    container.innerHTML = "";
    container.appendChild(fragment);
  }

  // --- Per-App Modal ---
  function openRuleModal(app) {
    editingPkg = app.packageName;
    const rule = { ...DEFAULT_APP_RULE, ...(config.apps[editingPkg] || { enabled: false }) };

    document.getElementById("modalAppName").textContent = app.appLabel;
    document.getElementById("modalAppPkg").textContent = app.packageName;
    document.getElementById("ruleEnabled").checked = !!rule.enabled;
    document.getElementById("ruleCrossApp").checked = rule.block_cross_app !== false;
    document.getElementById("ruleScheme").checked = rule.block_scheme !== false;
    document.getElementById("ruleBrowser").checked = rule.block_browser !== false;
    document.getElementById("ruleMarket").checked = rule.block_market !== false;
    document.getElementById("ruleChooser").checked = !!rule.block_chooser;
    document.getElementById("ruleChainLaunch").checked = rule.block_chain_launch !== false;

    syncModalDisabledState();
    document.getElementById("ruleModal").hidden = false;
  }

  function syncModalDisabledState() {
    const enabled = document.getElementById("ruleEnabled").checked;
    document.getElementById("ruleDetails").classList.toggle("disabled", !enabled);
  }

  function closeRuleModal() {
    document.getElementById("ruleModal").hidden = true;
    editingPkg = null;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // --- Event Bindings ---
  function bindEvents() {
    document.querySelectorAll(".tab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
        document.querySelectorAll(".tab-panel").forEach(p => p.classList.remove("active"));
        btn.classList.add("active");
        const tab = btn.dataset.tab;
        document.getElementById(`panel-${tab}`).classList.add("active");
        if (tab === "logs") loadLogs();
        if (tab === "settings") loadRuntime();
      });
    });

    document.getElementById("masterSwitch").addEventListener("change", async (e) => {
      config.enabled = e.target.checked;
      await saveConfigAndApply();
    });

    document.getElementById("btnReapply").addEventListener("click", async () => {
      await saveConfigAndApply();
    });

    document.getElementById("appSearch").addEventListener("input", renderAppList);
    document.querySelectorAll(".chip").forEach(chip => {
      chip.addEventListener("click", () => {
        document.querySelectorAll(".chip").forEach(c => c.classList.remove("active"));
        chip.classList.add("active");
        currentFilter = chip.dataset.filter;
        renderAppList();
      });
    });

    document.getElementById("ruleEnabled").addEventListener("change", syncModalDisabledState);
    document.getElementById("btnCloseModal").addEventListener("click", closeRuleModal);
    document.getElementById("btnCancelModal").addEventListener("click", closeRuleModal);
    document.getElementById("btnSaveAppRule").addEventListener("click", async () => {
      if (!editingPkg) return;
      config.apps[editingPkg] = {
        enabled: document.getElementById("ruleEnabled").checked,
        block_cross_app: document.getElementById("ruleCrossApp").checked,
        block_scheme: document.getElementById("ruleScheme").checked,
        block_browser: document.getElementById("ruleBrowser").checked,
        block_market: document.getElementById("ruleMarket").checked,
        block_chooser: document.getElementById("ruleChooser").checked,
        block_chain_launch: document.getElementById("ruleChainLaunch").checked
      };
      closeRuleModal();
      sortApps();
      renderAppList();
      await saveConfigAndApply();
    });

    const onQuickWhitelistChange = async () => {
      config.payment_whitelist = {
        wechat: document.getElementById("wlWechat").checked,
        alipay: document.getElementById("wlAlipay").checked
      };
      config.safe_mode = document.getElementById("safeModeSwitch").checked;
      await saveConfigAndApply();
    };
    document.getElementById("wlWechat").addEventListener("change", onQuickWhitelistChange);
    document.getElementById("wlAlipay").addEventListener("change", onQuickWhitelistChange);
    document.getElementById("safeModeSwitch").addEventListener("change", onQuickWhitelistChange);

    document.getElementById("btnSaveWhitelist").addEventListener("click", async () => {
      config.global_whitelist = document.getElementById("globalWhitelistInput").value
        .split(/\r?\n/).map(s => s.trim()).filter(Boolean);
      await saveConfigAndApply();
    });

    document.getElementById("btnSaveSchemes").addEventListener("click", async () => {
      config.blocked_schemes = document.getElementById("blockedSchemesInput").value
        .split(/\r?\n/).map(s => s.trim().toLowerCase().replace(/:\/\/.*$/, "")).filter(Boolean);
      await saveConfigAndApply();
    });

    document.getElementById("btnRefreshLogs").addEventListener("click", loadLogs);
    document.getElementById("btnClearLogs").addEventListener("click", async () => {
      if (hasKsu()) await ksuExec(`sh "${APPLY_SCRIPT}" clear_logs`);
      await loadLogs();
      showToast("日志已清空");
    });

    document.getElementById("btnCopyConfig").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(document.getElementById("rawConfigEditor").value);
        showToast("已复制配置 JSON");
      } catch (_) {
        showToast("请手动全选复制");
      }
    });

    document.getElementById("btnImportConfig").addEventListener("click", async () => {
      try {
        const parsed = JSON.parse(document.getElementById("rawConfigEditor").value);
        config = { ...cloneObj(DEFAULT_CONFIG), ...parsed };
        sortApps();
        renderAppList();
        await saveConfigAndApply();
      } catch (_) {
        showToast("JSON 格式有误，请检查后重试");
      }
    });

    document.getElementById("btnResetAll").addEventListener("click", async () => {
      config = cloneObj(DEFAULT_CONFIG);
      if (hasKsu()) await ksuExec(`sh "${APPLY_SCRIPT}" reset`);
      await saveConfigAndApply(true);
      sortApps();
      renderAppList();
      showToast("已恢复默认配置");
    });
  }

  // --- Init ---
  async function init() {
    try {
      bindEvents();
      await loadConfig();
      await loadRuntime();
      await loadInstalledApps();
    } catch (err) {
      const hint = document.getElementById("engineHint");
      if (hint) hint.textContent = `初始化异常: ${err && err.message ? err.message : String(err)}`;
    }
  }

  window.addEventListener("error", (e) => {
    const hint = document.getElementById("engineHint");
    if (hint) hint.textContent = `脚本错误: ${e.message}`;
  });

  document.addEventListener("DOMContentLoaded", init);
})();
