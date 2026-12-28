import 'dart:convert';
import 'dart:ffi' as ffi;
import 'dart:typed_data';

import 'fast_blurhash_bindings.dart' as native;

/// Whether this runtime uses the native C FFI backend.
const bool isNativeBackend = true;

/// Computes the exact byte length of a 24-bit BI_RGB BMP image.
int bmpByteLength(int width, int height) {
  final stride = (width * 3 + 3) & ~3;
  return 54 + stride * height;
}

/// Decodes [blurhashString] into raw RGBA8 bytes via the zero-copy leaf FFI call.
Uint8List decodeRgbaBackend(
  String blurhashString,
  int width,
  int height,
  double punch, [
  int mode = native.fbhModeSimdRemez,
]) {
  final hashBytes = _encodeAsciiHash(blurhashString);
  final out = Uint8List(width * height * 4);

  final status = native.fbhDecodeRgbaMode(
    hashBytes.address,
    hashBytes.length,
    width,
    height,
    punch,
    out.address,
    out.length,
    mode,
  );
  _checkDecodeStatus(status, blurhashString);
  return out;
}

/// Decodes [blurhashString] into a 24-bit BMP image via the zero-copy leaf FFI call.
Uint8List decodeBmpBackend(
  String blurhashString,
  int width,
  int height,
  double punch, [
  int mode = native.fbhModeSimdRemez,
]) {
  final hashBytes = _encodeAsciiHash(blurhashString);
  final out = Uint8List(bmpByteLength(width, height));

  final status = native.fbhDecodeBmpMode(
    hashBytes.address,
    hashBytes.length,
    width,
    height,
    punch,
    out.address,
    out.length,
    mode,
  );
  _checkDecodeStatus(status, blurhashString);
  return out;
}

/// Encodes raw RGBA8 pixels into a BlurHash string via the zero-copy leaf FFI call.
String encodeRgbaBackend(
  Uint8List rgba,
  int width,
  int height,
  int componentX,
  int componentY,
) {
  final expectedLen = 4 + 2 * componentX * componentY;
  final out = Uint8List(expectedLen);

  final written = native.fbhEncodeRgba(
    rgba.address,
    rgba.length,
    width,
    height,
    componentX,
    componentY,
    out.address,
    out.length,
  );
  if (written < 0) {
    throw _errorFromCode(written, 'Failed to encode BlurHash');
  }
  return ascii.decode(out.sublist(0, written));
}

Uint8List _encodeAsciiHash(String hash) {
  final len = hash.length;
  final bytes = Uint8List(len);
  for (var i = 0; i < len; i++) {
    final code = hash.codeUnitAt(i);
    if (code > 0x7F) {
      throw FormatException(
        'Invalid non-ASCII character in BlurHash at index $i.',
        hash,
        i,
      );
    }
    bytes[i] = code;
  }
  return bytes;
}

void _checkDecodeStatus(int status, String blurhashString) {
  if (status == native.fbhOk) return;
  if (status == native.fbhErrInvalidHash) {
    throw FormatException('Invalid BlurHash string.', blurhashString);
  }
  throw _errorFromCode(status, 'Failed to decode BlurHash');
}

Error _errorFromCode(int code, String message) {
  return switch (code) {
    native.fbhErrInvalidArgs => ArgumentError('$message (invalid arguments).'),
    native.fbhErrBufferTooSmall => StateError(
      '$message (output buffer too small).',
    ),
    native.fbhErrAlloc => StateError('$message (native allocation failed).'),
    _ => StateError('$message (native error code $code).'),
  };
}
