import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { getInstagramKindFromUrl } from '@app/common/utils/url-utils/instagram-url'
import {
    detectContentType,
    getTikTokProfileHandleFromUrl,
    getTikTokVideoIdFromUrl,
    parseSubredditUrl,
    type SaveContentInputInternal,
    type SaveContentUrlInput,
} from './save-content-entity-shared'
import { getRequestedSaveTagsPayload } from './get-requested-save-tags-payload'

export function buildTypedSavePayloadFromUrlInput(params: {
    payload: SaveContentUrlInput
    data: SaveContentUrlInput['data']
    inferredType: ReturnType<typeof detectContentType>
    userLibraryId: string
    contentId: string
    normalizedUrl: string
    requestedImportMetadata: {
        created_at: number
        updated_at: number
        migration_source?: SaveContentUrlInput['data']['migration_source']
    }
}): SaveContentInputInternal {
    const {
        payload,
        data,
        inferredType,
        userLibraryId,
        contentId,
        normalizedUrl,
        requestedImportMetadata,
    } = params

    if (inferredType === 'chatgpt' || inferredType === 'claude') {
        return {
            data: {
                id: userLibraryId,
                type: inferredType,
                external_id: contentId,
                url: data.url,
                normalized_url: normalizedUrl,
                title:
                    data.title ??
                    (inferredType === 'chatgpt' ? 'ChatGPT' : 'Claude'),
                description: data.description,
                image_url: data.image_url,
                html: data.html,
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    if (inferredType === 'tiktok') {
        const videoId = getTikTokVideoIdFromUrl(data.url)
        const authorHandle = getTikTokProfileHandleFromUrl(data.url)

        return {
            data: {
                id: userLibraryId,
                type: 'tiktok',
                description: '',
                ...(videoId ? { external_id: videoId } : {}),
                ...(authorHandle || videoId
                    ? {
                          author: {
                              key: authorHandle ?? videoId!,
                              id: authorHandle ?? videoId!,
                              ...(authorHandle
                                  ? { uniqueId: authorHandle }
                                  : {}),
                          },
                      }
                    : {}),
                media: [
                    {
                        type: 'video',
                        original_url: data.url,
                    },
                ],
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    if (inferredType === 'youtube' || inferredType === 'youtubeShorts') {
        return {
            data: {
                id: userLibraryId,
                type: inferredType,
                external_id: contentId,
                title: data.title,
                description: data.description,
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    if (inferredType === 'youtubeChannel') {
        return {
            data: {
                id: userLibraryId,
                type: 'youtubeChannel',
                external_id: contentId,
                url: data.url,
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    if (inferredType === 'subreddit') {
        const subredditMatch = parseSubredditUrl(data.url)
        const subredditName =
            subredditMatch?.subreddit ??
            contentId.replace(/^subreddit:/, '').trim()

        return {
            data: {
                id: userLibraryId,
                type: 'subreddit',
                external_id: contentId,
                subreddit_name: subredditName,
                url: data.url,
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    if (inferredType === 'linkedin') {
        return {
            data: {
                id: userLibraryId,
                type: 'linkedin',
                external_id: contentId,
                url: data.url,
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    if (inferredType === 'linkedinProfile') {
        return {
            data: {
                id: userLibraryId,
                type: 'linkedinProfile',
                external_id: contentId,
                url: data.url,
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    if (inferredType === 'linkedinCompany') {
        return {
            data: {
                id: userLibraryId,
                type: 'linkedinCompany',
                external_id: contentId,
                url: data.url,
                canonical_url: contentId,
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    if (inferredType === 'rumble' || inferredType === 'rumbleChannel') {
        return {
            data: {
                id: userLibraryId,
                type: inferredType,
                external_id: contentId,
                url: data.url,
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    if (inferredType === 'instagram') {
        return {
            data: {
                id: userLibraryId,
                type: 'instagram',
                external_id: contentId,
                url: data.url,
                instagram_kind: getInstagramKindFromUrl(data.url) ?? 'post',
                ...requestedImportMetadata,
            } as Partial<ContentEntity>,
            skipBilling: payload.skipBilling,
            waitForFetch: payload.waitForFetch,
            waitForEnrichment: payload.waitForEnrichment,
            waitForIndexing: payload.waitForIndexing,
            ...getRequestedSaveTagsPayload(payload),
        }
    }

    return {
        data: {
            id: userLibraryId,
            type: inferredType,
            external_id: contentId,
            ...(inferredType === 'facebook' ? { url: data.url } : {}),
            ...requestedImportMetadata,
        } as Partial<ContentEntity>,
        skipBilling: payload.skipBilling,
        waitForFetch: payload.waitForFetch,
        waitForEnrichment: payload.waitForEnrichment,
        waitForIndexing: payload.waitForIndexing,
        provider: payload.provider,
        ...getRequestedSaveTagsPayload(payload),
    }
}
