import type {
    FullScreenOverlayState,
    FullScreenOverlayStoreContract,
} from './state'

export type {
    FullScreenOverlayState,
    FullScreenOverlayStoreContract,
} from './state'

export class FullScreenOverlayStore implements FullScreenOverlayStoreContract {
    private state: FullScreenOverlayState = null
    private readonly listeners = new Set<() => void>()

    getSnapshot = (): FullScreenOverlayState => this.state

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    setState(nextState: FullScreenOverlayState): void {
        this.state = nextState
        for (const listener of this.listeners) {
            listener()
        }
    }
}
