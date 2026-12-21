import { normalizeDateFromFreeText } from '@app/common/utils/normalize-date-from-free-text'

function normalizePdfDateString(value: string): number | null {
    const match = value
        .trim()
        .match(
            /^D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz]|[+-]\d{2}'?\d{2}'?)?/,
        )
    if (!match) {
        return null
    }

    const [
        ,
        year,
        month = '01',
        day = '01',
        hour = '00',
        minute = '00',
        second = '00',
        timezone,
    ] = match
    const utcTimestamp = Date.UTC(
        Number(year),
        Number(month) - 1,
        Number(day),
        Number(hour),
        Number(minute),
        Number(second),
    )

    if (!timezone || timezone.toUpperCase() === 'Z') {
        return utcTimestamp
    }

    const offsetMatch = timezone.match(/^([+-])(\d{2})'?(\d{2})'?$/)
    if (!offsetMatch) {
        return utcTimestamp
    }

    const [, sign, offsetHour, offsetMinute] = offsetMatch
    const offsetMs =
        (Number(offsetHour) * 60 + Number(offsetMinute)) * 60 * 1000
    return utcTimestamp + (sign === '+' ? -offsetMs : offsetMs)
}

export function normalizePdfPublishedAt(value: unknown): number | undefined {
    if (typeof value === 'number' && Number.isFinite(value)) {
        return value
    }

    if (typeof value !== 'string') {
        return undefined
    }

    const candidate = value.trim()
    if (!candidate) {
        return undefined
    }

    const pdfTimestamp = normalizePdfDateString(candidate)
    if (pdfTimestamp != null) {
        return pdfTimestamp
    }

    const timestamp = normalizeDateFromFreeText(candidate)

    return timestamp ?? undefined
}
