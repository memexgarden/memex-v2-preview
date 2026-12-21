import { Effect } from 'effect'
import type { TaskState } from '@app/common/features/core/logic/logic'
import { LogicPlugin } from '@app/common/features/core/logic/logic-plugin'
import type { MemexPrices } from '@app/common/features/memex-services/prices'
import type {
    InstanceBackupSettings,
    InstanceBackupUpdate,
} from '@app/common/features/self-hosting/backup-settings'
import type {
    InstanceFeatureSettings,
    InstanceFeatureUpdate,
    InstanceMemexServices,
} from '@app/common/features/self-hosting/feature-settings'
import { CachedLoad } from '@/features/core/logic/cached-load'
import { createReader } from '@/features/core/logic/global-reader'
import { keepUnchanged } from '@/features/core/logic/keep-unchanged'
import type { App } from '@/features/core/types'
import type {
    AdminUpdateCredentials,
    InstanceBackupsResponse,
} from '../services/types'
import { waitForRestartEffect } from './wait-for-restart'

interface FeatureSettingsGlobalState {
    /** By the instance's public origin. A missing origin is not loaded yet. */
    featuresByOrigin: Record<string, InstanceFeatureSettings>
    loadErrorByOrigin: Record<string, string>
    loadFeaturesState: TaskState
    loadFeaturesError: string | null
    /** The memex.garden account of each instance, by its public origin. */
    memexAccountByOrigin: Record<string, InstanceMemexServices>
    memexAccountLoadErrorByOrigin: Record<string, string>
    loadMemexAccountState: TaskState
    loadMemexAccountError: string | null
    /** What memex.garden charges, as each instance reads it from memex.garden. */
    pricesByOrigin: Record<string, MemexPrices>
    pricesLoadErrorByOrigin: Record<string, string>
    loadPricesState: TaskState
    loadPricesError: string | null
    /** The backup settings and retained backups of each instance, by its public origin. */
    backupsByOrigin: Record<string, InstanceBackupsResponse>
    backupsLoadErrorByOrigin: Record<string, string>
    loadBackupsState: TaskState
    loadBackupsError: string | null
}

function initialState(): FeatureSettingsGlobalState {
    return {
        featuresByOrigin: {},
        loadErrorByOrigin: {},
        loadFeaturesState: 'pristine',
        loadFeaturesError: null,
        memexAccountByOrigin: {},
        memexAccountLoadErrorByOrigin: {},
        loadMemexAccountState: 'pristine',
        loadMemexAccountError: null,
        pricesByOrigin: {},
        pricesLoadErrorByOrigin: {},
        loadPricesState: 'pristine',
        loadPricesError: null,
        backupsByOrigin: {},
        backupsLoadErrorByOrigin: {},
        loadBackupsState: 'pristine',
        loadBackupsError: null,
    }
}

type OriginErrorField =
    | 'loadErrorByOrigin'
    | 'memexAccountLoadErrorByOrigin'
    | 'pricesLoadErrorByOrigin'
    | 'backupsLoadErrorByOrigin'

type OriginValueField =
    | 'featuresByOrigin'
    | 'memexAccountByOrigin'
    | 'pricesByOrigin'
    | 'backupsByOrigin'

type LoadTaskName =
    | 'loadFeatures'
    | 'loadMemexAccount'
    | 'loadPrices'
    | 'loadBackups'

function withOriginError(
    current: Record<string, string>,
    publicOrigin: string,
    message: string | null,
): Record<string, string> {
    const { [publicOrigin]: _previous, ...rest } = current
    return message ? { ...rest, [publicOrigin]: message } : rest
}

/**
 * The feature settings of a self-hosted instance (AI search, sign-in
 * providers), its memex.garden account and memex.garden's prices for the life of the app, so the
 * Admin page and the credits prompt show them at once when they open again.
 */
export class FeatureSettingsGlobalPlugin extends LogicPlugin<
    App,
    FeatureSettingsGlobalState
> {
    readonly reader = createReader(this, {
        holdFeatures: (publicOrigin: string) =>
            this.featuresLoad.hold(publicOrigin),
        ensureFeatures: (publicOrigin: string) =>
            this.featuresLoad.ensure(publicOrigin),
        refreshFeatures: (publicOrigin: string) =>
            this.featuresLoad.refresh(publicOrigin),
        saveFeatureEffect: (
            publicOrigin: string,
            payload: InstanceFeatureUpdate,
        ) => this.saveFeatureEffect(publicOrigin, payload),
        restartEffect: (input: {
            publicOrigin: string
            startedAt: number
            signal: AbortSignal
        }) => this.restartEffect(input),
        holdMemexAccount: (publicOrigin: string) =>
            this.memexAccountLoad.hold(publicOrigin),
        ensureMemexAccount: (publicOrigin: string) =>
            this.memexAccountLoad.ensure(publicOrigin),
        refreshMemexAccount: (publicOrigin: string) =>
            this.memexAccountLoad.refresh(publicOrigin),
        saveMemexApiKeyEffect: (publicOrigin: string, apiKey: string) =>
            this.saveMemexApiKeyEffect(publicOrigin, apiKey),
        disconnectMemexAccountEffect: (publicOrigin: string) =>
            this.disconnectMemexAccountEffect(publicOrigin),
        holdPrices: (publicOrigin: string) =>
            this.pricesLoad.hold(publicOrigin),
        ensurePrices: (publicOrigin: string) =>
            this.pricesLoad.ensure(publicOrigin),
        refreshPrices: (publicOrigin: string) =>
            this.pricesLoad.refresh(publicOrigin),
        holdBackups: (publicOrigin: string) =>
            this.backupsLoad.hold(publicOrigin),
        ensureBackups: (publicOrigin: string) =>
            this.backupsLoad.ensure(publicOrigin),
        refreshBackups: (publicOrigin: string) =>
            this.backupsLoad.refresh(publicOrigin),
        saveBackupsEffect: (
            publicOrigin: string,
            payload: InstanceBackupUpdate,
        ) => this.saveBackupsEffect(publicOrigin, payload),
    })
    private resets = 0
    private readonly featuresLoad = this.createAuthenticatedLoad({
        task: 'loadFeatures',
        action: 'load',
        errorField: 'loadErrorByOrigin',
        valueField: 'featuresByOrigin',
        request: (credentials, signal) =>
            this.deps.services.adminUpdate.getFeatures({
                ...credentials,
                signal,
            }),
    })
    private readonly memexAccountLoad = this.createAuthenticatedLoad({
        task: 'loadMemexAccount',
        action: 'memex-account-load',
        errorField: 'memexAccountLoadErrorByOrigin',
        valueField: 'memexAccountByOrigin',
        request: (credentials, signal) =>
            this.deps.services.adminUpdate.getMemexServices({
                ...credentials,
                signal,
            }),
    })
    private readonly pricesLoad = new CachedLoad<string, MemexPrices>({
        signal: () => this.signal,
        runEffect: (work) => this.executeTask('loadPrices', work),
        fetch: (publicOrigin, signal) =>
            this.loadEffect({
                signal,
                action: 'prices-load',
                errorField: 'pricesLoadErrorByOrigin',
                publicOrigin,
                work: this.deps.services.adminUpdate.getPrices({
                    publicOrigin,
                    signal,
                }),
            }),
        store: (publicOrigin, prices) =>
            this.storeByOrigin('pricesByOrigin', publicOrigin, prices),
    })
    private readonly backupsLoad = this.createAuthenticatedLoad({
        task: 'loadBackups',
        action: 'backups-load',
        errorField: 'backupsLoadErrorByOrigin',
        valueField: 'backupsByOrigin',
        request: (credentials, signal) =>
            this.deps.services.adminUpdate.getBackups({
                ...credentials,
                signal,
            }),
    })

    constructor(deps: App) {
        super({ deps, initialState: initialState() })
    }

    /** Back to the state of a new app, for the next user. */
    reset(): void {
        this.resets += 1
        this.featuresLoad.reset()
        this.memexAccountLoad.reset()
        this.pricesLoad.reset()
        this.backupsLoad.reset()
        this.setState(initialState())
    }

    private createAuthenticatedLoad<Field extends OriginValueField>({
        task,
        action,
        errorField,
        valueField,
        request,
    }: {
        task: LoadTaskName
        action: string
        errorField: OriginErrorField
        valueField: Field
        request: (
            credentials: AdminUpdateCredentials,
            signal: AbortSignal,
        ) => Promise<FeatureSettingsGlobalState[Field][string]>
    }): CachedLoad<string, FeatureSettingsGlobalState[Field][string]> {
        return new CachedLoad({
            signal: () => this.signal,
            runEffect: (work) => this.executeTask(task, work),
            fetch: (publicOrigin, signal) =>
                this.loadEffect({
                    signal,
                    action,
                    errorField,
                    publicOrigin,
                    work: Effect.gen({ self: this }, function* () {
                        const credentials =
                            yield* this.credentialsEffect(publicOrigin)
                        return yield* Effect.tryPromise({
                            try: () => request(credentials, signal),
                            catch: (error) => error,
                        })
                    }),
                }),
            store: (publicOrigin, value) =>
                this.storeByOrigin(valueField, publicOrigin, value),
        })
    }

    /**
     * Clears the origin's load error, then shows and reports a failure that is
     * not a cancel and comes after the last reset.
     */
    private loadEffect<Value>({
        signal,
        action,
        errorField,
        publicOrigin,
        work,
    }: {
        signal: AbortSignal
        action: string
        errorField: OriginErrorField
        publicOrigin: string
        work: Effect.Effect<Value, unknown>
    }): Effect.Effect<Value, unknown> {
        const resets = this.resets
        return Effect.sync(() =>
            this.setOriginError(errorField, publicOrigin, null),
        ).pipe(
            Effect.andThen(work),
            Effect.tapError((error) =>
                Effect.sync(() => {
                    if (!signal.aborted && resets === this.resets) {
                        this.setOriginError(
                            errorField,
                            publicOrigin,
                            this.report(error, action),
                        )
                    }
                }),
            ),
        )
    }

    private credentialsEffect(
        publicOrigin: string,
    ): Effect.Effect<AdminUpdateCredentials, unknown> {
        return Effect.gen({ self: this }, function* () {
            const auth = this.deps.services.auth
            if (!auth) {
                return yield* Effect.fail(
                    new Error('This surface has no sign-in session'),
                )
            }
            const session = yield* Effect.tryPromise({
                try: () => auth.getCurrentSession(),
                catch: (error) => error,
            })
            if (!session) {
                return yield* Effect.fail(new Error('No user logged in'))
            }
            return {
                publicOrigin,
                accessToken: session.accessToken,
            }
        })
    }

    private report(error: unknown, action: string): string {
        const errorHandling = this.deps.api.background?.errorHandling
        if (errorHandling) {
            errorHandling.events.emitDetached({
                type: 'captureError',
                error,
                options: {
                    context: `self-hosting:features-${action}`,
                    errorClass: 'yellow',
                },
            })
        } else {
            this.deps.services.logger.error('self-hosting:features', {
                action,
                error,
            })
        }
        return error instanceof Error ? error.message : String(error)
    }

    private setOriginError(
        field: OriginErrorField,
        publicOrigin: string,
        message: string | null,
    ): void {
        this.setState({
            [field]: withOriginError(this.state[field], publicOrigin, message),
        })
    }

    private storeByOrigin<Field extends OriginValueField>(
        field: Field,
        publicOrigin: string,
        value: FeatureSettingsGlobalState[Field][string],
    ): void {
        const current = this.state[field]
        this.setState({
            [field]: keepUnchanged(current, {
                ...current,
                [publicOrigin]: value,
            }),
        })
    }

    // memex.garden checks the key before the server keeps it, so the account
    // shows as connected only after that answer. The caller reports a failure.
    private saveMemexApiKeyEffect(
        publicOrigin: string,
        apiKey: string,
    ): Effect.Effect<void, unknown> {
        return Effect.uninterruptible(
            Effect.gen({ self: this }, function* () {
                const resets = this.resets
                const credentials = yield* this.credentialsEffect(publicOrigin)
                const account = yield* Effect.tryPromise({
                    try: () =>
                        // Rule W: a user's key save finishes after unmount.
                        this.deps.services.adminUpdate.saveMemexServicesApiKey({
                            ...credentials,
                            apiKey,
                        }),
                    catch: (error) => error,
                })
                if (resets !== this.resets) return
                this.storeByOrigin(
                    'memexAccountByOrigin',
                    publicOrigin,
                    account,
                )
                this.memexAccountLoad.writeMerged()
            }),
        )
    }

    /** Shows the account as disconnected at once, and back when the request fails. The caller reports the failure. */
    private disconnectMemexAccountEffect(
        publicOrigin: string,
    ): Effect.Effect<void, unknown> {
        return Effect.uninterruptible(
            Effect.gen({ self: this }, function* () {
                const resets = this.resets
                const previous = this.state.memexAccountByOrigin[publicOrigin]
                this.storeByOrigin('memexAccountByOrigin', publicOrigin, {
                    balanceMicros: null,
                    kind: null,
                })
                this.memexAccountLoad.writeMerged()
                yield* Effect.gen({ self: this }, function* () {
                    const credentials =
                        yield* this.credentialsEffect(publicOrigin)
                    yield* Effect.tryPromise({
                        try: () =>
                            // Rule W: a user's disconnect finishes after unmount.
                            this.deps.services.adminUpdate.disconnectMemexServices(
                                credentials,
                            ),
                        catch: (error) => error,
                    })
                }).pipe(
                    Effect.tapError(() =>
                        Effect.sync(() => {
                            if (previous && resets === this.resets) {
                                this.storeByOrigin(
                                    'memexAccountByOrigin',
                                    publicOrigin,
                                    previous,
                                )
                            }
                        }),
                    ),
                )
            }),
        )
    }

    /** The caller reports the failure and shows it at the place of the change. */
    private saveFeatureEffect(
        publicOrigin: string,
        payload: InstanceFeatureUpdate,
    ): Effect.Effect<void, unknown> {
        return Effect.uninterruptible(
            Effect.gen({ self: this }, function* () {
                const resets = this.resets
                const credentials = yield* this.credentialsEffect(publicOrigin)
                const settings = yield* Effect.tryPromise({
                    try: () =>
                        // Rule W: a user's setting save finishes after unmount.
                        this.deps.services.adminUpdate.saveFeature({
                            ...credentials,
                            payload,
                        }),
                    catch: (error) => error,
                })
                if (resets !== this.resets) return
                this.storeByOrigin('featuresByOrigin', publicOrigin, settings)
                this.featuresLoad.writeMerged()
            }),
        )
    }

    /** The caller reports the failure and shows it at the place of the change. */
    private saveBackupsEffect(
        publicOrigin: string,
        payload: InstanceBackupUpdate,
    ): Effect.Effect<InstanceBackupSettings, unknown> {
        return Effect.uninterruptible(
            Effect.gen({ self: this }, function* () {
                const resets = this.resets
                const credentials = yield* this.credentialsEffect(publicOrigin)
                const settings = yield* Effect.tryPromise({
                    try: () =>
                        // Rule W: a user's backup location save finishes after unmount.
                        this.deps.services.adminUpdate.saveBackups({
                            ...credentials,
                            payload,
                        }),
                    catch: (error) => error,
                })
                if (resets === this.resets) {
                    const existing = this.state.backupsByOrigin[publicOrigin]
                    this.storeByOrigin('backupsByOrigin', publicOrigin, {
                        settings,
                        backups: existing?.backups ?? [],
                    })
                    this.backupsLoad.writeMerged()
                }
                return settings
            }),
        )
    }

    /** Restarts the instance and stores the settings it comes back with. False when the signal aborted first. */
    private restartEffect({
        publicOrigin,
        startedAt,
        signal,
    }: {
        publicOrigin: string
        startedAt: number
        signal: AbortSignal
    }): Effect.Effect<boolean, unknown> {
        return Effect.gen({ self: this }, function* () {
            const resets = this.resets
            const credentials = yield* Effect.uninterruptible(
                Effect.gen({ self: this }, function* () {
                    const nextCredentials =
                        yield* this.credentialsEffect(publicOrigin)
                    yield* Effect.tryPromise({
                        try: () =>
                            // Rule W: a chosen restart finishes after unmount.
                            this.deps.services.adminUpdate.restart(
                                nextCredentials,
                            ),
                        catch: (error) => error,
                    })
                    return nextCredentials
                }),
            )
            const settings = yield* waitForRestartEffect({
                service: this.deps.services.adminUpdate,
                credentials,
                startedAt,
                signal,
            })
            if (!settings) return false
            if (resets !== this.resets) return true
            this.storeByOrigin('featuresByOrigin', publicOrigin, settings)
            this.featuresLoad.writeMerged()
            return true
        })
    }
}
