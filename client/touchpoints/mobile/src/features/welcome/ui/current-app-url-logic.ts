import { Logic } from '@app/common/features/core/logic/logic'
import type { NativeLinkingServiceInterface } from '../services'

type CurrentAppUrlDeps = {
    nativeLinking: NativeLinkingServiceInterface
    errorHandling: {
        captureError(
            error: unknown,
            options: { context: string; errorClass: 'yellow' },
        ): void
    }
}

/** The URL that opened the app, or the latest deep link since then. */
export class CurrentAppUrlLogic extends Logic<
    CurrentAppUrlDeps,
    { currentAppUrl: string | null }
> {
    constructor(deps: CurrentAppUrlDeps) {
        super({ deps, initialState: { currentAppUrl: null } })
    }

    protected async onInitialize(): Promise<void> {
        const signal = this.signal
        let hasReceivedUrlEvent = false
        this.registerCleanup(
            this.deps.nativeLinking.subscribeToUrls((currentAppUrl) => {
                hasReceivedUrlEvent = true
                this.setState({ currentAppUrl })
            }),
        )
        try {
            const currentAppUrl = await this.deps.nativeLinking.getInitialUrl()
            if (!signal.aborted && !hasReceivedUrlEvent) {
                this.setState({ currentAppUrl })
            }
        } catch (error) {
            if (!signal.aborted) {
                this.deps.errorHandling.captureError(error, {
                    context: 'Failed to read the URL that opened the app',
                    errorClass: 'yellow',
                })
            }
        }
    }
}
