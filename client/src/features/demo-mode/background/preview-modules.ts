import { hydrateUserSettingsFromStorage } from '@app/common/features/users/settings-storage'
import { getGlobalImageAssetPath } from '@app/common/utils/image-url'
import { getFaviconAssetPathForUrl } from '@app/common/features/favicons/asset-path'
import type { ContentEntity } from '@app/common/features/page-interactions/types'
import type { BackgroundModuleRemoteInterfaces } from '@/background-worker/types'
import type { PreviewLibrary } from './preview-search'
import type { DemoShadowLogic } from './demo-shadow-logic'

export function withDemoOverrides<T extends object>(
    base: T,
    overrides: Partial<T>,
): T {
    return new Proxy(overrides, {
        get(target, property, receiver) {
            if (property in target) {
                return Reflect.get(target, property, receiver)
            }

            return Reflect.get(base, property)
        },
        has(target, property) {
            return property in target || property in base
        },
        ownKeys(target) {
            return [
                ...new Set([
                    ...Reflect.ownKeys(base),
                    ...Reflect.ownKeys(target),
                ]),
            ]
        },
        getOwnPropertyDescriptor(target, property) {
            return (
                Reflect.getOwnPropertyDescriptor(target, property) ??
                Reflect.getOwnPropertyDescriptor(base, property) ?? {
                    configurable: true,
                    enumerable: true,
                }
            )
        },
    }) as T
}

export function getDemoEntityByExternalId(
    store: DemoShadowLogic,
    externalId: string,
): ContentEntity | undefined {
    return Object.values(store.getState().contentEntities).find((entity) => {
        return (
            entity.id === externalId ||
            entity.external_id === externalId ||
            entity.url === `https://www.youtube.com/watch?v=${externalId}`
        )
    })
}

export function readPreviewResources(store: DemoShadowLogic) {
    const { tagEntities, tagFolders } = store.getState()
    return {
        views: [],
        tags: Object.values(tagEntities),
        tagFolders: Object.values(tagFolders),
        tagsIncluded: true,
    }
}

export function createPreviewLibraryModuleOverrides(params: {
    modules: BackgroundModuleRemoteInterfaces
    ownerUserId: string
    store: DemoShadowLogic
    previewLibrary: PreviewLibrary
}): Partial<BackgroundModuleRemoteInterfaces> {
    const { modules, ownerUserId, store, previewLibrary } = params

    const libraryResources = withDemoOverrides<
        BackgroundModuleRemoteInterfaces['libraryResources']
    >(modules.libraryResources, {
        listResources: async () => readPreviewResources(store),
    })

    const settings = hydrateUserSettingsFromStorage(null)
    const model = {
        id: 'claude-sonnet-4-5',
        name: 'Claude Sonnet 4.5',
        provider: 'claude' as const,
        isDefault: true,
    }
    settings.aiChat.config.aiProviderConnections = [
        {
            id: 'preview',
            provider: model.provider,
            authMode: 'subscription',
            status: 'connected',
        },
    ]
    settings.aiChat.config.providerRuntime = {
        connectionId: 'preview',
        connections: {
            preview: {
                provider: model.provider,
                selectedModelId: model.id,
                availableModels: [model],
                modelsUpdatedAt: Date.now(),
            },
        },
    }

    const settingsModule = withDemoOverrides<
        BackgroundModuleRemoteInterfaces['settings']
    >(modules.settings, {
        getLocalSetting: async (key) =>
            key === 'saveAnywherePromptDismissed'
                ? true
                : modules.settings.getLocalSetting(key),
        getSettings: async () => settings,
        refreshSettings: async () => settings,
    })

    const promptTemplates = withDemoOverrides<
        BackgroundModuleRemoteInterfaces['promptTemplates']
    >(modules.promptTemplates, { getPromptTemplates: async () => [] })

    const aiChat = withDemoOverrides<
        BackgroundModuleRemoteInterfaces['aiChat']
    >(modules.aiChat, {
        getThread: async (id) => {
            const entities = store.getState().contentEntities
            const thread = entities[id]
            if (thread?.type !== 'chatThread') return null
            return [
                thread,
                ...(thread.reference_content_ids ?? [])
                    .map((refId) => entities[refId])
                    .filter(Boolean),
            ]
        },
        getThreads: async () => [],
        isDebugAskAIEnabled: async () => false,
    })

    // Resolve the dashboard's public asset keys against the bundled demo
    // images, still using image support for caching and safe image bytes.
    const assets = new Map<string, string>()
    for (const item of previewLibrary.entities) {
        const image = previewLibrary.assets.get(item.id)
        if (!image) continue
        assets.set(getGlobalImageAssetPath(item.id), image)
        if (item.type === 'image')
            assets.set(ownerUserId + '/' + item.id, image)
        const favicon = getFaviconAssetPathForUrl(item.url)
        if (favicon)
            assets.set(
                favicon,
                ('favicon_url' in item && item.favicon_url) || image,
            )
    }

    const imageSupport = withDemoOverrides<
        BackgroundModuleRemoteInterfaces['imageSupport']
    >(modules.imageSupport, {
        fetchImage: (input) => {
            const url = input.url.split('?')[0]
            const key = url.split('/images/').pop()
            const asset =
                previewLibrary.assets.get(url) ??
                previewLibrary.assets.get('images/' + key) ??
                assets.get('images/' + key) ??
                assets.get(url.split('/').slice(-2).join('/'))
            if (!asset && input.url.includes('/images/favicons/')) {
                return modules.imageSupport.fetchImage({
                    ...input,
                    url: new URL(
                        '/public/files/icons/local.webp',
                        window.location.origin,
                    ).href,
                })
            }
            // A missing demo asset is a local miss, including avatar
            // candidates derived by the dashboard from social handles.
            if (
                !asset &&
                new URL(input.url, window.location.origin).origin !==
                    window.location.origin
            ) {
                return Promise.reject(new Error('Not Found'))
            }
            return modules.imageSupport.fetchImage(
                asset ? { ...input, url: asset } : input,
            )
        },
    })

    return {
        libraryResources,
        settings: settingsModule,
        promptTemplates,
        aiChat,
        imageSupport,
    }
}
