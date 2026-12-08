// Mi14 NoJump Guard - Zygisk v4 Native Loader & Root Companion
// Injects JumpGuardHook.dex ONLY into user-selected target apps; immediately unloads for all other apps.

#include <android/log.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>

#include <cstdint>
#include <cstring>
#include <fstream>
#include <sstream>
#include <string>
#include <vector>

#include "zygisk.hpp"

#if __has_include("embedded_dex.h")
#include "embedded_dex.h"
#define HAS_EMBEDDED_DEX 1
#else
#define HAS_EMBEDDED_DEX 0
#endif

#define LOGI(...) __android_log_print(ANDROID_LOG_INFO, "Mi14NoJump", __VA_ARGS__)
#define LOGE(...) __android_log_print(ANDROID_LOG_ERROR, "Mi14NoJump", __VA_ARGS__)

static constexpr const char *kConfigPath = "/data/adb/mi14_nojump/config.json";
static constexpr const char *kLogPath = "/data/adb/mi14_nojump/intercept.log";

enum CompanionCmd : uint8_t {
    CMD_GET_CONFIG = 1,
    CMD_APPEND_LOG = 2,
};

static bool writeAll(int fd, const void *buf, size_t len) {
    const auto *p = static_cast<const uint8_t *>(buf);
    while (len > 0) {
        ssize_t n = write(fd, p, len);
        if (n <= 0) return false;
        p += n;
        len -= static_cast<size_t>(n);
    }
    return true;
}

static bool readAll(int fd, void *buf, size_t len) {
    auto *p = static_cast<uint8_t *>(buf);
    while (len > 0) {
        ssize_t n = read(fd, p, len);
        if (n <= 0) return false;
        p += n;
        len -= static_cast<size_t>(n);
    }
    return true;
}

// Companion runs as root in zygiskd, so target apps never need permission to read /data/adb/
static void companionHandler(int clientFd) {
    uint8_t cmd = 0;
    if (!readAll(clientFd, &cmd, 1)) return;

    if (cmd == CMD_GET_CONFIG) {
        std::ifstream ifs(kConfigPath, std::ios::binary);
        std::string content;
        if (ifs.is_open()) {
            std::ostringstream ss;
            ss << ifs.rdbuf();
            content = ss.str();
        }
        uint32_t len = static_cast<uint32_t>(content.size());
        writeAll(clientFd, &len, sizeof(len));
        if (len > 0) writeAll(clientFd, content.data(), len);
    } else if (cmd == CMD_APPEND_LOG) {
        uint32_t len = 0;
        if (!readAll(clientFd, &len, sizeof(len)) || len == 0 || len > 4096) return;
        std::string line(len, '\0');
        if (!readAll(clientFd, line.data(), len)) return;
        std::ofstream ofs(kLogPath, std::ios::app);
        if (ofs.is_open()) {
            ofs << line << "\n";
        }
    }
}

class Mi14NoJumpModule : public zygisk::ModuleBase {
public:
    void onLoad(zygisk::Api *api, JNIEnv *env) override {
        api_ = api;
        env_ = env;
    }

    void preAppSpecialize(zygisk::AppSpecializeArgs *args) override {
        if (!args || !args->nice_name) {
            api_->setOption(zygisk::DLCLOSE_MODULE_LIBRARY);
            return;
        }
        const char *proc = env_->GetStringUTFChars(args->nice_name, nullptr);
        if (!proc) {
            api_->setOption(zygisk::DLCLOSE_MODULE_LIBRARY);
            return;
        }
        std::string procName(proc);
        env_->ReleaseStringUTFChars(args->nice_name, proc);

        // Extract base package name (before ':')
        size_t colon = procName.find(':');
        pkgName_ = (colon == std::string::npos) ? procName : procName.substr(0, colon);

        // Never hook system_server or critical Android/HyperOS core processes
        if (pkgName_ == "android" || pkgName_ == "system_server" ||
            pkgName_ == "com.android.systemui" || pkgName_ == "com.miui.home") {
            api_->setOption(zygisk::DLCLOSE_MODULE_LIBRARY);
            return;
        }

        // Fetch config.json from root companion
        int fd = api_->connectCompanion();
        if (fd < 0) {
            api_->setOption(zygisk::DLCLOSE_MODULE_LIBRARY);
            return;
        }
        uint8_t cmd = CMD_GET_CONFIG;
        writeAll(fd, &cmd, 1);
        uint32_t len = 0;
        if (readAll(fd, &len, sizeof(len)) && len > 0 && len < 1024 * 1024) {
            configJson_.resize(len);
            if (!readAll(fd, configJson_.data(), len)) {
                configJson_.clear();
            }
        }
        close(fd);

        // Fast check: only stay loaded if global enabled AND this package appears in config.json
        bool globalEnabled = configJson_.find("\"enabled\"") != std::string::npos &&
                             configJson_.find("\"enabled\": true") != std::string::npos ||
                             configJson_.find("\"enabled\":true") != std::string::npos;
        std::string pkgNeedle = "\"" + pkgName_ + "\"";
        if (!globalEnabled || configJson_.find(pkgNeedle) == std::string::npos) {
            api_->setOption(zygisk::DLCLOSE_MODULE_LIBRARY);
            return;
        }

        shouldHook_ = true;
    }

    void postAppSpecialize(const zygisk::AppSpecializeArgs *args) override {
        if (!shouldHook_) return;
#if HAS_EMBEDDED_DEX
        injectDexHook();
#else
        LOGE("embedded_dex.h missing; compile via build.sh to embed JumpGuardHook.dex");
#endif
    }

private:
#if HAS_EMBEDDED_DEX
    void injectDexHook() {
        jobject byteBuf = env_->NewDirectByteBuffer(
            const_cast<unsigned char *>(kJumpGuardDex), sizeof(kJumpGuardDex));
        if (!byteBuf) return;

        jclass clsClassLoader = env_->FindClass("java/lang/ClassLoader");
        jmethodID mGetSysCL = env_->GetStaticMethodID(
            clsClassLoader, "getSystemClassLoader", "()Ljava/lang/ClassLoader;");
        jobject sysCL = env_->CallStaticObjectMethod(clsClassLoader, mGetSysCL);

        jclass clsInMem = env_->FindClass("dalvik/system/InMemoryDexClassLoader");
        jmethodID ctor = env_->GetMethodID(
            clsInMem, "<init>", "(Ljava/nio/ByteBuffer;Ljava/lang/ClassLoader;)V");
        jobject dexCL = env_->NewObject(clsInMem, ctor, byteBuf, sysCL);
        if (!dexCL || env_->ExceptionCheck()) {
            env_->ExceptionClear();
            return;
        }

        jmethodID mLoadClass = env_->GetMethodID(
            clsClassLoader, "loadClass", "(Ljava/lang/String;)Ljava/lang/Class;");
        jstring clsName = env_->NewStringUTF("com.mi14.nojump.JumpGuardHook");
        auto hookCls = static_cast<jclass>(env_->CallObjectMethod(dexCL, mLoadClass, clsName));
        if (!hookCls || env_->ExceptionCheck()) {
            env_->ExceptionClear();
            return;
        }

        jmethodID mInit = env_->GetStaticMethodID(
            hookCls, "install", "(Ljava/lang/String;Ljava/lang/String;)V");
        if (mInit) {
            jstring jPkg = env_->NewStringUTF(pkgName_.c_str());
            jstring jCfg = env_->NewStringUTF(configJson_.c_str());
            env_->CallStaticVoidMethod(hookCls, mInit, jPkg, jCfg);
            if (env_->ExceptionCheck()) {
                env_->ExceptionClear();
            } else {
                LOGI("JumpGuardHook installed for %s", pkgName_.c_str());
            }
        }
    }
#endif

    zygisk::Api *api_ = nullptr;
    JNIEnv *env_ = nullptr;
    std::string pkgName_;
    std::string configJson_;
    bool shouldHook_ = false;
};

REGISTER_ZYGISK_MODULE(Mi14NoJumpModule)
REGISTER_ZYGISK_COMPANION(companionHandler)
