@TestOn('browser')
library;

import 'dart:typed_data';

import 'package:fast_blurhash/fast_blurhash.dart';
import 'package:test/test.dart';

void main() {
  setUp(() {
    clearCache();
    cacheMaxEntries = 100;
  });

  test('uses pure-Dart backend on Web', () {
    expect(isUsingNativeBackend, isFalse);
  });

  test('decodes RGBA8 and 24-bit BMP on Web', () {
    const hash = 'LEHV6nWB2yk8pyo0adR*.7kCMdnj';
    final rgba = decodeBlurhashRgba(
      blurhashString: hash,
      width: 16,
      height: 16,
    );
    expect(rgba.length, equals(16 * 16 * 4));
    expect(rgba[3], equals(255));

    final bmp = decodeBlurhash(blurhashString: hash, width: 16, height: 16);
    expect(bmp[0], equals(0x42)); // 'B'
    expect(bmp[1], equals(0x4D)); // 'M'
    expect(bmp.length, equals(54 + 16 * 3 * 16));

    for (final mode in BlurhashDecodeMode.values) {
      final out = decodeBlurhashRgba(
        blurhashString: hash,
        width: 16,
        height: 16,
        enableCache: false,
        mode: mode,
      );
      expect(out, equals(rgba));
    }
  });

  test('encodes and runs async helpers on Web', () async {
    final pixels = Uint8List(8 * 8 * 4);
    for (var i = 0; i < pixels.length; i += 4) {
      pixels[i] = 100;
      pixels[i + 1] = 150;
      pixels[i + 2] = 200;
      pixels[i + 3] = 255;
    }

    final hash = encodeBlurhash(rgba: pixels, width: 8, height: 8);
    expect(hash.length, equals(4 + 2 * 4 * 3));

    final asyncHash = await encodeBlurhashIsolate(
      rgba: pixels,
      width: 8,
      height: 8,
    );
    expect(asyncHash, equals(hash));

    final decoded = await decodeBlurhashRgbaIsolate(
      blurhashString: hash,
      width: 8,
      height: 8,
    );
    expect(decoded.length, equals(8 * 8 * 4));
  });
}
