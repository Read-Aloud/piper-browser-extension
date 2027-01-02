# NeuTTS engine for the web page

`web/dist/neutts/neutts.{js,wasm}` is Neuphonic's NeuTTS runtime
([github.com/neuphonic/neutts](https://github.com/neuphonic/neutts), v2.1.0, commit in `build.sh`)
compiled to WebAssembly with Emscripten, plus the small C API in `neutts_web.c`.

NeuTTS is licensed under the NeuTTS Open License 1.1 (`NEUTTS-LICENSE.txt`). Read Aloud modified it; the
modifications are exactly the two patches here:

- `neutts.patch` (runtime): ICU data embedded with `#embed` under Emscripten, a missing `<vector>` include,
  WASM SIMD kernels for the matmul chain and the snake activation's sine, and build targets for
  `neutts_web.c` and the speed bench. It also has a 4-row Q8_0 matmul kernel for WASM SIMD
  (`neurun/q8_0_wasm.cpp`, `neurun/wasm.h`, hooked into the llamafile sgemm overlay) and skips mmap under
  Emscripten. Both come from alexodus's WebAssembly build (github.com/alexodus/neutts, branch runtime-wasm,
  neuphonic/neutts#150), under the same license.
- `ggml.patch` (the pinned ggml submodule): selects ggml's WASM SIMD path under Emscripten, exact SIMD
  f16-to-f32 widening, and a SIMD f16 dot product.

Telemetry is compiled out (`-DNEUTTS_TELEMETRY_DEFAULT=-1 -DNEUTTS_TELEMETRY_URL=`). Japanese is off
(it needs a 107 MB dictionary).

Build: activate emsdk (`source emsdk_env.sh`), then `./build.sh`. Sources and build trees go in
`engine/work/` (set `WORK` to change that).

`../neutts-eval/` has the speed benches used to evaluate the model.
