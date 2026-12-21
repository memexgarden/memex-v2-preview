import type { BackgroundModuleDeps } from '@/background-worker/common'
import type {
    ErrorHandlingBackgroundEvent,
    ErrorHandlingBackgroundRemoteInterface,
    ErrorHandlingBackgroundState,
} from './types'
import { LogicWithRPC } from '@/features/web-extension-rpc/stateful-logic/logic'

export interface Deps extends BackgroundModuleDeps {}

export class ErrorHandlingBackground extends LogicWithRPC<
    Deps,
    ErrorHandlingBackgroundState,
    ErrorHandlingBackgroundEvent,
    ErrorHandlingBackgroundRemoteInterface
> {
    remoteInterface: ErrorHandlingBackgroundRemoteInterface = {
        events: this.events,
    }

    constructor(deps: Deps) {
        super({ deps, initialState: {} })
    }

    private listening = false

    protected async onInitialize(): Promise<void> {
        this.attachErrorListener()
    }

    attachErrorListener(): void {
        if (this.listening || this.signal.aborted) return
        this.listening = true
        this.registerCleanup(() => {
            this.listening = false
        })
        this.listen(this.events, (event) => {
            if (event.type === 'captureError') {
                this.deps.services.errorHandling.captureError(
                    event.error,
                    event.options,
                )
            } else if (event.type === 'captureMessage') {
                this.deps.services.errorHandling.captureMessage(
                    event.message,
                    event.options,
                )
            }
        })
    }
}
