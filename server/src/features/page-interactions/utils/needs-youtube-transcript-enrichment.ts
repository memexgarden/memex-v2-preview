import {
    extractPrimaryYoutubeVideoEntry,
    getYoutubePrimaryTranscriptMap,
    type YoutubeVideoLikeContentEntity,
} from './save-content-entity-shared'

import { transcriptRefHasSegments } from '@app/common/features/content-bodies/utils'
import { hasStoredTranscript } from './has-stored-transcript'

export function needsYoutubeTranscriptEnrichment(
    entity: Partial<YoutubeVideoLikeContentEntity>,
): boolean {
    return (
        !hasStoredTranscript(
            getYoutubePrimaryTranscriptMap(entity) as
                | Record<string, unknown>
                | undefined,
        ) &&
        !transcriptRefHasSegments(
            extractPrimaryYoutubeVideoEntry(entity)?.transcript_ref,
        )
    )
}
