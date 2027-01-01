# NeuTTS Mini 1 in-browser eval (Read Aloud)

WASM builds of Neuphonic's NeuTTS runtime (github.com/neuphonic/neutts at the commit in NEUTTS_COMMIT, v2.1.0),
modified by Read Aloud for Emscripten (../engine/neutts.patch and ../engine/ggml.patch) and built with telemetry disabled
(-DNEUTTS_TELEMETRY_DEFAULT=-1 -DNEUTTS_TELEMETRY_URL=). NeuTTS is under the NeuTTS Open License 1.1 (NEUTTS-LICENSE.txt).

- `bench.cpp`: speed bench (warm-up, then each line of a text file streamed; prints x real time and first-audio time).
- `node/`: bench for Node (NODERAWFS): `node node/neutts-bench.js BACKBONE DECODER VOICE.mtv "VOICE TRANSCRIPT" THREADS text-en.txt en out.wav`
  (set NEUTTS_DATA=<folder with base/ english/ ... acronyms>).
- `web/`: browser bench. Needs `models/` (backbone + decoder gguf), `voices/` (from the neutts pip wheel: neutts/voices) and
  `data/` (neutts/neutts-data) beside it, then `node serve.mjs` and open http://localhost:8123/web/ .

Build: emsdk latest, `emcmake cmake -S runtime -B build-web -DCMAKE_SYSTEM_PROCESSOR=wasm32 -DNEUTTS_JAPANESE=OFF
-DNEUTTS_CLI=OFF -DNEUTTS_TELEMETRY_DEFAULT=-1 -DNEUTTS_TELEMETRY_URL= -DGGML_NATIVE=OFF
-DCMAKE_C_FLAGS="-msimd128 -pthread -fwasm-exceptions" -DCMAKE_CXX_FLAGS="-msimd128 -pthread -fwasm-exceptions" -DNEUTTS_BENCH=$PWD/bench.cpp` plus -fwasm-exceptions and the
linker flags in the thread notes (web: MODULARIZE, PROXY_TO_PTHREAD, INVOKE_RUN=0; node: NODERAWFS).
