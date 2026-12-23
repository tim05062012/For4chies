"""Build whisper.cpp JNI libraries for Android (arm64-v8a + x86_64).

Requires Android NDK (ANDROID_NDK_HOME or C:/Android/Sdk/ndk/<latest>) and
Android SDK CMake/Ninja. Sources are taken from .engine-cache/whisper.cpp
(cloned automatically if missing).
"""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".engine-cache"
WHISPER_SRC = CACHE / "whisper.cpp"
NATIVE = ROOT / "mobile" / "native"
JNI_LIBS = ROOT / "android" / "app" / "src" / "main" / "jniLibs"
SDK = Path(os.environ.get("ANDROID_HOME") or os.environ.get("ANDROID_SDK_ROOT") or r"C:\Android\Sdk")
ABIS = ["arm64-v8a", "x86_64"]


def find_ndk() -> Path:
    env = os.environ.get("ANDROID_NDK_HOME")
    if env and Path(env).exists():
        return Path(env)
    ndks = sorted((SDK / "ndk").glob("*"))
    if not ndks:
        raise RuntimeError("Android NDK not found")
    return ndks[-1]


def find_cmake_bin() -> tuple[Path, Path]:
    cmakes = sorted((SDK / "cmake").glob("*"))
    if not cmakes:
        raise RuntimeError("Android SDK CMake not found")
    base = cmakes[-1] / "bin"
    cmake = base / "cmake.exe"
    ninja = base / "ninja.exe"
    if not cmake.exists():
        raise RuntimeError(f"cmake.exe not found in {base}")
    return cmake, ninja


def ensure_whisper() -> None:
    if (WHISPER_SRC / "include" / "whisper.h").exists():
        return
    CACHE.mkdir(parents=True, exist_ok=True)
    print("Cloning whisper.cpp...")
    subprocess.run(["git", "clone", "--depth", "1", "https://github.com/ggml-org/whisper.cpp.git", str(WHISPER_SRC)], check=True)


def build() -> None:
    ndk = find_ndk()
    cmake, ninja = find_cmake_bin()
    toolchain = ndk / "build" / "cmake" / "android.toolchain.cmake"
    print(f"NDK: {ndk.name}; CMake: {cmake}")
    for abi in ABIS:
        build_dir = CACHE / "android" / f"whisper-build-{abi}"
        if build_dir.exists():
            shutil.rmtree(build_dir, ignore_errors=True)
        build_dir.mkdir(parents=True, exist_ok=True)
        cmd = [
            str(cmake), "-S", str(NATIVE), "-B", str(build_dir),
            "-G", "Ninja",
            f"-DCMAKE_MAKE_PROGRAM={ninja}",
            f"-DCMAKE_TOOLCHAIN_FILE={toolchain}",
            f"-DANDROID_ABI={abi}",
            "-DANDROID_PLATFORM=android-26",
            "-DCMAKE_BUILD_TYPE=Release",
            f"-DWHISPER_SRC={WHISPER_SRC.as_posix()}",
        ]
        subprocess.run(cmd, check=True)
        subprocess.run([str(cmake), "--build", str(build_dir), "--target", "whisper_jni", "--parallel", str(max(1, (os.cpu_count() or 8)))], check=True)
        out_dir = JNI_LIBS / abi
        out_dir.mkdir(parents=True, exist_ok=True)
        # Collect all shared libraries (whisper_jni at build root, whisper + ggml in bin/).
        candidates = list((build_dir / "bin").glob("*.so")) + list(build_dir.glob("*.so"))
        if not any(p.name == "libwhisper_jni.so" for p in candidates):
            candidates += list(build_dir.rglob("*.so"))
        copied = set()
        for so in candidates:
            dest = out_dir / so.name
            shutil.copy2(so, dest)
            copied.add(so.name)
        print(f"{abi}: packaged {sorted(copied)}")
        if "libwhisper_jni.so" not in copied:
            raise RuntimeError(f"libwhisper_jni.so was not produced for {abi}")


if __name__ == "__main__":
    ensure_whisper()
    build()
    print("Android native libraries ready in", JNI_LIBS)
