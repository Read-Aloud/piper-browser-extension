#include "../../neu/repo/runtime/src/runtime/src/matmul_chain.cpp"
#include <random>
#include <chrono>
using namespace neurun::chain;
int main() {
    std::mt19937 g(1); std::uniform_real_distribution<float> d(-1, 1);
    const int64_t n = 128, ldx = n + 3, K0 = 19, K1 = 300;
    std::vector<float> XT((K1 + 3) * ldx), W0(K0 * 32), W1(K1 * 32), ref(n * 32), got;
    for (auto & v : XT) v = d(g); for (auto & v : W0) v = d(g); for (auto & v : W1) v = d(g); for (auto & v : ref) v = d(g);
    const Seg segs[2] = {{XT.data(), W0.data(), K0}, {XT.data() + 3, W1.data(), K1}};
    for (int rows : {32, 16, 3}) {
        got = ref; std::vector<float> r = ref;
        Panel p = rows < 8 ? Panel::thin : Panel::wasm;
        auto t = std::chrono::steady_clock::now();
        for (int i = 0; i < 20; ++i) { r = ref; run_panel(Panel::scalar, segs, 2, ldx, r.data(), n, rows, true); }
        double ts = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count();
        t = std::chrono::steady_clock::now();
        for (int i = 0; i < 20; ++i) { got = ref; run_panel(p, segs, 2, ldx, got.data(), n, rows, true); }
        double tw = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t).count();
        double maxe = 0;
        for (int64_t tt = 0; tt < n; ++tt) for (int o = 0; o < rows; ++o) maxe = std::max(maxe, (double) std::fabs(r[tt*32+o] - got[tt*32+o]));
        printf("rows=%d maxerr=%.3g scalar %.1f ms simd %.1f ms (x%.1f)\n", rows, maxe, ts, tw, ts / tw);
    }
}
