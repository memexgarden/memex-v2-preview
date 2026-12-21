import type { ContentType } from '@app/common/features/page-interactions/types'
import type { PersistedContentEntityType } from '@app/common/features/content-entity-types/types'
import type { ViewExpression } from '@app/common/features/views/types'

export type { SearchServerTiming } from './performance-types'
export type {
    SearchAnchorGroup,
    SearchIntentConfidence,
    SearchPhraseGroup,
} from './utils'

export type SearchQueryTextMatchMode = 'AND' | 'OR' | 'WEBSEARCH'

export const SEARCH_FILTER_CONTENT_TYPES = [
    'web',
    'substack',
    'pdf',
    'twitter',
    'twitterProfile',
    'instagram',
    'instagramProfile',
    'linkedin',
    'linkedinProfile',
    'linkedinCompany',
    'reddit',
    'youtube',
    'youtubeShorts',
    'youtubeChannel',
    'book',
    'tiktok',
    'rumble',
    'rumbleChannel',
    'image',
    'annotation',
    'chatThread',
] as const satisfies readonly PersistedContentEntityType[]

export interface SearchMediaIntentFilters {
    twitterHasVideo?: boolean
    twitterHasImage?: boolean
}

export type SearchDateBasis = 'saved' | 'published'

export interface SearchEntitiesFilters {
    tag_ids: string[]
    siteDomains?: string[]
    tagMatchStrategy?: 'AND' | 'OR'
    contentTypes: ContentType[]
    contentEntityIds?: string[]
    namedEntityIds?: string[]
    viewIds?: string[]
    scopeExpression?: ViewExpression
    includeUserLibrary?: boolean
    mediaIntent?: SearchMediaIntentFilters
    timeRange: {
        start?: number
        end?: number
    }
    dateBasis?: SearchDateBasis
    sortBy?: 'date-asc' | 'date-desc'
}
