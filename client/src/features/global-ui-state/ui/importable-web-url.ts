function isLikelyWebUrl(value: string): boolean {
    try {
        const parsed = new URL(value)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
        return false
    }
}

export function getImportableWebUrl(value: string): string | null {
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
