/**
 * Adds an alpha channel to a hex color string.
 *
 * @param colorHex - Hex color string.
 * @param transparencyPercent - Opacity percentage (0-100).
 * @returns Hex color string with alpha channel (8 characters + #)
 *
 * @example
 * addAlphaToHex("#FF0000", 50) // returns "#FF000080" (50% opacity)
 */
export function addAlphaToHex(
    colorHex: string,
    transparencyPercent: number,
): string {
    // Check the total length expected for #RRGGBB.
    if (colorHex.length !== 7) {
        throw new Error(
            `Invalid hex color format: expected 6 characters for RGB, got ${colorHex.length}`,
        )
    }

    if (transparencyPercent < 0 || transparencyPercent > 100) {
        throw new Error(
            `Invalid transparency percentage: expected 0-100, got ${transparencyPercent}`,
        )
    }

    // Use the supplied percentage as opacity (0 gives 00, 100 gives FF).
    const opacityPercent = transparencyPercent ?? 100

    const alphaDecimal = Math.round((opacityPercent / 100) * 255)
    const alphaHex = alphaDecimal.toString(16).padStart(2, '0').toUpperCase()

    return `${colorHex}${alphaHex}`
}
