import type {
    AvatarMediaEntry,
    BannerMediaEntry,
    SubredditContentEntity,
} from '@app/common/features/page-interactions/types'
import type { EnrichContentOutput } from '@app/common/features/cloud-functions/services/types'
import type {
    FunctionHandlerDeps,
    FunctionHandlerOptions,
} from '../../../functions/types'
import type { EnrichContentResult } from '../../../functions/utils/deferred-enrichment'
import type { RedditContentEnrichmentCollaborators } from '../content-enrichment'

type EnrichSubredditContentInput = {
    entity_id?: string
    waitForEnrichment?: boolean
}

type SubredditProfileMediaEntry = AvatarMediaEntry | BannerMediaEntry

function toSubredditMetadata(
    metadata: unknown,
): Partial<SubredditContentEntity> {
    if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
        return {}
    }

    return metadata as Partial<SubredditContentEntity>
}

function trimToUndefined(value: unknown): string | undefined {
    if (typeof value !== 'string') {
        return undefined
    }
    const trimmed = value.trim()
    return trimmed.length > 0 ? trimmed : undefined
}

function removeImageUrlQueryString(value: unknown): string | undefined {
    const trimmed = trimToUndefined(value)
    if (!trimmed) {
        return undefined
    }

    const normalizedInput = trimmed.startsWith('//')
        ? `https:${trimmed}`
        : trimmed
    try {
        const url = new URL(normalizedInput)
        url.search = ''
        return url.toString()
    } catch {
        return normalizedInput.split('?')[0] || undefined
    }
}

function resolveSubredditAssetId(params: {
    metadata: Partial<SubredditContentEntity>
}): string | undefined {
    const directId = trimToUndefined(params.metadata.subreddit_id)
    if (directId) {
        return directId
    }

    const externalId = trimToUndefined(params.metadata.external_id)
    if (externalId?.startsWith('subreddit:')) {
        const [, subredditName] = externalId.split(':')
        const normalizedName = trimToUndefined(subredditName)
        if (normalizedName) {
            return `t5_${normalizedName.toLowerCase()}`
        }
    }

    const subredditName = trimToUndefined(params.metadata.subreddit_name)
    if (subredditName) {
        return `t5_${subredditName.toLowerCase()}`
    }

    return undefined
}

function resolveSubredditHandle(
    metadata: Partial<SubredditContentEntity>,
): string | undefined {
    const subredditName = trimToUndefined(metadata.subreddit_name)
    if (subredditName) {
        return subredditName.replace(/^r\//i, '')
    }

    const externalId = trimToUndefined(metadata.external_id)
    if (externalId?.startsWith('subreddit:')) {
        const [, externalSubredditName] = externalId.split(':')
        return trimToUndefined(externalSubredditName)
    }

    const url = trimToUndefined(metadata.url)
    if (url) {
        const match = url.match(/\/r\/([^/?#]+)/i)
        return trimToUndefined(match?.[1])
    }

    return undefined
}

function buildSubredditUnavatarUrl(
    buildUnavatarUrl: FunctionHandlerDeps['socialProfileAssetsWorkflow']['buildUnavatarUrl'],
    metadata: Partial<SubredditContentEntity>,
): string | undefined {
    const subredditHandle = resolveSubredditHandle(metadata)
    if (!subredditHandle) {
        return undefined
    }

    return buildUnavatarUrl({
        network: 'reddit',
        handle: subredditHandle,
    })
}

function getSubredditImageAssetPath(params: {
    subredditId: string
    mediaType: 'avatar' | 'banner'
}): string {
    if (params.mediaType === 'avatar') {
        return `avatars/reddit/${params.subredditId}`
    }
    return `banners/reddit/${params.subredditId}`
}

function normalizeSubredditProfileMediaEntry(params: {
    entry: SubredditProfileMediaEntry
    subredditId: string
}): SubredditProfileMediaEntry {
    const { original_url: originalUrl, ...rest } = params.entry
    const normalizedOriginalUrl = removeImageUrlQueryString(originalUrl)

    return {
        ...rest,
        asset_id: params.subredditId,
        ...(normalizedOriginalUrl
            ? { original_url: normalizedOriginalUrl }
            : {}),
    } as SubredditProfileMediaEntry
}

function hasSubredditProfileMediaChanged(params: {
    before: SubredditProfileMediaEntry
    after: SubredditProfileMediaEntry
}): boolean {
    return (
        params.before.asset_id !== params.after.asset_id ||
        removeImageUrlQueryString(params.before.original_url) !==
            params.after.original_url
    )
}

function toSubredditProfileMediaEntries(
    media: unknown,
): SubredditProfileMediaEntry[] {
    if (!Array.isArray(media)) {
        return []
    }

    return media.filter(
        (entry): entry is SubredditProfileMediaEntry =>
            !!entry &&
            typeof entry === 'object' &&
            !Array.isArray(entry) &&
            ((entry as { type?: unknown }).type === 'avatar' ||
                (entry as { type?: unknown }).type === 'banner'),
    )
}

function addSubredditAvatarFallback(params: {
    media: SubredditProfileMediaEntry[]
    subredditId: string
    avatarUrl?: string
}): SubredditProfileMediaEntry[] {
    const avatarUrl = params.avatarUrl
    if (!avatarUrl) {
        return params.media
    }

    let hasAvatar = false
    const media = params.media.map((entry) => {
        if (entry.type !== 'avatar') {
            return entry
        }

        hasAvatar = true
        if (trimToUndefined(entry.original_url)) {
            return entry
        }

        return {
            ...entry,
            asset_id: entry.asset_id ?? params.subredditId,
            original_url: avatarUrl,
        }
    })

    if (hasAvatar) {
        return media
    }

    return [
        {
            type: 'avatar',
            asset_id: params.subredditId,
            original_url: avatarUrl,
        },
        ...media,
    ]
}

function buildSubredditOutput(params: {
    rowId: string
    metadata: Partial<SubredditContentEntity>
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
                      type: 'subreddit',
                  } as SubredditContentEntity,
              }
            : {}),
    }
}

async function analyzeSubredditMedia(params: {
    deps: FunctionHandlerDeps
    contentEnrichment: RedditContentEnrichmentCollaborators
    media: SubredditProfileMediaEntry[]
    subredditId: string
    entityId: string
}): Promise<{
    media: SubredditProfileMediaEntry[]
    updated: boolean
}> {
    if (!params.deps.services.openRouter) {
        const media = params.media.map((entry) =>
            normalizeSubredditProfileMediaEntry({
                entry,
                subredditId: params.subredditId,
            }),
        )

        return {
            media,
            updated: media.some((entry, index) =>
                hasSubredditProfileMediaChanged({
                    before: params.media[index]!,
                    after: entry,
                }),
            ),
        }
    }

    let updated = false

    const media = await Promise.all(
        params.media.map(async (entry) => {
            const nextEntry = normalizeSubredditProfileMediaEntry({
                entry,
                subredditId: params.subredditId,
            })
            if (
                hasSubredditProfileMediaChanged({
                    before: entry,
                    after: nextEntry,
                })
            ) {
                updated = true
            }

            if (
                nextEntry.description?.trim().length ||
                !nextEntry.original_url?.trim()
            ) {
                return nextEntry
            }

            try {
                const description =
                    await params.deps.imageAnalysisWorkflow.analyzeRemoteImageForIndexing(
                        {
                            sourceUrl: nextEntry.original_url,
                        },
                    )
                if (!description) {
                    return nextEntry
                }

                updated = true
                return {
                    ...nextEntry,
                    description,
                }
            } catch (error) {
                params.deps.services.logger.error(
                    'Failed to analyze subreddit image',
                    {
                        imageType: entry.type,
                        subredditId: params.subredditId,
                        error,
                    },
                )
                params.contentEnrichment.reportAsyncEnrichmentIssue({
                    backendSentry: params.deps.services.backendSentry,
                    error,
                    contentType: 'subreddit',
                    stage: 'analyze-image',
                    entityId: params.entityId,
                    userId: params.deps.userId,
                    extras: {
                        subredditId: params.subredditId,
                        mediaType: entry.type,
                    },
                })
                return nextEntry
            }
        }),
    )

    return { media, updated }
}

async function persistSubredditMedia(params: {
    deps: FunctionHandlerDeps
    media: SubredditProfileMediaEntry[]
    subredditId: string
    avatarFallbackUrl?: string
}): Promise<boolean> {
    let uploaded = false

    await Promise.all(
        params.media.map(async (media) => {
            const assetPath = getSubredditImageAssetPath({
                subredditId: params.subredditId,
                mediaType: media.type,
            })
            const alreadyUploaded =
                await params.deps.socialProfileAssetsWorkflow.hasStoredImageAssetPath(
                    {
                        deps: params.deps,
                        assetPath,
                        contentType: 'image/webp',
                    },
                )

            if (!alreadyUploaded && trimToUndefined(media.original_url)) {
                try {
                    await params.deps.socialProfileAssetsWorkflow.uploadRemoteProfileImageAssetFromSources(
                        {
                            deps: params.deps,
                            sourceUrls: [
                                media.original_url,
                                media.type === 'avatar'
                                    ? params.avatarFallbackUrl
                                    : undefined,
                            ],
                            assetPath,
                            processing: { format: 'webp' },
                        },
                    )
                    uploaded = true
                } catch (error) {
                    params.deps.services.logger.error(
                        'Failed to upload subreddit image',
                        {
                            imageType: media.type,
                            subredditId: params.subredditId,
                            error,
                        },
                    )
                }
            }
        }),
    )

    return uploaded
}

export async function enrichSubredditContent(
    payload: EnrichSubredditContentInput & { waitForEnrichment: true },
    deps: FunctionHandlerDeps,
    contentEnrichment: RedditContentEnrichmentCollaborators,
): Promise<EnrichContentResult>
export async function enrichSubredditContent(
    payload: EnrichSubredditContentInput,
    deps: FunctionHandlerDeps,
    contentEnrichment: RedditContentEnrichmentCollaborators,
): Promise<EnrichContentOutput>
export async function enrichSubredditContent(
    payload: EnrichSubredditContentInput,
    deps: FunctionHandlerDeps,
    contentEnrichment: RedditContentEnrichmentCollaborators,
): Promise<EnrichContentResult> {
    const entityId = payload.entity_id?.trim()
    if (!entityId) {
        return {
            success: true,
            updated: false,
            message: 'No-op: missing entity_id',
        }
    }

    const row = await deps.storage.reddit.getSubredditContentEntity(entityId)

    if (!row || row.type !== 'subreddit') {
        return {
            success: true,
            updated: false,
            message: 'No-op: subreddit entity not found',
        }
    }

    const metadata = toSubredditMetadata(row.metadata)
    const subredditId = resolveSubredditAssetId({ metadata })
    if (!subredditId) {
        return {
            success: true,
            updated: false,
            message: 'No-op: missing subreddit_id',
        }
    }

    const avatarFallbackUrl = buildSubredditUnavatarUrl(
        deps.socialProfileAssetsWorkflow.buildUnavatarUrl,
        metadata,
    )
    const mediaEntries = addSubredditAvatarFallback({
        media: toSubredditProfileMediaEntries(metadata.media),
        subredditId,
        avatarUrl: avatarFallbackUrl,
    })
    if (mediaEntries.length === 0) {
        return {
            success: true,
            updated: false,
            message: 'No-op: missing subreddit media',
        }
    }

    const analysis = await analyzeSubredditMedia({
        deps,
        contentEnrichment,
        media: mediaEntries,
        subredditId,
        entityId: row.id,
    })
    const awaitedMetadata: Partial<SubredditContentEntity> = {
        ...metadata,
        media: analysis.media,
    }
    const requiredOutput = buildSubredditOutput({
        rowId: row.id,
        metadata: awaitedMetadata,
        updated: analysis.updated,
        message: analysis.updated
            ? undefined
            : 'No-op: subreddit already enriched',
        includeEntity: payload.waitForEnrichment,
    })

    const requiredPromise = (async (): Promise<EnrichContentOutput> => {
        if (analysis.updated) {
            await deps.storage.pageInteractions.patchContentEntityMetadata({
                contentEntityId: row.id,
                patch: {
                    media: analysis.media,
                },
            })
        }

        return requiredOutput
    })()

    const backgroundPromise = (async (): Promise<EnrichContentOutput> => {
        const uploaded = await persistSubredditMedia({
            deps,
            media: analysis.media,
            subredditId,
            avatarFallbackUrl,
        })
        await requiredPromise

        return buildSubredditOutput({
            rowId: row.id,
            metadata: awaitedMetadata,
            updated: analysis.updated || uploaded,
            message:
                analysis.updated || uploaded
                    ? undefined
                    : 'No-op: subreddit already enriched',
        })
    })()

    if (!payload.waitForEnrichment) {
        return backgroundPromise
    }

    return contentEnrichment.createDeferredEnrichContentResult({
        requiredResult: requiredPromise,
        backgroundResult: backgroundPromise,
    })
}

export const enrichSubredditContentOptions: FunctionHandlerOptions = {
    requiresAuth: false,
}
