import {
    ENRICHMENT_DONE_STATUS,
    type YoutubeVideoLikeContentEntity,
} from './save-content-entity-shared'

import { needsYoutubeAsyncEnrichment } from './needs-youtube-async-enrichment'
import { needsYoutubeMetadataRefresh } from './needs-youtube-metadata-refresh'

export function isIndexedYoutubeEntityForSave(
    entity: Partial<YoutubeVideoLikeContentEntity>,
): boolean {
    return (
        (entity as { status?: unknown }).status === ENRICHMENT_DONE_STATUS ||
        (!needsYoutubeMetadataRefresh(entity) &&
            !needsYoutubeAsyncEnrichment(entity))
    )
}
