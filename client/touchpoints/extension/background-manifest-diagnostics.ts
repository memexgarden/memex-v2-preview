function normalizeCspSource(source: string): string {
    return source.trim().replace(/\/$/, '')
}

export function getCspDirectiveSources(
    csp: string,
    directiveName: string,
): string[] {
    const directive = csp
        .split(';')
        .map((segment) => segment.trim())
        .find((segment) => segment.startsWith(`${directiveName} `))

    if (!directive) {
        return []
    }

    return directive
        .slice(directiveName.length)
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map(normalizeCspSource)
}

function hasApiHttpsSource(sources: string[]): boolean {
    return sources.includes('https:')
}

function hasApiWebsocketSource(sources: string[]): boolean {
    return sources.includes('wss:')
}

export function hasAllowedApiConnectSources(csp: string): boolean {
    const connectSources = getCspDirectiveSources(csp, 'connect-src')

    return (
        hasApiHttpsSource(connectSources) &&
        hasApiWebsocketSource(connectSources)
    )
}
