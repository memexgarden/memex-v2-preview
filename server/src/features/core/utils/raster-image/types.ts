export type RasterImageMimeType =
    | 'image/avif'
    | 'image/bmp'
    | 'image/gif'
    | 'image/jpeg'
    | 'image/png'
    | 'image/webp'
    | 'image/x-icon'

function hasBytesAt(
    bytes: Uint8Array,
    offset: number,
    expected: readonly number[],
): boolean {
    return expected.every((value, index) => bytes[offset + index] === value)
}

function hasAsciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
    return hasBytesAt(
        bytes,
        offset,
        Array.from(text, (char) => char.charCodeAt(0)),
    )
}

/**
 * Identifies a raster image from its bytes. Declared content types and URL
 * suffixes are attacker-controlled, so stored assets take their type from here.
 * SVG is deliberately absent: it is an active document format.
 */
export function sniffRasterImageMimeType(
    bytes: Uint8Array,
): RasterImageMimeType | null {
    if (
        hasBytesAt(bytes, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    ) {
        return 'image/png'
    }
    if (hasBytesAt(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg'
    if (hasAsciiAt(bytes, 0, 'GIF87a') || hasAsciiAt(bytes, 0, 'GIF89a')) {
        return 'image/gif'
    }
    if (hasAsciiAt(bytes, 0, 'RIFF') && hasAsciiAt(bytes, 8, 'WEBP')) {
        return 'image/webp'
    }
    if (hasAsciiAt(bytes, 4, 'ftypavif') || hasAsciiAt(bytes, 4, 'ftypavis')) {
        return 'image/avif'
    }
    if (hasBytesAt(bytes, 0, [0x00, 0x00, 0x01, 0x00])) return 'image/x-icon'
    if (hasAsciiAt(bytes, 0, 'BM')) return 'image/bmp'
    return null
}
