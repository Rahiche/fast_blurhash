@ffi.DefaultAsset('package:fast_blurhash/src/fast_blurhash_bindings.dart')
library;

import 'dart:ffi' as ffi;

/// Native C return codes matching `src/fast_blurhash.h`.
const int fbhOk = 0;
const int fbhErrInvalidArgs = -1;
const int fbhErrInvalidHash = -2;
const int fbhErrBufferTooSmall = -3;
const int fbhErrAlloc = -4;

@ffi.Native<
  ffi.Int32 Function(
    ffi.Pointer<ffi.Uint8>,
    ffi.Size,
    ffi.Uint32,
    ffi.Uint32,
    ffi.Float,
    ffi.Pointer<ffi.Uint8>,
    ffi.Size,
  )
>(symbol: 'fbh_decode_rgba', isLeaf: true)
external int fbhDecodeRgba(
  ffi.Pointer<ffi.Uint8> blurhash,
  int blurhashLen,
  int width,
  int height,
  double punch,
  ffi.Pointer<ffi.Uint8> outRgba,
  int outLen,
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
  )
>(symbol: 'fbh_decode_bmp', isLeaf: true)
external int fbhDecodeBmp(
  ffi.Pointer<ffi.Uint8> blurhash,
  int blurhashLen,
  int width,
  int height,
  double punch,
  ffi.Pointer<ffi.Uint8> outBmp,
  int outLen,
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
