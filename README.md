# fast_blurhash

BlurHash decoder & encoder for Dart and Flutter — zero-dependency C99 SIMD (**ARM64 NEON** / **x86-64 SSE2**) via Dart Build Hooks, with a pure-Dart Web fallback.

**[Interactive WASM Demo →](https://rahiche.github.io/fast_blurhash/)**

## Install

```bash
dart pub add fast_blurhash
```

Dart `>= 3.10.0` (Flutter `>= 3.38.0`). Android, iOS, macOS, Linux, Windows, and Web — no Rust toolchain required.

## Usage

```dart
import 'package:fast_blurhash/fast_blurhash.dart';

// Decode to 24-bit BMP (SIMD-Remez default, ≤ 1 LSB error)
final bmp = decodeBlurhash(blurhashString: hash, width: 64, height: 64);

// Opt-in Nyquist mode for larger placeholders (64px–512px)
final fast = decodeBlurhash(
  blurhashString: hash,
  width: 128,
  height: 128,
  mode: BlurhashDecodeMode.experimentalNyquist,
);

// Raw RGBA8 (for ui.ImageDescriptor.raw), async isolate, or encode
final rgba = decodeBlurhashRgba(blurhashString: hash, width: 64, height: 64);
final asyncBmp = await decodeBlurhashIsolate(blurhashString: hash, width: 64, height: 64);
final encoded = encodeBlurhash(rgba: rgba, width: 64, height: 64);
```

Bounded LRU cache included (`cacheMaxEntries = 100`, `clearCache()`, `cacheSize`).

## Comparison vs. Other Packages

Single-image decode time (`RGBA8`, 4×3 BlurHash, Apple Silicon, cache disabled):

| Package | Engine | 32×32 | 64×64 | 128×128 | 256×256 | Encode |
| :--- | :--- | ---: | ---: | ---: | ---: | :---: |
| **`fast_blurhash`** *(default)* | C99 SIMD-Remez | **1.7 µs** | **5.5 µs** | **20.0 µs** | **80.8 µs** | ✓ |
| **`fast_blurhash`** *(Nyquist)* | Spectral Lattice | **1.7 µs** | **2.7 µs** | **5.3 µs** | **12.8 µs** | ✓ |
| `blurhash_ffi` | Reference C FFI | 77.5 µs | 296.7 µs | 1,183.2 µs | 4,841.8 µs | ✕ |
| `flutter_blurhash` / `blurhash_dart` | Pure Dart | 193.1 µs | 749.2 µs | 2,983.2 µs | 11,949.3 µs | ✓ |

For a single small image all packages are fast; on an **18-tile `64×64` scrolling grid**, `fast_blurhash` takes **0.05 ms** vs. **5.34 ms** (`blurhash_ffi`) and **13.49 ms** (`flutter_blurhash`, exceeding an `8.33 ms` 120Hz frame budget).

## References

- **2D DCT:** N. Ahmed, T. Natarajan & K. R. Rao, *"Discrete Cosine Transform,"* IEEE Trans. Computers (1974).
- **Minimax sRGB:** E. Remez (1934); IEC 61966-2-1 sRGB transfer specification (1999).
- **Bandlimited Sampling:** C. E. Shannon, *"Communication in the Presence of Noise,"* Proc. IRE (1949).
- **BlurHash Spec:** D. Ågren / Wolt, [woltapp/blurhash](https://github.com/woltapp/blurhash) (2019).
