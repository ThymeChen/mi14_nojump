#!/usr/bin/env bash
# Compiles JumpGuardHook.java -> classes.dex -> embedded_dex.h -> zygisk/arm64-v8a.so
# and repacks the full Mi14 NoJump Guard KernelSU module ZIP.
# Requirements: ANDROID_NDK_HOME, ANDROID_HOME (build-tools with d8 & platforms/android-34+), cmake, ninja, javac, xxd, zip.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
MOD_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
BUILD_DIR="$SCRIPT_DIR/build"
rm -rf "$BUILD_DIR"
mkdir -p "$BUILD_DIR/classes" "$BUILD_DIR/dex" "$BUILD_DIR/cmake"

: "${ANDROID_NDK_HOME:?Please set ANDROID_NDK_HOME}"
: "${ANDROID_HOME:?Please set ANDROID_HOME}"

ANDROID_JAR=$(ls "$ANDROID_HOME"/platforms/android-*/android.jar | sort -V | tail -n 1)
D8_BIN=$(ls "$ANDROID_HOME"/build-tools/*/d8 | sort -V | tail -n 1)

echo "[1/4] Compiling JumpGuardHook.java ..."
javac -source 11 -target 11 -cp "$ANDROID_JAR"   -d "$BUILD_DIR/classes"   "$SCRIPT_DIR/java/com/mi14/nojump/JumpGuardHook.java"

echo "[2/4] Converting to classes.dex via d8 ..."
"$D8_BIN" --min-api 33 --output "$BUILD_DIR/dex"   "$BUILD_DIR"/classes/com/mi14/nojump/*.class

echo "[3/4] Generating embedded_dex.h ..."
xxd -i "$BUILD_DIR/dex/classes.dex"   | sed 's/unsigned char .*\[\]/static const unsigned char kJumpGuardDex[]/'   | sed '/unsigned int .*_len/d' > "$BUILD_DIR/cmake/embedded_dex.h"

echo "[4/4] Building arm64-v8a.so via NDK CMake ..."
cmake -S "$SCRIPT_DIR" -B "$BUILD_DIR/cmake"   -DCMAKE_TOOLCHAIN_FILE="$ANDROID_NDK_HOME/build/cmake/android.toolchain.cmake"   -DANDROID_ABI=arm64-v8a   -DANDROID_PLATFORM=android-33   -DCMAKE_BUILD_TYPE=Release
cmake --build "$BUILD_DIR/cmake" -j"$(nproc)"

mkdir -p "$MOD_ROOT/zygisk"
cp "$BUILD_DIR/cmake/libmi14_nojump.so" "$MOD_ROOT/zygisk/arm64-v8a.so"

OUT_ZIP="$MOD_ROOT/mi14_nojump_ksu_full_arm64.zip"
(cd "$MOD_ROOT" && zip -r "$OUT_ZIP" module.prop customize.sh service.sh action.sh uninstall.sh scripts webroot zygisk README.md)
echo "Done! Flashable full module: $OUT_ZIP"
