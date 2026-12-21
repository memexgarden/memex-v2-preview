export const WEBSITE_NAME = 'Memex'
export const WEBSITE_ORIGIN = 'https://memex.garden'
export const WEBSITE_TWITTER_SITE = '@memex_garden'

export const SHARED_OG_IMAGE_URLS = {
    home: `${WEBSITE_ORIGIN}/files/seo/og-home.webp`,
    comparison: `${WEBSITE_ORIGIN}/files/seo/og-comparison.webp`,
    tools: `${WEBSITE_ORIGIN}/files/seo/og-tools.webp`,
    content: `${WEBSITE_ORIGIN}/files/seo/og-content.webp`,
} as const

export function getWebsiteUrl(pathname = '/') {
    const normalizedPath =
        pathname === '/'
            ? '/'
            : pathname.startsWith('/')
              ? pathname
              : `/${pathname}`

    return `${WEBSITE_ORIGIN}${normalizedPath}`
}

export function getCanonicalWebsiteUrl(pathname = '/') {
    const normalizedPath =
        pathname === '/'
            ? '/'
            : pathname.startsWith('/')
              ? pathname
              : `/${pathname}`

    if (normalizedPath === '/') {
        return `${WEBSITE_ORIGIN}/`
    }

    return `${WEBSITE_ORIGIN}${normalizedPath.replace(/\/+$/, '')}/`
}
