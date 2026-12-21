import type { PageLifecycleServiceInterface } from './types'

export class BrowserPageLifecycleService implements PageLifecycleServiceInterface {
    constructor(private readonly window: Window | undefined) {}

    subscribeToPageHide(listener: () => void): (() => void) | undefined {
        const view = this.window
        if (view == null) {
            return
        }
        view.addEventListener('pagehide', listener)
        return () => view.removeEventListener('pagehide', listener)
    }
}
