function parseHexColor(color: string): [number, number, number] | null {
    const normalized = color.trim()

    if (/^#[\da-f]{3}$/i.test(normalized)) {
        return normalized
            .slice(1)
            .split('')
            .map((value) => parseInt(value + value, 16)) as [
            number,
            number,
            number,
        ]
    }

    if (/^#[\da-f]{6}$/i.test(normalized)) {
        return [
            parseInt(normalized.slice(1, 3), 16),
            parseInt(normalized.slice(3, 5), 16),
            parseInt(normalized.slice(5, 7), 16),
        ]
    }

    return null
}

function parseRgbColor(color: string): [number, number, number] | null {
    const match = color
        .trim()
        .match(
            /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*[\d.]+\s*)?\)$/i,
        )

    if (match == null) {
        return null
    }

    return match.slice(1, 4).map(Number) as [number, number, number]
}

export function colorWithAlpha(color: string, alpha: number): string {
    if (alpha < 0 || alpha > 1) {
        throw new Error(`Expected alpha between 0 and 1, received ${alpha}`)
    }

    const rgb = parseHexColor(color) ?? parseRgbColor(color)

    if (rgb == null) {
        if (color.trim().startsWith('var(')) {
            return `color-mix(in srgb, ${color} ${alpha * 100}%, transparent)`
        }

        throw new Error(`Unsupported color format: ${color}`)
    }

    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`
}
