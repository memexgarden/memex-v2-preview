import type { ContentEntity } from '@app/common/features/page-interactions/types'

export interface VideoSummaryGlobalReader {
    getUserId(): string | undefined
    getHighlightColor(): number | undefined
    cacheEntities(entities: ContentEntity[]): void
}
