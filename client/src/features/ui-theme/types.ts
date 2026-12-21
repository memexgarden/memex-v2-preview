import type { LogicStateStore } from '@/features/core/logic/use-logic-state'
import type { UIThemePreference } from '@/utils/ui-theme-bootstrap'
import type { IconKeys } from '../icons/types'

export type MediaQueryBreakpoint = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'

export type ThemeType = 'light' | 'dark'

export interface ThemeStateContextType {
    theme: ThemeType
    isDark: boolean
    setTheme: (theme: ThemeType) => void
    toggleTheme: () => void
}

export type ThemeContextType = ThemeStateContextType

export type CssVariableTarget = Document | ShadowRoot | HTMLElement | null

export interface ThemeProviderProps {
    defaultTheme?: ThemeType
    theme?: ThemeType
    icons?: Partial<Record<IconKeys, string | null>>
    cssVariableTarget?: CssVariableTarget
}

export interface ThemeRoles {
    background: string
    foreground: string
    foregroundMuted: string
    foregroundSubtle: string
    card: string
    raised: string
    inset: string
    popover: string
    muted: string
    accent: string
    hover: string
    selected: string
    pressed: string
    border: string
    borderStrong: string
    input: string
    primary: string
    primaryForeground: string
    ring: string
    info: string
    infoSurface: string
    infoText: string
    success: string
    successSurface: string
    successText: string
    warning: string
    warningSurface: string
    warningText: string
    destructive: string
    destructiveSurface: string
    destructiveText: string
}

export interface ThemeColors {
    // Semantic colors
    transparent: string
    success: string
    successLight: string
    warning: string
    error: string
    body: string // body text color
    // Background colors
    backgroundBg6: string // result card surface
    // Text colors
    textInverse: string
    // Border colors
    borderTertiary: string // border button
    borderFocusLight: string // border focus - for light backgrounds
    borderFocusDark: string // border focus - for darker backgrounds
    // Icon colors
    iconLight: string // icon color - for light backgrounds
    iconLightHover: string // icon hover - for light backgrounds
    iconDark: string // icon color - for dark backgrounds
    iconDarkHover: string // icon hover - for dark backgrounds
}

export type ThemeColorToken =
    | keyof ThemeRoles
    | keyof ThemeColors
    | 'brand'
    | 'brandSurface'

export interface ThemeBorderRadius {
    none: string
    xs: string
    sm: string
    md: string
    lg: string
    xl: string
    '2xl': string
    '3xl': string
    '4xl': string
    '5xl': string
    full: string
}

export interface ThemePreferenceReader extends LogicStateStore<{
    colorThemePreference: UIThemePreference
}> {
    setPreference(preference: UIThemePreference): Promise<void>
}
