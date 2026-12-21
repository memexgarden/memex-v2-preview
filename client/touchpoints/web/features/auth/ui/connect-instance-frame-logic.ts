import { Logic } from '@app/common/features/core/logic/logic'
import type {
    ConnectInstanceFrameMessage,
    ConnectSelfHostedInstanceRequest,
} from '@app/common/features/memex-services/contracts'
import { observeResize } from '@/features/core/logic/observe-resize'

/** Tells the instance how high its frame must be, which it cannot read itself. */
export class ConnectInstanceFrameLogic extends Logic<
    { initialInputs: { request: ConnectSelfHostedInstanceRequest } },
    Record<string, never>
> {
    private stopObserving: (() => void) | null = null

    constructor(deps: {
        initialInputs: { request: ConnectSelfHostedInstanceRequest }
    }) {
        super({ deps, initialState: {} })
    }

    protected async onCleanup(): Promise<void> {
        this.stopObserving?.()
    }

    setContent = (content: HTMLElement | null): void => {
        this.stopObserving?.()
        this.stopObserving = content
            ? observeResize(content, () => this.reportHeight(content))
            : null
    }

    private reportHeight(content: HTMLElement): void {
        const message: ConnectInstanceFrameMessage = {
            type: 'memex-services:height',
            height: content.offsetHeight,
        }
        // The full-page spinner has no height; it fills the frame as it is.
        if (message.height === 0) return
        window.parent.postMessage(
            message,
            this.currentInputs.request.instanceOrigin,
        )
    }
}
