package com.mi14.nojump;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.util.HashSet;
import java.util.Set;

/**
 * Mi14 NoJump Guard - In-Process ActivityTaskManager Binder Proxy
 *
 * Wraps ActivityTaskManager.IActivityTaskManagerSingleton inside ONLY the target app's
 * process (zero system_server modification, zero bootloop risk, zero impact on other apps).
 * Intercepts all outbound startActivity / startActivities / startActivityIntentSender IPC calls
 * while preserving same-package navigation and system critical UI (permissions, file pickers).
 */
public final class JumpGuardHook {
    private static final String TAG = "Mi14NoJump";

    private static String sSelfPkg;
    private static boolean sSafeMode = true;
    private static boolean sBlockCrossApp = true;
    private static boolean sBlockScheme = true;
    private static boolean sBlockBrowser = true;
    private static boolean sBlockMarket = true;
    private static boolean sBlockChooser = false;

    private static final Set<String> sWhitelist = new HashSet<>();
    private static final Set<String> sBlockedSchemes = new HashSet<>();

    public static void install(String selfPkg, String configJson) {
        sSelfPkg = selfPkg;
        if (!parseConfig(selfPkg, configJson)) {
            return;
        }
        hookActivityTaskManager();
    }

    private static boolean parseConfig(String pkg, String jsonStr) {
        try {
            JSONObject root = new JSONObject(jsonStr);
            if (!root.optBoolean("enabled", true)) return false;
            sSafeMode = root.optBoolean("safe_mode", true);

            JSONObject apps = root.optJSONObject("apps");
            if (apps == null || !apps.has(pkg)) return false;
            JSONObject rule = apps.getJSONObject(pkg);
            if (!rule.optBoolean("enabled", false)) return false;

            sBlockCrossApp = rule.optBoolean("block_cross_app", true);
            sBlockScheme = rule.optBoolean("block_scheme", true);
            sBlockBrowser = rule.optBoolean("block_browser", true);
            sBlockMarket = rule.optBoolean("block_market", true);
            sBlockChooser = rule.optBoolean("block_chooser", false);

            sWhitelist.clear();
            JSONArray wl = root.optJSONArray("global_whitelist");
            if (wl != null) {
                for (int i = 0; i < wl.length(); i++) {
                    sWhitelist.add(wl.optString(i));
                }
            }
            JSONObject pay = root.optJSONObject("payment_whitelist");
            if (pay != null) {
                if (pay.optBoolean("wechat", true)) sWhitelist.add("com.tencent.mm");
                if (pay.optBoolean("alipay", true)) sWhitelist.add("com.eg.android.AlipayGphone");
            }

            sBlockedSchemes.clear();
            JSONArray schemes = root.optJSONArray("blocked_schemes");
            if (schemes != null) {
                for (int i = 0; i < schemes.length(); i++) {
                    sBlockedSchemes.add(schemes.optString(i).toLowerCase());
                }
            }
            return true;
        } catch (Throwable t) {
            Log.e(TAG, "parseConfig failed", t);
            return false;
        }
    }

    private static void hookActivityTaskManager() {
        try {
            Class<?> atmClass = Class.forName("android.app.ActivityTaskManager");
            Field singletonField = atmClass.getDeclaredField("IActivityTaskManagerSingleton");
            singletonField.setAccessible(true);
            Object singleton = singletonField.get(null);

            Class<?> singletonClass = Class.forName("android.util.Singleton");
            Method getMethod = singletonClass.getDeclaredMethod("get");
            getMethod.setAccessible(true);
            final Object originalAtm = getMethod.invoke(singleton);
            if (originalAtm == null) return;

            Class<?> iAtmClass = Class.forName("android.app.IActivityTaskManager");
            Object proxy = Proxy.newProxyInstance(
                iAtmClass.getClassLoader(),
                new Class<?>[]{iAtmClass},
                new AtmInvocationHandler(originalAtm)
            );

            Field instanceField = singletonClass.getDeclaredField("mInstance");
            instanceField.setAccessible(true);
            instanceField.set(singleton, proxy);
            Log.i(TAG, "IActivityTaskManager hooked cleanly for " + sSelfPkg);
        } catch (Throwable t) {
            Log.e(TAG, "hookActivityTaskManager failed", t);
        }
    }

    private static boolean shouldBlockIntent(Intent intent) {
        if (intent == null) return false;

        String action = intent.getAction();
        ComponentName comp = intent.getComponent();
        String targetPkg = intent.getPackage();
        if (comp != null && comp.getPackageName() != null) {
            targetPkg = comp.getPackageName();
        }

        // 1. Always allow same-package internal navigation
        if (targetPkg != null && targetPkg.equals(sSelfPkg)) {
            return false;
        }

        // 2. Always allow safe system dialogs & user-whitelisted target apps
        if (targetPkg != null && sWhitelist.contains(targetPkg)) {
            return false;
        }
        if (sSafeMode && action != null) {
            if (action.equals("android.content.pm.action.REQUEST_PERMISSIONS") ||
                action.equals("android.media.action.IMAGE_CAPTURE") ||
                action.equals("android.intent.action.OPEN_DOCUMENT") ||
                action.equals("android.intent.action.GET_CONTENT") ||
                action.equals("android.provider.action.PICK_IMAGES")) {
                return false;
            }
        }

        // 3. Inspect URI / Scheme
        Uri data = intent.getData();
        String scheme = (data != null && data.getScheme() != null)
            ? data.getScheme().toLowerCase() : null;

        if (sBlockMarket) {
            if ("market".equals(scheme) || "mimarket".equals(scheme) ||
                "com.xiaomi.market".equals(targetPkg)) {
                return true;
            }
        }

        if (sBlockScheme && scheme != null &&
            !"http".equals(scheme) && !"https".equals(scheme) &&
            !"content".equals(scheme) && !"file".equals(scheme)) {
            if (sBlockedSchemes.isEmpty() || sBlockedSchemes.contains(scheme)) {
                return true;
            }
            // Any other custom third-party URL scheme
            return true;
        }

        if (sBlockBrowser && Intent.ACTION_VIEW.equals(action) &&
            ("http".equals(scheme) || "https".equals(scheme))) {
            return true;
        }

        if (sBlockChooser &&
            (Intent.ACTION_CHOOSER.equals(action) || Intent.ACTION_SEND.equals(action))) {
            return true;
        }

        // 4. Explicit jump to any other third-party package
        if (sBlockCrossApp && targetPkg != null && !targetPkg.equals(sSelfPkg)) {
            return true;
        }

        return false;
    }

    private static final class AtmInvocationHandler implements InvocationHandler {
        private final Object target;

        AtmInvocationHandler(Object target) {
            this.target = target;
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args) throws Throwable {
            String name = method.getName();
            if (args != null && (name.startsWith("startActivity") || name.equals("startActivities"))) {
                for (Object arg : args) {
                    if (arg instanceof Intent) {
                        Intent intent = (Intent) arg;
                        if (shouldBlockIntent(intent)) {
                            Log.i(TAG, "[BLOCK] " + sSelfPkg + " -> " + intent);
                            return returnSilentSuccess(method);
                        }
                    } else if (arg instanceof Intent[]) {
                        for (Intent intent : (Intent[]) arg) {
                            if (shouldBlockIntent(intent)) {
                                Log.i(TAG, "[BLOCK] " + sSelfPkg + " -> " + intent);
                                return returnSilentSuccess(method);
                            }
                        }
                    }
                }
            }
            return method.invoke(target, args);
        }

        private Object returnSilentSuccess(Method method) {
            Class<?> ret = method.getReturnType();
            if (ret == int.class) return 0; // ActivityManager.START_SUCCESS (silent drop, no crash)
            if (ret == boolean.class) return false;
            return null;
        }
    }
}
