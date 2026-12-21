import type { SearchEntitiesFilters } from '@app/common/features/search/types'
import {
    collectPositiveViewExpressionTagIds,
    type ViewExpression,
} from '@app/common/features/views/types'
import {
    hasViewExpressionQueryNode,
    resolveViewExpressionQueries,
    type QdrantLexicalReader,
} from '../../../utils/qdrant-keyword-match'
import type { QdrantFilter } from '../storage/qdrant-search-storage'
import type { SearchViewKeywordsStorage } from '../storage/search-view-keywords-storage'

function normalizeIds(ids: readonly string[] | undefined): string[] {
    if (!ids?.length) return []
    return [
        ...new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)),
    ]
}

function buildViewQdrantFilter(params: {
    viewOwnerId: string
    ownerLibraryIds: ReadonlySet<string>
    universeIds: readonly string[]
}): QdrantFilter {
    const externalIds = params.universeIds.filter(
        (id) => !params.ownerLibraryIds.has(id),
    )
    if (externalIds.length === 0) {
        return {
            must: [{ key: 'user_ids', match: { value: params.viewOwnerId } }],
        }
    }
    return {
        should: [
            { key: 'user_ids', match: { value: params.viewOwnerId } },
            { key: 'content_id', match: { any: externalIds } },
        ],
    }
}

/**
 * Evaluates a saved view expression against the view's pre-filtered universe
 * (owner library + positive-tag items) using Qdrant for any `query` nodes and
 * `memex_search_view_expression_content_ids` in PostgreSQL for all rules.
 */
export async function resolveViewExpressionContentEntityIds(params: {
    viewId: string
    viewOwnerId: string
    expression: ViewExpression
    viewStorage: SearchViewKeywordsStorage
    qdrant?: QdrantLexicalReader
    ownerLibraryIds?: string[] | Promise<string[]>
    refinementExpression?: ViewExpression
    restrictToContentEntityId?: string
}): Promise<string[]> {
    const { viewStorage } = params
    const positiveTagIds = collectPositiveViewExpressionTagIds(
        params.expression,
    )

    if (params.restrictToContentEntityId != null) {
        const contentEntityId = params.restrictToContentEntityId.trim()
        if (!contentEntityId) return []
        const inUniverse =
            (await viewStorage.isContentEntityInLibrary({
                userId: params.viewOwnerId,
                contentEntityId,
            })) ||
            (await viewStorage.hasAnyContentEntityTag({
                contentEntityId,
                tagIds: positiveTagIds,
            }))
        if (!inUniverse) return []

        const writerUserIds = await viewStorage.listViewWriterUserIds(
            params.viewId,
        )
        const enrichedExpression = await resolveViewExpressionQueries({
            expression: params.expression,
            filter: {
                must: [
                    { key: 'content_id', match: { value: contentEntityId } },
                ],
            },
            qdrant: params.qdrant,
        })
        const effectiveExpression = params.refinementExpression
            ? {
                  type: 'group',
                  operator: 'AND',
                  children: [enrichedExpression, params.refinementExpression],
              }
            : enrichedExpression
        return viewStorage.evaluateViewExpressionContentIds({
            expression: effectiveExpression,
            viewOwnerId: params.viewOwnerId,
            tagUserIds: normalizeIds([params.viewOwnerId, ...writerUserIds]),
            universeContentIds: [contentEntityId],
        })
    }

    const [writerUserIds, ownerLibraryIds, taggedIds] = await Promise.all([
        viewStorage.listViewWriterUserIds(params.viewId),
        params.ownerLibraryIds != null
            ? params.ownerLibraryIds
            : viewStorage.listUserLibraryContentIds(params.viewOwnerId),
        viewStorage.listContentIdsByPositiveTagIds(positiveTagIds),
    ])
    const ownerLibrarySet = new Set(ownerLibraryIds)
    const universeIds = normalizeIds([...ownerLibraryIds, ...taggedIds])
    if (universeIds.length === 0) return []

    const enrichedExpression = await resolveViewExpressionQueries({
        expression: params.expression,
        filter: buildViewQdrantFilter({
            viewOwnerId: params.viewOwnerId,
            ownerLibraryIds: ownerLibrarySet,
            universeIds,
        }),
        qdrant: params.qdrant,
    })
    const effectiveExpression = params.refinementExpression
        ? {
              type: 'group',
              operator: 'AND',
              children: [enrichedExpression, params.refinementExpression],
          }
        : enrichedExpression
    return viewStorage.evaluateViewExpressionContentIds({
        expression: effectiveExpression,
        viewOwnerId: params.viewOwnerId,
        tagUserIds: normalizeIds([params.viewOwnerId, ...writerUserIds]),
        universeContentIds: universeIds,
    })
}

/**
 * Resolves any saved-view keyword (`query`) rules in `filters.viewIds` and
 * `filters.scopeExpression` via Qdrant before passing filters to SQL search
 * RPCs. Views without `query` nodes remain in `filters.viewIds` untouched.
 */
export async function resolveSearchFilterViewKeywords<
    TFilters extends SearchEntitiesFilters,
>(params: {
    userId: string
    filters: TFilters
    viewStorage: SearchViewKeywordsStorage
    qdrant?: QdrantLexicalReader
}): Promise<TFilters> {
    const viewIds = normalizeIds(params.filters.viewIds)
    const scopeHasQuery = hasViewExpressionQueryNode(
        params.filters.scopeExpression,
    )
    if (viewIds.length === 0 && !scopeHasQuery) {
        return params.filters
    }

    let nextFilters: TFilters = params.filters
    const resolvedViewUserIds = new Set<string>([params.userId])

    if (viewIds.length > 0) {
        const { viewStorage } = params
        const views = await viewStorage.listViewsByIds(viewIds)
        const queryViews = views.filter((view) =>
            hasViewExpressionQueryNode(view.expression),
        )

        if (queryViews.length > 0) {
            const nonOwnedQueryViewIds = queryViews
                .filter((view) => view.userId !== params.userId)
                .map((view) => view.id)
            const accessibleSharedViewIds =
                nonOwnedQueryViewIds.length > 0
                    ? await viewStorage.listAccessibleSharedViewIds({
                          userId: params.userId,
                          viewIds: nonOwnedQueryViewIds,
                      })
                    : new Set<string>()

            const ownerLibraryCache = new Map<string, string[]>()
            const getOwnerLibrary = async (ownerId: string) => {
                const cached = ownerLibraryCache.get(ownerId)
                if (cached) return cached
                const loaded =
                    await viewStorage.listUserLibraryContentIds(ownerId)
                ownerLibraryCache.set(ownerId, loaded)
                return loaded
            }

            const queryViewIds = new Set(queryViews.map((view) => view.id))
            const resolvedContentIds: string[] = []

            for (const view of queryViews) {
                const canAccess =
                    view.userId === params.userId ||
                    accessibleSharedViewIds.has(view.id)
                if (!canAccess) continue
                resolvedViewUserIds.add(view.userId)

                const matchedIds = await resolveViewExpressionContentEntityIds({
                    viewId: view.id,
                    viewOwnerId: view.userId,
                    expression: view.expression as ViewExpression,
                    viewStorage,
                    qdrant: params.qdrant,
                    ownerLibraryIds: getOwnerLibrary(view.userId),
                })
                resolvedContentIds.push(...matchedIds)
            }

            const remainingViewIds = viewIds.filter(
                (viewId) => !queryViewIds.has(viewId),
            )
            const mergedContentEntityIds = normalizeIds([
                ...(nextFilters.contentEntityIds ?? []),
                ...resolvedContentIds,
            ])

            nextFilters = {
                ...nextFilters,
                viewIds: remainingViewIds,
                contentEntityIds: mergedContentEntityIds,
                // Preserve SQL's default (`include_user_library = false` when
                // `p_view_ids` was non-empty) so a 0-match keyword view does
                // not silently fall back to the full user library.
                includeUserLibrary: nextFilters.includeUserLibrary ?? false,
            }
        }
    }

    if (scopeHasQuery) {
        const explicitIds = normalizeIds(nextFilters.contentEntityIds)
        const scopeFilter: QdrantFilter =
            nextFilters.includeUserLibrary === false &&
            (nextFilters.viewIds?.length ?? 0) === 0 &&
            explicitIds.length > 0
                ? { must: [{ key: 'content_id', match: { any: explicitIds } }] }
                : resolvedViewUserIds.size > 1
                  ? {
                        should: [
                            {
                                key: 'user_ids',
                                match: { any: [...resolvedViewUserIds] },
                            },
                            ...(explicitIds.length > 0
                                ? [
                                      {
                                          key: 'content_id',
                                          match: { any: explicitIds },
                                      },
                                  ]
                                : []),
                        ],
                    }
                  : explicitIds.length > 0
                    ? {
                          should: [
                              {
                                  key: 'user_ids',
                                  match: { value: params.userId },
                              },
                              {
                                  key: 'content_id',
                                  match: { any: explicitIds },
                              },
                          ],
                      }
                    : {
                          must: [
                              {
                                  key: 'user_ids',
                                  match: { value: params.userId },
                              },
                          ],
                      }

        const resolvedScopeExpression = await resolveViewExpressionQueries({
            expression: nextFilters.scopeExpression,
            filter: scopeFilter,
            qdrant: params.qdrant,
        })
        nextFilters = {
            ...nextFilters,
            scopeExpression: resolvedScopeExpression as ViewExpression,
        }
    }

    return nextFilters
}
