/**
 * Prefetches the dashboard's initial data while the app downloads. Ask
 * and URLs that select a view also prefetch the user-data bundle. Ask
 * prefetches user settings and prompt templates. The library prefetches
 * the saved or first-visit search when eligible.
 * The app's identical requests take over their responses through `bootPrefetch`.
 *
 * Keep this chunk small: no React, UI runtime, zod, app storage or Sentry.
 */
import { buildCurrentUserBootBundleRpcArgs } from '@app/common/features/users'
import { DEFAULT_SEARCH_LIMIT } from '@app/common/features/search/logic/constants'
import { EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY } from '@app/common/features/search/utils'
import {
    buildPreparedSearchRequestBase,
    extractQueryAndTagNames,
    resolveSearchRequestTimeRange,
} from '@app/common/features/search/utils/stream-search'
import {
    DEFAULT_SEARCH_RELEVANCE_THRESHOLD,
    buildStreamSearchFunctionInput,
    isDirectClientSearch,
    shouldPrepareStreamSearchOnClient,
    withExperimentalCoverageRanking,
} from '@/features/search/utils/stream-search-request'
import { recordDashboardSearchActivity } from '@/features/search/utils/dashboard-search-warm-up'
import type { SearchBackgroundContentInput } from '@/features/search/logic/types'
import {
    buildSearchFilterScopeExpression,
    DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES,
} from '@/features/search/ui/search-container/filter-scope-expression'
import {
    buildSearchRetrievalRpcPayload,
    canonicalizeSearchFilters,
    type SearchRetrievalRpcName,
} from '@app/common/features/search/utils/retrieval-rpc-payload'
import {
    buildStreamFunctionRequestHeaders,
    filterFunctionRequestHeaders,
} from '@/features/cloud-functions/services/function-request'
import { getMcpAppConnection } from '@/features/auth/services/mcp-app-session-service'
import { getDashboardHistoryRouteState } from '@/features/dashboard/history-state'
import {
    getDashboardRouteFromUrlPathname,
    getDashboardThreadRouteRequestFromCurrentUrl,
    getDashboardViewIdFromCurrentUrl,
} from '@/features/dashboard/utils/dashboard-route-url'
import {
    DASHBOARD_STATE_CACHE_STORAGE_KEY,
    getDefaultDashboardStateCache,
} from '@/features/dashboard/state-cache'
import { DashboardStorage } from '@/features/dashboard/storage'
import type { BrowserStorageArea } from '@/features/local-storage/storage/types'
import { SettingsLocalStorage } from '@/features/settings/storage/settings-local-storage'
import { PromptTemplatesIndexedDbStorage } from '@/features/prompt-templates/storage'
import { getRuntimeIndexedDBFactory } from '@/features/app-runtime/indexed-db'
import { DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID } from '@app/common/features/prompt-templates/storage'
import { DEFAULT_AI_CHAT_SELECTED_MODEL_IDS } from '@app/common/features/ai-chat/constants'
import { WebChromeLocalStorageAdapter } from '@/features/local-storage/storage/chrome-local'
import { bootPrefetch } from '@/setup/boot-prefetch'
import { MEMEX_API_KEY_HEADER } from '@app/common/features/self-hosting/endpoints'
import { getWebFunctionRequestHeaders } from '@/setup/function-request-headers'
import { readStoredWebSessionHint } from '@/setup/web-session-hint'
import { getPublishableKey } from '@/setup/api-url'
import { isPlainDashboardBootSearch } from './dashboard-boot-route'

type DashboardBootUrls = Record<SearchRetrievalRpcName, string> & {
    userDataBundle: string
    streamSearch: string
    currentUserSettings: string
    memex_get_current_user_settings: string
    promptTemplates: string
}

type DashboardBootSession = { accessToken: string; userId: string }

// The auth client refreshes a session within 90 seconds of expiry.
const SESSION_REFRESH_MARGIN_MS = 90_000

/**
 * The local storage area the web app's background modules use: the browser's
 * extension storage when present, otherwise the page's localStorage.
 */
function getWebStorageArea(): BrowserStorageArea {
    return (
        (globalThis as { chrome?: typeof chrome }).chrome?.storage?.local ??
        new WebChromeLocalStorageAdapter(window.localStorage)
    )
}

/**
 * The headers the database client sends with `rpc()` on the default schema,
 * without its informational X-Client-Info header.
 */
function getPostgrestRpcHeaders(accessToken: string): Record<string, string> {
    return {
        'Content-Profile': 'public',
        'Content-Type': 'application/json',
        [MEMEX_API_KEY_HEADER]: getPublishableKey(),
        Authorization: `Bearer ${accessToken}`,
    }
}

/** The headers the database client sends with a read on the default schema. */
function getPostgrestReadHeaders(accessToken: string): Record<string, string> {
    return {
        'Accept-Profile': 'public',
        [MEMEX_API_KEY_HEADER]: getPublishableKey(),
        Authorization: `Bearer ${accessToken}`,
    }
}

function prefetchUserDataBundle(url: string, accessToken: string): void {
    bootPrefetch.prefetch({
        slot: 'user-data-bundle',
        url,
        init: {
            method: 'POST',
            headers: getPostgrestRpcHeaders(accessToken),
            body: JSON.stringify(buildCurrentUserBootBundleRpcArgs()),
        },
    })
}

function buildDefaultLibrarySearch(): SearchBackgroundContentInput {
    const { search } = getDefaultDashboardStateCache()
    return {
        searchMode: search.searchMode,
        siteDomains: [],
        scopeExpression: buildSearchFilterScopeExpression({
            ...search.filters,
            excludedContentTypes: DEFAULT_DASHBOARD_EXCLUDED_CONTENT_TYPES,
        }),
        includeUserLibrary: true,
        relevanceThreshold: DEFAULT_SEARCH_RELEVANCE_THRESHOLD / 10,
        includeChunkContext: true,
        limit: DEFAULT_SEARCH_LIMIT,
        offset: 0,
    }
}

/** Sends the initial dashboard search exactly as the search background would. */
async function prefetchDashboardSearch(
    session: DashboardBootSession,
    urls: DashboardBootUrls,
    isCurrentSession: () => boolean,
): Promise<void> {
    const storageArea = getWebStorageArea()
    const dashboardStorage = new DashboardStorage(storageArea)
    const record = await dashboardStorage.readBootSearchRecord()
    if (record != null && record.userId !== session.userId) {
        return
    }
    if (
        record == null &&
        (window.location.pathname.replace(/\/+$/, '') !== '/dashboard' ||
            !isPlainDashboardBootSearch(window.location.search) ||
            window.location.hash !== '' ||
            getDashboardHistoryRouteState(window.history.state) != null ||
            (await dashboardStorage.getItem(
                DASHBOARD_STATE_CACHE_STORAGE_KEY,
            )) != null)
    ) {
        return
    }

    const settings = new SettingsLocalStorage(storageArea, window.localStorage)
    const params = await withExperimentalCoverageRanking(
        record?.params ?? buildDefaultLibrarySearch(),
        async () =>
            (await settings.get(EXPERIMENTAL_COVERAGE_RANKING_SETTING_KEY)) ===
            true,
    )
    if (!isCurrentSession()) {
        return
    }
    const user = { uid: session.userId }

    if (shouldPrepareStreamSearchOnClient(params, user)) {
        // Tag names resolve to ids with a database read; the app does that.
        if (extractQueryAndTagNames(params).tagNames.length > 0) {
            return
        }
        const prepared = buildPreparedSearchRequestBase(params, {
            userId: user.uid,
            resolvedTagIds: [],
            timeRange: resolveSearchRequestTimeRange(params, () => {
                throw new Error(
                    'A saved boot search must not carry free-text dates',
                )
            }),
        })
        if (isDirectClientSearch(prepared)) {
            const filters = prepared.searchParams.filters
            // Named-entity filters resolve to content ids with a database
            // read; the app does that.
            if ((filters.namedEntityIds?.length ?? 0) > 0) {
                return
            }
            const rpcName =
                prepared.searchMode === 'lexical'
                    ? 'lexical_search_v2'
                    : 'hybrid_search_v2'
            bootPrefetch.prefetch({
                slot: 'search',
                url: urls[rpcName],
                init: {
                    method: 'POST',
                    headers: getPostgrestRpcHeaders(session.accessToken),
                    body: JSON.stringify(
                        buildSearchRetrievalRpcPayload(
                            rpcName,
                            prepared.searchParams,
                            canonicalizeSearchFilters(
                                filters,
                                filters.contentEntityIds ?? [],
                            ),
                            {
                                includeNotes: params.includeNotes,
                                libraryBrowseCursor:
                                    params.libraryBrowseCursor ?? null,
                            },
                        ),
                    ),
                },
            })
            return
        }
    }

    bootPrefetch.prefetch({
        slot: 'search',
        url: urls.streamSearch,
        onStartOrAdopt: recordDashboardSearchActivity,
        init: {
            method: 'POST',
            headers: buildStreamFunctionRequestHeaders({
                functionRequestHeaders: filterFunctionRequestHeaders(
                    getWebFunctionRequestHeaders(),
                ),
                anonKey: getPublishableKey(),
                accessToken: session.accessToken,
                omitApiKey: false,
            }),
            body: JSON.stringify(buildStreamSearchFunctionInput(params)),
        },
    })
}

/**
 * Sends the Ask route's first reads exactly as the app sends them: the
 * settings refresh (`SettingsBackground.loadFreshSettings`) and the prompt
 * template load and sync (`PromptTemplatesBackground`).
 */
async function prefetchAskData(
    session: DashboardBootSession,
    urls: DashboardBootUrls,
    isCurrentSession: () => boolean,
): Promise<void> {
    if (!isCurrentSession()) {
        return
    }
    bootPrefetch.prefetch({
        slot: 'current-user-settings',
        url: urls.currentUserSettings,
        init: {
            method: 'POST',
            headers: buildStreamFunctionRequestHeaders({
                functionRequestHeaders: filterFunctionRequestHeaders(
                    getWebFunctionRequestHeaders(),
                ),
                anonKey: getPublishableKey(),
                accessToken: session.accessToken,
                omitApiKey: false,
            }),
            body: JSON.stringify({}),
        },
    })
    bootPrefetch.prefetch({
        slot: 'current-user-account-settings',
        url: urls.memex_get_current_user_settings,
        init: {
            method: 'POST',
            headers: getPostgrestRpcHeaders(session.accessToken),
            body: JSON.stringify({
                p_default_openrouter_model_ids:
                    DEFAULT_AI_CHAT_SELECTED_MODEL_IDS,
            }),
        },
    })

    // An open thread shows its messages, not the templates.
    if (getDashboardThreadRouteRequestFromCurrentUrl('agent-chat') != null) {
        return
    }
    const mirror = new PromptTemplatesIndexedDbStorage({
        getIndexedDBFactory: getRuntimeIndexedDBFactory,
    })
    const cached = await mirror.getPromptTemplates(session.userId, {
        collectionId: DEFAULT_PROMPT_TEMPLATE_COLLECTION_ID,
    })
    // With cached templates the app syncs the rows changed since the newest
    // one; without, it reads them all.
    const localMaxUpdatedAt =
        cached.length > 0 ? await mirror.getMaxUpdatedAt(session.userId) : 0
    if (!isCurrentSession()) {
        return
    }
    const url = new URL(urls.promptTemplates)
    url.searchParams.set(
        'select',
        'id,user_id,data,created_at,updated_at,deleted_at',
    )
    url.searchParams.append('user_id', `eq.${session.userId}`)
    if (localMaxUpdatedAt > 0) {
        url.searchParams.append(
            'updated_at',
            `gt.${new Date(localMaxUpdatedAt).toISOString()}`,
        )
        url.searchParams.set('order', 'updated_at.asc')
    }
    bootPrefetch.prefetch({
        slot: 'prompt-templates',
        url: url.href,
        init: {
            method: 'GET',
            headers: getPostgrestReadHeaders(session.accessToken),
        },
    })
}

async function getDashboardBootSession(): Promise<DashboardBootSession | null> {
    // The shared auth client refreshes an expired token for the whole app.
    const { getMemexAuthClient } = await import('@/setup/database-client')
    const session = await getMemexAuthClient().getSession()
    return session == null
        ? null
        : { accessToken: session.access_token, userId: session.user.id }
}

export async function runDashboardBoot(
    href: string,
    urls: DashboardBootUrls,
): Promise<void> {
    // An MCP app frame keeps its own session and starts as it does today.
    if (window.location.href !== href || getMcpAppConnection() != null) {
        return
    }

    const { pathname, search, hash } = window.location
    const isAskRoute =
        getDashboardRouteFromUrlPathname({ pathname }) === 'agent-chat'
    const query = new URLSearchParams(search)
    if (
        query.has('invite') ||
        query.has('tid') ||
        query.has('xSyncConnect') ||
        new URLSearchParams(hash.replace(/^#/, '')).has('refresh_token')
    ) {
        return
    }
    const stored =
        (pathname.replace(/\/+$/, '') === '/dashboard' || isAskRoute) &&
        isPlainDashboardBootSearch(search) &&
        hash === ''
            ? readStoredWebSessionHint()
            : null
    const freshStoredSession =
        stored != null &&
        stored.expiresAt - Date.now() > SESSION_REFRESH_MARGIN_MS
            ? stored
            : null
    const session = freshStoredSession ?? (await getDashboardBootSession())
    if (session == null) {
        return
    }
    if (!getPublishableKey()) {
        throw new Error('Missing Memex public origin or publishable key')
    }

    const isCurrentSession = () => {
        if (window.location.href !== href) {
            return false
        }
        const current = readStoredWebSessionHint()
        return (
            current?.accessToken === session.accessToken &&
            current.userId === session.userId &&
            current.expiresAt - Date.now() >
                (freshStoredSession == null ? 0 : SESSION_REFRESH_MARGIN_MS)
        )
    }

    const needsImmediateUserDataBundle =
        isAskRoute || getDashboardViewIdFromCurrentUrl(undefined) != null
    if (needsImmediateUserDataBundle) {
        try {
            if (isCurrentSession()) {
                prefetchUserDataBundle(urls.userDataBundle, session.accessToken)
            }
        } catch (bundleError) {
            bootPrefetch.reportFailure(bundleError, 'user-data-bundle')
        }
    }
    // The Ask route shows no search, so it sends the Ask reads instead.
    if (isAskRoute) {
        await prefetchAskData(session, urls, isCurrentSession).catch(
            (askError: unknown) => {
                bootPrefetch.reportFailure(askError, 'ask-data')
            },
        )
        return
    }
    await prefetchDashboardSearch(session, urls, isCurrentSession).catch(
        (searchError: unknown) => {
            bootPrefetch.reportFailure(searchError, 'search')
        },
    )
}
