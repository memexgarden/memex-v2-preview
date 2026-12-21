import type { TaskState } from '@app/common/features/core/logic/logic'
import type { WebContentType } from '@app/common/features/content-entity-types/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { getContentIdForUrl } from '@app/common/features/page-interactions/utils'
import { normalizeUrl } from '@app/common/utils/url-utils/normalize'
import type {
    EnsureCreditsResult,
    SaveContentBulkImportProgressTrigger,
} from './base-logic'

export const PENDING_URL_IMPORT_ID_PREFIX = 'pending-url-import:'

const URL_IMPORTABLE_ENTITY_TYPES = new Set<ContentEntity['type']>([
    'web',
    'substack',
    'substackPublication',
    'chatgpt',
    'claude',
    'pdf',
    'youtube',
    'youtubeShorts',
    'youtubeChannel',
    'tiktok',
    'rumble',
    'rumbleChannel',
    'twitter',
    'twitterProfile',
    'reddit',
    'subreddit',
    'facebook',
    'instagram',
    'instagramProfile',
    'linkedin',
    'linkedinProfile',
    'linkedinCompany',
    'book',
    'audiobook',
])

const PRIMARY_ENTITY_URL_FIELDS = [
    'url',
    'normalized_url',
    'canonical_url',
    'original_url',
    'feed_url',
    'site_url',
] as const

export interface PendingUrlImportItem {
    pendingId: string
    url: string
    normalizedUrl: string
    contentType: WebContentType
    tagIds: string[]
    trigger: SaveContentBulkImportProgressTrigger
    createdAt: number
    loadState: TaskState
    errorMessage?: string
    failedUrlInboxEntryId?: string
    processingRequestId?: string
    swappedEntityId?: string
}

export function isPendingUrlImportId(id: string | undefined | null): boolean {
    return typeof id === 'string' && id.startsWith(PENDING_URL_IMPORT_ID_PREFIX)
}

export function isUrlImportableEntity(entity: ContentEntity): boolean {
    return URL_IMPORTABLE_ENTITY_TYPES.has(entity.type)
}

export function safeNormalizeUrl(url: string): string {
    try {
        return normalizeUrl(url)
    } catch {
        return url.trim()
    }
}

export function extractEntityCandidateUrls(entity: ContentEntity): string[] {
    if (!isUrlImportableEntity(entity)) {
        return []
    }
    const candidates: string[] = []
    const record: Record<string, unknown> = { ...entity }

    for (const key of PRIMARY_ENTITY_URL_FIELDS) {
        const value = record[key]
        if (typeof value === 'string' && value.trim().length > 0) {
            candidates.push(value.trim())
        }
    }

    return candidates
}

export function doesEntityMatchPendingUrl(
    entity: ContentEntity,
    pending: Pick<PendingUrlImportItem, 'url' | 'normalizedUrl'>,
): boolean {
    if (!isUrlImportableEntity(entity)) {
        return false
    }

    for (const candidateUrl of extractEntityCandidateUrls(entity)) {
        if (
            candidateUrl === pending.normalizedUrl ||
            safeNormalizeUrl(candidateUrl) === pending.normalizedUrl
        ) {
            return true
        }
    }

    const entityExternalId =
        typeof entity.external_id === 'string' ? entity.external_id.trim() : ''
    if (entityExternalId.length > 0) {
        try {
            const pendingExternalId = getContentIdForUrl(pending.url)
            if (
                pendingExternalId.length > 0 &&
                entityExternalId === pendingExternalId
            ) {
                return true
            }
        } catch {
            // Fall through when URL cannot produce an external id.
        }
    }

    return false
}

/**
 * Picks the fresher entity between a save reply and the cached copy without
 * unioning tags or refilling fields that the newer copy intentionally cleared.
 */
export function mergeSaveReplyWithCachedEntity(
    reply: ContentEntity,
    cached: ContentEntity | undefined,
    options?: { preferCachedOnTie?: boolean },
): ContentEntity {
    if (!cached) {
        return reply
    }

    const cachedUpdatedAt =
        typeof cached.updated_at === 'number' &&
        Number.isFinite(cached.updated_at)
            ? cached.updated_at
            : 0
    const replyUpdatedAt =
        typeof reply.updated_at === 'number' &&
        Number.isFinite(reply.updated_at)
            ? reply.updated_at
            : 0

    if (cachedUpdatedAt > replyUpdatedAt) {
        return cached
    }
    if (replyUpdatedAt > cachedUpdatedAt) {
        return reply
    }
    return options?.preferCachedOnTie ? cached : reply
}

export function getUrlImportCreditFailureMessage(
    result: EnsureCreditsResult,
): string {
    if (result.reason === 'opened-pricing') {
        return 'You are out of credits. Pricing has been opened so you can add credits and retry.'
    }
    if (result.reason === 'cancelled') {
        return 'You are out of credits. The upgrade was cancelled before new credits became available.'
    }

    return (
        (result.upgradeResult?.status === 'error'
            ? result.upgradeResult.error
            : undefined) ??
        'You are out of credits. The upgrade did not complete or new credits have not synced yet.'
    )
}
