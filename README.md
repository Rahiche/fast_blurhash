# fast_blurhash

Fastest BlurHash decoder & encoder for Dart and Flutter — zero-dependency C99 SIMD (**ARM64 NEON** / **x86-64 SSE2**) via stable Dart Build Hooks, with an automatic pure-Dart fallback on **Web**.

**[Interactive Demo & Visual Explainer →](https://rahiche.github.io/fast_blurhash/)**

## Install

```bash
dart pub add fast_blurhash
```

Requires Dart `>= 3.10.0` (Flutter `>= 3.38.0`). Works on **Android, iOS, macOS, Linux, Windows, and Web** with no Rust toolchain or manual build steps.

## Usage

```dart
import 'package:fast_blurhash/fast_blurhash.dart';

// 1. Decode to 24-bit BMP for Image.memory (SIMD-Remez default, ≤ 1 LSB error)
final bmp = decodeBlurhash(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 64,
  height: 64,
);

// 2. Opt-in Nyquist mode for larger placeholders (64px–512px)
final fast = decodeBlurhash(
  blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  width: 256,
  height: 256,
  mode: BlurhashDecodeMode.experimentalNyquist,
);

// 3. Raw RGBA8 (for ui.ImageDescriptor.raw), async isolate, or encode
final rgba = decodeBlurhashRgba(blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj', width: 64, height: 64);
final asyncBmp = await decodeBlurhashIsolate(blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj', width: 64, height: 64);
final hash = encodeBlurhash(rgba: rgba, width: 64, height: 64);
```

Built-in bounded LRU cache (`cacheMaxEntries = 100`, `clearCache()`, `cacheSize`).

## Comparison vs. Other Packages

Measured on Apple Silicon (`RGBA8`, 4×3 BlurHash, caching disabled):

| Package | Engine | 32×32 | 64×64 | 128×128 | 256×256 | Encode | Platforms |
| :--- | :--- | ---: | ---: | ---: | ---: | :---: | :--- |
| **`fast_blurhash`** *(default)* | C99 SIMD-Remez | **1.7 µs** | **5.5 µs** | **20.0 µs** | **80.8 µs** | ✓ | All 6 (incl. Web) |
| **`fast_blurhash`** *(Nyquist flag)* | Spectral Lattice | **1.7 µs** | **2.7 µs** | **5.3 µs** | **12.8 µs** | ✓ | All 6 (incl. Web) |
| `blurhash_ffi` | Reference C FFI | 77.5 µs | 296.7 µs | 1,183.2 µs | 4,841.8 µs | ✕ | Native only |
| `flutter_blurhash` / `blurhash_dart` | Pure Dart 2D DCT | 193.1 µs | 749.2 µs | 2,983.2 µs | 11,949.3 µs | ✓ | All 6 |

At `256×256`, `fast_blurhash` is **60×–379× faster** than `blurhash_ffi` and **148×–936× faster** than pure Dart — within **4× of raw hardware `memcpy`** (`3.2 µs`).

## References & Papers

- **Separable 2D DCT:** N. Ahmed, T. Natarajan, and K. R. Rao, *"Discrete Cosine Transform,"* IEEE Transactions on Computers, vol. C-23, no. 1, pp. 90–93, 1974.
- **Minimax Polynomial sRGB (`linear → sRGB`):** E. Remez, *"Sur la détermination des polynômes d'approximation de degré donnée,"* Comm. Soc. Math. Kharkov, 1934; IEC 61966-2-1 (1999) sRGB transfer specification.
- **Nyquist-Adaptive Spectral Lattice:** C. E. Shannon, *"Communication in the Presence of Noise,"* Proceedings of the IRE, vol. 37, no. 1, pp. 10–21, 1949 (applied to bandlimited `numX × numY ≤ 9×9` BlurHash spectra).
- **BlurHash Algorithm:** D. Ågren / Wolt, [woltapp/blurhash](https://github.com/woltapp/blurhash) specification, 2019.
