# Mi14 NoJump Guard (小米14防跳转卫士)

专为 **小米14 (`houji` / arm64-v8a / HyperOS / KernelSU)** 设计的指定应用全形式跳转拦截模块，内置原生 **KernelSU WebUI** 管理界面。

## 核心架构（双引擎设计，绝不影响系统与其他应用）

1. **WebUI 配置与系统策略引擎（即刷即用）**
   - 位于 `webroot/`，直接在 KernelSU 管理器中点击模块即可打开图形化界面管理应用名单、细粒度跳转规则、白名单与实时日志。
   - 配置文件持久化存储于 `/data/adb/mi14_nojump/config.json`，升级模块不丢失配置。
   - 自动对指定应用应用 HyperOS 链式启动与后台弹出拦截 (`cmd appops set <pkg> 10021 deny`)，卸载模块时由 `uninstall.sh` 自动恢复默认。

2. **Zygisk 进程内全形式跳转拦截引擎 (`zygisk-src/`)**
   - 因为 Android 原生 Intent Firewall (IFW) 无法按“来源应用”过滤前台跳转，模块内置了完整的 Zygisk API v4 C++ + Java `IActivityTaskManager` 动态代理源码。
   - **零开销、零变砖风险**：仅在用户勾选的受控应用进程内注入并代理 `IActivityTaskManager` Binder 接口；对未勾选应用及 `system_server` / 系统桌面立即 `DLCLOSE` 卸载，**完全不修改系统服务**。
   - **安全放行机制**：自动放行同包名内部页面跳转、系统权限弹窗、文件/相册/相机选择器，并支持一键放行微信/支付宝支付与登录回调。

## 安装方法

1. **即装即用（WebUI + HyperOS 系统策略）**：直接将本 ZIP 刷入 KernelSU 管理器，重启后点击模块的 **WebUI** 按钮配置即可。
2. **启用前台全形式跳转拦截（编译 Zygisk 二进制）**：
   - 需确保设备已安装 **ZygiskNext** 或 **ReZygisk**。
   - 方式 A（推荐，免本地环境）：将模块解压内容推送到个人 GitHub 仓库，自动触发 `.github/workflows/build.yml` 即可在 Actions 中下载包含 `zygisk/arm64-v8a.so` 的完整版刷机包。
   - 方式 B（本地编译）：在安装有 Android NDK 与 SDK Build-Tools 的 Linux/macOS 环境下运行 `./zygisk-src/build.sh`。
