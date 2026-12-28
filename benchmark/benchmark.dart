import 'dart:math' as math;
import 'dart:typed_data';

import 'package:fast_blurhash/fast_blurhash.dart';
import 'package:fast_blurhash/src/backend_pure.dart' as pure;

const _hashes = [
  'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  'THEC,t~qWGb=IUxI%ejEIBR~xuaf',
  'TKLpT@?w=V_3RkH=10IU,nT1NGn4',
  'TgDSt8kDWV~qt7WV_3s:ay?bofj@',
];

/// Naive non-separable pure-Dart reference (like traditional Dart BlurHash decoders)
/// so we can measure the speedup from BOTH the C FFI backend and separable DCT.
Uint8List _decodeNaiveDartRgba(String hash, int width, int height) {
  const alphabet =
      '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#\$%*+,-.:;=?@[]^_{|}~';
  int decode83(int s, int e) {
    var v = 0;
    for (var i = s; i < e; i++) {
      v = v * 83 + alphabet.indexOf(hash[i]);
    }
    return v;
  }

  double srgbToLinear(int value) {
    final v = value / 255.0;
    return v <= 0.04045
        ? v / 12.92
        : math.pow((v + 0.055) / 1.055, 2.4).toDouble();
  }

  int linearToSrgb(double value) {
    final v = value.clamp(0.0, 1.0);
    if (v <= 0.0031308) return (v * 12.92 * 255 + 0.5).toInt();
    return ((1.055 * math.pow(v, 1 / 2.4) - 0.055) * 255 + 0.5).toInt();
  }

  final sizeFlag = decode83(0, 1);
  final numY = (sizeFlag ~/ 9) + 1;
  final numX = (sizeFlag % 9) + 1;
  final maxValue = (decode83(1, 2) + 1) / 166.0;
  final colors = List<List<double>>.generate(numX * numY, (i) {
    if (i == 0) {
      final v = decode83(2, 6);
      return [
        srgbToLinear(v >> 16),
        srgbToLinear((v >> 8) & 255),
        srgbToLinear(v & 255),
      ];
    }
    final v = decode83(4 + i * 2, 6 + i * 2);
    final qr = (v ~/ (19 * 19) - 9) / 9.0;
    final qg = ((v ~/ 19) % 19 - 9) / 9.0;
    final qb = (v % 19 - 9) / 9.0;
    return [
      qr * qr.abs() * maxValue,
      qg * qg.abs() * maxValue,
      qb * qb.abs() * maxValue,
    ];
  });

  final pixels = Uint8List(width * height * 4);
  for (var y = 0; y < height; y++) {
    for (var x = 0; x < width; x++) {
      var r = 0.0, g = 0.0, b = 0.0;
      for (var j = 0; j < numY; j++) {
        for (var i = 0; i < numX; i++) {
          final basis =
              math.cos(math.pi * x * i / width) *
              math.cos(math.pi * y * j / height);
          final c = colors[i + j * numX];
          r += c[0] * basis;
          g += c[1] * basis;
          b += c[2] * basis;
        }
      }
      final off = (y * width + x) * 4;
      pixels[off] = linearToSrgb(r);
      pixels[off + 1] = linearToSrgb(g);
      pixels[off + 2] = linearToSrgb(b);
      pixels[off + 3] = 255;
    }
  }
  return pixels;
}

double _bench(String label, int iterations, void Function(int i) fn) {
  // Warmup
  for (var i = 0; i < 50; i++) {
    fn(i);
  }
  final sw = Stopwatch()..start();
  for (var i = 0; i < iterations; i++) {
    fn(i);
  }
  sw.stop();
  final usPerOp = sw.elapsedMicroseconds / iterations;
  print('${label.padRight(34)} ${usPerOp.toStringAsFixed(2).padLeft(9)} µs/op');
  return usPerOp;
}

void main() {
  print('Backend: ${isUsingNativeBackend ? "Native C (FFI)" : "Pure Dart"}');
  setup();

  for (final (w, h, iters) in [
    (32, 32, 2000),
    (64, 64, 1000),
    (128, 128, 300),
    (256, 256, 150),
  ]) {
    print('\n=== Decode ${w}x$h ($iters iterations, cache disabled) ===');
    final cStd = _bench('v0.1.0 Standard C (scalar RGBA)', iters, (i) {
      decodeBlurhashRgba(
        blurhashString: _hashes[i % _hashes.length],
        width: w,
        height: h,
        enableCache: false,
        mode: BlurhashDecodeMode.standard,
      );
    });
    final cSimd = _bench('v0.2.0 Default SIMD-Remez (RGBA)', iters, (i) {
      decodeBlurhashRgba(
        blurhashString: _hashes[i % _hashes.length],
        width: w,
        height: h,
        enableCache: false,
        mode: BlurhashDecodeMode.exact,
      );
    });
    final cNyq = _bench('v0.2.0 Nyquist Flag (RGBA)', iters, (i) {
      decodeBlurhashRgba(
        blurhashString: _hashes[i % _hashes.length],
        width: w,
        height: h,
        enableCache: false,
        mode: BlurhashDecodeMode.experimentalNyquist,
      );
    });
    final cBmp = _bench('v0.2.0 Default SIMD-Remez (BMP)', iters, (i) {
      decodeBlurhash(
        blurhashString: _hashes[i % _hashes.length],
        width: w,
        height: h,
        enableCache: false,
      );
    });
    final dartSep = _bench('Pure Dart (separable Web fallback)', iters, (i) {
      pure.decodeRgbaBackend(_hashes[i % _hashes.length], w, h, 1.0);
    });
    final dartNaive = _bench('Pure Dart (naive 2D DCT)', iters ~/ 5, (i) {
      _decodeNaiveDartRgba(_hashes[i % _hashes.length], w, h);
    });

    print(
      'SIMD-Remez vs v0.1.0 Standard:     ${(cStd / cSimd).toStringAsFixed(1)}x',
    );
    print(
      'Nyquist    vs v0.1.0 Standard:     ${(cStd / cNyq).toStringAsFixed(1)}x',
    );
    print(
      'SIMD-Remez vs Naive Dart:          ${(dartNaive / cSimd).toStringAsFixed(1)}x',
    );
    print(
      'SIMD BMP   vs Separable Dart:      ${(dartSep / cBmp).toStringAsFixed(1)}x',
    );
  }

  print('\n=== Encode 64x64 (4x3 components, 500 iterations) ===');
  final sampleRgba = decodeBlurhashRgba(
    blurhashString: _hashes[0],
    width: 64,
    height: 64,
    enableCache: false,
  );
  final cEnc = _bench('Native C encodeBlurhash', 500, (_) {
    encodeBlurhash(rgba: sampleRgba, width: 64, height: 64);
  });
  final dartEnc = _bench('Pure Dart encodeBlurhash', 500, (_) {
    pure.encodeRgbaBackend(sampleRgba, 64, 64, 4, 3);
  });
  print(
    'Speedup C Encode vs Pure Dart:     ${(dartEnc / cEnc).toStringAsFixed(1)}x',
  );
}
