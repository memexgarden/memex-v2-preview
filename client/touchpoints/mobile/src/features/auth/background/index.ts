import type { NativeAuthSessionStorageInterface } from '../storage'
import type { AuthBackgroundRemoteInterface } from './types'

export class AuthBackground {
    readonly remoteInterface: AuthBackgroundRemoteInterface

    constructor(storage: NativeAuthSessionStorageInterface) {
        this.remoteInterface = {
            getAuthSession: () => storage.getAuthSession(),
            setAuthSession: (session) => storage.setAuthSession(session),
        }
    }
}

export type { AuthBackgroundRemoteInterface } from './types'
