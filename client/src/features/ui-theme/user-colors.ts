export {
    ANONYMOUS_USER_COLOR_PALETTE,
    getAnonymousUserColor,
} from '@/features/annotation-colors/anonymous-user-color'

export function getUserColorTextColor(color: string): string {
    const hex = color.trim().replace(/^#/, '')
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) {
        return '#ffffff'
    }

    const red = parseInt(hex.slice(0, 2), 16)
    const green = parseInt(hex.slice(2, 4), 16)
    const blue = parseInt(hex.slice(4, 6), 16)
    const luminance =
        0.2126 * toLinearRgb(red / 255) +
        0.7152 * toLinearRgb(green / 255) +
        0.0722 * toLinearRgb(blue / 255)

    return luminance > 0.179 ? '#111827' : '#ffffff'
}

function toLinearRgb(channel: number): number {
    return channel <= 0.03928
        ? channel / 12.92
        : ((channel + 0.055) / 1.055) ** 2.4
}
