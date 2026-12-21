import type { NativeHostInstance } from '@app/common/features/self-hosting/types'

export interface MobileInstanceBackgroundDependencies extends NativeHostInstance {
    /** Stores the origin (null: the default deployment) and reloads the app; rejects when the instance cannot be reached. */
    selectInstance: (origin: string | null) => Promise<void>
}

export interface MobileInstanceBackgroundRemoteInterface {
    getInstance(): NativeHostInstance
    /** A normalised origin, or null for the default deployment. Resolves only if the reload does not happen. */
    selectInstance(origin: string | null): Promise<void>
}

export class MobileInstanceBackground {
    readonly remoteInterface: MobileInstanceBackgroundRemoteInterface

    constructor(deps: MobileInstanceBackgroundDependencies) {
        const instance: NativeHostInstance = {
            defaultOrigin: deps.defaultOrigin,
            selectedOrigin: deps.selectedOrigin,
        }
        this.remoteInterface = {
            getInstance: () => instance,
            selectInstance: (origin) => deps.selectInstance(origin),
        }
    }
}
