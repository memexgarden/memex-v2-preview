import {
    assertBuiltWebsiteExists,
    buildRobotsTxt,
    buildSitemapXml,
    startWebsiteStaticServer,
} from './website-seo-utils'

const extractTagContent = (html: string, regex: RegExp): string | undefined =>
    regex.exec(html)?.at(-1)?.trim()

const escapeForRegex = (value: string) =>
    value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const getMetaByName = (html: string, name: string) =>
    extractTagContent(
        html,
        new RegExp(
            `<meta[^>]+name=["']${escapeForRegex(name)}["'][^>]+content=(["'])([\\s\\S]*?)\\1`,
            'i',
        ),
    )

const getMetaByProperty = (html: string, property: string) =>
    extractTagContent(
        html,
        new RegExp(
            `<meta[^>]+property=["']${escapeForRegex(property)}["'][^>]+content=(["'])([\\s\\S]*?)\\1`,
            'i',
        ),
    )

const getCanonical = (html: string) =>
    extractTagContent(
        html,
        /<link[^>]+rel=["']canonical["'][^>]+href=(["'])([\s\S]*?)\1/i,
    )

const getTitle = (html: string) =>
    extractTagContent(html, /<title>([^<]+)<\/title>/i)

const getJsonLdBlocks = (html: string) =>
    Array.from(
        html.matchAll(
            /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
        ),
    ).map((match) => match[1])

const countMatches = (html: string, pattern: RegExp) =>
    Array.from(html.matchAll(pattern)).length

const getImageTagsMissingAlt = (html: string) =>
    Array.from(html.matchAll(/<img\b[^>]*>/gi))
        .map((match) => match[0])
        .filter((tag) => !/\salt\s*=\s*(['"])([\s\S]*?)\1/i.test(tag))

const getImageSrcs = (html: string) =>
    Array.from(html.matchAll(/<img\b[^>]*\ssrc=(["'])([\s\S]*?)\1/gi)).map(
        (match) => match[2].trim(),
    )

const getInternalLinkCount = (html: string, origin: string) =>
    Array.from(html.matchAll(/<a\b[^>]*href=(["'])([\s\S]*?)\1/gi)).filter(
        (match) => {
            const href = match[2].trim()
            return href.startsWith('/') || href.startsWith(`${origin}/`)
        },
    ).length

const assertCondition = (
    failures: string[],
    condition: unknown,
    message: string,
) => {
    if (!condition) {
        failures.push(message)
    }
}

type RouteManifestModule =
    typeof import('../../client/touchpoints/web/website/route-manifest.ts')
type RouteManifestInteropModule = RouteManifestModule & {
    default?: RouteManifestModule
}

const main = async () => {
    const routeManifestModule =
        (await import('../../client/touchpoints/web/website/route-manifest.ts')) as RouteManifestInteropModule
    const {
        ALL_WEBSITE_ROUTE_MANIFEST,
        INDEXABLE_WEBSITE_ROUTE_MANIFEST,
        NOINDEX_WEBSITE_ROUTE_MANIFEST,
        TOOL_ROUTE_MANIFEST,
    } = (routeManifestModule.default ??
        routeManifestModule) as RouteManifestModule
    await assertBuiltWebsiteExists()
    const expectedRobotsTxt = (await buildRobotsTxt()).trim()
    const expectedSitemapXml = (await buildSitemapXml()).trim()
    const failures: string[] = []

    const server = await startWebsiteStaticServer()
    try {
        for (const route of ALL_WEBSITE_ROUTE_MANIFEST) {
            const response = await fetch(`${server.origin}${route.path}`)
            const html = await response.text()
            const routePrefix = `${route.path}:`

            assertCondition(
                failures,
                response.ok,
                `${routePrefix} route did not return a successful response`,
            )

            if (route.indexable) {
                const title = getTitle(html)
                const description = getMetaByName(html, 'description')
                const canonical = getCanonical(html)
                const ogTitle = getMetaByProperty(html, 'og:title')
                const ogDescription = getMetaByProperty(html, 'og:description')
                const ogImage = getMetaByProperty(html, 'og:image')
                const ogUrl = getMetaByProperty(html, 'og:url')
                const twitterCard = getMetaByName(html, 'twitter:card')
                const twitterTitle = getMetaByName(html, 'twitter:title')
                const twitterDescription = getMetaByName(
                    html,
                    'twitter:description',
                )
                const twitterImage = getMetaByName(html, 'twitter:image')
                const twitterUrl = getMetaByName(html, 'twitter:url')

                assertCondition(
                    failures,
                    title && title.length <= 60,
                    `${routePrefix} missing title or title exceeds 60 characters`,
                )
                assertCondition(
                    failures,
                    description && description.length <= 155,
                    `${routePrefix} missing meta description or description exceeds 155 characters`,
                )
                assertCondition(
                    failures,
                    canonical === route.canonicalUrl,
                    `${routePrefix} canonical URL mismatch`,
                )
                assertCondition(
                    failures,
                    Boolean(ogTitle),
                    `${routePrefix} missing og:title`,
                )
                assertCondition(
                    failures,
                    Boolean(ogDescription),
                    `${routePrefix} missing og:description`,
                )
                assertCondition(
                    failures,
                    Boolean(ogImage),
                    `${routePrefix} missing og:image`,
                )
                assertCondition(
                    failures,
                    ogUrl === route.canonicalUrl,
                    `${routePrefix} missing or invalid og:url`,
                )
                assertCondition(
                    failures,
                    twitterCard === 'summary_large_image',
                    `${routePrefix} missing or invalid twitter:card`,
                )
                assertCondition(
                    failures,
                    Boolean(twitterTitle),
                    `${routePrefix} missing twitter:title`,
                )
                assertCondition(
                    failures,
                    Boolean(twitterDescription),
                    `${routePrefix} missing twitter:description`,
                )
                assertCondition(
                    failures,
                    Boolean(twitterImage),
                    `${routePrefix} missing twitter:image`,
                )
                assertCondition(
                    failures,
                    twitterUrl === route.canonicalUrl,
                    `${routePrefix} missing or invalid twitter:url`,
                )
                assertCondition(
                    failures,
                    getJsonLdBlocks(html).length > 0,
                    `${routePrefix} missing JSON-LD structured data`,
                )
                assertCondition(
                    failures,
                    !/[A-Z]/.test(route.path) && !/[?#]/.test(route.path),
                    `${routePrefix} route path is not URL-safe`,
                )
            }

            if (!route.indexable) {
                const robots = getMetaByName(html, 'robots')
                assertCondition(
                    failures,
                    robots?.includes('noindex') && robots?.includes('nofollow'),
                    `${routePrefix} missing noindex robots meta`,
                )
            }

            if (route.renderStrategy === 'prerender' && route.indexable) {
                const h1Count = countMatches(html, /<h1\b/gi)
                assertCondition(
                    failures,
                    h1Count === 1,
                    `${routePrefix} expected exactly one h1, found ${h1Count}`,
                )

                const imagesMissingAlt = getImageTagsMissingAlt(html)
                assertCondition(
                    failures,
                    imagesMissingAlt.length === 0,
                    `${routePrefix} images missing alt text: ${imagesMissingAlt.join(', ')}`,
                )

                const internalLinkCount = getInternalLinkCount(
                    html,
                    server.origin,
                )
                assertCondition(
                    failures,
                    internalLinkCount >= 2,
                    `${routePrefix} expected at least 2 internal links, found ${internalLinkCount}`,
                )

                const imageSrcs = getImageSrcs(html)
                for (const imageSrc of imageSrcs) {
                    if (
                        imageSrc.startsWith('data:') ||
                        imageSrc.startsWith('blob:')
                    ) {
                        continue
                    }

                    const imageUrl = imageSrc.startsWith('http')
                        ? imageSrc
                        : new URL(imageSrc, server.origin).toString()
                    const localImageUrl = imageUrl.replace(
                        'https://memex.garden',
                        server.origin,
                    )
                    const imageResponse = await fetch(localImageUrl)
                    assertCondition(
                        failures,
                        imageResponse.ok,
                        `${routePrefix} image did not resolve successfully: ${imageSrc}`,
                    )
                    assertCondition(
                        failures,
                        imageResponse.headers
                            .get('content-type')
                            ?.startsWith('image/'),
                        `${routePrefix} image does not return an image content type: ${imageSrc}`,
                    )
                }

                if (
                    TOOL_ROUTE_MANIFEST.some(
                        (toolRoute) => toolRoute.path === route.path,
                    )
                ) {
                    assertCondition(
                        failures,
                        !html.includes('Tool not found'),
                        `${routePrefix} tool page still renders "Tool not found"`,
                    )
                }
            }
        }

        const robotsResponse = await fetch(`${server.origin}/robots.txt`)
        const robotsText = (await robotsResponse.text()).trim()
        assertCondition(
            failures,
            robotsResponse.headers.get('content-type')?.includes('text/plain'),
            'robots.txt does not return a text/plain content type',
        )
        assertCondition(
            failures,
            robotsText === expectedRobotsTxt,
            'robots.txt content does not match the route manifest',
        )
        assertCondition(
            failures,
            !robotsText.includes('<html') && !robotsText.includes('<!doctype'),
            'robots.txt contains HTML markup',
        )

        const sitemapResponse = await fetch(`${server.origin}/sitemap.xml`)
        const sitemapText = (await sitemapResponse.text()).trim()
        const sitemapUrls = Array.from(
            sitemapText.matchAll(/<loc>([^<]+)<\/loc>/g),
        ).map((match) => match[1])
        assertCondition(
            failures,
            sitemapResponse.headers
                .get('content-type')
                ?.includes('application/xml'),
            'sitemap.xml does not return an XML content type',
        )
        assertCondition(
            failures,
            sitemapText === expectedSitemapXml,
            'sitemap.xml content does not match the route manifest',
        )
        assertCondition(
            failures,
            !sitemapText.includes('<html') &&
                !sitemapText.includes('<!doctype'),
            'sitemap.xml contains HTML markup',
        )

        for (const route of INDEXABLE_WEBSITE_ROUTE_MANIFEST) {
            assertCondition(
                failures,
                sitemapUrls.includes(route.canonicalUrl),
                `sitemap.xml is missing ${route.canonicalUrl}`,
            )
        }

        for (const route of NOINDEX_WEBSITE_ROUTE_MANIFEST) {
            assertCondition(
                failures,
                !sitemapUrls.includes(route.canonicalUrl),
                `sitemap.xml incorrectly includes noindex route ${route.canonicalUrl}`,
            )
        }

        const uniqueOgImages = new Set<string>()
        for (const route of INDEXABLE_WEBSITE_ROUTE_MANIFEST) {
            const html = await fetch(`${server.origin}${route.path}`).then(
                (response) => response.text(),
            )
            const ogImage = getMetaByProperty(html, 'og:image')
            if (ogImage) {
                uniqueOgImages.add(ogImage)
            }
        }

        for (const ogImageUrl of uniqueOgImages) {
            const localUrl = ogImageUrl.replace(
                'https://memex.garden',
                server.origin,
            )
            const response = await fetch(localUrl)
            assertCondition(
                failures,
                response.ok,
                `OG image did not resolve successfully: ${ogImageUrl}`,
            )
            assertCondition(
                failures,
                response.headers.get('content-type')?.startsWith('image/'),
                `OG image does not return an image content type: ${ogImageUrl}`,
            )
        }
    } finally {
        await server.close()
    }

    if (failures.length > 0) {
        for (const failure of failures) {
            console.error(`- ${failure}`)
        }
        process.exitCode = 1
        return
    }
}

main().catch((error) => {
    console.error(error)
    process.exitCode = 1
})
