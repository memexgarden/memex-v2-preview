const ISBN_10_WEIGHTS = [10, 9, 8, 7, 6, 5, 4, 3, 2] as const
const ISBN_13_WEIGHTS = [1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3] as const

export type BookIdentity =
    | {
          kind: 'isbn'
          externalId: string
          isbn13: string
          aliases: string[]
      }
    | {
          kind: 'kindle'
          externalId: string
          marketplaceDomain: string
          kindleId: string
          aliases: string[]
      }

function onlyDigits(value: string): string {
    return value.replace(/[^0-9]/g, '')
}

function normalizeIsbn10(value: string): string | null {
    const normalized = value.replace(/[^0-9Xx]/g, '').toUpperCase()
    if (!/^[0-9]{9}[0-9X]$/.test(normalized)) {
        return null
    }

    const total = ISBN_10_WEIGHTS.reduce(
        (sum, weight, index) => sum + Number(normalized[index]) * weight,
        normalized[9] === 'X' ? 10 : Number(normalized[9]),
    )
    return total % 11 === 0 ? normalized : null
}

function normalizeIsbn13(value: string): string | null {
    const normalized = onlyDigits(value)
    if (!/^[0-9]{13}$/.test(normalized)) {
        return null
    }

    const sum = ISBN_13_WEIGHTS.reduce(
        (total, weight, index) => total + Number(normalized[index]) * weight,
        0,
    )
    const checkDigit = (10 - (sum % 10)) % 10
    return checkDigit === Number(normalized[12]) ? normalized : null
}

export function isbn10ToIsbn13(isbn10: string): string | null {
    const normalized = normalizeIsbn10(isbn10)
    if (!normalized) {
        return null
    }

    const body = `978${normalized.slice(0, 9)}`
    const sum = ISBN_13_WEIGHTS.reduce(
        (total, weight, index) => total + Number(body[index]) * weight,
        0,
    )
    const checkDigit = (10 - (sum % 10)) % 10
    return `${body}${checkDigit}`
}

export function normalizeIsbnToIsbn13(value: string): string | null {
    return normalizeIsbn13(value) ?? isbn10ToIsbn13(value)
}

export function normalizeBookIsbns(values: readonly string[]): string[] {
    return [
        ...new Set(
            values.flatMap((value) => {
                const isbn13 = normalizeIsbnToIsbn13(value)
                return isbn13 ? [isbn13] : []
            }),
        ),
    ]
}

export function buildIsbnBookExternalId(isbn13: string): string {
    const normalized = normalizeIsbn13(isbn13)
    if (!normalized) {
        throw new Error('A valid ISBN-13 is required for book identity')
    }
    return `isbn:${normalized}`
}

export function normalizeMarketplaceDomain(value: string): string {
    const trimmed = value.trim().toLowerCase()
    if (!trimmed) {
        throw new Error('A Kindle marketplace domain is required')
    }

    try {
        return new URL(
            trimmed.includes('://') ? trimmed : `https://${trimmed}`,
        ).hostname.replace(/^www\./, '')
    } catch {
        return trimmed.replace(/^www\./, '')
    }
}

export function normalizeKindleBookId(value: string): string {
    const normalized = value.trim()
    if (!normalized) {
        throw new Error('A Kindle book id or ASIN is required')
    }
    return normalized.toUpperCase()
}

export function buildKindleBookExternalId(params: {
    marketplaceDomain: string
    kindleId: string
}): string {
    return `kindle:${normalizeMarketplaceDomain(params.marketplaceDomain)}:${normalizeKindleBookId(params.kindleId)}`
}

export function resolveBookIdentity(params: {
    isbns?: readonly string[]
    marketplaceDomain?: string | null
    kindleId?: string | null
}): BookIdentity {
    const isbn13 = normalizeBookIsbns(params.isbns ?? [])[0]
    if (isbn13) {
        const externalId = buildIsbnBookExternalId(isbn13)
        return {
            kind: 'isbn',
            externalId,
            isbn13,
            aliases: [externalId],
        }
    }

    if (params.marketplaceDomain && params.kindleId) {
        const marketplaceDomain = normalizeMarketplaceDomain(
            params.marketplaceDomain,
        )
        const kindleId = normalizeKindleBookId(params.kindleId)
        const externalId = buildKindleBookExternalId({
            marketplaceDomain,
            kindleId,
        })
        return {
            kind: 'kindle',
            externalId,
            marketplaceDomain,
            kindleId,
            aliases: [externalId],
        }
    }

    throw new Error('Either ISBN or Kindle identity is required for a book')
}

export function buildBookIdentityAliasKeys(params: {
    isbns?: readonly string[]
    marketplaceDomain?: string | null
    kindleId?: string | null
}): string[] {
    const aliases = new Set<string>()
    for (const isbn13 of normalizeBookIsbns(params.isbns ?? [])) {
        aliases.add(buildIsbnBookExternalId(isbn13))
    }

    if (params.marketplaceDomain && params.kindleId) {
        aliases.add(
            buildKindleBookExternalId({
                marketplaceDomain: params.marketplaceDomain,
                kindleId: params.kindleId,
            }),
        )
    }

    return [...aliases]
}
