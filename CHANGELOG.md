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
