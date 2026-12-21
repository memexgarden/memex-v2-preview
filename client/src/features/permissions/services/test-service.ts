import type { PermissionsServiceInterface } from './types'

export class TestPermissionsService implements PermissionsServiceInterface {
    private fullPageAccess = true
    private scriptingAccess = true

    setFullPageAccess(value: boolean) {
        this.fullPageAccess = value
    }

    setScriptingAccess(value: boolean) {
        this.scriptingAccess = value
    }

    async hasFullPageAccess(): Promise<boolean> {
        return this.fullPageAccess
    }

    async hasScriptingAccess(): Promise<boolean> {
        return this.scriptingAccess
    }
}
