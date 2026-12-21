import { previewSearch, type PreviewLibrary } from './background/preview-search'
import {
    LANDING_DEMO_ACCOUNT_EMAIL,
    LOCAL_LANDING_DEMO_OWNER_USER_ID,
    type DemoModeConfig,
} from '@app/common/features/demo-mode/types'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { AuthUser } from '@app/common/features/auth/services/types'
import type { UserDoc } from '@app/common/features/users/types'
import { EventEmitter } from '@app/common/features/core/events/event-emitter'
import type { AuthBackgroundEvent } from '@/features/auth/background/types'
import type { DemoShadowLogic } from './background/demo-shadow-logic'
import type { DemoPageServiceInterface } from './services/types'
import {
    createPreviewLibraryModuleOverrides,
    readPreviewResources,
    withDemoOverrides,
} from './background/preview-modules'
import { createDemoPageInteractionsModule } from './background/demo-page-interactions'

export function getDemoOwnerUserId(demoMode: DemoModeConfig): string {
    return demoMode.ownerUserId ?? LOCAL_LANDING_DEMO_OWNER_USER_ID
}

function createDemoAuthUser(demoMode: DemoModeConfig): AuthUser {
    return {
        uid: getDemoOwnerUserId(demoMode),
        isAnonymous: false,
        email: LANDING_DEMO_ACCOUNT_EMAIL,
        displayName: 'Memex Demo',
        photoURL: null,
        created_at: new Date(0).toISOString(),
    }
}

function createDemoUserDoc(demoMode: DemoModeConfig): UserDoc {
    const now = Date.now()

    return {
        id: getDemoOwnerUserId(demoMode),
        created_at: now,
        updated_at: now,
        email: LANDING_DEMO_ACCOUNT_EMAIL,
        name: 'Memex Demo',
        picture: null,
        featurebaseJwtToken: '',
        entitlements: {
            createdAt: now,
            updatedAt: now,
            status: 'active',
            usageBalancePaygMicros: 10_000_000,
            usageBalanceSubscriptionMicros: 0,
        },
    }
}

async function getDemoAuthUser(params: {
    modules: BackgroundModuleRemoteInterfaces
    demoMode: DemoModeConfig
}): Promise<AuthUser> {
    const ownerUserId = getDemoOwnerUserId(params.demoMode)
    const fetchedUser = await params.modules.auth
        .getCurrentAuthUser?.()
        .catch(() => null)

    return fetchedUser?.uid === ownerUserId
        ? fetchedUser
        : createDemoAuthUser(params.demoMode)
}

async function getDemoUserDoc(params: {
    modules: BackgroundModuleRemoteInterfaces
    demoMode: DemoModeConfig
}): Promise<UserDoc> {
    const ownerUserId = getDemoOwnerUserId(params.demoMode)
    const fetchedUser = await params.modules.auth
        .getCurrentUser?.()
        .catch(() => null)

    return fetchedUser?.id === ownerUserId
        ? fetchedUser
        : createDemoUserDoc(params.demoMode)
}

export function createDemoBackgroundModules(params: {
    modules: BackgroundModuleRemoteInterfaces
    demoMode: DemoModeConfig
    store: DemoShadowLogic
    page: DemoPageServiceInterface
    previewLibrary?: PreviewLibrary
}): BackgroundModuleRemoteInterfaces {
    const { modules, demoMode, store, page, previewLibrary } = params
    const preview = previewLibrary != null
    const authEvents = new EventEmitter<AuthBackgroundEvent>()

    const auth = withDemoOverrides<BackgroundModuleRemoteInterfaces['auth']>(
        modules.auth,
        {
            events: authEvents,
            ...(preview
                ? {
                      ensureAnonymousUser: async () =>
                          createDemoUserDoc(demoMode),
                      readCachedCurrentUserForBoot: async () => null,
                      hydrateCurrentUserBootBundle: async () => ({
                          user: createDemoUserDoc(demoMode),
                          publicProfile: null,
                          libraryResources: readPreviewResources(store),
                      }),
                      hydrateCurrentUserProfile: async () =>
                          createDemoUserDoc(demoMode),
                  }
                : {}),
            getCurrentAuthUser: async () =>
                preview
                    ? createDemoAuthUser(demoMode)
                    : getDemoAuthUser({ modules, demoMode }),
            getCurrentUser: async () =>
                preview
                    ? createDemoUserDoc(demoMode)
                    : getDemoUserDoc({ modules, demoMode }),
            refreshCurrentUser: async () =>
                preview
                    ? createDemoUserDoc(demoMode)
                    : getDemoUserDoc({ modules, demoMode }),
            signOut: async () => undefined,
            refreshIdToken: async () => ({
                accessToken: `demo-access-token-${demoMode.shadowSessionId}`,
                refreshToken: `demo-refresh-token-${demoMode.shadowSessionId}`,
                expiresAt: null,
                tokenType: 'bearer',
                providerToken: null,
                providerRefreshToken: null,
            }),
            waitForSync: async () => undefined,
        },
    )

    const search = withDemoOverrides<
        BackgroundModuleRemoteInterfaces['search']
    >(modules.search, {
        searchContent: (searchParams) =>
            modules.search.searchContent({
                ...searchParams,
                demoSlug: demoMode.slug,
            }),
        streamSearchContent: (searchParams) =>
            modules.search.streamSearchContent({
                ...searchParams,
                demoSlug: demoMode.slug,
            }),
        getLatestEntities: (searchParams) =>
            modules.search.getLatestEntities({
                ...searchParams,
                demoSlug: demoMode.slug,
            }),
        createSharedSearchScope: async (input) => ({
            sharedResourceId: `demo-shared-search-${Date.now()}`,
            accessMode: input.accessMode,
            publicToken:
                input.accessMode === 'public_link' ||
                input.accessMode === 'public_link_contribute'
                    ? `demo-public-search-${Date.now()}`
                    : undefined,
        }),
        ensureSharedLibraryEntryLink: async (input) => ({
            sharedResourceId: `demo-shared-entry-${input.contentId}`,
            accessMode: input.accessMode,
            contentId: input.contentId,
            libraryEntryId: `demo-library-entry-${input.contentId}`,
            contentType: 'web',
            createdAt: new Date().toISOString(),
            publicToken: `demo-public-entry-${input.contentId}`,
        }),
        createSharedLibraryEntryInvite: async () => ({
            inviteId: `demo-shared-entry-invite-${Date.now()}`,
        }),
        claimSharedResourceInvite: async (input) => ({
            sharedResourceId: input.inviteId,
        }),
        resolveSharedInvite: async (input) => ({
            kind: 'public_resource',
            resourceType: 'search_scope',
            sharedResourceId: `demo-shared-invite-${input.key}`,
            accessMode: 'public_link',
        }),
        executeSharedSearch: async () =>
            modules.search.searchContent({
                demoSlug: demoMode.slug,
                limit: 10,
            }),
        listSharedSearchLinks: async () => ({ links: [] }),
        listSharedLibraryEntryLinks: async () => ({ links: [] }),
        listSharedNoteSourcesForContent: async () => ({ sources: [] }),
        listSharedResourceGrants: async () => ({ grants: [] }),
        listVisitedSharedSearchLinks: async () => ({ links: [] }),
        deleteSharedSearchLink: async () => ({ success: true }),
        deleteSharedLibraryEntryLink: async () => ({ success: true }),
        deleteSharedViewLink: async () => ({ success: true }),
        deleteSharedResourceGrant: async () => ({ success: true }),
        updateSharedSearchLinkMetadata: async () => ({ success: true }),
        updateSharedLibraryEntryLinkMetadata: async () => ({ success: true }),
        updateSharedLibraryEntryLinkPermission: async (input) => ({
            accessMode:
                input.permission === 'collaborate'
                    ? 'public_link_contribute'
                    : 'public_link',
        }),
        deleteVisitedSharedSearchLink: async () => ({ success: true }),
        updateVisitedSharedSearchLinkAlias: async () => ({ success: true }),
        ...(preview ? previewSearch(store) : {}),
    })

    const pageInteractions = createDemoPageInteractionsModule({
        modules,
        store,
        page,
        preview,
    })

    const tagPicker = withDemoOverrides<
        BackgroundModuleRemoteInterfaces['tagPicker']
    >(modules.tagPicker, {
        searchUserTags: async (params = {}) => {
            if (!preview) return modules.tagPicker.searchUserTags(params)
            const { query = '', offset = 0, limit = 50, includeHidden } = params
            const term = query.trim().toLowerCase()
            const matches = Object.values(store.getState().tagEntities).filter(
                (tag) =>
                    (includeHidden || !tag.hidden) &&
                    tag.name.toLowerCase().includes(term),
            )
            return {
                tags: matches.slice(offset, offset + limit),
                hasMore: matches.length > offset + limit,
            }
        },
        createFolder: async (name, parentId, id) => {
            const folderId =
                id?.trim() || (await modules.pageInteractions.generateTagId())
            const now = Date.now()
            store.update((state) => ({
                ...state,
                tagFolders: {
                    ...state.tagFolders,
                    [folderId]: {
                        id: folderId,
                        name,
                        parent_id: parentId ?? '',
                        members: [],
                        created_at: now,
                        updated_at: now,
                    },
                },
            }))
            return folderId
        },
        renameFolder: async () => undefined,
        deleteFolder: async () => undefined,
        reorderFolderChild: async () => undefined,
        removeFolderMember: async () => undefined,
        getTagFolders: async () => {
            const liveFolders = preview
                ? []
                : await modules.tagPicker.getTagFolders().catch(() => [])
            return [
                ...liveFolders,
                ...Object.values(store.getState().tagFolders),
            ]
        },
    })

    const overrides: Partial<BackgroundModuleRemoteInterfaces> = {
        auth,
        search,
        pageInteractions,
        tagPicker,
        ...(previewLibrary
            ? createPreviewLibraryModuleOverrides({
                  modules,
                  ownerUserId: getDemoOwnerUserId(demoMode),
                  store,
                  previewLibrary,
              })
            : {}),
    }

    return withDemoOverrides<BackgroundModuleRemoteInterfaces>(
        modules,
        overrides,
    )
}
