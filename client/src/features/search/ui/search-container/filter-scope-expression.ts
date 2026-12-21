import { ContentType } from '@app/common/features/page-interactions/types'
import { SEARCH_FILTER_CONTENT_TYPES } from '@app/common/features/search/types'
import type { ViewExpression } from '@app/common/features/views/types'
import { DEFAULT_TAG_FILTER_MATCH_MODE } from './tag-filter-match-mode'
import type { TagFilterMatchMode } from './tag-filter-match-mode'
import type { SearchLogicState } from './logic'

export const DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES: ContentType[] = [
    'annotation',
    'chatThread',
]

export function areSearchContentTypeFiltersDefault(params: {
    contentTypes: ContentType[]
    excludedContentTypes: ContentType[]
}): boolean {
    if (params.contentTypes.length > 0) {
        return false
    }

    const defaultExcludedContentTypes = new Set(
        DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES,
    )
    return (
        params.excludedContentTypes.length ===
            defaultExcludedContentTypes.size &&
        params.excludedContentTypes.every((contentType) =>
            defaultExcludedContentTypes.has(contentType),
        )
    )
}

export const getEffectiveContentTypes = (params: {
    contentTypes: ContentType[]
    excludedContentTypes: ContentType[]
}): ContentType[] => {
    if (params.contentTypes.length > 0) {
        return params.contentTypes
    }

    if (params.excludedContentTypes.length === 0) {
        return []
    }

    const excludedContentTypes = new Set(params.excludedContentTypes)
    return (SEARCH_FILTER_CONTENT_TYPES as readonly ContentType[]).filter(
        (contentType) => !excludedContentTypes.has(contentType),
    )
}

export const getEffectiveContentTypesForLocalUiFiltering = (params: {
    contentTypes: ContentType[]
    excludedContentTypes: ContentType[]
}): ContentType[] => {
    if (areSearchContentTypeFiltersDefault(params)) {
        return []
    }

    return getEffectiveContentTypes(params)
}

export const areAllFilterableContentTypesExcluded = (
    excludedContentTypes: ContentType[],
): boolean =>
    excludedContentTypes.length > 0 &&
    SEARCH_FILTER_CONTENT_TYPES.every((contentType) =>
        excludedContentTypes.includes(contentType as ContentType),
    )

const buildContentTypeExpression = (
    contentTypes: ContentType[],
): ViewExpression | null => {
    if (contentTypes.length === 0) {
        return null
    }

    const children = contentTypes.map(
        (contentType): ViewExpression => ({
            type: 'contentType',
            contentType,
        }),
    )

    return children.length === 1
        ? children[0]
        : { type: 'group', operator: 'OR', children }
}

const buildTagFilterExpression = (
    tagIds: string[],
    mode: TagFilterMatchMode,
): ViewExpression | null => {
    if (tagIds.length === 0) {
        return null
    }

    const children = tagIds.map(
        (tagId): ViewExpression => ({
            type: 'tag',
            tagId,
        }),
    )

    const positiveExpression: ViewExpression =
        children.length === 1
            ? children[0]
            : {
                  type: 'group',
                  operator: mode === 'all' || mode === 'notAll' ? 'AND' : 'OR',
                  children,
              }

    return mode === 'notAll' || mode === 'notAny'
        ? { type: 'not', child: positiveExpression }
        : positiveExpression
}

export const buildSearchFilterScopeExpression = (params: {
    selectedTagIds: string[]
    tagFilterMode?: TagFilterMatchMode
    contentTypes: ContentType[]
    excludedContentTypes: ContentType[]
    startDate?: number
    endDate?: number
}): ViewExpression | undefined => {
    const children: ViewExpression[] = []

    const tagFilterExpression = buildTagFilterExpression(
        params.selectedTagIds,
        params.tagFilterMode ?? DEFAULT_TAG_FILTER_MATCH_MODE,
    )
    if (tagFilterExpression) {
        children.push(tagFilterExpression)
    }

    const includedContentTypeExpression = buildContentTypeExpression(
        params.contentTypes,
    )
    if (includedContentTypeExpression) {
        children.push(includedContentTypeExpression)
    }

    const excludedContentTypeExpression = buildContentTypeExpression(
        params.excludedContentTypes,
    )
    if (excludedContentTypeExpression) {
        children.push({
            type: 'not',
            child: excludedContentTypeExpression,
        })
    }

    if (params.startDate != null || params.endDate != null) {
        children.push({
            type: 'time',
            field: 'contentCreatedAt',
            start: params.startDate,
            end: params.endDate,
        })
    }

    return children.length === 0
        ? undefined
        : children.length === 1
          ? children[0]
          : { type: 'group', operator: 'AND', children }
}

export const buildPostViewFilterScopeExpression = (
    state: Pick<
        SearchLogicState,
        | 'selectedViewScope'
        | 'selectedTagIds'
        | 'tagFilterMode'
        | 'contentTypes'
        | 'excludedContentTypes'
        | 'startDate'
        | 'endDate'
    >,
): ViewExpression | undefined => {
    const viewScope = state.selectedViewScope
    if (!viewScope) {
        return buildSearchFilterScopeExpression({
            ...state,
            startDate: undefined,
            endDate: undefined,
        })
    }

    const viewTagIds = new Set(viewScope.tagIds)
    const viewContentTypes = new Set(viewScope.contentTypes)
    const viewExcludedContentTypes = new Set(viewScope.excludedContentTypes)
    return buildSearchFilterScopeExpression({
        selectedTagIds: state.selectedTagIds.filter(
            (tagId) => !viewTagIds.has(tagId),
        ),
        tagFilterMode: state.tagFilterMode,
        contentTypes: state.contentTypes.filter(
            (contentType) => !viewContentTypes.has(contentType),
        ),
        excludedContentTypes: state.excludedContentTypes.filter(
            (contentType) => !viewExcludedContentTypes.has(contentType),
        ),
        startDate: undefined,
        endDate: undefined,
    })
}
