# fast_blurhash

A high-performance BlurHash decoder and encoder for Dart and Flutter powered by a zero-dependency native C library via stable **Dart Build Hooks (`dart:ffi`)**, with an automatic pure-Dart fallback on **Web**.

## Features

- **Blazingly fast (24x–45x faster than naive Dart):** Separable 2D DCT, Chebyshev cosine recurrence, compile-time sRGB/Base83 lookup tables, and zero-copy leaf FFI calls (`Uint8List.address`).
- **Zero extra toolchains required:** Compiles directly with the C compiler already present on your platform (Xcode/Clang, Android NDK, GCC, MSVC) via `native_toolchain_c` — no Rust or custom setup flags needed.
- **All 6 platforms supported:** Android, iOS, macOS, Linux, Windows (native C FFI), and Web (optimized separable pure-Dart fallback).
- **Decode & Encode:** Supports 24-bit BMP decoding (`decodeBlurhash`), raw RGBA8 decoding (`decodeBlurhashRgba`), and BlurHash encoding (`encodeBlurhash`), plus background isolate helpers for all three.
- **Memory safe & bounded LRU cache:** Zero native heap leaks, strict input validation with typed exceptions (`ArgumentError`, `FormatException`), and a configurable bounded LRU cache.

## Requirements

- Dart SDK `>= 3.10.0` (Flutter `>= 3.38.0`) — Dart Build Hooks are enabled by default on stable.

## Usage

### Decode to 24-bit BMP (for `Image.memory` / `FadeInImage`)

```dart
import 'package:fast_blurhash/fast_blurhash.dart';

final bmpBytes = decodeBlurhash(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 32,
  height: 32,
);

// Use directly in Flutter:
// Image.memory(bmpBytes, fit: BoxFit.cover)
```

### Decode to raw RGBA8 (fastest pipeline for Flutter `ui.Image`)

Skips BMP encoding on the native side and image container decoding in Flutter:

```dart
import 'dart:ui' as ui;
import 'package:fast_blurhash/fast_blurhash.dart';

final rgba = decodeBlurhashRgba(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 32,
  height: 32,
);

final buffer = await ui.ImmutableBuffer.fromUint8List(rgba);
final descriptor = ui.ImageDescriptor.raw(
  buffer,
  width: 32,
  height: 32,
  pixelFormat: ui.PixelFormat.rgba8888,
);
final codec = await descriptor.instantiateCodec();
final frame = await codec.getNextFrame();
final ui.Image image = frame.image;
```

### Async (background isolate)

```dart
final bmpBytes = await decodeBlurhashIsolate(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 32,
  height: 32,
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

## Benchmarks (AOT Release, macOS arm64, cache disabled)

Run locally with:

```bash
dart build cli --target=benchmark/benchmark.dart -o build/bench
./build/bench/bundle/bin/benchmark
```

| Operation | Native C (FFI) | Separable Dart (Web fallback) | Naive 2D DCT Dart | Speedup vs Naive Dart |
| :--- | ---: | ---: | ---: | ---: |
| Decode 32×32 (BMP) | ~7.7 µs | ~35.3 µs | ~189.3 µs | **~24.5x** |
| Decode 64×64 (RGBA / BMP) | ~16.8 µs | ~126.7 µs | ~734.3 µs | **~43.8x** |
| Decode 128×128 (RGBA / BMP) | ~64.9 µs | ~498.8 µs | ~2,962.3 µs | **~45.7x** |
| Encode 64×64 (4×3) | ~8.8 µs | ~25.8 µs | — | **~2.9x vs separable Dart** |
