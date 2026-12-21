export interface PageLifecycleServiceInterface {
    subscribeToPageHide(listener: () => void): (() => void) | undefined
}
