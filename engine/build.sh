#!/bin/bash
# Builds web/dist/neutts/neutts.{js,wasm} from Neuphonic's NeuTTS runtime.
# Needs git, cmake and an activated emsdk (source emsdk_env.sh).
# Telemetry is compiled out: NEUTTS_TELEMETRY_DEFAULT=-1 and an empty URL.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${WORK:-$HERE/work}"
NEUTTS_COMMIT=dfd1c3c88297c190f69ca6b7f7b3431373a211fa   # v2.1.0

if [ ! -d "$WORK/neutts" ]; then
  git clone https://github.com/neuphonic/neutts "$WORK/neutts"
  git -C "$WORK/neutts" checkout "$NEUTTS_COMMIT"
  git -C "$WORK/neutts" submodule update --init --recursive
  # Emscripten fixes + WASM SIMD kernels (patches the runtime and its ggml submodule)
  git -C "$WORK/neutts" apply "$HERE/neutts.patch"
  git -C "$WORK/neutts/runtime/third_party/ggml" apply "$HERE/ggml.patch"
fi
SRC="$WORK/neutts/runtime"
COMMON=(-DCMAKE_BUILD_TYPE=Release -DCMAKE_SYSTEM_PROCESSOR=wasm32
  -DNEUTTS_JAPANESE=OFF -DNEUTTS_CLI=OFF -DGGML_NATIVE=OFF
  -DNEUTTS_TELEMETRY_DEFAULT=-1 -DNEUTTS_TELEMETRY_URL=
  "-DCMAKE_C_FLAGS=-msimd128 -pthread -fwasm-exceptions"
  "-DCMAKE_CXX_FLAGS=-msimd128 -pthread -fwasm-exceptions")

# The ICU data packer runs under node during the build and must see the host filesystem,
# so build the data file in its own tree with NODERAWFS.
emcmake cmake -S "$SRC" -B "$WORK/build-icu" "${COMMON[@]}" "-DCMAKE_EXE_LINKER_FLAGS=-pthread -sNODERAWFS=1"
cmake --build "$WORK/build-icu" --target neutts_icu_dat -j
mkdir -p "$WORK/build-web/icu"
cp "$WORK/build-icu/icu/icudt78l.dat" "$WORK/build-web/icu/icudt78l.dat"

LINK="-fwasm-exceptions -pthread -sENVIRONMENT=worker -sMODULARIZE=1 -sEXPORT_NAME=createNeutts \
-sEXPORTED_RUNTIME_METHODS=FS,ccall,cwrap,UTF8ToString,stringToNewUTF8,HEAPF32,HEAP32,getValue,wasmMemory \
-sEXPORTED_FUNCTIONS=_malloc,_free -sFORCE_FILESYSTEM=1 -sALLOW_MEMORY_GROWTH=1 -sMAXIMUM_MEMORY=4GB \
-sINITIAL_MEMORY=256MB -sPTHREAD_POOL_SIZE=8 -sSTACK_SIZE=8MB -sINVOKE_RUN=0 -sEXIT_RUNTIME=0"
emcmake cmake -S "$SRC" -B "$WORK/build-web" "${COMMON[@]}" "-DCMAKE_EXE_LINKER_FLAGS=$LINK" -DNEUTTS_WEB="$HERE/neutts_web.c"
cmake --build "$WORK/build-web" --target neutts-web -j

mkdir -p "$HERE/../web/dist/neutts"
cp "$WORK/build-web/neutts.js" "$WORK/build-web/neutts.wasm" "$HERE/../web/dist/neutts/"
echo "Built web/dist/neutts/neutts.{js,wasm}"
