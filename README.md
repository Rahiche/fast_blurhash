# fast_blurhash

A high-performance BlurHash decoder and encoder for Dart and Flutter powered by a zero-dependency native C99 SIMD library (**ARM64 NEON** & **x86-64 SSE2**) via stable **Dart Build Hooks (`dart:ffi`)**, with an automatic pure-Dart fallback on **Web**.

**[Live Interactive Demo & Visual Explainer →](https://rahiche.github.io/fast_blurhash/)**

## What's New in v0.2.0

- **3.0×–3.8× faster than `v0.1.0` by default (`BlurhashDecodeMode.exact`):** Structure-of-Arrays SIMD (`NEON` 8-px / `SSE2` 4-px) + branchless degree-4 Remez minimax `linear → sRGB` polynomial with **≤ 1 LSB** max error (~59 dB PSNR).
- **Up to 23× faster than `v0.1.0` with opt-in `BlurhashDecodeMode.experimentalNyquist`:** Nyquist-Adaptive Spectral Lattice with analytic dark-toe guard + fixed-point integer SIMD upsampling (automatically falls back to `exact` on small images).
- **All 6 platforms verified:** Android (`arm64-v8a` 26.7 KB, `armeabi-v7a` 22.3 KB, `x86_64` 34.0 KB), iOS (`fast_blurhash.framework`), macOS, Linux, Windows, and Web (pure-Dart separable fallback).
- **Zero extra toolchains & zero native leaks:** Compiles with the system C compiler (Clang/GCC/MSVC) via `native_toolchain_c`; uses zero-copy leaf FFI calls (`Uint8List.address`) verified at **+0 KB RSS delta** across 1.3 GB of decoded traffic.

## Speed vs. Previous Version (`v0.1.0`)

Measured directly on **iOS 18.5 (`arm64` NEON)** and **Android (`arm64-v8a` NEON)** with caching disabled (24-bit BMP; `512×512` is RGBA8):

| Size | `v0.1.0` (Scalar C) | `v0.2.0` Default (`SIMD-Remez`, ≤ 1 LSB) | `v0.2.0` Flag (`experimentalNyquist`) | Speedup vs. `v0.1.0` |
| :--- | ---: | ---: | ---: | ---: |
| **32×32** (iOS / Android) | 4.87 / 5.36 µs | **1.65 / 1.72 µs** | 1.69 / 1.71 µs | **3.0× / 3.1×** |
| **64×64** (iOS / Android) | 17.70 / 17.96 µs | **5.41 / 5.55 µs** | **3.58 / 3.88 µs** | **3.3× (4.9× Nyquist)** |
| **128×128** (iOS / Android) | 67.74 / 68.66 µs | **20.33 / 20.64 µs** | **6.91 / 7.14 µs** | **3.3× (9.8× Nyquist)** |
| **256×256** (iOS / Android) | 288.01 / 266.92 µs | **76.34 / 79.69 µs** | **15.58 / 16.43 µs** | **3.8× (18.5× Nyquist)** |
| **512×512** (iOS / Android) | 1,082.7 / 1,106.7 µs | **284.1 / 316.8 µs** | **47.1 / 54.4 µs** | **3.8× (23.0× Nyquist)** |

*Compared to naive pure-Dart 2D DCT decoding (`~734 µs` at `64×64`, `~2,962 µs` at `128×128`), `v0.2.0` is **~135×–145× faster** in exact SIMD mode and **~200×–425× faster** with `experimentalNyquist`.*

## Requirements

- Dart SDK `>= 3.10.0` (Flutter `>= 3.38.0`) — Dart Build Hooks are enabled by default on stable.

## Usage

### Decode to 24-bit BMP (for `Image.memory` / `FadeInImage`)

```dart
import 'package:fast_blurhash/fast_blurhash.dart';

// Uses SIMD-Remez (BlurhashDecodeMode.exact) by default
final bmpBytes = decodeBlurhash(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 64,
  height: 64,
);
```

### Opt-in Nyquist-Adaptive Fast Mode (for 64px–512px placeholders)

```dart
final fastBmp = decodeBlurhash(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 256,
  height: 256,
  mode: BlurhashDecodeMode.experimentalNyquist,
);
```

### Decode to raw RGBA8 (fastest pipeline for Flutter `ui.Image`)

Skips BMP encoding on the native side and image container decoding in Flutter:

```dart
import 'dart:ui' as ui;
import 'package:fast_blurhash/fast_blurhash.dart';

final rgba = decodeBlurhashRgba(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 64,
  height: 64,
);

final buffer = await ui.ImmutableBuffer.fromUint8List(rgba);
final descriptor = ui.ImageDescriptor.raw(
  buffer,
  width: 64,
  height: 64,
  pixelFormat: ui.PixelFormat.rgba8888,
);
final codec = await descriptor.instantiateCodec();
final frame = await codec.getNextFrame();
final ui.Image image = frame.image;
```

### Async (background isolate / microtask on Web)

```dart
final bmpBytes = await decodeBlurhashIsolate(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 64,
  height: 64,
);
```

### Encode RGBA8 pixels to BlurHash

```dart
final hash = encodeBlurhash(
  rgba: rgbaBytes, // width * height * 4 bytes in RGBA8888
  width: 64,
  height: 64,
  componentX: 4,
  componentY: 3,
);
```

### Cache management

```dart
cacheMaxEntries = 200; // default is 100; set to 0 to disable caching
print(cacheSize);
clearCache();
```

## Running Benchmarks Locally

```bash
dart build cli --target=benchmark/benchmark.dart -o build/bench
./build/bench/bundle/bin/benchmark
```
