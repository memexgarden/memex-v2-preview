import type { ViewExpression } from '@app/common/features/views/types'
import type {
    ContentEntity,
    TagEntity,
} from '@app/common/features/page-interactions/types'

import type {
    SearchBackgroundRemoteInterface,
    SearchBackgroundContentInput,
} from '@/features/search/logic/types'
import type { SearchContentRawOutput } from '@app/common/features/cloud-functions/services/types'
import type { DemoShadowLogic } from './demo-shadow-logic'

export interface PreviewLibrary {
    entities: ContentEntity[]
    tags: TagEntity[]
    assets: Map<string, string>
}

function matchesScope(item: ContentEntity, scope: ViewExpression): boolean {
    switch (scope.type) {
        case 'group':
            return scope.operator === 'AND'
                ? scope.children.every((child) => matchesScope(item, child))
                : scope.children.some((child) => matchesScope(item, child))
        case 'not':
            return !matchesScope(item, scope.child)
        case 'contentType':
            return item.type === scope.contentType
        case 'tag':
            return item.tag_ids?.includes(scope.tagId) ?? false
        case 'time':
            return (
                (scope.start == null || item.created_at >= scope.start) &&
                (scope.end == null || item.created_at <= scope.end)
            )
        case 'library':
            return true
        default:
            return false
    }
}
export function previewSearch(
    store: DemoShadowLogic,
): Partial<SearchBackgroundRemoteInterface> {
    function search({
        query,
        offset = 0,
        limit = 30,
        contentTypes,
        scopeExpression,
        timeRange,
        sortBy,
        siteDomains,
        tag_ids,
        tagMatchStrategy,
    }: SearchBackgroundContentInput): SearchContentRawOutput {
        const words = query?.toLowerCase().trim().split(/\s+/) ?? []
        const matches = Object.values(store.getState().contentEntities)
            .filter((item) => {
                if (
                    item.type === 'selector' ||
                    item.type === 'chatThread' ||
                    item.type === 'annotation'
                )
                    return false
                if (scopeExpression && !matchesScope(item, scopeExpression))
                    return false
                if (contentTypes?.length && !contentTypes.includes(item.type))
                    return false
                if (timeRange?.start && item.created_at < timeRange.start)
                    return false
                if (timeRange?.end && item.created_at > timeRange.end)
                    return false
                if (
                    siteDomains?.length &&
                    !siteDomains.some((domain) => item.url?.includes(domain))
                )
                    return false
                if (
                    tag_ids?.length &&
                    !(tagMatchStrategy === 'AND'
                        ? tag_ids.every((id) => item.tag_ids?.includes(id))
                        : tag_ids.some((id) => item.tag_ids?.includes(id)))
                )
                    return false
                const text = [
                    item.url,
                    item.type === 'tiktok' ? item.author.nickname : '',
                    ...('text' in item ? [item.text] : []),
                    ...('author_name' in item ? [item.author_name] : []),
                    ...('subreddit_name' in item ? [item.subreddit_name] : []),
                    ...('author_handle' in item ? [item.author_handle] : []),
                    ...('caption' in item ? [item.caption] : []),
                    ...(item.tag_ids ?? []).map(
                        (id) => store.getState().tagEntities[id]?.name,
                    ),
                    'title' in item ? item.title : '',
                    'description' in item ? item.description : '',
                ]
                    .join(' ')
                    .toLowerCase()
                return words.every((word) => text.includes(word))
            })
            .sort((a, b) =>
                sortBy === 'date-asc'
                    ? a.created_at - b.created_at
                    : b.created_at - a.created_at,
            )
        const results = matches.slice(offset, offset + limit)
        if (import.meta.env.MODE === 'benchmark' && offset === 0) {
            performance.mark('dashboard-results-ready')
        }
        return {
            results,
            extraEntities: [],
            referencesByResultId: Object.fromEntries(
                results.map((item) => [
                    item.id,
                    { contentEntityIds: [], tagIds: item.tag_ids ?? [] },
                ]),
            ),
            referencedEntities: [],
            referencedTags: Object.values(store.getState().tagEntities),
            chunkContextsByResultId: {},
            chunkMatchContextsByResultId: {},
            meta: {
                offset,
                limit,
                returnedCount: results.length,
                hasMore: offset + results.length < matches.length,
                rerankApplied: false,
                usageMicrosCharged: 0,
            },
        }
    }
    return {
        searchContent: async (input) => search(input),
        async *streamSearchContent(input) {
            const response = search(input)
            // The grid reserves the tag row until the normal browse events supply its labels.
            yield { type: 'results', ...response, browseDetailsFollow: true }
            yield {
                type: 'browse_tags',
                tags: Object.values(store.getState().tagEntities),
            }
            yield {
                type: 'browse_references',
                referencedEntities: [],
                referencesByResultId: {},
            }
            yield { type: 'complete', meta: response.meta }
        },
        getLatestEntities: async ({ limit, startAfterTime }) =>
            search({ limit, timeRange: { end: startAfterTime } }).results,
        warmUpSearch: async () => {},
        listViews: async () => ({ views: [], tagEntities: [] }),
        enrichSearchResultsRelatedContent: async () => ({
            extraEntities: [],
            referencesByContentEntityId: {},
            annotationEntities: [],
            referencedEntities: [],
            referencedTags: Object.values(store.getState().tagEntities),
            noteEntitiesByResultId: {},
        }),
        loadSearchRelatedAnnotationsForResults: async () => ({
            annotationEntities: [],
            referencedEntities: [],
            referencesByContentEntityId: {},
        }),
        loadSearchExtraEntities: async () => ({
            extraEntities: [],
            referencesByContentEntityId: {},
        }),
        loadSearchAnnotationRelatedEntities: async () => ({
            extraEntities: [],
            referencesByContentEntityId: {},
        }),
        loadSearchResultNotePresence: async () => ({}),
        getWebDomainFilterOptions: async () =>
            Array.from(
                new Set(
                    search({}).results.flatMap((item) =>
                        item.url ? [new URL(item.url).hostname] : [],
                    ),
                ),
            ),
    }
}
