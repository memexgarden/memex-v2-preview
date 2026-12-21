import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
type ExtensionStorageArea = Pick<typeof chrome.storage.local, 'get' | 'set'>
export class AuthMigrationStorage {
    constructor(
        private readonly deps: {
            storage: ExtensionStorageArea
            getLastError: () => { message?: string } | undefined
            logger: LoggerServiceInterface
        },
    ) {}
    async getDoneFlag(key: string): Promise<boolean> {
        return new Promise((resolve) => {
            this.deps.storage.get([key], (items) => {
                const lastError = this.deps.getLastError()
                if (lastError) {
                    this.deps.logger.warn(
                        '[Migration] Failed to read local flag',
                        { key, error: lastError },
                    )
                    resolve(false)
                    return
                }
                resolve(Boolean(items?.[key]))
            })
        })
    }
    async setDoneFlag(key: string): Promise<void> {
        await new Promise<void>((resolve) => {
            this.deps.storage.set(
                {
                    [key]: true,
                },
                () => {
                    const lastError = this.deps.getLastError()
                    if (lastError) {
                        this.deps.logger.warn(
                            '[Migration] Failed to write local flag',
                            { key, error: lastError },
                        )
                    }
                    resolve()
                },
            )
        })
    }
}
