import type {
    NativeAppUpdateCheckResult,
    NativeAppUpdateServiceInterface,
} from './types'

export class InMemoryNativeAppUpdateService implements NativeAppUpdateServiceInterface {
    private nextResult: NativeAppUpdateCheckResult = {
        status: 'not_available',
    }

    setNextResult(result: NativeAppUpdateCheckResult): void {
        this.nextResult = result
    }

    async checkForUpdate(): Promise<NativeAppUpdateCheckResult> {
        return this.nextResult
    }
}
