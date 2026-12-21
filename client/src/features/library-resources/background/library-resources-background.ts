import type { BackgroundModuleDeps } from '@/background-worker/common'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type {
    LibraryResourcesBackgroundEvent,
    LibraryResourcesBackgroundRemoteInterface,
    LibraryResourcesBackgroundState,
} from './types'

export interface LibraryResourcesBackgroundDeps extends BackgroundModuleDeps {}

export class LibraryResourcesBackground extends LogicWithRPC<
    LibraryResourcesBackgroundDeps,
    LibraryResourcesBackgroundState,
    LibraryResourcesBackgroundEvent,
    LibraryResourcesBackgroundRemoteInterface
> {
    remoteInterface: LibraryResourcesBackgroundRemoteInterface = {
        events: this.events,
        listResources: (input) => this.listResources(input),
        setViewPublic: (input) => this.setViewPublic(input),
    }

    constructor(deps: LibraryResourcesBackgroundDeps) {
        super({ deps, initialState: {} })
    }

    async listResources(
        input: Parameters<
            LibraryResourcesBackgroundRemoteInterface['listResources']
        >[0],
    ) {
        const scope = input?.scope ?? { type: 'currentUser' as const }
        let currentUserId: string | null = null
        if (scope.type === 'currentUser') {
            try {
                const session = await this.deps.services.auth.refreshIdToken()
                if (!session.accessToken) {
                    return {
                        views: [],
                        tags: [],
                        tagFolders: [],
                    }
                }
                currentUserId =
                    (await this.deps.services.auth.getCurrentUser())?.uid ??
                    null
                if (!currentUserId) {
                    return {
                        views: [],
                        tags: [],
                        tagFolders: [],
                    }
                }
            } catch {
                return {
                    views: [],
                    tags: [],
                    tagFolders: [],
                }
            }
        }

        return this.deps.storage.libraryResources.listResources(
            currentUserId,
            input,
        )
    }

    setViewPublic(
        input: Parameters<
            LibraryResourcesBackgroundRemoteInterface['setViewPublic']
        >[0],
    ) {
        return this.deps.storage.libraryResources.setViewPublic(input)
    }
}
