@ffi.DefaultAsset('package:fast_blurhash/src/fast_blurhash_bindings.dart')
library;

import 'dart:ffi' as ffi;

/// Native C return codes matching `src/fast_blurhash.h`.
const int fbhOk = 0;
const int fbhErrInvalidArgs = -1;
const int fbhErrInvalidHash = -2;
const int fbhErrBufferTooSmall = -3;
const int fbhErrAlloc = -4;

/// Native decode mode constants matching `src/fast_blurhash.h`.
const int fbhModeStandard = 0;
const int fbhModeSimdRemez = 1;
const int fbhModeNyquist = 2;

@ffi.Native<
  ffi.Int32 Function(
    ffi.Pointer<ffi.Uint8>,
    ffi.Size,
    ffi.Uint32,
    ffi.Uint32,
    ffi.Float,
    ffi.Pointer<ffi.Uint8>,
    ffi.Size,
    ffi.Int32,
  )
>(symbol: 'fbh_decode_rgba_mode', isLeaf: true)
external int fbhDecodeRgbaMode(
  ffi.Pointer<ffi.Uint8> blurhash,
  int blurhashLen,
  int width,
  int height,
  double punch,
  ffi.Pointer<ffi.Uint8> outRgba,
  int outLen,
  int mode,
);

@ffi.Native<
  ffi.Int32 Function(
    ffi.Pointer<ffi.Uint8>,
    ffi.Size,
    ffi.Uint32,
    ffi.Uint32,
    ffi.Float,
    ffi.Pointer<ffi.Uint8>,
    ffi.Size,
    ffi.Int32,
  )
>(symbol: 'fbh_decode_bmp_mode', isLeaf: true)
external int fbhDecodeBmpMode(
  ffi.Pointer<ffi.Uint8> blurhash,
  int blurhashLen,
  int width,
  int height,
  double punch,
  ffi.Pointer<ffi.Uint8> outBmp,
  int outLen,
  int mode,
);

@ffi.Native<
  ffi.Int32 Function(
    ffi.Pointer<ffi.Uint8>,
    ffi.Size,
    ffi.Uint32,
    ffi.Uint32,
    ffi.Uint32,
    ffi.Uint32,
    ffi.Pointer<ffi.Uint8>,
    ffi.Size,
  )
>(symbol: 'fbh_encode_rgba', isLeaf: true)
external int fbhEncodeRgba(
  ffi.Pointer<ffi.Uint8> rgba,
  int rgbaLen,
  int width,
  int height,
  int compX,
  int compY,
  ffi.Pointer<ffi.Uint8> outHash,
  int outLen,
);
