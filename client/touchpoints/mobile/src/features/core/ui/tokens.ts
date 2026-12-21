import { createContext, useContext } from 'react'

// Static copies of the coss.css colour tokens
// (client/src/features/core/ui/coss.css), resolved to sRGB because React
// Native supports neither oklch() nor color-mix(). Tailwind colours use their
// sRGB hex equivalents; color-mix(in srgb, …) is mixed per channel; --alpha()
// becomes rgba().
const lightNativeTokens = {
    background: '#ffffff', // white
    foreground: '#262626', // neutral-800
    mutedForeground: '#686868', // neutral-500 90% + black
    primary: '#262626', // neutral-800
    primaryForeground: '#fafafa', // neutral-50
    muted: 'rgba(0, 0, 0, 0.04)', // black / 4%
    border: 'rgba(0, 0, 0, 0.08)', // black / 8%
    destructive: '#fb2c36', // red-500
    destructiveForeground: '#c10007', // red-700
    success: '#00bc7d', // emerald-500
    // destructive / 32% and / 4%, as in border-destructive/32 and bg-destructive/4
    destructiveBorder: 'rgba(251, 44, 54, 0.32)',
    destructiveSurface: 'rgba(251, 44, 54, 0.04)',
}

export type NativeTokens = typeof lightNativeTokens

const darkNativeTokens: NativeTokens = {
    background: '#161616', // neutral-950 95% + white
    foreground: '#f5f5f5', // neutral-100
    mutedForeground: '#818181', // neutral-500 90% + white
    primary: '#f5f5f5', // neutral-100
    primaryForeground: '#262626', // neutral-800
    muted: 'rgba(255, 255, 255, 0.04)', // white / 4%
    border: 'rgba(255, 255, 255, 0.06)', // white / 6%
    destructive: '#fb414a', // red-500 90% + white
    destructiveForeground: '#ff6467', // red-400
    success: '#00bc7d', // emerald-500
    destructiveBorder: 'rgba(251, 65, 74, 0.32)',
    destructiveSurface: 'rgba(251, 65, 74, 0.04)',
}

export const nativeTokensByColorTheme = {
    light: lightNativeTokens,
    dark: darkNativeTokens,
} satisfies Record<'light' | 'dark', NativeTokens>

export const NativeTokensContext = createContext<NativeTokens | null>(null)

export function useNativeTokens(): NativeTokens {
    const tokens = useContext(NativeTokensContext)
    if (!tokens) throw new Error('useNativeTokens needs a NativeTheme parent')
    return tokens
}

// The shell used to run Tailwind classes through react-native-css with
// 1rem = 14px; these keep the same rendered sizes.
const rem = 14

export const nativeSpace = (steps: number) => steps * 0.25 * rem

export const nativeRadius = {
    lg: 0.625 * rem, // rounded-lg: --radius
    xl: 0.625 * rem + 4, // rounded-xl: --radius + 4px
}

function textSize(size: number, lineHeight: number) {
    return { fontSize: size * rem, lineHeight: lineHeight * rem }
}

export const nativeText = {
    sm: textSize(0.875, 1.25),
    base: textSize(1, 1.5),
    lg: textSize(1.125, 1.75),
    '2xl': textSize(1.5, 2),
    '3xl': textSize(1.875, 2.25),
}
