import { extractYoutubeIdFromUrl } from '@app/common/utils/url-utils/youtube-url'
import type { ViewerResolution } from './page-model'

export function getDocumentRendererKey(resolution: ViewerResolution): string {
    const sourceYoutubeId = extractYoutubeIdFromUrl(
        resolution.resolvedDocument.sourceUrl,
    )

    if (
        (resolution.resolvedDocument.entity.type === 'youtube' ||
            resolution.resolvedDocument.entity.type === 'youtubeShorts') &&
        sourceYoutubeId
    ) {
        return `youtube:${sourceYoutubeId}:${resolution.resolvedDocument.sourceUrl}`
    }

    return resolution.resolvedDocument.entity.id
}
