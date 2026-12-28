import 'dart:typed_data';

import 'backend_pure.dart' if (dart.library.ffi) 'backend_ffi.dart' as backend;
import 'isolate_runner_stub.dart'
    if (dart.library.isolate) 'isolate_runner_io.dart'
    as runner;
import 'lru_cache.dart';

/// Maximum allowed dimension (width or height) for decoded or encoded images.
const int maxImageDimension = 16384;

/// Decoding algorithm mode for native C execution.
///
/// On Web (pure-Dart backend), all modes fall back to the separable pure-Dart decoder.
enum BlurhashDecodeMode {
  /// Default SoA SIMD + branchless Remez minimax sRGB decoder (~3× faster than
  /// [standard] with ≤ 1 LSB max error and ~59 dB PSNR).
  exact(1),

  /// Portable scalar separable C99 reference decoder (`v0.1.0` baseline).
  standard(0),

  /// Experimental Nyquist-Adaptive Spectral Lattice + fixed-point SIMD upsampling.
  ///
  /// Up to 7×–28× faster than [standard] for medium/large placeholders (`64×64`
  /// to `512×512`) while automatically falling back to [exact] for small images.
  experimentalNyquist(2);

  const BlurhashDecodeMode(this.nativeCode);

  /// Integer mode code passed to the native C library.
  final int nativeCode;
}

final LruCache<String, Uint8List> _cache = LruCache<String, Uint8List>(
  maxEntries: 100,
);

/// Whether the native C FFI backend is active (`true` on mobile/desktop, `false` on Web).
bool get isUsingNativeBackend => backend.isNativeBackend;

/// Current number of cached decoded images.
int get cacheSize => _cache.length;

/// Maximum number of decoded images kept in the in-memory LRU cache.
///
/// Defaults to `100`. Setting this to `0` disables caching and clears existing entries.
int get cacheMaxEntries => _cache.maxEntries;

set cacheMaxEntries(int value) => _cache.maxEntries = value;

/// Clears all entries from the in-memory decode cache.
void clearCache() => _cache.clear();

/// Optional warm-up call to load the native library ahead of the first decode.
void setup() {
  decodeBlurhashRgba(
    blurhashString: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
    width: 1,
    height: 1,
    punch: 1.0,
    enableCache: false,
  );
}

/// Decodes [blurhashString] into a 24-bit BMP image as [Uint8List].
///
/// The returned bytes can be passed directly to Flutter's `Image.memory` or
/// `FadeInImage.memoryNetwork`. For maximum performance in Flutter without BMP
/// container overhead, prefer [decodeBlurhashRgba] with `ui.ImageDescriptor.raw`.
///
/// Throws [ArgumentError] if [width], [height], or [punch] are invalid, and
/// [FormatException] if [blurhashString] is not a valid BlurHash.
Uint8List decodeBlurhash({
  required String blurhashString,
  int height = 32,
  int width = 32,
  double punch = 1.0,
  bool enableCache = true,
  BlurhashDecodeMode mode = BlurhashDecodeMode.exact,
}) {
  _validateDecodeArgs(width: width, height: height, punch: punch);

  final cacheKey = enableCache
      ? 'bmp|${mode.name}|$blurhashString|$width|$height|$punch'
      : null;
  if (cacheKey != null) {
    final cached = _cache.get(cacheKey);
    if (cached != null) return cached;
  }

  final data = backend.decodeBmpBackend(
    blurhashString,
    width,
    height,
    punch,
    mode.nativeCode,
  );
  if (cacheKey != null) {
    _cache.put(cacheKey, data);
  }
  return data;
}

/// Decodes [blurhashString] into raw RGBA8 pixel bytes (`width * height * 4`).
///
/// This skips BMP encoding entirely and is ideal for Flutter's
/// `ui.ImmutableBuffer.fromUint8List` + `ui.ImageDescriptor.raw` or
/// `ui.decodeImageFromPixels`.
///
/// Throws [ArgumentError] if [width], [height], or [punch] are invalid, and
/// [FormatException] if [blurhashString] is not a valid BlurHash.
Uint8List decodeBlurhashRgba({
  required String blurhashString,
  int height = 32,
  int width = 32,
  double punch = 1.0,
  bool enableCache = true,
  BlurhashDecodeMode mode = BlurhashDecodeMode.exact,
}) {
  _validateDecodeArgs(width: width, height: height, punch: punch);

  final cacheKey = enableCache
      ? 'rgba|${mode.name}|$blurhashString|$width|$height|$punch'
      : null;
  if (cacheKey != null) {
    final cached = _cache.get(cacheKey);
    if (cached != null) return cached;
  }

  final data = backend.decodeRgbaBackend(
    blurhashString,
    width,
    height,
    punch,
    mode.nativeCode,
  );
  if (cacheKey != null) {
    _cache.put(cacheKey, data);
  }
  return data;
}

/// Decodes [blurhashString] into a 24-bit BMP image on a background isolate
/// (or microtask on Web).
///
/// Checks and populates the caller isolate's LRU cache when [enableCache] is `true`.
Future<Uint8List> decodeBlurhashIsolate({
  required String blurhashString,
  int height = 32,
  int width = 32,
  double punch = 1.0,
  bool enableCache = true,
  BlurhashDecodeMode mode = BlurhashDecodeMode.exact,
}) async {
  _validateDecodeArgs(width: width, height: height, punch: punch);

  final cacheKey = enableCache
      ? 'bmp|${mode.name}|$blurhashString|$width|$height|$punch'
      : null;
  if (cacheKey != null) {
    final cached = _cache.get(cacheKey);
    if (cached != null) return cached;
  }

  final modeCode = mode.nativeCode;
  final data = await runner.runInBackground(
    () => backend.decodeBmpBackend(
      blurhashString,
      width,
      height,
      punch,
      modeCode,
    ),
  );
  if (cacheKey != null) {
    _cache.put(cacheKey, data);
  }
  return data;
}

/// Decodes [blurhashString] into raw RGBA8 pixel bytes on a background isolate
/// (or microtask on Web).
///
/// Checks and populates the caller isolate's LRU cache when [enableCache] is `true`.
Future<Uint8List> decodeBlurhashRgbaIsolate({
  required String blurhashString,
  int height = 32,
  int width = 32,
  double punch = 1.0,
  bool enableCache = true,
  BlurhashDecodeMode mode = BlurhashDecodeMode.exact,
}) async {
  _validateDecodeArgs(width: width, height: height, punch: punch);

  final cacheKey = enableCache
      ? 'rgba|${mode.name}|$blurhashString|$width|$height|$punch'
      : null;
  if (cacheKey != null) {
    final cached = _cache.get(cacheKey);
    if (cached != null) return cached;
  }

  final modeCode = mode.nativeCode;
  final data = await runner.runInBackground(
    () => backend.decodeRgbaBackend(
      blurhashString,
      width,
      height,
      punch,
      modeCode,
    ),
  );
  if (cacheKey != null) {
    _cache.put(cacheKey, data);
  }
  return data;
}

/// Encodes raw RGBA8 pixel bytes into a BlurHash string.
///
/// [rgba] must contain at least `width * height * 4` bytes in RGBA8888 order.
/// [componentX] and [componentY] must each be between `1` and `9` (inclusive).
String encodeBlurhash({
  required Uint8List rgba,
  required int width,
  required int height,
  int componentX = 4,
  int componentY = 3,
}) {
  _validateEncodeArgs(
    rgba: rgba,
    width: width,
    height: height,
    componentX: componentX,
    componentY: componentY,
  );
  return backend.encodeRgbaBackend(rgba, width, height, componentX, componentY);
}

/// Encodes raw RGBA8 pixel bytes into a BlurHash string on a background isolate
/// (or microtask on Web).
Future<String> encodeBlurhashIsolate({
  required Uint8List rgba,
  required int width,
  required int height,
  int componentX = 4,
  int componentY = 3,
}) async {
  _validateEncodeArgs(
    rgba: rgba,
    width: width,
    height: height,
    componentX: componentX,
    componentY: componentY,
  );
  return runner.runInBackground(
    () =>
        backend.encodeRgbaBackend(rgba, width, height, componentX, componentY),
  );
}

void _validateDecodeArgs({
  required int width,
  required int height,
  required double punch,
}) {
  if (width <= 0 || width > maxImageDimension) {
    throw ArgumentError.value(
      width,
      'width',
      'Must be between 1 and $maxImageDimension.',
    );
  }
  if (height <= 0 || height > maxImageDimension) {
    throw ArgumentError.value(
      height,
      'height',
      'Must be between 1 and $maxImageDimension.',
    );
  }
  if (!punch.isFinite || punch <= 0.0) {
    throw ArgumentError.value(
      punch,
      'punch',
      'Must be a finite positive number.',
    );
  }
}

void _validateEncodeArgs({
  required Uint8List rgba,
  required int width,
  required int height,
  required int componentX,
  required int componentY,
}) {
  if (width <= 0 || width > maxImageDimension) {
    throw ArgumentError.value(
      width,
      'width',
      'Must be between 1 and $maxImageDimension.',
    );
  }
  if (height <= 0 || height > maxImageDimension) {
    throw ArgumentError.value(
      height,
      'height',
      'Must be between 1 and $maxImageDimension.',
    );
  }
  if (componentX < 1 || componentX > 9) {
    throw ArgumentError.value(
      componentX,
      'componentX',
      'Must be between 1 and 9.',
    );
  }
  if (componentY < 1 || componentY > 9) {
    throw ArgumentError.value(
      componentY,
      'componentY',
      'Must be between 1 and 9.',
    );
  }
  final requiredBytes = width * height * 4;
  if (rgba.length < requiredBytes) {
    throw ArgumentError.value(
      rgba.length,
      'rgba.length',
      'Expected at least $requiredBytes bytes for ${width}x$height RGBA8.',
    );
  }
}
