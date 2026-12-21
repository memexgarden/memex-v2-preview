export function isReasonableDate(date: Date): boolean {
    const year = date.getUTCFullYear()
    return year >= 1900 && year <= 2100
}

// Undefined denotes free text. Null denotes an ISO-shaped value outside the supported range.
export function parseIsoDate(value: string): number | undefined | null {
    const parts = /^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/.exec(value)
    if (!parts) return undefined

    const year = Number(parts[1])
    const month = Number(parts[2])
    const day = Number(parts[3])
    if (month < 1 || month > 12 || day < 1) return null
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
    if (day > daysInMonth) return null

    const date = new Date(value)
    return isReasonableDate(date) ? date.getTime() : null
}
