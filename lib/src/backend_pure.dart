import 'dart:math' as math;
import 'dart:typed_data';

/// Whether this runtime uses the native C FFI backend.
const bool isNativeBackend = false;

const String _base83Alphabet =
    '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#\$%*+,-.:;=?@[]^_{|}~';

final Int8List _base83Decode = _buildBase83DecodeTable();
final Float64List _srgbToLinear = _buildSrgbToLinearTable();

Int8List _buildBase83DecodeTable() {
  final table = Int8List(256)..fillRange(0, 256, -1);
  for (var i = 0; i < _base83Alphabet.length; i++) {
    table[_base83Alphabet.codeUnitAt(i)] = i;
  }
  return table;
}

Float64List _buildSrgbToLinearTable() {
  final table = Float64List(256);
  for (var i = 0; i < 256; i++) {
    final v = i / 255.0;
    table[i] = v <= 0.04045
        ? v / 12.92
        : math.pow((v + 0.055) / 1.055, 2.4).toDouble();
  }
  return table;
}

int _linearToSrgb(double value) {
  if (value <= 0.0) return 0;
  if (value >= 1.0) return 255;
  if (value <= 0.0031308) {
    return (value * 12.92 * 255.0 + 0.5).toInt();
  }
  return ((1.055 * math.pow(value, 1.0 / 2.4) - 0.055) * 255.0 + 0.5).toInt();
}

int _decode83(String str, int start, int end) {
  var value = 0;
  for (var i = start; i < end; i++) {
    final code = str.codeUnitAt(i);
    if (code >= 256) {
      throw FormatException('Invalid BlurHash character.', str, i);
    }
    final digit = _base83Decode[code];
    if (digit < 0) {
      throw FormatException('Invalid Base83 character in BlurHash.', str, i);
    }
    value = value * 83 + digit;
  }
  return value;
}

void _encode83(int value, int length, Uint8List out, int offset) {
  var v = value;
  for (var i = length - 1; i >= 0; i--) {
    out[offset + i] = _base83Alphabet.codeUnitAt(v % 83);
    v ~/= 83;
  }
}

Float64List _buildCosTable(int dim, int numComp) {
  final table = Float64List(dim * numComp);
  final piOverDim = math.pi / dim;
  for (var p = 0; p < dim; p++) {
    final base = p * numComp;
    table[base] = 1.0;
    if (numComp > 1) {
      final c1 = math.cos(piOverDim * p);
      table[base + 1] = c1;
      final twoC1 = 2.0 * c1;
      for (var k = 2; k < numComp; k++) {
        table[base + k] = twoC1 * table[base + k - 1] - table[base + k - 2];
      }
    }
  }
  return table;
}

({int numX, int numY, Float64List colors}) _parseBlurhash(
  String hash,
  double punch,
) {
  if (hash.length < 6) {
    throw FormatException('Invalid BlurHash string (too short).', hash);
  }
  final sizeFlag = _decode83(hash, 0, 1);
  final numY = (sizeFlag ~/ 9) + 1;
  final numX = (sizeFlag % 9) + 1;
  final expectedLen = 4 + 2 * numX * numY;
  if (hash.length != expectedLen) {
    throw FormatException(
      'Invalid BlurHash length: expected $expectedLen, got ${hash.length}.',
      hash,
    );
  }

  final quantisedMax = _decode83(hash, 1, 2);
  final maxValue = ((quantisedMax + 1) / 166.0) * punch;

  final total = numX * numY;
  final colors = Float64List(total * 3);

  final dc = _decode83(hash, 2, 6);
  colors[0] = _srgbToLinear[(dc >> 16) & 255];
  colors[1] = _srgbToLinear[(dc >> 8) & 255];
  colors[2] = _srgbToLinear[dc & 255];

  for (var i = 1; i < total; i++) {
    final ac = _decode83(hash, 4 + i * 2, 6 + i * 2);
    final qr = ac ~/ (19 * 19);
    final qg = (ac ~/ 19) % 19;
    final qb = ac % 19;

    final nr = (qr - 9.0) / 9.0;
    final ng = (qg - 9.0) / 9.0;
    final nb = (qb - 9.0) / 9.0;

    final off = i * 3;
    colors[off] = nr * nr.abs() * maxValue;
    colors[off + 1] = ng * ng.abs() * maxValue;
    colors[off + 2] = nb * nb.abs() * maxValue;
  }

  return (numX: numX, numY: numY, colors: colors);
}

/// Computes the exact byte length of a 24-bit BI_RGB BMP image.
int bmpByteLength(int width, int height) {
  final stride = (width * 3 + 3) & ~3;
  return 54 + stride * height;
}

/// Pure-Dart separable BlurHash decoder returning raw RGBA8 bytes.
Uint8List decodeRgbaBackend(
  String blurhashString,
  int width,
  int height,
  double punch, [
  int mode = 1,
]) {
  final parsed = _parseBlurhash(blurhashString, punch);
  final numX = parsed.numX;
  final numY = parsed.numY;
  final colors = parsed.colors;

  final cosX = _buildCosTable(width, numX);
  final cosY = Float64List(numY);
  final rowR = Float64List(numX);
  final rowG = Float64List(numX);
  final rowB = Float64List(numX);

  final out = Uint8List(width * height * 4);
  final piOverHeight = math.pi / height;

  for (var y = 0; y < height; y++) {
    cosY[0] = 1.0;
    if (numY > 1) {
      final c1 = math.cos(piOverHeight * y);
      cosY[1] = c1;
      final twoC1 = 2.0 * c1;
      for (var j = 2; j < numY; j++) {
        cosY[j] = twoC1 * cosY[j - 1] - cosY[j - 2];
      }
    }

    for (var i = 0; i < numX; i++) {
      var rr = colors[i * 3];
      var rg = colors[i * 3 + 1];
      var rb = colors[i * 3 + 2];
      for (var j = 1; j < numY; j++) {
        final cy = cosY[j];
        final off = (j * numX + i) * 3;
        rr += colors[off] * cy;
        rg += colors[off + 1] * cy;
        rb += colors[off + 2] * cy;
      }
      rowR[i] = rr;
      rowG[i] = rg;
      rowB[i] = rb;
    }

    var dst = y * width * 4;
    var cxOff = 0;
    for (var x = 0; x < width; x++) {
      var r = rowR[0];
      var g = rowG[0];
      var b = rowB[0];
      for (var i = 1; i < numX; i++) {
        final c = cosX[cxOff + i];
        r += rowR[i] * c;
        g += rowG[i] * c;
        b += rowB[i] * c;
      }
      out[dst] = _linearToSrgb(r);
      out[dst + 1] = _linearToSrgb(g);
      out[dst + 2] = _linearToSrgb(b);
      out[dst + 3] = 255;
      dst += 4;
      cxOff += numX;
    }
  }

  return out;
}

/// Pure-Dart separable BlurHash decoder returning 24-bit bottom-up BMP bytes.
Uint8List decodeBmpBackend(
  String blurhashString,
  int width,
  int height,
  double punch, [
  int mode = 1,
]) {
  final rgba = decodeRgbaBackend(blurhashString, width, height, punch);
  final stride = (width * 3 + 3) & ~3;
  final pixelDataSize = stride * height;
  final fileSize = 54 + pixelDataSize;
  final out = Uint8List(fileSize);
  final header = ByteData.sublistView(out, 0, 54);

  out[0] = 0x42; // 'B'
  out[1] = 0x4D; // 'M'
  header.setUint32(2, fileSize, Endian.little);
  header.setUint32(10, 54, Endian.little);
  header.setUint32(14, 40, Endian.little);
  header.setInt32(18, width, Endian.little);
  header.setInt32(22, height, Endian.little);
  header.setUint16(26, 1, Endian.little);
  header.setUint16(28, 24, Endian.little);
  header.setUint32(34, pixelDataSize, Endian.little);
  header.setUint32(38, 2835, Endian.little);
  header.setUint32(42, 2835, Endian.little);

  for (var y = 0; y < height; y++) {
    var src = y * width * 4;
    var dst = 54 + (height - 1 - y) * stride;
    for (var x = 0; x < width; x++) {
      out[dst] = rgba[src + 2]; // B
      out[dst + 1] = rgba[src + 1]; // G
      out[dst + 2] = rgba[src]; // R
      src += 4;
      dst += 3;
    }
  }

  return out;
}

/// Pure-Dart separable BlurHash encoder from RGBA8 bytes.
String encodeRgbaBackend(
  Uint8List rgba,
  int width,
  int height,
  int componentX,
  int componentY,
) {
  final cosX = _buildCosTable(width, componentX);
  final cosY = Float64List(componentY);
  final total = componentX * componentY;
  final factors = Float64List(total * 3);
  final rowR = Float64List(componentX);
  final rowG = Float64List(componentX);
  final rowB = Float64List(componentX);
  final piOverHeight = math.pi / height;

  for (var y = 0; y < height; y++) {
    rowR.fillRange(0, componentX, 0.0);
    rowG.fillRange(0, componentX, 0.0);
    rowB.fillRange(0, componentX, 0.0);

    var src = y * width * 4;
    var cxOff = 0;
    for (var x = 0; x < width; x++) {
      final lr = _srgbToLinear[rgba[src]];
      final lg = _srgbToLinear[rgba[src + 1]];
      final lb = _srgbToLinear[rgba[src + 2]];
      rowR[0] += lr;
      rowG[0] += lg;
      rowB[0] += lb;
      for (var i = 1; i < componentX; i++) {
        final c = cosX[cxOff + i];
        rowR[i] += lr * c;
        rowG[i] += lg * c;
        rowB[i] += lb * c;
      }
      src += 4;
      cxOff += componentX;
    }

    cosY[0] = 1.0;
    if (componentY > 1) {
      final c1 = math.cos(piOverHeight * y);
      cosY[1] = c1;
      final twoC1 = 2.0 * c1;
      for (var j = 2; j < componentY; j++) {
        cosY[j] = twoC1 * cosY[j - 1] - cosY[j - 2];
      }
    }

    for (var j = 0; j < componentY; j++) {
      final cy = cosY[j];
      for (var i = 0; i < componentX; i++) {
        final off = (j * componentX + i) * 3;
        factors[off] += rowR[i] * cy;
        factors[off + 1] += rowG[i] * cy;
        factors[off + 2] += rowB[i] * cy;
      }
    }
  }

  final invPixels = 1.0 / (width * height);
  for (var i = 0; i < total; i++) {
    final scale = (i == 0 ? 1.0 : 2.0) * invPixels;
    final off = i * 3;
    factors[off] *= scale;
    factors[off + 1] *= scale;
    factors[off + 2] *= scale;
  }

  final out = Uint8List(4 + 2 * total);
  final sizeFlag = (componentX - 1) + (componentY - 1) * 9;
  _encode83(sizeFlag, 1, out, 0);

  var quantisedMax = 0;
  var maxValue = 1.0;
  if (total > 1) {
    var actualMax = 0.0;
    for (var i = 3; i < total * 3; i++) {
      final a = factors[i].abs();
      if (a > actualMax) actualMax = a;
    }
    quantisedMax = (actualMax * 166.0 - 0.5).floor().clamp(0, 82);
    maxValue = (quantisedMax + 1) / 166.0;
  }
  _encode83(quantisedMax, 1, out, 1);

  final dc =
      (_linearToSrgb(factors[0]) << 16) |
      (_linearToSrgb(factors[1]) << 8) |
      _linearToSrgb(factors[2]);
  _encode83(dc, 4, out, 2);

  for (var i = 1; i < total; i++) {
    final off = i * 3;
    final qr = _quantiseAc(factors[off] / maxValue);
    final qg = _quantiseAc(factors[off + 1] / maxValue);
    final qb = _quantiseAc(factors[off + 2] / maxValue);
    final ac = qr * 19 * 19 + qg * 19 + qb;
    _encode83(ac, 2, out, 4 + i * 2);
  }

  return String.fromCharCodes(out);
}

int _quantiseAc(double normalized) {
  final root = math.sqrt(normalized.abs());
  final signed = normalized < 0 ? -root : root;
  return (signed * 9.0 + 9.5).floor().clamp(0, 18);
}
