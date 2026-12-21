import {
    createContext,
    useContext,
    useEffect,
    type FC,
    type ReactNode,
} from 'react'
import { WEBSITE_TWITTER_SITE } from '../../../site-config'

type StructuredDataValue = Record<string, unknown>

export interface SEOMetaProps {
    title?: string
    description?: string
    canonicalUrl?: string
    ogTitle?: string
    ogDescription?: string
    ogImage?: string
    ogImageAlt?: string
    ogImageWidth?: number
    ogImageHeight?: number
    ogImageType?: string
    ogType?: string
    ogUrl?: string
    twitterCard?: 'summary' | 'summary_large_image'
    twitterTitle?: string
    twitterDescription?: string
    twitterImage?: string
    twitterImageAlt?: string
    twitterUrl?: string
    twitterSite?: string
    robots?: string
    structuredData?: StructuredDataValue | StructuredDataValue[]
    url?: string
    author?: string
    publishedDate?: string
    modifiedDate?: string
}

export interface ResolvedSEOMeta {
    title?: string
    description?: string
    canonicalUrl?: string
    ogTitle?: string
    ogDescription?: string
    ogImage?: string
    ogImageAlt?: string
    ogImageWidth?: number
    ogImageHeight?: number
    ogImageType?: string
    ogType?: string
    ogUrl?: string
    twitterCard?: 'summary' | 'summary_large_image'
    twitterTitle?: string
    twitterDescription?: string
    twitterImage?: string
    twitterImageAlt?: string
    twitterUrl?: string
    twitterSite?: string
    robots?: string
    author?: string
    publishedDate?: string
    modifiedDate?: string
    structuredData: StructuredDataValue[]
}

const SEOContext = createContext<((meta: ResolvedSEOMeta) => void) | null>(null)

const escapeHtml = (value: string) =>
    value
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;')

const toStructuredDataArray = (
    structuredData?: StructuredDataValue | StructuredDataValue[],
) =>
    structuredData
        ? Array.isArray(structuredData)
            ? structuredData
            : [structuredData]
        : []

export const resolveSEOMeta = (
    props: SEOMetaProps,
    defaultCanonicalUrl?: string,
): ResolvedSEOMeta => {
    const canonicalUrl = props.canonicalUrl || props.url || defaultCanonicalUrl
    const ogTitle = props.ogTitle || props.title
    const ogDescription = props.ogDescription || props.description
    const ogUrl = props.ogUrl || canonicalUrl
    const twitterTitle = props.twitterTitle || props.title
    const twitterDescription = props.twitterDescription || props.description
    const twitterImage = props.twitterImage || props.ogImage
    const twitterImageAlt = props.twitterImageAlt || props.ogImageAlt
    const twitterUrl = props.twitterUrl || canonicalUrl
    const publishedDate = props.publishedDate

    return {
        title: props.title,
        description: props.description,
        canonicalUrl,
        ogTitle,
        ogDescription,
        ogImage: props.ogImage,
        ogImageAlt: props.ogImageAlt,
        ogImageWidth: props.ogImageWidth,
        ogImageHeight: props.ogImageHeight,
        ogImageType: props.ogImageType,
        ogType: props.ogType ?? 'website',
        ogUrl,
        twitterCard: props.twitterCard ?? 'summary_large_image',
        twitterTitle,
        twitterDescription,
        twitterImage,
        twitterImageAlt,
        twitterUrl,
        twitterSite: props.twitterSite ?? WEBSITE_TWITTER_SITE,
        robots: props.robots,
        author: props.author,
        publishedDate,
        modifiedDate: props.modifiedDate,
        structuredData: toStructuredDataArray(props.structuredData),
    }
}

const updateMetaTag = (
    name: string,
    content: string | number | undefined,
    attr: 'name' | 'property' = 'name',
) => {
    const selector = `meta[${attr}="${name}"]`
    const existingElement = document.querySelector(selector)

    if (!content) {
        if (
            existingElement &&
            existingElement.getAttribute('data-memex-seo') === 'true'
        ) {
            existingElement.remove()
        }
        return
    }

    let element = existingElement
    if (!element) {
        element = document.createElement('meta')
        element.setAttribute(attr, name)
        element.setAttribute('data-memex-seo', 'true')
        document.head.appendChild(element)
    }
    element.setAttribute('content', String(content))
}

export const syncDocumentSEO = (meta: ResolvedSEOMeta) => {
    if (meta.title) {
        document.title = meta.title
    }

    let canonical = document.querySelector('link[rel="canonical"]')
    if (!canonical && meta.canonicalUrl) {
        canonical = document.createElement('link')
        canonical.setAttribute('rel', 'canonical')
        canonical.setAttribute('data-memex-seo', 'true')
        document.head.appendChild(canonical)
    }
    if (canonical && meta.canonicalUrl) {
        canonical.setAttribute('href', meta.canonicalUrl)
    }

    updateMetaTag('description', meta.description)
    updateMetaTag('robots', meta.robots)
    updateMetaTag('og:type', meta.ogType, 'property')
    updateMetaTag('og:url', meta.ogUrl, 'property')
    updateMetaTag('og:title', meta.ogTitle, 'property')
    updateMetaTag('og:description', meta.ogDescription, 'property')
    updateMetaTag('og:image', meta.ogImage, 'property')
    updateMetaTag('og:image:alt', meta.ogImageAlt, 'property')
    updateMetaTag('og:image:width', meta.ogImageWidth, 'property')
    updateMetaTag('og:image:height', meta.ogImageHeight, 'property')
    updateMetaTag('og:image:type', meta.ogImageType, 'property')
    updateMetaTag('twitter:card', meta.twitterCard)
    updateMetaTag('twitter:site', meta.twitterSite)
    updateMetaTag('twitter:url', meta.twitterUrl)
    updateMetaTag('twitter:title', meta.twitterTitle)
    updateMetaTag('twitter:description', meta.twitterDescription)
    updateMetaTag('twitter:image', meta.twitterImage)
    updateMetaTag('twitter:image:alt', meta.twitterImageAlt)
    updateMetaTag('author', meta.author)
    updateMetaTag('article:published_time', meta.publishedDate, 'property')
    updateMetaTag('article:modified_time', meta.modifiedDate, 'property')

    document
        .querySelectorAll('script[data-memex-seo-structured-data="true"]')
        .forEach((scriptNode) => scriptNode.remove())

    for (const item of meta.structuredData) {
        const script = document.createElement('script')
        script.type = 'application/ld+json'
        script.setAttribute('data-memex-seo-structured-data', 'true')
        script.text = JSON.stringify(item)
        document.head.appendChild(script)
    }
}

export const renderSEOHeadHtml = (meta: ResolvedSEOMeta | null): string => {
    if (!meta) {
        return ''
    }

    const tags = [
        meta.title ? `<title>${escapeHtml(meta.title)}</title>` : '',
        meta.description
            ? `<meta name="description" content="${escapeHtml(meta.description)}" />`
            : '',
        meta.canonicalUrl
            ? `<link rel="canonical" href="${escapeHtml(meta.canonicalUrl)}" />`
            : '',
        meta.ogType
            ? `<meta property="og:type" content="${escapeHtml(meta.ogType)}" />`
            : '',
        meta.ogUrl
            ? `<meta property="og:url" content="${escapeHtml(meta.ogUrl)}" />`
            : '',
        meta.ogTitle
            ? `<meta property="og:title" content="${escapeHtml(meta.ogTitle)}" />`
            : '',
        meta.ogDescription
            ? `<meta property="og:description" content="${escapeHtml(meta.ogDescription)}" />`
            : '',
        meta.ogImage
            ? `<meta property="og:image" content="${escapeHtml(meta.ogImage)}" />`
            : '',
        meta.ogImageAlt
            ? `<meta property="og:image:alt" content="${escapeHtml(meta.ogImageAlt)}" />`
            : '',
        meta.ogImageWidth
            ? `<meta property="og:image:width" content="${meta.ogImageWidth}" />`
            : '',
        meta.ogImageHeight
            ? `<meta property="og:image:height" content="${meta.ogImageHeight}" />`
            : '',
        meta.ogImageType
            ? `<meta property="og:image:type" content="${escapeHtml(meta.ogImageType)}" />`
            : '',
        meta.twitterCard
            ? `<meta name="twitter:card" content="${escapeHtml(meta.twitterCard)}" />`
            : '',
        meta.twitterSite
            ? `<meta name="twitter:site" content="${escapeHtml(meta.twitterSite)}" />`
            : '',
        meta.twitterUrl
            ? `<meta name="twitter:url" content="${escapeHtml(meta.twitterUrl)}" />`
            : '',
        meta.twitterTitle
            ? `<meta name="twitter:title" content="${escapeHtml(meta.twitterTitle)}" />`
            : '',
        meta.twitterDescription
            ? `<meta name="twitter:description" content="${escapeHtml(meta.twitterDescription)}" />`
            : '',
        meta.twitterImage
            ? `<meta name="twitter:image" content="${escapeHtml(meta.twitterImage)}" />`
            : '',
        meta.twitterImageAlt
            ? `<meta name="twitter:image:alt" content="${escapeHtml(meta.twitterImageAlt)}" />`
            : '',
        meta.robots
            ? `<meta name="robots" content="${escapeHtml(meta.robots)}" />`
            : '',
        meta.author
            ? `<meta name="author" content="${escapeHtml(meta.author)}" />`
            : '',
        meta.publishedDate
            ? `<meta property="article:published_time" content="${escapeHtml(
                  meta.publishedDate,
              )}" />`
            : '',
        meta.modifiedDate
            ? `<meta property="article:modified_time" content="${escapeHtml(
                  meta.modifiedDate,
              )}" />`
            : '',
        ...meta.structuredData.map(
            (item) =>
                `<script type="application/ld+json" data-memex-seo-structured-data="true">${JSON.stringify(item)}</script>`,
        ),
    ]

    return tags
        .filter(Boolean)
        .map((tag) => tag.replace(/^<meta /, '<meta data-memex-seo="true" '))
        .join('\n')
}

export const SEOProvider: FC<{
    children: ReactNode
    onCollect?: ((meta: ResolvedSEOMeta) => void) | null
}> = ({ children, onCollect = null }) => (
    <SEOContext.Provider value={onCollect}>{children}</SEOContext.Provider>
)

export const SEOMeta: FC<SEOMetaProps> = (props) => {
    const registerSEO = useContext(SEOContext)
    const defaultCanonicalUrl =
        typeof window !== 'undefined'
            ? `${window.location.origin}${window.location.pathname}`
            : undefined
    const resolvedMeta = resolveSEOMeta(props, defaultCanonicalUrl)

    if (registerSEO) {
        registerSEO(resolvedMeta)
    }

    // Effect: writes the resolved SEO title and meta tags into the document
    // head.
    useEffect(() => {
        syncDocumentSEO(resolvedMeta)
    }, [resolvedMeta])

    return null
}
