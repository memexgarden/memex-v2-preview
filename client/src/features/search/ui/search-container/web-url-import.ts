function isLikelyWebUrl(value: string): boolean {
    try {
        const parsed = new URL(value)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
        return false
    }
}

function getImportableWebUrl(value: string): string | null {
    const trimmedValue = value.trim()
    if (!trimmedValue || /\s/.test(trimmedValue)) {
        return null
    }

    if (isLikelyWebUrl(trimmedValue)) {
        return trimmedValue
    }

    const hasExplicitScheme = /^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmedValue)
    if (hasExplicitScheme) {
        return null
    }

    try {
        const urlWithHttpsScheme = `https://${trimmedValue}`
        const parsed = new URL(urlWithHttpsScheme)
        const hostname = parsed.hostname.toLowerCase()
        if (
            hostname.length === 0 ||
            (!hostname.includes('.') && hostname !== 'localhost')
        ) {
            return null
        }
        return urlWithHttpsScheme
    } catch {
        return null
    }
}

export function getImportableWebUrls(value: string): string[] {
    const trimmedValue = value.trim()
    if (!trimmedValue) {
        return []
    }

    const hasMultiUrlDelimiter =
        trimmedValue.includes(',') || trimmedValue.includes('\n')
    if (!hasMultiUrlDelimiter) {
        const singleUrl = getImportableWebUrl(trimmedValue)
        return singleUrl ? [singleUrl] : []
    }

    const uniqueUrls = new Set<string>()
    const entries = trimmedValue
        .split(/[,\n]+/g)
        .map((entry) => entry.trim())
        .filter((entry) => entry.length > 0)

    if (entries.length === 0) {
        return []
    }

    for (const entry of entries) {
        const importableUrl = getImportableWebUrl(entry)
        if (!importableUrl) {
            return []
        }
        uniqueUrls.add(importableUrl)
    }

    return Array.from(uniqueUrls)
}
