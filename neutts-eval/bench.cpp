// NeuTTS Mini 1 speed bench: warm-up, then each line of a text file, streamed.
// usage: bench BACKBONE DECODER VOICE.mtv VOICE_TEXT THREADS TEXTFILE [LANG] [OUT.wav]
#include "neutts.h"
#include <chrono>
#include <cstdio>
#include <fstream>
#include <string>
#include <vector>
using clk = std::chrono::steady_clock;
static double ms(clk::time_point t) { return std::chrono::duration<double, std::milli>(clk::now() - t).count(); }
struct St { clk::time_point t0; double first = -1; std::vector<float> * all; };
static int on_audio(const float * s, size_t n, void * u) {
    St * st = (St *) u;
    if (st->first < 0) st->first = ms(st->t0);
    if (st->all) st->all->insert(st->all->end(), s, s + n);
    return 1;
}
static void wav(const char * path, const std::vector<float> & pcm) {
    FILE * f = fopen(path, "wb"); if (!f) return;
    uint32_t n = pcm.size(), rate = 24000, br = rate * 2, sz = 36 + n * 2; uint16_t ba = 2, bits = 16, pcmfmt = 1, ch = 1; uint32_t fmtsz = 16, dsz = n * 2;
    fwrite("RIFF", 1, 4, f); fwrite(&sz, 4, 1, f); fwrite("WAVEfmt ", 1, 8, f); fwrite(&fmtsz, 4, 1, f);
    fwrite(&pcmfmt, 2, 1, f); fwrite(&ch, 2, 1, f); fwrite(&rate, 4, 1, f); fwrite(&br, 4, 1, f); fwrite(&ba, 2, 1, f); fwrite(&bits, 2, 1, f);
    fwrite("data", 1, 4, f); fwrite(&dsz, 4, 1, f);
    for (float v : pcm) { if (v > 1) v = 1; if (v < -1) v = -1; int16_t s = (int16_t) (v * 32767); fwrite(&s, 2, 1, f); }
    fclose(f);
}
int main(int argc, char ** argv) {
    if (argc < 7) { fprintf(stderr, "usage: bench BACKBONE DECODER VOICE VOICE_TEXT THREADS TEXTFILE [LANG] [OUT.wav]\n"); return 2; }
    const char * lang = argc > 7 ? argv[7] : "en";
    neutts_options o = neutts_options_default();
    o.n_threads = atoi(argv[5]); o.telemetry = 0; o.neural_engine = NEUTTS_NEURAL_ENGINE_OFF;
    std::string bb = argv[1]; o.data_dir = getenv("NEUTTS_DATA");
    neutts_model * m = nullptr; auto t = clk::now();
    if (neutts_model_open(argv[1], argv[2], &o, &m) != NEUTTS_OK) { fprintf(stderr, "open: %s\n", neutts_last_error()); return 1; }
    fprintf(stderr, "model open %.0f ms\n", ms(t));
    neutts_voice * v = nullptr;
    if (neutts_voice_open(m, argv[3], argv[4], lang, &v) != NEUTTS_OK) { fprintf(stderr, "voice: %s\n", neutts_last_error()); return 1; }
    std::vector<std::string> lines; { std::ifstream in(argv[6]); std::string l; while (std::getline(in, l)) if (!l.empty()) lines.push_back(l); }
    { St st{clk::now(), -1, nullptr}; neutts_audio * a = nullptr; t = clk::now();
      neutts_synthesize_stream(m, v, "This is a warm up sentence.", lang, 1, on_audio, &st, &a); neutts_audio_free(a);
      fprintf(stderr, "warm-up %.0f ms\n", ms(t)); }
    std::vector<float> all; double tot_ms = 0, tot_s = 0;
    for (size_t i = 0; i < lines.size(); ++i) {
        St st{clk::now(), -1, &all}; neutts_audio * a = nullptr;
        if (neutts_synthesize_stream(m, v, lines[i].c_str(), lang, 42, on_audio, &st, &a) != NEUTTS_OK) { fprintf(stderr, "synth: %s\n", neutts_last_error()); return 1; }
        double el = ms(st.t0); size_t n = 0; neutts_audio_samples(a, &n); double secs = n / 24000.0;
        fprintf(stderr, "  [%zu] %.2f s audio in %.0f ms, x%.2f real time, first audio %.0f ms\n", i, secs, el, secs * 1000 / el, st.first);
        tot_ms += el; tot_s += secs; neutts_audio_free(a);
        all.insert(all.end(), 4800, 0.f);
    }
    printf("RESULT threads=%s audio=%.2fs time=%.0fms speed=x%.2f real time\n", argv[5], tot_s, tot_ms, tot_s * 1000 / tot_ms);
    if (argc > 8) wav(argv[8], all);
    neutts_voice_close(v); neutts_model_close(m);
    return 0;
}
