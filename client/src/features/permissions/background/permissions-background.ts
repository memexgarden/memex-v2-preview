import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import type {
    PermissionsBackgroundEvents,
    PermissionsBackgroundRemoteInterface,
    PermissionsBackgroundState,
} from './types'

export interface Deps extends BackgroundModuleDeps {}

export class PermissionsBackground extends LogicWithRPC<
    Deps,
    PermissionsBackgroundState,
    PermissionsBackgroundEvents,
    PermissionsBackgroundRemoteInterface
> {
    remoteInterface: PermissionsBackgroundRemoteInterface = {
        events: this.events,
        hasFullPageAccess: () => this.hasFullPageAccess(),
        hasScriptingAccess: () => this.hasScriptingAccess(),
    }

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
    }

    hasFullPageAccess: PermissionsBackgroundRemoteInterface['hasFullPageAccess'] =
        async () => {
            return this.deps.services.permissions.hasFullPageAccess()
        }

    hasScriptingAccess: PermissionsBackgroundRemoteInterface['hasScriptingAccess'] =
        async () => {
            return this.deps.services.permissions.hasScriptingAccess()
        }
}
