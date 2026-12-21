import {
    getYoutubePrimarySummaryMap,
    type YoutubeVideoLikeContentEntity,
} from './save-content-entity-shared'

import { hasStoredSummary } from './has-stored-summary'
import { needsYoutubeTranscriptEnrichment } from './needs-youtube-transcript-enrichment'

export function needsYoutubeAsyncEnrichment(
    entity: Partial<YoutubeVideoLikeContentEntity>,
): boolean {
    return (
        needsYoutubeTranscriptEnrichment(entity) ||
        !hasStoredSummary(
            getYoutubePrimarySummaryMap(entity) as
                | Record<string, unknown>
                | string
                | undefined,
        )
    )
}
