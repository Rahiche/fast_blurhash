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

/**
 * Decodes a BlurHash string into a caller-allocated RGBA8 pixel buffer.
 *
 * Required output buffer size: (size_t)width * (size_t)height * 4 bytes.
 * Returns FBH_OK (0) on success, or a negative FBH_ERR_* code on failure.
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
 * Decodes a BlurHash string into a caller-allocated 24-bit bottom-up BMP buffer.
 *
 * Required output buffer size: 54 + (((size_t)width * 3 + 3) & ~(size_t)3) * (size_t)height.
 * Returns FBH_OK (0) on success, or a negative FBH_ERR_* code on failure.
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
 * Encodes an RGBA8 pixel buffer into a BlurHash string written to out_hash.
 *
 * Required output buffer size: 4 + 2 * comp_x * comp_y bytes (no null terminator required,
 * though a null byte is written if out_len > written_len).
 * Returns the written hash length (> 0) on success, or a negative FBH_ERR_* code on failure.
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
