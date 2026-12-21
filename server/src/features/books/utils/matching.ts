const AUTHOR_SUFFIX_TOKENS = new Set([
    'md',
    'phd',
    'jr',
    'sr',
    'ii',
    'iii',
    'iv',
])

export type AuthorMatchStrength =
    | 'key'
    | 'exact'
    | 'reordered'
    | 'middle_name'
    | 'initials'
    | 'weak'

export function toTrimmedString(value: unknown): string {
    return typeof value === 'string' ? value.trim() : ''
}

export function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function normalizeOpenLibraryQueryText(value: string): string {
    return value.replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
}

export function normalizeSearchText(value: string): string {
    return value
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
}

export function normalizeUnicodeSearchText(value: string): string {
    return value
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim()
}

export function normalizeCompactUnicodeSearchText(value: string): string {
    return value
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\p{L}\p{N}]+/gu, '')
        .trim()
}

export function getOpenLibrarySearchText(value: string): string {
    return value
        .replace(/[\p{P}\p{S}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()
}

export function stripSubtitle(value: string): string {
    return value.split(':')[0]?.trim() ?? value.trim()
}

function getTokenSet(value: string): Set<string> {
    return new Set(value.split(/\s+/).filter(Boolean))
}

function hasSameSearchTokenSet(left: string, right: string): boolean {
    const leftTokens = getTokenSet(left)
    const rightTokens = getTokenSet(right)
    if (leftTokens.size === 0 || leftTokens.size !== rightTokens.size) {
        return false
    }

    return [...leftTokens].every((token) => rightTokens.has(token))
}

function getAuthorTokens(value: string): string[] {
    return normalizeSearchText(value)
        .split(/\s+/)
        .filter(
            (token) =>
                Boolean(token) &&
                !AUTHOR_SUFFIX_TOKENS.has(token) &&
                !/^\d+$/.test(token),
        )
}

export function getAuthorMatchingVariants(value: string): string[] {
    const trimmedValue = value.trim()
    const variants = [trimmedValue]
    const [lastNamePart, ...givenNameParts] = trimmedValue.split(',')
    if (givenNameParts.length > 0) {
        const reorderedName = `${givenNameParts.join(' ')} ${lastNamePart}`
            .replace(/\s+/g, ' ')
            .trim()
        if (reorderedName) {
            variants.push(reorderedName)
        }
    }

    return [
        ...new Set(
            variants
                .map((variant) => getAuthorTokens(variant).join(' '))
                .filter(Boolean),
        ),
    ]
}

function parseAuthorName(value: string): {
    givenTokens: string[]
    familyName: string
} | null {
    const variants = getAuthorMatchingVariants(value)
    const normalizedName = variants[variants.length - 1] ?? ''
    const tokens = normalizedName.split(/\s+/).filter(Boolean)
    if (tokens.length < 2) {
        return null
    }

    const familyName = tokens[tokens.length - 1]
    const givenTokens = tokens.slice(0, -1)
    if (!familyName || givenTokens.length === 0) {
        return null
    }

    return { givenTokens, familyName }
}

export function getAuthorNameMatchStrength(params: {
    incomingAuthor: string
    candidateAuthor: string
}): AuthorMatchStrength | null {
    const incomingVariants = getAuthorMatchingVariants(params.incomingAuthor)
    const candidateVariants = getAuthorMatchingVariants(params.candidateAuthor)
    if (incomingVariants.length === 0 || candidateVariants.length === 0) {
        return null
    }

    if (
        incomingVariants.some((incomingVariant) =>
            candidateVariants.includes(incomingVariant),
        )
    ) {
        return 'exact'
    }

    if (
        incomingVariants.some((incomingVariant) =>
            candidateVariants.some((candidateVariant) =>
                hasSameSearchTokenSet(incomingVariant, candidateVariant),
            ),
        )
    ) {
        return 'reordered'
    }

    const parsedIncomingAuthors = incomingVariants.map(parseAuthorName).filter(
        (
            parsedAuthor,
        ): parsedAuthor is {
            givenTokens: string[]
            familyName: string
        } => parsedAuthor != null,
    )
    const parsedCandidateAuthors = candidateVariants
        .map(parseAuthorName)
        .filter(
            (
                parsedAuthor,
            ): parsedAuthor is {
                givenTokens: string[]
                familyName: string
            } => parsedAuthor != null,
        )

    for (const incomingAuthor of parsedIncomingAuthors) {
        for (const candidateAuthor of parsedCandidateAuthors) {
            if (incomingAuthor.familyName !== candidateAuthor.familyName) {
                continue
            }

            const [incomingGivenName] = incomingAuthor.givenTokens
            const [candidateGivenName] = candidateAuthor.givenTokens
            if (!incomingGivenName || !candidateGivenName) {
                continue
            }

            if (incomingGivenName === candidateGivenName) {
                return 'middle_name'
            }

            if (incomingGivenName[0] === candidateGivenName[0]) {
                return 'initials'
            }
        }
    }

    if (
        incomingVariants.some((incomingAuthor) =>
            candidateVariants.some(
                (candidateAuthor) =>
                    incomingAuthor.length >= 6 &&
                    candidateAuthor.length >= 6 &&
                    (incomingAuthor.includes(candidateAuthor) ||
                        candidateAuthor.includes(incomingAuthor)),
            ),
        )
    ) {
        return 'weak'
    }

    return null
}

export function getStrongestAuthorMatch(
    incomingAuthors: string[],
    candidateAuthors: string[],
): AuthorMatchStrength | null {
    const strengthRank: Record<AuthorMatchStrength, number> = {
        key: 6,
        exact: 5,
        reordered: 4,
        middle_name: 3,
        initials: 2,
        weak: 1,
    }
    return (
        incomingAuthors
            .flatMap((incomingAuthor) =>
                candidateAuthors.map((candidateAuthor) =>
                    getAuthorNameMatchStrength({
                        incomingAuthor,
                        candidateAuthor,
                    }),
                ),
            )
            .filter(
                (strength): strength is AuthorMatchStrength => strength != null,
            )
            .sort(
                (left, right) => strengthRank[right] - strengthRank[left],
            )[0] ?? null
    )
}
