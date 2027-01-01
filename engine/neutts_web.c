// Read Aloud: a small C API over libneutts for the browser build (neutts.js / neutts.wasm).
// Files are read from Emscripten's in-memory file system, written there by the page's worker.
#include "neutts.h"
#include <emscripten/emscripten.h>
#include <stdlib.h>
#include <string.h>

static neutts_model * model;

EMSCRIPTEN_KEEPALIVE const char * nt_error(void) { return neutts_last_error(); }

EMSCRIPTEN_KEEPALIVE int nt_open(const char * backbone, const char * decoder, const char * data_dir, int n_threads) {
    if (model) return NEUTTS_OK;
    neutts_options o = neutts_options_default();
    o.n_threads = n_threads;
    o.data_dir = data_dir;
    o.neural_engine = NEUTTS_NEURAL_ENGINE_OFF;
    o.telemetry = 0;
    return neutts_model_open(backbone, decoder, &o, &model);
}

EMSCRIPTEN_KEEPALIVE void nt_close(void) {
    if (model) neutts_model_close(model);
    model = NULL;
}

EMSCRIPTEN_KEEPALIVE neutts_voice * nt_voice_open(const char * path, const char * transcript, const char * language) {
    neutts_voice * v = NULL;
    if (!model || neutts_voice_open(model, path, transcript, language, &v) != NEUTTS_OK) return NULL;
    return v;
}

EMSCRIPTEN_KEEPALIVE void nt_voice_close(neutts_voice * v) { neutts_voice_close(v); }

typedef struct { float * buf; size_t n, cap; int failed; } Acc;

static int on_audio(const float * s, size_t n, void * user) {
    Acc * a = (Acc *) user;
    if (a->n + n > a->cap) {
        size_t cap = a->cap ? a->cap : 24000 * 8;
        while (cap < a->n + n) cap *= 2;
        float * b = (float *) realloc(a->buf, cap * sizeof(float));
        if (!b) { a->failed = 1; return 0; }
        a->buf = b;
        a->cap = cap;
    }
    memcpy(a->buf + a->n, s, n * sizeof(float));
    a->n += n;
    return 1;
}

// 24 kHz mono samples of the text, sentence by sentence (the 30 s limit is per sentence); NULL on failure.
// *out_n gets the sample count. Free with nt_free.
EMSCRIPTEN_KEEPALIVE float * nt_synthesize(neutts_voice * v, const char * text, const char * language, int seed, int * out_n) {
    *out_n = 0;
    if (!model || !v) return NULL;
    neutts_stream_options so = neutts_stream_options_default();
    so.sentences = 1;
    Acc a = {0};
    const neutts_status s = neutts_synthesize_stream_ex(model, v, text, language, (uint64_t) (unsigned) seed, &so,
                                                        on_audio, NULL, NULL, &a, NULL);
    if (s != NEUTTS_OK || a.failed) {
        free(a.buf);
        return NULL;
    }
    if (!a.buf) a.buf = (float *) malloc(sizeof(float));
    *out_n = (int) a.n;
    return a.buf;
}

EMSCRIPTEN_KEEPALIVE void nt_free(void * p) { free(p); }
