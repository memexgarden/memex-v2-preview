import { resolveMemexApiUrl } from '@app/common/features/self-hosting/endpoints'

export const XLINK_NAMESPACE = 'http://www.w3.org/1999/xlink'

export function buildProxyFrameUrl(
    sourceUrl: string,
    frameId: string,
    publicOrigin: string,
): string {
    const frameUrl = new URL(resolveMemexApiUrl(publicOrigin, 'proxy'))
    frameUrl.searchParams.set('url', sourceUrl)
    frameUrl.searchParams.set('tool', 'highlight-animator')
    frameUrl.searchParams.set('frameId', frameId)
    if (typeof window !== 'undefined') {
        frameUrl.searchParams.set('parentOrigin', window.location.origin)
    }
    return frameUrl.toString()
}

export function buildProxyHtmlFetchUrl(
    sourceUrl: string,
    frameId: string,
): string {
    const origin =
        typeof window !== 'undefined'
            ? window.location.origin
            : 'https://memex.garden'
    const proxyHtmlUrl = new URL('/tools/highlight-animator/proxy-html', origin)
    proxyHtmlUrl.searchParams.set('url', sourceUrl)
    proxyHtmlUrl.searchParams.set('frameId', frameId)
    return proxyHtmlUrl.toString()
}

export function buildProxyResourceFetchUrl(resourceUrl: string): string {
    if (import.meta.env.MODE !== 'development') {
        return resourceUrl
    }
    const origin =
        typeof window !== 'undefined'
            ? window.location.origin
            : 'https://memex.garden'
    const absoluteResourceUrl = new URL(resourceUrl, origin)
    if (
        absoluteResourceUrl.origin === origin &&
        absoluteResourceUrl.pathname ===
            '/tools/highlight-animator/proxy-resource'
    ) {
        return absoluteResourceUrl.toString()
    }
    const proxyResourceUrl = new URL(
        '/tools/highlight-animator/proxy-resource',
        origin,
    )
    proxyResourceUrl.searchParams.set('url', absoluteResourceUrl.toString())
    return proxyResourceUrl.toString()
}

function localizeFrameResourceUrl(
    value: string | null,
    baseUrl: string,
): string | null {
    const resourceUrl = resolveExportResourceUrl(value, baseUrl)
    return resourceUrl ? buildProxyResourceFetchUrl(resourceUrl) : null
}

function localizeFrameSrcSet(
    value: string | null,
    baseUrl: string,
): string | null {
    if (!value?.trim()) {
        return null
    }
    const candidates = value
        .split(',')
        .map((candidate) => {
            const parts = candidate.trim().split(/\s+/)
            const url = parts.shift()
            const localizedUrl = localizeFrameResourceUrl(url ?? null, baseUrl)
            return localizedUrl ? [localizedUrl, ...parts].join(' ') : null
        })
        .filter((candidate): candidate is string => candidate != null)
    return candidates.length > 0 ? candidates.join(', ') : null
}

function localizeFrameCssResourceUrls(
    cssText: string,
    baseUrl: string,
): string {
    let output = cssText.replace(
        /@import\s+(?:url\(\s*)?(?:"([^"]+)"|'([^']+)'|([^'");\s]+))(?:\s*\))?([^;]*);/gi,
        (match, doubleQuotedUrl, singleQuotedUrl, bareUrl, trailing) => {
            const localizedUrl = localizeFrameResourceUrl(
                doubleQuotedUrl ?? singleQuotedUrl ?? bareUrl ?? null,
                baseUrl,
            )
            return localizedUrl
                ? `@import url("${localizedUrl}")${trailing ?? ''};`
                : match
        },
    )
    output = output.replace(
        /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)]*?))\s*\)/gi,
        (match, doubleQuotedUrl, singleQuotedUrl, bareUrl) => {
            const rawUrl = doubleQuotedUrl ?? singleQuotedUrl ?? bareUrl ?? null
            const localizedUrl = localizeFrameResourceUrl(rawUrl, baseUrl)
            return localizedUrl ? `url("${localizedUrl}")` : match
        },
    )
    return output
}

function localizeFrameDocumentResources(html: string, baseUrl: string): string {
    if (typeof DOMParser === 'undefined') {
        return html
    }
    const document = new DOMParser().parseFromString(html, 'text/html')
    const localizeAttribute = (node: Element, attribute: string) => {
        const localizedUrl = localizeFrameResourceUrl(
            node.getAttribute(attribute),
            baseUrl,
        )
        if (localizedUrl) {
            node.setAttribute(attribute, localizedUrl)
        }
    }
    document
        .querySelectorAll(
            'img[src], source[src], script[src], iframe[src], audio[src], video[src], track[src], embed[src], input[type="image"][src]',
        )
        .forEach((node) => localizeAttribute(node, 'src'))
    document
        .querySelectorAll('link[href], image[href], use[href]')
        .forEach((node) => localizeAttribute(node, 'href'))
    document.querySelectorAll('image, use').forEach((node) => {
        const localizedUrl = localizeFrameResourceUrl(
            node.getAttributeNS(XLINK_NAMESPACE, 'href'),
            baseUrl,
        )
        if (localizedUrl) {
            node.setAttributeNS(XLINK_NAMESPACE, 'xlink:href', localizedUrl)
        }
    })
    document.querySelectorAll('object[data]').forEach((node) => {
        localizeAttribute(node, 'data')
    })
    document.querySelectorAll('video[poster]').forEach((node) => {
        localizeAttribute(node, 'poster')
    })
    document.querySelectorAll('[srcset]').forEach((node) => {
        const localizedSrcSet = localizeFrameSrcSet(
            node.getAttribute('srcset'),
            baseUrl,
        )
        if (localizedSrcSet) {
            node.setAttribute('srcset', localizedSrcSet)
        }
    })
    document.querySelectorAll('[style]').forEach((node) => {
        const style = node.getAttribute('style')
        if (style?.includes('url(')) {
            node.setAttribute(
                'style',
                localizeFrameCssResourceUrls(style, baseUrl),
            )
        }
    })
    document.querySelectorAll('style').forEach((node) => {
        node.textContent = localizeFrameCssResourceUrls(
            node.textContent ?? '',
            baseUrl,
        )
    })
    return document.documentElement.outerHTML
}

export function buildFrameSrcDoc(html: string, proxyFrameUrl: string): string {
    const localizedHtml = localizeFrameDocumentResources(html, proxyFrameUrl)
    const baseUrl =
        typeof window !== 'undefined'
            ? `${window.location.origin}/`
            : 'https://memex.garden/'
    const baseTag = `<base href="${baseUrl.replace(/"/g, '&quot;')}">`
    if (/<head[\s>]/i.test(localizedHtml)) {
        return localizedHtml.replace(/<head([^>]*)>/i, `<head$1>${baseTag}`)
    }
    return `<!doctype html><html><head>${baseTag}</head><body>${localizedHtml}</body></html>`
}

export function resolveExportResourceUrl(
    value: string | null,
    baseUrl: string,
): string | null {
    const trimmedValue = value
        ?.trim()
        .replace(/^[\\/]*["']+/, '')
        .replace(/[\\/]*["']+$/, '')
    if (
        !trimmedValue ||
        trimmedValue.startsWith('#') ||
        /^data:/i.test(trimmedValue) ||
        /^blob:/i.test(trimmedValue) ||
        /^javascript:/i.test(trimmedValue) ||
        /^mailto:/i.test(trimmedValue)
    ) {
        return null
    }
    try {
        return new URL(trimmedValue, baseUrl).toString()
    } catch {
        return null
    }
}
