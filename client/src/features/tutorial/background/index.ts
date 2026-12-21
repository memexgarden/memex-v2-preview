import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'
import type { BackgroundModuleDeps } from '@/background-worker/common'
import type {
    TutorialBackgroundRemoteInterface,
    TutorialBackgroundState,
    TutorialBackgroundEvent,
} from './types'

export interface Deps extends BackgroundModuleDeps {}

export class TutorialBackground extends LogicWithRPC<
    Deps,
    TutorialBackgroundState,
    TutorialBackgroundEvent,
    TutorialBackgroundRemoteInterface
> {
    remoteInterface: TutorialBackgroundRemoteInterface = {
        events: this.events,
        setupTutorialSession: this.setupTutorialSession.bind(this),
    }

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
    }

    async setupTutorialSession() {
        const currentUser = await this.deps.services.auth.getCurrentUser()
        if (currentUser && !currentUser.isAnonymous) {
            return { uid: currentUser.uid }
        }

        await this.deps.services.auth.setPersistence('session')
        const user = await this.deps.services.auth.signInAnonymously()

        return { uid: user.uid }
    }
}
