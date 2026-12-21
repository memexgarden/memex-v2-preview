import { ENGLISH_COUNTRY_DISPLAY_NAMES } from './locales/en'

export const COUNTRY_DISPLAY_NAME_MAPS = {
    en: ENGLISH_COUNTRY_DISPLAY_NAMES,
} as const

export type CountryDisplayNameLocale = keyof typeof COUNTRY_DISPLAY_NAME_MAPS

export function getCountryDisplayName(
    countryCode: string,
    locale: CountryDisplayNameLocale = 'en',
): string {
    const normalizedCountryCode = countryCode.trim().toUpperCase()
    const displayNameMap = COUNTRY_DISPLAY_NAME_MAPS[locale] as Readonly<
        Record<string, string>
    >

    return displayNameMap[normalizedCountryCode] ?? countryCode.trim()
}
