import type { LoggerServiceInterface } from '@app/common/features/core/services/types'
import type { CloudFunctionsServiceInterface } from '@app/common/features/cloud-functions/services/types'
import type { AuthMigrationStorage } from '../storage/auth-migration-storage'
import { type MigrationStartupOptions } from '../utils/orchestrate-migration'
import {
    getMigrationRetryDelayMs,
    isMissingLegacyFirebaseUidError,
    isTransientMigrationError,
} from '../utils/orchestrate-migration'
const DEFAULT_LOCAL_DONE_FLAG_KEY = 'delta_migration_done'
const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms))
export class AuthMigrationBackground {
    private startupMigrationInFlight: Promise<boolean> | null = null
    constructor(
        private readonly deps: {
            services: {
                cloudFunctions: CloudFunctionsServiceInterface
                logger: LoggerServiceInterface
            }
            storage: AuthMigrationStorage
        },
    ) {}
    async continueOnStartup(
        options: MigrationStartupOptions,
    ): Promise<boolean> {
        if (this.startupMigrationInFlight) {
            return this.startupMigrationInFlight
        }
        this.startupMigrationInFlight = this.runStartupMigration(options)
            .catch((error) => {
                this.deps.services.logger.warn(
                    '[Migration] Startup continuation failed',
                    { error },
                )
                return false
            })
            .finally(() => {
                this.startupMigrationInFlight = null
            })
        return this.startupMigrationInFlight
    }
    private async runStartupMigration(
        options: MigrationStartupOptions,
    ): Promise<boolean> {
        const runOnlyOnceWithLocalFlag =
            options.runOnlyOnceWithLocalFlag ?? false
        const localDoneFlagKey =
            options.localDoneFlagKey ?? DEFAULT_LOCAL_DONE_FLAG_KEY
        if (
            runOnlyOnceWithLocalFlag &&
            (await this.deps.storage.getDoneFlag(localDoneFlagKey))
        ) {
            return true
        }
        const maxStepsPerRun = options.maxStepsPerRun ?? 100
        const maxDocsPerStep = options.maxDocsPerStep ?? 100
        const lockRetryDelayMs = options.lockRetryDelayMs ?? 1500
        const skipEmbeddings = options.skipEmbeddings ?? true
        let hasStartedDeltaThisStartup = false
        for (let step = 0; step < maxStepsPerRun; step++) {
            let status
            try {
                status = await this.callWithRetry(
                    () =>
                        this.deps.services.cloudFunctions.callFunction(
                            'migrate-user-data',
                            {
                                action: 'status',
                                mode: 'delta',
                                ...(options.legacyFirebaseUid
                                    ? {
                                          legacyFirebaseUid:
                                              options.legacyFirebaseUid,
                                      }
                                    : {}),
                            },
                        ),
                    {
                        actionName: 'status',
                    },
                )
            } catch (error) {
                if (isMissingLegacyFirebaseUidError(error)) {
                    return false
                }
                throw error
            }
            const migrationStatus = status.state?.status
            const isExecutionRunning = status.execution?.status === 'running'
            const currentMode = (
                status.state as
                    | {
                          mode?: string
                      }
                    | undefined
            )?.mode
            if (migrationStatus === 'complete') {
                if (currentMode === 'delta') {
                    await this.markDoneIfNeeded({
                        runOnlyOnceWithLocalFlag,
                        localDoneFlagKey,
                    })
                    return true
                }
                if (hasStartedDeltaThisStartup) {
                    return true
                }
                await this.callWithRetry(
                    () =>
                        this.deps.services.cloudFunctions.callFunction(
                            'migrate-user-data',
                            {
                                action: 'start',
                                mode: 'delta',
                                ...(options.legacyFirebaseUid
                                    ? {
                                          legacyFirebaseUid:
                                              options.legacyFirebaseUid,
                                      }
                                    : {}),
                                skipEmbeddings,
                            },
                        ),
                    {
                        actionName: 'start-after-full-complete',
                    },
                )
                hasStartedDeltaThisStartup = true
                continue
            }
            if (migrationStatus === 'not_started') {
                if (!options.legacyFirebaseUid) {
                    return false
                }
                await this.callWithRetry(
                    () =>
                        this.deps.services.cloudFunctions.callFunction(
                            'migrate-user-data',
                            {
                                action: 'start',
                                mode: 'delta',
                                legacyFirebaseUid: options.legacyFirebaseUid,
                                skipEmbeddings,
                            },
                        ),
                    {
                        actionName: 'start',
                    },
                )
                hasStartedDeltaThisStartup = true
                continue
            }
            if (!migrationStatus) {
                return false
            }
            if (isExecutionRunning) {
                await sleep(lockRetryDelayMs)
                continue
            }
            let processResponse
            try {
                processResponse = await this.callWithRetry(
                    () =>
                        this.deps.services.cloudFunctions.callFunction(
                            'migrate-user-data',
                            {
                                action: 'process',
                                mode: 'delta',
                                ...(options.legacyFirebaseUid
                                    ? {
                                          legacyFirebaseUid:
                                              options.legacyFirebaseUid,
                                      }
                                    : {}),
                                maxDocsPerStep,
                            },
                        ),
                    {
                        actionName: 'process',
                        maxAttempts: 6,
                    },
                )
            } catch (error) {
                if (!isTransientMigrationError(error)) {
                    throw error
                }
                const afterFailureStatus = await this.callWithRetry(
                    () =>
                        this.deps.services.cloudFunctions.callFunction(
                            'migrate-user-data',
                            {
                                action: 'status',
                                mode: 'delta',
                                ...(options.legacyFirebaseUid
                                    ? {
                                          legacyFirebaseUid:
                                              options.legacyFirebaseUid,
                                      }
                                    : {}),
                            },
                        ),
                    {
                        actionName: 'status-after-process-failure',
                    },
                )
                if (
                    afterFailureStatus.state?.status === 'complete' ||
                    afterFailureStatus.completed
                ) {
                    await this.markDoneIfNeeded({
                        runOnlyOnceWithLocalFlag,
                        localDoneFlagKey,
                    })
                    return true
                }
                this.deps.services.logger.warn(
                    '[Migration] process failed with transient error; leaving continuation to next startup/run',
                    { error },
                )
                return false
            }
            if (
                processResponse.completed ||
                processResponse.state?.status === 'complete'
            ) {
                await this.markDoneIfNeeded({
                    runOnlyOnceWithLocalFlag,
                    localDoneFlagKey,
                })
                return true
            }
        }
        return false
    }
    private async markDoneIfNeeded(params: {
        runOnlyOnceWithLocalFlag: boolean
        localDoneFlagKey: string
    }): Promise<void> {
        if (params.runOnlyOnceWithLocalFlag) {
            await this.deps.storage.setDoneFlag(params.localDoneFlagKey)
        }
    }
    private async callWithRetry<T>(
        fn: () => Promise<T>,
        options?: {
            actionName?: string
            maxAttempts?: number
            baseDelayMs?: number
        },
    ): Promise<T> {
        const maxAttempts = options?.maxAttempts ?? 5
        const baseDelayMs = options?.baseDelayMs ?? 1000
        const actionName = options?.actionName ?? 'migration-call'
        let lastError: unknown
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            try {
                return await fn()
            } catch (error) {
                lastError = error
                const shouldRetry =
                    isTransientMigrationError(error) && attempt < maxAttempts
                if (!shouldRetry) {
                    throw error
                }
                const delay = getMigrationRetryDelayMs({
                    attempt,
                    baseDelayMs,
                    jitterMs: Math.floor(Math.random() * 250),
                })
                this.deps.services.logger.warn(
                    '[Migration] Transient failure. Retrying.',
                    { actionName, attempt, maxAttempts, delayMs: delay, error },
                )
                await sleep(delay)
            }
        }
        throw lastError instanceof Error
            ? lastError
            : new Error(`Unknown ${actionName} failure`)
    }
}
