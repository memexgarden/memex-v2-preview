import type { TaskState } from '@app/common/features/core/logic/logic'
import type {
    ContentEntity,
    ContentType,
} from '@app/common/features/page-interactions/types'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import type { PendingSearchEntry } from '@/features/global-ui-state/ui/base-logic'
import {
    getContentEntityIdentityIds,
    type CachedContentEntity,
} from '@/ui-scripts/content-entity-cache'
import type { ExtUIEvent } from '@/ui-scripts/types'
import { normalizeErrorMessage } from '../utils/normalize-error-message'
import type { SearchResultEntity } from '../../types'

const AUTHOR_IMAGE_LOADING_TYPES = new Set<ContentType>([
    'youtube',
    'youtubeShorts',
    'youtubeChannel',
    'facebook',
    'instagram',
    'instagramProfile',
    'twitter',
    'twitterProfile',
    'subreddit',
    'reddit',
    'tiktok',
    'rumble',
    'rumbleChannel',
])

const safeNormalizePendingUrl = (url: string): string => {
    try {
        return normalizeUrl(url)
    } catch {
        return url.trim()
    }
}

export type BuildPendingSearchEntryParams = {
    id: string
    url: string
    loadState: TaskState
    errorMessage?: string
    contentType?: ContentType
    tagIds?: string[]
    createdAt?: number
    failedUrlInboxEntryId?: string
}

export const buildPendingSearchEntryResult = (
    params: BuildPendingSearchEntryParams,
): SearchResultEntity => {
    const normalizedErrorMessage =
        params.loadState === 'running'
            ? undefined
            : normalizeErrorMessage(params.errorMessage)
    const timestamp = params.createdAt ?? 0

    return {
        id: params.id,
        renderKey: params.id,
        type: params.contentType ?? 'web',
        title: params.url,
        url: params.url,
        normalized_url: safeNormalizePendingUrl(params.url),
        description:
            params.loadState === 'running'
                ? 'Importing shared URL...'
                : normalizedErrorMessage,
        tag_ids: params.tagIds ?? [],
        created_at: timestamp,
        updated_at: timestamp,
        isFake: true,
        fakeType: 'pending-search-entry',
        pendingSearchEntryLoadState: params.loadState,
        pendingSearchEntryErrorMessage: normalizedErrorMessage,
        pendingSearchEntryDisplay: 'placeholder',
        ...(params.failedUrlInboxEntryId != null
            ? {
                  pendingSearchEntryFailedUrlInboxEntryId:
                      params.failedUrlInboxEntryId,
              }
            : {}),
    } as SearchResultEntity
}

export const matchesPendingSearchEntryResult = (params: {
    result: SearchResultEntity
    ids: Set<string>
    normalizedUrl?: string
}): boolean => {
    if (params.result.fakeType !== 'pending-search-entry') {
        return false
    }

    if (params.ids.has(params.result.id)) {
        return true
    }

    return (
        params.normalizedUrl != null &&
        params.result.url != null &&
        safeNormalizePendingUrl(params.result.url) === params.normalizedUrl
    )
}

export const upsertPendingSearchEntryResults = (
    results: SearchResultEntity[],
    params: BuildPendingSearchEntryParams & { previousId?: string },
): SearchResultEntity[] => {
    const pendingResult = buildPendingSearchEntryResult(params)
    const idsToReplace = new Set(
        [params.id, params.previousId].filter(
            (id): id is string => typeof id === 'string',
        ),
    )
    const existingIndex = results.findIndex((result) =>
        idsToReplace.has(result.id),
    )

    if (existingIndex === -1) {
        return [pendingResult, ...results]
    }

    return results.map((result, index) =>
        index === existingIndex ? pendingResult : result,
    )
}

export const prependPendingSearchEntryResults = (
    results: SearchResultEntity[],
    entries: BuildPendingSearchEntryParams[],
): SearchResultEntity[] => {
    if (entries.length === 0) {
        return results
    }
    const incomingIds = new Set(entries.map((entry) => entry.id))
    const incomingNormalizedUrls = new Set(
        entries.map((entry) => safeNormalizePendingUrl(entry.url)),
    )
    const remaining = results.filter(
        (result) =>
            !(
                result.fakeType === 'pending-search-entry' &&
                (incomingIds.has(result.id) ||
                    (result.url != null &&
                        incomingNormalizedUrls.has(
                            safeNormalizePendingUrl(result.url),
                        )))
            ),
    )
    const built = entries.map((entry) => buildPendingSearchEntryResult(entry))
    return [...built, ...remaining]
}

export const markPendingSearchEntryFailedInResults = (
    results: SearchResultEntity[],
    params: {
        pendingId: string
        url: string
        errorMessage: string
        failedUrlInboxEntryId?: string
    },
): SearchResultEntity[] => {
    const ids = new Set([params.pendingId])
    const normalizedUrl = safeNormalizePendingUrl(params.url)
    const normalizedErrorMessage = normalizeErrorMessage(params.errorMessage)
    let matched = false
    const nextResults = results.map((result) => {
        if (
            !matchesPendingSearchEntryResult({
                result,
                ids,
                normalizedUrl,
            })
        ) {
            return result
        }
        matched = true
        return {
            ...result,
            description: normalizedErrorMessage,
            pendingSearchEntryLoadState: 'error' as const,
            pendingSearchEntryErrorMessage: normalizedErrorMessage,
            ...(params.failedUrlInboxEntryId != null
                ? {
                      pendingSearchEntryFailedUrlInboxEntryId:
                          params.failedUrlInboxEntryId,
                  }
                : {}),
        }
    })
    if (matched) {
        return nextResults
    }
    return [
        buildPendingSearchEntryResult({
            id: params.pendingId,
            url: params.url,
            loadState: 'error',
            errorMessage: normalizedErrorMessage,
            failedUrlInboxEntryId: params.failedUrlInboxEntryId,
        }),
        ...results,
    ]
}

export const removePendingSearchEntryResults = (
    results: SearchResultEntity[],
    params: { id: string; url?: string },
): SearchResultEntity[] => {
    const ids = new Set([params.id])
    const normalizedUrl =
        params.url != null ? safeNormalizePendingUrl(params.url) : undefined
    if (
        !results.some((result) =>
            matchesPendingSearchEntryResult({
                result,
                ids,
                normalizedUrl,
            }),
        )
    ) {
        return results
    }
    return results.filter(
        (result) =>
            !matchesPendingSearchEntryResult({
                result,
                ids,
                normalizedUrl,
            }),
    )
}

export const replacePendingSearchEntryResults = (
    results: SearchResultEntity[],
    params: {
        pendingId: string
        url: string
        entity: SearchResultEntity
    },
): SearchResultEntity[] => {
    const ids = new Set([params.pendingId, params.entity.id])
    const normalizedUrl = safeNormalizePendingUrl(params.url)
    const pendingIndex = results.findIndex(
        (result) =>
            result.id === params.pendingId ||
            matchesPendingSearchEntryResult({
                result,
                ids,
                normalizedUrl,
            }),
    )
    const existingIndex =
        pendingIndex !== -1
            ? pendingIndex
            : results.findIndex((result) => result.id === params.entity.id)

    if (existingIndex === -1) {
        return [params.entity, ...results]
    }

    return results.flatMap((result, index) => {
        if (index === existingIndex) {
            return [
                {
                    ...params.entity,
                    ...(result.renderKey != null
                        ? { renderKey: result.renderKey }
                        : {}),
                },
            ]
        }

        if (
            result.id === params.entity.id ||
            matchesPendingSearchEntryResult({
                result,
                ids,
                normalizedUrl,
            })
        ) {
            return []
        }

        return [result]
    })
}

export const buildPendingSearchResultsFromEntries = (params: {
    pendingEntries: Record<string, PendingSearchEntry>
    filteredResults: SearchResultEntity[]
    contentEntities: Record<string, ContentEntity | CachedContentEntity>
    currentContentEntity?: ContentEntity | CachedContentEntity
    scopedContentEntityIds?: readonly string[]
}): SearchResultEntity[] => {
    if (params.scopedContentEntityIds != null) {
        return []
    }
    return Object.entries(params.pendingEntries)
        .filter(
            ([id]) =>
                !params.filteredResults.some((result) => result.id === id),
        )
        .map(([id, entry]) => {
            if (entry.loadState === 'success') {
                const cachedEntity = params.contentEntities[id]
                return cachedEntity
                    ? ({
                          ...cachedEntity,
                          renderKey: id,
                      } as SearchResultEntity)
                    : null
            }

            if (
                entry.loadState === 'running' &&
                params.currentContentEntity?.id === id
            ) {
                return {
                    ...params.currentContentEntity,
                    renderKey: id,
                    isFake: true,
                    fakeType: 'pending-search-entry',
                    pendingSearchEntryLoadState: entry.loadState,
                    pendingSearchEntryDisplay: 'entity',
                    pendingSearchEntryShowAuthorImageLoading:
                        AUTHOR_IMAGE_LOADING_TYPES.has(
                            params.currentContentEntity.type,
                        ),
                } as SearchResultEntity
            }

            return buildPendingSearchEntryResult({
                id,
                url: entry.url,
                loadState: entry.loadState,
                errorMessage: entry.errorMessage,
                contentType: entry.contentType,
                tagIds: entry.tagIds,
                createdAt: entry.createdAt,
                failedUrlInboxEntryId: entry.failedUrlInboxEntryId,
            })
        })
        .filter((result): result is SearchResultEntity => result != null)
}

const getEntityAnnouncementLabel = (entity: ContentEntity): string => {
    if ('title' in entity && typeof entity.title === 'string') {
        const trimmed = entity.title.trim()
        if (trimmed.length > 0) return trimmed
    }
    if ('url' in entity && typeof entity.url === 'string') {
        const trimmed = entity.url.trim()
        if (trimmed.length > 0) return trimmed
    }
    return 'link'
}

export const applyDashboardUrlImportEvent = (params: {
    event: ExtUIEvent
    filteredResults: SearchResultEntity[]
    query: string
    scopedContentEntityIds?: readonly string[]
}): {
    filteredResults?: SearchResultEntity[]
    urlImportAnnouncement?: string
} | null => {
    const { event, filteredResults, query, scopedContentEntityIds } = params
    const isScoped = scopedContentEntityIds != null

    if (event.type === 'dashboardUrlImportPendingStarted') {
        const count = event.entries.length
        const announcement =
            count === 1 ? 'Saving 1 link.' : `Saving ${count} links.`
        if (isScoped || query.trim() !== '') {
            return { urlImportAnnouncement: announcement }
        }
        return {
            filteredResults: prependPendingSearchEntryResults(
                filteredResults,
                event.entries.map((entry) => ({
                    id: entry.pendingId,
                    url: entry.url,
                    loadState: 'running',
                    contentType: entry.contentType,
                    tagIds: entry.tagIds,
                    createdAt: entry.createdAt,
                })),
            ),
            urlImportAnnouncement: announcement,
        }
    }

    if (event.type === 'dashboardUrlImportPendingFailed') {
        const announcement = `Failed to save link: ${normalizeErrorMessage(event.errorMessage, 'Import failed')}`
        const hasExistingPending = filteredResults.some(
            (result) => result.id === event.pendingId,
        )
        if (isScoped && !hasExistingPending) {
            return { urlImportAnnouncement: announcement }
        }
        return {
            filteredResults: markPendingSearchEntryFailedInResults(
                filteredResults,
                {
                    pendingId: event.pendingId,
                    url: event.url,
                    errorMessage: event.errorMessage,
                    failedUrlInboxEntryId: event.failedUrlInboxEntryId,
                },
            ),
            urlImportAnnouncement: announcement,
        }
    }

    if (event.type === 'dashboardUrlImportPendingSwapped') {
        if (isScoped) {
            const entityIdentityIds = getContentEntityIdentityIds(event.entity)
            if (
                !scopedContentEntityIds.some((id) => entityIdentityIds.has(id))
            ) {
                return null
            }
        }
        if (
            query.trim() !== '' &&
            !filteredResults.some((result) => result.id === event.pendingId)
        ) {
            return null
        }
        return {
            filteredResults: replacePendingSearchEntryResults(filteredResults, {
                pendingId: event.pendingId,
                url: event.url,
                entity: event.entity as SearchResultEntity,
            }),
        }
    }

    if (event.type === 'dashboardUrlImportPendingRemoved') {
        const nextResults = removePendingSearchEntryResults(filteredResults, {
            id: event.pendingId,
            url: event.url,
        })
        return nextResults !== filteredResults
            ? { filteredResults: nextResults }
            : null
    }

    if (event.type === 'dashboardUrlImportPendingFinished') {
        return {
            urlImportAnnouncement: `Saved ${getEntityAnnouncementLabel(event.entity)}.`,
        }
    }

    return null
}
