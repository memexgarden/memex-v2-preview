import type { EdgeBackgroundTaskServiceInterface } from './types'

export class EdgeBackgroundTaskService implements EdgeBackgroundTaskServiceInterface {
    constructor(
        private readonly getWaitUntil: () =>
            | ((promise: Promise<unknown>) => void)
            | null,
    ) {}

    waitUntil(promise: Promise<unknown>): void {
        this.getWaitUntil()?.(promise)
    }
}
