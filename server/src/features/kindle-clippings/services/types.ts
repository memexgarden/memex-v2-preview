export interface EdgeBackgroundTaskServiceInterface {
    waitUntil(promise: Promise<unknown>): void
}
