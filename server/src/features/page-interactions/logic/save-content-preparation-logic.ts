import type {
    ContentEntity,
    LinkedInProfileContentEntity,
    PageEntity,
    PdfContentEntity,
    SubstackPostEntity,
    TagEntity,
    TwitterProfileContentEntity,
} from '@app/common/features/page-interactions/types'
import {
    classifyPublicWebContent,
    type PublicWebDetectionResult,
} from '@app/common/features/page-interactions/public-web-detection'
import {
    isContentBodyRef,
    transcriptRefHasSegments,
} from '@app/common/features/content-bodies/utils'
import type {
    FunctionHandlerDeps,
    PageInteractionsRuntimeWorkflow,
} from '../../../functions/types'
import { extractHtmlText } from '../../../utils/extract-html-text'
import {
    WebFetchFailedError,
    type PageContentRetrieval,
    type PageRetrievalRequest,
} from '../types'
import {
    detectSubstackPost,
    normalizeUrl,
    type SaveContentInputInternal,
} from '../utils/save-content-entity-shared'
import type { FetchPublicWebPageContentOperation } from '../utils/save-content-workflow-ports'
import { discoverPublicWebFeedUrl } from '../utils/discover-public-web-feed-url'
import { getPreferredNumber } from '../utils/get-preferred-number'
import { getPreferredString } from '../utils/get-preferred-string'
import { resolveVerifiedPublicWebContent } from '../utils/resolve-verified-public-web-content'
import { selectPageLikeSaveHtml } from '../utils/select-page-like-save-html'
import { shouldProbePublicWebFeeds } from '../utils/should-probe-public-web-feeds'
import { extractDescriptionFromHtml } from '../utils/extract-description-from-html'
import { extractPublishedAtFromHtml } from '../utils/extract-published-at-from-html'
import { extractSocialPreviewImageFromHtml } from '../utils/extract-social-preview-image-from-html'
import { extractTitleFromHtml } from '../utils/extract-title-from-html'
import { stripUtmSourceQueryParamFromUrl } from '../utils/strip-utm-source-query-param-from-url'
import { getPdfSourceUrlForIngestion } from '../utils/get-pdf-source-url-for-ingestion'

type SaveContentPreparationDeps = {
    skipAutoTaggingStage: (params: {
        requestId?: string
        resultPatch: Record<string, unknown>
    }) => Promise<void>
    storage: Pick<
        FunctionHandlerDeps['storage'],
        'contentBodies' | 'pageInteractions'
    >
    services: Pick<
        FunctionHandlerDeps['services'],
        'pageInteractions' | 'pdfIngestionRunner' | 'logger'
    >
} & Pick<
    PageInteractionsRuntimeWorkflow,
    | 'buildRequiredSocialIdentitySearchChunks'
    | 'resolveRequestedSaveTags'
    | 'uploadInlinePdfSourceForInitialization'
    | 'hasRequiredSocialIdentitySearchChunks'
>

export class SaveContentPreparationLogic {
    constructor(private readonly deps: SaveContentPreparationDeps) {}

    async completeAutoTaggingSkippedIfNoActiveRules(params: {
        userId?: string
        processingRequestId?: string
    }): Promise<boolean> {
        const userId = params.userId?.trim()
        if (
            userId &&
            (await this.deps.storage.pageInteractions.hasActiveLibraryAutoTaggingRule(
                userId,
            ))
        ) {
            return false
        }

        await this.deps.skipAutoTaggingStage({
            requestId: params.processingRequestId,
            resultPatch: {
                autoTagging: {
                    skipped: true,
                    reason: 'no-active-library-rules',
                },
            },
        })
        return true
    }

    async applyPublicWebDetectionForTypedSave(
        incomingEntity: Partial<PageEntity | SubstackPostEntity>,
        retrievePageContent: (
            request: Pick<
                PageRetrievalRequest,
                'url' | 'browserHtml' | 'title'
            >,
        ) => ReturnType<PageContentRetrieval['retrieve']>,
        requireSharedWebPage?: boolean,
    ): Promise<Partial<PageEntity | SubstackPostEntity>> {
        const sourceUrl = getPreferredString(incomingEntity.url)
        if (!sourceUrl) {
            throw new WebFetchFailedError('No public page URL is available')
        }
        const retrieval = await retrievePageContent({
            url: sourceUrl,
            browserHtml: getPreferredString(incomingEntity.html),
            title: incomingEntity.title,
        })
        if (retrieval.kind === 'personal') {
            if (requireSharedWebPage) {
                throw (
                    retrieval.failure ??
                    new WebFetchFailedError(
                        'Linked page requires a personal copy',
                    )
                )
            }
            const teaser = retrieval.originContent
            return {
                ...incomingEntity,
                type: 'web',
                html: retrieval.html,
                ...(teaser
                    ? {
                          title: getPreferredString(
                              incomingEntity.title,
                              teaser.title,
                          ),
                          description: getPreferredString(
                              incomingEntity.description,
                              teaser.description,
                          ),
                          image_url: getPreferredString(
                              incomingEntity.image_url,
                              teaser.image_url,
                          ),
                          published_at: getPreferredNumber(
                              incomingEntity.published_at,
                              teaser.published_at,
                          ),
                      }
                    : {}),
                public_web_scope: 'user-scoped-web',
                public_web_detection_evidence: [retrieval.evidence],
            }
        }

        const resolvedFetchedContent = retrieval.content
        if (!resolvedFetchedContent.html?.trim()) {
            throw new WebFetchFailedError(
                'Fetched URL did not return HTML content',
            )
        }
        const verifiedPublicWebContent = resolveVerifiedPublicWebContent({
            requestedUrl: sourceUrl,
            initialFetchedContent: resolvedFetchedContent,
        })
        const resolvedHtml = selectPageLikeSaveHtml({
            fetchedHtml: resolvedFetchedContent?.html,
        })
        const pageUrl = resolvedFetchedContent.url || sourceUrl
        const initialDetection = verifiedPublicWebContent.detection
        if (
            requireSharedWebPage &&
            initialDetection.scope !== 'shared-public-web'
        ) {
            throw new WebFetchFailedError(
                'Linked page is not verified for public sharing',
            )
        }
        const publicWebFeedUrl = shouldProbePublicWebFeeds(initialDetection)
            ? await discoverPublicWebFeedUrl(
                  pageUrl,
                  this.deps.services.pageInteractions,
              )
            : null
        const detection: PublicWebDetectionResult =
            initialDetection.scope === 'user-scoped-web' && publicWebFeedUrl
                ? classifyPublicWebContent({
                      pageUrl,
                      html: resolvedHtml,
                      xRobotsTag: resolvedFetchedContent?.xRobotsTag,
                      feedUrl: publicWebFeedUrl,
                      ...(resolvedFetchedContent?.html
                          ? { publicFetchUrl: pageUrl }
                          : {}),
                  })
                : initialDetection
        return {
            ...incomingEntity,
            ...(resolvedHtml ? { html: resolvedHtml } : {}),
            title: getPreferredString(
                resolvedFetchedContent?.title,
                incomingEntity.title,
            ),
            description: getPreferredString(
                resolvedFetchedContent?.description,
                incomingEntity.description,
            ),
            image_url: getPreferredString(
                resolvedFetchedContent?.image_url,
                incomingEntity.image_url,
            ),
            published_at: getPreferredNumber(
                resolvedFetchedContent?.published_at,
                incomingEntity.published_at,
            ),
            public_web_scope: detection.scope,
            public_web_detection_evidence: detection.evidence,
        }
    }

    async hydrateWebEntityForSave(params: {
        incomingEntity: Partial<PageEntity | SubstackPostEntity>
        existingEntity: PageEntity | SubstackPostEntity | null
        type?: 'web' | 'substack'
        fetchPublicWebPageContent: FetchPublicWebPageContentOperation
    }): Promise<Partial<PageEntity | SubstackPostEntity>> {
        const { incomingEntity, existingEntity } = params
        const now = Date.now()
        const sourceUrl = getPreferredString(
            incomingEntity.url,
            existingEntity?.url,
        )

        if (!sourceUrl) {
            return {
                ...existingEntity,
                ...incomingEntity,
            }
        }
        const entityUrl = stripUtmSourceQueryParamFromUrl(sourceUrl)

        const normalizedUrl =
            getPreferredString(
                incomingEntity.normalized_url,
                existingEntity?.normalized_url,
            ) ?? normalizeUrl(sourceUrl)
        const incomingHtml = getPreferredString(incomingEntity.html)
        const fetchedContent = await params
            .fetchPublicWebPageContent({
                url: sourceUrl,
                service: this.deps.services.pageInteractions,
                logger: this.deps.services.logger,
            })
            .catch((error) => {
                const hasIncomingMetadata = Boolean(
                    getPreferredString(
                        incomingEntity.title,
                        incomingEntity.description,
                        incomingEntity.image_url,
                    ),
                )
                if (!incomingHtml && !hasIncomingMetadata) {
                    throw error
                }

                return {
                    html: incomingHtml,
                    title: incomingHtml
                        ? extractTitleFromHtml(incomingHtml)
                        : incomingEntity.title,
                    description: incomingHtml
                        ? extractDescriptionFromHtml(incomingHtml)
                        : incomingEntity.description,
                    image_url: incomingHtml
                        ? extractSocialPreviewImageFromHtml(
                              incomingHtml,
                              sourceUrl,
                          )
                        : incomingEntity.image_url,
                    published_at: undefined,
                }
            })
        const resolvedHtml = selectPageLikeSaveHtml({
            fetchedHtml: fetchedContent.html,
            providedHtml: incomingHtml,
        })
        let resolvedTitle: string | undefined
        let resolvedDescription: string | undefined
        let resolvedImageUrl: string | undefined
        let resolvedPublishedAt: number | undefined

        if (resolvedHtml) {
            resolvedTitle =
                extractTitleFromHtml(resolvedHtml) ?? fetchedContent.title
            resolvedDescription =
                extractDescriptionFromHtml(resolvedHtml) ??
                fetchedContent.description
            resolvedImageUrl =
                extractSocialPreviewImageFromHtml(resolvedHtml, sourceUrl) ??
                fetchedContent.image_url
            resolvedPublishedAt = await extractPublishedAtFromHtml(
                resolvedHtml,
                sourceUrl,
            )
            resolvedPublishedAt ??= fetchedContent.published_at
        }
        const resolvedType =
            params.type === 'substack' ||
            incomingEntity.type === 'substack' ||
            existingEntity?.type === 'substack' ||
            detectSubstackPost({
                url: sourceUrl,
                html: fetchedContent.html ?? resolvedHtml,
            })
                ? 'substack'
                : 'web'

        return {
            ...existingEntity,
            ...incomingEntity,
            type: resolvedType,
            external_id:
                incomingEntity.external_id ?? existingEntity?.external_id,
            url: entityUrl,
            normalized_url: normalizedUrl,
            title:
                getPreferredString(
                    fetchedContent.title,
                    resolvedTitle,
                    incomingEntity.title,
                    existingEntity?.title,
                    sourceUrl,
                ) ?? sourceUrl,
            description: getPreferredString(
                fetchedContent.description,
                resolvedDescription,
                incomingEntity.description,
                existingEntity?.description,
            ),
            image_url: getPreferredString(
                fetchedContent.image_url,
                resolvedImageUrl,
                incomingEntity.image_url,
                existingEntity?.image_url,
            ),
            published_at: getPreferredNumber(
                fetchedContent.published_at,
                resolvedPublishedAt,
                incomingEntity.published_at,
                existingEntity?.published_at,
            ),
            html: resolvedHtml ?? existingEntity?.html,
            public_web_scope:
                resolvedType === 'web'
                    ? incomingEntity.public_web_scope
                    : undefined,
            public_web_detection_evidence:
                resolvedType === 'web'
                    ? incomingEntity.public_web_detection_evidence
                    : undefined,
            created_at:
                getPreferredNumber(
                    incomingEntity.created_at,
                    existingEntity?.created_at,
                ) ?? now,
            updated_at: now,
        }
    }

    async hasCompleteSocialIdentitySearchChunks(params: {
        contentEntityId: string
        contentType: Parameters<
            PageInteractionsRuntimeWorkflow['buildRequiredSocialIdentitySearchChunks']
        >[0]['contentType']
        entity: Partial<
            TwitterProfileContentEntity | LinkedInProfileContentEntity
        >
    }): Promise<boolean> {
        const requiredChunks =
            this.deps.buildRequiredSocialIdentitySearchChunks({
                contentType: params.contentType,
                metadata: params.entity,
            })

        const data =
            await this.deps.storage.pageInteractions.listCanonicalSearchChunks(
                params.contentEntityId,
            )

        return this.deps.hasRequiredSocialIdentitySearchChunks({
            rows: data,
            requiredChunks,
        })
    }

    async hasCompleteTwitterProfileSearchChunks(params: {
        contentEntityId: string
        entity: Partial<TwitterProfileContentEntity>
    }): Promise<boolean> {
        return this.hasCompleteSocialIdentitySearchChunks({
            ...params,
            contentType: 'twitterProfile',
        })
    }

    async hasUsableFetchedAutoTaggingContent(
        entity: Partial<ContentEntity>,
    ): Promise<boolean> {
        const content = entity as Record<string, unknown>
        if (entity.type === 'web' || entity.type === 'substack') {
            const html =
                typeof content.html === 'string'
                    ? content.html
                    : isContentBodyRef(content.html_ref)
                      ? await this.deps.storage.contentBodies.readBody(
                            content.html_ref,
                        )
                      : undefined
            const htmlText = html ? await extractHtmlText(html) : ''
            return (
                htmlText.trim().length > 0 ||
                (typeof content.description === 'string' &&
                    content.description.trim().length > 0) ||
                (typeof content.title === 'string' &&
                    content.title.trim().length > 0 &&
                    content.title !== content.url)
            )
        }

        const hasText = [
            'title',
            'description',
            'text',
            'content',
            'html',
            'body',
            'caption',
            'full_text',
            'article_body',
            'abstract',
        ].some((key) => {
            const value = content[key]
            return typeof value === 'string' && value.trim().length > 0
        })
        if (hasText) return true
        // Stored bodies are only kept when they are non-empty.
        if (
            (isContentBodyRef(content.html_ref) &&
                content.html_ref.bytes > 0) ||
            (isContentBodyRef(content.full_text_ref) &&
                content.full_text_ref.bytes > 0)
        ) {
            return true
        }

        return (
            Array.isArray(content.media) &&
            content.media.some((entry) => {
                if (!entry || typeof entry !== 'object') return false
                const media = entry as Record<string, unknown>
                return (
                    (typeof media.description === 'string' &&
                        media.description.trim().length > 0) ||
                    transcriptRefHasSegments(media.transcript_ref) ||
                    (media.transcript != null &&
                        typeof media.transcript === 'object' &&
                        Object.values(media.transcript).some(
                            (segments) =>
                                Array.isArray(segments) && segments.length > 0,
                        ))
                )
            })
        )
    }

    async applyRequestedSaveTagsToContentEntity(params: {
        userId: string
        contentEntityId: string
        payload: Pick<SaveContentInputInternal, 'tags' | 'tag_ids'>
    }): Promise<TagEntity[]> {
        const tags = await this.deps.resolveRequestedSaveTags({
            userId: params.userId,
            payload: params.payload,
        })

        for (const tag of tags) {
            await this.deps.storage.pageInteractions.addTagRelationship(
                params.contentEntityId,
                tag.id,
                { user_id: params.userId },
            )
        }

        return tags
    }

    async initializePdfContentForSave(params: {
        userId: string
        payload: SaveContentInputInternal
        entity: Partial<PdfContentEntity>
        processingRequestId?: string
        maxBillablePages?: number
    }) {
        const sourceStorage =
            params.payload.pdfSourceStorage ??
            (await this.deps.uploadInlinePdfSourceForInitialization({
                userId: params.userId,
                pdfSource: params.payload.pdfSource,
            }))
        const sourceUrl = getPdfSourceUrlForIngestion(params.entity)

        return this.deps.services.pdfIngestionRunner.initializePdfSource({
            userId: params.userId,
            ...(sourceUrl ? { sourceUrl } : {}),
            ...(sourceStorage ? { sourceStorage } : {}),
            metadata: params.entity,
            processingRequestId: params.processingRequestId,
            ...(params.maxBillablePages != null
                ? { maxBillablePages: params.maxBillablePages }
                : {}),
        })
    }
}
