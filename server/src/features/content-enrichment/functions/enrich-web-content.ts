import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import { getFaviconAssetPathForUrl } from '@app/common/features/favicons/asset-path'
import {
    fetchFaviconData,
    fetchFaviconExhaustive,
    inferMimeTypeFromUrl,
} from '@app/common/features/favicons/utils'
import type {
    PageEntity,
    SubstackPostEntity,
} from '@app/common/features/page-interactions/types'
import { base64ToBytes } from '@app/common/utils/blob-utils'
import { decodeHTML } from '@app/common/utils/html-utils'
import { getGlobalImageAssetPath } from '~/utils/image-url'
import { parseDocument, DomUtils } from 'htmlparser2'
import type { FunctionHandlerDeps } from '../../../functions/types'
import {
    createDeferredEnrichContentResult,
    type EnrichContentResult,
} from '../../../functions/utils/deferred-enrichment'
import { extractHtmlText } from '../../../utils/extract-html-text'
import { reportAsyncEnrichmentIssue } from '../utils/error-reporting'
import {
    RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
    RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
    uploadOriginalRemoteImage,
    uploadRemoteImageWithRailwayFallback,
} from '../utils/remote-image-storage'

type EnrichWebContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
}

const SOCIAL_PREVIEW_IMAGE_META_KEYS = new Set([
    'og:image',
    'og:image:url',
    'og:image:secure_url',
    'twitter:image',
    'twitter:image:src',
])

type PageLikeContentType = 'web' | 'substack'
type PageLikeEntity = PageEntity | SubstackPostEntity

function toPageMetadata(metadata: unknown): Partial<PageLikeEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<PageLikeEntity>
}

function asNonEmptyString(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }

    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

function resolvePreviewImageUrl(
    rawUrl: string,
    pageUrl: string | undefined,
): string | undefined {
    const normalizedRawUrl = decodeHTML(rawUrl.trim())
    if (!normalizedRawUrl) {
        return undefined
    }

    try {
        const resolvedUrl = pageUrl
            ? new URL(normalizedRawUrl, pageUrl)
            : new URL(normalizedRawUrl)
        if (
            resolvedUrl.protocol !== 'http:' &&
            resolvedUrl.protocol !== 'https:'
        ) {
            return undefined
        }

        return resolvedUrl.toString()
    } catch {
        return undefined
    }
}

export function extractSocialPreviewImageUrl(params: {
    html?: string
    pageUrl?: string
    fallbackImageUrl?: string
}): string | undefined {
    if (params.html?.trim()) {
        const document = parseDocument(params.html)
        const metaTags = DomUtils.getElementsByTagName(
            'meta',
            document.children,
            true,
        )

        for (const meta of metaTags) {
            const key = (meta.attribs?.property ?? meta.attribs?.name ?? '')
                .trim()
                .toLowerCase()
            if (!SOCIAL_PREVIEW_IMAGE_META_KEYS.has(key)) {
                continue
            }

            const content = meta.attribs?.content?.trim()
            if (!content) {
                continue
            }

            const imageUrl = resolvePreviewImageUrl(content, params.pageUrl)
            if (imageUrl) {
                return imageUrl
            }
        }
    }

    const fallbackImageUrl = asNonEmptyString(params.fallbackImageUrl)
    return fallbackImageUrl
        ? resolvePreviewImageUrl(fallbackImageUrl, params.pageUrl)
        : undefined
}

async function uploadSocialPreviewImage(params: {
    deps: FunctionHandlerDeps
    entityId: string
    sourceUrl: string
    contentType: PageLikeContentType
    preferOriginalUpload?: boolean
}): Promise<void> {
    if (params.preferOriginalUpload) {
        await uploadOriginalRemoteImage({
            deps: params.deps,
            sourceUrl: params.sourceUrl,
            storagePath: getGlobalImageAssetPath(params.entityId),
            fetchFailureMessage: 'Failed to fetch web social preview image',
        })
        return
    }

    await uploadRemoteImageWithRailwayFallback({
        deps: params.deps,
        entityId: params.entityId,
        sourceUrl: params.sourceUrl,
        storagePath: getGlobalImageAssetPath(params.entityId),
        contentType: params.contentType,
        optimizeStage: 'optimize-og-meta-image',
        fetchFailureMessage: 'Failed to fetch web social preview image',
        quality: RAILWAY_SOCIAL_PREVIEW_IMAGE_QUALITY,
        maxDimension: RAILWAY_SOCIAL_PREVIEW_IMAGE_MAX_DIMENSION,
        userId: params.deps.userId ?? undefined,
    })
}

async function uploadPageFavicon(params: {
    deps: FunctionHandlerDeps
    pageUrl: string
    sourceUrl?: string
}): Promise<{ sourceUrl: string; assetPath: string } | null> {
    const assetPath = getFaviconAssetPathForUrl(params.pageUrl)
    if (!assetPath) {
        return null
    }

    let faviconUrl: string | null = params.sourceUrl ?? null
    let faviconData: string | null = null

    if (faviconUrl) {
        faviconData = await fetchFaviconData(faviconUrl, undefined, {
            logFailures: false,
        })
    } else {
        const hostname = new URL(params.pageUrl).hostname
        const result = await fetchFaviconExhaustive(hostname)
        faviconUrl = result.favicon_url
        faviconData = result.faviconData
    }

    if (!faviconUrl || !faviconData) {
        return null
    }

    await params.deps.storage.contentEnrichment.uploadImageAsset({
        storagePath: assetPath,
        bytes: base64ToBytes(faviconData),
        contentType: inferMimeTypeFromUrl(faviconUrl) ?? 'image/png',
    })

    return { sourceUrl: faviconUrl, assetPath }
}

async function extractWebSummarySourceText(
    metadata: Partial<PageLikeEntity>,
): Promise<string | undefined> {
    const fullText = asNonEmptyString(metadata.full_text)
    if (fullText) {
        return fullText
    }

    const html = asNonEmptyString(metadata.html)
    if (!html) {
        return undefined
    }

    return asNonEmptyString(await extractHtmlText(html))
}

async function generateWebSummary(params: {
    deps: FunctionHandlerDeps
    entityId: string
    contentType: PageLikeContentType
    metadata: Partial<PageLikeEntity>
}): Promise<string | undefined> {
    const sourceText = await extractWebSummarySourceText(params.metadata)
    if (!sourceText) {
        return undefined
    }

    return params.deps.contentSummaryWorkflow.summarizeForIndexing({
        text: sourceText,
        userId: params.deps.userId,
        onError: async (error) => {
            reportAsyncEnrichmentIssue({
                backendSentry: params.deps.services.backendSentry,
                error,
                contentType: params.contentType,
                stage: 'generate-summary',
                entityId: params.entityId,
                userId: params.deps.userId,
            })
            await params.deps.contentProcessingWorkflow.recordSummaryAiConnectionUnavailable(
                {
                    deps: params.deps,
                    contentEntityId: params.entityId,
                    error,
                },
            )
        },
    })
}

function buildOutput(params: {
    rowId: string
    type: PageLikeContentType
    metadata: Partial<PageLikeEntity>
    updated: boolean
    message?: string
    includeEntity?: boolean
}): EnrichContentOutput {
    return {
        success: true,
        updated: params.updated,
        message: params.message,
        ...(params.includeEntity
            ? {
                  entity: {
                      ...params.metadata,
                      id: params.rowId,
                      type: params.type,
                  } as PageLikeEntity,
              }
            : {}),
    }
}

export async function enrichWebContent(
    payload: EnrichWebContentInput,
    deps: FunctionHandlerDeps,
): Promise<EnrichContentResult> {
    const entityId = payload.entity_id?.trim()
    if (!entityId) {
        return {
            success: true,
            updated: false,
            message: 'No-op: missing entity_id',
        }
    }

    const row = await deps.storage.contentEnrichment.getContentEntity(entityId)

    if (!row) {
        return {
            success: true,
            updated: false,
            message: `No-op: web content entity ${entityId} not found`,
        }
    }

    if (row.type !== 'web' && row.type !== 'substack') {
        return {
            success: true,
            updated: false,
            message: `No-op: expected page-like content entity, got ${row.type}`,
        }
    }

    const contentType = row.type as PageLikeContentType
    // The preview image fallback and the summary read the stored page HTML.
    const metadata = toPageMetadata(
        await deps.storage.contentBodies.hydrateBodies(
            toPageMetadata(row.metadata) as Record<string, unknown>,
            { html: true },
        ),
    )
    const pageUrl =
        asNonEmptyString(metadata.canonical_url) ??
        asNonEmptyString(metadata.url)
    const storedPreviewImageUrl = asNonEmptyString(metadata.image_url)
    const storedFaviconUrl = asNonEmptyString(metadata.favicon_url)
    const sourceUrl = storedPreviewImageUrl
        ? extractSocialPreviewImageUrl({
              pageUrl,
              fallbackImageUrl: storedPreviewImageUrl,
          })
        : extractSocialPreviewImageUrl({
              html: metadata.html,
              pageUrl,
          })
    const faviconSourceUrl =
        pageUrl && storedFaviconUrl
            ? resolvePreviewImageUrl(storedFaviconUrl, pageUrl)
            : undefined
    const shouldUseStoredPreviewImage = storedPreviewImageUrl != null
    const metadataPatch: Partial<PageLikeEntity> = {}
    const outputMetadata: Partial<PageLikeEntity> = { ...metadata }
    const messages: string[] = []
    let updated = false

    const previewImagePromise = sourceUrl
        ? uploadSocialPreviewImage({
              deps,
              entityId: row.id,
              sourceUrl,
              contentType,
              preferOriginalUpload: shouldUseStoredPreviewImage,
          })
              .then(() => true)
              .catch((error) => {
                  reportAsyncEnrichmentIssue({
                      backendSentry: deps.services.backendSentry,
                      error,
                      contentType,
                      stage: 'download-og-meta-image',
                      entityId: row.id,
                      userId: deps.userId,
                      extras: {
                          sourceUrl,
                      },
                  })
                  return false
              })
        : Promise.resolve(undefined)
    const faviconPromise =
        pageUrl && (!storedFaviconUrl || faviconSourceUrl)
            ? uploadPageFavicon({
                  deps,
                  pageUrl,
                  sourceUrl: faviconSourceUrl,
              })
                  .then((favicon) => ({ favicon, failed: false }))
                  .catch((error) => {
                      reportAsyncEnrichmentIssue({
                          backendSentry: deps.services.backendSentry,
                          error,
                          contentType,
                          stage: 'download-favicon',
                          entityId: row.id,
                          userId: deps.userId,
                          extras: {
                              pageUrl,
                          },
                      })
                      return { favicon: null, failed: true }
                  })
            : Promise.resolve(undefined)

    const [previewImageStored, faviconResult] = await Promise.all([
        previewImagePromise,
        faviconPromise,
    ])

    if (previewImageStored === true && sourceUrl) {
        updated = true
        messages.push(
            `Stored web social preview image at ${getGlobalImageAssetPath(row.id)}`,
        )
        outputMetadata.image_url = sourceUrl

        if (!storedPreviewImageUrl && metadata.image_url !== sourceUrl) {
            metadataPatch.image_url = sourceUrl
        }
    } else if (previewImageStored === false) {
        messages.push('No-op: failed to store web social preview image')
    }

    if (faviconResult?.favicon) {
        const { favicon } = faviconResult
        updated = true
        messages.push(`Stored web favicon at ${favicon.assetPath}`)
        outputMetadata.favicon_url = favicon.sourceUrl

        if (!storedFaviconUrl && metadata.favicon_url !== favicon.sourceUrl) {
            metadataPatch.favicon_url = favicon.sourceUrl
        }
    } else if (faviconResult?.failed) {
        messages.push('No-op: failed to store web favicon')
    }

    if (Object.keys(metadataPatch).length > 0) {
        await deps.storage.pageInteractions.patchContentEntityMetadata({
            contentEntityId: row.id,
            patch: metadataPatch,
        })
    }

    const requiredResult = buildOutput({
        rowId: row.id,
        type: contentType,
        metadata: outputMetadata,
        updated,
        message:
            messages.length > 0
                ? messages.join('; ')
                : 'No-op: web content has no enrichable images',
        includeEntity: payload.waitForEnrichment,
    })
    const summaryPromise = generateWebSummary({
        deps,
        entityId: row.id,
        contentType,
        metadata,
    }).then(async (summary): Promise<EnrichContentOutput> => {
        if (summary && metadata.summary !== summary) {
            await deps.storage.pageInteractions.patchContentEntityMetadata({
                contentEntityId: row.id,
                patch: { summary },
            })
        }
        return buildOutput({
            rowId: row.id,
            type: contentType,
            metadata: { ...outputMetadata, ...(summary ? { summary } : {}) },
            updated: Boolean(summary && metadata.summary !== summary),
        })
    })
    return createDeferredEnrichContentResult({
        requiredResult,
        backgroundResult: summaryPromise,
    })
}
