import { applyThemeModeToTarget } from '@/features/ui-theme/mode'
import { getUIThemePreferenceStorage } from '@/features/ui-theme/storage/ui-theme-preference'

export type UITheme = 'light' | 'dark'
export type UIThemePreference = UITheme | 'system'
export type UIThemeTarget = Document | ShadowRoot | HTMLElement | null
export type ResolveUIThemePreferenceOptions = {
    disableSystemThemeDetection?: boolean
    fallbackTheme?: UITheme
}

export const UI_THEME_STORAGE_KEY = 'memex-ext-ui-theme'
export const UI_THEME_LOCAL_STORAGE_FALLBACK_KEY = 'ui-theme'
export const UI_THEME_SETTING_KEY = 'ui-theme'
export const DEFAULT_UI_THEME_PREFERENCE: UIThemePreference = 'system'

function normalizeStoredUIThemePreference(
    theme: unknown,
): UIThemePreference | null {
    return theme === 'light' || theme === 'dark' || theme === 'system'
        ? theme
        : null
}

function normalizeResolvedUITheme(theme: unknown): UITheme | null {
    return theme === 'light' || theme === 'dark' ? theme : null
}

function parseStoredUIThemeValue(value: unknown): UIThemePreference | null {
    const normalizedValue = normalizeStoredUIThemePreference(value)
    if (normalizedValue != null) {
        return normalizedValue
    }

    if (typeof value !== 'string') {
        return null
    }

    try {
        return normalizeStoredUIThemePreference(JSON.parse(value))
    } catch {
        return null
    }
}

function readStoredUIThemeFromLocalStorage(
    storedValues: unknown[],
): UIThemePreference | null {
    for (const storedValue of storedValues) {
        const theme = parseStoredUIThemeValue(storedValue)
        if (theme != null) {
            return theme
        }
    }

    return null
}

export function getSystemUITheme(): UITheme {
    if (
        typeof window === 'undefined' ||
        typeof window.matchMedia !== 'function'
    ) {
        return 'dark'
    }

    return window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
}

export function resolveUIThemePreference(
    themePreference: UIThemePreference | null | undefined,
    options?: ResolveUIThemePreferenceOptions,
): UITheme {
    if (themePreference === 'light' || themePreference === 'dark') {
        return themePreference
    }

    if (options?.disableSystemThemeDetection) {
        return options.fallbackTheme ?? 'dark'
    }

    return getSystemUITheme()
}

export function persistUIThemeToLocalStorage(
    themePreference: UIThemePreference,
): void {
    try {
        getUIThemePreferenceStorage()?.writeLocal([
            [UI_THEME_STORAGE_KEY, JSON.stringify(themePreference)],
            [UI_THEME_LOCAL_STORAGE_FALLBACK_KEY, themePreference],
        ])
    } catch {
        return
    }
}

export function getStoredUIThemeSync(): UIThemePreference | null {
    const storage = getUIThemePreferenceStorage()
    if (storage == null) {
        return null
    }

    return readStoredUIThemeFromLocalStorage(
        storage.readLocal([
            UI_THEME_STORAGE_KEY,
            UI_THEME_LOCAL_STORAGE_FALLBACK_KEY,
        ]),
    )
}

export function getBootstrappedDocumentThemeSync(): UITheme | null {
    if (typeof document === 'undefined') {
        return null
    }

    return normalizeResolvedUITheme(document.documentElement.dataset.memexTheme)
}

export function subscribeToSystemUIThemeChange(
    listener: () => void,
): () => void {
    if (
        typeof window === 'undefined' ||
        typeof window.matchMedia !== 'function'
    ) {
        return () => {}
    }

    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
    const handleChange = () => listener()

    if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', handleChange)
        return () => mediaQuery.removeEventListener('change', handleChange)
    }

    mediaQuery.addListener(handleChange)
    return () => mediaQuery.removeListener(handleChange)
}

export function applyUIThemeToDocument(
    theme: UITheme,
    options?: { target?: UIThemeTarget },
): void {
    if (typeof document === 'undefined' || options?.target === null) return
    applyThemeModeToTarget(theme, options?.target ?? document)
}
