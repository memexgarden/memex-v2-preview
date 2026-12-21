import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type {
    BackgroundModuleDeps,
    BackgroundModuleRemoteInterface,
} from '@/background-worker/common'
import type { DashboardStateCachePatch } from '../state-cache'
import type { SearchBackgroundContentInput } from '@/features/search/logic/types'
import type { DashboardStorage } from '../storage'
import type {
    DashboardBackgroundEvent,
    DashboardBackgroundRemoteInterface,
} from './types'

export interface DashboardBackgroundState {}

type DashboardBackgroundDeps = BackgroundModuleDeps & {
    dashboardStorage: DashboardStorage
}

export class DashboardBackground extends LogicWithRPC<
    DashboardBackgroundDeps,
    DashboardBackgroundState,
    DashboardBackgroundEvent,
    DashboardBackgroundRemoteInterface &
        BackgroundModuleRemoteInterface<DashboardBackgroundEvent>
> {
    private bootSearchWrite: Promise<void> = Promise.resolve()

    constructor(deps: DashboardBackgroundDeps) {
        super({ deps, initialState: {} })
    }

    remoteInterface = {
        persistStateCachePatch: this.persistStateCachePatch.bind(this),
        persistBootSearchParams: this.persistBootSearchParams.bind(this),
        getPersistedValue: this.getPersistedValue.bind(this),
        setPersistedValue: this.setPersistedValue.bind(this),
        removePersistedValue: this.removePersistedValue.bind(this),
        events: this.events,
    }

    protected async onInitialize(): Promise<void> {}

    persistStateCachePatch(patch: DashboardStateCachePatch): Promise<void> {
        return this.deps.dashboardStorage.writeStateCachePatch(patch)
    }

    persistBootSearchParams(
        params: SearchBackgroundContentInput | null,
    ): Promise<void> {
        // Writes run in call order so the record always holds the last request.
        const write = this.bootSearchWrite
            .catch(() => undefined)
            .then(() => this.writeBootSearchParams(params))
        this.bootSearchWrite = write
        return write
    }

    private async writeBootSearchParams(
        params: SearchBackgroundContentInput | null,
    ): Promise<void> {
        const user =
            params == null
                ? null
                : await this.deps.services.auth.getCurrentUser()
        // Without a signed-in user the boot script has no session to send the
        // request with, so nothing is kept.
        await this.deps.dashboardStorage.writeBootSearchRecord(
            params == null || user == null
                ? null
                : { version: 1, userId: user.uid, params },
        )
    }

    getPersistedValue(key: string): Promise<unknown> {
        return this.deps.dashboardStorage.getItem(key)
    }

    setPersistedValue(key: string, value: unknown): Promise<void> {
        return this.deps.dashboardStorage.setItem(key, value)
    }

    removePersistedValue(key: string): Promise<void> {
        return this.deps.dashboardStorage.removeItem(key)
    }
}
