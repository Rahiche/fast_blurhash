#ifndef FAST_BLURHASH_H
#define FAST_BLURHASH_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

#if defined(_WIN32)
#define FBH_EXPORT __declspec(dllexport)
#else
#define FBH_EXPORT __attribute__((visibility("default")))
#endif

/** Operation succeeded. */
#define FBH_OK 0
/** Invalid arguments (null pointer, zero dimensions, invalid punch/components, overflow). */
#define FBH_ERR_INVALID_ARGS -1
/** Malformed BlurHash string (too short, wrong length, or invalid Base83 character). */
#define FBH_ERR_INVALID_HASH -2
/** Caller-provided output buffer is smaller than required. */
#define FBH_ERR_BUFFER_TOO_SMALL -3
/** Native heap allocation failed (only used for very large image widths). */
#define FBH_ERR_ALLOC -4

/** Portable scalar separable C99 decoder (v0.1.0 reference). */
#define FBH_MODE_STANDARD 0
/** SoA SIMD + branchless Remez minimax sRGB decoder (~3x faster, <= 1 LSB). */
#define FBH_MODE_SIMD_REMEZ 1
/** Experimental Nyquist-Adaptive Spectral Lattice + fixed-point SIMD upsampling. */
#define FBH_MODE_NYQUIST 2

/**
 * Decodes a BlurHash string into a caller-allocated RGBA8 pixel buffer
 * using the default exact SIMD-Remez decoder.
 */
FBH_EXPORT int32_t fbh_decode_rgba(
    const uint8_t *blurhash,
    size_t blurhash_len,
    uint32_t width,
    uint32_t height,
    float punch,
    uint8_t *out_rgba,
    size_t out_len);

/**
 * Decodes a BlurHash string into a caller-allocated RGBA8 pixel buffer
 * using the specified FBH_MODE_* algorithm.
 */
FBH_EXPORT int32_t fbh_decode_rgba_mode(
    const uint8_t *blurhash,
    size_t blurhash_len,
    uint32_t width,
    uint32_t height,
    float punch,
    uint8_t *out_rgba,
    size_t out_len,
    int32_t mode);

/**
 * Decodes a BlurHash string into a caller-allocated 24-bit bottom-up BMP buffer
 * using the default exact SIMD-Remez decoder.
 */
FBH_EXPORT int32_t fbh_decode_bmp(
    const uint8_t *blurhash,
    size_t blurhash_len,
    uint32_t width,
    uint32_t height,
    float punch,
    uint8_t *out_bmp,
    size_t out_len);

/**
 * Decodes a BlurHash string into a caller-allocated 24-bit bottom-up BMP buffer
 * using the specified FBH_MODE_* algorithm.
 */
FBH_EXPORT int32_t fbh_decode_bmp_mode(
    const uint8_t *blurhash,
    size_t blurhash_len,
    uint32_t width,
    uint32_t height,
    float punch,
    uint8_t *out_bmp,
    size_t out_len,
    int32_t mode);

/**
 * Encodes an RGBA8 pixel buffer into a BlurHash string written to out_hash.
 */
FBH_EXPORT int32_t fbh_encode_rgba(
    const uint8_t *rgba,
    size_t rgba_len,
    uint32_t width,
    uint32_t height,
    uint32_t comp_x,
    uint32_t comp_y,
    uint8_t *out_hash,
    size_t out_len);

#ifdef __cplusplus
}
#endif

#endif /* FAST_BLURHASH_H */
