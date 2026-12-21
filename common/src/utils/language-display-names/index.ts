import { ENGLISH_LANGUAGE_DISPLAY_NAMES } from './locales/en'

export const LANGUAGE_DISPLAY_NAME_MAPS = {
    en: ENGLISH_LANGUAGE_DISPLAY_NAMES,
} as const

export type LanguageDisplayNameLocale = keyof typeof LANGUAGE_DISPLAY_NAME_MAPS

export function getLanguageDisplayName(
    languageCode: string,
    locale: LanguageDisplayNameLocale = 'en',
): string {
    const normalizedLanguageCode = languageCode.trim().toLowerCase()
    const displayNameMap = LANGUAGE_DISPLAY_NAME_MAPS[locale] as Readonly<
        Record<string, string>
    >

    return displayNameMap[normalizedLanguageCode] ?? languageCode.trim()
}
