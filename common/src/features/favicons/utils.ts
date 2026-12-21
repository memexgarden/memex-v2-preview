import { FaviconDiscoveryService, type FaviconFetch } from './services'

export interface FaviconFetchResult {
    errorType: 'not-found' | 'cors-error' | null
    favicon_url: string | null
    faviconData: string | null
}

export interface FaviconStorageItem {
    domain: string
    blob: string | null
    mimeType: string | null
    fetchedAt: number
}

export interface FaviconFetchRequest {
    domain: string
}

let faviconDiscoveryService: FaviconDiscoveryService | null = null

/** Favicon URLs come from fetched pages, so the caller supplies a fetch that vets destinations. */
export function setFaviconFetch(fetchFn: FaviconFetch): void {
    faviconDiscoveryService = new FaviconDiscoveryService(fetchFn)
}

function getFaviconDiscoveryService(): FaviconDiscoveryService {
    if (!faviconDiscoveryService) {
        throw new Error('setFaviconFetch must run before fetching favicons')
    }
    return faviconDiscoveryService
}

export function faviconToDataUrl(item: FaviconStorageItem): string | undefined {
    if (item.blob) {
        const mimeType = item.mimeType ?? 'image/png'
        return `data:${mimeType};base64,${item.blob}`
    }
    return undefined
}

export function inferMimeTypeFromUrl(
    url: string | undefined,
): string | undefined {
    if (!url) {
        return undefined
    }
    const lower = url.split(/[?#]/, 1)[0].toLowerCase()
    if (lower.endsWith('.ico')) return 'image/x-icon'
    if (lower.endsWith('.svg')) return 'image/svg+xml'
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
    if (lower.endsWith('.gif')) return 'image/gif'
    if (lower.endsWith('.webp')) return 'image/webp'
    return 'image/png'
}

function hasKnownImageFileExtension(url: string): boolean {
    try {
        const pathname = new URL(url).pathname.toLowerCase()
        return /\.(ico|svg|png|jpe?g|gif|webp)$/.test(pathname)
    } catch {
        return /\.(ico|svg|png|jpe?g|gif|webp)(?:[?#]|$)/i.test(url)
    }
}

export function toTopLevelDomain(domain: string): string {
    const parts = domain.split('.').filter(Boolean)
    if (parts.length <= 2) return domain
    return parts.slice(-2).join('.')
}

export interface FaviconExhaustiveOptions {
    signal?: AbortSignal
}

export async function fetchFaviconExhaustive(
    domain: string,
    options?: FaviconExhaustiveOptions,
): Promise<FaviconFetchResult> {
    // Validate domain to prevent SSRF
    if (!validateDomain(domain)) {
        console.warn(`Rejected potentially unsafe domain: ${domain}`)
        return { errorType: 'not-found', favicon_url: null, faviconData: null }
    }

    const { signal } = options || {}

    const strategies = [
        () => extractFaviconFromHTML(domain, signal),
        () => extractFromManifest(domain, signal),
        () =>
            tryExpandedCommonLocations(domain, signal).then((url) =>
                url
                    ? fetchFaviconData(url, signal).then((data) => ({
                          errorType: null,
                          favicon_url: url,
                          faviconData: data,
                      }))
                    : null,
            ),
    ]

    const results = await Promise.allSettled(strategies.map((s) => s()))
    let bestResult: FaviconFetchResult | null = null

    // Prioritize HTML > Manifest > Paths
    for (const [i, result] of results.entries()) {
        if (
            result.status === 'fulfilled' &&
            result.value &&
            result.value.faviconData
        ) {
            if (i === 0) {
                bestResult = result.value
                break
            } else if (!bestResult) {
                bestResult = result.value
            }
        }
    }

    if (bestResult) {
        return bestResult
    }

    const fallback = await externalFallback(domain, signal)
    if (fallback?.faviconData) {
        return fallback
    }

    return { errorType: 'not-found', favicon_url: null, faviconData: null }
}

async function externalFallback(
    domain: string,
    signal?: AbortSignal,
): Promise<FaviconFetchResult | null> {
    if (signal?.aborted) return null
    try {
        const ddgoUrl = `https://duckduckgo.com/i.js?q=${encodeURIComponent(domain)}&o=json`
        const iconUrl =
            await getFaviconDiscoveryService().fetchDuckDuckGoIconUrl(
                ddgoUrl,
                signal,
            )
        if (iconUrl && validateUrl(iconUrl)) {
            const faviconData = await fetchFaviconData(iconUrl, signal)
            if (faviconData) {
                return {
                    errorType: null,
                    favicon_url: iconUrl,
                    faviconData,
                }
            }
        }
    } catch (error: unknown) {
        // Ignore
    }
    return null
}

/**
 * Updated extractFaviconFromHTML without CORS mode and with retry
 */
export async function extractFaviconFromHTML(
    domain: string,
    signal?: AbortSignal,
): Promise<FaviconFetchResult> {
    const html = await getFaviconDiscoveryService().fetchPageHtml(
        `https://${domain}`,
        signal,
    )
    if (!html) {
        return { errorType: 'not-found', favicon_url: null, faviconData: null }
    }

    let iconHref: string | undefined
    let touchIconHref: string | undefined
    for (const [, attributes] of html.matchAll(
        /<link\s+((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi,
    )) {
        let rel: string | undefined
        let href: string | undefined
        for (const [
            ,
            name,
            doubleQuoted,
            singleQuoted,
            unquoted,
        ] of attributes.matchAll(
            /(?:^|\s)([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+))/g,
        )) {
            const value = doubleQuoted ?? singleQuoted ?? unquoted
            if (name.toLowerCase() === 'rel') rel ??= value
            if (name.toLowerCase() === 'href') href ??= value
        }
        if (!href) continue
        switch (rel?.toLowerCase()) {
            case 'icon':
            case 'shortcut icon':
                iconHref ??= href
                break
            case 'apple-touch-icon':
                touchIconHref ??= href
                break
        }
    }

    for (const href of [iconHref, touchIconHref]) {
        if (!href) continue
        let url: string
        try {
            url = new URL(href, `https://${domain}`).href
        } catch {
            continue
        }
        if (!validateUrl(url)) continue
        const faviconData = await fetchFaviconData(url, signal)
        if (faviconData) {
            return { errorType: null, favicon_url: url, faviconData }
        }
    }

    return { errorType: 'not-found', favicon_url: null, faviconData: null }
}

async function extractFromManifest(
    domain: string,
    signal?: AbortSignal,
): Promise<FaviconFetchResult | null> {
    try {
        const manifest = await getFaviconDiscoveryService().fetchManifest(
            `https://${domain}/manifest.json`,
            signal,
        )
        const icons = manifest?.icons || []
        for (const icon of icons) {
            if (icon.src && typeof icon.src === 'string') {
                let iconUrl = icon.src.startsWith('http')
                    ? icon.src
                    : `https://${domain}${icon.src.startsWith('/') ? '' : '/'}${icon.src}`
                if (validateUrl(iconUrl)) {
                    const data = await fetchFaviconData(iconUrl, signal)
                    if (data) {
                        return {
                            errorType: null,
                            favicon_url: iconUrl,
                            faviconData: data,
                        }
                    }
                }
            }
        }
    } catch (error: unknown) {
        // Ignore manifest errors
    }
    return null
}

async function tryExpandedCommonLocations(
    domain: string,
    signal?: AbortSignal,
): Promise<string | null> {
    const variants = [domain, `www.${domain}`]
    const paths = [
        '/favicon.ico',
        '/favicon.png',
        '/favicon.svg',
        '/apple-touch-icon.png',
        '/apple-touch-icon.svg',
        '/icon.png',
        '/icon.svg',
        '/images/favicon.ico',
        '/static/favicon.ico',
        '/assets/icon.png',
    ]

    const allUrls = variants.flatMap((v) =>
        paths.map((p) => `https://${v}${p}`),
    )

    for (const url of allUrls) {
        if (await verifyFaviconUrl(url, signal)) {
            return url
        }
    }
    return null
}

export async function fetchFaviconData(
    url: string,
    signal?: AbortSignal,
    options?: { logFailures?: boolean },
): Promise<string | null> {
    // Validate URL to prevent SSRF
    if (!validateUrl(url)) {
        console.warn(`Rejected potentially unsafe URL: ${url}`)
        return null
    }

    const data = await getFaviconDiscoveryService().fetchFaviconData(url, {
        signal,
        acceptKnownImageExtension: hasKnownImageFileExtension(url),
        logFailures: options?.logFailures,
    })

    return data ? validateImageData(data) : null
}

/**
 * Validates a domain string to prevent SSRF attacks
 */
export function validateDomain(domain: string): boolean {
    if (!domain || typeof domain !== 'string') {
        return false
    }

    const trimmed = domain.trim().toLowerCase()

    if (trimmed.length === 0) {
        return false
    }

    if (isLocalhost(trimmed)) {
        return false
    }

    if (isInternalService(trimmed)) {
        return false
    }

    const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/
    if (ipv4Regex.test(trimmed)) {
        // Reject all IP addresses (even public ones) to force domain resolution
        // This prevents SSRF via IP addresses
        return false
    }

    // Check for IPv6 (simplified check)
    if (trimmed.includes(':') || trimmed.startsWith('[')) {
        return false
    }

    // Basic domain format validation
    // Must contain at least one dot (for TLD)
    if (!trimmed.includes('.')) {
        return false
    }

    // Reject domains that look like IP addresses with port
    if (trimmed.includes(':') && /^\d/.test(trimmed)) {
        return false
    }

    const validDomainRegex =
        /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$/i
    if (!validDomainRegex.test(trimmed)) {
        return false
    }

    return true
}

/**
 * Validates a URL to prevent SSRF attacks
 */
export function validateUrl(url: string): boolean {
    if (!url || typeof url !== 'string') {
        return false
    }

    let parsedUrl: URL
    try {
        parsedUrl = new URL(url)
    } catch {
        return false
    }

    if (parsedUrl.protocol !== 'https:') {
        return false
    }

    const hostname = parsedUrl.hostname

    if (isLocalhost(hostname)) {
        return false
    }

    if (isInternalService(hostname)) {
        return false
    }

    const ipv4Regex = /^(\d{1,3}\.){3}\d{1,3}$/
    if (ipv4Regex.test(hostname)) {
        if (isPrivateIP(hostname)) {
            return false
        }
        // Reject all IP addresses to force domain resolution
        return false
    }

    // Check for IPv6
    if (hostname.includes(':') || hostname.startsWith('[')) {
        return false
    }

    if (!validateDomain(hostname)) {
        return false
    }

    if (parsedUrl.port && parsedUrl.port !== '443') {
        return false
    }

    return true
}

/**
 * Updated verifyFaviconUrl with retry and no CORS
 */
export async function verifyFaviconUrl(
    url: string,
    signal?: AbortSignal,
): Promise<boolean> {
    // Validate URL to prevent SSRF
    if (!validateUrl(url)) {
        console.warn(`Rejected potentially unsafe URL: ${url}`)
        return false
    }

    return getFaviconDiscoveryService().verifyFaviconUrl(url, signal)
}

function validateImageData(base64: string): string | null {
    try {
        const bytes = base64ToBytes(base64)
        if (bytes.length < 4) return null

        const signature = bytes.slice(0, 12) // Check first 12 bytes for common formats

        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (
            signature[0] === 0x89 &&
            signature[1] === 0x50 &&
            signature[2] === 0x4e &&
            signature[3] === 0x47
        ) {
            return base64
        }
        // ICO: 00 00 01 00
        if (
            signature[0] === 0x00 &&
            signature[1] === 0x00 &&
            signature[2] === 0x01 &&
            signature[3] === 0x00
        ) {
            return base64
        }
        // JPEG: FF D8 FF
        if (
            signature[0] === 0xff &&
            signature[1] === 0xd8 &&
            signature[2] === 0xff
        ) {
            return base64
        }
        // GIF: 47 49 46 38 (GIF8)
        if (
            signature[0] === 0x47 &&
            signature[1] === 0x49 &&
            signature[2] === 0x46 &&
            signature[3] === 0x38
        ) {
            return base64
        }
        // WebP: 52 49 46 46 ?? ?? ?? ?? 57 45 42 50 (RIFF ... WEBP)
        if (
            signature[0] === 0x52 &&
            signature[1] === 0x49 &&
            signature[2] === 0x46 &&
            signature[3] === 0x46 &&
            signature[8] === 0x57 &&
            signature[9] === 0x45 &&
            signature[10] === 0x42 &&
            signature[11] === 0x50
        ) {
            return base64
        }
        // TextDecoder strips a UTF-8 byte order mark.
        const svg = new TextDecoder().decode(bytes)
        if (/^\s*(?:<\?xml\s+[^]*?\?>\s*)?<svg(?=[\s/>])/i.test(svg)) {
            return base64
        }

        return null
    } catch {
        return null
    }
}

function base64ToBytes(base64: string): Uint8Array {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i)
    }
    return bytes
}

function isLocalhost(domain: string): boolean {
    const lower = domain.toLowerCase().trim()
    return (
        lower === 'localhost' ||
        lower === 'local' ||
        lower.startsWith('localhost.') ||
        lower.endsWith('.localhost') ||
        lower === '127.0.0.1' ||
        lower === '::1' ||
        lower === '[::1]'
    )
}

function isInternalService(domain: string): boolean {
    const lower = domain.toLowerCase().trim()

    // Cloud metadata endpoints
    if (
        lower === 'metadata.google.internal' ||
        lower === 'metadata' ||
        lower.startsWith('metadata.') ||
        lower.includes('metadata.google')
    ) {
        return true
    }

    // AWS metadata endpoints
    if (lower === '169.254.169.254' || lower.includes('amazonaws')) {
        return true
    }

    // Azure metadata endpoints
    if (lower.includes('azure') && lower.includes('metadata')) {
        return true
    }

    // GCP metadata endpoints
    if (lower.includes('gcp') && lower.includes('metadata')) {
        return true
    }

    return false
}

function isPrivateIP(ip: string): boolean {
    const parts = ip.split('.').map(Number)

    if (parts.length !== 4) {
        return false
    }

    // Check for invalid parts
    if (parts.some((part) => isNaN(part) || part < 0 || part > 255)) {
        return false
    }

    // 127.0.0.0/8 - Loopback
    if (parts[0] === 127) {
        return true
    }

    // 10.0.0.0/8 - Private network
    if (parts[0] === 10) {
        return true
    }

    // 172.16.0.0/12 - Private network
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) {
        return true
    }

    // 192.168.0.0/16 - Private network
    if (parts[0] === 192 && parts[1] === 168) {
        return true
    }

    // 169.254.0.0/16 - Link-local
    if (parts[0] === 169 && parts[1] === 254) {
        return true
    }

    // 0.0.0.0/8 - "This network"
    if (parts[0] === 0) {
        return true
    }

    return false
}

export const getDomainFromUrl = (url: string): string => {
    return new URL(url).hostname
}
