/// High-performance BlurHash decoding and encoding for Dart and Flutter.
///
/// Uses a zero-dependency native C library via Dart Build Hooks (`dart:ffi`)
/// on Android, iOS, macOS, Linux, and Windows, and automatically falls back to
/// an optimized pure-Dart implementation on Web.
library;

export 'src/fast_blurhash.dart';
