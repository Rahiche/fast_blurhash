import 'dart:io';
import 'dart:typed_data';

import 'package:fast_blurhash/fast_blurhash.dart';
import 'package:fast_blurhash/src/backend_pure.dart' as pure;
import 'package:test/test.dart';

const _sampleHashes = [
  'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
  'THEC,t~qWGb=IUxI%ejEIBR~xuaf',
  'TKLpT@?w=V_3RkH=10IU,nT1NGn4',
  'TgDSt8kDWV~qt7WV_3s:ay?bofj@',
  'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
  '000000', // 1x1 black
];

void main() {
  setUp(() {
    clearCache();
    cacheMaxEntries = 100;
  });

  group('backend', () {
    test('uses native C FFI backend on Dart VM', () {
      expect(isUsingNativeBackend, isTrue);
    });

    test('setup() warms up without throwing or polluting cache', () {
      setup();
      expect(cacheSize, equals(0));
    });
  });

  group('decodeBlurhashRgba', () {
    test('decodes valid hash into RGBA8 with alpha 255', () {
      final rgba = decodeBlurhashRgba(
        blurhashString: _sampleHashes[0],
        width: 32,
        height: 32,
      );

      expect(rgba.length, equals(32 * 32 * 4));
      for (var i = 3; i < rgba.length; i += 4) {
        expect(rgba[i], equals(255));
      }
    });

    test(
      'matches pure-Dart reference within <= 1 LSB across hashes & sizes',
      () {
        for (final hash in _sampleHashes) {
          for (final (w, h) in [(1, 1), (7, 5), (32, 32), (64, 48)]) {
            final nativeRgba = decodeBlurhashRgba(
              blurhashString: hash,
              width: w,
              height: h,
              enableCache: false,
            );
            final pureRgba = pure.decodeRgbaBackend(hash, w, h, 1.0);

            expect(nativeRgba.length, equals(pureRgba.length));
            var maxDiff = 0;
            for (var i = 0; i < nativeRgba.length; i++) {
              final diff = (nativeRgba[i] - pureRgba[i]).abs();
              if (diff > maxDiff) maxDiff = diff;
            }
            expect(
              maxDiff,
              lessThanOrEqualTo(1),
              reason: 'Mismatch for $hash at ${w}x$h (maxDiff=$maxDiff)',
            );
          }
        }
      },
    );

    test(
      'supports large widths beyond stack cosine buffer (> 2048 floats)',
      () {
        final rgba = decodeBlurhashRgba(
          blurhashString: _sampleHashes[0],
          width: 600,
          height: 8,
          enableCache: false,
        );
        expect(rgba.length, equals(600 * 8 * 4));
      },
    );

    test('all BlurhashDecodeMode variants match expectations (RGBA & BMP)', () {
      for (final hash in _sampleHashes) {
        for (final (w, h) in [(17, 13), (64, 64), (128, 128)]) {
          final stdRgba = decodeBlurhashRgba(
            blurhashString: hash,
            width: w,
            height: h,
            enableCache: false,
            mode: BlurhashDecodeMode.standard,
          );
          final exactRgba = decodeBlurhashRgba(
            blurhashString: hash,
            width: w,
            height: h,
            enableCache: false,
            mode: BlurhashDecodeMode.exact,
          );
          final nyqRgba = decodeBlurhashRgba(
            blurhashString: hash,
            width: w,
            height: h,
            enableCache: false,
            mode: BlurhashDecodeMode.experimentalNyquist,
          );

          expect(exactRgba.length, equals(stdRgba.length));
          expect(nyqRgba.length, equals(stdRgba.length));
          for (var i = 0; i < stdRgba.length; i++) {
            expect(
              (exactRgba[i] - stdRgba[i]).abs(),
              lessThanOrEqualTo(1),
              reason: 'SIMD-Remez drift > 1 LSB for $hash at ${w}x$h',
            );
          }

          final nyqBmp = decodeBlurhash(
            blurhashString: hash,
            width: w,
            height: h,
            enableCache: false,
            mode: BlurhashDecodeMode.experimentalNyquist,
          );
          final stride = (w * 3 + 3) & ~3;
          for (var y = 0; y < h; y++) {
            for (var x = 0; x < w; x++) {
              final ro = (y * w + x) * 4;
              final bo = 54 + (h - 1 - y) * stride + x * 3;
              expect(nyqBmp[bo], equals(nyqRgba[ro + 2]));
              expect(nyqBmp[bo + 1], equals(nyqRgba[ro + 1]));
              expect(nyqBmp[bo + 2], equals(nyqRgba[ro]));
            }
          }
        }
      }
    });

    test('cache keys isolate different BlurhashDecodeMode outputs', () {
      final a = decodeBlurhashRgba(
        blurhashString: _sampleHashes[0],
        width: 64,
        height: 64,
        mode: BlurhashDecodeMode.exact,
      );
      final b = decodeBlurhashRgba(
        blurhashString: _sampleHashes[0],
        width: 64,
        height: 64,
        mode: BlurhashDecodeMode.experimentalNyquist,
      );
      expect(identical(a, b), isFalse);
      expect(cacheSize, equals(2));
    });
  });

  group('decodeBlurhash (24-bit BMP)', () {
    test('produces valid 24-bit BI_RGB BMP header and padded stride', () {
      // Odd width 33 forces row padding: 33 * 3 = 99 -> padded stride 100
      final bmp = decodeBlurhash(
        blurhashString: _sampleHashes[0],
        width: 33,
        height: 17,
        enableCache: false,
      );

      const expectedStride = 100;
      const expectedFileSize = 54 + expectedStride * 17;
      expect(bmp.length, equals(expectedFileSize));

      // Signature 'BM'
      expect(bmp[0], equals(0x42));
      expect(bmp[1], equals(0x4D));

      final header = ByteData.sublistView(bmp, 0, 54);
      expect(header.getUint32(2, Endian.little), equals(expectedFileSize));
      expect(header.getUint32(10, Endian.little), equals(54));
      expect(header.getUint32(14, Endian.little), equals(40));
      expect(header.getInt32(18, Endian.little), equals(33));
      expect(header.getInt32(22, Endian.little), equals(17));
      expect(header.getUint16(26, Endian.little), equals(1));
      expect(header.getUint16(28, Endian.little), equals(24));
      expect(header.getUint32(30, Endian.little), equals(0));
      expect(header.getUint32(34, Endian.little), equals(expectedStride * 17));
    });

    test('BMP bottom-up BGR pixels match RGBA8 top-down pixels exactly', () {
      const w = 13;
      const h = 9;
      final rgba = decodeBlurhashRgba(
        blurhashString: _sampleHashes[1],
        width: w,
        height: h,
        enableCache: false,
      );
      final bmp = decodeBlurhash(
        blurhashString: _sampleHashes[1],
        width: w,
        height: h,
        enableCache: false,
      );

      const stride = (w * 3 + 3) & ~3;
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          final rgbaOff = (y * w + x) * 4;
          final bmpOff = 54 + (h - 1 - y) * stride + x * 3;
          expect(bmp[bmpOff], equals(rgba[rgbaOff + 2])); // B
          expect(bmp[bmpOff + 1], equals(rgba[rgbaOff + 1])); // G
          expect(bmp[bmpOff + 2], equals(rgba[rgbaOff])); // R
        }
      }
    });
  });

  group('encodeBlurhash', () {
    test('round-trips solid colors accurately', () {
      const w = 16;
      const h = 16;
      for (final (r, g, b) in [
        (0, 0, 0),
        (255, 255, 255),
        (220, 40, 80),
        (30, 180, 120),
      ]) {
        final pixels = Uint8List(w * h * 4);
        for (var i = 0; i < pixels.length; i += 4) {
          pixels[i] = r;
          pixels[i + 1] = g;
          pixels[i + 2] = b;
          pixels[i + 3] = 255;
        }

        // 1x1 DC-only hash should reproduce solid color within <= 1 LSB everywhere
        final dcHash = encodeBlurhash(
          rgba: pixels,
          width: w,
          height: h,
          componentX: 1,
          componentY: 1,
        );
        expect(dcHash.length, equals(6));
        expect(dcHash, equals(pure.encodeRgbaBackend(pixels, w, h, 1, 1)));

        final decodedDc = decodeBlurhashRgba(
          blurhashString: dcHash,
          width: 4,
          height: 4,
          enableCache: false,
        );
        expect((decodedDc[0] - r).abs(), lessThanOrEqualTo(1));
        expect((decodedDc[1] - g).abs(), lessThanOrEqualTo(1));
        expect((decodedDc[2] - b).abs(), lessThanOrEqualTo(1));

        // 4x3 hash should match pure-Dart encoder exactly and preserve center color
        final hash = encodeBlurhash(
          rgba: pixels,
          width: w,
          height: h,
          componentX: 4,
          componentY: 3,
        );
        expect(hash.length, equals(4 + 2 * 4 * 3));
        expect(hash, equals(pure.encodeRgbaBackend(pixels, w, h, 4, 3)));

        final decoded = decodeBlurhashRgba(
          blurhashString: hash,
          width: 16,
          height: 16,
          enableCache: false,
        );
        const center = (8 * 16 + 8) * 4;
        expect((decoded[center] - r).abs(), lessThanOrEqualTo(4));
        expect((decoded[center + 1] - g).abs(), lessThanOrEqualTo(4));
        expect((decoded[center + 2] - b).abs(), lessThanOrEqualTo(4));
      }
    });

    test('round-trips gradient image and matches pure-Dart encoder', () {
      const w = 32;
      const h = 24;
      final pixels = Uint8List(w * h * 4);
      for (var y = 0; y < h; y++) {
        for (var x = 0; x < w; x++) {
          final off = (y * w + x) * 4;
          pixels[off] = (x * 255) ~/ (w - 1);
          pixels[off + 1] = (y * 255) ~/ (h - 1);
          pixels[off + 2] = 128;
          pixels[off + 3] = 255;
        }
      }

      final nativeHash = encodeBlurhash(
        rgba: pixels,
        width: w,
        height: h,
        componentX: 4,
        componentY: 3,
      );
      final pureHash = pure.encodeRgbaBackend(pixels, w, h, 4, 3);
      expect(nativeHash, equals(pureHash));
    });
  });

  group('validation & error handling', () {
    test('throws ArgumentError on invalid dimensions or punch', () {
      final hash = _sampleHashes[0];
      expect(
        () => decodeBlurhash(blurhashString: hash, width: 0, height: 32),
        throwsArgumentError,
      );
      expect(
        () => decodeBlurhash(blurhashString: hash, width: 32, height: 0),
        throwsArgumentError,
      );
      expect(
        () => decodeBlurhash(blurhashString: hash, width: -1, height: 32),
        throwsArgumentError,
      );
      expect(
        () => decodeBlurhash(blurhashString: hash, width: 32, height: -5),
        throwsArgumentError,
      );
      expect(
        () => decodeBlurhash(blurhashString: hash, punch: 0.0),
        throwsArgumentError,
      );
      expect(
        () => decodeBlurhash(blurhashString: hash, punch: double.nan),
        throwsArgumentError,
      );
      expect(
        () => decodeBlurhash(blurhashString: hash, punch: double.infinity),
        throwsArgumentError,
      );
    });

    test('throws FormatException on malformed BlurHash strings', () {
      for (final bad in [
        '',
        'abc',
        'invalid hash with spaces',
        'LEHV6nWB2yk8pyo0adR*.7kCMdn', // 1 char too short
        'LEHV6nWB2yk8pyo0adR*.7kCMdnjX', // 1 char too long
        'LEHV6nWB2yk8pyo0adR*.7kCMdn\u00E9', // non-ASCII
      ]) {
        expect(
          () => decodeBlurhash(blurhashString: bad, width: 16, height: 16),
          throwsFormatException,
          reason: 'Expected FormatException for "$bad"',
        );
      }
      expect(cacheSize, equals(0));
    });

    test('validates encodeBlurhash arguments', () {
      final buf = Uint8List(4 * 4 * 4);
      expect(
        () => encodeBlurhash(rgba: buf, width: 4, height: 4, componentX: 0),
        throwsArgumentError,
      );
      expect(
        () => encodeBlurhash(rgba: buf, width: 4, height: 4, componentY: 10),
        throwsArgumentError,
      );
      expect(
        () => encodeBlurhash(rgba: Uint8List(10), width: 4, height: 4),
        throwsArgumentError,
      );
    });
  });

  group('LRU cache', () {
    test('respects enableCache: false and does not insert into cache', () {
      decodeBlurhash(
        blurhashString: _sampleHashes[0],
        width: 16,
        height: 16,
        enableCache: false,
      );
      expect(cacheSize, equals(0));
    });

    test('returns identical cached instance on hit and evicts LRU entries', () {
      cacheMaxEntries = 2;

      final a1 = decodeBlurhash(
        blurhashString: _sampleHashes[0],
        width: 8,
        height: 8,
      );
      final a2 = decodeBlurhash(
        blurhashString: _sampleHashes[0],
        width: 8,
        height: 8,
      );
      expect(identical(a1, a2), isTrue);
      expect(cacheSize, equals(1));

      decodeBlurhash(blurhashString: _sampleHashes[1], width: 8, height: 8);
      expect(cacheSize, equals(2));

      // Promote hash 0 so hash 1 becomes LRU
      decodeBlurhash(blurhashString: _sampleHashes[0], width: 8, height: 8);

      // Insert hash 2 -> evicts hash 1
      decodeBlurhash(blurhashString: _sampleHashes[2], width: 8, height: 8);
      expect(cacheSize, equals(2));

      final a3 = decodeBlurhash(
        blurhashString: _sampleHashes[0],
        width: 8,
        height: 8,
      );
      expect(identical(a1, a3), isTrue);

      clearCache();
      expect(cacheSize, equals(0));
    });
  });

  group('isolate helpers', () {
    test(
      'decodeBlurhashIsolate matches sync and populates caller cache',
      () async {
        final syncBytes = decodeBlurhash(
          blurhashString: _sampleHashes[0],
          width: 16,
          height: 16,
          enableCache: false,
        );
        final asyncBytes = await decodeBlurhashIsolate(
          blurhashString: _sampleHashes[0],
          width: 16,
          height: 16,
          enableCache: true,
        );
        expect(asyncBytes, equals(syncBytes));
        expect(cacheSize, equals(1));

        // Subsequent call hits caller cache directly
        final cached = await decodeBlurhashIsolate(
          blurhashString: _sampleHashes[0],
          width: 16,
          height: 16,
          enableCache: true,
        );
        expect(identical(cached, asyncBytes), isTrue);
      },
    );

    test(
      'decodeBlurhashRgbaIsolate and encodeBlurhashIsolate match sync',
      () async {
        final rgba = await decodeBlurhashRgbaIsolate(
          blurhashString: _sampleHashes[1],
          width: 24,
          height: 24,
        );
        final syncRgba = decodeBlurhashRgba(
          blurhashString: _sampleHashes[1],
          width: 24,
          height: 24,
          enableCache: false,
        );
        expect(rgba, equals(syncRgba));

        final encodedAsync = await encodeBlurhashIsolate(
          rgba: rgba,
          width: 24,
          height: 24,
        );
        final encodedSync = encodeBlurhash(rgba: rgba, width: 24, height: 24);
        expect(encodedAsync, equals(encodedSync));
      },
    );
  });

  group('memory safety', () {
    test('5000 non-cached decodes do not leak native memory', () {
      // Warm up allocator / Dart heap first
      for (var i = 0; i < 200; i++) {
        decodeBlurhash(
          blurhashString: _sampleHashes[i % _sampleHashes.length],
          width: 64,
          height: 64,
          enableCache: false,
        );
      }
      final rssBefore = ProcessInfo.currentRss;

      // 5000 * ~12 KB = ~60 MB if leaked
      for (var i = 0; i < 5000; i++) {
        decodeBlurhash(
          blurhashString: _sampleHashes[i % _sampleHashes.length],
          width: 64,
          height: 64,
          enableCache: false,
        );
      }
      final rssAfter = ProcessInfo.currentRss;
      final growthMb = (rssAfter - rssBefore) / (1024 * 1024);

      expect(
        growthMb,
        lessThan(30.0),
        reason: 'Unexpected RSS growth: ${growthMb.toStringAsFixed(2)} MB',
      );
    });
  });
}
