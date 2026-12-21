import {
    ENRICHMENT_DONE_STATUS,
    extractPrimaryYoutubeVideoEntry,
    updatePrimaryYoutubeVideoEntry,
    type YoutubeVideoLikeContentEntity,
    type YoutubeVideoContentType,
} from './save-content-entity-shared'

import { getPreferredMediaEntries } from './get-preferred-media-entries'
import { getPreferredNumber } from './get-preferred-number'
import { getPreferredString } from './get-preferred-string'
import { getPreferredYoutubePublishedAtForSave } from './get-preferred-youtube-published-at-for-save'
import { needsYoutubeAsyncEnrichment } from './needs-youtube-async-enrichment'

export function buildYoutubeEntityForSave(params: {
    type: YoutubeVideoContentType
    externalId: string
    incomingEntity: Partial<YoutubeVideoLikeContentEntity>
    existingEntity: YoutubeVideoLikeContentEntity | null
    resolvedEntity: Partial<YoutubeVideoLikeContentEntity>
}): Partial<YoutubeVideoLikeContentEntity> & {
    status?: string
} {
    const { type, externalId, incomingEntity, existingEntity, resolvedEntity } =
        params
    const now = Date.now()
    const resolvedTitle = getPreferredString(
        resolvedEntity.title,
        existingEntity?.title,
    )
    if (!resolvedTitle) {
        throw new Error(
            `YouTube metadata missing title for video ${externalId}`,
        )
    }
    const existingPrimaryVideo = extractPrimaryYoutubeVideoEntry(existingEntity)
    const resolvedPrimaryVideo = extractPrimaryYoutubeVideoEntry(resolvedEntity)
    const media = updatePrimaryYoutubeVideoEntry(
        {
            media: getPreferredMediaEntries(
                resolvedEntity.media,
                existingEntity?.media,
            ),
        },
        (currentPrimaryVideo) => ({
            type: 'video',
            ...currentPrimaryVideo,
            ...existingPrimaryVideo,
            ...resolvedPrimaryVideo,
            thumbnail:
                currentPrimaryVideo?.thumbnail != null ||
                existingPrimaryVideo?.thumbnail != null ||
                resolvedPrimaryVideo?.thumbnail != null
                    ? {
                          type: 'image',
                          ...(currentPrimaryVideo?.thumbnail ?? {}),
                          ...(existingPrimaryVideo?.thumbnail ?? {}),
                          ...(resolvedPrimaryVideo?.thumbnail ?? {}),
                      }
                    : undefined,
            transcript:
                resolvedPrimaryVideo?.transcript ??
                existingPrimaryVideo?.transcript ??
                currentPrimaryVideo?.transcript,
            summary:
                resolvedPrimaryVideo?.summary ??
                existingPrimaryVideo?.summary ??
                currentPrimaryVideo?.summary,
            summary_data:
                resolvedPrimaryVideo?.summary_data ??
                existingPrimaryVideo?.summary_data ??
                currentPrimaryVideo?.summary_data,
        }),
    )
    const resolvedPublishedAt = getPreferredYoutubePublishedAtForSave({
        resolvedEntity,
        existingEntity,
    })

    return {
        id: resolvedEntity?.id ?? existingEntity?.id ?? incomingEntity.id ?? '',
        type,
        external_id: externalId,
        title: resolvedTitle,
        description:
            getPreferredString(
                resolvedEntity.description,
                existingEntity?.description,
            ) ?? '',
        ...(resolvedPublishedAt != null
            ? { published_at: resolvedPublishedAt }
            : {}),
        channel_id: getPreferredString(
            resolvedEntity.channel_id,
            existingEntity?.channel_id,
        ),
        channel_title: getPreferredString(
            resolvedEntity.channel_title,
            existingEntity?.channel_title,
        ),
        channel_avatar_path: getPreferredString(
            resolvedEntity.channel_avatar_path,
            existingEntity?.channel_avatar_path,
        ),
        media,
        ...(!needsYoutubeAsyncEnrichment({
            media,
        })
            ? {
                  status: ENRICHMENT_DONE_STATUS,
              }
            : {}),
        created_at:
            getPreferredNumber(
                incomingEntity.created_at,
                resolvedEntity.created_at,
                existingEntity?.created_at,
            ) ?? now,
        updated_at:
            getPreferredNumber(
                incomingEntity.updated_at,
                resolvedEntity.updated_at,
                existingEntity?.updated_at,
            ) ?? now,
    }
}
