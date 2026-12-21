import {
    classifyPublicWebContent,
    detectContentType,
    detectSubstackPost,
    generateUUID,
    getAbsoluteLinkedInPostUrlFromRelativeUrl,
    getContentIdForUrl,
    isSharedContentType,
    isUnsupportedFacebookStoryUrl,
    mapPublicWebContentIdDeterministic,
    mapSharedContentIdDeterministic,
    mapUserLibraryIdDeterministic,
    mapUserOwnedContentIdDeterministic,
    normalizeUrl,
    type ContentEntity,
    type FetchedPublicUrlContent,
    type PdfContentEntity,
    type PublicWebDetectionResult,
    type SaveContentInputInternal,
    type SaveContentUrlInput,
} from '../utils/save-content-entity-shared'

import { buildTypedSavePayloadFromUrlInput } from '../utils/build-typed-save-payload-from-url-input'
import { discoverPublicWebFeedUrl } from '../utils/discover-public-web-feed-url'
import { extractDescriptionFromHtml } from '../utils/extract-description-from-html'
import { extractPublishedAtFromHtml } from '../utils/extract-published-at-from-html'
import { extractSocialPreviewImageFromHtml } from '../utils/extract-social-preview-image-from-html'
import { extractTitleFromHtml } from '../utils/extract-title-from-html'
import { getRequestedSaveTagsPayload } from '../utils/get-requested-save-tags-payload'
import { inferPdfSourceFileName } from '../utils/infer-pdf-source-file-name'
import { isFetchedPdfContent } from '../utils/is-fetched-pdf-content'
import { isImageUrl } from '../utils/is-image-url'
import { getPreferredNumber } from '../utils/get-preferred-number'
import { getPreferredString } from '../utils/get-preferred-string'
import { resolveVerifiedPublicWebContent } from '../utils/resolve-verified-public-web-content'
import { selectPageLikeSaveHtml } from '../utils/select-page-like-save-html'
import { shouldProbePublicWebFeeds } from '../utils/should-probe-public-web-feeds'
import { stripUtmSourceQueryParamFromUrl } from '../utils/strip-utm-source-query-param-from-url'
import type { PageInteractionsServiceInterface } from '../services'
import type { PersonalCopyEvidence } from './page-content-retrieval-logic'

function isFetchedImageContent(
    fetchedContent: FetchedPublicUrlContent | undefined,
): boolean {
    return (
        fetchedContent?.contentType
            ?.split(';')[0]
            ?.trim()
            .toLowerCase()
            .startsWith('image/') ?? false
    )
}

function shouldDiscardFetchedPublicContent(
    detection: PublicWebDetectionResult,
): boolean {
    return detection.evidence.some(
        (evidence) =>
            evidence.type === 'public-fetch-failed' ||
            evidence.type === 'public-fetch-materially-less-content',
    )
}

export class BuildSavePayloadFromUrlInputLogic {
    constructor(
        private readonly deps: {
            services: { pageInteractions: PageInteractionsServiceInterface }
        },
    ) {}

    async buildSavePayloadFromUrlInput(params: {
        payload: SaveContentUrlInput
        userId: string
        fetchedContent: FetchedPublicUrlContent | undefined
        personalWebHtmlFallback?: {
            html: string
            evidence: PersonalCopyEvidence
        }
    }): Promise<SaveContentInputInternal> {
        const { payload, userId, fetchedContent, personalWebHtmlFallback } =
            params
        const resolvedUrl =
            getAbsoluteLinkedInPostUrlFromRelativeUrl(payload.data.url) ??
            payload.data.url
        const data: SaveContentUrlInput['data'] =
            resolvedUrl === payload.data.url
                ? payload.data
                : {
                      ...payload.data,
                      url: resolvedUrl,
                  }
        if (isUnsupportedFacebookStoryUrl(data.url)) {
            throw new Error('Facebook Stories are not supported at this point')
        }

        const normalizedUrl = normalizeUrl(data.url)
        const contentId = getContentIdForUrl(data.url)
        const initialInferredType = isImageUrl(normalizedUrl)
            ? 'image'
            : detectContentType(data.url)
        const inferredType =
            fetchedContent && isFetchedPdfContent(fetchedContent, data.url)
                ? 'pdf'
                : isFetchedImageContent(fetchedContent)
                  ? 'image'
                  : initialInferredType
        const isPageLikeInferredType =
            inferredType === 'web' || inferredType === 'substack'
        const now = Date.now()
        const requestedCreatedAt =
            typeof data.created_at === 'number' &&
            Number.isFinite(data.created_at)
                ? data.created_at
                : now
        const requestedUpdatedAt =
            typeof data.updated_at === 'number' &&
            Number.isFinite(data.updated_at)
                ? data.updated_at
                : requestedCreatedAt
        const requestedImportMetadata = {
            created_at: requestedCreatedAt,
            updated_at: requestedUpdatedAt,
            ...(data.migration_source
                ? { migration_source: data.migration_source }
                : {}),
        }
        const verifiedPublicWebContent: ReturnType<
            typeof resolveVerifiedPublicWebContent
        > | null = personalWebHtmlFallback
            ? {
                  detection: {
                      scope: 'user-scoped-web',
                      evidence: [personalWebHtmlFallback.evidence],
                  } satisfies PublicWebDetectionResult,
              }
            : isPageLikeInferredType
              ? resolveVerifiedPublicWebContent({
                    requestedUrl: data.url,
                    initialFetchedContent: fetchedContent,
                })
              : null
        const resolvedFetchedContent =
            verifiedPublicWebContent?.fetchedContent ??
            (verifiedPublicWebContent &&
            shouldDiscardFetchedPublicContent(
                verifiedPublicWebContent.detection,
            )
                ? undefined
                : fetchedContent)
        const publicWebDetection = verifiedPublicWebContent?.detection ?? null
        const pageLikeHtml = isPageLikeInferredType
            ? selectPageLikeSaveHtml({
                  fetchedHtml: resolvedFetchedContent?.html,
                  providedHtml: data.html,
              })
            : undefined
        const pageLikeContentType = isPageLikeInferredType
            ? !personalWebHtmlFallback &&
              detectSubstackPost({
                  url: resolvedFetchedContent?.url || data.url,
                  html: resolvedFetchedContent?.html ?? pageLikeHtml,
              })
                ? 'substack'
                : 'web'
            : null
        const pageLikeFetchedHtml = resolvedFetchedContent?.html
        const pageLikeMetadataHtml =
            pageLikeFetchedHtml ?? pageLikeHtml ?? personalWebHtmlFallback?.html
        const pageLikeMetadataUrl = resolvedFetchedContent?.url || data.url
        const pageLikeTitle =
            resolvedFetchedContent?.title ??
            (pageLikeMetadataHtml
                ? extractTitleFromHtml(pageLikeMetadataHtml)
                : null)
        const pageLikeDescription =
            resolvedFetchedContent?.description ??
            (pageLikeMetadataHtml
                ? extractDescriptionFromHtml(pageLikeMetadataHtml)
                : null)
        const pageLikeImageUrl =
            resolvedFetchedContent?.image_url ??
            (pageLikeMetadataHtml
                ? extractSocialPreviewImageFromHtml(
                      pageLikeMetadataHtml,
                      pageLikeMetadataUrl,
                  )
                : null)
        const pageLikePublishedAt =
            resolvedFetchedContent?.published_at ??
            (pageLikeMetadataHtml
                ? await extractPublishedAtFromHtml(
                      pageLikeMetadataHtml,
                      pageLikeMetadataUrl,
                  )
                : null)
        const publicWebFeedUrl =
            !personalWebHtmlFallback &&
            pageLikeContentType === 'web' &&
            shouldProbePublicWebFeeds(publicWebDetection)
                ? await discoverPublicWebFeedUrl(
                      resolvedFetchedContent?.url || data.url,
                      this.deps.services.pageInteractions,
                  )
                : null
        const resolvedPublicWebDetection =
            publicWebDetection?.scope === 'user-scoped-web' && publicWebFeedUrl
                ? classifyPublicWebContent({
                      pageUrl: resolvedFetchedContent?.url || data.url,
                      html: pageLikeHtml,
                      xRobotsTag: resolvedFetchedContent?.xRobotsTag,
                      feedUrl: publicWebFeedUrl,
                      ...(resolvedFetchedContent?.html
                          ? {
                                publicFetchUrl:
                                    resolvedFetchedContent.url || data.url,
                            }
                          : {}),
                  })
                : publicWebDetection
        const publicWebContentId =
            pageLikeContentType === 'web' &&
            resolvedPublicWebDetection?.scope === 'shared-public-web'
                ? await mapPublicWebContentIdDeterministic({
                      externalId: contentId,
                  })
                : null
        const userLibraryId = isSharedContentType(inferredType)
            ? await mapUserLibraryIdDeterministic({
                  userId,
                  contentId: await mapSharedContentIdDeterministic({
                      type: inferredType,
                      externalId: contentId,
                  }),
              })
            : isPageLikeInferredType
              ? publicWebContentId
                  ? await mapUserLibraryIdDeterministic({
                        userId,
                        contentId: publicWebContentId,
                    })
                  : await mapUserOwnedContentIdDeterministic({
                        userId,
                        type: pageLikeContentType ?? 'web',
                        externalId: contentId,
                    })
              : generateUUID()

        if (inferredType === 'image') {
            const sourceUrl = fetchedContent?.url || data.url
            return {
                data: {
                    id: userLibraryId,
                    type: 'image',
                    description:
                        data.description || data.title || 'Saved image',
                    original_url: sourceUrl,
                    source_url: sourceUrl,
                    source_title: data.title,
                    ...requestedImportMetadata,
                } as Partial<ContentEntity>,
                skipBilling: payload.skipBilling,
                waitForFetch: payload.waitForFetch,
                waitForEnrichment: payload.waitForEnrichment,
                waitForIndexing: payload.waitForIndexing,
                ...getRequestedSaveTagsPayload(payload),
            }
        }

        if (inferredType === 'pdf') {
            const sourceUrl = fetchedContent?.url || data.url
            const sourceFileName = inferPdfSourceFileName({
                contentDisposition: fetchedContent?.contentDisposition,
                sourceUrl,
            })
            const userPdfData = data as Partial<PdfContentEntity>

            return {
                data: {
                    ...userPdfData,
                    type: 'pdf',
                    url: sourceUrl,
                    normalized_url: normalizedUrl,
                    title: userPdfData.title || sourceFileName || sourceUrl,
                    description: data.description,
                    source_urls: userPdfData.source_urls ?? [sourceUrl],
                    status: 'indexing-started',
                    ...requestedImportMetadata,
                } as Partial<PdfContentEntity>,
                skipBilling: payload.skipBilling,
                waitForFetch: payload.waitForFetch,
                waitForEnrichment: payload.waitForEnrichment,
                waitForIndexing: payload.waitForIndexing,
                ...getRequestedSaveTagsPayload(payload),
            }
        }

        if (isPageLikeInferredType) {
            const entityUrl = stripUtmSourceQueryParamFromUrl(data.url)
            const pageLikePublicWebDetection =
                pageLikeContentType === 'web'
                    ? resolvedPublicWebDetection
                    : undefined

            return {
                data: {
                    id: userLibraryId,
                    type: pageLikeContentType,
                    external_id: contentId,
                    url: entityUrl,
                    normalized_url: normalizedUrl,
                    title: getPreferredString(pageLikeTitle, data.title),
                    description: getPreferredString(
                        pageLikeDescription,
                        data.description,
                    ),
                    image_url: getPreferredString(
                        pageLikeImageUrl,
                        data.image_url,
                    ),
                    favicon_url: resolvedFetchedContent?.favicon_url,
                    html: pageLikeHtml,
                    published_at: getPreferredNumber(
                        pageLikePublishedAt,
                        (data as { published_at?: unknown }).published_at,
                    ),
                    public_web_scope: pageLikePublicWebDetection?.scope,
                    public_web_detection_evidence:
                        pageLikePublicWebDetection?.evidence,
                    ...requestedImportMetadata,
                } as Partial<ContentEntity>,
                skipBilling: payload.skipBilling,
                waitForFetch: payload.waitForFetch,
                waitForEnrichment: payload.waitForEnrichment,
                waitForIndexing: payload.waitForIndexing,
                skipFetchHydration: true,
                ...getRequestedSaveTagsPayload(payload),
            }
        }

        return buildTypedSavePayloadFromUrlInput({
            payload,
            data,
            inferredType,
            userLibraryId,
            contentId,
            normalizedUrl,
            requestedImportMetadata,
        })
    }
}
