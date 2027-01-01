# neutts-browser
Provides [NeuTTS Mini 1](https://huggingface.co/neuphonic/neutts-mini-1) text-to-speech voices in the browser
(neutts.ttstool.com).

Inference runs in-browser: Neuphonic's NeuTTS C++ runtime compiled to WebAssembly (`engine/`), running the
Q8_0 GGUF model. Model, voices and text data are hosted at
[huggingface.co/ken107/neutts-mini-1](https://huggingface.co/ken107/neutts-mini-1) and cached by the page's service worker.
Voices are pre-made `.mtv` files; the page does no voice cloning.

- `web/`: the page (`npm install`, `npm run build`; `npm run deploy-prod` uploads build/release).
  `web/dist/voices.json` is the voice list.
- `engine/`: how `web/dist/neutts/neutts.{js,wasm}` is built, and Read Aloud's patches to NeuTTS.
- `neutts-eval/`: speed benches from the evaluation.

The model and the NeuTTS runtime are under the NeuTTS Open License 1.1 (`engine/NEUTTS-LICENSE.txt`).
Each voice has its own license, listed in voices.json and on the page.
