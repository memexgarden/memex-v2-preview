import type { SearchEntitiesFilters } from '@app/common/features/search/types'

export const DEFAULT_SEARCH_LIMIT = 15
export const MEMORY_SEARCH_LIMIT = 30
export const DEEP_SEARCH_RERANK_WINDOW = 60

export const DEFAULT_SEARCH_FILTERS: SearchEntitiesFilters = {
    tag_ids: [],
    timeRange: {},
    contentTypes: [],
    sortBy: undefined,
}
