## 0.2.1

* Streamlined documentation with concise package comparisons, 120Hz grid frame-budget context, and algorithm paper references.

## 0.2.0

* **3.0×–3.8× faster default decoder (`BlurhashDecodeMode.exact` — SIMD-Remez):**
  * Replaced the scalar LUT inner loop with a Structure-of-Arrays (SoA) SIMD micro-kernel (**ARM64 NEON** 8-pixel FMA + `vst4_u8`/`vst3_u8` on iOS, Android arm64, macOS, Linux/Windows arm64; **x86-64 SSE2** on Windows/Linux/Intel macOS/Android x86_64; portable C99 scalar fallback on `armeabi-v7a` and other targets).
  * Uses a branchless degree-4 Remez minimax polynomial for `linear → sRGB` (≤ 1 LSB max error, ~59 dB PSNR across smooth, dark-clipping, `punch = 2.5`, and 9×9 BlurHashes).
  * Typical speedups vs. `v0.1.0`: `32×32` drops from **4.9 µs → 1.7 µs (3.0×)**, `64×64` from **17.7 µs → 5.4 µs (3.3×)**, `128×128` from **67.7 µs → 20.3 µs (3.3×)**, `512×512` from **1,083 µs → 284 µs (3.8×)**.
* **Opt-in experimental fast mode (`BlurhashDecodeMode.experimentalNyquist`):**
  * Uses a **Nyquist-Adaptive Spectral Lattice** with an analytic sRGB toe-crossing guard (`5×` smooth / `8×` dark-clip) and fixed-point integer SIMD upsampling (auto-falls back to `exact` for small sizes).
  * Up to **4.8× faster at `64×64`**, **9.8× at `128×128`**, **18.5× at `256×256`**, and **23× at `512×512`** vs. `v0.1.0`.
* **Added `BlurhashDecodeMode` enum** (`exact`, `standard`, `experimentalNyquist`) with mode-aware LRU cache keys across sync, isolate, RGBA, BMP, and Web APIs.
* **Updated Flutter example Android Gradle wrapper (Gradle 9.3.1)** and iOS project settings for modern Flutter/JDK compatibility.
* **Added interactive visual demo site:** https://rahiche.github.io/fast_blurhash/

## 0.1.0

* **Switched native backend to zero-dependency C (`native_toolchain_c`)**: compiles automatically with the system C compiler (Clang/GCC/MSVC) via stable Dart Build Hooks (`hooks` + `code_assets`) — no Rust toolchain or `--enable-native-assets` flag required.
* **Fixed native memory leak**: replaced `std::mem::forget` native heap allocations with zero-copy Dart-owned buffers passed directly to leaf FFI calls (`Uint8List.address`).
* **Removed debug `println!` and timer calls** from native code.
* **Added raw RGBA8 decoding** (`decodeBlurhashRgba` and `decodeBlurhashRgbaIsolate`) for zero-encoding Flutter pipelines (`ui.ImageDescriptor.raw` / `ui.decodeImageFromPixels`).
* **Added BlurHash encoding** (`encodeBlurhash` and `encodeBlurhashIsolate`).
* **Added Web support**: automatic conditional fallback to an optimized separable pure-Dart implementation on Web (6/6 platforms).
* **Replaced unbounded cache with bounded LRU cache**: fixes `enableCache: false` still inserting into cache, checks/populates caller cache around isolate calls, and exposes `cacheMaxEntries`, `cacheSize`, and `clearCache()`.
* **Added strict input validation and typed exceptions** (`ArgumentError` and `FormatException`).
* **Cleaned up dependencies & CI**: removed unused `ffigen`/`cli_config` runtime dependencies, upgraded to stable Dart `^3.10.0`, fixed tests, and added multi-OS GitHub Actions CI.

## 0.0.1-dev.7

* Restart pana 

## 0.0.1-dev.6

* Changed encoding format from PNG to BMP
* Added `decodeBlurhashIsolate` function to run decoding on a separate isolate
* Implemented the sample app
* Enhanced benchmarking example with additional options
 
## 0.0.1-dev.5

* dart format .

## 0.0.1-dev.4

* Disable Caching in Benchmarks App
* Enable isLeaf
* Add Updated Benchmarks Results

## 0.0.1-dev.3

* update description to not metion encoding

## 0.0.1-dev.2

* update readme with more info

## 0.0.1-dev.1

* first working version
