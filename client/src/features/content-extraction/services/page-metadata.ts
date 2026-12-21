import type { PageEntity } from '@app/common/features/page-interactions/types'
import { detectContentType } from '@/utils/page-interactions'
import {
    extractPublishDateFromDocument,
    isWikipediaArticleUrl,
} from '@app/common/features/page-interactions/utils/extract-publish-date-from-document'
import { normalizePublishedAt } from '@app/common/features/page-interactions/utils/normalize-published-at'
import { classifyPublicWebContent } from '@app/common/features/page-interactions/public-web-detection'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import { isUrlYTVideo } from '@app/common/utils/url-utils/youtube-url'
import { getPageSourceUrlOverride } from '@/utils/memex-url-utils'

export function getPageMetadata(
    document: Document,
): Omit<
    PageEntity,
    'id' | 'type' | 'user_id' | 'tag_ids' | 'html' | 'full_text'
> {
    const ytDescription = isUrlYTVideo(document.URL)
        ? document
              .querySelector('#attributed-snippet-text')
              ?.textContent?.trim()
        : undefined

    const canonicalUrl =
        document.querySelector<HTMLLinkElement>('link[rel="canonical"]')
            ?.href || undefined

    const description =
        ytDescription ||
        (
            document.querySelector('meta[name="description"]') ||
            document.querySelector('meta[property="og:description"]') ||
            document.querySelector('meta[name="twitter:description"]')
        )?.getAttribute('content') ||
        undefined
    const imageUrl = getSocialPreviewImageUrl(document)

    const url = getPageSourceUrlOverride(document) ?? document.URL
    const now = Date.now()
    const isWikipediaArticle = isWikipediaArticleUrl(url)
    const extractedPublishedAt = normalizePublishedAt(
        extractPublishDateFromDocument(document, { url }),
    )

    const publicWebDetection =
        detectContentType(url) === 'web'
            ? classifyPublicWebContent({
                  pageUrl: url,
                  html: Array.from(
                      document.querySelectorAll(
                          'meta[name="robots" i], meta[property], link[rel~="canonical" i]',
                      ),
                      (element) => element.outerHTML,
                  ).join('\n'),
              })
            : null

    return {
        url,
        normalized_url: normalizeUrl(url),
        title: document.title || '',
        favicon_url:
            document.querySelector<HTMLLinkElement>('link[rel="icon"]')?.href ||
            undefined,
        description,
        keywords:
            document.querySelector<HTMLMetaElement>('meta[name="keywords"]')
                ?.content || undefined,
        author:
            document.querySelector<HTMLMetaElement>('meta[name="author"]')
                ?.content || undefined,
        published_at:
            extractedPublishedAt ?? (isWikipediaArticle ? now : undefined),
        canonical_url: canonicalUrl,
        image_url: imageUrl,
        ...(publicWebDetection
            ? {
                  public_web_scope: publicWebDetection.scope,
                  public_web_detection_evidence: publicWebDetection.evidence,
              }
            : {}),
        created_at: now,
        updated_at: now,
    }
}

function getSocialPreviewImageUrl(document: Document): string | undefined {
    const imageMeta =
        document.querySelector<HTMLMetaElement>(
            'meta[property="og:image"], meta[property="og:image:url"], meta[property="og:image:secure_url"], meta[name="twitter:image"], meta[name="twitter:image:src"]',
        )?.content || undefined
    if (!imageMeta?.trim()) {
        return undefined
    }

    try {
        const imageUrl = new URL(imageMeta.trim(), document.baseURI)
        if (imageUrl.protocol !== 'http:' && imageUrl.protocol !== 'https:') {
            return undefined
        }

        return imageUrl.toString()
    } catch {
        return undefined
    }
}
