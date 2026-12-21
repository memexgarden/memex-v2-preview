import { recordDashboardSearchActivity } from '../utils/dashboard-search-warm-up'
import type { TaskState } from '@app/common/features/core/logic/logic'
import type { CommonAppDependencies } from '@/setup/types'
import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import {
    DEFAULT_SEARCH_FILTERS,
    DEFAULT_SEARCH_LIMIT,
} from '@app/common/features/search/logic/constants'
import { getSearchResultPageSize } from '@app/common/features/search/utils'
import { SearchEntitiesFilters } from '@app/common/features/search/types'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import { hydrateCompactTagEntities } from '@app/common/features/page-interactions/utils/compact-tag'
import type {
    NamedEntityFeedbackType,
    NamedEntityFilterCursor,
} from '@app/common/features/named-entities/types'
import type {
    SearchBackgroundContentInput,
    SearchBackgroundRemoteInterface,
    SearchRelatedEntitiesForResults,
    SearchRelatedAnnotationsForResults,
    SearchResultsRelatedContent,
    SearchResultNotePresenceResult,
} from '../logic/types'
import { LogicWithRPC } from '../../web-extension-rpc/stateful-logic/logic'
import type {
    SearchContentInput,
    SearchContentRawOutput,
    SearchChunkContextsByResultId,
    SearchChunkMatchContextsByResultId,
    SearchResultEntity,
    SearchStreamEvent,
} from '@app/common/features/cloud-functions/services/types'
import type {
    CreateViewInput,
    CreateViewOutput,
    DeleteSharedViewLinkInput,
    DeleteSharedViewLinkOutput,
    DeleteViewInput,
    DeleteViewOutput,
    GetViewInput,
    GetViewOutput,
    JoinViewInput,
    JoinViewOutput,
    ListViewsInput,
    ListViewsOutput,
    ShareViewInput,
    ShareViewOutput,
    UpdateViewInput,
    UpdateViewOutput,
} from '@app/common/features/views/types'
import type {
    ClaimSharedResourceInviteInput,
    ClaimSharedResourceInviteOutput,
    CreateSharedLibraryEntryInviteInput,
    CreateSharedLibraryEntryInviteOutput,
    EnsureSharedLibraryEntryLinkInput,
    EnsureSharedLibraryEntryLinkOutput,
    CreateSharedSearchScopeInput,
    CreateSharedSearchScopeOutput,
    DeleteSharedResourceGrantInput,
    DeleteSharedResourceGrantOutput,
    DeleteSharedLibraryEntryLinkInput,
    DeleteSharedLibraryEntryLinkOutput,
    DeleteSharedSearchLinkInput,
    DeleteSharedSearchLinkOutput,
    DeleteVisitedSharedSearchLinkInput,
    DeleteVisitedSharedSearchLinkOutput,
    UpdateSharedSearchLinkMetadataInput,
    UpdateSharedSearchLinkMetadataOutput,
    UpdateVisitedSharedSearchLinkAliasInput,
    UpdateVisitedSharedSearchLinkAliasOutput,
    ExecuteSharedSearchInput,
    ExecuteSharedSearchOutput,
    GetSharedResourceInput,
    GetSharedResourceOutput,
    GetSharedSearchScopeInput,
    GetSharedSearchScopeOutput,
    ListSharedLibraryEntryLinksInput,
    ListSharedLibraryEntryLinksOutput,
    ListSharedNoteSourcesForContentInput,
    ListSharedNoteSourcesForContentOutput,
    ListSharedResourceGrantsInput,
    ListSharedResourceGrantsOutput,
    ListSharedSearchLinksInput,
    ListSharedSearchLinksOutput,
    ListVisitedSharedSearchLinksInput,
    ListVisitedSharedSearchLinksOutput,
    ResolveSharedInviteInput,
    ResolveSharedInviteOutput,
    UpdateSharedLibraryEntryLinkMetadataInput,
    UpdateSharedLibraryEntryLinkMetadataOutput,
    UpdateSharedLibraryEntryLinkPermissionInput,
    UpdateSharedLibraryEntryLinkPermissionOutput,
} from '@app/common/features/sharing/types'
import {
    buildSearchResultProjection,
    buildSearchMeta,
    PreparedSearchStreamLogic,
    SearchRequestPreparationLogic,
    type PreparedSearchRequest,
} from '@app/common/features/search/logic'
import { SearchResultsRelatedContentLogic } from './search-results-related-content-logic'
import {
    buildStreamSearchFunctionInput,
    isDirectAuthenticatedLexicalSearch,
    isDirectClientSearch,
    shouldPrepareStreamSearchOnClient,
    withExperimentalCoverageRanking,
} from '../utils/stream-search-request'

function getChunkContextsFromStreamResults(
    results: SearchResultEntity[],
): SearchChunkContextsByResultId {
    return Object.fromEntries(
        results.flatMap((result) =>
            result.searchChunkMatches?.[0]
                ? [[result.id, result.searchChunkMatches[0]]]
                : result.searchChunkContext
                  ? [[result.id, result.searchChunkContext]]
                  : [],
        ),
    )
}

function getChunkMatchContextsFromStreamResults(
    results: SearchResultEntity[],
): SearchChunkMatchContextsByResultId {
    return Object.fromEntries(
        results.flatMap((result) =>
            result.searchChunkMatches?.length
                ? [[result.id, result.searchChunkMatches]]
                : [],
        ),
    )
}

export interface SearchLogicState {
    loadState: TaskState
    initializeAuthState: TaskState
    initializeAuthError: string | null
}

export interface Dependencies extends CommonAppDependencies {
    services: CommonAppDependencies['services'] & {
        logger: LoggerServiceInterface
    }
    getExperimentalCoverageRankingEnabled?: () => Promise<boolean>
}

export class SearchLogic extends LogicWithRPC<
    Dependencies,
    SearchLogicState,
    void,
    SearchBackgroundRemoteInterface
> {
    private unsubscribeFromAuthState: (() => void) | null = null
    private warmUpSearchPromise: Promise<void> | null = null

    remoteInterface: SearchBackgroundRemoteInterface = {
        searchContent: this.searchContent,
        createSharedSearchScope: this.createSharedSearchScope,
        ensureSharedLibraryEntryLink: this.ensureSharedLibraryEntryLink,
        createSharedLibraryEntryInvite: this.createSharedLibraryEntryInvite,
        claimSharedResourceInvite: this.claimSharedResourceInvite,
        resolveSharedInvite: this.resolveSharedInvite,
        executeSharedSearch: this.executeSharedSearch,
        getSharedResource: this.getSharedResource,
        getSharedSearchScope: this.getSharedSearchScope,
        listSharedLibraryEntryLinks: this.listSharedLibraryEntryLinks,
        listSharedNoteSourcesForContent: this.listSharedNoteSourcesForContent,
        listSharedResourceGrants: this.listSharedResourceGrants,
        listSharedSearchLinks: this.listSharedSearchLinks,
        listVisitedSharedSearchLinks: this.listVisitedSharedSearchLinks,
        deleteSharedLibraryEntryLink: this.deleteSharedLibraryEntryLink,
        deleteSharedResourceGrant: this.deleteSharedResourceGrant,
        deleteSharedSearchLink: this.deleteSharedSearchLink,
        updateSharedLibraryEntryLinkMetadata:
            this.updateSharedLibraryEntryLinkMetadata,
        updateSharedLibraryEntryLinkPermission:
            this.updateSharedLibraryEntryLinkPermission,
        updateSharedSearchLinkMetadata: this.updateSharedSearchLinkMetadata,
        deleteVisitedSharedSearchLink: this.deleteVisitedSharedSearchLink,
        updateVisitedSharedSearchLinkAlias:
            this.updateVisitedSharedSearchLinkAlias,
        createView: this.createView,
        updateView: this.updateView,
        deleteView: this.deleteView,
        getView: this.getView,
        joinView: this.joinView,
        listViews: this.listViews,
        shareView: this.shareView,
        deleteSharedViewLink: this.deleteSharedViewLink,
        streamSearchContent: this.streamSearchContent,
        warmUpSearch: this.warmUpSearch,
        enrichSearchResultsRelatedContent:
            this.enrichSearchResultsRelatedContent,
        getNamedEntityFilterOptions: this.getNamedEntityFilterOptions,
        getWebDomainFilterOptions: this.getWebDomainFilterOptions,
        submitNamedEntityFeedback: this.submitNamedEntityFeedback,
        loadSearchRelatedAnnotationsForResults:
            this.loadSearchRelatedAnnotationsForResults,
        loadSearchResultNotePresence: this.loadSearchResultNotePresence,
        loadSearchAnnotationRelatedEntities:
            this.loadSearchAnnotationRelatedEntities,
        loadSearchExtraEntities: this.loadSearchExtraEntities,
        getNonPrivateContentEntitiesByIds:
            this.getNonPrivateContentEntitiesByIds,
        getLatestEntities: this.getLatestEntities,
        events: this.events,
    }

    constructor(deps: Dependencies) {
        super({
            deps,
            initialState: {
                loadState: 'pristine',
                initializeAuthState: 'pristine',
                initializeAuthError: null,
            },
        })
    }

    protected async onInitialize() {
        if (!this.unsubscribeFromAuthState) {
            this.unsubscribeFromAuthState =
                this.deps.services.auth.onAuthStateChanged((nextUser) => {
                    if (!nextUser || this.signal.aborted) {
                        return
                    }
                    this.unsubscribeFromAuthState?.()
                    this.unsubscribeFromAuthState = null
                    this.setState({ loadState: 'success' })
                })
        }
        await this.executeTask('initializeAuth', async () => {
            try {
                const user = await this.deps.services.auth.getCurrentUser()
                if (!user || this.signal.aborted) {
                    return
                }

                this.unsubscribeFromAuthState?.()
                this.unsubscribeFromAuthState = null
                this.setState({ loadState: 'success' })
            } catch (error) {
                if (this.signal.aborted) {
                    return
                }
                this.deps.services.logger.error(
                    'Failed to initialize search auth state',
                    { error },
                )
                this.setState({ loadState: 'error' })
                throw error
            }
        })
    }

    protected async onCleanup() {
        this.unsubscribeFromAuthState?.()
        this.unsubscribeFromAuthState = null
    }

    async getLatestEntities(params: {
        limit?: number
        startAfterTime?: number
        filters?: SearchEntitiesFilters
        twitterBotDashboardTid?: string
        demoSlug?: string
    }): Promise<ContentEntity[]> {
        const user = await this.deps.services.auth.getCurrentUser()
        const twitterBotDashboardTid =
            params.twitterBotDashboardTid?.trim() || undefined
        const demoSlug = params.demoSlug?.trim() || undefined

        if (!user && !twitterBotDashboardTid && !demoSlug) {
            return []
        }

        const filters = params.filters ?? DEFAULT_SEARCH_FILTERS
        const timeRange = { ...filters.timeRange }

        // Keep cursor pagination semantics: fetch entities strictly older than
        // the cursor timestamp to avoid duplicates across pages.
        if (params.startAfterTime != null) {
            const cursorEndTime = params.startAfterTime - 1
            timeRange.end =
                timeRange.end != null
                    ? Math.min(timeRange.end, cursorEndTime)
                    : cursorEndTime
        }

        const { results } = await this.searchContent({
            tag_ids: filters.tag_ids,
            tagMatchStrategy: filters.tagMatchStrategy,
            contentTypes: filters.contentTypes,
            siteDomains: filters.siteDomains,
            contentEntityIds: filters.contentEntityIds,
            namedEntityIds: filters.namedEntityIds,
            timeRange,
            dateBasis: filters.dateBasis,
            sortBy: filters.sortBy,
            limit: params.limit ?? DEFAULT_SEARCH_LIMIT,
            offset: 0,
            twitterBotDashboardTid,
            demoSlug,
        })

        return results
    }

    async loadSearchExtraEntities(params: {
        results: ContentEntity[]
    }): Promise<SearchRelatedEntitiesForResults> {
        const relatedContent =
            await this.enrichSearchResultsRelatedContent(params)

        return {
            extraEntities: relatedContent.extraEntities,
            referencesByContentEntityId:
                relatedContent.referencesByContentEntityId,
        }
    }

    async enrichSearchResultsRelatedContent(params: {
        results: ContentEntity[]
        includeTags?: boolean
        includeNotes?: boolean
        includeNamedEntities?: boolean
    }): Promise<SearchResultsRelatedContent> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user || params.results.length === 0) {
            return {
                extraEntities: [],
                referencesByContentEntityId: {},
                annotationEntities: [],
                referencedEntities: [],
                referencedTags: [],
                noteEntitiesByResultId: {},
                namedEntitiesByResultId: {},
            }
        }

        return new SearchResultsRelatedContentLogic({
            loadSearchRelatedAnnotationsForResults: (requestParams) =>
                this.deps.storage.pageInteractions.loadSearchRelatedAnnotationsForResults(
                    requestParams,
                    {
                        projection: buildSearchResultProjection({}),
                    },
                ),
            getReferencesForUserLibraryEntry: (userId, userLibraryId) =>
                this.deps.storage.pageInteractions.getReferencesForUserLibraryEntry(
                    userId,
                    userLibraryId,
                ),
            getReferencedContentForUserLibraryEntry: (userId, userLibraryId) =>
                this.deps.storage.pageInteractions.getReferencedContentForUserLibraryEntry(
                    userId,
                    userLibraryId,
                ),
            getContentEntitiesByIds: (ids, options) =>
                this.deps.storage.pageInteractions.getContentEntitiesByIds(
                    ids,
                    options,
                ),
            getDirectContentEntitiesByIds: (ids, options) =>
                this.deps.storage.pageInteractions.getDirectContentEntitiesByIds(
                    ids,
                    options,
                ),
            getNamedEntityAssociationsForContent: (requestParams) =>
                this.deps.storage.pageInteractions.getNamedEntityAssociationsForContent(
                    requestParams,
                ),
        }).enrichSearchResultsRelatedContent({
            userId: user.uid,
            results: params.results,
            includeTags: params.includeTags,
            includeNotes: params.includeNotes,
            includeNamedEntities: params.includeNamedEntities,
        })
    }

    async getNamedEntityFilterOptions(params: {
        query?: string
        limit?: number
        cursor?: NamedEntityFilterCursor
    }) {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            return { options: [], hasMore: false }
        }
        return this.deps.services.cloudFunctions.callFunction(
            'search-named-entity-filter-options',
            {
                query: params.query,
                limit: params.limit,
                cursor: params.cursor,
            },
        )
    }

    async getWebDomainFilterOptions(params: {
        query?: string
        limit?: number
        offset?: number
    }) {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            return []
        }
        return this.deps.storage.pageInteractions.getWebDomainFilterOptions({
            user_id: user.uid,
            query: params.query,
            limit: params.limit,
            offset: params.offset,
        })
    }

    async submitNamedEntityFeedback(params: {
        contentEntityId: string
        namedEntityId: string
        feedbackType: NamedEntityFeedbackType
        details?: string
    }): Promise<void> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User not authenticated')
        }
        await this.deps.storage.pageInteractions.submitNamedEntityFeedback({
            user_id: user.uid,
            ...params,
        })
    }

    async loadSearchRelatedAnnotationsForResults(params: {
        results: ContentEntity[]
    }): Promise<SearchRelatedAnnotationsForResults> {
        const relatedContent = await this.enrichSearchResultsRelatedContent({
            ...params,
            includeNotes: true,
        })

        return {
            annotationEntities: relatedContent.annotationEntities,
            referencedEntities: relatedContent.referencedEntities,
            referencesByContentEntityId:
                relatedContent.referencesByContentEntityId,
        }
    }

    async loadSearchResultNotePresence(params: {
        results: ContentEntity[]
    }): Promise<SearchResultNotePresenceResult> {
        if (
            this.deps.services.auth == null ||
            typeof this.deps.services.auth.getCurrentUser !== 'function'
        ) {
            return {}
        }

        const user = await this.deps.services.auth.getCurrentUser()
        if (!user || params.results.length === 0) {
            return {}
        }

        return this.deps.storage.pageInteractions.loadSearchResultNotePresence({
            results: params.results,
            user_id: user.uid,
        })
    }

    async getNonPrivateContentEntitiesByIds(params: {
        ids: string[]
    }): Promise<ContentEntity[]> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user || params.ids.length === 0) {
            return []
        }

        return this.deps.storage.pageInteractions.getNonPrivateContentEntitiesByIds(
            params.ids,
            {
                user_id: user.uid,
            },
        )
    }

    async loadSearchAnnotationRelatedEntities(params: {
        results: ContentEntity[]
    }): Promise<SearchRelatedEntitiesForResults> {
        const relatedContent =
            await this.enrichSearchResultsRelatedContent(params)

        return {
            extraEntities: relatedContent.extraEntities,
            referencesByContentEntityId:
                relatedContent.referencesByContentEntityId,
        }
    }

    private async resolveExperimentalCoverageRankingInput(
        params: SearchBackgroundContentInput,
    ): Promise<SearchBackgroundContentInput> {
        return withExperimentalCoverageRanking(
            params,
            async () =>
                (await this.deps.getExperimentalCoverageRankingEnabled?.()) ===
                true,
        )
    }

    /**
     * Runs content search in the requested mode, including lexical-only and
     * combined full-text and vector search.
     */
    async searchContent(
        params: SearchBackgroundContentInput,
    ): Promise<SearchContentRawOutput> {
        const resolvedParams =
            await this.resolveExperimentalCoverageRankingInput(params)
        const user = await this.deps.services.auth.getCurrentUser()
        if (
            this.shouldUseAnonymousDashboardStreamSearch(resolvedParams, user)
        ) {
            return this.collectStreamedSearchContent(resolvedParams)
        }
        if (isDirectAuthenticatedLexicalSearch(resolvedParams, user)) {
            return this.collectStreamedSearchContent(resolvedParams)
        }

        const response = (await this.deps.services.cloudFunctions.callFunction(
            'search',
            {
                query: params.query,
                searchSessionId: params.searchSessionId,
                searchMode: params.searchMode,
                enableExperimentalCoverageRanking:
                    resolvedParams.enableExperimentalCoverageRanking,
                rewriteQuery: params.rewriteQuery,
                forceFullQueryProcessing: params.forceFullQueryProcessing,
                debugSearchRetrieval: params.debugSearchRetrieval,
                raw: true,
                enableRerank: params.enableRerank,
                rerankWindow: params.rerankWindow,
                includeFields: params.includeFields,
                excludeFields: params.excludeFields,
                tag: params.tag,
                tagMatchStrategy: params.tagMatchStrategy,
                dateFrom: params.dateFrom,
                dateTo: params.dateTo,
                tag_ids: params.tag_ids,
                contentTypes: params.contentTypes,
                siteDomains: params.siteDomains,
                contentEntityIds: params.contentEntityIds,
                namedEntityIds: params.namedEntityIds,
                viewIds: params.viewIds,
                scopeExpression: params.scopeExpression,
                includeUserLibrary: params.includeUserLibrary,
                timeRange: params.timeRange,
                dateBasis: params.dateBasis,
                sortBy: params.sortBy,
                offset: params.offset,
                limit: params.limit,
                relevanceThreshold: params.relevanceThreshold,
                includeNotes: params.includeNotes,
                includeChunkContext: params.includeChunkContext,
                twitterBotDashboardTid: params.twitterBotDashboardTid,
                demoSlug: params.demoSlug,
                publicToken: params.publicToken,
            },
            {
                skipJwtCheck: params.demoSlug != null,
            },
        )) as SearchContentRawOutput

        if (response.error) {
            if (
                params.enableRerank &&
                response.errorCode === 'INSUFFICIENT_CREDITS'
            ) {
                return this.searchContent({
                    ...params,
                    enableRerank: false,
                    rerankWindow: undefined,
                })
            }
            throw new Error(response.error)
        }

        return {
            results: response.results || [],
            extraEntities: response.extraEntities || [],
            referencesByResultId: response.referencesByResultId || {},
            referencedEntities: response.referencedEntities || [],
            referencedTags: hydrateCompactTagEntities(
                response.referencedTags,
                user?.uid,
            ),
            chunkContextsByResultId: response.chunkContextsByResultId || {},
            chunkMatchContextsByResultId:
                response.chunkMatchContextsByResultId || {},
            meta: response.meta,
            upgradeOptions: response.upgradeOptions,
        }
    }

    async createSharedSearchScope(
        params: CreateSharedSearchScopeInput,
    ): Promise<CreateSharedSearchScopeOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'create-shared-search-scope',
            params,
        )
    }

    async ensureSharedLibraryEntryLink(
        params: EnsureSharedLibraryEntryLinkInput,
    ): Promise<EnsureSharedLibraryEntryLinkOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'ensure-shared-library-entry-link',
            params,
        )
    }

    async createSharedLibraryEntryInvite(
        params: CreateSharedLibraryEntryInviteInput,
    ): Promise<CreateSharedLibraryEntryInviteOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'create-shared-library-entry-invite',
            params,
        )
    }

    async claimSharedResourceInvite(
        params: ClaimSharedResourceInviteInput,
    ): Promise<ClaimSharedResourceInviteOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'claim-shared-resource-invite',
            params,
        )
    }

    async resolveSharedInvite(
        params: ResolveSharedInviteInput,
    ): Promise<ResolveSharedInviteOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'resolve-shared-invite',
            params,
        )
    }

    async getSharedResource(
        params: GetSharedResourceInput,
    ): Promise<GetSharedResourceOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'get-shared-resource',
            params,
        )
    }

    async executeSharedSearch(
        params: ExecuteSharedSearchInput,
    ): Promise<ExecuteSharedSearchOutput> {
        const [user, response] = await Promise.all([
            this.deps.services.auth.getCurrentUser(),
            this.deps.services.cloudFunctions.callFunction(
                'execute-shared-search',
                params,
            ),
        ])
        return {
            ...response,
            referencedTags: hydrateCompactTagEntities(
                response.referencedTags,
                user?.uid,
            ),
        }
    }

    async getSharedSearchScope(
        params: GetSharedSearchScopeInput,
    ): Promise<GetSharedSearchScopeOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'get-shared-search-scope',
            params,
        )
    }

    async listSharedSearchLinks(
        params: ListSharedSearchLinksInput,
    ): Promise<ListSharedSearchLinksOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'list-shared-search-links',
            params,
        )
    }

    async listSharedLibraryEntryLinks(
        params: ListSharedLibraryEntryLinksInput,
    ): Promise<ListSharedLibraryEntryLinksOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'list-shared-library-entry-links',
            params,
        )
    }

    async listSharedNoteSourcesForContent(
        params: ListSharedNoteSourcesForContentInput,
    ): Promise<ListSharedNoteSourcesForContentOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'list-shared-note-sources-for-content',
            params,
        )
    }

    async listSharedResourceGrants(
        params: ListSharedResourceGrantsInput,
    ): Promise<ListSharedResourceGrantsOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'list-shared-resource-grants',
            params,
        )
    }

    async listVisitedSharedSearchLinks(
        params: ListVisitedSharedSearchLinksInput,
    ): Promise<ListVisitedSharedSearchLinksOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'list-visited-shared-search-links',
            params,
            { captureError: true },
        )
    }

    async deleteSharedSearchLink(
        params: DeleteSharedSearchLinkInput,
    ): Promise<DeleteSharedSearchLinkOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'delete-shared-search-link',
            params,
        )
    }

    async deleteSharedLibraryEntryLink(
        params: DeleteSharedLibraryEntryLinkInput,
    ): Promise<DeleteSharedLibraryEntryLinkOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'delete-shared-library-entry-link',
            params,
        )
    }

    async deleteSharedResourceGrant(
        params: DeleteSharedResourceGrantInput,
    ): Promise<DeleteSharedResourceGrantOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'delete-shared-resource-grant',
            params,
        )
    }

    async updateSharedSearchLinkMetadata(
        params: UpdateSharedSearchLinkMetadataInput,
    ): Promise<UpdateSharedSearchLinkMetadataOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'update-shared-search-link-metadata',
            params,
        )
    }

    async updateSharedLibraryEntryLinkMetadata(
        params: UpdateSharedLibraryEntryLinkMetadataInput,
    ): Promise<UpdateSharedLibraryEntryLinkMetadataOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'update-shared-library-entry-link-metadata',
            params,
        )
    }

    async updateSharedLibraryEntryLinkPermission(
        params: UpdateSharedLibraryEntryLinkPermissionInput,
    ): Promise<UpdateSharedLibraryEntryLinkPermissionOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'update-shared-library-entry-link-permission',
            params,
        )
    }

    async deleteVisitedSharedSearchLink(
        params: DeleteVisitedSharedSearchLinkInput,
    ): Promise<DeleteVisitedSharedSearchLinkOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'delete-visited-shared-search-link',
            params,
        )
    }

    async updateVisitedSharedSearchLinkAlias(
        params: UpdateVisitedSharedSearchLinkAliasInput,
    ): Promise<UpdateVisitedSharedSearchLinkAliasOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'update-visited-shared-search-link-alias',
            params,
        )
    }

    async createView(params: CreateViewInput): Promise<CreateViewOutput> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }
        return this.deps.storage.views.createView(user.uid, params)
    }

    async updateView(params: UpdateViewInput): Promise<UpdateViewOutput> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }
        return this.deps.storage.views.updateView(user.uid, params)
    }

    async deleteView(params: DeleteViewInput): Promise<DeleteViewOutput> {
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            throw new Error('User is not authenticated')
        }
        return this.deps.storage.views.deleteView(user.uid, params)
    }

    async getView(params: GetViewInput): Promise<GetViewOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'get-view',
            params,
            {
                skipJwtCheck: true,
            },
        )
    }

    async joinView(params: JoinViewInput): Promise<JoinViewOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'join-view',
            params,
        )
    }

    async listViews(params: ListViewsInput): Promise<ListViewsOutput> {
        void params
        const user = await this.deps.services.auth.getCurrentUser()
        if (!user) {
            return { views: [], tagEntities: [] }
        }
        return this.deps.storage.views.listViews(user.uid)
    }

    async shareView(params: ShareViewInput): Promise<ShareViewOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'share-view',
            params,
        )
    }

    async deleteSharedViewLink(
        params: DeleteSharedViewLinkInput,
    ): Promise<DeleteSharedViewLinkOutput> {
        return this.deps.services.cloudFunctions.callFunction(
            'delete-shared-view-link',
            params,
        )
    }

    private shouldUseAnonymousDashboardStreamSearch(
        params: SearchBackgroundContentInput,
        user: { uid: string } | null,
    ): boolean {
        return (
            !user &&
            Boolean(
                params.twitterBotDashboardTid?.trim() ||
                params.publicToken?.trim(),
            )
        )
    }

    private async collectStreamedSearchContent(
        params: SearchBackgroundContentInput,
    ): Promise<SearchContentRawOutput> {
        let results: SearchResultEntity[] = []
        let meta: SearchContentRawOutput['meta'] | undefined
        let referencesByResultId: SearchContentRawOutput['referencesByResultId'] =
            {}
        let referencedEntities: SearchContentRawOutput['referencedEntities'] =
            []
        let referencedTags: SearchContentRawOutput['referencedTags'] = []
        let chunkContextsByResultId: SearchContentRawOutput['chunkContextsByResultId'] =
            {}
        let chunkMatchContextsByResultId: SearchContentRawOutput['chunkMatchContextsByResultId'] =
            {}

        for await (const event of this.streamSearchContent(params)) {
            if (event.type === 'results') {
                results = event.results
                referencesByResultId = event.referencesByResultId || {}
                referencedEntities = event.referencedEntities || []
                referencedTags = event.referencedTags || []
                chunkContextsByResultId =
                    event.chunkContextsByResultId ??
                    getChunkContextsFromStreamResults(event.results)
                chunkMatchContextsByResultId =
                    event.chunkMatchContextsByResultId ??
                    getChunkMatchContextsFromStreamResults(event.results)
                continue
            }

            if (event.type === 'browse_tags') {
                referencedTags = event.tags
                continue
            }
            if (event.type === 'browse_references') {
                referencedEntities = event.referencedEntities
                referencesByResultId = event.referencesByResultId
                continue
            }
            if (
                event.type === 'browse_detail_error' &&
                event.detail !== 'note_presence'
            ) {
                throw new Error(
                    `Could not load library card details (${event.detail})`,
                )
            }
            if (event.type === 'chunk_contexts') {
                const incomingMatchContexts = event.chunkMatchContextsByResultId
                const incomingChunkContexts = event.chunkContextsByResultId
                if (incomingMatchContexts) {
                    const nextMatchContexts = {
                        ...chunkMatchContextsByResultId,
                    }
                    const nextChunkContexts = { ...chunkContextsByResultId }
                    for (const [resultId, matches] of Object.entries(
                        incomingMatchContexts,
                    )) {
                        if (matches == null) {
                            continue
                        }
                        nextMatchContexts[resultId] = matches
                        if (
                            incomingChunkContexts?.[resultId] == null &&
                            matches[0] != null
                        ) {
                            nextChunkContexts[resultId] = matches[0]
                        }
                    }
                    chunkMatchContextsByResultId = nextMatchContexts
                    chunkContextsByResultId = nextChunkContexts
                }
                if (incomingChunkContexts) {
                    const nextChunkContexts = { ...chunkContextsByResultId }
                    for (const [resultId, context] of Object.entries(
                        incomingChunkContexts,
                    )) {
                        if (context != null) {
                            nextChunkContexts[resultId] = context
                        }
                    }
                    chunkContextsByResultId = nextChunkContexts
                }
                if (incomingMatchContexts || incomingChunkContexts) {
                    results = results.map((result) => {
                        const nextChunkMatches =
                            incomingMatchContexts?.[result.id]
                        const nextChunkContext =
                            incomingChunkContexts?.[result.id] ??
                            nextChunkMatches?.[0]
                        if (
                            nextChunkMatches == null &&
                            nextChunkContext == null
                        ) {
                            return result
                        }
                        return {
                            ...result,
                            ...(nextChunkContext != null
                                ? { searchChunkContext: nextChunkContext }
                                : {}),
                            ...(nextChunkMatches != null
                                ? { searchChunkMatches: nextChunkMatches }
                                : {}),
                        }
                    })
                }
                continue
            }

            if (event.type === 'complete') {
                meta = event.meta
            }
        }

        return {
            results,
            extraEntities: [],
            referencesByResultId,
            referencedEntities,
            referencedTags,
            chunkContextsByResultId,
            chunkMatchContextsByResultId,
            meta:
                meta ??
                buildSearchMeta({
                    offset: params.offset ?? 0,
                    limit:
                        params.limit ?? getSearchResultPageSize(params.query),
                    returnedCount: results.length,
                }),
        }
    }

    async *streamSearchContent(
        params: SearchBackgroundContentInput,
    ): AsyncIterableIterator<SearchStreamEvent> {
        const signal = this.rpcSignal
        const resolvedParams =
            await this.resolveExperimentalCoverageRankingInput(params)
        if (signal.aborted) {
            return
        }
        const user = await this.deps.services.auth.getCurrentUser()
        if (signal.aborted) {
            return
        }
        if (user && shouldPrepareStreamSearchOnClient(resolvedParams, user)) {
            const prepared = await new SearchRequestPreparationLogic({
                userId: user.uid,
                getTagIdsByName: (resolvedUserId, tagNames) =>
                    this.deps.storage.pageInteractions.getTagIdsByName(
                        resolvedUserId,
                        tagNames,
                    ),
            }).prepareSearchRequestBase(resolvedParams)
            if (signal.aborted) {
                return
            }

            if (isDirectClientSearch(prepared)) {
                const {
                    requiresServerSideSearchPrep: _requiresServerSideSearchPrep,
                    ...directPrepared
                } = prepared

                const streamLogic = new PreparedSearchStreamLogic({
                    executePreparedSearch: (nextPrepared, options) => {
                        const executeSearch =
                            nextPrepared.searchMode === 'lexical'
                                ? this.deps.storage.pageInteractions
                                      .lexicalSearch
                                : this.deps.storage.pageInteractions
                                      .hybridSearch

                        return executeSearch(nextPrepared.searchParams, {
                            user_id: nextPrepared.userId,
                            projection: nextPrepared.projection,
                            includeExtraEntities: options?.includeExtraEntities,
                            includeNotes: resolvedParams.includeNotes,
                            libraryBrowseCursor:
                                resolvedParams.libraryBrowseCursor ?? null,
                        })
                    },
                })
                for await (const event of streamLogic.streamPreparedSearchEvents(
                    directPrepared,
                )) {
                    yield event
                }
                return
            }
        }

        recordDashboardSearchActivity()
        const { stream } =
            await this.deps.services.cloudFunctions.streamJsonCall<SearchStreamEvent>(
                'stream-search',
                buildStreamSearchFunctionInput(resolvedParams),
                {
                    signal,
                    skipJwtCheck: resolvedParams.demoSlug != null,
                },
            )

        for await (const event of stream) {
            if (event.type === 'results' && event.referencedTags != null) {
                yield {
                    ...event,
                    referencedTags: hydrateCompactTagEntities(
                        event.referencedTags,
                        user?.uid,
                    ),
                }
                continue
            }
            if (event.type === 'browse_tags') {
                yield {
                    ...event,
                    tags: hydrateCompactTagEntities(event.tags, user?.uid),
                }
                continue
            }
            yield event
        }
    }

    async warmUpSearch(): Promise<void> {
        if (
            this.signal.aborted ||
            typeof this.deps.services.cloudFunctions.warmUpFunction !==
                'function'
        ) {
            return
        }
        if (this.warmUpSearchPromise) {
            return this.warmUpSearchPromise
        }
        const run = (async () => {
            try {
                await this.deps.services.cloudFunctions.warmUpFunction?.(
                    'stream-search',
                    { warmUp: true, warmConnections: true },
                    {
                        signal: this.signal,
                        timeoutMs: 5_000,
                    },
                )
            } catch (error) {
                if (this.signal.aborted) {
                    return
                }
                this.deps.services.errorHandling.captureError(error, {
                    errorClass: 'yellow',
                    context: 'search:warm-up-failed',
                })
            }
        })()
        this.warmUpSearchPromise = run
        try {
            await run
        } finally {
            if (this.warmUpSearchPromise === run) {
                this.warmUpSearchPromise = null
            }
        }
    }
}
