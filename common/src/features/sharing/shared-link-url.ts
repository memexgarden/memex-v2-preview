export type SharedLinkUrlMode = 'notes' | 'ask' | 'summary' | 'transcribe'

export type SharedLinkUrlTarget =
    | {
          kind: 'view'
          viewId: string
          inviteToken?: string
      }
    | {
          kind: 'content'
          contentId: string
          mode: SharedLinkUrlMode
          inviteToken?: string
          sharedResourceId?: string
      }
    | {
          kind: 'externalUrl'
          url: string
          mode: SharedLinkUrlMode
          inviteToken?: string
      }
    | {
          kind: 'thread'
          threadContentEntityId: string
          inviteToken?: string
      }
    | {
          kind: 'search'
          inviteToken?: string
      }

export function normalizeSharedLinkUrlMode(
    value: string | null | undefined,
    fallback: SharedLinkUrlMode = 'notes',
): SharedLinkUrlMode {
    if (
        value === 'notes' ||
        value === 'ask' ||
        value === 'summary' ||
        value === 'transcribe'
    ) {
        return value
    }

    if (value === 'transcript') {
        return 'transcribe'
    }

    return fallback
}

export function getViewerToolModeForSharedLinkMode(
    mode: SharedLinkUrlMode,
): 'notes' | 'summary' | 'transcript' | null {
    if (mode === 'transcribe') {
        return 'transcript'
    }

    if (mode === 'notes' || mode === 'summary') {
        return mode
    }

    return null
}

function getInviteToken(searchParams: URLSearchParams): string | undefined {
    return searchParams.get('invite')?.trim() || undefined
}

function decodePathSplat(value: string): string {
    try {
        return decodeURIComponent(value)
    } catch {
        return value
    }
}

function isHttpUrl(value: string): boolean {
    try {
        const parsed = new URL(value)
        return parsed.protocol === 'http:' || parsed.protocol === 'https:'
    } catch {
        return false
    }
}

function getRouteSplat(pathname: string, prefix: string): string | null {
    if (pathname === prefix || !pathname.startsWith(`${prefix}/`)) {
        return null
    }

    return pathname.slice(prefix.length + 1)
}

function getExternalUrlFromRouteSplat(params: {
    parsed: URL
    pathname: string
    prefix: string
}): string | null {
    const splat = getRouteSplat(params.pathname, params.prefix)
    if (!splat) {
        return null
    }

    let decoded = decodePathSplat(splat)
    if (!isHttpUrl(decoded)) {
        return null
    }

    const targetQuery = new URLSearchParams(params.parsed.search)
    targetQuery.delete('invite')
    targetQuery.delete('mode')

    const queryString = targetQuery.toString()
    if (queryString) {
        const hashIndex = decoded.indexOf('#')
        const target = hashIndex === -1 ? decoded : decoded.slice(0, hashIndex)
        const hash = hashIndex === -1 ? '' : decoded.slice(hashIndex)
        const separator = target.includes('?') ? '&' : '?'
        decoded = `${target}${separator}${queryString}${hash}`
    }

    if (params.parsed.hash && !decoded.includes('#')) {
        decoded = `${decoded}${params.parsed.hash}`
    }

    return decoded
}

function removeExternalUrlSearchAndHash(url: string): string {
    const normalizedUrl = new URL(url)
    normalizedUrl.search = ''
    normalizedUrl.hash = ''
    return normalizedUrl.toString()
}

function getRootExternalUrl(params: {
    parsed: URL
    pathname: string
}): string | null {
    if (
        !params.pathname.startsWith('/http://') &&
        !params.pathname.startsWith('/https://')
    ) {
        return null
    }

    const externalUrl = decodePathSplat(params.pathname.slice(1))
    if (!isHttpUrl(externalUrl)) {
        return null
    }

    return removeExternalUrlSearchAndHash(externalUrl)
}

function buildQuery(params: {
    inviteToken?: string
    sharedResourceId?: string
    mode?: SharedLinkUrlMode
    includeDefaultMode?: boolean
}): string {
    const query = new URLSearchParams()
    if (params.inviteToken?.trim()) {
        query.set('invite', params.inviteToken.trim())
    }
    if (params.sharedResourceId?.trim()) {
        query.set('sharedResourceId', params.sharedResourceId.trim())
    }
    if (
        params.mode &&
        (params.includeDefaultMode === true || params.mode !== 'notes')
    ) {
        query.set('mode', params.mode)
    }

    const queryString = query.toString()
    return queryString ? `?${queryString}` : ''
}

export function parseSharedLinkUrl(
    input: string,
    baseUrl = 'https://memex.garden',
): SharedLinkUrlTarget | null {
    let parsed: URL
    try {
        parsed = new URL(input, baseUrl)
    } catch {
        return null
    }

    const pathname = parsed.pathname.replace(/\/+$/, '') || '/'
    const inviteToken = getInviteToken(parsed.searchParams)
    const sharedResourceId =
        parsed.searchParams.get('sharedResourceId')?.trim() || undefined

    const viewId = getRouteSplat(pathname, '/views')
    if (viewId) {
        return {
            kind: 'view',
            viewId: decodePathSplat(viewId),
            inviteToken,
        }
    }

    const readSplat = getRouteSplat(pathname, '/read')
    if (readSplat) {
        const decoded = decodePathSplat(readSplat)
        const mode = normalizeSharedLinkUrlMode(
            parsed.searchParams.get('mode'),
            'notes',
        )

        const externalUrl = getExternalUrlFromRouteSplat({
            parsed,
            pathname,
            prefix: '/read',
        })
        if (externalUrl) {
            return {
                kind: 'externalUrl',
                // The bookmarklet embeds the complete page URL in the path.
                // Keep its query and fragment separate from Memex's own routing parameters.
                url:
                    parsed.searchParams.get('source') === 'bookmarklet'
                        ? decoded
                        : removeExternalUrlSearchAndHash(externalUrl),
                mode,
                inviteToken,
            }
        }

        return {
            kind: 'content',
            contentId: decoded,
            mode,
            inviteToken,
            sharedResourceId,
        }
    }

    const askSplat = getRouteSplat(pathname, '/ask')
    if (askSplat) {
        const decoded = decodePathSplat(askSplat)
        const externalUrl = getExternalUrlFromRouteSplat({
            parsed,
            pathname,
            prefix: '/ask',
        })
        if (externalUrl) {
            return {
                kind: 'externalUrl',
                url: externalUrl,
                mode: 'ask',
                inviteToken,
            }
        }

        return {
            kind: 'thread',
            threadContentEntityId: decoded,
            inviteToken,
        }
    }

    for (const [prefix, mode] of [
        ['/summarize', 'summary'],
        ['/transcribe', 'transcribe'],
    ] as const) {
        const splat = getRouteSplat(pathname, prefix)
        if (!splat) {
            continue
        }

        const externalUrl = getExternalUrlFromRouteSplat({
            parsed,
            pathname,
            prefix,
        })
        if (!externalUrl) {
            return null
        }

        return {
            kind: 'externalUrl',
            url: externalUrl,
            mode,
            inviteToken,
        }
    }

    if (pathname === '/search') {
        return {
            kind: 'search',
            inviteToken,
        }
    }

    const rootExternalUrl = getRootExternalUrl({ parsed, pathname })
    if (rootExternalUrl) {
        return {
            kind: 'externalUrl',
            url: rootExternalUrl,
            mode: 'notes',
            inviteToken,
        }
    }

    return null
}

export function buildSharedViewPath(params: {
    viewId: string
    inviteToken?: string
}): string {
    return `/views/${encodeURIComponent(params.viewId)}${buildQuery({
        inviteToken: params.inviteToken,
    })}`
}

export function buildSharedReadPath(params: {
    contentId: string
    mode?: SharedLinkUrlMode
    inviteToken?: string
    sharedResourceId?: string
}): string {
    return `/read/${encodeURIComponent(params.contentId)}${buildQuery({
        inviteToken: params.inviteToken,
        sharedResourceId: params.sharedResourceId,
        mode: params.mode,
    })}`
}

export function buildSharedAskPath(
    params: {
        threadContentEntityId?: string
        inviteToken?: string
    } = {},
): string {
    const path = params.threadContentEntityId
        ? `/ask/${encodeURIComponent(params.threadContentEntityId)}`
        : '/ask'
    return `${path}${buildQuery({ inviteToken: params.inviteToken })}`
}

export function buildSharedSearchPath(params: { inviteToken?: string } = {}) {
    return `/search${buildQuery({ inviteToken: params.inviteToken })}`
}

export function buildSharedExternalUrlPath(params: {
    url: string
    mode: SharedLinkUrlMode
    inviteToken?: string
}): string {
    const encodedUrl = encodeURIComponent(params.url)
    const prefix =
        params.mode === 'ask'
            ? '/ask'
            : params.mode === 'summary'
              ? '/summarize'
              : params.mode === 'transcribe'
                ? '/transcribe'
                : '/read'

    return `${prefix}/${encodedUrl}${buildQuery({
        inviteToken: params.inviteToken,
        mode: prefix === '/read' ? params.mode : undefined,
    })}`
}
